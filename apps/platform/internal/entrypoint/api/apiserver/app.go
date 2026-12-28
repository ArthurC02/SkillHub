package apiserver

import (
	"cmp"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"sort"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/creation"
	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/creation/revisionwatch"
	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/credit"
	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/entrypoint/wiring"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/integration/llmclient"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/messaging/queue"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/audit"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/envx"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/httpx"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/storage/objreconcile"
	"github.com/ArthurC02/skillhub/apps/platform/internal/product/activity"
	"github.com/ArthurC02/skillhub/apps/platform/internal/product/entitlements"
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
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution/readmodel"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/improvement"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/improvement/checks"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/improvement/evalsettings"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/improvement/graders"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/integration/modelbudget"
)

type ObjectStore interface {
	ingest.ObjectStore
	packaging.ObjectStore
	run.ObjectStore
	testlab.ObjectStore
}

type Config struct {
	Pool  *pgxpool.Pool
	Store ObjectStore

	LLM     *llmclient.Client
	Fetcher *ingest.URLFetcher

	TraceSigner *trace.Signer

	Profiles packaging.Profiles

	DownloadRetention  time.Duration
	AccountPurgeGrace  time.Duration
	AnalyticsRetention time.Duration

	Readiness *envx.Registry
	OAuth     *identity.GitHubOAuth
	Secure    bool
	AppURL    string
	DevLogin  bool

	Operators map[string]bool
	Invited   map[string]bool

	Providers     *run.Registry
	RunDeployment run.Deployment

	PlatformModelBudgetUSD func(context.Context) (float64, error)

	Quota policy.QuotaLimits

	GenerateQuota policy.QuotaLimits

	GenerateExposed   bool
	CreationExposed   bool
	CreationLimits    creation.Limits
	CreationTransient func(context.Context, creation.JobArgs, *creation.Diagram) error

	PublicationDownloadsOpen bool

	RateLimits *httpx.RateLimiter

	FeedbackRetention time.Duration
	KeptFor           map[analytics.DataClass]time.Duration

	CleanMode bool
}

type App struct {
	Deps Deps

	Auth         *identity.Handler
	RunSvc       *run.Service
	EvalSvc      *eval.Service
	EvalBatches  *batch.BatchService
	PackagingSvc *packaging.Service
	Versions     *ingest.Service
	CreationSvc  *creation.Service
	TraceSvc     *trace.Service
	ActivitySvc  *activity.Service
}

