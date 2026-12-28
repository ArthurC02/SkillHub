package catalog

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
)

type Understanding struct {
	VersionID     pgtype.UUID
	Summary       string
	TaskExamples  []string
	PromptVersion string
	GeneratedAt   pgtype.Timestamptz
}

func ReadUnderstanding(ctx context.Context, db gen.DBTX, workspaceID, skillID pgtype.UUID) (Understanding, bool, error) {
	row, err := gen.New(db).GetSkillEnrichment(ctx, gen.GetSkillEnrichmentParams{SkillID: skillID, WorkspaceID: workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return Understanding{}, false, nil
	}
	if err != nil {
		return Understanding{}, false, err
	}
	return understandingFrom(row), true, nil
}

func understandingFrom(row gen.GetSkillEnrichmentRow) Understanding {
	out := Understanding{
		VersionID: row.LatestVersionID, Summary: row.EnrichedSummary,
		TaskExamples: nonEmptyLines(row.TaskExamples), GeneratedAt: row.EnrichedAt,
	}
	if row.EnrichmentPromptVersion != nil {
		out.PromptVersion = *row.EnrichmentPromptVersion
	}
	return out
}
