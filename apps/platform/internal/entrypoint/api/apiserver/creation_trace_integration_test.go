package apiserver_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/creation"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
)

type creationTraceModelResponse struct {
	creation.TraceModelCall
	CostCredits *int64 `json:"cost_credits"`
}
type creationTraceDetailResponse struct {
	creation.TraceDetails
	KnownCostCredits *int64                      `json:"known_cost_credits"`
	Model            *creationTraceModelResponse `json:"model,omitempty"`
}
type creationTraceEventResponse struct {
	creation.TraceEvent
	Details *creationTraceDetailResponse `json:"details,omitempty"`
}
type creationTraceResponse struct {
	creation.TracePage
	Events []creationTraceEventResponse `json:"events"`
}

func readCreationTrace(t *testing.T, c *client, id, query string, want int) (creationTraceResponse, string) {
	t.Helper()
	response, err := c.Get(c.base + "/creation-sessions/" + id + "/trace" + query)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	raw, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != want || response.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("trace = HTTP %d %s, want %d with no-store", response.StatusCode, raw, want)
	}
	var page creationTraceResponse
	if want == http.StatusOK {
		if err := json.Unmarshal(raw, &page); err != nil {
			t.Fatal(err)
		}
	}
	return page, string(raw)
}

func TestCreationTraceRecordsRealStepsWithoutContentAndReplaysWithoutDuplicates(t *testing.T) {
	a, service, calls := creationFixture(t)
	owner := a.login(t, "creation-trace-owner")
	const secret = "sk-TRACECANARYAAAAAAAAAAAAAAAAAAAA"
	v := creationPost(t, owner, "/creation-sessions", map[string]any{
		"id": creationID(t), "message": "請整理輸入資料。" + secret, "budget_credits": 500,
	}, http.StatusOK)
	v = creationStep(t, service, v)
	page, raw := readCreationTrace(t, owner, v.ID, "", http.StatusOK)
	assertCreationTraceRevision(t, page, v)
	assertSingleCreationTraceModel(t, page)
	if strings.Contains(raw, secret) || strings.Contains(raw, "usd") {
		t.Fatalf("creation trace contains private content: %s", raw)
	}
	replayed := creationStep(t, service, v)
	again, _ := readCreationTrace(t, owner, v.ID, "", http.StatusOK)
	if replayed.Revision != v.Revision || again.TotalEvents != page.TotalEvents || calls.Load() != 1 {
		t.Fatalf("replayed step changed history: %+v, calls=%d", again, calls.Load())
	}
	other := a.login(t, "creation-trace-stranger")
	_, foreign := readCreationTrace(t, other, v.ID, "", http.StatusNotFound)
	readCreationTrace(t, other, v.ID, "?workspace_id="+owner.workspaceID, http.StatusNotFound)
	_, absent := readCreationTrace(t, other, pgconv.UUIDString(creationID(t)), "", http.StatusNotFound)
	if foreign != absent {
		t.Fatal("trace distinguishes a foreign identifier from an absent one")
	}
}

func assertCreationTraceRevision(t *testing.T, page creationTraceResponse, v creation.View) {
	t.Helper()
	if page.SessionID != v.ID || page.Revision != v.Revision || page.State != v.State || page.TotalEvents != v.Revision || !page.HistoryComplete || page.DetailsMissing != 0 || page.HasMore {
		t.Fatalf("creation trace = %+v, own view=%+v", page, v)
	}
}

func assertSingleCreationTraceModel(t *testing.T, page creationTraceResponse) {
	t.Helper()
	var observations []creationTraceModelResponse
	for _, event := range page.Events {
		if event.Details == nil {
			t.Fatal("a new event lost its retained details")
		}
		if event.Details.Model != nil {
			observations = append(observations, *event.Details.Model)
		}
	}
	if len(observations) != 1 || observations[0].Outcome != "confirm_brief" || observations[0].DurationMS == nil || *observations[0].DurationMS < 0 || observations[0].CostCredits == nil || *observations[0].CostCredits != 13 {
		t.Fatalf("model observations = %+v", observations)
	}
}

