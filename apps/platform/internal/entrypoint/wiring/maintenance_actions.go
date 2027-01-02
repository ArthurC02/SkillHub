package wiring

import (
	"context"
	"fmt"
	"os"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/creation"
	identity "github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/audit"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/partition"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/envx"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/storage/objreconcile"
	analytics "github.com/ArthurC02/skillhub/apps/platform/internal/product/learning"
	"github.com/ArthurC02/skillhub/apps/platform/internal/product/operations"
	ingest "github.com/ArthurC02/skillhub/apps/platform/internal/skill/admission"
	packaging "github.com/ArthurC02/skillhub/apps/platform/internal/skill/delivery"
	catalog "github.com/ArthurC02/skillhub/apps/platform/internal/skill/discovery"
	registry "github.com/ArthurC02/skillhub/apps/platform/internal/skill/library"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/publishing"
	testlab "github.com/ArthurC02/skillhub/apps/platform/internal/trial/design"
	trace "github.com/ArthurC02/skillhub/apps/platform/internal/trial/evidence"
	run "github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution"
	eval "github.com/ArthurC02/skillhub/apps/platform/internal/trial/improvement"
)

const defaultMaintenanceBatch = 100

const (
	downloadArtifactRetentionFloor = 24 * time.Hour
	analyticsRetentionFloor        = 180 * 24 * time.Hour
)

const (
	TraceRetentionEnv     = "TRACE_RETENTION"
	AnalyticsRetentionEnv = "ANALYTICS_RETENTION"
	AuditRetentionEnv     = "AUDIT_RETENTION"
	FeedbackRetentionEnv  = "FEEDBACK_RETENTION"
	SkillDeletionGraceEnv = "SKILL_DELETION_GRACE"

	DownloadArtifactRetentionEnv = "DOWNLOAD_ARTIFACT_RETENTION"
)

const longestTraceMonth = 31 * 24 * time.Hour

func RetentionRefusals() []string {
	var refusals []string
	hold := func(key string, kept func(time.Duration) bool, floor string, bound time.Duration) {
		raw := os.Getenv(key)
		if d, err := time.ParseDuration(raw); err == nil && !kept(d) {
			refusals = append(refusals, fmt.Sprintf("%s=%s breaks a retention floor: "+floor, key, raw, bound))
		}
	}
	hold(DownloadArtifactRetentionEnv,
		func(d time.Duration) bool { return d >= downloadArtifactRetentionFloor },
		"a download must stay available for at least %s", downloadArtifactRetentionFloor)
	hold(TraceRetentionEnv,
		func(d time.Duration) bool { return d <= run.RunArtifactRetention-longestTraceMonth },
		"it must be at most %s, because traces go a whole month at a time and run artifacts must outlive the traces a re-evaluation reads",
		run.RunArtifactRetention-longestTraceMonth)
	hold(AnalyticsRetentionEnv,
		func(d time.Duration) bool { return d >= analyticsRetentionFloor },
		"it must be at least %s, one complete funnel", analyticsRetentionFloor)
	return refusals
}

func AnalyticsCollected() bool {
	return os.Getenv(AnalyticsRetentionEnv) != ""
}

func AnalyticsRetention() (time.Duration, error) {
	if !AnalyticsCollected() {
		return 0, nil
	}
	return MaintenanceDuration(AnalyticsRetentionEnv)
}

func MaintenanceBatch() int32 {
	return envx.PositiveInt32("MAINTENANCE_BATCH", defaultMaintenanceBatch)
}

func MaintenanceDuration(key string) (time.Duration, error) {
	d, err := time.ParseDuration(os.Getenv(key))
	if err != nil || d <= 0 {
		return 0, fmt.Errorf("%s must be a positive Go duration", key)
	}
	return d, nil
}

func AccountPurgeGrace() (time.Duration, error) {
	raw := os.Getenv("PURGE_GRACE")
	if raw == "" {
		return identity.AccountDeletionGrace, nil
	}
	d, err := time.ParseDuration(raw)
	if err != nil || d < identity.AccountDeletionGrace {
		return 0, fmt.Errorf("PURGE_GRACE must be a Go duration of at least %s, the grace a deleting account is promised", identity.AccountDeletionGrace)
	}
	return d, nil
}

type maintenanceOwners struct {
	pool     *pgxpool.Pool
	accounts *identity.Service
	runs     *run.Service
	datasets *testlab.Service
	skills   *registry.Service
	sources  *ingest.Service
	feedback *analytics.Service
}

