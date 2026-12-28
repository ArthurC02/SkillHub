package ingest

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/pgvector/pgvector-go"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/integration/llmclient"
	"github.com/ArthurC02/skillhub/apps/platform/internal/shared/skillpkg"
)

const (
	testDescription     = "Work with PDFs."
	testEnrichedSummary = "Reads PDF files and pulls the tables out of them."
	testExampleZh       = "幫我從掃描的檔案裡抽出表格資料"
	testExampleEn       = "extract the tables from this scanned document"
	testLimitation      = "無法處理加密的 PDF。"
)

type stubEnricher struct {
	enrichStatus int
	embedStatus  int
	embedded     []string
	enrichCalls  int
}

func (s *stubEnricher) start(t *testing.T) Model {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("POST /v1/enrich-skill", func(w http.ResponseWriter, _ *http.Request) {
		s.enrichCalls++
		if s.enrichStatus != http.StatusOK {
			http.Error(w, `{"detail":"gateway error"}`, s.enrichStatus)
			return
		}
		writeTestJSON(w, llmclient.EnrichSkillResponse{
			Summary:      testEnrichedSummary,
			TaskExamples: []llmclient.TaskExample{{ZhHant: testExampleZh, En: testExampleEn}},
			Tags: llmclient.SkillTags{
				Inputs:       []string{"pdf"},
				Outputs:      []string{"csv"},
				Dependencies: []string{"poppler"},
			},
			Limitations:   []string{testLimitation},
			Model:         "gpt-6-luna",
			PromptVersion: "enrich-skill/v2",
		})
	})
	mux.HandleFunc("POST /embed", func(w http.ResponseWriter, r *http.Request) {
		var req llmclient.EmbedRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, `{"detail":"bad request"}`, http.StatusBadRequest)
			return
		}
		s.embedded = req.Texts
		if s.embedStatus != http.StatusOK {
			http.Error(w, `{"detail":"gateway error"}`, s.embedStatus)
			return
		}
		writeTestJSON(w, llmclient.EmbedResponse{
			Embeddings: [][]float32{make([]float32, 1536)},
			Model:      "text-embedding-3-small",
			Dimensions: 1536,
		})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return ModelOrNone(&llmclient.Client{BaseURL: srv.URL})
}

func writeTestJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

func testPackage() preparedPackage {
	return preparedPackage{
		report: skillpkg.Report{Manifest: &skillpkg.Manifest{
			Name:        "pdf-tools",
			Description: testDescription,
		}},
		skillMD:  skillMD,
		fileTree: []string{"SKILL.md"},
	}
}

func assertEnrichmentSucceededWithEmbedding(t *testing.T, e enrichment) {
	t.Helper()
	if e.status != enrichmentEnriched {
		t.Fatalf("status = %q, want %q", e.status, enrichmentEnriched)
	}
	if e.embedding == nil {
		t.Fatal("no embedding stored; the document would be invisible to the vector leg")
	}
}

func assertEnrichmentSummaries(t *testing.T, e enrichment) {
	t.Helper()
	if e.enrichedSummary != testEnrichedSummary {
		t.Fatalf("enriched_summary = %q, want the model's summary", e.enrichedSummary)
	}
	if e.summary != testDescription {
		t.Fatalf("summary = %q, want the frontmatter description %q", e.summary, testDescription)
	}
}

func assertEnrichmentProvenance(t *testing.T, e enrichment) {
	t.Helper()
	if e.model == nil || *e.model != "gpt-6-luna" {
		t.Fatalf("model provenance = %v, want gpt-6-luna", e.model)
	}
	if e.promptVersion == nil || *e.promptVersion != "enrich-skill/v2" {
		t.Fatalf("prompt_version provenance = %v", e.promptVersion)
	}
}

func assertEnrichmentContent(t *testing.T, e enrichment) {
	t.Helper()
	if !strings.Contains(e.taskExamples, testExampleZh) || !strings.Contains(e.taskExamples, testExampleEn) {
		t.Fatalf("task_examples dropped a language: %q", e.taskExamples)
	}
	if e.limitations != testLimitation {
		t.Fatalf("limitations = %q, want the model's line (DISC-003 限制)", e.limitations)
	}
}

func assertEnrichmentTagBuckets(t *testing.T, e enrichment) {
	t.Helper()
	var tags llmclient.SkillTags
	if err := json.Unmarshal(e.tags, &tags); err != nil {
		t.Fatalf("tags are not valid json: %v (%q)", err, e.tags)
	}
	if len(tags.Inputs) != 1 || tags.Inputs[0] != "pdf" ||
		len(tags.Dependencies) != 1 || tags.Dependencies[0] != "poppler" {
		t.Fatalf("tag buckets = %+v, want them kept apart", tags)
	}
}

