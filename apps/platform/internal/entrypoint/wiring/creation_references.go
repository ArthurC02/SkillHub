package wiring

import (
	"context"
	"errors"
	"fmt"
	"log/slog"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/creation"
	identity "github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	ingest "github.com/ArthurC02/skillhub/apps/platform/internal/skill/admission"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/admission/mcptools"
	catalog "github.com/ArthurC02/skillhub/apps/platform/internal/skill/discovery"
	testlab "github.com/ArthurC02/skillhub/apps/platform/internal/trial/design"
	trace "github.com/ArthurC02/skillhub/apps/platform/internal/trial/evidence"
)

func WireCreationReferenceReads(s *creation.Service, versions *ingest.Service, search *catalog.Service) {
	s.Drafts.Validate = func(ctx context.Context, draft creation.GeneratedSkill) (string, string, bool, error) {
		check, err := versions.ValidateCreationDraft(ctx, GeneratedSkillForIngest(draft))
		return check.ContentHash, check.Report, check.Blocked, err
	}
	s.Drafts.OfferedMCPTools = func(ctx context.Context) ([]creation.MCPTool, error) {
		active, err := mcptools.Active(ctx, s.Pool)
		return creationMCPTools(active), err
	}
	s.Mask = (&trace.Masker{}).MaskString
	s.ResolveReference = referenceResolver(versions, search)
	s.ReadReferenceContent = referenceContentReader(versions)
	s.SearchReferences = func(ctx context.Context, ws identity.Workspace, query string) ([]creation.Reference, error) {
		ids, err := search.CreationReferenceIDs(ctx, query)
		if err != nil {
			return nil, err
		}
		return s.FirstResolvedReferences(ctx, ws, ids)
	}
}

func referenceResolver(versions *ingest.Service, search *catalog.Service) func(context.Context, identity.Workspace, string, string) (creation.Reference, creation.ReferenceSkill, error) {
	return func(ctx context.Context, ws identity.Workspace, skillID, versionID string) (creation.Reference, creation.ReferenceSkill, error) {
		sid, vid, err := parseReferenceIDs(skillID, versionID)
		if err != nil {
			return creation.Reference{}, creation.ReferenceSkill{}, referenceReadError(err)
		}
		fixed, content, err := versions.ReadCreationReference(ctx, ws, sid, vid)
		ref := creation.Reference{SkillID: pgconv.UUIDString(fixed.SkillID), VersionID: pgconv.UUIDString(fixed.VersionID), Name: fixed.Name, Available: err == nil, Description: fixed.Description, Compatibility: fixed.Compatibility, AllowedTools: fixed.AllowedTools}
		if err == nil {
			addCatalogFacts(ctx, search, &ref)
		}
		return ref, creation.ReferenceSkill{Name: content.Name, SkillMD: content.SkillMD}, referenceReadError(err)
	}
}

func referenceContentReader(versions *ingest.Service) func(context.Context, identity.Workspace, string, string) (creation.ReferenceSkill, error) {
	return func(ctx context.Context, ws identity.Workspace, skillID, versionID string) (creation.ReferenceSkill, error) {
		sid, vid, err := parseReferenceIDs(skillID, versionID)
		if err != nil {
			return creation.ReferenceSkill{}, referenceReadError(err)
		}
		content, err := versions.ReadCreationReferenceContent(ctx, ws, sid, vid)
		return creation.ReferenceSkill{Name: content.Name, SkillMD: content.SkillMD}, referenceReadError(err)
	}
}

func referenceReadError(err error) error {
	if errors.Is(err, ingest.ErrReferenceUnavailable) || errors.Is(err, creation.ErrInvalidCommand) {
		return fmt.Errorf("%w: %w", creation.ErrNotFound, err)
	}
	return err
}

func parseReferenceIDs(skillID, versionID string) (pgtype.UUID, pgtype.UUID, error) {
	var vid pgtype.UUID
	sid, err := creation.ParseID(skillID)
	if err != nil {
		return sid, vid, err
	}
	if versionID != "" {
		vid, err = creation.ParseID(versionID)
	}
	return sid, vid, err
}

func addCatalogFacts(ctx context.Context, search *catalog.Service, ref *creation.Reference) {
	facts, err := search.CatalogReferenceFacts(ctx, ref.SkillID, ref.VersionID)
	if errors.Is(err, pgx.ErrNoRows) {
		return
	}
	if err != nil {
		slog.Warn("creation: a reference's catalog facts could not be read; it is shown as unknown",
			"skill_id", ref.SkillID, "error", err)
	}
	ref.Tier, ref.ScanStatus = facts.Tier, facts.ScanStatus
	if facts.ScanStatus == "scanned" {
		ref.Warnings = &facts.Warnings
	}
}

func creationMCPTools(active []mcptools.Tool) []creation.MCPTool {
	out := make([]creation.MCPTool, 0, len(active))
	for _, t := range active {
		out = append(out, creation.MCPTool{Reference: t.Reference(), Purpose: t.Purpose, Parameters: t.Parameters})
	}
	return out
}

func GeneratedSkillForIngest(g creation.GeneratedSkill) ingest.GeneratedSkill {
	out := ingest.GeneratedSkill{
		Name: g.Name, Description: g.Description, Compatibility: g.Compatibility,
		AllowedTools: g.AllowedTools, Body: g.Body,
	}
	for _, f := range g.Files {
		out.Files = append(out.Files, ingest.GeneratedFile{Path: f.Path, Content: f.Content})
	}
	return out
}

func ExplainFullSkillToCreator(s *creation.Service) {
	create := s.CreateAcceptanceTestCase
	s.CreateAcceptanceTestCase = func(ctx context.Context, tx pgx.Tx, ws identity.Workspace, skillID, name, prompt string, criteria []string) (string, error) {
		id, err := create(ctx, tx, ws, skillID, name, prompt, criteria)
		if errors.Is(err, testlab.ErrSkillFull) {
			return "", creation.LimitReached{Sentence: fmt.Sprintf("保存會一起建立驗收測試題，但每個小工具最多 %d 題、放不下這次要建立的，所以草稿還沒保存。請先到測試題頁刪掉用不到的，再保存一次。", testlab.MaxTestCasesPerSkill)}
		}
		return id, err
	}
}
