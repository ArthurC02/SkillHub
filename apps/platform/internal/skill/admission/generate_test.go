package ingest

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/integration/llmclient"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
	"github.com/ArthurC02/skillhub/apps/platform/internal/shared/skillpkg"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/library"
)

func goodGeneratedSkill() GeneratedSkill {
	return GeneratedSkill{
		Name:          "scanned-invoice-table",
		Description:   "從掃描的單據影像抽出表格內容並合併成一份檔案。當使用者手上是掃描件時使用。",
		Compatibility: "需要能讀取影像或 PDF 的工具。",
		AllowedTools:  "Read Write",
		Body:          "# 掃描單據轉表格\n\n1. 確認每份檔案是影像還是 PDF。\n2. 逐份抽出表格。\n",
	}
}

func validateGenerated(t *testing.T, g GeneratedSkill) skillpkg.Report {
	t.Helper()
	data, err := buildGeneratedPackage(g)
	if err != nil {
		t.Fatalf("buildGeneratedPackage: %v", err)
	}
	fsys, err := skillpkg.PackageFS(data)
	if err != nil {
		t.Fatalf("PackageFS: %v", err)
	}
	return skillpkg.Validate(fsys)
}

func TestAGeneratedAnswerPassesTheImportValidator(t *testing.T) {
	r := validateGenerated(t, goodGeneratedSkill())
	if r.Blocked {
		t.Fatalf("blocked: %+v", r.Findings)
	}
	if r.Manifest.Name != "scanned-invoice-table" {
		t.Errorf("name = %q", r.Manifest.Name)
	}
	if r.Manifest.Compatibility == "" {
		t.Error("compatibility did not survive serialisation")
	}
}

func TestGeneratedFrontmatterHasNoLicence(t *testing.T) {
	data, err := buildGeneratedPackage(goodGeneratedSkill())
	if err != nil {
		t.Fatal(err)
	}
	if bytes := string(data); strings.Contains(bytes, "license") {
		t.Error("the archive mentions a license key")
	}
	r := validateGenerated(t, goodGeneratedSkill())
	if r.Manifest.License != "" || r.LicenseExpression != "" {
		t.Errorf("licence leaked: manifest=%q expression=%q", r.Manifest.License, r.LicenseExpression)
	}
}

func TestTheSameAnswerAlwaysProducesTheSameBytes(t *testing.T) {
	first, err := buildGeneratedPackage(goodGeneratedSkill())
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 20; i++ {
		again, err := buildGeneratedPackage(goodGeneratedSkill())
		if err != nil {
			t.Fatal(err)
		}
		if string(again) != string(first) {
			t.Fatalf("run %d produced different bytes for the same answer", i)
		}
	}
}

func TestAnEscapingFilePathIsBlockedNotFiltered(t *testing.T) {
	g := goodGeneratedSkill()
	g.Files = []GeneratedFile{{Path: "../../evil.sh", Content: "echo hi\n"}}
	r := validateGenerated(t, g)
	if !r.Blocked {
		t.Fatal("an escaping entry was accepted")
	}
	if !containsCode(r, "entry-path-escape") {
		t.Errorf("blocked for the wrong reason: %v", r.BlockingCodes())
	}
}

func TestASecondSkillMDIsRefused(t *testing.T) {
	g := goodGeneratedSkill()
	g.Files = []GeneratedFile{{Path: "SKILL.md", Content: "---\nname: other\n---\n"}}
	if _, err := buildGeneratedPackage(g); !errors.Is(err, ErrGeneratedPackageInvalid) {
		t.Fatalf("err = %v, want ErrGeneratedPackageInvalid", err)
	}
}

func TestPossibleSecretIsNotRetried(t *testing.T) {
	secret := skillpkg.Report{Findings: []skillpkg.Finding{
		{Severity: skillpkg.SeverityError, Code: skillpkg.CodePossibleSecret, Path: "setup.sh"},
	}}
	slip := skillpkg.Report{Findings: []skillpkg.Finding{
		{Severity: skillpkg.SeverityError, Code: "frontmatter-invalid-yaml", Path: "SKILL.md"},
	}}
	both := skillpkg.Report{Findings: append(append([]skillpkg.Finding{}, slip.Findings...), secret.Findings...)}

	if shouldRetry(1, secret) {
		t.Error("a credential-shaped line bought a second attempt")
	}
	if !shouldRetry(1, slip) {
		t.Error("a formatting slip did not get its one retry")
	}
	if shouldRetry(1, both) {
		t.Error("mixed findings retried; 02:GEN-003 says not retrying wins")
	}
	if shouldRetry(generateMaxAttempts, slip) {
		t.Error("retried past the ceiling")
	}
}

func TestBlankTaskDescriptionNeverReachesTheGateway(t *testing.T) {
	svc := &Service{LLM: ModelOrNone(&llmclient.Client{})}
	for _, in := range []string{"", "   ", "\n\t \n"} {
		if _, err := svc.GenerateSkill(context.Background(), identity.Workspace{}, GenerateInput{TaskDescription: in}); !errors.Is(err, ErrGenerateNoInput) {
			t.Errorf("GenerateSkill(%q) err = %v, want ErrGenerateNoInput", in, err)
		}
	}
}

