package run

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"mime"
	"path"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/metrics"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/textx"
)

const (
	defaultMaxAttempts = 3

	defaultPollInterval = 2 * time.Second

	defaultSlotWaitInterval = 15 * time.Second

	SlotWaitLimit = 30 * time.Minute

	reasonLimit = 500
)

var errSuperseded = errors.New("run was moved by something else")

var ErrTryAgainLater = errors.New("the run is not ready to move on")

type tryAgainError struct{ after time.Duration }

func (e *tryAgainError) Error() string {
	return fmt.Sprintf("%s; look again in %s", ErrTryAgainLater, e.after)
}

func (e *tryAgainError) Unwrap() error { return ErrTryAgainLater }

func tryAgainIn(after time.Duration) error { return &tryAgainError{after: after} }

func RetryAfter(err error) (time.Duration, bool) {
	var retry *tryAgainError
	if !errors.As(err, &retry) {
		return 0, false
	}
	return retry.after, true
}

func (s *Service) Drive(ctx context.Context, workspaceID, runID pgtype.UUID) error {
	current, err := s.load(ctx, workspaceID, runID)
	if errors.Is(err, ErrNotFound) {
		slog.Warn("run job for unknown run", "run_id", pgconv.UUIDString(runID))
		return nil
	}
	if err != nil {
		return err
	}
	if IsTerminal(current.Status) {
		slog.Info("run job skipped, run already finished", "run_id", pgconv.UUIDString(runID), "status", current.Status)
		return nil
	}

	attempts, err := s.attempts(ctx, current.WorkspaceID, current.ID)
	if err != nil {
		return err
	}
	snapshots, err := s.queries().GetRunSnapshots(ctx, gen.GetRunSnapshotsParams{RunID: current.ID, WorkspaceID: current.WorkspaceID})
	if err != nil {
		return err
	}
	err = (&driver{
		svc: s, cur: current, policy: snapshots.PolicySnapshot, clock: s.DispatchGate().runClock(ctx, current, snapshots.PolicySnapshot, attempts),
	}).execute(ctx, attempts)
	if errors.Is(err, errSuperseded) {
		slog.Info("run driver superseded", "run_id", pgconv.UUIDString(runID))
		return nil
	}
	return err
}

type driver struct {
	svc      *Service
	cur      gen.Run
	policy   []byte
	provider SandboxProvider
	clock    runClock
}

func (d *driver) execute(ctx context.Context, attempts []gen.RunAttempt) error {
	live := liveAttempt(attempts)
	if d.cur.CancelRequestedAt.Valid && d.cur.Status == gen.RunStatusQueued && live == nil {
		return d.finish(ctx, pgtype.UUID{}, gen.RunStatusCancelled, failureCancelled, "派送之前就被取消")
	}
	if d.expired() {
		if live != nil {
			return d.finishAttemptAndRun(ctx, *live, errClassTimeout, string(d.timeoutReason()),
				runEnding{to: gen.RunStatusTimedOut, failure: failureTimeout, reason: d.timeoutReason()})
		}
		return d.finish(ctx, pgtype.UUID{}, gen.RunStatusTimedOut, failureTimeout, d.timeoutReason())
	}

	switch {
	case live != nil:
		if err := d.leaveQueue(ctx, live.Provider); err != nil {
			return err
		}
		return d.follow(ctx, attempts, *live)
	case succeeded(attempts):
		return d.walkHappyPath(ctx, attempts[len(attempts)-1].ID)
	case d.cur.Status == gen.RunStatusQueued || d.cur.Status == gen.RunStatusProvisioning:
		return d.dispatch(ctx)
	case reassignableAfter(attempts):
		return d.dispatch(ctx)
	default:
		return d.terminateUnresumable(ctx)
	}
}

func succeeded(attempts []gen.RunAttempt) bool {
	if len(attempts) == 0 {
		return false
	}
	last := attempts[len(attempts)-1]
	return last.FinishedAt.Valid && last.ErrorClass == nil
}

func (d *driver) leaveQueue(ctx context.Context, provider string) error {
	if d.cur.Status != gen.RunStatusQueued {
		return nil
	}
	return d.advance(ctx, pgtype.UUID{}, gen.RunStatusProvisioning, "已選定 Provider:"+statusReason(provider))
}

func (d *driver) terminateUnresumable(ctx context.Context) error {
	return d.finish(ctx, pgtype.UUID{}, gen.RunStatusFailed, failurePlatform,
		"重啟之後沒有任何還活著的 Provider 嘗試可以接回去")
}

