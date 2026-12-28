package run

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/httpx"
	limits "github.com/ArthurC02/skillhub/apps/platform/internal/shared/contractlimits/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/execution/halt"
)

var ErrDispatchHalted = errors.New("the execution environment is temporarily unavailable")

const messageQueuedWhileDispatchPaused = "平台暫時停止開始新的試跑；恢復後這次試跑會自動開始，不必重新送出。"

func (s *Service) halts() halt.Ledger { return halt.Ledger{Pool: s.Pool} }

type DispatchGate struct {
	ledger    halt.Ledger
	providers func() []string
	now       func() time.Time
}

func (s *Service) DispatchGate() DispatchGate {
	return DispatchGate{ledger: s.halts(), providers: func() []string { return s.providers().Names() }, now: s.now}
}

func (g DispatchGate) requireDispatchable(ctx context.Context) error {
	state, err := g.ledger.Active(ctx)
	if err != nil {
		slog.Error("dispatch halt state unreadable; refusing run creation", "error", err)
		return ErrDispatchHalted
	}
	if state.IncidentPaused(g.providers()) {
		return ErrDispatchHalted
	}
	return nil
}

func (g DispatchGate) ModelCallsHalted(ctx context.Context) bool {
	return errors.Is(g.requireDispatchable(ctx), ErrDispatchHalted)
}

func (g DispatchGate) Paused(ctx context.Context) bool {
	return g.ledger.FailClosed(ctx).DispatchPaused(g.providers())
}

func (g DispatchGate) ExplainQueued(ctx context.Context, status, reason string) string {
	if status != string(gen.RunStatusQueued) || reason != "" || !g.Paused(ctx) {
		return reason
	}
	return messageQueuedWhileDispatchPaused
}

func (g DispatchGate) heldWithin(ctx context.Context, from, to time.Time) time.Duration {
	held, err := g.ledger.PausedWithin(ctx, g.providers(), from, to)
	if err != nil {
		slog.Error("dispatch halt history unreadable; the queued run keeps waiting", "error", err)
		return to.Sub(from)
	}
	return held
}

func (s *Service) detector() halt.Detector {
	registry := s.providers()
	nodes := make([]halt.Node, len(registry.Providers))
	for i, provider := range registry.Providers {
		nodes[i] = halt.Node{Name: provider.Name(), Read: func(ctx context.Context) (halt.NodeReading, error) {
			capability, err := registry.Capability(ctx, provider)
			if err != nil {
				return halt.NodeReading{}, err
			}
			_, breach := capability.P02Breach()
			return halt.NodeReading{Slots: capability.Availability.ConcurrentRunSlots, P02Breach: breach}, nil
		}}
	}
	d := halt.Detector{
		Ledger: s.halts(), Nodes: nodes,
		PersistentAfterRounds: OrphanPersistsAfterRounds, MinRoundGap: minRoundGap,
		MaskerCanary: s.MaskerCanary, LastOrphanScan: s.LastOrphanScan, Now: s.now,
	}
	if s.Trace != nil {
		d.MaskingActivity = s.Trace.MaskingActivity
	}
	return d
}

func (s *Service) EvaluateOrphanThresholds(ctx context.Context) {
	s.detector().EvaluateOrphanThresholds(ctx)
}

const maxHaltNoteChars = limits.DeclareDispatchHaltBodyNoteMaxLength

type haltRequest struct {
	Provider string `json:"provider"`
	Note     string `json:"note"`
}

type dispatchHaltResponse struct {
	Target            string `json:"target"`
	Source            string `json:"source"`
	Reason            string `json:"reason"`
	DeclaredAt        string `json:"declared_at"`
	ClearRounds       int32  `json:"clear_rounds"`
	AutomaticRecovery bool   `json:"automatic_recovery"`
}

type dispatchHaltsResponse struct {
	Dispatching bool                   `json:"dispatching"`
	Halts       []dispatchHaltResponse `json:"halts"`
}

type declaredHaltResponse struct {
	Target     string `json:"target"`
	Source     string `json:"source"`
	Reason     string `json:"reason"`
	DeclaredAt string `json:"declared_at"`
	Note       string `json:"note"`
}

