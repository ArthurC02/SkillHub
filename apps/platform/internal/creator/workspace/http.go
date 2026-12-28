package identity

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/audit"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/httpx"
	limits "github.com/ArthurC02/skillhub/apps/platform/internal/shared/contractlimits/gen"
)

const deletionIrreversible = "刪除已經不可逆，無法再變更"

const (
	sessionCookie   = "sh_session"
	stateCookie     = "sh_oauth_state"
	oauthCookiePath = "/auth/github"
)

type Handler struct {
	Service *Service

	Secure bool

	AppURL string

	DevLogin bool

	Operators map[string]bool

	Invited map[string]bool

	betaGateClosed bool

	Features map[string]bool

	PurgeGrace time.Duration

	Disclosures map[string]bool

	LimitLogin func(http.HandlerFunc) http.HandlerFunc
}

func (h *Handler) Mount(mux *http.ServeMux) {
	limit := h.LimitLogin
	if limit == nil {
		limit = func(next http.HandlerFunc) http.HandlerFunc { return next }
	}
	mux.HandleFunc("GET /auth/github/login", limit(h.startLogin))
	mux.HandleFunc("GET /auth/github/callback", limit(h.finishLogin))
	mux.HandleFunc("POST /auth/logout", h.logout)
	mux.HandleFunc("GET /me", h.RequireSession(h.me))
	mux.HandleFunc("DELETE /me", h.RequireSession(h.requestDeletion))
	mux.HandleFunc("POST /me/deletion/cancel", h.RequireSession(h.cancelDeletion))
	if h.DevLogin {
		mux.HandleFunc("POST /auth/dev/login", h.devLogin)
	}
}

const (
	maxDevLoginNameChars    = limits.DevLoginBodyUserMaxLength
	maxDevLoginBodyBytes    = 4096
	loginStateMaxAgeSeconds = 600
)

func (h *Handler) devLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		User string `json:"user"`
	}
	_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, maxDevLoginBodyBytes)).Decode(&body)
	name := body.User
	if name == "" {
		name = "dev"
	}
	if utf8.RuneCountInString(name) > maxDevLoginNameChars {
		httpx.WriteError(w, http.StatusBadRequest, fmt.Sprintf("使用者名稱最多 %d 個字元", maxDevLoginNameChars))
		return
	}
	token, err := h.Service.LoginOrSignup(r.Context(), ExternalIdentity{
		Provider:       "dev",
		ProviderUserID: name,
		Email:          name + "@dev.local",
		Name:           name,
		Login:          name,
	})
	if err != nil {
		if !writeRefusedLogin(w, err) {
			httpx.WriteError(w, http.StatusInternalServerError, "login failed")
		}
		return
	}
	h.setSessionCookie(w, token)
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) startLogin(w http.ResponseWriter, r *http.Request) {
	if h.Service.OAuth == nil {
		h.redirectLoginFailure(w, r, loginNoProvider)
		return
	}
	raw := make([]byte, 16)
	if _, err := rand.Read(raw); err != nil {
		slog.Error("login state generation failed", "error", err)
		h.redirectLoginFailure(w, r, loginFailed)
		return
	}
	state := hex.EncodeToString(raw)
	http.SetCookie(w, &http.Cookie{
		Name: stateCookie, Value: state, Path: oauthCookiePath,
		MaxAge: loginStateMaxAgeSeconds, HttpOnly: true, Secure: h.Secure, SameSite: http.SameSiteLaxMode,
	})
	h.setLoginReturn(w, r, state)
	http.Redirect(w, r, h.Service.OAuth.AuthURL(state), http.StatusFound)
}

