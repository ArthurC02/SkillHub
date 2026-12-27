package run

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"sort"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/audit"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/httpx"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/textx"
	"github.com/ArthurC02/skillhub/apps/platform/internal/product/entitlements"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/design"
)

var ErrPermissionsNotConfirmed = errors.New(
	"the pre-run permission summary must be confirmed before the run can start")

type ObjectStore interface {
	Get(ctx context.Context, key string) ([]byte, error)
	PresignGet(ctx context.Context, key string, ttl time.Duration) (string, error)
	PresignPut(ctx context.Context, key string, ttl time.Duration) (string, error)

	Remove(ctx context.Context, key string) error
}

func (s *Service) injectedSecretsFor(ctx context.Context, snap policySnapshot) []string {
	if !snap.reachesAModel() {
		return []string{}
	}
	placement, err := s.providers().Select(ctx, requirementsFromPolicy(snap, s.Deployment.Model))
	if err != nil {
		return []string{}
	}
	named := append([]string{}, placement.Capability.Injects...)
	sort.Strings(named)
	return named
}

type PermissionSummaryContent struct {
	SkillVersionID    string                `json:"skill_version_id"`
	SkillContentHash  string                `json:"skill_content_hash"`
	TestCaseID        string                `json:"test_case_id"`
	Datasets          []testlab.DatasetFile `json:"datasets"`
	DatasetTotalBytes int64                 `json:"dataset_total_bytes"`
	Scripts           ScriptSummary         `json:"scripts"`
	Tools             []string              `json:"tools"`
	MCPServers        []string              `json:"mcp_servers"`
	Network           NetworkSummary        `json:"network"`
	InjectedSecrets   []string              `json:"injected_secrets"`
	Provider          ProviderSummary       `json:"provider"`
	ResourceLimits    ResourceLimits        `json:"resource_limits"`
}

type ScriptSummary struct {
	Status   string   `json:"status"`
	Findings []string `json:"findings"`
}

type NetworkSummary struct {
	Mode  string   `json:"mode"`
	Allow []string `json:"allow"`
}

func egressAllowLines(allow []egressAllow) []string {
	lines := make([]string, 0, len(allow))
	for _, a := range allow {
		lines = append(lines, a.Purpose+": "+a.URL)
	}
	return lines
}

type ProviderSummary struct {
	Name              string            `json:"name"`
	IsolationStrength IsolationStrength `json:"isolation_strength,omitempty"`
	Rootless          bool              `json:"rootless"`
	Runtime           string            `json:"runtime,omitempty"`
	RuntimeVersion    string            `json:"runtime_version,omitempty"`

	DetachedDescendantsSurvive bool `json:"detached_descendants_survive,omitempty"`
}

type PermissionSummary struct {
	Content        PermissionSummaryContent `json:"summary"`
	Hash           string                   `json:"summary_hash"`
	EstimatedCost  CostEstimate             `json:"estimated_cost"`
	CeilingCredits int64                    `json:"ceiling_credits,omitempty"`

	Quota   *policy.QuotaView `json:"quota,omitempty"`
	Blocked string            `json:"blocked,omitempty"`
	Notes   []string          `json:"notes"`
}

const blockedContentNotCurated = "content_not_curated"

func (s *Service) blockingReason(
	ctx context.Context, workspaceID pgtype.UUID, version VersionFacts, snap policySnapshot, scan packageScan,
) (string, error) {
	if s.Registry != nil {
		skill, found, err := s.Registry.Skill(ctx, workspaceID, version.SkillID)
		if err != nil {
			return "", err
		}
		if reason := refusalReason(accessVerdict(skill)); found && reason != "" {
			return reason, nil
		}
	}
	if reason := refusalReason(s.schedulableRefusal(ctx, snap)); reason != "" {
		return reason, nil
	}
	if reason := refusalReason(scanVerdict(scan)); reason != "" {
		return reason, nil
	}
	if reason, err := spendRefusal(ctx, s, workspaceID); reason != "" || err != nil {
		return reason, err
	}
	if reason, err := capacityRefusal(ctx, s, workspaceID); reason != "" || err != nil {
		return reason, err
	}
	if _, err := s.curatedContentRefusal(ctx, workspaceID, version.ID); !errors.Is(err, ErrContentNotCurated) {
		return "", err
	}
	return blockedContentNotCurated, nil
}

