package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

const loadTestSecret = "s3cretSessionValue"

type loadFake struct {
	mu     sync.Mutex
	seen   map[string]int
	status int
	delay  time.Duration
}

func newLoadFake(t *testing.T) (*loadFake, string) {
	t.Helper()
	fake := &loadFake{seen: map[string]int{}}
	server := httptest.NewServer(fake)
	t.Cleanup(server.Close)
	return fake, server.URL
}

func (f *loadFake) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.seen[r.Method+" "+r.URL.Path]++
	f.mu.Unlock()
	if r.URL.Path == "/auth/dev/login" {
		http.SetCookie(w, &http.Cookie{Name: "sh_session", Value: loadTestSecret, Secure: true})
		w.WriteHeader(http.StatusNoContent)
		return
	}
	time.Sleep(f.delay)
	switch {
	case f.status != 0:
		w.WriteHeader(f.status)
	case r.Method == http.MethodPost:
		w.WriteHeader(http.StatusCreated)
	}
}

func (f *loadFake) count(key string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.seen[key]
}

func loadTestPlan(bases ...string) loadPlan {
	return loadPlan{
		bases: bases, sessions: []string{loadTestSecret}, routes: loadReadMix(),
		phases: []loadPhase{{"peak", 200, 200 * time.Millisecond}},
	}
}

func TestLoadtestPercentileTakesTheNearestRank(t *testing.T) {
	t.Parallel()
	hundred := make([]time.Duration, 100)
	for i := range hundred {
		hundred[i] = time.Duration(i + 1)
	}
	for name, tc := range map[string]struct {
		sorted  []time.Duration
		percent int
		want    time.Duration
	}{
		"no sample":          {nil, 95, 0},
		"one sample":         {[]time.Duration{7}, 99, 7},
		"p50 of 1 to 100":    {hundred, 50, 50},
		"p95 of 1 to 100":    {hundred, 95, 95},
		"p99 of 1 to 100":    {hundred, 99, 99},
		"ties":               {[]time.Duration{1, 4, 4, 4, 9}, 50, 4},
		"rank is rounded up": {[]time.Duration{1, 2, 3}, 50, 2},
	} {
		if got := loadPercentile(tc.sorted, tc.percent); got != tc.want {
			t.Errorf("%s: got %d, want %d", name, got, tc.want)
		}
	}
}

func TestLoadtestLatencyCountsFromTheScheduledTime(t *testing.T) {
	t.Parallel()
	_, base := newLoadFake(t)
	shot := loadShot{method: http.MethodGet, url: base + "/me"}

	sample := fireLoad(newLoadClient(time.Second), shot, time.Now().Add(-time.Second))

	if sample.latency < time.Second || sample.lag < time.Second || sample.status != http.StatusOK {
		t.Fatalf("sample = %+v, want the second spent waiting to be sent counted", sample)
	}
}

func TestLoadtestStalledServerRaisesLatencyAndStillReceivesEveryRequest(t *testing.T) {
	t.Parallel()
	const requests = 20
	var mu sync.Mutex
	arrived := 0
	all := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		mu.Lock()
		if arrived++; arrived == requests {
			close(all)
		}
		mu.Unlock()
		select {
		case <-all:
			time.Sleep(100 * time.Millisecond)
		case <-time.After(time.Second):
		}
	}))
	t.Cleanup(server.Close)
	shots := make([]loadShot, requests)
	for i := range shots {
		shots[i] = loadShot{at: time.Duration(i) * 5 * time.Millisecond, method: http.MethodGet, url: server.URL}
	}

	samples := runLoadShots(newLoadClient(400*time.Millisecond), shots)

	line := summarizeLoadRoute(loadReadRoute("/me", "", 1, loadReadTarget), 0, samples)
	if line.Requests != requests || line.Errors != 0 || line.P50 < 100 || line.P99 < 150 {
		t.Fatalf("route = %+v, want all %d answered and the stall in the latency", line, requests)
	}
}

func TestLoadtestErrorRateFailsFromTheLimitUp(t *testing.T) {
	t.Parallel()
	routes := []loadRoute{loadReadRoute("/me", "", 1, loadReadTarget)}
	for name, tc := range map[string]struct {
		total, status int
		fails         bool
	}{
		"5xx below half a percent": {201, http.StatusInternalServerError, false},
		"5xx at half a percent":    {200, http.StatusInternalServerError, true},
		"5xx above":                {199, http.StatusServiceUnavailable, true},
		"no response counts":       {200, 0, true},
	} {
		samples := make([]loadSample, tc.total)
		for i := range samples {
			samples[i].status = http.StatusOK
		}
		samples[0].status = tc.status

		report, failures := summarizeLoadPhase(loadPhase{name: "peak"}, routes, samples)

		if (len(failures) > 0) != tc.fails || report.Routes[0].Errors != 1 {
			t.Errorf("%s: failures = %v, errors = %d", name, failures, report.Routes[0].Errors)
		}
	}
}