func (h *Handler) finishLogin(w http.ResponseWriter, r *http.Request) {
	if h.Service.OAuth == nil {
		h.redirectLoginFailure(w, r, loginNoProvider)
		return
	}

	sc, err := r.Cookie(stateCookie)
	if err != nil || sc.Value == "" || r.URL.Query().Get("state") != sc.Value {
		h.redirectLoginFailure(w, r, loginExpired)
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name: stateCookie, Value: "", Path: oauthCookiePath, MaxAge: -1,
		HttpOnly: true, Secure: h.Secure, SameSite: http.SameSiteLaxMode,
	})
	target := h.consumeLoginReturn(w, r, sc.Value)
	fail := func(failure loginFailure) {
		redirectLoginFailureTo(w, r, target, failure)
	}

	if denial := r.URL.Query().Get("error"); denial != "" {
		slog.Info("github declined the authorization", "error", denial)
		fail(providerDenial(denial))
		return
	}

	ctx := r.Context()
	accessToken, err := h.Service.OAuth.Exchange(ctx, r.URL.Query().Get("code"))
	if err != nil {
		slog.Warn("github code exchange failed", "error", err)
		fail(gitHubFailure(err))
		return
	}
	external, err := h.Service.OAuth.Identify(ctx, accessToken)
	if err != nil {
		slog.Warn("github user fetch failed", "error", err)
		fail(gitHubFailure(err))
		return
	}
	token, err := h.Service.LoginOrSignup(ctx, external)
	if err != nil {
		refusal, refused := refusedLogin(err)
		if !refused {
			slog.Error("login failed", "error", err)
		}
		fail(refusal)
		return
	}
	h.setSessionCookie(w, token)
	http.Redirect(w, r, target, http.StatusFound)
}

func (h *Handler) appURL() string {
	if h.AppURL == "" {
		return "/"
	}
	return h.AppURL
}

func (h *Handler) redirectLoginFailure(w http.ResponseWriter, r *http.Request, failure loginFailure) {
	redirectLoginFailureTo(w, r, h.appURL(), failure)
}

func redirectLoginFailureTo(w http.ResponseWriter, r *http.Request, appURL string, failure loginFailure) {
	target, err := url.Parse(appURL)
	if err != nil {
		target = &url.URL{Path: "/"}
	}
	query := target.Query()
	query.Set(loginFailureParam, string(failure))
	target.RawQuery = query.Encode()
	http.Redirect(w, r, target.String(), http.StatusSeeOther)
}

func (h *Handler) setSessionCookie(w http.ResponseWriter, token string) {
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: token, Path: "/",
		MaxAge:   int(SessionTTL / time.Second),
		HttpOnly: true, Secure: h.Secure, SameSite: http.SameSiteLaxMode,
	})
}

func (h *Handler) logout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(sessionCookie); err == nil && c.Value != "" {
		if err := h.Service.Logout(r.Context(), c.Value); err != nil {
			httpx.WriteError(w, http.StatusInternalServerError, "登出沒有完成，可以再試一次")
			return
		}
	}
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: "", Path: "/", MaxAge: -1,
		HttpOnly: true, Secure: h.Secure, SameSite: http.SameSiteLaxMode,
	})
	w.WriteHeader(http.StatusNoContent)
}

type ctxKey struct{}

type sessionWorkspaceKey struct{}

func (s session) attach(r *http.Request) *http.Request {
	ctx := context.WithValue(r.Context(), ctxKey{}, s.user)
	if s.workspace != nil {
		ctx = context.WithValue(ctx, sessionWorkspaceKey{}, *s.workspace)
	}
	return r.WithContext(ctx)
}

func signedOut(err error) bool {
	return errors.Is(err, ErrSessionInvalid) || errors.Is(err, ErrAccountGone) || errors.Is(err, ErrAccountPurging)
}

func writeSessionUnavailable(w http.ResponseWriter, err error) {
	slog.Error("session could not be checked", "error", err)
	httpx.WriteError(w, http.StatusServiceUnavailable, "session check unavailable")
}

