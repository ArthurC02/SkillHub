package run

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
)

func compatible() ProviderCapability {
	healthy := true
	c := ProviderCapability{
		Provider: "test_provider",
		Runtimes: []RuntimeSupport{{
			Runtime:          defaultRuntime,
			Versions:         []string{"0.1.0", "0.4.2"},
			AgentIntegration: []string{defaultAgentIntegration},
		}},
		MaxResources: DefaultResourceLimits(),
	}
	c.Isolation.Strength = "strong"
	c.Isolation.Rootless = true
	c.Network.EgressModes = []string{"default_deny"}
	c.Availability.Healthy = &healthy
	return c
}

func requirementsWithIsolation(isolation IsolationStrength, cleanMode bool) Requirements {
	return requirementsFromPolicy(policySnapshot{
		ResourceLimits:   DefaultResourceLimits(),
		Egress:           EgressPolicy{Mode: "default_deny"},
		MinimumIsolation: isolation,
		CleanMode:        cleanMode,
	})
}

func defaultRequirements() Requirements { return requirementsWithIsolation(strongIsolation, false) }

func developmentRequirements() Requirements { return requirementsWithIsolation(weakIsolation, false) }

func cleanRequirements() Requirements { return requirementsWithIsolation(noIsolation, true) }

func TestRequirementsRetainTheRunSnapshotDeploymentPolicy(t *testing.T) {
	requirements := requirementsFromPolicy(policySnapshot{
		ResourceLimits:   DefaultResourceLimits(),
		Egress:           EgressPolicy{Mode: "default_deny"},
		MinimumIsolation: noIsolation,
		CleanMode:        true,
	})

	if requirements.MinimumIsolation != noIsolation || !requirements.AcceptUnenforced {
		t.Fatalf("requirements = %+v, want the deployment policy captured by the run", requirements)
	}
}

func weakDeployment() Deployment {
	return Deployment{MinimumIsolation: weakIsolation}
}

func cleanModeDeployment(releasesFile string) Deployment {
	return Deployment{MinimumIsolation: noIsolation, CleanMode: true, CleanModeReleases: releasesFile}
}

func TestMatchAcceptsACompatibleProviderAndResolvesTheRuntimeVersion(t *testing.T) {
	profile, err := Match(compatible(), defaultRequirements())
	if err != nil {
		t.Fatalf("a compatible provider was refused: %v", err)
	}

	if profile.RuntimeVersion != "0.4.2" {
		t.Errorf("resolved runtime version = %q, want 0.4.2", profile.RuntimeVersion)
	}
	if profile.Runtime != defaultRuntime || profile.AgentIntegration != defaultAgentIntegration {
		t.Errorf("resolved profile = %+v, want the requested runtime and integration mode", profile)
	}
}

func TestMatchRefusesIncompatibleProviders(t *testing.T) {
	unhealthy := false
	for _, tc := range []struct {
		name    string
		break_  func(*ProviderCapability)
		wantSay string
	}{
		{"unhealthy", func(c *ProviderCapability) { c.Availability.Healthy = &unhealthy }, "unhealthy"},
		{"unnamed isolation strength", func(c *ProviderCapability) { c.Isolation.Strength = "process" }, "isolates"},
		{"undeclared isolation", func(c *ProviderCapability) { c.Isolation.Strength = "" }, "isolates"},
		{"runs as root", func(c *ProviderCapability) { c.Isolation.Rootless = false }, "unprivileged"},
		{"no egress mode the request can use", func(c *ProviderCapability) {
			c.Network.EgressModes = []string{"something_else"}
		}, "egress"},

		{"declares no egress modes at all", func(c *ProviderCapability) {
			c.Network.EgressModes = nil
		}, "egress"},
		{"different runtime", func(c *ProviderCapability) {
			c.Runtimes[0].Runtime = "some_other_sdk"
		}, "does not support"},
		{"no versions declared", func(c *ProviderCapability) {
			c.Runtimes[0].Versions = nil
		}, "does not support"},
		{"wrong integration mode", func(c *ProviderCapability) {
			c.Runtimes[0].AgentIntegration = []string{"provider_hosted_agent"}
		}, "mode"},
		{"too little memory", func(c *ProviderCapability) {
			c.MaxResources.MemoryBytes = 1 << 30
		}, "memory"},
		{"too little disk", func(c *ProviderCapability) { c.MaxResources.DiskBytes = 1 << 30 }, "disk"},
		{"too few processes", func(c *ProviderCapability) { c.MaxResources.MaxPIDs = 8 }, "processes"},
		{"wall clock too short", func(c *ProviderCapability) {
			c.MaxResources.WallClockHardSeconds = 60
		}, "wall clock"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c := compatible()
			tc.break_(&c)
			_, err := Match(c, defaultRequirements())
			if err == nil {
				t.Fatalf("%s was accepted", tc.name)
			}
			if !strings.Contains(err.Error(), tc.wantSay) {
				t.Errorf("reason = %q, want it to mention %q", err, tc.wantSay)
			}
			if !strings.Contains(err.Error(), "test_provider") {
				t.Errorf("reason = %q, want it to name the provider", err)
			}
			said := inInterfaceLanguage(t, err)
			if !hasHan(said) {
				t.Errorf("the sentence the user reads is %q; it reaches the screen, so it is "+
					"written in the interface language", said)
			}
			if !strings.Contains(said, "test_provider") {
				t.Errorf("the sentence the user reads is %q, want it to name the provider too", said)
			}
		})
	}
}

