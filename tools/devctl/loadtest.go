package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	loadSearchTarget  = 2 * time.Second
	loadReadTarget    = 500 * time.Millisecond
	loadRunTarget     = 3 * time.Second
	loadErrorLimit    = 0.005
	loadRunWorkspaces = 100
	loadSearchWeight  = 3
	loadCatalogWeight = 4
	loadListWeight    = 3
	loadSelfWeight    = 4
	loadSmallUsers    = 4
	loadMedian        = 50
	loadHigh          = 95
	loadTail          = 99
	loadTimeout       = 10 * time.Second
	loadIdleConns     = 1024

	loadRunRoute = "POST /skills/{id}/runs"
	loadCookie   = "sh_session"
)

type loadRoute struct {
	name      string
	method    string
	path      string
	anonymous bool
	weight    int
	target    time.Duration
	inclusive bool
	answers   []int
}

func loadReadRoute(path, query string, weight int, target time.Duration) loadRoute {
	return loadRoute{
		name: "GET " + path, method: http.MethodGet, path: path + query, anonymous: strings.HasPrefix(path, "/api/"),
		weight: weight, target: target, answers: []int{http.StatusOK},
	}
}

func loadReadMix() []loadRoute {
	return []loadRoute{
		loadReadRoute("/skills/search", "?q=report", loadSearchWeight, loadSearchTarget),
		loadReadRoute("/api/skills/search", "?q=report", loadSearchWeight, loadSearchTarget),
		loadReadRoute("/api/skills/catalog", "", loadCatalogWeight, loadReadTarget),
		loadReadRoute("/me", "", loadSelfWeight, loadReadTarget),
		loadReadRoute("/skills", "", loadListWeight, loadReadTarget),
		loadReadRoute("/runs", "", loadListWeight, loadReadTarget),
	}
}

type loadPhase struct {
	name     string
	rps      int
	duration time.Duration
}

type loadProfile struct {
	phases   []loadPhase
	devUsers int
}

func loadProfiles() map[string]loadProfile {
	return map[string]loadProfile{
		"full":  {devUsers: 100, phases: []loadPhase{{"steady", 100, 5 * time.Minute}, {"peak", 300, 5 * time.Minute}}},
		"small": {devUsers: loadSmallUsers, phases: []loadPhase{{"steady", 10, 30 * time.Second}, {"peak", 30, 30 * time.Second}}},
	}
}

type loadRun struct {
	SkillID     string `json:"skill_id"`
	VersionID   string `json:"version_id"`
	TestCaseID  string `json:"test_case_id"`
	SummaryHash string `json:"confirmed_summary_hash"`
}

type loadPlan struct {
	bases    []string
	sessions []string
	routes   []loadRoute
	phases   []loadPhase
	runs     []loadRun
}

type loadRouteReport struct {
	Route     string  `json:"route"`
	Requests  int     `json:"requests"`
	P50       float64 `json:"p50_ms"`
	P95       float64 `json:"p95_ms"`
	P99       float64 `json:"p99_ms"`
	Errors    int     `json:"errors"`
	Refused   int     `json:"refused"`
	ErrorRate float64 `json:"error_rate"`
	TargetP95 float64 `json:"target_p95_ms"`
}

type loadPhaseReport struct {
	Name        string            `json:"name"`
	RPS         int               `json:"rps"`
	Seconds     float64           `json:"seconds"`
	Requests    int               `json:"requests"`
	ErrorRate   float64           `json:"error_rate"`
	MaxStartLag float64           `json:"max_start_lag_ms"`
	Routes      []loadRouteReport `json:"routes"`
}

type loadMachine struct {
	Host string `json:"host"`
	OS   string `json:"os"`
	Arch string `json:"arch"`
	CPUs int    `json:"cpus"`
}

type loadReport struct {
	Machine    loadMachine       `json:"machine"`
	Date       string            `json:"date"`
	Profile    string            `json:"profile"`
	BaseURLs   []string          `json:"base_urls"`
	Sessions   int               `json:"sessions"`
	Phases     []loadPhaseReport `json:"phases"`
	NotCovered []string          `json:"not_covered"`
	Failures   []string          `json:"failures"`
	Passed     bool              `json:"passed"`
}