func TestGeneratedTakesItsOwnRedistributionValue(t *testing.T) {
	ws := identity.Workspace{}
	if got := redistributionFor(ws, sourceMeta{Type: SourceGenerated}); got != "generated" {
		t.Errorf("generated -> %q", got)
	}
	if got := redistributionFor(ws, sourceMeta{Type: "upload"}); got == "generated" {
		t.Error("an upload took the generated value")
	}
	if got := redistributionFor(identity.Workspace{IsCatalog: true}, sourceMeta{Type: SourceGenerated}); got != "" {
		t.Errorf("the catalogue took %q", got)
	}
}

func containsCode(r skillpkg.Report, code string) bool {
	for _, c := range r.BlockingCodes() {
		if c == code {
			return true
		}
	}
	return false
}

func TestTheSecondSkillMDIsCaughtUnderItsRealName(t *testing.T) {
	for _, p := range []string{"SKILL.md/", ".//SKILL.md", "././SKILL.md", "skill.MD", `.\SKILL.md`} {
		g := goodGeneratedSkill()
		g.Files = []GeneratedFile{{Path: p, Content: "---\nname: other\n---\n"}}
		if _, err := buildGeneratedPackage(g); !errors.Is(err, ErrGeneratedPackageInvalid) {
			t.Errorf("path %q: err = %v, want ErrGeneratedPackageInvalid", p, err)
		}
	}
}

func TestAnEntryThatNamesNoFileIsRefused(t *testing.T) {
	for _, p := range []string{".", "./", "/", "././"} {
		g := goodGeneratedSkill()
		g.Files = []GeneratedFile{{Path: p, Content: "AKIA0123456789ABCDEF\n"}}
		if _, err := buildGeneratedPackage(g); !errors.Is(err, ErrGeneratedPackageInvalid) {
			t.Errorf("path %q: err = %v, want ErrGeneratedPackageInvalid", p, err)
		}
	}
}

func TestATooShortOrTooLongDescriptionNeverReachesTheGateway(t *testing.T) {
	svc := &Service{LLM: ModelOrNone(&llmclient.Client{})}
	ctx, ws := context.Background(), identity.Workspace{}

	for _, in := range []string{"abc", "  短  ", strings.Repeat("a", minTaskDescriptionRunes-1)} {
		if _, err := svc.GenerateSkill(ctx, ws, GenerateInput{TaskDescription: in}); !errors.Is(err, ErrGenerateBlank) {
			t.Errorf("GenerateSkill(%q) err = %v, want ErrGenerateBlank", in, err)
		}
	}

	if _, err := svc.GenerateSkill(ctx, ws, GenerateInput{TaskDescription: "整理發票單據"}); !errors.Is(err, ErrGenerateBlank) {
		t.Errorf("a six-character description was measured in bytes: %v", err)
	}
	long := strings.Repeat("台", maxTaskDescriptionRunes+1)
	if _, err := svc.GenerateSkill(ctx, ws, GenerateInput{TaskDescription: long}); !errors.Is(err, ErrGenerateTooLong) {
		t.Errorf("an over-long description err = %v, want ErrGenerateTooLong", err)
	}
}

func TestExactlyTheDescriptionLengthBoundsAreAccepted(t *testing.T) {
	if err := classifyTaskDescription(strings.Repeat("a", minTaskDescriptionRunes), false); err != nil {
		t.Errorf("classifyTaskDescription at the minimum length = %v, want nil", err)
	}
	if err := classifyTaskDescription(strings.Repeat("台", maxTaskDescriptionRunes), false); err != nil {
		t.Errorf("classifyTaskDescription at the maximum length = %v, want nil", err)
	}
}

func mustHold(t *testing.T, svc *Service, ws pgtype.UUID) (pgtype.Timestamptz, bool) {
	t.Helper()
	lease, held, err := svc.holdGenerateSlot(t.Context(), ws)
	if err != nil {
		t.Fatal(err)
	}
	return lease, held
}

func TestOneGenerationPerWorkspaceAtATimeAcrossAPIInstances(t *testing.T) {
	pool := requireCreationDB(t)
	ws := seedCreationWorkspace(t, pool, "generate-one-at-a-time")
	other := seedCreationWorkspace(t, pool, "generate-one-at-a-time-other")
	first := &Service{Pool: pool}
	second := &Service{Pool: pool, LLM: ModelOrNone(&llmclient.Client{})}

	firstLease, held := mustHold(t, first, ws.ID)
	if !held {
		t.Fatal("the first hold on a fresh workspace failed")
	}
	if _, held := mustHold(t, second, ws.ID); held {
		t.Fatal("a second API instance took the slot the first one holds")
	}
	if _, err := second.GenerateSkill(t.Context(), ws, GenerateInput{TaskDescription: "把掃描的單據整理成表格。"}); !errors.Is(err, ErrGenerateInFlight) {
		t.Fatalf("err = %v, want ErrGenerateInFlight", err)
	}
	otherLease, held := mustHold(t, second, other.ID)
	if !held {
		t.Error("a second workspace was blocked by the first workspace's slot")
	}
	second.releaseGenerateSlot(t.Context(), other.ID, otherLease)

	first.releaseGenerateSlot(t.Context(), ws.ID, firstLease)
	secondLease, held := mustHold(t, second, ws.ID)
	if !held {
		t.Error("the slot was not released")
	}
	second.releaseGenerateSlot(t.Context(), ws.ID, secondLease)
}