func inInterfaceLanguage(t *testing.T, err error) string {
	t.Helper()
	refusal, ok := errors.AsType[providerRefusal](err)
	if !ok {
		t.Fatalf("%v carries no sentence for the screen, so the caller would print the English", err)
	}
	return refusal.inWords
}

func TestMatchRefusesHostKernelIsolationUnlessTheDeploymentIsADevelopmentOne(t *testing.T) {
	c := compatible()
	c.Isolation.Strength = "weak"

	_, err := Match(c, defaultRequirements())
	if err == nil {
		t.Fatal("a host-kernel provider was accepted by a deployment that never opted in")
	}
	if !strings.Contains(err.Error(), "test_provider") {
		t.Errorf("reason = %q, want it to name the provider", err)
	}

	if !strings.Contains(err.Error(), "deployment") {
		t.Errorf("reason = %q, want it to say the deployment is what refuses this provider", err)
	}

	if _, err := Match(c, developmentRequirements()); err != nil {
		t.Errorf("a development deployment could not run its own sandbox: %v", err)
	}

	for _, strength := range []IsolationStrength{"process", ""} {
		bare := compatible()
		bare.Isolation.Strength = strength
		if _, err := Match(bare, developmentRequirements()); err == nil {
			t.Errorf("isolation %q was accepted by a development deployment", strength)
		}
	}
}

func TestMatchAcceptsAStrongerEgressModeButNeverAWeakerOne(t *testing.T) {
	noEgress := compatible()
	noEgress.Network.EgressModes = []string{"none"}

	req := defaultRequirements()
	if req.EgressAllowed != 0 {
		t.Fatalf("the default policy allows %d destinations, want none", req.EgressAllowed)
	}
	if _, err := Match(noEgress, req); err != nil {
		t.Errorf("a provider with no egress at all was refused a run allowed to reach nothing: %v", err)
	}

	needsEgress := req
	needsEgress.EgressAllowed = 1
	_, err := Match(noEgress, needsEgress)
	if err == nil {
		t.Fatal("a run with an allow list was sent to a provider with no route out")
	}
	if !strings.Contains(err.Error(), "allow list") {
		t.Errorf("reason = %q, want it to name the allow list as the thing that did not fit", err)
	}

	proxied := compatible()
	proxied.Network.EgressModes = []string{"default_deny"}
	strict := req
	strict.EgressMode = "none"
	if _, err := Match(proxied, strict); err == nil {
		t.Error("a default_deny provider was accepted for a run that asked for no egress at all")
	}
}

func TestMatchRefusesAnUndeclaredCeiling(t *testing.T) {
	c := compatible()
	c.MaxResources = ResourceLimits{}
	if _, err := Match(c, defaultRequirements()); err == nil {
		t.Fatal("a provider that declared no ceilings accepted a bounded run")
	}
}

