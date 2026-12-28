package admission_test

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/ArthurC02/skillhub/apps/sandbox/internal/admission"
)

const (
	imageRepository = "ghcr.io/arthurc02/skillhub-runtime-agent-sdk"
	imageDigest     = "1111111111111111111111111111111111111111111111111111111111111111"
	otherDigest     = "2222222222222222222222222222222222222222222222222222222222222222"
	sbomType        = "https://spdx.dev/Document/v2.3"
	scanType        = "https://in-toto.io/attestation/vulns/v0.1"
	verifierLimit   = 16 << 20
)

var testNow = time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC)

func TestMain(m *testing.M) {
	if dir := os.Getenv("FAKE_GH_DIR"); dir != "" {
		os.Exit(fakeCLI(dir, os.Args[1:]))
	}
	os.Exit(m.Run())
}

func fakeCLI(dir string, args []string) int {
	line, _ := json.Marshal(args)
	calls, _ := os.OpenFile(filepath.Join(dir, "calls"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	_, _ = calls.Write(append(line, '\n'))
	_ = calls.Close()
	_ = os.WriteFile(filepath.Join(dir, "env"), []byte(strings.Join(os.Environ(), "\n")), 0o600)

	switch mode, _ := os.ReadFile(filepath.Join(dir, "mode")); string(mode) {
	case "fail":
		_, _ = os.Stderr.WriteString("token=ghp_secret https://user:password@ghcr.io")
		return 1
	case "hang":
		time.Sleep(30 * time.Second)
		return 1
	}
	name := "sbom.json"
	if slices.Contains(args, scanType) {
		name = "scan.json"
	}
	out, _ := os.ReadFile(filepath.Join(dir, name))
	if size, err := os.ReadFile(filepath.Join(dir, "size")); err == nil {
		var want int
		_ = json.Unmarshal(size, &want)
		out = append(out, []byte(strings.Repeat(" ", want-len(out)))...)
	}
	_, _ = os.Stdout.Write(out)
	return 0
}

type fixture struct {
	t    *testing.T
	dir  string
	now  time.Time
	cfg  admission.Config
	gate *admission.Gate
}

func newFixture(t *testing.T, adjust ...func(*admission.Config)) *fixture {
	t.Helper()
	f := &fixture{t: t, dir: t.TempDir(), now: testNow}
	t.Setenv("FAKE_GH_DIR", f.dir)
	f.cfg = admission.Config{
		Image:          imageRepository + ":2026.06@sha256:" + imageDigest,
		CLI:            os.Args[0],
		ExemptionsPath: filepath.Join(f.dir, "exemptions.json"),
		Now:            func() time.Time { return f.now },
	}
	for _, a := range adjust {
		a(&f.cfg)
	}
	gate, err := admission.New(f.cfg)
	if err != nil {
		t.Fatal(err)
	}
	f.gate = gate
	f.write("exemptions.json", `{"exemptions":[]}`)
	f.statements("sbom.json", statement(sbomType, imageDigest, map[string]any{"spdxVersion": "SPDX-2.3"}))
	f.scan(scanned(testNow.Add(-time.Hour), 0))
	return f
}

func (f *fixture) write(name, content string) {
	f.t.Helper()
	if err := os.WriteFile(filepath.Join(f.dir, name), []byte(content), 0o600); err != nil {
		f.t.Fatal(err)
	}
}

func (f *fixture) statements(name string, statements ...map[string]any) {
	f.t.Helper()
	results := []any{}
	for _, s := range statements {
		results = append(results, map[string]any{"verificationResult": map[string]any{"statement": s}})
	}
	raw, err := json.Marshal(results)
	if err != nil {
		f.t.Fatal(err)
	}
	f.write(name, string(raw))
}

func (f *fixture) scan(predicates ...map[string]any) {
	f.t.Helper()
	statements := []map[string]any{}
	for _, p := range predicates {
		statements = append(statements, statement(scanType, imageDigest, p))
	}
	f.statements("scan.json", statements...)
}

func (f *fixture) calls() [][]string {
	f.t.Helper()
	raw, err := os.ReadFile(filepath.Join(f.dir, "calls"))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		f.t.Fatal(err)
	}
	var calls [][]string
	for _, line := range strings.Split(strings.TrimSpace(string(raw)), "\n") {
		var args []string
		if err := json.Unmarshal([]byte(line), &args); err != nil {
			f.t.Fatal(err)
		}
		calls = append(calls, args)
	}
	return calls
}

func (f *fixture) admit() error { return f.gate.Admit(context.Background()) }

func (f *fixture) wantAdmitted() {
	f.t.Helper()
	if err := f.admit(); err != nil {
		f.t.Fatalf("admissible evidence was refused: %v", err)
	}
}

func (f *fixture) wantRefused(fragment string) {
	f.t.Helper()
	err := f.admit()
	if err == nil || !strings.Contains(err.Error(), fragment) {
		f.t.Fatalf("Admit = %v, want a refusal saying %q", err, fragment)
	}
}

func statement(predicateType, digest string, predicate map[string]any) map[string]any {
	return map[string]any{
		"predicateType": predicateType,
		"subject":       []any{map[string]any{"name": imageRepository, "digest": map[string]any{"sha256": digest}}},
		"predicate":     predicate,
	}
}

func scanned(at time.Time, fixable int, findings ...map[string]any) map[string]any {
	if findings == nil {
		findings = []map[string]any{}
	}
	return map[string]any{
		"metadata": map[string]any{"scan_finished_on": at.Format(time.RFC3339Nano)},
		"scanner":  map[string]any{"result": findings},
		"summary":  map[string]any{"fixable_critical_high": fixable},
	}
}

func found(id, severity, pkg, fixState string) map[string]any {
	return map[string]any{"id": id, "severity": severity, "package": pkg, "fix_state": fixState}
}

func verification(predicateType string, source ...string) []string {
	args := []string{"attestation", "verify", "oci://" + imageRepository + "@sha256:" + imageDigest}
	args = append(args, source...)
	return append(args, "--repo", "ArthurC02/SkillHub",
		"--signer-workflow", "ArthurC02/SkillHub/.github/workflows/runtime-image.yml",
		"--predicate-type", predicateType, "--format", "json")
}

func TestBothAttestationsAreVerifiedAgainstThePinnedSignerAndDigest(t *testing.T) {
	f := newFixture(t)
	f.wantAdmitted()

	want := [][]string{verification(sbomType, "--bundle-from-oci"), verification(scanType, "--bundle-from-oci")}
	if got := f.calls(); !slices.EqualFunc(got, want, slices.Equal) {
		t.Fatalf("CLI calls = %q, want %q", got, want)
	}
}

func TestDownloadedBundlesAreStillVerifiedByTheCLI(t *testing.T) {
	bundles := t.TempDir()
	f := newFixture(t, func(c *admission.Config) { c.BundleDir = bundles })
	f.wantAdmitted()

	source := []string{"--bundle", filepath.Join(bundles, "sha256-"+imageDigest+".jsonl")}
	want := [][]string{verification(sbomType, source...), verification(scanType, source...)}
	if got := f.calls(); !slices.EqualFunc(got, want, slices.Equal) {
		t.Fatalf("CLI calls = %q, want %q", got, want)
	}
}

func TestTheNodesOwnSecretsDoNotReachTheCLI(t *testing.T) {
	t.Setenv("SKILLHUB_SANDBOX_TOKEN", "the-node-token")
	f := newFixture(t)
	f.wantAdmitted()

	env, err := os.ReadFile(filepath.Join(f.dir, "env"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(env), "the-node-token") {
		t.Fatal("the provider token was handed to the verifier")
	}
}

func TestEvidenceThatCannotBeTrustedIsRefused(t *testing.T) {
	clean := func() map[string]any { return scanned(testNow.Add(-time.Hour), 0) }
	without := func(section, key string) map[string]any {
		p := clean()
		delete(p[section].(map[string]any), key)
		return p
	}
	for _, tc := range []struct {
		name    string
		arrange func(f *fixture)
		want    string
	}{
		{"the CLI rejects the signature, signer or repository", func(f *fixture) { f.write("mode", "fail") }, "verification failed"},
		{"no SBOM statement", func(f *fixture) { f.statements("sbom.json") }, "SBOM attestation"},
		{"SBOM of another image", func(f *fixture) { f.statements("sbom.json", statement(sbomType, otherDigest, map[string]any{})) }, "SBOM attestation"},
		{"SBOM slot holds another predicate", func(f *fixture) { f.statements("sbom.json", statement(scanType, imageDigest, map[string]any{})) }, "SBOM attestation"},
		{"no scan statement", func(f *fixture) { f.statements("scan.json") }, "scan attestation"},
		{"scan of another image", func(f *fixture) { f.statements("scan.json", statement(scanType, otherDigest, clean())) }, "of this image"},
		{"scan slot holds another predicate", func(f *fixture) { f.statements("scan.json", statement(sbomType, imageDigest, clean())) }, "of this image"},
		{"no predicate", func(f *fixture) { f.statements("scan.json", statement(scanType, imageDigest, nil)) }, "of this image"},
		{"output is not JSON", func(f *fixture) { f.write("scan.json", "Verification succeeded!") }, "no readable statement"},
		{"no finish time", func(f *fixture) { f.scan(without("metadata", "scan_finished_on")) }, "finish time"},
		{"finish time without a zone", func(f *fixture) {
			p := clean()
			p["metadata"] = map[string]any{"scan_finished_on": "2026-05-31T00:00:00"}
			f.scan(p)
		}, "finish time"},
		{"no metadata", func(f *fixture) { p := clean(); delete(p, "metadata"); f.scan(p) }, "metadata is missing"},
		{"no finding list", func(f *fixture) { f.scan(without("scanner", "result")) }, "what it found"},
		{"no fixable count", func(f *fixture) { f.scan(without("summary", "fixable_critical_high")) }, "what it found"},
		{"a finding without a severity", func(f *fixture) {
			f.scan(scanned(testNow, 0, found("CVE-1", "", "libc6", "wont-fix")))
		}, "without an id, severity or package"},
		{"one unreadable scan among readable ones", func(f *fixture) {
			f.scan(clean(), without("metadata", "scan_finished_on"))
		}, "finish time"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(t)
			tc.arrange(f)
			f.wantRefused(tc.want)
		})
	}
}

func TestAScanIsGoodForThirtyDaysAndNotAnInstantMore(t *testing.T) {
	thirtyDays := 30 * 24 * time.Hour
	for _, tc := range []struct {
		name     string
		finished time.Time
		refusal  string
	}{
		{"finished now", testNow, ""},
		{"one nanosecond before expiry", testNow.Add(-thirtyDays + time.Nanosecond), ""},
		{"at the expiry instant", testNow.Add(-thirtyDays), "expired"},
		{"after expiry", testNow.Add(-thirtyDays - time.Hour), "expired"},
		{"dated one nanosecond ahead", testNow.Add(time.Nanosecond), "future"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(t)
			f.scan(scanned(tc.finished, 0))
			if tc.refusal == "" {
				f.wantAdmitted()
				return
			}
			f.wantRefused(tc.refusal)
		})
	}
}