func TestAGenerationWaitingOnTheSlotIsNotJudgedAgainstTheAllowanceBeforeItHoldsIt(t *testing.T) {
	pool := requireCreationDB(t)
	ws := seedCreationWorkspace(t, pool, "generate-admitted-under-the-slot")
	running := &Service{Pool: pool}
	creditAsked := false
	waiting := &Service{Pool: pool, LLM: ModelOrNone(&llmclient.Client{}),
		Billing: GenerateBilling{CanStart: func(context.Context, pgtype.UUID) (bool, error) {
			creditAsked = true
			return false, nil
		}}}

	lease, held := mustHold(t, running, ws.ID)
	if !held {
		t.Fatal("the first hold failed")
	}
	defer running.releaseGenerateSlot(t.Context(), ws.ID, lease)

	_, err := waiting.GenerateSkill(t.Context(), ws, GenerateInput{TaskDescription: "把掃描的單據整理成表格。"})
	if !errors.Is(err, ErrGenerateInFlight) || creditAsked {
		t.Errorf("err = %v, credit asked = %v; want ErrGenerateInFlight before any credit or allowance read: "+
			"a check made while another generation is still spending reads a balance that generation has not "+
			"yet charged, so the waiting one could start after it on a stale admission", err, creditAsked)
	}
}

func TestAnExpiredGenerationLeaseIsTakenOver(t *testing.T) {
	pool := requireCreationDB(t)
	ws := seedCreationWorkspace(t, pool, "generate-lease-expired")
	crashed, next := &Service{Pool: pool}, &Service{Pool: pool}

	if _, held := mustHold(t, crashed, ws.ID); !held {
		t.Fatal("the first hold failed")
	}
	expireLease(t, pool, ws.ID)
	lease, held := mustHold(t, next, ws.ID)
	if !held {
		t.Fatal("a lease left by an instance that died was never taken over")
	}
	next.releaseGenerateSlot(t.Context(), ws.ID, lease)
}

func TestAHolderThatOutlivedItsLeaseDoesNotReleaseTheNextHolders(t *testing.T) {
	pool := requireCreationDB(t)
	ws := seedCreationWorkspace(t, pool, "generate-lease-outlived")
	slow, next, third := &Service{Pool: pool}, &Service{Pool: pool}, &Service{Pool: pool}

	slowLease, held := mustHold(t, slow, ws.ID)
	if !held {
		t.Fatal("the first hold failed")
	}
	expireLease(t, pool, ws.ID)
	nextLease, held := mustHold(t, next, ws.ID)
	if !held {
		t.Fatal("the expired lease was not taken over")
	}
	defer next.releaseGenerateSlot(t.Context(), ws.ID, nextLease)

	slow.releaseGenerateSlot(t.Context(), ws.ID, slowLease)
	if _, held := mustHold(t, third, ws.ID); held {
		t.Error("a holder that ran past its lease released the lease another request now holds, " +
			"so a third generation started beside the second")
	}
}

func expireLease(t *testing.T, pool *pgxpool.Pool, workspaceID pgtype.UUID) {
	t.Helper()
	if _, err := pool.Exec(t.Context(), `UPDATE generation_leases SET expires_at = now() - interval '1 second' WHERE workspace_id = $1`, workspaceID); err != nil {
		t.Fatal(err)
	}
}

func TestAGenerationSlotIsReleasedEvenWhenTheRequestWasCancelled(t *testing.T) {
	pool := requireCreationDB(t)
	ws := seedCreationWorkspace(t, pool, "generate-lease-cancelled")
	svc := &Service{Pool: pool}

	lease, held := mustHold(t, svc, ws.ID)
	if !held {
		t.Fatal("the first hold failed")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	svc.releaseGenerateSlot(ctx, ws.ID, lease)
	again, held := mustHold(t, svc, ws.ID)
	if !held {
		t.Fatal("a client that disconnected left its workspace unable to generate until the lease expires")
	}
	svc.releaseGenerateSlot(t.Context(), ws.ID, again)
}

func mustUUIDForTest(t *testing.T, s string) pgtype.UUID {
	t.Helper()
	var id pgtype.UUID
	if err := id.Scan(s); err != nil {
		t.Fatal(err)
	}
	return id
}

func TestAnUploadCollidingWithAGeneratedSkillIsRefusedNotBroken(t *testing.T) {
	rec := httptest.NewRecorder()
	(&Handler{}).respond(rec, Result{}, fmt.Errorf("upload: %w", ErrGeneratedNameCollision))
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("status = %d, want 422", rec.Code)
	}
	body := rec.Body.String()
	if !strings.Contains(body, "同名") || strings.Contains(body, "import failed") {
		t.Errorf("the refusal does not tell the user what happened: %s", body)
	}
}

func gatewayReturning(t *testing.T, body string) *Service {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	return &Service{LLM: ModelOrNone(&llmclient.Client{BaseURL: srv.URL})}
}

