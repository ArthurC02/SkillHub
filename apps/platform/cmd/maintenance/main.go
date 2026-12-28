package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/creation"
	"io"
	"log/slog"
	"os"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/entrypoint/wiring"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/audit"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/capacity"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/jobruns"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/partition"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/storage/objreconcile"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/storage/objstore"
	"github.com/ArthurC02/skillhub/apps/platform/internal/product/learning"
	"github.com/ArthurC02/skillhub/apps/platform/internal/product/operations"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/admission"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/delivery"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/discovery"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/library"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/publishing"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/design"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/evidence"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/improvement"
)

func main() {
	wiring.InstallLogging()
	if len(os.Args) != 2 {
		slog.Error("usage: maintenance purge-accounts|replay-purges|purge-audit|purge-feedback|" +
			"purge-run-artifacts|purge-datasets|purge-deleted-skills|" +
			"collect-objects|backup-objects|check-sources|rotate-partitions|report|approved|record-origins")
		os.Exit(2)
	}
	if code := runCommand(os.Args[1]); code != 0 {
		os.Exit(code)
	}
}

func runCommand(name string) int {
	if name != "record-origins" {
		return runJob(name)
	}
	if err := recordOrigins(context.Background(), os.Stdin); err != nil {
		slog.Error("record-origins failed", "error", err)
		return 1
	}
	return 0
}

func recordOrigins(ctx context.Context, input io.Reader) error {
	var origins []ingest.UploadedOrigin
	if err := json.NewDecoder(input).Decode(&origins); err != nil {
		return fmt.Errorf("record-origins reads the seed import's JSON list from stdin: %w", err)
	}
	if len(origins) == 0 {
		return errors.New("record-origins was given no origins")
	}
	pool, err := pgxpool.New(ctx, purgeDatabaseURL())
	if err != nil {
		return err
	}
	defer pool.Close()
	catalogues, err := (&identity.Service{Pool: pool}).CatalogWorkspaceIDs(ctx, pool)
	if err != nil {
		return err
	}
	tally, err := ingest.RecordUploadedOrigins(ctx, pool, catalogues, origins)
	logSweep("source origin recording", err, "recorded", tally.Recorded, "unchanged", tally.Unchanged)
	return err
}

var jobPeriods = map[string][]string{
	"daily": {"purge-accounts", "replay-purges", "purge-run-artifacts", "purge-datasets", "purge-deleted-skills",
		"collect-objects", "backup-objects", "check-sources", "report"},
	"weekly":   {"purge-audit", "purge-feedback"},
	"monthly":  {"rotate-partitions"},
	"frequent": {"approved"},
}

const (
	day   = 24 * time.Hour
	week  = 7 * day
	month = 31 * day

	frequently = 5 * time.Minute
)

var periodLengths = map[string]time.Duration{"daily": day, "weekly": week, "monthly": month, "frequent": frequently}

func scheduledJobs() []jobruns.Job {
	var jobs []jobruns.Job
	for period, names := range jobPeriods {
		for _, name := range names {
			jobs = append(jobs, jobruns.Job{Name: name, Period: periodLengths[period]})
		}
	}
	return jobs
}

func runJob(job string) int {
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, purgeDatabaseURL())
	if err != nil {
		slog.Error("database pool", "error", err)
		return 1
	}
	defer pool.Close()

	if err := jobruns.Register(ctx, pool, scheduledJobs()); err != nil {
		slog.Error("maintenance job registry not updated; running the job anyway", "error", err)
	}

	known, err := runExclusively(ctx, pool, job)
	if !known {
		slog.Error("unknown job", "job", job)
		return 2
	}
	if err != nil {
		slog.Error("maintenance job failed", "job", job, "error", err)
		return 1
	}
	if err := jobruns.RecordSuccess(ctx, pool, job); err != nil {
		slog.Error("maintenance job succeeded but its success was not recorded", "job", job, "error", err)
		return 1
	}
	return 0
}

func runExclusively(ctx context.Context, pool *pgxpool.Pool, job string) (known bool, err error) {
	if !slices.ContainsFunc(scheduledJobs(), func(j jobruns.Job) bool { return j.Name == job }) {
		return false, nil
	}
	return true, jobruns.Exclusively(ctx, pool, job, func() error { return runSubcommand(ctx, pool, job) })
}