func TestEnrichPackageStoresGeneratedFieldsAndEmbedding(t *testing.T) {
	stub := &stubEnricher{enrichStatus: http.StatusOK, embedStatus: http.StatusOK}
	s := &Service{LLM: stub.start(t)}

	e := s.enrichPackage(context.Background(), testPackage(), pgtype.UUID{})

	assertEnrichmentSucceededWithEmbedding(t, e)
	assertEnrichmentSummaries(t, e)
	assertEnrichmentProvenance(t, e)
	assertEnrichmentContent(t, e)
	assertEnrichmentTagBuckets(t, e)
}

func TestEnrichPackageStoresWhereTheEnrichmentDisagreesWithItsPackage(t *testing.T) {
	stub := &stubEnricher{enrichStatus: http.StatusOK, embedStatus: http.StatusOK}
	s := &Service{LLM: stub.start(t)}
	p := testPackage()
	p.fileTree = []string{"SKILL.md", "scripts/extract.py"}

	e := s.enrichPackage(context.Background(), p, pgtype.UUID{})

	want := `[{"rule":"runtime_not_in_limitations","field":"limitations","token":"python"}]`
	if string(e.findings) != want {
		t.Fatalf("findings = %s, want %s", e.findings, want)
	}
	if got := e.projection(pgtype.UUID{}, pgtype.UUID{}, "pdf-tools").EnrichmentFindings; string(got) != want {
		t.Fatalf("projected findings = %s, want %s", got, want)
	}
}

func TestACleanEnrichmentStoresAnEmptyFindingList(t *testing.T) {
	stub := &stubEnricher{enrichStatus: http.StatusOK, embedStatus: http.StatusOK}
	s := &Service{LLM: stub.start(t)}

	e := s.enrichPackage(context.Background(), testPackage(), pgtype.UUID{})

	if string(e.findings) != "[]" {
		t.Fatalf("findings = %q, want [] so a checked enrichment reads differently from an unchecked one", e.findings)
	}
}

func TestScanFactsProjectedWithoutLLM(t *testing.T) {
	p := testPackage()
	p.report.Findings = []skillpkg.Finding{
		{Severity: skillpkg.SeverityWarning, Code: "embedded-script"},
		{Severity: skillpkg.SeverityWarning, Code: "license-unknown"},
		{Severity: skillpkg.SeverityInfo, Code: "script-file"},
		{Severity: skillpkg.SeverityInfo, Code: "script-file"},
	}
	s := &Service{}

	e := s.enrichPackage(context.Background(), p, pgtype.UUID{})

	var got scanFacts
	if err := json.Unmarshal(e.scan, &got); err != nil {
		t.Fatalf("scan facts are not valid json: %v (%q)", err, e.scan)
	}
	if got.Warnings != 2 {
		t.Fatalf("warnings = %d, want 2", got.Warnings)
	}
	if len(got.Codes) != 3 {
		t.Fatalf("codes = %v, want each code once", got.Codes)
	}
}

func TestEmbeddingCoversEnrichedSummaryAndTaskExamples(t *testing.T) {
	stub := &stubEnricher{enrichStatus: http.StatusOK, embedStatus: http.StatusOK}
	s := &Service{LLM: stub.start(t)}

	s.enrichPackage(context.Background(), testPackage(), pgtype.UUID{})

	if len(stub.embedded) != 1 {
		t.Fatalf("embed called with %d texts, want 1", len(stub.embedded))
	}
	text := stub.embedded[0]
	for _, want := range []string{"pdf-tools", testEnrichedSummary, testExampleZh, testExampleEn} {
		if !strings.Contains(text, want) {
			t.Errorf("embedded text is missing %q:\n%s", want, text)
		}
	}

	if strings.Contains(text, "# PDF") {
		t.Errorf("embedded text includes the package body:\n%s", text)
	}
}

func TestEnrichPackageFallsBackToPendingWhenEnrichFails(t *testing.T) {
	stub := &stubEnricher{enrichStatus: http.StatusBadGateway, embedStatus: http.StatusOK}
	s := &Service{LLM: stub.start(t)}

	e := s.enrichPackage(context.Background(), testPackage(), pgtype.UUID{})

	if e.status != enrichmentPending {
		t.Fatalf("status = %q, want %q", e.status, enrichmentPending)
	}
	if e.summary != testDescription {
		t.Fatalf("summary = %q, want the frontmatter description as fallback", e.summary)
	}
	if e.embedding != nil || e.enrichedSummary != "" || e.model != nil || e.findings != nil {
		t.Fatal("a failed enrichment left generated fields behind")
	}
	if e.enrichedAt.Valid {
		t.Fatalf("enriched_at = %v for a description the model never produced", e.enrichedAt.Time)
	}
	if len(stub.embedded) != 0 {
		t.Fatal("embedded text that was never enriched")
	}
}

