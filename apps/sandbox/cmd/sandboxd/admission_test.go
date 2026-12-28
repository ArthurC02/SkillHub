package main

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/ArthurC02/skillhub/apps/sandbox/internal/dockerdrv"
	"github.com/ArthurC02/skillhub/apps/sandbox/internal/sandbox"
)

const pinnedRuntimeImage = "ghcr.io/o/runtime@sha256:1111111111111111111111111111111111111111111111111111111111111111"

func brokenCLIOnPath(t *testing.T) {
	t.Helper()
	dir := t.TempDir()
	name := "gh"
	if runtime.GOOS == "windows" {
		name = "gh.exe"
	}
	if err := os.WriteFile(filepath.Join(dir, name), []byte("not a program"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir)
	t.Setenv("SKILLHUB_SANDBOX_VULNERABILITY_EXEMPTIONS", filepath.Join(dir, "exemptions.json"))
}

func TestAWeakRuntimeSkipsImageAdmissionAndSaysSo(t *testing.T) {
	for _, runtimeName := range []string{"", "runc"} {
		var out bytes.Buffer
		gate, err := imageAdmission(runtimeName, "runtime:tag", slog.New(slog.NewTextHandler(&out, nil)))

		if gate != nil || err != nil {
			t.Fatalf("runtime %q: gate=%v err=%v, want none", runtimeName, gate, err)
		}
		if !strings.Contains(out.String(), "admission is not enforced") {
			t.Errorf("runtime %q: startup log %q does not say admission is skipped", runtimeName, out.String())
		}
	}
}

func TestARunscNodeWillNotStartWithoutWhatAdmissionNeeds(t *testing.T) {
	quiet := slog.New(slog.DiscardHandler)
	for _, tc := range []struct {
		name  string
		image string
		spoil func(t *testing.T)
		want  string
	}{
		{"no CLI", pinnedRuntimeImage, func(t *testing.T) { t.Setenv("PATH", t.TempDir()) }, "gh"},
		{"no exemption file named", pinnedRuntimeImage, func(t *testing.T) { t.Setenv("SKILLHUB_SANDBOX_VULNERABILITY_EXEMPTIONS", "") }, "SKILLHUB_SANDBOX_VULNERABILITY_EXEMPTIONS"},
		{"an unpinned image", "runtime:tag", func(*testing.T) {}, "SKILLHUB_SANDBOX_IMAGE"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			brokenCLIOnPath(t)
			tc.spoil(t)

			gate, err := imageAdmission(dockerdrv.UserSpaceKernelRuntime, tc.image, quiet)

			if err == nil || gate != nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("gate=%v err=%v, want a refusal naming %q", gate, err, tc.want)
			}
		})
	}
}

func TestARunscNodeAsksForAdmissionBeforeARunAndAgainAtTheContainer(t *testing.T) {
	brokenCLIOnPath(t)
	t.Setenv("SKILLHUB_SANDBOX_SLOTS", "0")
	quiet := slog.New(slog.DiscardHandler)
	node := openDriver(driverDocker, "", dockerdrv.Config{
		Image: pinnedRuntimeImage, Runtime: dockerdrv.UserSpaceKernelRuntime, UID: 65532, GID: 65532,
	}, quiet)
	t.Cleanup(func() { _ = node.closer() })
	m := newRunManager(node, driverDocker, false, quiet, &sandbox.LogSecrets{})
	req := sandbox.RunRequest{
		RunID: "r", RunAttemptID: "a", Attempt: 1, WorkspaceID: "w",
		TestCase:       sandbox.TestCaseSnapshotRef{UserPrompt: "p"},
		Runtime:        sandbox.RuntimeProfile{Runtime: "claude_agent_sdk", RuntimeVersion: "0.3.233"},
		ResourceLimits: sandbox.DefaultLimits,
		Egress:         sandbox.EgressPolicy{Mode: sandbox.EgressModeNone},
		Trace:          sandbox.TracePolicy{Level: "standard"},
	}

	_, _, err := m.Create(context.Background(), req)

	var refusal *sandbox.RunError
	if !errors.As(err, &refusal) || refusal.Class != sandbox.ClassProvision || !refusal.Retryable {
		t.Fatalf("Create = %v, want a retryable provision refusal", err)
	}
	if err := node.drv.Start(context.Background(), "id", req); !errors.Is(err, sandbox.ErrImageNotAdmitted) {
		t.Fatalf("driver Start = %v, want its own admission check", err)
	}
}