func TestTheNewestScanDecides(t *testing.T) {
	older, newer := testNow.Add(-48*time.Hour), testNow.Add(-time.Hour)
	t.Run("a newer finding overrides an older clean scan", func(t *testing.T) {
		f := newFixture(t)
		f.scan(scanned(newer, 1), scanned(older, 0))
		f.wantRefused("fixable")
	})
	t.Run("a newer clean scan replaces an older finding", func(t *testing.T) {
		f := newFixture(t)
		f.scan(scanned(older, 1), scanned(newer, 0))
		f.wantAdmitted()
	})
}

func TestVulnerabilityPolicy(t *testing.T) {
	const ninetyDaysBefore = "2026-03-03"
	approval := func(id, pkg, since string) string {
		return `{"exemptions":[{"id":"` + id + `","package":"` + pkg + `","first_exempted_at":"` + since + `"}]}`
	}
	approved := approval("CVE-1", "libc6", "2026-05-01")
	unfixed := found("CVE-1", "High", "libc6", "wont-fix")
	for _, tc := range []struct {
		name       string
		now        time.Time
		exemptions string
		fixable    int
		finding    map[string]any
		refusal    string
	}{
		{name: "medium needs no approval", finding: found("CVE-1", "Medium", "libc6", "fixed")},
		{name: "unfixed high without approval", finding: unfixed, refusal: "no current exemption"},
		{name: "unfixed critical without approval", finding: found("CVE-1", "Critical", "libc6", "not-fixed"), refusal: "no current exemption"},
		{name: "unfixed high with approval", exemptions: approved, finding: unfixed},
		{name: "unfixed critical with approval", exemptions: approved, finding: found("CVE-1", "Critical", "libc6", "unknown")},
		{name: "a fixable high cannot be exempted", exemptions: approved, finding: found("CVE-1", "High", "libc6", "fixed"), refusal: "has a fix"},
		{name: "a fixable count with no matching finding", fixable: 1, refusal: "fixable"},
		{name: "approval for another package", exemptions: approval("CVE-1", "perl-base", "2026-05-01"), finding: unfixed, refusal: "no current exemption"},
		{name: "approval for another vulnerability", exemptions: approval("CVE-2", "libc6", "2026-05-01"), finding: unfixed, refusal: "no current exemption"},
		{name: "last instant of the ninety days", now: testNow.Add(-time.Nanosecond), exemptions: approval("CVE-1", "libc6", ninetyDaysBefore), finding: unfixed},
		{name: "exactly ninety days", exemptions: approval("CVE-1", "libc6", ninetyDaysBefore), finding: unfixed, refusal: "no current exemption"},
		{name: "approval dated tomorrow", exemptions: approval("CVE-1", "libc6", "2026-06-02"), finding: unfixed, refusal: "no current exemption"},
		{name: "file is not JSON", exemptions: "CVE-1 libc6", refusal: "malformed"},
		{name: "file without the list", exemptions: `{}`, refusal: "malformed"},
		{name: "entry without a package", exemptions: approval("CVE-1", "", "2026-05-01"), refusal: "incomplete entry"},
		{name: "entry without an id", exemptions: approval("", "libc6", "2026-05-01"), refusal: "incomplete entry"},
		{name: "entry with an unreadable date", exemptions: approval("CVE-1", "libc6", "May 2026"), refusal: "incomplete entry"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(t)
			if !tc.now.IsZero() {
				f.now = tc.now
			}
			if tc.exemptions != "" {
				f.write("exemptions.json", tc.exemptions)
			}
			findings := []map[string]any{}
			if tc.finding != nil {
				findings = append(findings, tc.finding)
			}
			f.scan(scanned(f.now.Add(-time.Hour), tc.fixable, findings...))
			if tc.refusal == "" {
				f.wantAdmitted()
				return
			}
			f.wantRefused(tc.refusal)
		})
	}
}

