package run

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/audit"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/metrics"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/evidence"
)

var (
	ErrIllegalTransition = errors.New("illegal run status transition")

	ErrConflict = errors.New("run is no longer in the expected status")

	ErrNoHappyPath = errors.New("no successes-only path to succeeded")
)

type FailureClass string

type Status = gen.RunStatus

const (
	StatusQueued       = gen.RunStatusQueued
	StatusProvisioning = gen.RunStatusProvisioning
	StatusPreparing    = gen.RunStatusPreparing
	StatusRunning      = gen.RunStatusRunning
	StatusEvaluating   = gen.RunStatusEvaluating
	StatusSucceeded    = gen.RunStatusSucceeded
	StatusFailed       = gen.RunStatusFailed
	StatusCancelled    = gen.RunStatusCancelled
	StatusTimedOut     = gen.RunStatusTimedOut
)

const (
	failureProvider                       FailureClass = "provider_error"
	failureWorkload                       FailureClass = "workload_error"
	failureTimeout                        FailureClass = "timeout"
	failureCancelled                      FailureClass = "cancelled"
	failureNoProvider                     FailureClass = "capability_mismatch"
	failurePolicy                         FailureClass = "policy_refused"
	failurePlatform, failureResourceLimit FailureClass = "platform_error", "resource_limit"
)

func AllFailureClasses() []FailureClass {
	return []FailureClass{
		failureProvider, failureWorkload, failureTimeout,
		failureCancelled, failureNoProvider, failurePolicy, failurePlatform, failureResourceLimit,
	}
}

var successors = map[gen.RunStatus][]gen.RunStatus{
	gen.RunStatusQueued: {
		gen.RunStatusProvisioning,
		gen.RunStatusFailed, gen.RunStatusCancelled, gen.RunStatusTimedOut,
	},
	gen.RunStatusProvisioning: {
		gen.RunStatusPreparing,
		gen.RunStatusFailed, gen.RunStatusCancelled, gen.RunStatusTimedOut,
	},
	gen.RunStatusPreparing: {
		gen.RunStatusRunning,
		gen.RunStatusFailed, gen.RunStatusCancelled, gen.RunStatusTimedOut,
	},
	gen.RunStatusRunning: {
		gen.RunStatusEvaluating,
		gen.RunStatusFailed, gen.RunStatusCancelled, gen.RunStatusTimedOut,
	},
	gen.RunStatusEvaluating: {
		gen.RunStatusSucceeded,
		gen.RunStatusFailed, gen.RunStatusCancelled, gen.RunStatusTimedOut,
	},
}

var AllStatuses = []gen.RunStatus{
	gen.RunStatusQueued,
	gen.RunStatusProvisioning,
	gen.RunStatusPreparing,
	gen.RunStatusRunning,
	gen.RunStatusEvaluating,
	gen.RunStatusSucceeded,
	gen.RunStatusFailed,
	gen.RunStatusCancelled,
	gen.RunStatusTimedOut,
}

func CanTransition(from, to gen.RunStatus) bool {
	for _, s := range successors[from] {
		if s == to {
			return true
		}
	}
	return false
}

func IsTerminal(s gen.RunStatus) bool {
	_, ongoing := successors[s]
	return !ongoing
}

var unhappyTerminals = map[gen.RunStatus]bool{
	gen.RunStatusFailed:    true,
	gen.RunStatusCancelled: true,
	gen.RunStatusTimedOut:  true,
}

func NextOnSuccess(from gen.RunStatus) (gen.RunStatus, bool) {
	for _, s := range successors[from] {
		if !unhappyTerminals[s] {
			return s, true
		}
	}
	return "", false
}

func HappyPath(from gen.RunStatus) ([]gen.RunStatus, error) {
	var path []gen.RunStatus
	for cur := from; cur != gen.RunStatusSucceeded; {
		// Bounds the walk by the number of statuses, so a table with a cycle
		// fails here instead of looping forever.
		if len(path) >= len(AllStatuses) {
			return nil, fmt.Errorf("%w: %s still had not arrived after %d steps", ErrNoHappyPath, from, len(path))
		}
		next, ok := NextOnSuccess(cur)
		if !ok {
			return nil, fmt.Errorf("%w: %s is terminal", ErrNoHappyPath, cur)
		}
		path = append(path, next)
		cur = next
	}
	return path, nil
}

type TransitionCommand struct {
	WorkspaceID pgtype.UUID
	RunID       pgtype.UUID

	AttemptID pgtype.UUID
	From, To  Status
	Reason    string

	FailureClass FailureClass

	Actor pgtype.UUID
}

type transitionParams struct {
	workspaceID pgtype.UUID
	runID       pgtype.UUID
	attemptID   pgtype.UUID
	from, to    gen.RunStatus
	reason      statusReason
	failure     FailureClass
	actor       pgtype.UUID
}

