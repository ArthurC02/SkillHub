package run

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution/halt"
)

var (
	errLockFailed   = errors.New("lock failed")
	errUnreadable   = errors.New("unreadable")
	errInsertFailed = errors.New("insert reached")
)

type scriptedDB struct {
	mu            sync.Mutex
	statements    []string
	lockErr       error
	checkErr      error
	workErr       error
	maintained    bool
	openAttempts  int32
	uncleanedRuns int32
}

type scriptedRow func(dest ...any) error

func (r scriptedRow) Scan(dest ...any) error { return r(dest...) }

func (db *scriptedDB) note(sql string) string {
	db.mu.Lock()
	defer db.mu.Unlock()
	name := strings.Fields(sql)[2]
	db.statements = append(db.statements, name)
	return name
}

func (db *scriptedDB) Exec(_ context.Context, sql string, _ ...any) (pgconn.CommandTag, error) {
	db.note(sql)
	return pgconn.CommandTag{}, db.lockErr
}

func (db *scriptedDB) Query(context.Context, string, ...any) (pgx.Rows, error) {
	return nil, errUnreadable
}

func (db *scriptedDB) QueryRow(_ context.Context, sql string, _ ...any) pgx.Row {
	switch db.note(sql) {
	case "IsProviderUnderMaintenance":
		return scriptedRow(func(dest ...any) error {
			*dest[0].(*bool) = db.maintained
			return db.checkErr
		})
	case "GetProviderOpenWork":
		return scriptedRow(func(dest ...any) error {
			*dest[0].(*int32), *dest[1].(*int32) = db.openAttempts, db.uncleanedRuns
			return db.workErr
		})
	default:
		return scriptedRow(func(...any) error { return errInsertFailed })
	}
}

func TestAnAttemptIsInsertedOnlyAfterTheBarrierAdmitsItsProvider(t *testing.T) {
	lock, check := "LockDispatchHaltTargetShared", "IsProviderUnderMaintenance"
	for _, tc := range []struct {
		what       string
		db         *scriptedDB
		want       error
		statements []string
	}{
		{"under maintenance", &scriptedDB{maintained: true}, halt.ErrUnderMaintenance, []string{lock, check}},
		{"the lock cannot be taken", &scriptedDB{lockErr: errLockFailed}, errLockFailed, []string{lock}},
		{"the maintenance cannot be read", &scriptedDB{checkErr: errUnreadable}, errUnreadable, []string{lock, check}},
		{"not under maintenance", &scriptedDB{}, errInsertFailed, []string{lock, check, "CreateRunAttempt"}},
	} {
		t.Run(tc.what, func(t *testing.T) {
			r := &Run{attempts: []gen.RunAttempt{{Provider: "alpha"}}}

			err := writeAttemptStarted(t.Context(), runTx{q: gen.New(tc.db)}, r, 0, AttemptStarted{})

			if !errors.Is(err, tc.want) || !slices.Equal(tc.db.statements, tc.statements) {
				t.Errorf("err = %v, statements = %v; want %v after %v", err, tc.db.statements, tc.want, tc.statements)
			}
		})
	}
}

func holding(provider string, source halt.Source) gen.DispatchHalt {
	return gen.DispatchHalt{Provider: provider, Source: string(source), Reason: "r"}
}

func emptyNodeWork() nodeWork {
	return nodeWork{configured: true, openAttempts: new(0), uncleanedRuns: new(0), resourcesOnNode: new(0)}
}

