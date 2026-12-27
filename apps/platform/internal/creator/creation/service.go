package creation

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/creation/webfetch"
	identity "github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/textx"
	limits "github.com/ArthurC02/skillhub/apps/platform/internal/shared/contractlimits/gen"
)

var (
	ErrNotFound       = errors.New("creation: session unavailable")
	ErrConflict       = errors.New("creation: stale revision")
	ErrReplayMismatch = errors.New("creation: command reused")
	ErrInvalidCommand = errors.New("creation: invalid command")
	ErrUnknownOutcome = fmt.Errorf("%w: outcome this build has no branch for", ErrInvalidCommand)
	ErrLimit          = errors.New("creation: limit reached")
	ErrUnavailable    = errors.New("creation: capability unavailable")

	ErrDeadline = errors.New("creation: session deadline passed")

	ErrBudgetOutOfBand = errors.New("creation: budget outside the permitted band")

	ErrCreditThreshold = errors.New("creation: credit balance below the started threshold")

	ErrCreditFloor = errors.New("creation: credit balance at the debt floor")

	ErrModelCallsHalted = errors.New("creation: model calls are halted by a P1 incident")

	ErrModelBudgetExhausted = errors.New("creation: the platform's model budget is spent")

	ErrIllegalTransition = errors.New("creation: the session cannot move that way")
)

const (
	sessionPageSize        = 50 // one-number: creationSessionList
	versionSessionPageSize = 10

	stalledSessionBatch = 100
)

const (
	MaxReferences = limits.CreationActionReferenceSkillIdsMaxItems

	MaxMessages = 98

	MaxTextRunes = 20000 // one-number: creationMaxTextRunes

	MaxDiagramBytes = 4_000_000 // one-number: creationMaxDiagramBytes

	MaxAcceptanceCriteria = 12 // one-number: creationMaxAcceptanceCriteria

	MaxSampleInputRunes = 4000 // one-number: creationMaxSampleInputRunes

	MaxChallengeCases     = 3  // one-number: creationMaxChallengeCases
	MaxChallengeCriteria  = 4  // one-number: creationMaxChallengeCriteria
	MaxChallengeNameRunes = 60 // one-number: creationMaxChallengeNameRunes

	MaxNudges = 2

	MaxBlockedRepeats = 2

	MaxSearchRounds   = 2
	MaxCriterionRunes = 500 // one-number: creationMaxCriterionRunes
)

type Limits struct {
	MaxCostUSD      float64       `json:"max_cost_usd"`
	MaxCallCostUSD  float64       `json:"max_call_cost_usd"`
	MaxSteps        int           `json:"max_steps"`
	MaxToolCalls    int           `json:"max_tool_calls"`
	CallTimeout     time.Duration `json:"call_timeout"`
	SessionTimeout  time.Duration `json:"session_timeout"`
	Retention       time.Duration `json:"retention"`
	MaxOutputTokens int           `json:"max_output_tokens"`
}

func (l Limits) Valid() bool {
	return finite(l.MaxCostUSD) && finite(l.MaxCallCostUSD) && l.MaxCostUSD > 0 && l.MaxCallCostUSD > 0 && l.MaxCallCostUSD <= l.MaxCostUSD && l.MaxSteps > 0 && l.MaxToolCalls > 0 && l.CallTimeout >= time.Second && l.CallTimeout <= MaxCallTimeout && l.SessionTimeout >= l.CallTimeout && l.Retention >= l.SessionTimeout+l.activeStep()+attemptWrapUp && l.MaxOutputTokens > 0 && l.MaxOutputTokens <= MaxOutputTokens
}
func (l Limits) activeStep() time.Duration { return l.CallTimeout + activeStepSlack }

const MaxCallTimeout = 120 * time.Second // one-number: creationMaxCallSeconds

const MaxOutputTokens = 16000 // one-number: creationMaxOutputTokens

