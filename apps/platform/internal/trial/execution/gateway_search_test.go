package run

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"
)

func TestOrdinaryRunCreationAndAgentKeysExplicitlyGrantNoSearchTool(t *testing.T) {
	for _, entry := range []string{"trial", "creation", "platform agent"} {
		t.Run(entry, func(t *testing.T) {
			server := gatewayAnsweringTeamCreation(t, http.StatusOK, `{}`)
			var err error
			switch entry {
			case "trial":
				_, err = server.gateway.Issue(context.Background(), "run", "attempt", AttemptKeyTerms{TTL: time.Minute})
			case "creation":
				_, err = server.gateway.IssueCreationForModel(context.Background(), "session", "attempt", CreationKeyTerms{TTL: time.Minute, Model: "creation"})
			case "platform agent":
				_, err = server.gateway.IssueAgentRun(context.Background(), "agent", CreationKeyTerms{TTL: time.Minute, Model: "agent"})
			}
			if err != nil {
				t.Fatal(err)
			}
			encoded, _ := json.Marshal(server.keyRequests[0]["object_permission"])
			if string(encoded) != `{"search_tools":[]}` {
				t.Fatalf("an ordinary key did not explicitly deny search: %s", encoded)
			}
		})
	}
}
