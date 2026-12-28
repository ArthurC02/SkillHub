package main

import (
	"bytes"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

var (
	passingLint = []string{"git", "--version"}
	failingLint = []string{"git", "skillhub-no-such-subcommand"}
	missingLint = []string{"skillhub-no-such-linter"}
)

func lintRepo(t *testing.T) (gitRepo, string) {
	t.Helper()
	repo := newGitRepo(t)
	repo.commit(t, map[string]string{
		"README.md":               "x\n",
		"tools/devctl/main.go":    "package main\n",
		"apps/platform/main.go":   "package main\n",
		"tools/devctl-extra/a.go": "package a\n",
	})
	return repo, repo.head(t)
}

func TestLintDoesNotRunWhenThePushLeavesEveryGoModuleAlone(t *testing.T) {
	t.Parallel()
	repo, base := lintRepo(t)
	repo.commit(t, map[string]string{"README.md": "y\n", "tools/devctl-extra/a.go": "package b\n"})
	problems, warnings, err := committedLintProblems(repo.root, base+"..HEAD", failingLint)
	if err != nil || len(problems) != 0 || len(warnings) != 0 {
		t.Fatalf("a push outside the linted modules ran the linter: %v %v %v", problems, warnings, err)
	}
}

func TestAFailingLintBlocksThePushAndNamesTheModule(t *testing.T) {
	t.Parallel()
	repo, base := lintRepo(t)
	repo.commit(t, map[string]string{"tools/devctl/main.go": "package main\n\nfunc f() {}\n"})
	problems, warnings, err := committedLintProblems(repo.root, base+"..HEAD", failingLint)
	if err != nil || len(warnings) != 0 || len(problems) != 1 ||
		!strings.Contains(problems[0], "in tools/devctl with GOOS=linux failed") || !strings.Contains(problems[0], "skillhub-no-such-subcommand") {
		t.Fatalf("a failing lint did not block the push: %v %v %v", problems, warnings, err)
	}
}

func TestLintRunsOncePerTouchedModuleInTheGateOrder(t *testing.T) {
	t.Parallel()
	repo, base := lintRepo(t)
	repo.commit(t, map[string]string{"tools/devctl/main.go": "package main\n\nfunc f() {}\n", "apps/platform/main.go": "package main\n\nfunc g() {}\n"})
	problems, _, err := committedLintProblems(repo.root, base+"..HEAD", failingLint)
	if err != nil {
		t.Fatal(err)
	}
	var modules []string
	for _, problem := range problems {
		modules = append(modules, strings.Fields(strings.SplitN(problem, " in ", 2)[1])[0])
	}
	if want := []string{"apps/platform", "tools/devctl"}; !reflect.DeepEqual(modules, want) {
		t.Fatalf("linted %v, want %v", modules, want)
	}
}

func TestDeletingAGoFileStillLintsItsModule(t *testing.T) {
	t.Parallel()
	repo, base := lintRepo(t)
	repo.git(t, "rm", "-q", "tools/devctl/main.go")
	repo.git(t, "commit", "-q", "-m", "delete")
	problems, _, err := committedLintProblems(repo.root, base+"..HEAD", failingLint)
	if err != nil || len(problems) != 1 {
		t.Fatalf("a deletion went unlinted: %v %v", problems, err)
	}
}

func TestPassingLintLetsThePushThrough(t *testing.T) {
	t.Parallel()
	repo, base := lintRepo(t)
	repo.commit(t, map[string]string{"tools/devctl/main.go": "package main\n\nfunc f() {}\n"})
	problems, warnings, err := committedLintProblems(repo.root, base+"..HEAD", passingLint)
	if err != nil || len(problems) != 0 || len(warnings) != 0 {
		t.Fatalf("a passing lint blocked the push: %v %v %v", problems, warnings, err)
	}
}

func TestAMissingLinterWarnsInsteadOfBlocking(t *testing.T) {
	t.Parallel()
	repo, base := lintRepo(t)
	repo.commit(t, map[string]string{"tools/devctl/main.go": "package main\n\nfunc f() {}\n"})
	problems, warnings, err := committedLintProblems(repo.root, base+"..HEAD", missingLint)
	if err != nil || len(problems) != 0 || len(warnings) != 1 || !strings.Contains(warnings[0], "tools/devctl changed but `skillhub-no-such-linter` is not installed") {
		t.Fatalf("a missing linter was not a warning: %v %v %v", problems, warnings, err)
	}
}

func TestLintWarnsWhenItRunsOnAWorkingTreeThatIsNotThePushedCommit(t *testing.T) {
	t.Parallel()
	repo, base := lintRepo(t)
	repo.commit(t, map[string]string{"tools/devctl/main.go": "package main\n\nfunc f() {}\n"})
	writeAt(t, repo.root, "tools/devctl/main.go", "package main\n\nfunc g() {}\n")
	problems, warnings, err := committedLintProblems(repo.root, base+"..HEAD", passingLint)
	if err != nil || len(problems) != 0 || len(warnings) != 1 || !strings.Contains(warnings[0], "tools/devctl in the working tree differs") {
		t.Fatalf("a working tree that differs from the pushed commit went unmentioned: %v %v %v", problems, warnings, err)
	}
}

func TestLintBuildsForLinuxWhateverTheHostIs(t *testing.T) {
	t.Setenv("GOOS", "windows")
	repo := newGitRepo(t)
	repo.commit(t, map[string]string{"tools/devctl/go.mod": "module probe\n\ngo 1.22\n", "tools/devctl/a.go": "package probe\n"})
	base := repo.head(t)
	repo.commit(t, map[string]string{"tools/devctl/linux.go": "//go:build linux\n\npackage probe\n", "tools/devctl/a.go": "//go:build linux\n\npackage probe\n"})
	problems, _, err := committedLintProblems(repo.root, base+"..HEAD", []string{"go", "list", "."})
	if err != nil || len(problems) != 0 {
		t.Fatalf("lint did not build the linux-only files: %v %v", problems, err)
	}
}

func TestPreflightRunsTheLintStepOnThePushedRange(t *testing.T) {
	git, err := exec.LookPath("git")
	if err != nil {
		t.Fatal("git is required for this test")
	}
	repo, base := lintRepo(t)
	repo.commit(t, map[string]string{"tools/devctl/main.go": "package main\n\nfunc f() {}\n", runtimeDockerfile: "FROM scratch\n"})
	t.Setenv("PATH", filepath.Dir(git))
	if commandInstalled(goLintCommand[0]) {
		t.Skipf("%s sits beside git, so PATH cannot hide it", goLintCommand[0])
	}
	var out bytes.Buffer
	if _, err := committedProblems(repo.root, base+"..HEAD", &out); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(out.String(), "tools/devctl changed but `golangci-lint` is not installed") {
		t.Fatalf("preflight skipped the lint step on a push that changed a Go module:\n%s", out.String())
	}
}
