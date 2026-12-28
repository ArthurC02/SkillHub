package governance

import (
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/httpx"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/library"
)

type governanceView struct {
	SkillID           string  `json:"skill_id"`
	WorkspaceID       string  `json:"workspace_id"`
	Name              string  `json:"name"`
	AccessRestriction *string `json:"access_restriction"`
	Redistribution    string  `json:"redistribution"`
	TakedownAt        *string `json:"takedown_at"`
	TakedownReason    *string `json:"takedown_reason"`
	DeletedAt         *string `json:"deleted_at"`

	Versions []governedVersionView `json:"versions"`
}

type governedVersionView struct {
	VersionID     string `json:"version_id"`
	VersionNumber int32  `json:"version_number"`
	CreatedAt     string `json:"created_at"`
	Suspended     bool   `json:"suspended"`
}

func governedVersionViews(versions []registry.GovernedVersion) []governedVersionView {
	views := make([]governedVersionView, 0, len(versions))
	for _, v := range versions {
		views = append(views, governedVersionView{
			VersionID: pgconv.UUIDString(v.ID), VersionNumber: v.VersionNumber,
			CreatedAt: pgconv.RFC3339(v.CreatedAt), Suspended: v.Suspended,
		})
	}
	return views
}

type governanceSearchResponse struct {
	Skills []governanceView `json:"skills"`
}

func (h *Handler) FindSkillsForGovernance(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" {
		httpx.WriteError(w, http.StatusBadRequest, "q is required")
		return
	}
	var skillID pgtype.UUID
	if err := skillID.Scan(q); err != nil {
		skillID = pgtype.UUID{}
	}
	found, err := registry.SkillsForGovernance(r.Context(), h.Svc.Pool, skillID, q)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "skill lookup failed")
		return
	}
	ids := make([]pgtype.UUID, len(found))
	for i, g := range found {
		ids[i] = g.ID
	}
	versions, err := registry.VersionsForGovernance(r.Context(), h.Svc.Pool, ids)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "skill lookup failed")
		return
	}
	views := make([]governanceView, 0, len(found))
	for _, g := range found {
		view := governanceView{
			SkillID: pgconv.UUIDString(g.ID), WorkspaceID: pgconv.UUIDString(g.WorkspaceID), Name: g.Name,
			AccessRestriction: g.AccessRestriction, Redistribution: g.Redistribution, TakedownReason: g.TakedownReason,
			Versions: governedVersionViews(versions[g.ID]),
		}
		if g.TakedownAt.Valid {
			at := pgconv.RFC3339(g.TakedownAt)
			view.TakedownAt = &at
		}
		if g.DeletedAt.Valid {
			at := pgconv.RFC3339(g.DeletedAt)
			view.DeletedAt = &at
		}
		views = append(views, view)
	}
	httpx.WriteJSON(w, http.StatusOK, governanceSearchResponse{Skills: views})
}
