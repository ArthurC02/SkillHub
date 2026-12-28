package apiserver

import (
	"net/http"
	"time"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/metrics"
)

const unmatchedRoute = "unmatched"

func timedRoutes(mux *http.ServeMux, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		_, route := mux.Handler(r)
		next.ServeHTTP(w, r)
		if w.Header().Get("Content-Type") == "text/event-stream" {
			return
		}
		if route == "" {
			route = unmatchedRoute
		}
		metrics.ObserveSince(metrics.HTTPDuration.WithLabelValues(route), start)
	})
}