func (d *driver) dispatch(ctx context.Context) error {
	req, policy, err := requirementsFor(d.policy)
	if err != nil {
		return d.finish(ctx, pgtype.UUID{}, gen.RunStatusFailed, failurePlatform,
			d.reasonFor(failurePlatform, err))
	}

	attempts, err := d.svc.attempts(ctx, d.cur.WorkspaceID, d.cur.ID)
	if err != nil {
		return err
	}

	halts := d.svc.halts().FailClosed(ctx)
	if halts.DispatchPaused(d.svc.providers().Names()) {
		slog.Warn("dispatch paused; leaving the run queued",
			"run_id", pgconv.UUIDString(d.cur.ID), "status", d.cur.Status)
		return nil
	}

	if err := d.svc.requireCuratedContent(ctx, d.cur); errors.Is(err, ErrContentNotCurated) {
		return d.finish(ctx, pgtype.UUID{}, gen.RunStatusFailed, failurePolicy,
			d.reasonFor(failurePolicy, err))
	} else if err != nil {
		return err
	}

	if err := requireStillRunnable(ctx, d.svc.Registry, d.cur); errors.Is(err, ErrAccessRestricted) {
		return d.finish(ctx, pgtype.UUID{}, gen.RunStatusFailed, failurePolicy,
			d.reasonFor(failurePolicy, err))
	} else if err != nil {
		slog.Warn("whether this skill is under an access restriction cannot be read yet; the run waits instead of reaching a sandbox unchecked",
			"run_id", pgconv.UUIDString(d.cur.ID), "error", err)
		return tryAgainIn(d.svc.slotWaitInterval())
	}

	if err := d.svc.requireModelGateway(); err != nil {
		return d.finish(ctx, pgtype.UUID{}, gen.RunStatusFailed, failureNoProvider,
			d.reasonFor(failureNoProvider, err))
	}

	budget, err := d.budgetForNextAttempt(ctx, attempts, policy.modelBudget(d.svc.Deployment))
	if errors.Is(err, errSpendUnreadable) {
		return d.waitForSpend(err)
	}
	if err != nil {
		return d.finish(ctx, pgtype.UUID{}, gen.RunStatusFailed, failureProvider,
			d.reasonFor(failureProvider, err))
	}

	placements, placed, err := d.place(ctx, req, lostProviders(attempts, halts.Halts()))
	if !placed {
		return err
	}
	return d.dispatchAttempts(ctx, &dispatchRound{
		attempts: attempts, placements: placements, policy: policy, budget: budget,
	})
}

func (d *driver) place(ctx context.Context, req Requirements, avoid map[string]SetAsideProvider) (placements []Placement, placed bool, err error) {
	placements, err = d.svc.providers().Place(ctx, req, avoid)
	switch {
	case errors.Is(err, ErrNoFreeSlot):
		return nil, false, d.waitForSlot()
	case errors.Is(err, ErrNoSandboxAvailableYet):
		return nil, false, d.waitForSandbox(err)
	case err != nil:
		return nil, false, d.finish(ctx, pgtype.UUID{}, gen.RunStatusFailed, failureNoProvider,
			d.reasonFor(failureNoProvider, err))
	}
	if d.cur.Status == gen.RunStatusQueued {
		yield, err := d.svc.turnBelongsToAnother(ctx, d.cur, placements, avoid)
		if err != nil {
			return nil, false, err
		}
		if yield {
			return nil, false, d.waitForTurn()
		}
	}
	return placements, true, nil
}

type dispatchRound struct {
	attempts   []gen.RunAttempt
	placements []Placement
	policy     policySnapshot
	budget     float64

	lastReason    statusReason
	lastAttemptID pgtype.UUID
	failures      int
}

type attemptOutcome int

const (
	attemptSettled attemptOutcome = iota
	attemptRetry
	attemptNextProvider
	attemptGiveUp
)

func (d *driver) dispatchAttempts(ctx context.Context, round *dispatchRound) error {
	for round.failures < d.svc.maxAttempts() {
		if len(round.placements) == 0 {
			return d.waitForSlot()
		}
		outcome, err := d.tryPlacement(ctx, round)
		switch outcome {
		case attemptSettled:
			return err
		case attemptRetry:
			round.failures++
		case attemptNextProvider:
			round.placements = round.placements[1:]
		case attemptGiveUp:
			return d.dispatchFailed(ctx, round)
		}
	}
	return d.dispatchFailed(ctx, round)
}

func (d *driver) dispatchFailed(ctx context.Context, round *dispatchRound) error {
	return d.finish(ctx, round.lastAttemptID, gen.RunStatusFailed, failureProvider,
		orDefault(round.lastReason, "派送沒有成功"))
}

func (d *driver) tryPlacement(ctx context.Context, round *dispatchRound) (attemptOutcome, error) {
	placement := round.placements[0]
	provider := placement.Provider
	d.provider = provider
	if d.expired() {
		return attemptSettled, d.finish(ctx, round.lastAttemptID, gen.RunStatusTimedOut, failureTimeout, d.timeoutReason())
	}
	if cancelled, err := d.cancelRequested(ctx); err != nil {
		return attemptSettled, err
	} else if cancelled {
		return attemptSettled, d.finish(ctx, round.lastAttemptID, gen.RunStatusCancelled, failureCancelled, "派送進行中被取消")
	}

	started, err := d.command(ctx, func(r *Run) { r.StartAttempt(provider.Name()) })
	if err != nil {
		return attemptSettled, err
	}
	attempt := started.LatestAttempt()
	round.lastAttemptID = attempt.ID

	request, err := d.svc.buildRunRequest(ctx, d.cur, attempt, attemptTerms{
		profile: placement.Profile, policy: round.policy, budgetUSD: round.budget,
	})
	switch {
	case errors.Is(err, ErrModelGatewayUnavailable):
		return attemptSettled, d.setAsideUnbuiltAttempt(ctx, attempt, err, "模型閘道暫時沒有回應，稍後自動重試")
	case errors.Is(err, errRunRequestUnbuildable):
		return attemptSettled, d.abandonUnbuiltAttempt(ctx, attempt, err)
	case err != nil:
		return attemptSettled, d.setAsideUnbuiltAttempt(ctx, attempt, err, "暫時無法準備這次執行，稍後自動重試")
	}
	pr, err := provider.Start(ctx, request)
	if err != nil {
		return d.startRefused(ctx, round, attempt, provider, err)
	}
	return d.startAccepted(ctx, round, placement, attempt, pr)
}