func (h *Handler) RequireSession(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie(sessionCookie)
		if err != nil || c.Value == "" {
			httpx.WriteError(w, http.StatusUnauthorized, "not authenticated")
			return
		}
		found, err := h.Service.sessionForToken(r.Context(), c.Value)
		if signedOut(err) {
			httpx.WriteError(w, http.StatusUnauthorized, "not authenticated")
			return
		}
		if err != nil {
			writeSessionUnavailable(w, err)
			return
		}
		next(w, found.attach(r))
	}
}

func (h *Handler) LogOperatorRoster(ctx context.Context) error {
	ids := slices.Sorted(maps.Keys(h.Operators))
	if ids == nil {
		ids = []string{}
	}
	return audit.Log(ctx, h.Service.Pool, audit.Event{

		Action:       audit.ActionOperatorRoster,
		ResourceType: audit.ResourceOperatorRoster,
		Metadata: map[string]any{
			"user_ids": ids,
			"count":    len(ids),
			"source":   "OPERATOR_USER_IDS",
		},
	})
}

func (h *Handler) RequireOperator(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie(sessionCookie)
		if err != nil || c.Value == "" {
			httpx.WriteError(w, http.StatusNotFound, "not found")
			return
		}
		found, err := h.Service.sessionForToken(r.Context(), c.Value)
		if signedOut(err) {
			httpx.WriteError(w, http.StatusNotFound, "not found")
			return
		}
		if err != nil {
			writeSessionUnavailable(w, err)
			return
		}
		if !h.Operators[pgconv.UUIDString(found.user.ID)] {
			h.logOperatorRefusal(r, found.user)
			httpx.WriteError(w, http.StatusNotFound, "not found")
			return
		}
		next(w, found.attach(r))
	}
}

func (h *Handler) logOperatorRefusal(r *http.Request, user User) {
	pattern := r.Pattern
	if pattern == "" {
		pattern = r.Method + " (unrouted)"
	}
	if err := audit.Log(r.Context(), h.Service.Pool, audit.Event{
		Actor:        user.ID,
		Action:       audit.ActionOperatorRefused,
		ResourceType: audit.ResourceOperatorRoute,
		Metadata:     map[string]any{"route": pattern},
	}); err != nil {
		slog.Error("operator refusal not audited", "error", err)
	}
}

const betaNotInvited = "Skill Hub 還在封測:瀏覽與小工具詳情對所有人開放,但複製一份、試跑與下載只開放給受邀的測試者。" +
	"用頁尾的「回報問題」告訴我們你想做什麼,它會直接進入範圍檢討。"

func (h *Handler) CloseBetaGate() {
	h.Invited = nil
	h.betaGateClosed = true
}

func (h *Handler) BetaGateActive() bool {
	return h.betaGateClosed || len(h.Invited) > 0
}

func writeInviteCheckUnavailable(w http.ResponseWriter, err error) {
	slog.Error("invite could not be checked", "error", err)
	httpx.WriteError(w, http.StatusServiceUnavailable, "invite check unavailable")
}

func (h *Handler) RequireInvited(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !h.BetaGateActive() {
			next(w, r)
			return
		}
		user, ok := SessionUser(r.Context())
		if !ok {
			httpx.WriteError(w, http.StatusUnauthorized, "not authenticated")
			return
		}
		invited, err := h.invited(r.Context(), user)
		if err != nil {
			writeInviteCheckUnavailable(w, err)
			return
		}
		if !invited {
			writeNotInvited(w, r)
			return
		}
		next(w, r)
	}
}

const notInvitedHTML = `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>需要封測邀請</title>` +
	`<p>Skill Hub 還在封測：瀏覽與小工具詳情對所有人開放，但複製一份、試跑與下載只開放給受邀的測試者。` +
	`回到上一頁，用頁尾的「回報問題」告訴我們你想做什麼。</p>`

func writeNotInvited(w http.ResponseWriter, r *http.Request) {
	if strings.Contains(r.Header.Get("Accept"), "text/html") {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte(notInvitedHTML))
		return
	}
	httpx.WriteError(w, http.StatusForbidden, betaNotInvited)
}

