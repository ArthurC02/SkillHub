package testlab

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	identity "github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	registry "github.com/ArthurC02/skillhub/apps/platform/internal/skill/library"
)

func seedCases(t *testing.T, pool *pgxpool.Pool, workspaceID, skillID pgtype.UUID, count int) {
	t.Helper()
	if _, err := pool.Exec(t.Context(), `
		INSERT INTO test_cases (workspace_id, skill_id, name, user_prompt)
		SELECT $1, $2, 'seeded', 'p' FROM generate_series(1, $3::int)`, workspaceID, skillID, count); err != nil {
		t.Fatal(err)
	}
}

func TestEveryCreatePathAcceptsTheFiftiethCaseAndRefusesBeyondIt(t *testing.T) {
	pool := requireTestLabDB(t)
	paths := map[string]func(context.Context, *Service, identity.Workspace, pgtype.UUID) error{
		"typed": func(ctx context.Context, svc *Service, ws identity.Workspace, skillID pgtype.UUID) error {
			_, err := svc.CreateTestCase(ctx, ws, skillID, "n", "p")
			return err
		},
		"confirmed in creation": func(ctx context.Context, svc *Service, ws identity.Workspace, skillID pgtype.UUID) error {
			return pgx.BeginFunc(ctx, svc.Pool, func(tx pgx.Tx) error {
				_, err := svc.CreateTestCaseWithCriteria(ctx, tx, ws, skillID, ConfirmedTestCase{Name: "n", Prompt: "p"})
				return err
			})
		},
		"saved from a run": func(ctx context.Context, svc *Service, ws identity.Workspace, skillID pgtype.UUID) error {
			_, err := (&RunTestCases{Lab: svc}).createFromSnapshot(ctx, ws.ID, snapshotDraft{
				skillID: skillID, name: "n", prompt: "p", snap: Snapshot{AcceptanceCriteria: []byte("[]")},
			})
			return err
		},
	}
	for path, create := range paths {
		for _, tc := range []struct {
			name string
			held int
			want error
		}{
			{"49 held", 49, nil},
			{"50 held", 50, ErrSkillFull},
			{"51 held from before the limit", 51, ErrSkillFull},
		} {
			t.Run(path+"/"+tc.name, func(t *testing.T) {
				ws, skillID := seedWorkspaceWithSkill(t)
				svc := testCaseServiceWithSkill(pool, ws, skillID)
				seedCases(t, pool, ws.ID, skillID, tc.held)

				if err := create(t.Context(), svc, ws, skillID); !errors.Is(err, tc.want) {
					t.Fatalf("err = %v, want %v", err, tc.want)
				}
			})
		}
	}
}

func TestADeletedCaseMakesRoomAgain(t *testing.T) {
	pool := requireTestLabDB(t)
	ws, skillID := seedWorkspaceWithSkill(t)
	svc := testCaseServiceWithSkill(pool, ws, skillID)
	seedCases(t, pool, ws.ID, skillID, 49)
	last, err := svc.CreateTestCase(t.Context(), ws, skillID, "n", "p")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.DeleteTestCase(t.Context(), ws, last.ID); err != nil {
		t.Fatal(err)
	}

	if _, err := svc.CreateTestCase(t.Context(), ws, skillID, "n", "p"); err != nil {
		t.Fatalf("create after delete: %v", err)
	}
}

func TestASecondCreateAtFortyNineWaitsForTheFirstAndIsRefused(t *testing.T) {
	pool := requireTestLabDB(t)
	ws, skillID := seedWorkspaceWithSkill(t)
	registrySvc := &registry.Service{Pool: pool}
	svc := &Service{Pool: pool, LockLiveSkillForCreate: func(ctx context.Context, tx pgx.Tx, workspaceID, id pgtype.UUID) (bool, error) {
		_, found, err := registrySvc.LockLiveWorkspaceSkill(ctx, tx, workspaceID, id)
		return found, err
	}}
	seedCases(t, pool, ws.ID, skillID, 49)
	first, err := pool.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = first.Rollback(context.Background()) }()
	if _, err := svc.CreateTestCaseWithCriteria(t.Context(), first, ws, skillID, ConfirmedTestCase{Name: "n", Prompt: "p"}); err != nil {
		t.Fatal(err)
	}

	second := make(chan error, 1)
	go func() {
		_, err := svc.CreateTestCase(t.Context(), ws, skillID, "n", "p")
		second <- err
	}()
	select {
	case err := <-second:
		t.Fatalf("the second create did not wait for the first: %v", err)
	case <-time.After(100 * time.Millisecond):
	}
	if err := first.Commit(t.Context()); err != nil {
		t.Fatal(err)
	}

	if err := <-second; !errors.Is(err, ErrSkillFull) {
		t.Fatalf("second create = %v, want ErrSkillFull", err)
	}
}