func (d *driver) closeUnbuiltGrants(ctx context.Context, attempt gen.RunAttempt) {
	if expiryErr := d.svc.recordObjectGrantExpiry(ctx, attempt, objectGrantsExpiredOnArrival()); expiryErr != nil {
		slog.Error("could not close undispatched attempt object grants", "run_id", pgconv.UUIDString(d.cur.ID), "error", expiryErr)
	}
}

func (d *driver) setAsideUnbuiltAttempt(ctx context.Context, attempt gen.RunAttempt, err error, reason string) error {
	d.closeUnbuiltGrants(ctx, attempt)
	slog.Warn("this attempt's request could not be built right now; the run keeps its place in the queue",
		"run_id", pgconv.UUIDString(d.cur.ID), "error", err)
	if err := d.finishAttempt(ctx, attempt, errClassProvision, reason); err != nil {
		return err
	}
	return tryAgainIn(d.svc.slotWaitInterval())
}

func (d *driver) abandonUnbuiltAttempt(ctx context.Context, attempt gen.RunAttempt, err error) error {
	d.closeUnbuiltGrants(ctx, attempt)
	reason := d.reasonFor(failurePlatform, err)
	return d.finishAttemptAndRun(ctx, attempt, errClassProvision, string(reason), runEnding{to: gen.RunStatusFailed, failure: failurePlatform, reason: reason})
}

func (d *driver) startRefused(
	ctx context.Context, round *dispatchRound, attempt gen.RunAttempt, provider SandboxProvider, err error,
) (attemptOutcome, error) {
	round.lastReason = d.reasonFor(failureProvider, err)
	if err := d.finishAttempt(ctx, attempt, dispatchErrorClass(err), string(round.lastReason)); err != nil {
		return attemptSettled, err
	}
	switch {
	case refusedForCapacity(err):
		d.svc.providers().forget(provider.Name())
		return attemptNextProvider, nil
	case !retryable(err):
		return attemptGiveUp, nil
	}
	slog.Warn("run dispatch failed, retrying with a new attempt",
		"run_id", pgconv.UUIDString(d.cur.ID), "attempt", attempt.AttemptNumber, "error", err)
	return attemptRetry, nil
}

func (d *driver) startAccepted(
	ctx context.Context, round *dispatchRound, placement Placement, attempt gen.RunAttempt, pr ProviderRun,
) (attemptOutcome, error) {
	provider := placement.Provider
	snapshot, err := pinnedRuntime(provider, placement.Capability, placement.Profile)
	if err != nil {
		return attemptSettled, err
	}
	dispatched, err := d.command(ctx, func(r *Run) {
		r.RecordDispatch(attempt.ID, pr.ProviderRunID)
		r.AssignProvider(provider.Name(), snapshot)
	})
	if err != nil {
		destroyCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), ProviderRequestTimeout)
		defer cancel()
		if destroyErr := provider.Destroy(destroyCtx, pr.ProviderRunID); destroyErr != nil {
			slog.Error("leaked a sandbox: its mapping could not be recorded and it could not be destroyed; the orphan scan will reclaim it",
				"run_id", pgconv.UUIDString(d.cur.ID), "error", destroyErr)
		}
		return attemptSettled, err
	}
	attempt = dispatched.Attempt(attempt.ID)
	d.cur = dispatched.Row()
	d.clock = d.clock.dispatchedAt(attempt.StartedAt.Time)
	if err := d.leaveQueue(ctx, provider.Name()); err != nil {
		return attemptSettled, err
	}

	if pr.State == ProviderStateFailed {
		slog.Error("a run failed on an external system; the run carries the platform's own wording instead",
			"run_id", pgconv.UUIDString(d.cur.ID),
			"error", fmt.Errorf("provider failed during provisioning: %s", truncate(pr.StateReason)))
		round.lastReason = "執行沙箱在準備階段就失敗了"
		if err := d.finishAttempt(ctx, attempt, errClassProvision, string(round.lastReason)); err != nil {
			return attemptSettled, err
		}
		return attemptRetry, nil
	}
	return attemptSettled, d.follow(ctx, append(slices.Clone(round.attempts), attempt), attempt)
}

func (d *driver) follow(ctx context.Context, attempts []gen.RunAttempt, attempt gen.RunAttempt) error {
	provider := d.provider
	if provider == nil || provider.Name() != attempt.Provider {
		provider = d.svc.providers().Lookup(attempt.Provider)
	}
	if provider == nil {
		return d.finish(ctx, attempt.ID, gen.RunStatusFailed, failurePlatform,
			"這次試跑用的 Provider "+statusReason(attempt.Provider)+" 已經不在這個部署的設定裡")
	}
	d.provider = provider
	if attempt.ProviderRunID == nil {
		return d.finish(ctx, attempt.ID, gen.RunStatusFailed, failurePlatform, "這次嘗試沒有 Provider 的 handle")
	}
	handle := *attempt.ProviderRunID

	pr, err := provider.Observe(ctx, handle)
	switch {
	case err == nil:
		d.providerAnswered(ctx, attempt)
		if err := d.mapState(ctx, attempt, pr); err != nil {
			return err
		}
		if pr.State.Terminal() {
			return d.settle(ctx, attempt, pr)
		}
	case providerForgotAttempt(err):
		return d.providerLost(ctx, attempt, "執行沙箱 "+statusReason(provider.Name())+" 已經不認得這次嘗試")
	case !retryable(err):
		reason := d.reasonFor(failureProvider, err)
		return d.finishAttemptAndRun(ctx, attempt, errClassExecution, string(reason), runEnding{to: gen.RunStatusFailed, failure: failureProvider, reason: reason})
	default:
		silentSince, markErr := d.providerSilentSince(ctx, attempt)
		if markErr != nil {
			return markErr
		}
		silent := d.providerSilentFor(silentSince)
		if silent >= ProviderLostAfter {
			slog.Error("a provider stopped answering; the run carries the platform's own wording instead",
				"run_id", pgconv.UUIDString(d.cur.ID), "provider", provider.Name(), "error", err)
			return d.providerLost(ctx, attempt,
				"執行沙箱 "+statusReason(provider.Name())+" 已經 "+
					statusReason(silent.Round(time.Second).String())+" 沒有回應")
		}
		slog.Warn("provider poll failed", "run_id", pgconv.UUIDString(d.cur.ID), "error", err)
	}

	return d.stopOrPollAgain(ctx, provider, attempts, attempt)
}