func TestANodeIsRetirableOnlyWhenEveryFactWasReadAndNoneBlocks(t *testing.T) {
	maintained := holding("alpha", halt.Maintenance)
	for _, tc := range []struct {
		what   string
		halts  []gen.DispatchHalt
		change func(*nodeWork)
		want   []string
	}{
		{what: "emptied", halts: []gen.DispatchHalt{maintained}, want: []string{}},
		{what: "not in maintenance", want: []string{"not_in_maintenance"}},
		{what: "another node in maintenance", halts: []gen.DispatchHalt{holding("beta", halt.Maintenance)}, want: []string{"not_in_maintenance"}},
		{what: "an incident alone", halts: []gen.DispatchHalt{holding("alpha", halt.Incident)}, want: []string{"not_in_maintenance", "incident_held"}},
		{what: "an incident on the node", halts: []gen.DispatchHalt{maintained, holding("alpha", halt.Incident)}, want: []string{"incident_held"}},
		{what: "an incident on the pool", halts: []gen.DispatchHalt{maintained, holding(halt.Pool, halt.Incident)}, want: []string{"incident_held"}},
		{what: "a capacity halt on the node", halts: []gen.DispatchHalt{maintained, holding("alpha", halt.OrphanThreshold)}, want: []string{}},
		{what: "an open attempt", halts: []gen.DispatchHalt{maintained}, change: func(w *nodeWork) { w.openAttempts = new(1) }, want: []string{"open_attempts"}},
		{what: "an uncleaned run", halts: []gen.DispatchHalt{maintained}, change: func(w *nodeWork) { w.uncleanedRuns = new(1) }, want: []string{"uncleaned_runs"}},
		{what: "a resource on the node", halts: []gen.DispatchHalt{maintained}, change: func(w *nodeWork) { w.resourcesOnNode = new(1) }, want: []string{"resources_on_node"}},
		{what: "attempts unreadable", halts: []gen.DispatchHalt{maintained}, change: func(w *nodeWork) { w.openAttempts = nil }, want: []string{"unreadable"}},
		{what: "runs unreadable", halts: []gen.DispatchHalt{maintained}, change: func(w *nodeWork) { w.uncleanedRuns = nil }, want: []string{"unreadable"}},
		{what: "node unreadable", halts: []gen.DispatchHalt{maintained}, change: func(w *nodeWork) { w.resourcesOnNode = nil }, want: []string{"unreadable"}},
	} {
		t.Run(tc.what, func(t *testing.T) {
			work := emptyNodeWork()
			if tc.change != nil {
				tc.change(&work)
			}

			got := maintenanceOf("alpha", halt.StateOf(tc.halts...), work)

			if !slices.Equal(got.Blockers, tc.want) || got.Retirable != (len(tc.want) == 0) {
				t.Errorf("blockers = %v retirable = %v, want %v", got.Blockers, got.Retirable, tc.want)
			}
		})
	}
}

func TestAFactThatWasNotReadIsAbsentFromTheAnswerRatherThanZero(t *testing.T) {
	body, err := json.Marshal(maintenanceOf("alpha", halt.StateOf(), nodeWork{}))
	if err != nil {
		t.Fatal(err)
	}
	want := `{"provider":"alpha","configured":false,"retirable":false,"blockers":["not_in_maintenance","unreadable"]}`
	if string(body) != want {
		t.Errorf("body = %s, want %s", body, want)
	}
}

func TestTheListNamesConfiguredProvidersInOrderThenLeftoverMaintenances(t *testing.T) {
	state := halt.StateOf(
		holding("gone", halt.Maintenance), holding("beta", halt.Maintenance),
		holding("removed_but_only_halted", halt.Incident), holding(halt.Pool, halt.Incident),
	)

	got := maintenanceNames([]string{"alpha", "beta"}, state)

	if want := []string{"alpha", "beta", "gone"}; !slices.Equal(got, want) {
		t.Errorf("names = %v, want %v", got, want)
	}
}

type inventoryNode struct {
	destroyRecorder
	list func(context.Context) (ProviderRunList, error)
}

func (n *inventoryNode) ListActive(ctx context.Context) (ProviderRunList, error) { return n.list(ctx) }

func listing(runs []ProviderRun, err error) func(context.Context) (ProviderRunList, error) {
	return func(context.Context) (ProviderRunList, error) { return ProviderRunList{Runs: runs}, err }
}

func unanswering(ctx context.Context) (ProviderRunList, error) {
	<-ctx.Done()
	return ProviderRunList{}, ctx.Err()
}

func describe(count *int) string {
	body, _ := json.Marshal(count)
	return string(body)
}

func TestWhatANodeHoldsIsUnknownUnlessItAnsweredWithAList(t *testing.T) {
	for _, tc := range []struct {
		what string
		list func(context.Context) (ProviderRunList, error)
		want string
	}{
		{"an empty list", listing([]ProviderRun{}, nil), "0"},
		{"two runs", listing(make([]ProviderRun, 2), nil), "2"},
		{"an error", listing([]ProviderRun{}, errUnreadable), "null"},
		{"an answer without a list", listing(nil, nil), "null"},
		{"no answer", unanswering, "null"},
	} {
		t.Run(tc.what, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 50*time.Millisecond)
			defer cancel()

			got := readNodeResources(ctx, &inventoryNode{destroyRecorder: destroyRecorder{name: "alpha"}, list: tc.list})

			if describe(got) != tc.want {
				t.Errorf("resources = %s, want %s", describe(got), tc.want)
			}
		})
	}
}

