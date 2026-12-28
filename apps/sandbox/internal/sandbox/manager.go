package sandbox

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"
)

type Driver interface {
	Start(ctx context.Context, providerRunID string, req RunRequest) error

	Wait(ctx context.Context, providerRunID string) (Outcome, error)

	Stop(ctx context.Context, providerRunID string, grace time.Duration) error

	Remove(ctx context.Context, providerRunID string) error

	Adopt(ctx context.Context) ([]Adopted, error)

	WorkloadDone(ctx context.Context, providerRunID string) (bool, error)
	ReleaseWorkload(ctx context.Context, providerRunID string) error

	ReadTrace(ctx context.Context, providerRunID string, offset int64) (data []byte, more bool, err error)

	ReadArtifacts(ctx context.Context, providerRunID string) ([]byte, error)

	NodeCapabilities
}

type NodeCapabilities interface {
	Healthy(ctx context.Context) bool

	Rootless() bool

	Isolation() IsolationStrength

	DedicatedWorkspacePerRun() bool

	InjectsFromGrant() []string
}

type Outcome struct {
	ExitCode     int
	OOMKilled    bool
	PidsLimitHit bool
	Output       string

	MemoryLimitHit bool
}

type Adopted struct {
	ProviderRunID string
	RunID         string
	RunAttemptID  string
	Attempt       int
	RequestHash   string
	CreatedAt     time.Time
	Running       bool
	HardDeadline  time.Time
}

type Config struct {
	Provider     string
	Runtimes     []RuntimeCapability
	MaxResources ResourceLimits

	MaxResourcesUnenforced []string

	ReapsDetachedDescendants bool
	EgressModes              []string

	EgressAllow []EgressDestination

	EgressUnenforced bool
	Slots            int
	CancelGrace      time.Duration

	ResultRetention time.Duration
}

var (
	ErrConflict = errors.New("run already dispatched with different content")

	ErrNoSlot = errors.New("no free run slot")

	ErrNotFound = errors.New("no run with this handle")

	ErrImageNotAdmitted = errors.New("runtime image not admitted")
)

type ImageAdmission interface {
	Admit(ctx context.Context) error
}

type entry struct {
	run  ProviderRun
	hash string
	stop context.CancelFunc

	secrets []string

	unmaskable bool
	timedOut   bool
	cancelled  bool

	traceURL string

	traceOffset int64

	artifactGrant *ObjectGrant

	limits ResourceLimits

	startCancel context.CancelFunc

	artifacts               []Artifact
	artifactsTruncated      bool
	artifactCollectFailures int
}

type Manager struct {
	drv Driver
	cfg Config
	now func() time.Time
	log *slog.Logger

	sink    TraceSink
	metrics *Metrics

	p02 *P02Probe

	logSecrets *LogSecrets

	admission ImageAdmission

	mu    sync.Mutex
	runs  map[string]*entry
	byKey map[string]string
	wg    sync.WaitGroup
}

func NewManager(drv Driver, cfg Config, log *slog.Logger) *Manager {
	if cfg.CancelGrace <= 0 {
		cfg.CancelGrace = 10 * time.Second
	}
	if cfg.ResultRetention <= 0 {
		cfg.ResultRetention = defaultResultRetention
	}
	return &Manager{
		drv:   drv,
		cfg:   cfg,
		now:   func() time.Time { return time.Now().UTC() },
		log:   log,
		runs:  map[string]*entry{},
		byKey: map[string]string{},
	}
}

func (m *Manager) WithTrace(sink TraceSink, mx *Metrics) *Manager {
	m.sink, m.metrics = sink, mx
	return m
}

func (m *Manager) WithLogSecrets(s *LogSecrets) *Manager {
	m.logSecrets = s
	return m
}

func (m *Manager) WithAdmission(a ImageAdmission) *Manager {
	m.admission = a
	return m
}

