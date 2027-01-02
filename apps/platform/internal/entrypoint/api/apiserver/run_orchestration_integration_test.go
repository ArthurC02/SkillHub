package apiserver_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/riverqueue/river"

	"github.com/ArthurC02/skillhub/apps/platform/internal/entrypoint/wiring"
	"github.com/ArthurC02/skillhub/apps/platform/internal/entrypoint/worker"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/integration/llmclient"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/messaging/outbox"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution/providertest"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/improvement"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/improvement/llmadapter"
)

func withProvider(
	t *testing.T, a *api, pool *pgxpool.Pool, plan providertest.Plan, evaluator ...*eval.Service,
) (*providertest.Fake, *run.Service) {
	t.Helper()
	clearRunBacklog(t, pool)
	fake := providertest.New("fake_sandbox", "test-token")
	fake.Plan = plan
	t.Cleanup(fake.Close)

	registry := run.NewRegistry(fake.Provider())

	a.runs.Providers = registry

	svc := *a.runs
	svc.Providers = registry
	svc.Store = a.packages
	svc.PollInterval = 20 * time.Millisecond
	svc.SlotWaitInterval = 20 * time.Millisecond
	evalSvc := a.evaluations
	if len(evaluator) == 1 {
		evalSvc = evaluator[0]
	}
	startWorkerWith(t, &svc, evalSvc)
	return fake, &svc
}

func clearRunBacklog(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	ctx := context.Background()
	if _, err := pool.Exec(ctx, `DELETE FROM river_job`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM dispatch_halts`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
		UPDATE runs
		SET status = 'failed', finished_at = now(), cleanup_status = 'cleaned',
		    status_reason = 'abandoned by a later test'
		WHERE status NOT IN ('succeeded', 'failed', 'cancelled', 'timed_out')`); err != nil {
		t.Fatal(err)
	}
}

func waitForCleanup(t *testing.T, c *client, runID string) runView {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	var last runView
	for time.Now().Before(deadline) {
		_, last = c.getRun(t, runID)
		if last.CleanupStatus.Value == string(gen.RunCleanupStatusCleaned) {
			return last
		}
		time.Sleep(25 * time.Millisecond)
	}
	t.Fatalf("run %s never finished cleanup; last cleanup_status %+v", runID, last.CleanupStatus)
	return last
}

func TestARunWhoseTestCaseCarriesAFileIsDispatchedWithAGrantForIt(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-dataset-run")
	if _, err := pool.Exec(context.Background(), `
		INSERT INTO datasets (workspace_id, test_case_id, file_name, content_type,
		                      size_bytes, content_hash, object_key, expires_at)
		VALUES ($1, $2, 'input.csv', 'text/csv', 9, 'sha256:dispatch-input',
		        'datasets/dispatch-input.csv', now() + interval '90 days')`,
		mustUUID(t, f.workspaceID), mustUUID(t, f.testCaseID)); err != nil {
		t.Fatal(err)
	}
	fake, _ := withProvider(t, a, pool, providertest.Plan{RunningPolls: 1})

	created := f.start(t)
	final := waitForStatus(t, f.client, created.RunID, string(gen.RunStatusSucceeded))
	if final.StatusReason == "" {
		t.Error("a terminal transition records no reason")
	}
	if fake.Dispatches() != 1 {
		t.Errorf("dispatches = %d, want 1", fake.Dispatches())
	}
}

func TestRunWalksTheStateMachineAndIsCleanedUp(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-happy-run")
	fake, _ := withProvider(t, a, pool, providertest.Plan{CreatingPolls: 1, RunningPolls: 1})

	created := f.start(t)
	final := waitForStatus(t, f.client, created.RunID, string(gen.RunStatusSucceeded))

	var path []string
	for _, tr := range final.Transitions {
		path = append(path, tr.To)
		if tr.Reason == "" {
			t.Errorf("transition to %s recorded no reason", tr.To)
		}
	}
	want := []string{"queued", "provisioning", "preparing", "running", "evaluating", "succeeded"}
	if strings.Join(path, ",") != strings.Join(want, ",") {
		t.Errorf("transition path = %v, want %v", path, want)
	}
	if final.FailureClass.Value != "" {
		t.Errorf("a successful run carries failure_class %q", final.FailureClass.Value)
	}

	if !strings.Contains(final.StatusReason, "另一個判斷") ||
		!strings.Contains(final.StatusReason, "評估") {
		t.Errorf("success reason = %q, want it to keep execution and task verdict apart "+
			"and to point at the evaluation", final.StatusReason)
	}
	if strings.Contains(final.StatusReason, "EVAL-001") {
		t.Errorf("the overturned TODO's wording is still here: %q", final.StatusReason)
	}

	if final.Provider != "fake_sandbox" {
		t.Errorf("run provider = %q, want fake_sandbox", final.Provider)
	}
	if len(final.Attempts) != 1 {
		t.Fatalf("attempts = %d, want 1", len(final.Attempts))
	}
	if final.Attempts[0].ProviderRunID == "" {
		t.Error("the attempt recorded no provider_run_id, so the sandbox could never be reconciled")
	}
	if fake.Dispatches() != 1 {
		t.Errorf("the provider was dispatched to %d times for one run", fake.Dispatches())
	}

	waitForCleanup(t, f.client, created.RunID)
	if fake.Live() != 0 {
		t.Errorf("%d sandboxes are still held after cleanup", fake.Live())
	}
}

func TestAFinishedRunIsEvaluatedThroughItsDomainEventExactlyOnce(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-event-driven-eval")
	withProvider(t, a, pool, providertest.Plan{CreatingPolls: 1, RunningPolls: 1})

	created := f.start(t)
	waitForStatus(t, f.client, created.RunID, string(gen.RunStatusSucceeded))

	deadline := time.Now().Add(20 * time.Second)
	for !evaluationPipelineHasSettled(t, pool, created.RunID) {
		if time.Now().After(deadline) {
			t.Fatal("the run's event was never published and its evaluation job never finished")
		}
		time.Sleep(50 * time.Millisecond)
	}
	if n := evaluations(t, pool, created.RunID); n != 1 {
		t.Fatalf("the run's domain event produced %d evaluations, want exactly 1", n)
	}
	if n := countRow(t, pool, `SELECT count(*) FROM river_job WHERE kind = 'evaluate_run' AND args->>'run_id' = $1`,
		created.RunID); n != 1 {
		t.Fatalf("the run's domain event enqueued %d evaluation jobs, want exactly 1", n)
	}

	var event outbox.Event
	if err := pool.QueryRow(context.Background(), `
		SELECT event_id, event_type, event_version, occurred_at, correlation_id,
		       causation_id, workspace_id, aggregate_type, aggregate_id, payload, published_at
		FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'run.succeeded'`,
		mustUUID(t, created.RunID),
	).Scan(&event.EventID, &event.EventType, &event.EventVersion, &event.OccurredAt,
		&event.CorrelationID, &event.CausationID, &event.WorkspaceID, &event.AggregateType,
		&event.AggregateID, &event.Payload, &event.PublishedAt); err != nil {
		t.Fatal(err)
	}
	var changed outbox.RunStatusChanged
	if err := json.Unmarshal(event.Payload, &changed); err != nil {
		t.Fatalf("the published payload is not a run status change: %v", err)
	}
	if changed.ToStatus != string(gen.RunStatusSucceeded) || changed.FromStatus != string(gen.RunStatusEvaluating) {
		t.Errorf("the published event says %q arriving from %q, want succeeded from evaluating",
			changed.ToStatus, changed.FromStatus)
	}
	consumer := &eval.RunEventConsumer{
		HasCurrentEvaluation: a.evaluations.HasCurrentEvaluation,
		Enqueue: func(context.Context, eval.JobArgs) error {
			t.Error("a redelivered run.succeeded enqueued a second evaluation")
			return nil
		},
	}
	if err := consumer.Deliver(context.Background(), event); err != nil {
		t.Fatal(err)
	}
	if n := evaluations(t, pool, created.RunID); n != 1 {
		t.Fatalf("after redelivery the run has %d evaluations, want 1", n)
	}
}

func TestWorkerDeliversEvaluationThroughGoPythonAndGateway(t *testing.T) {
	python := creationPythonExecutable(t)
	marker := "worker-gateway-" + strconv.FormatInt(time.Now().UnixNano(), 10)
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1/chat/completions" {
			t.Errorf("gateway request = %s %s", r.Method, r.URL.Path)
			http.NotFound(w, r)
			return
		}
		if got := r.Header.Get("Authorization"); got != "Bearer test-service-key" {
			t.Errorf("gateway authorization = %q", got)
		}
		content, err := json.Marshal(llmclient.JudgeVerdict{
			CriterionResults: []llmclient.CriterionVerdict{{
				CriterionID: "c1", Result: "undetermined", Reason: "the fixture run has no final output to verify", EvidenceRefs: []llmclient.JudgeEvidenceRef{},
			}},
			Overall: "undetermined", Summary: marker,
		})
		if err != nil {
			t.Errorf("marshal gateway verdict: %v", err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("x-litellm-response-cost", "0.01")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"id": "chatcmpl-worker-evaluation", "object": "chat.completion", "created": 1,
			"model": "fixture-model", "choices": []map[string]any{{
				"index": 0, "message": map[string]any{"role": "assistant", "content": string(content)}, "finish_reason": "stop",
			}},
			"usage": map[string]int{"prompt_tokens": 10, "completion_tokens": 10, "total_tokens": 20},
		})
	}))
	t.Cleanup(gateway.Close)
	pythonURL := startCreationPython(t, python, gateway.URL)

	pool := requireDB(t)
	a := newAPI(t, pool)
	evaluator := *a.evaluations
	evaluator.Judge = llmadapter.JudgeOrNone(&llmclient.Client{BaseURL: pythonURL, Token: "test-service"})
	f := newFixture(t, a, pool, "worker-go-python-evaluation")
	withProvider(t, a, pool, providertest.Plan{CreatingPolls: 1, RunningPolls: 1}, &evaluator)

	created := f.start(t)
	waitForStatus(t, f.client, created.RunID, string(gen.RunStatusSucceeded))
	deadline := time.Now().Add(20 * time.Second)
	for evaluations(t, pool, created.RunID) == 0 && time.Now().Before(deadline) {
		time.Sleep(50 * time.Millisecond)
	}
	if got := evaluations(t, pool, created.RunID); got != 1 {
		t.Fatalf("worker evaluations = %d, want 1", got)
	}
	body := waitForEvaluation(t, f.client, created.RunID, 20*time.Second)
	if body.Status != "completed" || body.Overall != "undetermined" {
		t.Fatalf("worker evaluation = status %q, overall %q", body.Status, body.Overall)
	}
	if body.Summary != marker {
		t.Fatalf("worker evaluation summary = %q, want the gateway's unique response %q", body.Summary, marker)
	}
	if body.JudgeModel != "fixture-model" || body.JudgePromptVersion != "judge-run/v4" {
		t.Errorf("judge provenance = %q / %q", body.JudgeModel, body.JudgePromptVersion)
	}
	assertEvaluationTraceEvents(t, pool, created.RunID, "ok")
}

