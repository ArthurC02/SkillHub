package creation

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"time"

	identity "github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
	limits "github.com/ArthurC02/skillhub/apps/platform/internal/shared/contractlimits/gen"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	tracePageSize     = limits.CreationTracePageEventsMaxItems
	traceDetailBytes  = 4096
	maxTraceCursor    = limits.GetCreationTraceAfterMaximum
	traceDetailFormat = 1
)

var ErrTraceUnavailable = errors.New("creation trace evidence could not be read")

type TraceModelCall struct {
	Outcome       string   `json:"outcome"`
	RequestedTool string   `json:"requested_tool"`
	DurationMS    *int64   `json:"duration_ms"`
	CostUSD       *float64 `json:"cost_usd"`
}

type TraceDetails struct {
	SchemaVersion int             `json:"schema_version"`
	Steps         int             `json:"steps"`
	ToolCalls     int             `json:"tool_calls"`
	KnownCostUSD  *float64        `json:"known_cost_usd"`
	UsageUnknown  bool            `json:"usage_unknown"`
	Model         *TraceModelCall `json:"model,omitempty"`
}

type TraceEvent struct {
	Revision   int64         `json:"revision"`
	EventType  string        `json:"event_type"`
	State      *string       `json:"state"`
	OccurredAt time.Time     `json:"occurred_at"`
	Details    *TraceDetails `json:"details,omitempty"`
}

type TracePage struct {
	SessionID       string       `json:"session_id"`
	Revision        int64        `json:"revision"`
	State           string       `json:"state"`
	Events          []TraceEvent `json:"events"`
	TotalEvents     int64        `json:"total_events"`
	DetailsMissing  int64        `json:"details_missing"`
	HistoryComplete bool         `json:"history_complete"`
	NextAfter       int64        `json:"next_after"`
	HasMore         bool         `json:"has_more"`
}

func traceDetails(e envelope) ([]byte, error) {
	detail := TraceDetails{
		SchemaVersion: traceDetailFormat, Steps: e.Snapshot.Steps, ToolCalls: e.Snapshot.ToolCalls,
		KnownCostUSD: e.Snapshot.SpentUSD, UsageUnknown: e.Snapshot.UsageUnknown, Model: e.traceModel,
	}
	data, err := json.Marshal(detail)
	if err != nil {
		return nil, err
	}
	if _, err := readTraceDetails(data); err != nil {
		return nil, err
	}
	return data, nil
}

func traceModelCall(call stepCall) *TraceModelCall {
	model := &TraceModelCall{Outcome: "failed", CostUSD: knownCostUSD(call.usage), DurationMS: call.durationMS}
	if call.callErr != nil || call.reply == nil {
		return model
	}
	model.Outcome = traceOutcome(call.reply.Outcome)
	if call.reply.ToolIntent != nil {
		model.RequestedTool = traceRequestedTool(call.reply.ToolIntent.Kind)
	}
	return model
}

func traceOutcome(outcome string) string {
	switch outcome {
	case outcomeClarification, outcomeConfirmBrief, outcomeConfirmDiagram, outcomeConfirmDiagramDescription,
		outcomeConfirmDiagramInterpretation, outcomeDraft, outcomeToolIntent, "failed", "unusable":
		return outcome
	default:
		return "unusable"
	}
}

func traceRequestedTool(tool string) string {
	switch tool {
	case "", searchCatalogTool, searchKnowledgeTool, fetchURLTool, validateDraftTool, "unsupported":
		return tool
	default:
		return "unsupported"
	}
}

func readTraceDetails(data []byte) (*TraceDetails, error) {
	if len(data) == 0 {
		return nil, nil
	}
	if len(data) > traceDetailBytes {
		return nil, ErrTraceUnavailable
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(data, &fields); err != nil || !hasTraceFields(fields, "known_cost_usd") || !hasTraceValues(fields, "schema_version", "steps", "tool_calls", "usage_unknown") {
		return nil, ErrTraceUnavailable
	}
	var detail TraceDetails
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&detail); err != nil {
		return nil, ErrTraceUnavailable
	}
	if err := decoder.Decode(new(any)); !errors.Is(err, io.EOF) {
		return nil, ErrTraceUnavailable
	}
	if detail.SchemaVersion != traceDetailFormat || detail.Steps < 0 || detail.ToolCalls < 0 || !validTraceCost(detail.KnownCostUSD) {
		return nil, ErrTraceUnavailable
	}
	if raw, ok := fields["model"]; ok && (detail.Model == nil || !validTraceModel(detail.Model, raw)) {
		return nil, ErrTraceUnavailable
	}
	return &detail, nil
}