func runSubcommand(ctx context.Context, pool *pgxpool.Pool, job string) error {
	switch job {
	case "check-sources":
		return checkSources(ctx, pool)
	case "report":
		return printCapacityReport(ctx, pool)
	case "approved":
		return runApproved(ctx, pool)
	default:
		return runDeletion(ctx, pool, job)
	}
}

func runDeletion(ctx context.Context, pool *pgxpool.Pool, job string) error {
	if refusals := wiring.RetentionRefusals(); len(refusals) > 0 {
		return fmt.Errorf("%s deletes data and is refused: %s", job, strings.Join(refusals, "; "))
	}
	switch job {
	case "purge-accounts":
		return purgeAccounts(ctx, pool)
	case "replay-purges":
		return replayPurges(ctx, pool)
	case "purge-feedback":
		return purgeFeedback(ctx, pool)
	case "purge-audit":
		return purgeAudit(ctx, pool)
	case "purge-run-artifacts":
		return purgeRunArtifacts(ctx, pool)
	case "purge-datasets":
		return purgeDatasets(ctx, pool)
	case "purge-deleted-skills":
		return purgeDeletedSkills(ctx, pool)
	case "collect-objects":
		return collectObjects(ctx, pool)
	case "backup-objects":
		return backupObjects(ctx)
	case "rotate-partitions":
		return rotatePartitions(ctx, pool)
	default:
		return fmt.Errorf("%s is not a maintenance subcommand", job)
	}
}

func runApproved(ctx context.Context, pool *pgxpool.Pool) error {
	return (&operations.Service{Pool: pool}).WorkApprovedProposals(ctx, func(ctx context.Context, action string) error {
		return runApprovedAction(ctx, pool, action)
	})
}

func runApprovedAction(ctx context.Context, pool *pgxpool.Pool, action string) error {
	outcome := runProposedJob(ctx, pool, action)
	if errors.Is(outcome, jobruns.ErrAlreadyRunning) {
		slog.Info("approved "+action+" waits for the scheduled run that holds the job", "error", outcome)
		return fmt.Errorf("%w: %w", operations.ErrActionBusy, outcome)
	}
	logSweep("approved "+action, outcome)
	return outcome
}

func runProposedJob(ctx context.Context, pool *pgxpool.Pool, action string) error {
	job, ok := operations.MaintenanceJobOf(action)
	if !ok || !slices.Contains(operations.ProposableMaintenanceJobs, job) {
		return fmt.Errorf("%s names no maintenance job", action)
	}
	if _, err := runExclusively(ctx, pool, job); err != nil {
		return err
	}
	return jobruns.RecordSuccess(ctx, pool, job)
}

func printCapacityReport(ctx context.Context, pool *pgxpool.Pool) error {
	rate, err := capacity.ParseRestoreRate(os.Getenv(capacity.RestoreRateEnv))
	if err != nil {
		return err
	}
	now := time.Now()
	report, err := capacity.Store{Pool: pool, Rate: rate}.Report(ctx, now)
	if err != nil {
		return err
	}
	jobs, err := jobruns.List(ctx, pool, now)
	if err != nil {
		return err
	}
	return json.NewEncoder(os.Stdout).Encode(struct {
		Capacity        capacity.Report  `json:"capacity"`
		MaintenanceJobs []jobruns.Status `json:"maintenance_jobs"`
	}{report, jobs})
}

func purgeDatasets(ctx context.Context, pool *pgxpool.Pool) error {
	svc := &testlab.Service{Pool: pool, ClearSightings: objreconcile.ClearDatasetSightings}
	return purgeRetained(ctx, pool, retentionPasses{
		sweep: "dataset purge", purgedKey: "datasets_purged",
		expired: objreconcile.RetentionOwner{List: wiring.ReconcileCandidates(svc.ExpiredDatasetCandidates), Mark: svc.MarkDatasetPurged},
		intents: objreconcile.RetentionOwner{
			List: wiring.ReconcileCandidates(svc.DatasetCleanupIntentCandidates),
			Mark: svc.MarkDatasetCleanupIntentPurged, Guard: svc.GuardDatasetObjectRemoval,
		},
	})
}

type retentionPasses struct {
	sweep, purgedKey string
	expired, intents objreconcile.RetentionOwner
}

func purgeRetained(ctx context.Context, pool *pgxpool.Pool, passes retentionPasses) error {
	store, err := wiring.ObjectStoreFromEnv()
	if err != nil {
		return err
	}
	return passes.run(ctx, pool, store)
}

