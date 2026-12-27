package trace

import (
	"context"
	"time"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/metrics"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
)

const searchObservationWindow = 24 * time.Hour

func (s *Service) PublishSearchGauges(ctx context.Context) error {
	now := time.Now().UTC()
	count, err := s.queries().SummarizeRuntimeSearchEvents(ctx, gen.SummarizeRuntimeSearchEventsParams{
		Since: pgconv.Timestamptz(now.Add(-searchObservationWindow)), Until: pgconv.Timestamptz(now),
	})
	if err != nil {
		metrics.RuntimeSearchEvents.Reset()
		metrics.RuntimeSearchObservedAt.Reset()
		metrics.RuntimeSearchObservationSuccess.WithLabelValues().Set(0)
		return err
	}
	metrics.RuntimeSearchEvents.WithLabelValues().Set(float64(count))
	metrics.RuntimeSearchObservedAt.WithLabelValues().Set(float64(now.Unix()))
	metrics.RuntimeSearchObservationSuccess.WithLabelValues().Set(1)
	return nil
}