func TestAGenerationRecordsTheCostTheGatewayReported(t *testing.T) {
	const skill = `"skill":{"name":"a","description":"b","body":"c"},` +
		`"model":"m","prompt_version":"v"`
	cents := func(f float64) *float64 { return &f }

	for _, tc := range []struct {
		name       string
		usage      string
		wantCost   *float64
		wantPrompt int64
	}{{
		name:       "priced by the gateway",
		usage:      `,"usage":{"prompt_tokens":1200,"completion_tokens":800,"cost_usd":0.0123,"cost_source":"gateway"}`,
		wantCost:   cents(0.0123),
		wantPrompt: 1200,
	}, {

		name: "no usage reported",
	}, {

		name:       "tokens without a price",
		usage:      `,"usage":{"prompt_tokens":1200,"completion_tokens":800,"cost_usd":null,"cost_source":""}`,
		wantPrompt: 1200,
	}, {

		name:       "priced by something other than the gateway",
		usage:      `,"usage":{"prompt_tokens":1200,"completion_tokens":800,"cost_usd":0.0123,"cost_source":"estimated"}`,
		wantPrompt: 1200,
	}} {
		t.Run(tc.name, func(t *testing.T) {
			svc := gatewayReturning(t, "{"+skill+tc.usage+"}")
			resp, err := svc.generateOnce(context.Background(), generation{task: "把掃描的單據整理成表格。"})
			if err != nil {
				t.Fatal(err)
			}
			var out GenerateResult
			out.Attempts = 1
			out.addUsage(resp.Usage)

			switch {
			case tc.wantCost == nil && out.CostUSD != nil:
				t.Errorf("an unreported cost became %v; absence is not zero", *out.CostUSD)
			case tc.wantCost != nil && out.CostUSD == nil:
				t.Errorf("the gateway reported %v and nothing was recorded", *tc.wantCost)
			case tc.wantCost != nil && *out.CostUSD != *tc.wantCost:
				t.Errorf("cost = %v, want %v", *out.CostUSD, *tc.wantCost)
			}
			if out.PromptTokens != tc.wantPrompt {
				t.Errorf("prompt_tokens = %d, want %d", out.PromptTokens, tc.wantPrompt)
			}

			meta := map[string]any{}
			usageMeta(meta, out.CostUSD, out.PromptTokens, out.CompletionTokens)
			got, present := meta["cost_usd"]
			if (tc.wantCost != nil) != present {
				t.Fatalf("cost_usd present = %v in %v, want %v", present, meta, tc.wantCost != nil)
			}
			if present && got != *tc.wantCost {
				t.Errorf("audit cost_usd = %v, want %v", got, *tc.wantCost)
			}
		})
	}
}

func TestARetriedGenerationCostsWhatBothAttemptsCost(t *testing.T) {
	first := 0.01
	second := 0.02
	var out GenerateResult
	out.addUsage(&ModelUsage{PromptTokens: 100, CompletionTokens: 50,
		CostUSD: &first, CostReported: true})
	out.addUsage(&ModelUsage{PromptTokens: 100, CompletionTokens: 50,
		CostUSD: &second, CostReported: true})

	if out.CostUSD == nil || *out.CostUSD != first+second {
		t.Errorf("cost = %v, want %v", out.CostUSD, first+second)
	}
	if out.PromptTokens != 200 || out.CompletionTokens != 100 {
		t.Errorf("tokens = %d/%d, want 200/100", out.PromptTokens, out.CompletionTokens)
	}

	out.addUsage(&ModelUsage{PromptTokens: 100, CompletionTokens: 50})
	if out.CostUSD == nil || *out.CostUSD != first+second {
		t.Errorf("an unpriced attempt changed the total: %v", out.CostUSD)
	}
	if out.PromptTokens != 300 {
		t.Errorf("prompt_tokens = %d, want 300", out.PromptTokens)
	}
}

func requestCapturingStub(t *testing.T, body string) (*Service, *[]byte) {
	t.Helper()
	var captured []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, err := io.ReadAll(r.Body)
		if err != nil {
			t.Fatal(err)
		}
		captured = b
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(srv.Close)
	return &Service{LLM: ModelOrNone(&llmclient.Client{BaseURL: srv.URL})}, &captured
}

func TestDiagramOnlyReachesTheGatewayWithAnEmptyTaskDescription(t *testing.T) {
	const skillResp = `{"skill":{"name":"a","description":"b","body":"c"},"model":"m","prompt_version":"v"}`
	svc, captured := requestCapturingStub(t, skillResp)

	diagram := &GenerateDiagram{MediaType: "image/png", Data: []byte("not really a png, just bytes")}
	if _, err := svc.generateOnce(context.Background(), generation{in: GenerateInput{Diagram: diagram}}); err != nil {
		t.Fatalf("generateOnce: %v", err)
	}

	var sent map[string]any
	if err := json.Unmarshal(*captured, &sent); err != nil {
		t.Fatalf("decode what was sent: %v", err)
	}
	if _, present := sent["task_description"]; present {
		t.Errorf("task_description was sent as %v; omitempty should have dropped an empty one", sent["task_description"])
	}
	diag, ok := sent["diagram"].(map[string]any)
	if !ok {
		t.Fatalf("no diagram in the request: %v", sent)
	}
	if diag["media_type"] != "image/png" {
		t.Errorf("media_type = %v, want image/png", diag["media_type"])
	}
	if diag["data"] != base64.StdEncoding.EncodeToString(diagram.Data) {
		t.Errorf("data was not standard base64 of the decoded bytes")
	}
}

