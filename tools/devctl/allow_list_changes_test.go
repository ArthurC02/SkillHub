package main

import (
	"encoding/json"
	"strings"
	"testing"
)

type allowListDoc map[string]any

func allowListFixture() allowListDoc {
	return allowListDoc{
		"sources":  map[string]any{"repo": map[string]any{"url": "https://example.invalid/r", "license": "MIT"}},
		"skills":   []any{map[string]any{"name": "alpha", "source_id": "repo", "category": "data"}},
		"rejected": []any{map[string]any{"url": "https://example.invalid/x", "skill": "beta", "reason": "no license"}},
		"changes":  []any{},
	}
}

func (d allowListDoc) bytes(t *testing.T) []byte {
	t.Helper()
	data, err := json.Marshal(d)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func (d allowListDoc) fingerprints(t *testing.T) map[string]string {
	t.Helper()
	var list allowList
	if err := json.Unmarshal(d.bytes(t), &list); err != nil {
		t.Fatal(err)
	}
	listed, _ := list.entries()
	return listed
}

func (d allowListDoc) record(t *testing.T, action, key string) map[string]any {
	t.Helper()
	_, entry, _ := strings.Cut(d.fingerprints(t)[key], " ")
	record := map[string]any{
		"action": action, "skill": key, "entry": entry,
		"nominated_by": "someone", "date": "2030-01-31", "reason": "because", "category": "data",
	}
	d["changes"] = append(d["changes"].([]any), record)
	return record
}

func (d allowListDoc) first(list string) map[string]any { return d[list].([]any)[0].(map[string]any) }

func (d allowListDoc) addSkill(name string) {
	d["skills"] = append(d["skills"].([]any), map[string]any{"name": name, "source_id": "repo", "category": "data"})
}

const rejectedKey = "https://example.invalid/x#beta"

func TestAllowListChanges(t *testing.T) {
	t.Parallel()
	source := func(d allowListDoc) map[string]any { return d["sources"].(map[string]any)["repo"].(map[string]any) }
	cases := []struct {
		name  string
		edit  func(t *testing.T, d allowListDoc)
		wants []string
	}{
		{"the listed entries need no record", func(*testing.T, allowListDoc) {}, nil},
		{"a new skill", func(_ *testing.T, d allowListDoc) { d.addSkill("gamma") },
			[]string{`gamma is new or changed without a change record: append one to changes with "action": "add"`}},
		{"a new skill with its record", func(t *testing.T, d allowListDoc) {
			d.addSkill("gamma")
			d.record(t, "add", "gamma")
		}, nil},
		{"a changed skill", func(_ *testing.T, d allowListDoc) { d.first("skills")["category"] = "writing" },
			[]string{"alpha is new or changed"}},
		{"a changed skill with its record", func(t *testing.T, d allowListDoc) {
			d.first("skills")["category"] = "writing"
			d.record(t, "add", "alpha")
		}, nil},
		{"a changed source licence", func(_ *testing.T, d allowListDoc) { source(d)["license"] = "Proprietary" },
			[]string{"alpha is new or changed"}},
		{"a change after the recorded one", func(t *testing.T, d allowListDoc) {
			d.first("skills")["category"] = "writing"
			d.record(t, "add", "alpha")
			d.first("skills")["category"] = "documents"
		}, []string{"alpha is new or changed"}},
		{"a reject record does not admit a skill", func(t *testing.T, d allowListDoc) {
			d.addSkill("gamma")
			d.record(t, "reject", "gamma")
		}, []string{"gamma is new or changed"}},
		{"a removed skill", func(_ *testing.T, d allowListDoc) { d["skills"] = []any{} },
			[]string{`alpha was removed without a change record: append one to changes with "action": "withdraw"`}},
		{"a removed skill with its record", func(t *testing.T, d allowListDoc) {
			d.record(t, "withdraw", "alpha")
			d["skills"] = []any{}
		}, nil},
		{"a withdrawn skill put back unchanged", func(t *testing.T, d allowListDoc) { d.record(t, "withdraw", "alpha") },
			[]string{"alpha is new or changed"}},
		{"a changed rejection", func(_ *testing.T, d allowListDoc) { d.first("rejected")["reason"] = "other" },
			[]string{rejectedKey + ` is new or changed without a change record: append one to changes with "action": "reject"`}},
		{"a changed rejection with its record", func(t *testing.T, d allowListDoc) {
			d.first("rejected")["reason"] = "other"
			d.record(t, "reject", rejectedKey)
		}, nil},
		{"a lifted rejection", func(_ *testing.T, d allowListDoc) { d["rejected"] = []any{} },
			[]string{rejectedKey + " was removed"}},
		{"a name listed twice", func(_ *testing.T, d allowListDoc) { d.addSkill("alpha") },
			[]string{"alpha is listed twice"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			baseline := allowListFixture().fingerprints(t)
			doc := allowListFixture()
			tc.edit(t, doc)
			requireProblems(t, allowListChangeProblems(doc.bytes(t), baseline), tc.wants)
		})
	}
}

func TestAllowListChangeRecordFields(t *testing.T) {
	t.Parallel()
	cases := []struct{ field, value, want string }{
		{"nominated_by", "  ", "nominated_by is required"},
		{"reason", "", "reason is required"},
		{"date", "", "date must be YYYY-MM-DD"},
		{"date", "2030-02-30", "date must be YYYY-MM-DD"},
		{"category", "", "category must be"},
		{"category", "other", "category must be"},
		{"action", "change", "action must be"},
	}
	for _, tc := range cases {
		t.Run(tc.field+"="+tc.value, func(t *testing.T) {
			t.Parallel()
			baseline := allowListFixture().fingerprints(t)
			doc := allowListFixture()
			record := doc.record(t, "add", "alpha")
			record[tc.field] = tc.value
			problems := allowListChangeProblems(doc.bytes(t), baseline)
			if !strings.Contains(strings.Join(problems, "\n"), "changes[0] (alpha): "+tc.want) {
				t.Fatalf("problems = %q, want the record refused for %q", problems, tc.want)
			}
		})
	}
}

func TestAllowListUnreadableFileIsAProblem(t *testing.T) {
	t.Parallel()
	requireProblems(t, allowListProblems(t.TempDir()), []string{allowListFile})
	requireProblems(t, allowListChangeProblems([]byte("{"), nil), []string{allowListFile})
}

func requireProblems(t *testing.T, problems, wants []string) {
	t.Helper()
	if len(problems) != len(wants) {
		t.Fatalf("problems = %q, want %d", problems, len(wants))
	}
	for i, want := range wants {
		if !strings.Contains(problems[i], want) {
			t.Fatalf("problems[%d] = %q, want it to contain %q", i, problems[i], want)
		}
	}
}