func (m *Manager) Capability(ctx context.Context) ProviderCapability {
	m.mu.Lock()
	live := len(m.runs)
	m.mu.Unlock()
	free := m.cfg.Slots - live
	if free < 0 {
		free = 0
	}
	return ProviderCapability{
		Provider:               m.cfg.Provider,
		Runtimes:               m.cfg.Runtimes,
		MaxResources:           m.cfg.MaxResources,
		MaxResourcesUnenforced: m.cfg.MaxResourcesUnenforced,
		Injects:                m.drv.InjectsFromGrant(),
		Isolation: Isolation{
			Strength:                 m.drv.Isolation(),
			Rootless:                 m.drv.Rootless(),
			DedicatedWorkspacePerRun: m.drv.DedicatedWorkspacePerRun(),
			ReapsDetachedDescendants: m.cfg.ReapsDetachedDescendants,
		},
		Network: &NetworkCapability{
			EgressModes:      m.cfg.EgressModes,
			EgressUnenforced: m.cfg.EgressUnenforced,
			PrivateNetwork:   true,
		},
		Features: &Features{
			ToolCalls: true,
			Scripts:   true,
			Artifacts: true,

			EventStreaming: m.sink != nil,
		},
		Availability: &Availability{
			ConcurrentRunSlots: free,

			Healthy: m.drv.Healthy(ctx) && m.p02Healthy(),
		},
		Security: m.securityCapability(),
	}
}

func (m *Manager) p02Healthy() bool {
	if m.p02 == nil {
		return true
	}
	switch m.p02.Result().State {
	case P02Fail, P02Unknown:
		return false
	default:
		return true
	}
}

func (m *Manager) securityCapability() *SecurityCapability {
	if m.p02 == nil {
		return nil
	}
	r := m.p02.Result()
	return &SecurityCapability{P02Probe: &r}
}

func (m *Manager) WithP02(ctx context.Context, probe *P02Probe) *Manager {
	m.p02 = probe
	if probe == nil {
		return m
	}
	prober, _ := m.drv.(EgressProber)
	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		probe.Run(ctx, prober, m.terminateEveryRun, m.log)
	}()
	return m
}

func (m *Manager) terminateEveryRun(r P02Result) {
	m.mu.Lock()
	ids := make([]string, 0, len(m.runs))
	for id, e := range m.runs {
		ids = append(ids, id)

		if e.startCancel != nil {
			e.startCancel()
		}
	}
	m.mu.Unlock()
	var wg sync.WaitGroup
	for _, id := range ids {

		wg.Add(1)
		go func() {
			defer wg.Done()
			ctx, cancel := context.WithTimeout(context.Background(), teardownTimeout)
			defer cancel()
			if err := m.Destroy(ctx, id); err != nil && m.log != nil {
				m.log.Error("could not destroy a run after a P-02 breach",
					"provider_run_id", id, "error", err)
			}
		}()
	}
	wg.Wait()
	if m.log != nil {
		m.log.Error("P-02 breach: terminated every live run on this node",
			"runs", len(ids), "detail", r.Detail)
	}
}

const teardownTimeout = 30 * time.Second

const defaultResultRetention = 30 * time.Minute

func (m *Manager) ReclaimStale() {
	cutoff := m.now().Add(-m.cfg.ResultRetention)
	m.mu.Lock()
	var stale []string
	for id, e := range m.runs {
		if e.run.State.Terminal() && !e.run.FinishedAt.IsZero() && e.run.FinishedAt.Before(cutoff) {
			stale = append(stale, id)
		}
	}
	m.mu.Unlock()
	for _, id := range stale {
		m.log.Warn("taking a finished run's slot back; nothing deleted it within the result retention",
			"provider_run_id", id, "result_retention", m.cfg.ResultRetention)
		if err := m.destroyBounded(id); err != nil {
			m.log.Error("could not take a finished run's slot back",
				"provider_run_id", id, "error", err)
		}
	}
}

func (m *Manager) destroyBounded(id string) error {
	ctx, cancel := context.WithTimeout(context.Background(), teardownTimeout)
	defer cancel()
	return m.Destroy(ctx, id)
}

