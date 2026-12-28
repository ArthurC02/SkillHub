package dockerdrv

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	cerrdefs "github.com/containerd/errdefs"
	"github.com/moby/moby/api/pkg/stdcopy"
	"github.com/moby/moby/api/types/container"
	networktypes "github.com/moby/moby/api/types/network"
	"github.com/moby/moby/client"

	"github.com/ArthurC02/skillhub/apps/sandbox/internal/egress"
	"github.com/ArthurC02/skillhub/apps/sandbox/internal/sandbox"
)

const (
	WorkDir = "/work"
	OutDir  = "/out"

	grantBaseURLVar = "ANTHROPIC_BASE_URL"
	grantTokenVar   = "ANTHROPIC_AUTH_TOKEN"

	labelManaged   = "skillhub.sandbox.managed"
	labelRunID     = "skillhub.sandbox.run_id"
	labelAttemptID = "skillhub.sandbox.run_attempt_id"
	labelAttempt   = "skillhub.sandbox.attempt"
	labelWorkspace = "skillhub.sandbox.workspace_id"
	labelHandle    = "skillhub.sandbox.provider_run_id"

	labelProbe    = "skillhub.sandbox.probe"
	labelHash     = "skillhub.sandbox.request_hash"
	labelDeadline = "skillhub.sandbox.hard_deadline"

	logTailBytes = 32 << 10

	TracePath = OutDir + "/trace/events.jsonl"

	traceReadLimit = 8 << 20

	tmpScratchBytes = 64 << 20

	workDirDiskShares = 3
	totalDiskShares   = 4

	nanoCPUsPerCPU = 1e9
)

type Config struct {
	Image string

	Runtime string

	Network string

	UID, GID int

	StorageQuota bool

	AllowDevCmd bool

	ExtraLabels map[string]string

	Log *slog.Logger

	Admission sandbox.ImageAdmission
}

type Driver struct {
	cli          engine
	cfg          Config
	held         sync.Map
	afterExitFor time.Duration
}

const afterExitReadTimeout = 15 * time.Second

type heldAddress struct {
	runID   string
	attempt int
	address string
}

func New(cfg Config) (*Driver, error) {
	cli, err := client.New(client.FromEnv)
	if err != nil {
		return nil, err
	}
	if cfg.UID == 0 || cfg.GID == 0 {
		return nil, errors.New("sandbox uid/gid must not be root (baseline C-02)")
	}
	if cfg.Image == "" {
		return nil, errors.New("a pinned runtime image is required (baseline I-01)")
	}
	if cfg.Network == "" {
		cfg.Network = networktypes.NetworkNone
	}
	return &Driver{cli: cli, cfg: cfg, afterExitFor: afterExitReadTimeout}, nil
}

func (d *Driver) Close() error { return d.cli.Close() }

var errAddressUnreadable = errors.New("no address on the run network")

func workShare(diskBytes int64) int64 { return diskBytes * workDirDiskShares / totalDiskShares }

func name(providerRunID string) string { return "skillhub-run-" + providerRunID }

