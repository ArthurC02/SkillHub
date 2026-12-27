CREATE INDEX trace_events_runtime_search_time_idx
    ON trace_events (occurred_at)
    WHERE event_type = 'tool_call'
      AND source = 'sandbox'
      AND payload->>'tool_name' = 'mcp__skillhub__web_search';