func transitionCommandParams(command TransitionCommand) transitionParams {
	return transitionParams{
		workspaceID: command.WorkspaceID,
		runID:       command.RunID,
		attemptID:   command.AttemptID,
		from:        command.From,
		to:          command.To,
		reason:      statusReason(command.Reason),
		failure:     command.FailureClass,
		actor:       command.Actor,
	}
}

func (s *Service) transition(ctx context.Context, p transitionParams) (gen.Run, error) {
	if !CanTransition(p.from, p.to) {
		return gen.Run{}, fmt.Errorf("%w: %s -> %s", ErrIllegalTransition, p.from, p.to)
	}
	r, err := s.commandRun(ctx, p.workspaceID, p.runID, p.actor, func(r *Run) error {
		if r.Status() != p.from {
			return ErrConflict
		}
		if p.to == gen.RunStatusSucceeded && r.Row().CancelRequestedAt.Valid {
			p.to, p.failure, p.reason = gen.RunStatusCancelled, failureCancelled, "評估階段被取消；已產生的結果與 Trace 保留"
		}
		r.Transition(p.to, p.reason, p.failure, p.attemptID)
		return nil
	})
	if errors.Is(err, ErrNotFound) {
		return gen.Run{}, ErrConflict
	}
	if err != nil {
		return gen.Run{}, err
	}
	observeTransition(r.Row(), p)
	return r.Row(), nil
}

func (s *Service) Transition(ctx context.Context, command TransitionCommand) (RunView, error) {
	row, err := s.transition(ctx, transitionCommandParams(command))
	if err != nil {
		return RunView{}, err
	}
	return runView(row), nil
}

func recordFailureEvent(ctx context.Context, w runTx, run gen.Run, failure FailureClass, reason string) error {
	if run.Status != gen.RunStatusFailed && run.Status != gen.RunStatusTimedOut {
		return nil
	}
	code := string(failure)
	if code == "" {
		code = "unclassified"
	}
	return trace.RecordOrchestratorEvent(ctx, w.tx, trace.OrchestratorEvent{
		WorkspaceID: run.WorkspaceID, RunID: run.ID,
		Attempt: attemptNumber(ctx, w.q, run), Type: trace.TypeError, Status: "error", Payload: map[string]any{

			"category": failure.category(),
			"code":     code,
			"message":  reason,

			"retryable": failure.retryable(),
		},
	})
}

func (c FailureClass) category() string {
	switch c {
	case failureProvider, failureNoProvider, failurePolicy:
		return "provision"
	default:
		return "execution"
	}
}

func (c FailureClass) retryable() bool {
	return c == failureProvider
}

func attemptNumber(ctx context.Context, q *gen.Queries, run gen.Run) int {
	attempts, err := q.ListRunAttempts(ctx, gen.ListRunAttemptsParams{
		RunID: run.ID, WorkspaceID: run.WorkspaceID,
	})
	if err != nil || len(attempts) == 0 {
		return 1
	}
	return int(attempts[len(attempts)-1].AttemptNumber)
}

func observeTransition(run gen.Run, p transitionParams) {
	if p.to == gen.RunStatusProvisioning && run.CreatedAt.Valid {
		metrics.RunQueueDuration.Observe(time.Since(run.CreatedAt.Time).Seconds())
	}
	if !IsTerminal(p.to) {
		return
	}
	failureClass := string(p.failure)
	if failureClass == "" {
		failureClass = "none"
	}
	metrics.RunTerminal.WithLabelValues(string(p.to), failureClass).Inc()
	if run.CreatedAt.Valid && run.FinishedAt.Valid {
		metrics.RunDuration.WithLabelValues(string(p.to)).
			Observe(run.FinishedAt.Time.Sub(run.CreatedAt.Time).Seconds())
	}
}

type recordedTransition struct {
	from      *gen.RunStatus
	attemptID pgtype.UUID
	reason    string
	action    string
}

func recordTransition(ctx context.Context, w runTx, run gen.Run, t recordedTransition) error {
	from, reason := t.from, t.reason
	reasonPtr := &reason
	if reason == "" {
		reasonPtr = nil
	}
	if err := w.q.InsertRunStatusTransition(ctx, gen.InsertRunStatusTransitionParams{
		RunID: run.ID, WorkspaceID: run.WorkspaceID, RunAttemptID: t.attemptID,
		FromStatus: from, ToStatus: run.Status, Reason: reasonPtr,
	}); err != nil {
		return err
	}

	meta := map[string]any{"to_status": string(run.Status)}
	if from != nil {
		meta["from_status"] = string(*from)
	}
	if reason != "" {
		meta["reason"] = reason
	}
	return audit.Log(ctx, w.tx, audit.Event{
		Actor: w.actor, Workspace: run.WorkspaceID, Action: t.action,
		ResourceType: audit.ResourceRun, ResourceID: run.ID, Metadata: meta,
	})
}