func (d *Driver) Start(ctx context.Context, id string, req sandbox.RunRequest) error {
	lim := req.ResourceLimits

	workBytes := workShare(lim.DiskBytes)
	outBytes := lim.DiskBytes - workBytes
	mount := func(size int64, extra string) string {
		return fmt.Sprintf("rw,nosuid,nodev,size=%d,uid=%d,gid=%d,mode=0700%s", size, d.cfg.UID, d.cfg.GID, extra)
	}

	network := d.networkFor(req)

	cfg := &container.Config{
		Image:      d.cfg.Image,
		User:       fmt.Sprintf("%d:%d", d.cfg.UID, d.cfg.GID),
		Env:        env(req),
		WorkingDir: WorkDir,
		Labels:     d.labels(req, id),

		Tty:             false,
		OpenStdin:       false,
		NetworkDisabled: network == networktypes.NetworkNone,
	}
	if cmd, ok := devCmd(req); ok && d.cfg.AllowDevCmd {
		cfg.Cmd = cmd
	}

	pids := hostPidsLimit(d.cfg.Runtime, lim.MaxPIDs)
	hc := &container.HostConfig{

		ReadonlyRootfs: true,
		Tmpfs: map[string]string{
			WorkDir: mount(workBytes, ""),
			OutDir:  mount(outBytes, ""),

			"/tmp": mount(tmpScratchBytes, ",noexec"),
		},

		CapDrop:     []string{"ALL"},
		SecurityOpt: []string{"no-new-privileges:true"},
		Privileged:  false,

		NetworkMode: container.NetworkMode(network),
		Runtime:     d.cfg.Runtime,
		AutoRemove:  false,
		Resources: container.Resources{
			NanoCPUs:   int64(lim.VCPU * nanoCPUsPerCPU),
			Memory:     lim.MemoryBytes,
			MemorySwap: lim.MemoryBytes,
			PidsLimit:  &pids,
			Ulimits: []*container.Ulimit{
				{Name: "nofile", Soft: lim.MaxOpenFiles, Hard: lim.MaxOpenFiles},

				{Name: "core", Soft: 0, Hard: 0},
			},
		},

		LogConfig: container.LogConfig{
			Type:   "json-file",
			Config: map[string]string{"max-size": "16m", "max-file": "1"},
		},
	}
	if d.cfg.StorageQuota {
		hc.StorageOpt = map[string]string{"size": strconv.FormatInt(lim.DiskBytes, 10)}
	}

	created, err := d.createContainer(ctx, client.ContainerCreateOptions{Config: cfg, HostConfig: hc, Name: name(id)})
	if err != nil {
		return err
	}
	if _, err := d.cli.ContainerStart(ctx, created.ID, client.ContainerStartOptions{}); err != nil {

		return fmt.Errorf("start sandbox: %w", err)
	}
	if err := d.recordAddressAssigned(ctx, created.ID, id, network, req); err != nil {
		return err
	}
	return d.pushInputs(ctx, id, req)
}

func (d *Driver) createContainer(ctx context.Context, options client.ContainerCreateOptions) (client.ContainerCreateResult, error) {
	if d.cfg.Admission != nil {
		image, err := d.admittedImageID(ctx)
		if err != nil {
			return client.ContainerCreateResult{}, fmt.Errorf("%w: %w", sandbox.ErrImageNotAdmitted, err)
		}
		options.Config.Image = image
	}
	created, err := d.cli.ContainerCreate(ctx, options)
	if err != nil {
		return created, fmt.Errorf("create sandbox: %w", err)
	}
	return created, nil
}

func (d *Driver) admittedImageID(ctx context.Context) (string, error) {
	inspected, err := d.cli.ImageInspect(ctx, d.cfg.Image)
	if err != nil {
		return "", fmt.Errorf("inspect the runtime image: %w", err)
	}
	_, digest, pinned := strings.Cut(d.cfg.Image, "@")
	sameDigest := func(ref string) bool { return strings.HasSuffix(ref, "@"+digest) }
	if !pinned || inspected.ID == "" || !slices.ContainsFunc(inspected.RepoDigests, sameDigest) {
		return "", errors.New("the local image does not carry the configured digest")
	}
	return inspected.ID, d.cfg.Admission.Admit(ctx)
}

func (d *Driver) recordAddressAssigned(ctx context.Context, containerID, id, network string, req sandbox.RunRequest) error {
	if d.cfg.Log == nil || network == networktypes.NetworkNone {
		return nil
	}
	insp, err := d.cli.ContainerInspect(ctx, containerID, client.ContainerInspectOptions{})
	var endpoint *networktypes.EndpointSettings
	if err == nil && insp.Container.NetworkSettings != nil {
		endpoint = insp.Container.NetworkSettings.Networks[network]
	}
	if endpoint == nil || !endpoint.IPAddress.IsValid() {
		return fmt.Errorf("read the sandbox's address on %s, without which its egress cannot be attributed to the run: %w",
			network, errors.Join(err, errAddressUnreadable))
	}
	address := endpoint.IPAddress.String()
	d.held.Store(id, heldAddress{runID: req.RunID, attempt: req.Attempt, address: address})
	d.cfg.Log.Info(egress.Message, egress.AddressAssigned(req.RunID, req.Attempt, address, time.Now())...)
	return nil
}

