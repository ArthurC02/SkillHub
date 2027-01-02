package apiserver_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/evidence"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution/providertest"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution/readmodel"
)

func seedRun(t *testing.T, pool *pgxpool.Pool, workspaceID, skillID string) string {
	t.Helper()
	ctx := context.Background()
	versionID := seedSkillVersion(t, pool, workspaceID, skillID)
	testCaseID := seedTestCase(t, pool, workspaceID, skillID)

	var snapshotID string
	if err := pool.QueryRow(ctx, `
		INSERT INTO test_case_snapshots (workspace_id, test_case_id, user_prompt, acceptance_criteria, content_hash)
		VALUES ($1, $2, 'summarise the attached csv', '[]'::jsonb, 'sha256:snapshot')
		RETURNING id::text`,
		mustUUID(t, workspaceID), mustUUID(t, testCaseID),
	).Scan(&snapshotID); err != nil {
		t.Fatal(err)
	}

	var runID string
	if err := pool.QueryRow(ctx, `
		WITH r AS (
			INSERT INTO runs (workspace_id, skill_version_id, test_case_snapshot_id, provider)
			VALUES ($1, $2, $3, 'fake_sandbox')
			RETURNING id, workspace_id),
		s AS (INSERT INTO run_snapshots (run_id, workspace_id) SELECT id, workspace_id FROM r)
		SELECT id::text FROM r`,
		mustUUID(t, workspaceID), mustUUID(t, versionID), mustUUID(t, snapshotID),
	).Scan(&runID); err != nil {
		t.Fatal(err)
	}

	if _, err := pool.Exec(ctx, `
		INSERT INTO run_status_transitions (run_id, workspace_id, to_status, reason)
		VALUES ($1, $2, 'queued', 'run requested')`,
		mustUUID(t, runID), mustUUID(t, workspaceID),
	); err != nil {
		t.Fatal(err)
	}
	return runID
}

func event(runID string, attempt, seq int, eventType string, payload string) string {
	return fmt.Sprintf(`{
		"schema_version": "1.0",
		"event_id": "%s",
		"run_id": "%s",
		"attempt": %d,
		"seq": %d,
		"occurred_at": "%s",
		"emitted_by": "sandbox",
		"type": "%s",
		"status": "ok",
		"masked": false,
		"masked_fields": [],
		"payload": %s
	}`, deterministicEventID(runID, attempt, seq), runID, attempt, seq,
		time.Now().UTC().Format(time.RFC3339Nano), eventType, payload)
}

func deterministicEventID(runID string, attempt, seq int) string {
	return fmt.Sprintf("%s%02d%02d", runID[:len(runID)-4], attempt, seq)
}

type ingestReport struct {
	Received  int      `json:"received"`
	Stored    int      `json:"stored"`
	Duplicate int      `json:"duplicate"`
	Rejected  int      `json:"rejected"`
	Reasons   []string `json:"reasons"`
}

func (a *api) ingest(t *testing.T, runID string, attempt int, events ...string) (int, ingestReport) {
	t.Helper()
	var runUUID pgtype.UUID
	if err := runUUID.Scan(runID); err != nil {
		t.Fatal(err)
	}
	url := a.traceSigner.IngestionURL(a.URL, runUUID, attempt, time.Now())
	return a.ingestTo(t, url, events...)
}

func (a *api) ingestTo(t *testing.T, url string, events ...string) (int, ingestReport) {
	t.Helper()
	body := "[" + strings.Join(events, ",") + "]"
	resp, err := http.Post(url, "application/json", strings.NewReader(body)) //nolint:noctx // test client
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var report ingestReport
	_ = json.NewDecoder(resp.Body).Decode(&report)
	return resp.StatusCode, report
}

type traceStream struct {
	Attempt    int     `json:"attempt"`
	EmittedBy  string  `json:"emitted_by"`
	Received   int     `json:"received"`
	MissingSeq []int64 `json:"missing_seq"`
	LateEvents int     `json:"late_events"`
}

type advancedView struct {
	Complete  bool          `json:"complete"`
	Streams   []traceStream `json:"streams"`
	NextAfter int64         `json:"next_after"`
	HasMore   bool          `json:"has_more"`
	Events    []struct {
		Seq          int64           `json:"seq"`
		Type         string          `json:"type"`
		EmittedBy    string          `json:"emitted_by"`
		Late         bool            `json:"late"`
		MaskedFields []string        `json:"masked_fields"`
		Payload      json.RawMessage `json:"payload"`
	} `json:"events"`
}

type generalView struct {
	Status   string `json:"status"`
	Complete bool   `json:"complete"`
	Skills   []struct {
		Name     string `json:"name"`
		Decision string `json:"decision"`
	} `json:"skills"`
	SkillsTotal  int `json:"skills_total"`
	ResourceRead int `json:"resources_read"`
	ToolCalls    struct {
		Total     int   `json:"total"`
		Succeeded int   `json:"succeeded"`
		Failed    int   `json:"failed"`
		TotalMS   int64 `json:"total_duration_ms"`
	} `json:"tool_calls"`
	Errors []struct {
		Category string `json:"category"`
		Code     string `json:"code"`
		Message  string `json:"message"`
	} `json:"errors"`
	ErrorsTotal    int    `json:"errors_total"`
	Truncated      bool   `json:"summary_truncated"`
	FinalOutput    string `json:"final_output"`
	FinalOutputCut bool   `json:"final_output_truncated"`
	WorkloadOutput string `json:"workload_output"`
	Questions      []struct {
		Question string   `json:"question"`
		Why      string   `json:"why"`
		Options  []string `json:"options"`
	} `json:"questions"`
	LastEventAt string `json:"last_event_at"`
	Usage       *struct {
		InputTokens int64  `json:"input_tokens"`
		CostCredits *int64 `json:"cost_credits"`
	} `json:"usage"`

	Steps []struct {
		Status string `json:"status"`
		Reason string `json:"reason"`
	} `json:"steps"`
}