type loadSample struct {
	route   int
	latency time.Duration
	lag     time.Duration
	status  int
}

type loadList []string

func (l *loadList) String() string { return strings.Join(*l, ",") }

func (l *loadList) Set(value string) error {
	*l = append(*l, value)
	return nil
}

type loadOptions struct {
	bases, allowed                              loadList
	profile, output, sessionsFile, createRunsIn string
	devUsers                                    int
}

const loadHelp = `usage: devctl loadtest -base URL [-base URL...] [flags]

Drives a running Skill Hub API on an open-loop schedule, writes one JSON result and
exits 1 when a p95 target is missed or errors reach the limit.
Only loopback hosts are accepted unless -allow-host names the host.
Sessions come from the development login, or from -sessions-file (one sh_session
value per line). The server under test needs a raised RATE_LIMIT_PER_MINUTE and
RATE_LIMIT_BURST, because every anonymous request comes from one address. The
search routes may call the embedding model for their one fixed query.
-create-runs is off by default. EACH ENTRY IN ITS FILE STARTS A PAID TRIAL RUN.

`

func parseLoadOptions(args []string, out io.Writer) (loadOptions, error) {
	var o loadOptions
	flags := flag.NewFlagSet("loadtest", flag.ContinueOnError)
	flags.SetOutput(out)
	flags.Var(&o.bases, "base", "API base URL; repeat to spread the load over several API processes")
	flags.Var(&o.allowed, "allow-host", "a non-loopback host name this run may send load to; repeatable")
	flags.StringVar(&o.profile, "profile", "small", "small (about one minute) or full (the capacity load model)")
	flags.StringVar(&o.output, "out", ".devctl/loadtest.json", "result file; this and the other file flags are relative to the repository root")
	flags.StringVar(&o.sessionsFile, "sessions-file", "", "file of session cookie values, instead of the development login")
	flags.IntVar(&o.devUsers, "dev-users", 0, "development accounts to log in (default: the profile's)")
	flags.StringVar(&o.createRunsIn, "create-runs", "", "PAID: JSON array of {skill_id, version_id, test_case_id, confirmed_summary_hash}; entry N is posted once with session N")
	flags.Usage = func() {
		fmt.Fprint(out, loadHelp)
		flags.PrintDefaults()
	}
	if err := flags.Parse(args); err != nil {
		return o, err
	}
	if len(o.bases) == 0 || flags.NArg() > 0 {
		return o, errors.New("usage: devctl loadtest -base URL (see -h)")
	}
	return o, nil
}

func checkLoadBase(raw string, allowed []string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil || u.RawQuery != "" {
		return "", errors.New("-base must be an http or https URL without credentials or query")
	}
	host := u.Hostname()
	addr, addrErr := netip.ParseAddr(host)
	loopback := host == "localhost" || (addrErr == nil && addr.Unmap().IsLoopback())
	if !loopback && !slices.Contains(allowed, host) {
		return "", fmt.Errorf("%s is not loopback; pass -allow-host %s to send load to it", host, host)
	}
	return strings.TrimRight(raw, "/"), nil
}