func TestCreationTraceKeepsSharedSessionIdentifiersWorkspaceScoped(t *testing.T) {
	a, _, _ := creationFixture(t)
	left := a.login(t, "creation-trace-shared-left")
	right := a.login(t, "creation-trace-shared-right")
	id := creationID(t)
	first := creationPost(t, left, "/creation-sessions", map[string]any{
		"id": id, "message": "請整理左邊的資料。", "budget_credits": 500,
	}, http.StatusOK)
	second := creationPost(t, right, "/creation-sessions", map[string]any{
		"id": id, "message": "請整理右邊的資料。", "budget_credits": 500,
	}, http.StatusOK)
	first = creationAct(t, left, first, "cancel")
	for _, pair := range []struct {
		owner *client
		view  creation.View
	}{{left, first}, {right, second}} {
		page, _ := readCreationTrace(t, pair.owner, pair.view.ID, "", http.StatusOK)
		if page.State != pair.view.State || page.Revision != pair.view.Revision || page.TotalEvents != pair.view.Revision || len(page.Events) != int(pair.view.Revision) || !page.HistoryComplete {
			t.Fatalf("shared session identifier mixed private evidence: %+v, own view=%+v", page, pair.view)
		}
	}
}

type unknownTraceUsage struct{ creation.StepModel }

func (m unknownTraceUsage) CreationStep(ctx context.Context, req creation.StepRequest) (*creation.StepResult, error) {
	result, err := m.StepModel.CreationStep(ctx, req)
	if result != nil {
		result.Usage = nil
	}
	return result, err
}

func TestCreationTraceDoesNotTurnMissingModelUsageIntoZero(t *testing.T) {
	a, service, _ := creationFixture(t)
	service.LLM = unknownTraceUsage{StepModel: service.LLM}
	owner := a.login(t, "creation-trace-unknown")
	v := creationPost(t, owner, "/creation-sessions", map[string]any{
		"id": creationID(t), "message": "請整理輸入資料。", "budget_credits": 500,
	}, http.StatusOK)
	v = creationStep(t, service, v)
	page, _ := readCreationTrace(t, owner, v.ID, "", http.StatusOK)
	last := page.Events[len(page.Events)-1]
	if last.Details == nil || last.Details.Model == nil || !last.Details.UsageUnknown || last.Details.Model.CostCredits != nil {
		t.Fatalf("unknown usage became a known fee: %+v", last.Details)
	}
}

func TestCreationTracePaginatesLegacyEvidenceAndReportsRevisionGaps(t *testing.T) {
	a, _, _ := creationFixture(t)
	owner := a.login(t, "creation-trace-pages")
	v := creationPost(t, owner, "/creation-sessions", map[string]any{
		"id": creationID(t), "message": "請整理輸入資料。", "budget_credits": 500,
	}, http.StatusOK)
	seedLegacyCreationTrace(t, v.ID, owner.workspaceID)
	first, _ := readCreationTrace(t, owner, v.ID, "", http.StatusOK)
	last, _ := readCreationTrace(t, owner, v.ID, "?after=100", http.StatusOK)
	assertLegacyCreationTracePages(t, first, last)
	if _, err := testPool.Exec(t.Context(), "DELETE FROM creation_session_events WHERE session_id=$1 AND workspace_id=$2 AND revision=50", v.ID, owner.workspaceID); err != nil {
		t.Fatal(err)
	}
	gap, _ := readCreationTrace(t, owner, v.ID, "", http.StatusOK)
	if gap.HistoryComplete || gap.TotalEvents != 101 {
		t.Fatalf("a missing revision was called complete: %+v", gap)
	}
	for _, query := range []string{"?after=", "?after=-1", "?after=x", "?after=9007199254740992", "?after=9223372036854775808", "?after=1&after=2"} {
		readCreationTrace(t, owner, v.ID, query, http.StatusBadRequest)
	}
	end, _ := readCreationTrace(t, owner, v.ID, "?after=9007199254740991", http.StatusOK)
	if len(end.Events) != 0 || end.HasMore {
		t.Fatalf("maximum valid cursor = %+v", end)
	}
}

func seedLegacyCreationTrace(t *testing.T, id, workspace string) {
	t.Helper()
	if _, err := testPool.Exec(t.Context(), `
		INSERT INTO creation_session_events(session_id,workspace_id,revision,event_type,state)
		SELECT $1,$2,n,'legacy','queued' FROM generate_series(3,102) n`, id, workspace); err != nil {
		t.Fatal(err)
	}
	if _, err := testPool.Exec(t.Context(), "UPDATE creation_sessions SET revision=102 WHERE id=$1 AND workspace_id=$2", id, workspace); err != nil {
		t.Fatal(err)
	}
}

func assertLegacyCreationTracePages(t *testing.T, first, last creationTraceResponse) {
	t.Helper()
	if len(first.Events) != 100 || first.NextAfter != 100 || !first.HasMore || !first.HistoryComplete || first.TotalEvents != 102 || first.DetailsMissing != 100 || first.Events[2].Details != nil {
		t.Fatalf("first legacy page = %+v", first)
	}
	if len(last.Events) != 2 || last.Events[0].Revision != 101 || last.NextAfter != 102 || last.HasMore || last.Events[0].Details != nil {
		t.Fatalf("last legacy page = %+v", last)
	}
}