func TestAMissingExemptionFileRefusesEvenACleanScan(t *testing.T) {
	f := newFixture(t)
	if err := os.Remove(f.cfg.ExemptionsPath); err != nil {
		t.Fatal(err)
	}
	f.wantRefused("exemption file")
}

func TestAVerifiedResultIsReusedForAtMostAnHour(t *testing.T) {
	f := newFixture(t)
	f.wantAdmitted()
	f.write("mode", "fail")

	f.now = testNow.Add(time.Hour - time.Nanosecond)
	f.wantAdmitted()
	f.now = testNow.Add(time.Hour)
	f.wantRefused("verification failed")
}

func TestAVerifiedResultIsNotReusedPastTheScansExpiry(t *testing.T) {
	f := newFixture(t)
	f.scan(scanned(testNow.Add(-30*24*time.Hour+time.Minute), 0))
	f.wantAdmitted()
	f.scan(scanned(testNow, 0))

	f.now = testNow.Add(time.Minute)
	f.wantAdmitted()
	if got := len(f.calls()); got != 4 {
		t.Fatalf("CLI ran %d times, want 4: the expired result must be verified again", got)
	}
}

func TestAWithdrawnExemptionStopsACachedResult(t *testing.T) {
	f := newFixture(t)
	f.write("exemptions.json", `{"exemptions":[{"id":"CVE-1","package":"libc6","first_exempted_at":"2026-05-01"}]}`)
	f.scan(scanned(testNow, 0, found("CVE-1", "High", "libc6", "wont-fix")))
	f.wantAdmitted()

	f.write("exemptions.json", `{"exemptions":[]}`)
	f.wantRefused("no current exemption")
}