func spendRefusal(ctx context.Context, s *Service, workspaceID pgtype.UUID) (string, error) {
	if s.Ledger == nil || s.Pool == nil {
		return "", nil
	}
	budget, err := runBudgetIn(ctx, s.queries(), s.Deployment)
	if err != nil {
		return "", err
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return "", err
	}
	affordable, err := s.Ledger.Reserve(ctx, tx, workspaceID, budget.USD)
	_ = tx.Rollback(ctx)
	if err != nil {
		return "", err
	}
	if !affordable {
		return ReasonCreditBalance, nil
	}
	return refusalReason(platformBudgetVerdict(ctx, s.Gateway, s.Pool, budget.USD)), nil
}

func runCeilingCredits(ctx context.Context, s *Service) (int64, error) {
	if s.Ledger == nil || s.Pool == nil {
		return 0, nil
	}
	budget, err := runBudgetIn(ctx, s.queries(), s.Deployment)
	if err != nil {
		return 0, err
	}
	credits, _ := s.Ledger.CreditsForUSD(budget.USD)
	return credits, nil
}

func capacityRefusal(ctx context.Context, s *Service, workspaceID pgtype.UUID) (string, error) {
	if s.Pool == nil {
		return "", nil
	}
	active, err := s.queries().CountActiveRuns(ctx, workspaceID)
	if err != nil {
		return "", err
	}
	if reason := refusalReason(ReasonWorkspaceConcurrency, runSlotVerdict(active)); reason != "" {
		return reason, nil
	}
	reader := policy.UsageReader{
		WorkspaceCreatedAt: s.WorkspaceCreatedAt,
		CountRuns:          quotaRunCounter(s.queries()),
	}
	return refusalReason(policy.EnforceQuota(ctx, reader, s.Quota, workspaceID)), nil
}

type CostEstimate struct {
	LowCredits     int64 `json:"low_credits"`
	TypicalCredits int64 `json:"typical_credits"`
	HighCredits    int64 `json:"high_credits"`

	Basis string `json:"basis"`
}

const (
	estimatedCostLowUSD     = 0.01
	estimatedCostTypicalUSD = 0.06
	estimatedCostHighUSD    = 0.30
)

const (
	baselineMedianUSD = 0.0566
	baselineMeanUSD   = 0.0702
	baselineMaxUSD    = 0.2367
)

var errNoCreditConversion = errors.New("run: no credit conversion wired; the pre-run screen cannot state a cost")

func runCostEstimate(ctx context.Context, l CreditLedger) (CostEstimate, error) {
	stats, err := l.RunCostStatistics(ctx)
	if err != nil || !stats.Reliable {
		return defaultCostEstimate(l.CreditsForUSD)
	}
	return CostEstimate{
		LowCredits:     stats.MedianCredits,
		TypicalCredits: stats.MedianCredits,
		HighCredits:    stats.ThresholdCredits,
		Basis: fmt.Sprintf(
			"估計值,非報價。來源:最近 %d 次試跑的實付分布(中位數 %d 點、九成五不超過 %d 點);"+
				"評估批次開始前也以每次試跑 %d 點估算。實際扣點以這個 Run 結算時的實付換算為準。",
			stats.SampleCount, stats.MedianCredits, stats.ThresholdCredits, stats.ThresholdCredits),
	}, nil
}

func defaultCostEstimate(credits func(float64) (int64, bool)) (CostEstimate, error) {
	conv := func(usd float64) (int64, error) {
		c, ok := credits(usd)
		if !ok {
			return 0, fmt.Errorf("run: cost estimate cannot be expressed in credits (%v USD)", usd)
		}
		return c, nil
	}
	low, err := conv(estimatedCostLowUSD)
	if err != nil {
		return CostEstimate{}, err
	}
	typical, err := conv(estimatedCostTypicalUSD)
	if err != nil {
		return CostEstimate{}, err
	}
	high, err := conv(estimatedCostHighUSD)
	if err != nil {
		return CostEstimate{}, err
	}
	median, err := conv(baselineMedianUSD)
	if err != nil {
		return CostEstimate{}, err
	}
	mean, err := conv(baselineMeanUSD)
	if err != nil {
		return CostEstimate{}, err
	}
	max, err := conv(baselineMaxUSD)
	if err != nil {
		return CostEstimate{}, err
	}
	return CostEstimate{
		LowCredits:     low,
		TypicalCredits: typical,
		HighCredits:    high,
		Basis: fmt.Sprintf(
			"估計值,非報價。來源:M2 基準試跑 45 個 Skill 各一次的閘道實付分布"+
				"(中位數 %d 點、平均 %d 點、最大 %d 點,mini 級模型)。"+
				"首次執行與重複執行因 prompt caching 可差約 8 倍,故為區間;"+
				"實際扣點以這個 Run 結算時的實付換算為準。",
			median, mean, max),
	}, nil
}

