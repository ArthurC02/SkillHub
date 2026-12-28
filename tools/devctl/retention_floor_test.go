package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func writeRetention(t *testing.T, retention, env string) string {
	t.Helper()
	return writeRetentionFull(t, retention, manifestSQL, env)
}

func writeRetentionFull(t *testing.T, retention, sql, env string) string {
	t.Helper()
	root := t.TempDir()
	write := func(rel, body string) {
		path := filepath.Join(root, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write(runArtifactRetentionPackage+"/job.go", retention)
	write(runArtifactRetentionPackage+"/job_test.go", "package run\n\nimport \"time\"\n\nconst runArtifactRetention = time.Hour\n")
	write("db/queries/runs.sql", sql)
	write(envExampleDoc, env)
	return root
}

func retentionGo(expr string) string {
	return "package run\n\nimport \"time\"\n\n" +
		"// The retention used to be declared as 999 * 24 * time.Hour and this sentence has outlived it.\n" +
		"const runArtifactRetention = " + expr + "\n"
}

const longEnough = "121 * 24 * time.Hour"

const manifestSQL = "-- name: InsertRunArtifact :exec\n" +
	"INSERT INTO artifacts (workspace_id, run_id, kind, file_name, object_key, expires_at)\n" +
	"VALUES (@workspace_id, @run_id, 'run_output', @file_name, @object_key, @expires_at);\n"

const allFloorsMet = "METRICS_ADDR=\n" +
	"# Trace event retention.\n" +
	"TRACE_RETENTION=2160h\n" +
	"DOWNLOAD_ARTIFACT_RETENTION=720h\n" +
	"ANALYTICS_RETENTION=4320h\n" +
	"RUN_QUOTA=off\n"

func TestRetentionFloorAcceptsATreeWhereBothFloorsAreMet(t *testing.T) {
	t.Parallel()
	root := writeRetention(t, retentionGo(longEnough), allFloorsMet)
	if problems := retentionFloorProblems(root); len(problems) != 0 {
		t.Fatalf("a tree meeting both floors was rejected: %v", problems)
	}
}

func TestRetentionFloorReadsTheConstantHoweverItsArithmeticIsWritten(t *testing.T) {
	t.Parallel()
	for _, expr := range []string{"121 * 24 * time.Hour", "(121 * 24) * time.Hour", "2904 * time.Hour", "174240 * time.Minute"} {
		root := writeRetention(t, retentionGo(expr), allFloorsMet)
		if problems := retentionFloorProblems(root); len(problems) != 0 {
			t.Fatalf("%s: %v", expr, problems)
		}
		if _, retention, _ := runArtifactRetention(root); retention != 121*24*time.Hour {
			t.Fatalf("%s read as %v, want 121 days", expr, retention)
		}
	}
}

func TestRetentionFloorSpeaksForEachOfTheTwoRules(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, retention, env, want string
	}{{
		name:      "rule 2: run artifact below the re-evaluation window",
		retention: "30 * 24 * time.Hour",
		env:       allFloorsMet,
		want:      "rule 2 requires Run Artifact retention",
	}, {
		name:      "rule 2: one hour under the re-evaluation window",
		retention: "2903 * time.Hour",
		env:       allFloorsMet,
		want:      "rule 2 requires Run Artifact retention",
	}, {
		name:      "rule 3: analytics below one complete funnel",
		retention: longEnough,
		env:       strings.Replace(allFloorsMet, "ANALYTICS_RETENTION=4320h", "ANALYTICS_RETENTION=720h", 1),
		want:      "rule 3 requires analytics retention",
	}, {
		name:      "rule 3: one hour under the funnel floor",
		retention: longEnough,
		env:       strings.Replace(allFloorsMet, "ANALYTICS_RETENTION=4320h", "ANALYTICS_RETENTION=4319h", 1),
		want:      "rule 3 requires analytics retention",
	}} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			root := writeRetentionFull(t, retentionGo(tc.retention), manifestSQL, tc.env)
			problems := retentionFloorProblems(root)
			if len(problems) != 1 || !strings.Contains(problems[0], tc.want) {
				t.Fatalf("want exactly one problem containing %q, got %v", tc.want, problems)
			}
		})
	}
}

func TestRetentionFloorAcceptsAnalyticsRetainedLongerThanTheFunnelFloor(t *testing.T) {
	t.Parallel()
	longer := strings.Replace(allFloorsMet, "ANALYTICS_RETENTION=4320h", "ANALYTICS_RETENTION=4344h", 1)
	root := writeRetention(t, retentionGo(longEnough), longer)
	if problems := retentionFloorProblems(root); len(problems) != 0 {
		t.Fatalf("analytics kept one day above the funnel floor was rejected: %v", problems)
	}
}

var retentionFloorLongEnoughGo = retentionGo(longEnough)

