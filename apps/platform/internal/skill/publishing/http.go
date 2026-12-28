package publishing

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/httpx"
	"github.com/ArthurC02/skillhub/apps/platform/internal/shared/skillpkg"
)

type Handler struct {
	Svc      *Service
	Identity *identity.Service

	DescribeRedistribution func(value string) (label, note string)

	DownloadsOpenToUninvited bool
	InviteRosterConfigured   func() bool
}

type labelled struct {
	Value string `json:"value"`
	Label string `json:"label"`
	Note  string `json:"note"`
}

type publisherView struct {
	Name      string `json:"name"`
	CreatedAt string `json:"created_at"`
}

type releaseView struct {
	VersionID       string                       `json:"version_id,omitempty"`
	VersionNumber   int32                        `json:"version_number,omitempty"`
	BundleVersion   string                       `json:"bundle_version,omitempty"`
	ContentHash     string                       `json:"content_hash"`
	ReleasedAt      string                       `json:"released_at"`
	RightsAttested  bool                         `json:"rights_attested"`
	DeclaredLicense string                       `json:"declared_license,omitempty"`
	Findings        skillpkg.CategorizedFindings `json:"findings"`
}

type publicationView struct {
	Kind            string        `json:"kind"`
	Publisher       string        `json:"publisher"`
	Name            string        `json:"name"`
	Address         string        `json:"address"`
	Status          string        `json:"status"`
	StatusChangedAt string        `json:"status_changed_at"`
	Releases        []releaseView `json:"releases"`
	Availability    labelled      `json:"availability"`
	Acquisition     noteView      `json:"acquisition"`
}

type ownerPublicationReleaseView struct {
	VersionID     string `json:"version_id"`
	VersionNumber int32  `json:"version_number"`
	ReleasedAt    string `json:"released_at"`
}

type ownerPublicationSummaryView struct {
	SkillID         string                       `json:"skill_id"`
	Publisher       string                       `json:"publisher"`
	Name            string                       `json:"name"`
	Address         string                       `json:"address"`
	Status          string                       `json:"status"`
	StatusChangedAt string                       `json:"status_changed_at"`
	LatestRelease   *ownerPublicationReleaseView `json:"latest_release,omitempty"`
	CatalogExposure ownerCatalogExposureView     `json:"catalog_exposure"`
	Availability    labelled                     `json:"availability"`
	Acquisition     noteView                     `json:"acquisition"`
}

type ownerCatalogExposureView struct {
	State string `json:"state"`
}

type ownerPublicationsView struct {
	Publications []ownerPublicationSummaryView `json:"publications"`
}

type publicReleaseView struct {
	ReleaseID     string             `json:"release_id"`
	VersionNumber int32              `json:"version_number,omitempty"`
	Version       string             `json:"version,omitempty"`
	ContentHash   string             `json:"content_hash"`
	ReleasedAt    string             `json:"released_at"`
	Changes       []memberChangeView `json:"changes,omitempty"`
}

type licenseView struct {
	Expression string `json:"expression"`
	Source     string `json:"source"`
}

type currentReleaseView struct {
	publicReleaseView
	Findings       skillpkg.CategorizedFindings `json:"findings"`
	License        licenseView                  `json:"license"`
	Redistribution labelled                     `json:"redistribution"`
}

type publicSkillView struct {
	Name    string `json:"name"`
	Summary string `json:"summary"`
}

type noteView struct {
	Available bool   `json:"available"`
	Note      string `json:"note"`
}

type publicBundleMemberView struct {
	Name          string `json:"name"`
	VersionNumber int32  `json:"version_number"`
	ContentHash   string `json:"content_hash"`
}

type publicBundleView struct {
	Version     string                   `json:"version"`
	Description string                   `json:"description"`
	Members     []publicBundleMemberView `json:"members"`
}

type bundleReleaseView struct {
	publicReleaseView
	Findings skillpkg.CategorizedFindings `json:"findings"`
}

type publicPublicationView struct {
	Kind          string              `json:"kind"`
	Publisher     string              `json:"publisher"`
	Name          string              `json:"name"`
	Address       string              `json:"address"`
	Availability  labelled            `json:"availability"`
	DelistedAt    string              `json:"delisted_at,omitempty"`
	Skill         *publicSkillView    `json:"skill,omitempty"`
	Release       *currentReleaseView `json:"release,omitempty"`
	Bundle        *publicBundleView   `json:"bundle,omitempty"`
	BundleRelease *bundleReleaseView  `json:"bundle_release,omitempty"`
	Releases      []publicReleaseView `json:"releases"`
	Exposure      noteView            `json:"exposure"`
	Acquisition   noteView            `json:"acquisition"`
}