func (d *driver) stopOrPollAgain(ctx context.Context, provider SandboxProvider, attempts []gen.RunAttempt, attempt gen.RunAttempt) error {
	handle := *attempt.ProviderRunID
	cancelled, err := d.cancelRequested(ctx)
	if err != nil {
		return err
	}
	if cancelled {
		if _, err := provider.Cancel(ctx, handle); err != nil {
			slog.Warn("provider cancel failed", "run_id", pgconv.UUIDString(d.cur.ID), "error", err)
		}
	}

	if d.expired() {
		if _, err := provider.Cancel(ctx, handle); err != nil {
			slog.Warn("provider cancel on timeout failed", "run_id", pgconv.UUIDString(d.cur.ID), "error", err)
		}
		return d.finishAttemptAndRun(ctx, attempt, errClassTimeout, string(d.timeoutReason()),
			runEnding{to: gen.RunStatusTimedOut, failure: failureTimeout, reason: d.timeoutReason()})
	}

	if reason := d.tokenCeilingBreach(ctx, attempts); reason != "" {
		if _, err := provider.Cancel(ctx, handle); err != nil {
			slog.Warn("provider cancel on token ceiling failed", "run_id", pgconv.UUIDString(d.cur.ID), "error", err)
		}
		return d.finishAttemptAndRun(ctx, attempt, errClassBudgetExhausted, string(reason),
			runEnding{to: gen.RunStatusFailed, failure: failureWorkload, reason: reason})
	}

	return tryAgainIn(d.svc.pollInterval())
}

func (d *driver) mapState(ctx context.Context, attempt gen.RunAttempt, pr ProviderRun) error {
	reason := relayed(truncate(pr.StateReason))
	switch pr.State {
	case ProviderStateCreating:
		if d.cur.Status == gen.RunStatusProvisioning {
			return d.advance(ctx, attempt.ID, gen.RunStatusPreparing, orDefault(reason, "Provider 正在建立沙箱"))
		}
	case ProviderStateRunning:
		if d.cur.Status == gen.RunStatusProvisioning {
			if err := d.advance(ctx, attempt.ID, gen.RunStatusPreparing, "Provider 已接下這次派送"); err != nil {
				return err
			}
		}
		if d.cur.Status == gen.RunStatusPreparing {
			return d.advance(ctx, attempt.ID, gen.RunStatusRunning, orDefault(reason, "工作負載已開始執行"))
		}
	}
	return nil
}

func (d *driver) settle(ctx context.Context, attempt gen.RunAttempt, pr ProviderRun) error {
	ending, errClass := classifyResult(pr)
	if err := d.recordArtifacts(ctx, attempt, pr); err != nil {
		reason := d.reasonFor(failureProvider, err)
		return d.finishAttemptAndRun(ctx, attempt, errClassProvision, string(reason), runEnding{to: gen.RunStatusFailed, failure: failureProvider, reason: reason})
	}
	if ending.to != gen.RunStatusSucceeded {
		d.keepWorkloadOutput(ctx, attempt, pr)
		return d.finishAttemptAndRun(ctx, attempt, errClass, orDefault(providerText(pr), string(ending.reason)), ending)
	}
	if err := d.finishAttempt(ctx, attempt, errClass, string(ending.reason)); err != nil {
		return err
	}

	return d.walkHappyPath(ctx, attempt.ID)
}

func (d *driver) keepWorkloadOutput(ctx context.Context, attempt gen.RunAttempt, pr ProviderRun) {
	if pr.Result == nil || pr.Result.AgentOutput == "" {
		return
	}
	err := d.svc.captureWorkloadOutput(ctx, attempt, pr.Result.AgentOutput)
	if err != nil {
		slog.Warn("the workload's own output could not be kept; this run's failure may have no explanation",
			"run_id", pgconv.UUIDString(attempt.RunID), "error", err)
	}
}

func (d *driver) walkHappyPath(ctx context.Context, attemptID pgtype.UUID) error {
	path, err := HappyPath(d.cur.Status)
	if err != nil {
		return err
	}
	for _, next := range path {
		if err := d.advance(ctx, attemptID, next, successReason(next)); err != nil {
			return err
		}
	}
	return nil
}

func successReason(to gen.RunStatus) statusReason {
	switch to {
	case gen.RunStatusPreparing:
		return "Provider 已接下這次派送"
	case gen.RunStatusRunning:
		return "工作負載已開始執行"
	case gen.RunStatusEvaluating:
		return "工作負載已結束,正在收集結果"
	default:
		return "工作負載自己跑到結束並回報成功;任務究竟有沒有達成是另一個判斷" +
			"(見這次 Run 的評估)"
	}
}

type runEnding struct {
	to      gen.RunStatus
	failure FailureClass
	reason  statusReason
}