func NewApp(cfg Config) (*App, error) {
	identitySvc := &identity.Service{Pool: cfg.Pool, OAuth: identity.ProviderOrNone(cfg.OAuth)}
	testlabSvc := newTestLab(cfg.Pool, identitySvc)
	wireWorkspacePurge(identitySvc, testlabSvc, cfg.Pool)
	auth := newAuthHandler(cfg, identitySvc)

	jobs, err := queue.New(cfg.Pool, nil)
	if err != nil {
		return nil, err
	}

	funnel := &analytics.Service{
		Pool:      cfg.Pool,
		Retention: cfg.AnalyticsRetention,
		Secure:    cfg.Secure,
	}

	registrySvc := &registry.Service{
		Pool: cfg.Pool, Store: cfg.Store,
		CatalogWorkspaces: identitySvc.CatalogWorkspaceIDs,
	}
	versions := newVersionsService(cfg, registrySvc)
	testCases := wireTestLab(testlabSvc, cfg, registrySvc)

	runSvc, traceSvc := newRunServices(cfg, testlabSvc, identitySvc, registrySvc, wiring.NewRunQueue(jobs))
	funnel.RunBelongsToWorkspace = readmodel.Reader{Pool: runSvc.Pool}.BelongsToWorkspace

	evalSvc := &eval.Service{
		Pool: cfg.Pool, TestLab: testlabSvc, Store: cfg.Store, Versions: versions, Trace: traceSvc,
	}
	wiring.WireEvaluation(evalSvc, runSvc, registrySvc)

	catalogSvc := newCatalogService(cfg, identitySvc, funnel, versions)
	packagingSvc := newPackagingService(cfg, testlabSvc, identitySvc, evalSvc, versions)
	wirePackagingReaders(packagingSvc, registrySvc, catalogSvc)

	budgets := wiring.NewModelBudgets(cfg.Pool)
	versions.Budgets, testlabSvc.Budgets, catalogSvc.Budgets, evalSvc.Budgets = budgets, budgets, budgets, budgets
	wireCatalogIndexing(catalogSvc, versions, registrySvc)

	creationSvc := &creation.Service{Pool: cfg.Pool, Limits: cfg.CreationLimits, Streams: revisionwatch.New(cfg.Pool), HandOff: cfg.CreationTransient}
	creationSvc.Insert = wiring.NewCreationQueue(jobs)
	wireCreationReads(creationSvc, versions, catalogSvc)
	wireCreationWrites(creationSvc, versions, runSvc, evalSvc)
	wireCreationTestCases(creationSvc, testlabSvc)
	wireCreationAdopt(creationSvc, registrySvc)

	creditSvc, err := wiring.NewCreditService(cfg.Pool)
	if err != nil {
		return nil, err
	}
	wiring.WireCreationCredit(creationSvc, creditSvc, cfg.Pool)

	wireCostRecording(creditSvc, catalogSvc, versions)
	wireUserStartedModelCalls(userStartedModelCalls{creditSvc, identitySvc, runSvc, creationSvc, versions, testlabSvc, testCases}, cfg.Pool)
	wiring.WireCreditDisplay(creditSvc, runSvc, traceSvc, evalSvc)
	wiring.WireRunCredit(runSvc, creditSvc, cfg.Pool)

	publishingSvc := newPublishingService(cfg, registrySvc, packagingSvc)
	wireExposure(catalogSvc, publishingSvc)
	activitySvc := newActivityService(runSvc, evalSvc, creationSvc, packagingSvc, publishingSvc)
	app := &App{
		Auth:         auth,
		RunSvc:       runSvc,
		EvalSvc:      evalSvc,
		EvalBatches:  wiring.NewEvaluationBatches(cfg.Pool, runSvc, testlabSvc, traceSvc),
		PackagingSvc: packagingSvc,
		Versions:     versions,
		CreationSvc:  creationSvc,
		TraceSvc:     traceSvc,
		ActivitySvc:  activitySvc,
	}
	app.Deps = newDeps(cfg, app, creditSvc, funnel)
	app.Deps.Agents.Svc.PlatformModelBudgetUSD = cfg.PlatformModelBudgetUSD
	app.Deps.Search = &catalog.Handler{Svc: catalogSvc, Identity: auth.Service}
	app.Deps.Registry = &registry.Handler{Svc: registrySvc, Takedowns: &registry.Takedowns{Registry: registrySvc}, Identity: auth.Service}
	app.Deps.Governance = &governance.Handler{Svc: newGovernanceService(cfg.Pool, registrySvc, identitySvc)}
	app.Deps.TestLab = &testlab.Handler{Svc: testlabSvc, Suggestions: testCases, RunTestCases: runTestCases(testlabSvc, runSvc), Identity: auth.Service}
	app.Deps.Publishing = newPublishingHandler(cfg, publishingSvc, auth)
	app.Deps.ModelBudgets = &modelbudget.Handler{Svc: budgets, Actor: sessionActorID}
	return app, nil
}

func newTestLab(pool *pgxpool.Pool, identitySvc *identity.Service) *testlab.Service {
	return &testlab.Service{
		Pool: pool, MayStoreObjects: identitySvc.MayStoreObjects, ClearSightings: objreconcile.ClearDatasetSightings,
		ValidateCheck: (&checks.CheckValidator{Pool: pool}).ValidateCheck,
	}
}