func (h *Handler) invited(ctx context.Context, user User) (bool, error) {
	if !h.BetaGateActive() {
		return true, nil
	}
	if h.betaGateClosed {
		return false, nil
	}
	rows, err := h.Service.queries().GetIdentityProviderIDs(ctx, user.ID)
	if err != nil {
		return false, err
	}
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ProviderUserID)
	}
	return h.allowlisted(ids), nil
}

func (h *Handler) allowlisted(providerUserIDs []string) bool {
	if !h.BetaGateActive() {
		return true
	}
	return slices.ContainsFunc(providerUserIDs, func(id string) bool { return h.Invited[id] })
}

func (h *Handler) LookupAccount(w http.ResponseWriter, r *http.Request) {
	email := strings.TrimSpace(r.URL.Query().Get("email"))
	if email == "" {
		httpx.WriteError(w, http.StatusBadRequest, "email is required")
		return
	}
	operator, ok := SessionActor(w, r)
	if !ok {
		return
	}
	found, ok, err := h.Service.LookupAccount(r.Context(), email, operator.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "account lookup failed")
		return
	}
	if !ok {
		httpx.WriteError(w, http.StatusNotFound, "not found")
		return
	}
	var deletionRequestedAt *string
	if found.DeletionRequestedAt.Valid {
		at := pgconv.RFC3339(found.DeletionRequestedAt)
		deletionRequestedAt = &at
	}
	httpx.WriteJSON(w, http.StatusOK, accountLookupResponse{
		UserID:              pgconv.UUIDString(found.UserID),
		Email:               found.Email,
		DisplayName:         found.DisplayName,
		WorkspaceID:         pgconv.UUIDString(found.WorkspaceID),
		CreatedAt:           pgconv.RFC3339(found.CreatedAt),
		DeletionRequestedAt: deletionRequestedAt,
		InBetaAllowlist:     h.allowlisted(found.ProviderUserIDs),
	})
}

const maxErasureBodyBytes = 4096

func (h *Handler) ExpediteErasure(w http.ResponseWriter, r *http.Request) {
	operator, ok := SessionActor(w, r)
	if !ok {
		return
	}
	userID, ok := httpx.PathUUID(w, r, "user_id", "not found")
	if !ok {
		return
	}
	var body struct {
		Reason string `json:"reason"`
	}
	if !httpx.DecodeJSON(w, r, maxErasureBodyBytes, &body, "body must be JSON with a reason") {
		return
	}
	_, err := h.Service.ExpediteAccountErasure(r.Context(), userID, operator.ID, body.Reason)
	switch {
	case errors.Is(err, ErrErasureReasonRequired):
		httpx.WriteError(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, ErrAccountPurging):
		httpx.WriteError(w, http.StatusConflict, "no live account has that id, or its purge has already started")
	case err != nil:
		httpx.WriteError(w, http.StatusInternalServerError, "erasure request failed")
	default:
		w.WriteHeader(http.StatusAccepted)
	}
}

func (h *Handler) Rosters(w http.ResponseWriter, _ *http.Request) {
	httpx.WriteJSON(w, http.StatusOK, rostersResponse{
		OperatorUserIDs: rosterOf(h.Operators),
		BetaAllowlist:   rosterOf(h.Invited),
	})
}

func rosterOf(roster map[string]bool) []string {
	ids := make([]string, 0, len(roster))
	for id, on := range roster {
		if on {
			ids = append(ids, id)
		}
	}
	slices.Sort(ids)
	return ids
}

func (h *Handler) LogInviteRoster(ctx context.Context) error {
	if len(h.Invited) == 0 {
		return nil
	}
	ids := slices.Sorted(maps.Keys(h.Invited))
	return audit.Log(ctx, h.Service.Pool, audit.Event{
		Action:       audit.ActionBetaRoster,
		ResourceType: audit.ResourceBetaRoster,
		Metadata: map[string]any{
			"provider_user_ids": ids,
			"count":             len(ids),
			"source":            "BETA_ALLOWLIST",
		},
	})
}

