package apiserver_test

import (
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/ArthurC02/skillhub/apps/platform/internal/entrypoint/api/apiserver"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/audit"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/evidence"
)

type auditCase struct {
	records []string
	exempt  string
}

func records(actions ...string) auditCase { return auditCase{records: actions} }

func exempt(reason string) auditCase { return auditCase{exempt: reason} }

var writeRouteAudits = map[string]auditCase{
	"POST /auth/logout":        records(audit.ActionLogout),
	"POST /auth/dev/login":     records(audit.ActionLogin),
	"DELETE /me":               records(audit.ActionAccountDeleteAsk),
	"POST /me/deletion/cancel": records(audit.ActionAccountDeleteStop),

	"POST /feedback":                       exempt("stores the caller's own feedback message, which is itself the record"),
	"POST " + trace.IngestPath + "{token}": exempt("appends trace events from a sandbox holding a signed token to the run's own trace"),

	"POST /skills/import/upload": records(audit.ActionSkillImport),
	"POST /skills/import/url":    records(audit.ActionSkillImport),
	"POST /skills/generate":      records(audit.ActionSkillImport, audit.ActionSkillGenerateFailed),

	"POST /creation-sessions":                      exempt("opens the caller's own drafting session; no skill exists yet"),
	"POST /creation-sessions/{session_id}/actions": records(audit.ActionSkillImport, audit.ActionSkillFork),

	"POST /api/skills/search":         exempt("reads the catalog; the body only carries the search query"),
	"POST /api/skills/search/reasons": exempt("reads the catalog and explains matches; no user content changes"),

	"POST /skills/{id}/fork":     records(audit.ActionSkillFork),
	"POST /skills/{id}/versions": records(audit.ActionSkillVersionCreate),
	"DELETE /skills/{id}":        records(audit.ActionSkillDelete),

	"POST /skills/{id}/publication":                      records(audit.ActionPublicationRelease),
	"DELETE /skills/{id}/publication":                    records(audit.ActionPublicationDelist),
	"POST /me/publisher":                                 records(audit.ActionPublisherRegister),
	"POST /me/bundles":                                   records(audit.ActionBundleVersionCreate),
	"POST /me/bundles/{name}/export":                     exempt("builds a package from the caller's own bundle; fetching it is audited as a download"),
	"POST /me/bundles/{name}/publication":                records(audit.ActionPublicationRelease),
	"DELETE /me/bundles/{name}/publication":              records(audit.ActionPublicationDelist),
	"POST /publications/{publisher}/{name}/acquisitions": exempt("builds a package of a published release for the caller; fetching it is audited as a download"),

	"POST /skills/{id}/takedown": records(audit.ActionSkillTakedown),
	"POST /skills/{id}/restore":  records(audit.ActionSkillRestore),
	"PUT /skills/{id}/category":  exempt("changes only the browsing category of the caller's own skill"),

	"PUT /admin/skills/{id}/restriction":    records(audit.ActionSkillRestrict),
	"DELETE /admin/skills/{id}/restriction": records(audit.ActionSkillUnrestrict),
	"PUT /admin/skills/{id}/redistribution": records(audit.ActionSkillRedistribution),

	"PUT /admin/skill-versions/{id}/suspension":    records(audit.ActionSkillVersionSuspend),
	"DELETE /admin/skill-versions/{id}/suspension": records(audit.ActionSkillVersionResume),

	"PUT /admin/skills/{id}/tier":        records(audit.ActionSkillCuration),
	"PUT /admin/skills/{id}/takedown":    records(audit.ActionSkillTakedown),
	"DELETE /admin/skills/{id}/takedown": records(audit.ActionSkillRestore),

	"POST /admin/publications/{publisher}/{name}/exposure": records(audit.ActionExposureReview),
	"POST /admin/credits/{workspace_id}/grants":            records(audit.ActionCreditGrant),

	"PUT /admin/dispatch/halt":                      records(audit.ActionDispatchHalt),
	"DELETE /admin/dispatch/halt":                   records(audit.ActionDispatchResume),
	"PUT /admin/dispatch/maintenance/{provider}":    records(audit.ActionDispatchHalt),
	"DELETE /admin/dispatch/maintenance/{provider}": records(audit.ActionDispatchResume),
	"POST /admin/accounts/{user_id}/erasure":        records(audit.ActionAccountErasureExpedite),

	"PUT /admin/model-budgets/{kind}":    records(audit.ActionModelBudgetSet),
	"DELETE /admin/model-budgets/{kind}": records(audit.ActionModelBudgetSet),

	"POST /admin/evaluation/graders":               records(audit.ActionGraderVersionCreate),
	"POST /admin/evaluation/graders/{id}/versions": records(audit.ActionGraderVersionCreate),
	"POST /admin/mcp-tools":                        records(audit.ActionMCPToolAdd),
	"POST /admin/mcp-tools/{id}/retire":            records(audit.ActionMCPToolRetire),

	"PUT /admin/settings/judge-panel":               records(audit.ActionEvaluationSettingsSet),
	"PUT /admin/settings/injection-check":           records(audit.ActionEvaluationSettingsSet),
	"PUT /admin/settings/reflection-candidates":     records(audit.ActionEvaluationSettingsSet),
	"PUT /admin/settings/runs/continuation-rounds":  records(audit.ActionRunSettingsSet),
	"PUT /admin/settings/runs/model-budget":         records(audit.ActionRunSettingsSet),
	"DELETE /admin/settings/runs/model-budget":      records(audit.ActionRunSettingsSet),
	"PUT /admin/settings/runs/tokens-per-minute":    records(audit.ActionRunSettingsSet),
	"DELETE /admin/settings/runs/tokens-per-minute": records(audit.ActionRunSettingsSet),

	"PUT /admin/agents/{name}/enabled":   records(audit.ActionAgentEnable, audit.ActionAgentDisable),
	"PUT /admin/agents/{name}/spend-cap": records(audit.ActionAgentSpendCapSet),
	"PUT /admin/agents/brake":            records(audit.ActionAgentBrakeEngage),
	"DELETE /admin/agents/brake":         records(audit.ActionAgentBrakeRelease),
	"PUT /admin/agents/findings/{id}/status": records(audit.ActionFindingAcknowledge, audit.ActionFindingResolve,
		audit.ActionFindingDismiss, audit.ActionFindingReopen),
	"PUT /admin/agents/proposals/{id}/decision": records(audit.ActionProposalApprove, audit.ActionProposalReject),

	"POST /test-cases/suggest":                       exempt("asks a model for test case proposals and saves none"),
	"POST /test-cases":                               exempt("creates a test case draft in the caller's own workspace"),
	"POST /runs/{id}/test-case":                      exempt("copies the caller's own run input into a new test case draft"),
	"PATCH /test-cases/{id}":                         exempt("edits the caller's own test case draft; runs keep their own frozen snapshot"),
	"DELETE /test-cases/{id}":                        records(audit.ActionTestCaseDelete),
	"POST /test-cases/{id}/criteria":                 exempt("edits the caller's own test case draft; runs keep their own frozen snapshot"),
	"POST /test-cases/{id}/criteria/suggest":         exempt("asks a model for criteria proposals and saves none"),
	"PATCH /test-cases/{id}/criteria/{criterionId}":  exempt("edits the caller's own test case draft; runs keep their own frozen snapshot"),
	"DELETE /test-cases/{id}/criteria/{criterionId}": records(audit.ActionCriterionDelete),
	"POST /test-cases/{id}/datasets":                 records(audit.ActionDatasetUpload),
	"DELETE /test-cases/{id}/datasets/{datasetId}":   records(audit.ActionDatasetDelete),

	"POST /skills/{id}/runs/preflight/confirm": records(audit.ActionRunPermissionsConfirm),
	"POST /skills/{id}/runs":                   records(audit.ActionRunCreate, audit.ActionRunRefused),
	"POST /runs/{id}/cancel":                   records(audit.ActionRunCancelAsk),
	"POST /runs/{id}/continuations":            records(audit.ActionRunCreate, audit.ActionRunRefused),
	"DELETE /runs/{id}/artifacts/{artifactId}": records(audit.ActionArtifactDelete),

	"POST /evaluation/graders":                    records(audit.ActionGraderVersionCreate),
	"POST /evaluation/graders/{id}/versions":      records(audit.ActionGraderVersionCreate),
	"PUT /runs/{id}/evaluation/feedback":          exempt("stores the caller's own opinion of an evaluation, without changing its verdict"),
	"PUT /suggestions/{id}/decision":              exempt("marks a suggestion on the caller's own run; applying it is audited as a new version"),
	"POST /skills/{id}/versions/from-suggestions": records(audit.ActionSkillVersionCreate),

	"POST /skills/{id}/evaluation-batches":                  records(audit.ActionRunCreate, audit.ActionRunRefused),
	"POST /skills/{id}/evaluation-batches/{batchId}/resume": exempt("unpauses the caller's own batch; each run it starts is audited"),
	"POST /skills/{id}/evaluation-batches/{batchId}/reflections": exempt(
		"records model advice about the caller's own batch; no skill or run changes"),
	"POST /skills/{id}/evaluation-batches/{batchId}/reflections/{reflectionId}/evaluate": records(
		audit.ActionSkillVersionCreate, audit.ActionRunCreate),
	"POST /skills/{id}/evaluation-batches/{batchId}/reflections/{reflectionId}/adopt": records(
		audit.ActionSkillVersionAdopt),

	"POST /skills/{id}/versions/{versionId}/packaging": exempt("builds a package for the caller; fetching it is audited as a download"),
	"DELETE /downloads/{artifactId}":                   records(audit.ActionArtifactDelete),
}

