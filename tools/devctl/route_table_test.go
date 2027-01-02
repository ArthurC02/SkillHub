package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestTheRealRouteTableAndTheContractAgree(t *testing.T) {
	t.Parallel()
	root, err := findRepoRoot()
	if err != nil {
		t.Fatal(err)
	}
	if problems := routeTableProblems(root); len(problems) > 0 {
		t.Fatalf("route table and %s disagree:\n%s", publicContractFile, strings.Join(problems, "\n"))
	}

	mounted, problems := mountedRoutes(root)
	if len(problems) > 0 {
		t.Fatalf("scanning the real route table reported problems: %v", problems)
	}
	if len(mounted) < routeTableFloor {
		t.Fatalf("scan found %d mounted routes, floor is %d", len(mounted), routeTableFloor)
	}

	found := false
	for _, pattern := range mounted {
		if pattern == "POST /internal/trace/{token}" {
			found = true
		}
	}
	if !found {
		t.Fatalf("the one constant-built pattern (trace.IngestPath) did not resolve to "+
			"POST /internal/trace/{token}; got %v", mounted)
	}
}

func writeRouteFixture(t *testing.T, extraRoute, extraOperation string) string {
	t.Helper()
	root := t.TempDir()
	var mounts strings.Builder

	var ops strings.Builder
	ops.WriteString("openapi: 3.1.0\npaths:\n")
	for i := 0; i < routeTableFloor+1; i++ {
		fmt.Fprintf(&mounts, "\tmux.HandleFunc(\"GET /r%d\", h.x)\n", i)
		fmt.Fprintf(&ops, "  /r%d:\n    get:\n      summary: r%d\n", i, i)
	}
	mounts.WriteString("\tmux.HandleFunc(\"POST \"+trace.IngestPath+\"{token}\", h.ingest)\n")
	ops.WriteString("  /internal/trace/{token}:\n    post:\n      summary: ingest\n")
	if extraRoute != "" {
		mounts.WriteString("\tmux.HandleFunc(\"" + extraRoute + "\", h.x)\n")
	}
	if extraOperation != "" {
		method, path, _ := strings.Cut(extraOperation, " ")
		ops.WriteString("  " + path + ":\n    " + strings.ToLower(method) + ":\n      summary: extra\n")
	}
	ops.WriteString("components:\n  schemas: {}\n")

	writeAt(t, root, routeTableSources[0], "package apiserver\n\nfunc NewRouter() {\n"+mounts.String()+"}\n")
	writeAt(t, root, routeTableSources[1], "package workspace\n\nfunc Mount() {\n}\n")
	writeAt(t, root, routePatternConstants["trace.IngestPath"].file,
		"package evidence\n\nconst IngestPath = \"/internal/trace/\"\n")
	writeAt(t, root, publicContractFile, ops.String())
	return root
}

func TestRouteTableAcceptsATreeWhereBothSidesAgree(t *testing.T) {
	t.Parallel()
	if problems := routeTableProblems(writeRouteFixture(t, "", "")); len(problems) != 0 {
		t.Fatalf("a matching pair was rejected: %v", problems)
	}
}

func TestRouteTableSpeaksInBothDirections(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name           string
		route, op      string
		want           string
		wantOccurrence int
	}{{
		name: "a route nobody documented",

		route: "GET /skills/{id}/undocumented",
		want:  `"GET /skills/{id}/undocumented" is mounted but has no operation`,
	}, {
		name: "an operation nobody mounts",
		op:   "DELETE /skills/{id}/ghost",
		want: `documents "DELETE /skills/{id}/ghost", which nothing mounts`,
	}} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			problems := routeTableProblems(writeRouteFixture(t, tc.route, tc.op))
			if len(problems) != 1 || !strings.Contains(problems[0], tc.want) {
				t.Fatalf("want exactly one problem containing %q, got %v", tc.want, problems)
			}
		})
	}
}

func TestARateLimitedRouteMustDeclareItsRefusal(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name      string
		responses string
		want      []string
	}{
		{"declares 429", "      responses:\n        \"429\": { $ref: \"#/components/responses/TooManyRequests\" }\n", nil},
		{"declares only 201", "      responses:\n        \"201\":\n          description: made\n",
			[]string{`"POST /limited" is rate limited`}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			root := writeRouteFixture(t, "", "")
			router := filepath.Join(root, filepath.FromSlash(routeTableSources[0]))
			contract := filepath.Join(root, filepath.FromSlash(publicContractFile))
			replaceIn(t, router, "}\n", "\tmux.HandleFunc(\"POST /limited\",\n\t\tlimited(d, \"r\", h.x))\n}\n")
			replaceIn(t, contract, "components:", "  /limited:\n    post:\n"+tc.responses+"components:")
			problems := routeTableProblems(root)
			if len(problems) != len(tc.want) {
				t.Fatalf("problems = %v, want %d", problems, len(tc.want))
			}
			for i, want := range tc.want {
				if !strings.Contains(problems[i], want) {
					t.Errorf("problem %q does not say %q", problems[i], want)
				}
			}
		})
	}
}

func replaceIn(t *testing.T, path, old, new string) {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), old) {
		t.Fatalf("%s holds no %q", path, old)
	}
	if err := os.WriteFile(path, []byte(strings.Replace(string(data), old, new, 1)), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestRouteTableSaysSoWhenItHasLostItsSubject(t *testing.T) {
	t.Parallel()
	t.Run("the mount scan matches nothing", func(t *testing.T) {
		t.Parallel()
		root := t.TempDir()
		writeAt(t, root, routeTableSources[0], "package apiserver\n\n// nothing mounts here any more\n")
		writeAt(t, root, routeTableSources[1], "package workspace\n")
		writeAt(t, root, publicContractFile, "paths:\n  /x:\n    get: {}\n")
		problems := routeTableProblems(root)
		if len(problems) != 1 || !strings.Contains(problems[0], "the scan is broken rather than the table shrunk") {
			t.Fatalf("an empty scan was accepted: %v", problems)
		}
	})
	t.Run("the contract scan matches nothing", func(t *testing.T) {
		t.Parallel()
		root := writeRouteFixture(t, "", "")
		writeAt(t, root, publicContractFile, "openapi: 3.1.0\ncomponents:\n  schemas: {}\n")
		problems := routeTableProblems(root)
		if len(problems) != 1 || !strings.Contains(problems[0], "has no operations under `paths:`") {
			t.Fatalf("a contract with no paths block was accepted: %v", problems)
		}
	})
	t.Run("a pattern built from an identifier nobody declared", func(t *testing.T) {
		t.Parallel()
		root := writeRouteFixture(t, "", "")
		writeAt(t, root, routeTableSources[1],
			"package workspace\n\nfunc Mount() {\n\tmux.HandleFunc(\"GET \"+someOtherPackage.Path, h.x)\n}\n")
		problems := routeTableProblems(root)
		if len(problems) != 1 || !strings.Contains(problems[0], "silently missing a route") {
			t.Fatalf("an unresolvable pattern was skipped instead of refused: %v", problems)
		}
	})
	t.Run("the resolved constant was deleted", func(t *testing.T) {
		t.Parallel()
		root := writeRouteFixture(t, "", "")
		writeAt(t, root, routePatternConstants["trace.IngestPath"].file,
			"package evidence\n\n// IngestPath used to live here.\n")
		problems := routeTableProblems(root)
		if len(problems) != 1 || !strings.Contains(problems[0], "no longer declares the constant IngestPath") {
			t.Fatalf("a deleted constant was resolved anyway: %v", problems)
		}
	})
}
