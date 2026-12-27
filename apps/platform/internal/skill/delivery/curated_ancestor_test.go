package packaging

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgtype"
)

func TestCuratedAncestorStopsAtTheNearestCatalogAndReportsUnknownLineage(t *testing.T) {
	for _, tc := range []struct {
		name       string
		depth      int
		curatedAt  int
		missingAt  int
		readErrAt  int
		catalogErr int
		wantReads  int
		wantError  string
	}{
		{name: "direct catalog", depth: 1, curatedAt: 1, wantReads: 1},
		{name: "third ancestor", depth: 3, curatedAt: 3, wantReads: 3},
		{name: "nearest catalog wins", depth: 3, curatedAt: 1, wantReads: 1},
		{name: "complete uncurated lineage", depth: 3, wantReads: 3},
		{name: "catalog at last allowed hop", depth: 32, curatedAt: 32, wantReads: 32},
		{name: "catalog beyond traversal limit", depth: 33, curatedAt: 33, wantReads: 32, wantError: "traversal limit"},
		{name: "missing ancestor", depth: 3, missingAt: 2, wantReads: 2, wantError: "unavailable"},
		{name: "lineage read fails", depth: 3, readErrAt: 2, wantReads: 2, wantError: "lineage read failed"},
		{name: "catalog read fails", depth: 3, catalogErr: 2, wantReads: 2, wantError: "catalog read failed"},
		{name: "missing parent version", wantError: "unavailable"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			reads := 0
			svc := Service{
				ReadLineage: func(_ context.Context, versionID pgtype.UUID) (LineageStep, bool, error) {
					reads++
					if reads == tc.readErrAt {
						return LineageStep{}, false, errors.New("lineage read failed")
					}
					step := LineageStep{ID: versionID, SkillID: versionID}
					if reads < tc.depth {
						step.ForkedFromVersionID = curatedAncestorID(reads + 1)
					}
					return step, reads != tc.missingAt, nil
				},
				CuratedSource: func(_ context.Context, skillID pgtype.UUID) (CuratedSource, bool, error) {
					if reads == tc.catalogErr {
						return CuratedSource{}, false, errors.New("catalog read failed")
					}
					return CuratedSource{SkillID: skillID, WorkspaceID: curatedAncestorID(99)}, reads == tc.curatedAt, nil
				},
			}
			var parent pgtype.UUID
			if tc.depth > 0 {
				parent = curatedAncestorID(1)
			}
			source, found, err := readCuratedAncestor(context.Background(), parent, svc.ReadLineage, svc.CuratedSource)
			assertCuratedAncestorResult(t, source, found, err, tc.curatedAt, tc.wantError)
			if reads != tc.wantReads {
				t.Errorf("lineage reads = %d, want %d", reads, tc.wantReads)
			}
		})
	}
}

func curatedAncestorID(n int) pgtype.UUID {
	return pgtype.UUID{Bytes: [16]byte{byte(n)}, Valid: true}
}

func assertCuratedAncestorResult(t *testing.T, source CuratedSource, found bool, err error, curatedAt int, wantError string) {
	t.Helper()
	if wantError != "" {
		if err == nil || !strings.Contains(err.Error(), wantError) || found {
			t.Fatalf("source = %+v, found = %v, err = %v; want %q and no source", source, found, err, wantError)
		}
		return
	}
	if err != nil || found != (curatedAt > 0) {
		t.Fatalf("source = %+v, found = %v, err = %v", source, found, err)
	}
	if found && (source.SkillID != curatedAncestorID(curatedAt) || source.WorkspaceID != curatedAncestorID(99)) {
		t.Errorf("curated source = %+v, want ancestor %d in catalog workspace", source, curatedAt)
	}
}
