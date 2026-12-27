package creation

import (
	"encoding/json"
	"errors"
	"math"
	"strings"
	"testing"
)

const retainedTrace = `{"schema_version":1,"steps":2,"tool_calls":1,"known_cost_usd":null,"usage_unknown":true}`

func TestCreationTraceKeepsMissingEvidenceAndZeroCostDistinct(t *testing.T) {
	legacy, err := readTraceDetails(nil)
	if err != nil || legacy != nil {
		t.Fatalf("legacy details = %+v, %v", legacy, err)
	}
	for _, cost := range []string{"null", "0", "0.125"} {
		t.Run(cost, func(t *testing.T) {
			raw := strings.Replace(retainedTrace, `"known_cost_usd":null`, `"known_cost_usd":`+cost, 1)
			detail, err := readTraceDetails([]byte(raw))
			if err != nil || detail == nil || detail.Steps != 2 || detail.ToolCalls != 1 || !detail.UsageUnknown {
				t.Fatalf("retained details = %+v, %v", detail, err)
			}
			if (detail.KnownCostUSD == nil) != (cost == "null") {
				t.Fatalf("unknown cost became zero: %+v", detail)
			}
			if cost == "0" && *detail.KnownCostUSD != 0 {
				t.Fatalf("known zero cost = %v", *detail.KnownCostUSD)
			}
			if cost == "0.125" && *detail.KnownCostUSD != 0.125 {
				t.Fatalf("known cost = %v", *detail.KnownCostUSD)
			}
		})
	}
}

func TestCreationTraceRefusesUnreadableRequiredEvidence(t *testing.T) {
	for _, field := range []string{"schema_version", "steps", "tool_calls", "known_cost_usd", "usage_unknown"} {
		for _, operation := range []string{"missing", "null"} {
			if field == "known_cost_usd" && operation == "null" {
				continue
			}
			t.Run(field+"/"+operation, func(t *testing.T) {
				var object map[string]any
				if err := json.Unmarshal([]byte(retainedTrace), &object); err != nil {
					t.Fatal(err)
				}
				delete(object, field)
				if operation == "null" {
					object[field] = nil
				}
				raw, err := json.Marshal(object)
				if err != nil {
					t.Fatal(err)
				}
				assertCreationTraceUnreadable(t, raw)
			})
		}
	}
}

func TestCreationTraceValidatesRetainedDetailsWithoutReturningTheirContent(t *testing.T) {
	for _, tc := range []struct{ name, raw string }{
		{"malformed", "{"},
		{"null root", "null"},
		{"unknown format", strings.Replace(retainedTrace, `"schema_version":1`, `"schema_version":2`, 1)},
		{"negative steps", strings.Replace(retainedTrace, `"steps":2`, `"steps":-1`, 1)},
		{"negative tools", strings.Replace(retainedTrace, `"tool_calls":1`, `"tool_calls":-1`, 1)},
		{"negative cost", strings.Replace(retainedTrace, `"known_cost_usd":null`, `"known_cost_usd":-0.01`, 1)},
		{"overflow cost", strings.Replace(retainedTrace, `"known_cost_usd":null`, `"known_cost_usd":1e400`, 1)},
		{"unknown property", strings.TrimSuffix(retainedTrace, "}") + `,"message":"sk-TRACESECRET12345678901234567890"}`},
		{"trailing object", retainedTrace + "{}"},
		{"null model", strings.TrimSuffix(retainedTrace, "}") + `,"model":null}`},
	} {
		t.Run(tc.name, func(t *testing.T) { assertCreationTraceUnreadable(t, []byte(tc.raw)) })
	}
}

func assertCreationTraceUnreadable(t *testing.T, raw []byte) {
	t.Helper()
	detail, err := readTraceDetails(raw)
	if detail != nil || !errors.Is(err, ErrTraceUnavailable) || strings.Contains(err.Error(), "TRACESECRET") {
		t.Fatalf("unreadable details = %+v, %v", detail, err)
	}
}