func wireWorkspacePurge(identitySvc *identity.Service, testlabSvc *testlab.Service, pool *pgxpool.Pool) {
	runPurgeSvc := &run.Service{Pool: pool, ClearSightings: objreconcile.ClearArtifactSightings}
	packagingPurgeSvc := &packaging.Service{Pool: pool, ClearSightings: objreconcile.ClearArtifactSightings}
	registryPurgeSvc := &registry.Service{
		Pool: pool,
		PurgeReads: registry.PurgeReads{
			VersionsInRuns:      run.SkillVersionsInRuns,
			VersionsInDownloads: packaging.SkillVersionsInDownloads,
			VersionsInBundles:   publishing.SkillVersionsInBundles,
			SkillsWithTestCases: testlab.SkillsWithTestCases,
			SkillsWithHeldNames: publishing.SkillsWithHeldNames,
		},
		RemoveFromIndex: catalog.RemoveSkillFromIndex,
	}
	ingestPurgeSvc := &ingest.Service{Pool: pool, SourcesInVersions: registry.SourcesInVersions}

	identitySvc.PurgeAnalytics = analytics.PurgeWorkspace
	identitySvc.PurgeTestData = testlabSvc.PurgeWorkspace
	identitySvc.PurgeRunArtifacts = runPurgeSvc.PurgeWorkspace
	identitySvc.PurgeDownloads = packagingPurgeSvc.PurgeWorkspace
	identitySvc.PurgeCreation = creation.PurgeWorkspace
	identitySvc.PurgeEvaluations = eval.PurgeWorkspace
	identitySvc.PurgePublications = publishing.PurgeWorkspace
	identitySvc.PurgeSkills = registryPurgeSvc.PurgeWorkspace
	identitySvc.PurgeImportSources = ingestPurgeSvc.PurgeWorkspace
	identitySvc.DatasetObjectKeys = testlab.WorkspaceObjectKeys
	identitySvc.RunArtifactObjectKeys = run.WorkspaceObjectKeys
	identitySvc.DownloadArtifactObjectKeys = packaging.WorkspaceObjectKeys
	identitySvc.WorkspaceQuiescent = run.PurgeQuiescent
}

func newAuthHandler(cfg Config, identitySvc *identity.Service) *identity.Handler {
	return &identity.Handler{
		Service:     identitySvc,
		Secure:      cfg.Secure,
		AppURL:      cfg.AppURL,
		DevLogin:    cfg.DevLogin,
		Operators:   cfg.Operators,
		Invited:     cfg.Invited,
		Features:    entryPointFeatures(cfg),
		Disclosures: disclosureFeatures(cfg),
		PurgeGrace:  cmp.Or(cfg.AccountPurgeGrace, identity.AccountDeletionGrace),
	}
}

func newVersionsService(cfg Config, registrySvc *registry.Service) *ingest.Service {
	return &ingest.Service{
		Pool:          cfg.Pool,
		Store:         cfg.Store,
		Fetcher:       ingest.FetcherOrNone(cfg.Fetcher),
		LLM:           ingest.ModelOrNone(cfg.LLM),
		GenerateQuota: cfg.GenerateQuota,
		References:    registrySvc,
	}
}

func wireTestLab(testlabSvc *testlab.Service, cfg Config, registrySvc *registry.Service) *testlab.TestCaseSuggestions {
	testlabSvc.Store = cfg.Store
	testlabSvc.LLM = testlab.ModelOrNone(cfg.LLM)
	testlabSvc.ReadSkill = func(ctx context.Context, workspaceID, skillID pgtype.UUID) (testlab.SkillFacts, bool, error) {
		skill, found, err := registrySvc.WorkspaceSkill(ctx, workspaceID, skillID)
		return testlab.SkillFacts{Name: skill.Name, Summary: skill.Summary}, found, err
	}
	testlabSvc.LockLiveSkillForCreate = func(ctx context.Context, tx pgx.Tx, workspaceID, skillID pgtype.UUID) (bool, error) {
		_, found, err := registrySvc.LockLiveWorkspaceSkill(ctx, tx, workspaceID, skillID)
		return found, err
	}
	return &testlab.TestCaseSuggestions{Lab: testlabSvc, LLM: testlab.TestCaseModelOrNone(cfg.LLM)}
}

func newRunServices(
	cfg Config, testlabSvc *testlab.Service, identitySvc *identity.Service, registrySvc *registry.Service, runQueue run.RunQueue,
) (*run.Service, *trace.Service) {
	runSvc := &run.Service{
		Pool: cfg.Pool, TestLab: testlabSvc, Queue: runQueue, Providers: cfg.Providers, Store: cfg.Store,
		ClearSightings:           objreconcile.ClearArtifactSightings,
		Quota:                    cfg.Quota,
		WorkspaceCreatedAt:       identitySvc.WorkspaceCreatedAt,
		LastOrphanScan:           wiring.LastOrphanScan(cfg.Pool),
		Deployment:               cfg.RunDeployment,
		ActiveArtifactReferences: packaging.ActiveArtifactReferences,
	}
	wiring.WireRunRegistryReaders(runSvc, registrySvc)
	traceSvc := wiring.NewTraceService(cfg.Pool, cfg.TraceSigner, runSvc)
	runSvc.Trace = traceSvc
	return runSvc, traceSvc
}