func (m *Manager) Create(ctx context.Context, req RunRequest) (run ProviderRun, created bool, err error) {
	if err := validate(req); err != nil {
		return ProviderRun{}, false, err
	}
	if re := m.cfg.accept(req); re != nil {
		return ProviderRun{}, false, re
	}

	if err := m.p02Refusal(); err != nil {
		return ProviderRun{}, false, err
	}
	hash := HashRequest(req)
	key := attemptKey(req.RunID, req.Attempt)

	if prior, known, err := m.replay(key, hash); known {
		return prior, false, err
	}
	if refusal := m.admissionRefusal(ctx); refusal != nil {
		if prior, known, err := m.replay(key, hash); known {
			return prior, false, err
		}
		return ProviderRun{}, false, refusal
	}
	startCtx, cancelStart := context.WithCancel(ctx)
	defer cancelStart()
	id, prior, err := m.reserve(req, hash, cancelStart)
	if err != nil || id == "" {
		return prior, false, err
	}

	m.log.Info("run dispatched", "run_id", req.RunID, "attempt", req.Attempt, "provider_run_id", id)
	m.metrics.dispatched()

	if err := m.p02Refusal(); err != nil {
		_ = m.destroyBounded(id)
		return ProviderRun{}, false, err
	}

	if err := m.drv.Start(startCtx, id, req); err != nil {
		return m.startFailed(id, err)
	}
	return m.enterRunning(id, req.ResourceLimits)
}

func attemptKey(runID string, attempt int) string { return runID + "|" + fmt.Sprint(attempt) }

func (m *Manager) replay(key, hash string) (ProviderRun, bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.replayLocked(key, hash)
}

func (m *Manager) replayLocked(key, hash string) (ProviderRun, bool, error) {
	id, known := m.byKey[key]
	if !known {
		return ProviderRun{}, false, nil
	}
	e := m.runs[id]
	switch {
	case e == nil:
		return ProviderRun{}, true, ErrNotFound
	case e.hash != hash:
		return ProviderRun{}, true, ErrConflict
	}
	run := e.run
	run.ObservedAt = m.now()
	return run, true, nil
}

func (m *Manager) reserve(req RunRequest, hash string, cancelStart context.CancelFunc) (string, ProviderRun, error) {
	key := attemptKey(req.RunID, req.Attempt)
	m.mu.Lock()
	defer m.mu.Unlock()
	if prior, known, err := m.replayLocked(key, hash); known {
		return "", prior, err
	}
	if len(m.runs) >= m.cfg.Slots {
		return "", ProviderRun{}, ErrNoSlot
	}
	id := newHandle()
	e := &entry{
		hash:          hash,
		secrets:       secretsOf(req),
		traceURL:      req.Trace.IngestionURL,
		artifactGrant: artifactGrantOf(req),
		limits:        req.ResourceLimits,
		startCancel:   cancelStart,
		run: ProviderRun{
			RunID:         req.RunID,
			RunAttemptID:  req.RunAttemptID,
			Provider:      m.cfg.Provider,
			ProviderRunID: id,
			State:         StateCreating,
			CreatedAt:     m.now(),
		},
	}
	m.runs[id] = e
	m.byKey[key] = id
	m.logSecrets.hold(id, e.secrets)
	m.metrics.active(len(m.runs))
	return id, ProviderRun{}, nil
}

func (m *Manager) admissionRefusal(ctx context.Context) *RunError {
	if m.admission == nil {
		return nil
	}
	err := m.admission.Admit(ctx)
	if err == nil {
		return nil
	}
	m.log.Warn("runtime image not admitted", "error", err)
	return imageRefusal()
}

func imageRefusal() *RunError {
	return &RunError{
		Class:     ClassProvision,
		Message:   "這台執行節點目前無法確認 Runtime 映像可以使用，暫時不接新的試跑",
		Retryable: true,
	}
}

func (m *Manager) cancelRequested(id string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	e := m.runs[id]
	return e != nil && e.cancelled
}