var auditActionRE = regexp.MustCompile(`(?m)^\s*Action\w+\s*=\s*"([^"]+)"`)

func declaredAuditActions(t *testing.T) map[string]bool {
	t.Helper()
	src, err := os.ReadFile("../../../foundation/observability/audit/audit.go")
	if err != nil {
		t.Fatal(err)
	}
	declared := map[string]bool{}
	for _, m := range auditActionRE.FindAllStringSubmatch(string(src), -1) {
		declared[m[1]] = true
	}
	if len(declared) == 0 {
		t.Fatal("no audit action found in audit.go; the scan is broken")
	}
	return declared
}

func TestEveryMountedWriteRouteSaysWhatItAudits(t *testing.T) {
	t.Parallel()
	unmatched := make(map[string]bool, len(writeRouteAudits))
	for pattern := range writeRouteAudits {
		unmatched[pattern] = true
	}
	for _, pattern := range mountedPatterns(t) {
		switch method, _, _ := strings.Cut(pattern, " "); method {
		case "POST", "PUT", "PATCH", "DELETE":
			if !unmatched[pattern] {
				t.Errorf("write route %q has no entry in writeRouteAudits; "+
					"name the audit action it records or the reason it needs none", pattern)
			}
			delete(unmatched, pattern)
		}
	}
	for pattern := range unmatched {
		t.Errorf("writeRouteAudits covers %q, which is not a mounted write route", pattern)
	}
}

func TestEveryAuditCoverageEntryNamesAKnownActionOrAReason(t *testing.T) {
	t.Parallel()
	declared := declaredAuditActions(t)
	for pattern, entry := range writeRouteAudits {
		if (len(entry.records) == 0) == (strings.TrimSpace(entry.exempt) == "") {
			t.Errorf("%q needs either audit actions or a reason, and not both", pattern)
		}
		for _, action := range entry.records {
			if !declared[action] {
				t.Errorf("%q names %q, which audit.go does not declare", pattern, action)
			}
		}
	}
}

func TestEveryAdminWriteAppearsInTheOperatorLog(t *testing.T) {
	t.Parallel()
	listed := slices.Concat(apiserver.OperatorActions.Actions, apiserver.OperatorActions.ScopedActions)
	checked := 0
	for route, audits := range writeRouteAudits {
		if !strings.Contains(route, " /admin/") {
			continue
		}
		for _, action := range audits.records {
			checked++
			if !slices.Contains(listed, action) {
				t.Errorf("%s records %q, which the operator log leaves out", route, action)
			}
		}
	}
	if checked == 0 {
		t.Fatal("no admin write route was checked")
	}
}