func TestGenerationInputsRecordsTheDiagramDigestNotTheBytes(t *testing.T) {
	diagram := &GenerateDiagram{MediaType: "image/webp", Data: []byte("some diagram bytes")}
	raw, err := marshalGenerationInputs(diagram, nil)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "some diagram bytes") {
		t.Fatal("the raw image bytes leaked into generation_inputs")
	}
	var got struct {
		Diagram struct {
			MediaType string `json:"media_type"`
			SHA256    string `json:"sha256"`
			Bytes     int    `json:"bytes"`
		} `json:"diagram"`
	}
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(diagram.Data)
	if got.Diagram.MediaType != "image/webp" {
		t.Errorf("media_type = %q, want image/webp", got.Diagram.MediaType)
	}
	if got.Diagram.SHA256 != hex.EncodeToString(sum[:]) {
		t.Errorf("sha256 = %q, want the digest of the decoded bytes", got.Diagram.SHA256)
	}
	if got.Diagram.Bytes != len(diagram.Data) {
		t.Errorf("bytes = %d, want %d", got.Diagram.Bytes, len(diagram.Data))
	}
}

func TestAShortCaptionWithADiagramIsNotBlank(t *testing.T) {
	if err := classifyTaskDescription("abc", true); err != nil {
		t.Errorf("classifyTaskDescription(short, withDiagram) = %v, want nil", err)
	}
	if err := classifyTaskDescription("abc", false); !errors.Is(err, ErrGenerateBlank) {
		t.Errorf("classifyTaskDescription(short, noDiagram) = %v, want ErrGenerateBlank", err)
	}
	if err := classifyTaskDescription("", true); err != nil {
		t.Errorf("classifyTaskDescription(empty, withDiagram) = %v, want nil", err)
	}
}

func TestNoTextAndNoDiagramNeverReachesTheGateway(t *testing.T) {
	svc := &Service{LLM: ModelOrNone(&llmclient.Client{})}
	if _, err := svc.GenerateSkill(context.Background(), identity.Workspace{}, GenerateInput{}); !errors.Is(err, ErrGenerateNoInput) {
		t.Errorf("err = %v, want ErrGenerateNoInput", err)
	}
}

func TestAnOversizedDiagramIsRefusedBeforeTheGateway(t *testing.T) {
	svc := &Service{LLM: ModelOrNone(&llmclient.Client{})}
	in := GenerateInput{Diagram: &GenerateDiagram{
		MediaType: "image/png",
		Data:      make([]byte, generateMaxDiagramBytes+1),
	}}
	if _, err := svc.GenerateSkill(context.Background(), identity.Workspace{}, in); !errors.Is(err, ErrDiagramInvalid) {
		t.Errorf("err = %v, want ErrDiagramInvalid", err)
	}
}

func TestExactlyTheDiagramSizeCapIsNotRefused(t *testing.T) {
	pool, err := pgxpool.New(context.Background(), "postgres://skillhub@127.0.0.1:1/skillhub")
	if err != nil {
		t.Fatalf("pgxpool.New: %v", err)
	}
	t.Cleanup(pool.Close)
	svc := &Service{LLM: ModelOrNone(&llmclient.Client{}), Pool: pool}
	in := GenerateInput{
		TaskDescription: "把掃描的單據整理成一份表格。",
		Diagram: &GenerateDiagram{
			MediaType: "image/png",
			Data:      make([]byte, generateMaxDiagramBytes),
		},
	}
	if _, err := svc.GenerateSkill(context.Background(), identity.Workspace{}, in); errors.Is(err, ErrDiagramInvalid) {
		t.Errorf("a diagram at exactly the size cap was refused as invalid: %v", err)
	}
}

func TestFourReferencesIsRefusedBeforeTheGateway(t *testing.T) {
	svc := &Service{LLM: ModelOrNone(&llmclient.Client{})}
	var ids []pgtype.UUID
	for i := 1; i <= generateMaxReferences+1; i++ {
		ids = append(ids, mustUUIDForTest(t, fmt.Sprintf("00000000-0000-0000-0000-%012d", i)))
	}
	in := GenerateInput{TaskDescription: "把掃描的單據整理成一份表格。", ReferenceSkillIDs: ids}
	if _, err := svc.GenerateSkill(context.Background(), identity.Workspace{}, in); !errors.Is(err, ErrTooManyReferences) {
		t.Errorf("err = %v, want ErrTooManyReferences", err)
	}
}

func TestExactlyTheReferenceCapIsNotRefused(t *testing.T) {
	svc := &Service{LLM: ModelOrNone(&llmclient.Client{})}
	var ids []pgtype.UUID
	for i := 1; i <= generateMaxReferences; i++ {
		ids = append(ids, mustUUIDForTest(t, fmt.Sprintf("00000000-0000-0000-0000-%012d", i)))
	}
	in := GenerateInput{TaskDescription: "把掃描的單據整理成一份表格。", ReferenceSkillIDs: ids}
	if _, err := svc.GenerateSkill(context.Background(), identity.Workspace{}, in); errors.Is(err, ErrTooManyReferences) {
		t.Errorf("exactly %d references were refused as too many: %v", generateMaxReferences, err)
	}
}

type fakeReferenceReader struct {
	workspace    map[string]registry.Skill
	catalog      map[string]registry.Skill
	versions     map[string]registry.Version
	versionsByID map[string]registry.Version
}

func (f fakeReferenceReader) WorkspaceSkill(_ context.Context, _, skillID pgtype.UUID) (registry.Skill, bool, error) {
	s, ok := f.workspace[pgconv.UUIDString(skillID)]
	return s, ok, nil
}

func (f fakeReferenceReader) CatalogSkill(_ context.Context, skillID pgtype.UUID) (registry.Skill, bool, error) {
	s, ok := f.catalog[pgconv.UUIDString(skillID)]
	return s, ok, nil
}

