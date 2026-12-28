package apiserver

import (
	"net/http"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/metrics"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/envx"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/httpx"
	"github.com/ArthurC02/skillhub/apps/platform/internal/product/learning"
	"github.com/ArthurC02/skillhub/apps/platform/internal/product/operations"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/admission"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/admission/mcptools"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/delivery"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/discovery"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/library"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/library/governance"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/publishing"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/batch"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/design"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/evidence"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/improvement"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/improvement/checks"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/improvement/evalsettings"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/improvement/reflection"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/integration/modelbudget"
)

type Deps struct {
	Creation        *creationHandler
	CreationExposed bool
	Auth            *identity.Handler
	Importer        *ingest.Handler
	Search          *catalog.Handler
	Registry        *registry.Handler
	Governance      *governance.Handler
	TestLab         *testlab.Handler
	Runs            *run.Handler
	Trace           *trace.Handler
	Eval            *eval.Handler
	EvalBatches     *batch.BatchHandler
	Reflections     *reflection.Handler
	Graders         *eval.GraderHandler
	MCPTools        *mcptools.Service
	Packaging       *packaging.Handler
	Publishing      *publishing.Handler
	Activity        *activityHandler

	Credits *creditsHandler

	OperatorAudit *operatorAuditHandler

	ModelBudgets *modelbudget.Handler

	Agents *operations.Handler

	Settings *evalsettings.Handler

	RunSettings *run.SettingsHandler

	Trends *trendsHandler

	Analytics *analytics.Handler

	Limits *httpx.RateLimiter

	AppURL string

	GenerateExposed bool

	Readiness *envx.Registry

	CleanMode bool
}

func NewRouter(d Deps) http.Handler {
	mux := http.NewServeMux()

	mux.Handle("GET /healthz", newGeneratedHealthHandler())
	mux.HandleFunc("GET /readyz", readinessHandler(d))
	d.Auth.LimitLogin = func(next http.HandlerFunc) http.HandlerFunc { return limited(d, "auth_login", next) }
	d.Auth.Mount(mux)

	mountAdmissionRoutes(mux, d)
	mountCreationRoutes(mux, d)
	mountCatalogRoutes(mux, d)
	mountLibraryRoutes(mux, d)
	mountPublishingRoutes(mux, d)
	mountOwnerGovernanceRoutes(mux, d)
	mountOperatorRoutes(mux, d)
	mountDispatchRoutes(mux, d)
	mountPlatformAgentRoutes(mux, d)
	mountTestLabRoutes(mux, d)
	mountRunRoutes(mux, d)
	mountEvaluationRoutes(mux, d)
	mountPackagingRoutes(mux, d)
	mux.HandleFunc("GET /me/activity", d.Auth.RequireSession(d.Activity.List))

	mux.HandleFunc("POST /feedback", d.Auth.RequireSession(limited(d, metrics.RouteFeedback, d.Analytics.Feedback)))
	mux.HandleFunc("GET /policy/data-retention", d.Analytics.DataRetention)
	mux.HandleFunc("POST "+trace.IngestPath+"{token}", d.Trace.Ingest)

	return httpx.LogServerErrors(timedRoutes(mux, d.Analytics.Svc.Sessions(httpx.SameOriginWrites(mux, d.AppURL))))
}

func mountAdmissionRoutes(mux *http.ServeMux, d Deps) {
	auth := d.Auth

	mux.HandleFunc("GET /skills/import/limits", auth.RequireSession(d.Importer.Limits))
	mux.HandleFunc("POST /skills/import/upload", auth.RequireSession(limited(d, metrics.RouteImportUpload, d.Importer.Upload)))
	mux.HandleFunc("POST /skills/import/url", auth.RequireSession(limited(d, metrics.RouteImportURL, d.Importer.ImportURL)))

	if d.GenerateExposed {

		mux.HandleFunc("POST /skills/generate", auth.RequireSession(limited(d, metrics.RouteGenerate, auth.RequireInvited(d.Importer.Generate))))

		mux.HandleFunc("GET /skills/generate/failures",
			auth.RequireSession(auth.RequireInvited(d.Importer.GenerateFailures)))
		if d.Importer.Svc.GenerateQuota.Enforced() {
			mux.HandleFunc("GET /skills/generate/allowance",
				auth.RequireSession(auth.RequireInvited(d.Importer.GenerateAllowance)))
		}
	}
}