const maxJSONBodyBytes = 64 << 10

const (
	exposedNote           = "這個發佈物的這一版已經過目錄審核：它會出現在搜尋與目錄裡。"
	notListedNote         = "這個發佈物目前不在搜尋與目錄裡；只有拿到這個連結的人看得到。"
	notOfferedNote        = "這個發佈物目前不提供下載，原因見上方。"
	downloadNote          = "登入後可以下載這一版的標準 Agent Skill 套件；下載會記在你自己的工作區，保存期限與下載紀錄照你自己打包的套件一樣。"
	bundleDownloadNote    = "登入後可以下載這一版的 Agent Plugin：含成員的 Agent Skill、說明檔，以及成員用到且列在平台 MCP 工具清單上的 MCP 伺服器設定，不含其他宿主專屬元件；下載會記在你自己的工作區，保存期限與下載紀錄照你自己打包的套件一樣。"
	invitedOnlyNote       = "這個部署目前只開放受邀者下載：沒有封測邀請的帳號按下下載會被拒絕。"
	downloadContentPrefix = "/downloads/"
	kindSkill             = "skill"
	kindBundle            = "bundle"
)

type acquisitionView struct {
	ArtifactID  string `json:"artifact_id"`
	FileName    string `json:"file_name"`
	SizeBytes   int64  `json:"size_bytes"`
	ContentHash string `json:"content_hash"`
	ExpiresAt   string `json:"expires_at"`
	Duplicate   bool   `json:"duplicate"`
	ContentURL  string `json:"content_url"`
}

const noLongerOfferedLabel = "已不提供"

var availabilityWords = map[Availability][2]string{
	AvailabilityAvailable:        {"提供中", ""},
	AvailabilityDelisted:         {"作者已撤回", "作者撤回了這個發佈物，這一頁不再提供它的內容。"},
	AvailabilityWithdrawn:        {noLongerOfferedLabel, "這個發佈物指向的 Skill 已經被作者刪除。"},
	AvailabilityTakenDown:        {noLongerOfferedLabel, "這個 Skill 已被平台下架。"},
	AvailabilityHeld:             {noLongerOfferedLabel, "這個 Skill 的內容因授權問題被保留，釐清之前不提供。"},
	AvailabilityNotRedistributed: {noLongerOfferedLabel, "這個 Skill 目前的授權判定不允許再散布。"},
}

func address(publisher, name string) string {
	return "/p/" + publisher + "/" + name
}

func timestamp(at time.Time) string {
	return at.UTC().Format(time.RFC3339)
}

func (h *Handler) workspace(w http.ResponseWriter, r *http.Request) (identity.Workspace, bool) {
	_, ws, ok := identity.SessionWorkspace(h.Identity, w, r)
	return ws, ok
}

func writeReason(w http.ResponseWriter, code int, reason, message string) {
	httpx.WriteJSON(w, code, map[string]string{"error": message, "reason": reason})
}

func writePublishingError(w http.ResponseWriter, err error) {
	var nameErr *NameError
	var refused *RefusedError
	var unavailable *UnavailableError
	var bundleErr *BundleError
	switch {
	case errors.As(err, &unavailable):
		writeReason(w, http.StatusConflict, string(unavailable.Availability), unavailableNote(unavailable.Availability, unavailable.Member))
	case errors.As(err, &bundleErr) && bundleErr.Problem == BundleVersionExists:
		writeReason(w, http.StatusConflict, string(bundleErr.Problem), bundleErr.Error())
	case errors.As(err, &bundleErr):
		writeReason(w, http.StatusUnprocessableEntity, string(bundleErr.Problem), bundleErr.Error())
	case errors.Is(err, ErrNotFound):
		httpx.WriteError(w, http.StatusNotFound, ErrNotFound.Error())
	case errors.Is(err, ErrNoPublisher):
		writeReason(w, http.StatusConflict, "no_publisher", err.Error())
	case errors.Is(err, ErrPublisherExists):
		writeReason(w, http.StatusConflict, "already_registered", err.Error())
	case errors.Is(err, ErrNameTaken):
		writeReason(w, http.StatusConflict, "name_taken", err.Error())
	case errors.Is(err, ErrNameHeld):
		writeReason(w, http.StatusConflict, "name_held", err.Error())
	case errors.Is(err, ErrNameIsPermanent):
		writeReason(w, http.StatusConflict, "name_is_permanent", err.Error())
	case errors.As(err, &nameErr):
		writeReason(w, http.StatusUnprocessableEntity, "name_"+string(nameErr.Problem), nameErr.Error())
	case errors.As(err, &refused):
		writeReason(w, http.StatusUnprocessableEntity, string(refused.Reason), refused.Message)
	default:
		httpx.WriteError(w, http.StatusInternalServerError, "publishing failed")
	}
}