func classifyResult(pr ProviderRun) (ending runEnding, errClass string) {
	if pr.Result == nil {
		return runEnding{gen.RunStatusFailed, failureProvider, "執行沙箱回報這次嘗試已經結束,卻沒有附上結果"},
			errClassProvision
	}
	message := relayed(truncate(pr.StateReason))
	if pr.Result.Error != nil {
		errClass, message = pr.Result.Error.Class, relayed(truncate(pr.Result.Error.Message))
	}

	switch {
	case pr.State == ProviderStateCancelled || pr.Result.Status == ResultCancelled:
		return runEnding{gen.RunStatusCancelled, failureCancelled, orDefault(message, "是使用者要求停止的")},
			orDefault(errClass, errClassCancelled)
	case pr.Result.Status == ResultTimedOut:
		return runEnding{gen.RunStatusTimedOut, failureTimeout, orDefault(message, "執行沙箱在它自己的時間上限把工作負載停掉了")},
			orDefault(errClass, errClassTimeout)
	case errClass == errClassResourceLimit:
		return runEnding{gen.RunStatusFailed, failureResourceLimit, orDefault(message, "工作負載撞到了這次申請的資源上限")},
			errClassResourceLimit
	case pr.State == ProviderStateCompleted && pr.Result.Status == ResultSucceeded:
		return runEnding{gen.RunStatusSucceeded, "", ""}, ""
	case pr.State == ProviderStateCompleted:
		return runEnding{gen.RunStatusFailed, failureWorkload, orDefault(message, "工作負載跑起來了,而且自己回報失敗")},
			orDefault(errClass, errClassExecution)
	default:
		return runEnding{gen.RunStatusFailed, failureProvider, orDefault(message, "執行沙箱沒能承載這次嘗試")},
			orDefault(errClass, errClassProvision)
	}
}

type statusReason string

func relayed(fromProvider string) statusReason {
	if !strings.ContainsFunc(fromProvider, func(r rune) bool { return unicode.Is(unicode.Han, r) }) {
		return ""
	}
	return statusReason(fromProvider)
}

func providerText(pr ProviderRun) string {
	if pr.Result != nil && pr.Result.Error != nil {
		return pr.Result.Error.Message
	}
	return pr.StateReason
}

func platformWordingFor(class FailureClass) statusReason {
	return statusReason(failureClassWords[class][0])
}

func namedRefusal(err error) statusReason {
	if _, ok := errors.AsType[*gatewayError](err); ok {
		return "模型閘道沒有為這次試跑配發金鑰"
	}
	if _, ok := errors.AsType[*providerError](err); ok {
		return "執行沙箱沒有接下這次試跑"
	}
	switch {
	case errors.Is(err, ErrProviderUnavailable):
		return "執行沙箱沒有回應"
	case errors.Is(err, ErrNoModelGateway):
		return "這個部署沒有接上模型閘道,試跑沒有辦法連到模型"
	case errors.Is(err, ErrAccessRestricted):
		return "這個 Skill 的來源授權還在審查中，審查期間不能試跑"
	case errors.Is(err, ErrContentNotCurated):
		return "淨測試模式只跑已策展的內容,這個版本不在其中"
	case errors.Is(err, ErrNoProvider):
		return "這個部署沒有設定任何執行沙箱,試跑沒有地方可以跑"
	case errors.Is(err, ErrNoCompatibleProvider):
		return "沒有任何已設定的執行沙箱能承接這個請求;是哪一項要求對不上,見這次 Run 的嘗試紀錄"
	}
	return ""
}

func (d *driver) reasonFor(class FailureClass, err error) statusReason {
	slog.Error("a run failed; the run carries the platform's own wording instead of this error",
		"run_id", pgconv.UUIDString(d.cur.ID), "failure_class", string(class), "error", err)
	if refused := namedRefusal(err); refused != "" {
		return refused
	}
	return platformWordingFor(class)
}

func dispatchErrorClass(err error) string {
	if pe, ok := errors.AsType[*providerError](err); ok && pe.Class != "" {
		return pe.Class
	}
	if errors.Is(err, ErrProviderLacksCapability) {
		return errClassCapabilityMismatch
	}
	return errClassProvision
}

func (d *driver) advance(ctx context.Context, attemptID pgtype.UUID, to gen.RunStatus, reason statusReason) error {
	return d.transition(ctx, attemptID, to, "", reason)
}

func (d *driver) finish(
	ctx context.Context, attemptID pgtype.UUID, to gen.RunStatus, failureClass FailureClass, reason statusReason,
) error {
	return d.transition(ctx, attemptID, to, failureClass, reason)
}

func (d *driver) command(ctx context.Context, command func(*Run)) (*Run, error) {
	return d.svc.commandRun(ctx, d.cur.WorkspaceID, d.cur.ID, pgtype.UUID{}, func(r *Run) error {
		command(r)
		return nil
	})
}

func (d *driver) transition(
	ctx context.Context, attemptID pgtype.UUID, to gen.RunStatus, failureClass FailureClass, reason statusReason,
) error {
	run, err := d.svc.transition(ctx, transitionParams{
		workspaceID: d.cur.WorkspaceID,
		runID:       d.cur.ID,
		attemptID:   attemptID,
		from:        d.cur.Status,
		to:          to,
		reason:      truncate(reason),
		failure:     failureClass,
	})
	if errors.Is(err, ErrConflict) {
		return errSuperseded
	}
	if err != nil {
		return err
	}
	d.cur = run
	return nil
}

