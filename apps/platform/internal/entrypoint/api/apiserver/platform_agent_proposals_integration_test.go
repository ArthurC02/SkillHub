package apiserver_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/riverqueue/river"

	"github.com/ArthurC02/skillhub/apps/platform/internal/entrypoint/wiring"
	"github.com/ArthurC02/skillhub/apps/platform/internal/entrypoint/worker"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/integration/agentloop"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/audit"
	analytics "github.com/ArthurC02/skillhub/apps/platform/internal/product/learning"
	"github.com/ArthurC02/skillhub/apps/platform/internal/product/operations"
)

type proposalWorld struct {
	*findingWorld
	actions []operations.Action
}

func newProposalWorld(t *testing.T, name string, actions ...operations.Action) *proposalWorld {
	t.Helper()
	w := newFindingWorld(t, name)
	w.def.Proposals = operations.DailyReportProposals
	for _, a := range actions {
		w.def.Actions = append(w.def.Actions, a.Name)
	}
	t.Cleanup(func() {
		if _, err := testPool.Exec(context.Background(),
			"DELETE FROM platform_agent_proposals WHERE agent_id IN (SELECT id FROM platform_agents WHERE name = $1)", name); err != nil {
			t.Errorf("cleanup proposals: %v", err)
		}
	})
	return &proposalWorld{findingWorld: w, actions: actions}
}

func fixedPreview(counts ...operations.PreviewCount) func(context.Context) (operations.Preview, error) {
	return func(context.Context) (operations.Preview, error) {
		return operations.Preview{Counts: counts, BatchLimit: 100}, nil
	}
}

func proposal(action, reason string, cites ...string) string {
	encoded, _ := json.Marshal(map[string]any{"action": action, "reason": reason, "cites": cites})
	return string(encoded)
}

func (w *proposalWorld) propose(proposals ...string) agentloop.Report {
	w.t.Helper()
	result := `{"items":[` + attention("purge is late", "/jobs/purge/overdue") + `],"proposals":[` + joinComma(proposals) + `]}`
	facts := agentloop.Tool{
		Name: "maintenance_report", Description: "facts", Parameters: map[string]any{"type": "object"},
		Run: func(context.Context, json.RawMessage) (any, error) { return offering(proposals), nil },
	}
	s := &loopScript{t: w.t, answers: answers(intent("maintenance_report"), final(result))}
	report, err := s.runner(w.svc).Run(context.Background(), w.svc.LoopAgent(w.def, w.actions), []agentloop.Tool{facts}, loopLimits)
	if err != nil {
		w.t.Fatalf("run: %v", err)
	}
	return report
}

func offering(proposals []string) map[string]any {
	var facts map[string]any
	_ = json.Unmarshal([]byte(findingFacts), &facts)
	offers := map[string]any{}
	for _, p := range proposals {
		var request operations.ProposalRequest
		_ = json.Unmarshal([]byte(p), &request)
		offers[request.Action] = map[string]any{"action": request.Action}
	}
	facts["offers"] = offers
	return facts
}

type storedProposal struct {
	id      pgtype.UUID
	action  string
	tier    string
	status  string
	preview operations.Preview
	life    time.Duration
}

func (w *proposalWorld) proposals() []storedProposal {
	w.t.Helper()
	rows, err := testPool.Query(context.Background(), `SELECT p.id, p.action, p.tier, p.status, p.preview, extract(epoch FROM p.expires_at - p.proposed_at)::float8
		FROM platform_agent_proposals p JOIN platform_agents a ON a.id = p.agent_id
		WHERE a.name = $1 ORDER BY p.proposed_at, p.action`, w.def.Name)
	if err != nil {
		w.t.Fatal(err)
	}
	defer rows.Close()
	var out []storedProposal
	for rows.Next() {
		var p storedProposal
		var preview []byte
		var life float64
		if err := rows.Scan(&p.id, &p.action, &p.tier, &p.status, &preview, &life); err != nil {
			w.t.Fatal(err)
		}
		if err := json.Unmarshal(preview, &p.preview); err != nil {
			w.t.Fatal(err)
		}
		p.life = time.Duration(life * float64(time.Second))
		out = append(out, p)
	}
	return out
}

func (w *proposalWorld) decide(id pgtype.UUID, decision, note string) (int, map[string]any) {
	w.t.Helper()
	body, _ := json.Marshal(map[string]string{"decision": decision, "note": note})
	return operatorCall(w.t, w.operator, http.MethodPut, "/admin/agents/proposals/"+uuidString(id)+"/decision", string(body))
}

