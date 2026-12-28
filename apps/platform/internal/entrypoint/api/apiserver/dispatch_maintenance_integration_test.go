package apiserver_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution/halt"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution/providertest"
)

const maintainedNode = "/admin/dispatch/maintenance/fake_sandbox"

type maintenanceEntry struct {
	Provider    string `json:"provider"`
	Configured  bool   `json:"configured"`
	Maintenance *struct {
		Reason string `json:"reason"`
		Since  string `json:"since"`
	} `json:"maintenance"`
	OpenAttempts    *int     `json:"open_attempts"`
	UncleanedRuns   *int     `json:"uncleaned_runs"`
	ResourcesOnNode *int     `json:"resources_on_node"`
	Retirable       bool     `json:"retirable"`
	Blockers        []string `json:"blockers"`
}

func maintenanceList(t *testing.T, operator *client) []maintenanceEntry {
	t.Helper()
	var body struct {
		Providers []maintenanceEntry `json:"providers"`
	}
	if code := getJSON(t, operator.Client, operator.base+"/admin/dispatch/maintenance", &body); code != http.StatusOK {
		t.Fatalf("GET /admin/dispatch/maintenance: got %d, want 200", code)
	}
	return body.Providers
}

func onlyNode(t *testing.T, operator *client) maintenanceEntry {
	t.Helper()
	entries := maintenanceList(t, operator)
	if len(entries) != 1 || entries[0].Provider != "fake_sandbox" || !entries[0].Configured {
		t.Fatalf("maintenance list = %+v, want the one configured node", entries)
	}
	return entries[0]
}

func expectCall(t *testing.T, operator *client, method, path, body string, want int) {
	t.Helper()
	if code, answer := operatorCall(t, operator, method, path, body); code != want {
		t.Fatalf("%s %s %s: got %d (%v), want %d", method, path, body, code, answer, want)
	}
}

func expectBlockers(t *testing.T, entry maintenanceEntry, want ...string) {
	t.Helper()
	if !slices.Equal(entry.Blockers, want) || entry.Retirable != (len(want) == 0) {
		t.Errorf("%s: blockers = %v retirable = %v, want %v", entry.Provider, entry.Blockers, entry.Retirable, want)
	}
}

func maintenanceOperator(t *testing.T, a *api, name string) *client {
	t.Helper()
	operator := a.login(t, name)
	a.auth.Operators = map[string]bool{operator.userID: true}
	return operator
}

func haltSources(t *testing.T, operator *client) []string {
	t.Helper()
	_, halts := dispatchStatus(t, operator)
	sources := make([]string, 0, len(halts))
	for _, held := range halts {
		sources = append(sources, fmt.Sprint(held["source"]))
	}
	slices.Sort(sources)
	return sources
}

func TestMaintenanceRoutesAreInvisibleWithoutTheOperatorRole(t *testing.T) {
	pool := isolatedAPIPool(t)
	a := newAPI(t, pool)
	haltHarness(t, a, pool)

	member := a.login(t, "member-maintenance-404")
	anon := &client{Client: http.DefaultClient, base: a.URL}
	for _, caller := range []*client{member, anon} {
		expectCall(t, caller, http.MethodGet, "/admin/dispatch/maintenance", "", http.StatusNotFound)
		expectCall(t, caller, http.MethodPut, maintainedNode, `{"note":"n"}`, http.StatusNotFound)
		expectCall(t, caller, http.MethodDelete, maintainedNode, `{"note":"n"}`, http.StatusNotFound)
	}
	if n := countRow(t, pool, "SELECT count(*) FROM dispatch_halts WHERE lifted_at IS NULL"); n != 0 {
		t.Fatalf("%d halts are in force after calls that were all refused", n)
	}
}

