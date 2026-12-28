package apiserver

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/prometheus/client_golang/prometheus/promhttp"

	identity "github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/product/learning"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/publishing"
)

func timedCount(t *testing.T, route string) int {
	t.Helper()
	rec := httptest.NewRecorder()
	promhttp.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	prefix := `skillhub_http_request_duration_seconds_count{route="` + route + `"} `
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

func serveTimed(h http.Handler, method, path string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(method, path, nil))
	return rec
}

func TestTheRouterTimesARequestUnderItsMatchedRoute(t *testing.T) {
	h := NewRouter(Deps{
		Auth:       &identity.Handler{},
		Analytics:  &analytics.Handler{Svc: &analytics.Service{}},
		Publishing: &publishing.Handler{},
	})
	before := timedCount(t, "GET /healthz")

	serveTimed(h, http.MethodGet, "/healthz")

	if got := timedCount(t, "GET /healthz") - before; got != 1 {
		t.Fatalf("GET /healthz observations = %d, want 1", got)
	}
}

func TestARequestIsLabelledByRoutePatternOrAsUnmatched(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /skills/{id}/runs", func(http.ResponseWriter, *http.Request) {})
	h := timedRoutes(mux, mux)
	matched, unmatched := timedCount(t, "POST /skills/{id}/runs"), timedCount(t, "unmatched")

	serveTimed(h, http.MethodPost, "/skills/first/runs")
	serveTimed(h, http.MethodPost, "/skills/second/runs")
	serveTimed(h, http.MethodGet, "/no/such/path")
	serveTimed(h, http.MethodDelete, "/skills/first/runs")

	if got := timedCount(t, "POST /skills/{id}/runs") - matched; got != 2 {
		t.Errorf("route pattern observations = %d, want 2", got)
	}
	if got := timedCount(t, "unmatched") - unmatched; got != 2 {
		t.Errorf("unmatched observations = %d, want 2", got)
	}
}

func TestAStreamingResponseFlushesAndIsNotTimed(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /stream", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.(http.Flusher).Flush()
	})
	before := timedCount(t, "GET /stream")

	rec := serveTimed(timedRoutes(mux, mux), http.MethodGet, "/stream")

	if !rec.Flushed {
		t.Error("the stream did not flush")
	}
	if got := timedCount(t, "GET /stream") - before; got != 0 {
		t.Errorf("stream observations = %d, want 0", got)
	}
}