func evaluationPipelineHasSettled(t *testing.T, pool *pgxpool.Pool, runID string) bool {
	t.Helper()
	var settled bool
	if err := pool.QueryRow(context.Background(), `SELECT
		EXISTS (SELECT 1 FROM outbox_events WHERE aggregate_id = $1 AND event_type = 'run.succeeded' AND published_at IS NOT NULL)
		AND EXISTS (SELECT 1 FROM river_job WHERE kind = 'evaluate_run' AND args->>'run_id' = $1::text)
		AND NOT EXISTS (SELECT 1 FROM river_job WHERE kind = 'evaluate_run' AND args->>'run_id' = $1::text
			AND state IN ('available', 'pending', 'retryable', 'running', 'scheduled'))`,
		runID).Scan(&settled); err != nil {
		t.Fatal(err)
	}
	return settled
}

func evaluations(t *testing.T, pool *pgxpool.Pool, runID string) int {
	t.Helper()
	var n int
	if err := pool.QueryRow(context.Background(),
		"SELECT count(*) FROM evaluations WHERE run_id = $1", mustUUID(t, runID)).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestCancelReachesTheProviderAndStopsTheRun(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-cancel-live")
	fake, _ := withProvider(t, a, pool, providertest.Plan{StuckRunning: true})

	created := f.start(t)
	waitForStatus(t, f.client, created.RunID, string(gen.RunStatusRunning))

	code, view := f.postJSON(t, "/runs/"+created.RunID+"/cancel", "")
	if code != http.StatusAccepted {
		t.Fatalf("cancel: got %d, want 202", code)
	}

	if view.Status != string(gen.RunStatusRunning) {
		t.Errorf("status right after cancel = %q, want running", view.Status)
	}

	final := waitForStatus(t, f.client, created.RunID, string(gen.RunStatusCancelled))
	if final.FailureClass.Value != "cancelled" {
		t.Errorf("failure_class = %q, want cancelled", final.FailureClass.Value)
	}
	waitForCleanup(t, f.client, created.RunID)
	if fake.Live() != 0 {
		t.Errorf("%d sandboxes survived a cancelled run", fake.Live())
	}
}

func TestCancellingDuringEvaluationEndsTheRunCancelledAndKeepsItsOutput(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "alice-cancel-evaluating")
	runID := seedRun(t, pool, owner.workspaceID, seedSkill(t, pool, owner.workspaceID, "cancel-evaluating"))
	step := func(from, to gen.RunStatus) run.RunView {
		t.Helper()
		view, err := a.runs.Transition(context.Background(), run.TransitionCommand{
			WorkspaceID: mustUUID(t, owner.workspaceID), RunID: mustUUID(t, runID), From: from, To: to, Reason: "test step",
		})
		if err != nil {
			t.Fatalf("%s -> %s: %v", from, to, err)
		}
		return view
	}
	path := []gen.RunStatus{gen.RunStatusQueued, gen.RunStatusProvisioning, gen.RunStatusPreparing, gen.RunStatusRunning, gen.RunStatusEvaluating}
	for i := 1; i < len(path); i++ {
		step(path[i-1], path[i])
	}
	if code, report := a.ingest(t, runID, 1, event(runID, 1, 1, "tool_call", `{"tool_name":"bash","invocation_id":"c1","arguments":{"command":"ls"},"result_summary":"ok","outcome":"succeeded","duration_ms":1,"truncated":false}`)); code != http.StatusAccepted || report.Stored != 1 {
		t.Fatalf("store a trace event: got %d %+v", code, report)
	}
	if code, out := postJSON(t, owner, "/runs/"+runID+"/cancel", ""); code != http.StatusAccepted {
		t.Fatalf("cancel while evaluating: got %d (%v), want 202", code, out)
	}

	if got := step(gen.RunStatusEvaluating, gen.RunStatusSucceeded); got.Status != "cancelled" {
		t.Fatalf("a run cancelled while evaluating ended %q, want cancelled", got.Status)
	}
	if n := countRow(t, pool, "SELECT count(*) FROM trace_events WHERE run_id = $1 AND event_type = 'tool_call'", mustUUID(t, runID)); n != 1 {
		t.Errorf("%d of the run's own trace events remain, want 1", n)
	}
}

type runEvent struct {
	eventType string
	causation pgtype.UUID
	payload   map[string]any
}

