package apiserver

import (
	"net/http"
	"testing"

	identity "github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/httpx"
	"github.com/ArthurC02/skillhub/apps/platform/internal/product/learning"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/publishing"
)

func TestTheLoginEntryAndItsCallbackShareOneLimit(t *testing.T) {
	h := NewRouter(Deps{
		Auth:       &identity.Handler{Service: &identity.Service{}, AppURL: "http://app.example"},
		Analytics:  &analytics.Handler{Svc: &analytics.Service{}},
		Publishing: &publishing.Handler{},
		Limits:     httpx.NewRateLimiter(60, 2),
	})

	for i, step := range []struct {
		path string
		want int
	}{
		{"/auth/github/login", http.StatusSeeOther},
		{"/auth/github/callback", http.StatusSeeOther},
		{"/auth/github/login", http.StatusTooManyRequests},
		{"/auth/github/callback", http.StatusTooManyRequests},
	} {
		if got := serveTimed(h, http.MethodGet, step.path); got.Code != step.want {
			t.Errorf("request %d to %s answered %d, want %d", i+1, step.path, got.Code, step.want)
		}
	}
}
