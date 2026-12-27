package apiserver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	trace "github.com/ArthurC02/skillhub/apps/platform/internal/trial/evidence"
)

func TestTraceIngestServerErrorLogUsesRoutePatternAndOmitsRequestSecrets(t *testing.T) {
	pool, err := pgxpool.New(context.Background(), "postgres://skillhub@127.0.0.1:1/skillhub")
	if err != nil {
		t.Fatalf("pgxpool.New: %v", err)
	}
	t.Cleanup(pool.Close)

	now := time.Now().UTC()
	signer := &trace.Signer{Secret: []byte("trace-log-test-secret")}
	app, err := NewApp(Config{
		Pool: pool, TraceSigner: signer, AnalyticsRetention: time.Hour,
	})
	if err != nil {
		t.Fatalf("NewApp: %v", err)
	}
	app.TraceSvc.ReadIngestRunState = func(context.Context, pgtype.UUID) (trace.IngestRunState, bool, error) {
		return trace.IngestRunState{}, false, errors.New("test run state unavailable")
	}
	app.Deps.Analytics.Svc.Now = func() time.Time { return now }

	runID := pgtype.UUID{Bytes: [16]byte{1}, Valid: true}
	fakeToken := signer.Mint(runID, 1, now)
	if fakeToken == "" {
		t.Fatal("the trace signer did not mint a token")
	}
	const (
		querySecret  = "query-secret"
		headerSecret = "header-secret"
		bodySecret   = "body-secret"
		cookieSecret = "0123456789abcdef0123456789abcdef"
	)
	body := `[{"private":"` + bodySecret + `"}]`
	req := httptest.NewRequest(http.MethodPost, "/internal/trace/"+fakeToken+"?private="+querySecret, strings.NewReader(body))
	req.Header.Set("X-Private", headerSecret)
	req.AddCookie(&http.Cookie{Name: "sh_analytics", Value: cookieSecret})
	req.AddCookie(&http.Cookie{Name: "sh_analytics_visit", Value: now.Format("2006-01-02")})

	var logged bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&logged, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })

	w := httptest.NewRecorder()
	app.Handler().ServeHTTP(w, req)
	if w.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500: %s", w.Code, w.Body.String())
	}

	var record map[string]any
	if err := json.Unmarshal(bytes.TrimSpace(logged.Bytes()), &record); err != nil {
		t.Fatalf("decode server error log: %v; log=%q", err, logged.String())
	}
	for key, want := range map[string]any{
		"method": http.MethodPost,
		"route":  "POST /internal/trace/{token}",
		"status": float64(http.StatusInternalServerError),
	} {
		if got := record[key]; got != want {
			t.Errorf("log %s = %v, want %v; log=%q", key, got, want, logged.String())
		}
	}
	for _, secret := range []string{fakeToken, querySecret, headerSecret, bodySecret, cookieSecret} {
		if strings.Contains(logged.String(), secret) {
			t.Errorf("log contains request secret %q: %s", secret, logged.String())
		}
	}
}