func TestMatchChecksEveryResourceCeiling(t *testing.T) {
	checks := map[string]func(*ResourceLimits){
		"vcpu":                func(l *ResourceLimits) { l.VCPU = 1 },
		"memory":              func(l *ResourceLimits) { l.MemoryBytes = 1 },
		"disk":                func(l *ResourceLimits) { l.DiskBytes = 1 },
		"processes":           func(l *ResourceLimits) { l.MaxPIDs = 1 },
		"open files":          func(l *ResourceLimits) { l.MaxOpenFiles = 1 },
		"soft wall clock":     func(l *ResourceLimits) { l.WallClockSoftSeconds = 1 },
		"hard wall clock":     func(l *ResourceLimits) { l.WallClockHardSeconds = 1 },
		"artifact total":      func(l *ResourceLimits) { l.ArtifactTotalBytes = 1 },
		"artifact file":       func(l *ResourceLimits) { l.ArtifactFileBytes = 1 },
		"input token budget":  func(l *ResourceLimits) { l.TokenBudget.MaxInputTokens = 1 },
		"output token budget": func(l *ResourceLimits) { l.TokenBudget.MaxOutputTokens = 1 },
	}
	for name, lower := range checks {
		t.Run(name, func(t *testing.T) {
			c := compatible()
			lower(&c.MaxResources)
			_, err := Match(c, defaultRequirements())
			if err == nil {
				t.Fatal("provider accepted a run above its declared ceiling")
			}
			if said := inInterfaceLanguage(t, err); !hasHan(said) || strings.Contains(said, name) {
				t.Errorf("the %s ceiling reads %q on screen; every ceiling needs its own word in "+
					"the interface language, not the English one this table is keyed by", name, said)
			}
		})
	}
}

func TestClassifyResultSeparatesWorkloadFailureFromProviderFailure(t *testing.T) {
	result := func(status ProviderResultStatus, class string) *RunResult {
		r := &RunResult{Status: status}
		if class != "" {
			r.Error = &RunError{Class: class, Message: "provider said so"}
		}
		return r
	}
	for _, tc := range []struct {
		name             string
		in               ProviderRun
		wantStatus       gen.RunStatus
		wantFailureClass FailureClass
	}{
		{
			"workload succeeded",
			ProviderRun{State: ProviderStateCompleted, Result: result("succeeded", "")},
			gen.RunStatusSucceeded, "",
		},
		{
			"workload ran and reported failure",
			ProviderRun{State: ProviderStateCompleted, Result: result("failed", "execution")},
			gen.RunStatusFailed, failureWorkload,
		},
		{
			"provider could not carry the attempt",
			ProviderRun{State: ProviderStateFailed, Result: result("failed", "provision")},
			gen.RunStatusFailed, failureProvider,
		},
		{
			"provider enforced its wall clock",
			ProviderRun{State: ProviderStateFailed, Result: result("timed_out", "timeout")},
			gen.RunStatusTimedOut, failureTimeout,
		},
		{
			"cancelled",
			ProviderRun{State: ProviderStateCancelled, Result: result("cancelled", "cancelled")},
			gen.RunStatusCancelled, failureCancelled,
		},
		{
			"workload hit a resource limit and the provider completed",
			ProviderRun{State: ProviderStateCompleted, Result: result("failed", "resource_limit")},
			gen.RunStatusFailed, failureResourceLimit,
		},
		{
			"workload hit a resource limit and the provider failed",
			ProviderRun{State: ProviderStateFailed, Result: result("failed", "resource_limit")},
			gen.RunStatusFailed, failureResourceLimit,
		},
		{

			"terminal with no result at all",
			ProviderRun{State: ProviderStateCompleted},
			gen.RunStatusFailed, failureProvider,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ending, _ := classifyResult(tc.in)
			status, failureClass, message := ending.to, ending.failure, ending.reason
			if status != tc.wantStatus {
				t.Errorf("status = %q, want %q", status, tc.wantStatus)
			}
			if failureClass != tc.wantFailureClass {
				t.Errorf("failure class = %q, want %q", failureClass, tc.wantFailureClass)
			}
			if status != gen.RunStatusSucceeded && message == "" {
				t.Error("a failed run was classified with no message to show the user")
			}
			if !IsTerminal(status) {
				t.Errorf("classify produced the non-terminal status %q", status)
			}
		})
	}
}