func (s *Service) store() ObjectStore { return s.Store }

func (s *Service) PermissionSummaryFor(
	ctx context.Context, workspaceID, skillID, versionID, testCaseID pgtype.UUID,
) (PermissionSummary, error) {
	if s.Ledger == nil {
		return PermissionSummary{}, errNoCreditConversion
	}
	permissions, err := s.readPermissions(ctx, workspaceID, skillID, versionID, testCaseID)
	if err != nil {
		return PermissionSummary{}, err
	}
	blocked, err := s.blockingReason(ctx, workspaceID, permissions.version, permissions.policy, permissions.scan)
	if err != nil {
		return PermissionSummary{}, err
	}
	ceiling, err := runCeilingCredits(ctx, s)
	if err != nil {
		return PermissionSummary{}, err
	}
	estimate, err := runCostEstimate(ctx, s.Ledger)
	if err != nil {
		return PermissionSummary{}, err
	}
	return PermissionSummary{
		Content:        permissions.content,
		Hash:           permissions.hash,
		EstimatedCost:  estimate,
		CeilingCredits: ceiling,
		Quota:          enforcedQuotaView(ctx, s, workspaceID),
		Blocked:        blocked,
		Notes:          s.summaryNotes(ctx, permissions.policy),
	}, nil
}

func (s *Service) readPermissions(
	ctx context.Context, workspaceID, skillID, versionID, testCaseID pgtype.UUID,
) (disclosedPermissions, error) {
	if s.Registry == nil {
		return disclosedPermissions{}, errRegistryReadNotConfigured
	}
	if err := s.requireTestLab(); err != nil {
		return disclosedPermissions{}, err
	}
	return s.permissionsFor(ctx, workspaceID, preflightTarget{
		skillID: skillID, versionID: versionID, testCaseID: testCaseID,
	}, nil)
}

type disclosedPermissions struct {
	content PermissionSummaryContent
	hash    string
	version VersionFacts
	policy  policySnapshot
	scan    packageScan
}

func (s *Service) versionFor(ctx context.Context, workspaceID, versionID pgtype.UUID, held *heldInputs) (VersionFacts, error) {
	if held != nil {
		return held.version, nil
	}
	version, found, err := s.Registry.Version(ctx, workspaceID, versionID)
	if !found && err == nil {
		return VersionFacts{}, ErrPreflightTargetNotFound
	}
	return version, err
}

// heldInputs carries what a caller already read: rows from its own transaction,
// so no second pool connection is taken, and the package scan and provider
// answers, so no network call is made while that transaction holds its locks.
type heldInputs struct {
	draft   testlab.Draft
	version VersionFacts
	live    liveFacts
}

type liveFacts struct {
	scan            packageScan
	injectedSecrets []string
	provider        ProviderSummary
}

func (s *Service) liveFactsFor(ctx context.Context, version VersionFacts, snap policySnapshot) liveFacts {
	return liveFacts{
		scan:            s.packageReport(ctx, version.stored()),
		injectedSecrets: s.injectedSecretsFor(ctx, snap),
		provider:        s.providerSummary(ctx, snap),
	}
}