func TestAnAgentProposesOnlyARegisteredActionWithItsPreviewAndOnceWhileItIsLive(t *testing.T) {
	audit := operations.Action{Name: "run-test-proposal-audit", Tier: operations.TierDestructive,
		Preview: fixedPreview(operations.PreviewCount{Key: "audit_events_past_retention", Count: 42})}
	w := newProposalWorld(t, "agent-proposals-propose", audit)

	if report := w.propose(proposal(audit.Name, "purge is two periods late", "/jobs/purge/overdue")); report.Status != agentloop.Completed {
		t.Fatalf("run %+v, want completed", report)
	}
	got := w.proposals()
	if len(got) != 1 || got[0].status != "proposed" || got[0].tier != "destructive" || got[0].life != 24*time.Hour {
		t.Fatalf("proposals %+v, want one destructive proposal waiting 24 hours", got)
	}
	if c := got[0].preview.Counts; len(c) != 1 || c[0].Key != "audit_events_past_retention" || c[0].Count != 42 || got[0].preview.BatchLimit != 100 {
		t.Errorf("preview %+v, want the action's own counts and batch limit", got[0].preview)
	}
	if n := countRow(t, testPool, "SELECT count(*) FROM audit_events WHERE resource_id = $1 AND action = 'platform_agent_proposal.proposed' AND actor_agent_id IS NOT NULL", got[0].id); n != 1 {
		t.Errorf("proposal audit events by the agent: %d, want 1", n)
	}

	w.propose(proposal(audit.Name, "still late", "/jobs/purge/overdue"))
	if got := w.proposals(); len(got) != 1 {
		t.Errorf("after a second report: %d proposals, want the live one kept and no second", len(got))
	}
}

func TestAProposalWhosePreviewChangesNothingNeverReachesAnOperator(t *testing.T) {
	cases := []struct {
		name   string
		counts []operations.PreviewCount
		want   int
	}{
		{"every count zero", []operations.PreviewCount{{Key: "a", Count: 0}, {Key: "b", Count: 0, AtMost: true}}, 0},
		{"one row among zeros", []operations.PreviewCount{{Key: "a", Count: 0}, {Key: "b", Count: 1}}, 1},
		{"no counts to judge by", nil, 1},
	}
	for i, c := range cases {
		action := operations.Action{Name: fmt.Sprintf("run-test-proposal-noop-%d", i), Tier: operations.TierDestructive, Preview: fixedPreview(c.counts...)}
		w := newProposalWorld(t, fmt.Sprintf("agent-proposals-noop-%d", i), action)
		if report := w.propose(proposal(action.Name, "late", "/jobs/purge/overdue")); report.Status != agentloop.Completed {
			t.Fatalf("%s: run %+v, want completed", c.name, report)
		}
		if got := w.proposals(); len(got) != c.want {
			t.Errorf("%s: %d proposals, want %d", c.name, len(got), c.want)
		}
	}
}

func TestARunThatProposesBeyondWhatItMayEndsFailedAndProposesNothing(t *testing.T) {
	allowed := operations.Action{Name: "run-test-proposal-allowed", Tier: operations.TierDestructive, Preview: fixedPreview()}
	w := newProposalWorld(t, "agent-proposals-refused", allowed)
	unregistered := "run-test-proposal-unregistered"
	w.def.Actions = append(w.def.Actions, unregistered)

	cases := []struct {
		name, action, reason string
	}{
		{"an action the agent is not allowed", "run-test-proposal-forbidden", "it is not allowed to propose"},
		{"an allowed action nobody registered", unregistered, "no action named"},
	}
	for _, c := range cases {
		report := w.propose(proposal(allowed.Name, "fine", "/jobs/purge/overdue"), proposal(c.action, "why", "/jobs/purge/overdue"))
		if report.Status != agentloop.Failed || !strings.Contains(report.Reason, c.reason) {
			t.Errorf("%s: run %s %q, want failed naming %q", c.name, report.Status, report.Reason, c.reason)
		}
	}
	if got := w.proposals(); len(got) != 0 {
		t.Errorf("proposals %+v, want none from a failed run", got)
	}
}

func TestAProposalWhosePreviewFailsIsLeftOutAndTheReportStillCounts(t *testing.T) {
	allowed := operations.Action{Name: "run-test-proposal-previewed", Tier: operations.TierDestructive, Preview: fixedPreview()}
	broken := operations.Action{Name: "run-test-proposal-unpreviewed", Tier: operations.TierDestructive,
		Preview: func(context.Context) (operations.Preview, error) {
			return operations.Preview{}, errors.New("count failed")
		}}
	w := newProposalWorld(t, "agent-proposals-unpreviewed", allowed, broken)

	report := w.propose(proposal(allowed.Name, "fine", "/jobs/purge/overdue"), proposal(broken.Name, "why", "/jobs/rotate/overdue"))
	if report.Status != agentloop.Completed || !strings.Contains(report.Reason, broken.Name) || !strings.Contains(report.Reason, "count failed") {
		t.Errorf("run %s %q, want completed and naming the unpreviewed action and why", report.Status, report.Reason)
	}
	if status, reason := runStatus(t, testPool, report.ID); status != "completed" || reason != report.Reason {
		t.Errorf("stored run %s %q, want completed with %q", status, reason, report.Reason)
	}
	if got := w.proposals(); len(got) != 1 || got[0].action != allowed.Name {
		t.Errorf("proposals %+v, want only %s", got, allowed.Name)
	}
	if got := w.findings(); len(got) != 1 || got[0].status != "open" {
		t.Errorf("findings %+v, want the report's attention item recorded", got)
	}
}

