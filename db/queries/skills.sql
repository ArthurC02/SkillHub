-- name: CreateSkill :one
INSERT INTO skills (workspace_id, name, summary, forked_from_skill_id, forked_from_version_id,
                    access_restriction, redistribution, category, category_source)
VALUES (@workspace_id, @name, @summary, @forked_from_skill_id, @forked_from_version_id,
        @access_restriction, @redistribution, sqlc.narg('category')::text, sqlc.narg('category_source')::text)
RETURNING *;

-- name: GetSkill :one
SELECT * FROM skills
WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL;

-- name: ListSkillsByIDs :many
SELECT * FROM skills
WHERE id = ANY(@ids::uuid[]) AND workspace_id = ANY(@workspace_ids::uuid[]) AND deleted_at IS NULL;

-- name: LockSkill :one
SELECT * FROM skills
WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL
FOR UPDATE;

-- name: LockSkillForFork :one
SELECT * FROM skills
WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL
FOR SHARE;

-- name: GetCatalogSkill :one
SELECT * FROM skills
WHERE id = @id AND workspace_id = ANY(@catalog_workspace_ids::uuid[]) AND deleted_at IS NULL;

-- name: GetCuratedAncestor :one
WITH RECURSIVE lineage AS (
    SELECT s.forked_from_skill_id AS ancestor_id, ARRAY[s.id] AS visited
    FROM skills s
    WHERE s.id = @skill_id AND s.workspace_id = @workspace_id AND s.deleted_at IS NULL
    UNION ALL
    SELECT a.forked_from_skill_id, l.visited || a.id
    FROM lineage l
    JOIN skills a ON a.id = l.ancestor_id
    WHERE NOT a.id = ANY(l.visited) AND a.forked_from_skill_id IS NOT NULL
)
SELECT a.id, a.workspace_id
FROM lineage l
JOIN skills a ON a.id = l.ancestor_id
WHERE a.workspace_id = ANY(@catalog_workspace_ids::uuid[]) AND a.deleted_at IS NULL
  AND NOT a.id = ANY(l.visited)
ORDER BY cardinality(l.visited)
LIMIT 1;

-- name: SoftDeleteSkill :one
UPDATE skills SET deleted_at = now(), updated_at = now()
WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL
RETURNING *;

-- name: UpdateSkillSummary :exec
UPDATE skills SET summary = $3, updated_at = now()
WHERE id = $1 AND workspace_id = $2;

-- name: SetSkillCategory :one
UPDATE skills
SET category = $3, category_source = $4, updated_at = now()
WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL
RETURNING *;

-- name: ListSkills :many
SELECT sqlc.embed(sk), ver.created_at AS verified_at, ver.source_id AS verified_source_id,
       COALESCE(ver.content_hash, '')::text AS newest_content_hash,
       count(*) OVER ()::bigint AS total_matches
FROM skills sk
LEFT JOIN LATERAL (
    SELECT v.created_at, v.source_id, v.content_hash
    FROM skill_line_versions v
    WHERE v.skill_id = sk.id
    ORDER BY v.version_number DESC
    LIMIT 1
) ver ON true
WHERE sk.workspace_id = @workspace_id AND sk.deleted_at IS NULL
ORDER BY sk.created_at DESC, sk.id DESC
LIMIT @row_limit::int OFFSET @row_offset::int;

-- name: CountListedSkills :one
SELECT count(*)::bigint FROM skills WHERE workspace_id = @workspace_id AND deleted_at IS NULL;

-- name: ListForkedFromVersions :many
SELECT v.id AS version_id, v.content_hash, v.created_at,
       anc.id AS skill_id, anc.workspace_id, anc.name, anc.deleted_at, anc.takedown_at,
       (NOT EXISTS (SELECT 1 FROM skill_line_versions later
                    WHERE later.skill_id = anc.id AND later.version_number > v.version_number))::bool AS still_newest
FROM skill_versions v
JOIN skills anc ON anc.id = v.skill_id
WHERE v.id = ANY(@version_ids::uuid[]);

-- name: CountSkillVersions :one
SELECT count(*) FROM skill_versions
WHERE skill_id = $1;

-- name: GetSkillSource :one
SELECT * FROM skill_sources
WHERE id = $1 AND workspace_id = $2;

-- name: GetSkillEnrichment :one
SELECT summary, enriched_summary, task_examples, tags, limitations,
       enrichment_status, enrichment_model, enrichment_prompt_version, enriched_at, latest_version_id
