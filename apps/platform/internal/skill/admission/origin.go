package ingest

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/url"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/audit"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/textx"
	"github.com/ArthurC02/skillhub/apps/platform/internal/shared/skillpkg"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/library"
)

const githubHost = "github.com"

var pinnedPath = regexp.MustCompile(`^/([^/]+/[^/]+)/tree/HEAD(?:/(.+))?$`)

type pinnedOrigin struct{ head, pinned, dir string }

func pinnedOriginOf(sourceURL, ref *string) (pinnedOrigin, bool) {
	if sourceURL == nil || ref == nil || !commitSHA.MatchString(*ref) {
		return pinnedOrigin{}, false
	}
	u, err := url.Parse(*sourceURL)
	if err != nil || u.Scheme != "https" || u.Host != githubHost {
		return pinnedOrigin{}, false
	}
	match := pinnedPath.FindStringSubmatch(strings.TrimRight(u.Path, "/"))
	if match == nil {
		return pinnedOrigin{}, false
	}
	head := "https://" + githubHost + "/" + match[1]
	return pinnedOrigin{head: head, pinned: head + "/tree/" + *ref, dir: match[2]}, true
}

func comparePinned(ctx context.Context, archives *sweepArchives, origin pinnedOrigin) sourceProbe {
	pinned, pinnedErr := archives.tree(ctx, origin.pinned)
	head, headErr := archives.tree(ctx, origin.head)
	if err := errors.Join(pinnedErr, headErr); err != nil {
		slog.Info("pinned source could not be compared", "url", origin.head, "error", err)
		return sourceUncompared
	}
	curated, err := originDigest(pinned, origin.dir)
	if err != nil {
		slog.Info("pinned commit does not hold the recorded directory", "url", origin.pinned, "error", err)
		return sourceUncompared
	}
	if current, err := originDigest(head, origin.dir); err != nil || current != curated {
		return sourceContentChanged
	}
	return sourceUnchanged
}

func originDigest(repository fs.FS, dir string) (string, error) {
	skill := repository
	if dir != "" {
		var err error
		if skill, err = fs.Sub(repository, dir); err != nil {
			return "", err
		}
	}
	digest, err := skillpkg.SubtreeHash(skill)
	if err != nil {
		return "", err
	}
	entries, err := fs.ReadDir(repository, ".")
	if err != nil {
		return "", err
	}
	for _, entry := range entries {
		if entry.IsDir() || !isLicenceName(entry.Name()) {
			continue
		}
		data, err := fs.ReadFile(repository, entry.Name())
		if err != nil {
			return "", err
		}
		digest += "\x00" + entry.Name() + "\x00" + textx.SHA256Hex(data)
	}
	return digest, nil
}

func isLicenceName(name string) bool {
	lower := strings.ToLower(name)
	return strings.HasPrefix(lower, "license") || strings.HasPrefix(lower, "licence") || strings.HasPrefix(lower, "copying")
}

type UploadedOrigin struct {
	Skill       string `json:"skill"`
	SkillID     string `json:"skill_id"`
	ContentHash string `json:"content_hash"`
	SourceURL   string `json:"source_url"`
	SourceRef   string `json:"source_ref"`
}

type OriginTally struct {
	Recorded  int
	Unchanged int
}

func RecordUploadedOrigins(
	ctx context.Context, pool *pgxpool.Pool, catalogues []pgtype.UUID, origins []UploadedOrigin,
) (OriginTally, error) {
	var tally OriginTally
	var failed []error
	for _, origin := range origins {
		changed, err := recordUploadedOrigin(ctx, pool, catalogues, origin)
		switch {
		case err != nil:
			failed = append(failed, fmt.Errorf("%s: %w", origin.Skill, err))
		case changed:
			tally.Recorded++
		default:
			tally.Unchanged++
		}
	}
	return tally, errors.Join(failed...)
}

func checkedOrigin(claimed UploadedOrigin) (UploadedOrigin, pgtype.UUID, error) {
	var skillID pgtype.UUID
	github := sourcePolicy{allowedHosts: map[string]bool{githubHost: true}}
	address, err := github.normalize(claimed.SourceURL)
	if err != nil {
		return claimed, skillID, err
	}
	if _, ok := pinnedOriginOf(&address, &claimed.SourceRef); !ok {
		return claimed, skillID, fmt.Errorf(
			"%q at %q is not https://github.com/<owner>/<repo>/tree/HEAD[/<dir>] with a 40 hex commit",
			claimed.SourceURL, claimed.SourceRef)
	}
	if err := skillID.Scan(claimed.SkillID); err != nil {
		return claimed, skillID, fmt.Errorf("the seed import gave it no skill id: %w", err)
	}
	claimed.SourceURL = address
	return claimed, skillID, nil
}

func recordUploadedOrigin(
	ctx context.Context, pool *pgxpool.Pool, catalogues []pgtype.UUID, claimed UploadedOrigin,
) (bool, error) {
	origin, skillID, err := checkedOrigin(claimed)
	if err != nil {
		return false, err
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	for _, workspaceID := range catalogues {
		version, found, err := registry.VersionByContent(ctx, tx, workspaceID, skillID, origin.ContentHash)
		if err != nil {
			return false, err
		}
		if !found {
			continue
		}
		changed, err := writeOrigin(ctx, tx, version, origin)
		if err != nil || !changed {
			return false, err
		}
		return true, tx.Commit(ctx)
	}
	return false, errors.New("no catalogue skill holds a version with these uploaded bytes")
}

func writeOrigin(ctx context.Context, tx pgx.Tx, version registry.Version, origin UploadedOrigin) (bool, error) {
	q := gen.New(tx)
	stored, err := q.GetSkillSource(ctx, gen.GetSkillSourceParams{ID: version.SourceID, WorkspaceID: version.WorkspaceID})
	if err != nil {
		return false, err
	}
	holds := func(value *string, want string) bool { return value != nil && *value == want }
	if holds(stored.SourceUrl, origin.SourceURL) && holds(stored.SourceRef, origin.SourceRef) {
		return false, nil
	}
	rows, err := q.RecordUploadedSourceOrigin(ctx, gen.RecordUploadedSourceOriginParams{
		SourceUrl: origin.SourceURL, SourceRef: origin.SourceRef,
		WorkspaceID: version.WorkspaceID, ContentHash: origin.ContentHash,
	})
	if err != nil {
		return false, err
	}
	if rows == 0 {
		return false, errors.New("its stored source already names a different address")
	}
	return true, audit.Log(ctx, tx, audit.Event{
		Workspace:    version.WorkspaceID,
		Action:       audit.ActionSourceOriginRecorded,
		ResourceType: audit.ResourceImportSource,
		ResourceID:   stored.ID,
		Metadata:     map[string]any{"source_url": origin.SourceURL, "source_ref": origin.SourceRef},
	})
}
