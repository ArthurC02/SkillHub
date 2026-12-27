-- name: CreateCreationSession :one
INSERT INTO creation_sessions(id,workspace_id,state,revision,snapshot,expires_at)
VALUES($1,$2,$3,1,$4,$5) RETURNING *;

-- name: GetCreationSession :one
SELECT * FROM creation_sessions WHERE id=$1 AND workspace_id=$2;

-- name: SummarizeCreationCosts :one
WITH observed AS (
    SELECT snapshot #> '{snapshot,spent_usd}' AS spent,
           snapshot #> '{snapshot,reserved_usd}' AS reserved,
           snapshot #> '{snapshot,usage_unknown}' AS usage_unknown
    FROM creation_sessions
    WHERE created_at >= @since::timestamptz AND created_at < @until::timestamptz
      AND expires_at > @until::timestamptz
), amounts AS (
    SELECT CASE WHEN jsonb_typeof(spent) = 'number' THEN (spent #>> '{}')::numeric END AS spent,
           CASE WHEN jsonb_typeof(reserved) = 'number' THEN (reserved #>> '{}')::numeric END AS reserved,
           usage_unknown
    FROM observed
), classified AS (
    SELECT spent, CASE
        WHEN spent IS NULL OR reserved IS NULL OR spent < 0 OR reserved < 0
          OR greatest(spent, reserved) > 1.7976931348623157e308
          OR usage_unknown IS DISTINCT FROM 'false'::jsonb THEN 'unknown'
        WHEN reserved > 0 THEN 'unsettled'
        ELSE 'known' END AS coverage
    FROM amounts
)
SELECT count(*) FILTER (WHERE coverage = 'known')::bigint AS known,
       count(*) FILTER (WHERE coverage = 'unsettled')::bigint AS unsettled,
       count(*) FILTER (WHERE coverage = 'unknown')::bigint AS unknown,
       coalesce(sum(spent) FILTER (WHERE coverage = 'known'), 0)::double precision AS known_usd,
       coalesce(max(spent) FILTER (WHERE coverage = 'known'), 0)::double precision AS max_known_usd
FROM classified;

-- name: GetCreationSessionLiveness :one
SELECT state, expires_at, revision FROM creation_sessions WHERE id=$1 AND workspace_id=$2;

-- name: LockCreationSession :one
SELECT * FROM creation_sessions WHERE id=$1 AND workspace_id=$2 FOR UPDATE;

-- name: ListCreationSessions :many
SELECT * FROM creation_sessions WHERE workspace_id = @workspace_id AND expires_at > now()
ORDER BY updated_at DESC LIMIT @page_size;

-- name: ListCreationActivityFacts :many
SELECT id, state, coalesce(snapshot->'snapshot'->>'pending_action', '')::text AS pending_action, updated_at
FROM creation_sessions
WHERE workspace_id = @workspace_id AND expires_at > now()
ORDER BY updated_at DESC, id;

-- name: ListCreationSessionsForVersion :many
SELECT * FROM creation_sessions
WHERE workspace_id = @workspace_id
  AND expires_at > now()
  AND snapshot #>> '{snapshot,candidate,version_id}' = @version_id::text
ORDER BY updated_at DESC, id DESC
LIMIT @page_size;

-- name: AdvanceCreationSession :one
UPDATE creation_sessions SET state=sqlc.arg(state),snapshot=sqlc.arg(snapshot),
 revision=revision+1,updated_at=now()
WHERE id=sqlc.arg(id) AND workspace_id=sqlc.arg(workspace_id)
 AND revision=sqlc.arg(expected_revision) RETURNING *;

-- name: AppendCreationEvent :exec
INSERT INTO creation_session_events(session_id,workspace_id,revision,event_type,state,trace_details)
VALUES(@session_id,@workspace_id,@revision,@event_type,@state::text,sqlc.narg(trace_details));

-- name: ListCreationTraceEvents :many
SELECT revision, event_type, state, created_at, trace_details
FROM creation_session_events
WHERE session_id = @session_id AND workspace_id = @workspace_id
  AND revision > @after_revision AND revision <= @through_revision
ORDER BY revision
LIMIT @page_size;

-- name: CreationTraceCoverage :one
SELECT count(*)::bigint AS total_events,
       count(*) FILTER (WHERE trace_details IS NULL)::bigint AS details_missing,
       coalesce(min(revision), 0)::bigint AS first_revision,
       coalesce(max(revision), 0)::bigint AS last_revision
FROM creation_session_events
WHERE session_id = @session_id AND workspace_id = @workspace_id
  AND revision <= @through_revision;

-- name: InsertCreationReceipt :one
INSERT INTO creation_receipts(id,session_id,workspace_id,kind,status,expected_revision,request_hash,result)
VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *;

-- name: GetCreationReceipt :one
SELECT * FROM creation_receipts WHERE id=$1 AND session_id=$2 AND workspace_id=$3;

-- name: ClaimCreationReceipt :one
UPDATE creation_receipts SET status='running'
WHERE id=$1 AND session_id=$2 AND workspace_id=$3 AND status='queued' RETURNING *;

-- name: FinishCreationReceipt :execrows
UPDATE creation_receipts SET status=sqlc.arg(status),result=sqlc.arg(result),
 usage=sqlc.arg(usage),finished_at=now()
WHERE id=sqlc.arg(id) AND session_id=sqlc.arg(session_id) AND workspace_id=sqlc.arg(workspace_id);

-- name: PurgeCreationWorkspace :exec
DELETE FROM creation_sessions WHERE workspace_id=$1;

-- name: DeleteExpiredCreationSessions :execrows
DELETE FROM creation_sessions WHERE expires_at <= now();

-- name: ListStalledCreationSessions :many
SELECT * FROM creation_sessions
WHERE state = ANY(@states::text[]) AND updated_at < @stalled_before
ORDER BY updated_at LIMIT @batch_size;

-- name: CreationSessionRevisions :many
SELECT id, workspace_id, revision
FROM creation_sessions
WHERE id = ANY(@session_ids::uuid[]) AND workspace_id = ANY(@workspace_ids::uuid[])
  AND expires_at > now();
