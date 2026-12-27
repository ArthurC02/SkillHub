package worker

import (
	"context"

	"github.com/riverqueue/river"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/metrics"
	run "github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution"
)

type RunOrphanScanArgs struct{}

func (RunOrphanScanArgs) Kind() string { return run.OrphanScanJobKind }

type RunOrphanScanWorker struct {
	river.WorkerDefaults[RunOrphanScanArgs]
	Runs *run.Service
}

func (w *RunOrphanScanWorker) Work(ctx context.Context, _ *river.Job[RunOrphanScanArgs]) error {
	err := w.Runs.ScanOrphans(ctx)
	metrics.OrphanScanFinished.Inc()
	return err
}
