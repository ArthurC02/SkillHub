package apiserver_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/creation"
	identity "github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/entrypoint/api/apiserver"
	"github.com/ArthurC02/skillhub/apps/platform/internal/entrypoint/worker"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/integration/llmclient"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
)

func creationLimits() creation.Limits {
	return creation.Limits{MaxCostUSD: 1, MaxCallCostUSD: .1, MaxSteps: 8, MaxToolCalls: 3, CallTimeout: 2 * time.Second, SessionTimeout: time.Minute, Retention: time.Hour, MaxOutputTokens: 1000}
}
func creationFixture(t *testing.T) (*api, *creation.Service, *atomic.Int32) {
	t.Helper()
	return creationFixtureWithLimits(t, creationLimits())
}
func creationFixtureWithLimits(t *testing.T, limits creation.Limits) (*api, *creation.Service, *atomic.Int32) {
	t.Helper()
	return creationFixtureOnPool(t, requireDB(t), limits)
}
func creationFixtureOnPool(t *testing.T, pool *pgxpool.Pool, limits creation.Limits) (*api, *creation.Service, *atomic.Int32) {
	t.Helper()
	count := &atomic.Int32{}
	model := httptest.NewServer(creationModelStub(t, count))
	t.Cleanup(model.Close)
	set, err := worker.BuildWorkers(pool, worker.Deps{CreationLimits: limits, LLM: &llmclient.Client{BaseURL: model.URL, Token: "test-service"}})
	if err != nil {
		t.Fatal(err)
	}
	set.Creation.IssueKey = func(context.Context, string, string, float64, time.Duration) (string, error) {
		return "test-attempt-key", nil
	}
	set.Creation.RevokeKey = func(context.Context, string) error { return nil }
	transient := httptest.NewServer(set.Creation.TransientHandler("test-worker"))
	t.Cleanup(transient.Close)
	packages := packageStore{}
	app, err := apiserver.NewApp(apiserver.Config{Pool: pool, Store: packages, OAuth: &identity.GitHubOAuth{}, DevLogin: true, GenerateExposed: true, CreationExposed: true, CreationLimits: limits, CreationTransient: creation.TransientClientWithHTTP(transient.URL, "test-worker", 5*time.Second, nil)})
	if err != nil {
		t.Fatal(err)
	}
	set.Creation.ResolveReference = app.CreationSvc.ResolveReference
	handler := app.Handler()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)

	return &api{
		Server: server, auth: app.Auth, app: app, packages: packages, handler: handler,
		creditPool: pool, startingCredits: 100_000,
	}, set.Creation, count
}

func creationModelStub(t *testing.T, count *atomic.Int32) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/creation/step" || r.Header.Get("X-Creation-Gateway-Key") != "test-attempt-key" || r.Header.Get("Authorization") != "Bearer test-service" {
			t.Error("wrong provider boundary")
		}
		count.Add(1)
		var in llmclient.CreationStepRequest
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			t.Error(err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(creationModelAnswer(in))
	}
}

func creationModelAnswer(in llmclient.CreationStepRequest) llmclient.CreationStepResponse {
	cost := .01
	out := llmclient.CreationStepResponse{Outcome: "confirm_brief", Message: "請確認任務與成功條件。", Brief: "整理輸入資料，依指定格式輸出摘要。", DiagramUnderstanding: in.DiagramUnderstanding, Model: "fixture-model", PromptVersion: "creation-test/v1", Usage: &llmclient.GatewayUsage{CostUSD: &cost, CostSource: llmclient.CostSourceGateway}}
	if in.Diagram != nil {
		out.Outcome = "confirm_diagram_description"
		out.DiagramDescription = "先整理輸入，再輸出摘要。"
		out.Brief = ""
	}
	if in.DiagramDescriptionConfirmed && in.DiagramInterpretation == nil {
		out.Outcome = "confirm_diagram_interpretation"
		out.DiagramInterpretation = &llmclient.DiagramDecomposition{Nodes: []string{"整理輸入", "輸出摘要"}, Uncertainties: []string{"摘要要幾句？", "輸入缺欄位時怎麼辦？"}}
		out.Brief = ""
	}
	if in.BriefConfirmed {
		out.Outcome = "draft"
		out.Message = "草稿已準備好。"
		out.Brief = in.Brief
		out.Draft = creationFixtureDraft(in.Messages)
		out.SourceAssessment = &llmclient.CreationSourceAssessment{Rules: []llmclient.CreationSourceRule{}}
	}

	out.AcceptanceCriteria = in.AcceptanceCriteria
	out.SampleInput = in.SampleInput
	if out.Outcome == "confirm_brief" && len(out.AcceptanceCriteria) == 0 {
		out.AcceptanceCriteria = []string{"輸出摘要含所有輸入重點"}
		out.SampleInput = "會議紀錄：一、預算案通過。二、下週三交付報告。"
	}
	if out.Outcome == "confirm_brief" {
		out.ChallengeCases = creationFixtureEvaluationCases()
	}
	return out
}