func mountCreationRoutes(mux *http.ServeMux, d Deps) {
	auth := d.Auth

	if d.GenerateExposed && d.CreationExposed && d.Creation != nil {
		mux.HandleFunc("GET /creation-sessions", auth.RequireSession(auth.RequireInvited(d.Creation.List)))
		mux.HandleFunc("POST /creation-sessions", auth.RequireSession(limited(d, metrics.RouteGenerate, auth.RequireInvited(d.Creation.Create))))
		mux.HandleFunc("GET /creation-sessions/{session_id}", auth.RequireSession(auth.RequireInvited(d.Creation.Get)))

		mux.HandleFunc("GET /creation-sessions/{session_id}/events", auth.RequireSession(auth.RequireInvited(d.Creation.Stream)))
		mux.HandleFunc("GET /creation-sessions/{session_id}/trace", auth.RequireSession(auth.RequireInvited(d.Creation.Trace)))
		mux.HandleFunc("POST /creation-sessions/{session_id}/actions", auth.RequireSession(limited(d, metrics.RouteGenerate, auth.RequireInvited(d.Creation.Act))))
		mux.HandleFunc("GET /creation-sessions/limits", auth.RequireSession(auth.RequireInvited(d.Creation.Limits)))
	}
}

func mountCatalogRoutes(mux *http.ServeMux, d Deps) {
	auth := d.Auth

	mux.HandleFunc("GET /api/skills/search", auth.OptionalSession(limited(d, metrics.RoutePublicSearch, d.Search.PublicSearch)))
	mux.HandleFunc("POST /api/skills/search", auth.OptionalSession(limited(d, metrics.RoutePublicSearch, d.Search.CorrectedSearch)))
	mux.HandleFunc("POST /api/skills/search/reasons", auth.OptionalSession(limited(d, metrics.RouteSearchReasons, d.Search.PublicMatchReasons)))

	mux.HandleFunc("GET /api/skills/catalog", auth.OptionalSession(limited(d, metrics.RouteCatalog, httpx.Revalidated(httpx.SharedBriefly, d.Search.BrowseCatalog))))

	mux.HandleFunc("GET /api/skills/{id}", auth.OptionalSession(httpx.Revalidated(httpx.PrivateFresh, d.Search.SkillDetail)))
	mux.HandleFunc("GET /api/skills/{id}/files", auth.OptionalSession(httpx.Revalidated(httpx.PrivateFresh, d.Search.SkillFiles)))

	mux.HandleFunc("GET /skills/search", auth.RequireSession(d.Search.Search))
}

func mountLibraryRoutes(mux *http.ServeMux, d Deps) {
	auth := d.Auth

	mux.HandleFunc("GET /skills", auth.RequireSession(d.Registry.List))

	mux.HandleFunc("POST /skills/{id}/fork", auth.RequireSession(auth.RequireInvited(d.Registry.Fork)))
	mux.HandleFunc("POST /skills/{id}/versions", auth.RequireSession(limited(d, metrics.RouteImportUpload, d.Importer.SaveVersion)))

	mux.HandleFunc("GET /skills/{id}/versions", auth.RequireSession(d.Registry.Versions))
	mux.HandleFunc("GET /skills/{id}/diff", auth.RequireSession(d.Registry.Diff))
	mux.HandleFunc("DELETE /skills/{id}", auth.RequireSession(d.Registry.Delete))
}