func (d *Driver) recordAddressReleased(id string) {
	held, ok := d.held.LoadAndDelete(id)
	if !ok || d.cfg.Log == nil {
		return
	}
	a := held.(heldAddress)
	d.cfg.Log.Info(egress.Message, egress.AddressReleased(a.runID, a.attempt, a.address, time.Now())...)
}

func (d *Driver) networkFor(req sandbox.RunRequest) string {
	if d.cfg.Network == "" || d.cfg.Network == networktypes.NetworkNone {
		return networktypes.NetworkNone
	}

	if len(req.Egress.Allow) > 0 {
		return d.cfg.Network
	}
	return networktypes.NetworkNone
}

func (d *Driver) Wait(ctx context.Context, id string) (sandbox.Outcome, error) {
	watch := d.watchPidsOf(ctx, id)
	defer watch.Stop()
	wait := d.cli.ContainerWait(ctx, name(id), client.ContainerWaitOptions{Condition: container.WaitConditionNotRunning})
	select {
	case err := <-wait.Error:
		return sandbox.Outcome{}, err
	case <-ctx.Done():
		return sandbox.Outcome{}, ctx.Err()
	case st := <-wait.Result:
		out := sandbox.Outcome{ExitCode: int(st.StatusCode), PidsLimitHit: watch.Stop()}
		if st.Error != nil {
			return out, errors.New(st.Error.Message)
		}

		readCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), d.afterExitFor)
		defer cancel()
		if insp, err := d.cli.ContainerInspect(readCtx, name(id), client.ContainerInspectOptions{}); err == nil && insp.Container.State != nil {
			out.OOMKilled = insp.Container.State.OOMKilled
		}
		out.Output = d.tail(readCtx, id)
		return out, nil
	}
}

func (d *Driver) watchPidsOf(ctx context.Context, id string) *pidsWatch {
	insp, err := d.cli.ContainerInspect(ctx, name(id), client.ContainerInspectOptions{})
	if err != nil {
		warn(d.cfg.Log, "cannot inspect the sandbox to watch its pid limit", "provider_run_id", id, "err", err)
		return nil
	}
	if insp.Container.State == nil || insp.Container.State.Pid <= 0 {
		return nil
	}
	return watchPids(insp.Container.State.Pid, insp.Container.ID, id, d.cfg.Log)
}

func (d *Driver) Stop(ctx context.Context, id string, grace time.Duration) error {
	secs := int(grace.Seconds())
	if secs < 0 {
		secs = 0
	}
	_, err := d.cli.ContainerStop(ctx, name(id), client.ContainerStopOptions{Timeout: &secs})
	if err != nil && !cerrdefs.IsNotFound(err) {
		return err
	}
	return nil
}

func (d *Driver) Remove(ctx context.Context, id string) error {
	_, err := d.cli.ContainerRemove(ctx, name(id), client.ContainerRemoveOptions{
		Force:         true,
		RemoveVolumes: true,
	})
	if err != nil && !cerrdefs.IsNotFound(err) {
		return err
	}
	d.recordAddressReleased(id)
	return nil
}

