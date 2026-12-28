package catalog

import (
	"reflect"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
)

func TestUnderstandingReportsTheDescribedVersionAndWhenItWasWritten(t *testing.T) {
	version := pgtype.UUID{Bytes: [16]byte{3}, Valid: true}
	at := pgtype.Timestamptz{Time: time.Date(2026, 8, 17, 9, 0, 0, 0, time.UTC), Valid: true}
	prompt := "enrich-skill/v9"

	got := understandingFrom(gen.GetSkillEnrichmentRow{
		Summary: "the author's words", EnrichedSummary: "the model's words", TaskExamples: "整理月報\n\nSummarise a ledger",
		EnrichmentPromptVersion: &prompt, EnrichedAt: at, LatestVersionID: version,
	})

	want := Understanding{
		VersionID: version, Summary: "the model's words", TaskExamples: []string{"整理月報", "Summarise a ledger"},
		PromptVersion: prompt, GeneratedAt: at,
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}
