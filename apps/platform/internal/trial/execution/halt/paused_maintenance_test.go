package halt

import (
	"testing"
	"time"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
)

func sourcedRow(source Source, provider string, declared int, lifted *int) gen.DispatchHalt {
	row := haltRow(provider, declared, lifted)
	row.Source = string(source)
	return row
}

func TestPausedWithinCountsMaintenanceLikeAnyOtherStop(t *testing.T) {
	providers := []string{"a", "b"}
	for _, tc := range []struct {
		name string
		rows []gen.DispatchHalt
		want time.Duration
	}{
		{"every provider under maintenance, overlapping for ten minutes", []gen.DispatchHalt{
			sourcedRow(Maintenance, "a", 0, at(20)), sourcedRow(Maintenance, "b", 10, at(30)),
		}, 10 * time.Minute},
		{"maintenance on one provider and a halt on the other", []gen.DispatchHalt{
			sourcedRow(Maintenance, "a", 5, nil), haltRow("b", 10, at(25)),
		}, 15 * time.Minute},
		{"a maintenance and a halt on one provider leave the other free", []gen.DispatchHalt{
			sourcedRow(Maintenance, "a", 0, nil), haltRow("a", 0, nil),
		}, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := pausedWithin(tc.rows, providers, minute(0), minute(40)); got != tc.want {
				t.Errorf("paused = %v, want %v", got, tc.want)
			}
		})
	}
}