func TestARefusalIsNotRemembered(t *testing.T) {
	f := newFixture(t)
	f.scan(scanned(testNow, 1))
	f.wantRefused("fixable")

	f.scan(scanned(testNow, 0))
	f.wantAdmitted()
}

func TestAnExpiryReachedWhileVerifyingRefuses(t *testing.T) {
	f := newFixture(t, func(c *admission.Config) {
		c.Now = func() time.Time { return testNow }
	})
	f.scan(scanned(testNow.Add(-30*24*time.Hour), 0))
	f.wantRefused("expired")
}

func TestTheCLIOutputIsBounded(t *testing.T) {
	for _, tc := range []struct {
		name    string
		size    int
		refusal string
	}{
		{"at the limit", verifierLimit, ""},
		{"one byte over", verifierLimit + 1, "exceeds its limit"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(t)
			raw, err := json.Marshal(tc.size)
			if err != nil {
				t.Fatal(err)
			}
			f.write("size", string(raw))
			if tc.refusal == "" {
				f.wantAdmitted()
				return
			}
			f.wantRefused(tc.refusal)
		})
	}
}

func TestAVerifierThatDoesNotAnswerIsCutOff(t *testing.T) {
	f := newFixture(t, func(c *admission.Config) { c.Timeout = 500 * time.Millisecond })
	f.write("mode", "hang")

	started := time.Now()
	if err := f.admit(); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("Admit = %v, want the deadline", err)
	}
	if waited := time.Since(started); waited > 10*time.Second {
		t.Fatalf("waited %v for a verifier with a 500ms budget", waited)
	}
}