func skillIDFrom(w http.ResponseWriter, r *http.Request) (pgtype.UUID, bool) {
	return httpx.PathUUID(w, r, "id", ErrNotFound.Error())
}

func (h *Handler) OwnPublisher(w http.ResponseWriter, r *http.Request) {
	ws, ok := h.workspace(w, r)
	if !ok {
		return
	}
	publisher, found, err := h.Svc.Publisher(r.Context(), ws)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "publisher lookup failed")
		return
	}
	if !found {
		httpx.WriteError(w, http.StatusNotFound, "this account has no publisher name yet")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, publisherView{Name: publisher.Name, CreatedAt: timestamp(publisher.CreatedAt)})
}

func (h *Handler) RegisterPublisher(w http.ResponseWriter, r *http.Request) {
	ws, ok := h.workspace(w, r)
	if !ok {
		return
	}
	var req struct {
		Name string `json:"name"`
	}
	if !httpx.DecodeJSON(w, r, maxJSONBodyBytes, &req, "the body must be JSON with a name") {
		return
	}
	publisher, err := h.Svc.RegisterPublisher(r.Context(), ws, req.Name)
	if err != nil {
		writePublishingError(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, publisherView{Name: publisher.Name, CreatedAt: timestamp(publisher.CreatedAt)})
}

func (h *Handler) OwnPublication(w http.ResponseWriter, r *http.Request) {
	ws, ok := h.workspace(w, r)
	if !ok {
		return
	}
	skillID, ok := skillIDFrom(w, r)
	if !ok {
		return
	}
	publication, found, err := h.Svc.OwnPublication(r.Context(), ws, skillID)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "publication lookup failed")
		return
	}
	if !found {
		httpx.WriteError(w, http.StatusNotFound, "this Skill has not been published")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, h.ownView(publication))
}

func (h *Handler) OwnPublications(w http.ResponseWriter, r *http.Request) {
	ws, ok := h.workspace(w, r)
	if !ok {
		return
	}
	publications, err := h.Svc.OwnPublications(r.Context(), ws)
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "publication overview lookup failed")
		return
	}
	items := make([]ownerPublicationSummaryView, 0, len(publications))
	for _, publication := range publications {
		items = append(items, h.ownerSummaryView(publication))
	}
	httpx.WriteJSON(w, http.StatusOK, ownerPublicationsView{Publications: items})
}