func (m *Manager) enterRunning(id string, limits ResourceLimits) (ProviderRun, bool, error) {
	if refusal := m.p02Refusal(); refusal != nil {
		_ = m.destroyBounded(id)
		return ProviderRun{}, false, refusal
	}
	m.mu.Lock()
	current := m.runs[id]
	var running ProviderRun
	cancelled := false
	if current != nil {
		current.startCancel = nil
		current.run.State = StateRunning
		current.run.StartedAt = m.now()
		cancelled = current.cancelled
		running = current.run
		running.ObservedAt = m.now()
	}
	m.mu.Unlock()
	if current == nil {
		_ = m.destroyBounded(id)
		return ProviderRun{}, false, &RunError{
			Class: ClassProvision, Message: "執行環境在建立途中被收回", Retryable: true,
		}
	}

	soft := time.Duration(limits.WallClockSoftSeconds) * time.Second
	hard := time.Duration(limits.WallClockHardSeconds) * time.Second
	m.watch(id, soft, hard)
	if cancelled {
		m.stopWorkload(id)
	}
	return running, true, nil
}

func (m *Manager) startFailed(id string, err error) (ProviderRun, bool, error) {
	if refusal := m.p02Refusal(); refusal != nil {
		_ = m.destroyBounded(id)
		return ProviderRun{}, false, refusal
	}
	if errors.Is(err, ErrImageNotAdmitted) && !m.cancelRequested(id) {
		m.log.Warn("runtime image not admitted", "provider_run_id", id, "error", err)
		m.forget(id)
		return ProviderRun{}, false, imageRefusal()
	}
	m.stopWorkload(id)
	m.finish(id, Outcome{}, &RunError{
		Class:     ClassProvision,
		Message:   "執行環境沒有建立起來",
		Retryable: true,
	})
	m.log.Error("sandbox start failed", "provider_run_id", id, "err", err)
	run, snapshotErr := m.snapshot(id)
	if snapshotErr != nil {
		_ = m.destroyBounded(id)
		return ProviderRun{}, false, &RunError{
			Class: ClassProvision, Message: "執行環境在建立途中被收回", Retryable: true,
		}
	}
	return run, true, nil
}

func (m *Manager) stopWorkload(id string) {
	stopCtx, stopCancel := context.WithTimeout(context.Background(), m.cfg.CancelGrace+time.Second)
	defer stopCancel()
	if err := m.drv.Stop(stopCtx, id, m.cfg.CancelGrace); err != nil {
		m.log.Error("workload stop failed", "provider_run_id", id, "err", err)
	}
}

func (m *Manager) p02Refusal() error {
	if m.p02 == nil {
		return nil
	}
	r := m.p02.Result()
	if r.State != P02Fail && r.State != P02Unknown {
		return nil
	}
	return &RunError{
		Class:     ClassProvision,
		Message:   "這台執行節點的隔離檢查沒有通過，暫時不接新的試跑",
		Retryable: true,
	}
}

func (m *Manager) watch(id string, soft, hard time.Duration) {
	ctx, cancel := context.WithCancel(context.Background())
	m.mu.Lock()
	if e := m.runs[id]; e != nil {
		e.stop = cancel
	}
	m.mu.Unlock()

	timer := time.AfterFunc(soft, func() {
		m.mu.Lock()
		e := m.runs[id]
		if e == nil || e.run.State.Terminal() {
			m.mu.Unlock()
			return
		}
		e.timedOut = true
		m.mu.Unlock()
		m.log.Warn("wall clock reached, stopping sandbox", "provider_run_id", id)
		stopCtx, stopCancel := context.WithTimeout(context.Background(), hard-soft+time.Second)
		defer stopCancel()
		if err := m.drv.Stop(stopCtx, id, hard-soft); err != nil {
			m.log.Error("timeout stop failed", "provider_run_id", id, "err", err)
		}
	})

	m.wg.Add(1)
	go func() {
		defer m.wg.Done()
		defer cancel()

		stopTrace := m.startTraceCollector(id)
		out, err := m.drv.Wait(ctx, id)
		stopTrace()
		timer.Stop()

		var re *RunError
		if err != nil && ctx.Err() == nil {
			re = &RunError{Class: ClassExecution, Message: "執行環境失去聯繫，沒有等到工作負載結束", Retryable: true}
			m.log.Error("wait failed", "provider_run_id", id, "err", err)
			m.stopWorkload(id)
		}
		m.finish(id, out, re)
	}()
}

