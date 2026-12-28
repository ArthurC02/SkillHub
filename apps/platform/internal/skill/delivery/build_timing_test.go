package packaging

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/prometheus/client_golang/prometheus/promhttp"

	identity "github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
)

func buildsTimed(t *testing.T, kind string) int {
	t.Helper()
	rec := httptest.NewRecorder()
	promhttp.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	prefix := `skillhub_package_build_duration_seconds_count{kind="` + kind + `"} `
	for _, line := range strings.Split(rec.Body.String(), "\n") {
		if value, ok := strings.CutPrefix(line, prefix); ok {
			n, err := strconv.Atoi(value)
			if err != nil {
				t.Fatal(err)
			}
			return n
		}
	}
	return 0
}

func TestASkillPackageBuildIsTimedEvenWhenItFails(t *testing.T) {
	before := buildsTimed(t, "skill")

	err := (&Service{Store: memberStore{}}).build(context.Background(), identity.Workspace{}, &Plan{})

	if err == nil {
		t.Fatal("a missing source package built")
	}
	if got := buildsTimed(t, "skill") - before; got != 1 {
		t.Fatalf("skill builds timed = %d, want 1", got)
	}
}

func TestAPluginPackageBuildIsTimedOnce(t *testing.T) {
	skills, plugins := buildsTimed(t, "skill"), buildsTimed(t, "plugin")

	pluginOfOneMember(t, nil)

	if got := buildsTimed(t, "plugin") - plugins; got != 1 {
		t.Errorf("plugin builds timed = %d, want 1", got)
	}
	if got := buildsTimed(t, "skill") - skills; got != 0 {
		t.Errorf("skill builds timed = %d, want 0", got)
	}
}