func (h *Handler) Publish(w http.ResponseWriter, r *http.Request) {
	ws, ok := h.workspace(w, r)
	if !ok {
		return
	}
	skillID, ok := skillIDFrom(w, r)
	if !ok {
		return
	}
	var req struct {
		Name            string `json:"name"`
		VersionID       string `json:"version_id"`
		RightsAttested  bool   `json:"rights_attested"`
		DeclaredLicense string `json:"declared_license"`
	}
	if !httpx.DecodeJSON(w, r, maxJSONBodyBytes, &req, "the body must be a JSON object") {
		return
	}
	in := PublishInput{Name: req.Name, RightsAttested: req.RightsAttested, DeclaredLicense: req.DeclaredLicense}
	if req.VersionID != "" {
		if err := in.VersionID.Scan(req.VersionID); err != nil {
			httpx.WriteError(w, http.StatusNotFound, ErrNotFound.Error())
			return
		}
	}
	publication, err := h.Svc.Publish(r.Context(), ws, skillID, in)
	if err != nil {
		writePublishingError(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, h.ownView(publication))
}

func (h *Handler) Delist(w http.ResponseWriter, r *http.Request) {
	ws, ok := h.workspace(w, r)
	if !ok {
		return
	}
	skillID, ok := skillIDFrom(w, r)
	if !ok {
		return
	}
	publication, err := h.Svc.Delist(r.Context(), ws, skillID)
	if err != nil {
		writePublishingError(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusOK, h.ownView(publication))
}

func (h *Handler) PublicPublication(w http.ResponseWriter, r *http.Request) {
	publication, found, err := h.Svc.PublicPublication(r.Context(), r.PathValue("publisher"), r.PathValue("name"))
	if err != nil {
		httpx.WriteError(w, http.StatusInternalServerError, "publication lookup failed")
		return
	}
	if !found {
		httpx.WriteError(w, http.StatusNotFound, "no publication has this address")
		return
	}
	httpx.WriteJSON(w, http.StatusOK, h.publicView(publication))
}

func (h *Handler) Acquire(w http.ResponseWriter, r *http.Request) {
	ws, ok := h.workspace(w, r)
	if !ok {
		return
	}
	releaseID, ok := requestedRelease(w, r)
	if !ok {
		return
	}
	acquisition, err := h.Svc.Acquire(r.Context(), ws, r.PathValue("publisher"), r.PathValue("name"), releaseID)
	if err != nil {
		writePublishingError(w, err)
		return
	}
	httpx.WriteJSON(w, http.StatusCreated, acquisitionViewOf(acquisition))
}

func requestedRelease(w http.ResponseWriter, r *http.Request) (pgtype.UUID, bool) {
	var (
		req struct {
			ReleaseID *string `json:"release_id"`
		}
		releaseID pgtype.UUID
	)
	err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxJSONBodyBytes)).Decode(&req)
	if err != nil && !errors.Is(err, io.EOF) {
		httpx.WriteError(w, http.StatusBadRequest, "the body must be a JSON object")
		return releaseID, false
	}
	if req.ReleaseID != nil && releaseID.Scan(*req.ReleaseID) != nil {
		httpx.WriteError(w, http.StatusBadRequest, "release_id must be a UUID")
		return releaseID, false
	}
	return releaseID, true
}

func acquisitionViewOf(acquisition Acquisition) acquisitionView {
	return acquisitionView{
		ArtifactID: acquisition.ArtifactID, FileName: acquisition.FileName, SizeBytes: acquisition.SizeBytes,
		ContentHash: acquisition.ContentHash, ExpiresAt: acquisition.ExpiresAt, Duplicate: acquisition.Duplicate,
		ContentURL: downloadContentPrefix + acquisition.ArtifactID + "/content",
	}
}

func unavailableNote(availability Availability, member string) string {
	note := availabilityWords[availability][1]
	if member == "" {
		return note
	}
	return "成員 " + member + "：" + note
}

func availabilityView(availability Availability, member string) labelled {
	words := availabilityWords[availability]
	return labelled{
		Value: string(availability), Label: words[0], Note: unavailableNote(availability, member),
	}
}

func exposureNote(p PublicPublication) noteView {
	if p.Exposed {
		return noteView{Available: true, Note: exposedNote}
	}
	return noteView{Available: false, Note: notListedNote}
}

func kindOf(p Publication) string {
	if p.BundleID.Valid {
		return kindBundle
	}
	return kindSkill
}

func (h *Handler) acquisitionNote(availability Availability, kind string) noteView {
	if availability != AvailabilityAvailable {
		return noteView{Available: false, Note: notOfferedNote}
	}
	note := downloadNote
	if kind == kindBundle {
		note = bundleDownloadNote
	}
	if !h.DownloadsOpenToUninvited && h.InviteRosterConfigured() {
		return noteView{Available: true, Note: note + invitedOnlyNote}
	}
	return noteView{Available: true, Note: note}
}

func ownView(p Publication) publicationView {
	releases := make([]releaseView, 0, len(p.Releases))
	for _, release := range p.Releases {
		view := releaseView{
			ContentHash: release.ContentHash, ReleasedAt: timestamp(release.ReleasedAt),
			RightsAttested: release.RightsAttested, DeclaredLicense: release.DeclaredLicense, Findings: release.Findings,
		}
		if release.Bundle != nil {
			view.BundleVersion = release.Bundle.Version
		} else {
			view.VersionID, view.VersionNumber = pgconv.UUIDString(release.VersionID), release.VersionNumber
		}
		releases = append(releases, view)
	}
	return publicationView{
		Kind: kindOf(p), Publisher: p.Publisher, Name: p.Name, Address: address(p.Publisher, p.Name),
		Status: string(p.Status), StatusChangedAt: timestamp(p.StatusChangedAt), Releases: releases,
		Availability: availabilityView(p.Availability, p.UnavailableMember),
	}
}