func newPackagingService(
	cfg Config, testlabSvc *testlab.Service, identitySvc *identity.Service, evalSvc *eval.Service, versions *ingest.Service,
) *packaging.Service {
	return &packaging.Service{
		Pool: cfg.Pool, TestLab: testlabSvc, Store: cfg.Store, Profiles: cfg.Profiles,
		ClearSightings:   objreconcile.ClearArtifactSightings,
		MayStoreObjects:  identitySvc.MayStoreObjects,
		ReadDisplayNames: identitySvc.DisplayNames,
		Retention:        policy.DownloadRetention(cfg.DownloadRetention),
		AppliedSuggestions: func(ctx context.Context, workspaceID, versionID pgtype.UUID) ([]packaging.AppliedSuggestion, error) {
			return packagingSuggestions(ctx, evalSvc, workspaceID, versionID)
		},
		SourceLineage: func(ctx context.Context, sourceID pgtype.UUID) (packaging.LineageSource, error) {
			source, err := versions.SourceLineage(ctx, sourceID)
			return packaging.LineageSource{
				SourceType: source.SourceType, SourceURL: source.SourceURL, SourceRef: source.SourceRef,
				ContentHash: source.ContentHash, FetchedAt: source.FetchedAt,
			}, err
		},
	}
}

func newCatalogService(cfg Config, identitySvc *identity.Service, funnel *analytics.Service, versions *ingest.Service) *catalog.Service {
	catalogSvc := wiring.NewCatalogService(cfg.Pool)
	catalogSvc.CatalogWorkspaces = identitySvc.CatalogWorkspaceIDs
	catalogSvc.LLM = catalog.ModelOrNone(cfg.LLM)
	catalogSvc.IntentAnalyzer = catalog.IntentAnalyzerOrNone(cfg.LLM)
	catalogSvc.Store = cfg.Store
	catalogSvc.Analytics = funnel
	catalogSvc.SourceByID = func(ctx context.Context, workspaceID, sourceID pgtype.UUID) (catalog.SourceFacts, bool, error) {
		source, found, err := versions.ReadSource(ctx, workspaceID, sourceID)
		return catalog.SourceFacts{
			SourceType: source.SourceType, SourceURL: source.SourceURL, SourceRef: source.SourceRef,
			ContentHash: source.ContentHash, FetchedAt: source.FetchedAt,
			LastCheckedAt: source.LastCheckedAt, UnavailableSince: source.UnavailableSince,
			TaskDescription: source.TaskDescription, GeneratorModel: source.GeneratorModel,
			GeneratorPromptVersion: source.GeneratorPromptVersion,
			GenerationInputs:       source.GenerationInputs,
			PluginName:             source.PluginName,
			PluginVersion:          source.PluginVersion,
			PluginRepository:       source.PluginRepository,
		}, found, err
	}
	return catalogSvc
}

func wireCatalogIndexing(catalogSvc *catalog.Service, versions *ingest.Service, registrySvc *registry.Service) {
	versions.IndexSkill = wiring.EnrichedIndexer(catalogSvc)
	registrySvc.IndexSkill = func(ctx context.Context, tx pgx.Tx, p registry.SkillProjection) error {
		return catalogSvc.IndexSkill(ctx, tx, catalog.SkillProjection{
			SkillID: p.SkillID, WorkspaceID: p.WorkspaceID, Name: p.Name, Summary: p.Summary,
		})
	}
	registrySvc.RemoveFromIndex = catalog.RemoveSkillFromIndex
	registrySvc.RefreshListing = catalogSvc.RefreshListing
	wireCatalogRegistryReaders(catalogSvc, registrySvc)

	registrySvc.SkillRisks = catalogSvc.SkillRisks
	registrySvc.CatalogSkillRisks = catalogSvc.CatalogSkillRisks
}