func TestLoadtestRefusedReadsInvalidateTheMeasurement(t *testing.T) {
	t.Parallel()
	routes := []loadRoute{loadReadRoute("/me", "", 1, loadReadTarget)}

	_, failures := summarizeLoadPhase(loadPhase{name: "peak"}, routes, []loadSample{{status: http.StatusTooManyRequests}})

	if len(failures) != 1 || !strings.Contains(failures[0], "1 of 1 refused") {
		t.Fatalf("failures = %v, want the refusal named", failures)
	}
}

func TestLoadtestTargetsAreTheCapacityRequirements(t *testing.T) {
	t.Parallel()
	run := loadRoute{name: loadRunRoute, target: loadRunTarget, inclusive: true, answers: []int{201}}
	search := loadReadRoute("/skills/search", "", 1, loadSearchTarget)
	read := loadReadRoute("/me", "", 1, loadReadTarget)
	for name, tc := range map[string]struct {
		route   loadRoute
		latency time.Duration
		fails   bool
	}{
		"read under 500 ms":   {read, 499 * time.Millisecond, false},
		"read at 500 ms":      {read, 500 * time.Millisecond, true},
		"search under 2 s":    {search, 1999 * time.Millisecond, false},
		"search at 2 s":       {search, 2 * time.Second, true},
		"run within 3 s":      {run, 3 * time.Second, false},
		"run just beyond 3 s": {run, 3001 * time.Millisecond, true},
	} {
		sample := loadSample{latency: tc.latency, status: tc.route.answers[0]}

		_, failures := summarizeLoadPhase(loadPhase{name: "peak"}, []loadRoute{tc.route}, []loadSample{sample})

		if (len(failures) > 0) != tc.fails {
			t.Errorf("%s: failures = %v", name, failures)
		}
	}
}

func TestLoadtestProfilesFollowTheLoadModel(t *testing.T) {
	t.Parallel()
	full := loadProfiles()["full"]
	if len(full.phases) != 2 || full.phases[0].rps != 100 || full.phases[1].rps != 300 || loadRunWorkspaces != 100 {
		t.Fatalf("full = %+v, want 100 steady, 300 at peak and 100 trial workspaces", full)
	}
	var small time.Duration
	for _, phase := range loadProfiles()["small"].phases {
		small += phase.duration
	}
	if small != time.Minute {
		t.Fatalf("small runs for %v, want one minute", small)
	}
}

func TestLoadtestMissedTargetWritesTheResultAndExitsOne(t *testing.T) {
	t.Parallel()
	fake, base := newLoadFake(t)
	fake.delay = 520 * time.Millisecond
	path := filepath.Join(t.TempDir(), "out", "result.json")
	var out strings.Builder

	code, err := finishLoadTest(path, &out, runLoadPlan(newLoadClient(2*time.Second), loadTestPlan(base)))

	var written loadReport
	data, readErr := os.ReadFile(path)
	if readErr != nil || json.Unmarshal(data, &written) != nil {
		t.Fatalf("result file: %v", readErr)
	}
	if code != 1 || err != nil || written.Passed || written.Date == "" || written.Machine.CPUs == 0 ||
		!strings.Contains(out.String(), "FAIL peak GET /me: p95") {
		t.Fatalf("code = %d, err = %v, report = %+v, output = %s", code, err, written, out.String())
	}
}

func TestLoadtestHealthyServerExitsZeroAndNeverShowsTheSession(t *testing.T) {
	t.Parallel()
	_, base := newLoadFake(t)
	client := newLoadClient(2 * time.Second)
	plan, err := buildLoadPlan(client, loadOptions{bases: loadList{base}, profile: "small"})
	if err != nil || len(plan.sessions) != 4 || plan.sessions[0] != loadTestSecret {
		t.Fatalf("plan = %+v, err = %v, want the four development logins", plan.sessions, err)
	}
	plan.phases = loadTestPlan().phases
	path := filepath.Join(t.TempDir(), "result.json")
	var out strings.Builder

	code, err := finishLoadTest(path, &out, runLoadPlan(client, plan))

	data, readErr := os.ReadFile(path)
	if code != 0 || err != nil || readErr != nil {
		t.Fatalf("code = %d, err = %v %v, output = %s", code, err, readErr, out.String())
	}
	if strings.Contains(out.String()+string(data), loadTestSecret) {
		t.Fatalf("the session value leaked: %s %s", out.String(), data)
	}
}