func (m *Manager) finish(id string, out Outcome, re *RunError) {
	m.mu.Lock()
	defer m.mu.Unlock()
	e := m.runs[id]
	if e == nil || e.run.State.Terminal() {
		return
	}
	now := m.now()
	e.run.FinishedAt = now
	res := &RunResult{
		RunID:         e.run.RunID,
		RunAttemptID:  e.run.RunAttemptID,
		ProviderRunID: id,
		StartedAt:     e.run.StartedAt,
		FinishedAt:    now,
		AgentOutput:   mask(out.Output, e.secrets),

		Artifacts:          e.artifacts,
		ArtifactsTruncated: e.artifactsTruncated,
	}
	switch {
	case e.cancelled:
		e.run.State, res.Status = StateCancelled, ResultCancelled
		res.Error = &RunError{Class: ClassCancelled, Message: "是使用者要求停止的"}
	case e.timedOut:

		e.run.State, res.Status = StateFailed, ResultTimedOut
		res.Error = &RunError{Class: ClassTimeout, Message: "試跑到達時間上限，被停掉了", Retryable: true}
		e.run.StateReason = "試跑到達時間上限，被停掉了"
	case re != nil:
		e.run.State, res.Status = StateFailed, ResultFailed
		res.Error = re
		e.run.StateReason = re.Message
	case out.hitMemoryCeiling():
		e.run.State, res.Status = StateCompleted, ResultFailed
		res.Error = &RunError{Class: ClassResourceLimit, Message: "記憶體用到上限；寫進 /work、/out 與 /tmp 的檔案也算在內"}
		e.run.StateReason = res.Error.Message
	case out.PidsLimitHit && out.ExitCode != 0:
		e.run.State, res.Status = StateCompleted, ResultFailed
		res.Error = &RunError{Class: ClassResourceLimit, Message: fmt.Sprintf("程序數到達上限，這次試跑最多同時有 %d 個程序", e.limits.MaxPIDs)}
		e.run.StateReason = res.Error.Message
	case out.ExitCode == 0:

		e.run.State, res.Status = StateCompleted, ResultSucceeded
	case out.ExitCode == exitTokenBudget:

		e.run.State, res.Status = StateCompleted, ResultFailed
		res.Error = &RunError{Class: ClassExecution, Message: "用量到達這次試跑的 token 上限"}
		e.run.StateReason = res.Error.Message
	default:

		e.run.State, res.Status = StateCompleted, ResultFailed
		res.Error = &RunError{Class: ClassExecution, Message: fmt.Sprintf("工作負載以結束碼 %d 失敗", out.ExitCode)}
	}
	if e.unmaskable && res.AgentOutput != "" {

		res.AgentOutput = ""
		e.run.StateReason = "工作負載的輸出沒有保留，因為節點重新啟動後無法遮掉其中的機密"
	}
	if !e.run.StartedAt.IsZero() {
		res.Usage = &RunUsage{WallClockSeconds: now.Sub(e.run.StartedAt).Seconds()}
	}
	e.run.Result = res
	m.metrics.finished(res.Status)
	m.log.Info("run finished", "provider_run_id", id, "state", e.run.State, "status", res.Status)
	time.AfterFunc(m.cfg.ResultRetention, m.ReclaimStale)
}

func (m *Manager) Get(id string) (ProviderRun, error) {
	return m.snapshot(id)
}

func (m *Manager) List() ProviderRunList {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := m.now()
	list := ProviderRunList{Provider: m.cfg.Provider, Runs: []ProviderRun{}, ObservedAt: now}
	for _, e := range m.runs {
		r := e.run
		r.Result = nil
		r.ObservedAt = now
		list.Runs = append(list.Runs, r)
	}
	return list
}

func (m *Manager) Cancel(ctx context.Context, id string) (ProviderRun, error) {
	m.mu.Lock()
	e := m.runs[id]
	if e == nil {
		m.mu.Unlock()
		return ProviderRun{}, ErrNotFound
	}
	terminal := e.run.State.Terminal()
	var cancelStart context.CancelFunc
	if !terminal {
		e.cancelled = true
		cancelStart = e.startCancel
		if e.run.CancelRequestedAt.IsZero() {
			e.run.CancelRequestedAt = m.now()
		}
	}
	run := e.run
	run.ObservedAt = m.now()
	m.mu.Unlock()

	if !terminal {
		if cancelStart != nil {
			cancelStart()
		}
		m.log.Info("cancel requested", "provider_run_id", id)
		m.stopWorkload(id)
	}
	return run, nil
}

