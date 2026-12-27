package creation

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/creation/webfetch"
	identity "github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/metrics"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"log/slog"
	"math"
	"time"
)

type JobArgs struct {
	SessionID   pgtype.UUID `json:"session_id"`
	WorkspaceID pgtype.UUID `json:"workspace_id"`
	Revision    int64       `json:"expected_revision"`
	ReceiptID   pgtype.UUID `json:"receipt_id"`
}

func (s *Service) RecoverExpired(ctx context.Context) error {
	recoverErr := s.Recover(ctx)
	_, purgeErr := PurgeExpired(ctx, s.Pool, s.Limits.Retention)
	return errors.Join(recoverErr, purgeErr)
}

func limitSentence(p Snapshot, l Limits) string {
	if p.Steps >= l.MaxSteps {
		return "已達這次核准的步數上限，請開始新的創作。"
	}
	if !p.hasRoomFor(2) {
		return "這次創作的對話已達則數上限；請保存目前的草稿，或開始新的創作。"
	}
	return "已達這次核准的預算或步數上限；可以提高預算後繼續，或開始新的創作。"
}

type LimitReached struct{ Sentence string }

func (e LimitReached) Error() string        { return e.Sentence }
func (e LimitReached) Is(target error) bool { return target == ErrLimit }
func canSpend(p Snapshot, l Limits) bool {
	spent := 0.0
	if p.SpentUSD != nil {
		spent = *p.SpentUSD
	}
	return l.Valid() && p.Steps < l.MaxSteps && p.hasRoomFor(2) && spent+p.ReservedUSD+l.MaxCallCostUSD <= math.Min(p.BudgetUSD, l.MaxCostUSD)+1e-10
}

type toolAvailability struct {
	fetch      bool
	knowledge  bool
	searchLeft bool
}

func allowedTools(toolCalls, maxToolCalls int, available toolAvailability) []string {
	if toolCalls >= maxToolCalls {
		return []string{}
	}
	tools := []string{validateDraftTool}
	if available.searchLeft {
		tools = append(tools, "search_catalog")
		if available.knowledge {
			tools = append(tools, "search_knowledge")
		}
	}
	if available.fetch {
		tools = append(tools, fetchURLTool)
	}
	return tools
}

const callDeadlineMarginSeconds = 5

func callTimeoutSeconds(left time.Duration) (int, error) {
	remaining := int(math.Ceil(left.Seconds())) - callDeadlineMarginSeconds
	if remaining < 1 {
		return 0, ErrUnavailable
	}
	return remaining, nil
}
func settleCost(p *Snapshot, reserved float64, usage *ModelUsage) {
	cost, known := knownCost(usage)
	if !known {
		p.UsageUnknown = true
		return
	}
	p.ReservedUSD = math.Max(0, p.ReservedUSD-reserved)
	if p.SpentUSD == nil {
		v := 0.0
		p.SpentUSD = &v
	}
	*p.SpentUSD += cost
}

func knownCost(usage *ModelUsage) (float64, bool) {
	if usage == nil || usage.CostUSD == nil || !finite(*usage.CostUSD) || *usage.CostUSD < 0 {
		return 0, false
	}
	return *usage.CostUSD, true
}

func knownCostUSD(usage *ModelUsage) *float64 {
	cost, known := knownCost(usage)
	if !known {
		return nil
	}
	return &cost
}

type attempt struct {
	e        envelope
	revision int64
}

func (s *Service) Step(ctx context.Context, a JobArgs, diagram *Diagram) error {
	if s.LLM == nil || s.IssueKey == nil || s.RevokeKey == nil {
		return ErrUnavailable
	}
	fetched, err := s.fetchAhead(ctx, a)
	if err != nil {
		return err
	}
	started, err := s.startAttempt(ctx, a, diagram, fetched)
	if err != nil || started == nil {
		return err
	}
	e := started.e
	callDeadline := time.Now().Add(e.Limits.CallTimeout + 5*time.Second)
	callCtx, cancel := context.WithDeadline(ctx, callDeadline)
	defer cancel()
	watching := s.cancelWhenSessionMoves(callCtx, cancel, a)
	req := s.stepRequest(a, started.revision, e, diagram)
	req.Messages = fetchedMessages(req.Messages, fetched, s.masked)
	callStarted := time.Now()
	response, usage, callErr := s.callModel(callCtx, a, e, req, callDeadline)
	durationMS := time.Since(callStarted).Milliseconds()
	cancel()
	<-watching
	s.revokeAttemptKey(a.ReceiptID)
	call := stepCall{carriedDiagram: diagram != nil, reply: response, usage: usage, callErr: callErr, sourceMessages: req.Messages, durationMS: &durationMS}
	if callErr == nil {
		call.found = s.searchAhead(ctx, identity.Workspace{ID: a.WorkspaceID}, response)
	}
	return s.settle(a, call)
}

