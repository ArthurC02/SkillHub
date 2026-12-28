package worker

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/riverqueue/river"
	"github.com/riverqueue/river/rivertype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/metrics"
)

func scrapedValue(t *testing.T, series string) (float64, bool) {
	t.Helper()
	rec := httptest.NewRecorder()
	promhttp.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	for _, line := range strings.Split(rec.Body.String(), "\n") {
		if value, ok := strings.CutPrefix(line, series+" "); ok {
			v, err := strconv.ParseFloat(value, 64)
			if err != nil {
				t.Fatal(err)
			}
			return v, true
		}
	}
	return 0, false
}

func exhaustedSeries(kind string) string {
	return `skillhub_queue_job_exhausted_total{kind="` + kind + `"}`
}

func TestOnlyALastAttemptOfANonRunJobCountsAsExhausted(t *testing.T) {
	handler := riverConfig(river.NewWorkers(), nil, false).ErrorHandler
	if handler == nil {
		t.Fatal("the queue has no error handler")
	}
	failed := func(job *rivertype.JobRow) {
		handler.HandleError(context.Background(), job, errors.New("boom"))
	}
	panicked := func(job *rivertype.JobRow) {
		handler.HandlePanic(context.Background(), job, "boom", "trace")
	}
	for _, tc := range []struct {
		name    string
		kind    string
		attempt int
		fail    func(*rivertype.JobRow)
		want    float64
	}{
		{"an error with one attempt left", "evaluate_run", 24, failed, 0},
		{"an error on the last attempt", "evaluate_run", 25, failed, 1},
		{"an error past the last attempt", "evaluate_run", 26, failed, 1},
		{"a panic with one attempt left", "enrichment_backfill", 24, panicked, 0},
		{"a panic on the last attempt", "enrichment_backfill", 25, panicked, 1},
		{"a Run job on its last attempt", "run_execute", 25, failed, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			before, _ := scrapedValue(t, exhaustedSeries(tc.kind))

			tc.fail(&rivertype.JobRow{Kind: tc.kind, Attempt: tc.attempt, MaxAttempts: 25})

			after, _ := scrapedValue(t, exhaustedSeries(tc.kind))
			if got := after - before; got != tc.want {
				t.Fatalf("counted %g, want %g", got, tc.want)
			}
		})
	}
}

func TestEveryNonRunWorkerPublishesItsExhaustionSeriesBeforeTheFirstLoss(t *testing.T) {
	metrics.QueueJobExhausted.Reset()
	pool, deps := testDeps(t)
	if _, err := BuildWorkers(pool, deps); err != nil {
		t.Fatal(err)
	}
	for _, kind := range []string{"evaluate_run", "enrichment_backfill", "partition_create"} {
		if value, ok := scrapedValue(t, exhaustedSeries(kind)); !ok || value != 0 {
			t.Errorf("%s: series = %g (present %v), want 0", kind, value, ok)
		}
	}
	if _, ok := scrapedValue(t, exhaustedSeries("run_execute")); ok {
		t.Error("a Run job has an exhaustion series")
	}
}

func TestAnUnreadablePartitionListWithdrawsTheGaugeInsteadOfKeepingTheOldValue(t *testing.T) {
	pool, deps := testDeps(t)
	set, err := BuildWorkers(pool, deps)
	if err != nil {
		t.Fatal(err)
	}
	metrics.NextMonthPartition.WithLabelValues("trace_events").Set(1)
	metrics.NextMonthPartition.WithLabelValues("analytics_events").Set(1)

	var failures []string
	for _, publish := range set.Gauges {
		if err := publish(context.Background()); err != nil {
			failures = append(failures, err.Error())
		}
	}

	for _, table := range []string{"trace_events", "analytics_events"} {
		if !strings.Contains(strings.Join(failures, "\n"), "list partitions of "+table) {
			t.Errorf("no gauge publisher read the partitions of %s: %v", table, failures)
		}
		if value, ok := scrapedValue(t, `skillhub_next_month_partition_exists{table="`+table+`"}`); ok {
			t.Errorf("%s still publishes %g after a failed read", table, value)
		}
	}
}