func (m *Manager) Destroy(ctx context.Context, id string) error {
	if !issuedHandle(id) {
		return nil
	}
	m.mu.Lock()
	if e := m.runs[id]; e != nil && e.startCancel != nil {
		e.startCancel()
	}
	m.mu.Unlock()
	if err := m.drv.Remove(ctx, id); err != nil {

		m.log.Error("destroy failed", "provider_run_id", id, "err", err)
		return err
	}
	m.forget(id)
	m.log.Info("run destroyed", "provider_run_id", id)
	return nil
}

func (m *Manager) forget(id string) {
	m.mu.Lock()
	e := m.runs[id]
	if e != nil {
		if e.stop != nil {
			e.stop()
		}
		delete(m.runs, id)
		m.logSecrets.release(id)
		for k, v := range m.byKey {
			if v == id {
				delete(m.byKey, k)
			}
		}
	}
	live := len(m.runs)
	m.mu.Unlock()
	m.metrics.active(live)
}

func (m *Manager) Adopt(ctx context.Context) error {
	found, err := m.drv.Adopt(ctx)
	if err != nil {
		return err
	}
	for _, a := range found {
		e := &entry{
			hash: a.RequestHash,

			unmaskable: true,
			run: ProviderRun{
				RunID: a.RunID, RunAttemptID: a.RunAttemptID,
				Provider: m.cfg.Provider, ProviderRunID: a.ProviderRunID,
				State: StateRunning, CreatedAt: a.CreatedAt, StartedAt: a.CreatedAt,
				StateReason: "adopted after provider restart",
			},
		}
		m.mu.Lock()
		m.runs[a.ProviderRunID] = e
		m.byKey[attemptKey(a.RunID, a.Attempt)] = a.ProviderRunID
		m.mu.Unlock()

		if !a.Running {

			m.finish(a.ProviderRunID, Outcome{}, &RunError{
				Class:     ClassExecution,
				Message:   "執行節點在試跑途中重新啟動",
				Retryable: true,
			})
			continue
		}
		remaining := time.Until(a.HardDeadline)
		if remaining < 0 {
			remaining = 0
		}
		m.watch(a.ProviderRunID, remaining, remaining)
	}
	if len(found) > 0 {
		m.log.Info("adopted sandboxes after restart", "count", len(found))
	}
	return nil
}

func (m *Manager) Wait() { m.wg.Wait() }

func (m *Manager) snapshot(id string) (ProviderRun, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	e := m.runs[id]
	if e == nil {
		return ProviderRun{}, ErrNotFound
	}
	r := e.run
	r.ObservedAt = m.now()
	return r, nil
}

func validate(req RunRequest) error {
	switch {
	case req.RunID == "":
		return errors.New("run_id is required")
	case req.RunAttemptID == "":
		return errors.New("run_attempt_id is required")
	case req.Attempt < 1:
		return errors.New("attempt must be 1 or greater")
	case req.WorkspaceID == "":
		return errors.New("workspace_id is required")
	case req.TestCase.UserPrompt == "":
		return errors.New("test_case_snapshot.user_prompt is required")
	case req.Runtime.Runtime == "":
		return errors.New("runtime.runtime is required")
	case req.Egress.Mode == "":
		return errors.New("egress.mode is required")
	case req.Trace.Level == "":
		return errors.New("trace.level is required")
	}
	return nil
}

func (c Config) accept(req RunRequest) *RunError {
	if re := c.acceptRuntime(req.Runtime); re != nil {
		return re
	}
	if re := c.acceptResourceLimits(req.ResourceLimits); re != nil {
		return re
	}
	if re := c.acceptTokenBudget(req.ResourceLimits.TokenBudget); re != nil {
		return re
	}
	if re := c.acceptEgressMode(req.Egress); re != nil {
		return re
	}
	return c.acceptEgressRoutes(req.Egress.Allow)
}

func capabilityMismatch(format string, args ...any) *RunError {
	return &RunError{Class: ClassCapabilityMismatch, Message: fmt.Sprintf(format, args...), Retryable: false}
}