func (c *client) advancedTrace(t *testing.T, runID string) (int, advancedView) {
	return c.advancedTraceAfter(t, runID, 0)
}

func (c *client) advancedTraceAfter(t *testing.T, runID string, after int64) (int, advancedView) {
	t.Helper()
	resp, err := c.Get(fmt.Sprintf("%s/runs/%s/trace?mode=advanced&after=%d", c.base, runID, after))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out advancedView
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

func TestATraceCursorIsRefusedWhicheverViewWasAskedFor(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	c := a.login(t, "trace-cursor")
	runID := seedRun(t, pool, c.workspaceID, seedSkill(t, pool, c.workspaceID, "trace-cursor-skill"))

	for _, mode := range []string{"", "general", "advanced"} {
		for _, after := range []string{"-1", "not-a-number"} {
			url := fmt.Sprintf("%s/runs/%s/trace?after=%s", c.base, runID, after)
			if mode != "" {
				url += "&mode=" + mode
			}
			resp, err := c.Get(url)
			if err != nil {
				t.Fatal(err)
			}
			resp.Body.Close()
			if resp.StatusCode != http.StatusBadRequest {
				t.Errorf("after=%q mode=%q: got %d, want 400 -- an unusable cursor was answered with a page",
					after, mode, resp.StatusCode)
			}
		}
	}
}

func (c *client) generalTrace(t *testing.T, runID string) (int, generalView) {
	t.Helper()
	resp, err := c.Get(c.base + "/runs/" + runID + "/trace")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out generalView
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

func TestTraceIngestionMasksBeforeStorageAndDedupesOnResend(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "trace-owner")
	skillID := seedSkill(t, pool, owner.workspaceID, "trace-skill")
	runID := seedRun(t, pool, owner.workspaceID, skillID)

	toolCall := event(runID, 1, 1, "tool_call", `{
		"tool_name": "bash",
		"invocation_id": "call_7fd21",
		"arguments": {"command": "curl -H 'Authorization: Bearer sk-TESTKEYAAAAAAAAAAAAAAAAAAAA' https://api"},
		"result_summary": "wrote output.xlsx",
		"outcome": "succeeded",
		"duration_ms": 3412,
		"truncated": false
	}`)

	code, report := a.ingest(t, runID, 1, toolCall)
	if code != http.StatusAccepted || report.Stored != 1 {
		t.Fatalf("first push: got %d %+v, want 202 with 1 stored", code, report)
	}

	code, report = a.ingest(t, runID, 1, toolCall)
	if code != http.StatusAccepted || report.Stored != 0 || report.Duplicate != 1 {
		t.Fatalf("re-push: got %d %+v, want 202 with 0 stored and 1 duplicate", code, report)
	}

	assertAShiftedResendIsADuplicate(t, a, runID, toolCall)

	status, view := owner.advancedTrace(t, runID)
	if status != http.StatusOK {
		t.Fatalf("GET trace: got %d", status)
	}
	if len(view.Events) != 1 {
		t.Fatalf("stored %d events after a re-send, want 1", len(view.Events))
	}
	if view.NextAfter <= 0 || view.HasMore {
		t.Fatalf("cursor = %d, has_more = %v; want a final non-zero cursor", view.NextAfter, view.HasMore)
	}
	if code, delta := owner.advancedTraceAfter(t, runID, view.NextAfter); code != http.StatusOK || len(delta.Events) != 0 || delta.NextAfter != view.NextAfter {
		t.Fatalf("empty delta: code=%d view=%+v", code, delta)
	}
	assertServedPayloadRedacted(t, string(view.Events[0].Payload), view.Events[0].MaskedFields)

	var raw string
	if err := pool.QueryRow(context.Background(),
		`SELECT payload::text FROM trace_events WHERE run_id = $1`, mustUUID(t, runID)).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(raw, "sk-TESTKEY") {
		t.Errorf("plaintext secret in trace_events.payload: %s", raw)
	}

	dumpStoredEvents(t, pool, runID)
}

func assertAShiftedResendIsADuplicate(t *testing.T, a *api, runID, toolCall string) {
	t.Helper()
	var shifted map[string]any
	if err := json.Unmarshal([]byte(toolCall), &shifted); err != nil {
		t.Fatal(err)
	}
	shifted["occurred_at"] = time.Now().UTC().Add(time.Minute).Format(time.RFC3339Nano)
	shiftedJSON, err := json.Marshal(shifted)
	if err != nil {
		t.Fatal(err)
	}
	code, report := a.ingest(t, runID, 1, string(shiftedJSON))
	if code != http.StatusAccepted || report.Stored != 0 || report.Duplicate != 1 {
		t.Fatalf("same event id with shifted time: got %d %+v, want one duplicate", code, report)
	}
}

func assertServedPayloadRedacted(t *testing.T, stored string, maskedFields []string) {
	t.Helper()
	if strings.Contains(stored, "sk-TESTKEY") {
		t.Errorf("the key reached storage in plaintext: %s", stored)
	}
	if !strings.Contains(stored, trace.Placeholder) {
		t.Errorf("nothing was redacted: %s", stored)
	}
	if len(maskedFields) == 0 {
		t.Error("masked_fields is empty although a value was redacted")
	}
}

func waitUntilTheSecondInsertWaitsOnALock(t *testing.T, pool *pgxpool.Pool, pid uint32) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	waiting := false
	for !waiting && time.Now().Before(deadline) {
		if err := pool.QueryRow(context.Background(), `SELECT COALESCE((SELECT wait_event_type = 'Lock'
			FROM pg_stat_activity WHERE pid=$1), false)`, pid).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if !waiting {
			time.Sleep(10 * time.Millisecond)
		}
	}
	if !waiting {
		t.Fatal("second insert did not wait on the first transaction's advisory lock")
	}
}

