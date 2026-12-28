package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/ArthurC02/skillhub/apps/sandbox/internal/sandbox"
)

type startRefused struct {
	sandbox.Driver
	err error
}

func (d startRefused) Start(context.Context, string, sandbox.RunRequest) error { return d.err }

func (startRefused) Stop(context.Context, string, time.Duration) error { return nil }

func captureNodeLog(t *testing.T, out *bytes.Buffer, secrets *sandbox.LogSecrets) *slog.Logger {
	t.Helper()
	logger, writer, flags := slog.Default(), log.Writer(), log.Flags()
	t.Cleanup(func() {
		slog.SetDefault(logger)
		log.SetOutput(writer)
		log.SetFlags(flags)
	})
	return installNodeLogger(out, secrets)
}

func TestTheStandardLibraryLogPackageWritesToTheNodeLog(t *testing.T) {
	var out bytes.Buffer
	captureNodeLog(t, &out, &sandbox.LogSecrets{})

	log.Print("from the standard library")

	var record struct{ Level, Msg string }
	if err := json.Unmarshal(out.Bytes(), &record); err != nil {
		t.Fatalf("not a JSON record: %v: %q", err, out.String())
	}
	if record.Level != "INFO" || record.Msg != "from the standard library" {
		t.Errorf("record = %+v, want INFO from the standard library", record)
	}
}

func TestTheNodesRunManagerHandsItsRunSecretsToTheNodeLog(t *testing.T) {
	t.Setenv("SKILLHUB_SANDBOX_NETWORK", "")
	t.Setenv("SKILLHUB_SANDBOX_RUNTIME_VERSION", "")
	t.Setenv("SKILLHUB_SANDBOX_SLOTS", "")
	var out bytes.Buffer
	secrets := &sandbox.LogSecrets{}
	logger := captureNodeLog(t, &out, secrets)
	node := openedDriver{drv: startRefused{err: errors.New("refused for sk-node-run-secret")}, maxResources: sandbox.DefaultLimits}
	m := newRunManager(node, driverDocker, false, logger, secrets)

	_, _, err := m.Create(context.Background(), sandbox.RunRequest{
		RunID: "r", RunAttemptID: "a", Attempt: 1, WorkspaceID: "w",
		SkillVersion:   sandbox.PackageRef{SkillVersionID: "v", ContentHash: "sha256:abc"},
		TestCase:       sandbox.TestCaseSnapshotRef{SnapshotID: "s", ContentHash: "sha256:def", UserPrompt: "p"},
		Runtime:        sandbox.RuntimeProfile{Runtime: "claude_agent_sdk", RuntimeVersion: "0.3.233", AgentIntegration: "in_sandbox_sdk"},
		ResourceLimits: sandbox.DefaultLimits,
		Egress:         sandbox.EgressPolicy{Mode: "default_deny"},
		Trace:          sandbox.TracePolicy{Level: "standard"},
		ModelGateway:   &sandbox.ModelGatewayGrant{BaseURL: "http://gateway:4000", VirtualKey: "sk-node-run-secret"},
	})
	if err != nil {
		t.Fatal(err)
	}

	if want := `"err":"refused for ***"`; !strings.Contains(out.String(), want) {
		t.Errorf("node log does not carry %s:\n%s", want, out.String())
	}
}
