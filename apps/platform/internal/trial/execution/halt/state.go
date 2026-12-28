package halt

import (
	"slices"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
)

const Pool = ""

type Halt struct {
	ID          pgtype.UUID
	Provider    string
	Source      Source
	Reason      string
	DeclaredAt  *time.Time
	ClearRounds int32
}

type State struct {
	rows []gen.DispatchHalt
}

func StateOf(rows ...gen.DispatchHalt) State {
	return State{rows: rows}
}

func failedClosed() State {
	return StateOf(gen.DispatchHalt{Provider: Pool, Source: string(Incident), Reason: "halt state unreadable"})
}

func (h State) stops(target string) bool {
	return slices.ContainsFunc(h.rows, func(row gen.DispatchHalt) bool { return row.Provider == target })
}

func (h State) incidentOn(target string) bool {
	return slices.ContainsFunc(h.rows, func(row gen.DispatchHalt) bool {
		return row.Provider == target && Source(row.Source) == Incident
	})
}

func (h State) Halts() []Halt {
	halts := make([]Halt, 0, len(h.rows))
	for _, row := range h.rows {
		halts = append(halts, haltOf(row))
	}
	return halts
}

func (h State) IncidentHeld(provider string) bool {
	return h.incidentOn(Pool) || h.incidentOn(provider)
}

func (h State) DispatchPaused(providers []string) bool {
	if h.stops(Pool) {
		return true
	}
	if len(providers) == 0 {
		return false
	}
	for _, provider := range providers {
		if !h.stops(provider) {
			return false
		}
	}
	return true
}

func (h State) IncidentPaused(providers []string) bool {
	if h.IncidentHeld(Pool) {
		return true
	}
	if len(providers) == 0 {
		return false
	}
	for _, provider := range providers {
		if !h.IncidentHeld(provider) {
			return false
		}
	}
	return true
}

func Target(provider string) string {
	if provider == Pool {
		return "pool"
	}
	return provider
}

func haltOf(row gen.DispatchHalt) Halt {
	var declaredAt *time.Time
	if row.DeclaredAt.Valid {
		at := row.DeclaredAt.Time
		declaredAt = &at
	}
	return Halt{
		ID:          row.ID,
		Provider:    row.Provider,
		Source:      Source(row.Source),
		Reason:      row.Reason,
		DeclaredAt:  declaredAt,
		ClearRounds: row.ClearRounds,
	}
}