func TestConcurrentTraceDeliveryClaimsAnEventIDOnce(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "trace-concurrent-owner")
	skillID := seedSkill(t, pool, owner.workspaceID, "trace-concurrent-skill")
	runID := seedRun(t, pool, owner.workspaceID, skillID)
	eventID := deterministicEventID(runID, 1, 2)

	const insert = `INSERT INTO trace_events (
		event_id, workspace_id, run_id, attempt, seq, occurred_at,
		event_type, source, status, schema_version, masked, masked_fields, payload, late
	) VALUES ($1,$2,$3,1,2,$4,'agent_output','sandbox','ok','1.0',true,'[]'::jsonb,'{}'::jsonb,false)`
	type outcome struct {
		rows int64
		err  error
	}
	eventUUID := mustUUID(t, eventID)
	workspaceUUID := mustUUID(t, owner.workspaceID)
	runUUID := mustUUID(t, runID)
	ctx := context.Background()
	conn1, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer conn1.Release()
	conn2, err := pool.Acquire(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer conn2.Release()
	tx1, err := conn1.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx1.Rollback(ctx) //nolint:errcheck // no-op after commit
	tx2, err := conn2.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx2.Rollback(ctx) //nolint:errcheck // no-op after commit

	firstTag, err := tx1.Exec(ctx, insert, eventUUID, workspaceUUID, runUUID, time.Now().UTC())
	if err != nil {
		t.Fatal(err)
	}
	out := make(chan outcome, 1)
	go func() {
		tag, err := tx2.Exec(ctx, insert, eventUUID, workspaceUUID, runUUID, time.Now().UTC().Add(time.Minute))
		out <- outcome{tag.RowsAffected(), err}
	}()

	waitUntilTheSecondInsertWaitsOnALock(t, pool, conn2.Conn().PgConn().PID())
	if err := tx1.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	second := <-out
	if second.err != nil {
		t.Fatal(second.err)
	}
	if err := tx2.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if firstTag.RowsAffected() != 1 || second.rows != 0 {
		t.Fatalf("rows affected = %d and %d, want first=1 second=0", firstTag.RowsAffected(), second.rows)
	}
	var stored int
	if err := pool.QueryRow(context.Background(),
		"SELECT count(*) FROM trace_events WHERE event_id=$1", eventUUID).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if stored != 1 {
		t.Fatalf("stored %d rows for one event_id, want 1", stored)
	}
}