func (p retentionPasses) run(ctx context.Context, pool *pgxpool.Pool, store objreconcile.ObjectStore) error {
	n, err := objreconcile.PurgeExpired(ctx, pool, store, p.expired, wiring.MaintenanceBatch())
	intentN, intentErr := objreconcile.PurgeExpired(ctx, pool, store, p.intents, wiring.MaintenanceBatch())
	err = errors.Join(err, intentErr)
	logSweep(p.sweep, err, p.purgedKey, n, "upload_intents_purged", intentN)
	return err
}

func rotatePartitions(ctx context.Context, pool *pgxpool.Pool) error {
	now := time.Now().UTC()
	traceErr := rotateWithin(wiring.TraceRetentionEnv, trace.PartitionedTable, func(retention time.Duration) (partition.Report, error) {
		return trace.MaintainPartitions(ctx, pool, now, retention)
	})
	if !wiring.AnalyticsCollected() {
		slog.Info("ANALYTICS_RETENTION not set; no funnel events are collected and existing analytics partitions are kept until it is set")
		return traceErr
	}
	analyticsErr := rotateWithin(wiring.AnalyticsRetentionEnv, analytics.PartitionedTable, func(retention time.Duration) (partition.Report, error) {
		return analytics.MaintainPartitions(ctx, pool, now, retention)
	})
	return errors.Join(traceErr, analyticsErr)
}

func rotateWithin(retentionKey, table string, maintain func(time.Duration) (partition.Report, error)) error {
	retention, err := wiring.MaintenanceDuration(retentionKey)
	if err != nil {
		return err
	}
	report, err := maintain(retention)
	logSweep(table+" partition rotation", err, "created", report.Created, "dropped", report.Dropped)
	return err
}

func purgeAudit(ctx context.Context, pool *pgxpool.Pool) error {
	retention, err := wiring.MaintenanceDuration(wiring.AuditRetentionEnv)
	if err != nil {
		return err
	}
	n, err := audit.PurgeExpired(ctx, pool, retention)
	if err == nil {
		slog.Info("audit purge complete", "events_removed", n)
	}
	return err
}

func purgeRunArtifacts(ctx context.Context, pool *pgxpool.Pool) error {
	svc := &run.Service{Pool: pool, ClearSightings: objreconcile.ClearArtifactSightings}
	return purgeRetained(ctx, pool, retentionPasses{
		sweep: "run artifact purge", purgedKey: "artifacts_purged",
		expired: objreconcile.RetentionOwner{
			List: wiring.ReconcileCandidates(svc.ExpiredArtifactCandidates),
			Mark: svc.MarkRunOutputPurged, Guard: svc.GuardArtifactUploadIntentRemoval,
		},
		intents: objreconcile.RetentionOwner{
			List: wiring.ReconcileCandidates(svc.ArtifactUploadIntentCandidates),
			Mark: svc.MarkArtifactUploadIntentPurged, Guard: svc.GuardArtifactUploadIntentRemoval,
		},
	})
}

func purgeDeletedSkills(ctx context.Context, pool *pgxpool.Pool) error {
	grace, err := wiring.MaintenanceDuration(wiring.SkillDeletionGraceEnv)
	if err != nil {
		return err
	}
	sweep, err := registryPurger(pool).PurgeDeletedSkills(ctx, grace, wiring.MaintenanceBatch())
	if err == nil {

		slog.Info("deleted skill purge complete",
			"skills_purged", sweep.Purged, "waiting", sweep.Waiting, "kept", sweep.Kept)
	}
	return err
}

func collectObjects(ctx context.Context, pool *pgxpool.Pool) error {
	store, err := wiring.ObjectStoreFromEnv()
	if err != nil {
		return err
	}
	c, err := (&registry.Service{Pool: pool}).CollectOrphanObjects(ctx, store, wiring.MaintenanceBatch())

	logSweep("orphan object collection", err,
		"objects_collected", c.Collected, "entries_dropped", c.Dropped, "queue_depth", c.Depth)
	return err
}

func purgeFeedback(ctx context.Context, pool *pgxpool.Pool) error {
	retention, err := wiring.MaintenanceDuration(wiring.FeedbackRetentionEnv)
	if err != nil {
		return err
	}
	n, err := (&analytics.Service{Pool: pool}).PurgeExpiredFeedback(ctx, retention)
	if err == nil {
		slog.Info("feedback purge complete", "reports_removed", n)
	}
	return err
}