func runEvents(t *testing.T, pool *pgxpool.Pool, runID string) []runEvent {
	t.Helper()
	rows, err := pool.Query(context.Background(), `
		SELECT event_type, causation_id, payload FROM outbox_events
		WHERE aggregate_id = $1 AND event_type NOT LIKE 'run.cleanup_%'
		ORDER BY event_type`, mustUUID(t, runID))
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var events []runEvent
	for rows.Next() {
		var e runEvent
		var raw []byte
		if err := rows.Scan(&e.eventType, &e.causation, &raw); err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(raw, &e.payload); err != nil {
			t.Fatal(err)
		}
		events = append(events, e)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return events
}

func TestEveryDecisionOnARunIsPublishedAsItsOwnEvent(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-run-events")
	withProvider(t, a, pool, providertest.Plan{CreatingPolls: 1, RunningPolls: 1})

	created := f.start(t)
	waitForStatus(t, f.client, created.RunID, string(gen.RunStatusSucceeded))

	var attemptID pgtype.UUID
	if err := pool.QueryRow(context.Background(),
		`SELECT id FROM run_attempts WHERE run_id = $1`, mustUUID(t, created.RunID)).Scan(&attemptID); err != nil {
		t.Fatal(err)
	}
	events := runEvents(t, pool, created.RunID)
	var types []string
	for _, e := range events {
		types = append(types, e.eventType)
		if id, carries := e.payload["attempt_id"]; carries && id != attemptID.String() {
			t.Errorf("%s names attempt %v, want the run's only attempt %s", e.eventType, id, attemptID)
		}
		if class, carries := e.payload["error_class"]; e.eventType == outbox.RunAttemptFinished && (!carries || class != nil) {
			t.Errorf("the successful attempt finished with error_class %v (present %v), want a present null", class, carries)
		}
		wantCause := attemptID
		if slices.Contains([]string{outbox.RunQueued, outbox.RunProviderAssigned, outbox.RunProvisioning}, e.eventType) {
			wantCause = pgtype.UUID{}
		}
		if e.causation != wantCause {
			t.Errorf("%s names cause %v, want %v", e.eventType, e.causation, wantCause)
		}
	}
	want := []string{
		outbox.RunAttemptDispatched, outbox.RunAttemptFinished, outbox.RunAttemptStarted, outbox.RunEvaluating,
		outbox.RunObjectGrantsRecorded, outbox.RunPreparing, outbox.RunProviderAssigned,
		outbox.RunProvisioning, outbox.RunQueued, outbox.RunRunning, outbox.RunSucceeded,
	}
	if strings.Join(types, ",") != strings.Join(want, ",") {
		t.Errorf("a successful run published %v, want %v", types, want)
	}
}

func TestAskingTwiceToCancelARunPublishesOneRequest(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-cancel-twice")
	withProvider(t, a, pool, providertest.Plan{StuckRunning: true})

	created := f.start(t)
	waitForStatus(t, f.client, created.RunID, string(gen.RunStatusRunning))
	if code, _ := f.postJSON(t, "/runs/"+created.RunID+"/cancel", ""); code != http.StatusAccepted {
		t.Fatalf("first cancel: got %d, want 202", code)
	}
	if code, _ := f.postJSON(t, "/runs/"+created.RunID+"/cancel", ""); code != http.StatusAccepted && code != http.StatusConflict {
		t.Fatalf("second cancel: got %d, want 202 while running or 409 once cancelled", code)
	}
	waitForStatus(t, f.client, created.RunID, string(gen.RunStatusCancelled))

	requests := 0
	for _, e := range runEvents(t, pool, created.RunID) {
		if e.eventType == outbox.RunCancelRequested {
			requests++
		}
	}
	if requests != 1 {
		t.Errorf("two cancel requests published %d run.cancel_requested events, want 1", requests)
	}
}

func TestDispatchFailuresAreRetriedWithNewAttempts(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-dispatch-retry")
	fake, _ := withProvider(t, a, pool, providertest.Plan{})

	fake.DispatchStatuses = []int{http.StatusServiceUnavailable, http.StatusTooManyRequests}

	created := f.start(t)
	final := waitForStatus(t, f.client, created.RunID, string(gen.RunStatusSucceeded))

	if len(final.Attempts) != 3 {
		t.Fatalf("attempts = %d, want 3 (two refused dispatches and one that took)", len(final.Attempts))
	}
	for i, attempt := range final.Attempts[:2] {
		if attempt.ErrorClass != "provision" {
			t.Errorf("attempt %d error_class = %q, want provision", i+1, attempt.ErrorClass)
		}
		if attempt.ProviderRunID != "" {
			t.Errorf("attempt %d recorded a provider handle for a dispatch that was refused", i+1)
		}
	}
	if final.Attempts[2].ProviderRunID == "" {
		t.Error("the attempt that succeeded recorded no provider handle")
	}
}

func TestCancelBetweenDispatchAttemptsStopsTheRetryLoop(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-cancel-mid-dispatch")
	fake, _ := withProvider(t, a, pool, providertest.Plan{})

	fake.DispatchStatuses = []int{http.StatusServiceUnavailable}
	fake.OnDispatch = func(runID string, attempt int) {
		if attempt != 1 {
			return
		}
		if _, err := pool.Exec(context.Background(),
			"UPDATE runs SET cancel_requested_at = now() WHERE id = $1", mustUUID(t, runID)); err != nil {
			t.Error(err)
		}
	}

	created := f.start(t)
	final := waitForStatus(t, f.client, created.RunID, string(gen.RunStatusCancelled))

	if final.FailureClass.Value != "cancelled" {
		t.Errorf("failure_class = %q, want cancelled", final.FailureClass.Value)
	}
	if !strings.Contains(final.StatusReason, "派送進行中被取消") {
		t.Errorf("status_reason = %q, want it to name the mid-dispatch cancellation", final.StatusReason)
	}
	if len(final.Attempts) != 1 {
		t.Fatalf("attempts = %d, want 1 (the retryable dispatch, and no second one)", len(final.Attempts))
	}
	if fake.Dispatches() != 0 {
		t.Errorf("dispatches = %d, want 0: the only attempt was refused", fake.Dispatches())
	}
}

func TestARunEndedElsewhereMidDispatchGetsNoNewAttemptAndTheDriverStepsAside(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-ended-mid-dispatch")
	ctx := context.Background()
	created := f.start(t)
	fake := providertest.New("fake_sandbox", "test-token")
	t.Cleanup(fake.Close)
	fake.DispatchStatuses = []int{http.StatusServiceUnavailable}
	fake.OnDispatch = func(runID string, attempt int) {
		if _, err := pool.Exec(ctx, `UPDATE runs SET status = 'failed', finished_at = now(),
			status_reason = 'ended by the supervisor' WHERE id = $1`, mustUUID(t, runID)); err != nil {
			t.Error(err)
		}
	}
	svc := *a.runs
	svc.Providers = run.NewRegistry(fake.Provider())
	svc.Store = a.packages
	ws, runID := mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)

	if err := driveThroughPolls(ctx, svc.Drive, ws, runID); err != nil {
		t.Fatalf("the driver of a run ended elsewhere returned %v, want it to step aside", err)
	}

	var attempts int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM run_attempts WHERE run_id = $1`, runID).Scan(&attempts); err != nil {
		t.Fatal(err)
	}
	started := 0
	for _, e := range runEvents(t, pool, created.RunID) {
		if e.eventType == outbox.RunAttemptStarted {
			started++
		}
	}
	if attempts != 1 || started != 1 {
		t.Fatalf("attempts = %d, run.attempt_started = %d; want 1 and 1: a finished run takes no new attempt", attempts, started)
	}
}

func TestRetriesAreBoundedAndClassifiedAsProviderFailure(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-retry-ceiling")
	fake, svc := withProvider(t, a, pool, providertest.Plan{})
	svc.MaxAttempts = 2
	fake.DispatchStatuses = []int{
		http.StatusServiceUnavailable, http.StatusServiceUnavailable,
		http.StatusServiceUnavailable, http.StatusServiceUnavailable,
	}

	created := f.start(t)
	final := waitForStatus(t, f.client, created.RunID, string(gen.RunStatusFailed))
	if final.FailureClass.Value != "provider_error" {
		t.Errorf("failure_class = %q, want provider_error", final.FailureClass.Value)
	}
	if len(final.Attempts) != 2 {
		t.Errorf("attempts = %d, want the configured ceiling of 2", len(final.Attempts))
	}
}

func TestEachDispatchIsKeyedByThePlatformsOwnAttemptID(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-dispatch-key")
	fake, _ := withProvider(t, a, pool, providertest.Plan{})
	fake.DispatchStatuses = []int{http.StatusServiceUnavailable}

	created := f.start(t)
	req := dispatchedRequestOfAttempt(t, fake, created.RunID, 2)
	if req.RunAttemptID == "" || req.IdempotencyKey != req.RunAttemptID {
		t.Fatalf("retry dispatch idempotency key = %q, want its own attempt id %q", req.IdempotencyKey, req.RunAttemptID)
	}
	if req.IdempotencyKey == created.RunID {
		t.Fatalf("retry dispatch reused the run id %q as its idempotency key", created.RunID)
	}
}

func dispatchedRequestOfAttempt(t *testing.T, fake *providertest.Fake, runID string, attempt int) run.RunRequest {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		if req, ok := fake.Request(runID, attempt); ok {
			return req
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("attempt %d of run %s was never accepted by the provider", attempt, runID)
	return run.RunRequest{}
}

func TestWorkloadFailureIsRecordedOnceAndNotRetried(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-workload-failure")
	fake, _ := withProvider(t, a, pool, providertest.Plan{
		FinalState: run.ProviderStateCompleted, ResultStatus: "failed", ErrorClass: "execution",
	})

	created := f.start(t)
	final := waitForStatus(t, f.client, created.RunID, string(gen.RunStatusFailed))
	if final.FailureClass.Value != "workload_error" {
		t.Errorf("failure_class = %q, want workload_error", final.FailureClass.Value)
	}
	if len(final.Attempts) != 1 {
		t.Errorf("attempts = %d, want 1: a workload failure is not retried", len(final.Attempts))
	}
	if fake.Dispatches() != 1 {
		t.Errorf("the provider was dispatched to %d times after a workload failure", fake.Dispatches())
	}
	waitForCleanup(t, f.client, created.RunID)
}

func TestARunPastItsTokenCeilingIsStoppedByTheWorker(t *testing.T) {
	pool := requireDB(t)
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/spend/logs") {

			_, _ = w.Write([]byte(`{"data":[{"prompt_tokens":420000,"completion_tokens":900}],"total_pages":1}`))
			return
		}
		_, _ = w.Write([]byte(`{"key":"sk-virtual-test"}`))
	}))
	defer gateway.Close()
	t.Setenv("SKILLHUB_MODEL_GATEWAY_URL", gateway.URL)
	t.Setenv("SKILLHUB_MODEL_GATEWAY_KEY", "sk-master-test")

	a := newAPI(t, pool)
	a.runs.Gateway = wiring.GatewayFromEnv()
	f := newFixture(t, a, pool, "alice-token-ceiling")
	fake, _ := withProvider(t, a, pool, providertest.Plan{StuckRunning: true})

	created := f.start(t)
	final := waitForStatus(t, f.client, created.RunID, string(gen.RunStatusFailed))

	if final.FailureClass.Value != "workload_error" {
		t.Errorf("failure_class = %q, want workload_error", final.FailureClass.Value)
	}

	if !strings.Contains(final.StatusReason, "token") || !strings.Contains(final.StatusReason, "上限") {
		t.Errorf("reason = %q, want it to name the token ceiling", final.StatusReason)
	}

	if cls := attemptErrorClass(t, pool, created.RunID); cls != "budget_exhausted" {
		t.Errorf("error_class = %q, want budget_exhausted", cls)
	}

	waitForCleanup(t, f.client, created.RunID)
	if fake.Live() != 0 {
		t.Errorf("%d sandboxes survived a run stopped at its token ceiling", fake.Live())
	}
}

func TestSupervisorTimesOutARunThatOutlivedItsWallClock(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-wall-clock")
	created := f.start(t)

	ctx := context.Background()

	ws, runID := mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)
	setRunPolicyValue(t, pool, runID, "{resource_limits,wall_clock_hard_seconds}", "1")
	dispatched := insertUnissuedAttempt(t, gen.New(pool), ws, runID, 1)
	if _, err := pool.Exec(ctx, `UPDATE run_attempts SET provider_run_id = 'sbx-wall-clock',
		started_at = now() - interval '1 hour' WHERE id = $1`, dispatched.ID); err != nil {
		t.Fatal(err)
	}

	svc := &run.Service{Pool: pool, Gateway: providertest.NewGateway()}
	if err := svc.Supervise(ctx); err != nil {
		t.Fatal(err)
	}

	_, view := f.getRun(t, created.RunID)
	if view.Status != string(gen.RunStatusTimedOut) {
		t.Fatalf("status = %q, want timed_out", view.Status)
	}
	if view.FailureClass.Value != "timeout" {
		t.Errorf("failure_class = %q, want timeout", view.FailureClass.Value)
	}

	if !strings.Contains(view.StatusReason, "時間上限") {
		t.Errorf("reason = %q, want it to name the wall clock limit", view.StatusReason)
	}
	wantAttemptTimedOut(t, pool, dispatched.ID)
}

func wantAttemptTimedOut(t *testing.T, pool *pgxpool.Pool, attemptID pgtype.UUID) {
	t.Helper()
	var finished bool
	var errorClass *string
	if err := pool.QueryRow(context.Background(),
		`SELECT finished_at IS NOT NULL, error_class FROM run_attempts WHERE id = $1`, attemptID,
	).Scan(&finished, &errorClass); err != nil {
		t.Fatal(err)
	}
	if !finished || errorClass == nil || *errorClass != "timeout" {
		t.Errorf("attempt finished = %v, error class = %v; want it finished as a timeout, not left running on a timed-out run",
			finished, errorClass)
	}
}

func TestSupervisorTimesOutARunWhoseTimestampsAreFreshButWhoseClockRanOut(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-service-clock")
	created := f.start(t)

	ctx := context.Background()
	ws, runID := mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)
	dispatched := insertUnissuedAttempt(t, gen.New(pool), ws, runID, 1)
	if _, err := pool.Exec(ctx, `UPDATE run_attempts SET provider_run_id = 'sbx-service-clock',
		started_at = now() WHERE id = $1`, dispatched.ID); err != nil {
		t.Fatal(err)
	}

	svc := &run.Service{Pool: pool, Gateway: providertest.NewGateway(), Now: func() time.Time { return time.Now().Add(2 * time.Hour) }}
	if err := svc.Supervise(ctx); err != nil {
		t.Fatal(err)
	}

	_, view := f.getRun(t, created.RunID)
	if view.Status != string(gen.RunStatusTimedOut) {
		t.Fatalf("status = %q, want timed_out: the run started a moment ago, and only the clock the service "+
			"reads says its deadline has passed", view.Status)
	}
}

func TestADriverResumingADispatchedRunCountsItsWallClockFromTheDispatch(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-resume-wall-clock")
	ctx := context.Background()
	created := f.start(t)
	ws, runID := mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)

	svc := &run.Service{Pool: pool, Gateway: providertest.NewGateway()}
	for _, step := range []struct{ from, to run.Status }{
		{run.StatusQueued, run.StatusProvisioning},
		{run.StatusProvisioning, run.StatusPreparing},
	} {
		if _, err := svc.Transition(ctx, run.TransitionCommand{
			WorkspaceID: ws, RunID: runID, From: step.from, To: step.to, Reason: "by hand",
		}); err != nil {
			t.Fatal(err)
		}
	}
	setRunPolicyValue(t, pool, runID, "{resource_limits,wall_clock_hard_seconds}", "60")
	dispatched := insertUnissuedAttempt(t, gen.New(pool), ws, runID, 1)
	if _, err := pool.Exec(ctx, `UPDATE run_attempts SET provider_run_id = 'sbx-resumed',
		started_at = now() - interval '2 minutes' WHERE id = $1`, dispatched.ID); err != nil {
		t.Fatal(err)
	}

	if err := driveThroughPolls(ctx, svc.Drive, ws, runID); err != nil {
		t.Fatal(err)
	}

	_, view := f.getRun(t, created.RunID)
	if view.Status != string(gen.RunStatusTimedOut) || !strings.Contains(view.StatusReason, "硬性時間上限") {
		t.Fatalf("a run dispatched 2m ago with a 60s wall clock resumed as %q (%s), want timed_out on the wall clock",
			view.Status, view.StatusReason)
	}
	wantAttemptTimedOut(t, pool, dispatched.ID)
}

func TestARunThatTimesOutBetweenAttemptsNamesItsLastAttempt(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	svc := &run.Service{Pool: pool, Gateway: providertest.NewGateway()}
	for name, settle := range map[string]func(ctx context.Context, ws, runID pgtype.UUID) error{
		"driver":     svc.Drive,
		"supervisor": func(ctx context.Context, _, _ pgtype.UUID) error { return svc.Supervise(ctx) },
	} {
		t.Run(name, func(t *testing.T) {
			ctx := context.Background()
			f := newFixture(t, a, pool, "alice-late-after-refusal-"+name)
			created := f.start(t)
			ws, runID := mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)
			insertUnissuedAttempt(t, gen.New(pool), ws, runID, 1)
			last := insertUnissuedAttempt(t, gen.New(pool), ws, runID, 2)
			if _, err := pool.Exec(ctx, `UPDATE run_attempts SET finished_at = now(), error_class = 'capacity' WHERE run_id = $1`, runID); err != nil {
				t.Fatal(err)
			}
			if _, err := pool.Exec(ctx, `UPDATE runs SET created_at = now() - make_interval(secs => $2) WHERE id = $1`,
				runID, (run.SlotWaitLimit + time.Minute).Seconds()); err != nil {
				t.Fatal(err)
			}

			if err := settle(ctx, ws, runID); err != nil {
				t.Fatal(err)
			}

			var named pgtype.UUID
			if err := pool.QueryRow(ctx, `SELECT run_attempt_id FROM run_status_transitions WHERE run_id = $1 AND to_status = 'timed_out'`,
				runID).Scan(&named); err != nil {
				t.Fatal(err)
			}
			if named != last.ID {
				t.Errorf("the timeout names attempt %v, want the last one %v", named, last.ID)
			}
		})
	}
}

func TestTimeSpentWaitingForASlotIsBoundedByTheWaitLimitNotTheWallClock(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	clearRunBacklog(t, pool)
	f := newFixture(t, a, pool, "alice-slot-wait")
	ctx := context.Background()
	within := f.start(t)
	pastFixture := newFixture(t, a, pool, "alice-slot-wait-past")
	past := pastFixture.start(t)

	for runID, waited := range map[string]time.Duration{
		within.RunID: run.SlotWaitLimit - time.Minute,
		past.RunID:   run.SlotWaitLimit + time.Minute,
	} {
		setRunPolicyValue(t, pool, mustUUID(t, runID), "{resource_limits,wall_clock_hard_seconds}", "1")
		if _, err := pool.Exec(ctx, `
			UPDATE runs
			SET created_at = now() - make_interval(secs => $2)
			WHERE id = $1`, mustUUID(t, runID), waited.Seconds()); err != nil {
			t.Fatal(err)
		}
	}

	svc := &run.Service{Pool: pool, Gateway: providertest.NewGateway()}
	if err := svc.Supervise(ctx); err != nil {
		t.Fatal(err)
	}

	if _, view := f.getRun(t, within.RunID); view.Status != string(gen.RunStatusQueued) {
		t.Errorf("a run waiting %s with a 1s wall clock is %q (%s), want still queued: waiting is not running",
			run.SlotWaitLimit-time.Minute, view.Status, view.StatusReason)
	}
	_, view := pastFixture.getRun(t, past.RunID)
	if view.Status != string(gen.RunStatusTimedOut) || view.FailureClass.Value != "timeout" {
		t.Fatalf("a run waiting past the limit is %q/%q, want timed_out/timeout", view.Status, view.FailureClass.Value)
	}
	if !strings.Contains(view.StatusReason, "排隊") {
		t.Errorf("reason = %q, want it to say the run gave up waiting in the queue", view.StatusReason)
	}
}

func driveThroughPolls(ctx context.Context, drive func(context.Context, pgtype.UUID, pgtype.UUID) error, ws, runID pgtype.UUID) error {
	deadline := time.Now().Add(20 * time.Second)
	for {
		err := drive(ctx, ws, runID)
		if !errors.Is(err, run.ErrTryAgainLater) || time.Now().After(deadline) {
			return err
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func waitForSnoozedRunJob(t *testing.T, pool *pgxpool.Pool, runID string) {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		var snoozed bool
		if err := pool.QueryRow(context.Background(), `SELECT EXISTS (SELECT 1 FROM river_job
			WHERE kind = 'run_execute' AND args->>'run_id' = $1 AND (metadata->>'snoozes')::int >= 2)`, runID).Scan(&snoozed); err != nil {
			t.Fatal(err)
		}
		if snoozed {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("run %s never went back to wait for a slot", runID)
}

func TestARunWaitsInTheQueueWhileEveryProviderIsFullAndStartsOnceOneFrees(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-full-fleet")
	fake, svc := withProvider(t, a, pool, providertest.Plan{})
	svc.Providers.TTL = time.Millisecond
	fake.SetFreeSlots(0)

	created := f.start(t)
	waitForSnoozedRunJob(t, pool, created.RunID)

	_, waiting := f.getRun(t, created.RunID)
	if waiting.Status != string(gen.RunStatusQueued) || len(waiting.Attempts) != 0 || fake.Dispatches() != 0 {
		t.Fatalf("with every slot taken the run is %q with %d attempts and %d dispatches, want queued, 0 and 0",
			waiting.Status, len(waiting.Attempts), fake.Dispatches())
	}

	fake.SetFreeSlots(1)
	final := waitForStatus(t, f.client, created.RunID, string(gen.RunStatusSucceeded))
	if len(final.Attempts) != 1 || fake.Dispatches() != 1 {
		t.Errorf("attempts = %d, dispatches = %d; want 1 and 1: waiting leaves no refused attempts behind",
			len(final.Attempts), fake.Dispatches())
	}
}

func TestAProviderRefusingForCapacityHandsTheRunToTheNextOne(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-spillover")
	clearRunBacklog(t, pool)
	busy, spare := providertest.New("busy_sandbox", "test-token"), providertest.New("spare_sandbox", "test-token")
	t.Cleanup(busy.Close)
	t.Cleanup(spare.Close)
	busy.SetFreeSlots(4)
	spare.SetFreeSlots(1)
	busy.DispatchStatuses = []int{http.StatusTooManyRequests}

	registry := run.NewRegistry(busy.Provider(), spare.Provider())
	a.runs.Providers = registry
	svc := *a.runs
	svc.Providers = registry
	svc.Store = a.packages
	svc.PollInterval = 20 * time.Millisecond
	startWorkerWith(t, &svc, a.evaluations)

	created := f.start(t)
	final := waitForStatus(t, f.client, created.RunID, string(gen.RunStatusSucceeded))

	if len(final.Attempts) != 2 {
		t.Fatalf("attempts = %d, want 2 (the refusal and the dispatch that took)", len(final.Attempts))
	}
	refused, took := final.Attempts[0], final.Attempts[1]
	if refused.Provider != "busy_sandbox" || refused.ProviderRunID != "" {
		t.Errorf("first attempt went to %q with handle %q, want busy_sandbox with none", refused.Provider, refused.ProviderRunID)
	}
	if took.Provider != "spare_sandbox" || took.ProviderRunID == "" {
		t.Errorf("second attempt went to %q with handle %q, want spare_sandbox with one", took.Provider, took.ProviderRunID)
	}
	if final.Provider != "spare_sandbox" {
		t.Errorf("run provider = %q, want the one that ran it, spare_sandbox", final.Provider)
	}
}

func TestSupervisorRecoversARunThatHasNoJob(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-recovery")
	fake, _ := withProvider(t, a, pool, providertest.Plan{})

	orphanedSvc := *a.runs
	orphanedSvc.Providers = run.NewRegistry(fake.Provider())
	orphanedSvc.Store = a.packages
	orphanedSvc.Queue = nil
	ws, actor := mustUUID(t, f.workspaceID), mustUUID(t, f.userID)
	skill, version, testCase := mustUUID(t, f.skillID), mustUUID(t, f.versionID), mustUUID(t, f.testCaseID)

	summary, err := orphanedSvc.PermissionSummaryFor(context.Background(), ws, skill, version, testCase)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := orphanedSvc.ConfirmPermissions(context.Background(), ws, run.ConfirmPermissionsParams{
		Actor: actor, SkillID: skill, VersionID: version, TestCaseID: testCase, SummaryHash: summary.Hash,
	}); err != nil {
		t.Fatal(err)
	}
	created, err := orphanedSvc.Create(context.Background(), run.CreateParams{
		WorkspaceID: ws, Actor: actor,
		SkillID:              skill,
		VersionID:            version,
		TestCaseID:           testCase,
		ConfirmedSummaryHash: summary.Hash,
	})
	if err != nil {
		t.Fatal(err)
	}
	runID := uuidText(created.ID)
	if _, view := f.getRun(t, runID); view.Status != string(gen.RunStatusQueued) {
		t.Fatalf("the un-queued run is %q, want queued", view.Status)
	}

	if err := a.runs.Supervise(context.Background()); err != nil {
		t.Fatal(err)
	}
	waitForStatus(t, f.client, runID, string(gen.RunStatusSucceeded))
}

func TestARunWithNoAttemptToResumeIsTerminatedSafely(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-unresumable")
	ctx := context.Background()

	created := f.start(t)
	svc := &run.Service{Pool: pool, Gateway: providertest.NewGateway()}
	ws, runID := mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)
	for _, step := range []struct{ from, to run.Status }{
		{run.StatusQueued, run.StatusProvisioning},
		{run.StatusProvisioning, run.StatusPreparing},
	} {
		if _, err := svc.Transition(ctx, run.TransitionCommand{
			WorkspaceID: ws, RunID: runID, From: step.from, To: step.to, Reason: "by hand",
		}); err != nil {
			t.Fatal(err)
		}
	}
	abandoned := insertUnissuedAttempt(t, gen.New(pool), ws, runID, 1)

	if err := driveThroughPolls(ctx, svc.Drive, ws, runID); err != nil {
		t.Fatal(err)
	}

	_, view := f.getRun(t, created.RunID)
	if view.Status != string(gen.RunStatusFailed) {
		t.Fatalf("status = %q, want failed", view.Status)
	}
	if view.FailureClass.Value != "platform_error" {
		t.Errorf("failure_class = %q, want platform_error", view.FailureClass.Value)
	}
	if !strings.Contains(view.StatusReason, "接回去") {
		t.Errorf("reason = %q, want it to say the attempt could not be resumed", view.StatusReason)
	}
	var finite bool
	if err := pool.QueryRow(ctx, `SELECT object_grants_expire_at <> 'infinity'::timestamptz
		FROM run_attempts WHERE id = $1`, abandoned.ID).Scan(&finite); err != nil {
		t.Fatal(err)
	}
	if !finite {
		t.Fatal("abandoned pre-dispatch attempt kept an infinite account-purge fence")
	}
}

func TestLegacyAttemptGrantStateRemainsFailClosed(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-legacy-grants")
	ctx := context.Background()
	created := f.start(t)
	svc := &run.Service{Pool: pool, Gateway: providertest.NewGateway()}
	ws, runID := mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)
	for _, step := range []struct{ from, to run.Status }{
		{run.StatusQueued, run.StatusProvisioning},
		{run.StatusProvisioning, run.StatusPreparing},
	} {
		if _, err := svc.Transition(ctx, run.TransitionCommand{
			WorkspaceID: ws, RunID: runID, From: step.from, To: step.to, Reason: "by hand",
		}); err != nil {
			t.Fatal(err)
		}
	}
	attempt := insertUnissuedAttempt(t, gen.New(pool), ws, runID, 1)

	if _, err := pool.Exec(ctx, `UPDATE run_attempts
		SET object_grants_state = 'legacy_unknown', object_grants_expire_at = 'infinity'
		WHERE id = $1`, attempt.ID); err != nil {
		t.Fatal(err)
	}
	if err := driveThroughPolls(ctx, svc.Drive, ws, runID); err != nil {
		t.Fatal(err)
	}
	var state string
	var stillInfinite bool
	if err := pool.QueryRow(ctx, `SELECT object_grants_state,
		object_grants_expire_at = 'infinity'::timestamptz
		FROM run_attempts WHERE id = $1`, attempt.ID).Scan(&state, &stillInfinite); err != nil {
		t.Fatal(err)
	}
	if state != "legacy_unknown" || !stillInfinite {
		t.Fatalf("legacy grant marker became state=%q infinity=%v; it must remain fail-closed", state, stillInfinite)
	}
}

func TestAnAttemptWhoseRequestCannotBeBuiltClosesItsGrantsAndFailsTheRun(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-unbuildable-request")
	ctx := context.Background()
	created := f.start(t)
	fake := providertest.New("fake_sandbox", "test-token")
	t.Cleanup(fake.Close)
	svc := *a.runs
	svc.Providers = run.NewRegistry(fake.Provider())
	svc.Store = a.packages
	svc.Registry = nil
	ws, runID := mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)

	if err := driveThroughPolls(ctx, svc.Drive, ws, runID); err != nil {
		t.Fatal(err)
	}

	if _, view := f.getRun(t, created.RunID); view.Status != string(gen.RunStatusFailed) ||
		view.FailureClass.Value != "platform_error" {
		t.Fatalf("run = %q/%q, want failed with platform_error", view.Status, view.FailureClass.Value)
	}
	var attempts int
	var state string
	var fenced, finished bool
	var errorClass *string
	if err := pool.QueryRow(ctx, `SELECT count(*) OVER (), object_grants_state,
		object_grants_expire_at < now(), finished_at IS NOT NULL, error_class
		FROM run_attempts WHERE run_id = $1`, runID).Scan(&attempts, &state, &fenced, &finished, &errorClass); err != nil {
		t.Fatal(err)
	}
	if attempts != 1 || state != "recorded" || !fenced || !finished || errorClass == nil || *errorClass != "provision" {
		t.Fatalf("the undispatched attempt: %d attempts, grants %q fenced %v, finished %v, class %v; "+
			"want one finished provision attempt whose grants are recorded as already expired",
			attempts, state, fenced, finished, errorClass)
	}
	var attemptID pgtype.UUID
	if err := pool.QueryRow(ctx, `SELECT id FROM run_attempts WHERE run_id = $1`, runID).Scan(&attemptID); err != nil {
		t.Fatal(err)
	}
	assertArtifactUploadRemembered(t, pool, created.RunID, attemptID)
}

func assertArtifactUploadRemembered(t *testing.T, pool *pgxpool.Pool, runID string, attemptID pgtype.UUID) {
	t.Helper()
	var intentKey string
	var dueWhenArtifactsExpire bool
	if err := pool.QueryRow(context.Background(), `SELECT i.object_key,
		i.not_before = a.object_grants_expire_at + interval '121 days'
		FROM run_artifact_upload_intents i JOIN run_attempts a ON a.id = i.run_attempt_id
		WHERE a.id = $1`, attemptID).Scan(&intentKey, &dueWhenArtifactsExpire); err != nil {
		t.Fatalf("writing the attempt's grants did not remember its possible artifact upload: %v", err)
	}
	want := "run-artifacts/" + runID + "/" + pgconv.UUIDString(attemptID) + "/artifacts.tar"
	if intentKey != want || !dueWhenArtifactsExpire {
		t.Fatalf("upload intent = %q due with the artifacts %v; want %q due 121 days after the grants expire",
			intentKey, dueWhenArtifactsExpire, want)
	}
}

func TestEndingARunClosesOnlyTheGrantsItsAttemptsNeverIssued(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-terminal-closes-grants")
	ctx := context.Background()
	created := f.start(t)
	ws, runID := mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)
	q := gen.New(pool)
	unissued := insertUnissuedAttempt(t, q, ws, runID, 1)
	issued := insertUnissuedAttempt(t, q, ws, runID, 2)
	if _, err := pool.Exec(ctx, `UPDATE run_attempts SET object_grants_state = 'recorded',
		object_grants_expire_at = now() + interval '1 hour' WHERE id = $1`, issued.ID); err != nil {
		t.Fatal(err)
	}

	if _, err := a.runs.Transition(ctx, run.TransitionCommand{
		WorkspaceID: ws, RunID: runID, From: run.StatusQueued, To: run.StatusCancelled, Reason: "stopped before dispatch",
	}); err != nil {
		t.Fatal(err)
	}

	states := map[pgtype.UUID]string{}
	for _, attempt := range []gen.RunAttempt{unissued, issued} {
		var state string
		if err := pool.QueryRow(ctx, `SELECT object_grants_state FROM run_attempts WHERE id = $1`, attempt.ID).Scan(&state); err != nil {
			t.Fatal(err)
		}
		states[attempt.ID] = state
	}
	if states[unissued.ID] != "closed" || states[issued.ID] != "recorded" {
		t.Fatalf("after the run ended: never issued %q, issued %q; want closed and recorded", states[unissued.ID], states[issued.ID])
	}
}

func TestARunInterruptedAfterItsAttemptSucceededResumesWithoutASecondDispatch(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	ctx := context.Background()

	for _, tc := range []struct {
		name        string
		leftAt      run.Status
		errorClass  *string
		wantStatus  gen.RunStatus
		wantFailure string
	}{
		{name: "alice-resume-provisioning", leftAt: run.StatusProvisioning, errorClass: nil,
			wantStatus: gen.RunStatusSucceeded, wantFailure: ""},
		{name: "alice-resume-running", leftAt: run.StatusRunning, errorClass: nil,
			wantStatus: gen.RunStatusSucceeded, wantFailure: ""},
		{name: "alice-resume-evaluating", leftAt: run.StatusEvaluating, errorClass: nil,
			wantStatus: gen.RunStatusSucceeded, wantFailure: ""},
		{name: "alice-resume-refused", leftAt: run.StatusEvaluating, errorClass: new("execution_error"),
			wantStatus: gen.RunStatusFailed, wantFailure: "platform_error"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(t, a, pool, tc.name)

			svc := &run.Service{Pool: pool, Gateway: providertest.NewGateway()}
			created := f.start(t)
			ws, runID := mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)

			if _, err := pool.Exec(ctx, `
				INSERT INTO run_attempts (run_id, workspace_id, attempt_number, provider,
				                          provider_run_id, started_at, finished_at, error_class)
				VALUES ($1, $2, 1, 'fake_sandbox', 'sandbox-'||gen_random_uuid()::text, now(), now(), $3)`,
				runID, ws, tc.errorClass); err != nil {
				t.Fatal(err)
			}
			leaveRunAt(t, svc, ws, runID, tc.leftAt)

			if err := driveThroughPolls(ctx, svc.Drive, ws, runID); err != nil {
				t.Fatal(err)
			}

			_, view := f.getRun(t, created.RunID)
			if view.Status != string(tc.wantStatus) {
				t.Fatalf("status = %q (%s), want %s", view.Status, view.StatusReason, tc.wantStatus)
			}
			if view.FailureClass.Value != tc.wantFailure {
				t.Errorf("failure_class = %q, want %q", view.FailureClass.Value, tc.wantFailure)
			}
			var attempts int
			if err := pool.QueryRow(ctx, `SELECT count(*) FROM run_attempts WHERE run_id = $1`, runID).Scan(&attempts); err != nil {
				t.Fatal(err)
			}
			if attempts != 1 {
				t.Errorf("attempts = %d, want 1: a run whose attempt already succeeded must not be dispatched again", attempts)
			}
		})
	}
}

func leaveRunAt(t *testing.T, svc *run.Service, ws, runID pgtype.UUID, leftAt run.Status) {
	t.Helper()
	for _, step := range []struct{ from, to run.Status }{
		{run.StatusQueued, run.StatusProvisioning},
		{run.StatusProvisioning, run.StatusPreparing},
		{run.StatusPreparing, run.StatusRunning},
		{run.StatusRunning, run.StatusEvaluating},
	} {
		if _, err := svc.Transition(context.Background(), run.TransitionCommand{
			WorkspaceID: ws, RunID: runID, From: step.from, To: step.to, Reason: "by hand",
		}); err != nil {
			t.Fatal(err)
		}
		if step.to == leftAt {
			return
		}
	}
}

func insertUnissuedAttempt(t *testing.T, q *gen.Queries, ws, runID pgtype.UUID, number int32) gen.RunAttempt {
	t.Helper()
	attempt, err := q.CreateRunAttempt(context.Background(), gen.CreateRunAttemptParams{
		RunID: runID, WorkspaceID: ws, AttemptNumber: number, Provider: "sandbox",
		ObjectGrantsState:    string(run.ObjectGrantStateUnissued),
		ObjectGrantsExpireAt: pgtype.Timestamptz{InfinityModifier: pgtype.Infinity, Valid: true},
	})
	if err != nil {
		t.Fatal(err)
	}
	return attempt
}

func TestARefusedTeardownIsRecordedAsFailedAndCleaningUpAgainIsSafe(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-cleanup-retry")
	clearRunBacklog(t, pool)
	fake := providertest.New("fake_sandbox", "test-token")
	t.Cleanup(fake.Close)
	svc := *a.runs
	svc.Providers = run.NewRegistry(fake.Provider())
	svc.Store = a.packages
	svc.PollInterval = 20 * time.Millisecond
	ctx := context.Background()

	created := f.start(t)
	if err := driveThroughPolls(ctx, svc.Drive, mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)); err != nil {
		t.Fatal(err)
	}
	if got := readRun(t, pool, f.workspaceID, created.RunID).Status; got != gen.RunStatusSucceeded {
		t.Fatalf("run = %q, want succeeded before its teardown", got)
	}

	fake.DestroyStatus = http.StatusInternalServerError
	if err := svc.CleanRun(ctx, mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)); err == nil {
		t.Fatal("a teardown the provider refused was reported as done")
	}
	if got := runCleanupStatus(t, pool, created.RunID); got != string(gen.RunCleanupStatusFailed) {
		t.Fatalf("cleanup_status = %q after the provider refused the teardown, want failed", got)
	}
	before := fake.Destroys()

	fake.DestroyStatus = 0
	runRow := readRun(t, pool, f.workspaceID, created.RunID)
	if err := svc.CleanRun(context.Background(), runRow.WorkspaceID, runRow.ID); err != nil {
		t.Fatalf("retrying a failed cleanup: %v", err)
	}
	if got := runCleanupStatus(t, pool, created.RunID); got != string(gen.RunCleanupStatusCleaned) {
		t.Fatalf("cleanup_status = %q after a successful retry, want cleaned", got)
	}
	if after := fake.Destroys(); after <= before {
		t.Fatalf("the retry never reached the provider: %d destroys before, %d after", before, after)
	}

	settled := fake.Destroys()
	job := &river.Job[wiring.RunCleanupArgs]{
		Args: wiring.RunCleanupArgs{RunID: created.RunID, WorkspaceID: f.workspaceID},
	}
	if err := (&worker.RunCleanupWorker{Runs: &svc}).Work(context.Background(), job); err != nil {
		t.Fatalf("a cleanup job for an already-cleaned run: %v", err)
	}
	if got := fake.Destroys(); got != settled {
		t.Errorf("a cleaned run was torn down again: %d destroys, want %d", got, settled)
	}
}

func readRun(t *testing.T, pool *pgxpool.Pool, workspaceID, runID string) gen.Run {
	t.Helper()
	var id, ws pgtype.UUID
	if err := id.Scan(runID); err != nil {
		t.Fatal(err)
	}
	if err := ws.Scan(workspaceID); err != nil {
		t.Fatal(err)
	}
	row, err := gen.New(pool).GetRun(context.Background(), gen.GetRunParams{ID: id, WorkspaceID: ws})
	if err != nil {
		t.Fatal(err)
	}
	return row
}

func runCleanupStatus(t *testing.T, pool *pgxpool.Pool, runID string) string {
	t.Helper()
	var id pgtype.UUID
	if err := id.Scan(runID); err != nil {
		t.Fatal(err)
	}
	var status string
	if err := pool.QueryRow(context.Background(),
		"SELECT cleanup_status::text FROM runs WHERE id = $1", id).Scan(&status); err != nil {
		t.Fatal(err)
	}
	return status
}

func TestOrphanScanDestroysLeakedSandboxesButSparesFreshOnes(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-orphan-scan")
	fake, svc := withProvider(t, a, pool, providertest.Plan{})

	leaked := fake.Seed("00000000-0000-4000-8000-000000000001",
		"00000000-0000-4000-8000-000000000002", time.Now().Add(-time.Hour))

	fresh := fake.Seed("00000000-0000-4000-8000-000000000003",
		"00000000-0000-4000-8000-000000000004", time.Now())

	created := f.start(t)
	waitForStatus(t, f.client, created.RunID, string(gen.RunStatusSucceeded))
	waitForCleanup(t, f.client, created.RunID)
	if fake.Live() != 2 {
		t.Fatalf("%d sandboxes are held before the scan, want the leaked and the fresh one", fake.Live())
	}
	destroysBefore := fake.Destroys()

	if err := (&worker.RunOrphanScanWorker{Runs: svc}).Work(context.Background(), nil); err != nil {
		t.Fatal(err)
	}

	if _, err := fake.Provider().Observe(context.Background(), leaked); !errors.Is(err, run.ErrAttemptUnknown) {
		t.Errorf("observing the leaked sandbox after the scan: %v, want it to be unknown to the provider", err)
	}
	if _, err := fake.Provider().Observe(context.Background(), fresh); err != nil {
		t.Errorf("the scan destroyed a sandbox that was too new to judge: %v", err)
	}
	if got := fake.Destroys() - destroysBefore; got != 1 || fake.Live() != 1 {
		t.Errorf("the scan issued %d destroys and left %d sandboxes, want 1 and 1", got, fake.Live())
	}
}

func TestARedispatchDoesNotRewriteTheRuntimeItAlreadyPinned(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-runtime-pin")
	_, svc := idleProvider(t, a, pool)
	ctx := context.Background()

	created := f.start(t)
	ws, runID := mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)

	const pinned = `{"provider":"fake_sandbox","runtime":{"image_digest":"sha256:the-one-attempt-1-matched"}}`
	if _, err := pool.Exec(ctx, `UPDATE runs SET provider = 'fake_sandbox' WHERE id = $1`, runID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE run_snapshots SET runtime_snapshot = $2 WHERE run_id = $1`, runID, pinned); err != nil {
		t.Fatal(err)
	}

	if err := driveThroughPolls(ctx, svc.Drive, ws, runID); err != nil {
		t.Fatal(err)
	}

	var got string
	if err := pool.QueryRow(ctx,
		"SELECT runtime_snapshot::text FROM run_snapshots WHERE run_id = $1", runID).Scan(&got); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(got, "the-one-attempt-1-matched") {
		t.Fatalf("the re-dispatch overwrote the runtime the first attempt matched: %s", got)
	}
}

