-- name: InsertAuditEvent :exec
INSERT INTO audit_events (actor_user_id, actor_agent_id, workspace_id, action, resource_type, resource_id, metadata)
VALUES ($1, $2, $3, $4, $5, $6, $7);

-- name: ListWorkspaceAuditEvents :many
SELECT * FROM audit_events
WHERE workspace_id = $1 AND action = ANY(@actions::text[])
ORDER BY created_at DESC, id DESC
LIMIT $2;

-- name: ListPlatformAuditEvents :many
SELECT * FROM audit_events
WHERE (action = ANY(@actions::text[])
   OR (action = ANY(@scoped_actions::text[]) AND metadata->>'scope' = @scope::text))
  AND (sqlc.narg('before_at')::timestamptz IS NULL
       OR (created_at, id) < (sqlc.narg('before_at')::timestamptz, sqlc.narg('before_id')::bigint))
ORDER BY created_at DESC, id DESC
LIMIT @page_limit OFFSET @page_offset;

-- name: DeleteExpiredAuditEvents :execrows
DELETE FROM audit_events WHERE created_at < $1;

-- name: LockAccountLifecycle :one
SELECT deleted_at, purge_started_at, deletion_requested_at, purge_attempted_at, erasure_expedited_at
FROM users WHERE id = $1 FOR UPDATE;

-- name: SaveAccountDeletionRequest :one
UPDATE users
SET deletion_requested_at = sqlc.narg(deletion_requested_at),
    purge_attempted_at = sqlc.narg(purge_attempted_at),
    erasure_expedited_at = sqlc.narg(erasure_expedited_at),
    updated_at = now()
WHERE id = @id AND deleted_at IS NULL AND purge_started_at IS NULL
RETURNING *;

-- name: ListAccountsPastGrace :many
WITH candidates AS (
    SELECT pending.id FROM users pending
    WHERE pending.deleted_at IS NULL
      AND pending.deletion_requested_at IS NOT NULL
      AND (pending.deletion_requested_at <= sqlc.arg(cutoff) OR pending.erasure_expedited_at IS NOT NULL)
	  AND (pending.purge_attempted_at IS NULL OR pending.purge_attempted_at < now() - @claim_lease::interval)
    ORDER BY pending.purge_attempted_at NULLS FIRST, pending.purge_attempted_at,
             pending.deletion_requested_at, pending.id
    LIMIT @batch_size FOR UPDATE SKIP LOCKED
)
UPDATE users u SET purge_attempted_at = now()
FROM candidates c WHERE u.id = c.id
RETURNING u.id;

-- name: MarkAccountPurgeStarted :execrows
UPDATE users SET purge_started_at = coalesce(purge_started_at, now()), updated_at = now()
WHERE id = @id AND deleted_at IS NULL AND (deletion_requested_at <= @cutoff OR erasure_expedited_at IS NOT NULL);

-- name: ListWorkspaceDatasetObjectKeys :many
SELECT d.object_key FROM datasets d WHERE d.workspace_id = $1
UNION
SELECT i.object_key FROM dataset_object_cleanup_intents i WHERE i.workspace_id = $1;

-- name: LockAccountWorkspaceObjects :exec
SELECT pg_advisory_lock(hashtextextended('workspace-objects:' || (sqlc.arg(workspace_id)::uuid)::text, 0));

-- name: UnlockAccountWorkspaceObjects :one
SELECT pg_advisory_unlock(hashtextextended('workspace-objects:' || (sqlc.arg(workspace_id)::uuid)::text, 0));

-- name: ListWorkspaceRunArtifactObjectKeys :many
SELECT object_key FROM artifacts
WHERE artifacts.workspace_id = sqlc.arg(workspace_id)::uuid AND kind = 'run_output'
UNION
SELECT object_key FROM run_artifact_upload_intents
WHERE workspace_id = sqlc.arg(workspace_id)::uuid;

-- name: ListWorkspaceRunAttemptIDs :many
SELECT a.run_id, a.id
FROM runs r
JOIN run_attempts a ON a.run_id = r.id AND a.workspace_id = r.workspace_id
WHERE r.workspace_id = sqlc.arg(workspace_id)::uuid;

-- name: ListWorkspaceDownloadArtifactObjectKeys :many
SELECT object_key FROM artifacts
WHERE workspace_id = sqlc.arg(workspace_id)::uuid AND kind = 'download_package'
UNION
SELECT object_key FROM download_object_cleanup_intents
WHERE workspace_id = sqlc.arg(workspace_id)::uuid;

-- name: DeleteWorkspaceDatasets :many
WITH cleanup_intents AS (
    DELETE FROM dataset_object_cleanup_intents i WHERE i.workspace_id = $1
)
DELETE FROM datasets d WHERE d.workspace_id = $1
RETURNING d.id;