func TestTraceCursorAssignmentSerializesWithCommitPerRun(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "trace-cursor-owner")
	skillID := seedSkill(t, pool, owner.workspaceID, "trace-cursor-skill")
	runID := seedRun(t, pool, owner.workspaceID, skillID)

	ctx := context.Background()
	tx1, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx1.Rollback(ctx) //nolint:errcheck // no-op after commit
	insert := `INSERT INTO trace_events
		(event_id, workspace_id, run_id, attempt, seq, occurred_at, event_type, source,
		 schema_version, masked, masked_fields, payload, late)
		VALUES (gen_random_uuid(), $1, $2, $3::int, $3::int, now(), 'script_log', 'sandbox',
		        '1.0', true, '[]', '{}', false)`
	if _, err := tx1.Exec(ctx, insert, owner.workspaceID, runID, 1); err != nil {
		t.Fatal(err)
	}

	tx2, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx2.Rollback(ctx) //nolint:errcheck // no-op after commit
	second := make(chan error, 1)
	go func() {
		_, execErr := tx2.Exec(ctx, insert, owner.workspaceID, runID, 2)
		second <- execErr
	}()
	waitUntilTheSecondInsertWaitsOnALock(t, pool, tx2.Conn().PgConn().PID())
	select {
	case err := <-second:
		t.Fatalf("second insert did not wait for the first commit: %v", err)
	default:
	}
	if err := tx1.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-second; err != nil {
		t.Fatal(err)
	}
	if err := tx2.Commit(ctx); err != nil {
		t.Fatal(err)
	}

	var first, secondCursor int64
	if err := pool.QueryRow(ctx, `SELECT ingest_seq FROM trace_events WHERE run_id=$1 AND seq=1`, runID).Scan(&first); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT ingest_seq FROM trace_events WHERE run_id=$1 AND seq=2`, runID).Scan(&secondCursor); err != nil {
		t.Fatal(err)
	}
	if first >= secondCursor {
		t.Fatalf("commit-ordered cursors = %d then %d", first, secondCursor)
	}
}

func TestEvaluationTraceSelectionIsBoundedAndCanonicallyOrdered(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "trace-page-order-owner")
	skillID := seedSkill(t, pool, owner.workspaceID, "trace-page-order-skill")
	runID := seedRun(t, pool, owner.workspaceID, skillID)
	ctx := context.Background()
	_, err := pool.Exec(ctx, `
		INSERT INTO trace_events
		(event_id, workspace_id, run_id, attempt, seq, occurred_at, event_type, source,
		 schema_version, masked, masked_fields, payload, late)
		SELECT gen_random_uuid(), $1, $2, 1, n,
		       now() - (n * interval '1 second'), 'script_log', 'sandbox',
		       '1.0', true, '[]', '{}', false
		FROM generate_series(1, 1001) AS n`, owner.workspaceID, runID)
	if err != nil {
		t.Fatal(err)
	}
	runs := &run.Service{Pool: pool, Gateway: providertest.NewGateway()}
	traceSvc := &trace.Service{
		Pool: pool,
		ReadRunState: func(ctx context.Context, workspaceID, runID pgtype.UUID) (trace.RunState, bool, error) {
			state, found, err := readmodel.Reader{Pool: runs.Pool}.TraceRun(ctx, workspaceID, runID)
			return trace.RunState{Status: state.Status, StatusReason: state.StatusReason}, found, err
		},
		ReadRunTransitions: readsTransitionsFrom(runs),
	}
	view, err := traceSvc.AdvancedAll(ctx, mustUUID(t, owner.workspaceID), mustUUID(t, runID))
	if err != nil {
		t.Fatal(err)
	}
	if len(view.Events) != 500 || !view.EvaluationTruncated || view.Complete {
		t.Fatalf("bounded evaluation trace = %d events, truncated=%v complete=%v", len(view.Events), view.EvaluationTruncated, view.Complete)
	}
	if view.Events[0].Seq != 500 || view.Events[len(view.Events)-1].Seq != 1 {
		t.Fatalf("bounded canonical order starts/ends at seq %d/%d", view.Events[0].Seq, view.Events[len(view.Events)-1].Seq)
	}
}

func TestEvaluationEvidenceKeepsTheEarliestActivationsAndErrorsBeyondTheTail(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "trace-evidence-window-owner")
	skillID := seedSkill(t, pool, owner.workspaceID, "trace-evidence-window-skill")
	runID := seedRun(t, pool, owner.workspaceID, skillID)
	ctx := context.Background()
	_, err := pool.Exec(ctx, `
		INSERT INTO trace_events
		(event_id, workspace_id, run_id, attempt, seq, occurred_at, event_type, source,
		 schema_version, masked, masked_fields, payload, late)
		SELECT gen_random_uuid(), $1, $2, 1, n,
		       now() - (n * interval '1 second'),
		       CASE WHEN n <= 600 THEN 'script_log' WHEN n <= 701 THEN 'skill_activation' ELSE 'error' END,
		       'sandbox', '1.0', true, '[]', '{}', false
		FROM generate_series(1, 802) AS n`, owner.workspaceID, runID)
	if err != nil {
		t.Fatal(err)
	}
	runs := &run.Service{Pool: pool, Gateway: providertest.NewGateway()}
	traceSvc := &trace.Service{
		Pool: pool,
		ReadRunState: func(ctx context.Context, workspaceID, runID pgtype.UUID) (trace.RunState, bool, error) {
			state, found, err := readmodel.Reader{Pool: runs.Pool}.TraceRun(ctx, workspaceID, runID)
			return trace.RunState{Status: state.Status, StatusReason: state.StatusReason}, found, err
		},
		ReadRunTransitions: readsTransitionsFrom(runs),
	}
	view, err := traceSvc.AdvancedAll(ctx, mustUUID(t, owner.workspaceID), mustUUID(t, runID))
	if err != nil {
		t.Fatal(err)
	}
	kept := map[int64]bool{}
	for _, event := range view.Events {
		kept[event.Seq] = true
	}
	if len(view.Events) != 700 || !view.EvaluationTruncated {
		t.Fatalf("evidence = %d events, truncated=%v; want the 500-event tail plus 100 activations and 100 errors", len(view.Events), view.EvaluationTruncated)
	}
	for _, edge := range []struct {
		seq  int64
		kept bool
		what string
	}{
		{500, true, "the oldest event of the tail"},
		{501, false, "the first event past the tail"},
		{701, true, "the earliest activation"},
		{602, true, "the hundredth activation"},
		{601, false, "the hundred-and-first activation"},
		{802, true, "the earliest error"},
		{703, true, "the hundredth error"},
		{702, false, "the hundred-and-first error"},
	} {
		if kept[edge.seq] != edge.kept {
			t.Errorf("%s (seq %d) kept = %v, want %v", edge.what, edge.seq, kept[edge.seq], edge.kept)
		}
	}
}

func dumpStoredEvents(t *testing.T, pool *pgxpool.Pool, runID string) {
	t.Helper()
	path := os.Getenv("SKILLHUB_TRACE_SAMPLE_OUT")
	if path == "" {
		return
	}
	rows, err := pool.Query(context.Background(), `
		SELECT jsonb_build_object(
			'schema_version', schema_version, 'event_id', event_id, 'run_id', run_id,
			'attempt', attempt, 'seq', seq,
			'occurred_at', to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
			'emitted_by', source, 'type', event_type, 'status', status,
			'masked', masked, 'masked_fields', masked_fields, 'payload', payload
		)::text
		FROM trace_events WHERE run_id = $1 ORDER BY occurred_at, source, seq`, mustUUID(t, runID))
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out strings.Builder
	for rows.Next() {
		var line string
		if err := rows.Scan(&line); err != nil {
			t.Fatal(err)
		}
		out.WriteString(line)
		out.WriteString("\n")
	}
	if err := os.WriteFile(path, []byte(out.String()), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestTraceIngestionRefusesWhatTheTokenDoesNotCover(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "trace-token-owner")

	runID := seedRun(t, pool, owner.workspaceID, seedSkill(t, pool, owner.workspaceID, "trace-token-skill-a"))
	otherRunID := seedRun(t, pool, owner.workspaceID, seedSkill(t, pool, owner.workspaceID, "trace-token-skill-b"))

	output := `{"kind":"final","text":"done","truncated":false}`

	code, _ := a.ingestTo(t, a.URL+trace.IngestPath+"not-a-token", event(runID, 1, 1, "agent_output", output))
	if code != http.StatusUnauthorized {
		t.Errorf("unsigned token: got %d, want 401", code)
	}

	code, report := a.ingest(t, runID, 1, event(otherRunID, 1, 1, "agent_output", output))
	if code != http.StatusAccepted || report.Rejected != 1 || report.Stored != 0 {
		t.Fatalf("cross-run event: got %d %+v, want it rejected", code, report)
	}

	code, report = a.ingest(t, runID, 1, event(runID, 2, 1, "agent_output", output))
	if code != http.StatusAccepted || report.Rejected != 1 {
		t.Fatalf("cross-attempt event: got %d %+v, want it rejected", code, report)
	}

	forged := strings.Replace(event(runID, 1, 2, "error", `{"category":"runtime","code":"forged","message":"fake"}`),
		`"emitted_by": "sandbox"`, `"emitted_by": "orchestrator"`, 1)
	code, report = a.ingest(t, runID, 1, forged)
	if code != http.StatusAccepted || report.Rejected != 1 || report.Stored != 0 {
		t.Fatalf("producer impersonation: got %d %+v, want it rejected", code, report)
	}

	_, view := owner.advancedTrace(t, otherRunID)
	if len(view.Events) != 0 {
		t.Errorf("run B has %d events it was never sent", len(view.Events))
	}
}

func TestOneRefusedEventStillDeliversTheRestAndLetsTheResendConverge(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "trace-seq-collision-owner")
	skillID := seedSkill(t, pool, owner.workspaceID, "trace-seq-collision-skill")
	runID := seedRun(t, pool, owner.workspaceID, skillID)

	output := `{"kind":"final","text":"%s","truncated":false}`

	if code, report := a.ingest(t, runID, 1,
		event(runID, 1, 2, "agent_output", fmt.Sprintf(output, "the original seq 2"))); code != http.StatusAccepted || report.Stored != 1 {
		t.Fatalf("seeding seq 2: got %d %+v, want 202 with 1 stored", code, report)
	}

	collidingID := deterministicEventID(runID, 99, 99)
	collision := strings.Replace(
		event(runID, 1, 2, "agent_output", fmt.Sprintf(output, "a second claim on seq 2")),
		deterministicEventID(runID, 1, 2), collidingID, 1)
	batch := []string{
		event(runID, 1, 1, "agent_output", fmt.Sprintf(output, "ahead of the collision")),
		collision,
		event(runID, 1, 3, "agent_output", fmt.Sprintf(output, "behind the collision")),
	}

	code, report := a.ingest(t, runID, 1, batch...)
	if code != http.StatusAccepted {
		t.Fatalf("colliding batch: got %d %+v, want 202 - one bad event is not a failed batch", code, report)
	}
	if report.Stored != 2 || report.Rejected != 1 {
		t.Fatalf("colliding batch: got %+v, want 2 stored and 1 rejected", report)
	}

	if !strings.Contains(strings.Join(report.Reasons, " | "), collidingID) {
		t.Errorf("report does not name the refused event %s: %+v", collidingID, report.Reasons)
	}

	assertCollisionTrace(t, owner, runID, "after the colliding batch")

	code, report = a.ingest(t, runID, 1, batch...)
	if code != http.StatusAccepted || report.Stored != 0 || report.Duplicate != 2 || report.Rejected != 1 {
		t.Fatalf("resend: got %d %+v, want 202 with 0 stored, 2 duplicate and 1 rejected", code, report)
	}
	assertCollisionTrace(t, owner, runID, "after the resend")
}

func TestAnEventCarryingANULIsRefusedAloneRatherThanFailingItsBatch(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "trace-nul-owner")
	skillID := seedSkill(t, pool, owner.workspaceID, "trace-nul-skill")
	runID := seedRun(t, pool, owner.workspaceID, skillID)
	output := `{"kind":"final","text":"%s","truncated":false}`
	batch := []string{
		event(runID, 1, 1, "agent_output", fmt.Sprintf(output, "before the binary output")),
		event(runID, 1, 2, "agent_output", fmt.Sprintf(output, `PK\u0003\u0004\u0000\u0000`)),
		event(runID, 1, 3, "agent_output", fmt.Sprintf(output, "after the binary output")),
	}

	for _, pass := range []string{"first delivery", "resend"} {
		code, report := a.ingest(t, runID, 1, batch...)
		if code != http.StatusAccepted || report.Rejected != 1 || report.Stored+report.Duplicate != 2 {
			t.Fatalf("%s: got %d %+v, want 202 with the NUL event rejected and the other two kept", pass, code, report)
		}
	}
}

func TestABatchRepeatingAnEventStoresItOnceAndKeepsTheSendersOrder(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "trace-batch-order-owner")
	runID := seedRun(t, pool, owner.workspaceID, seedSkill(t, pool, owner.workspaceID, "trace-batch-order-skill"))

	output := `{"kind":"final","text":"seq %d","truncated":false}`
	three, one, two := event(runID, 1, 3, "agent_output", fmt.Sprintf(output, 3)),
		event(runID, 1, 1, "agent_output", fmt.Sprintf(output, 1)),
		event(runID, 1, 2, "agent_output", fmt.Sprintf(output, 2))

	code, report := a.ingest(t, runID, 1, three, one, three, two)
	if code != http.StatusAccepted || report.Stored != 3 || report.Duplicate != 1 || report.Rejected != 0 {
		t.Fatalf("got %d %+v, want 202 with 3 stored and the repeat counted as 1 duplicate", code, report)
	}

	rows, err := pool.Query(context.Background(),
		`SELECT seq FROM trace_events WHERE run_id = $1 ORDER BY ingest_seq`, runID)
	if err != nil {
		t.Fatal(err)
	}
	arrival, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		t.Fatal(err)
	}
	if fmt.Sprint(arrival) != "[3 1 2]" {
		t.Errorf("events took cursor positions in seq order %v, want the order they were sent: [3 1 2]", arrival)
	}
}

func assertCollisionTrace(t *testing.T, owner *client, runID, stage string) {
	t.Helper()
	status, view := owner.advancedTrace(t, runID)
	if status != http.StatusOK || len(view.Events) != 3 {
		t.Fatalf("%s: got %d with %d events, want 200 with seq 1, 2 and 3", stage, status, len(view.Events))
	}

	bySeq := map[int64]json.RawMessage{}
	for _, ev := range view.Events {
		bySeq[ev.Seq] = ev.Payload
	}
	for _, seq := range []int64{1, 2, 3} {
		if _, ok := bySeq[seq]; !ok {
			t.Fatalf("%s: seq %d never landed; stored %d events", stage, seq, len(view.Events))
		}
	}
	if !strings.Contains(string(bySeq[2]), "the original seq 2") {
		t.Errorf("%s: seq 2 was overwritten by the colliding event: %s", stage, bySeq[2])
	}
	if !view.Complete {
		t.Errorf("%s: stream reports a gap although seq 1..3 are all stored", stage)
	}
}

func TestAdvancedViewNamesMissingEventsAndRefusesToLookComplete(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "trace-gap-owner")
	skillID := seedSkill(t, pool, owner.workspaceID, "trace-gap-skill")
	runID := seedRun(t, pool, owner.workspaceID, skillID)

	output := `{"kind":"intermediate","text":"working","truncated":false}`
	if code, report := a.ingest(t, runID, 1,
		event(runID, 1, 1, "agent_output", output),

		event(runID, 1, 3, "agent_output", output),
	); code != http.StatusAccepted || report.Stored != 2 {
		t.Fatalf("push: got %d %+v", code, report)
	}

	_, view := owner.advancedTrace(t, runID)
	if view.Complete {
		t.Error("a trace with a hole in it reported itself complete")
	}
	if len(view.Streams) != 1 || len(view.Streams[0].MissingSeq) != 1 || view.Streams[0].MissingSeq[0] != 2 {
		t.Fatalf("streams = %+v, want one stream missing seq 2", view.Streams)
	}

	if view.Events[0].Seq != 1 || view.Events[1].Seq != 3 {
		t.Errorf("events came back out of order: %d then %d", view.Events[0].Seq, view.Events[1].Seq)
	}

	if code, report := a.ingest(t, runID, 1, event(runID, 1, 2, "agent_output", output)); code != http.StatusAccepted || report.Stored != 1 {
		t.Fatalf("late push: got %d %+v", code, report)
	}
	if _, view = owner.advancedTrace(t, runID); !view.Complete {
		t.Errorf("the filled gap was still reported missing: %+v", view.Streams)
	}
}

func TestEventsArrivingAfterTheRunFinishedAreKeptAndFlagged(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "trace-late-owner")
	skillID := seedSkill(t, pool, owner.workspaceID, "trace-late-skill")
	runID := seedRun(t, pool, owner.workspaceID, skillID)

	svc := &run.Service{Pool: pool, Gateway: providertest.NewGateway()}
	if _, err := svc.Transition(context.Background(), run.TransitionCommand{
		WorkspaceID: mustUUID(t, owner.workspaceID), RunID: mustUUID(t, runID),
		From: run.StatusQueued, To: run.StatusFailed,
		Reason: "the provider could not carry the attempt", FailureClass: "provider_error",
	}); err != nil {
		t.Fatal(err)
	}

	if code, report := a.ingest(t, runID, 1,
		event(runID, 1, 1, "agent_output", `{"kind":"final","text":"partial answer","truncated":false}`),
	); code != http.StatusAccepted || report.Stored != 1 {
		t.Fatalf("late push: got %d %+v, want it accepted", code, report)
	}

	_, view := owner.advancedTrace(t, runID)
	var sandboxEvent, orchestratorEvent bool
	for _, e := range view.Events {
		switch e.EmittedBy {
		case "sandbox":
			sandboxEvent = true
			if !e.Late {
				t.Error("an event that arrived after the run finished was not flagged late")
			}
		case "orchestrator":
			orchestratorEvent = true
			if e.Type != "error" {
				t.Errorf("orchestrator wrote a %q event for a failed run, want error", e.Type)
			}
		}
	}
	if !sandboxEvent {
		t.Error("the late sandbox event was dropped")
	}

	if !orchestratorEvent {
		t.Error("the control plane's own failure was not recorded in the trace")
	}
}

func TestGeneralModeSummarisesTheRunWithoutRawEvents(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "trace-summary-owner")
	skillID := seedSkill(t, pool, owner.workspaceID, "trace-summary-skill")
	runID := seedRun(t, pool, owner.workspaceID, skillID)

	events := []string{
		event(runID, 1, 1, "skill_activation", `{"skill_version_id":"4d5e6f7a-8b9c-4d1e-9f2a-3b4c5d6e7f81","skill_name":"excel-deduplicate","decision":"activated","reason":"the task mentions duplicate rows"}`),
		event(runID, 1, 2, "resource_read", `{"resource_path":"references/dedupe-rules.md","outcome":"read","bytes_read":4812,"truncated":false}`),
		event(runID, 1, 3, "tool_call", `{"tool_name":"bash","outcome":"succeeded","duration_ms":3412,"truncated":false}`),
		event(runID, 1, 4, "tool_call", `{"tool_name":"bash","outcome":"failed","duration_ms":120,"truncated":false}`),
		event(runID, 1, 5, "agent_output", `{"kind":"final","text":"Removed 17 duplicate rows.","truncated":false}`),
		event(runID, 1, 6, "usage", `{"scope":"run_total","model":"gpt-5-mini","input_tokens":27042,"output_tokens":1180,"cost_usd":null}`),

		event(runID, 1, 7, "tool_call", `{"tool_name":"hostile","outcome":"succeeded","duration_ms":1e100}`),
	}

	for seq := 8; seq <= 18; seq++ {
		events = append(events, event(runID, 1, seq, "tool_call", `{"tool_name":"large","outcome":"succeeded","duration_ms":900000000000000000}`))
	}
	events = append(events,
		event(runID, 1, 19, "agent_output", `{"kind":"intermediate","text":"Checking the sheet again.","truncated":false}`),
		event(runID, 1, 20, "script_log", `{"stream":"stdout","message":"done","truncated":false}`))
	if code, report := a.ingest(t, runID, 1, events...); code != http.StatusAccepted || report.Stored != len(events) {
		t.Fatalf("push: got %d %+v", code, report)
	}

	status, view := owner.generalTrace(t, runID)
	if status != http.StatusOK {
		t.Fatalf("GET trace: got %d", status)
	}
	assertGeneralSummaryCounts(t, view)
	var lastEventAt time.Time
	if err := pool.QueryRow(context.Background(),
		"SELECT max(occurred_at) FROM trace_events WHERE run_id = $1", mustUUID(t, runID)).Scan(&lastEventAt); err != nil {
		t.Fatal(err)
	}
	if want := lastEventAt.UTC().Format("2006-01-02T15:04:05Z"); view.LastEventAt != want {
		t.Errorf("last_event_at = %q, want the latest event of any type %q", view.LastEventAt, want)
	}
	if view.Usage == nil || view.Usage.InputTokens != 27042 {
		t.Fatalf("usage = %+v", view.Usage)
	}

	if view.Usage.CostCredits != nil {
		t.Errorf("cost_credits = %v, want null (unreported)", *view.Usage.CostCredits)
	}
	if len(view.Steps) == 0 {
		t.Error("progress steps are empty although the run has a transition history")
	}

	for i, st := range view.Steps {
		if st.Status == "" {
			t.Errorf("progress step %d carries no status: %+v", i, st)
		}
	}
}

func assertGeneralSummaryCounts(t *testing.T, view generalView) {
	t.Helper()
	if view.Status != string(gen.RunStatusQueued) {
		t.Errorf("status = %q, want the runs table's own %q", view.Status, gen.RunStatusQueued)
	}
	if !view.Complete {
		t.Error("a gapless trace was reported incomplete")
	}
	if len(view.Skills) != 1 || view.Skills[0].Name != "excel-deduplicate" {
		t.Errorf("skills = %+v", view.Skills)
	}
	if view.SkillsTotal != 1 || view.ErrorsTotal != 0 || view.Truncated {
		t.Errorf("summary bounds = skills %d, errors %d, truncated %v", view.SkillsTotal, view.ErrorsTotal, view.Truncated)
	}
	if view.ResourceRead != 1 {
		t.Errorf("resources_read = %d, want 1", view.ResourceRead)
	}
	if view.ToolCalls.Total != 14 || view.ToolCalls.Succeeded != 13 || view.ToolCalls.Failed != 1 {
		t.Errorf("tool call summary = %+v", view.ToolCalls)
	}
	if view.ToolCalls.TotalMS != int64(1<<63-1) {
		t.Errorf("total tool duration = %d, want saturated int64", view.ToolCalls.TotalMS)
	}
	if view.FinalOutput != "Removed 17 duplicate rows." {
		t.Errorf("final output = %q", view.FinalOutput)
	}
	if view.Questions != nil {
		t.Errorf("a run that never asked reports questions: %+v", view.Questions)
	}
}

func TestGeneralModeCarriesTheQuestionsARunEndedWith(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "trace-question-owner")
	skillID := seedSkill(t, pool, owner.workspaceID, "trace-question-skill")
	runID := seedRun(t, pool, owner.workspaceID, skillID)

	events := []string{
		event(runID, 1, 1, "agent_output", `{"kind":"question","text":"1. 小孩算不算人數？（算／不算）\n   會改變訂金","truncated":false,"questions":[{"question":"小孩算不算人數？","why":"會改變訂金","options":["算","不算"]}]}`),
		event(runID, 1, 2, "agent_output", `{"kind":"final","text":"1. 小孩算不算人數？（算／不算）\n   會改變訂金","truncated":false}`),
	}
	if code, report := a.ingest(t, runID, 1, events...); code != http.StatusAccepted || report.Stored != len(events) {
		t.Fatalf("push: got %d %+v", code, report)
	}

	status, view := owner.generalTrace(t, runID)
	if status != http.StatusOK {
		t.Fatalf("GET trace: got %d", status)
	}
	if len(view.Questions) != 1 {
		t.Fatalf("questions = %+v, want the one the run asked", view.Questions)
	}
	if q := view.Questions[0]; q.Question != "小孩算不算人數？" || q.Why != "會改變訂金" || len(q.Options) != 2 || q.Options[1] != "不算" {
		t.Errorf("question = %+v", q)
	}
	if view.FinalOutput != "1. 小孩算不算人數？（算／不算）\n   會改變訂金" {
		t.Errorf("final output = %q, want the rendered questions", view.FinalOutput)
	}
}

func TestTraceIsWorkspaceScoped(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "trace-scope-owner")
	stranger := a.login(t, "trace-scope-stranger")
	skillID := seedSkill(t, pool, owner.workspaceID, "trace-scope-skill")
	runID := seedRun(t, pool, owner.workspaceID, skillID)

	if code, _ := a.ingest(t, runID, 1,
		event(runID, 1, 1, "agent_output", `{"kind":"final","text":"secret business","truncated":false}`),
	); code != http.StatusAccepted {
		t.Fatalf("push: got %d", code)
	}

	if code, view := stranger.advancedTrace(t, runID); code != http.StatusNotFound || len(view.Events) != 0 {
		t.Errorf("stranger read another workspace's trace: %d, %d events", code, len(view.Events))
	}
	if code, _ := stranger.generalTrace(t, runID); code != http.StatusNotFound {
		t.Errorf("stranger read another workspace's summary: %d", code)
	}
}

func readsTransitionsFrom(runs *run.Service) func(context.Context, pgtype.UUID, pgtype.UUID) ([]trace.RunTransition, error) {
	return func(ctx context.Context, workspaceID, runID pgtype.UUID) ([]trace.RunTransition, error) {
		rows, err := readmodel.Reader{Pool: runs.Pool}.TraceTransitions(ctx, workspaceID, runID)
		if err != nil {
			return nil, err
		}
		out := make([]trace.RunTransition, len(rows))
		for i, row := range rows {
			out[i] = trace.RunTransition{ToStatus: row.ToStatus, Reason: row.Reason}
		}
		return out, nil
	}
}

func TestGeneralModeCountsAnEventWhosePayloadIsNotAnObjectWithoutFailing(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "trace-summary-shapeless")
	skillID := seedSkill(t, pool, owner.workspaceID, "trace-summary-shapeless-skill")
	runID := seedRun(t, pool, owner.workspaceID, skillID)
	if _, err := pool.Exec(context.Background(), `
		INSERT INTO trace_events
		(event_id, workspace_id, run_id, attempt, seq, occurred_at, event_type, source,
		 schema_version, masked, masked_fields, payload, late)
		VALUES (gen_random_uuid(), $1, $2, 1, 1, now(), 'tool_call', 'sandbox', '1.0', true, '[]', '["not","an","object"]', false),
		       (gen_random_uuid(), $1, $2, 1, 2, now(), 'tool_call', 'sandbox', '1.0', true, '[]', '{"tool_name":"bash","outcome":"succeeded","duration_ms":5}', false)`,
		owner.workspaceID, runID); err != nil {
		t.Fatal(err)
	}

	status, view := owner.generalTrace(t, runID)
	if status != http.StatusOK {
		t.Fatalf("GET trace: got %d, want the summary despite one shapeless payload", status)
	}
	if view.ToolCalls.Total != 2 || view.ToolCalls.Succeeded != 1 || view.ToolCalls.TotalMS != 5 {
		t.Errorf("tool call summary = %+v, want both calls counted and only the readable one's outcome and duration", view.ToolCalls)
	}
}

func TestTheGeneralSummarySaysWhenTheRuntimeCutTheFinalOutput(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "trace-cut-owner")
	for _, truncated := range []bool{false, true} {
		skillID := seedSkill(t, pool, owner.workspaceID, fmt.Sprintf("trace-cut-skill-%t", truncated))
		runID := seedRun(t, pool, owner.workspaceID, skillID)
		payload := fmt.Sprintf(`{"kind":"final","text":"the start of a long answer","truncated":%t}`, truncated)
		if code, report := a.ingest(t, runID, 1, event(runID, 1, 1, "agent_output", payload)); code != http.StatusAccepted || report.Stored != 1 {
			t.Fatalf("ingest: got %d %+v", code, report)
		}
		_, view := owner.generalTrace(t, runID)
		if view.FinalOutput != "the start of a long answer" || view.FinalOutputCut != truncated {
			t.Errorf("truncated=%t: final output %q, final_output_truncated %t", truncated, view.FinalOutput, view.FinalOutputCut)
		}
	}
}

func storedPayloads(t *testing.T, pool *pgxpool.Pool, runID string) map[int]string {
	t.Helper()
	rows, err := pool.Query(t.Context(), "SELECT seq::int, payload::text || masked_fields::text FROM trace_events WHERE run_id = $1", mustUUID(t, runID))
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := map[int]string{}
	for rows.Next() {
		var seq int
		var text string
		if err := rows.Scan(&seq, &text); err != nil {
			t.Fatal(err)
		}
		out[seq] = text
	}
	return out
}

func TestALeakedSecretIsReplacedInStoredEventsAndNothingElseIs(t *testing.T) {
	pool := isolatedAPIPool(t)
	a := newAPI(t, pool)
	owner := a.login(t, "trace-redact-owner")
	runID := seedRun(t, pool, owner.workspaceID, seedSkill(t, pool, owner.workspaceID, "trace-redact-skill"))
	const secret = `internal-pass"word<1234567890>`
	quoted, _ := json.Marshal(secret)
	leaked := event(runID, 1, 1, "tool_call", `{"tool_name":"bash","invocation_id":"c1","arguments":{"command":`+string(quoted)+`},"result_summary":"ok","outcome":"succeeded","duration_ms":1,"truncated":false}`)
	clean := event(runID, 1, 2, "tool_call", `{"tool_name":"bash","invocation_id":"c2","arguments":{"command":"ls"},"result_summary":"ok","outcome":"succeeded","duration_ms":1,"truncated":false}`)
	if code, report := a.ingest(t, runID, 1, leaked, clean); code != http.StatusAccepted || report.Stored != 2 {
		t.Fatalf("store two events: got %d %+v", code, report)
	}
	before := storedPayloads(t, pool, runID)
	if !strings.Contains(before[1], "1234567890") {
		t.Fatalf("the masker already caught the value, so there is nothing to redact: %s", before[1])
	}

	redacted, err := trace.RedactLeakedSecret(t.Context(), pool, secret)
	if err != nil || len(redacted) != 1 || redacted[0].RunID != runID || !slices.Equal(redacted[0].Fields, []string{"/arguments/command"}) {
		t.Fatalf("redacted %+v, err=%v; want the one event with its command masked", redacted, err)
	}
	after := storedPayloads(t, pool, runID)
	if strings.Contains(after[1], "1234567890") || !strings.Contains(after[1], trace.Placeholder) || !strings.Contains(after[1], `"c1"`) {
		t.Errorf("the leaked event now reads %s", after[1])
	}
	if after[2] != before[2] {
		t.Errorf("an unrelated event changed from %s to %s", before[2], after[2])
	}
	if n := auditActionCount(t, pool, "trace.redacted"); n != 1 {
		t.Errorf("%d audit events for one redaction, want 1", n)
	}
	if again, err := trace.RedactLeakedSecret(t.Context(), pool, secret); err != nil || len(again) != 0 {
		t.Errorf("a second pass redacted %d events (%v), want none", len(again), err)
	}
}

func TestAValueTooShortToBeOneSecretIsNotRedacted(t *testing.T) {
	pool := requireDB(t)
	if _, err := trace.RedactLeakedSecret(t.Context(), pool, strings.Repeat("x", 15)); !errors.Is(err, trace.ErrSecretTooShort) {
		t.Errorf("15 bytes: err=%v, want ErrSecretTooShort", err)
	}
	if _, err := trace.RedactLeakedSecret(t.Context(), pool, strings.Repeat("x", 16)); err != nil {
		t.Errorf("16 bytes: err=%v, want it accepted", err)
	}
}