func (d *Driver) Adopt(ctx context.Context) ([]sandbox.Adopted, error) {
	list, err := d.cli.ContainerList(ctx, client.ContainerListOptions{
		All:     true,
		Filters: make(client.Filters).Add("label", labelManaged+"=1"),
	})
	if err != nil {
		return nil, err
	}
	out := make([]sandbox.Adopted, 0, len(list.Items))
	for _, c := range list.Items {
		attempt, _ := strconv.Atoi(c.Labels[labelAttempt])
		deadline, _ := time.Parse(time.RFC3339, c.Labels[labelDeadline])
		out = append(out, sandbox.Adopted{
			ProviderRunID: c.Labels[labelHandle],
			RunID:         c.Labels[labelRunID],
			RunAttemptID:  c.Labels[labelAttemptID],
			Attempt:       attempt,
			RequestHash:   c.Labels[labelHash],
			CreatedAt:     time.Unix(c.Created, 0).UTC(),
			Running:       c.State == container.StateRunning,
			HardDeadline:  deadline,
		})
	}
	return out, nil
}

// dd only seeks in whole blocks, so this reads from the block containing
// offset and trims the leading bytes before it in Go.
func (d *Driver) ReadTrace(ctx context.Context, id string, offset int64) ([]byte, bool, error) {
	const blockSize = int64(1 << 20)
	base := offset / blockSize * blockSize
	prefix := int(offset - base)
	exec, err := d.cli.ExecCreate(ctx, name(id), client.ExecCreateOptions{
		Cmd: []string{
			"/bin/dd", "if=" + TracePath, "bs=" + strconv.FormatInt(blockSize, 10),
			"skip=" + strconv.FormatInt(base/blockSize, 10), "count=9",
		},
		AttachStdout: true,
		User:         fmt.Sprintf("%d:%d", d.cfg.UID, d.cfg.GID),
	})
	if err != nil {
		if cerrdefs.IsNotFound(err) || cerrdefs.IsConflict(err) {
			return nil, false, nil
		}
		return nil, false, err
	}
	attached, err := d.cli.ExecAttach(ctx, exec.ID, client.ExecAttachOptions{})
	if err != nil {
		return nil, false, err
	}
	defer attached.Close()
	defer context.AfterFunc(ctx, attached.Close)()

	var out bytes.Buffer
	if _, err := stdcopy.StdCopy(&out, io.Discard, attached.Reader); err != nil {
		return nil, false, err
	}
	if prefix >= out.Len() {
		return nil, false, nil
	}
	data := out.Bytes()[prefix:]
	more := len(data) > traceReadLimit
	if more {
		data = data[:traceReadLimit]
	}
	return data, more, nil
}

func (d *Driver) Healthy(ctx context.Context) bool {
	_, err := d.cli.Ping(ctx, client.PingOptions{})
	return err == nil
}

func (d *Driver) labels(req sandbox.RunRequest, id string) map[string]string {
	l := map[string]string{
		labelManaged:   "1",
		labelHandle:    id,
		labelRunID:     req.RunID,
		labelAttemptID: req.RunAttemptID,
		labelAttempt:   strconv.Itoa(req.Attempt),

		labelWorkspace: req.WorkspaceID,
		labelHash:      sandbox.HashRequest(req),
		labelDeadline: time.Now().UTC().
			Add(time.Duration(req.ResourceLimits.WallClockHardSeconds) * time.Second).
			Format(time.RFC3339),
	}
	for k, v := range d.cfg.ExtraLabels {
		l[k] = v
	}
	return l
}

