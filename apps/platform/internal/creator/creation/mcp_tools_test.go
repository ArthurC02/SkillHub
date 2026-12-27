package creation

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
)

func TestAModelCallReadsFreshMCPDescriptionsAndMasksThem(t *testing.T) {
	calls, reads := 0, 0
	s := callerFor(t, &calls)
	tools := []MCPTool{{Reference: "mcp__calendar__create_event", Purpose: "Create secret event", Parameters: "secret title"}}
	s.ModelReads.MCPTools = func(context.Context) ([]MCPTool, error) {
		reads++
		return tools, nil
	}
	s.Mask = func(value string) string { return strings.ReplaceAll(value, "secret", "***") }
	var sent StepRequest
	inner := s.LLM
	s.LLM = modelFunc(func(ctx context.Context, req StepRequest) (*StepResult, error) {
		sent = req
		return inner.CreationStep(ctx, req)
	})
	e := envelope{Limits: testLimits()}
	req := s.stepRequest(JobArgs{}, 1, e, nil)
	for step := range 2 {
		if _, _, err := s.callModel(context.Background(), JobArgs{}, e, req, time.Now().Add(time.Minute)); err != nil {
			t.Fatal(err)
		}
		if step == 0 {
			want := MCPTool{Reference: tools[0].Reference, Purpose: "Create *** event", Parameters: "*** title"}
			if len(sent.AvailableMCPTools) != 1 || sent.AvailableMCPTools[0] != want {
				t.Fatalf("MCP descriptions = %+v, want %+v", sent.AvailableMCPTools, want)
			}
			if tools[0].Purpose != "Create secret event" || tools[0].Parameters != "secret title" {
				t.Fatal("masking changed the owner's descriptions")
			}
			tools = nil
		} else if sent.AvailableMCPTools == nil || len(sent.AvailableMCPTools) != 0 {
			t.Fatalf("MCP descriptions = %+v, want a freshly read empty list", sent.AvailableMCPTools)
		}
	}
	if reads != 2 || calls != 2 {
		t.Fatalf("reads = %d calls = %d, want one fresh read per call", reads, calls)
	}
}

func TestAnUnreadableMCPListStopsBeforeReservationKeyAndModel(t *testing.T) {
	outage := errors.New("registry unavailable")
	calls, reservations, keys := 0, 0, 0
	s := callerFor(t, &calls)
	s.ModelReads.MCPTools = func(context.Context) ([]MCPTool, error) { return nil, outage }
	s.Billing.ReserveFunc = func(context.Context, pgtype.UUID, float64) (bool, error) {
		reservations++
		return true, nil
	}
	s.IssueKey = func(context.Context, string, string, float64, time.Duration) (string, error) {
		keys++
		return "key", nil
	}
	e := envelope{Limits: testLimits()}
	response, usage, err := s.callModel(context.Background(), JobArgs{}, e, StepRequest{}, time.Now().Add(time.Minute))
	if !errors.Is(err, outage) || response != nil || calls != 0 || reservations != 0 || keys != 0 {
		t.Fatalf("response=%+v err=%v calls=%d reservations=%d keys=%d", response, err, calls, reservations, keys)
	}
	if usage == nil || usage.CostUSD == nil || *usage.CostUSD != 0 {
		t.Fatalf("usage = %+v, want known zero", usage)
	}
}

func TestAServiceWithoutMCPDiscoveryOffersNoMCPTools(t *testing.T) {
	calls := 0
	s := callerFor(t, &calls)
	inner := s.LLM
	s.LLM = modelFunc(func(ctx context.Context, req StepRequest) (*StepResult, error) {
		if req.AvailableMCPTools == nil || len(req.AvailableMCPTools) != 0 {
			t.Errorf("MCP descriptions = %+v, want no offered tools", req.AvailableMCPTools)
		}
		return inner.CreationStep(ctx, req)
	})
	req := StepRequest{AvailableMCPTools: []MCPTool{{Reference: "mcp__calendar__old"}}}
	if _, _, err := s.callModel(context.Background(), JobArgs{}, envelope{Limits: testLimits()}, req, time.Now().Add(time.Minute)); err != nil || calls != 1 {
		t.Fatalf("calls = %d err = %v, want a call without MCP discovery", calls, err)
	}
}