func mountPublishingRoutes(mux *http.ServeMux, d Deps) {
	auth := d.Auth

	mux.HandleFunc("GET /skills/{id}/publication", auth.RequireSession(d.Publishing.OwnPublication))
	mux.HandleFunc("POST /skills/{id}/publication", auth.RequireSession(d.Publishing.Publish))
	mux.HandleFunc("DELETE /skills/{id}/publication", auth.RequireSession(d.Publishing.Delist))
	mux.HandleFunc("GET /me/publisher", auth.RequireSession(d.Publishing.OwnPublisher))
	mux.HandleFunc("POST /me/publisher", auth.RequireSession(d.Publishing.RegisterPublisher))
	mux.HandleFunc("GET /me/publications", auth.RequireSession(d.Publishing.OwnPublications))
	mux.HandleFunc("GET /me/bundles", auth.RequireSession(d.Publishing.OwnBundles))
	mux.HandleFunc("GET /me/bundles/overview", auth.RequireSession(d.Publishing.OwnBundleOverview))
	mux.HandleFunc("POST /me/bundles", auth.RequireSession(d.Publishing.CreateBundleVersion))
	mux.HandleFunc("POST /me/bundles/{name}/export", auth.RequireSession(auth.RequireInvited(d.Publishing.ExportBundle)))
	mux.HandleFunc("GET /me/bundles/{name}/publication", auth.RequireSession(d.Publishing.OwnBundlePublication))
	mux.HandleFunc("POST /me/bundles/{name}/publication", auth.RequireSession(d.Publishing.PublishBundle))
	mux.HandleFunc("DELETE /me/bundles/{name}/publication", auth.RequireSession(d.Publishing.DelistBundle))
	mux.HandleFunc("GET /publications/{publisher}/{name}", auth.OptionalSession(httpx.Revalidated(httpx.PrivateFresh, d.Publishing.PublicPublication)))
	mux.HandleFunc("POST /publications/{publisher}/{name}/acquisitions",
		auth.RequireSession(publicationDownloadGate(d, d.Publishing.Acquire)))
}

func mountOwnerGovernanceRoutes(mux *http.ServeMux, d Deps) {
	auth := d.Auth

	mux.HandleFunc("POST /skills/{id}/takedown", auth.RequireSession(d.Registry.Takedown))
	mux.HandleFunc("POST /skills/{id}/restore", auth.RequireSession(d.Registry.Restore))

	mux.HandleFunc("PUT /skills/{id}/category", auth.RequireSession(d.Registry.SetCategory))
}

func mountDispatchRoutes(mux *http.ServeMux, d Deps) {
	auth := d.Auth

	mux.HandleFunc("GET /admin/dispatch", auth.RequireOperator(d.Runs.Halts))
	mux.HandleFunc("PUT /admin/dispatch/halt", auth.RequireOperator(d.Runs.DeclareHalt))
	mux.HandleFunc("DELETE /admin/dispatch/halt", auth.RequireOperator(d.Runs.LiftHalt))
	mux.HandleFunc("GET /admin/dispatch/maintenance", auth.RequireOperator(d.Runs.Maintenance))
	mux.HandleFunc("PUT /admin/dispatch/maintenance/{provider}", auth.RequireOperator(d.Runs.BeginMaintenance))
	mux.HandleFunc("DELETE /admin/dispatch/maintenance/{provider}", auth.RequireOperator(d.Runs.EndMaintenance))
}