func TestClassifyResultRelaysTheResourceLimitTheSandboxNamed(t *testing.T) {
	const memory = "記憶體用到上限；寫進 /work、/out 與 /tmp 的檔案也算在內"
	for _, tc := range []struct {
		name       string
		message    string
		wantReason statusReason
	}{
		{"the sandbox named the memory limit", memory, statusReason(memory)},
		{"the sandbox named nothing", "", "工作負載撞到了這次申請的資源上限"},
		{"the sandbox spoke only English", "memory limit reached", "工作負載撞到了這次申請的資源上限"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			pr := ProviderRun{State: ProviderStateCompleted, Result: &RunResult{
				Status: "failed", Error: &RunError{Class: "resource_limit", Message: tc.message},
			}}
			ending, errClass := classifyResult(pr)
			if ending.reason != tc.wantReason {
				t.Errorf("reason = %q, want %q", ending.reason, tc.wantReason)
			}
			if errClass != "resource_limit" {
				t.Errorf("attempt error class = %q, want resource_limit", errClass)
			}
		})
	}
}

func TestAResourceLimitDoesNotOutrankACancellationOrATimeout(t *testing.T) {
	limit := &RunError{Class: "resource_limit", Message: "process limit reached; the workload may run at most 8 processes"}
	for _, tc := range []struct {
		name string
		in   ProviderRun
		want FailureClass
	}{
		{"timed out", ProviderRun{State: ProviderStateFailed, Result: &RunResult{Status: "timed_out", Error: limit}}, failureTimeout},
		{"cancelled", ProviderRun{State: ProviderStateCancelled, Result: &RunResult{Status: "cancelled", Error: limit}}, failureCancelled},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if ending, _ := classifyResult(tc.in); ending.failure != tc.want {
				t.Errorf("failure class = %q, want %q", ending.failure, tc.want)
			}
		})
	}
}

func dispatchedAttempt(at time.Time) gen.RunAttempt {
	handle := "sbx-1"
	return gen.RunAttempt{ProviderRunID: &handle, StartedAt: pgtype.Timestamptz{Time: at, Valid: true}}
}

func TestTheWallClockRunsFromTheFirstDispatchNotFromCreation(t *testing.T) {
	created := time.Date(2026, 8, 16, 12, 0, 0, 0, time.UTC)
	first, second := created.Add(time.Hour), created.Add(2*time.Hour)
	policy, err := json.Marshal(policySnapshot{ResourceLimits: ResourceLimits{WallClockHardSeconds: 120}})
	if err != nil {
		t.Fatal(err)
	}
	run := gen.Run{CreatedAt: pgtype.Timestamptz{Time: created, Valid: true}}
	refused := gen.RunAttempt{StartedAt: pgtype.Timestamptz{Time: created.Add(time.Minute), Valid: true}}
	attempts := []gen.RunAttempt{refused, dispatchedAttempt(second), dispatchedAttempt(first)}

	if got, want := clockFor(run, policy, attempts).deadline(), first.Add(2*time.Minute); !got.Equal(want) {
		t.Errorf("deadline = %s, want the earliest dispatch plus the frozen policy's 2m, %s", got, want)
	}

	noPolicy := []byte(`{}`)
	want := first.Add(time.Duration(DefaultResourceLimits().WallClockHardSeconds) * time.Second)
	if got := clockFor(run, noPolicy, attempts).deadline(); !got.Equal(want) {
		t.Errorf("deadline without a policy = %s, want the default counted from dispatch, %s", got, want)
	}
	if reason := clockFor(run, noPolicy, attempts).timeoutReason(); !strings.Contains(string(reason), "硬性時間上限") {
		t.Errorf("reason = %q, want it to name the wall clock", reason)
	}
}

func TestTimeTheQueueWasHeldExtendsTheSlotWaitLimit(t *testing.T) {
	created := time.Date(2026, 8, 16, 12, 0, 0, 0, time.UTC)
	clock := clockFor(gen.Run{CreatedAt: pgtype.Timestamptz{Time: created, Valid: true}}, []byte(`{}`), nil)
	clock.held = 15 * time.Minute

	if clock.expired(created.Add(SlotWaitLimit + 15*time.Minute)) {
		t.Error("the run expired at the wait limit plus the held time, want it still waiting")
	}
	if !clock.expired(created.Add(SlotWaitLimit + 15*time.Minute + time.Nanosecond)) {
		t.Error("the run is still waiting past the wait limit plus the held time")
	}
}

