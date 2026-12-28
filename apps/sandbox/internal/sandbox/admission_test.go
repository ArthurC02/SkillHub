package sandbox_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"testing"

	"github.com/ArthurC02/skillhub/apps/sandbox/internal/sandbox"
)

type scriptedAdmission struct {
	err    error
	asked  int
	during func()
}

func (a *scriptedAdmission) Admit(context.Context) error {
	a.asked++
	if during := a.during; during != nil {
		a.during = nil
		during()
	}
	return a.err
}

type admittingDriver struct {
	*fakeDriver
	onStart func(id string) error
}

func (d admittingDriver) Start(ctx context.Context, id string, req sandbox.RunRequest) error {
	if d.onStart != nil {
		if err := d.onStart(id); err != nil {
			return err
		}
	}
	return d.fakeDriver.Start(ctx, id, req)
}

var errNoEvidence = errors.New("no evidence")

func guarded(drv sandbox.Driver, gate sandbox.ImageAdmission) (*sandbox.Manager, http.Handler) {
	m := newManager(drv).WithAdmission(gate)
	return m, (&sandbox.Server{M: m, Token: testToken}).Routes()
}

func assertNothingHeld(t *testing.T, m *sandbox.Manager) {
	t.Helper()
	if runs := m.List().Runs; len(runs) != 0 {
		t.Errorf("a refused run is still listed: %+v", runs)
	}
	if free := m.Capability(context.Background()).Availability.ConcurrentRunSlots; free != 2 {
		t.Errorf("free slots = %d, want both", free)
	}
}

func TestEveryNewRunIsRefusedWithoutAdmissionAndLeavesNothingBehind(t *testing.T) {
	gateway := &sandbox.ModelGatewayGrant{BaseURL: "http://gateway:4000", VirtualKey: "key"}
	for name, adjust := range map[string]func(*sandbox.RunRequest){
		"with no model gateway": func(*sandbox.RunRequest) {},
		"with a model gateway":  func(r *sandbox.RunRequest) { r.ModelGateway = gateway },
		"with egress none":      func(r *sandbox.RunRequest) { r.Egress.Mode = "none" },
		"as a later attempt":    func(r *sandbox.RunRequest) { r.Attempt = 2 },
	} {
		t.Run(name, func(t *testing.T) {
			drv := newFakeDriver()
			gate := &scriptedAdmission{err: errNoEvidence}
			m, h := guarded(drv, gate)
			req := runRequest()
			adjust(&req)

			rec, _ := do(t, h, "POST", "/runs", req, testToken)

			var refusal sandbox.RunError
			if err := json.Unmarshal(rec.Body.Bytes(), &refusal); err != nil {
				t.Fatal(err)
			}
			if rec.Code != http.StatusServiceUnavailable || refusal.Class != sandbox.ClassProvision || !refusal.Retryable {
				t.Fatalf("status %d body %s, want 503 provision retryable", rec.Code, rec.Body)
			}
			if len(drv.starts) != 0 {
				t.Errorf("the driver was asked to start: %v", drv.starts)
			}
			assertNothingHeld(t, m)

			gate.err = nil
			if rec, _ := do(t, h, "POST", "/runs", req, testToken); rec.Code != http.StatusCreated {
				t.Fatalf("the same request after the evidence returned = %d, want 201", rec.Code)
			}
		})
	}
}

func TestAResentRunIsAnsweredAfterItsEvidenceVanished(t *testing.T) {
	drv := newFakeDriver()
	gate := &scriptedAdmission{}
	_, h := guarded(drv, gate)
	_, first := do(t, h, "POST", "/runs", runRequest(), testToken)
	gate.err = errNoEvidence

	rec, again := do(t, h, "POST", "/runs", runRequest(), testToken)
	if rec.Code != http.StatusOK || again.ProviderRunID != first.ProviderRunID {
		t.Fatalf("replay = %d %q, want 200 %q", rec.Code, again.ProviderRunID, first.ProviderRunID)
	}
	if gate.asked != 1 || len(drv.starts) != 1 {
		t.Errorf("admission asked %d times and %d sandboxes started, want one each", gate.asked, len(drv.starts))
	}

	changed := runRequest()
	changed.TestCase.UserPrompt = "something else"
	if rec, _ := do(t, h, "POST", "/runs", changed, testToken); rec.Code != http.StatusConflict {
		t.Fatalf("same key with other content = %d, want 409", rec.Code)
	}
}

func TestAResendThatRacesTheFirstSendGetsTheAcceptedRun(t *testing.T) {
	gate := &scriptedAdmission{}
	m, _ := guarded(newFakeDriver(), gate)
	var accepted sandbox.ProviderRun
	gate.during = func() {
		var err error
		if accepted, _, err = m.Create(context.Background(), runRequest()); err != nil {
			t.Error(err)
		}
		gate.err = errNoEvidence
	}

	run, created, err := m.Create(context.Background(), runRequest())

	if err != nil || created || run.ProviderRunID == "" || run.ProviderRunID != accepted.ProviderRunID {
		t.Fatalf("Create = %+v created=%v err=%v, want the accepted run %q", run, created, err, accepted.ProviderRunID)
	}
}

func TestARunAlreadyAcceptedStaysManageableWhenEvidenceExpires(t *testing.T) {
	drv := newFakeDriver()
	gate := &scriptedAdmission{}
	m, h := guarded(drv, gate)
	_, run := do(t, h, "POST", "/runs", runRequest(), testToken)
	gate.err = errNoEvidence

	if got, err := m.Get(run.ProviderRunID); err != nil || got.State != sandbox.StateRunning {
		t.Fatalf("Get = %v %v, want still running", got.State, err)
	}
	if _, err := m.Cancel(context.Background(), run.ProviderRunID); err != nil {
		t.Fatalf("Cancel: %v", err)
	}
	if err := m.Destroy(context.Background(), run.ProviderRunID); err != nil {
		t.Fatalf("Destroy: %v", err)
	}
	m.Wait()
}

func TestARefusalAtTheLastCheckWithdrawsTheReservation(t *testing.T) {
	drv := admittingDriver{fakeDriver: newFakeDriver()}
	refuse := true
	drv.onStart = func(string) error {
		if refuse {
			return fmt.Errorf("%w: expired while queued", sandbox.ErrImageNotAdmitted)
		}
		return nil
	}
	m, h := guarded(drv, &scriptedAdmission{})

	rec, _ := do(t, h, "POST", "/runs", runRequest(), testToken)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d body %s, want 503", rec.Code, rec.Body)
	}
	assertNothingHeld(t, m)

	refuse = false
	if rec, _ := do(t, h, "POST", "/runs", runRequest(), testToken); rec.Code != http.StatusCreated {
		t.Fatalf("the same request once admitted = %d, want 201", rec.Code)
	}
}

func TestACancelDuringTheLastCheckIsRecordedAsCancelled(t *testing.T) {
	drv := admittingDriver{fakeDriver: newFakeDriver()}
	var m *sandbox.Manager
	drv.onStart = func(id string) error {
		if _, err := m.Cancel(context.Background(), id); err != nil {
			return err
		}
		return fmt.Errorf("%w: %w", sandbox.ErrImageNotAdmitted, context.Canceled)
	}
	m, _ = guarded(drv, &scriptedAdmission{})

	run, created, err := m.Create(context.Background(), runRequest())

	if err != nil || !created || run.State != sandbox.StateCancelled {
		t.Fatalf("Create = state %q created=%v err=%v, want a cancelled run", run.State, created, err)
	}
}