func (h *Handler) Halts(w http.ResponseWriter, r *http.Request) {
	if _, ok := identity.SessionActor(w, r); !ok {
		return
	}
	state, err := h.Svc.halts().Active(r.Context())
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "dispatch halt lookup failed")
		return
	}
	active := state.Halts()
	halts := make([]dispatchHaltResponse, 0, len(active))
	for _, held := range active {
		halts = append(halts, dispatchHaltResponse{
			Target: halt.Target(held.Provider), Source: string(held.Source), Reason: held.Reason,
			DeclaredAt: formatSecond(held.DeclaredAt), ClearRounds: held.ClearRounds,
			AutomaticRecovery: held.Source.RecoversAutomatically(),
		})
	}
	httpx.WriteJSON(w, http.StatusOK, dispatchHaltsResponse{
		Dispatching: len(active) == 0 || !state.DispatchPaused(h.Svc.providers().Names()), Halts: halts,
	})
}

func (h *Handler) DeclareHalt(w http.ResponseWriter, r *http.Request) {
	body, ok := h.decodeHaltRequest(w, r)
	if !ok {
		return
	}
	user, ok := identity.SessionActor(w, r)
	if !ok {
		return
	}
	declared, err := h.Svc.halts().Declare(r.Context(), body.Provider, halt.Incident, body.Note, user.ID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "dispatch halt failed")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, declaredHaltResponse{
		Target: halt.Target(declared.Provider), Source: string(declared.Source), Reason: declared.Reason,
		DeclaredAt: formatTime(declared.DeclaredAt), Note: "new runs are refused and nothing is dispatched to this target; " +
			"cleanup and orphan teardown stand down so the scene is preserved. " +
			"This halt is never lifted automatically.",
	})
}

func (h *Handler) LiftHalt(w http.ResponseWriter, r *http.Request) {
	body, ok := h.decodeHaltRequest(w, r)
	if !ok {
		return
	}
	user, ok := identity.SessionActor(w, r)
	if !ok {
		return
	}
	if _, _, err := h.Svc.halts().Lift(r.Context(), body.Provider, body.Note, user.ID, halt.HaltSources()); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "dispatch resume failed")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) decodeHaltRequest(w http.ResponseWriter, r *http.Request) (haltRequest, bool) {
	body, ok := decodeNotedRequest(w, r)
	if !ok {
		return haltRequest{}, false
	}
	body.Provider = strings.TrimSpace(body.Provider)
	if body.Provider != halt.Pool && h.Svc.providers().Lookup(body.Provider) == nil {
		httpx.WriteError(w, http.StatusBadRequest, "找不到這個節點；要暫停整個池，節點名稱留空")
		return haltRequest{}, false
	}
	return body, true
}

func decodeNotedRequest(w http.ResponseWriter, r *http.Request) (haltRequest, bool) {
	var body haltRequest
	if !httpx.DecodeJSON(w, r, maxRequestBodyBytes, &body, "body must be JSON with a note") {
		return haltRequest{}, false
	}
	body.Note = strings.TrimSpace(body.Note)
	if body.Note == "" {
		httpx.WriteError(w, http.StatusBadRequest,
			"note is required: halting or resuming the fleet is an operator action nobody can explain later otherwise")
		return haltRequest{}, false
	}
	if utf8.RuneCountInString(body.Note) > maxHaltNoteChars {
		httpx.WriteError(w, http.StatusBadRequest, "note is too long")
		return haltRequest{}, false
	}
	return body, true
}

func (s *Service) DetectReconcilerStall(ctx context.Context) { s.detector().DetectReconcilerStall(ctx) }

func (s *Service) WatchReconciler(ctx context.Context) {
	ticker := time.NewTicker(OrphanScanInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.DetectReconcilerStall(ctx)
		}
	}
}