func mountOperatorRoutes(mux *http.ServeMux, d Deps) {
	auth := d.Auth

	mux.HandleFunc("PUT /admin/skills/{id}/restriction", auth.RequireOperator(d.Governance.SetRestriction))
	mux.HandleFunc("DELETE /admin/skills/{id}/restriction", auth.RequireOperator(d.Governance.ClearRestriction))

	mux.HandleFunc("PUT /admin/skill-versions/{id}/suspension", auth.RequireOperator(d.Governance.SuspendVersion))
	mux.HandleFunc("DELETE /admin/skill-versions/{id}/suspension", auth.RequireOperator(d.Governance.LiftVersionSuspension))

	mux.HandleFunc("PUT /admin/skills/{id}/redistribution", auth.RequireOperator(d.Governance.SetRedistribution))
	mux.HandleFunc("PUT /admin/skills/{id}/tier", auth.RequireOperator(d.Governance.SetCurationTier))

	mux.HandleFunc("PUT /admin/skills/{id}/takedown", auth.RequireOperator(d.Governance.Takedown))
	mux.HandleFunc("DELETE /admin/skills/{id}/takedown", auth.RequireOperator(d.Governance.LiftTakedown))

	mux.HandleFunc("GET /admin/exposure-reviews", auth.RequireOperator(d.Publishing.ExposureQueue))
	mux.HandleFunc("GET /admin/publications/{publisher}/{name}/exposure", auth.RequireOperator(d.Publishing.ExposureCase))
	mux.HandleFunc("POST /admin/publications/{publisher}/{name}/exposure", auth.RequireOperator(d.Publishing.ReviewExposure))

	if d.Credits != nil {
		mux.HandleFunc("POST /admin/credits/{workspace_id}/grants", auth.RequireOperator(d.Credits.Grant))
		mux.HandleFunc("GET /admin/credits/{workspace_id}", auth.RequireOperator(d.Credits.Account))
		mux.HandleFunc("GET /admin/cost-statistics", auth.RequireOperator(d.Credits.CostStatistics))
		mux.HandleFunc("GET /admin/trends/cost", auth.RequireOperator(d.Trends.Cost))
		mux.HandleFunc("GET /admin/trends/credits", auth.RequireOperator(d.Trends.CreditMovement))
	}

	mux.HandleFunc("GET /admin/accounts", auth.RequireOperator(auth.LookupAccount))
	mux.HandleFunc("POST /admin/accounts/{user_id}/erasure", auth.RequireOperator(auth.ExpediteErasure))
	mux.HandleFunc("GET /admin/rosters", auth.RequireOperator(auth.Rosters))
	mux.HandleFunc("GET /admin/skills", auth.RequireOperator(d.Governance.FindSkillsForGovernance))
	mux.HandleFunc("GET /admin/audit-log", auth.RequireOperator(d.OperatorAudit.List))
	mux.HandleFunc("GET /admin/model-budgets", auth.RequireOperator(d.ModelBudgets.List))
	mux.HandleFunc("PUT /admin/model-budgets/{kind}", auth.RequireOperator(d.ModelBudgets.Set))
	mux.HandleFunc("DELETE /admin/model-budgets/{kind}", auth.RequireOperator(d.ModelBudgets.Clear))
	mux.HandleFunc("GET /admin/settings", auth.RequireOperator(d.Settings.Get))
	mux.HandleFunc("GET /admin/evaluation/graders", auth.RequireOperator(d.Graders.ListPlatformGraders))
	mux.HandleFunc("POST /admin/evaluation/graders", auth.RequireOperator(d.Graders.CreatePlatformGrader))
	mux.HandleFunc("POST /admin/evaluation/graders/{id}/versions", auth.RequireOperator(d.Graders.RevisePlatformGrader))
	mux.HandleFunc("GET /admin/mcp-tools", auth.RequireOperator(d.MCPTools.ListTools))
	mux.HandleFunc("POST /admin/mcp-tools", auth.RequireOperator(d.MCPTools.AddTool))
	mux.HandleFunc("POST /admin/mcp-tools/{id}/retire", auth.RequireOperator(d.MCPTools.RetireTool))
	mux.HandleFunc("PUT /admin/settings/judge-panel", auth.RequireOperator(d.Settings.SetJudgePanel))
	mux.HandleFunc("PUT /admin/settings/injection-check", auth.RequireOperator(d.Settings.SetInjectionCheck))
	mux.HandleFunc("PUT /admin/settings/reflection-candidates", auth.RequireOperator(d.Settings.SetReflectionCandidates))
	mux.HandleFunc("GET /admin/settings/runs", auth.RequireOperator(d.RunSettings.Get))
	mux.HandleFunc("PUT /admin/settings/runs/continuation-rounds", auth.RequireOperator(d.RunSettings.SetContinuationRounds))
	mux.HandleFunc("PUT /admin/settings/runs/model-budget", auth.RequireOperator(d.RunSettings.SetRunModelBudget))
	mux.HandleFunc("DELETE /admin/settings/runs/model-budget", auth.RequireOperator(d.RunSettings.ClearRunModelBudget))
	mux.HandleFunc("PUT /admin/settings/runs/tokens-per-minute", auth.RequireOperator(d.RunSettings.SetRunTokensPerMinute))
	mux.HandleFunc("DELETE /admin/settings/runs/tokens-per-minute", auth.RequireOperator(d.RunSettings.ClearRunTokensPerMinute))
	mux.HandleFunc("GET /admin/trends/runs", auth.RequireOperator(d.Trends.Runs))
	mux.HandleFunc("GET /admin/trends/funnel", auth.RequireOperator(d.Trends.Funnel))
	mux.HandleFunc("GET /admin/trends/journeys", auth.RequireOperator(d.Trends.Journeys))
	mux.HandleFunc("GET /admin/trends/operator-actions", auth.RequireOperator(d.Trends.OperatorActions))
}