-- name: DeleteWorkspaceTestCases :execrows
DELETE FROM test_cases
WHERE workspace_id = @workspace_id AND id = ANY(@test_case_ids::uuid[]);

-- name: DeleteWorkspaceRunArtifacts :many
WITH cleanup_intents AS (
    DELETE FROM run_artifact_upload_intents
    WHERE workspace_id = sqlc.arg(workspace_id)::uuid
)
DELETE FROM artifacts
WHERE workspace_id = sqlc.arg(workspace_id)::uuid AND kind = 'run_output'
RETURNING id;

-- name: DeleteWorkspaceDownloadArtifacts :many
WITH cleanup_intents AS (
    DELETE FROM download_object_cleanup_intents
    WHERE workspace_id = sqlc.arg(workspace_id)::uuid
)
DELETE FROM artifacts
WHERE workspace_id = sqlc.arg(workspace_id)::uuid AND kind = 'download_package'
RETURNING id;

-- name: ListWorkspacePurgeCandidates :many
SELECT sk.id,
       COALESCE((SELECT array_agg(v.id) FROM skill_versions v WHERE v.skill_id = sk.id),
                '{}')::uuid[] AS version_ids
FROM skills sk
WHERE sk.workspace_id = $1;

-- name: ListSkillsPastDeletionGrace :many
SELECT sk.id,
       COALESCE((SELECT array_agg(v.id) FROM skill_versions v WHERE v.skill_id = sk.id),
                '{}')::uuid[] AS version_ids
FROM skills sk
WHERE sk.deleted_at IS NOT NULL AND sk.deleted_at <= @cutoff::timestamptz
ORDER BY sk.deleted_at, sk.id;

-- name: CountSkillsWaitingForDeletionGrace :one
SELECT count(*)::bigint FROM skills WHERE deleted_at > @cutoff::timestamptz;

-- name: PurgeSkillsByID :execrows
WITH purgeable AS (
    SELECT sk.id FROM skills sk
    WHERE sk.id = ANY(@skill_ids::uuid[])
      AND (sqlc.narg(cutoff)::timestamptz IS NULL
           OR (sk.deleted_at IS NOT NULL AND sk.deleted_at <= sqlc.narg(cutoff)::timestamptz))
),
enqueued AS (
    INSERT INTO object_collection_queue (object_key)
    SELECT DISTINCT v.package_object_key
    FROM skill_versions v
    WHERE v.skill_id IN (SELECT id FROM purgeable)
      AND v.package_object_key <> ''
    ON CONFLICT (object_key) DO NOTHING
),
versions AS (
    DELETE FROM skill_versions WHERE skill_id IN (SELECT id FROM purgeable)
)
DELETE FROM skills WHERE id IN (SELECT id FROM purgeable);

-- name: RetireRemainingWorkspaceSkills :many
UPDATE skills SET deleted_at = now(), updated_at = now()
WHERE workspace_id = @workspace_id AND deleted_at IS NULL
RETURNING id;

-- name: EraseSkillContent :execrows
WITH erased AS (
    UPDATE skill_versions
    SET manifest = '{}'::jsonb, source_id = NULL, content_erased_at = now()
    WHERE skill_id = ANY(@skill_ids::uuid[]) AND content_erased_at IS NULL
    RETURNING package_object_key
),
enqueued AS (
    INSERT INTO object_collection_queue (object_key)
    SELECT DISTINCT package_object_key FROM erased WHERE package_object_key <> ''
    ON CONFLICT (object_key) DO NOTHING
)
UPDATE skills SET summary = NULL, deleted_at = coalesce(deleted_at, now()), updated_at = now()
WHERE id = ANY(@skill_ids::uuid[]);

-- name: ListCollectableObjects :many
SELECT object_key FROM object_collection_queue q
WHERE NOT EXISTS (
    SELECT 1 FROM skill_versions v WHERE v.package_object_key = q.object_key AND v.content_erased_at IS NULL
)
ORDER BY enqueued_at
LIMIT @row_limit::int;

-- name: DeleteObjectCollectionEntry :exec
DELETE FROM object_collection_queue WHERE object_key = $1;

-- name: DropReferencedCollectionEntries :execrows
DELETE FROM object_collection_queue q
WHERE EXISTS (
    SELECT 1 FROM skill_versions v WHERE v.package_object_key = q.object_key AND v.content_erased_at IS NULL
);

-- name: CountCollectableObjects :one
SELECT count(*)::bigint FROM object_collection_queue;

-- name: ListWorkspaceSkillSourceIDs :many
SELECT id FROM skill_sources WHERE workspace_id = $1;