func TestARunNobodyHasAcceptedWaitsForASlotUpToTheWaitLimit(t *testing.T) {
	created := time.Date(2026, 8, 16, 12, 0, 0, 0, time.UTC)
	run := gen.Run{CreatedAt: pgtype.Timestamptz{Time: created, Valid: true}}
	refused := gen.RunAttempt{StartedAt: pgtype.Timestamptz{Time: created, Valid: true}}
	clock := clockFor(run, []byte(`{}`), []gen.RunAttempt{refused})

	if !clock.waiting() {
		t.Fatal("a run whose only attempt got no provider handle is not waiting")
	}
	if clock.expired(created.Add(SlotWaitLimit)) {
		t.Error("the run expired exactly at the wait limit, want it still waiting")
	}
	if !clock.expired(created.Add(SlotWaitLimit + time.Nanosecond)) {
		t.Error("the run is still waiting past the wait limit")
	}
	if reason := clock.timeoutReason(); !strings.Contains(string(reason), "排隊") {
		t.Errorf("reason = %q, want it to say the run timed out waiting in the queue", reason)
	}
}

func registryWithCapabilities(capabilities ...ProviderCapability) *Registry {
	r := &Registry{cached: map[string]cachedCapability{}}
	for _, c := range capabilities {
		r.Providers = append(r.Providers, NewProvider(c.Provider, "http://127.0.0.1:1", ""))
		r.cached[c.Provider] = cachedCapability{capability: c, at: time.Now()}
	}
	return r
}

func withSlots(name string, free int) ProviderCapability {
	c := compatible()
	c.Provider = name
	c.Availability.ConcurrentRunSlots = free
	return c
}

func TestPlaceOffersOnlyProvidersWithAFreeSlotMostFreeFirst(t *testing.T) {
	registry := registryWithCapabilities(withSlots("one_free", 1), withSlots("full", 0), withSlots("three_free", 3))

	placements, err := registry.Place(context.Background(), defaultRequirements(), nil)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, p := range placements {
		names = append(names, p.Provider.Name())
	}
	if got, want := strings.Join(names, ","), "three_free,one_free"; got != want {
		t.Errorf("placements = %s, want %s", got, want)
	}
}

func TestPlaceTellsAFullFleetApartFromOneThatCannotRunTheRequest(t *testing.T) {
	incompatible := withSlots("weak", 4)
	incompatible.Isolation.Strength = "weak"
	drained := withSlots("drained", 4)
	halted := map[string]SetAsideProvider{"drained": {Why: "drained (incident)", MayComeBack: true}}

	cases := []struct {
		name     string
		registry *Registry
		want     error
	}{
		{"every compatible provider is full", registryWithCapabilities(withSlots("full", 0), incompatible), ErrNoFreeSlot},
		{"no provider can run it at all", registryWithCapabilities(incompatible), ErrNoCompatibleProvider},
		{"the only free provider is drained", registryWithCapabilities(drained, withSlots("full", 0)), ErrNoFreeSlot},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := tc.registry.Place(context.Background(), defaultRequirements(), halted)
			if !errors.Is(err, tc.want) {
				t.Errorf("err = %v, want %v", err, tc.want)
			}
		})
	}
}

func unhealthy(name string) ProviderCapability {
	c := withSlots(name, 4)
	no := false
	c.Availability.Healthy = &no
	return c
}

func neverFits(name string) ProviderCapability {
	c := withSlots(name, 4)
	c.Isolation.Strength = weakIsolation
	return c
}