func mountPlatformAgentRoutes(mux *http.ServeMux, d Deps) {
	auth := d.Auth

	mux.HandleFunc("GET /admin/agents", auth.RequireOperator(d.Agents.List))
	mux.HandleFunc("PUT /admin/agents/{name}/enabled", auth.RequireOperator(d.Agents.SetEnabled))
	mux.HandleFunc("PUT /admin/agents/{name}/spend-cap", auth.RequireOperator(d.Agents.SetSpendCap))
	mux.HandleFunc("PUT /admin/agents/brake", auth.RequireOperator(d.Agents.EngageBrake))
	mux.HandleFunc("DELETE /admin/agents/brake", auth.RequireOperator(d.Agents.ReleaseBrake))
	mux.HandleFunc("GET /admin/agents/runs", auth.RequireOperator(d.Agents.Runs))
	mux.HandleFunc("GET /admin/agents/runs/{id}", auth.RequireOperator(d.Agents.Run))
	mux.HandleFunc("GET /admin/agents/runs/{id}/steps", auth.RequireOperator(d.Agents.Steps))
	mux.HandleFunc("GET /admin/agents/findings", auth.RequireOperator(d.Agents.Findings))
	mux.HandleFunc("GET /admin/agents/findings/{id}", auth.RequireOperator(d.Agents.Finding))
	mux.HandleFunc("PUT /admin/agents/findings/{id}/status", auth.RequireOperator(d.Agents.MoveFinding))
	mux.HandleFunc("GET /admin/agents/proposals", auth.RequireOperator(d.Agents.Proposals))
	mux.HandleFunc("GET /admin/agents/proposals/{id}", auth.RequireOperator(d.Agents.Proposal))
	mux.HandleFunc("PUT /admin/agents/proposals/{id}/decision", auth.RequireOperator(d.Agents.DecideProposal))
}

func mountTestLabRoutes(mux *http.ServeMux, d Deps) {
	auth := d.Auth

	lab := d.TestLab
	mux.HandleFunc("GET /test-cases/limits", auth.RequireSession(lab.Limits))
	mux.HandleFunc("POST /test-cases/suggest", auth.RequireSession(limited(d, metrics.RouteSuggest, auth.RequireInvited(lab.SuggestTestCases))))
	mux.HandleFunc("POST /test-cases", auth.RequireSession(lab.Create))
	mux.HandleFunc("POST /runs/{id}/test-case", auth.RequireSession(lab.SaveRunAsTestCase))
	mux.HandleFunc("GET /test-cases", auth.RequireSession(lab.List))
	mux.HandleFunc("GET /test-cases/{id}", auth.RequireSession(lab.Get))
	mux.HandleFunc("PATCH /test-cases/{id}", auth.RequireSession(lab.Update))
	mux.HandleFunc("DELETE /test-cases/{id}", auth.RequireSession(lab.Delete))
	mux.HandleFunc("POST /test-cases/{id}/criteria", auth.RequireSession(lab.AddCriterion))

	mux.HandleFunc("POST /test-cases/{id}/criteria/suggest", auth.RequireSession(limited(d, metrics.RouteSuggest, auth.RequireInvited(lab.SuggestCriteria))))
	mux.HandleFunc("PATCH /test-cases/{id}/criteria/{criterionId}", auth.RequireSession(lab.UpdateCriterion))
	mux.HandleFunc("DELETE /test-cases/{id}/criteria/{criterionId}", auth.RequireSession(lab.DeleteCriterion))
	mux.HandleFunc("POST /test-cases/{id}/datasets", auth.RequireSession(lab.UploadDataset))
	mux.HandleFunc("GET /test-cases/{id}/datasets", auth.RequireSession(lab.ListDatasets))
	mux.HandleFunc("DELETE /test-cases/{id}/datasets/{datasetId}", auth.RequireSession(lab.DeleteDataset))
}