type previewFunc func(ctx context.Context, owners maintenanceOwners) (operations.Preview, error)

type maintenanceAction struct {
	job     string
	tier    operations.ActionTier
	preview previewFunc
}

var maintenanceActions = []maintenanceAction{
	{operations.JobPurgeAccounts, operations.TierDestructive, previewAccountPurge},
	{operations.JobPurgeRunArtifacts, operations.TierDestructive, previewRunArtifactPurge},
	{operations.JobPurgeDatasets, operations.TierDestructive, previewDatasetPurge},
	{operations.JobPurgeDeletedSkills, operations.TierDestructive, previewDeletedSkillPurge},
	{operations.JobCollectObjects, operations.TierDestructive, previewObjectCollection},
	{operations.JobCheckSources, operations.TierReversible, previewSourceCheck},
	{operations.JobPurgeAudit, operations.TierDestructive, previewAuditPurge},
	{operations.JobPurgeFeedback, operations.TierDestructive, previewFeedbackPurge},
	{operations.JobRotatePartitions, operations.TierDestructive, previewPartitionRotation},
}

func MaintenanceActions(pool *pgxpool.Pool) []operations.Action {
	owners := maintenanceOwners{
		pool: pool, accounts: &identity.Service{Pool: pool}, runs: &run.Service{Pool: pool},
		datasets: &testlab.Service{Pool: pool}, skills: &registry.Service{Pool: pool},
		sources: &ingest.Service{Pool: pool}, feedback: &analytics.Service{Pool: pool},
	}
	actions := make([]operations.Action, len(maintenanceActions))
	for i, a := range maintenanceActions {
		preview := a.preview
		actions[i] = operations.Action{
			Name: operations.MaintenanceJobAction(a.job), Tier: a.tier,
			Preview: func(ctx context.Context) (operations.Preview, error) { return preview(ctx, owners) },
		}
	}
	return actions
}

func count(key string, n int64, atMost bool) operations.PreviewCount {
	return operations.PreviewCount{Key: key, Count: n, AtMost: atMost}
}

func batched(counts ...operations.PreviewCount) operations.Preview {
	return operations.Preview{Counts: counts, BatchLimit: MaintenanceBatch()}
}

func previewAccountPurge(ctx context.Context, o maintenanceOwners) (operations.Preview, error) {
	grace, err := AccountPurgeGrace()
	if err != nil {
		return operations.Preview{}, err
	}
	accounts, sessions, err := o.accounts.AccountPurgeBacklog(ctx, grace)
	if err != nil {
		return operations.Preview{}, err
	}
	return batched(count("accounts_past_grace", accounts, true), count("expired_sessions", sessions, false)), nil
}

func previewRunArtifactPurge(ctx context.Context, o maintenanceOwners) (operations.Preview, error) {
	outputs, intents, err := o.runs.ArtifactRetentionBacklog(ctx)
	if err != nil {
		return operations.Preview{}, err
	}
	return batched(count("run_outputs_past_retention", outputs, true), count("run_upload_intents_due", intents, true)), nil
}

func previewDatasetPurge(ctx context.Context, o maintenanceOwners) (operations.Preview, error) {
	datasets, intents, err := o.datasets.DatasetRetentionBacklog(ctx)
	if err != nil {
		return operations.Preview{}, err
	}
	return batched(count("datasets_past_retention", datasets, true), count("dataset_cleanups_due", intents, true)), nil
}

func previewDeletedSkillPurge(ctx context.Context, o maintenanceOwners) (operations.Preview, error) {
	grace, err := MaintenanceDuration(SkillDeletionGraceEnv)
	if err != nil {
		return operations.Preview{}, err
	}
	skills, err := o.skills.SkillsPastDeletionGrace(ctx, grace)
	if err != nil {
		return operations.Preview{}, err
	}
	return batched(count("deleted_skills_past_grace", skills, true)), nil
}

func previewObjectCollection(ctx context.Context, o maintenanceOwners) (operations.Preview, error) {
	objects, err := o.skills.CollectableObjects(ctx)
	if err != nil {
		return operations.Preview{}, err
	}
	return batched(count("orphan_objects", objects, true)), nil
}

func previewSourceCheck(ctx context.Context, o maintenanceOwners) (operations.Preview, error) {
	sources, err := o.sources.SourcesToCheck(ctx)
	if err != nil {
		return operations.Preview{}, err
	}
	return batched(count("sources_to_check", sources, false)), nil
}