const LongestStep = MaxCallTimeout + activeStepSlack + attemptWrapUp

func finite(v float64) bool { return !math.IsNaN(v) && !math.IsInf(v, 0) }
func LimitsFromJSON(raw string) (Limits, error) {
	var v struct {
		MaxCostUSD      float64 `json:"max_cost_usd"`
		MaxCallCostUSD  float64 `json:"max_call_cost_usd"`
		MaxSteps        int     `json:"max_steps"`
		MaxToolCalls    int     `json:"max_tool_calls"`
		CallTimeout     int64   `json:"call_timeout_seconds"`
		SessionTimeout  int64   `json:"session_timeout_seconds"`
		Retention       int64   `json:"retention_seconds"`
		MaxOutputTokens int     `json:"max_output_tokens"`
	}
	if err := json.Unmarshal([]byte(raw), &v); err != nil {
		return Limits{}, ErrUnavailable
	}
	for _, n := range []int64{v.CallTimeout, v.SessionTimeout, v.Retention} {
		if n <= 0 || n > math.MaxInt64/int64(time.Second) {
			return Limits{}, ErrUnavailable
		}
	}
	l := Limits{v.MaxCostUSD, v.MaxCallCostUSD, v.MaxSteps, v.MaxToolCalls, time.Duration(v.CallTimeout) * time.Second, time.Duration(v.SessionTimeout) * time.Second, time.Duration(v.Retention) * time.Second, v.MaxOutputTokens}
	if !l.Valid() {
		return Limits{}, ErrUnavailable
	}
	return l, nil
}

type Reference struct {
	SkillID       string `json:"skill_id"`
	VersionID     string `json:"version_id"`
	Name          string `json:"name"`
	Confirmed     bool   `json:"confirmed"`
	Available     bool   `json:"available"`
	Description   string `json:"description,omitempty"`
	Compatibility string `json:"compatibility,omitempty"`
	AllowedTools  string `json:"allowed_tools,omitempty"`

	Tier       string `json:"tier,omitempty"`
	ScanStatus string `json:"scan_status,omitempty"`
	Warnings   *int   `json:"warnings,omitempty"`
}
type Draft struct {
	Revision    int64          `json:"revision"`
	ContentHash string         `json:"content_hash"`
	Skill       GeneratedSkill `json:"skill"`
	Validation  string         `json:"validation"`
	Blocked     bool           `json:"blocked"`
}

type ModelChange struct {
	Brief              string   `json:"brief,omitempty"`
	AcceptanceCriteria []string `json:"acceptance_criteria,omitempty"`
	SampleInput        string   `json:"sample_input,omitempty"`
}
type Candidate struct {
	SkillID   string `json:"skill_id"`
	VersionID string `json:"version_id"`
	RunID     string `json:"run_id,omitempty"`

	TestCaseID string `json:"test_case_id,omitempty"`

	ChallengeTestCaseIDs []string `json:"challenge_test_case_ids,omitempty"`
}

type Attachment struct {
	MessageIndex int    `json:"message_index"`
	MediaType    string `json:"media_type"`
	Bytes        int    `json:"bytes"`
	SHA256       string `json:"sha256"`
}

type PendingAction string

const (
	NothingPending                  PendingAction = ""
	PendingBriefConfirmation        PendingAction = "confirm_brief"
	PendingDiagramDescription       PendingAction = "confirm_diagram"
	PendingDiagramAnswers           PendingAction = "answer_diagram_uncertainties"
	PendingDiagramInterpretation    PendingAction = "confirm_diagram_interpretation"
	PendingReferenceChoice          PendingAction = "confirm_references"
	PendingDuplicateAcknowledgement PendingAction = "confirm_duplicate"
	PendingFetchPermission          PendingAction = "confirm_fetch"
)

func (p Snapshot) hasRoomFor(messages int) bool { return len(p.Messages)+messages <= MaxMessages }