func TestAPoolThatMayRecoverIsToldApartFromOneThatCouldNeverRunTheRequest(t *testing.T) {
	unreachable := &Registry{
		Providers: []SandboxProvider{NewProvider("gone", "http://127.0.0.1:1", "")},
		cached:    map[string]cachedCapability{},
	}
	halted := map[string]SetAsideProvider{
		"drained": {Why: "drained (incident)", MayComeBack: true},
		"lost":    {Why: "lost this run's earlier attempt"},
	}

	for _, tc := range []struct {
		name     string
		registry *Registry
		want     error
	}{
		{"the only sandbox already lost this run once",
			registryWithCapabilities(withSlots("lost", 4)), ErrNoCompatibleProvider},
		{"the only sandbox reports itself unhealthy",
			registryWithCapabilities(unhealthy("sick")), ErrNoSandboxAvailableYet},
		{"the only sandbox is drained", registryWithCapabilities(withSlots("drained", 4)), ErrNoSandboxAvailableYet},
		{"the only sandbox does not answer", unreachable, ErrNoSandboxAvailableYet},
		{"one sandbox may recover and one never fits",
			registryWithCapabilities(unhealthy("sick"), neverFits("weak")), ErrNoSandboxAvailableYet},
		{"no sandbox could ever run it", registryWithCapabilities(neverFits("weak")), ErrNoCompatibleProvider},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := tc.registry.Place(context.Background(), defaultRequirements(), halted)
			if !errors.Is(err, tc.want) {
				t.Fatalf("err = %v, want %v", err, tc.want)
			}
			other := ErrNoCompatibleProvider
			if errors.Is(tc.want, ErrNoCompatibleProvider) {
				other = ErrNoSandboxAvailableYet
			}
			if errors.Is(err, other) {
				t.Errorf("err = %v is both %v and %v; the caller keys on which one it is", err, tc.want, other)
			}
		})
	}
}

func TestMatchIsAnAllowListSoAnUnnamedIsolationStrengthIsRefused(t *testing.T) {
	for _, strength := range []IsolationStrength{"gvisor", "banana", "strongest", "STRONG", "strong "} {
		c := compatible()
		c.Isolation.Strength = strength
		if _, err := Match(c, defaultRequirements()); err == nil {
			t.Errorf("isolation %q was accepted; only the strengths written down here may run anything", strength)
		}
	}

	c := compatible()
	c.Isolation.Strength = "strong"
	if _, err := Match(c, defaultRequirements()); err != nil {
		t.Errorf("the production isolation baseline was refused: %v", err)
	}
}

func TestMatchAcceptsCleanOnlyUnderItsOwnOptIn(t *testing.T) {
	c := compatible()
	c.Isolation.Strength = "none"

	if _, err := Match(c, defaultRequirements()); err == nil {
		t.Fatal("a provider with no isolation was accepted by a deployment that never opted in")
	}

	if _, err := Match(c, developmentRequirements()); err == nil {
		t.Error("DEV_LOGIN alone accepted a provider that does not isolate at all")
	}

	if _, err := Match(c, cleanRequirements()); err != nil {
		t.Errorf("the clean test mode could not dispatch to its own driver: %v", err)
	}

	for _, strength := range []IsolationStrength{"process", ""} {
		bare := compatible()
		bare.Isolation.Strength = strength
		if _, err := Match(bare, cleanRequirements()); err == nil {
			t.Errorf("isolation %q was accepted by a clean-test deployment", strength)
		}
	}

	stronger := compatible()
	stronger.Isolation.Strength = strongIsolation
	if _, err := Match(stronger, cleanRequirements()); err != nil {
		t.Errorf("the clean test mode refused a provider that isolates more strongly than it asks for: %v", err)
	}
}

func TestMatchRefusesAProviderThatDoesNotEnforceWhatItDeclares(t *testing.T) {
	c := compatible()
	c.MaxResourcesUnenforced = []string{"vcpu", "disk_bytes"}
	_, err := Match(c, defaultRequirements())
	if err == nil {
		t.Fatal("a provider naming ceilings it does not enforce was dispatched to")
	}

	for _, want := range []string{"test_provider", "vcpu", "disk_bytes"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("reason = %q, want it to mention %q", err, want)
		}
	}

	clean := compatible()
	clean.Isolation.Strength = "none"
	clean.MaxResourcesUnenforced = []string{"vcpu"}
	if _, err := Match(clean, cleanRequirements()); err != nil {
		t.Errorf("the clean test mode could not dispatch to its own driver: %v", err)
	}
}

func TestMatchRefusesAProviderThatDeclaresEgressItDoesNotEnforce(t *testing.T) {
	c := compatible()
	c.Network.EgressUnenforced = true
	_, err := Match(c, defaultRequirements())
	if err == nil {
		t.Fatal("a provider that filters nothing was dispatched to in a deployment that requires a boundary")
	}

	for _, want := range []string{"test_provider", "egress"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("reason = %q, want it to mention %q", err, want)
		}
	}

	clean := compatible()
	clean.Isolation.Strength = "none"
	clean.Network.EgressUnenforced = true
	req := cleanRequirements()
	req.EgressMode, req.EgressAllowed = "default_deny", 1
	if _, err := Match(clean, req); err != nil {
		t.Errorf("the clean test mode could not take a run that names a destination: %v", err)
	}
}