func mountRunRoutes(mux *http.ServeMux, d Deps) {
	auth := d.Auth

	mux.HandleFunc("GET /skills/{id}/runs/preflight", auth.RequireSession(auth.RequireInvited(d.Runs.Preflight)))
	mux.HandleFunc("POST /skills/{id}/runs/preflight/confirm", auth.RequireSession(auth.RequireInvited(d.Runs.ConfirmPreflight)))
	mux.HandleFunc("POST /skills/{id}/runs", auth.RequireSession(auth.RequireInvited(d.Runs.Create)))

	if d.Credits != nil {
		mux.HandleFunc("GET /me/credits", auth.RequireSession(d.Credits.Get))
		mux.HandleFunc("GET /me/credits/entries", auth.RequireSession(d.Credits.Statement))
	}

	mux.HandleFunc("GET /runs", auth.RequireSession(d.Runs.List))
	mux.HandleFunc("GET /runs/{id}", auth.RequireSession(d.Runs.Get))
	mux.HandleFunc("POST /runs/{id}/cancel", auth.RequireSession(d.Runs.Cancel))
	mux.HandleFunc("POST /runs/{id}/continuations", auth.RequireSession(auth.RequireInvited(d.Runs.Continue)))

	mux.HandleFunc("GET /runs/{id}/artifacts", auth.RequireSession(d.Runs.Artifacts))
	mux.HandleFunc("DELETE /runs/{id}/artifacts/{artifactId}",
		auth.RequireSession(d.Runs.DeleteArtifact))
}