func (p *Snapshot) appendMessage(role, content string) {
	now := time.Now().UTC()
	p.Messages = append(p.Messages, Message{Role: role, Content: content, CreatedAt: &now})
}

type Fetch = webfetch.Record

type Snapshot struct {
	Messages []Message `json:"messages"`
	Brief    string    `json:"brief"`

	AcceptanceCriteria []string `json:"acceptance_criteria"`

	SampleInput                 string                 `json:"sample_input"`
	ChallengeCases              []ChallengeCase        `json:"challenge_cases,omitempty"`
	BriefConfirmed              bool                   `json:"brief_confirmed"`
	DiagramUnderstanding        string                 `json:"diagram_understanding"`
	DiagramDescription          string                 `json:"diagram_description,omitempty"`
	DiagramDescriptionConfirmed bool                   `json:"diagram_description_confirmed,omitempty"`
	DiagramInterpretation       *DiagramInterpretation `json:"diagram_interpretation,omitempty"`
	DiagramConfirmed            bool                   `json:"diagram_confirmed"`
	References                  []Reference            `json:"references"`
	PendingAction               PendingAction          `json:"pending_action"`
	BudgetUSD                   float64                `json:"budget_usd"`
	ReservedUSD                 float64                `json:"reserved_usd"`
	SpentUSD                    *float64               `json:"spent_usd,omitempty"`
	UsageUnknown                bool                   `json:"usage_unknown"`
	Steps                       int                    `json:"steps"`
	ToolCalls                   int                    `json:"tool_calls"`

	DraftRetries int `json:"draft_retries,omitempty"`

	RunUnmet bool `json:"run_unmet,omitempty"`

	EvaluationText string `json:"evaluation_text,omitempty"`

	Nudges int `json:"nudges,omitempty"`

	BlockedRepeats int `json:"blocked_repeats,omitempty"`

	SearchRounds int `json:"search_rounds,omitempty"`

	PendingFetchURL  string  `json:"pending_fetch_url,omitempty"`
	ApprovedFetchURL string  `json:"approved_fetch_url,omitempty"`
	Fetches          []Fetch `json:"fetches,omitempty"`

	CatalogChecked bool `json:"catalog_checked,omitempty"`

	Duplicates            []Reference `json:"duplicates,omitempty"`
	PendingMaterialize    string      `json:"pending_materialize,omitempty"`
	DuplicateAcknowledged bool        `json:"duplicate_acknowledged,omitempty"`

	Adopted       bool       `json:"adopted,omitempty"`
	Draft         *Draft     `json:"draft,omitempty"`
	PreviousDraft *Draft     `json:"previous_draft,omitempty"`
	Candidate     *Candidate `json:"candidate,omitempty"`

	DiagramFingerprint string `json:"diagram_fingerprint,omitempty"`
	DiagramMediaType   string `json:"diagram_media_type,omitempty"`
	DiagramBytes       int    `json:"diagram_bytes,omitempty"`

	Attachments   []Attachment `json:"attachments,omitempty"`
	Model         string       `json:"model,omitempty"`
	PromptVersion string       `json:"prompt_version,omitempty"`

	ModelChanged *ModelChange `json:"model_changed,omitempty"`
}
type envelope struct {
	Snapshot          Snapshot    `json:"snapshot"`
	Limits            Limits      `json:"limits"`
	StartHash         string      `json:"start_hash"`
	Deadline          time.Time   `json:"deadline"`
	ActiveReceipt     pgtype.UUID `json:"active_receipt"`
	ActiveDeadline    time.Time   `json:"active_deadline"`
	ExistingSkillID   string      `json:"existing_skill_id,omitempty"`
	PreviousDraft     *Draft      `json:"previous_draft,omitempty"`
	BriefRetries      int         `json:"brief_retries,omitempty"`
	SourceCheckedHash string      `json:"source_checked_hash,omitempty"`
	sourceMessages    []Message
	traceModel        *TraceModelCall
}
type View struct {
	ID        string    `json:"id"`
	Revision  int64     `json:"revision"`
	State     string    `json:"state"`
	Snapshot  Snapshot  `json:"snapshot"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
	ExpiresAt time.Time `json:"expires_at"`

	Deadline time.Time `json:"deadline"`
}
type Provenance struct {
	Brief, Model, PromptVersion, ExistingSkillID string
	Inputs                                       []byte
}
type SessionChanges interface {
	Subscribe(workspace, session pgtype.UUID) (<-chan struct{}, func(), error)
}

type Service struct {
	Pool                 *pgxpool.Pool
	Limits               Limits
	Streams              SessionChanges
	LLM                  StepModel
	Insert               func(context.Context, pgx.Tx, JobArgs) error
	ResolveReference     func(context.Context, identity.Workspace, string, string) (Reference, ReferenceSkill, error)
	ReadReferenceContent func(context.Context, identity.Workspace, string, string) (ReferenceSkill, error)
	SearchReferences     func(context.Context, identity.Workspace, string) ([]Reference, error)

	Fetch func(context.Context, string) (Fetch, string)

	SearchKnowledge func(context.Context, identity.Workspace, []string) ([]Reference, float64, error)

	CatalogCheck func(context.Context, identity.Workspace, string) ([]Reference, float64, error)

	DuplicateCheck func(context.Context, identity.Workspace, string) ([]Reference, float64, error)

	Adopt func(context.Context, pgx.Tx, identity.Workspace, string) (Candidate, error)

	Mask        func(string) string
	Drafts      DraftRules
	Materialize func(context.Context, identity.Workspace, GeneratedSkill, Provenance, func(context.Context, pgx.Tx, Candidate) error) error
	ReadRun     func(context.Context, identity.Workspace, string, Candidate) (string, error)

	CreateAcceptanceTestCase func(ctx context.Context, tx pgx.Tx, ws identity.Workspace, skillID, name, prompt string, criteria []string) (string, error)
	IssueKey                 func(context.Context, string, string, float64, time.Duration) (string, error)
	RevokeKey                func(context.Context, string) error

	HandOff func(context.Context, JobArgs, *Diagram) error

	Billing BillingHooks
}

type DraftRules struct {
	Validate        func(context.Context, GeneratedSkill) (string, string, bool, error)
	OfferedMCPTools func(context.Context) ([]MCPTool, error)
}

func digest(v any) string {
	b, _ := json.Marshal(v)
	return textx.SHA256Hex(b)
}
func ParseID(v string) (pgtype.UUID, error) {
	var id pgtype.UUID
	err := id.Scan(v)
	if err != nil || !id.Valid {
		return id, ErrInvalidCommand
	}
	return id, nil
}
func decode(row gen.CreationSession) (envelope, error) {
	var e envelope
	err := json.Unmarshal(row.Snapshot, &e)
	e.Snapshot.Messages = withoutFetchedText(e.Snapshot.Messages)
	return e, err
}
func view(row gen.CreationSession) (View, error) {
	e, err := decode(row)
	return View{pgconv.UUIDString(row.ID), row.Revision, row.State, e.Snapshot, row.CreatedAt.Time, row.UpdatedAt.Time, row.ExpiresAt.Time, e.Deadline}, err
}
func expired(at pgtype.Timestamptz) bool { return !at.Time.After(time.Now()) }
func live(row gen.CreationSession) bool  { return !expired(row.ExpiresAt) }
func (s *Service) WatchChanges(ws identity.Workspace, session pgtype.UUID) (<-chan struct{}, func(), error) {
	return s.Streams.Subscribe(ws.ID, session)
}

func (s *Service) Get(ctx context.Context, ws identity.Workspace, id pgtype.UUID) (View, error) {
	row, err := gen.New(s.Pool).GetCreationSession(ctx, gen.GetCreationSessionParams{ID: id, WorkspaceID: ws.ID})
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !live(row)) {
		return View{}, ErrNotFound
	}
	if err != nil {
		return View{}, err
	}
	return view(row)
}
func (s *Service) List(ctx context.Context, ws identity.Workspace) ([]View, error) {
	rows, err := gen.New(s.Pool).ListCreationSessions(ctx, gen.ListCreationSessionsParams{WorkspaceID: ws.ID, PageSize: sessionPageSize})
	if err != nil {
		return nil, err
	}
	out := make([]View, 0, len(rows))
	for _, r := range rows {
		v, err := view(r)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, nil
}

func (s *Service) ListForVersion(ctx context.Context, ws identity.Workspace, versionID pgtype.UUID) ([]View, error) {
	rows, err := gen.New(s.Pool).ListCreationSessionsForVersion(ctx, gen.ListCreationSessionsForVersionParams{
		WorkspaceID: ws.ID,
		VersionID:   pgconv.UUIDString(versionID),
		PageSize:    versionSessionPageSize,
	})
	if err != nil {
		return nil, err
	}
	out := make([]View, 0, len(rows))
	for _, row := range rows {
		v, err := view(row)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, nil
}

type transition struct {
	to    State
	event string
}

func (s *Service) advance(ctx context.Context, tx pgx.Tx, row gen.CreationSession, t transition, e envelope) (gen.CreationSession, error) {
	state, event := t.to, t.event
	from := State(row.State)
	if !CanTransition(from, state) {
		return row, fmt.Errorf("%w: %s to %s", ErrIllegalTransition, from, state)
	}
	e.Snapshot.dropUnapprovedFetch()
	b, err := json.Marshal(e)
	if err != nil {
		return row, err
	}
	q := gen.New(tx)
	r, err := q.AdvanceCreationSession(ctx, gen.AdvanceCreationSessionParams{ID: row.ID, WorkspaceID: row.WorkspaceID, ExpectedRevision: row.Revision, State: string(state), Snapshot: b})
	if errors.Is(err, pgx.ErrNoRows) {
		return r, ErrConflict
	}
	if err != nil {
		return r, err
	}
	details, err := traceDetails(e)
	if err != nil {
		return r, err
	}
	err = q.AppendCreationEvent(ctx, gen.AppendCreationEventParams{SessionID: r.ID, WorkspaceID: r.WorkspaceID, Revision: r.Revision, EventType: event, State: string(state), TraceDetails: details})
	if err == nil && state.HasEnded() {
		s.summarizeSession(ctx, tx, r.ID)
	}
	return r, err
}

func (s *Service) summarizeSession(ctx context.Context, tx pgx.Tx, sessionID pgtype.UUID) {
	if err := s.Billing.SessionEnded(ctx, tx, sessionID); err != nil {
		slog.Warn("creation: session cost summary not written", "error", err)
	}
}

func PurgeWorkspace(ctx context.Context, tx pgx.Tx, ws pgtype.UUID) error {
	return gen.New(tx).PurgeCreationWorkspace(ctx, ws)
}

type StreamCursor int64

func (s *Service) Changed(ctx context.Context, ws identity.Workspace, id pgtype.UUID, at StreamCursor) (View, bool, error) {
	current, err := gen.New(s.Pool).GetCreationSessionLiveness(ctx, gen.GetCreationSessionLivenessParams{ID: id, WorkspaceID: ws.ID})
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && expired(current.ExpiresAt)) {
		return View{}, false, ErrNotFound
	}
	if err != nil {
		return View{}, false, err
	}
	if current.Revision <= int64(at) {
		return View{}, false, nil
	}
	v, err := s.Get(ctx, ws, id)
	return v, err == nil, err
}

func StreamDone(v View) bool {
	current := State(v.State)
	return current.HasEnded() || current == StateFailed || !v.Deadline.After(time.Now())
}