func idleProvider(t *testing.T, a *api, pool *pgxpool.Pool) (*providertest.Fake, *run.Service) {
	t.Helper()
	clearRunBacklog(t, pool)
	fake := providertest.New("fake_sandbox", "test-token")
	t.Cleanup(fake.Close)
	registry := run.NewRegistry(fake.Provider())
	a.runs.Providers = registry
	svc := *a.runs
	svc.Providers = registry
	svc.Store = a.packages
	svc.PollInterval = 20 * time.Millisecond
	return fake, &svc
}

func handlelessAttempt(t *testing.T, pool *pgxpool.Pool, runID, ws pgtype.UUID, number int) string {
	t.Helper()
	var id pgtype.UUID
	if err := pool.QueryRow(context.Background(), `
		INSERT INTO run_attempts (run_id, workspace_id, attempt_number, provider, started_at)
		VALUES ($1, $2, $3, 'fake_sandbox', now())
		RETURNING id`, runID, ws, number).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return uuidText(id)
}

func TestOrphanScanReclaimsASandboxWhoseHandleWasNeverRecorded(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-orphan-unrecorded")
	fake, svc := idleProvider(t, a, pool)
	ctx := context.Background()

	created := f.start(t)
	ws, runID := mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)
	lost := handlelessAttempt(t, pool, runID, ws, 1)
	inFlight := handlelessAttempt(t, pool, runID, ws, 2)

	leaked := fake.Seed(created.RunID, lost, time.Now().Add(-time.Hour))

	fresh := fake.Seed(created.RunID, inFlight, time.Now())
	if fake.Live() != 2 {
		t.Fatalf("%d sandboxes are held before the scan, want the leaked and the in-flight one", fake.Live())
	}
	destroysBefore := fake.Destroys()

	if err := (&worker.RunOrphanScanWorker{Runs: svc}).Work(ctx, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := fake.Provider().Observe(ctx, leaked); !errors.Is(err, run.ErrAttemptUnknown) {
		t.Errorf("observing a sandbox whose attempt never recorded its handle: %v, want it destroyed by the scan", err)
	}
	if _, err := fake.Provider().Observe(ctx, fresh); err != nil {
		t.Errorf("the scan destroyed a dispatch that is still in flight: %v", err)
	}
	if got := fake.Destroys() - destroysBefore; got != 1 || fake.Live() != 1 {
		t.Errorf("the scan issued %d destroys and left %d sandboxes, want 1 and 1", got, fake.Live())
	}
}