func (d *driver) recordArtifacts(ctx context.Context, attempt gen.RunAttempt, pr ProviderRun) error {
	if pr.Result == nil || (len(pr.Result.Artifacts) == 0 && !artifactCollectionTruncated(pr.Result)) {
		return nil
	}
	archiveKey := artifactObjectKey(pgconv.UUIDString(d.cur.ID), pgconv.UUIDString(attempt.ID))
	limits := runLimits(d.policy)
	truncated := artifactCollectionTruncated(pr.Result)
	if len(pr.Result.Artifacts) > 1000 {
		return errors.New("provider returned too many artifact manifest entries")
	}
	if err := validateArtifactEntries(pr.Result.Artifacts, archiveKey, limits); err != nil {
		return err
	}
	return d.svc.saveArtifactManifest(ctx, d.cur, artifactManifest{archiveKey: archiveKey, result: pr.Result, truncated: truncated})
}

func validateArtifactEntries(artifacts []RunArtifact, archiveKey string, limits ResourceLimits) error {
	seen := make(map[string]struct{}, len(artifacts))
	var total int64
	for _, artifact := range artifacts {
		if artifact.ObjectKey != "" && artifact.ObjectKey != archiveKey {
			return errors.New("provider returned an artifact object key outside its write grant")
		}
		if !validArtifactFileName(artifact.FileName) {
			return fmt.Errorf("provider returned an invalid artifact file name %q", artifact.FileName)
		}
		nameKey := artifactNameKey(artifact.FileName)
		if _, duplicate := seen[nameKey]; duplicate {
			return fmt.Errorf("provider returned duplicate artifact file name %q", artifact.FileName)
		}
		seen[nameKey] = struct{}{}
		if artifact.SizeBytes < 0 || artifact.SizeBytes > limits.ArtifactFileBytes ||
			total > limits.ArtifactTotalBytes-artifact.SizeBytes {
			return fmt.Errorf("provider returned an invalid artifact size for %q", artifact.FileName)
		}
		total += artifact.SizeBytes
		if err := validateArtifactContent(artifact); err != nil {
			return err
		}
	}
	return nil
}

func validateArtifactContent(artifact RunArtifact) error {
	decoded, err := hex.DecodeString(artifact.ContentHash)
	if err != nil || len(decoded) != 32 {
		return fmt.Errorf("provider returned an invalid artifact hash for %q", artifact.FileName)
	}
	if artifact.ContentType == "" {
		return nil
	}
	if len(artifact.ContentType) > maxArtifactContentTypeBytes {
		return fmt.Errorf("provider returned an invalid artifact content type for %q", artifact.FileName)
	}
	if _, _, err := mime.ParseMediaType(artifact.ContentType); err != nil {
		return fmt.Errorf("provider returned an invalid artifact content type for %q", artifact.FileName)
	}
	return nil
}

const runArtifactRetention = 90 * 24 * time.Hour

const (
	maxArtifactContentTypeBytes = 255
	maxArtifactFileNameBytes    = 1024
	firstPrintableRune          = 0x20
	numberedDeviceNameLen       = 4
)

func artifactNameKey(fileName string) string { return strings.ToLower(fileName) }

type artifactManifestQueries interface {
	lock(context.Context, pgtype.UUID) error
	markTruncated(context.Context, gen.MarkRunArtifactsTruncatedParams) (int64, error)
	recordedNames(context.Context, gen.ListRunArtifactFileNamesParams) ([]string, error)
	insert(context.Context, gen.InsertRunArtifactParams) error
	retireIntent(context.Context, string) error
}

type artifactManifestStore struct{ q *gen.Queries }

func (s artifactManifestStore) lock(ctx context.Context, id pgtype.UUID) error {
	return s.q.LockRunArtifactManifest(ctx, id)
}
func (s artifactManifestStore) markTruncated(ctx context.Context, p gen.MarkRunArtifactsTruncatedParams) (int64, error) {
	return s.q.MarkRunArtifactsTruncated(ctx, p)
}
func (s artifactManifestStore) recordedNames(ctx context.Context, p gen.ListRunArtifactFileNamesParams) ([]string, error) {
	return s.q.ListRunArtifactFileNames(ctx, p)
}
func (s artifactManifestStore) insert(ctx context.Context, p gen.InsertRunArtifactParams) error {
	return s.q.InsertRunArtifact(ctx, p)
}
func (s artifactManifestStore) retireIntent(ctx context.Context, key string) error {
	return s.q.DeleteRunArtifactUploadIntentByObjectKey(ctx, key)
}

type artifactManifest struct {
	archiveKey string
	result     *RunResult
	truncated  bool
}