func TestRepeatingAMaintenanceKeepsItsStartAndAuditsEachDeclaration(t *testing.T) {
	pool := isolatedAPIPool(t)
	a := newAPI(t, pool)
	haltHarness(t, a, pool)
	operator := maintenanceOperator(t, a, "operator-maintenance-repeat")

	before := onlyNode(t, operator)
	expectBlockers(t, before, "not_in_maintenance")
	declaredBefore := auditActionCount(t, pool, "dispatch.halted")

	expectCall(t, operator, http.MethodPut, maintainedNode, `{"note":"first"}`, http.StatusOK)
	if _, err := pool.Exec(context.Background(),
		"UPDATE dispatch_halts SET declared_at = declared_at - interval '1 hour' WHERE lifted_at IS NULL"); err != nil {
		t.Fatal(err)
	}
	first := onlyNode(t, operator)
	expectCall(t, operator, http.MethodPut, maintainedNode, `{"note":"second"}`, http.StatusOK)
	second := onlyNode(t, operator)

	expectBlockers(t, second)
	if first.Maintenance == nil || second.Maintenance == nil {
		t.Fatalf("maintenance = %v then %v, want both in force", first.Maintenance, second.Maintenance)
	}
	if second.Maintenance.Reason != "second" || second.Maintenance.Since != first.Maintenance.Since {
		t.Errorf("after the repeat = %+v, want the new reason and the start %s", *second.Maintenance, first.Maintenance.Since)
	}
	if got := auditActionCount(t, pool, "dispatch.halted") - declaredBefore; got != 2 {
		t.Errorf("dispatch.halted events = %d, want one per declaration", got)
	}
	if n := countRow(t, pool, `SELECT count(*) FROM audit_events WHERE action = 'dispatch.halted'
		AND actor_user_id = $1 AND metadata->>'target' = 'fake_sandbox' AND metadata->>'source' = 'maintenance'`,
		mustUUID(t, operator.userID)); n != 2 {
		t.Errorf("audit events naming the operator, the node and the source = %d, want 2", n)
	}
}

func TestAMaintenanceAndAnIncidentAreLiftedOnTheirOwn(t *testing.T) {
	pool := isolatedAPIPool(t)
	a := newAPI(t, pool)
	haltHarness(t, a, pool)
	operator := maintenanceOperator(t, a, "operator-maintenance-incident")
	const incidentBody = `{"note":"suspicion","provider":"fake_sandbox"}`

	expectCall(t, operator, http.MethodPut, "/admin/dispatch/halt", incidentBody, http.StatusOK)
	expectCall(t, operator, http.MethodPut, maintainedNode, `{"note":"replace it"}`, http.StatusOK)
	expectBlockers(t, onlyNode(t, operator), "incident_held")
	if got := haltSources(t, operator); !slices.Equal(got, []string{"maintenance", "p1_incident"}) {
		t.Fatalf("halts in force = %v, want both", got)
	}

	resumedBefore := auditActionCount(t, pool, "dispatch.resumed")
	expectCall(t, operator, http.MethodDelete, maintainedNode, `{"note":"done"}`, http.StatusNoContent)
	expectCall(t, operator, http.MethodDelete, maintainedNode, `{"note":"again"}`, http.StatusNoContent)
	if got := haltSources(t, operator); !slices.Equal(got, []string{"p1_incident"}) {
		t.Errorf("halts after ending the maintenance = %v, want the incident", got)
	}
	if got := auditActionCount(t, pool, "dispatch.resumed") - resumedBefore; got != 1 {
		t.Errorf("dispatch.resumed events = %d, want one: ending nothing records nothing", got)
	}

	expectCall(t, operator, http.MethodPut, maintainedNode, `{"note":"replace it"}`, http.StatusOK)
	expectCall(t, operator, http.MethodDelete, "/admin/dispatch/halt", incidentBody, http.StatusNoContent)
	if got := haltSources(t, operator); !slices.Equal(got, []string{"maintenance"}) {
		t.Errorf("halts after lifting the incident = %v, want the maintenance", got)
	}
}