type retentionFloorMissingSubjectCase struct {
	name, retention, sql, env, want string
}

func runRetentionFloorMissingSubjectCases(t *testing.T, cases []retentionFloorMissingSubjectCase) {
	t.Helper()
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			sql := tc.sql
			if sql == "" {
				sql = manifestSQL
			}
			problems := retentionFloorProblems(writeRetentionFull(t, tc.retention, sql, tc.env))
			if len(problems) == 0 || !strings.Contains(strings.Join(problems, "\n"), tc.want) {
				t.Fatalf("want a problem containing %q, got %v", tc.want, problems)
			}
		})
	}
}

func TestRetentionFloorSaysSoWhenTheGoConstantLosesItsSubject(t *testing.T) {
	t.Parallel()
	runRetentionFloorMissingSubjectCases(t, []retentionFloorMissingSubjectCase{
		{
			name:      "no retention constant at all",
			retention: "package run\n",
			env:       allFloorsMet, want: "has lost its subject",
		},
		{
			name:      "the SQL stamps a retention of its own again",
			retention: retentionFloorLongEnoughGo,
			sql: "-- name: InsertRunArtifact :exec\n" +
				"INSERT INTO artifacts (workspace_id, run_id, kind, expires_at)\n" +
				"VALUES (@workspace_id, @run_id, 'run_output', now() + interval '90 days');\n",
			env: allFloorsMet, want: "there are now two authors of it",
		},
		{
			name:      "the SQL adds a deployment parameter to now()",
			retention: retentionFloorLongEnoughGo,
			sql: "-- name: InsertRunArtifact :exec\n" +
				"INSERT INTO artifacts (workspace_id, run_id, kind, expires_at)\n" +
				"VALUES (@workspace_id, @run_id, 'run_output', now() + @retention);\n",
			env: allFloorsMet, want: "there are now two authors of it",
		},
		{
			name:      "two declarations of the constant",
			retention: retentionFloorLongEnoughGo + "\nconst runArtifactRetention = 30 * 24 * time.Hour\n",
			env:       allFloorsMet, want: "there are now two authors of it",
		},
		{
			name:      "the constant is no longer arithmetic on literals",
			retention: "package run\n\nconst runArtifactRetention = retentionFromEnvironment\n",
			env:       allFloorsMet, want: "something other than a positive product",
		},
	})
}

func TestRetentionFloorSaysSoWhenAnEnvFloorLosesItsSubject(t *testing.T) {
	t.Parallel()
	runRetentionFloorMissingSubjectCases(t, []retentionFloorMissingSubjectCase{
		{
			name:      "TRACE_RETENTION is gone",
			retention: retentionFloorLongEnoughGo,
			env:       strings.Replace(allFloorsMet, "TRACE_RETENTION=2160h\n", "", 1),
			want:      "no longer assigns TRACE_RETENTION",
		},
		{
			name:      "ANALYTICS_RETENTION is gone",
			retention: retentionFloorLongEnoughGo,
			env:       strings.Replace(allFloorsMet, "ANALYTICS_RETENTION=4320h\n", "", 1),
			want:      "no longer assigns ANALYTICS_RETENTION",
		},
		{
			name:      "two assignments of one window",
			retention: retentionFloorLongEnoughGo,
			env:       allFloorsMet + "TRACE_RETENTION=1h\n",
			want:      "cannot have two values",
		},
	})
}

func TestRetentionFloorSaysSoOnAnEmptyTree(t *testing.T) {
	t.Parallel()
	if problems := retentionFloorProblems(t.TempDir()); len(problems) == 0 {
		t.Fatal("an empty tree was accepted")
	}
}

func TestRetentionFloorIgnoresCommentsAndTests(t *testing.T) {
	t.Parallel()
	source := "package run\n\nimport \"time\"\n\n" +
		"// const runArtifactRetention = 30 * 24 * time.Hour\n" +
		"const runArtifactRetention = 121 * 24 * time.Hour\n"
	root := writeRetention(t, source, allFloorsMet)
	if problems := retentionFloorProblems(root); len(problems) != 0 {
		t.Fatalf("a comment or a test file voted on the value: %v", problems)
	}
}

func TestTheRealRetentionFloorsAreMet(t *testing.T) {
	t.Parallel()
	root, err := findRepoRoot()
	if err != nil {
		t.Fatal(err)
	}
	if problems := retentionFloorProblems(root); len(problems) > 0 {
		t.Fatalf("%s", strings.Join(problems, "\n"))
	}

	if _, artifact, where := runArtifactRetention(root); artifact <= 0 {
		t.Errorf("run artifact retention read as %v from %q", artifact, where)
	}
	for _, name := range []string{"TRACE_RETENTION", "ANALYTICS_RETENTION"} {
		if _, d := envRetention(root, name); d <= 0 {
			t.Errorf("%s read as %v", name, d)
		}
	}
}
