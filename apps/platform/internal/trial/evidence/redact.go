package trace

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/audit"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
)

const redactionPageSize = 200

var (
	ErrSecretTooShort = fmt.Errorf("a value under %d bytes would also match unrelated text", minKnownSecretBytes)
	errStillHeld      = errors.New("the value is still there after masking, as part of a field name")
)

type RedactedEvent struct {
	EventID     string    `json:"event_id"`
	RunID       string    `json:"run_id"`
	WorkspaceID string    `json:"workspace_id"`
	OccurredAt  time.Time `json:"occurred_at"`
	Fields      []string  `json:"masked_fields"`
}

func RedactLeakedSecret(ctx context.Context, pool *pgxpool.Pool, secret string) ([]RedactedEvent, error) {
	if len(secret) < minKnownSecretBytes {
		return nil, ErrSecretTooShort
	}
	needle, err := asStoredJSON(secret)
	if err != nil {
		return nil, err
	}
	var redacted []RedactedEvent
	for {
		page, err := redactPage(ctx, pool, &Masker{Known: []string{secret}}, needle)
		redacted = append(redacted, page...)
		if err != nil || len(page) < redactionPageSize {
			return redacted, err
		}
	}
}

func redactPage(ctx context.Context, pool *pgxpool.Pool, masker *Masker, needle string) ([]RedactedEvent, error) {
	var page []RedactedEvent
	err := pgx.BeginFunc(ctx, pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SET LOCAL skillhub.redact = 'on'"); err != nil {
			return err
		}
		rows, err := gen.New(tx).ListTraceEventsHolding(ctx, gen.ListTraceEventsHoldingParams{Needle: needle, PageSize: redactionPageSize})
		if err != nil {
			return err
		}
		for _, row := range rows {
			event, err := redactEvent(ctx, tx, masker, needle, row)
			if err != nil {
				return fmt.Errorf("redact trace event %s: %w", pgconv.UUIDString(row.EventID), err)
			}
			page = append(page, event)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return page, nil
}

func redactEvent(ctx context.Context, tx pgx.Tx, masker *Masker, needle string, row gen.ListTraceEventsHoldingRow) (RedactedEvent, error) {
	result, err := masker.Mask(row.Payload)
	if err != nil {
		return RedactedEvent{}, err
	}
	if bytes.Contains(result.Payload, []byte(needle)) {
		return RedactedEvent{}, errStillHeld
	}
	var fields []string
	if err := json.Unmarshal(row.MaskedFields, &fields); err != nil {
		return RedactedEvent{}, err
	}
	fields = append(fields, result.Fields...)
	slices.Sort(fields)
	fields = slices.Compact(fields)
	encoded, err := json.Marshal(fields)
	if err != nil {
		return RedactedEvent{}, err
	}
	if _, err := gen.New(tx).RedactTraceEvent(ctx, gen.RedactTraceEventParams{
		Payload: result.Payload, MaskedFields: encoded, EventID: row.EventID, OccurredAt: row.OccurredAt,
	}); err != nil {
		return RedactedEvent{}, err
	}
	event := RedactedEvent{
		EventID: pgconv.UUIDString(row.EventID), RunID: pgconv.UUIDString(row.RunID),
		WorkspaceID: pgconv.UUIDString(row.WorkspaceID), OccurredAt: row.OccurredAt.Time, Fields: fields,
	}
	return event, audit.Log(ctx, tx, audit.Event{
		Workspace: row.WorkspaceID, Action: audit.ActionTraceRedact, ResourceType: audit.ResourceRun, ResourceID: row.RunID,
		Metadata: map[string]any{"event_id": event.EventID, "occurred_at": event.OccurredAt, "masked_fields": fields},
	})
}

func asStoredJSON(secret string) (string, error) {
	var out bytes.Buffer
	enc := json.NewEncoder(&out)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(secret); err != nil {
		return "", err
	}
	quoted := bytes.TrimSpace(out.Bytes())
	return string(quoted[1 : len(quoted)-1]), nil
}