func newDeps(cfg Config, app *App, creditSvc *credit.Service, funnel *analytics.Service) Deps {
	auth, identitySvc, runSvc, evalSvc := app.Auth, app.Auth.Service, app.RunSvc, app.EvalSvc
	return Deps{
		Auth:            auth,
		Creation:        &creationHandler{Svc: app.CreationSvc, Identity: identitySvc, Credit: creditSvc},
		CreationExposed: creationEnabled(cfg),
		Readiness:       cfg.Readiness,
		CleanMode:       cfg.CleanMode,
		Importer:        &ingest.Handler{Svc: app.Versions, Identity: auth.Service},
		Runs:            &run.Handler{Svc: runSvc, Identity: auth.Service, RunVerdicts: evalSvc.RunVerdicts},
		Trace:           &trace.Handler{Svc: app.TraceSvc, Identity: auth.Service},
		Eval:            &eval.Handler{Svc: evalSvc, Identity: auth.Service},
		EvalBatches:     &batch.BatchHandler{Svc: app.EvalBatches, Identity: auth.Service},
		Reflections:     newReflectionHandler(cfg, app, creditSvc),
		Graders:         &eval.GraderHandler{Svc: &graders.Service{Pool: cfg.Pool}, Identity: auth.Service},
		MCPTools:        &mcptools.Service{Pool: cfg.Pool},
		Packaging:       &packaging.Handler{Svc: app.PackagingSvc, Identity: auth.Service},
		Activity:        &activityHandler{Svc: app.ActivitySvc, Identity: identitySvc},
		Credits: &creditsHandler{
			Ledger:          &creditLedger{svc: creditSvc, owner: identitySvc.WorkspaceOwner, pool: cfg.Pool},
			Identity:        identitySvc,
			RunsInWorkspace: readmodel.Reader{Pool: runSvc.Pool}.RunsInWorkspace,
		},
		OperatorAudit: &operatorAuditHandler{DB: cfg.Pool},
		Agents:        &operations.Handler{Svc: &operations.Service{Pool: cfg.Pool}, Actor: sessionActorID},
		Settings:      &evalsettings.Handler{Svc: &evalsettings.Service{Pool: cfg.Pool}, Actor: sessionActorID},
		RunSettings:   &run.SettingsHandler{Svc: runSvc, Actor: sessionActorID},
		Trends: &trendsHandler{
			Credits:                  &creditLedger{svc: creditSvc, owner: identitySvc.WorkspaceOwner, pool: cfg.Pool},
			DailyRuns:                readmodel.Reader{Pool: runSvc.Pool}.DailyRuns,
			DailyRunWorkspaces:       readmodel.Reader{Pool: runSvc.Pool}.DailyRunWorkspaces,
			DailyFunnelReach:         funnel.DailyFunnelReach,
			SearchToDownloadJourneys: funnel.SearchToDownloadJourneys,
			Audit:                    cfg.Pool,
			Now:                      time.Now,
		},
		Analytics: &analytics.Handler{
			Svc: funnel, Identity: auth.Service, FeedbackRetention: cfg.FeedbackRetention, KeptFor: cfg.KeptFor,
		},
		GenerateExposed: cfg.GenerateExposed,
		Limits:          cfg.RateLimits,
		AppURL:          cfg.AppURL,
	}
}

func newPublishingHandler(cfg Config, publishingSvc *publishing.Service, auth *identity.Handler) *publishing.Handler {
	return &publishing.Handler{
		Svc: publishingSvc, Identity: auth.Service, DescribeRedistribution: describeRedistribution,
		DownloadsOpenToUninvited: cfg.PublicationDownloadsOpen,
		InviteRosterConfigured:   auth.BetaGateActive,
	}
}

