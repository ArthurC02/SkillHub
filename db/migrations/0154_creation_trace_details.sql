ALTER TABLE creation_session_events ADD COLUMN trace_details jsonb;
ALTER TABLE creation_session_events
    ADD CONSTRAINT creation_trace_details_object CHECK (
        trace_details IS NULL OR (
            jsonb_typeof(trace_details) = 'object'
            AND octet_length(trace_details::text) <= 4096
        )
    );
COMMENT ON COLUMN creation_session_events.trace_details IS
    'Content-free owner observations at this revision; null means no retained detailed evidence, never a reconstructed snapshot.';
