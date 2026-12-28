package packaging

import (
	"context"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
)

const understandingAuthor = "platform"

type Understanding struct {
	VersionID     pgtype.UUID
	Summary       string
	TaskExamples  []string
	PromptVersion string
	GeneratedAt   pgtype.Timestamptz
}

type ManifestUnderstanding struct {
	GeneratedBy   string   `json:"generated_by"`
	Summary       string   `json:"summary"`
	TaskExamples  []string `json:"task_examples"`
	PromptVersion string   `json:"prompt_version"`
	GeneratedAt   string   `json:"generated_at,omitempty"`
}

func understandingOf(ctx context.Context, s *Service, workspaceID, skillID, versionID pgtype.UUID) (*ManifestUnderstanding, error) {
	u, found, err := s.ReadUnderstanding(ctx, workspaceID, skillID)
	if err != nil || !found || u.VersionID != versionID || u.Summary == "" || u.PromptVersion == "" {
		return nil, err
	}
	out := &ManifestUnderstanding{
		GeneratedBy: understandingAuthor, Summary: u.Summary,
		TaskExamples: append([]string{}, u.TaskExamples...), PromptVersion: u.PromptVersion,
	}
	if u.GeneratedAt.Valid {
		out.GeneratedAt = pgconv.RFC3339(u.GeneratedAt)
	}
	return out, nil
}

var markdownNeutraliser = strings.NewReplacer(
	`\`, `\\`, "`", "\\`", "*", `\*`, "_", `\_`, "[", `\[`, "]", `\]`, "#", `\#`, "|", `\|`,
	"<", "&lt;", ">", "&gt;",
)

func oneLineOfPlainText(s string) string {
	return markdownNeutraliser.Replace(strings.Join(strings.Fields(s), " "))
}

func understandingInstallNote(u *ManifestUnderstanding) string {
	if u == nil || len(u.TaskExamples) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString("\n## Suitable tasks (written by Skill Hub, not the author)\n\n" +
		"Skill Hub's model wrote this list after reading this version. It is not the author's description, and no task was run to check it.\n\n")
	for _, example := range u.TaskExamples {
		fmt.Fprintf(&b, "- %s\n", oneLineOfPlainText(example))
	}
	return b.String()
}