func TestAnOperatorDecidesAWaitingProposalOnceAndNotAfterItExpires(t *testing.T) {
	first := operations.Action{Name: "run-test-proposal-first", Tier: operations.TierDestructive, Preview: fixedPreview()}
	second := operations.Action{Name: "run-test-proposal-second", Tier: operations.TierReversible, Preview: fixedPreview()}
	third := operations.Action{Name: "run-test-proposal-third", Tier: operations.TierDestructive, Preview: fixedPreview()}
	w := newProposalWorld(t, "agent-proposals-decide", first, second, third)
	w.propose(proposal(first.Name, "a", "/jobs/purge/overdue"), proposal(second.Name, "b", "/jobs/rotate/overdue"),
		proposal(third.Name, "c", "/budget_days"))
	got := w.proposals()
	ids := map[string]pgtype.UUID{}
	for _, p := range got {
		ids[p.action] = p.id
	}

	steps := []struct {
		action, decision, note string
		want                   int
	}{
		{first.Name, "approve", "  ", http.StatusBadRequest},
		{first.Name, "run", "now", http.StatusBadRequest},
		{first.Name, "approve", "the job is two periods late", http.StatusNoContent},
		{first.Name, "approve", "again", http.StatusConflict},
		{first.Name, "reject", "changed my mind", http.StatusConflict},
		{second.Name, "reject", "rotation runs tonight anyway", http.StatusNoContent},
	}
	for _, s := range steps {
		if code, body := w.decide(ids[s.action], s.decision, s.note); code != s.want {
			t.Fatalf("%s %s %q: %d %v, want %d", s.decision, s.action, s.note, code, body, s.want)
		}
	}
	if code, _ := w.decide(pgtype.UUID{Bytes: [16]byte{1}, Valid: true}, "approve", "x"); code != http.StatusNotFound {
		t.Errorf("unknown proposal: %d, want 404", code)
	}
	assertDecided(t, w, ids[first.Name], "approved", false)
	assertDecided(t, w, ids[second.Name], "rejected", true)

	if _, err := testPool.Exec(context.Background(),
		"UPDATE platform_agent_proposals SET proposed_at = now() - interval '2 days', expires_at = now() - interval '1 second' WHERE id = $1",
		ids[third.Name]); err != nil {
		t.Fatal(err)
	}
	if code, _ := w.decide(ids[third.Name], "approve", "too late"); code != http.StatusConflict {
		t.Errorf("deciding a lapsed proposal: %d, want 409", code)
	}
	if n, err := w.svc.ExpireProposals(context.Background()); err != nil || n < 1 {
		t.Fatalf("expire: %d, %v", n, err)
	}
	assertDecided(t, w, ids[third.Name], "expired", true)
	if n := countRow(t, testPool, "SELECT count(*) FROM audit_events WHERE resource_id = $1 AND action = 'platform_agent_proposal.expired' AND actor_user_id IS NULL AND actor_agent_id IS NULL", ids[third.Name]); n != 1 {
		t.Errorf("system expiry audit events: %d, want 1", n)
	}
}

func assertDecided(t *testing.T, w *proposalWorld, id pgtype.UUID, status string, finished bool) {
	t.Helper()
	code, body := operatorCall(t, w.operator, http.MethodGet, "/admin/agents/proposals/"+uuidString(id), "")
	if code != http.StatusOK || body["status"] != status {
		t.Fatalf("proposal: %d %v, want status %s", code, body, status)
	}
	if _, has := body["finished_at"]; has != finished {
		t.Errorf("%s proposal finished_at present = %v, want %v", status, has, finished)
	}
	if status == "expired" {
		return
	}
	if body["decision_note"] == "" || body["decided_by_user_id"] == nil {
		t.Errorf("%s proposal %v, want the operator and their note", status, body)
	}
}