func (f fakeReferenceReader) LatestVersion(_ context.Context, _, skillID pgtype.UUID) (registry.Version, bool, error) {
	v, ok := f.versions[pgconv.UUIDString(skillID)]
	return v, ok, nil
}

func (f fakeReferenceReader) WorkspaceVersion(_ context.Context, workspaceID, versionID pgtype.UUID) (registry.Version, bool, error) {
	if version, ok := f.versionsByID[pgconv.UUIDString(versionID)]; ok && version.WorkspaceID == workspaceID {
		return version, true, nil
	}
	for _, version := range f.versions {
		if version.ID == versionID && version.WorkspaceID == workspaceID {
			return version, true, nil
		}
	}
	return registry.Version{}, false, nil
}

func TestCreationReferenceUsesTheRequestedVersion(t *testing.T) {
	ws := identity.Workspace{ID: mustUUIDForTest(t, "10000000-0000-0000-0000-000000000031")}
	skillID := mustUUIDForTest(t, "20000000-0000-0000-0000-000000000032")
	requestedID := mustUUIDForTest(t, "30000000-0000-0000-0000-000000000033")
	latestID := mustUUIDForTest(t, "40000000-0000-0000-0000-000000000034")
	const requestedKey = "packages/requested-reference.zip"
	const latestKey = "packages/latest-reference.zip"

	svc := &Service{
		Store: fakeObjectStore{
			requestedKey: zipBytes(t, map[string]string{"SKILL.md": "---\nname: requested\ndescription: requested version\n---\n\nRequested."}),
			latestKey:    zipBytes(t, map[string]string{"SKILL.md": "---\nname: latest\ndescription: latest version\n---\n\nLatest."}),
		},
		References: fakeReferenceReader{
			workspace: map[string]registry.Skill{pgconv.UUIDString(skillID): {
				ID: skillID, WorkspaceID: ws.ID, Name: "reference", Redistribution: "self_supplied",
			}},
			versions: map[string]registry.Version{pgconv.UUIDString(skillID): {
				ID: latestID, SkillID: skillID, WorkspaceID: ws.ID, PackageObjectKey: latestKey,
			}},
			versionsByID: map[string]registry.Version{pgconv.UUIDString(requestedID): {
				ID: requestedID, SkillID: skillID, WorkspaceID: ws.ID, PackageObjectKey: requestedKey,
			}},
		},
	}

	fixed, reference, err := svc.ReadCreationReference(context.Background(), ws, skillID, requestedID)
	if err != nil {
		t.Fatalf("ReadCreationReference: %v", err)
	}
	if fixed.VersionID != requestedID || reference.SkillMD != "---\nname: requested\ndescription: requested version\n---\n\nRequested." {
		t.Errorf("reference = %+v %+v, want requested version %v", fixed, reference, requestedID)
	}
}

type fakeObjectStore map[string][]byte

func (f fakeObjectStore) Put(_ context.Context, key string, data []byte) error {
	f[key] = data
	return nil
}

func (f fakeObjectStore) Get(_ context.Context, key string) ([]byte, error) {
	data, ok := f[key]
	if !ok {
		return nil, fmt.Errorf("fakeObjectStore: no object %q: %w", key, fs.ErrNotExist)
	}
	return data, nil
}

func TestAnUnresolvableReferenceIsRefusedBeforeTheGateway(t *testing.T) {
	svc := &Service{
		LLM:        ModelOrNone(&llmclient.Client{}),
		References: fakeReferenceReader{},
	}
	missing := mustUUIDForTest(t, "99999999-9999-9999-9999-999999999999")
	in := GenerateInput{TaskDescription: "把掃描的單據整理成一份表格。", ReferenceSkillIDs: []pgtype.UUID{missing}}
	if _, err := svc.GenerateSkill(context.Background(), identity.Workspace{}, in); !errors.Is(err, ErrReferenceUnavailable) {
		t.Errorf("err = %v, want ErrReferenceUnavailable", err)
	}
}

func assertResolvedReferenceCarriesSkillMD(t *testing.T, ref ReferenceSkill, prov referenceProvenance, skillID, versionID pgtype.UUID, skillMDContent string) {
	t.Helper()
	if ref.Name != "reference-skill" || ref.SkillMD != skillMDContent {
		t.Errorf("resolved reference = %+v, want the stored SKILL.md verbatim", ref)
	}
	if prov.SkillID != skillID || prov.VersionID != versionID || prov.Name != "reference-skill" {
		t.Errorf("provenance = %+v, want skill/version ids and the name", prov)
	}
}

func assertReferenceSkillMDReachesGatewayRequest(t *testing.T, ref ReferenceSkill, skillMDContent string) {
	t.Helper()
	const skillResp = `{"skill":{"name":"a","description":"b","body":"c"},"model":"m","prompt_version":"v"}`
	fakeSvc, captured := requestCapturingStub(t, skillResp)
	if _, err := fakeSvc.generateOnce(context.Background(),
		generation{task: "抽出重點。", references: []ReferenceSkill{ref}}); err != nil {
		t.Fatalf("generateOnce: %v", err)
	}
	var sent struct {
		References []struct {
			Name    string `json:"name"`
			SkillMD string `json:"skill_md"`
		} `json:"references"`
	}
	if err := json.Unmarshal(*captured, &sent); err != nil {
		t.Fatal(err)
	}
	if len(sent.References) != 1 || sent.References[0].SkillMD != skillMDContent {
		t.Errorf("references[0].skill_md = %+v, want the reference's SKILL.md verbatim", sent.References)
	}
}

