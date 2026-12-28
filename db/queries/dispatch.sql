-- name: ListActiveDispatchHalts :many
SELECT * FROM dispatch_halts
WHERE lifted_at IS NULL
ORDER BY declared_at;

-- name: ListDispatchHaltsOverlapping :many
SELECT * FROM dispatch_halts
WHERE declared_at < @until::timestamptz AND (lifted_at IS NULL OR lifted_at > @since::timestamptz)
ORDER BY declared_at;

-- name: LockDispatchHaltTarget :exec
SELECT pg_advisory_xact_lock(hashtextextended('dispatch-halt:' || @provider::text, 0));

-- name: GetActiveDispatchHalt :one
SELECT * FROM dispatch_halts
WHERE provider = @provider AND lifted_at IS NULL AND (source = 'maintenance') = @maintenance::bool
FOR UPDATE;

-- name: LockDispatchHaltTargetShared :exec
SELECT pg_advisory_xact_lock_shared(hashtextextended('dispatch-halt:' || @provider::text, 0));

-- name: IsProviderUnderMaintenance :one
SELECT EXISTS (
    SELECT 1 FROM dispatch_halts
    WHERE provider = @provider AND source = 'maintenance' AND lifted_at IS NULL
);

-- name: GetProviderOpenWork :one
SELECT
    (SELECT count(*) FROM run_attempts a WHERE a.provider = @provider AND a.finished_at IS NULL)::int AS open_attempts,
    (SELECT count(DISTINCT r.id) FROM runs r
     JOIN run_attempts a ON a.run_id = r.id AND a.workspace_id = r.workspace_id
     WHERE a.provider = @provider AND a.provider_run_id IS NOT NULL
       AND r.cleanup_status <> 'cleaned')::int AS uncleaned_runs;

-- name: InsertDispatchHalt :one
INSERT INTO dispatch_halts (provider, source, reason, declared_by)
VALUES (@provider, @source, @reason, sqlc.narg(declared_by))
RETURNING *;

-- name: RedeclareDispatchHalt :one
UPDATE dispatch_halts
SET source = @source, reason = @reason, declared_by = sqlc.narg(declared_by), clear_rounds = @clear_rounds
WHERE id = @id AND lifted_at IS NULL
RETURNING *;

-- name: LiftDispatchHalt :one
UPDATE dispatch_halts
SET lifted_at = now(), lifted_by = sqlc.narg(lifted_by), lift_reason = @lift_reason
WHERE provider = @provider
  AND lifted_at IS NULL
  AND source = ANY (@sources::text[])
RETURNING *;

-- name: SetDispatchHaltClearRounds :one
UPDATE dispatch_halts
SET clear_rounds = clear_rounds + 1, last_clear_round_at = now()
WHERE provider = @provider AND lifted_at IS NULL AND source = ANY(@sources::text[])
  AND (last_clear_round_at IS NULL OR last_clear_round_at <= now() - make_interval(secs => @min_round_gap_seconds::float8))
RETURNING clear_rounds;