func TestAskingANodeWhatItHoldsIsBounded(t *testing.T) {
	var remaining time.Duration
	node := &inventoryNode{list: func(ctx context.Context) (ProviderRunList, error) {
		if deadline, ok := ctx.Deadline(); ok {
			remaining = time.Until(deadline)
		}
		return ProviderRunList{Runs: []ProviderRun{}}, nil
	}}

	readNodeResources(context.Background(), node)

	if remaining <= 0 || remaining > 5*time.Second {
		t.Errorf("time allowed = %v, want a deadline of at most 5s", remaining)
	}
}

func TestOpenWorkThatCannotBeReadIsUnknownAndLeavesTheNodesAnswer(t *testing.T) {
	node := &inventoryNode{list: listing([]ProviderRun{}, nil)}
	for _, tc := range []struct {
		what                      string
		db                        *scriptedDB
		open, uncleaned, resource string
	}{
		{"readable", &scriptedDB{openAttempts: 2, uncleanedRuns: 3}, "2", "3", "0"},
		{"unreadable", &scriptedDB{workErr: errUnreadable}, "null", "null", "0"},
	} {
		t.Run(tc.what, func(t *testing.T) {
			got := readNodeWork(t.Context(), gen.New(tc.db), "alpha", node)

			if !got.configured || describe(got.openAttempts) != tc.open ||
				describe(got.uncleanedRuns) != tc.uncleaned || describe(got.resourcesOnNode) != tc.resource {
				t.Errorf("work = open %s uncleaned %s resources %s",
					describe(got.openAttempts), describe(got.uncleanedRuns), describe(got.resourcesOnNode))
			}
		})
	}
}

func TestNodesAreAskedTogetherAndAnsweredInTheOrderNamed(t *testing.T) {
	var asked sync.WaitGroup
	asked.Add(2)
	node := func(name string, held int) *inventoryNode {
		return &inventoryNode{destroyRecorder: destroyRecorder{name: name}, list: func(ctx context.Context) (ProviderRunList, error) {
			asked.Done()
			both := make(chan struct{})
			go func() { asked.Wait(); close(both) }()
			select {
			case <-both:
				return ProviderRunList{Runs: make([]ProviderRun, held)}, nil
			case <-ctx.Done():
				return ProviderRunList{}, ctx.Err()
			}
		}}
	}
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()

	views := maintenanceViews(ctx, gen.New(&scriptedDB{}), NewRegistry(node("alpha", 1), node("beta", 2)),
		halt.StateOf(), []string{"alpha", "beta"})

	got := []string{views[0].Provider, describe(views[0].ResourcesOnNode), views[1].Provider, describe(views[1].ResourcesOnNode)}
	if want := []string{"alpha", "1", "beta", "2"}; !slices.Equal(got, want) {
		t.Errorf("views = %v, want %v", got, want)
	}
}

func TestCleanupUnderMaintenanceIsHeldOnlyByAnIncident(t *testing.T) {
	maintained := holding("alpha", halt.Maintenance)
	for _, tc := range []struct {
		what  string
		state halt.State
		held  bool
	}{
		{"maintenance alone", halt.StateOf(maintained), false},
		{"maintenance and an incident", halt.StateOf(maintained, holding("alpha", halt.Incident)), true},
	} {
		t.Run(tc.what, func(t *testing.T) {
			sandbox := &destroyRecorder{name: "alpha"}
			s := &Service{Providers: NewRegistry(sandbox)}

			failures, held := s.releaseAttempt(t.Context(), attemptInSandbox("alpha"), tc.state)

			if held != tc.held || len(failures) != 0 || (len(sandbox.destroyed) == 0) != tc.held {
				t.Errorf("held = %v failures = %v destroyed = %v", held, failures, sandbox.destroyed)
			}
		})
	}
}

func TestARunWaitsWhenEveryProviderIsUnderMaintenance(t *testing.T) {
	state := halt.StateOf(holding("alpha", halt.Maintenance), holding("beta", halt.Maintenance))
	registry := NewRegistry(&destroyRecorder{name: "alpha"}, &destroyRecorder{name: "beta"})

	_, err := registry.Place(t.Context(), Requirements{}, lostProviders(nil, state.Halts()))

	if !errors.Is(err, ErrNoSandboxAvailableYet) {
		t.Errorf("err = %v, want ErrNoSandboxAvailableYet", err)
	}
}