const (
	settleTimeout    = 20 * time.Second
	settleRetryDelay = time.Second
	keyRevokeTimeout = 20 * time.Second
	attemptWrapUp    = keyRevokeTimeout + searchAheadTimeout + settleTimeout
	activeStepSlack  = 10 * time.Second
)

func (s *Service) settle(a JobArgs, call stepCall) error {
	ctx, cancel := context.WithTimeout(context.Background(), s.Billing.settleDeadline())
	defer cancel()
	var lastErr error
	for {
		err := s.finish(ctx, a, call)
		if err == nil {
			return nil
		}
		if ctx.Err() != nil {
			return errors.Join(lastErr, err)
		}
		lastErr = err
		slog.Warn("creation: a finished model call could not be settled yet; trying again",
			"receipt_id", UUID(a.ReceiptID), "error", err)
		select {
		case <-ctx.Done():
			return err
		case <-time.After(settleRetryDelay):
		}
	}
}

func (s *Service) revokeAttemptKey(receipt pgtype.UUID) {
	ctx, cancel := context.WithTimeout(context.Background(), keyRevokeTimeout)
	defer cancel()
	if err := s.RevokeKey(ctx, UUID(receipt)); err != nil {
		metrics.GatewayRevokeFailed.Inc()
		slog.Warn("creation: the attempt's gateway key stays usable until it expires", "receipt_id", UUID(receipt), "error", err)
	}
}

type stepCall struct {
	durationMS     *int64
	carriedDiagram bool
	reply          *StepResult
	usage          *ModelUsage
	callErr        error
	found          *searchAnswer
	sourceMessages []Message
}

