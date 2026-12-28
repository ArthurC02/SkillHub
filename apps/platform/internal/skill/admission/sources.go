package ingest

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"net/url"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/audit"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/textx"
	"github.com/ArthurC02/skillhub/apps/platform/internal/shared/skillpkg"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/library"
)

type SourceType string

const (
	SourceGit       SourceType = "git"
	SourceUpload    SourceType = "upload"
	SourceGenerated SourceType = "generated"
)

func AllSourceTypes() []SourceType {
	return []SourceType{SourceGit, SourceUpload, SourceGenerated}
}

type Source struct {
	SourceType       string
	SourceURL        *string
	SourceRef        *string
	ContentHash      string
	FetchedAt        pgtype.Timestamptz
	LastCheckedAt    pgtype.Timestamptz
	UnavailableSince pgtype.Timestamptz

	TaskDescription        *string
	GeneratorModel         *string
	GeneratorPromptVersion *string

	GenerationInputs []byte

	PluginName       *string
	PluginVersion    *string
	PluginRepository *string
}

func (s *Service) ReadSource(ctx context.Context, workspaceID, sourceID pgtype.UUID) (Source, bool, error) {
	row, err := gen.New(s.Pool).GetSkillSource(ctx, gen.GetSkillSourceParams{
		ID: sourceID, WorkspaceID: workspaceID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return Source{}, false, nil
	}
	if err != nil {
		return Source{}, false, err
	}
	return Source{
		SourceType: row.SourceType, SourceURL: row.SourceUrl, SourceRef: row.SourceRef,
		ContentHash: row.ContentHash, FetchedAt: row.FetchedAt,
		LastCheckedAt: row.LastCheckedAt, UnavailableSince: row.UnavailableSince,
		TaskDescription: row.TaskDescription, GeneratorModel: row.GeneratorModel,
		GeneratorPromptVersion: row.GeneratorPromptVersion,
		GenerationInputs:       row.GenerationInputs,
		PluginName:             row.PluginName,
		PluginVersion:          row.PluginVersion,
		PluginRepository:       row.PluginRepository,
	}, true, nil
}

type LineageSource struct {
	SourceType  string
	SourceURL   *string
	SourceRef   *string
	ContentHash string
	FetchedAt   pgtype.Timestamptz
}

func (s *Service) SourceLineage(ctx context.Context, sourceID pgtype.UUID) (LineageSource, error) {
	row, err := gen.New(s.Pool).GetLineageSource(ctx, sourceID)
	if err != nil {
		return LineageSource{}, err
	}
	return LineageSource{
		SourceType:  row.SourceType,
		SourceURL:   row.SourceUrl,
		SourceRef:   row.SourceRef,
		ContentHash: row.ContentHash,
		FetchedAt:   row.FetchedAt,
	}, nil
}

func (s *Service) OldestSourceCheck(ctx context.Context) (pgtype.Timestamptz, error) {
	return gen.New(s.Pool).OldestSourceCheck(ctx, string(SourceGit))
}

type SourceSweep struct {
	Checked     int
	Unavailable int
	Changed     int
	Uncompared  int
}

func (s *SourceSweep) count(probe sourceProbe) {
	switch probe {
	case sourceUnavailable:
		s.Unavailable++
	case sourceContentChanged:
		s.Changed++
	case sourceUncompared:
		s.Uncompared++
	}
}

func (s *Service) SourcesToCheck(ctx context.Context) (int64, error) {
	return gen.New(s.Pool).CountSourcesToCheck(ctx)
}

func (s *Service) CheckSources(ctx context.Context, limit int32) (SourceSweep, error) {
	var sweep SourceSweep
	if s.Fetcher == nil {
		return sweep, fmt.Errorf("%w: url import not configured", ErrFetch)
	}
	q := gen.New(s.Pool)
	rows, err := q.ListSourcesToCheck(ctx, limit)
	if err != nil {
		return sweep, err
	}
	sourceIDs := make([]pgtype.UUID, len(rows))
	for i, row := range rows {
		sourceIDs[i] = row.ID
	}
	skillPaths, err := registry.SourcePaths(ctx, s.Pool, sourceIDs)
	if err != nil {
		return sweep, err
	}
	var unmarked []error
	archives := archivesFor(s.Fetcher, rows)
	for _, row := range rows {
		probe := inspectSource(ctx, archives, row, skillPaths[row.ID])
		sweep.count(probe)
		if err := s.markChecked(ctx, q, row, probe); err != nil {
			unmarked = append(unmarked, fmt.Errorf("source %s: %w", *row.SourceUrl, err))
			continue
		}
		sweep.Checked++
	}

	if sweep.Changed > 1 && sweep.Changed == sweep.Checked {
		slog.Warn("every source in this sweep hashed differently; suspect the archive generator, not the content",
			"checked", sweep.Checked, "changed", sweep.Changed)
	}
	return sweep, errors.Join(unmarked...)
}

type fetchedArchive struct {
	data []byte
	err  error
}

type sweepArchives struct {
	fetcher SourceFetcher
	pending map[string]int
	held    map[string]fetchedArchive
}

func archivesFor(fetcher SourceFetcher, rows []gen.ListSourcesToCheckRow) *sweepArchives {
	a := &sweepArchives{fetcher: fetcher, pending: map[string]int{}, held: map[string]fetchedArchive{}}
	for _, row := range rows {
		if origin, pinned := pinnedOriginOf(row.SourceUrl, row.SourceRef); pinned {
			a.pending[origin.pinned]++
			a.pending[origin.head]++
			continue
		}
		a.pending[*row.SourceUrl]++
	}
	return a
}

func (a *sweepArchives) fetch(ctx context.Context, address string) ([]byte, error) {
	got, held := a.held[address]
	if !held {
		got.data, _, got.err = a.fetcher.Fetch(ctx, address)
	}
	a.pending[address]--
	if a.pending[address] > 0 {
		a.held[address] = got
	} else {
		delete(a.held, address)
	}
	return got.data, got.err
}

func (a *sweepArchives) tree(ctx context.Context, address string) (fs.FS, error) {
	data, err := a.fetch(ctx, address)
	if err != nil {
		return nil, err
	}
	return skillpkg.PackageFS(data)
}

func inspectSource(
	ctx context.Context, archives *sweepArchives, row gen.ListSourcesToCheckRow, skillPath string,
) sourceProbe {
	if err := archives.fetcher.Probe(ctx, *row.SourceUrl); err != nil {
		slog.Info("import source unavailable", "url", *row.SourceUrl, "error", err)
		return sourceUnavailable
	}
	if row.ContentChangedAt.Valid {
		return sourceUnchanged
	}
	if origin, pinned := pinnedOriginOf(row.SourceUrl, row.SourceRef); pinned {
		return comparePinned(ctx, archives, origin)
	}
	return compareImported(ctx, archives, row, skillPath)
}

func compareImported(
	ctx context.Context, archives *sweepArchives, row gen.ListSourcesToCheckRow, skillPath string,
) sourceProbe {
	if row.ContentHash == "" {
		return sourceUncompared
	}
	data, err := archives.fetch(ctx, *row.SourceUrl)
	if err != nil {
		slog.Info("import source could not be re-fetched for comparison", "url", *row.SourceUrl, "error", err)
		return sourceUncompared
	}
	hash, err := importedContentHash(data, skillPath)
	if err != nil {
		slog.Info("re-fetched import source could not be read as a package", "url", *row.SourceUrl, "error", err)
		return sourceContentChanged
	}
	if hash != row.ContentHash {
		return sourceContentChanged
	}
	return sourceUnchanged
}

func importedContentHash(data []byte, sourcePath string) (string, error) {
	if sourcePath == "" {
		return textx.SHA256Hex(data), nil
	}
	sub, err := skillpkg.SkillFS(data, sourcePath)
	if err != nil {
		return "", err
	}
	return skillpkg.SubtreeHash(sub)
}

type sourceProbe int

const (
	sourceUnchanged sourceProbe = iota
	sourceUnavailable
	sourceContentChanged
	sourceUncompared
)

func checkedSource(row gen.ListSourcesToCheckRow, probe sourceProbe, now time.Time) gen.MarkSourceCheckedParams {
	checked := gen.MarkSourceCheckedParams{
		ID: row.ID, UnavailableSince: row.UnavailableSince, ContentChangedAt: row.ContentChangedAt,
	}
	switch {
	case probe != sourceUnavailable:
		checked.UnavailableSince = pgtype.Timestamptz{}
	case !row.UnavailableSince.Valid:
		checked.UnavailableSince = pgtype.Timestamptz{Time: now, Valid: true}
	}
	if probe == sourceContentChanged && !row.ContentChangedAt.Valid {
		checked.ContentChangedAt = pgtype.Timestamptz{Time: now, Valid: true}
	}
	return checked
}

func (s *Service) markChecked(ctx context.Context, q *gen.Queries, row gen.ListSourcesToCheckRow, probe sourceProbe) error {
	available, contentChanged := probe != sourceUnavailable, probe == sourceContentChanged
	wasUnavailable := row.UnavailableSince.Valid
	if wasUnavailable == !available && !contentChanged {

		return q.MarkSourceChecked(ctx, checkedSource(row, probe, time.Now()))
	}

	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := q.WithTx(tx)
	if err := qtx.MarkSourceChecked(ctx, checkedSource(row, probe, time.Now())); err != nil {
		return err
	}

	logEdge := func(action string) error {
		return audit.Log(ctx, tx, audit.Event{
			Workspace:    row.WorkspaceID,
			Action:       action,
			ResourceType: audit.ResourceImportSource,
			ResourceID:   row.ID,
		})
	}

	if wasUnavailable != !available {
		action := audit.ActionSourceRestored
		if !available {
			action = audit.ActionSourceUnavailable
		}
		if err := logEdge(action); err != nil {
			return err
		}
	}
	if contentChanged {
		if err := logEdge(audit.ActionSourceChanged); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func (f *URLFetcher) Probe(ctx context.Context, rawURL string) error {
	normalized, err := f.Normalize(rawURL)
	if err != nil {
		return err
	}
	u, _ := url.Parse(normalized)
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, u.String(), nil)
	if err != nil {
		return fmt.Errorf("%w: invalid URL", ErrFetch)
	}
	resp, err := f.do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode >= http.StatusBadRequest {
		return fmt.Errorf("%w: source returned status %d", ErrFetch, resp.StatusCode)
	}
	return nil
}
