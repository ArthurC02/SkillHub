package apiserver

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/creation"
)

func TestCreationTraceCreditProjectionPreservesUnknownZeroAndKnownObservations(t *testing.T) {
	for _, tc := range []struct {
		name string
		usd  *float64
		want *int64
	}{{"unknown", nil, nil}, {"zero", new(float64), new(int64)}, {"known", new(float64(.25)), new(int64(250))}} {
		t.Run(tc.name, func(t *testing.T) {
			detail := &creation.TraceDetails{KnownCostUSD: tc.usd, UsageUnknown: true, Model: &creation.TraceModelCall{CostUSD: tc.usd}}
			page := creation.TracePage{Events: []creation.TraceEvent{{Details: detail}, {}}}
			out, err := publicCreationTrace(page, func(usd float64) (int64, bool) { return int64(usd * 1000), true })
			if err != nil {
				t.Fatal(err)
			}
			got := out.Events[0].Details
			if !sameTraceCredits(got.KnownCostCredits, tc.want) || !sameTraceCredits(got.Model.CostCredits, tc.want) || !got.UsageUnknown || out.Events[1].Details != nil {
				t.Fatalf("trace credit projection = %+v, model=%+v", got, got.Model)
			}
			data, err := json.Marshal(out)
			if err != nil || strings.Contains(string(data), "usd") {
				t.Fatalf("trace projection exposes internal prices: %s, %v", data, err)
			}
			if detail.KnownCostUSD != tc.usd || detail.Model.CostUSD != tc.usd {
				t.Fatal("read projection changed retained evidence")
			}
		})
	}
}

func sameTraceCredits(a, b *int64) bool {
	return (a == nil && b == nil) || (a != nil && b != nil && *a == *b)
}

func TestCreationTraceRefusesAnUnavailableCreditConversion(t *testing.T) {
	for _, modelOnly := range []bool{false, true} {
		detail := &creation.TraceDetails{KnownCostUSD: new(float64(.01))}
		if modelOnly {
			detail.KnownCostUSD = nil
			detail.Model = &creation.TraceModelCall{CostUSD: new(float64(.01))}
		}
		out, err := publicCreationTrace(creation.TracePage{Events: []creation.TraceEvent{{Details: detail}}}, func(float64) (int64, bool) { return 0, false })
		if !errors.Is(err, errNoCreditRate) || out.Events != nil {
			t.Fatalf("unavailable conversion returned a readable price: %+v, %v", out, err)
		}
	}
}