func TestEnrichPackageKeepsThePaidEnrichmentWhenEmbedFails(t *testing.T) {
	stub := &stubEnricher{enrichStatus: http.StatusOK, embedStatus: http.StatusBadGateway}
	s := &Service{LLM: stub.start(t)}

	e := s.enrichPackage(context.Background(), testPackage(), pgtype.UUID{})

	if e.status != enrichmentEnriched {
		t.Fatalf("status = %q, want %q so the backfill only embeds it", e.status, enrichmentEnriched)
	}
	if e.embedding != nil {
		t.Fatal("embedding stored despite the embed call failing")
	}
	if e.enrichedSummary != testEnrichedSummary {
		t.Fatal("the usable generated summary was thrown away with the failed embedding")
	}
}

func TestEnrichPackageWithoutLLMIsPending(t *testing.T) {
	s := &Service{}

	e := s.enrichPackage(context.Background(), testPackage(), pgtype.UUID{})

	if e.status != enrichmentPending {
		t.Fatalf("status = %q, want %q", e.status, enrichmentPending)
	}
	if e.summary != testDescription {
		t.Fatalf("summary = %q, want the frontmatter description", e.summary)
	}
}

func TestReadPackageCollectsEnrichmentInputs(t *testing.T) {
	p, err := readPackage(zipBytes(t, map[string]string{
		"SKILL.md":         skillMD,
		"scripts/split.py": "print('hi')",
	}), "")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(p.skillMD, "name: pdf-tools") {
		t.Fatalf("skillMD not captured: %q", p.skillMD)
	}
	if len(p.fileTree) != 2 {
		t.Fatalf("fileTree = %v, want both files", p.fileTree)
	}
}

func TestTheBackfillEmbedsAStoredEnrichmentWithoutPayingForTheEnrichmentAgain(t *testing.T) {
	skill := pgtype.UUID{Bytes: [16]byte{9}, Valid: true}
	for _, tc := range []struct {
		name               string
		embedStatus        int
		wantDone, wantFail int
	}{
		{"the embedding answers", http.StatusOK, 1, 0},
		{"the embedding still fails", http.StatusBadGateway, 0, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			stub := &stubEnricher{enrichStatus: http.StatusOK, embedStatus: tc.embedStatus}
			var stored []pgtype.UUID
			s := embedOnlyBackfill(t, stub, MissingEmbedding{SkillID: skill, Name: "pdf-tools", Summary: testDescription, EnrichedSummary: testEnrichedSummary}, &stored)

			done, failed, err := s.ReindexPending(context.Background(), 10)

			if err != nil || done != tc.wantDone || failed != tc.wantFail {
				t.Fatalf("done=%d failed=%d err=%v, want %d/%d/nil", done, failed, err, tc.wantDone, tc.wantFail)
			}
			if stub.enrichCalls != 0 {
				t.Fatalf("enrich calls = %d, want 0: the stored enrichment was already paid for", stub.enrichCalls)
			}
			if len(stub.embedded) != 1 || !strings.Contains(stub.embedded[0], testEnrichedSummary) {
				t.Fatalf("embedded %q, want the stored enriched summary", stub.embedded)
			}
			if len(stored) != tc.wantDone {
				t.Fatalf("stored vectors for %v, want %d", stored, tc.wantDone)
			}
		})
	}
}

func embedOnlyBackfill(t *testing.T, stub *stubEnricher, doc MissingEmbedding, stored *[]pgtype.UUID) *Service {
	t.Helper()
	return &Service{
		LLM:        stub.start(t),
		IndexSkill: func(context.Context, pgx.Tx, SkillProjection) error { return nil },
		Worklist: EnrichmentWorklist{
			Pending: func(context.Context, int32) ([]PendingEnrichment, error) { return nil, nil },
			EmbedMissing: func(ctx context.Context, _ int32, embed func(context.Context, MissingEmbedding) *pgvector.Vector) (int, int, error) {
				if embed(ctx, doc) == nil {
					return 0, 1, nil
				}
				*stored = append(*stored, doc.SkillID)
				return 1, 0, nil
			},
		},
	}
}

func TestEnrichPackageRecordsWhenTheModelProducedTheDescriptionAndProjectsIt(t *testing.T) {
	stub := &stubEnricher{enrichStatus: http.StatusOK, embedStatus: http.StatusOK}
	s := &Service{LLM: stub.start(t)}
	before := time.Now()

	e := s.enrichPackage(context.Background(), testPackage(), pgtype.UUID{})
	got := e.projection(pgtype.UUID{}, pgtype.UUID{}, "pdf-tools").EnrichedAt

	if !got.Valid || got.Time.Before(before) || got.Time.After(time.Now()) {
		t.Fatalf("projected enriched_at = %+v, want the time of this call", got)
	}
}
