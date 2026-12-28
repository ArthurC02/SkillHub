package wiring

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/creation"
	identity "github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	ingest "github.com/ArthurC02/skillhub/apps/platform/internal/skill/admission"
	"github.com/ArthurC02/skillhub/apps/platform/internal/skill/admission/mcptools"
	catalog "github.com/ArthurC02/skillhub/apps/platform/internal/skill/discovery"
	testlab "github.com/ArthurC02/skillhub/apps/platform/internal/trial/design"

	"github.com/jackc/pgx/v5"
)

func TestCreationRedactsSecretsWithTheTraceMasker(t *testing.T) {
	s := &creation.Service{}
	WireCreationReferenceReads(s, &ingest.Service{}, &catalog.Service{})

	secret := "-----BEGIN " + "RSA PRIVATE KEY-----"
	if s.Mask == nil {
		t.Fatal("creation was wired without a masker; every page it fetches and every message it stores keeps its secrets")
	}
	if got := s.Mask("pasted: " + secret); strings.Contains(got, secret) {
		t.Errorf("Mask left the private key header in place: %q", got)
	}
}

func TestCreationSeesEachListedMCPToolByTheNameADraftMustDeclare(t *testing.T) {
	got := creationMCPTools([]mcptools.Tool{{Server: "calendar", Tool: "create_event", Purpose: "建立事件", Parameters: "title, start", ServerURL: "https://cal.example"}})

	want := []creation.MCPTool{{Reference: "mcp__calendar__create_event", Purpose: "建立事件", Parameters: "title, start"}}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("creation tools = %+v, want %+v", got, want)
	}
}

func TestAReferenceWhoseCatalogFactsCannotBeReadIsMarkedUnknown(t *testing.T) {
	ref := creation.Reference{SkillID: "11111111-1111-4111-8111-111111111111", VersionID: "22222222-2222-4222-8222-222222222222"}

	addCatalogFacts(context.Background(), &catalog.Service{}, &ref)

	if ref.Tier != "unknown" || ref.ScanStatus != "unknown" || ref.Warnings != nil {
		t.Errorf("tier = %q scan = %q warnings = %v, want an explicit unknown with no warning count", ref.Tier, ref.ScanStatus, ref.Warnings)
	}
}

func TestOnlyAnUnusableReferenceReachesCreationAsNotFound(t *testing.T) {
	outage := errors.New("connection reset")
	for _, tc := range []struct {
		name         string
		err          error
		wantNotFound bool
	}{
		{"unusable", ingest.ErrReferenceUnavailable, true},
		{"malformed id", creation.ErrInvalidCommand, true},
		{"outage", outage, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := referenceReadError(tc.err)
			if errors.Is(got, creation.ErrNotFound) != tc.wantNotFound || !errors.Is(got, tc.err) {
				t.Errorf("err = %v, want not-found %v and the cause kept", got, tc.wantNotFound)
			}
		})
	}
}

func TestSavingACreationIntoAFullSkillSaysWhyAndWhatToDo(t *testing.T) {
	for _, tc := range []struct {
		name    string
		failure error
		limit   bool
	}{
		{"the skill is full", testlab.ErrSkillFull, true},
		{"another failure", testlab.ErrNotFound, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := &creation.Service{CreateAcceptanceTestCase: func(context.Context, pgx.Tx, identity.Workspace, string, string, string, []string) (string, error) {
				return "", tc.failure
			}}
			ExplainFullSkillToCreator(s)

			_, err := s.CreateAcceptanceTestCase(t.Context(), nil, identity.Workspace{}, "", "", "", nil)

			var reached creation.LimitReached
			if errors.As(err, &reached) != tc.limit {
				t.Fatalf("err = %v, want a creation limit: %t", err, tc.limit)
			}
			if tc.limit && (!strings.Contains(reached.Sentence, "50 題") || !strings.Contains(reached.Sentence, "刪掉")) {
				t.Fatalf("sentence = %q, want the limit and what to do", reached.Sentence)
			}
			if !tc.limit && !errors.Is(err, tc.failure) {
				t.Fatalf("err = %v, want %v untouched", err, tc.failure)
			}
		})
	}
}