func previewAuditPurge(ctx context.Context, o maintenanceOwners) (operations.Preview, error) {
	retention, err := MaintenanceDuration(AuditRetentionEnv)
	if err != nil {
		return operations.Preview{}, err
	}
	events, err := audit.CountExpired(ctx, o.pool, retention)
	if err != nil {
		return operations.Preview{}, err
	}
	return operations.Preview{Counts: []operations.PreviewCount{count("audit_events_past_retention", events, false)}}, nil
}

func previewFeedbackPurge(ctx context.Context, o maintenanceOwners) (operations.Preview, error) {
	retention, err := MaintenanceDuration(FeedbackRetentionEnv)
	if err != nil {
		return operations.Preview{}, err
	}
	reports, err := o.feedback.CountExpiredFeedback(ctx, retention)
	if err != nil {
		return operations.Preview{}, err
	}
	return operations.Preview{Counts: []operations.PreviewCount{count("feedback_reports_past_retention", reports, false)}}, nil
}

type partitionFamily struct {
	name, retentionKey string
	plan               func(ctx context.Context, pool *pgxpool.Pool, now time.Time, retention time.Duration) (partition.Report, int64, error)
}

func previewPartitionRotation(ctx context.Context, o maintenanceOwners) (operations.Preview, error) {
	now := time.Now().UTC()
	counts, err := planRotation(ctx, o.pool, now, partitionFamily{"trace", TraceRetentionEnv, trace.PlanPartitions})
	if err != nil || !AnalyticsCollected() {
		return operations.Preview{Counts: counts}, err
	}
	more, err := planRotation(ctx, o.pool, now, partitionFamily{"analytics", AnalyticsRetentionEnv, analytics.PlanPartitions})
	return operations.Preview{Counts: append(counts, more...)}, err
}

func planRotation(ctx context.Context, pool *pgxpool.Pool, now time.Time, family partitionFamily) ([]operations.PreviewCount, error) {
	retention, err := MaintenanceDuration(family.retentionKey)
	if err != nil {
		return nil, err
	}
	report, rows, err := family.plan(ctx, pool, now, retention)
	if err != nil {
		return nil, err
	}
	return []operations.PreviewCount{
		count(family.name+"_partitions_created", int64(len(report.Created)), false),
		count(family.name+"_partitions_dropped", int64(len(report.Dropped)), false),
		count(family.name+"_events_removed", rows, false),
	}, nil
}

func SkillPurger(pool *pgxpool.Pool) *registry.Service {
	return &registry.Service{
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
}

func AccountPurger(pool *pgxpool.Pool) *identity.Service {
	svc := &identity.Service{Pool: pool}
	WireWorkspacePurge(svc, pool)
	return svc
}

func WireWorkspacePurge(identitySvc *identity.Service, pool *pgxpool.Pool) {
	testlabPurgeSvc := &testlab.Service{Pool: pool, ClearSightings: objreconcile.ClearDatasetSightings}
	runPurgeSvc := &run.Service{Pool: pool, ClearSightings: objreconcile.ClearArtifactSightings}
	packagingPurgeSvc := &packaging.Service{Pool: pool, ClearSightings: objreconcile.ClearArtifactSightings}
	ingestPurgeSvc := &ingest.Service{Pool: pool, SourcesInVersions: registry.SourcesInVersions}

	identitySvc.PurgeAnalytics = analytics.PurgeWorkspace
	identitySvc.PurgeTestData = testlabPurgeSvc.PurgeWorkspace
	identitySvc.PurgeRunArtifacts = runPurgeSvc.PurgeWorkspace
	identitySvc.PurgeDownloads = packagingPurgeSvc.PurgeWorkspace
	identitySvc.PurgeCreation = creation.PurgeWorkspace
	identitySvc.PurgeEvaluations = eval.PurgeWorkspace
	identitySvc.PurgePublications = publishing.PurgeWorkspace
	identitySvc.PurgeSkills = SkillPurger(pool).PurgeWorkspace
	identitySvc.PurgeImportSources = ingestPurgeSvc.PurgeWorkspace
	identitySvc.DatasetObjectKeys = testlab.WorkspaceObjectKeys
	identitySvc.RunArtifactObjectKeys = run.WorkspaceObjectKeys
	identitySvc.DownloadArtifactObjectKeys = packaging.WorkspaceObjectKeys
	identitySvc.WorkspaceQuiescent = run.PurgeQuiescent
}