func env(req sandbox.RunRequest) []string {
	e := []string{
		"SKILLHUB_RUN_ID=" + req.RunID,
		"SKILLHUB_RUN_ATTEMPT_ID=" + req.RunAttemptID,
		"SKILLHUB_ATTEMPT=" + strconv.Itoa(req.Attempt),
		"SKILLHUB_WORKSPACE_ID=" + req.WorkspaceID,
		"SKILLHUB_WORKDIR=" + WorkDir,
		"SKILLHUB_OUTDIR=" + OutDir,
		"SKILLHUB_SKILL_DIR=" + WorkDir + "/.claude/skills",
		"SKILLHUB_INPUT_DIR=" + InputDir,
		"SKILLHUB_DATASET_DIR=" + DatasetDir,
		"SKILLHUB_ARTIFACT_DIR=" + ArtifactDir,
		"SKILLHUB_USER_PROMPT=" + req.TestCase.UserPrompt,
		"SKILLHUB_SKILL_CONTENT_HASH=" + req.SkillVersion.ContentHash,

		"SKILLHUB_SKILL_VERSION_ID=" + req.SkillVersion.SkillVersionID,
		"SKILLHUB_SKILL_SOURCE_PATH=" + req.SkillVersion.SourcePath,
		"SKILLHUB_TRACE_LEVEL=" + req.Trace.Level,
		"SKILLHUB_ARTIFACT_MAX_BYTES=" + strconv.FormatInt(req.ResourceLimits.ArtifactFileBytes, 10),
		"HOME=" + WorkDir,
	}
	if req.Trace.IngestionURL != "" {
		e = append(e, "SKILLHUB_TRACE_URL="+req.Trace.IngestionURL)
	}

	if tb := req.ResourceLimits.TokenBudget; tb != nil {
		if tb.MaxInputTokens > 0 {
			e = append(e, "SKILLHUB_MAX_INPUT_TOKENS="+strconv.FormatInt(tb.MaxInputTokens, 10))
		}
		if tb.MaxOutputTokens > 0 {
			e = append(e, "SKILLHUB_MAX_OUTPUT_TOKENS="+strconv.FormatInt(tb.MaxOutputTokens, 10))
		}
	}
	if req.Runtime.Model != "" {
		e = append(e, "SKILLHUB_MODEL="+req.Runtime.Model)
	}
	if g := req.ModelGateway; g != nil {
		e = append(e, grantBaseURLVar+"="+g.BaseURL)
		if g.VirtualKey != "" {
			e = append(e, grantTokenVar+"="+g.VirtualKey)
		}
	}
	return e
}

func (d *Driver) InjectsFromGrant() []string {
	return []string{grantBaseURLVar, grantTokenVar}
}

func (d *Driver) tail(ctx context.Context, id string) string {
	rc, err := d.cli.ContainerLogs(ctx, name(id), client.ContainerLogsOptions{
		ShowStdout: true, ShowStderr: true, Tail: "200",
	})
	if err != nil {
		return ""
	}
	defer rc.Close()
	last := &lastBytes{limit: logTailBytes}
	if _, err := stdcopy.StdCopy(last, last, rc); err != nil && len(last.kept) == 0 {
		return ""
	}
	return strings.TrimSpace(string(last.kept))
}

type lastBytes struct {
	kept  []byte
	limit int
}

func (l *lastBytes) Write(p []byte) (int, error) {
	l.kept = append(l.kept, p...)
	if over := len(l.kept) - l.limit; over > 0 {
		l.kept = l.kept[over:]
	}
	return len(p), nil
}

func devCmd(req sandbox.RunRequest) ([]string, bool) {
	raw, ok := req.Extensions["dev_cmd"].([]any)
	if !ok {
		return nil, false
	}
	cmd := make([]string, 0, len(raw))
	for _, v := range raw {
		s, ok := v.(string)
		if !ok {
			return nil, false
		}
		cmd = append(cmd, s)
	}
	return cmd, len(cmd) > 0
}

const UserSpaceKernelRuntime = "runsc"

const (
	runscHostTasksPerGuestProcess = 2
	runscSentryTaskHeadroom       = 64
)

func hostPidsLimit(runtime string, maxPIDs int64) int64 {
	if runtime == UserSpaceKernelRuntime {
		return maxPIDs*runscHostTasksPerGuestProcess + runscSentryTaskHeadroom
	}
	return maxPIDs
}

func (d *Driver) Rootless() bool { return d.cfg.UID != 0 && d.cfg.GID != 0 }

func (d *Driver) Isolation() sandbox.IsolationStrength {
	if d.cfg.Runtime == UserSpaceKernelRuntime {
		return sandbox.IsolationStrong
	}
	return sandbox.IsolationWeak
}

func (d *Driver) DedicatedWorkspacePerRun() bool { return true }
