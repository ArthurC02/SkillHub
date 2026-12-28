COMMENT ON COLUMN skill_sources.source_type IS
    'git (fetched from a repository URL, or a catalogue upload whose repository address and commit an operator recorded afterwards), upload (supplied directly rather than fetched: a zip archive, a saved edit or an applied improvement; no URL), or generated (written by the platform from a task description, including interactive creation).';
COMMENT ON COLUMN skill_sources.source_ref IS
    'The commit SHA or tag the package was fetched at or packed from; NULL for uploads, which have no source revision.';