func (c Config) acceptRuntime(want RuntimeProfile) *RunError {
	versionAvailable := false
	for _, rt := range c.Runtimes {
		if rt.Runtime != want.Runtime {
			continue
		}
		versionAvailable = versionAvailable || slices.Contains(rt.Versions, want.RuntimeVersion)
		if !versionAvailable {
			return capabilityMismatch("runtime %s version %s is not available here", want.Runtime, want.RuntimeVersion)
		}
		if want.AgentIntegration != "" && !slices.Contains(rt.AgentIntegration, want.AgentIntegration) {
			return capabilityMismatch("agent integration %s is not supported here", want.AgentIntegration)
		}
	}
	if !versionAvailable {
		return capabilityMismatch("runtime %s is not available here", want.Runtime)
	}
	return nil
}

func missingCeiling(l ResourceLimits) bool {
	return l.VCPU <= 0 || l.MemoryBytes <= 0 || l.DiskBytes <= 0 || l.MaxPIDs <= 0 || l.MaxOpenFiles <= 0 ||
		l.WallClockSoftSeconds <= 0 || l.WallClockHardSeconds <= 0 ||
		l.ArtifactTotalBytes <= 0 || l.ArtifactFileBytes <= 0
}

func (c Config) acceptResourceLimits(l ResourceLimits) *RunError {
	ceiling := c.MaxResources
	switch {
	case missingCeiling(l):
		return capabilityMismatch("resource_limits must set every ceiling: this provider will not run unbounded")
	case missingCeiling(ceiling):
		return capabilityMismatch("provider capability must declare every resource ceiling")
	case l.WallClockHardSeconds <= l.WallClockSoftSeconds:
		return capabilityMismatch("wall_clock_hard_seconds must be greater than wall_clock_soft_seconds")
	case l.VCPU > ceiling.VCPU:
		return capabilityMismatch("vcpu %.2f exceeds the %.2f this provider can enforce", l.VCPU, ceiling.VCPU)
	case l.MemoryBytes > ceiling.MemoryBytes:
		return capabilityMismatch("memory_bytes %d exceeds the %d this provider can enforce", l.MemoryBytes, ceiling.MemoryBytes)
	case l.DiskBytes > ceiling.DiskBytes:
		return capabilityMismatch("disk_bytes %d exceeds the %d this provider can enforce", l.DiskBytes, ceiling.DiskBytes)
	case l.MaxPIDs > ceiling.MaxPIDs:
		return capabilityMismatch("max_pids %d exceeds the %d this provider can enforce", l.MaxPIDs, ceiling.MaxPIDs)
	case l.MaxOpenFiles > ceiling.MaxOpenFiles:
		return capabilityMismatch("max_open_files %d exceeds the %d this provider can enforce", l.MaxOpenFiles, ceiling.MaxOpenFiles)
	case l.WallClockSoftSeconds > ceiling.WallClockSoftSeconds:
		return capabilityMismatch("wall_clock_soft_seconds %d exceeds the %d this provider allows", l.WallClockSoftSeconds, ceiling.WallClockSoftSeconds)
	case l.WallClockHardSeconds > ceiling.WallClockHardSeconds:
		return capabilityMismatch("wall_clock_hard_seconds %d exceeds the %d this provider allows", l.WallClockHardSeconds, ceiling.WallClockHardSeconds)
	case l.ArtifactTotalBytes > ceiling.ArtifactTotalBytes:
		return capabilityMismatch("artifact_total_bytes %d exceeds the %d this provider can enforce", l.ArtifactTotalBytes, ceiling.ArtifactTotalBytes)
	case l.ArtifactFileBytes > ceiling.ArtifactFileBytes:
		return capabilityMismatch("artifact_file_bytes %d exceeds the %d this provider can enforce", l.ArtifactFileBytes, ceiling.ArtifactFileBytes)
	}
	return nil
}