func formatSecond(t *time.Time) string {
	if t == nil {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

const nodeInventoryWait = 5 * time.Second

type maintenanceInForce struct {
	Reason string `json:"reason"`
	Since  string `json:"since"`
}

type providerMaintenance struct {
	Provider        string              `json:"provider"`
	Configured      bool                `json:"configured"`
	Maintenance     *maintenanceInForce `json:"maintenance,omitempty"`
	OpenAttempts    *int                `json:"open_attempts,omitempty"`
	UncleanedRuns   *int                `json:"uncleaned_runs,omitempty"`
	ResourcesOnNode *int                `json:"resources_on_node,omitempty"`
	Retirable       bool                `json:"retirable"`
	Blockers        []string            `json:"blockers"`
}

type providerMaintenanceList struct {
	Providers []providerMaintenance `json:"providers"`
}

type nodeWork struct {
	configured      bool
	openAttempts    *int
	uncleanedRuns   *int
	resourcesOnNode *int
}

func maintenancesIn(state halt.State) []halt.Halt {
	return slices.DeleteFunc(state.Halts(), func(held halt.Halt) bool { return held.Source != halt.Maintenance })
}

func maintenanceNames(configured []string, state halt.State) []string {
	names := slices.Clone(configured)
	for _, held := range maintenancesIn(state) {
		if !slices.Contains(names, held.Provider) {
			names = append(names, held.Provider)
		}
	}
	return names
}

func maintenanceOf(provider string, state halt.State, work nodeWork) providerMaintenance {
	view := providerMaintenance{
		Provider: provider, Configured: work.configured, Blockers: []string{},
		OpenAttempts: work.openAttempts, UncleanedRuns: work.uncleanedRuns, ResourcesOnNode: work.resourcesOnNode,
	}
	for _, held := range maintenancesIn(state) {
		if held.Provider == provider {
			view.Maintenance = &maintenanceInForce{Reason: held.Reason, Since: formatSecond(held.DeclaredAt)}
		}
	}
	above := func(count *int) bool { return count != nil && *count > 0 }
	for _, check := range []struct {
		blocker string
		applies bool
	}{
		{"not_in_maintenance", view.Maintenance == nil},
		{"incident_held", state.IncidentHeld(provider)},
		{"open_attempts", above(view.OpenAttempts)},
		{"uncleaned_runs", above(view.UncleanedRuns)},
		{"resources_on_node", above(view.ResourcesOnNode)},
		{"unreadable", view.OpenAttempts == nil || view.UncleanedRuns == nil || view.ResourcesOnNode == nil},
	} {
		if check.applies {
			view.Blockers = append(view.Blockers, check.blocker)
		}
	}
	view.Retirable = len(view.Blockers) == 0
	return view
}

func readNodeWork(ctx context.Context, q *gen.Queries, provider string, node SandboxProvider) nodeWork {
	work := nodeWork{configured: node != nil}
	open, err := q.GetProviderOpenWork(ctx, provider)
	if err != nil {
		slog.Warn("could not read the open work on a provider", "provider", provider, "error", err)
	} else {
		work.openAttempts, work.uncleanedRuns = new(int(open.OpenAttempts)), new(int(open.UncleanedRuns))
	}
	work.resourcesOnNode = readNodeResources(ctx, node)
	return work
}

func readNodeResources(ctx context.Context, node SandboxProvider) *int {
	if node == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, nodeInventoryWait)
	defer cancel()
	list, err := node.ListActive(ctx)
	if err != nil || list.Runs == nil {
		slog.Warn("could not read what a provider still holds", "provider", node.Name(), "error", err)
		return nil
	}
	return new(len(list.Runs))
}

func maintenanceViews(
	ctx context.Context, q *gen.Queries, nodes *Registry, state halt.State, names []string,
) []providerMaintenance {
	views := make([]providerMaintenance, len(names))
	var reading sync.WaitGroup
	for i, name := range names {
		reading.Go(func() {
			views[i] = maintenanceOf(name, state, readNodeWork(ctx, q, name, nodes.Lookup(name)))
		})
	}
	reading.Wait()
	return views
}

func (h *Handler) Maintenance(w http.ResponseWriter, r *http.Request) {
	state, err := h.Svc.halts().Active(r.Context())
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "dispatch halt lookup failed")
		return
	}
	names := maintenanceNames(h.Svc.providers().Names(), state)
	views := maintenanceViews(r.Context(), h.Svc.queries(), h.Svc.providers(), state, names)
	httpx.WriteJSON(w, http.StatusOK, providerMaintenanceList{Providers: views})
}

func (h *Handler) BeginMaintenance(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeNotedRequest(w, r)
	if !ok {
		return
	}
	user, ok := identity.SessionActor(w, r)
	if !ok {
		return
	}
	provider := r.PathValue("provider")
	if h.Svc.providers().Lookup(provider) == nil {
		httpx.WriteError(w, http.StatusBadRequest, "找不到這個節點；只有設定中的節點能進入維護")
		return
	}
	if _, err := h.Svc.halts().Declare(r.Context(), provider, halt.Maintenance, body.Note, user.ID); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "maintenance could not be declared")
		return
	}
	state, err := h.Svc.halts().Active(r.Context())
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "dispatch halt lookup failed")
		return
	}
	views := maintenanceViews(r.Context(), h.Svc.queries(), h.Svc.providers(), state, []string{provider})
	httpx.WriteJSON(w, http.StatusOK, views[0])
}

func (h *Handler) EndMaintenance(w http.ResponseWriter, r *http.Request) {
	body, ok := decodeNotedRequest(w, r)
	if !ok {
		return
	}
	user, ok := identity.SessionActor(w, r)
	if !ok {
		return
	}
	only := []halt.Source{halt.Maintenance}
	if _, _, err := h.Svc.halts().Lift(r.Context(), r.PathValue("provider"), body.Note, user.ID, only); err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "maintenance could not be ended")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
