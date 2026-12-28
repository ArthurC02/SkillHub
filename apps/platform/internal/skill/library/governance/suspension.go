package governance

import (
	"context"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/audit"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/httpx"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/library"
)

const versionNotFoundMessage = "skill version not found"

type versionSuspensionView struct {
	VersionID     string `json:"version_id"`
	SkillID       string `json:"skill_id"`
	VersionNumber int32  `json:"version_number"`
	Suspended     bool   `json:"suspended"`
}

type suspensionChange struct {
	action    string
	suspended bool
	apply     func(ctx context.Context, tx pgx.Tx, versionID, operator pgtype.UUID) (registry.VersionSuspension, error)
}

var (
	suspendVersion = suspensionChange{audit.ActionSkillVersionSuspend, true, registry.SuspendVersion}
	liftSuspension = suspensionChange{audit.ActionSkillVersionResume, false, registry.LiftVersionSuspension}
)

func (h *Handler) SuspendVersion(w http.ResponseWriter, r *http.Request) {
	h.changeSuspension(w, r, suspendVersion)
}

func (h *Handler) LiftVersionSuspension(w http.ResponseWriter, r *http.Request) {
	h.changeSuspension(w, r, liftSuspension)
}

func (h *Handler) changeSuspension(w http.ResponseWriter, r *http.Request, change suspensionChange) {
	body, ok := decodeRestrictionRequest(w, r)
	if !ok {
		return
	}
	versionID, ok := httpx.PathUUID(w, r, "id", versionNotFoundMessage)
	if !ok {
		return
	}
	user, ok := identity.SessionActor(w, r)
	if !ok {
		return
	}
	version, err := h.Svc.ChangeSuspension(r.Context(), versionID, user.ID, change, body.Note)
	if inputErr, bad := errors.AsType[restrictionInputError](err); bad {
		httpx.WriteError(w, http.StatusBadRequest, inputErr.Error())
		return
	}
	if errors.Is(err, registry.ErrNotFound) {
		httpx.WriteError(w, http.StatusNotFound, versionNotFoundMessage)
		return
	}
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "suspension change failed")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, versionSuspensionView{
		VersionID: pgconv.UUIDString(version.VersionID), SkillID: pgconv.UUIDString(version.SkillID),
		VersionNumber: version.VersionNumber, Suspended: change.suspended,
	})
}

func (s *Service) ChangeSuspension(
	ctx context.Context, versionID, actor pgtype.UUID, change suspensionChange, note string,
) (registry.VersionSuspension, error) {
	note, err := validRestrictionNote(note)
	if err != nil {
		return registry.VersionSuspension{}, err
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return registry.VersionSuspension{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	version, err := change.apply(ctx, tx, versionID, actor)
	if err != nil {
		return registry.VersionSuspension{}, err
	}
	if err := audit.Log(ctx, tx, audit.Event{
		Actor:        actor,
		Workspace:    version.WorkspaceID,
		Action:       change.action,
		ResourceType: audit.ResourceVersion,
		ResourceID:   versionID,
		Metadata: map[string]any{
			"skill_id": pgconv.UUIDString(version.SkillID), auditBefore: version.WasSuspended, auditAfter: change.suspended, auditNote: note,
		},
	}); err != nil {
		return registry.VersionSuspension{}, err
	}
	return version, tx.Commit(ctx)
}