func (c Config) acceptTokenBudget(requested *TokenBudget) *RunError {
	if requested == nil {
		return nil
	}
	offered := c.MaxResources.TokenBudget
	switch {
	case offered == nil:
		return capabilityMismatch("provider capability does not declare a token budget")
	case requested.MaxInputTokens <= 0 || requested.MaxOutputTokens <= 0:
		return capabilityMismatch("token_budget must set both ceilings")
	case requested.MaxInputTokens > offered.MaxInputTokens || requested.MaxOutputTokens > offered.MaxOutputTokens:
		return capabilityMismatch("token_budget %d/%d exceeds the %d/%d this provider can enforce",
			requested.MaxInputTokens, requested.MaxOutputTokens,
			offered.MaxInputTokens, offered.MaxOutputTokens)
	}
	return nil
}

func (c Config) acceptEgressMode(egress EgressPolicy) *RunError {
	switch {
	case egress.Mode != EgressModeDefaultDeny && egress.Mode != EgressModeNone:
		return capabilityMismatch("egress mode %q is not supported", egress.Mode)
	case egress.Mode == EgressModeNone && len(egress.Allow) > 0:
		return capabilityMismatch("egress mode none cannot carry an allow list")
	case len(egress.Allow) > 0 && !slices.Contains(c.EgressModes, EgressModeDefaultDeny):
		return capabilityMismatch("this provider has no egress route, so it cannot allow %d destination(s)", len(egress.Allow))
	}
	return nil
}

func (c Config) acceptEgressRoutes(allow []EgressAllowEntry) *RunError {
	if c.EgressUnenforced {
		return nil
	}
	for _, want := range allow {
		if c.routesTo(want) {
			continue
		}
		host, port, ok := hostPort(want.URL)
		if !ok {
			return capabilityMismatch("egress destination %q for %s is not a URL naming a host and port, "+
				"so no accept rule could match it", want.URL, want.Purpose)
		}
		return capabilityMismatch("this node renders no egress rule for %s at %s:%d; "+
			"it routes to %s", want.Purpose, host, port, c.renderedSummary())
	}
	return nil
}

func (c Config) routesTo(want EgressAllowEntry) bool {
	return slices.ContainsFunc(c.EgressAllow, func(have EgressDestination) bool { return have.routes(want) })
}

func (c Config) renderedSummary() string {
	if len(c.EgressAllow) == 0 {
		return "nothing (no destination has a pinned address)"
	}
	parts := make([]string, 0, len(c.EgressAllow))
	for _, d := range c.EgressAllow {
		parts = append(parts, fmt.Sprintf("%s:%d", d.Purpose, d.Port))
	}
	return strings.Join(parts, ", ")
}

// HashRequest hashes the re-marshalled request rather than the raw body, so
// key order and whitespace differences don't change the result.
func HashRequest(req RunRequest) string {
	b, err := json.Marshal(req)
	if err != nil {

		return "unhashable"
	}
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func newHandle() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	return hex.EncodeToString(b[:])
}

func secretsOf(req RunRequest) []string {
	var out []string
	if req.ModelGateway != nil && req.ModelGateway.VirtualKey != "" {
		out = append(out, req.ModelGateway.VirtualKey)
	}
	for _, g := range req.ObjectGrants {
		if g.URL != "" {
			out = append(out, g.URL)
		}
	}
	// Registers only the URL's last path segment (the token), so it also
	// redacts a bare token echoed on its own.
	if u := req.Trace.IngestionURL; u != "" {
		if i := strings.LastIndex(u, "/"); i >= 0 && i < len(u)-1 {
			out = append(out, u[i+1:])
		}
	}
	return out
}

func artifactGrantOf(req RunRequest) *ObjectGrant {
	for i, g := range req.ObjectGrants {
		if g.Purpose == "artifact_upload" && g.Access == "write" {
			return &req.ObjectGrants[i]
		}
	}
	return nil
}

func mask(s string, secrets []string) string {
	for _, sec := range secrets {
		if sec == "" {
			continue
		}
		s = strings.ReplaceAll(s, sec, "***")
	}
	return s
}

func issuedHandle(id string) bool {
	raw, err := hex.DecodeString(id)
	return err == nil && len(raw) == 16 && id == strings.ToLower(id)
}

func (o Outcome) hitMemoryCeiling() bool {
	return o.OOMKilled || (o.MemoryLimitHit && o.ExitCode != 0)
}
