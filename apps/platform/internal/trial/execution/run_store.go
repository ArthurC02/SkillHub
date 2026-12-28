package run

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/messaging/outbox"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/audit"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/evidence"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution/halt"
)

func (s *Service) captureWorkloadOutput(ctx context.Context, attempt gen.RunAttempt, output string) error {
	return pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		return trace.RecordOrchestratorEvent(ctx, tx, trace.OrchestratorEvent{
			WorkspaceID: attempt.WorkspaceID, RunID: attempt.RunID,
			Attempt: int(attempt.AttemptNumber), Type: trace.TypeAgentOutput, Payload: map[string]any{
				"kind": "captured", "text": output, "truncated": false,
			},
		})
	})
}

func (s *Service) recordProviderAnswer(ctx context.Context, attempt gen.RunAttempt) error {
	return s.queries().ClearAttemptProviderUnreachable(ctx, gen.ClearAttemptProviderUnreachableParams{
		ID: attempt.ID, WorkspaceID: attempt.WorkspaceID,
	})
}

func (s *Service) recordProviderSilence(ctx context.Context, attempt gen.RunAttempt) (time.Time, error) {
	since, err := s.queries().MarkAttemptProviderUnreachable(ctx, gen.MarkAttemptProviderUnreachableParams{
		ID: attempt.ID, WorkspaceID: attempt.WorkspaceID,
	})
	if err != nil {
		return time.Time{}, err
	}
	return since.Time, nil
}

func (s *Service) beginCleanup(ctx context.Context, current gen.Run) ([]gen.RunAttempt, error) {
	if _, err := s.queries().SetRunCleanupStatus(ctx, gen.SetRunCleanupStatusParams{
		CleanupStatus: gen.RunCleanupStatusCleaningUp,
		SettledAt:     cleanupSettledAt(gen.RunCleanupStatusCleaningUp),
		RunID:         current.ID,
		WorkspaceID:   current.WorkspaceID,
	}); err != nil {
		return nil, err
	}
	return s.attempts(ctx, current.WorkspaceID, current.ID)
}