func SessionUser(ctx context.Context) (User, bool) {
	u, ok := ctx.Value(ctxKey{}).(User)
	return u, ok
}

func SessionActor(w http.ResponseWriter, r *http.Request) (User, bool) {
	user, ok := SessionUser(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusNotFound, "not found")
		return user, false
	}
	return user, true
}

func SessionWorkspace(svc *Service, w http.ResponseWriter, r *http.Request) (User, Workspace, bool) {
	user, ok := SessionUser(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "not authenticated")
		return User{}, Workspace{}, false
	}
	ws, err := svc.PersonalWorkspace(r.Context(), user)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "workspace lookup failed")
		return User{}, Workspace{}, false
	}
	return user, ws, true
}

func SessionWorkspaceID(svc *Service, r *http.Request) pgtype.UUID {
	user, ok := SessionUser(r.Context())
	if !ok {
		return pgtype.UUID{}
	}
	ws, err := svc.PersonalWorkspace(r.Context(), user)
	if err != nil {
		return pgtype.UUID{}
	}
	return ws.ID
}

func (h *Handler) OptionalSession(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie(sessionCookie)
		if err != nil || c.Value == "" {
			next(w, r)
			return
		}
		found, err := h.Service.sessionForToken(r.Context(), c.Value)
		if signedOut(err) {
			next(w, r)
			return
		}
		if err != nil {
			writeSessionUnavailable(w, err)
			return
		}
		next(w, found.attach(r))
	}
}

type accountView struct {
	UserID              string          `json:"user_id"`
	Email               string          `json:"email"`
	DisplayName         string          `json:"display_name"`
	WorkspaceID         string          `json:"workspace_id"`
	Operator            bool            `json:"operator"`
	Invited             bool            `json:"invited"`
	DeletionRequestedAt *string         `json:"deletion_requested_at"`
	PurgeAfter          *string         `json:"purge_after"`
	DeletionScope       *string         `json:"deletion_scope"`
	Features            map[string]bool `json:"features,omitempty"`
}

type accountLookupResponse struct {
	UserID              string  `json:"user_id"`
	Email               string  `json:"email"`
	DisplayName         string  `json:"display_name"`
	WorkspaceID         string  `json:"workspace_id"`
	CreatedAt           string  `json:"created_at"`
	DeletionRequestedAt *string `json:"deletion_requested_at"`
	InBetaAllowlist     bool    `json:"in_beta_allowlist"`
}

type rostersResponse struct {
	OperatorUserIDs []string `json:"operator_user_ids"`
	BetaAllowlist   []string `json:"beta_allowlist"`
}

type accountDeletionResponse struct {
	DeletionRequestedAt string `json:"deletion_requested_at"`
	PurgeAfter          string `json:"purge_after"`
	Cancellable         bool   `json:"cancellable"`
	Scope               string `json:"scope"`
}

type accountDeletionCancellationResponse struct {
	DeletionRequestedAt *string `json:"deletion_requested_at"`
}

func (h *Handler) me(w http.ResponseWriter, r *http.Request) {
	user, _ := SessionUser(r.Context())
	ws, err := h.Service.PersonalWorkspace(r.Context(), user)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "workspace lookup failed")
		return
	}

	invited, err := h.invited(r.Context(), user)
	if err != nil {
		writeInviteCheckUnavailable(w, err)
		return
	}
	out := accountView{
		UserID:      pgconv.UUIDString(user.ID),
		Email:       user.Email,
		DisplayName: user.DisplayName,
		WorkspaceID: pgconv.UUIDString(ws.ID),
		Operator:    h.Operators[pgconv.UUIDString(user.ID)],
		Invited:     invited,
	}

	merged := map[string]bool{}
	for name, on := range h.Disclosures {
		merged[name] = on
	}
	if invited {
		for name, on := range h.Features {
			merged[name] = on
		}
	}
	if len(merged) > 0 {
		out.Features = merged
	}
	if user.DeletionRequestedAt.Valid {
		at := user.DeletionRequestedAt.Time.UTC()
		requestedAt := at.Format(time.RFC3339)
		purgeAfter := at.Add(h.PurgeGrace).UTC().Format(time.RFC3339)
		scope := deletionScope
		out.DeletionRequestedAt = &requestedAt
		out.PurgeAfter = &purgeAfter
		out.DeletionScope = &scope
	}
	httpx.WriteJSON(w, http.StatusOK, out)
}