func TestTheMaintenanceRunnerTakesEachApprovedProposalOnceAndRecordsItsOutcome(t *testing.T) {
	ok := operations.Action{Name: "run-test-proposal-ok", Tier: operations.TierDestructive, Preview: fixedPreview()}
	bad := operations.Action{Name: "run-test-proposal-bad", Tier: operations.TierDestructive, Preview: fixedPreview()}
	w := newProposalWorld(t, "agent-proposals-run", ok, bad)
	w.propose(proposal(ok.Name, "a", "/jobs/purge/overdue"), proposal(bad.Name, "b", "/jobs/rotate/overdue"))
	for _, p := range w.proposals() {
		if code, _ := w.decide(p.id, "approve", "go ahead"); code != http.StatusNoContent {
			t.Fatalf("approve %s: %d", p.action, code)
		}
	}

	ctx := context.Background()
	outcomes := map[string]error{ok.Name: nil, bad.Name: errors.New("the job stopped part way")}
	claimed := map[string]pgtype.UUID{}
	for range 2 {
		p, found, err := w.svc.ClaimApprovedProposal(ctx, nil)
		if err != nil || !found {
			t.Fatalf("claim: %v %v, want an approved proposal", found, err)
		}
		claimed[p.Action] = p.ID
		if err := w.svc.FinishProposal(ctx, p.ID, outcomes[p.Action]); err != nil {
			t.Fatal(err)
		}
	}
	if _, found, err := w.svc.ClaimApprovedProposal(ctx, nil); err != nil || found {
		t.Errorf("third claim: %v %v, want nothing left", found, err)
	}
	if err := w.svc.FinishProposal(ctx, claimed[ok.Name], nil); !errors.Is(err, operations.ErrProposalClosed) {
		t.Errorf("finishing twice: %v, want ErrProposalClosed", err)
	}
	_, body := operatorCall(t, w.operator, http.MethodGet, "/admin/agents/proposals/"+uuidString(claimed[ok.Name]), "")
	if body["status"] != "succeeded" || body["started_at"] == nil {
		t.Errorf("successful proposal %v, want succeeded with its start", body)
	}
	_, body = operatorCall(t, w.operator, http.MethodGet, "/admin/agents/proposals/"+uuidString(claimed[bad.Name]), "")
	if body["status"] != "failed" || body["outcome"] != "the job stopped part way" {
		t.Errorf("failed proposal %v, want failed with the error", body)
	}
	assertSystemAudited(t, []pgtype.UUID{claimed[ok.Name], claimed[bad.Name]}, map[string]int{
		"platform_agent_proposal.started": 2, "platform_agent_proposal.succeeded": 1, "platform_agent_proposal.failed": 1,
	})
}

func assertSystemAudited(t *testing.T, proposals []pgtype.UUID, want map[string]int) {
	t.Helper()
	for action, n := range want {
		if got := countRow(t, testPool, "SELECT count(*) FROM audit_events WHERE resource_id = ANY($1) AND action = $2 AND actor_user_id IS NULL AND actor_agent_id IS NULL",
			proposals, action); got != n {
			t.Errorf("%s audit events: %d, want %d", action, got, n)
		}
	}
}

func (w *proposalWorld) approveAndClaimAll() map[string]pgtype.UUID {
	w.t.Helper()
	for _, p := range w.proposals() {
		if code, _ := w.decide(p.id, "approve", "go ahead"); code != http.StatusNoContent {
			w.t.Fatalf("approve %s: %d", p.action, code)
		}
	}
	claimed := map[string]pgtype.UUID{}
	for {
		p, found, err := w.svc.ClaimApprovedProposal(context.Background(), nil)
		if err != nil {
			w.t.Fatal(err)
		}
		if !found {
			return claimed
		}
		claimed[p.Action] = p.ID
	}
}

func TestAnApprovedProposalWhoseJobIsBusyWaitsForTheNextRound(t *testing.T) {
	busy := operations.Action{Name: "run-test-proposal-busy", Tier: operations.TierDestructive, Preview: fixedPreview()}
	free := operations.Action{Name: "run-test-proposal-free", Tier: operations.TierDestructive, Preview: fixedPreview()}
	w := newProposalWorld(t, "agent-proposals-busy", busy, free)
	w.propose(proposal(busy.Name, "a", "/jobs/purge/overdue"), proposal(free.Name, "b", "/jobs/rotate/overdue"))
	ids := map[string]pgtype.UUID{}
	for _, p := range w.proposals() {
		ids[p.action] = p.id
		if code, _ := w.decide(p.id, "approve", "go ahead"); code != http.StatusNoContent {
			t.Fatalf("approve %s: %d", p.action, code)
		}
	}

	ran := map[string]int{}
	err := w.svc.WorkApprovedProposals(context.Background(), func(_ context.Context, action string) error {
		ran[action]++
		if ran[action] > 1 {
			t.Fatalf("%s was tried again in the same round", action)
		}
		if action == busy.Name {
			return fmt.Errorf("%w: the scheduled run holds it", operations.ErrActionBusy)
		}
		return nil
	})
	if err != nil || ran[busy.Name] != 1 || ran[free.Name] != 1 {
		t.Fatalf("first round ran %v (%v), want each proposal tried once", ran, err)
	}
	assertProposalState(t, w, ids[busy.Name], "approved", false)
	assertProposalState(t, w, ids[free.Name], "succeeded", true)
	assertSystemAudited(t, []pgtype.UUID{ids[busy.Name]}, map[string]int{
		"platform_agent_proposal.started": 1, "platform_agent_proposal.requeued": 1, "platform_agent_proposal.failed": 0,
	})

	if err := w.svc.WorkApprovedProposals(context.Background(), func(context.Context, string) error { return nil }); err != nil {
		t.Fatal(err)
	}
	assertProposalState(t, w, ids[busy.Name], "succeeded", true)
}

func assertProposalState(t *testing.T, w *proposalWorld, id pgtype.UUID, status string, started bool) {
	t.Helper()
	_, body := operatorCall(t, w.operator, http.MethodGet, "/admin/agents/proposals/"+uuidString(id), "")
	if _, has := body["started_at"]; body["status"] != status || has != started {
		t.Errorf("proposal %v, want %s with started_at present = %v", body, status, started)
	}
}