func purgeAccounts(ctx context.Context, pool *pgxpool.Pool) error {
	store, err := wiring.ObjectStoreFromEnv()
	if err != nil {
		return err
	}
	grace, err := wiring.AccountPurgeGrace()
	if err != nil {
		return err
	}
	svc := purgeService(pool)
	n, purgeErr := svc.PurgeExpiredAccounts(ctx, store, grace, wiring.MaintenanceBatch())

	logSweep("account purge", purgeErr, "accounts_purged", n)

	sessions, sessionsErr := svc.CleanupExpiredSessions(ctx)
	if sessionsErr == nil {
		slog.Info("expired sessions removed", "sessions", sessions)
	}
	return errors.Join(purgeErr, sessionsErr)
}

func replayPurges(ctx context.Context, pool *pgxpool.Pool) error {
	store, err := wiring.ObjectStoreFromEnv()
	if err != nil {
		return err
	}
	n, err := identity.PurgeLedgerReplay{Accounts: purgeService(pool)}.Run(ctx, store)
	logSweep("purge ledger replay", err, "accounts_purged_again", n)
	return err
}

func backupObjects(ctx context.Context) error {
	source, err := wiring.ObjectStoreFromEnv()
	if err != nil {
		return err
	}
	backup, err := wiring.ObjectBackupStoreFromEnv()
	if err != nil {
		return err
	}
	r, err := objstore.Mirror(ctx, source, backup, objstore.MirrorPolicy{
		Now: time.Now(), Retention: wiring.ObjectBackupRetention, Sample: wiring.ObjectBackupSample,
	})
	logSweep("object backup", err, "copied", r.Copied, "tombstoned", r.Tombstoned,
		"expired", r.Expired, "revived", r.Revived, "sampled", r.Sampled)
	return err
}

func logSweep(sweep string, err error, counts ...any) {
	if err != nil {
		slog.Error(sweep+" stopped early; the counts are what it finished", append(counts, "error", err)...)
		return
	}
	slog.Info(sweep+" complete", counts...)
}

func registryPurger(pool *pgxpool.Pool) *registry.Service {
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

func purgeService(pool *pgxpool.Pool) *identity.Service {
	testlabSvc := &testlab.Service{Pool: pool, ClearSightings: objreconcile.ClearDatasetSightings}
	runSvc := &run.Service{Pool: pool, ClearSightings: objreconcile.ClearArtifactSightings}
	packagingSvc := &packaging.Service{Pool: pool, ClearSightings: objreconcile.ClearArtifactSightings}
	registrySvc := registryPurger(pool)
	ingestSvc := &ingest.Service{Pool: pool, SourcesInVersions: registry.SourcesInVersions}
	return &identity.Service{
		Pool: pool,
		WorkspacePurges: identity.WorkspacePurges{
			PurgeAnalytics:     analytics.PurgeWorkspace,
			PurgeTestData:      testlabSvc.PurgeWorkspace,
			PurgeRunArtifacts:  runSvc.PurgeWorkspace,
			PurgeDownloads:     packagingSvc.PurgeWorkspace,
			PurgeSkills:        registrySvc.PurgeWorkspace,
			PurgeImportSources: ingestSvc.PurgeWorkspace,
			PurgeCreation:      creation.PurgeWorkspace,
			PurgeEvaluations:   eval.PurgeWorkspace,
			PurgePublications:  publishing.PurgeWorkspace,
		},
		DatasetObjectKeys:          testlab.WorkspaceObjectKeys,
		RunArtifactObjectKeys:      run.WorkspaceObjectKeys,
		DownloadArtifactObjectKeys: packaging.WorkspaceObjectKeys,
		WorkspaceQuiescent:         run.PurgeQuiescent,
	}
}

func checkSources(ctx context.Context, pool *pgxpool.Pool) error {
	svc := &ingest.Service{Pool: pool, Fetcher: wiring.ImportFetcher(wiring.PostureFromEnv())}
	sweep, err := svc.CheckSources(ctx, wiring.MaintenanceBatch())
	if err != nil {
		return err
	}
	slog.Info("source check complete", "checked", sweep.Checked, "unavailable", sweep.Unavailable,
		"changed", sweep.Changed, "uncompared", sweep.Uncompared)
	return nil
}

func purgeDatabaseURL() string {
	if url := os.Getenv("SKILLHUB_PURGE_DATABASE_URL"); url != "" {
		return url
	}
	slog.Info("SKILLHUB_PURGE_DATABASE_URL not set; purging under the API role (DATABASE_URL)")
	return os.Getenv("DATABASE_URL")
}