func (s *Service) permissionsFor(
	ctx context.Context, workspaceID pgtype.UUID, target preflightTarget, held *heldInputs,
) (disclosedPermissions, error) {
	skillID, versionID, testCaseID := target.skillID, target.versionID, target.testCaseID
	version, err := s.versionFor(ctx, workspaceID, versionID, held)
	if err != nil {
		return disclosedPermissions{}, err
	}
	if skillID.Valid && version.SkillID != skillID {
		return disclosedPermissions{}, ErrNotFound
	}

	draft, err := s.testCaseDraftFor(ctx, workspaceID, skillID, testCaseID, held)
	if err != nil {
		return disclosedPermissions{}, err
	}

	snap := versionPolicy(s.Deployment, version)
	var live liveFacts
	if held != nil {
		live = held.live
	} else {
		live = s.liveFactsFor(ctx, version, snap)
	}
	scan := live.scan

	content := PermissionSummaryContent{
		SkillVersionID:    pgconv.UUIDString(version.ID),
		SkillContentHash:  version.ContentHash,
		TestCaseID:        pgconv.UUIDString(draft.TestCaseID),
		Datasets:          draft.Datasets,
		DatasetTotalBytes: draft.DatasetTotalBytes,
		Scripts:           scriptSummaryOf(scan),

		Tools: snap.disclosedTools(),

		MCPServers:      []string{},
		Network:         NetworkSummary{Mode: snap.Egress.Mode, Allow: egressAllowLines(snap.Egress.Allow)},
		InjectedSecrets: live.injectedSecrets,
		Provider:        live.provider,
		ResourceLimits:  snap.ResourceLimits,
	}

	body, err := json.Marshal(content)
	if err != nil {
		return disclosedPermissions{}, err
	}
	return disclosedPermissions{
		content: content, hash: textx.SHA256Hex(body), version: version, policy: snap, scan: scan,
	}, nil
}

func (p policySnapshot) disclosedTools() []string {
	tools := []string{"sandbox filesystem (/work, /out)", "sandbox shell"}
	if p.WebSearch {
		tools = append(tools, "公開資料搜尋（查詢送至搜尋供應商；查詢、來源網址與費用記入私人 Trace；計入本次 Run 預算）")
	}
	return tools
}

func (s *Service) testCaseDraftFor(
	ctx context.Context, workspaceID, skillID, testCaseID pgtype.UUID, held *heldInputs,
) (testlab.Draft, error) {
	var draft testlab.Draft
	if held != nil {
		draft = held.draft
	} else {
		var err error
		draft, err = s.TestLab.ReadDraft(ctx, workspaceID, testCaseID)
		if errors.Is(err, testlab.ErrNotFound) {
			return testlab.Draft{}, ErrPreflightTargetNotFound
		}
		if err != nil {
			return testlab.Draft{}, err
		}
	}
	if skillID.Valid && draft.SkillID != skillID {
		return testlab.Draft{}, ErrNotFound
	}
	return draft, nil
}

func enforcedQuotaView(ctx context.Context, s *Service, workspaceID pgtype.UUID) *policy.QuotaView {
	state, enforced, err := s.QuotaFor(ctx, workspaceID)
	if err != nil {
		slog.Warn("quota unavailable for the pre-run summary", "error", err)
		return nil
	}
	if !enforced {
		return nil
	}
	view := state.View()
	return &view
}

func (s *Service) summaryNotes(ctx context.Context, snap policySnapshot) []string {
	if !snap.reachesAModel() {
		return append([]string{noModelOutletNote}, permissionSummaryNotes...)
	}
	if s.sandboxesUnavailableNow(ctx, snap) {
		return append([]string{sandboxUnavailableNote}, permissionSummaryNotes...)
	}
	return permissionSummaryNotes
}

func (s *Service) sandboxesUnavailableNow(ctx context.Context, snap policySnapshot) bool {
	registry := s.providers()
	if len(registry.Providers) == 0 {
		return false
	}
	_, err := registry.Select(ctx, requirementsFromPolicy(snap, s.Deployment.Model))
	return errors.Is(err, ErrNoSandboxAvailableYet)
}

const noModelOutletNote = "這個部署沒有模型出路:Sandbox 連不到任何模型,因此現在開不了 Run。"

const sandboxUnavailableNote = "執行環境現在暫時不可用:沙箱正在重啟、被排空或連不上。" +
	"試跑仍然開得起來,它會留在佇列裡等,恢復之後自己開始,不必重按。"