func (s *Service) startAttempt(ctx context.Context, a JobArgs, diagram *Diagram, fetched *fetchedPage) (*attempt, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := gen.New(tx)
	row, err := q.LockCreationSession(ctx, gen.LockCreationSessionParams{ID: a.SessionID, WorkspaceID: a.WorkspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	e, err := decode(row)
	if err != nil {
		return nil, err
	}
	if !sessionAwaitsAttempt(row, e, a) {
		return nil, staleAttempt(diagram)
	}
	r, err := q.GetCreationReceipt(ctx, gen.GetCreationReceiptParams{ID: a.ReceiptID, SessionID: a.SessionID, WorkspaceID: a.WorkspaceID})
	if err != nil {
		return nil, err
	}
	if !receiptAwaitsAttempt(r, a) {
		return nil, staleAttempt(diagram)
	}
	if diagram != nil && !diagramMatches(e.Snapshot, diagram) {
		return nil, ErrInvalidCommand
	}
	if !s.fetchedFor(e.Snapshot, fetched) {
		return nil, staleAttempt(diagram)
	}
	if refusal := refuseAttempt(e, diagram != nil); refusal != "" {
		return nil, s.failQueued(ctx, tx, row, refusal.withdrawn(e), a)
	}
	if _, err = q.ClaimCreationReceipt(ctx, gen.ClaimCreationReceiptParams{ID: a.ReceiptID, SessionID: a.SessionID, WorkspaceID: a.WorkspaceID}); err != nil {
		return nil, err
	}
	s.attachFetched(&e.Snapshot, fetched)
	e.Snapshot.Steps++
	e.Snapshot.ReservedUSD += e.Limits.MaxCallCostUSD
	e.ActiveDeadline = time.Now().Add(e.Limits.activeStep())
	if row, err = s.advance(ctx, tx, row, transition{StateWorking, "attempt_started"}, e); err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &attempt{e: e, revision: row.Revision}, nil
}

func sessionAwaitsAttempt(row gen.CreationSession, e envelope, a JobArgs) bool {
	return State(row.State) == StateQueued && e.ActiveReceipt == a.ReceiptID && live(row)
}

func receiptAwaitsAttempt(r gen.CreationReceipt, a JobArgs) bool {
	return r.Status == receiptQueued && r.ExpectedRevision == a.Revision
}

func staleAttempt(transientDiagram *Diagram) error {
	if transientDiagram != nil {
		return ErrConflict
	}
	return nil
}

type attemptRefusal string

const (
	refusedPastDeadline  attemptRefusal = "past_deadline"
	refusedOverLimit     attemptRefusal = "over_limit"
	refusedDiagramUnread attemptRefusal = "diagram_unread"
)

func refuseAttempt(e envelope, hasDiagram bool) attemptRefusal {
	switch {
	case !e.Deadline.After(time.Now()):
		return refusedPastDeadline
	case !canSpend(e.Snapshot, e.Limits):
		return refusedOverLimit
	case !hasDiagram && diagramUnread(e.Snapshot):
		return refusedDiagramUnread
	}
	return ""
}

func (r attemptRefusal) sentence(p Snapshot, l Limits) string {
	switch r {
	case refusedPastDeadline:
		return "創作已達這次核准的限制，請開始新的創作。"
	case refusedOverLimit:
		return limitSentence(p, l)
	case refusedDiagramUnread:
		return "流程圖需要重新上傳。"
	}
	return ""
}

func (r attemptRefusal) withdrawn(e envelope) envelope {
	e.ActiveReceipt = pgtype.UUID{}
	e.Snapshot.appendMessage("assistant", r.sentence(e.Snapshot, e.Limits))
	return e
}

func diagramUnread(p Snapshot) bool {
	return p.DiagramFingerprint != "" && !p.DiagramDescriptionConfirmed
}

func abandonedState(p Snapshot) State {
	if diagramUnread(p) {
		return StateNeedsReupload
	}
	return StateFailed
}

type fetchedPage struct {
	url    string
	record Fetch
	text   string
}

func (s *Service) fetchAhead(ctx context.Context, a JobArgs) (*fetchedPage, error) {
	if s.Fetch == nil {
		return nil, nil
	}
	row, err := gen.New(s.Pool).GetCreationSession(ctx, gen.GetCreationSessionParams{ID: a.SessionID, WorkspaceID: a.WorkspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	e, err := decode(row)
	if err != nil {
		return nil, err
	}
	approved := e.Snapshot.approvedFetch()
	if !sessionAwaitsAttempt(row, e, a) || approved == "" {
		return nil, nil
	}
	record, text := s.Fetch(ctx, approved)
	return &fetchedPage{url: approved, record: record, text: text}, nil
}

func (s *Service) fetchedFor(p Snapshot, fetched *fetchedPage) bool {
	if s.Fetch == nil {
		return true
	}
	if fetched == nil {
		return p.approvedFetch() == ""
	}
	return fetched.url == p.approvedFetch()
}

func (s *Service) attachFetched(p *Snapshot, fetched *fetchedPage) {
	if s.Fetch == nil || fetched == nil {
		return
	}
	p.PendingFetchURL, p.ApprovedFetchURL = "", ""
	p.Fetches = append(p.Fetches, fetched.record)
	p.appendMessage("tool", webfetch.Observation(fetched.record, ""))
}

func (s *Service) cancelWhenSessionMoves(ctx context.Context, cancel context.CancelFunc, a JobArgs) <-chan struct{} {
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		tick := time.NewTicker(250 * time.Millisecond)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
				current, err := gen.New(s.Pool).GetCreationSessionLiveness(ctx, gen.GetCreationSessionLivenessParams{ID: a.SessionID, WorkspaceID: a.WorkspaceID})
				if sessionMoved(current, err) {
					cancel()
					return
				}
			}
		}
	}()
	return stopped
}

func sessionMoved(current gen.GetCreationSessionLivenessRow, err error) bool {
	if err != nil {
		return errors.Is(err, pgx.ErrNoRows)
	}
	return State(current.State) != StateWorking || expired(current.ExpiresAt)
}

func (s *Service) stepRequest(a JobArgs, revision int64, e envelope, diagram *Diagram) StepRequest {
	p := e.Snapshot
	req := StepRequest{SessionID: UUID(a.SessionID), Revision: revision, Messages: p.Messages, Brief: p.Brief, AcceptanceCriteria: p.AcceptanceCriteria, SampleInput: p.SampleInput, ChallengeCases: p.ChallengeCases, BriefConfirmed: p.BriefConfirmed, DiagramUnderstanding: p.DiagramUnderstanding, DiagramDescription: p.DiagramDescription, DiagramDescriptionConfirmed: p.DiagramDescriptionConfirmed, DiagramInterpretation: p.DiagramInterpretation, DiagramConfirmed: p.DiagramConfirmed, Diagram: diagram, References: []ReferenceSkill{}, AllowedTools: offeredTools(s, e), MaxOutputTokens: e.Limits.MaxOutputTokens}
	req.Draft, req.DraftValidation = draftForModel(p.Draft, e.PreviousDraft)
	return req
}

func draftForModel(current, previous *Draft) (*GeneratedSkill, *DraftValidation) {
	if current == nil {
		if previous == nil {
			return nil, nil
		}
		return &previous.Skill, nil
	}
	return &current.Skill, &DraftValidation{ContentHash: current.ContentHash, Blocked: current.Blocked, Report: truncatedReport(current.Validation)}
}

func truncatedReport(report string) string {
	runes := []rune(report)
	marker := []rune("\n[findings truncated]")
	if len(runes) > MaxTextRunes {
		runes = append(runes[:MaxTextRunes-len(marker)], marker...)
	}
	return string(runes)
}

func (s *Service) callModel(ctx context.Context, a JobArgs, e envelope, req StepRequest, deadline time.Time) (*StepResult, *ModelUsage, error) {
	zero := 0.0
	knownZero := &ModelUsage{CostUSD: &zero}
	references, err := s.referencedContent(ctx, identity.Workspace{ID: a.WorkspaceID}, e.Snapshot.References)
	if err != nil {
		return nil, knownZero, err
	}
	req.References = append(req.References, references...)
	req.AvailableMCPTools = []MCPTool{}
	if s.ModelReads.MCPTools != nil {
		tools, err := s.ModelReads.MCPTools(ctx)
		if err != nil {
			return nil, knownZero, fmt.Errorf("creation: read MCP tools: %w", err)
		}
		for _, tool := range tools {
			req.AvailableMCPTools = append(req.AvailableMCPTools, MCPTool{
				Reference: tool.Reference, Purpose: s.masked(tool.Purpose), Parameters: s.masked(tool.Parameters),
			})
		}
	}
	if err = s.reserveCall(ctx, a.WorkspaceID, e.Limits.MaxCallCostUSD); err != nil {
		return nil, knownZero, err
	}
	if req.GatewayKey, err = s.IssueKey(ctx, UUID(a.SessionID), UUID(a.ReceiptID), e.Limits.MaxCallCostUSD, e.Limits.activeStep()); err != nil {
		return nil, knownZero, err
	}
	if req.TimeoutSeconds, err = callTimeoutSeconds(time.Until(deadline)); err != nil {
		return nil, knownZero, err
	}
	response, err := s.LLM.CreationStep(ctx, req)
	if response == nil {
		// A call that went out but brought back no response settles as
		// unknown cost, never as the known zero above.
		return nil, nil, err
	}
	return response, response.Usage, err
}

func (s *Service) referencedContent(ctx context.Context, ws identity.Workspace, refs []Reference) ([]ReferenceSkill, error) {
	var contents []ReferenceSkill
	for _, ref := range refs {
		if !ref.Confirmed || s.ModelReads.ReferenceContent == nil {
			return nil, ErrNotFound
		}
		content, err := s.ModelReads.ReferenceContent(ctx, ws, ref.SkillID, ref.VersionID)
		if err != nil {
			return nil, err
		}
		contents = append(contents, content)
	}
	return contents, nil
}

func (s *Service) reserveCall(ctx context.Context, workspaceID pgtype.UUID, maxCallCostUSD float64) error {
	if s.Billing.ModelCallsHalted != nil && s.Billing.ModelCallsHalted(ctx) {
		return ErrModelCallsHalted
	}
	ok, err := s.Billing.Reserve(ctx, workspaceID, maxCallCostUSD)
	if err != nil {
		return err
	}
	if !ok {
		return ErrCreditFloor
	}
	return nil
}

func stepFailureMessage(err, callErr error) string {
	switch {
	case errors.Is(err, ErrInvalidCommand):
		return "這一步未完成：模型的回覆不符合會話規則，已保留進度與實際可取得的費用。請檢查後再繼續。"
	case callErr != nil && !explainedOnItsOwn(callErr):
		return "這一步未完成：平台這一側沒能完成這次模型呼叫，不是你寫的內容的問題。已保留進度與實際可取得的費用。請檢查後再繼續。"
	}
	return "這一步未完成；已保留進度與實際可取得的費用。請檢查後再繼續。"
}

func explainedOnItsOwn(callErr error) bool {
	for _, own := range []error{ErrNotFound, ErrCreditFloor, ErrModelCallsHalted, ErrModelBudgetExhausted} {
		if errors.Is(callErr, own) {
			return true
		}
	}
	return false
}

func (s *Service) failQueued(ctx context.Context, tx pgx.Tx, row gen.CreationSession, e envelope, a JobArgs) error {
	if _, err := s.advance(ctx, tx, row, transition{abandonedState(e.Snapshot), "attempt_refused"}, e); err != nil {
		return err
	}
	_, err := gen.New(tx).FinishCreationReceipt(ctx, gen.FinishCreationReceiptParams{ID: a.ReceiptID, SessionID: a.SessionID, WorkspaceID: a.WorkspaceID, Status: receiptFailed, Result: []byte("{}"), Usage: []byte("{}")})
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}
func (s *Service) finish(ctx context.Context, a JobArgs, call stepCall) error {
	usage := call.usage
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := gen.New(tx)
	row, err := q.LockCreationSession(ctx, gen.LockCreationSessionParams{ID: a.SessionID, WorkspaceID: a.WorkspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	receipt, err := q.GetCreationReceipt(ctx, gen.GetCreationReceiptParams{ID: a.ReceiptID, SessionID: a.SessionID, WorkspaceID: a.WorkspaceID})
	if err != nil {
		return err
	}
	if !awaitsSettlement(receipt.Status) {
		return nil
	}
	e, err := decode(row)
	if err != nil {
		return err
	}
	if receipt.Status == receiptUnknown {
		return s.settleAbandonedAttempt(ctx, tx, a, row, usage)
	}
	settleCost(&e.Snapshot, e.Limits.MaxCallCostUSD, usage)
	if err = s.settleCredit(ctx, tx, a, e.Limits, usage); err != nil {
		return err
	}
	state, next := State(row.State), false
	if attemptStillCurrent(state, e, a, receipt) {
		e.ActiveReceipt = pgtype.UUID{}
		state, next = s.concludeAttempt(ctx, a, row, &e, call)
	}
	if next {
		if state, err = s.queueNextStep(ctx, tx, row, &e); err != nil {
			return err
		}
	}
	e.traceModel = traceModelCall(call)
	if _, err = s.advance(ctx, tx, row, transition{state, "attempt_settled"}, e); err != nil {
		return err
	}
	if err = finishAttemptReceipt(ctx, tx, a, usage); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func awaitsSettlement(receiptStatus string) bool {
	return receiptStatus == receiptRunning || receiptStatus == receiptUnknown
}

func attemptStillCurrent(state State, e envelope, a JobArgs, receipt gen.CreationReceipt) bool {
	return state == StateWorking && e.ActiveReceipt == a.ReceiptID && receipt.Status == receiptRunning
}

func (s *Service) settleAbandonedAttempt(ctx context.Context, tx pgx.Tx, a JobArgs, row gen.CreationSession, usage *ModelUsage) error {
	e, err := decode(row)
	if err != nil {
		return err
	}
	if err := finishAttemptReceipt(ctx, tx, a, usage); err != nil {
		return err
	}
	if err := s.settleCredit(ctx, tx, a, e.Limits, usage); err != nil {
		return err
	}
	if State(row.State).HasEnded() {
		s.summarizeSession(ctx, tx, a.SessionID)
	}
	return tx.Commit(ctx)
}

func finishAttemptReceipt(ctx context.Context, tx pgx.Tx, a JobArgs, usage *ModelUsage) error {
	u, _ := json.Marshal(usage)
	_, err := gen.New(tx).FinishCreationReceipt(ctx, gen.FinishCreationReceiptParams{ID: a.ReceiptID, SessionID: a.SessionID, WorkspaceID: a.WorkspaceID, Status: receiptFinished, Result: []byte("{}"), Usage: u})
	return err
}

func (s *Service) settleCredit(ctx context.Context, tx pgx.Tx, a JobArgs, l Limits, usage *ModelUsage) error {
	return s.Billing.Settle(ctx, tx, StepSettlement{
		WorkspaceID: a.WorkspaceID,
		SessionID:   a.SessionID,
		Revision:    a.Revision,
		CostUSD:     knownCostUSD(usage),
		ReservedUSD: l.MaxCallCostUSD,
	})
}

func (s *Service) concludeAttempt(ctx context.Context, a JobArgs, row gen.CreationSession, e *envelope, call stepCall) (State, bool) {
	state, next, err := s.attemptOutcome(ctx, row, e, call)
	if err == nil {
		return state, next
	}
	s.logStepFailure(a, errors.Join(call.callErr, err))
	return failedAttempt(&e.Snapshot, err, call), false
}

func (s *Service) attemptOutcome(ctx context.Context, row gen.CreationSession, e *envelope, call stepCall) (State, bool, error) {
	if call.callErr != nil || call.reply == nil || !live(row) || !e.Deadline.After(time.Now()) {
		return "", false, ErrUnavailable
	}
	if call.carriedDiagram && !validDiagramText(call.reply.DiagramDescription) {
		return "", false, rejectedReply("carries no valid description of the uploaded diagram")
	}
	e.sourceMessages = call.sourceMessages
	return s.proposal(ctx, row.Revision+1, e, call.reply, call.found)
}

func failedAttempt(p *Snapshot, err error, call stepCall) State {
	callErr := call.callErr
	state := StateFailed
	if call.carriedDiagram && p.DiagramUnderstanding == "" {
		state = StateNeedsReupload
	}
	p.PendingAction = NothingPending
	p.appendMessage("assistant", stepFailureMessage(err, callErr))
	if errors.Is(callErr, ErrNotFound) {
		p.Steps--
		state = StateWaitingConfirmation
		p.PendingAction = PendingReferenceChoice
		for i := range p.References {
			p.References[i].Available = false
			p.References[i].Confirmed = false
		}
		p.appendMessage("assistant", "參考內容目前不可用，請換選後再確認。")
	}
	if errors.Is(callErr, ErrCreditFloor) {
		p.Steps--
		state = StateWaitingInput
		p.PendingAction = NothingPending
		p.appendMessage("assistant", "帳戶餘額已達可容忍的欠款上限，請充值後再繼續這場創作。")
	}
	if errors.Is(callErr, ErrModelCallsHalted) {
		p.Steps--
		state = StateWaitingInput
		p.PendingAction = NothingPending
		p.appendMessage("assistant", "平台暫停中，這一步沒有呼叫模型、也沒有扣點。恢復後再送出一次就會接著做。")
	}
	if errors.Is(callErr, ErrModelBudgetExhausted) {
		p.Steps--
		state = StateWaitingInput
		p.PendingAction = NothingPending
		p.appendMessage("assistant", "平台的模型總額度暫時用完，這一步沒能完成，也不算進這場創作的步數；只會結算實際用到的費用。額度在台北時間每天上午 8 點恢復，之後再送出一次就會接著做。")
	}
	return state
}

func (s *Service) logStepFailure(a JobArgs, callErr error) {
	if callErr == nil {
		return
	}
	slog.Warn("creation: step failed", "session", UUID(a.SessionID), "revision", a.Revision, "error", s.masked(callErr.Error()))
}

func (s *Service) queueNextStep(ctx context.Context, tx pgx.Tx, row gen.CreationSession, e *envelope) (State, error) {
	if !canSpend(e.Snapshot, e.Limits) {
		e.Snapshot.appendMessage("assistant", limitSentence(e.Snapshot, e.Limits))
		return StateWaitingInput, nil
	}
	if err := s.enqueue(ctx, tx, row, e); err != nil {
		return "", err
	}
	return StateQueued, nil
}
