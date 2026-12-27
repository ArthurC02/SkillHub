package apiserver_test

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/ArthurC02/skillhub/apps/platform/internal/entrypoint/worker"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/metrics"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/evidence"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
)

func searchObservationPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	pool := isolatedAPIPool(t)
	resetSearchObservations()
	t.Cleanup(resetSearchObservations)
	return pool
}

func resetSearchObservations() {
	for _, gauge := range []*prometheus.GaugeVec{metrics.RuntimeSearchEvents, metrics.RuntimeSearchObservationSuccess, metrics.RuntimeSearchObservedAt} {
		gauge.Reset()
	}
}

func searchObservationRun(t *testing.T, pool *pgxpool.Pool) (*api, *client, string) {
	t.Helper()
	a := newAPI(t, pool)
	owner := a.login(t, freshName("search-observation"))
	runID := seedRun(t, pool, owner.workspaceID, seedSkill(t, pool, owner.workspaceID, freshName("search-observation-skill")))
	return a, owner, runID
}

func TestRuntimeSearchObservationUsesStoredEventsAndTheActualWorkerRefresh(t *testing.T) {
	pool := searchObservationPool(t)
	a, _, runID := searchObservationRun(t, pool)
	search := `{"tool_name":"mcp__skillhub__web_search","outcome":"succeeded","duration_ms":1,"search":{"query":"private-query-canary","source_urls":[],"cost_usd":null,"truncated":false}}`
	events := []string{
		event(runID, 1, 1, "tool_call", search),
		event(runID, 1, 2, "tool_call", strings.Replace(search, "succeeded", "failed", 1)),
		event(runID, 1, 3, "tool_call", strings.Replace(search, "succeeded", "denied", 1)),
		event(runID, 1, 4, "tool_call", `{"tool_name":"Bash","outcome":"succeeded","duration_ms":1}`),
		event(runID, 1, 5, "mcp_call", `{"tool_name":"mcp__skillhub__web_search"}`),
	}
	if code, report := a.ingest(t, runID, 1, events...); code != http.StatusAccepted || report.Stored != 5 {
		t.Fatalf("search evidence ingest = %d %+v", code, report)
	}
	if code, report := a.ingest(t, runID, 1, events...); code != http.StatusAccepted || report.Stored != 0 || report.Duplicate != 5 {
		t.Fatalf("search evidence replay = %d %+v", code, report)
	}
	for range 2 {
		set, err := worker.BuildWorkers(pool, worker.Deps{})
		if err != nil {
			t.Fatal(err)
		}
		before := time.Now().Unix()
		requireWorkerGaugeRefresh(t, set)
		assertSearchObservation(t, "3", before)
		requireWorkerGaugeRefresh(t, set)
		assertSearchObservation(t, "3", before)
	}
}

func assertSearchObservation(t *testing.T, want string, notBefore int64) {
	t.Helper()
	series := scrapedSeries(t)
	if series["skillhub_runtime_search_events"] != want || series["skillhub_runtime_search_observation_success"] != "1" {
		t.Fatalf("search observation = %q, success=%q; want %s, 1", series["skillhub_runtime_search_events"], series["skillhub_runtime_search_observation_success"], want)
	}
	at, err := strconv.ParseFloat(series["skillhub_runtime_search_observed_at_seconds"], 64)
	if err != nil || int64(at) < notBefore || int64(at) > time.Now().Unix() {
		t.Fatalf("search observation time = %v, %v", at, err)
	}
	for name := range series {
		if strings.HasPrefix(name, "skillhub_runtime_search_") && strings.Contains(name, "{") {
			t.Fatalf("search observation exposes dynamic labels: %s", name)
		}
	}
}

func insertSearchObservation(t *testing.T, pool *pgxpool.Pool, ws, runID, source, kind, tool string, seq int, at time.Time) {
	t.Helper()
	payload, err := json.Marshal(map[string]any{"tool_name": tool, "outcome": "succeeded", "duration_ms": 1})
	if err != nil {
		t.Fatal(err)
	}
	_, err = pool.Exec(context.Background(), `INSERT INTO trace_events
        (event_id, workspace_id, run_id, attempt, seq, occurred_at, event_type, source, schema_version, masked, masked_fields, payload)
        VALUES (gen_random_uuid(), $1, $2, 1, $3, $4, $5, $6, '1.0', true, '[]', $7)`, ws, runID, seq, at, kind, source, payload)
	if err != nil {
		t.Fatal(err)
	}
}

func TestRuntimeSearchObservationTimeWindowAndFixedEventIdentity(t *testing.T) {
	pool := searchObservationPool(t)
	_, owner, runID := searchObservationRun(t, pool)
	until := time.Now().UTC().Truncate(time.Microsecond)
	since := until.Add(-24 * time.Hour)
	for i, at := range []time.Time{since.Add(-time.Microsecond), since, until.Add(-time.Microsecond), until, until.Add(time.Microsecond)} {
		insertSearchObservation(t, pool, owner.workspaceID, runID, "sandbox", "tool_call", "mcp__skillhub__web_search", i+1, at)
	}
	insertSearchObservation(t, pool, owner.workspaceID, runID, "orchestrator", "tool_call", "mcp__skillhub__web_search", 1, since.Add(time.Hour))
	insertSearchObservation(t, pool, owner.workspaceID, runID, "sandbox", "mcp_call", "mcp__skillhub__web_search", 6, since.Add(time.Hour))
	insertSearchObservation(t, pool, owner.workspaceID, runID, "sandbox", "tool_call", "web_search", 7, since.Add(time.Hour))
	count, err := gen.New(pool).SummarizeRuntimeSearchEvents(context.Background(), gen.SummarizeRuntimeSearchEventsParams{Since: pgconv.Timestamptz(since), Until: pgconv.Timestamptz(until)})
	if err != nil || count != 2 {
		t.Fatalf("search window count = %d, %v; want exactly two boundary events", count, err)
	}
}