func wireCatalogRegistryReaders(service *catalog.Service, registryService *registry.Service) {
	service.ReadCatalogSkill = func(ctx context.Context, skillID pgtype.UUID) (catalog.SkillFacts, bool, error) {
		skill, found, err := registryService.CatalogReads().Skill(ctx, skillID)
		return catalogSkillFacts(skill), found, err
	}
	service.ReadWorkspaceSkill = func(ctx context.Context, workspaceID, skillID pgtype.UUID) (catalog.SkillFacts, bool, error) {
		skill, found, err := registryService.WorkspaceSkill(ctx, workspaceID, skillID)
		return catalogSkillFacts(skill), found, err
	}
	service.ReadLatestVersion = func(ctx context.Context, workspaceID, skillID pgtype.UUID) (catalog.VersionFacts, bool, error) {
		version, found, err := registryService.LatestVersion(ctx, workspaceID, skillID)
		return catalogVersionFacts(version), found, err
	}
	service.ReadSourceSiblings = func(
		ctx context.Context, workspaceID pgtype.UUID, packageObjectKey string, excludedSkillID pgtype.UUID,
	) ([]catalog.SourceSiblingFacts, error) {
		siblings, err := registryService.SkillsFromSameStoredPackage(ctx, workspaceID, packageObjectKey, excludedSkillID)
		if err != nil {
			return nil, err
		}
		out := make([]catalog.SourceSiblingFacts, 0, len(siblings))
		for _, s := range siblings {
			out = append(out, catalog.SourceSiblingFacts{
				SkillID: s.SkillID, Name: s.Name, SourcePath: s.SourcePath,
			})
		}
		return out, nil
	}
	service.ReadRuntimeCompatibility = func(ctx context.Context, versionID pgtype.UUID) (catalog.RuntimeCompatibilityFacts, bool, error) {
		compat, found, err := registryService.RuntimeCompatibility(ctx, versionID)
		return catalogRuntimeCompatibilityFacts(compat), found, err
	}
}

func catalogSkillFacts(skill registry.Skill) catalog.SkillFacts {
	return catalog.SkillFacts{
		ID: skill.ID, WorkspaceID: skill.WorkspaceID, Name: skill.Name, Summary: skill.Summary,
		ForkedFromSkillID: skill.ForkedFromSkillID, ForkedFromVersionID: skill.ForkedFromVersionID,
		TakedownAt: skill.TakedownAt, AccessRestriction: skill.AccessRestriction,
		Redistribution: skill.Redistribution, CurationTier: skill.CurationTier,
		CuratedVersionID: skill.CuratedVersionID, Category: skill.Category,
		CategorySource: skill.CategorySource,
	}
}

func catalogVersionFacts(version registry.Version) catalog.VersionFacts {
	return catalog.VersionFacts{
		ID: version.ID, WorkspaceID: version.WorkspaceID, SourceID: version.SourceID,
		VersionNumber: version.VersionNumber, ContentHash: version.ContentHash,
		PackageObjectKey: version.PackageObjectKey, SourcePath: version.SourcePath,
		LicenseExpression: version.LicenseExpression,
		CreatedAt:         version.CreatedAt, LicenseSource: version.LicenseSource,
	}
}

func catalogRuntimeCompatibilityFacts(compat registry.RuntimeCompatibility) catalog.RuntimeCompatibilityFacts {
	return catalog.RuntimeCompatibilityFacts{
		Capability: compat.Capability, Runtime: compat.Runtime,
		RuntimeImage: compat.RuntimeImage, MeasuredAt: compat.MeasuredAt,
	}
}