func TestAProviderThatCannotReapDetachedDescendantsRunsButSaysSo(t *testing.T) {
	no, yes := false, true
	c := compatible()
	c.Isolation.Strength = "none"
	c.Isolation.ReapsDetachedDescendants = &no
	if _, err := Match(c, cleanRequirements()); err != nil {
		t.Fatalf("a clean provider was refused for a disclosure-shaped fact: %v", err)
	}

	for _, tc := range []struct {
		what  string
		reaps *bool
		want  bool
	}{
		{"declared false", &no, true},
		{"declared true", &yes, false},
		{"not declared at all", nil, false},
	} {
		c.Isolation.ReapsDetachedDescendants = tc.reaps
		if got := detachedDescendantsSurvive(c); got != tc.want {
			t.Errorf("%s: summary would say descendants survive = %v, want %v", tc.what, got, tc.want)
		}
	}
}

func contentSourceRun() gen.Run {
	return gen.Run{
		WorkspaceID:    mustTestUUID("11111111-1111-1111-1111-111111111111"),
		SkillVersionID: mustTestUUID("22222222-2222-2222-2222-222222222222"),
	}
}

func mustTestUUID(s string) pgtype.UUID {
	var id pgtype.UUID
	if err := id.Scan(s); err != nil {
		panic(err)
	}
	return id
}

func curatedSource() ContentSource {
	return ContentSource{CurationTier: string(curatedTier), CuratedVersionIsThisOne: true}
}

func TestTheContentSourceGateDoesNothingOutsideTheCleanTestMode(t *testing.T) {
	called := false
	svc := &Service{Deployment: weakDeployment(), Registry: registryReaderFuncs{contentSource: func(context.Context, pgtype.UUID, pgtype.UUID) (ContentSource, bool, error) {
		called = true
		return ContentSource{CurationTier: "indexed"}, true, nil
	}}}
	if err := svc.requireCuratedContent(t.Context(), contentSourceRun()); err != nil {
		t.Fatalf("a production deployment was refused by the clean-mode content gate: %v", err)
	}
	if called {
		t.Error("the content-source read ran outside the clean test mode; it must cost the normal path nothing")
	}

	if err := (&Service{}).requireCuratedContent(t.Context(), contentSourceRun()); err != nil {
		t.Errorf("an unwired reader refused a run on a deployment that has a sandbox: %v", err)
	}
}

type curatedContentCase struct {
	what     string
	read     func(context.Context, pgtype.UUID, pgtype.UUID) (ContentSource, bool, error)
	wantPass bool
	outage   bool
	wantSaid []string
}

func assertCuratedContentCase(t *testing.T, tc curatedContentCase) {
	t.Helper()
	svc := &Service{Deployment: cleanModeDeployment("")}
	if tc.read != nil {
		svc.Registry = registryReaderFuncs{contentSource: tc.read}
	}
	err := svc.requireCuratedContent(t.Context(), contentSourceRun())
	if tc.wantPass {
		if err != nil {
			t.Fatalf("curated material was refused: %v", err)
		}
		return
	}
	if err == nil {
		t.Fatal("uncurated material was handed to a driver with no isolation boundary")
	}
	if errors.Is(err, ErrContentNotCurated) == tc.outage {
		t.Errorf("error = %v, want ErrContentNotCurated exactly when the material is known not to be curated (outage %v)", err, tc.outage)
	}
	for _, want := range tc.wantSaid {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("reason = %q, want it to mention %q", err, want)
		}
	}
}

