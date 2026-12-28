CREATE TABLE skill_version_suspensions (
    version_id   uuid PRIMARY KEY REFERENCES skill_versions (id) ON DELETE CASCADE,
    suspended_by uuid REFERENCES users (id) ON DELETE SET NULL,
    suspended_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX skill_version_suspensions_suspended_by_idx ON skill_version_suspensions (suspended_by)
    WHERE suspended_by IS NOT NULL;

COMMENT ON TABLE skill_version_suspensions IS
    'The Skill versions an operator stopped from being used by new Runs. The stop covers every version with the same content hash, so a fork of the version is stopped too; lifting it deletes the row.';
COMMENT ON COLUMN skill_version_suspensions.version_id IS
    'The version the operator named.';
COMMENT ON COLUMN skill_version_suspensions.suspended_by IS
    'The operator who stopped it; the reason is in the audit event. NULL once that account is purged.';
COMMENT ON COLUMN skill_version_suspensions.suspended_at IS
    'When the stop took effect.';

ALTER TABLE search_documents ADD COLUMN enriched_at timestamptz;

COMMENT ON COLUMN search_documents.enriched_at IS
    'When the model produced the enrichment this row holds. NULL until enriched, and for enrichments made before the time was recorded.';
