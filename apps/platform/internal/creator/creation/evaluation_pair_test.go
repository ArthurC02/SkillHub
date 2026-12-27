package creation

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"

	identity "github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/jackc/pgx/v5"
)

func TestEvaluationCasesNeedTwoDifferentValidInputs(t *testing.T) {
	for _, tc := range []struct {
		name  string
		cases []ChallengeCase
		want  bool
	}{
		{"none", nil, false},
		{"one", pairedEvaluationCases()[:1], false},
		{"two", pairedEvaluationCases(), true},
		{"three", append(pairedEvaluationCases(), aChallengeCase()), true},
		{"four", append(pairedEvaluationCases(), aChallengeCase(), aChallengeCase()), false},
		{"same input", []ChallengeCase{aChallengeCase(), aChallengeCase()}, false},
		{"blank criterion", []ChallengeCase{aChallengeCase(), {Name: "second", Prompt: "other", Criteria: []string{" "}}}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := completeEvaluationCases(tc.cases); got != tc.want {
				t.Fatalf("completeEvaluationCases = %v, want %v", got, tc.want)
			}
		})
	}
	duplicate := pairedEvaluationCases()
	duplicate[1].Prompt = " \n" + duplicate[0].Prompt + "\t"
	if completeEvaluationCases(duplicate) {
		t.Fatal("surrounding whitespace cannot make a second input")
	}
}

func TestAnIncompleteEvaluationProposalCannotReplaceTheConfirmedRequirements(t *testing.T) {
	for _, cases := range [][]ChallengeCase{nil, pairedEvaluationCases()[:1], {aChallengeCase(), aChallengeCase()}} {
		e := fundedSession(Snapshot{Brief: "original", BriefConfirmed: true, AcceptanceCriteria: []string{"original criterion"}, SampleInput: "original input", ChallengeCases: pairedEvaluationCases()})
		r := &StepResult{Outcome: outcomeConfirmBrief, Message: "confirm", Brief: "replacement", AcceptanceCriteria: []string{"replacement criterion"}, SampleInput: "replacement input", ChallengeCases: cases}
		state, next, err := (&Service{}).proposal(context.Background(), 3, &e, r, nil)
		if err != nil || next || state != StateWaitingInput || e.Snapshot.PendingAction != NothingPending {
			t.Fatalf("incomplete proposal state=%s next=%v err=%v", state, next, err)
		}
		if e.Snapshot.Brief != "original" || !e.Snapshot.BriefConfirmed || e.Snapshot.SampleInput != "original input" || !reflect.DeepEqual(e.Snapshot.AcceptanceCriteria, []string{"original criterion"}) || !reflect.DeepEqual(e.Snapshot.ChallengeCases, pairedEvaluationCases()) {
			t.Fatalf("incomplete proposal replaced confirmed data: %+v", e.Snapshot)
		}
		if !strings.Contains(lastMessage(e.Snapshot), "評估案例") || e.Snapshot.Draft != nil || e.Snapshot.ToolCalls != 0 {
			t.Fatalf("incomplete proposal did not name its missing cases: %+v", e.Snapshot)
		}
	}
}

func TestALegacyBriefCanConfirmNewEvaluationCasesWithoutChangingItsText(t *testing.T) {
	e := fundedSession(Snapshot{Brief: "original", BriefConfirmed: true})
	r := &StepResult{Outcome: outcomeConfirmBrief, Message: "confirm the evaluation cases", ChallengeCases: pairedEvaluationCases()}
	state, next, err := (&Service{}).proposal(context.Background(), 3, &e, r, nil)
	if err != nil || next || state != StateWaitingConfirmation || e.Snapshot.BriefConfirmed || e.Snapshot.PendingAction != PendingBriefConfirmation || e.Snapshot.Brief != "original" || !reflect.DeepEqual(e.Snapshot.ChallengeCases, pairedEvaluationCases()) {
		t.Fatalf("legacy case proposal state=%s next=%v snapshot=%+v err=%v", state, next, e.Snapshot, err)
	}
}