func TestCreationTraceRefusesUnreadableEvidenceAndExpiresWithItsSession(t *testing.T) {
	a, _, _ := creationFixture(t)
	owner := a.login(t, "creation-trace-unreadable")
	v := creationPost(t, owner, "/creation-sessions", map[string]any{
		"id": creationID(t), "message": "請整理輸入資料。", "budget_credits": 500,
	}, http.StatusOK)
	if _, err := testPool.Exec(t.Context(), `
		INSERT INTO creation_session_events(session_id,workspace_id,revision,event_type,state,trace_details)
		VALUES($1,$2,3,'broken','queued','{"schema_version":1,"steps":0,"tool_calls":0,"known_cost_usd":null,"usage_unknown":true,"message":"PRIVATE-TRACE-CANARY"}')`, v.ID, owner.workspaceID); err != nil {
		t.Fatal(err)
	}
	if _, err := testPool.Exec(t.Context(), "UPDATE creation_sessions SET revision=3 WHERE id=$1 AND workspace_id=$2", v.ID, owner.workspaceID); err != nil {
		t.Fatal(err)
	}
	_, raw := readCreationTrace(t, owner, v.ID, "", http.StatusInternalServerError)
	if strings.Contains(raw, "PRIVATE-TRACE-CANARY") || strings.Contains(raw, "events") {
		t.Fatalf("unreadable evidence was returned as content or empty success: %s", raw)
	}
	if _, err := testPool.Exec(t.Context(), "UPDATE creation_sessions SET expires_at=now()-interval '1 minute' WHERE id=$1 AND workspace_id=$2", v.ID, owner.workspaceID); err != nil {
		t.Fatal(err)
	}
	readCreationTrace(t, owner, v.ID, "", http.StatusNotFound)
	if _, err := testPool.Exec(t.Context(), "DELETE FROM creation_sessions WHERE id=$1 AND workspace_id=$2", v.ID, owner.workspaceID); err != nil {
		t.Fatal(err)
	}
	var remaining int
	if err := testPool.QueryRow(t.Context(), "SELECT count(*) FROM creation_session_events WHERE session_id=$1 AND workspace_id=$2", v.ID, owner.workspaceID).Scan(&remaining); err != nil || remaining != 0 {
		t.Fatalf("owner purge retained trace rows: %d, %v", remaining, err)
	}
}

func TestCreationTraceRequiresExposureSessionAndInvitation(t *testing.T) {
	a, _, _ := creationFixture(t)
	owner := a.login(t, "creation-trace-access")
	v := creationPost(t, owner, "/creation-sessions", map[string]any{
		"id": creationID(t), "message": "請整理輸入資料。", "budget_credits": 500,
	}, http.StatusOK)
	path := "/creation-sessions/" + v.ID + "/trace"
	response, err := http.Get(a.URL + path)
	if err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
	if response.StatusCode != http.StatusUnauthorized {
		t.Fatalf("anonymous creation trace = HTTP %d", response.StatusCode)
	}
	closed := newAPI(t, testPool)
	closedOwner := *owner
	closedOwner.base = closed.URL
	if code := closedOwner.status(t, http.MethodGet, path); code != http.StatusNotFound {
		t.Fatalf("unexposed creation trace = HTTP %d", code)
	}
	a.auth.Invited = map[string]bool{devAlias(t, "another-invited-person"): true}
	if code := owner.status(t, http.MethodGet, path); code != http.StatusForbidden {
		t.Fatalf("uninvited creation trace = HTTP %d", code)
	}
}

