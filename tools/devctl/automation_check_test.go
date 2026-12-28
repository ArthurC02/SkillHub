package main

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestDocumentCheckerRosterIsComplete(t *testing.T) {
	t.Parallel()
	want := []string{
		"depguard-deny", "service-construction", "identifier-order", "one-number", "sandbox-node-facts", "gvisor-pins", "query-owner", "query-scope", "skill-line", "sql-logic",
		"context-map", "doc-identifier", "backlog-tally",
		"baseline-tally", "immutability-proof", "requirement-test-matrix", "retention-floor", "sdk-version", "single-data-layer",

		"require-db-guard",

		"require-objstore-guard",
		"isolation-level",
		"domain-vocabulary",
		"run-status-sql",
		"route-table", "requirement-refs", "purge-schedule", "timeout-budget",
		"image-version", "embedding-dims", "goldenset-mirror", "model-wire-boundary",

		"capability-table", "env-declared",

		"doc-links",
		"doc-prose",
		"adr-citations",

		"dependency-policy",
		"harness",
		"comment-budget",
		"domain-memory",
		"complexity-exemptions",
		"architecture-budget",
		"transaction-callbacks",
		"wiring-interactions",
		"vocabulary-synonyms",
		"contract-length-units",
		"python-ratchet",
		"characterization-main",
		"allow-list-changes",
	}
	got := make([]string, 0, len(want))
	for _, checker := range documentCheckers() {
		got = append(got, checker.name)
	}
	slices.Sort(want)
	slices.Sort(got)
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("the checker roster changed: got [%s], want [%s]. "+
			"Adding a checker means adding it here; removing one means saying so here too",
			strings.Join(got, ", "), strings.Join(want, ", "))
	}
}

func TestDomainMemoryProblemsRejectsAnyFailedVerification(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "docs", "domain-memory"), 0o755); err != nil {
		t.Fatal(err)
	}
	original := domainMemoryTool
	t.Cleanup(func() { domainMemoryTool = original })
	domainMemoryTool = func(_ string, args ...string) (string, error) {
		if args[0] == "verify-evidence" {
			return "stale citation", errors.New("failed")
		}
		return "valid", nil
	}

	problems := domainMemoryProblems(root)
	if len(problems) != 1 || !strings.Contains(problems[0], "verify-evidence: stale citation") {
		t.Fatalf("problems = %v, want the failed evidence verification", problems)
	}
}

func TestDomainMemoryProblemsSaysWhyACheckCouldNotRun(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "docs", "domain-memory"), 0o755); err != nil {
		t.Fatal(err)
	}
	original := domainMemoryTool
	t.Cleanup(func() { domainMemoryTool = original })
	domainMemoryTool = func(_ string, _ ...string) (string, error) {
		return "", errors.New(`exec: "uv": executable file not found in $PATH`)
	}

	problems := domainMemoryProblems(root)
	if len(problems) != 4 {
		t.Fatalf("problems = %v, want one per check", problems)
	}
	for _, problem := range problems {
		if !strings.Contains(problem, "executable file not found") {
			t.Errorf("problem %q reports a failure without naming its cause", problem)
		}
	}
}

func writeAutomationCheckRepoScanFixture(t *testing.T, root string) {
	t.Helper()
	writeTestFile(t, root, "Taskfile.yml", "version: \"3\"\ntasks:\n")
	writeTestFile(t, root, "AGENTS.md", "AGENTS 導覽：`NoSuchSymbolAnywhere` 早就被刪掉了。\n"+
		"見 [規則](./docs/rules/missing.md)。\n"+
		"而那正是  修好的那個形狀。\n")
	writeTestFile(t, root, "apps/platform/.golangci.yml", "version: \"2\"\n")
	writeTestFile(t, root, contextMapDoc, "packages:\n")
	writeTestFile(t, root, registryContextsFile+".json", `{"contexts": []}`)
	writeTestFile(t, root, dependencyPoliciesFile+".json", `{"dependencies": []}`)
	writeTestFile(t, root, "tools/sample/test_sample_characterization.py",
		"if __name__ == \"__main__\":\n    pass\n\ndef test_never_collected():\n    pass\n")
}

func writeAutomationCheckGeneratedCodeFixture(t *testing.T, root string) {
	t.Helper()
	writeTestFile(t, root, genDirRelative+"/fake.sql.go", `package gen

import "context"

type Queries struct{}

func (q *Queries) CreateUser(ctx context.Context, arg CreateUserParams) (User, error) {
	return User{}, nil
}
func (q *Queries) GetUser(ctx context.Context, id int64) (User, error) {
	return User{}, nil
}
func (q *Queries) DeleteUser(ctx context.Context, id int64) error {
	return nil
}

type CreateUserParams struct{ Email string }
type User struct{ ID int64 }
`)
	writeTestFile(t, root, "apps/platform/internal/fake/mem.go", `package fake

import (
	"context"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
)

type memQueries struct{}

func (m *memQueries) CreateUser(ctx context.Context, arg gen.CreateUserParams) (gen.User, error) {
	return gen.User{}, nil
}
func (m *memQueries) GetUser(ctx context.Context, id int64) (gen.User, error) {
	return gen.User{}, nil
}
func (m *memQueries) DeleteUser(ctx context.Context, id int64) error {
	return nil
}
`)
}