func (h *Handler) ownView(publication Publication) publicationView {
	view := ownView(publication)
	view.Acquisition = h.acquisitionNote(publication.Availability, kindOf(publication))
	return view
}

func (h *Handler) ownerSummaryView(publication PublicationSummary) ownerPublicationSummaryView {
	view := ownerPublicationSummaryView{
		SkillID: pgconv.UUIDString(publication.SkillID), Publisher: publication.Publisher,
		Name: publication.Name, Address: address(publication.Publisher, publication.Name),
		Status: string(publication.Status), StatusChangedAt: timestamp(publication.StatusChangedAt),
		CatalogExposure: ownerCatalogExposureView{State: string(publication.CatalogExposure.State)},
		Availability:    availabilityView(publication.Availability, publication.UnavailableMember),
		Acquisition:     h.acquisitionNote(publication.Availability, kindSkill),
	}
	if publication.LatestRelease != nil {
		view.LatestRelease = &ownerPublicationReleaseView{
			VersionID:     pgconv.UUIDString(publication.LatestRelease.VersionID),
			VersionNumber: publication.LatestRelease.VersionNumber,
			ReleasedAt:    timestamp(publication.LatestRelease.ReleasedAt),
		}
	}
	return view
}

func (h *Handler) publicView(p PublicPublication) publicPublicationView {
	view := publicPublicationView{
		Kind: kindOf(p.Publication), Publisher: p.Publisher, Name: p.Name, Address: address(p.Publisher, p.Name),
		Availability: availabilityView(p.Availability, p.UnavailableMember),
		Releases:     make([]publicReleaseView, 0, len(p.Releases)),
		Exposure:     exposureNote(p),
		Acquisition:  h.acquisitionNote(p.Availability, kindOf(p.Publication)),
	}
	if p.Status == StatusDelisted {
		view.DelistedAt = timestamp(p.StatusChangedAt)
	}
	if p.Availability != AvailabilityAvailable || len(p.Releases) == 0 {
		return view
	}
	if p.BundleID.Valid {
		return publicBundle(view, p.Releases)
	}
	for _, release := range p.Releases {
		view.Releases = append(view.Releases, publicReleaseView{
			ReleaseID: pgconv.UUIDString(release.ID), VersionNumber: release.VersionNumber, ContentHash: release.ContentHash, ReleasedAt: timestamp(release.ReleasedAt),
		})
	}
	current := p.Releases[0]
	label, note := h.DescribeRedistribution(p.Skill.Redistribution)
	view.Skill = &publicSkillView{Name: p.Skill.Name, Summary: p.Skill.Summary}
	view.Release = &currentReleaseView{
		publicReleaseView: view.Releases[0],
		Findings:          current.Findings,
		License:           publicLicense(p.Version, current),
		Redistribution:    labelled{Value: p.Skill.Redistribution, Label: label, Note: note},
	}
	return view
}

const licenseSourceAuthorDeclared = "author_declared"

func publicLicense(version VersionFacts, release Release) licenseView {
	if version.LicenseExpression == "" && release.DeclaredLicense != "" {
		return licenseView{Expression: release.DeclaredLicense, Source: licenseSourceAuthorDeclared}
	}
	return licenseView{Expression: version.LicenseExpression, Source: version.LicenseSource}
}

func publicBundle(view publicPublicationView, releases []Release) publicPublicationView {
	for i, release := range releases {
		entry := publicReleaseView{
			ReleaseID: pgconv.UUIDString(release.ID), Version: release.Bundle.Version, ContentHash: release.ContentHash, ReleasedAt: timestamp(release.ReleasedAt),
		}
		if i+1 < len(releases) {
			entry.Changes = memberChanges(*release.Bundle, *releases[i+1].Bundle)
		}
		view.Releases = append(view.Releases, entry)
	}
	current := releases[0]
	members := make([]publicBundleMemberView, 0, len(current.Bundle.Members))
	for _, m := range current.Bundle.Members {
		members = append(members, publicBundleMemberView{Name: m.Name, VersionNumber: m.VersionNumber, ContentHash: m.ContentHash})
	}
	view.Bundle = &publicBundleView{Version: current.Bundle.Version, Description: current.Bundle.Description, Members: members}
	view.BundleRelease = &bundleReleaseView{publicReleaseView: view.Releases[0], Findings: current.Findings}
	return view
}