func newLoadClient(timeout time.Duration) *http.Client {
	return &http.Client{
		Timeout:       timeout,
		Transport:     &http.Transport{MaxIdleConns: loadIdleConns, MaxIdleConnsPerHost: loadIdleConns},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

var loadSessionValue = regexp.MustCompile(`^[A-Za-z0-9._~+/=-]+$`)

func readLoadSessions(path string) ([]string, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var sessions []string
	for number, line := range strings.Split(string(data), "\n") {
		value := strings.TrimPrefix(strings.TrimSpace(line), loadCookie+"=")
		if value == "" {
			continue
		}
		if !loadSessionValue.MatchString(value) {
			return nil, fmt.Errorf("%s line %d is not a session cookie value", path, number+1)
		}
		sessions = append(sessions, value)
	}
	if len(sessions) == 0 {
		return nil, fmt.Errorf("%s holds no session", path)
	}
	return sessions, nil
}

func loginLoadUsers(client *http.Client, base string, count int) ([]string, error) {
	sessions := make([]string, 0, count)
	for i := range count {
		body := fmt.Sprintf(`{"user":"loadtest-%d"}`, i+1)
		resp, err := client.Post(base+"/auth/dev/login", "application/json", strings.NewReader(body))
		if err != nil {
			return nil, fmt.Errorf("development login: %w", err)
		}
		_ = resp.Body.Close()
		cookies := resp.Cookies()
		index := slices.IndexFunc(cookies, func(c *http.Cookie) bool { return c.Name == loadCookie })
		if resp.StatusCode != http.StatusNoContent || index < 0 {
			return nil, fmt.Errorf("development login answered %d without a session; is DEV_LOGIN=1 on the server?", resp.StatusCode)
		}
		sessions = append(sessions, cookies[index].Value)
	}
	return sessions, nil
}

func readLoadRuns(path string, sessions int) ([]loadRun, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var runs []loadRun
	if err := json.Unmarshal(data, &runs); err != nil {
		return nil, fmt.Errorf("%s: %w", path, err)
	}
	if limit := min(sessions, loadRunWorkspaces); len(runs) > limit {
		return nil, fmt.Errorf("%s holds %d runs; at most %d (one per session, %d in all)", path, len(runs), limit, loadRunWorkspaces)
	}
	return runs, nil
}

type loadShot struct {
	at      time.Duration
	route   int
	method  string
	url     string
	session string
	body    []byte
}

func loadSchedule(plan loadPlan, phase loadPhase) []loadShot {
	var slots []int
	for i, route := range plan.routes {
		slots = append(slots, slices.Repeat([]int{i}, route.weight)...)
	}
	sent := make([]int, len(plan.routes))
	shots := make([]loadShot, int(phase.duration.Seconds()*float64(phase.rps)))
	for i := range shots {
		index := slots[i%len(slots)]
		route, nth := plan.routes[index], sent[index]
		sent[index]++
		shots[i] = loadShot{
			at: time.Duration(i) * time.Second / time.Duration(phase.rps), route: index,
			method: route.method, url: plan.bases[nth%len(plan.bases)] + route.path,
		}
		if !route.anonymous {
			shots[i].session = plan.sessions[nth%len(plan.sessions)]
		}
	}
	return shots
}

func addLoadRuns(plan loadPlan, phase loadPhase, shots []loadShot) ([]loadRoute, []loadShot) {
	if len(plan.runs) == 0 {
		return plan.routes, shots
	}
	routes := append(slices.Clone(plan.routes), loadRoute{
		name: loadRunRoute, target: loadRunTarget, inclusive: true,
		answers: []int{http.StatusCreated, http.StatusUnprocessableEntity},
	})
	for i, run := range plan.runs {
		body, _ := json.Marshal(map[string]string{
			"version_id": run.VersionID, "test_case_id": run.TestCaseID, "confirmed_summary_hash": run.SummaryHash,
		})
		shots = append(shots, loadShot{
			at: phase.duration * time.Duration(i) / time.Duration(len(plan.runs)), route: len(plan.routes),
			method: http.MethodPost, session: plan.sessions[i], body: body,
			url: plan.bases[i%len(plan.bases)] + "/skills/" + url.PathEscape(run.SkillID) + "/runs",
		})
	}
	slices.SortStableFunc(shots, func(a, b loadShot) int { return int(a.at - b.at) })
	return routes, shots
}

func fireLoad(client *http.Client, shot loadShot, scheduled time.Time) loadSample {
	sample := loadSample{route: shot.route, lag: time.Since(scheduled)}
	sample.status = sendLoad(client, shot)
	sample.latency = time.Since(scheduled)
	return sample
}

func sendLoad(client *http.Client, shot loadShot) int {
	req, err := http.NewRequestWithContext(context.Background(), shot.method, shot.url, bytes.NewReader(shot.body))
	if err != nil {
		return 0
	}
	if shot.body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if shot.session != "" {
		req.Header.Set("Cookie", loadCookie+"="+shot.session)
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0
	}
	defer func() { _ = resp.Body.Close() }()
	if _, err := io.Copy(io.Discard, resp.Body); err != nil {
		return 0
	}
	return resp.StatusCode
}

func runLoadShots(client *http.Client, shots []loadShot) []loadSample {
	samples := make([]loadSample, len(shots))
	var wait sync.WaitGroup
	start := time.Now()
	for i, shot := range shots {
		scheduled := start.Add(shot.at)
		time.Sleep(time.Until(scheduled))
		wait.Go(func() { samples[i] = fireLoad(client, shot, scheduled) })
	}
	wait.Wait()
	return samples
}

func loadPercentile(sorted []time.Duration, percent int) time.Duration {
	if len(sorted) == 0 {
		return 0
	}
	rank := int(math.Ceil(float64(percent*len(sorted)) / 100))
	return sorted[max(rank, 1)-1]
}

func loadMillis(d time.Duration) float64 { return float64(d) / float64(time.Millisecond) }

func loadShare(part, whole int) float64 {
	if whole == 0 {
		return 0
	}
	return float64(part) / float64(whole)
}

func summarizeLoadRoute(route loadRoute, index int, samples []loadSample) loadRouteReport {
	report := loadRouteReport{Route: route.name, TargetP95: loadMillis(route.target)}
	var latencies []time.Duration
	for _, sample := range samples {
		if sample.route != index {
			continue
		}
		latencies = append(latencies, sample.latency)
		switch {
		case sample.status == 0 || sample.status >= http.StatusInternalServerError:
			report.Errors++
		case !slices.Contains(route.answers, sample.status):
			report.Refused++
		}
	}
	slices.Sort(latencies)
	report.Requests = len(latencies)
	report.P50 = loadMillis(loadPercentile(latencies, loadMedian))
	report.P95 = loadMillis(loadPercentile(latencies, loadHigh))
	report.P99 = loadMillis(loadPercentile(latencies, loadTail))
	report.ErrorRate = loadShare(report.Errors, report.Requests)
	return report
}

func loadRouteFailures(route loadRoute, line loadRouteReport) []string {
	if line.Requests == 0 {
		return []string{route.name + ": no request was sent"}
	}
	var failures []string
	if line.P95 > line.TargetP95 || (!route.inclusive && line.P95 >= line.TargetP95) {
		failures = append(failures, fmt.Sprintf("%s: p95 %.0f ms misses the %.0f ms target", route.name, line.P95, line.TargetP95))
	}
	if loadShare(line.Refused, line.Requests) >= loadErrorLimit {
		failures = append(failures, fmt.Sprintf("%s: %d of %d refused, so its latency measures nothing", route.name, line.Refused, line.Requests))
	}
	return failures
}

func summarizeLoadPhase(phase loadPhase, routes []loadRoute, samples []loadSample) (loadPhaseReport, []string) {
	report := loadPhaseReport{Name: phase.name, RPS: phase.rps, Seconds: phase.duration.Seconds(), Requests: len(samples)}
	var failures []string
	errorCount := 0
	for i, route := range routes {
		line := summarizeLoadRoute(route, i, samples)
		report.Routes = append(report.Routes, line)
		errorCount += line.Errors
		for _, failure := range loadRouteFailures(route, line) {
			failures = append(failures, phase.name+" "+failure)
		}
	}
	for _, sample := range samples {
		report.MaxStartLag = max(report.MaxStartLag, loadMillis(sample.lag))
	}
	report.ErrorRate = loadShare(errorCount, len(samples))
	if len(samples) == 0 || report.ErrorRate >= loadErrorLimit {
		failures = append(failures, fmt.Sprintf("%s: %d of %d failed with 5xx or no response; the limit is below %.1f%%",
			phase.name, errorCount, len(samples), loadErrorLimit*100))
	}
	return report, failures
}

func runLoadPlan(client *http.Client, plan loadPlan) loadReport {
	host, _ := os.Hostname()
	report := loadReport{
		Machine:  loadMachine{Host: host, OS: runtime.GOOS, Arch: runtime.GOARCH, CPUs: runtime.NumCPU()},
		Date:     time.Now().Format(time.RFC3339),
		BaseURLs: plan.bases,
		Sessions: len(plan.sessions),
		NotCovered: []string{
			"concurrent creation streams",
			fmt.Sprintf("trial requests sent: %d of %d workspaces", len(plan.runs), loadRunWorkspaces),
		},
		Failures: []string{},
	}
	for i, phase := range plan.phases {
		routes, shots := plan.routes, loadSchedule(plan, phase)
		if i == len(plan.phases)-1 {
			routes, shots = addLoadRuns(plan, phase, shots)
		}
		summary, failures := summarizeLoadPhase(phase, routes, runLoadShots(client, shots))
		report.Phases = append(report.Phases, summary)
		report.Failures = append(report.Failures, failures...)
	}
	report.Passed = len(report.Failures) == 0
	return report
}

func buildLoadPlan(client *http.Client, o loadOptions) (loadPlan, error) {
	profile, known := loadProfiles()[o.profile]
	if !known {
		return loadPlan{}, fmt.Errorf("unknown profile %q: use small or full", o.profile)
	}
	plan := loadPlan{routes: loadReadMix(), phases: profile.phases}
	for _, raw := range o.bases {
		base, err := checkLoadBase(raw, o.allowed)
		if err != nil {
			return plan, err
		}
		plan.bases = append(plan.bases, base)
	}
	var err error
	if o.sessionsFile != "" {
		plan.sessions, err = readLoadSessions(o.sessionsFile)
	} else {
		if o.devUsers <= 0 {
			o.devUsers = profile.devUsers
		}
		plan.sessions, err = loginLoadUsers(client, plan.bases[0], o.devUsers)
	}
	if err == nil && o.createRunsIn != "" {
		plan.runs, err = readLoadRuns(o.createRunsIn, len(plan.sessions))
	}
	return plan, err
}

func printLoadReport(out io.Writer, report loadReport) {
	for _, phase := range report.Phases {
		fmt.Fprintf(out, "%s: %d requests at %d/s, error rate %.3f%%, max start lag %.0f ms\n",
			phase.Name, phase.Requests, phase.RPS, phase.ErrorRate*100, phase.MaxStartLag)
		for _, r := range phase.Routes {
			fmt.Fprintf(out, "  %-28s n=%d p50=%.0f p95=%.0f p99=%.0f ms errors=%d refused=%d\n",
				r.Route, r.Requests, r.P50, r.P95, r.P99, r.Errors, r.Refused)
		}
	}
	for _, failure := range report.Failures {
		fmt.Fprintln(out, "FAIL", failure)
	}
}

func underRoot(root, path string) string {
	if path == "" || filepath.IsAbs(path) {
		return path
	}
	return filepath.Join(root, path)
}

func loadTest(root string, args []string, out io.Writer) (int, error) {
	o, err := parseLoadOptions(args, out)
	if errors.Is(err, flag.ErrHelp) {
		return 0, nil
	}
	if err != nil {
		return 2, err
	}
	o.output = underRoot(root, o.output)
	o.sessionsFile = underRoot(root, o.sessionsFile)
	o.createRunsIn = underRoot(root, o.createRunsIn)
	client := newLoadClient(loadTimeout)
	plan, err := buildLoadPlan(client, o)
	if err != nil {
		return 2, err
	}
	report := runLoadPlan(client, plan)
	report.Profile = o.profile
	return finishLoadTest(o.output, out, report)
}

func finishLoadTest(path string, out io.Writer, report loadReport) (int, error) {
	data, err := json.MarshalIndent(report, "", "  ")
	if err == nil {
		err = os.MkdirAll(filepath.Dir(path), 0o755)
	}
	if err == nil {
		err = os.WriteFile(path, append(data, '\n'), 0o644)
	}
	if err != nil {
		return 2, err
	}
	printLoadReport(out, report)
	if !report.Passed {
		return 1, nil
	}
	return 0, nil
}
