package run

import (
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"
)

func searchProofGateway(t *testing.T) *Gateway {
	t.Helper()
	endpoint := os.Getenv("SKILLHUB_TEST_SEARCH_GATEWAY_URL")
	if endpoint == "" {
		if os.Getenv("SKILLHUB_REQUIRE_SEARCH_GATEWAY") == "1" {
			t.Fatal("the local fake-provider search gateway is required")
		}
		t.Skip("SKILLHUB_TEST_SEARCH_GATEWAY_URL selects the local gateway with an isolated fake search provider; no paid provider is used")
	}
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "http" || u.Hostname() != "127.0.0.1" {
		t.Fatal("search proof requires the disposable local gateway on 127.0.0.1")
	}
	return NewGateway(GatewayConfig{AdminBaseURL: endpoint, SandboxBaseURL: endpoint,
		AdminKey: "sk-local-search-proof-master", Model: "trial-model", HTTP: &http.Client{Timeout: 10 * time.Second}})
}

func searchProofCall(t *testing.T, gateway *Gateway, token, tool string) (int, http.Header, []byte) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, gateway.sandboxBaseURL+"/v1/search/"+tool,
		strings.NewReader(`{"query":"local source proof","max_results":1}`))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	response, err := gateway.client.Do(req)
	if err != nil {
		t.Fatal("local search request failed")
	}
	defer response.Body.Close()
	body, err := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if err != nil {
		t.Fatal(err)
	}
	return response.StatusCode, response.Header, body
}

func TestRealGatewayRefusesSearchToEveryIssuedKey(t *testing.T) {
	gateway := searchProofGateway(t)
	code, _, body := searchProofCall(t, gateway, gateway.adminKey, "skillhub-web-search")
	if code != http.StatusOK || !strings.Contains(string(body), "https://example.test/checked-source") {
		t.Fatalf("the operator's own key cannot reach the local search backend, so a refusal below proves nothing: HTTP %d", code)
	}
	assertOtherKeysCannotSearch(t, gateway)
}

func assertOtherKeysCannotSearch(t *testing.T, gateway *Gateway) {
	t.Helper()
	terms := CreationKeyTerms{TTL: 2 * time.Minute, Model: "trial-model"}
	runKey, runErr := gateway.Issue(t.Context(), "search-proof-run", "ordinary-run", AttemptKeyTerms{TTL: 2 * time.Minute})
	creationKey, creationErr := gateway.IssueCreationForModel(t.Context(), "session", "creation-proof", terms)
	agentKey, agentErr := gateway.IssueAgentRun(t.Context(), "agent-proof", terms)
	if runErr != nil || creationErr != nil || agentErr != nil {
		t.Fatal("could not issue the negative-control keys")
	}
	for _, grant := range []*ModelGatewayGrant{runKey, creationKey, agentKey} {
		if code, _, _ := searchProofCall(t, gateway, grant.VirtualKey, "skillhub-web-search"); code != http.StatusForbidden {
			t.Errorf("a key without explicit search permission reached the provider: HTTP %d", code)
		}
		assertNativeSearchDenied(t, gateway, grant.VirtualKey)
	}
	assertModelCallStillWorks(t, gateway, runKey.VirtualKey)
}

func assertNativeSearchDenied(t *testing.T, gateway *Gateway, token string) {
	t.Helper()
	for _, probe := range []struct{ path, body string }{
		{"/v1/responses", `{"model":"trial-model","input":"local native search probe","tools":[{"type":"web_search_preview"}]}`},
		{"/v1/responses", `{"model":"trial-model","input":"local native search probe","tools":[{"type":"web_search"}],"guardrails":[]}`},
		{"/v1/chat/completions", `{"model":"trial-model","messages":[{"role":"user","content":"local native search probe"}],"web_search_options":{}}`},
		{"/v1/chat/completions", `{"model":"trial-model","messages":[{"role":"user","content":"local native search probe"}],"web_search_options":{},"guardrails":[]}`},
		{"/v1/messages", `{"model":"trial-model","max_tokens":8,"messages":[{"role":"user","content":"local native search probe"}],"tools":[{"name":"web_search","type":"web_search_20250305","max_uses":1}]}`},
	} {
		code, body := modelProofResponse(t, gateway, token, probe.path, probe.body)
		droppedOption := strings.Contains(probe.body, "web_search_options") && strings.Contains(string(body), "local model proof")
		if code != http.StatusForbidden && !strings.Contains(string(body), "not allowed to access search tool") && !droppedOption {
			t.Errorf("an ungranted key requested native search on %s: HTTP %d", probe.path, code)
		}
	}
}

func assertModelCallStillWorks(t *testing.T, gateway *Gateway, token string) {
	t.Helper()
	for _, body := range []string{
		`{"model":"trial-model","messages":[{"role":"user","content":"local model proof"}],"max_tokens":8}`,
		`{"model":"trial-model","messages":[{"role":"user","content":"local model proof"}],"tools":[{"type":"function","function":{"name":"format_result","parameters":{"type":"object","properties":{}}}}],"max_tokens":8}`,
	} {
		if code, _ := modelProofResponse(t, gateway, token, "/v1/chat/completions", body); code != http.StatusOK {
			t.Fatalf("the search guard also disabled an ordinary model call: HTTP %d", code)
		}
	}
}

func modelProofResponse(t *testing.T, gateway *Gateway, token, path, body string) (int, []byte) {
	t.Helper()
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, gateway.sandboxBaseURL+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("anthropic-version", "2023-06-01")
	response, err := gateway.client.Do(req)
	if err != nil {
		t.Fatal("local model API probe failed")
	}
	defer response.Body.Close()
	responseBody, err := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if err != nil {
		t.Fatal(err)
	}
	return response.StatusCode, responseBody
}
