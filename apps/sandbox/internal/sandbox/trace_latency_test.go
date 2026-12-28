package sandbox

import (
	"context"
	"encoding/json"
	"log/slog"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

type liveTraceDriver struct {
	Driver
	written atomic.Pointer[[]byte]
}

func (d *liveTraceDriver) WorkloadDone(context.Context, string) (bool, error) { return false, nil }

func (d *liveTraceDriver) ReadTrace(_ context.Context, _ string, offset int64) ([]byte, bool, error) {
	raw := d.written.Load()
	if raw == nil || offset >= int64(len(*raw)) {
		return nil, false, nil
	}
	return (*raw)[offset:], false, nil
}

type countingSink struct{ events atomic.Int64 }

func (s *countingSink) Push(_ context.Context, _ string, events []json.RawMessage) error {
	s.events.Add(int64(len(events)))
	return nil
}

func TestAnEventWrittenWhileTheRunIsLiveReachesIngestionWithinASecond(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		drv, sink := &liveTraceDriver{}, &countingSink{}
		m := NewManager(drv, Config{Provider: "test", Slots: 1}, slog.New(slog.DiscardHandler)).WithTrace(sink, nil)
		m.runs["run-1"] = &entry{traceURL: "http://platform/trace"}
		stop := m.startTraceCollector("run-1")
		defer stop()
		synctest.Wait()

		event := []byte(`{"event_id":"e-1"}` + "\n")
		drv.written.Store(&event)
		time.Sleep(time.Second)
		synctest.Wait()

		if got := sink.events.Load(); got != 1 {
			t.Fatalf("events ingested one second after being written = %d, want 1", got)
		}
	})
}