func TestACancelledRequestStopsVerificationAndWaiting(t *testing.T) {
	f := newFixture(t)
	f.write("mode", "hang")

	running, stopRunning := context.WithCancel(context.Background())
	first := make(chan error, 1)
	go func() { first <- f.gate.Admit(running) }()
	for deadline := time.Now().Add(10 * time.Second); len(f.calls()) == 0; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("the verifier never started")
		}
	}

	queued, stopQueued := context.WithCancel(context.Background())
	stopQueued()
	if err := f.gate.Admit(queued); !errors.Is(err, context.Canceled) || !strings.Contains(err.Error(), "waiting") {
		t.Fatalf("queued Admit = %v, want it to give up waiting", err)
	}

	stopRunning()
	select {
	case err := <-first:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("Admit = %v, want the cancellation", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("cancelling the request did not stop the verifier")
	}
}

func TestARefusalDoesNotRepeatWhatTheCLIPrinted(t *testing.T) {
	f := newFixture(t)
	f.write("mode", "fail")

	err := f.admit()
	if err == nil {
		t.Fatal("a failing verifier admitted the image")
	}
	for _, leaked := range []string{"ghp_secret", "password"} {
		if strings.Contains(err.Error(), leaked) {
			t.Errorf("refusal %q repeats the verifier's stderr", err)
		}
	}
}

func TestOnlyADigestPinnedImageAndACompleteConfigurationBuildAGate(t *testing.T) {
	good := admission.Config{Image: "host:5000/repo@sha256:" + imageDigest, CLI: "gh", ExemptionsPath: "x.json"}
	if _, err := admission.New(good); err != nil {
		t.Fatalf("a digest-pinned image on a registry port was refused: %v", err)
	}
	for name, spoil := range map[string]func(*admission.Config){
		"tag only":           func(c *admission.Config) { c.Image = "repo:latest" },
		"short digest":       func(c *admission.Config) { c.Image = "repo@sha256:" + imageDigest[1:] },
		"long digest":        func(c *admission.Config) { c.Image = "repo@sha256:" + imageDigest + "1" },
		"no CLI":             func(c *admission.Config) { c.CLI = "" },
		"no exemption file":  func(c *admission.Config) { c.ExemptionsPath = "" },
		"whitespace in name": func(c *admission.Config) { c.Image = "re po@sha256:" + imageDigest },
	} {
		cfg := good
		spoil(&cfg)
		if _, err := admission.New(cfg); err == nil {
			t.Errorf("%s: a gate was built from %+v", name, cfg)
		}
	}
}
