package identity

import (
	"encoding/base64"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	limits "github.com/ArthurC02/skillhub/apps/platform/internal/shared/contractlimits/gen"
)

func TestLoginReturnAcceptsOnlyBoundedAppLocations(t *testing.T) {
	h := &Handler{AppURL: "https://app.example.test/"}
	for _, tc := range []struct{ name, input, want string }{
		{"task", "/skills/one?version=v1&q=%E4%BB%BB%E5%8B%99#copy", "https://app.example.test/skills/one?version=v1&q=%E4%BB%BB%E5%8B%99#copy"},
		{"root", "/", h.AppURL},
		{"empty", "", h.AppURL},
		{"external", "https://evil.test/", h.AppURL},
		{"host", "//evil.test/", h.AppURL},
		{"encoded host", "/%2fevil.test/", h.AppURL},
		{"backslash", "/\\evil.test/", h.AppURL},
		{"encoded backslash", "/%5cevil.test/", h.AppURL},
		{"control", "/%0d%0aLocation:evil", h.AppURL},
		{"malformed", "/%zz", h.AppURL},
		{"relative", "skills/one", h.AppURL},
		{"byte limit", "/" + strings.Repeat("a", limits.StartGithubLoginReturnToMaxBytes-1), h.AppURL + strings.Repeat("a", limits.StartGithubLoginReturnToMaxBytes-1)},
		{"over limit", "/" + strings.Repeat("a", limits.StartGithubLoginReturnToMaxBytes), h.AppURL},
		{"multibyte over limit", "/" + strings.Repeat("任", limits.StartGithubLoginReturnToMaxBytes/3+1), h.AppURL},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := h.resolveLoginReturn(tc.input); got != tc.want {
				t.Fatalf("return = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestLoginReturnCookieIsShortLivedBoundAndNotSentToProvider(t *testing.T) {
	h := &Handler{Service: &Service{OAuth: stubGitHub(t, "x@x.dev")}, Secure: true}
	target := "/" + strings.Repeat("a", limits.StartGithubLoginReturnToMaxBytes-1)
	w := httptest.NewRecorder()
	h.startLogin(w, httptest.NewRequest(http.MethodGet, "/auth/github/login?return_to="+url.QueryEscape(target), nil))
	state := recordedLoginCookie(t, w, stateCookie)
	returned := recordedLoginCookie(t, w, loginReturnCookie)
	if raw, err := hex.DecodeString(state.Value); err != nil || len(raw) != 16 {
		t.Fatalf("state is not the original opaque nonce: %q", state.Value)
	}
	if !returned.HttpOnly || !returned.Secure || returned.SameSite != http.SameSiteLaxMode || returned.Path != "/auth/github" || returned.MaxAge != 600 || len(returned.String()) >= 4096 {
		t.Fatalf("unsafe return cookie: %+v", returned)
	}
	if want := state.Value + "." + base64.RawURLEncoding.EncodeToString([]byte(target)); returned.Value != want {
		t.Fatal("return cookie is not bound to the login nonce and original target")
	}
	provider, err := url.Parse(w.Header().Get("Location"))
	if err != nil || provider.Query().Get("state") != state.Value || provider.Query().Has("return_to") || strings.Contains(provider.String(), target) {
		t.Fatalf("provider redirect changed or leaked the task: %v, %v", provider, err)
	}
}

func TestCallbackReturnsToOriginalTaskOnlyAfterStateValidation(t *testing.T) {
	for _, tc := range []struct {
		name, nonce, encoded, state string
		wantPath, wantQuery         string
	}{
		{"cancel resumes", "abc", base64.RawURLEncoding.EncodeToString([]byte("/skills/one?q=task#copy")), "abc", "/skills/one", "task"},
		{"wrong nonce", "other", base64.RawURLEncoding.EncodeToString([]byte("/skills/one")), "abc", "/", ""},
		{"external cookie", "abc", base64.RawURLEncoding.EncodeToString([]byte("//evil.test/")), "abc", "/", ""},
		{"bad encoding", "abc", "!", "abc", "/", ""},
		{"state mismatch", "abc", base64.RawURLEncoding.EncodeToString([]byte("/skills/one")), "wrong", "/", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h := &Handler{AppURL: "https://app.example.test/", Service: &Service{OAuth: fixedIdentityProvider{}}}
			r := httptest.NewRequest(http.MethodGet, "/auth/github/callback?state="+tc.state+"&error=access_denied", nil)
			r.AddCookie(&http.Cookie{Name: stateCookie, Value: "abc"})
			r.AddCookie(&http.Cookie{Name: loginReturnCookie, Value: tc.nonce + "." + tc.encoded})
			w := httptest.NewRecorder()
			h.finishLogin(w, r)
			location, err := url.Parse(w.Header().Get("Location"))
			if err != nil || w.Code != http.StatusSeeOther || location.Host != "app.example.test" || location.Path != tc.wantPath || location.Query().Get("q") != tc.wantQuery {
				t.Fatalf("callback = %d %v, %v", w.Code, location, err)
			}
			wantFailure := loginCancelled
			if tc.state != "abc" {
				wantFailure = loginExpired
			}
			if location.Query().Get(loginFailureParam) != string(wantFailure) {
				t.Fatalf("callback reason = %s, want %s", location.Query().Get(loginFailureParam), wantFailure)
			}
			if tc.wantQuery != "" && location.Fragment != "copy" {
				t.Fatal("callback lost task fragment")
			}
			if tc.state == "abc" {
				assertLoginReturnConsumed(t, w)
			}
		})
	}
}

func assertLoginReturnConsumed(t *testing.T, w *httptest.ResponseRecorder) {
	t.Helper()
	if cookie := recordedLoginCookie(t, w, loginReturnCookie); cookie.MaxAge != -1 || cookie.Value != "" {
		t.Fatal("consumed return cookie was not cleared")
	}
}

func recordedLoginCookie(t *testing.T, w *httptest.ResponseRecorder, name string) *http.Cookie {
	t.Helper()
	for _, cookie := range w.Result().Cookies() {
		if cookie.Name == name {
			return cookie
		}
	}
	t.Fatalf("missing %s cookie", name)
	return nil
}

func TestStartingLoginWithoutATargetClearsAnEarlierReturnCookie(t *testing.T) {
	h := &Handler{Service: &Service{OAuth: fixedIdentityProvider{}}}
	for _, target := range []string{"", "//evil.test/"} {
		w := httptest.NewRecorder()
		h.startLogin(w, httptest.NewRequest(http.MethodGet, "/auth/github/login?return_to="+url.QueryEscape(target), nil))
		var cleared bool
		for _, c := range w.Result().Cookies() {
			if c.Name == loginReturnCookie && c.Value == "" && c.MaxAge == -1 {
				cleared = true
			}
		}
		if !cleared {
			t.Fatalf("old target survives new login with %q", target)
		}
	}
}

func TestReturnTargetCannotBypassCallbackStateOrStartProviderExchange(t *testing.T) {
	requests := 0
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		requests++
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer provider.Close()
	h := &Handler{AppURL: "https://app.example.test/", Service: &Service{OAuth: &GitHubOAuth{AuthBase: provider.URL, APIBase: provider.URL, Client: provider.Client()}}}
	for _, state := range []string{"", "wrong"} {
		r := httptest.NewRequest(http.MethodGet, "/auth/github/callback?code=c&state="+state, nil)
		if state != "" {
			r.AddCookie(&http.Cookie{Name: stateCookie, Value: "abc"})
		}
		r.AddCookie(&http.Cookie{Name: loginReturnCookie, Value: "abc." + base64.RawURLEncoding.EncodeToString([]byte("/skills/one"))})
		w := httptest.NewRecorder()
		h.finishLogin(w, r)
		if w.Code != http.StatusSeeOther || w.Header().Get("Location") != h.AppURL+"?login_error=expired" {
			t.Fatalf("invalid-state callback used a return location: %d %s", w.Code, w.Header().Get("Location"))
		}
		for _, cookie := range w.Result().Cookies() {
			if cookie.Name == sessionCookie && cookie.Value != "" {
				t.Fatal("invalid state created a session")
			}
		}
	}
	if requests != 0 {
		t.Fatalf("invalid state reached provider %d times", requests)
	}
}

func TestRelativeAppLoginReturnCannotBecomeAnExternalRedirect(t *testing.T) {
	h := &Handler{Service: &Service{OAuth: fixedIdentityProvider{}}}
	for _, tc := range []struct{ target, wantPath string }{
		{"/.//evil.test/", "/"},
		{"/.///evil.test/", "/"},
		{"/./%2fevil.test/", "/"},
		{"/skills/one", "/skills/one"},
	} {
		t.Run(tc.target, func(t *testing.T) {
			r := httptest.NewRequest(http.MethodGet, "/auth/github/callback?state=abc&error=access_denied", nil)
			r.AddCookie(&http.Cookie{Name: stateCookie, Value: "abc"})
			r.AddCookie(&http.Cookie{Name: loginReturnCookie, Value: "abc." + base64.RawURLEncoding.EncodeToString([]byte(tc.target))})
			w := httptest.NewRecorder()
			h.finishLogin(w, r)
			destination, err := url.Parse(w.Header().Get("Location"))
			if err != nil || w.Code != http.StatusSeeOther || destination.IsAbs() || destination.Host != "" || destination.Path != tc.wantPath || destination.Query().Get(loginFailureParam) != string(loginCancelled) {
				t.Fatalf("relative-app callback redirected to %q; want internal %s with cancellation reason", w.Header().Get("Location"), tc.wantPath)
			}
		})
	}
}
