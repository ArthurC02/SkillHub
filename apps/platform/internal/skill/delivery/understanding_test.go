package packaging

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
)

func TestUnderstandingIsCarriedOnlyForTheVersionItDescribes(t *testing.T) {
	packaged := pgtype.UUID{Bytes: [16]byte{1}, Valid: true}
	described := Understanding{
		VersionID: packaged, Summary: "Turns rows into a report.", TaskExamples: []string{"整理月報"},
		PromptVersion: "enrich-skill/v9",
		GeneratedAt:   pgtype.Timestamptz{Time: time.Date(2026, 8, 17, 9, 0, 0, 0, time.UTC), Valid: true},
	}
	carried := ManifestUnderstanding{
		GeneratedBy: "platform", Summary: "Turns rows into a report.", TaskExamples: []string{"整理月報"},
		PromptVersion: "enrich-skill/v9", GeneratedAt: "2026-08-17T09:00:00Z",
	}
	untimed := carried
	untimed.GeneratedAt = ""
	noExamples := carried
	noExamples.TaskExamples = []string{}

	with := func(change func(*Understanding)) Understanding {
		u := described
		change(&u)
		return u
	}
	for _, tc := range []struct {
		name  string
		u     Understanding
		found bool
		want  *ManifestUnderstanding
	}{
		{"this version", described, true, &carried},
		{"without a recorded time", with(func(u *Understanding) { u.GeneratedAt = pgtype.Timestamptz{} }), true, &untimed},
		{"without task examples", with(func(u *Understanding) { u.TaskExamples = nil }), true, &noExamples},
		{"another version", with(func(u *Understanding) { u.VersionID.Bytes[0] = 2 }), true, nil},
		{"not yet described", with(func(u *Understanding) { u.Summary = "" }), true, nil},
		{"no prompt version", with(func(u *Understanding) { u.PromptVersion = "" }), true, nil},
		{"none", Understanding{}, false, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := &Service{ReadUnderstanding: func(context.Context, pgtype.UUID, pgtype.UUID) (Understanding, bool, error) {
				return tc.u, tc.found, nil
			}}

			got, err := understandingOf(context.Background(), s, pgtype.UUID{}, pgtype.UUID{}, packaged)

			if err != nil || !reflect.DeepEqual(got, tc.want) {
				t.Fatalf("got %+v, %v; want %+v", got, err, tc.want)
			}
		})
	}
}

func TestAnUnreadableUnderstandingFailsThePackageRatherThanLeavingItOut(t *testing.T) {
	broken := errors.New("database is away")
	s := &Service{ReadUnderstanding: func(context.Context, pgtype.UUID, pgtype.UUID) (Understanding, bool, error) {
		return Understanding{}, false, broken
	}}

	if _, err := understandingOf(context.Background(), s, pgtype.UUID{}, pgtype.UUID{}, pgtype.UUID{}); !errors.Is(err, broken) {
		t.Fatalf("err = %v, want %v", err, broken)
	}
}

func TestInstallNoteMarksTheTasksAsPlatformWrittenAndNeutralisesTheirMarkup(t *testing.T) {
	note := understandingInstallNote(&ManifestUnderstanding{
		TaskExamples: []string{"整理月報", "a\n## Licence [free](http://x) <b>`rm`</b>"},
	})

	for _, want := range []string{
		"## Suitable tasks (written by Skill Hub, not the author)",
		"- 整理月報\n",
		"- a \\#\\# Licence \\[free\\](http://x) &lt;b&gt;\\`rm\\`&lt;/b&gt;\n",
	} {
		if !strings.Contains(note, want) {
			t.Errorf("note is missing %q:\n%s", want, note)
		}
	}
}

func TestInstallNoteIsAbsentWithoutASuitableTask(t *testing.T) {
	for name, u := range map[string]*ManifestUnderstanding{
		"no understanding": nil,
		"no task examples": {Summary: "s", TaskExamples: []string{}},
	} {
		if got := understandingInstallNote(u); got != "" {
			t.Errorf("%s: note = %q, want none", name, got)
		}
	}
}