func TestTheBrakeHoldsAnApprovedProposalUntilItIsReleased(t *testing.T) {
	held := operations.Action{Name: "run-test-proposal-held", Tier: operations.TierDestructive, Preview: fixedPreview()}
	w := newProposalWorld(t, "agent-proposals-brake", held)
	w.propose(proposal(held.Name, "a", "/jobs/purge/overdue"))
	got := w.proposals()
	if code, _ := w.decide(got[0].id, "approve", "go ahead"); code != http.StatusNoContent {
		t.Fatalf("approve: %d", code)
	}
	if code, _ := operatorCall(t, w.operator, http.MethodPut, "/admin/agents/brake", `{"note":"incident"}`); code != http.StatusOK {
		t.Fatalf("engage brake: %d", code)
	}
	t.Cleanup(func() { operatorCall(t, w.operator, http.MethodDelete, "/admin/agents/brake", `{"note":"cleanup"}`) })

	ctx := context.Background()
	if _, found, err := w.svc.ClaimApprovedProposal(ctx, nil); err != nil || found {
		t.Fatalf("claim under the brake: found=%v err=%v, want nothing taken", found, err)
	}
	if code, _ := operatorCall(t, w.operator, http.MethodDelete, "/admin/agents/brake", `{"note":"over"}`); code != http.StatusNoContent {
		t.Fatalf("release brake: %d", code)
	}
	p, found, err := w.svc.ClaimApprovedProposal(ctx, nil)
	if err != nil || !found || p.ID != got[0].id {
		t.Errorf("claim after release: %+v found=%v err=%v, want the held proposal", p, found, err)
	}
}

func TestAProposalWhoseRunnerVanishedFailsOnlyAfterItsLease(t *testing.T) {
	gone := operations.Action{Name: "run-test-proposal-gone", Tier: operations.TierDestructive, Preview: fixedPreview()}
	slow := operations.Action{Name: "run-test-proposal-slow", Tier: operations.TierDestructive, Preview: fixedPreview()}
	w := newProposalWorld(t, "agent-proposals-lease", gone, slow)
	w.propose(proposal(gone.Name, "a", "/jobs/purge/overdue"), proposal(slow.Name, "b", "/jobs/rotate/overdue"))
	claimed := w.approveAndClaimAll()
	for action, age := range map[string]string{gone.Name: "2 hours 1 second", slow.Name: "1 hour 59 minutes 59 seconds"} {
		if _, err := testPool.Exec(context.Background(),
			"UPDATE platform_agent_proposals SET started_at = now() - $2::interval WHERE id = $1", claimed[action], age); err != nil {
			t.Fatal(err)
		}
	}

	sweep := &worker.ProposalExpiryWorker{Svc: w.svc}
	if err := sweep.Work(context.Background(), &river.Job[worker.ProposalExpiryArgs]{}); err != nil {
		t.Fatalf("proposal sweep: %v", err)
	}
	_, body := operatorCall(t, w.operator, http.MethodGet, "/admin/agents/proposals/"+uuidString(claimed[gone.Name]), "")
	if body["status"] != "failed" || body["outcome"] != "the maintenance process stopped before it reported an outcome" {
		t.Errorf("abandoned proposal %v, want failed saying the process stopped", body)
	}
	_, body = operatorCall(t, w.operator, http.MethodGet, "/admin/agents/proposals/"+uuidString(claimed[slow.Name]), "")
	if body["status"] != "running" {
		t.Errorf("proposal inside its lease %v, want still running", body)
	}
	if n := countRow(t, testPool, "SELECT count(*) FROM audit_events WHERE resource_id = $1 AND action = 'platform_agent_proposal.failed' AND actor_user_id IS NULL AND actor_agent_id IS NULL", claimed[gone.Name]); n != 1 {
		t.Errorf("system failure audit events: %d, want 1", n)
	}
}

func TestAJobThatFailsWithoutAMessageStillClosesItsProposal(t *testing.T) {
	quiet := operations.Action{Name: "run-test-proposal-quiet", Tier: operations.TierDestructive, Preview: fixedPreview()}
	w := newProposalWorld(t, "agent-proposals-quiet", quiet)
	w.propose(proposal(quiet.Name, "a", "/jobs/purge/overdue"))
	id := w.approveAndClaimAll()[quiet.Name]
	if err := w.svc.FinishProposal(context.Background(), id, errors.New("  ")); err != nil {
		t.Fatalf("finish: %v, want the proposal closed", err)
	}
	_, body := operatorCall(t, w.operator, http.MethodGet, "/admin/agents/proposals/"+uuidString(id), "")
	if body["status"] != "failed" || body["outcome"] != "the job failed without saying why" {
		t.Errorf("proposal %v, want failed saying the job gave no reason", body)
	}
}