func TestConfirmingALegacyBriefRepairsItsCasesBeforeMarkingItConfirmed(t *testing.T) {
	p := Snapshot{Brief: "original", PendingAction: PendingBriefConfirmation, ChallengeCases: pairedEvaluationCases()[:1]}
	outcome, err := confirmBrief(&p)
	if err != nil || !outcome.queueStep || p.BriefConfirmed || p.PendingAction != NothingPending || !strings.Contains(lastMessage(p), "評估案例") {
		t.Fatalf("legacy confirmation outcome=%+v snapshot=%+v err=%v", outcome, p, err)
	}
}

func TestALegacyDraftCannotMaterializeBeforeItsEvaluationCasesAreConfirmed(t *testing.T) {
	for _, kind := range []string{commandMaterialize, commandFinalize, commandConfirmDuplicate} {
		t.Run(kind, func(t *testing.T) {
			p := saveableSnapshot()
			p.ChallengeCases = pairedEvaluationCases()[:1]
			if kind == commandConfirmDuplicate {
				p.PendingAction, p.PendingMaterialize = PendingDuplicateAcknowledgement, commandMaterialize
			}
			draft := p.Draft
			outcome, err := (&Service{Materialize: materializer()}).saveWithCheckedSources(context.Background(), identity.Workspace{}, &p, Command{Kind: kind, ContentHash: draft.ContentHash})
			if err != nil || !outcome.queueStep || outcome.materialize != "" || p.BriefConfirmed || p.Candidate != nil || p.Draft != draft || !strings.Contains(lastMessage(p), "評估案例") {
				t.Fatalf("legacy save outcome=%+v snapshot=%+v err=%v", outcome, p, err)
			}
		})
	}
}

func TestAnExistingCandidateCanStillBeSelectedWithoutCreatingAnotherVersion(t *testing.T) {
	p := saveableSnapshot()
	p.ChallengeCases = nil
	p.Candidate = &Candidate{SkillID: "existing", VersionID: "immutable"}
	outcome, err := (&Service{}).saveWithCheckedSources(context.Background(), identity.Workspace{}, &p, Command{Kind: commandFinalize, ContentHash: p.Draft.ContentHash})
	if err != nil || outcome.state != StateSaved || outcome.queueStep || outcome.materialize != "" || p.Candidate.VersionID != "immutable" {
		t.Fatalf("existing candidate outcome=%+v snapshot=%+v err=%v", outcome, p, err)
	}
}

func TestEvaluationCasesAreCreatedEvenWithoutTheSeparateAcceptanceCase(t *testing.T) {
	var prompts []string
	s := &Service{CreateAcceptanceTestCase: func(_ context.Context, _ pgx.Tx, _ identity.Workspace, _, _, prompt string, _ []string) (string, error) {
		prompts = append(prompts, prompt)
		return prompt, nil
	}}
	p := Snapshot{ChallengeCases: pairedEvaluationCases()}
	candidate := Candidate{SkillID: "skill"}
	if err := s.attachAcceptanceTestCase(context.Background(), nil, identity.Workspace{}, p, &candidate); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(prompts, []string{p.ChallengeCases[0].Prompt, p.ChallengeCases[1].Prompt}) || len(candidate.ChallengeTestCaseIDs) != 2 || candidate.TestCaseID != "" {
		t.Fatalf("prompts=%v candidate=%+v, want both evaluation cases", prompts, candidate)
	}
}

func TestAMissingTestCaseWriterRefusesTheCandidate(t *testing.T) {
	err := (&Service{}).attachAcceptanceTestCase(context.Background(), nil, identity.Workspace{}, Snapshot{ChallengeCases: pairedEvaluationCases()}, &Candidate{})
	if !errors.Is(err, ErrUnavailable) {
		t.Fatalf("missing case writer = %v, want ErrUnavailable", err)
	}
}
