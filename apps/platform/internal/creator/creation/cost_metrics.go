package creation

import (
	"context"
	"time"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/metrics"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
	"github.com/jackc/pgx/v5/pgxpool"
)

const costObservationWindow = 24 * time.Hour

func PublishCostGauges(pool *pgxpool.Pool) func(context.Context) error {
	return func(ctx context.Context) error {
		until := time.Now().UTC()
		stats, err := gen.New(pool).SummarizeCreationCosts(ctx, gen.SummarizeCreationCostsParams{
			Since: pgconv.Timestamptz(until.Add(-costObservationWindow)), Until: pgconv.Timestamptz(until),
		})
		if err != nil {
			metrics.CreationCostSessions.Reset()
			metrics.CreationKnownSpend.Reset()
			metrics.CreationMaxKnownCost.Reset()
			metrics.CreationCostObservedAt.Reset()
			metrics.CreationCostObservationSuccess.WithLabelValues().Set(0)
			return err
		}
		metrics.CreationCostSessions.WithLabelValues("known").Set(float64(stats.Known))
		metrics.CreationCostSessions.WithLabelValues("unsettled").Set(float64(stats.Unsettled))
		metrics.CreationCostSessions.WithLabelValues("unknown").Set(float64(stats.Unknown))
		if stats.Known == 0 {
			metrics.CreationKnownSpend.Reset()
			metrics.CreationMaxKnownCost.Reset()
		} else {
			metrics.CreationKnownSpend.WithLabelValues().Set(stats.KnownUsd)
			metrics.CreationMaxKnownCost.WithLabelValues().Set(stats.MaxKnownUsd)
		}
		metrics.CreationCostObservedAt.WithLabelValues().Set(float64(until.Unix()))
		metrics.CreationCostObservationSuccess.WithLabelValues().Set(1)
		return nil
	}
}