func TestASandboxWithoutACreationTimeIsDestroyedOnceItOutlivesTheGraceInRounds(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	newFixture(t, a, pool, "alice-undated-orphan")
	fake, svc := withProvider(t, a, pool, providertest.Plan{})
	fake.Seed("00000000-0000-4000-8000-000000000021", "00000000-0000-4000-8000-000000000022", time.Time{})

	for round, wantLive := range []int{1, 1, 0} {
		if err := (&worker.RunOrphanScanWorker{Runs: svc}).Work(context.Background(), nil); err != nil {
			t.Fatal(err)
		}
		if got := fake.Live(); got != wantLive {
			t.Fatalf("after round %d the provider holds %d sandboxes, want %d", round+1, got, wantLive)
		}
		letAScanIntervalPass(t, pool)
	}
}

func TestOrphanSightingsCountConsecutiveRoundsNotTotalFailures(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	newFixture(t, a, pool, "alice-orphan-rounds")
	fake, svc := withProvider(t, a, pool, providertest.Plan{})
	ctx := context.Background()

	fake.DestroyStatus = http.StatusInternalServerError
	stuck := fake.Seed("00000000-0000-4000-8000-000000000011",
		"00000000-0000-4000-8000-000000000012", time.Now().Add(-time.Hour))

	scan := func() { _ = (&worker.RunOrphanScanWorker{Runs: svc}).Work(ctx, nil) }

	scan()
	if got := persistentOrphans(t, pool, fake.Name); got != 0 {
		t.Fatalf("after one round the count is %d, want 0 — one sighting is not two", got)
	}
	scan()
	if got := persistentOrphans(t, pool, fake.Name); got != 0 {
		t.Fatalf("a scan right after the first raised the count to %d, want 0 — it is the same round", got)
	}
	letAScanIntervalPass(t, pool)
	scan()
	if got := persistentOrphans(t, pool, fake.Name); got != 1 {
		t.Fatalf("after two consecutive rounds on the same handle the count is %d, want 1", got)
	}
	if _, err := fake.Provider().Observe(ctx, stuck); err != nil {
		t.Fatalf("the fixture stopped holding the stuck sandbox: %v", err)
	}

	fake.Seed("00000000-0000-4000-8000-000000000013",
		"00000000-0000-4000-8000-000000000014", time.Now().Add(-time.Hour))
	letAScanIntervalPass(t, pool)
	scan()
	if got := persistentOrphans(t, pool, fake.Name); got != 1 {
		t.Errorf("a second, freshly-seen leak raised the count to %d, want 1", got)
	}

	fake.DestroyStatus = 0
	scan()
	scan()
	if got := persistentOrphans(t, pool, fake.Name); got != 0 {
		t.Errorf("count after the leaks were cleared = %d, want 0", got)
	}
	if fake.Live() != 0 {
		t.Errorf("%d sandboxes still held after the scan could destroy again", fake.Live())
	}
}