func hasTraceFields(fields map[string]json.RawMessage, names ...string) bool {
	for _, name := range names {
		if _, ok := fields[name]; !ok {
			return false
		}
	}
	return true
}

func hasTraceValues(fields map[string]json.RawMessage, names ...string) bool {
	if !hasTraceFields(fields, names...) {
		return false
	}
	for _, name := range names {
		if bytes.Equal(bytes.TrimSpace(fields[name]), []byte("null")) {
			return false
		}
	}
	return true
}

func validTraceCost(cost *float64) bool { return cost == nil || (finite(*cost) && *cost >= 0) }

func validTraceModel(model *TraceModelCall, data []byte) bool {
	var fields map[string]json.RawMessage
	if json.Unmarshal(data, &fields) != nil || !hasTraceFields(fields, "duration_ms", "cost_usd") || !hasTraceValues(fields, "outcome", "requested_tool") {
		return false
	}
	return model.Outcome == traceOutcome(model.Outcome) && model.RequestedTool == traceRequestedTool(model.RequestedTool) &&
		validTraceCost(model.CostUSD) && (model.DurationMS == nil || *model.DurationMS >= 0)
}

func ReadTrace(ctx context.Context, pool *pgxpool.Pool, ws identity.Workspace, id pgtype.UUID, after int64) (TracePage, error) {
	if after < 0 || after > maxTraceCursor {
		return TracePage{}, ErrInvalidCommand
	}
	tx, err := pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return TracePage{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	page, err := tracePage(ctx, gen.New(tx), ws.ID, id, after)
	if err != nil {
		return TracePage{}, err
	}
	return page, tx.Commit(ctx)
}

func tracePage(ctx context.Context, q *gen.Queries, workspace, id pgtype.UUID, after int64) (TracePage, error) {
	session, err := q.GetCreationSessionLiveness(ctx, gen.GetCreationSessionLivenessParams{ID: id, WorkspaceID: workspace})
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && expired(session.ExpiresAt)) {
		return TracePage{}, ErrNotFound
	}
	if err != nil {
		return TracePage{}, err
	}
	coverage, err := q.CreationTraceCoverage(ctx, gen.CreationTraceCoverageParams{SessionID: id, WorkspaceID: workspace, ThroughRevision: session.Revision})
	if err != nil {
		return TracePage{}, err
	}
	rows, err := q.ListCreationTraceEvents(ctx, gen.ListCreationTraceEventsParams{SessionID: id, WorkspaceID: workspace, AfterRevision: after, ThroughRevision: session.Revision, PageSize: tracePageSize + 1})
	if err != nil {
		return TracePage{}, err
	}
	page := TracePage{
		SessionID: pgconv.UUIDString(id), Revision: session.Revision, State: session.State, Events: []TraceEvent{},
		TotalEvents: coverage.TotalEvents, DetailsMissing: coverage.DetailsMissing,
		HistoryComplete: coverage.TotalEvents == session.Revision && coverage.FirstRevision == 1 && coverage.LastRevision == session.Revision,
		NextAfter:       after, HasMore: len(rows) > tracePageSize,
	}
	for _, row := range rows[:min(len(rows), tracePageSize)] {
		detail, err := readTraceDetails(row.TraceDetails)
		if err != nil {
			return TracePage{}, fmt.Errorf("%w at revision %d", ErrTraceUnavailable, row.Revision)
		}
		page.Events = append(page.Events, TraceEvent{Revision: row.Revision, EventType: row.EventType, State: traceEventState(row.State), OccurredAt: row.CreatedAt.Time, Details: detail})
		page.NextAfter = row.Revision
	}
	return page, nil
}

func traceEventState(value *string) *string {
	if value == nil || !slices.Contains(AllStates(), State(*value)) {
		return nil
	}
	return value
}
