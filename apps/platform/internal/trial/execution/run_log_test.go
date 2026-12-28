package run

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"testing"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestARunsLogLineCanBeCorrelatedByRunAndProvider(t *testing.T) {
	var logged bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&logged, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })

	d := &driver{svc: &Service{}, cur: gen.Run{
		ID: pgtype.UUID{Bytes: [16]byte{15: 7}, Valid: true}, Provider: "sandbox_a",
	}}
	_ = d.waitForSlot()

	var line map[string]any
	if err := json.Unmarshal(logged.Bytes(), &line); err != nil {
		t.Fatalf("one JSON log line was expected, got %q: %v", logged.String(), err)
	}
	if line["run_id"] != "00000000-0000-0000-0000-000000000007" || line["provider"] != "sandbox_a" {
		t.Errorf("run_id = %v, provider = %v", line["run_id"], line["provider"])
	}
}