func wirePackagingReaders(service *packaging.Service, registryService *registry.Service, catalogService *catalog.Service) {
	service.ReadUnderstanding = wiring.PackagingUnderstanding(catalogService)
	service.ReadSkill = func(ctx context.Context, workspaceID, skillID pgtype.UUID) (packaging.SkillFacts, bool, error) {
		skill, found, err := registryService.WorkspaceSkill(ctx, workspaceID, skillID)
		return packagingSkillFacts(skill), found, err
	}
	versionFacts := func(version registry.Version) packaging.VersionFacts {
		return packaging.VersionFacts{
			ID: version.ID, SkillID: version.SkillID, SourceID: version.SourceID,
			VersionNumber: version.VersionNumber, ContentHash: version.ContentHash,
			PackageObjectKey: version.PackageObjectKey, SourcePath: version.SourcePath,
			LicenseExpression: version.LicenseExpression,
			LicenseSource:     version.LicenseSource, CreatedAt: version.CreatedAt,
		}
	}
	service.ReadVersion = func(ctx context.Context, workspaceID, versionID pgtype.UUID) (packaging.VersionFacts, bool, error) {
		version, found, err := registryService.WorkspaceVersion(ctx, workspaceID, versionID)
		if err != nil || !found {
			return packaging.VersionFacts{}, found, err
		}
		offered, err := mcptools.Offered(ctx, registryService.Pool, version.AllowedTools)
		if err != nil {
			return packaging.VersionFacts{}, false, err
		}
		facts := versionFacts(version)
		for _, t := range offered {
			facts.MCPTools = append(facts.MCPTools, packaging.MCPTool{Reference: t.Reference(), Server: t.Server, URL: t.ServerURL})
		}
		return facts, true, nil
	}
	service.ReadCompatibility = func(ctx context.Context, versionID pgtype.UUID) (packaging.RuntimeCompatibility, bool, error) {
		compat, found, err := registryService.RuntimeCompatibility(ctx, versionID)
		return packaging.RuntimeCompatibility{
			Capability: compat.Capability, Runtime: compat.Runtime,
			RuntimeImage: compat.RuntimeImage, MeasuredAt: compat.MeasuredAt,
		}, found, err
	}
	service.ReadPrevious = func(ctx context.Context, workspaceID, skillID pgtype.UUID, versionNumber int32) (packaging.PreviousVersion, bool, error) {
		version, found, err := registryService.PreviousVersion(ctx, workspaceID, skillID, versionNumber)
		return packaging.PreviousVersion{ID: version.ID, SkillID: version.SkillID, VersionNumber: version.VersionNumber}, found, err
	}
	service.ReadLineage = func(ctx context.Context, versionID pgtype.UUID) (packaging.LineageStep, bool, error) {
		step, found, err := registryService.VersionLineage(ctx, versionID)
		return packaging.LineageStep{
			ID: step.ID, SkillID: step.SkillID, VersionNumber: step.VersionNumber,
			ForkedFromVersionID: step.ForkedFromVersionID,
		}, found, err
	}

	service.CuratedSource = func(ctx context.Context, workspaceID, skillID pgtype.UUID) (packaging.CuratedSource, bool, error) {
		source, found, err := registryService.CatalogReads().Ancestor(ctx, workspaceID, skillID)
		return packaging.CuratedSource{SkillID: source.SkillID, WorkspaceID: source.WorkspaceID}, found, err
	}
	service.ReadVersionSummaries = func(
		ctx context.Context, versionIDs []pgtype.UUID,
	) (map[pgtype.UUID]packaging.VersionSummary, error) {
		summaries, err := registryService.VersionSummariesByID(ctx, versionIDs)
		if err != nil {
			return nil, err
		}
		out := make(map[pgtype.UUID]packaging.VersionSummary, len(summaries))
		for id, summary := range summaries {
			out[id] = packagingVersionSummary(summary)
		}
		return out, nil
	}
	service.ReadOldest = func(ctx context.Context, skillID pgtype.UUID) (packaging.OldestVersion, bool, error) {
		version, found, err := registryService.OldestVersion(ctx, skillID)
		return packaging.OldestVersion{SourceID: version.SourceID}, found, err
	}
}

func packagingSkillFacts(skill registry.Skill) packaging.SkillFacts {
	return packaging.SkillFacts{
		ID: skill.ID, Name: skill.Name, ForkedFromSkillID: skill.ForkedFromSkillID,
		ForkedFromVersionID: skill.ForkedFromVersionID,
		AccessRestricted:    skill.Restriction().InEffect(), Redistribution: skill.Redistribution,
		TakenDown: skill.TakenDown(),
	}
}

func packagingVersionSummary(summary registry.VersionSummary) packaging.VersionSummary {
	return packaging.VersionSummary{
		SkillID: summary.SkillID, SkillName: summary.SkillName, VersionNumber: summary.VersionNumber,
		LatestVersionNumber: summary.LatestVersionNumber,
		AccessRestricted:    summary.Restriction().InEffect(), Redistribution: summary.Redistribution,
		TakenDown: summary.TakenDown,
	}
}

func packagingSuggestions(ctx context.Context, svc *eval.Service, workspaceID, versionID pgtype.UUID) ([]packaging.AppliedSuggestion, error) {
	rows, err := svc.AppliedSuggestions(ctx, workspaceID, versionID)
	if err != nil {
		return nil, err
	}
	result := make([]packaging.AppliedSuggestion, len(rows))
	for i, row := range rows {
		result[i] = packaging.AppliedSuggestion{
			EvaluationID: row.EvaluationID,
			ReflectionID: row.ReflectionID,
			Category:     row.Category,
			TargetPath:   row.TargetPath,
		}
	}
	return result, nil
}

func (a *App) Handler() http.Handler { return NewRouter(a.Deps) }

const (
	rosterAuditAttempts = 4
	rosterAuditBackoff  = 500 * time.Millisecond
)