func TestCreationTraceWriteFailureRollsBackTheStateRevisionAndReceipt(t *testing.T) {
	a, _, _ := creationFixture(t)
	owner := a.login(t, "creation-trace-atomic")
	v := creationPost(t, owner, "/creation-sessions", map[string]any{
		"id": creationID(t), "message": "請整理輸入資料。", "budget_credits": 500,
	}, http.StatusOK)
	if _, err := testPool.Exec(t.Context(), `UPDATE creation_sessions
		SET snapshot=jsonb_set(snapshot,'{snapshot,spent_usd}','-0.01')
		WHERE id=$1 AND workspace_id=$2`, v.ID, owner.workspaceID); err != nil {
		t.Fatal(err)
	}
	state, revision, before := creationSessionRow(t, testPool, mustUUID(t, owner.workspaceID), mustUUID(t, v.ID))
	command := creationID(t)
	code, _ := creationPostStatus(t, owner, "/creation-sessions/"+v.ID+"/actions", map[string]any{
		"command_id": command, "kind": "cancel", "expected_revision": v.Revision,
	})
	if code != http.StatusServiceUnavailable {
		t.Fatalf("invalid retained trace evidence did not abort the write: HTTP %d", code)
	}
	afterState, afterRevision, after := creationSessionRow(t, testPool, mustUUID(t, owner.workspaceID), mustUUID(t, v.ID))
	if afterState != state || afterRevision != revision || string(after) != string(before) {
		t.Fatalf("state advanced despite a failed evidence write: %s/%d -> %s/%d", state, revision, afterState, afterRevision)
	}
	var events, receipts int64
	if err := testPool.QueryRow(t.Context(), "SELECT count(*) FROM creation_session_events WHERE session_id=$1 AND workspace_id=$2", v.ID, owner.workspaceID).Scan(&events); err != nil {
		t.Fatal(err)
	}
	if err := testPool.QueryRow(t.Context(), "SELECT count(*) FROM creation_receipts WHERE id=$1 AND session_id=$2 AND workspace_id=$3", command, v.ID, owner.workspaceID).Scan(&receipts); err != nil {
		t.Fatal(err)
	}
	if events != revision || receipts != 0 {
		t.Fatalf("failed write left evidence or receipt: events=%d revision=%d receipts=%d", events, revision, receipts)
	}
}

func TestCreationTraceStorageKeepsDetailsImmutableAndBounded(t *testing.T) {
	a, _, _ := creationFixture(t)
	owner := a.login(t, "creation-trace-storage")
	v := creationPost(t, owner, "/creation-sessions", map[string]any{
		"id": creationID(t), "message": "請整理輸入資料。", "budget_credits": 500,
	}, http.StatusOK)
	if _, err := testPool.Exec(t.Context(), "UPDATE creation_session_events SET trace_details=NULL WHERE session_id=$1 AND workspace_id=$2", v.ID, owner.workspaceID); err == nil {
		t.Fatal("new trace evidence could overwrite an immutable historical event")
	}
	for _, size := range []int{4096, 4097} {
		var accepted bool
		err := testPool.QueryRow(t.Context(), `WITH value AS (
			SELECT jsonb_build_object('padding', repeat('x', $3::integer - octet_length('{"padding": ""}'))) AS detail
		), inserted AS (
			INSERT INTO creation_session_events(session_id,workspace_id,revision,event_type,state,trace_details)
			SELECT $1,$2,$3,'size-boundary','queued',detail FROM value
			RETURNING true AS accepted
		) SELECT accepted FROM inserted`, v.ID, owner.workspaceID, size).Scan(&accepted)
		if (err == nil && accepted) != (size == 4096) {
			t.Fatalf("storage payload boundary %d: accepted=%v err=%v", size, accepted, err)
		}
	}
}

func TestCreationTraceLeavesLegacyMissingStateUnknown(t *testing.T) {
	a, _, _ := creationFixture(t)
	owner := a.login(t, "creation-trace-legacy-state")
	v := creationPost(t, owner, "/creation-sessions", map[string]any{
		"id": creationID(t), "message": "請整理輸入資料。", "budget_credits": 500,
	}, http.StatusOK)
	var definition string
	if err := testPool.QueryRow(t.Context(), "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='creation_session_events'::regclass AND conname='creation_session_events_state_check'").Scan(&definition); err != nil {
		t.Fatal(err)
	}
	if _, err := testPool.Exec(t.Context(), "ALTER TABLE creation_session_events DROP CONSTRAINT creation_session_events_state_check"); err != nil {
		t.Fatal(err)
	}
	if _, err := testPool.Exec(t.Context(), `INSERT INTO creation_session_events(session_id,workspace_id,revision,event_type,state) VALUES($1,$2,3,'legacy',NULL)`, v.ID, owner.workspaceID); err != nil {
		t.Fatal(err)
	}
	if _, err := testPool.Exec(t.Context(), "ALTER TABLE creation_session_events ADD CONSTRAINT creation_session_events_state_check "+definition); err != nil {
		t.Fatal(err)
	}
	if _, err := testPool.Exec(t.Context(), "UPDATE creation_sessions SET revision=3 WHERE id=$1 AND workspace_id=$2", v.ID, owner.workspaceID); err != nil {
		t.Fatal(err)
	}
	page, _ := readCreationTrace(t, owner, v.ID, "", http.StatusOK)
	if len(page.Events) != 3 || page.Events[2].State != nil || page.Events[2].Details != nil || page.DetailsMissing != 1 {
		t.Fatalf("missing historical state was invented or made the history unreadable: %+v", page)
	}
}