func TestTheCleanTestModeOnlyRunsCuratedMaterial(t *testing.T) {
	for _, tc := range []curatedContentCase{
		{
			what:     "a skill in the public catalogue",
			read:     stubContentSource(ContentSource{WorkspaceIsCatalog: true, CurationTier: "indexed"}, true, nil),
			wantPass: true,
		},
		{
			what:     "a curated verdict on the exact version being run",
			read:     stubContentSource(curatedSource(), true, nil),
			wantPass: true,
		},
		{
			what: "a curated verdict on some other version",
			read: stubContentSource(ContentSource{CurationTier: string(curatedTier)}, true, nil),

			wantSaid: []string{"different version"},
		},
		{
			what:     "an ordinary imported skill",
			read:     stubContentSource(ContentSource{CurationTier: "indexed"}, true, nil),
			wantSaid: []string{"indexed", "catalogue", string(curatedTier), "sandbox"},
		},
		{
			what:     "a version whose skill is gone",
			read:     stubContentSource(ContentSource{}, false, nil),
			wantSaid: []string{"could not be found"},
		},
		{
			what:     "a read that failed",
			read:     stubContentSource(ContentSource{}, false, errors.New("connection refused")),
			outage:   true,
			wantSaid: []string{"could not be read", "connection refused"},
		},
		{
			what:     "no reader wired at all",
			read:     nil,
			wantSaid: []string{"not configured"},
		},
	} {
		t.Run(tc.what, func(t *testing.T) {
			assertCuratedContentCase(t, tc)
		})
	}
}

func TestTheContentSourceGateAsksAboutThisRunsOwnVersion(t *testing.T) {
	run := contentSourceRun()

	var gotWorkspace, gotVersion pgtype.UUID
	svc := &Service{Deployment: cleanModeDeployment(""), Registry: registryReaderFuncs{contentSource: func(_ context.Context, workspaceID, versionID pgtype.UUID) (ContentSource, bool, error) {
		gotWorkspace, gotVersion = workspaceID, versionID
		return curatedSource(), true, nil
	}}}
	if err := svc.requireCuratedContent(t.Context(), run); err != nil {
		t.Fatalf("curated material was refused: %v", err)
	}
	if gotWorkspace != run.WorkspaceID {
		t.Errorf("asked about workspace %v, want the run's own %v", gotWorkspace, run.WorkspaceID)
	}
	if gotVersion != run.SkillVersionID {
		t.Errorf("asked about version %v, want the run's own %v", gotVersion, run.SkillVersionID)
	}
}

func stubContentSource(source ContentSource, found bool, err error) func(context.Context, pgtype.UUID, pgtype.UUID) (ContentSource, bool, error) {
	return func(context.Context, pgtype.UUID, pgtype.UUID) (ContentSource, bool, error) {
		return source, found, err
	}
}

func TestTheProviderIsToldWhichDirectoryOfTheStoredPackageTheSkillIs(t *testing.T) {
	versionID := pgtype.UUID{Bytes: [16]byte{15: 9}, Valid: true}
	facts := VersionFacts{
		ID:               versionID,
		SkillID:          pgtype.UUID{Bytes: [16]byte{15: 8}, Valid: true},
		ContentHash:      "subtree-hash",
		PackageObjectKey: "packages/2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824.zip",
		SourcePath:       "skills/tidy-notes",
	}

	got := packageRefFor(facts)

	want := PackageRef{
		SkillVersionID: pgconv.UUIDString(versionID),
		ContentHash:    "subtree-hash",
		PackageSHA256:  "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
		ObjectKey:      "packages/2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824.zip",
		SourcePath:     "skills/tidy-notes",
	}
	if got != want {
		t.Fatalf("packageRefFor = %+v, want %+v; dropping the directory sends the provider a plugin "+
			"whose root holds no SKILL.md, and the run activates nothing", got, want)
	}
}

func TestASkillThatIsItsWholePackageIsDispatchedWithNoDirectory(t *testing.T) {
	got := packageRefFor(VersionFacts{
		ID:               pgtype.UUID{Bytes: [16]byte{15: 9}, Valid: true},
		ContentHash:      "package-digest",
		PackageObjectKey: "packages/one-skill.zip",
	})

	if got.SourcePath != "" {
		t.Fatalf("source path = %q, want empty; the package root already is this skill's root", got.SourcePath)
	}
}

func TestAWithheldSkillIsDispatchedWithoutItsStandIns(t *testing.T) {
	facts := VersionFacts{
		PackageObjectKey: "packages/one-skill.zip", SourcePath: "skills/tidy-notes",
		MCPTools: []MCPToolStandIn{{Reference: "mcp__calendar__create_event", Purpose: "Creates an event."}},
	}
	got := facts.withoutPackage()
	if got.PackageObjectKey != "" || got.SourcePath != "" || got.MCPTools != nil {
		t.Errorf("withoutPackage = %+v, want no package, directory or stand-ins", got)
	}
}