func persistArtifactManifest(ctx context.Context, q artifactManifestQueries, current gen.Run, manifest artifactManifest) error {
	archiveKey, result := manifest.archiveKey, manifest.result
	if err := q.lock(ctx, current.ID); err != nil {
		return fmt.Errorf("lock artifact manifest: %w", err)
	}
	if manifest.truncated {
		if _, err := q.markTruncated(ctx, gen.MarkRunArtifactsTruncatedParams{
			ID: current.ID, WorkspaceID: current.WorkspaceID,
		}); err != nil {
			return fmt.Errorf("record truncated artifact collection: %w", err)
		}
	}
	recorded, err := q.recordedNames(ctx, gen.ListRunArtifactFileNamesParams{RunID: current.ID, WorkspaceID: current.WorkspaceID})
	if err != nil {
		return fmt.Errorf("read recorded artifact names: %w", err)
	}
	taken := make(map[string]struct{}, len(recorded))
	for _, name := range recorded {
		taken[artifactNameKey(name)] = struct{}{}
	}
	expires := pgtype.Timestamptz{Time: time.Now().UTC().Add(runArtifactRetention), Valid: true}
	for _, a := range result.Artifacts {
		if _, redelivered := taken[artifactNameKey(a.FileName)]; redelivered {
			continue
		}
		contentType := a.ContentType
		if contentType == "" {

			contentType = "application/octet-stream"
		}
		if err := q.insert(ctx, gen.InsertRunArtifactParams{
			WorkspaceID: current.WorkspaceID, RunID: current.ID,
			FileName: a.FileName, ContentType: contentType, SizeBytes: a.SizeBytes,
			ContentHash: a.ContentHash, ObjectKey: archiveKey, ExpiresAt: expires,
		}); err != nil {
			return fmt.Errorf("record artifact manifest row %q: %w", a.FileName, err)
		}
	}
	if len(result.Artifacts) > 0 {
		if err := q.retireIntent(ctx, archiveKey); err != nil {
			return fmt.Errorf("retire artifact upload intent: %w", err)
		}
	}
	return nil
}

func artifactCollectionTruncated(result *RunResult) bool {
	if result == nil {
		return false
	}
	if result.ArtifactsTruncated {
		return true
	}
	for _, artifact := range result.Artifacts {
		if artifact.Truncated {
			return true
		}
	}
	return false
}

func validArtifactFileName(name string) bool {
	if name == "" || len(name) > maxArtifactFileNameBytes || !utf8.ValidString(name) || strings.Contains(name, `\`) ||
		strings.HasPrefix(name, "/") || strings.HasPrefix(name, "-") || path.Clean(name) != name {
		return false
	}
	for _, part := range strings.Split(name, "/") {
		if !validArtifactPathSegment(part) {
			return false
		}
	}
	return true
}

func validArtifactPathSegment(part string) bool {
	if part == "" || part == "." || part == ".." || strings.TrimRight(part, " .") != part ||
		strings.ContainsAny(part, `<>:"|?*`) {
		return false
	}
	for _, r := range part {
		if r < firstPrintableRune {
			return false
		}
	}
	return !reservedDeviceName(part)
}

func reservedDeviceName(part string) bool {
	base := strings.ToLower(strings.SplitN(part, ".", 2)[0])
	return base == "con" || base == "prn" || base == "aux" || base == "nul" ||
		(len(base) == numberedDeviceNameLen && (strings.HasPrefix(base, "com") || strings.HasPrefix(base, "lpt")) && base[3] >= '1' && base[3] <= '9')
}

func (d *driver) finishAttempt(ctx context.Context, attempt gen.RunAttempt, errClass, message string) error {
	_, err := d.svc.commandRun(ctx, attempt.WorkspaceID, attempt.RunID, pgtype.UUID{}, func(r *Run) error {
		r.FinishAttempt(attempt.ID, errClass, truncate(message))
		return nil
	})
	if errors.Is(err, errAttemptFinished) {
		return nil
	}
	return err
}

func (d *driver) finishAttemptAndRun(
	ctx context.Context, attempt gen.RunAttempt, errClass, message string, ending runEnding,
) error {
	to, failureClass, reason := ending.to, ending.failure, ending.reason
	from := d.cur.Status
	r, err := d.svc.commandRun(ctx, attempt.WorkspaceID, attempt.RunID, pgtype.UUID{}, func(r *Run) error {
		r.FinishAttemptAndTransition(attempt.ID, errClass, truncate(message),
			runEnding{to: to, failure: failureClass, reason: truncate(reason)})
		return nil
	})
	if errors.Is(err, ErrConflict) {
		return errSuperseded
	}
	if err != nil {
		return err
	}
	d.cur = r.Row()
	observeTransition(d.cur, transitionParams{
		workspaceID: attempt.WorkspaceID, runID: attempt.RunID, attemptID: attempt.ID,
		from: from, to: to, reason: truncate(reason), failure: failureClass,
	})
	return nil
}

func liveAttempt(attempts []gen.RunAttempt) *gen.RunAttempt {
	for i := len(attempts) - 1; i >= 0; i-- {
		if attempts[i].ProviderRunID != nil && !attempts[i].FinishedAt.Valid {
			return &attempts[i]
		}
	}
	return nil
}

func (d *driver) cancelRequested(ctx context.Context) (bool, error) {
	fresh, err := d.svc.cancellation(ctx, d.cur.WorkspaceID, d.cur.ID)
	if err != nil {
		return false, err
	}
	if IsTerminal(fresh.Status) {
		return false, errSuperseded
	}
	d.cur.CancelRequestedAt = fresh.CancelRequestedAt
	return fresh.CancelRequestedAt.Valid, nil
}

type runClock struct {
	createdAt  time.Time
	dispatched time.Time
	wallClock  time.Duration
	held       time.Duration
}

func clockFor(run gen.Run, policy []byte, attempts []gen.RunAttempt) runClock {
	seconds := runLimits(policy).WallClockHardSeconds
	if seconds <= 0 {
		seconds = DefaultResourceLimits().WallClockHardSeconds
	}
	clock := runClock{wallClock: time.Duration(seconds) * time.Second}
	if run.CreatedAt.Valid {
		clock.createdAt = run.CreatedAt.Time
	}
	for _, a := range attempts {
		if a.ProviderRunID != nil && a.StartedAt.Valid {
			clock = clock.dispatchedAt(a.StartedAt.Time)
		}
	}
	return clock
}