func TestARunWhoseOutcomeCannotBeRecordedEndsFailedNotRunning(t *testing.T) {
	w := newFindingWorld(t, "agent-settle-unrecorded")
	w.def.Sightings = func(json.RawMessage, []agentloop.StepRecord) []operations.Sighting {
		return []operations.Sighting{{Title: "a sighting with no cite breaks the findings table's rule"}}
	}
	facts := agentloop.Tool{
		Name: "maintenance_report", Description: "facts", Parameters: map[string]any{"type": "object"},
		Run: func(context.Context, json.RawMessage) (any, error) { return json.RawMessage(findingFacts), nil },
	}
	result := `{"items":[` + attention("purge is late", "/jobs/purge/overdue") + `]}`
	s := &loopScript{t: t, answers: answers(intent("maintenance_report"), final(result))}
	report, err := s.runner(w.svc).Run(context.Background(), w.svc.LoopAgent(w.def, nil), []agentloop.Tool{facts}, loopLimits)
	if err == nil || report.Status != agentloop.Failed {
		t.Fatalf("run %+v, err %v; want failed with the recording error", report, err)
	}
	var status, reason string
	if err := testPool.QueryRow(context.Background(), "SELECT status, coalesce(reason, '') FROM platform_agent_runs WHERE id = $1", report.ID).Scan(&status, &reason); err != nil {
		t.Fatal(err)
	}
	if status != "failed" || !strings.HasPrefix(reason, "the run's outcome could not be recorded: ") {
		t.Errorf("stored run %s %q, want failed saying its outcome could not be recorded", status, reason)
	}
}

func TestAFindingAnOperatorMovedDuringARunStaysWhereTheyPutIt(t *testing.T) {
	w := newFindingWorld(t, "agent-settle-raced")
	w.report(attention("purge is late", "/jobs/purge/overdue"))
	if _, err := testPool.Exec(context.Background(), `
		CREATE OR REPLACE FUNCTION skillhub_test_operator_got_there_first() RETURNS trigger LANGUAGE plpgsql AS $$
		BEGIN RETURN NULL; END $$;
		CREATE TRIGGER skillhub_test_operator_got_there_first BEFORE UPDATE ON platform_agent_findings
		FOR EACH ROW WHEN (NEW.status = 'recovered') EXECUTE FUNCTION skillhub_test_operator_got_there_first()`); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := testPool.Exec(context.Background(), `
			DROP TRIGGER IF EXISTS skillhub_test_operator_got_there_first ON platform_agent_findings;
			DROP FUNCTION IF EXISTS skillhub_test_operator_got_there_first()`); err != nil {
			t.Error(err)
		}
	})

	w.report(fine("all clear", "/jobs/rotate/overdue"))
	if got := w.findings(); len(got) != 1 || got[0].status != "open" {
		t.Errorf("findings %+v, want the one finding left as it was", got)
	}
}

func TestOperatorsListLiveAndRecentlyClosedProposals(t *testing.T) {
	live := operations.Action{Name: "run-test-proposal-live", Tier: operations.TierDestructive, Preview: fixedPreview()}
	old := operations.Action{Name: "run-test-proposal-old", Tier: operations.TierDestructive, Preview: fixedPreview()}
	w := newProposalWorld(t, "agent-proposals-list", live, old)
	w.propose(proposal(live.Name, "a", "/jobs/purge/overdue"), proposal(old.Name, "b", "/jobs/rotate/overdue"))
	ids := map[string]pgtype.UUID{}
	for _, p := range w.proposals() {
		ids[p.action] = p.id
	}
	if code, _ := w.decide(ids[old.Name], "reject", "no"); code != http.StatusNoContent {
		t.Fatal("reject")
	}
	code, body := operatorCall(t, w.operator, http.MethodGet, "/admin/agents/proposals", "")
	listed := idsOf(body["proposals"])
	if code != http.StatusOK || !containsAll(listed, uuidString(ids[live.Name]), uuidString(ids[old.Name])) {
		t.Fatalf("list %d %v, want the waiting one and the one rejected today", code, listed)
	}
	if _, err := testPool.Exec(context.Background(),
		"UPDATE platform_agent_proposals SET proposed_at = now() - interval '9 days', expires_at = now() - interval '8 days', decided_at = now() - interval '8 days', finished_at = now() - interval '8 days' WHERE id = $1",
		ids[old.Name]); err != nil {
		t.Fatal(err)
	}
	_, body = operatorCall(t, w.operator, http.MethodGet, "/admin/agents/proposals", "")
	if listed := idsOf(body["proposals"]); containsAll(listed, uuidString(ids[old.Name])) || !containsAll(listed, uuidString(ids[live.Name])) {
		t.Errorf("list %v, want the live one and not one closed eight days ago", listed)
	}
}

