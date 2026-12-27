package apiserver_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestSearchEvidenceIsStoredMaskedAndRemainsPrivate(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner := a.login(t, "private-search-trace")
	runID := seedRun(t, pool, owner.workspaceID, seedSkill(t, pool, owner.workspaceID, "search-trace"))
	payload := `{"tool_name":"mcp__skillhub__web_search","outcome":"succeeded","duration_ms":1,"search":{"query":"public fact sk-SEARCHCANARYAAAAAAAAAAAAAAAAAAAA","source_urls":["https://example.test/source?api_key=sk-SEARCHCANARYAAAAAAAAAAAAAAAAAAAA"],"cost_usd":null,"truncated":false}}`
	code, report := a.ingest(t, runID, 1, event(runID, 1, 1, "tool_call", payload))
	if code != http.StatusAccepted || report.Stored != 1 || report.Rejected != 0 {
		t.Fatalf("search evidence was not ingested: HTTP %d %+v", code, report)
	}
	code, view := owner.advancedTrace(t, runID)
	if code != http.StatusOK || len(view.Events) != 1 {
		t.Fatalf("private search trace = HTTP %d %+v", code, view)
	}
	stored := string(view.Events[0].Payload)
	var body struct {
		Search struct {
			Query      string          `json:"query"`
			SourceURLs []string        `json:"source_urls"`
			CostUSD    json.RawMessage `json:"cost_usd"`
		} `json:"search"`
	}
	if err := json.Unmarshal(view.Events[0].Payload, &body); err != nil || !strings.Contains(body.Search.Query, "public fact") || len(body.Search.SourceURLs) != 1 || !strings.Contains(body.Search.SourceURLs[0], "https://example.test/source") {
		t.Fatalf("search evidence was lost after masking: %s, %v", stored, err)
	}
	if strings.Contains(stored, "sk-SEARCHCANARY") || string(body.Search.CostUSD) != "null" {
		t.Fatalf("search trace exposed a secret or invented a cost: %s", stored)
	}
	other := a.login(t, "other-search-trace")
	if code, _ := other.advancedTrace(t, runID); code != http.StatusNotFound {
		t.Fatalf("another workspace read the search trace: HTTP %d", code)
	}
}