func (s *Service) saveArtifactManifest(ctx context.Context, current gen.Run, manifest artifactManifest) error {
	if s == nil || s.Pool == nil {
		return errors.New("run artifact persistence is not configured")
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := persistArtifactManifest(ctx, artifactManifestStore{gen.New(tx)}, current, manifest); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func loadRun(ctx context.Context, q *gen.Queries, workspaceID, runID pgtype.UUID) (*Run, error) {
	row, err := q.LockRun(ctx, gen.LockRunParams{ID: runID, WorkspaceID: workspaceID})
	if err != nil {
		return nil, err
	}
	attempts, err := q.ListRunAttempts(ctx, gen.ListRunAttemptsParams{RunID: runID, WorkspaceID: workspaceID})
	if err != nil {
		return nil, err
	}
	snapshots, err := q.GetRunSnapshots(ctx, gen.GetRunSnapshotsParams{RunID: runID, WorkspaceID: workspaceID})
	if err != nil {
		return nil, err
	}
	return &Run{
		row: row, attempts: attempts,
		snapshots: runSnapshots{runtime: snapshots.RuntimeSnapshot, policy: snapshots.PolicySnapshot},
	}, nil
}

func (s *Service) commandRun(
	ctx context.Context, workspaceID, runID, actor pgtype.UUID, command func(*Run) error,
) (*Run, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	r, err := loadRun(ctx, s.queries().WithTx(tx), workspaceID, runID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if err := command(r); err != nil {
		return nil, err
	}
	if err := s.saveRun(ctx, tx, r, actor); err != nil {
		return nil, err
	}
	return r, tx.Commit(ctx)
}

func (s *Service) saveRun(ctx context.Context, tx pgx.Tx, r *Run, actor pgtype.UUID) error {
	if refused, ok := r.Refusal(); ok {
		return refused.err()
	}
	w := runTx{tx: tx, q: s.queries().WithTx(tx), actor: actor}
	for ; r.saved < len(r.events); r.saved++ {
		if err := s.writeRunEvent(ctx, w, r, r.saved); err != nil {
			return err
		}
	}
	return nil
}

type runTx struct {
	tx    pgx.Tx
	q     *gen.Queries
	actor pgtype.UUID
}

func (s *Service) writeRunEvent(ctx context.Context, w runTx, r *Run, i int) error {
	switch event := r.events[i].(type) {
	case StatusChanged:
		if event.FromStatus == "" {
			return s.writeCreated(ctx, w, r, event)
		}
		return s.writeTransition(ctx, w, r, event)
	case CancelRequested:
		return writeCancelRequested(ctx, w, r, event)
	case ProviderAssigned:
		return writeProviderAssigned(ctx, w, r, event)
	case AttemptStarted:
		return writeAttemptStarted(ctx, w, r, i, event)
	case AttemptDispatched:
		return writeAttemptDispatched(ctx, w, r, event)
	case AttemptFinished:
		return writeAttemptFinished(ctx, w, r, event)
	case ObjectGrantsRecorded:
		return writeObjectGrantsRecorded(ctx, w, r, event)
	}
	return fmt.Errorf("run event %T has nothing to write", r.events[i])
}

func writeCancelRequested(ctx context.Context, w runTx, r *Run, event CancelRequested) error {
	row, err := w.q.RequestRunCancel(ctx, gen.RequestRunCancelParams{
		CancelRequestedAt: r.row.CancelRequestedAt, ID: r.row.ID, WorkspaceID: r.row.WorkspaceID, Status: r.row.Status,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrRunFinished
	}
	if err != nil {
		return err
	}
	r.row = row
	return publishRunEvent(ctx, w.tx, r, event, pgtype.UUID{})
}

func writeProviderAssigned(ctx context.Context, w runTx, r *Run, event ProviderAssigned) error {
	row, err := w.q.SetRunProvider(ctx, gen.SetRunProviderParams{
		Provider: r.row.Provider,
		ID:       r.row.ID, WorkspaceID: r.row.WorkspaceID, Status: r.row.Status,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrRunFinished
	}
	if err != nil {
		return err
	}
	if err := w.q.SetRunRuntimeSnapshot(ctx, gen.SetRunRuntimeSnapshotParams{
		RuntimeSnapshot: r.snapshots.runtime, RunID: row.ID, WorkspaceID: row.WorkspaceID,
	}); err != nil {
		return err
	}
	r.row = row
	return publishRunEvent(ctx, w.tx, r, event, pgtype.UUID{})
}

func writeAttemptStarted(ctx context.Context, w runTx, r *Run, i int, event AttemptStarted) error {
	started := r.attempts[len(r.attempts)-1]
	if err := halt.AdmitAttempt(ctx, w.q, started.Provider); err != nil {
		return err
	}
	attempt, err := w.q.CreateRunAttempt(ctx, gen.CreateRunAttemptParams{
		RunID: started.RunID, WorkspaceID: started.WorkspaceID, AttemptNumber: started.AttemptNumber,
		Provider: started.Provider, ObjectGrantsState: started.ObjectGrantsState,
		ObjectGrantsExpireAt: started.ObjectGrantsExpireAt,
	})
	if err != nil {
		return err
	}
	r.attempts[len(r.attempts)-1] = attempt
	event.AttemptID = attempt.ID
	r.events[i] = event
	return publishRunEvent(ctx, w.tx, r, event, attempt.ID)
}

func writeAttemptDispatched(ctx context.Context, w runTx, r *Run, event AttemptDispatched) error {
	a := r.attempt(event.AttemptID)
	updated, err := w.q.SetAttemptProviderRunID(ctx, gen.SetAttemptProviderRunIDParams{
		ProviderRunID: a.ProviderRunID, StartedAt: a.StartedAt, ID: a.ID, WorkspaceID: a.WorkspaceID,
	})
	if err != nil {
		return err
	}
	*a = updated
	return publishRunEvent(ctx, w.tx, r, event, a.ID)
}

func writeAttemptFinished(ctx context.Context, w runTx, r *Run, event AttemptFinished) error {
	a := r.attempt(event.AttemptID)
	updated, err := w.q.FinishRunAttempt(ctx, gen.FinishRunAttemptParams{
		FinishedAt: a.FinishedAt, ErrorClass: a.ErrorClass, ErrorMessage: a.ErrorMessage,
		ObjectGrantsState: a.ObjectGrantsState, ObjectGrantsExpireAt: a.ObjectGrantsExpireAt,
		ID: a.ID, WorkspaceID: a.WorkspaceID,
	})
	if err != nil {
		return err
	}
	*a = updated
	return publishRunEvent(ctx, w.tx, r, event, a.ID)
}

func writeObjectGrantsRecorded(ctx context.Context, w runTx, r *Run, event ObjectGrantsRecorded) error {
	a := r.attempt(event.AttemptID)
	if err := writeObjectGrants(ctx, w.q, *a); err != nil {
		return err
	}
	if err := w.q.RememberRunArtifactUploadIntent(ctx, artifactUploadIntent(*a)); err != nil {
		return err
	}
	return publishRunEvent(ctx, w.tx, r, event, a.ID)
}

func (s *Service) writeCreated(ctx context.Context, w runTx, r *Run, event StatusChanged) error {
	q, tx := w.q, w.tx
	row, err := q.CreateRun(ctx, gen.CreateRunParams{
		WorkspaceID: r.row.WorkspaceID, SkillVersionID: r.row.SkillVersionID,
		TestCaseSnapshotID: r.row.TestCaseSnapshotID, Provider: r.row.Provider,
		Status: r.row.Status, OriginKey: r.row.OriginKey,
	})
	if err != nil {
		return err
	}
	if err := q.InsertRunSnapshots(ctx, gen.InsertRunSnapshotsParams{
		RunID: row.ID, WorkspaceID: row.WorkspaceID,
		RuntimeSnapshot: r.snapshots.runtime, PolicySnapshot: r.snapshots.policy,
	}); err != nil {
		return err
	}
	r.row = row
	if err := recordTransition(ctx, w, row, recordedTransition{
		reason: event.Reason, action: audit.ActionRunCreate,
	}); err != nil {
		return err
	}
	return publishRunEvent(ctx, tx, r, event, pgtype.UUID{})
}

func (s *Service) writeTransition(ctx context.Context, w runTx, r *Run, event StatusChanged) error {
	q, tx := w.q, w.tx
	from := gen.RunStatus(event.FromStatus)
	row, err := q.TransitionRun(ctx, gen.TransitionRunParams{
		ToStatus: r.row.Status, Reason: nonEmpty(event.Reason), FailureClass: r.row.FailureClass,
		StartedAt: r.row.StartedAt, FinishedAt: r.row.FinishedAt,
		RunID: r.row.ID, WorkspaceID: r.row.WorkspaceID, FromStatus: from,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrConflict
	}
	if err != nil {
		return err
	}
	r.row = row
	if err := recordTransition(ctx, w, row, recordedTransition{
		from: &from, attemptID: event.attemptID, reason: event.Reason, action: audit.ActionRunTransition,
	}); err != nil {
		return err
	}
	if err := publishRunEvent(ctx, tx, r, event, event.attemptID); err != nil {
		return err
	}
	if err := recordFailureEvent(ctx, w, row, event.failure, event.Reason); err != nil {
		return err
	}
	if !IsTerminal(row.Status) {
		return nil
	}
	for _, id := range event.closedGrants {
		if err := writeObjectGrants(ctx, q, *r.attempt(id)); err != nil {
			return err
		}
	}
	if s.Queue == nil {
		return nil
	}
	return s.Queue.CleanInTx(ctx, tx, RunWork{RunID: row.ID, WorkspaceID: row.WorkspaceID})
}

func writeObjectGrants(ctx context.Context, q *gen.Queries, a gen.RunAttempt) error {
	updated, err := q.SetRunAttemptObjectGrants(ctx, gen.SetRunAttemptObjectGrantsParams{
		ObjectGrantsState: a.ObjectGrantsState, ObjectGrantsExpireAt: a.ObjectGrantsExpireAt,
		ID: a.ID, WorkspaceID: a.WorkspaceID,
	})
	if err != nil {
		return err
	}
	if updated != 1 {
		return errors.New("run: the attempt whose object grants were being written is not in this workspace")
	}
	return nil
}

func publishRunEvent(ctx context.Context, tx pgx.Tx, r *Run, event Event, causation pgtype.UUID) error {
	return outbox.Insert(ctx, tx, outbox.NewEvent{
		EventType: event.eventType(), EventVersion: outbox.EventVersion1,
		CorrelationID: r.row.ID, CausationID: causation, WorkspaceID: r.row.WorkspaceID,
		AggregateType: outbox.AggregateRun, AggregateID: r.row.ID, Payload: event,
	})
}