func TestLoadtestSessionsFileRejectsAMalformedValueWithoutEchoingIt(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "sessions")
	writeTestFile(t, filepath.Dir(path), "sessions", "sh_session=abc\r\n\nxyz\n")
	got, err := readLoadSessions(path)
	if err != nil || !slices.Equal(got, []string{"abc", "xyz"}) {
		t.Fatalf("sessions = %v, err = %v", got, err)
	}
	writeTestFile(t, filepath.Dir(path), "sessions", "abc\n"+loadTestSecret+";x\n")
	if _, err = readLoadSessions(path); err == nil || !strings.Contains(err.Error(), "line 2") || strings.Contains(err.Error(), loadTestSecret) {
		t.Fatalf("err = %v, want line 2 named and the value withheld", err)
	}
}

func TestLoadtestRefusesAHostThatIsNotLoopbackUnlessNamed(t *testing.T) {
	t.Parallel()
	for name, tc := range map[string]struct {
		base    string
		allowed []string
		ok      bool
	}{
		"ipv4 loopback":          {"http://127.0.0.1:8080", nil, true},
		"ipv6 loopback":          {"http://[::1]:8080", nil, true},
		"localhost":              {"http://localhost:8080/", nil, true},
		"remote host":            {"https://skills.example.com", nil, false},
		"private address":        {"http://10.0.0.5", nil, false},
		"lookalike of localhost": {"http://localhost.example.com", nil, false},
		"remote host named":      {"https://skills.example.com", []string{"skills.example.com"}, true},
		"another host named":     {"https://skills.example.com", []string{"other.example.com"}, false},
		"credentials in the URL": {"http://u:p@127.0.0.1", nil, false},
	} {
		if _, err := checkLoadBase(tc.base, tc.allowed); (err == nil) != tc.ok {
			t.Errorf("%s: err = %v", name, err)
		}
	}
	code, err := loadTest(t.TempDir(), []string{"-base", "http://192.0.2.1"}, &strings.Builder{})
	if code != 2 || err == nil || !strings.Contains(err.Error(), "-allow-host 192.0.2.1") {
		t.Fatalf("code = %d, err = %v, want the flag to pass named", code, err)
	}
}

func TestLoadtestCreatesRunsOnlyFromTheExplicitFile(t *testing.T) {
	t.Parallel()
	fake, base := newLoadFake(t)
	client := newLoadClient(2 * time.Second)
	options := loadOptions{bases: loadList{base}, profile: "small"}
	const create = "POST /skills/skill-1/runs"
	for _, withFile := range []bool{false, true} {
		if withFile {
			dir := t.TempDir()
			writeTestFile(t, dir, "runs.json", `[{"skill_id":"skill-1"},{"skill_id":"skill-1"}]`)
			options.createRunsIn = filepath.Join(dir, "runs.json")
		}
		plan, err := buildLoadPlan(client, options)
		if err != nil {
			t.Fatal(err)
		}
		plan.phases = loadTestPlan().phases

		report := runLoadPlan(client, plan)

		want := 0
		if withFile {
			want = 2
		}
		if got := fake.count(create); got != want || !report.Passed {
			t.Fatalf("with file %v: %d runs created, want %d; failures %v", withFile, got, want, report.Failures)
		}
	}
}

func TestLoadtestRunsAreLimitedToOnePerSession(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	writeTestFile(t, dir, "runs.json", `[{},{}]`)
	path := filepath.Join(dir, "runs.json")
	if runs, err := readLoadRuns(path, 2); err != nil || len(runs) != 2 {
		t.Fatalf("runs = %v, err = %v", runs, err)
	}
	if _, err := readLoadRuns(path, 1); err == nil {
		t.Fatal("two runs for one session were accepted")
	}
}

func TestLoadtestSpreadsEveryRouteEvenlyOverTheBaseURLs(t *testing.T) {
	t.Parallel()
	first, firstURL := newLoadFake(t)
	second, secondURL := newLoadFake(t)

	runLoadPlan(newLoadClient(2*time.Second), loadTestPlan(firstURL, secondURL))

	for _, route := range loadReadMix() {
		a, b := first.count(route.name), second.count(route.name)
		if a == 0 || a-b < 0 || a-b > 1 {
			t.Errorf("%s: %d and %d requests, want an even split", route.name, a, b)
		}
	}
}

func TestLoadtestHelpSaysRunCreationIsPaid(t *testing.T) {
	t.Parallel()
	var out strings.Builder
	code, err := loadTest(t.TempDir(), []string{"-h"}, &out)
	if code != 0 || err != nil || !strings.Contains(out.String(), "PAID TRIAL RUN") {
		t.Fatalf("code = %d, err = %v, help = %s", code, err, out.String())
	}
}