-- name: DeleteSkillSources :execrows
DELETE FROM skill_sources WHERE workspace_id = @workspace_id AND id = ANY(@source_ids::uuid[]);

-- name: DeleteUserIdentities :execrows
DELETE FROM user_identities WHERE user_id = $1;

-- name: DeleteUserSessions :execrows
DELETE FROM sessions WHERE user_id = $1;

-- name: AnonymizeWorkspacesByOwner :execrows
UPDATE workspaces SET name = @name, updated_at = now()
WHERE owner_user_id = @owner_user_id;

-- name: AnonymizeUser :one
UPDATE users
SET email = @email,
    display_name = @display_name,
    deleted_at = now(),
    updated_at = now()
WHERE id = @id AND deleted_at IS NULL
RETURNING *;

-- name: LockSkillForOperatorWrite :one
SELECT * FROM skills
WHERE id = $1 AND deleted_at IS NULL
FOR UPDATE;

-- name: LockSkillForOperatorHold :one
SELECT * FROM skills
WHERE id = $1
FOR UPDATE;

-- name: ListSkillsUnderOperatorHold :many
SELECT id FROM skills
WHERE id = ANY(@skill_ids::uuid[])
  AND ((takedown_at IS NOT NULL AND takedown_by = 'operator') OR access_restriction IS NOT NULL);

-- name: SetSkillRedistribution :exec
UPDATE skills SET redistribution = $2, updated_at = now()
WHERE id = $1 AND workspace_id = $3 AND deleted_at IS NULL;

-- name: SetSkillCuration :exec
UPDATE skills SET curation_tier = $2, curated_version_id = $3, updated_at = now()
WHERE id = $1 AND workspace_id = $4 AND deleted_at IS NULL;

-- name: SetSkillAccessRestriction :exec
UPDATE skills SET access_restriction = $2, updated_at = now()
WHERE id = $1 AND workspace_id = $3;

-- name: SetSkillTakedown :one
UPDATE skills SET takedown_at = now(), takedown_reason = @takedown_reason, takedown_by = @takedown_by, updated_at = now()
WHERE id = @id AND workspace_id = @workspace_id
  AND (takedown_at IS NULL OR (takedown_by = 'owner' AND @takedown_by::text = 'operator'))
RETURNING *;

-- name: RestoreSkill :one
UPDATE skills SET takedown_at = NULL, takedown_reason = NULL, takedown_by = NULL, updated_at = now()
WHERE id = $1 AND workspace_id = $2 AND takedown_at IS NOT NULL
RETURNING *;

-- name: ListSourcesToCheck :many
SELECT id, workspace_id, source_url, source_ref, unavailable_since, content_hash, content_changed_at
FROM skill_sources
WHERE source_type = 'git' AND source_url IS NOT NULL
ORDER BY last_checked_at NULLS FIRST
LIMIT $1;

-- name: MarkSourceChecked :exec
UPDATE skill_sources
SET last_checked_at = now(),
    unavailable_since = @unavailable_since,
    content_changed_at = @content_changed_at
WHERE id = @id;

-- name: CountPlatformAuditEventsByDay :many
SELECT (created_at AT TIME ZONE 'UTC')::date AS day, action, count(*)::bigint AS events
FROM audit_events
WHERE created_at >= @since::timestamptz
  AND (action = ANY(@actions::text[])
       OR (action = ANY(@scoped_actions::text[]) AND metadata->>'scope' = @scope::text))
GROUP BY 1, 2
ORDER BY 1, 2;

-- name: CountExpiredAuditEvents :one
SELECT count(*)::bigint FROM audit_events WHERE created_at < $1;

-- name: CountAccountsPastGrace :one
SELECT count(*)::bigint FROM users
WHERE deleted_at IS NULL
  AND deletion_requested_at IS NOT NULL
  AND deletion_requested_at <= sqlc.arg(cutoff)
  AND (purge_attempted_at IS NULL OR purge_attempted_at < now() - @claim_lease::interval);

-- name: CountSkillsPastDeletionGrace :one
SELECT count(*)::bigint FROM skills
WHERE deleted_at IS NOT NULL AND deleted_at <= @cutoff::timestamptz;

-- name: CountUnreferencedCollectableObjects :one
SELECT count(*)::bigint FROM object_collection_queue q
WHERE NOT EXISTS (
    SELECT 1 FROM skill_versions v WHERE v.package_object_key = q.object_key AND v.content_erased_at IS NULL
);

-- name: CountSourcesToCheck :one
SELECT count(*)::bigint FROM skill_sources
WHERE source_type = 'git' AND source_url IS NOT NULL;
