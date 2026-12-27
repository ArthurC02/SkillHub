package run

import (
	"context"
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"reflect"
	"testing"
	"time"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/jackc/pgx/v5/pgtype"
)

func TestGatewaySpendIsReportedOnlyWhenEveryReturnedCostIsKnown(t *testing.T) {
	for _, tc := range []struct {
		name     string
		rows     string
		want     float64
		reported bool
		input    int
		output   int
		unknown  bool
	}{
		{"model and search", `[{"prompt_tokens":42,"completion_tokens":3,"spend":0.03},{"spend":0.005}]`, .035, true, 42, 3, false},
		{"unknown search", `[{"prompt_tokens":42,"completion_tokens":3,"spend":0.03},{"spend":null}]`, .03, false, 42, 3, true},
		{"unknown model", `[{"prompt_tokens":42,"completion_tokens":3,"spend":null},{"spend":0.005}]`, .005, false, 42, 3, true},
		{"free search", `[{"spend":0}]`, 0, true, 0, 0, false},
		{"no calls", `[]`, 0, false, 0, 0, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/spend/logs/v2" || r.URL.Query().Get("key_alias") != "skillhub-attempt-search-attempt" {
					t.Errorf("unexpected spend request: %s", r.URL)
				}
				_, _ = w.Write([]byte(`{"data":` + tc.rows + `,"total_pages":1}`))
			}))
			defer srv.Close()
			gateway := &Gateway{adminBaseURL: srv.URL, client: srv.Client()}
			got, err := gateway.Usage(t.Context(), "search-attempt", time.Now().Add(-time.Minute))
			if err != nil || got.CostReported != tc.reported || got.CostIncomplete != tc.unknown || math.Abs(got.ModelCostUSD-tc.want) > 1e-12 || got.Incomplete {
				t.Fatalf("gateway reported a partial cost as complete: got=%+v err=%v", got, err)
			}
			if got.InputTokens != tc.input || got.OutputTokens != tc.output {
				t.Fatalf("unknown cost changed the known token counts: %+v", got)
			}
		})
	}
}

func TestASearchGrantUsesTheSameScopedAttemptKeyAndBudget(t *testing.T) {
	server := gatewayAnsweringTeamCreation(t, http.StatusOK, `{}`)
	server.gateway.model = "trial-model"
	grant, err := server.gateway.Issue(t.Context(), "run", "attempt", AttemptKeyTerms{TTL: time.Minute, BudgetUSD: .12, TPMLimit: 1234, SearchAllowed: true})
	if err != nil {
		t.Fatal(err)
	}
	request := server.keyRequests[0]
	if grant.SearchTool != "skillhub-web-search" || grant.VirtualKey != "sk-virtual-test" || len(server.keyRequests) != 1 || request["max_budget"] != .12 || request["tpm_limit"] != float64(1234) || request["duration"] != "60s" || !reflect.DeepEqual(request["models"], []any{"trial-model"}) {
		t.Fatalf("search changed the attempt key or its existing brakes: grant=%+v request=%v", grant, request)
	}
	permission, _ := json.Marshal(request["object_permission"])
	teamPermission, _ := json.Marshal(server.teamsAsked[0]["object_permission"])
	if string(permission) != `{"search_tools":["skillhub-web-search"]}` || string(teamPermission) != string(permission) {
		t.Fatalf("search grant named a different or broader tool: key=%s team=%s", permission, teamPermission)
	}
}

func TestSearchGrantDoesNotRewriteAnExistingGatewayTeam(t *testing.T) {
	var paths []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		paths = append(paths, r.URL.Path)
		if r.URL.Path == "/team/new" {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":{"message":"team already exists"}}`))
			return
		}
		_, _ = w.Write([]byte(`{"key":"scoped-search-key"}`))
	}))
	defer srv.Close()
	gateway := &Gateway{adminBaseURL: srv.URL, client: srv.Client()}
	_, err := gateway.Issue(t.Context(), "run", "attempt", AttemptKeyTerms{TTL: time.Minute, SearchAllowed: true})
	if err != nil || !reflect.DeepEqual(paths, []string{"/team/new", "/key/generate"}) {
		t.Fatalf("the key issuer rewrote an existing team's permissions: paths=%v err=%v", paths, err)
	}
}

func TestAnUnknownSpendOnAnEarlierPageStaysUnknown(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") == "1" {
			_, _ = w.Write([]byte(`{"data":[{"prompt_tokens":9,"spend":null}],"total_pages":2}`))
			return
		}
		_, _ = w.Write([]byte(`{"data":[{"spend":0.005}],"total_pages":2}`))
	}))
	defer srv.Close()
	gateway := &Gateway{adminBaseURL: srv.URL, client: srv.Client()}
	got, err := gateway.Usage(t.Context(), "attempt", time.Now().Add(-time.Minute))
	if err != nil || got.CostReported || !got.CostIncomplete || got.Incomplete || got.InputTokens != 9 || got.ModelCostUSD != .005 {
		t.Fatalf("a later page hid the earlier unknown spend: %+v, %v", got, err)
	}
}

func TestRunSpendWaitsForEveryCallInEveryAttempt(t *testing.T) {
	for _, pending := range []bool{false, true} {
		t.Run(map[bool]string{false: "empty attempt", true: "incomplete attempt"}[pending], func(t *testing.T) {
			first := pgtype.UUID{Bytes: [16]byte{1}, Valid: true}
			second := pgtype.UUID{Bytes: [16]byte{2}, Valid: true}
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				rows := `[]`
				if r.URL.Query().Get("key_alias") == keyAlias("01000000-0000-0000-0000-000000000000") {
					rows = `[{"spend":0.03}]`
				} else if pending {
					rows = `[{"spend":0.005},{"spend":null}]`
				}
				_, _ = w.Write([]byte(`{"data":` + rows + `,"total_pages":1}`))
			}))
			defer srv.Close()
			service := &Service{Gateway: &Gateway{adminBaseURL: srv.URL, client: srv.Client()}}
			got := service.reportedSpend(t.Context(), gen.Run{}, []gen.RunAttempt{{ID: first}, {ID: second}})
			if pending && got != nil {
				t.Fatalf("an incomplete attempt made the whole run look settled: %v", *got)
			}
			if !pending && (got == nil || *got != .03) {
				t.Fatalf("an empty attempt hid a known run cost: %v", got)
			}
		})
	}
}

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