func assertGenerationInputsCarryIDsNotContent(t *testing.T, prov referenceProvenance, skillMDContent string, skillID, versionID pgtype.UUID) {
	t.Helper()
	raw, err := marshalGenerationInputs(nil, []referenceProvenance{prov})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), skillMDContent) {
		t.Fatal("the reference's SKILL.md content leaked into generation_inputs")
	}
	var got struct {
		References []struct {
			SkillID   string `json:"skill_id"`
			VersionID string `json:"version_id"`
			Name      string `json:"name"`
		} `json:"references"`
	}
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	if len(got.References) != 1 ||
		got.References[0].SkillID != pgconv.UUIDString(skillID) ||
		got.References[0].VersionID != pgconv.UUIDString(versionID) ||
		got.References[0].Name != "reference-skill" {
		t.Errorf("generation_inputs.references = %+v, want one entry naming the resolved skill/version", got.References)
	}
}

func TestAReadableReferencesSkillMDReachesTheGateway(t *testing.T) {
	const skillMDContent = "---\nname: reference-skill\ndescription: A worked example.\n---\n\nDo the thing.\n"
	ws := identity.Workspace{ID: mustUUIDForTest(t, "10000000-0000-0000-0000-000000000001")}
	skillID := mustUUIDForTest(t, "20000000-0000-0000-0000-000000000002")
	versionID := mustUUIDForTest(t, "30000000-0000-0000-0000-000000000003")
	const objectKey = "packages/reference.zip"

	store := fakeObjectStore{objectKey: zipBytes(t, map[string]string{"SKILL.md": skillMDContent})}
	svc := &Service{
		Store: store,
		References: fakeReferenceReader{
			workspace: map[string]registry.Skill{
				pgconv.UUIDString(skillID): {ID: skillID, WorkspaceID: ws.ID, Name: "reference-skill", Redistribution: "self_supplied"},
			},
			versions: map[string]registry.Version{
				pgconv.UUIDString(skillID): {ID: versionID, SkillID: skillID, WorkspaceID: ws.ID, PackageObjectKey: objectKey},
			},
		},
	}

	ref, prov, err := svc.resolveReference(context.Background(), ws, skillID)
	if err != nil {
		t.Fatalf("resolveReference: %v", err)
	}
	assertResolvedReferenceCarriesSkillMD(t, ref, prov, skillID, versionID, skillMDContent)
	assertReferenceSkillMDReachesGatewayRequest(t, ref, skillMDContent)
	assertGenerationInputsCarryIDsNotContent(t, prov, skillMDContent, skillID, versionID)
}

func TestACreationReferenceIsRefusedOnlyWhenItsRedistributionIsBlocked(t *testing.T) {
	const objectKey = "packages/creation-reference.zip"
	ws := identity.Workspace{ID: mustUUIDForTest(t, "10000000-0000-0000-0000-000000000021")}
	skillID := mustUUIDForTest(t, "20000000-0000-0000-0000-000000000022")
	versionID := mustUUIDForTest(t, "30000000-0000-0000-0000-000000000023")
	skillMD := "---\nname: reference-skill\ndescription: A worked example.\n---\n\nDo the thing.\n"

	for _, tc := range []struct {
		redistribution registry.Redistribution
		wantRefused    bool
	}{
		{registry.RedistributionSelfSupplied, false},
		{registry.RedistributionBlocked, true},
	} {
		t.Run(string(tc.redistribution), func(t *testing.T) {
			svc := &Service{
				Store: fakeObjectStore{objectKey: zipBytes(t, map[string]string{"SKILL.md": skillMD})},
				References: fakeReferenceReader{
					workspace: map[string]registry.Skill{pgconv.UUIDString(skillID): {
						ID: skillID, WorkspaceID: ws.ID, Name: "reference-skill", Redistribution: string(tc.redistribution),
					}},
					versions: map[string]registry.Version{pgconv.UUIDString(skillID): {
						ID: versionID, SkillID: skillID, WorkspaceID: ws.ID, PackageObjectKey: objectKey,
					}},
				},
			}
			fixed, _, err := svc.ReadCreationReference(context.Background(), ws, skillID, versionID)
			if tc.wantRefused {
				if !errors.Is(err, ErrReferenceUnavailable) {
					t.Errorf("err = %v, want ErrReferenceUnavailable", err)
				}
				return
			}
			if err != nil || fixed.VersionID != versionID {
				t.Errorf("ReadCreationReference = %+v, %v; want the skill's latest version", fixed, err)
			}
		})
	}
}

func TestAReferenceMustBeLiveUnheldAndRedistributable(t *testing.T) {
	hold := "license-review"
	allowed, unknown, blocked := string(registry.RedistributionAllowed), string(registry.RedistributionUnknown), string(registry.RedistributionBlocked)
	for _, tc := range []struct {
		name  string
		skill registry.Skill
		want  bool
	}{
		{"a live skill under no hold", registry.Skill{Redistribution: allowed}, true},
		{"one whose licence nobody has confirmed", registry.Skill{Redistribution: unknown}, true},
		{"one taken down", registry.Skill{TakedownAt: pgtype.Timestamptz{Valid: true}, Redistribution: allowed}, false},
		{"one under an access hold", registry.Skill{AccessRestriction: &hold, Redistribution: allowed}, false},
		{"one whose redistribution is blocked", registry.Skill{Redistribution: blocked}, false},
	} {
		if got := referenceable(tc.skill); got != tc.want {
			t.Errorf("%s: referenceable = %v, want %v", tc.name, got, tc.want)
		}
	}
}

