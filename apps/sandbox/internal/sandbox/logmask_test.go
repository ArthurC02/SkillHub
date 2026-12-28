package sandbox_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"strings"
	"testing"

	"github.com/ArthurC02/skillhub/apps/sandbox/internal/sandbox"
)

const (
	runKey      = "sk-run-logmask-secret"
	runGrantURL = "https://store.example/pkg?X-Amz-Date=1&X-Amz-Signature=deadbeef"
)

func loggedManager(drv sandbox.Driver, logged io.Writer, secrets *sandbox.LogSecrets) *sandbox.Manager {
	return sandbox.NewManager(drv, sandbox.Config{
		Provider:     "docker_dev",
		Runtimes:     []sandbox.RuntimeCapability{{Runtime: "claude_agent_sdk", Versions: []string{"0.3.233"}, AgentIntegration: []string{"in_sandbox_sdk"}}},
		MaxResources: sandbox.DefaultLimits,
		EgressModes:  []string{"none"},
		Slots:        2,
	}, slog.New(slog.NewJSONHandler(secrets.Writer(logged), nil))).WithLogSecrets(secrets)
}

func secretRequest(attempt int, key string) sandbox.RunRequest {
	req := runRequest()
	req.Attempt = attempt
	req.ModelGateway = &sandbox.ModelGatewayGrant{BaseURL: "http://gateway:4000", VirtualKey: key}
	req.ObjectGrants = []sandbox.ObjectGrant{{Purpose: "skill_package", ObjectKey: "k", Access: "read", URL: runGrantURL}}
	return req
}

func TestALogLineNamingARunsSecretsIsMasked(t *testing.T) {
	var logged safeBuffer
	drv := newFakeDriver()
	drv.startErr = errors.New("pull " + runGrantURL + " refused for " + runKey)
	m := loggedManager(drv, &logged, &sandbox.LogSecrets{})

	if _, _, err := m.Create(context.Background(), secretRequest(1, runKey)); err != nil {
		t.Fatal(err)
	}

	if want := `"err":"pull *** refused for ***"`; !strings.Contains(logged.String(), want) {
		t.Errorf("log does not carry %s:\n%s", want, logged.String())
	}
}

func TestSecretsStayMaskedInLogsWrittenAfterTheRunIsDestroyed(t *testing.T) {
	var logged safeBuffer
	drv := newFakeDriver()
	drv.startErr = errors.New("revoked while using " + runKey)
	drv.startEntered, drv.startRelease = make(chan struct{}), make(chan struct{})
	m := loggedManager(drv, &logged, &sandbox.LogSecrets{})
	created := make(chan struct{})
	go func() {
		defer close(created)
		_, _, _ = m.Create(context.Background(), secretRequest(1, runKey))
	}()
	<-drv.startEntered

	if err := m.Destroy(context.Background(), m.List().Runs[0].ProviderRunID); err != nil {
		t.Fatal(err)
	}
	close(drv.startRelease)
	<-created

	if want := `"err":"revoked while using ***"`; !strings.Contains(logged.String(), want) {
		t.Errorf("log does not carry %s:\n%s", want, logged.String())
	}
}

func TestOnlyTheLastThirtyTwoDestroyedRunsStayMasked(t *testing.T) {
	secrets := &sandbox.LogSecrets{}
	m := loggedManager(newFakeDriver(), io.Discard, secrets)
	runAndDestroy := func(attempt int, key string) {
		t.Helper()
		run, _, err := m.Create(context.Background(), secretRequest(attempt, key))
		if err != nil {
			t.Fatal(err)
		}
		if err := m.Destroy(context.Background(), run.ProviderRunID); err != nil {
			t.Fatal(err)
		}
	}
	probe := func() string {
		var out strings.Builder
		if _, err := io.WriteString(secrets.Writer(&out), runKey); err != nil {
			t.Fatal(err)
		}
		return out.String()
	}
	runAndDestroy(1, runKey)
	for attempt := 2; attempt <= 32; attempt++ {
		runAndDestroy(attempt, "sk-other-run-secret-value")
	}
	if got := probe(); got != "***" {
		t.Errorf("31 runs later the secret reads %q, want ***", got)
	}

	runAndDestroy(33, "sk-other-run-secret-value")

	if got := probe(); got != runKey {
		t.Errorf("32 runs later the secret reads %q, want it forgotten", got)
	}
}