func seedUnpublishedOutboxEvents(t *testing.T, pool *pgxpool.Pool, workspaceID string, n int) {
	t.Helper()
	if _, err := pool.Exec(context.Background(), `INSERT INTO outbox_events (
			event_type, event_version, occurred_at, correlation_id, workspace_id,
			aggregate_type, aggregate_id, payload)
		SELECT 'run.cleanup_cleaned', 1, now(), g.id, $1::uuid, 'run', g.id, '{}'::jsonb
		FROM (SELECT gen_random_uuid() AS id FROM generate_series(1, $2::int)) g`,
		workspaceID, n); err != nil {
		t.Fatal(err)
	}
}

func persistentOrphans(t *testing.T, pool *pgxpool.Pool, provider string) int {
	t.Helper()
	n, err := gen.New(pool).CountPersistentOrphans(context.Background(), gen.CountPersistentOrphansParams{
		Provider: provider, PersistentAfterRounds: run.OrphanPersistsAfterRounds,
	})
	if err != nil {
		t.Fatal(err)
	}
	return int(n)
}

func TestOutboxPublisherIsAtLeastOnceAndIdempotent(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-outbox-publisher")
	f.start(t)
	seedUnpublishedOutboxEvents(t, pool, f.workspaceID, 7)

	ctx := context.Background()
	if unpublishedCount(t, pool) < 7 {
		t.Fatal("the outbox holds fewer unpublished events than the failure limit of a pass")
	}

	backlog := unpublishedCount(t, pool)
	failing := &outbox.Worker{Pool: pool, Deliver: func(context.Context, outbox.Event) error {
		return context.DeadlineExceeded
	}}
	n, err := failing.Publish(ctx)
	if n != 0 {
		t.Fatalf("failed delivery published %d events, want 0", n)
	}
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("failed delivery returned %v, want the delivery error", err)
	}
	if after := countRow(t, pool,
		"SELECT count(*) FROM outbox_events WHERE published_at IS NULL AND dead_lettered_at IS NULL"); after < backlog {
		t.Errorf("a failed delivery dropped the backlog from %d to %d", backlog, after)
	}
	untried := backlog - 5
	if claimable := unpublishedCount(t, pool); claimable != untried {
		t.Errorf("%d events are claimable right after failing, want %d: the attempted ones wait out their backoff, the rest stay untried", claimable, untried)
	}

	releaseOutboxBackoff(t, pool)
	var delivered []string
	publisher := &outbox.Worker{Pool: pool, Deliver: func(_ context.Context, e outbox.Event) error {
		delivered = append(delivered, e.EventType)
		return nil
	}}
	published := 0
	for {
		n, err = publisher.Publish(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if n == 0 {
			break
		}
		published += n
	}
	if published != backlog || len(delivered) != backlog {
		t.Errorf("published %d events and delivered %d, want %d", published, len(delivered), backlog)
	}
	if after := unpublishedCount(t, pool); after != 0 {
		t.Errorf("%d events are still unpublished after a successful pass", after)
	}

	if n, err := publisher.Publish(ctx); err != nil || n != 0 {
		t.Errorf("second pass published %d events (err %v), want 0", n, err)
	}
}

