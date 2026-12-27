package wiring

import (
	"context"
	"fmt"
	"os"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	identity "github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/audit"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/partition"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/envx"
	analytics "github.com/ArthurC02/skillhub/apps/platform/internal/product/learning"
	"github.com/ArthurC02/skillhub/apps/platform/internal/product/operations"
	ingest "github.com/ArthurC02/skillhub/apps/platform/internal/skill/admission"
	registry "github.com/ArthurC02/skillhub/apps/platform/internal/skill/library"
	testlab "github.com/ArthurC02/skillhub/apps/platform/internal/trial/design"
	trace "github.com/ArthurC02/skillhub/apps/platform/internal/trial/evidence"
	run "github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution"
)

const defaultMaintenanceBatch = 100

const (
	TraceRetentionEnv     = "TRACE_RETENTION"
	AnalyticsRetentionEnv = "ANALYTICS_RETENTION"
	AuditRetentionEnv     = "AUDIT_RETENTION"
	FeedbackRetentionEnv  = "FEEDBACK_RETENTION"
	SkillDeletionGraceEnv = "SKILL_DELETION_GRACE"
)

func AnalyticsCollected() bool {
	return os.Getenv(AnalyticsRetentionEnv) != ""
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

func count(key, unit string, n int64, atMost bool, limit int32) operations.PreviewCount {
	return operations.PreviewCount{Key: key, Count: n, AtMost: atMost, Unit: unit, BatchLimit: limit}
}

func previewCounts(counts ...operations.PreviewCount) operations.Preview {
	return operations.Preview{Counts: counts}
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
	return previewCounts(count("accounts_past_grace", "account", accounts, true, MaintenanceBatch()), count("expired_sessions", "session", sessions, false, 0)), nil
}

func previewRunArtifactPurge(ctx context.Context, o maintenanceOwners) (operations.Preview, error) {
	outputs, intents, err := o.runs.ArtifactRetentionBacklog(ctx)
	if err != nil {
		return operations.Preview{}, err
	}
	return previewCounts(count("run_outputs_past_retention", "run_output", outputs, true, MaintenanceBatch()), count("run_upload_intents_due", "upload_intent", intents, true, MaintenanceBatch())), nil
}

func previewDatasetPurge(ctx context.Context, o maintenanceOwners) (operations.Preview, error) {
	datasets, intents, err := o.datasets.DatasetRetentionBacklog(ctx)
	if err != nil {
		return operations.Preview{}, err
	}
	return previewCounts(count("datasets_past_retention", "dataset", datasets, true, MaintenanceBatch()), count("dataset_cleanups_due", "upload_intent", intents, true, MaintenanceBatch())), nil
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
	return previewCounts(count("deleted_skills_past_grace", "skill", skills, true, MaintenanceBatch())), nil
}

func previewObjectCollection(ctx context.Context, o maintenanceOwners) (operations.Preview, error) {
	objects, err := o.skills.CollectableObjects(ctx)
	if err != nil {
		return operations.Preview{}, err
	}
	return previewCounts(count("orphan_objects", "object", objects, true, MaintenanceBatch())), nil
}

func previewSourceCheck(ctx context.Context, o maintenanceOwners) (operations.Preview, error) {
	sources, err := o.sources.SourcesToCheck(ctx)
	if err != nil {
		return operations.Preview{}, err
	}
	return previewCounts(count("sources_to_check", "source", sources, false, MaintenanceBatch())), nil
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
	return previewCounts(count("audit_events_past_retention", "event", events, false, 0)), nil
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
	return previewCounts(count("feedback_reports_past_retention", "feedback_report", reports, false, 0)), nil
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
		count(family.name+"_partitions_created", "partition", int64(len(report.Created)), false, 0),
		count(family.name+"_partitions_dropped", "partition", int64(len(report.Dropped)), false, 0),
		count(family.name+"_events_removed", "event", rows, false, 0),
	}, nil
}