func TestALongReferenceIsCutToLeaveRoomForTheMarker(t *testing.T) {
	ws := identity.Workspace{ID: mustUUIDForTest(t, "10000000-0000-0000-0000-000000000011")}
	skillID := mustUUIDForTest(t, "20000000-0000-0000-0000-000000000012")
	versionID := mustUUIDForTest(t, "30000000-0000-0000-0000-000000000013")
	const objectKey = "packages/long-reference.zip"

	longBody := strings.Repeat("台", 30000)
	skillMD := "---\nname: reference-skill\ndescription: A worked example.\n---\n\n" + longBody + "\n"
	store := fakeObjectStore{objectKey: zipBytes(t, map[string]string{"SKILL.md": skillMD})}
	svc := &Service{
		Store: store,
		References: fakeReferenceReader{
			workspace: map[string]registry.Skill{
				pgconv.UUIDString(skillID): {ID: skillID, WorkspaceID: ws.ID, Name: "reference-skill", Redistribution: "self_supplied"},
			},
			versions: map[string]registry.Version{
				pgconv.UUIDString(skillID): {ID: versionID, SkillID: skillID, WorkspaceID: ws.ID, PackageObjectKey: objectKey},
			},
		},
	}

	ref, _, err := svc.resolveReference(context.Background(), ws, skillID)
	if err != nil {
		t.Fatalf("resolveReference: %v", err)
	}
	if n := len([]rune(ref.SkillMD)); n > generateMaxReferenceChars {
		t.Errorf("resolved reference is %d runes, want at most %d (the cap apps/llm enforces)", n, generateMaxReferenceChars)
	}
	if !strings.HasSuffix(ref.SkillMD, referenceTruncationMarker) {
		t.Errorf("a cut reference does not end with the truncation marker: %q", ref.SkillMD[max(0, len(ref.SkillMD)-40):])
	}
}

func TestADisallowedDiagramMediaTypeIsRefused(t *testing.T) {
	svc := &Service{LLM: ModelOrNone(&llmclient.Client{})}
	in := GenerateInput{Diagram: &GenerateDiagram{MediaType: "image/svg+xml", Data: []byte("<svg/>")}}
	if _, err := svc.GenerateSkill(context.Background(), identity.Workspace{}, in); !errors.Is(err, ErrDiagramInvalid) {
		t.Errorf("err = %v, want ErrDiagramInvalid", err)
	}
}

func TestReferencesAloneWithNoDescriptionOrDiagramIsRefused(t *testing.T) {
	svc := &Service{LLM: ModelOrNone(&llmclient.Client{})}
	someID := mustUUIDForTest(t, "40000000-0000-0000-0000-000000000001")
	in := GenerateInput{ReferenceSkillIDs: []pgtype.UUID{someID}}
	if _, err := svc.GenerateSkill(context.Background(), identity.Workspace{}, in); !errors.Is(err, ErrGenerateNoInput) {
		t.Errorf("err = %v, want ErrGenerateNoInput", err)
	}
}

func TestValidateCreationDraftReportsWhyThePackageCouldNotBeBuilt(t *testing.T) {
	g := goodGeneratedSkill()
	g.Files = []GeneratedFile{{Path: "SKILL.md", Content: "---\nlicense: MIT\n---\n"}}
	check, err := (&Service{}).ValidateCreationDraft(context.Background(), g)
	hash, report, blocked := check.ContentHash, check.Report, check.Blocked
	if err != nil || !blocked || hash != "" {
		t.Fatalf("a second SKILL.md must block without error: hash=%q blocked=%v err=%v", hash, blocked, err)
	}
	if !strings.Contains(report, "a second SKILL.md") || !strings.Contains(report, "license") {
		t.Fatalf("the report does not say what to change: %s", report)
	}
}

func TestTheGenerationLeaseOutlastsEveryAttemptPlusTheImportThatFollowsTheLast(t *testing.T) {
	longestRun := generateMaxAttempts*generateTimeout + importEnrichmentWindow
	if generateSlotLease <= longestRun {
		t.Fatalf("lease %v ends before the longest generation %v; a second paid generation could take the slot", generateSlotLease, longestRun)
	}
}

type deadlineRecorder struct {
	*httptest.ResponseRecorder
	deadline time.Time
}

func (d *deadlineRecorder) SetWriteDeadline(t time.Time) error {
	d.deadline = t
	return nil
}

func TestAGenerateRequestMayWriteItsAnswerForAsLongAsTheLongestGenerationTakes(t *testing.T) {
	rec := &deadlineRecorder{ResponseRecorder: httptest.NewRecorder()}
	before := time.Now()
	(&Handler{}).Generate(rec, httptest.NewRequest(http.MethodPost, "/skills/generate", strings.NewReader("{}")))
	if rec.deadline.Before(before.Add(GenerateLongest)) {
		t.Errorf("write deadline = %v after the request, want at least %v so a paid generation is not cut off before its answer",
			rec.deadline.Sub(before), GenerateLongest)
	}
	if longestRun := generateMaxAttempts*generateTimeout + importEnrichmentWindow; GenerateLongest <= longestRun {
		t.Errorf("GenerateLongest = %v, want longer than every attempt plus the import %v", GenerateLongest, longestRun)
	}
}