// The claim lock is held only while a batch is claimed, not during delivery,
// so a second publisher can run concurrently and may redeliver an event the
// first has already claimed but not yet marked.
func TestConcurrentOutboxPublishersAreAtLeastOnceAndNeverLoseAnEvent(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-outbox-concurrent")
	f.start(t)
	backlog := unpublishedCount(t, pool)
	if backlog == 0 {
		t.Fatal("creating a run published nothing to the outbox")
	}

	started := make(chan struct{}, 1)
	release := make(chan struct{})
	result := make(chan error, 1)
	var firstDeliveries int64
	first := &outbox.Worker{Pool: pool, Deliver: func(context.Context, outbox.Event) error {
		atomic.AddInt64(&firstDeliveries, 1)
		select {
		case started <- struct{}{}:
		default:
		}
		<-release
		return nil
	}}
	go func() {
		_, err := first.Publish(context.Background())
		result <- err
	}()
	<-started

	var secondDeliveries int64
	second := &outbox.Worker{Pool: pool, Deliver: func(context.Context, outbox.Event) error {
		atomic.AddInt64(&secondDeliveries, 1)
		return nil
	}}
	if _, err := second.Publish(context.Background()); err != nil {
		t.Fatalf("a second publisher failed while the first was delivering: %v", err)
	}
	close(release)
	if err := <-result; err != nil {
		t.Fatal(err)
	}

	if got := atomic.LoadInt64(&firstDeliveries) + atomic.LoadInt64(&secondDeliveries); got < int64(backlog) {
		t.Errorf("%d deliveries for a backlog of %d; at-least-once means at least once", got, backlog)
	}
	if after := unpublishedCount(t, pool); after != 0 {
		t.Fatalf("%d of %d events are still unpublished after both publishers finished", after, backlog)
	}

	var third int64
	trailing := &outbox.Worker{Pool: pool, Deliver: func(context.Context, outbox.Event) error {
		atomic.AddInt64(&third, 1)
		return nil
	}}
	if n, err := trailing.Publish(context.Background()); err != nil || n != 0 || third != 0 {
		t.Errorf("a pass after the backlog drained published %d and delivered %d (err %v), want 0 and 0", n, third, err)
	}
}

func TestIncompatibleWorkIsRefusedBeforeItIsQueued(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-incompatible")

	fake := providertest.New("weak_sandbox", "test-token")
	t.Cleanup(fake.Close)
	weak := providertest.DefaultCapability("weak_sandbox")
	weak.MaxResources.MemoryBytes = 1 << 28
	fake.Capability = &weak
	a.runs.Providers = run.NewRegistry(fake.Provider())

	code, view := f.postJSON(t, "/skills/"+f.skillID+"/runs",
		`{"version_id":"`+f.versionID+`","test_case_id":"`+f.testCaseID+`"}`)
	if code != http.StatusUnprocessableEntity {
		t.Fatalf("run on an incompatible fleet: got %d, want 422", code)
	}
	if !strings.Contains(view.Error, "記憶體") || !strings.Contains(view.Error, "weak_sandbox") {
		t.Errorf("refusal = %q, want it to name the provider and what did not fit", view.Error)
	}
	if strings.Contains(view.Error, "caps memory below") {
		t.Errorf("refusal = %q, want the sentence the user reads to be in the interface language", view.Error)
	}
	if fake.Dispatches() != 0 {
		t.Error("a refused run was still dispatched")
	}
}

func TestASandboxThatGoesUnhealthyAfterQueueingKeepsTheRunInTheQueue(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-sandbox-recovering")
	clearRunBacklog(t, pool)

	fake := providertest.New("recovering_sandbox", "test-token")
	t.Cleanup(fake.Close)
	registry := run.NewRegistry(fake.Provider())
	registry.TTL = time.Millisecond
	a.runs.Providers = registry

	created := f.start(t)
	if created.Status != string(gen.RunStatusQueued) {
		t.Fatalf("new run status = %q, want queued", created.Status)
	}

	sick := providertest.DefaultCapability("recovering_sandbox")
	unhealthy := false
	sick.Availability.Healthy = &unhealthy
	fake.Capability = &sick

	svc := *a.runs
	svc.Providers = registry
	svc.Store = a.packages
	svc.SlotWaitInterval = 20 * time.Millisecond

	err := svc.Drive(context.Background(), mustUUID(t, f.workspaceID), mustUUID(t, created.RunID))
	if !errors.Is(err, run.ErrTryAgainLater) {
		t.Fatalf("driving a run whose only sandbox is unhealthy returned %v, want it to come back later", err)
	}
	if _, view := f.getRun(t, created.RunID); view.Status != string(gen.RunStatusQueued) {
		t.Errorf("run status = %q (%s), want queued: the sandbox may come back, and failing here "+
			"spends the user's run on an outage", view.Status, view.StatusReason)
	}
	if fake.Dispatches() != 0 {
		t.Error("an unhealthy sandbox was dispatched to")
	}
}

func (c *client) runPage(t *testing.T, query string) []runListView {
	t.Helper()
	var out struct {
		Runs []runListView `json:"runs"`
	}
	url := c.base + "/runs" + query
	if code := getJSON(t, c.Client, url, &out); code != http.StatusOK {
		t.Fatalf("GET %s: got %d", url, code)
	}
	return out.Runs
}

func TestRunHistoryRefusesOutOfSchemaPaging(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, uniqueWorklistLabel("alice-run-paging"))

	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	seedRunAt(t, tx, f, "succeeded", "2020-01-01T10:00:00Z")
	seedRunAt(t, tx, f, "succeeded", "2020-01-01T11:00:00Z")
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}

	for _, query := range []string{
		"limit=0", "limit=201", "limit=abc", "limit=", "limit=-1", "limit=1.5",
		"offset=-1", "offset=abc", "offset=", "offset=1.5", "offset=2147483648",

		"test_case_id=not-a-uuid&limit=0",
		"test_case_id=not-a-uuid&offset=-1",
		"skill_version_id=not-a-uuid&limit=0",
		"skill_version_id=not-a-uuid&offset=-1",
	} {
		if code, body := f.doJSON(t, http.MethodGet, "/runs?"+query, ""); code != http.StatusBadRequest {
			t.Errorf("GET /runs?%s: got %d, want 400 (body %v)", query, code, body)
		}
	}

	for _, query := range []string{
		"", "?limit=1", "?limit=200", "?offset=0", "?offset=2147483647",
		"?limit=200&offset=0",
	} {
		if code, body := f.doJSON(t, http.MethodGet, "/runs"+query, ""); code != http.StatusOK {
			t.Errorf("GET /runs%s: got %d, want 200 (body %v)", query, code, body)
		}
	}

	if rows := f.runPage(t, ""); len(rows) != 2 {
		t.Fatalf("unfiltered history = %d runs, want 2", len(rows))
	}
	capped := f.runPage(t, "?limit=1")
	if len(capped) != 1 {
		t.Fatalf("limit=1 returned %d runs, want 1", len(capped))
	}
	skipped := f.runPage(t, "?offset=1")
	if len(skipped) != 1 {
		t.Fatalf("offset=1 returned %d runs, want 1", len(skipped))
	}

	if skipped[0].RunID == capped[0].RunID {
		t.Errorf("offset=1 led with the same run limit=1 did (%s), so it was ignored", capped[0].RunID)
	}
	if rows := f.runPage(t, "?offset=2"); len(rows) != 0 {
		t.Errorf("offset past the end returned %d runs, want 0", len(rows))
	}
}

func attemptErrorClass(t *testing.T, pool *pgxpool.Pool, runID string) string {
	t.Helper()
	var class *string
	if err := pool.QueryRow(context.Background(), `
		SELECT error_class FROM run_attempts
		WHERE run_id = $1 ORDER BY attempt_number DESC LIMIT 1`,
		mustUUID(t, runID)).Scan(&class); err != nil {
		t.Fatal(err)
	}
	if class == nil {
		return ""
	}
	return *class
}