func TestCreationTracePayloadSizeBoundary(t *testing.T) {
	for _, size := range []int{4096, 4097} {
		raw := retainedTrace + strings.Repeat(" ", size-len(retainedTrace))
		detail, err := readTraceDetails([]byte(raw))
		if size == 4096 && (err != nil || detail == nil) {
			t.Fatalf("maximum payload was refused: %v", err)
		}
		if size == 4097 && (err == nil || detail != nil) {
			t.Fatalf("oversized payload was accepted: %+v, %v", detail, err)
		}
	}
}

func TestCreationTraceCapturesOnlyTypedFactsAndLeavesUnknownCostUnknown(t *testing.T) {
	const secret = "sk-TRACESECRET12345678901234567890"
	call := stepCall{reply: &StepResult{
		Outcome: secret, Message: secret, Model: secret, PromptVersion: secret,
		ToolIntent: &ToolIntent{Kind: secret, Query: secret}, Draft: &GeneratedSkill{Body: secret},
	}}
	e := envelope{Snapshot: Snapshot{Messages: []Message{{Content: secret}}, Brief: secret, Steps: 3, ToolCalls: 2, UsageUnknown: true}, traceModel: traceModelCall(call)}
	raw, err := traceDetails(e)
	if err != nil || strings.Contains(string(raw), secret) {
		t.Fatalf("trace captured free text: %s, %v", raw, err)
	}
	detail, err := readTraceDetails(raw)
	if err != nil || detail == nil || detail.Model == nil || detail.Model.Outcome != "unusable" || detail.Model.RequestedTool != "unsupported" || detail.Model.CostUSD != nil || detail.Model.DurationMS != nil {
		t.Fatalf("unusable model observation = %+v, %v", detail, err)
	}
	failed := traceModelCall(stepCall{callErr: errors.New(secret)})
	if failed.Outcome != "failed" || failed.CostUSD != nil {
		t.Fatalf("failed invocation = %+v", failed)
	}
}

func TestCreationTraceModelObservationValidatesItsFields(t *testing.T) {
	model := `{"outcome":"clarification","requested_tool":"search_knowledge","duration_ms":0,"cost_usd":0}`
	for _, tc := range []struct {
		name, model string
		valid       bool
	}{
		{"known zero", model, true},
		{"unknown cost and timing", strings.ReplaceAll(strings.Replace(model, `"duration_ms":0`, `"duration_ms":null`, 1), `"cost_usd":0`, `"cost_usd":null`), true},
		{"negative duration", strings.Replace(model, `"duration_ms":0`, `"duration_ms":-1`, 1), false},
		{"negative cost", strings.Replace(model, `"cost_usd":0`, `"cost_usd":-1`, 1), false},
		{"unknown outcome", strings.Replace(model, "clarification", "unknown", 1), false},
		{"unknown tool", strings.Replace(model, "search_knowledge", "secret-tool", 1), false},
		{"missing cost", strings.Replace(model, `,"cost_usd":0`, "", 1), false},
		{"missing duration", strings.Replace(model, `,"duration_ms":0`, "", 1), false},
		{"null outcome", strings.Replace(model, `"outcome":"clarification"`, `"outcome":null`, 1), false},
		{"null tool", strings.Replace(model, `"requested_tool":"search_knowledge"`, `"requested_tool":null`, 1), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw := []byte(strings.TrimSuffix(retainedTrace, "}") + `,"model":` + tc.model + "}")
			detail, err := readTraceDetails(raw)
			if (err == nil && detail != nil) != tc.valid {
				t.Fatalf("model validity = %+v, %v; want %v", detail, err, tc.valid)
			}
		})
	}
}

func TestCreationTraceDoesNotWriteNonFiniteCost(t *testing.T) {
	for _, value := range []float64{math.NaN(), math.Inf(1), -0.01} {
		if _, err := traceDetails(envelope{Snapshot: Snapshot{SpentUSD: &value}}); err == nil {
			t.Fatalf("invalid cost %v was accepted", value)
		}
	}
}

func TestCreationTraceDoesNotInventAnUnretainedHistoricalState(t *testing.T) {
	known, unknown := "queued", "unrecognized-legacy-state"
	if traceEventState(nil) != nil || traceEventState(&unknown) != nil {
		t.Fatal("an unknown historical state was reconstructed")
	}
	if got := traceEventState(&known); got == nil || *got != "queued" {
		t.Fatalf("a retained historical state was lost: %v", got)
	}
}