func TestRuntimeSearchObservationDisappearsOnReadFailureAndRecovers(t *testing.T) {
	pool := searchObservationPool(t)
	service := &trace.Service{Pool: pool}
	if err := service.PublishSearchGauges(context.Background()); err != nil {
		t.Fatal(err)
	}
	assertSearchObservation(t, "0", time.Now().Unix()-1)
	failedPool, err := pgxpool.NewWithConfig(context.Background(), pool.Config())
	if err != nil {
		t.Fatal(err)
	}
	failedPool.Close()
	failed := &trace.Service{Pool: failedPool}
	if err := failed.PublishSearchGauges(context.Background()); err == nil {
		t.Fatal("closed database produced a successful search observation")
	}
	series := scrapedSeries(t)
	for _, name := range []string{"skillhub_runtime_search_events", "skillhub_runtime_search_observed_at_seconds"} {
		if _, present := series[name]; present {
			t.Fatalf("unreadable search observation retained %s", name)
		}
	}
	if series["skillhub_runtime_search_observation_success"] != "0" {
		t.Fatal("unreadable search observation reports success")
	}
	_, owner, runID := searchObservationRun(t, pool)
	insertSearchObservation(t, pool, owner.workspaceID, runID, "sandbox", "tool_call", "mcp__skillhub__web_search", 1, time.Now().Add(-time.Minute))
	if err := service.PublishSearchGauges(context.Background()); err != nil {
		t.Fatal(err)
	}
	assertSearchObservation(t, "1", time.Now().Unix()-1)
}

func TestRuntimeSearchObservationPublisherUsesTheFullDayAndExcludesFutureEvents(t *testing.T) {
	pool := searchObservationPool(t)
	_, owner, runID := searchObservationRun(t, pool)
	now := time.Now()
	for i, offset := range []time.Duration{-25 * time.Hour, -23 * time.Hour, -time.Minute, time.Hour} {
		insertSearchObservation(t, pool, owner.workspaceID, runID, "sandbox", "tool_call", "mcp__skillhub__web_search", i+1, now.Add(offset))
	}
	if err := (&trace.Service{Pool: pool}).PublishSearchGauges(context.Background()); err != nil {
		t.Fatal(err)
	}
	assertSearchObservation(t, "2", now.Unix())
}

func TestRuntimeSearchObservationReflectsExistingTraceRetention(t *testing.T) {
	pool := searchObservationPool(t)
	_, owner, runID := searchObservationRun(t, pool)
	insertSearchObservation(t, pool, owner.workspaceID, runID, "sandbox", "tool_call", "mcp__skillhub__web_search", 1, time.Now().Add(-time.Minute))
	service := &trace.Service{Pool: pool}
	if err := service.PublishSearchGauges(context.Background()); err != nil {
		t.Fatal(err)
	}
	assertSearchObservation(t, "1", time.Now().Unix()-1)
	if _, err := trace.MaintainPartitions(context.Background(), pool, time.Now().AddDate(0, 3, 0), 30*24*time.Hour); err != nil {
		t.Fatal(err)
	}
	if err := service.PublishSearchGauges(context.Background()); err != nil {
		t.Fatal(err)
	}
	assertSearchObservation(t, "0", time.Now().Unix()-1)
}

func TestRuntimeSearchObservationIndexCoversNewPartitions(t *testing.T) {
	pool := searchObservationPool(t)
	var predicate *string
	if err := pool.QueryRow(context.Background(), `SELECT pg_get_expr(indpred, indrelid) FROM pg_index WHERE indexrelid='trace_events_runtime_search_time_idx'::regclass`).Scan(&predicate); err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{"tool_call", "sandbox", "mcp__skillhub__web_search"} {
		if predicate == nil || !strings.Contains(*predicate, expected) {
			t.Fatalf("search observation index lacks its fixed predicate %s: %v", expected, predicate)
		}
	}
	if _, err := pool.Exec(context.Background(), `CREATE TABLE trace_events_2090_01 PARTITION OF trace_events FOR VALUES FROM ('2090-01-01') TO ('2090-02-01')`); err != nil {
		t.Fatal(err)
	}
	var indexed bool
	err := pool.QueryRow(context.Background(), `SELECT EXISTS (
        SELECT 1 FROM pg_index i JOIN pg_inherits p ON p.inhrelid=i.indexrelid
        WHERE i.indrelid='trace_events_2090_01'::regclass
          AND p.inhparent='trace_events_runtime_search_time_idx'::regclass
          AND i.indisvalid)`).Scan(&indexed)
	if err != nil || !indexed {
		t.Fatalf("new trace partition has no valid search observation index: %t, %v", indexed, err)
	}
}