func creationFixtureEvaluationCases() []llmclient.CreationChallengeCase {
	return []llmclient.CreationChallengeCase{
		{Name: "缺少原文", Prompt: "請整理摘要。", Criteria: []string{"詢問要整理的原文。"}, ExpectedInteraction: "question"},
		{Name: "完整原文", Prompt: "請整理摘要：會議決定明天出貨。", Criteria: []string{"直接列出明天出貨的決議。"}, ExpectedInteraction: "direct_answer"},
	}
}

func creationFixtureDraft(messages []llmclient.CreationMessage) *llmclient.GeneratedSkill {
	draft := &llmclient.GeneratedSkill{Name: "creation-summary", Description: "Summarize user input in the requested format.", Body: "# Task\nRead the user input and summarize the important points.\nAsk for the desired output format when missing.\n", Files: []llmclient.GeneratedFile{}}
	for _, m := range messages {

		if m.Role == "user" && strings.Contains(m.Content, "路徑穿越") {
			draft.Files = []llmclient.GeneratedFile{{Path: "../escape.txt", Content: "x"}}
		}

		if m.Role == "tool" && strings.Contains(m.Content, "請只改名稱") {
			draft.Name = "creation-summary-renamed"
		}
	}
	return draft
}
func creationID(t *testing.T) pgtype.UUID {
	t.Helper()
	var id pgtype.UUID
	if err := testPool.QueryRow(context.Background(), "SELECT gen_random_uuid()").Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}
func creationPost(t *testing.T, c *client, path string, body any, want int) creation.View {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	res, err := c.Post(c.base+path, "application/json", strings.NewReader(string(raw)))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != want {
		var v any
		_ = json.NewDecoder(res.Body).Decode(&v)
		t.Fatalf("POST %s: %d want %d: %v", path, res.StatusCode, want, v)
	}
	var out creation.View
	if want == 200 {
		if err := json.NewDecoder(res.Body).Decode(&out); err != nil {
			t.Fatal(err)
		}
	}
	return out
}

