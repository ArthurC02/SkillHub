package trace

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func searchEvent(t *testing.T, search map[string]any) *Event {
	t.Helper()
	body, err := json.Marshal(map[string]any{
		"tool_name": "mcp__skillhub__web_search", "outcome": "succeeded", "duration_ms": 1, "search": search,
	})
	if err != nil {
		t.Fatal(err)
	}
	return eventWithPayload(TypeToolCall, string(body))
}

func TestSearchEvidenceRequiresExplicitBoundedFacts(t *testing.T) {
	for _, tc := range []struct {
		name   string
		change func(map[string]any)
		valid  bool
	}{
		{"known cost", func(m map[string]any) { m["cost_usd"] = .005 }, true},
		{"reported free call", func(m map[string]any) { m["cost_usd"] = 0 }, true},
		{"unknown cost", func(map[string]any) {}, true},
		{"query boundary", func(m map[string]any) { m["query"] = strings.Repeat("臺", 1000) }, true},
		{"query over boundary", func(m map[string]any) { m["query"] = strings.Repeat("臺", 1001) }, false},
		{"empty query", func(m map[string]any) { m["query"] = "" }, false},
		{"missing query", func(m map[string]any) { delete(m, "query") }, false},
		{"missing cost", func(m map[string]any) { delete(m, "cost_usd") }, false},
		{"negative cost", func(m map[string]any) { m["cost_usd"] = -.001 }, false},
		{"overflowing cost", func(m map[string]any) { m["cost_usd"] = json.Number("1e999") }, false},
		{"text cost", func(m map[string]any) { m["cost_usd"] = "unknown" }, false},
		{"missing sources", func(m map[string]any) { delete(m, "source_urls") }, false},
		{"null sources", func(m map[string]any) { m["source_urls"] = nil }, false},
		{"five sources", func(m map[string]any) { m["source_urls"] = []string{"a", "b", "c", "d", "e"} }, true},
		{"six sources", func(m map[string]any) { m["source_urls"] = []string{"a", "b", "c", "d", "e", "f"} }, false},
		{"URL boundary", func(m map[string]any) { m["source_urls"] = []string{strings.Repeat("u", 2048)} }, true},
		{"URL over boundary", func(m map[string]any) { m["source_urls"] = []string{strings.Repeat("u", 2049)} }, false},
		{"empty URL", func(m map[string]any) { m["source_urls"] = []string{""} }, false},
		{"missing truncation", func(m map[string]any) { delete(m, "truncated") }, false},
		{"unrecognized evidence", func(m map[string]any) { m["provider_key"] = "secret" }, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			search := map[string]any{"query": "public fact", "source_urls": []string{}, "cost_usd": nil, "truncated": false}
			tc.change(search)
			err := searchEvent(t, search).Validate()
			if tc.valid && err != nil {
				t.Fatalf("valid search evidence rejected: %v", err)
			}
			if !tc.valid && !errors.Is(err, ErrInvalid) {
				t.Fatalf("invalid search evidence accepted: %v", err)
			}
		})
	}
}

func TestSearchEvidenceCannotBeAttachedToAnUnrelatedTool(t *testing.T) {
	event := eventWithPayload(TypeToolCall, `{"tool_name":"Bash","outcome":"succeeded","duration_ms":1,"search":{"query":"fact","source_urls":[],"cost_usd":null,"truncated":false}}`)
	if err := event.Validate(); !errors.Is(err, ErrInvalid) {
		t.Fatalf("another tool acquired search evidence: %v", err)
	}
	if err := eventWithPayload(TypeToolCall, `{"tool_name":"Bash","outcome":"succeeded","duration_ms":1}`).Validate(); err != nil {
		t.Fatalf("an older tool event was rejected: %v", err)
	}
}

func TestStructuredSearchEvidenceIsMaskedWithoutInventingACost(t *testing.T) {
	secret := "private-search-token"
	event := searchEvent(t, map[string]any{
		"query": "public fact " + secret, "source_urls": []string{"https://example.test/?token=" + secret}, "cost_usd": nil, "truncated": false,
	})
	masked, err := (&Masker{Known: []string{secret}}).Mask(event.Payload)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(masked.Payload), secret) || !strings.Contains(string(masked.Payload), `"cost_usd":null`) {
		t.Fatalf("search exposed a secret or invented a cost: %s", masked.Payload)
	}
	if len(masked.Fields) != 2 {
		t.Fatalf("search masking did not cover query and source: %v", masked.Fields)
	}
}

func TestSearchEvidenceBoundariesMatchTheEventContract(t *testing.T) {
	var definition struct {
		Properties map[string]struct {
			MaxLength int `json:"maxLength"`
			MaxItems  int `json:"maxItems"`
			Items     struct {
				MaxLength int `json:"maxLength"`
			} `json:"items"`
		} `json:"properties"`
	}
	if err := json.Unmarshal(loadTraceEventSchema(t).Defs["searchEvidence"], &definition); err != nil {
		t.Fatal(err)
	}
	for _, limit := range []struct {
		name string
		max  int
		set  func(map[string]any, int)
	}{
		{"query", definition.Properties["query"].MaxLength, func(m map[string]any, n int) { m["query"] = strings.Repeat("臺", n) }},
		{"sources", definition.Properties["source_urls"].MaxItems, func(m map[string]any, n int) {
			urls := make([]string, n)
			for i := range urls {
				urls[i] = "https://example.test/source"
			}
			m["source_urls"] = urls
		}},
		{"URL", definition.Properties["source_urls"].Items.MaxLength, func(m map[string]any, n int) { m["source_urls"] = []string{strings.Repeat("u", n)} }},
	} {
		t.Run(limit.name, func(t *testing.T) {
			if limit.max < 1 {
				t.Fatal("the search contract does not define a positive boundary")
			}
			for _, extra := range []int{0, 1} {
				search := map[string]any{"query": "fact", "source_urls": []string{}, "cost_usd": nil, "truncated": false}
				limit.set(search, limit.max+extra)
				err := searchEvent(t, search).Validate()
				if extra == 0 && err != nil || extra == 1 && !errors.Is(err, ErrInvalid) {
					t.Fatalf("search contract boundary %s=%d extra=%d disagrees with the consumer: %v", limit.name, limit.max, extra, err)
				}
			}
		})
	}
}