func TestProposalQueueCountsAndPagesWaitingBeforeClosed(t *testing.T) {
	const path = "/admin/agents/proposals"
	w := newProposalWorld(t, "agent-proposals-paged", operations.Action{
		Name: "run-test-proposal-paged", Tier: operations.TierDestructive, Preview: fixedPreview(),
	})
	waitingTotal := countRow(t, testPool, "SELECT count(*) FROM platform_agent_proposals WHERE status = 'proposed'")
	allTotal := countRow(t, testPool, "SELECT count(*) FROM platform_agent_proposals WHERE status IN ('proposed', 'approved', 'running') OR finished_at >= now() - interval '7 days'")
	closedTotal := countRow(t, testPool, "SELECT count(*) FROM platform_agent_proposals WHERE status NOT IN ('proposed', 'approved', 'running') AND finished_at >= now() - interval '7 days'")
	w.propose(proposal("run-test-proposal-paged", "review this", "/jobs/purge/overdue"))
	seedPagedProposals(t, w.proposals()[0].id)

	code, all := operatorCall(t, w.operator, http.MethodGet, path, "")
	if code != http.StatusOK || all["total"] != float64(allTotal+202) || len(all["proposals"].([]any)) != 20 {
		t.Fatalf("all proposals: %d %v, want 202 more than before", code, all)
	}
	for _, item := range all["proposals"].([]any) {
		if item.(map[string]any)["status"] != "proposed" {
			t.Fatalf("closed proposal preceded a waiting decision: %v", item)
		}
	}
	code, waiting := operatorCall(t, w.operator, http.MethodGet, path+"?view=proposed&offset=100", "")
	if code != http.StatusOK || waiting["total"] != float64(waitingTotal+101) || len(waiting["proposals"].([]any)) == 0 {
		t.Fatalf("second waiting page: %d %v, want the remaining decisions and their exact total", code, waiting)
	}
	code, closed := operatorCall(t, w.operator, http.MethodGet, path+"?view=closed", "")
	if code != http.StatusOK || closed["total"] != float64(closedTotal+101) {
		t.Fatalf("closed proposals: %d %v, want the recently closed queue", code, closed)
	}
	code, beyond := operatorCall(t, w.operator, http.MethodGet, path+"?view=proposed&offset=1000", "")
	if code != http.StatusOK || beyond["total"] != float64(waitingTotal+101) || len(beyond["proposals"].([]any)) != 0 {
		t.Fatalf("past the final page: %d %v, want an empty page with the exact total", code, beyond)
	}
	assertBadQueries(t, w.operator, path, "?view=unknown", "?offset=-1", "?offset=abc", "?offset=2147483648")
}

func assertBadQueries(t *testing.T, operator *client, path string, queries ...string) {
	t.Helper()
	for _, bad := range queries {
		if code, _ := operatorCall(t, operator, http.MethodGet, path+bad, ""); code != http.StatusBadRequest {
			t.Errorf("%s: %d, want 400", bad, code)
		}
	}
}

func seedPagedProposals(t *testing.T, base pgtype.UUID) {
	t.Helper()
	if _, err := testPool.Exec(context.Background(), `
		UPDATE platform_agent_proposals
		SET proposed_at = now() - interval '3 days', expires_at = now() + interval '2 days'
		WHERE id = $1`, base); err != nil {
		t.Fatal(err)
	}
	if _, err := testPool.Exec(context.Background(), `
		INSERT INTO platform_agent_proposals
		    (agent_id, run_id, action, tier, reason, cites, preview, status, proposed_at, expires_at)
		SELECT agent_id, run_id, 'paged-waiting-' || n, tier, reason, cites, preview,
		    'proposed', now() - interval '1 day', now() + interval '1 day'
		FROM platform_agent_proposals CROSS JOIN generate_series(1, 100) AS n
		WHERE id = $1`, base); err != nil {
		t.Fatal(err)
	}
	if _, err := testPool.Exec(context.Background(), `
		INSERT INTO platform_agent_proposals
		    (agent_id, run_id, action, tier, reason, cites, preview, status, proposed_at, expires_at, finished_at)
		SELECT agent_id, run_id, 'paged-closed-' || n, tier, reason, cites, preview,
		    'expired', now() - interval '2 hours', now() - interval '1 hour', now()
		FROM platform_agent_proposals CROSS JOIN generate_series(1, 101) AS n
		WHERE id = $1`, base); err != nil {
		t.Fatal(err)
	}
}

func containsAll(list []string, want ...string) bool {
	for _, w := range want {
		found := false
		for _, item := range list {
			found = found || item == w
		}
		if !found {
			return false
		}
	}
	return true
}