func TestAMaintenanceNoteAndProviderAreChecked(t *testing.T) {
	pool := isolatedAPIPool(t)
	a := newAPI(t, pool)
	haltHarness(t, a, pool)
	operator := maintenanceOperator(t, a, "operator-maintenance-input")
	longest := `{"note":"` + strings.Repeat("字", 1000) + `"}`
	tooLong := `{"note":"` + strings.Repeat("字", 1001) + `"}`

	for _, method := range []string{http.MethodPut, http.MethodDelete} {
		for _, body := range []string{`{}`, `{"note":"  "}`, tooLong} {
			expectCall(t, operator, method, maintainedNode, body, http.StatusBadRequest)
		}
	}
	expectCall(t, operator, http.MethodPut, "/admin/dispatch/maintenance/no_such_node", `{"note":"n"}`,
		http.StatusBadRequest)
	expectCall(t, operator, http.MethodDelete, "/admin/dispatch/maintenance/no_such_node", `{"note":"n"}`,
		http.StatusNoContent)
	expectCall(t, operator, http.MethodPut, maintainedNode, longest, http.StatusOK)
}

func TestAMaintenanceOnANodeThatLeftTheListStaysVisibleUntilEnded(t *testing.T) {
	pool := isolatedAPIPool(t)
	a := newAPI(t, pool)
	haltHarness(t, a, pool)
	operator := maintenanceOperator(t, a, "operator-maintenance-leftover")
	if _, err := (halt.Ledger{Pool: pool}).Declare(context.Background(), "retired_node", halt.Maintenance,
		"left the list", pgtype.UUID{}); err != nil {
		t.Fatal(err)
	}

	entries := maintenanceList(t, operator)
	if len(entries) != 2 || entries[1].Provider != "retired_node" || entries[1].Configured {
		t.Fatalf("maintenance list = %+v, want the leftover after the configured node", entries)
	}
	if entries[1].ResourcesOnNode != nil {
		t.Errorf("resources on an unconfigured node = %d, want absent", *entries[1].ResourcesOnNode)
	}
	expectBlockers(t, entries[1], "unreadable")

	expectCall(t, operator, http.MethodDelete, "/admin/dispatch/maintenance/retired_node", `{"note":"cleared"}`,
		http.StatusNoContent)
	onlyNode(t, operator)
}

func TestAnAttemptAlreadyOnAMaintainedNodeFinishesAndIsCleanedBeforeTheNodeIsRetirable(t *testing.T) {
	pool := isolatedAPIPool(t)
	a := newAPI(t, pool)
	fake, svc := haltHarness(t, a, pool)
	f := newFixture(t, a, pool, "alice-maintenance-drain")
	operator := maintenanceOperator(t, a, "operator-maintenance-drain")
	ctx := context.Background()
	ws := mustUUID(t, f.workspaceID)

	fake.Plan = providertest.Plan{StuckRunning: true}
	started := f.start(t)
	runID := mustUUID(t, started.RunID)
	if err := svc.Drive(ctx, ws, runID); !errors.Is(err, run.ErrTryAgainLater) {
		t.Fatalf("precondition: drive = %v, want the run still going", err)
	}
	expectCall(t, operator, http.MethodPut, maintainedNode, `{"note":"replace it"}`, http.StatusOK)
	expectBlockers(t, onlyNode(t, operator), "open_attempts", "uncleaned_runs", "resources_on_node")

	fake.Plan = providertest.Plan{}
	if err := driveThroughPolls(ctx, svc.Drive, ws, runID); err != nil {
		t.Fatalf("driving the attempt under maintenance: %v", err)
	}
	if _, view := f.getRun(t, started.RunID); view.Status != string(gen.RunStatusSucceeded) {
		t.Fatalf("run status = %q, want succeeded", view.Status)
	}
	expectBlockers(t, onlyNode(t, operator), "uncleaned_runs", "resources_on_node")

	if err := svc.CleanRun(ctx, ws, runID); err != nil {
		t.Fatalf("cleanup under maintenance: %v", err)
	}
	if fake.Destroys() != 1 {
		t.Errorf("destroys = %d, want the sandbox torn down under maintenance", fake.Destroys())
	}
	expectBlockers(t, onlyNode(t, operator))
}