func untilRecorded(ctx context.Context, record func(context.Context) error) error {
	err := record(ctx)
	for attempt := 1; err != nil && attempt < rosterAuditAttempts; attempt++ {
		select {
		case <-ctx.Done():
			return err
		case <-time.After(rosterAuditBackoff << (attempt - 1)):
		}
		err = record(ctx)
	}
	return err
}

func (a *App) AuditRosters(ctx context.Context) {
	if err := untilRecorded(ctx, a.Auth.LogOperatorRoster); err != nil {
		slog.Error("operator roster not audited; no operator will be recognised", "error", err)
		a.Auth.Operators = nil
	}
	if err := untilRecorded(ctx, a.Auth.LogInviteRoster); err != nil {
		slog.Error("beta roster not audited; the closed beta gate admits nobody", "error", err)
		a.Auth.CloseBetaGate()
	}
	if err := a.logFeatureFlags(ctx); err != nil {

		slog.Error("feature flags not audited; a mis-opened flag will leave no trace", "error", err)
	}
}

func (a *App) logFeatureFlags(ctx context.Context) error {

	on := make([]string, 0, len(a.Auth.Features)+len(a.Auth.Disclosures))
	for _, m := range []map[string]bool{a.Auth.Features, a.Auth.Disclosures} {
		for name, enabled := range m {
			if enabled {
				on = append(on, name)
			}
		}
	}
	sort.Strings(on)
	return audit.Log(ctx, a.Auth.Service.Pool, audit.Event{
		Action:       audit.ActionFeatureFlags,
		ResourceType: audit.ResourceFeatureFlags,
		Metadata: map[string]any{
			"enabled": on,
			"count":   len(on),
			"source":  "environment",
		},
	})
}

func creationEnabled(cfg Config) bool {
	return cfg.GenerateExposed && cfg.CreationExposed && cfg.CreationLimits.Valid() && cfg.CreationTransient != nil
}

func entryPointFeatures(cfg Config) map[string]bool {
	f := map[string]bool{}
	if cfg.GenerateExposed {
		f["generate_skill"] = true
		if creationEnabled(cfg) {
			f["creation_skill"] = true
		}
	}
	return f
}

func disclosureFeatures(cfg Config) map[string]bool {
	f := map[string]bool{}
	if cfg.CleanMode {
		f["clean_mode"] = true
	}
	return f
}

func newGovernanceService(pool *pgxpool.Pool, registrySvc *registry.Service, identitySvc *identity.Service) *governance.Service {
	return &governance.Service{
		Pool:                  pool,
		Registry:              registrySvc,
		CatalogWorkspaces:     identitySvc.CatalogWorkspaceIDs,
		RestrictionNote:       catalog.RestrictionNote,
		RedistributionDisplay: catalog.RedistributionDisplay,
	}
}

type userStartedModelCalls struct {
	credits   *credit.Service
	owners    *identity.Service
	runs      *run.Service
	creations *creation.Service
	versions  *ingest.Service
	lab       *testlab.Service
	testCases *testlab.TestCaseSuggestions
}

func wireUserStartedModelCalls(w userStartedModelCalls, pool *pgxpool.Pool) {
	wireSuggestCredit(w.lab, w.testCases, w.credits, w.owners, pool)
	wireGenerateCredit(w.versions, w.credits, w.owners, pool)
	halted := w.runs.DispatchGate().ModelCallsHalted
	w.creations.Billing.ModelCallsHalted = halted
	w.versions.Billing.ModelCallsHalted = halted
	w.lab.Billing.ModelCallsHalted = halted
	w.testCases.Billing.ModelCallsHalted = halted
}

func runTestCases(lab *testlab.Service, runs *run.Service) *testlab.RunTestCases {
	return &testlab.RunTestCases{Lab: lab, Origin: func(ctx context.Context, workspaceID, runID pgtype.UUID) (testlab.RunOrigin, error) {
		view, err := runs.Get(ctx, workspaceID, runID)
		if errors.Is(err, run.ErrNotFound) {
			return testlab.RunOrigin{}, testlab.ErrNotFound
		}
		if err != nil {
			return testlab.RunOrigin{}, err
		}
		link, err := runs.Linkage(ctx, workspaceID, runID)
		if err != nil {
			return testlab.RunOrigin{}, err
		}
		return testlab.RunOrigin{SkillID: link.SkillID, SnapshotID: view.TestCaseSnapshotID}, nil
	}}
}
