package identity

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/testschema"
)

type fixedIdentityProvider struct{ identity ExternalIdentity }

func (fixedIdentityProvider) AuthURL(string) string                            { return "" }
func (fixedIdentityProvider) Exchange(context.Context, string) (string, error) { return "tok", nil }
func (f fixedIdentityProvider) Identify(context.Context, string) (ExternalIdentity, error) {
	return f.identity, nil
}

var identityPool *pgxpool.Pool

func TestMain(m *testing.M) {
	dsn := os.Getenv("SKILLHUB_TEST_DATABASE_URL")
	if dsn == "" {
		if os.Getenv("SKILLHUB_REQUIRE_DB") == "1" {
			fmt.Fprintln(os.Stderr, "SKILLHUB_REQUIRE_DB=1 but SKILLHUB_TEST_DATABASE_URL is unset; this run would have skipped every database test and still reported success")
			os.Exit(1)
		}
		os.Exit(m.Run())
	}
	ctx := context.Background()
	dsn, drop := testschema.MustPrepare(ctx, dsn)
	os.Setenv("SKILLHUB_TEST_DATABASE_URL", dsn)
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		panic(err)
	}
	identityPool = pool
	code := m.Run()
	pool.Close()
	drop()
	os.Exit(code)
}

func signupPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	if identityPool == nil {
		t.Skip("SKILLHUB_TEST_DATABASE_URL not set; skipping sign-up integration test")
	}
	return identityPool
}

func seedUser(t *testing.T, pool *pgxpool.Pool, email string, deleted bool) {
	t.Helper()
	deletedAt := "NULL"
	if deleted {
		deletedAt = "now()"
	}
	if _, err := pool.Exec(context.Background(),
		`INSERT INTO users (email, display_name, deleted_at) VALUES ($1, 'fixture', `+deletedAt+`)`, email); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE email = $1 AND display_name = 'fixture'`, email)
	})
}

func githubIdentity(email string) ExternalIdentity {
	return ExternalIdentity{
		Provider: providerGitHub, ProviderUserID: uuid.NewString(),
		Email: email, Name: "Newcomer", Login: "newcomer",
	}
}

func TestASignupWhoseEmailBelongsToALiveAccountIsRefusedAsEmailTaken(t *testing.T) {
	pool := signupPool(t)
	taken := uuid.NewString() + "@example.test"
	seedUser(t, pool, taken, false)
	s := &Service{Pool: pool}

	for _, email := range []string{taken, strings.ToUpper(taken), "  " + taken + " "} {
		if _, err := s.LoginOrSignup(context.Background(), githubIdentity(email)); !errors.Is(err, ErrEmailTaken) {
			t.Errorf("sign-up with email %q: error = %v, want ErrEmailTaken", email, err)
		}
	}
}

func TestASignupWhoseEmailOnlyAGoneAccountHoldsSucceeds(t *testing.T) {
	pool := signupPool(t)
	reused := uuid.NewString() + "@example.test"
	seedUser(t, pool, reused, true)
	s := &Service{Pool: pool}

	token, err := s.LoginOrSignup(context.Background(), githubIdentity(reused))
	if err != nil || token == "" {
		t.Fatalf("sign-up reusing a deleted account's email: token %q, error %v; want a session", token, err)
	}
}

func TestASessionIsStoredOnlyAsTheHashOfItsToken(t *testing.T) {
	pool := signupPool(t)
	email := uuid.NewString() + "@example.test"
	s := &Service{Pool: pool}
	ctx := context.Background()

	token, err := s.LoginOrSignup(ctx, githubIdentity(email))
	if err != nil {
		t.Fatalf("sign-up: %v", err)
	}
	var stored []byte
	if err := pool.QueryRow(ctx,
		`SELECT s.token_hash FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email = $1`, email,
	).Scan(&stored); err != nil {
		t.Fatalf("read the stored session: %v", err)
	}
	want := sha256.Sum256([]byte(token))
	if !bytes.Equal(stored, want[:]) {
		t.Errorf("stored token_hash = %x, want the SHA-256 of the issued token %x", stored, want)
	}
	if _, err := s.UserForToken(ctx, token); err != nil {
		t.Errorf("the issued token does not resolve its session: %v", err)
	}
	if _, err := s.UserForToken(ctx, hex.EncodeToString(stored)); !errors.Is(err, ErrSessionInvalid) {
		t.Errorf("the stored value replayed as a cookie: error = %v, want ErrSessionInvalid", err)
	}
}

func TestTheCallbackSendsAnEmailTakenSignupBackToTheAppNamingWhy(t *testing.T) {
	pool := signupPool(t)
	taken := uuid.NewString() + "@example.test"
	seedUser(t, pool, taken, false)
	h := &Handler{Service: &Service{Pool: pool, OAuth: fixedIdentityProvider{githubIdentity(taken)}}}
	r := httptest.NewRequest(http.MethodGet, "/auth/github/callback?code=c&state=abc", nil)
	r.AddCookie(&http.Cookie{Name: stateCookie, Value: "abc"})
	w := httptest.NewRecorder()

	h.finishLogin(w, r)

	if got := loginFailureOf(t, w); got != loginEmailTaken {
		t.Fatalf("callback sent the browser back with %q, want %q", got, loginEmailTaken)
	}
	for _, c := range w.Result().Cookies() {
		if c.Name == sessionCookie && c.Value != "" {
			t.Errorf("a refused sign-up still set a session cookie")
		}
	}
}

func TestTheCallbackCreatesARealSessionAndResumesTheOriginalTask(t *testing.T) {
	pool := signupPool(t)
	s := &Service{Pool: pool, OAuth: fixedIdentityProvider{githubIdentity(uuid.NewString() + "@example.test")}}
	h := &Handler{Service: s, AppURL: "https://app.example.test/", Secure: true}
	for _, target := range []string{"/skills/one?version=v1#copy", ""} {
		r := httptest.NewRequest(http.MethodGet, "/auth/github/callback?code=c&state=abc", nil)
		r.AddCookie(&http.Cookie{Name: stateCookie, Value: "abc"})
		if target != "" {
			r.AddCookie(&http.Cookie{Name: loginReturnCookie, Value: "abc." + base64.RawURLEncoding.EncodeToString([]byte(target))})
		}
		w := httptest.NewRecorder()
		h.finishLogin(w, r)
		want := h.AppURL
		if target != "" {
			want = "https://app.example.test" + target
		}
		if w.Code != http.StatusFound || w.Header().Get("Location") != want {
			t.Fatalf("successful callback = %d %s, want 302 %s", w.Code, w.Header().Get("Location"), want)
		}
		var token string
		for _, c := range w.Result().Cookies() {
			if c.Name == sessionCookie {
				token = c.Value
			}
		}
		if token == "" {
			t.Fatal("successful callback has no session")
		}
		if _, err := s.UserForToken(context.Background(), token); err != nil {
			t.Fatalf("callback session is not usable: %v", err)
		}
	}
}

func TestADevLoginWhoseEmailBelongsToAnotherAccountAnswers409(t *testing.T) {
	pool := signupPool(t)
	name := "dev-" + uuid.NewString()[:8]
	seedUser(t, pool, name+"@dev.local", false)
	h := &Handler{Service: &Service{Pool: pool}}
	w := httptest.NewRecorder()

	h.devLogin(w, httptest.NewRequest(http.MethodPost, "/auth/dev-login", strings.NewReader(`{"user":"`+strings.ToUpper(name)+`"}`)))

	if w.Code != http.StatusConflict {
		t.Fatalf("dev login = %d (%s), want 409", w.Code, w.Body.String())
	}
}