func creationPostStatus(t *testing.T, c *client, path string, body any) (int, string) {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	res, err := c.Post(c.base+path, "application/json", strings.NewReader(string(raw)))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	out, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	return res.StatusCode, string(out)
}
func creationAct(t *testing.T, c *client, v creation.View, kind string) creation.View {
	t.Helper()
	return creationPost(t, c, "/creation-sessions/"+v.ID+"/actions", map[string]any{"command_id": creationID(t), "expected_revision": v.Revision, "kind": kind, "content_hash": func() string {
		if v.Snapshot.Draft == nil {
			return ""
		}
		return v.Snapshot.Draft.ContentHash
	}()}, 200)
}
func creationStep(t *testing.T, s *creation.Service, v creation.View) creation.View {
	t.Helper()
	var raw []byte
	if err := testPool.QueryRow(context.Background(), "SELECT args FROM river_job WHERE kind='creation_step' AND args->>'session_id'=$1 ORDER BY id DESC LIMIT 1", v.ID).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	var a creation.JobArgs
	if err := json.Unmarshal(raw, &a); err != nil {
		t.Fatal(err)
	}
	if err := s.Step(context.Background(), a, nil); err != nil {
		t.Fatal(err)
	}
	out, err := s.Get(context.Background(), identity.Workspace{ID: a.WorkspaceID}, a.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	return out
}
func TestCreationJourneyPreservesConfirmedCandidateAndWorkspace(t *testing.T) {
	a, s, calls := creationFixture(t)
	alice := a.login(t, "creation-alice")
	bob := a.login(t, "creation-bob")
	id := creationID(t)
	input := map[string]any{"id": id, "message": "請建立資料摘要 Skill。", "budget_credits": 650}
	v := creationPost(t, alice, "/creation-sessions", input, 200)
	replay := creationPost(t, alice, "/creation-sessions", input, 200)
	if replay.Revision != v.Revision {
		t.Fatal("create replay advanced")
	}
	if bob.status(t, "GET", "/creation-sessions/"+v.ID) != 404 {
		t.Fatal("cross-workspace session leaked")
	}
	v = creationStep(t, s, v)
	if v.State != "waiting_confirmation" || v.Snapshot.PendingAction != "confirm_brief" {
		t.Fatalf("missing brief: %+v", v)
	}
	v = creationAct(t, alice, v, "confirm_brief")
	v = creationStep(t, s, v)
	if v.State != "draft_ready" || v.Snapshot.Draft == nil || v.Snapshot.Draft.Blocked {
		t.Fatalf("no validated draft: %+v", v)
	}
	draftHash := v.Snapshot.Draft.ContentHash
	v = creationAct(t, alice, v, "materialize")
	if v.Snapshot.Candidate == nil {
		t.Fatal("candidate not committed")
	}
	candidate := *v.Snapshot.Candidate
	v = creationAct(t, alice, v, "finalize")
	if v.State != "saved" || !reflect.DeepEqual(*v.Snapshot.Candidate, candidate) || v.Snapshot.Draft.ContentHash != draftHash || calls.Load() != 2 {
		t.Fatalf("finalize regenerated candidate: %+v calls=%d", v, calls.Load())
	}
	creationPost(t, alice, "/creation-sessions/"+v.ID+"/actions", map[string]any{"command_id": creationID(t), "expected_revision": v.Revision, "kind": "confirm_brief"}, 422)
	var versions int
	if err := testPool.QueryRow(context.Background(), "SELECT count(*) FROM skill_versions WHERE skill_id=$1", candidate.SkillID).Scan(&versions); err != nil {
		t.Fatal(err)
	}
	if versions != 1 {
		t.Fatalf("finalization created %d versions", versions)
	}
}
func TestTheSessionListStopsAtTheFiftyMostRecentlyUpdated(t *testing.T) {
	a, s, _ := creationFixture(t)
	alice := a.login(t, "creation-list-alice")
	newest := creationPost(t, alice, "/creation-sessions", map[string]any{"id": creationID(t), "message": "請建立資料摘要 Skill。", "budget_credits": 650}, 200)
	ctx := context.Background()
	if _, err := testPool.Exec(ctx, `INSERT INTO creation_sessions (id, workspace_id, state, revision, snapshot, created_at, updated_at, expires_at)
		SELECT gen_random_uuid(), workspace_id, state, revision, snapshot, created_at, updated_at - n * interval '1 second', expires_at
		FROM creation_sessions, generate_series(1, 50) AS n WHERE id = $1`, mustUUID(t, newest.ID)); err != nil {
		t.Fatal(err)
	}
	views, err := s.List(ctx, identity.Workspace{ID: mustUUID(t, alice.workspaceID)})
	if err != nil {
		t.Fatal(err)
	}
	if len(views) != 50 || views[0].ID != newest.ID {
		t.Fatalf("listed %d sessions starting with %v, want the 50 most recently updated starting with %s", len(views), views, newest.ID)
	}
}

func TestCreationSessionsCanBeFoundFromTheirCandidateVersion(t *testing.T) {
	a, _, _ := creationFixture(t)
	alice := a.login(t, "creation-version-alice")
	bob := a.login(t, "creation-version-bob")
	session := creationPost(t, alice, "/creation-sessions", map[string]any{
		"id": creationID(t), "message": "建立一個摘要 Skill", "budget_credits": 650,
	}, 200)
	versionID := pgconv.UUIDString(creationID(t))
	if _, err := testPool.Exec(context.Background(), `UPDATE creation_sessions
		SET snapshot = jsonb_set(snapshot, '{snapshot,candidate}', jsonb_build_object(
			'skill_id', gen_random_uuid()::text, 'version_id', $2::text))
		WHERE id = $1`, mustUUID(t, session.ID), versionID); err != nil {
		t.Fatal(err)
	}

	read := func(t *testing.T, c *client, version string) ([]creation.View, int) {
		t.Helper()
		var out []creation.View
		status := getJSON(t, c.Client, c.base+"/creation-sessions?version_id="+version, &out)
		return out, status
	}

	matches, status := read(t, alice, versionID)
	if status != http.StatusOK || len(matches) != 1 || matches[0].ID != session.ID {
		t.Fatalf("owner lookup = status %d sessions %+v, want the matching session", status, matches)
	}
	foreign, status := read(t, bob, versionID)
	if status != http.StatusOK || len(foreign) != 0 {
		t.Fatalf("foreign lookup = status %d sessions %+v, want a scoped empty list", status, foreign)
	}
	missing, status := read(t, alice, pgconv.UUIDString(creationID(t)))
	if status != http.StatusOK || len(missing) != 0 {
		t.Fatalf("unknown version lookup = status %d sessions %+v, want an empty list", status, missing)
	}

	if _, err := testPool.Exec(context.Background(), "UPDATE creation_sessions SET expires_at = now() - interval '1 second' WHERE id = $1", mustUUID(t, session.ID)); err != nil {
		t.Fatal(err)
	}
	expired, status := read(t, alice, versionID)
	if status != http.StatusOK || len(expired) != 0 {
		t.Fatalf("expired lookup = status %d sessions %+v, want an empty list", status, expired)
	}
	if _, status := read(t, alice, "not-a-uuid"); status != http.StatusBadRequest {
		t.Fatalf("invalid version lookup answered %d, want 400", status)
	}
}
func TestCreationDiagramUsesTransientWorkerAndStoresNoImage(t *testing.T) {
	a, _, calls := creationFixture(t)
	c := a.login(t, "creation-diagram")
	v := creationPost(t, c, "/creation-sessions", map[string]any{"id": creationID(t), "message": "", "budget_credits": 650}, 200)
	const image = "cHJpdmF0ZS1mbG93Y2hhcnQtYnl0ZXMtY3JlYXRpb24="
	v = creationPost(t, c, "/creation-sessions/"+v.ID+"/actions", map[string]any{"command_id": creationID(t), "expected_revision": v.Revision, "kind": "diagram", "diagram": map[string]string{"media_type": "image/png", "data": image}}, 200)
	if v.State != "waiting_confirmation" || v.Snapshot.PendingAction != "confirm_diagram" || v.Snapshot.DiagramDescription == "" || calls.Load() != 1 {
		t.Fatalf("diagram not processed: %+v", v)
	}
	var found bool
	err := testPool.QueryRow(context.Background(), `SELECT EXISTS(
 SELECT 1 FROM creation_sessions WHERE id=$1 AND snapshot::text LIKE '%'||$2||'%'
 UNION ALL SELECT 1 FROM creation_receipts WHERE session_id=$1 AND (result::text||usage::text) LIKE '%'||$2||'%'
 UNION ALL SELECT 1 FROM river_job WHERE args->>'session_id'=$1::text AND args::text LIKE '%'||$2||'%')`, v.ID, image).Scan(&found)
	if err != nil {
		t.Fatal(err)
	}
	if found {
		t.Fatal("original diagram persisted")
	}
}
func TestTheMeasureHarnessBuildsAHoldoutCaseThroughTheAPI(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	c := a.login(t, "holdout-case-author")
	skillID := seedSkill(t, pool, c.workspaceID, "holdout-case-skill")
	hc := holdoutCase{Name: "499 元", Prompt: "訂單金額 499 元，請回覆客戶運費。", Criteria: []string{"運費為 80 元。", "只有一句。"}}

	id, err := createHoldoutCase(t, c, skillID, hc)
	if err != nil {
		t.Fatal(err)
	}
	var prompt string
	var criteria []trialCriterion
	var raw []byte
	if err := pool.QueryRow(context.Background(), `SELECT user_prompt, acceptance_criteria FROM test_cases WHERE id = $1`, mustUUID(t, id)).Scan(&prompt, &raw); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &criteria); err != nil {
		t.Fatal(err)
	}
	if prompt != hc.Prompt || len(criteria) != 2 || criteria[0].Text != hc.Criteria[0] || criteria[1].Text != hc.Criteria[1] {
		t.Fatalf("stored prompt %q criteria %+v, want %q and %q", prompt, criteria, hc.Prompt, hc.Criteria)
	}

	if _, err := createHoldoutCase(t, c, "00000000-0000-0000-0000-000000000000", hc); err == nil {
		t.Fatal("a holdout case on a skill outside the workspace was created")
	}
}

