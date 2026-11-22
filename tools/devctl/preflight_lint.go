package main

import (
	"fmt"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strings"
)

const lintReportTailLines = 30

var goLintCommand = []string{"golangci-lint", "run", "./..."}

func lintedGoModules() []string {
	modules := make([]string, len(complexityGateLintPaths))
	for i, lintPath := range complexityGateLintPaths {
		modules[i] = path.Dir(lintPath)
	}
	return modules
}

func committedLintProblems(root, rangeSpec string, command []string) (problems, warnings []string, err error) {
	var touched []string
	for _, module := range lintedGoModules() {
		names, err := gitOutput(root, "diff", "--name-only", rangeSpec, "--", module)
		if err != nil {
			return nil, nil, err
		}
		if len(lines(names)) > 0 {
			touched = append(touched, module)
		}
	}
	if len(touched) == 0 {
		return nil, nil, nil
	}
	if !commandInstalled(command[0]) {
		return nil, []string{fmt.Sprintf("%s changed but `%s` is not installed, so preflight did not lint it; CI will",
			strings.Join(touched, ", "), command[0])}, nil
	}
	for _, module := range touched {
		uncommitted, err := gitOutput(root, "diff", "--name-only", rangeEnd(rangeSpec), "--", module)
		if err != nil {
			return nil, nil, err
		}
		if len(lines(uncommitted)) > 0 {
			warnings = append(warnings, fmt.Sprintf("%s in the working tree differs from the pushed commit; golangci-lint ran on the working tree", module))
		}
		cmd := exec.Command(command[0], command[1:]...)
		cmd.Dir = filepath.Join(root, module)
		cmd.Env = append(os.Environ(), "GOOS=linux")
		output, runErr := cmd.CombinedOutput()
		if runErr != nil {
			problems = append(problems, fmt.Sprintf("`%s` in %s with GOOS=linux failed (%v):\n%s",
				strings.Join(command, " "), module, runErr, lastLines(string(output), lintReportTailLines)))
		}
	}
	return problems, warnings, nil
}