func TestEveryMaintenanceActionPreviewsAgainstTheDatabase(t *testing.T) {
	for key, value := range map[string]string{
		"AUDIT_RETENTION": "2160h", "FEEDBACK_RETENTION": "2160h", "TRACE_RETENTION": "2160h",
		"ANALYTICS_RETENTION": "2160h", "SKILL_DELETION_GRACE": "720h", "PURGE_GRACE": "",
		"MAINTENANCE_BATCH": "37",
	} {
		t.Setenv(key, value)
	}
	actions := wiring.MaintenanceActions(requireDB(t))
	var jobs []string
	for _, a := range actions {
		job, _ := operations.MaintenanceJobOf(a.Name)
		jobs = append(jobs, job)
	}
	if !slices.Equal(slices.Sorted(slices.Values(jobs)), slices.Sorted(slices.Values(operations.ProposableMaintenanceJobs))) {
		t.Fatalf("actions preview %v, want exactly the proposable jobs %v", jobs, operations.ProposableMaintenanceJobs)
	}
	for _, def := range operations.Definitions() {
		for _, name := range def.Actions {
			if !containsAll(actionNames(actions), name) {
				t.Errorf("%s may propose %s, which is not registered", def.Name, name)
			}
		}
	}
	type processing struct {
		unit  string
		limit int32
	}
	wantCounts := map[string]processing{
		"accounts_past_grace":             {"account", 37},
		"expired_sessions":                {"session", 0},
		"run_outputs_past_retention":      {"run_output", 37},
		"run_upload_intents_due":          {"upload_intent", 37},
		"datasets_past_retention":         {"dataset", 37},
		"dataset_cleanups_due":            {"upload_intent", 37},
		"deleted_skills_past_grace":       {"skill", 37},
		"orphan_objects":                  {"object", 37},
		"sources_to_check":                {"source", 37},
		"audit_events_past_retention":     {"event", 0},
		"feedback_reports_past_retention": {"feedback_report", 0},
		"trace_partitions_created":        {"partition", 0},
		"trace_partitions_dropped":        {"partition", 0},
		"trace_events_removed":            {"event", 0},
		"analytics_partitions_created":    {"partition", 0},
		"analytics_partitions_dropped":    {"partition", 0},
		"analytics_events_removed":        {"event", 0},
	}
	gotCounts := make(map[string]processing)
	for _, a := range actions {
		preview, err := a.Preview(context.Background())
		if err != nil || len(preview.Counts) == 0 {
			t.Errorf("%s preview: %+v, %v", a.Name, preview, err)
		}
		if preview.BatchLimit != 0 {
			t.Errorf("%s still reports a job-wide batch limit: %d", a.Name, preview.BatchLimit)
		}
		for _, c := range preview.Counts {
			gotCounts[c.Key] = processing{c.Unit, c.BatchLimit}
		}
	}
	if !reflect.DeepEqual(gotCounts, wantCounts) {
		t.Errorf("processing units and independent batch limits: got %v, want %v", gotCounts, wantCounts)
	}
}

func TestARotationPreviewCountsAnalyticsOnlyWhileAnalyticsIsCollected(t *testing.T) {
	pool := requireDB(t)
	for _, tc := range []struct {
		analytics     string
		wantAnalytics int
	}{{"2160h", 3}, {"", 0}} {
		t.Setenv("TRACE_RETENTION", "2160h")
		t.Setenv("ANALYTICS_RETENTION", tc.analytics)
		var rotate operations.Action
		for _, a := range wiring.MaintenanceActions(pool) {
			if a.Name == operations.MaintenanceJobAction(operations.JobRotatePartitions) {
				rotate = a
			}
		}
		preview, err := rotate.Preview(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		var trace, analytics int
		for _, c := range preview.Counts {
			switch {
			case strings.HasPrefix(c.Key, "trace_"):
				trace++
			case strings.HasPrefix(c.Key, "analytics_"):
				analytics++
			}
		}
		if trace != 3 || analytics != tc.wantAnalytics {
			t.Errorf("ANALYTICS_RETENTION=%q: %d trace and %d analytics counts, want 3 and %d",
				tc.analytics, trace, analytics, tc.wantAnalytics)
		}
	}
}

func TestARetentionPreviewCountsWhatThePurgeThenRemoves(t *testing.T) {
	requireDB(t)
	ctx := context.Background()
	const retention = 90 * 24 * time.Hour
	for _, stmt := range []string{
		"INSERT INTO feedback_reports (kind, message, created_at) VALUES ('need_signal', 'old', now() - interval '100 days'), ('need_signal', 'old', now() - interval '91 days'), ('need_signal', 'new', now())",
		"INSERT INTO audit_events (action, resource_type, created_at) VALUES ('test.preview', 'test', now() - interval '100 days'), ('test.preview', 'test', now())",
	} {
		if _, err := testPool.Exec(ctx, stmt); err != nil {
			t.Fatal(err)
		}
	}

	feedback := &analytics.Service{Pool: testPool}
	counted, err := feedback.CountExpiredFeedback(ctx, retention)
	if err != nil || counted < 2 {
		t.Fatalf("feedback preview %d, %v, want at least the two old reports", counted, err)
	}
	if purged, err := feedback.PurgeExpiredFeedback(ctx, retention); err != nil || purged != counted {
		t.Errorf("feedback purge removed %d (%v), the preview said %d", purged, err, counted)
	}

	counted, err = audit.CountExpired(ctx, testPool, retention)
	if err != nil || counted < 1 {
		t.Fatalf("audit preview %d, %v, want at least the old event", counted, err)
	}
	if purged, err := audit.PurgeExpired(ctx, testPool, retention); err != nil || purged != counted {
		t.Errorf("audit purge removed %d (%v), the preview said %d", purged, err, counted)
	}
}

func actionNames(actions []operations.Action) []string {
	names := make([]string, len(actions))
	for i, a := range actions {
		names[i] = a.Name
	}
	return names
}