var permissionSummaryNotes = []string{
	"預估成本是區間估計值,不是報價;實際費用以模型閘道記錄的實付金額為準。",

	"Token 上限可跑的輪數取決於每輪的工具呼叫次數(每次工具結果都會重送整個前綴):純對話約 15 輪,每輪 1 次工具呼叫約 7.7 輪,每輪 2 次約 5 輪。",
	"外部 MCP Server 不會連線;可用的工具以上方清單為準。",
	"Secrets 只顯示注入項目的名稱;實際值是每個 Run 專屬的短效憑證,不會出現在任何畫面、Log 或 Trace。",
	"網路為預設封鎖,允許清單為空表示 Sandbox 不能連出任何位址。",
	"以上任何一項變更(例如換一份 Dataset)都會產生新的摘要,必須重新確認才能開始 Run。",
}

func scriptSummaryOf(scan packageScan) ScriptSummary {
	if !scan.scanned {
		return ScriptSummary{Status: "unavailable", Findings: []string{}}
	}
	findings := []string{}
	for _, f := range scan.report.Findings {
		if f.Code == "script-file" || f.Code == "embedded-script" {
			findings = append(findings, f.Code+": "+f.Path)
		}
	}

	sort.Strings(findings)
	if len(findings) == 0 {
		return ScriptSummary{Status: "none", Findings: findings}
	}
	return ScriptSummary{Status: "present", Findings: findings}
}

func (s *Service) providerSummary(ctx context.Context, policy policySnapshot) ProviderSummary {
	registry := s.providers()
	if len(registry.Providers) == 0 {
		return ProviderSummary{Name: providerUnassigned}
	}
	placement, err := registry.Select(ctx, requirementsFromPolicy(policy, s.Deployment.Model))
	if err != nil {
		return ProviderSummary{Name: providerUnassigned}
	}
	p, capability, profile := placement.Provider, placement.Capability, placement.Profile
	return ProviderSummary{
		Name:                       p.Name(),
		IsolationStrength:          capability.Isolation.Strength,
		Rootless:                   capability.Isolation.Rootless,
		Runtime:                    profile.Runtime,
		RuntimeVersion:             profile.RuntimeVersion,
		DetachedDescendantsSurvive: detachedDescendantsSurvive(capability),
	}
}

func detachedDescendantsSurvive(c ProviderCapability) bool {
	return c.Isolation.ReapsDetachedDescendants != nil && !*c.Isolation.ReapsDetachedDescendants
}

type PermissionConfirmation struct {
	SummaryHash string
	ConfirmedAt *time.Time
}

type confirmedPreflightResponse struct {
	Confirmed   bool   `json:"confirmed"`
	SummaryHash string `json:"summary_hash"`
	ConfirmedAt string `json:"confirmed_at"`
}

type ConfirmPermissionsParams struct {
	Actor       pgtype.UUID
	SkillID     pgtype.UUID
	VersionID   pgtype.UUID
	TestCaseID  pgtype.UUID
	SummaryHash string
}