FROM search_documents
WHERE skill_id = $1 AND workspace_id = $2;

-- name: GetLiveSkillListingFacts :one
SELECT sk.redistribution, sk.category, sk.category_source, sk.curation_tier, sk.curated_version_id,
       ver.id AS latest_version_id, ver.created_at AS verified_at,
       COALESCE(ver.package_object_key, '')::text AS latest_package_object_key,
       COALESCE(ver.source_path, '')::text AS latest_source_path,
       COALESCE(cmp.capability, '')::text AS agent_capability,
       COALESCE(cmp.runtime, '')::text AS agent_runtime,
       COALESCE(cmp.runtime_image, '')::text AS agent_runtime_image,
       cmp.measured_at AS agent_measured_at
FROM skills sk
LEFT JOIN LATERAL (
    SELECT v.id, v.created_at, v.package_object_key, v.source_path
    FROM skill_line_versions v
    WHERE v.skill_id = sk.id
    ORDER BY v.version_number DESC
    LIMIT 1
) ver ON true
LEFT JOIN LATERAL (
    SELECT c.capability, c.runtime, c.runtime_image, c.measured_at
    FROM skill_runtime_compatibility c
    WHERE c.skill_version_id = ver.id
    ORDER BY c.measured_at DESC
    LIMIT 1
) cmp ON true
WHERE sk.id = $1 AND sk.deleted_at IS NULL AND sk.takedown_at IS NULL
FOR NO KEY UPDATE OF sk;

-- name: ListLiveSkillsForIndex :many
SELECT id, workspace_id, name, coalesce(summary, '')::text AS summary, redistribution
FROM skills
WHERE deleted_at IS NULL AND takedown_at IS NULL
ORDER BY id;

-- name: ListLiveSkillIDs :many
SELECT id FROM skills
WHERE id = ANY(sqlc.arg(skill_ids)::uuid[]) AND deleted_at IS NULL AND takedown_at IS NULL;

-- name: FindSkillsForGovernance :many
SELECT id, workspace_id, name, access_restriction, redistribution, takedown_at, takedown_reason, deleted_at
FROM skills
WHERE (id = sqlc.narg(skill_id)::uuid
       OR (sqlc.narg(skill_id)::uuid IS NULL AND name ILIKE '%' || @name_part::text || '%'))
ORDER BY created_at DESC, id
LIMIT @result_limit;

-- name: ListSkillForks :many
SELECT f.forked_from_skill_id::uuid AS source_id, f.id AS fork_id FROM skills f
WHERE f.forked_from_skill_id = ANY(@skill_ids::uuid[])
UNION
SELECT v.skill_id AS source_id, f.id AS fork_id FROM skills f
JOIN skill_versions v ON v.id = f.forked_from_version_id
WHERE v.skill_id = ANY(@skill_ids::uuid[]);

-- name: SkillsFromSameStoredPackage :many
SELECT id, name, source_path FROM (
    SELECT DISTINCT ON (sk.id) sk.id, sk.name, v.source_path
    FROM skills sk
    JOIN skill_versions v ON v.skill_id = sk.id
    WHERE v.package_object_key = @package_object_key
      AND sk.workspace_id = @workspace_id
      AND sk.id <> @excluded_skill_id
      AND sk.deleted_at IS NULL
      AND sk.takedown_at IS NULL
    ORDER BY sk.id, v.version_number DESC
) sibling
ORDER BY name;

-- name: ListLineageRestrictions :many
WITH RECURSIVE lineage AS (
    SELECT s.id AS skill_id, s.forked_from_skill_id AS ancestor_id, 1 AS depth
    FROM skills s
    WHERE s.id = ANY(@skill_ids::uuid[]) AND s.forked_from_skill_id IS NOT NULL
    UNION ALL
    SELECT l.skill_id, a.forked_from_skill_id, l.depth + 1
    FROM lineage l
    JOIN skills a ON a.id = l.ancestor_id
    WHERE a.forked_from_skill_id IS NOT NULL AND l.depth < 64
)
SELECT DISTINCT ON (l.skill_id) l.skill_id, a.access_restriction::text AS reason
FROM lineage l
JOIN skills a ON a.id = l.ancestor_id
WHERE a.access_restriction IS NOT NULL
ORDER BY l.skill_id, l.depth;