const deletionScope = "寬限期結束前，你的帳號照常可用。到期後，你上傳的資料集、試跑產出，" +
	"以及沒有其他使用者複製過的小工具會連同檔案永久刪除；你試跑過的小工具只留下一筆沒有內容的版本紀錄。" +
	"被其他使用者複製過的小工具版本會保留（它們的內容是別人的來源鏈），" +
	"但你的身分會從上面移除，顯示為已刪除的使用者所有。"

func (h *Handler) requestDeletion(w http.ResponseWriter, r *http.Request) {
	user, _ := SessionUser(r.Context())
	updated, err := h.Service.RequestAccountDeletion(r.Context(), user)
	if err != nil {
		if errors.Is(err, ErrAccountPurging) {
			httpx.WriteError(w, http.StatusConflict, deletionIrreversible)
			return
		}
		httpx.WriteError(w, http.StatusInternalServerError, "刪除要求沒有記錄成功，可以再試一次")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, accountDeletionResponse{
		DeletionRequestedAt: pgconv.RFC3339(updated.DeletionRequestedAt),
		PurgeAfter:          updated.DeletionRequestedAt.Time.Add(h.PurgeGrace).UTC().Format(time.RFC3339),
		Cancellable:         true,
		Scope:               deletionScope,
	})
}

func (h *Handler) cancelDeletion(w http.ResponseWriter, r *http.Request) {
	user, _ := SessionUser(r.Context())
	if _, err := h.Service.CancelAccountDeletion(r.Context(), user); err != nil {
		if errors.Is(err, ErrAccountPurging) {
			httpx.WriteError(w, http.StatusConflict, deletionIrreversible)
			return
		}
		httpx.WriteError(w, http.StatusInternalServerError, "取消刪除沒有記錄成功，可以再試一次")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, accountDeletionCancellationResponse{})
}

type loginFailure string

const (
	loginFailureParam = "login_error"

	loginNoProvider        loginFailure = "no_provider"
	loginExpired           loginFailure = "expired"
	loginCancelled         loginFailure = "cancelled"
	loginGitHubUnavailable loginFailure = "github_unavailable"
	loginGitHubRefused     loginFailure = "github_refused"
	loginAccountPurging    loginFailure = "account_purging"
	loginEmailTaken        loginFailure = "email_taken"
	loginFailed            loginFailure = "failed"
)

func providerDenial(denial string) loginFailure {
	if denial == "access_denied" {
		return loginCancelled
	}
	return loginGitHubRefused
}

func gitHubFailure(err error) loginFailure {
	if errors.Is(err, ErrGitHubUnavailable) {
		return loginGitHubUnavailable
	}
	return loginGitHubRefused
}

func refusedLogin(err error) (loginFailure, bool) {
	switch {
	case errors.Is(err, ErrAccountPurging):
		return loginAccountPurging, true
	case errors.Is(err, ErrEmailTaken):
		return loginEmailTaken, true
	default:
		return loginFailed, false
	}
}

func writeRefusedLogin(w http.ResponseWriter, err error) bool {
	switch {
	case errors.Is(err, ErrAccountPurging):
		httpx.WriteError(w, http.StatusConflict, "這個帳號正在永久刪除，刪除已經不可逆，無法再登入")
	case errors.Is(err, ErrEmailTaken):
		httpx.WriteError(w, http.StatusConflict, "這個 email 已經被另一個帳號使用，無法用這個帳號登入")
	default:
		return false
	}
	return true
}
