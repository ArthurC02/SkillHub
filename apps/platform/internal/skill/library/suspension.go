package registry

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
)

type VersionSuspension struct {
	VersionID     pgtype.UUID
	SkillID       pgtype.UUID
	WorkspaceID   pgtype.UUID
	VersionNumber int32
	WasSuspended  bool
}

func SuspendVersion(ctx context.Context, tx pgx.Tx, versionID, operator pgtype.UUID) (VersionSuspension, error) {
	version, err := versionForSuspension(ctx, tx, versionID)
	if err != nil {
		return VersionSuspension{}, err
	}
	added, err := gen.New(tx).SuspendSkillVersion(ctx, gen.SuspendSkillVersionParams{VersionID: versionID, SuspendedBy: operator})
	version.WasSuspended = added == 0
	return version, err
}

func LiftVersionSuspension(ctx context.Context, tx pgx.Tx, versionID, _ pgtype.UUID) (VersionSuspension, error) {
	version, err := versionForSuspension(ctx, tx, versionID)
	if err != nil {
		return VersionSuspension{}, err
	}
	removed, err := gen.New(tx).LiftSkillVersionSuspension(ctx, versionID)
	version.WasSuspended = removed > 0
	return version, err
}

func versionForSuspension(ctx context.Context, tx pgx.Tx, versionID pgtype.UUID) (VersionSuspension, error) {
	version, err := gen.New(tx).GetSkillVersionForSuspension(ctx, versionID)
	if errors.Is(err, pgx.ErrNoRows) {
		return VersionSuspension{}, ErrNotFound
	}
	return VersionSuspension{
		VersionID: version.ID, SkillID: version.SkillID, WorkspaceID: version.WorkspaceID, VersionNumber: version.VersionNumber,
	}, err
}

type GovernedVersion struct {
	ID            pgtype.UUID
	VersionNumber int32
	CreatedAt     pgtype.Timestamptz
	Suspended     bool
}

func VersionsForGovernance(ctx context.Context, db gen.DBTX, skillIDs []pgtype.UUID) (map[pgtype.UUID][]GovernedVersion, error) {
	rows, err := gen.New(db).ListVersionsForGovernance(ctx, skillIDs)
	if err != nil {
		return nil, err
	}
	versions := make(map[pgtype.UUID][]GovernedVersion, len(skillIDs))
	for _, row := range rows {
		versions[row.SkillID] = append(versions[row.SkillID], GovernedVersion{
			ID: row.ID, VersionNumber: row.VersionNumber, CreatedAt: row.CreatedAt, Suspended: row.Suspended,
		})
	}
	return versions, nil
}

func VersionSuspended(ctx context.Context, db gen.DBTX, workspaceID, versionID pgtype.UUID) (bool, error) {
	return gen.New(db).IsVersionContentSuspended(ctx, gen.IsVersionContentSuspendedParams{
		VersionID: versionID, WorkspaceID: workspaceID,
	})
}
