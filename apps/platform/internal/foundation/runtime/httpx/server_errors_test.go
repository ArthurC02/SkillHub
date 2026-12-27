package httpx

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

func TestOnlyAServerErrorIsLoggedWithItsRoute(t *testing.T) {
	for _, tc := range []struct {
		name    string
		status  int
		wantLog bool
	}{
		{"server error", http.StatusInternalServerError, true},
		{"unavailable", http.StatusServiceUnavailable, true},
		{"last client error", 499, false},
		{"refusal", http.StatusForbidden, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var logged bytes.Buffer
			previous := slog.Default()
			slog.SetDefault(slog.New(slog.NewTextHandler(&logged, nil)))
			t.Cleanup(func() { slog.SetDefault(previous) })

			mux := http.NewServeMux()
			mux.Handle("GET /skills/{id}", LogServerErrors(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				WriteError(w, tc.status, "message")
			})))
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/skills/abc", nil))

			if w.Code != tc.status {
				t.Fatalf("status = %d, want %d passed through", w.Code, tc.status)
			}
			if got := strings.Contains(logged.String(), "route=\"GET /skills/{id}\""); got != tc.wantLog {
				t.Errorf("matched route logged = %v, want %v: %q", got, tc.wantLog, logged.String())
			}
			if tc.wantLog && (!strings.Contains(logged.String(), "method=GET") || !strings.Contains(logged.String(), "status="+strconv.Itoa(tc.status))) {
				t.Errorf("log does not report method and status: %q", logged.String())
			}
		})
	}
}

func TestServerErrorLogOmitsRequestSecrets(t *testing.T) {
	t.Run("matched credential route", func(t *testing.T) {
		mux := http.NewServeMux()
		mux.Handle("POST /internal/trace/{token}", LogServerErrors(serverErrorHandler()))
		assertServerErrorLogOmitsRequestSecrets(t, mux, http.MethodPost, "/internal/trace/fake-token-secret?private=query-secret", "POST /internal/trace/{token}")
	})
	t.Run("unmatched non-mux handler", func(t *testing.T) {
		assertServerErrorLogOmitsRequestSecrets(t, LogServerErrors(serverErrorHandler()), http.MethodGet, "/private-path-secret?private=query-secret", "unmatched")
	})
}

func serverErrorHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		WriteError(w, http.StatusInternalServerError, "message")
	})
}

func assertServerErrorLogOmitsRequestSecrets(t *testing.T, h http.Handler, method, requestURI, wantRoute string) {
	t.Helper()
	var logged bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&logged, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })

	req := httptest.NewRequest(method, requestURI, nil)
	req.Header.Set("X-Private", "header-secret")
	req.AddCookie(&http.Cookie{Name: "private-cookie", Value: "cookie-secret"})
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", w.Code)
	}

	got := logged.String()
	var record map[string]any
	if err := json.Unmarshal(bytes.TrimSpace(logged.Bytes()), &record); err != nil {
		t.Fatalf("decode server error log: %v; log=%q", err, got)
	}
	for field, want := range map[string]any{"method": method, "route": wantRoute, "status": float64(http.StatusInternalServerError)} {
		if record[field] != want {
			t.Errorf("log %s = %v, want %v; log=%q", field, record[field], want, got)
		}
	}
	for _, secret := range []string{"fake-token-secret", "private-path-secret", "query-secret", "header-secret", "cookie-secret"} {
		if strings.Contains(got, secret) {
			t.Errorf("log contains request secret %q: %q", secret, got)
		}
	}
}

func TestAStreamBehindTheServerErrorLogStillFlushes(t *testing.T) {
	h := LogServerErrors(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		f, ok := w.(http.Flusher)
		if !ok {
			t.Fatal("the wrapped writer can no longer flush")
		}
		_, _ = w.Write([]byte("data: 1\n\n"))
		f.Flush()
	}))
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/stream", nil))
	if !w.Flushed {
		t.Error("a flush through the wrapper never reached the client")
	}
}

func TestServerErrorLogUsesTheFinalStatusSentToTheClient(t *testing.T) {
	for _, tc := range []struct {
		name      string
		handler   http.HandlerFunc
		wantCode  int
		wantError bool
	}{
		{"informational then server error", func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusEarlyHints)
			w.WriteHeader(http.StatusServiceUnavailable)
		}, http.StatusServiceUnavailable, true},
		{"write then server error header", func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte("ok"))
			w.WriteHeader(http.StatusInternalServerError)
		}, http.StatusOK, false},
		{"flush then server error header", func(w http.ResponseWriter, _ *http.Request) {
			w.(http.Flusher).Flush()
			w.WriteHeader(http.StatusInternalServerError)
		}, http.StatusOK, false},
		{"duplicate final header", func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusServiceUnavailable)
			w.WriteHeader(http.StatusOK)
		}, http.StatusServiceUnavailable, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var logged bytes.Buffer
			previous := slog.Default()
			slog.SetDefault(slog.New(slog.NewTextHandler(&logged, nil)))
			t.Cleanup(func() { slog.SetDefault(previous) })

			wrapped := LogServerErrors(tc.handler)
			done := make(chan struct{})
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				wrapped.ServeHTTP(w, r)
				close(done)
			}))
			defer server.Close()
			response, err := http.Get(server.URL)
			if err != nil {
				t.Fatal(err)
			}
			response.Body.Close()
			<-done
			if response.StatusCode != tc.wantCode {
				t.Fatalf("client status = %d, want %d", response.StatusCode, tc.wantCode)
			}
			if got := strings.Contains(logged.String(), "request failed on the server"); got != tc.wantError {
				t.Fatalf("logged server error = %v, want %v: %q", got, tc.wantError, logged.String())
			}
			if tc.wantError && !strings.Contains(logged.String(), "status=503") {
				t.Fatalf("log does not report final status 503: %q", logged.String())
			}
		})
	}
}

type plainResponseWriter struct{ http.ResponseWriter }

func TestFlushWithoutFlusherDoesNotHideALaterServerError(t *testing.T) {
	var logged bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logged, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })

	w := httptest.NewRecorder()
	LogServerErrors(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.(http.Flusher).Flush()
		w.WriteHeader(http.StatusInternalServerError)
	})).ServeHTTP(plainResponseWriter{w}, httptest.NewRequest(http.MethodGet, "/", nil))

	if w.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want %d", w.Code, http.StatusInternalServerError)
	}
	if !strings.Contains(logged.String(), "status=500") {
		t.Fatalf("server error was not logged: %q", logged.String())
	}
}