type maintainedWhilePlacing struct {
	run.SandboxProvider
	t    *testing.T
	pool *pgxpool.Pool
}

func (p maintainedWhilePlacing) Capability(ctx context.Context) (run.ProviderCapability, error) {
	if _, err := (halt.Ledger{Pool: p.pool}).Declare(ctx, p.Name(), halt.Maintenance,
		"declared while a run was being placed", pgtype.UUID{}); err != nil {
		p.t.Error(err)
	}
	return p.SandboxProvider.Capability(ctx)
}

func TestAnAttemptTheBarrierRefusesGoesToTheNextProvider(t *testing.T) {
	pool := isolatedAPIPool(t)
	a := newAPI(t, pool)
	fake, svc := haltHarness(t, a, pool)
	f := newFixture(t, a, pool, "alice-maintenance-barrier")
	second := providertest.New("second_sandbox", "test-token")
	t.Cleanup(second.Close)
	started := f.start(t)
	runID := mustUUID(t, started.RunID)
	svc.Providers = run.NewRegistry(maintainedWhilePlacing{fake.Provider(), t, pool}, second.Provider())

	if err := driveThroughPolls(context.Background(), svc.Drive, mustUUID(t, f.workspaceID), runID); err != nil {
		t.Fatalf("driving the run: %v", err)
	}

	if fake.Dispatches() != 0 || second.Dispatches() != 1 {
		t.Errorf("dispatches = %d maintained, %d other; want 0 and 1", fake.Dispatches(), second.Dispatches())
	}
	if n := countRow(t, pool, `SELECT count(*) FROM run_attempts
		WHERE run_id = $1 AND provider = 'second_sandbox' AND attempt_number = 1`, runID); n != 1 {
		t.Errorf("first attempts on the other provider = %d, want 1", n)
	}
	if n := countRow(t, pool, "SELECT count(*) FROM run_attempts WHERE run_id = $1", runID); n != 1 {
		t.Errorf("attempts = %d, want the refusal to have inserted none", n)
	}
}

func TestARunWaitsWithoutUsingAnAttemptWhenTheBarrierLeavesNoProvider(t *testing.T) {
	pool := isolatedAPIPool(t)
	a := newAPI(t, pool)
	fake, svc := haltHarness(t, a, pool)
	f := newFixture(t, a, pool, "alice-maintenance-wait")
	operator := maintenanceOperator(t, a, "operator-maintenance-wait")
	ctx := context.Background()
	ws := mustUUID(t, f.workspaceID)
	started := f.start(t)
	runID := mustUUID(t, started.RunID)
	svc.Providers = run.NewRegistry(maintainedWhilePlacing{fake.Provider(), t, pool})

	if err := svc.Drive(ctx, ws, runID); !errors.Is(err, run.ErrTryAgainLater) {
		t.Fatalf("drive = %v, want the run told to wait", err)
	}
	if _, view := f.getRun(t, started.RunID); view.Status != string(gen.RunStatusQueued) {
		t.Fatalf("run status = %q, want queued", view.Status)
	}
	if n := countRow(t, pool, "SELECT count(*) FROM run_attempts WHERE run_id = $1", runID); n != 0 {
		t.Fatalf("attempts = %d, want none", n)
	}

	svc.Providers = run.NewRegistry(fake.Provider())
	expectCall(t, operator, http.MethodDelete, maintainedNode, `{"note":"node back"}`, http.StatusNoContent)
	if err := driveThroughPolls(ctx, svc.Drive, ws, runID); err != nil {
		t.Fatalf("driving after the maintenance ended: %v", err)
	}
	if n := countRow(t, pool,
		"SELECT count(*) FROM run_attempts WHERE run_id = $1 AND attempt_number = 1", runID); n != 1 {
		t.Errorf("first attempts = %d, want 1", n)
	}
}
