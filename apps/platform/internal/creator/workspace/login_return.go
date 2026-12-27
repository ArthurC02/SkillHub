package identity

import (
	"encoding/base64"
	"net/http"
	"net/url"
	"strings"
	"unicode"

	limits "github.com/ArthurC02/skillhub/apps/platform/internal/shared/contractlimits/gen"
)

const loginReturnCookie = "sh_oauth_return"

func (h *Handler) resolveLoginReturn(raw string) string {
	if raw == "" || len(raw) > limits.StartGithubLoginReturnToMaxBytes || !strings.HasPrefix(raw, "/") {
		return h.appURL()
	}
	target, err := url.Parse(raw)
	if err != nil || target.IsAbs() || target.Host != "" || target.User != nil || target.Opaque != "" {
		return h.appURL()
	}
	decoded, err := url.QueryUnescape(raw)
	if err != nil || strings.HasPrefix(target.Path, "//") || strings.Contains(decoded, "\\") || strings.ContainsFunc(decoded, unicode.IsControl) {
		return h.appURL()
	}
	base, err := url.Parse(h.appURL())
	if err != nil {
		return h.appURL()
	}
	resolved := base.ResolveReference(target)
	if strings.HasPrefix(resolved.Path, "//") {
		return h.appURL()
	}
	return resolved.String()
}

func (h *Handler) setLoginReturn(w http.ResponseWriter, r *http.Request, state string) {
	target := r.URL.Query().Get("return_to")
	value, age := "", -1
	if target != "" && h.resolveLoginReturn(target) != h.appURL() {
		value = state + "." + base64.RawURLEncoding.EncodeToString([]byte(target))
		age = loginStateMaxAgeSeconds
	}
	h.writeLoginReturn(w, value, age)
}

func (h *Handler) consumeLoginReturn(w http.ResponseWriter, r *http.Request, state string) string {
	h.writeLoginReturn(w, "", -1)
	cookie, err := r.Cookie(loginReturnCookie)
	if err != nil {
		return h.appURL()
	}
	nonce, encoded, ok := strings.Cut(cookie.Value, ".")
	if !ok || nonce != state {
		return h.appURL()
	}
	raw, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil {
		return h.appURL()
	}
	return h.resolveLoginReturn(string(raw))
}

func (h *Handler) writeLoginReturn(w http.ResponseWriter, value string, age int) {
	http.SetCookie(w, &http.Cookie{
		Name: loginReturnCookie, Value: value, Path: oauthCookiePath, MaxAge: age,
		HttpOnly: true, Secure: h.Secure, SameSite: http.SameSiteLaxMode,
	})
}
