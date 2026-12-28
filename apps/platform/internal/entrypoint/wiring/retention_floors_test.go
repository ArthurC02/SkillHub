package wiring

import (
	"slices"
	"testing"
)

const (
	downloadTooShort  = "DOWNLOAD_ARTIFACT_RETENTION=23h59m59s breaks a retention floor: a download must stay available for at least 24h0m0s"
	traceTooLong      = "TRACE_RETENTION=2160h0m1s breaks a retention floor: it must be at most 2160h0m0s, because traces go a whole month at a time and run artifacts must outlive the traces a re-evaluation reads"
	analyticsTooShort = "ANALYTICS_RETENTION=4319h59m59s breaks a retention floor: it must be at least 4320h0m0s, one complete funnel"
)

func TestRetentionRefusalsHoldEachSettingToItsFloor(t *testing.T) {
	for _, tc := range []struct {
		name                       string
		download, trace, analytics string
		want                       []string
	}{
		{name: "nothing set"},
		{name: "a value that is not a duration is left to whoever reads it", download: "30d", trace: "180d", analytics: "1d"},
		{name: "download one second under a day", download: "23h59m59s", want: []string{downloadTooShort}},
		{name: "download of exactly a day", download: "24h"},
		{name: "download one second over a day", download: "24h0m1s"},
		{name: "download of nothing", download: "0s", want: []string{
			"DOWNLOAD_ARTIFACT_RETENTION=0s breaks a retention floor: a download must stay available for at least 24h0m0s"}},
		{name: "trace one second under what the artifacts outlive", trace: "2159h59m59s"},
		{name: "trace exactly what the artifacts outlive", trace: "2160h"},
		{name: "trace one second over what the artifacts outlive", trace: "2160h0m1s", want: []string{traceTooLong}},
		{name: "analytics one second under a funnel", analytics: "4319h59m59s", want: []string{analyticsTooShort}},
		{name: "analytics of exactly a funnel", analytics: "4320h"},
		{name: "analytics one second over a funnel", analytics: "4320h0m1s"},
		{name: "every floor broken at once", download: "23h59m59s", trace: "2160h0m1s", analytics: "4319h59m59s",
			want: []string{downloadTooShort, traceTooLong, analyticsTooShort}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("DOWNLOAD_ARTIFACT_RETENTION", tc.download)
			t.Setenv("TRACE_RETENTION", tc.trace)
			t.Setenv("ANALYTICS_RETENTION", tc.analytics)

			if got := RetentionRefusals(); !slices.Equal(got, tc.want) {
				t.Errorf("refusals = %q, want %q", got, tc.want)
			}
		})
	}
}