func mountEvaluationRoutes(mux *http.ServeMux, d Deps) {
	auth := d.Auth

	mux.HandleFunc("GET /runs/{id}/trace", auth.RequireSession(d.Trace.Get))

	mux.HandleFunc("GET /evaluation/check-kinds", auth.RequireSession(checks.ListCheckKinds))
	mux.HandleFunc("GET /evaluation/graders", auth.RequireSession(d.Graders.ListGraders))
	mux.HandleFunc("POST /evaluation/graders", auth.RequireSession(auth.RequireInvited(d.Graders.CreateGrader)))
	mux.HandleFunc("POST /evaluation/graders/{id}/versions", auth.RequireSession(auth.RequireInvited(d.Graders.ReviseGrader)))
	mux.HandleFunc("GET /runs/{id}/evaluation", auth.RequireSession(d.Eval.Get))
	mux.HandleFunc("GET /runs/{id}/evaluation/revisions", auth.RequireSession(d.Eval.Revisions))
	mux.HandleFunc("PUT /runs/{id}/evaluation/feedback", auth.RequireSession(d.Eval.SetFeedback))

	mux.HandleFunc("GET /runs/{id}/suggestions", auth.RequireSession(d.Eval.Suggestions))
	mux.HandleFunc("PUT /suggestions/{id}/decision", auth.RequireSession(d.Eval.Decide))
	mux.HandleFunc("GET /suggestions/{id}/diff", auth.RequireSession(d.Eval.Diff))
	mux.HandleFunc("POST /skills/{id}/versions/from-suggestions",
		auth.RequireSession(limited(d, metrics.RouteImportUpload, d.Eval.ApplySuggestions)))

	mux.HandleFunc("GET /runs/{id}/comparison", auth.RequireSession(d.Eval.Comparison))

	mux.HandleFunc("POST /skills/{id}/evaluation-batches", auth.RequireSession(auth.RequireInvited(d.EvalBatches.CreateBatch)))
	mux.HandleFunc("GET /skills/{id}/evaluation-batches", auth.RequireSession(d.EvalBatches.ListBatches))
	mux.HandleFunc("GET /skills/{id}/evaluation-batches/{batchId}", auth.RequireSession(d.EvalBatches.BatchReport))
	mux.HandleFunc("POST /skills/{id}/evaluation-batches/{batchId}/resume", auth.RequireSession(auth.RequireInvited(d.EvalBatches.ResumeBatch)))
	mux.HandleFunc("GET /skills/{id}/evaluation-batches/{batchId}/comparison", auth.RequireSession(d.EvalBatches.CompareBatches))
	mux.HandleFunc("POST /skills/{id}/evaluation-batches/{batchId}/reflections", auth.RequireSession(auth.RequireInvited(d.Reflections.Reflect)))
	mux.HandleFunc("GET /skills/{id}/evaluation-batches/{batchId}/reflections", auth.RequireSession(d.Reflections.List))
	mux.HandleFunc("GET /skills/{id}/candidate-versions", auth.RequireSession(d.Reflections.CandidateVersions))
	mux.HandleFunc("POST /skills/{id}/evaluation-batches/{batchId}/reflections/{reflectionId}/evaluate", auth.RequireSession(auth.RequireInvited(d.Reflections.Evaluate)))
	mux.HandleFunc("POST /skills/{id}/evaluation-batches/{batchId}/reflections/{reflectionId}/adopt", auth.RequireSession(auth.RequireInvited(d.Reflections.Adopt)))
}

func mountPackagingRoutes(mux *http.ServeMux, d Deps) {
	auth := d.Auth

	mux.HandleFunc("GET /packaging/targets", auth.RequireSession(d.Packaging.Targets))
	mux.HandleFunc("GET /skills/{id}/versions/{versionId}/packaging/preview",
		auth.RequireSession(d.Packaging.Preview))
	mux.HandleFunc("POST /skills/{id}/versions/{versionId}/packaging",
		auth.RequireSession(auth.RequireInvited(d.Packaging.Create)))

	mux.HandleFunc("GET /downloads", auth.RequireSession(d.Packaging.Downloads))
	mux.HandleFunc("GET /downloads/{artifactId}", auth.RequireSession(d.Packaging.Download))

	mux.HandleFunc("GET /downloads/{artifactId}/records",
		auth.RequireSession(d.Packaging.DownloadRecords))

	mux.HandleFunc("GET /downloads/{artifactId}/content",
		auth.RequireSession(refuseHead(publicationDownloadGate(d, d.Analytics.DownloadStartedOn(d.Packaging.DownloadContent)))))
	mux.HandleFunc("DELETE /downloads/{artifactId}", auth.RequireSession(d.Packaging.DeleteDownload))
}

func sessionAccount(r *http.Request) string {
	user, ok := identity.SessionUser(r.Context())
	if !ok || !user.ID.Valid {
		return ""
	}
	return pgconv.UUIDString(user.ID)
}

func limited(d Deps, route string, next http.HandlerFunc) http.HandlerFunc {
	if d.Limits == nil {
		return next
	}
	return d.Limits.LimitBy(route, sessionAccount, next)
}

func publicationDownloadGate(d Deps, next http.HandlerFunc) http.HandlerFunc {
	if d.Publishing.DownloadsOpenToUninvited {
		return next
	}
	return d.Auth.RequireInvited(next)
}

func refuseHead(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodHead {
			w.Header().Set("Allow", http.MethodGet)
			httpx.WriteError(w, http.StatusMethodNotAllowed, "this download is fetched with GET")
			return
		}
		next(w, r)
	}
}