func (c *client) traceEvents(t *testing.T, runID string) []struct {
	Type    string         `json:"type"`
	Payload map[string]any `json:"payload"`
} {
	t.Helper()
	resp, err := c.Get(c.base + "/runs/" + runID + "/trace?mode=advanced")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("advanced trace: got %d, want 200", resp.StatusCode)
	}
	var out struct {
		Events []struct {
			Type    string         `json:"type"`
			Payload map[string]any `json:"payload"`
		} `json:"events"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	return out.Events
}

func (c *client) traceIsComplete(t *testing.T, runID string) bool {
	t.Helper()
	resp, err := c.Get(c.base + "/runs/" + runID + "/trace?mode=general")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("general trace: got %d, want 200", resp.StatusCode)
	}
	var out struct {
		Complete bool `json:"complete"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	return out.Complete
}

func TestAFailedRunKeepsWhatTheWorkloadItselfPrinted(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-kept-output")
	withProvider(t, a, pool, providertest.Plan{
		FinalState: run.ProviderStateCompleted, ResultStatus: "failed", ErrorClass: "execution",
		AgentOutput: "Traceback: the ledger file was never opened",
	})

	created := f.start(t)
	waitForStatus(t, f.client, created.RunID, string(gen.RunStatusFailed))

	kept := ""
	for _, event := range f.traceEvents(t, created.RunID) {
		if event.Type == "agent_output" && event.Payload["kind"] == "captured" {
			kept, _ = event.Payload["text"].(string)
		}
	}
	if kept != "Traceback: the ledger file was never opened" {
		t.Errorf("the trace kept %q of what the workload printed; the provider handed it back and "+
			"the failure message on its own does not say why the run failed", kept)
	}
	if _, view := f.generalTrace(t, created.RunID); view.WorkloadOutput != "Traceback: the ledger file was never opened" {
		t.Errorf("the general summary shows workload output %q; the run page only reads the summary", view.WorkloadOutput)
	}
}

func TestATraceNoRecorderEverSpokeToIsNotCalledComplete(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-no-recorder")
	withProvider(t, a, pool, providertest.Plan{})

	created := f.start(t)
	waitForStatus(t, f.client, created.RunID, string(gen.RunStatusSucceeded))

	if f.traceIsComplete(t, created.RunID) {
		t.Error("a run whose recorder never said anything reports complete=true with every count at zero; " +
			"nothing collected is being shown as nothing happened")
	}

	output := `{"kind":"intermediate","text":"working","truncated":false}`
	if code, report := a.ingest(t, created.RunID, 1,
		event(created.RunID, 1, 1, "agent_output", output)); code != http.StatusAccepted || report.Stored != 1 {
		t.Fatalf("the recorder's first event: got %d %+v", code, report)
	}
	if !f.traceIsComplete(t, created.RunID) {
		t.Error("once the recorder has spoken and nothing is missing, the same trace is reported complete=false")
	}
}

func TestARunWhoseCostCouldNotBeChargedIsNotReportedAsCleanedUp(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-unsettled-cost")
	clearRunBacklog(t, pool)
	fake := providertest.New("fake_sandbox", "test-token")
	t.Cleanup(fake.Close)
	svc := *a.runs
	svc.Providers = run.NewRegistry(fake.Provider())
	svc.Store = a.packages
	svc.PollInterval = 20 * time.Millisecond
	svc.Deployment.SettlesWithoutSpendWait = true
	settled := 0
	svc.Ledger = runCreditLedger{settle: func(context.Context, pgx.Tx, run.RunSettlement) error {
		settled++
		if settled == 1 {
			return errors.New("the ledger is not answering")
		}
		return nil
	}}
	ctx := context.Background()

	created := f.start(t)
	if err := driveThroughPolls(ctx, svc.Drive, mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)); err != nil {
		t.Fatal(err)
	}

	if err := svc.CleanRun(ctx, mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)); err == nil {
		t.Fatal("a run whose cost was never charged reported a clean teardown; nothing would try again " +
			"and the workspace keeps the credits it spent")
	}
	if got := runCleanupStatus(t, pool, created.RunID); got != string(gen.RunCleanupStatusFailed) {
		t.Fatalf("cleanup_status = %q after the charge failed, want failed", got)
	}

	if err := svc.CleanRun(ctx, mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)); err != nil {
		t.Fatalf("the retry that charged the run failed: %v", err)
	}
	if settled != 2 {
		t.Errorf("settlement ran %d times; the retry has to charge the run that was never charged", settled)
	}
	if got := runCleanupStatus(t, pool, created.RunID); got != string(gen.RunCleanupStatusCleaned) {
		t.Errorf("cleanup_status = %q once the charge went through, want cleaned", got)
	}
}

type lockProbingStore struct {
	run.ObjectStore
	pool          *pgxpool.Pool
	testCaseID    string
	reads         atomic.Int32
	readUnderLock atomic.Bool
}

func (s *lockProbingStore) Get(ctx context.Context, key string) ([]byte, error) {
	s.reads.Add(1)
	tx, err := s.pool.Begin(ctx)
	if err == nil {
		if _, err := tx.Exec(ctx, "SELECT 1 FROM test_cases WHERE id = $1 FOR UPDATE NOWAIT", s.testCaseID); err != nil {
			s.readUnderLock.Store(true)
		}
		_ = tx.Rollback(ctx)
	}
	return s.ObjectStore.Get(ctx, key)
}

func TestARunIsCreatedWithoutReadingThePackageWhileTheTestCaseIsLocked(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-create-unlocked-read")
	fake, _ := withProvider(t, a, pool, providertest.Plan{})

	probe := &lockProbingStore{ObjectStore: a.packages, pool: pool, testCaseID: f.testCaseID}
	svc := *a.runs
	svc.Providers = run.NewRegistry(fake.Provider())
	svc.Store = probe
	svc.Queue = nil
	ws, actor := mustUUID(t, f.workspaceID), mustUUID(t, f.userID)
	skill, version, testCase := mustUUID(t, f.skillID), mustUUID(t, f.versionID), mustUUID(t, f.testCaseID)
	summary, err := svc.PermissionSummaryFor(context.Background(), ws, skill, version, testCase)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.ConfirmPermissions(context.Background(), ws, run.ConfirmPermissionsParams{
		Actor: actor, SkillID: skill, VersionID: version, TestCaseID: testCase, SummaryHash: summary.Hash,
	}); err != nil {
		t.Fatal(err)
	}
	probe.reads.Store(0)

	if _, err := svc.Create(context.Background(), run.CreateParams{
		WorkspaceID: ws, Actor: actor, SkillID: skill, VersionID: version, TestCaseID: testCase,
		ConfirmedSummaryHash: summary.Hash,
	}); err != nil {
		t.Fatal(err)
	}

	if got := probe.reads.Load(); got != 1 {
		t.Errorf("package reads while creating the run = %d, want 1", got)
	}
	if probe.readUnderLock.Load() {
		t.Error("the package was read from storage while the run's transaction held the test case locked")
	}
}

type versionSummariesDown struct{ run.RegistryReader }

func (versionSummariesDown) VersionSummaries(context.Context, pgtype.UUID, []pgtype.UUID) (map[pgtype.UUID]run.VersionSummary, error) {
	return nil, errors.New("registry read timed out")
}

func TestARunAnswersForItsCreationAndRefusesACancelItCouldNotDescribe(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-links-down")
	a.runs.Registry = versionSummariesDown{RegistryReader: a.runs.Registry}

	status, created := f.startNoFatal(t)
	if status != http.StatusCreated || created.SkillID != f.skillID || created.TestCaseID != f.testCaseID {
		t.Fatalf("create = %d %+v: a committed run must be answered with its ids, not a failure the client retries", status, created)
	}

	status, _ = f.postJSON(t, "/runs/"+created.RunID+"/cancel", "")
	if status != http.StatusInternalServerError {
		t.Fatalf("cancel = %d, want 500 when the run cannot be described", status)
	}
	var cancelRequested pgtype.Timestamptz
	if err := pool.QueryRow(context.Background(), "SELECT cancel_requested_at FROM runs WHERE id = $1", created.RunID).Scan(&cancelRequested); err != nil {
		t.Fatal(err)
	}
	if cancelRequested.Valid {
		t.Error("the cancel was recorded although the client was told it failed")
	}
}

func setRunPolicyValue(t *testing.T, pool *pgxpool.Pool, runID pgtype.UUID, path, value string) {
	t.Helper()
	ctx := context.Background()
	var workspaceID pgtype.UUID
	var runtimeSnapshot, policySnapshot []byte
	if err := pool.QueryRow(ctx, `
		SELECT workspace_id, runtime_snapshot, jsonb_set(policy_snapshot, $2::text[], $3::jsonb)
		FROM run_snapshots WHERE run_id = $1`, runID, path, value,
	).Scan(&workspaceID, &runtimeSnapshot, &policySnapshot); err != nil {
		t.Fatal(err)
	}
	if err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SET LOCAL skillhub.purge = 'on'"); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "DELETE FROM run_snapshots WHERE run_id = $1", runID); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `
			INSERT INTO run_snapshots (run_id, workspace_id, runtime_snapshot, policy_snapshot)
			VALUES ($1, $2, $3, $4)`, runID, workspaceID, runtimeSnapshot, policySnapshot)
		return err
	}); err != nil {
		t.Fatal(err)
	}
}

func TestARunSettlesAgainstTheBudgetItWasAdmittedUnder(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "alice-settles-admitted-budget")
	clearRunBacklog(t, pool)
	fake := providertest.New("fake_sandbox", "test-token")
	t.Cleanup(fake.Close)
	svc := *a.runs
	svc.Providers = run.NewRegistry(fake.Provider())
	svc.Store = a.packages
	svc.PollInterval = 20 * time.Millisecond
	svc.Deployment.SettlesWithoutSpendWait = true
	var reserved []float64
	svc.Ledger = runCreditLedger{settle: func(_ context.Context, _ pgx.Tx, s run.RunSettlement) error {
		reserved = append(reserved, s.ReservedUSD)
		return nil
	}}
	ctx := context.Background()

	resetRunBudget(t, pool)
	if _, err := pool.Exec(ctx, `INSERT INTO run_model_budget_setting (budget_micros, reason) VALUES (370000, 'settlement test')`); err != nil {
		t.Fatal(err)
	}
	created := f.start(t)
	if err := driveThroughPolls(ctx, svc.Drive, mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)); err != nil {
		t.Fatal(err)
	}
	if err := svc.CleanRun(ctx, mustUUID(t, f.workspaceID), mustUUID(t, created.RunID)); err != nil {
		t.Fatal(err)
	}
	if len(reserved) != 1 || reserved[0] != 0.37 {
		t.Errorf("settlement released %v, want the 0.37 USD budget frozen in the run's policy", reserved)
	}
}