func TestTheMeasureHarnessAnswersEveryDiagramUncertaintyThroughTheAPI(t *testing.T) {
	a, s, _ := creationFixture(t)
	c := a.login(t, "creation-diagram-answers")
	v := creationPost(t, c, "/creation-sessions", map[string]any{"id": creationID(t), "message": "", "budget_credits": 650}, 200)
	v = creationPost(t, c, "/creation-sessions/"+v.ID+"/actions", map[string]any{"command_id": creationID(t), "expected_revision": v.Revision, "kind": "diagram", "diagram": map[string]string{"media_type": "image/png", "data": "ZmxvdzE="}}, 200)
	v = creationAct(t, c, v, string(creation.PendingDiagramDescription))
	v = creationStep(t, s, v)
	if v.Snapshot.PendingAction != creation.PendingDiagramAnswers {
		t.Fatalf("pending %q after the decomposition, want %q", v.Snapshot.PendingAction, creation.PendingDiagramAnswers)
	}

	nodes := []string{"整理輸入", "輸出摘要"}
	var row sessionRow
	v, refused := answerDiagramUncertainties(t, c, v, nodes, &row)
	if refused != "" {
		t.Fatal(refused)
	}

	if v.Snapshot.PendingAction != creation.PendingDiagramInterpretation || row.Clarifications != 2 {
		t.Fatalf("pending %q after %d answers, want %q after 2", v.Snapshot.PendingAction, row.Clarifications, creation.PendingDiagramInterpretation)
	}
	for _, u := range v.Snapshot.DiagramInterpretation.Uncertainties {
		if u.Answer != diagramAnswer(nodes) {
			t.Fatalf("uncertainty %q answered %q", u.Question, u.Answer)
		}
	}
}
func TestEachCreationEventRecordsTheStateTheSessionMovedTo(t *testing.T) {
	a, _, _ := creationFixture(t)
	c := a.login(t, "creation-event-state")
	started := creationPost(t, c, "/creation-sessions", map[string]any{"id": creationID(t), "message": "", "budget_credits": 650}, 200)
	queued := creationPost(t, c, "/creation-sessions/"+started.ID+"/actions",
		map[string]any{"command_id": creationID(t), "expected_revision": started.Revision, "kind": "message", "message": "建立摘要"}, 200)
	if started.State != "waiting_input" || queued.State != "queued" {
		t.Fatalf("states %q then %q, want waiting_input then queued", started.State, queued.State)
	}
	rows, err := testPool.Query(context.Background(), "SELECT event_type, state FROM creation_session_events WHERE session_id=$1 ORDER BY revision", started.ID)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for rows.Next() {
		var event, state string
		if err := rows.Scan(&event, &state); err != nil {
			t.Fatal(err)
		}
		got = append(got, event+"->"+state)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if want := []string{"created->waiting_input", "message->queued"}; strings.Join(got, ",") != strings.Join(want, ",") {
		t.Errorf("events %v, want %v", got, want)
	}
}

func TestCreationCommandReplayCASAndQueuedCancellation(t *testing.T) {
	a, s, calls := creationFixture(t)
	c := a.login(t, "creation-cas")
	v := creationPost(t, c, "/creation-sessions", map[string]any{"id": creationID(t), "message": "", "budget_credits": 650}, 200)
	command := map[string]any{"command_id": creationID(t), "expected_revision": v.Revision, "kind": "message", "message": "建立摘要"}
	queued := creationPost(t, c, "/creation-sessions/"+v.ID+"/actions", command, 200)
	replay := creationPost(t, c, "/creation-sessions/"+v.ID+"/actions", command, 200)
	if replay.Revision != queued.Revision {
		t.Fatal("replay advanced")
	}
	command["message"] = "changed"
	creationPost(t, c, "/creation-sessions/"+v.ID+"/actions", command, 409)
	creationPost(t, c, "/creation-sessions/"+v.ID+"/actions", map[string]any{"command_id": creationID(t), "expected_revision": v.Revision, "kind": "cancel"}, 409)
	stopped := creationAct(t, c, queued, "cancel")
	stopped = creationStep(t, s, stopped)
	if stopped.State != "cancelled" || calls.Load() != 0 {
		t.Fatal("cancelled queue called model")
	}
	var pending int
	if err := testPool.QueryRow(context.Background(), "SELECT count(*) FROM creation_receipts WHERE session_id=$1 AND status='queued'", v.ID).Scan(&pending); err != nil {
		t.Fatal(err)
	}
	if pending != 0 {
		t.Fatal("cancel left queued receipt")
	}
}
func TestCreationExposureAndAnonymousAuth(t *testing.T) {
	a, _, _ := creationFixture(t)
	for _, path := range []string{"/creation-sessions", "/creation-sessions/" + pgconv.UUIDString(creationID(t))} {
		res, err := http.Get(a.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusUnauthorized {
			t.Fatalf("%s anonymous = %d", path, res.StatusCode)
		}
	}
	hidden := newAPI(t, requireDB(t))
	res, err := http.Get(hidden.URL + "/creation-sessions")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusNotFound {
		t.Fatal("disabled creation exposed")
	}
}

type creationStepFunc func(context.Context, creation.StepRequest) (*creation.StepResult, error)

func (f creationStepFunc) CreationStep(ctx context.Context, r creation.StepRequest) (*creation.StepResult, error) {
	return f(ctx, r)
}
func creationJob(t *testing.T, id string) creation.JobArgs {
	t.Helper()
	return creationJobFromPool(t, testPool, id)
}
func creationJobFromPool(t *testing.T, pool *pgxpool.Pool, id string) creation.JobArgs {
	t.Helper()
	var raw []byte
	if err := pool.QueryRow(context.Background(), "SELECT args FROM river_job WHERE kind='creation_step' AND args->>'session_id'=$1 ORDER BY id DESC LIMIT 1", id).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	var a creation.JobArgs
	if err := json.Unmarshal(raw, &a); err != nil {
		t.Fatal(err)
	}
	return a
}
func TestCreationCancellationSettlesUnknownCostWithoutDraft(t *testing.T) {
	a, s, _ := creationFixture(t)
	c := a.login(t, "creation-running-cancel")
	started := make(chan struct{})
	s.LLM = creationStepFunc(func(ctx context.Context, _ creation.StepRequest) (*creation.StepResult, error) {
		close(started)
		<-ctx.Done()
		return nil, ctx.Err()
	})
	v := creationPost(t, c, "/creation-sessions", map[string]any{"id": creationID(t), "message": "開始創作", "budget_credits": 650}, 200)
	job := creationJob(t, v.ID)
	done := make(chan error, 1)
	go func() { done <- s.Step(context.Background(), job, nil) }()
	<-started
	ws := identity.Workspace{ID: job.WorkspaceID}
	working, err := s.Get(context.Background(), ws, job.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	creationAct(t, c, working, "cancel")
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	final, err := s.Get(context.Background(), ws, job.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	if final.State != "cancelled" || !final.Snapshot.UsageUnknown || final.Snapshot.ReservedUSD != .1 || final.Snapshot.Draft != nil {
		t.Fatalf("late response changed cancellation or freed unknown spend: %+v", final)
	}
}
func TestCreationPurgeFencesLateModelResult(t *testing.T) {
	a, s, _ := creationFixture(t)
	c := a.login(t, "creation-purge-late")
	started := make(chan struct{})
	s.LLM = creationStepFunc(func(ctx context.Context, _ creation.StepRequest) (*creation.StepResult, error) {
		close(started)
		<-ctx.Done()
		return nil, ctx.Err()
	})
	v := creationPost(t, c, "/creation-sessions", map[string]any{"id": creationID(t), "message": "開始創作", "budget_credits": 650}, 200)
	job := creationJob(t, v.ID)
	done := make(chan error, 1)
	go func() { done <- s.Step(context.Background(), job, nil) }()
	<-started
	tx, err := testPool.Begin(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if err = creation.PurgeWorkspace(context.Background(), tx, job.WorkspaceID); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err = <-done; err != nil {
		t.Fatal(err)
	}
	if _, err = s.Get(context.Background(), identity.Workspace{ID: job.WorkspaceID}, job.SessionID); !errors.Is(err, creation.ErrNotFound) {
		t.Fatalf("purged session returned: %v", err)
	}
	var rows int
	if err = testPool.QueryRow(context.Background(), "SELECT count(*) FROM creation_receipts WHERE session_id=$1", v.ID).Scan(&rows); err != nil {
		t.Fatal(err)
	}
	if rows != 0 {
		t.Fatal("late completion resurrected receipts")
	}
}
func TestCreationFixedReferencesAreReauthorizedBeforeEachCall(t *testing.T) {
	a, s, calls := creationFixture(t)
	owner := a.login(t, "creation-reference-owner")
	other := a.login(t, "creation-reference-other")
	v := creationPost(t, owner, "/creation-sessions", map[string]any{"id": creationID(t), "message": "建立參考範本", "budget_credits": 650}, 200)
	v = creationStep(t, s, v)
	v = creationAct(t, owner, v, "confirm_brief")
	v = creationStep(t, s, v)
	v = creationAct(t, owner, v, "finalize")
	candidate := v.Snapshot.Candidate
	newSession := func(c *client) creation.View {
		return creationPost(t, c, "/creation-sessions", map[string]any{"id": creationID(t), "message": "", "budget_credits": 650}, 200)
	}
	private := newSession(other)
	creationPost(t, other, "/creation-sessions/"+private.ID+"/actions", map[string]any{"command_id": creationID(t), "expected_revision": private.Revision, "kind": "select_references", "reference_skill_ids": []string{candidate.SkillID}}, 404)
	own := newSession(owner)
	own = creationPost(t, owner, "/creation-sessions/"+own.ID+"/actions", map[string]any{"command_id": creationID(t), "expected_revision": own.Revision, "kind": "select_references", "reference_skill_ids": []string{candidate.SkillID}}, 200)
	if own.Snapshot.References[0].VersionID != candidate.VersionID {
		t.Fatal("reference version not fixed")
	}
	own = creationAct(t, owner, own, "confirm_references")
	if _, err := testPool.Exec(context.Background(), "UPDATE skills SET access_restriction='test hold' WHERE id=$1", candidate.SkillID); err != nil {
		t.Fatal(err)
	}
	own = creationStep(t, s, own)
	if own.State != "waiting_confirmation" || own.Snapshot.References[0].Available || calls.Load() != 2 || own.Snapshot.ReservedUSD != 0 {
		t.Fatalf("unavailable private reference reached model: %+v calls=%d", own, calls.Load())
	}
}

func TestCreationBudgetExhaustionDoesNotEnqueueAnotherCall(t *testing.T) {
	a, s, calls := creationFixture(t)
	c := a.login(t, "creation-budget")
	v := creationPost(t, c, "/creation-sessions", map[string]any{"id": creationID(t), "message": "開始創作", "budget_credits": 130}, 200)
	v = creationStep(t, s, v)
	creationPost(t, c, "/creation-sessions/"+v.ID+"/actions", map[string]any{"command_id": creationID(t), "expected_revision": v.Revision, "kind": "confirm_brief"}, 422)
	var jobs int
	if err := testPool.QueryRow(context.Background(), "SELECT count(*) FROM river_job WHERE kind='creation_step' AND args->>'session_id'=$1", v.ID).Scan(&jobs); err != nil {
		t.Fatal(err)
	}
	if jobs != 1 || calls.Load() != 1 || v.Snapshot.SpentUSD == nil || *v.Snapshot.SpentUSD != .01 {
		t.Fatalf("budget boundary failed: jobs=%d calls=%d snapshot=%+v", jobs, calls.Load(), v.Snapshot)
	}
}

func TestCreationRestartRecoversUnknownAttemptWithoutReplay(t *testing.T) {
	pool := isolatedAPIPool(t)
	a, s, calls := creationFixtureOnPool(t, pool, creationLimits())
	c := a.login(t, "creation-restart")
	v := creationPost(t, c, "/creation-sessions", map[string]any{"id": creationID(t), "message": "開始創作", "budget_credits": 650}, 200)
	job := creationJobFromPool(t, pool, v.ID)
	ctx := context.Background()

	if _, err := pool.Exec(ctx, `UPDATE creation_sessions SET state='working', updated_at=now()-interval '5 minutes',
	 snapshot=jsonb_set(jsonb_set(snapshot, '{snapshot,reserved_usd}', '0.1'), '{active_deadline}', to_jsonb(now()-interval '5 minutes')) WHERE id=$1`, job.SessionID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, "UPDATE creation_receipts SET status='running' WHERE id=$1", job.ReceiptID); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := s.Recover(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.Step(ctx, job, nil); err != nil {
		t.Fatal(err)
	}
	final, err := s.Get(ctx, identity.Workspace{ID: job.WorkspaceID}, job.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	var status string
	if err := pool.QueryRow(ctx, "SELECT status FROM creation_receipts WHERE id=$1", job.ReceiptID).Scan(&status); err != nil {
		t.Fatal(err)
	}
	if final.State != "failed" || !final.Snapshot.UsageUnknown || final.Snapshot.ReservedUSD != .1 || status != "unknown" || calls.Load() != 0 {
		t.Fatalf("restart replayed or forgot spend: %+v receipt=%s calls=%d", final, status, calls.Load())
	}
}

func TestAnInterruptedAttemptWithAnUnreadDiagramAsksForItAgain(t *testing.T) {
	pool := isolatedAPIPool(t)
	a, s, _ := creationFixtureOnPool(t, pool, creationLimits())
	c := a.login(t, "creation-interrupted-diagram")
	v := creationPost(t, c, "/creation-sessions", map[string]any{"id": creationID(t), "message": "開始創作", "budget_credits": 650}, 200)
	job := creationJobFromPool(t, pool, v.ID)
	ctx := context.Background()

	if _, err := pool.Exec(ctx, `UPDATE creation_sessions SET state='working', updated_at=now()-interval '5 minutes',
	 snapshot=jsonb_set(jsonb_set(snapshot, '{snapshot,diagram_fingerprint}', '"fp"'), '{active_deadline}', to_jsonb(now()-interval '5 minutes')) WHERE id=$1`, job.SessionID); err != nil {
		t.Fatal(err)
	}
	if err := s.Recover(ctx); err != nil {
		t.Fatal(err)
	}
	final, err := s.Get(ctx, identity.Workspace{ID: job.WorkspaceID}, job.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	if final.State != "needs_reupload" {
		t.Fatalf("state = %q, want needs_reupload", final.State)
	}
}

func TestCreationSecondSessionWithACollidingNameIsRefusedActionably(t *testing.T) {
	a, s, _ := creationFixture(t)
	c := a.login(t, "creation-collision")
	toDraftReady := func() creation.View {
		v := creationPost(t, c, "/creation-sessions", map[string]any{"id": creationID(t), "message": "請建立資料摘要 Skill。", "budget_credits": 650}, 200)
		v = creationStep(t, s, v)
		v = creationAct(t, c, v, "confirm_brief")
		return creationStep(t, s, v)
	}
	first := toDraftReady()
	first = creationAct(t, c, first, "materialize")
	if first.Snapshot.Candidate == nil {
		t.Fatalf("first materialize did not create a candidate: %+v", first)
	}
	before := countRow(t, testPool, "SELECT count(*) FROM skills WHERE workspace_id=$1", mustUUID(t, c.workspaceID))

	second := toDraftReady()
	status, body := creationPostStatus(t, c, "/creation-sessions/"+second.ID+"/actions", map[string]any{
		"command_id": creationID(t), "expected_revision": second.Revision, "kind": "materialize",
		"content_hash": second.Snapshot.Draft.ContentHash,
	})
	if status != 422 || !strings.Contains(body, "同名") {
		t.Fatalf("second materialize: got %d %s", status, body)
	}
	after := countRow(t, testPool, "SELECT count(*) FROM skills WHERE workspace_id=$1", mustUUID(t, c.workspaceID))
	if after != before {
		t.Fatalf("collision materialize grew skills: before=%d after=%d", before, after)
	}
}

func TestCreationBudgetOutOfBandNamesTheBand(t *testing.T) {
	a, _, _ := creationFixture(t)
	c := a.login(t, "creation-budget-band")
	status, body := creationPostStatus(t, c, "/creation-sessions", map[string]any{"id": creationID(t), "message": "x", "budget_credits": 65})
	if status != 422 || !strings.Contains(body, "130 點") || !strings.Contains(body, "1300 點") {
		t.Fatalf("out-of-band budget: got %d %s", status, body)
	}
}

func TestCreationBudgetAtTheUpperCeilingIsAcceptedOneOverIsNot(t *testing.T) {
	a, _, _ := creationFixture(t)
	c := a.login(t, "creation-budget-ceiling")
	creationPost(t, c, "/creation-sessions", map[string]any{"id": creationID(t), "message": "x", "budget_credits": 1300}, 200)

	over := a.login(t, "creation-budget-over-ceiling")
	status, body := creationPostStatus(t, over, "/creation-sessions", map[string]any{"id": creationID(t), "message": "x", "budget_credits": 1301})
	if status != 422 || !strings.Contains(body, "1300 點") {
		t.Fatalf("one credit over the ceiling: got %d %s", status, body)
	}
}

func TestCreationLimitsEndpoint(t *testing.T) {
	a, _, _ := creationFixture(t)
	c := a.login(t, "creation-limits")
	res, err := c.Get(c.base + "/creation-sessions/limits")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("limits: got %d", res.StatusCode)
	}
	var out struct {
		MinBudgetCredits int64 `json:"min_budget_credits"`
		MaxBudgetCredits int64 `json:"max_budget_credits"`
	}
	if err := json.NewDecoder(res.Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	if out.MinBudgetCredits != 130 || out.MaxBudgetCredits != 1300 {
		t.Fatalf("limits body: %+v", out)
	}
}

func creationDeadlineLimits() creation.Limits {
	l := creationLimits()
	l.SessionTimeout = 2 * time.Second
	return l
}

func TestCreationDeadlineIsNotTheBudgetSentence(t *testing.T) {
	a, _, _ := creationFixtureWithLimits(t, creationDeadlineLimits())
	c := a.login(t, "creation-deadline")
	v := creationPost(t, c, "/creation-sessions", map[string]any{"id": creationID(t), "message": "開始創作", "budget_credits": 650}, 200)
	time.Sleep(2100 * time.Millisecond)
	status, body := creationPostStatus(t, c, "/creation-sessions/"+v.ID+"/actions", map[string]any{
		"command_id": creationID(t), "expected_revision": v.Revision, "kind": "message", "message": "繼續",
	})
	if status != 422 || !strings.Contains(body, "時間上限") || strings.Contains(body, "核准的創作限制") {
		t.Fatalf("deadline: got %d %s", status, body)
	}
}

func TestAStalledSessionThatCannotBeReadDoesNotStrandTheOnesBehindIt(t *testing.T) {
	pool := isolatedAPIPool(t)
	a, s, _ := creationFixtureOnPool(t, pool, creationLimits())
	c := a.login(t, "creation-recover-past-a-bad-row")
	ctx := context.Background()
	stall := func(age, snapshot string) creation.JobArgs {
		v := creationPost(t, c, "/creation-sessions", map[string]any{"id": creationID(t), "message": "開始創作", "budget_credits": 650}, 200)
		job := creationJobFromPool(t, pool, v.ID)
		if _, err := pool.Exec(ctx, `UPDATE creation_sessions SET state='working', updated_at=now()-$2::interval,
		 snapshot=`+snapshot+` WHERE id=$1`, job.SessionID, age); err != nil {
			t.Fatal(err)
		}
		return job
	}
	unreadable := stall("1 hour", `'"unreadable"'::jsonb`)
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), "DELETE FROM creation_sessions WHERE id = $1", unreadable.SessionID)
	})
	healthy := stall("5 minutes", `jsonb_set(jsonb_set(snapshot, '{snapshot,diagram_fingerprint}', '"fp"'), '{active_deadline}', to_jsonb(now()-interval '5 minutes'))`)

	if err := s.Recover(ctx); err == nil {
		t.Error("the unreadable session was skipped without reporting it")
	}
	final, err := s.Get(ctx, identity.Workspace{ID: healthy.WorkspaceID}, healthy.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	if final.State != "needs_reupload" {
		t.Fatalf("state = %q, want needs_reupload: one unreadable row stopped recovery for every session after it", final.State)
	}
}
