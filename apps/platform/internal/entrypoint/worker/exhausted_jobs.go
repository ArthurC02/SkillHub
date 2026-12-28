package worker

import (
	"context"
	"strings"

	"github.com/riverqueue/river"
	"github.com/riverqueue/river/rivertype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/metrics"
)

type exhaustedJobs struct{}

func (exhaustedJobs) HandleError(_ context.Context, job *rivertype.JobRow, _ error) *river.ErrorHandlerResult {
	countExhausted(job)
	return nil
}

func (exhaustedJobs) HandlePanic(_ context.Context, job *rivertype.JobRow, _ any, _ string) *river.ErrorHandlerResult {
	countExhausted(job)
	return nil
}

func countExhausted(job *rivertype.JobRow) {
	if job.Attempt >= job.MaxAttempts && !isRunJob(job.Kind) {
		metrics.QueueJobExhausted.WithLabelValues(job.Kind).Inc()
	}
}

func isRunJob(kind string) bool { return strings.HasPrefix(kind, "run_") }