func writeAutomationCheckProductCodeFixture(t *testing.T, root string) {
	t.Helper()
	writeTestFile(t, root, "apps/platform/budgets.go",
		"package x\n\nconst t = 135 * time.Second // budget-over: nothing.PAIRS_WITH_THIS\n")
	writeTestFile(t, root, "apps/platform/internal/fake/decided.go",
		"package fake\n\nimport _ \""+modelWirePackage+"\"\n\n// Decided in R-74.\nvar decided = true\n")
	writeTestFile(t, root, "apps/platform/internal/fake/length.go",
		"package fake\n\nimport limits \""+contractLimitsImport+"\"\n\nvar tooLong = len(\"x\") > limits.NoteMaxLength\n")
	writeTestFile(t, root, "apps/platform/internal/fake/main_test.go", `package fake

import (
	"os"
	"testing"
)

func TestMain(m *testing.M) {
	if os.Getenv("SKILLHUB_TEST_DATABASE_URL") == "" {
		return
	}
	os.Exit(m.Run())
}
`)
}

func writeAutomationCheckDocsFixture(t *testing.T, root string) {
	t.Helper()
	writeTestFile(t, root, ".claude/skills/x/SKILL.md", "---\nname: x\ndescription: y\n---\n\n見 docs/plans/04。\n")
	writeTestFile(t, root, ".claude/workflows/x.js", "export const meta = { name: 'x', description: 'y' }\nawait agent('go')\n")
	writeTestFile(t, root, "docs/domain-memory/not-a-registry", "")
}

func TestAutomationCheckRunsEveryChecker(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeAutomationCheckRepoScanFixture(t, root)
	writeAutomationCheckGeneratedCodeFixture(t, root)
	writeAutomationCheckProductCodeFixture(t, root)
	writeAutomationCheckDocsFixture(t, root)

	var out bytes.Buffer
	if err := automationCheck(root, &out); err == nil {
		t.Fatal("a repo missing every input was accepted")
	}
	report := out.String()

	for _, checker := range documentCheckers() {
		t.Run(checker.name, func(t *testing.T) {
			problems := checker.check(root)
			if len(problems) == 0 {
				t.Fatalf("%s reported nothing on a broken tree, so the wiring assertion below proves nothing",
					checker.name)
			}
			label := checker.name + ": "
			if strings.Contains(report, label+label) {
				t.Fatalf("%s is named twice on a report line", checker.name)
			}
			for _, problem := range problems {
				if !hasReportLine(report, statusFail+" "+label, problem) {
					t.Fatalf("%s is not wired into automationCheck under its own name: no %q line ends with %q",
						checker.name, statusFail+" "+label, problem)
				}
			}
		})
	}
}

func TestRunCheckersReportsInRosterOrderWhateverOrderTheyFinish(t *testing.T) {
	t.Parallel()
	if runtime.NumCPU() < 2 {
		t.Skip("needs two checkers running at once to make the second finish first")
	}
	secondDone := make(chan struct{})
	checkers := []namedChecker{
		{"first", func(string) []string {
			select {
			case <-secondDone:
				return []string{"from first"}
			case <-time.After(10 * time.Second):
				return []string{"first never saw second finish: checkers ran one at a time"}
			}
		}},
		{"second", func(string) []string { defer close(secondDone); return []string{"from second"} }},
		{"third", func(string) []string { return nil }},
	}
	got := runCheckers("root", checkers)
	want := [][]string{{"from first"}, {"from second"}, nil}
	if len(got) != len(want) {
		t.Fatalf("got %d results, want %d", len(got), len(want))
	}
	for i := range want {
		if !slices.Equal(got[i], want[i]) {
			t.Fatalf("result %d = %q, want %q", i, got[i], want[i])
		}
	}
}

func TestTaskDescriptionsFindsMissingDescriptions(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "Taskfile.yml")
	contents := `version: "3"
tasks:
  documented:
    desc: Safe task
    cmd: echo ok
  missing:
    cmd: echo hidden
`
	if err := os.WriteFile(path, []byte(contents), 0o600); err != nil {
		t.Fatal(err)
	}
	tasks, err := taskDescriptions(path)
	if err != nil {
		t.Fatal(err)
	}
	if tasks["documented"] != "Safe task" {
		t.Fatalf("documented description = %q", tasks["documented"])
	}
	if description, ok := tasks["missing"]; !ok || description != "" {
		t.Fatalf("missing task was not detected: %#v", tasks)
	}
}

func hasReportLine(report, prefix, problem string) bool {
	for _, line := range strings.Split(report, "\n") {
		if strings.HasPrefix(line, prefix) && strings.HasSuffix(line, problem) {
			return true
		}
	}
	return false
}
