package worker

import (
	"context"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/riverqueue/river"

	run "github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution"
)

func orphanScanFinishedValue(t *testing.T) float64 {
	t.Helper()
	families, err := prometheus.DefaultGatherer.Gather()
	if err != nil {
		t.Fatalf("gather metrics: %v", err)
	}
	for _, family := range families {
		if family.GetName() == "skillhub_orphan_scan_finished_total" {
			if len(family.GetMetric()) != 1 || family.GetMetric()[0].GetCounter() == nil {
				t.Fatalf("orphan scan finished metric = %v, want one counter", family)
			}
			return family.GetMetric()[0].GetCounter().GetValue()
		}
	}
	t.Fatal("orphan scan finished counter is not registered")
	return 0
}

func TestRunOrphanScanWorkerCountsEveryCompletedScanWithNoProviders(t *testing.T) {
	pool, err := pgxpool.New(context.Background(), "postgres://skillhub@127.0.0.1:1/skillhub?connect_timeout=1")
	if err != nil {
		t.Fatalf("pgxpool.New: %v", err)
	}
	t.Cleanup(pool.Close)
	worker := &RunOrphanScanWorker{Runs: &run.Service{Pool: pool, Providers: &run.Registry{}}}
	finished := orphanScanFinishedValue(t)

	for want := finished + 1; want <= finished+2; want++ {
		if err := worker.Work(context.Background(), &river.Job[RunOrphanScanArgs]{}); err != nil {
			t.Fatalf("Work: %v", err)
		}
		if got := orphanScanFinishedValue(t); got != want {
			t.Fatalf("finished scans = %v, want %v", got-finished, want-finished)
		}
	}
}

type waitingOrphanScanProvider struct {
	run.SandboxProvider
	entered chan struct{}
}

func (waitingOrphanScanProvider) Name() string { return "waiting" }

func (p waitingOrphanScanProvider) ListActive(ctx context.Context) (run.ProviderRunList, error) {
	close(p.entered)
	<-ctx.Done()
	return run.ProviderRunList{}, ctx.Err()
}

func TestRunOrphanScanWorkerCountsErroredScanOnlyAfterItReturns(t *testing.T) {
	pool, err := pgxpool.New(context.Background(), "postgres://skillhub@127.0.0.1:1/skillhub?connect_timeout=1")
	if err != nil {
		t.Fatalf("pgxpool.New: %v", err)
	}
	t.Cleanup(pool.Close)
	provider := waitingOrphanScanProvider{entered: make(chan struct{})}
	worker := &RunOrphanScanWorker{Runs: &run.Service{Pool: pool, Providers: &run.Registry{Providers: []run.SandboxProvider{provider}}}}
	finished := orphanScanFinishedValue(t)
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	result := make(chan error, 1)
	go func() { result <- worker.Work(ctx, &river.Job[RunOrphanScanArgs]{}) }()

	select {
	case <-provider.entered:
	case <-time.After(5 * time.Second):
		cancel()
		t.Fatal("provider did not enter ListActive")
	}
	if got := orphanScanFinishedValue(t); got != finished {
		cancel()
		t.Fatalf("finished scans while provider is still blocked = %v, want 0", got-finished)
	}
	cancel()
	select {
	case err := <-result:
		if err == nil || err.Error() != "orphan scan incomplete: waiting: context canceled" {
			t.Fatalf("Work error = %v, want the scan error to be preserved", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Work did not return after cancellation")
	}
	if got := orphanScanFinishedValue(t); got != finished+1 {
		t.Fatalf("finished scans after errored return = %v, want 1", got-finished)
	}
}