func (s *Service) ConfirmPermissions(
	ctx context.Context, workspaceID pgtype.UUID, p ConfirmPermissionsParams,
) (PermissionConfirmation, error) {
	actor, versionID, testCaseID, hash := p.Actor, p.VersionID, p.TestCaseID, p.SummaryHash
	permissions, err := s.readPermissions(ctx, workspaceID, p.SkillID, versionID, testCaseID)
	if err != nil {
		return PermissionConfirmation{}, err
	}
	if hash != permissions.hash {
		return PermissionConfirmation{}, ErrPermissionsNotConfirmed
	}

	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return PermissionConfirmation{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := s.queries().WithTx(tx)

	row, err := q.ConfirmRunPermissions(ctx, gen.ConfirmRunPermissionsParams{
		WorkspaceID: workspaceID, SkillVersionID: versionID, TestCaseID: testCaseID,
		SummaryHash: hash, ConfirmedBy: actor,
	})
	if err != nil {
		return PermissionConfirmation{}, err
	}
	if err := audit.Log(ctx, tx, audit.Event{
		Actor: actor, Workspace: workspaceID, Action: audit.ActionRunPermissionsConfirm,
		ResourceType: audit.ResourceTestCase, ResourceID: testCaseID,
		Metadata: map[string]any{"summary_hash": hash, "skill_version_id": pgconv.UUIDString(versionID)},
	}); err != nil {
		return PermissionConfirmation{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return PermissionConfirmation{}, err
	}
	return permissionConfirmation(row), nil
}

func permissionConfirmation(row gen.RunPermissionConfirmation) PermissionConfirmation {
	return PermissionConfirmation{SummaryHash: row.SummaryHash, ConfirmedAt: pgconv.TimePtr(row.ConfirmedAt)}
}

func (s *Service) requirePermissionConfirmation(ctx context.Context, q *gen.Queries, p CreateParams, held heldInputs) error {
	if s.Ledger == nil {
		return errNoCreditConversion
	}
	permissions, err := s.permissionsFor(ctx, p.WorkspaceID,
		preflightTarget{skillID: p.SkillID, versionID: p.VersionID, testCaseID: p.TestCaseID},
		&held)
	if err != nil {
		return err
	}
	if p.ConfirmedSummaryHash != permissions.hash {
		return refused(ReasonPermissionsUnconfirmed,
			fmt.Errorf("%w: the permissions changed since it was confirmed", ErrPermissionsNotConfirmed))
	}
	_, err = q.GetRunPermissionConfirmation(ctx, gen.GetRunPermissionConfirmationParams{
		WorkspaceID: p.WorkspaceID, SkillVersionID: p.VersionID, TestCaseID: p.TestCaseID,
		SummaryHash: permissions.hash,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return refused(ReasonPermissionsUnconfirmed, ErrPermissionsNotConfirmed)
	}
	return err
}

func (h *Handler) Preflight(w http.ResponseWriter, r *http.Request) {
	ws, _, ok := h.workspace(w, r)
	if !ok {
		return
	}
	target, ok := preflightIDs(w, r, r.URL.Query().Get("version_id"), r.URL.Query().Get("test_case_id"))
	if !ok {
		return
	}
	summary, err := h.Svc.PermissionSummaryFor(r.Context(), ws.ID, target.skillID, target.versionID, target.testCaseID)
	if errors.Is(err, ErrNotFound) || errors.Is(err, ErrPreflightTargetNotFound) {
		httpx.WriteError(w, http.StatusNotFound, notFoundMessage(err))
		return
	}
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "permission summary failed")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, summary)
}

func (h *Handler) ConfirmPreflight(w http.ResponseWriter, r *http.Request) {
	ws, user, ok := h.workspace(w, r)
	if !ok {
		return
	}
	var body struct {
		VersionID   string `json:"version_id"`
		TestCaseID  string `json:"test_case_id"`
		SummaryHash string `json:"summary_hash"`
	}
	if !httpx.DecodeJSON(w, r, maxRequestBodyBytes, &body, "body must be JSON with version_id, test_case_id and summary_hash") {
		return
	}
	target, ok := preflightIDs(w, r, body.VersionID, body.TestCaseID)
	if !ok {
		return
	}
	row, err := h.Svc.ConfirmPermissions(r.Context(), ws.ID, ConfirmPermissionsParams{
		Actor: user.ID, SkillID: target.skillID, VersionID: target.versionID, TestCaseID: target.testCaseID,
		SummaryHash: body.SummaryHash,
	})
	switch {
	case errors.Is(err, ErrNotFound) || errors.Is(err, ErrPreflightTargetNotFound):
		httpx.WriteError(w, http.StatusNotFound, notFoundMessage(err))
		return

	case errors.Is(err, ErrPermissionsNotConfirmed):
		httpx.WriteError(w, http.StatusUnprocessableEntity, messagePermissionSummaryChanged)
		return
	case err != nil:
		httpx.WriteError(w, http.StatusInternalServerError, "confirmation failed")
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, confirmedPreflightResponse{
		Confirmed: true, SummaryHash: row.SummaryHash, ConfirmedAt: formatTime(row.ConfirmedAt),
	})
}

type preflightTarget struct {
	skillID    pgtype.UUID
	versionID  pgtype.UUID
	testCaseID pgtype.UUID
}

func preflightIDs(w http.ResponseWriter, r *http.Request, version, testCase string) (target preflightTarget, ok bool) {
	if target.skillID, ok = httpx.PathUUID(w, r, "id", messageRunNotFound); !ok {
		return target, false
	}
	if target.versionID.Scan(version) != nil || target.testCaseID.Scan(testCase) != nil {
		httpx.WriteError(w, http.StatusBadRequest, "version_id and test_case_id must be UUIDs")
		return target, false
	}
	return target, true
}

func refusalReason(reason string, refused error) string {
	if refused == nil {
		return ""
	}
	return reason
}
