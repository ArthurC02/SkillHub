package apiserver_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/creation"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/integration/llmclient"
)

func captureCreationMCPTools(t *testing.T, s *creation.Service) <-chan []llmclient.CreationMCPTool {
	t.Helper()
	sent := make(chan []llmclient.CreationMCPTool, 2)
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req llmclient.CreationStepRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			t.Error(err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		sent <- req.AvailableMCPTools
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(creationModelAnswer(req))
	}))
	t.Cleanup(model.Close)
	s.LLM = creation.ModelOrNone(&llmclient.Client{BaseURL: model.URL})
	return sent
}

func readCreationMCPTools(t *testing.T, sent <-chan []llmclient.CreationMCPTool) []llmclient.CreationMCPTool {
	t.Helper()
	select {
	case tools := <-sent:
		return tools
	default:
		t.Fatal("the creation step did not reach the model")
		return nil
	}
}

func TestCreationModelReceivesOnlyActiveMCPDescriptionsAndRereadsAfterRetirement(t *testing.T) {
	a, s, _ := creationFixture(t)
	operator := a.login(t, freshName("creation-mcp-operator"))
	a.auth.Operators = map[string]bool{operator.userID: true}
	server := uniqueServer()
	active := addMCPTool(t, operator, server, "create_event")
	retired := addMCPTool(t, operator, server, "delete_event")
	retire := func(tool map[string]any) {
		status, body := operatorCall(t, operator, http.MethodPost, "/admin/mcp-tools/"+tool["id"].(string)+"/retire", `{"note":"no longer offered"}`)
		if status != http.StatusOK {
			t.Fatalf("retiring: %d %v", status, body)
		}
	}
	retire(retired)
	sent := captureCreationMCPTools(t, s)
	c := a.login(t, freshName("creation-mcp-author"))
	v := creationPost(t, c, "/creation-sessions", map[string]any{
		"id": creationID(t), "message": "整理會議資料並產出摘要", "budget_credits": 650,
	}, http.StatusOK)
	v = creationStep(t, s, v)
	first := readCreationMCPTools(t, sent)
	found := false
	for _, tool := range first {
		if tool.Reference == retired["reference"] {
			t.Fatalf("retired tool reached the model: %+v", tool)
		}
		if tool.Reference == active["reference"] {
			found = true
			if tool.Purpose != "Creates an event." || tool.Parameters != "title, start" {
				t.Fatalf("MCP description = %+v, want the stored purpose and parameter summary", tool)
			}
		}
	}
	if !found {
		t.Fatalf("the active MCP tool did not reach the model: %+v", first)
	}
	retire(active)
	v = creationAct(t, c, v, "confirm_brief")
	creationStep(t, s, v)
	for _, tool := range readCreationMCPTools(t, sent) {
		if tool.Reference == active["reference"] || tool.Reference == retired["reference"] {
			t.Fatalf("a retired tool reached the next model call: %+v", tool)
		}
	}
}
