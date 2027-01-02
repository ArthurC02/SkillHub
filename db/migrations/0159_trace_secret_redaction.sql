DROP TRIGGER trace_events_immutable ON trace_events;

CREATE TRIGGER trace_events_immutable
    BEFORE DELETE ON trace_events
    FOR EACH ROW EXECUTE FUNCTION enforce_immutable();

CREATE TRIGGER trace_events_immutable_update
    BEFORE UPDATE ON trace_events
    FOR EACH ROW WHEN (coalesce(current_setting('skillhub.redact', true), '') <> 'on')
    EXECUTE FUNCTION enforce_immutable();

CREATE TRIGGER trace_events_redaction_update
    BEFORE UPDATE ON trace_events
    FOR EACH ROW WHEN (coalesce(current_setting('skillhub.redact', true), '') = 'on')
    EXECUTE FUNCTION enforce_immutable('payload', 'masked_fields');