func (g DispatchGate) runClock(ctx context.Context, run gen.Run, policy []byte, attempts []gen.RunAttempt) runClock {
	clock := clockFor(run, policy, attempts)
	if clock.waiting() && !clock.createdAt.IsZero() {
		clock.held = g.heldWithin(ctx, clock.createdAt, g.now())
	}
	return clock
}

func (c runClock) dispatchedAt(at time.Time) runClock {
	if c.dispatched.IsZero() || at.Before(c.dispatched) {
		c.dispatched = at
	}
	return c
}

func (c runClock) waiting() bool { return c.dispatched.IsZero() }

func (c runClock) deadline() time.Time {
	switch {
	case !c.waiting():
		return c.dispatched.Add(c.wallClock)
	case c.createdAt.IsZero():
		return time.Time{}
	default:
		return c.createdAt.Add(SlotWaitLimit + c.held)
	}
}

func (c runClock) expired(now time.Time) bool {
	deadline := c.deadline()
	return !deadline.IsZero() && now.After(deadline)
}

func (c runClock) timeoutReason() statusReason {
	deadline := c.deadline().UTC().Format(time.RFC3339)
	if c.waiting() {
		return statusReason(fmt.Sprintf("排隊等空的沙箱超過時間上限 %d 分鐘;期限是 %s", int(SlotWaitLimit.Minutes()), deadline))
	}
	return statusReason(fmt.Sprintf("超過硬性時間上限;期限是 %s", deadline))
}

func (d *driver) expired() bool { return d.clock.expired(d.svc.now()) }

func (d *driver) providerSilentFor(since time.Time) time.Duration { return d.svc.now().Sub(since) }

func (d *driver) timeoutReason() statusReason { return d.clock.timeoutReason() }

func (d *driver) waitForSlot() error {
	slog.Info("every sandbox provider that can run this is full; the run keeps its place in the queue",
		"run_id", pgconv.UUIDString(d.cur.ID), "status", d.cur.Status)
	return tryAgainIn(d.svc.slotWaitInterval())
}

func (d *driver) waitForSandbox(err error) error {
	slog.Warn("no sandbox provider is available right now; the run keeps its place in the queue "+
		"instead of failing, because waiting can fix this",
		"run_id", pgconv.UUIDString(d.cur.ID), "status", d.cur.Status, "error", err)
	return tryAgainIn(d.svc.slotWaitInterval())
}

func (d *driver) waitForSpend(err error) error {
	slog.Warn("the earlier attempts' model spend cannot be read yet; the run waits instead of failing or running past its budget",
		"run_id", pgconv.UUIDString(d.cur.ID), "error", err)
	return tryAgainIn(d.svc.slotWaitInterval())
}

func (d *driver) waitForTurn() error {
	slog.Info("a run that waited longer, or whose workspace holds fewer sandboxes, takes the free slot first",
		"run_id", pgconv.UUIDString(d.cur.ID))
	return tryAgainIn(d.svc.slotWaitInterval())
}

const tokenCeilingRoundsHint = "。此上限可跑的輪數取決於每輪的工具呼叫次數:純對話約 15 輪,每輪 1 次工具呼叫約 7.7 輪,每輪 2 次約 5 輪"

func (d *driver) tokenCeilingBreach(ctx context.Context, attempts []gen.RunAttempt) statusReason {
	limits := runLimits(d.policy).TokenBudget
	if d.svc.Gateway == nil || (limits.MaxInputTokens <= 0 && limits.MaxOutputTokens <= 0) {
		return ""
	}
	used, err := d.svc.usageOf(ctx, attempts)
	if err != nil {

		metrics.RunTokenUsageUnreadable.Inc()
		slog.Warn("could not read this run's token usage; the token ceiling is not being enforced for it",
			"run_id", pgconv.UUIDString(d.cur.ID), "error", err)
		return ""
	}
	if used.Incomplete {
		metrics.RunTokenUsageUnreadable.Inc()
		slog.Warn("this run's token usage runs past what is read; the ceiling is checked against the calls read",
			"run_id", pgconv.UUIDString(d.cur.ID))
	}
	switch {
	case limits.MaxInputTokens > 0 && used.InputTokens > limits.MaxInputTokens:
		metrics.RunTokenCeilingBreached.Inc()
		return statusReason(fmt.Sprintf("這次試跑用掉的輸入 token 超過上限:已用 %d,上限 %d%s",
			used.InputTokens, limits.MaxInputTokens, tokenCeilingRoundsHint))
	case limits.MaxOutputTokens > 0 && used.OutputTokens > limits.MaxOutputTokens:
		metrics.RunTokenCeilingBreached.Inc()
		return statusReason(fmt.Sprintf("這次試跑產出的 token 超過上限:已用 %d,上限 %d%s",
			used.OutputTokens, limits.MaxOutputTokens, tokenCeilingRoundsHint))
	}
	return ""
}

func runLimits(policyJSON []byte) ResourceLimits {
	var policy policySnapshot
	if err := json.Unmarshal(policyJSON, &policy); err != nil {
		return DefaultResourceLimits()
	}
	return policy.ResourceLimits
}

func orDefault[T ~string](v, fallback T) T {
	if v == "" {
		return fallback
	}
	return v
}

// Cutting by byte count can split a multi-byte rune; ToValidUTF8 drops the
// broken tail instead of writing invalid UTF-8 to a text column.
func truncate[T ~string](s T) T {
	if cut, truncated := textx.CutBytes(string(s), reasonLimit); truncated {
		return T(cut + "...")
	}
	return s
}

const RunArtifactRetention = runArtifactRetention
