package testlab

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/audit"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/integration/modelbudget"
	limits "github.com/ArthurC02/skillhub/apps/platform/internal/shared/contractlimits/gen"
)

const (
	MaxFileBytes = 25 << 20

	MaxTestCaseBytes = 100 << 20

	MaxFilesPerTestCase = 20

	DatasetRetention = 90 * 24 * time.Hour

	datasetCleanupHold = time.Hour
)

const (
	MaxNameChars      = limits.CreateTestCaseBodyNameMaxLength
	MaxPromptChars    = limits.CreateTestCaseBodyUserPromptMaxLength
	MaxCriterionChars = limits.AcceptanceCriterionTextMaxLength
	MaxCriteria       = 20 // one-number: maxCriteria

	MaxTestCasesPerSkill = 50

	maxConfirmedCreationCriteria = 12 // one-number: creationMaxAcceptanceCriteria
)

var (
	ErrNotFound = errors.New("找不到這個 Test Case")

	ErrInvalid = errors.New("請求內容無效")

	ErrLimitExceeded             = errors.New("超過上限")
	ErrSkillFull                 = fmt.Errorf("這個小工具的測試題已經到上限（每個小工具最多 %d 題），請先刪掉用不到的測試題再建立。", MaxTestCasesPerSkill)
	errRegistryReadNotConfigured = errors.New("testlab: registry owner read is not configured")
	errPersistenceNotConfigured  = errors.New("testlab: persistence is not configured")
)

type SkillFacts struct {
	Name    string
	Summary *string
}

type ObjectStore interface {
	PutFrom(ctx context.Context, key string, content io.Reader, size int64) error

	Open(ctx context.Context, key string) (io.ReadCloser, int64, error)
	Remove(ctx context.Context, key string) error
}

type Service struct {
	Pool  *pgxpool.Pool
	Store ObjectStore

	ReadSkill              func(ctx context.Context, workspaceID, skillID pgtype.UUID) (SkillFacts, bool, error)
	LockLiveSkillForCreate func(ctx context.Context, tx pgx.Tx, workspaceID, skillID pgtype.UUID) (bool, error)
	MayStoreObjects        func(context.Context, gen.DBTX, pgtype.UUID) (bool, error)

	ClearSightings func(ctx context.Context, tx pgx.Tx, ids []pgtype.UUID) error

	ValidateCheck CheckValidator

	LLM CriteriaSuggester

	Budgets *modelbudget.Service

	Billing SuggestBilling
}

type Criterion struct {
	ID   string `json:"id"`
	Text string `json:"text"`

	Source string `json:"source"`

	ConfirmedAt *time.Time `json:"confirmed_at"`

	Check *Check `json:"check,omitempty"`
}

type TestCase struct {
	ID                 pgtype.UUID
	WorkspaceID        pgtype.UUID
	SkillID            pgtype.UUID
	Name               string
	UserPrompt         string
	AcceptanceCriteria []byte
	CreatedAt          pgtype.Timestamptz
	UpdatedAt          pgtype.Timestamptz
	DeletedAt          pgtype.Timestamptz
	Rubric             []byte
	SimulatedUserFacts []string
}

func testCaseOf(row gen.TestCase) TestCase {
	return TestCase{
		ID: row.ID, WorkspaceID: row.WorkspaceID, SkillID: row.SkillID,
		Name: row.Name, UserPrompt: row.UserPrompt,
		AcceptanceCriteria: row.AcceptanceCriteria, CreatedAt: row.CreatedAt,
		UpdatedAt: row.UpdatedAt, DeletedAt: row.DeletedAt, Rubric: row.Rubric,
		SimulatedUserFacts: row.SimulatedUserFacts,
	}
}

const (
	SourceUser      = "user"
	SourceSuggested = "suggested"
)

type Rubric struct {
	Version string       `json:"version"`
	Items   []RubricItem `json:"items"`
}

type RubricItem struct {
	ID   string `json:"id"`
	Text string `json:"text"`

	Weight *float64 `json:"weight,omitempty"`

	EvidenceRequired bool `json:"evidence_required"`
}

const MaxRubricItems = limits.RubricItemsMaxItems

const MaxRubricVersionChars = limits.RubricVersionMaxLength

type TestCaseEdit struct {
	Name, Prompt       *string
	ReplaceRubric      bool
	Rubric             *Rubric
	SimulatedUserFacts *[]string
}

func (s *Service) EditTestCase(ctx context.Context, ws identity.Workspace, id pgtype.UUID, edit TestCaseEdit) (TestCase, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return TestCase{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := gen.New(tx)

	tc, err := q.LockTestCase(ctx, gen.LockTestCaseParams{ID: id, WorkspaceID: ws.ID})
	if errors.Is(err, pgx.ErrNoRows) {
		return TestCase{}, ErrNotFound
	}
	if err != nil {
		return TestCase{}, err
	}
	name, prompt, err := validateDraft(valueOr(edit.Name, tc.Name), valueOr(edit.Prompt, tc.UserPrompt))
	if err != nil {
		return TestCase{}, err
	}
	var rubric []byte
	if edit.ReplaceRubric {
		if rubric, err = encodedRubric(edit.Rubric, tc.AcceptanceCriteria); err != nil {
			return TestCase{}, err
		}
	}
	facts, err := validSimulatedUserFacts(edit.SimulatedUserFacts, tc.SimulatedUserFacts)
	if err != nil {
		return TestCase{}, err
	}
	updated, err := q.UpdateTestCase(ctx, gen.UpdateTestCaseParams{ID: tc.ID, WorkspaceID: ws.ID, Name: name, UserPrompt: prompt})
	if err != nil {
		return TestCase{}, err
	}
	if edit.SimulatedUserFacts != nil {
		if updated, err = q.UpdateTestCaseSimulatedUserFacts(ctx, gen.UpdateTestCaseSimulatedUserFactsParams{
			ID: tc.ID, WorkspaceID: ws.ID, SimulatedUserFacts: facts,
		}); err != nil {
			return TestCase{}, err
		}
	}
	if edit.ReplaceRubric {
		if updated, err = q.UpdateTestCaseRubric(ctx, gen.UpdateTestCaseRubricParams{ID: tc.ID, WorkspaceID: ws.ID, Rubric: rubric}); err != nil {
			return TestCase{}, err
		}
	}
	return testCaseOf(updated), tx.Commit(ctx)
}

func valueOr(v *string, current string) string {
	if v == nil {
		return current
	}
	return *v
}

func encodedRubric(r *Rubric, storedCriteria []byte) ([]byte, error) {
	if r == nil {
		return nil, nil
	}
	criteria, err := DecodeCriteria(storedCriteria)
	if err != nil {
		return nil, err
	}
	clean, err := validateRubric(*r, criteria)
	if err != nil {
		return nil, err
	}
	return json.Marshal(clean)
}

func validateRubric(r Rubric, criteria []Criterion) (Rubric, error) {
	r.Version = strings.TrimSpace(r.Version)
	switch {
	case r.Version == "":
		return Rubric{}, fmt.Errorf("%w: rubric 的 version 不能空白", ErrInvalid)
	case utf8.RuneCountInString(r.Version) > MaxRubricVersionChars:
		return Rubric{}, fmt.Errorf("%w: rubric 的 version 最多 %d 個字", ErrInvalid, MaxRubricVersionChars)
	case len(r.Items) == 0:

		return Rubric{}, fmt.Errorf("%w: rubric 至少要有一條；要移除 rubric 請送 null", ErrInvalid)
	case len(r.Items) > MaxRubricItems:
		return Rubric{}, fmt.Errorf("%w: 一個 Test Case 的 rubric 最多 %d 條", ErrLimitExceeded, MaxRubricItems)
	}

	known := make(map[string]bool, len(criteria))
	for _, c := range criteria {
		known[c.ID] = true
	}
	seen := make(map[string]bool, len(r.Items))
	items := make([]RubricItem, 0, len(r.Items))
	for _, it := range r.Items {
		it.Text = strings.TrimSpace(it.Text)
		switch {
		case !known[it.ID]:
			return Rubric{}, fmt.Errorf(
				"%w: rubric 條目 %q 對不上任何驗收條件；條目的 id 必須是它要強化的那條驗收條件", ErrInvalid, it.ID)
		case seen[it.ID]:
			return Rubric{}, fmt.Errorf("%w: 驗收條件 %q 有兩條 rubric", ErrInvalid, it.ID)
		case it.Text == "":
			return Rubric{}, fmt.Errorf("%w: rubric 條目的文字不能空白", ErrInvalid)
		case utf8.RuneCountInString(it.Text) > MaxCriterionChars:
			return Rubric{}, fmt.Errorf("%w: rubric 條目的文字最多 %d 個字", ErrInvalid, MaxCriterionChars)
		}
		seen[it.ID] = true
		items = append(items, it)
	}
	r.Items = items
	return r, nil
}

func DecodeRubric(raw []byte) (*Rubric, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return nil, nil
	}
	r := &Rubric{}
	if err := json.Unmarshal(raw, r); err != nil {
		return nil, fmt.Errorf("decode rubric: %w", err)
	}
	return r, nil
}

func (s *Service) CreateTestCase(ctx context.Context, ws identity.Workspace, skillID pgtype.UUID, name, prompt string) (TestCase, error) {
	name, prompt, err := validateDraft(name, prompt)
	if err != nil {
		return TestCase{}, err
	}
	if s.LockLiveSkillForCreate == nil {
		return TestCase{}, errRegistryReadNotConfigured
	}
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return TestCase{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if err := lockSkillWithRoom(ctx, s, tx, ws.ID, skillID); err != nil {
		return TestCase{}, err
	}

	row, err := gen.New(tx).CreateTestCase(ctx, gen.CreateTestCaseParams{
		WorkspaceID:        ws.ID,
		SkillID:            skillID,
		Name:               name,
		UserPrompt:         prompt,
		AcceptanceCriteria: []byte("[]"),
	})
	if err != nil {
		return TestCase{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return TestCase{}, err
	}
	return testCaseOf(row), nil
}

func lockSkillWithRoom(ctx context.Context, s *Service, tx pgx.Tx, workspaceID, skillID pgtype.UUID) error {
	found, err := s.LockLiveSkillForCreate(ctx, tx, workspaceID, skillID)
	if err != nil {
		return err
	}
	if !found {
		return ErrNotFound
	}
	held, err := gen.New(tx).CountSkillTestCases(ctx, gen.CountSkillTestCasesParams{WorkspaceID: workspaceID, SkillID: skillID})
	if err != nil {
		return err
	}
	if held >= MaxTestCasesPerSkill {
		return ErrSkillFull
	}
	return nil
}

type ConfirmedTestCase struct {
	Name     string
	Prompt   string
	Criteria []string
}

func (s *Service) CreateTestCaseWithCriteria(
	ctx context.Context, tx pgx.Tx, ws identity.Workspace, skillID pgtype.UUID, confirmed ConfirmedTestCase,
) (TestCase, error) {
	name, prompt, err := validateDraft(confirmed.Name, confirmed.Prompt)
	if err != nil {
		return TestCase{}, err
	}
	if len(confirmed.Criteria) > maxConfirmedCreationCriteria {
		return TestCase{}, fmt.Errorf("%w: 一個 Test Case 最多 %d 條驗收條件", ErrLimitExceeded, maxConfirmedCreationCriteria)
	}
	list := make([]Criterion, len(confirmed.Criteria))
	now := time.Now().UTC()
	for i, text := range confirmed.Criteria {
		text, err = validateCriterion(text)
		if err != nil {
			return TestCase{}, err
		}
		list[i] = Criterion{ID: newCriterionID(), Text: text, Source: SourceUser, ConfirmedAt: &now}
	}

	encoded, err := json.Marshal(list)
	if err != nil {
		return TestCase{}, err
	}
	if s.LockLiveSkillForCreate == nil {
		return TestCase{}, errRegistryReadNotConfigured
	}
	if err := lockSkillWithRoom(ctx, s, tx, ws.ID, skillID); err != nil {
		return TestCase{}, err
	}
	row, err := gen.New(tx).CreateTestCase(ctx, gen.CreateTestCaseParams{
		WorkspaceID:        ws.ID,
		SkillID:            skillID,
		Name:               name,
		UserPrompt:         prompt,
		AcceptanceCriteria: encoded,
	})
	return testCaseOf(row), err
}

func (s *Service) GetTestCase(ctx context.Context, ws identity.Workspace, id pgtype.UUID) (TestCase, error) {
	tc, err := gen.New(s.Pool).GetTestCase(ctx, gen.GetTestCaseParams{ID: id, WorkspaceID: ws.ID})
	if errors.Is(err, pgx.ErrNoRows) {
		return TestCase{}, ErrNotFound
	}
	return testCaseOf(tc), err
}

type TestCaseSummary struct {
	TestCase  TestCase
	SkillName string
}

func (s *Service) ListTestCases(
	ctx context.Context, ws identity.Workspace, skillID pgtype.UUID, limit, offset int32,
) ([]TestCaseSummary, error) {
	if s.ReadSkill == nil {
		return nil, errRegistryReadNotConfigured
	}
	q := gen.New(s.Pool)
	var rows []gen.TestCase
	if skillID.Valid {
		all, err := q.ListTestCasesForSkill(ctx, gen.ListTestCasesForSkillParams{
			SkillID: skillID, WorkspaceID: ws.ID,
		})
		if err != nil {
			return nil, err
		}

		slices.Reverse(all)
		rows = page(all, limit, offset)
	} else {
		var err error
		if rows, err = q.ListTestCases(ctx, gen.ListTestCasesParams{
			WorkspaceID: ws.ID, Limit: limit, Offset: offset,
		}); err != nil {
			return nil, err
		}
	}

	names := make(map[pgtype.UUID]string, len(rows))
	out := make([]TestCaseSummary, 0, len(rows))
	for _, tc := range rows {
		name, seen := names[tc.SkillID]
		if !seen {

			if skill, found, err := s.ReadSkill(ctx, ws.ID, tc.SkillID); err == nil && found {
				name = skill.Name
			} else if err != nil {
				return nil, err
			}
			names[tc.SkillID] = name
		}
		out = append(out, TestCaseSummary{TestCase: testCaseOf(tc), SkillName: name})
	}
	return out, nil
}

func page(rows []gen.TestCase, limit, offset int32) []gen.TestCase {
	if offset > 0 {
		if int(offset) >= len(rows) {
			return nil
		}
		rows = rows[offset:]
	}
	if limit > 0 && int(limit) < len(rows) {
		rows = rows[:limit]
	}
	return rows
}

type Case struct {
	ID                 pgtype.UUID
	WorkspaceID        pgtype.UUID
	SkillID            pgtype.UUID
	Name               string
	UserPrompt         string
	AcceptanceCriteria []byte
	Rubric             []byte
	CreatedAt          pgtype.Timestamptz
}

func (s *Service) CasesForSkill(ctx context.Context, workspaceID, skillID pgtype.UUID) ([]Case, error) {
	if s == nil || s.Pool == nil {
		return nil, errPersistenceNotConfigured
	}
	rows, err := gen.New(s.Pool).ListTestCasesForSkill(ctx, gen.ListTestCasesForSkillParams{
		SkillID: skillID, WorkspaceID: workspaceID,
	})
	if err != nil {
		return nil, err
	}
	out := make([]Case, len(rows))
	for i, row := range rows {
		out[i] = Case{
			ID: row.ID, WorkspaceID: row.WorkspaceID, SkillID: row.SkillID,
			Name: row.Name, UserPrompt: row.UserPrompt,
			AcceptanceCriteria: row.AcceptanceCriteria, Rubric: row.Rubric, CreatedAt: row.CreatedAt,
		}
	}
	return out, nil
}

type Draft struct {
	TestCaseID pgtype.UUID
	SkillID    pgtype.UUID
	Name       string
	UserPrompt string
	Criteria   []Criterion

	Rubric   *Rubric
	Datasets []DatasetFile

	DatasetTotalBytes int64
}

type DatasetFile struct {
	DatasetID   string `json:"dataset_id"`
	FileName    string `json:"file_name"`
	ContentType string `json:"content_type"`
	SizeBytes   int64  `json:"size_bytes"`
	ContentHash string `json:"content_hash"`
}

func (s *Service) ReadDraft(ctx context.Context, workspaceID, testCaseID pgtype.UUID) (Draft, error) {
	if s == nil || s.Pool == nil {
		return Draft{}, errPersistenceNotConfigured
	}
	q := gen.New(s.Pool)
	tc, err := q.GetTestCase(ctx, gen.GetTestCaseParams{ID: testCaseID, WorkspaceID: workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return Draft{}, ErrNotFound
	}
	if err != nil {
		return Draft{}, err
	}
	return draftFromRow(ctx, q, workspaceID, tc)
}

func draftFromRow(ctx context.Context, q *gen.Queries, workspaceID pgtype.UUID, tc gen.TestCase) (Draft, error) {
	criteria, err := DecodeCriteria(tc.AcceptanceCriteria)
	if err != nil {
		return Draft{}, err
	}
	rubric, err := DecodeRubric(tc.Rubric)
	if err != nil {
		return Draft{}, err
	}
	rows, err := q.ListDatasets(ctx, gen.ListDatasetsParams{
		TestCaseID: tc.ID, WorkspaceID: workspaceID,
	})
	if err != nil {
		return Draft{}, err
	}
	draft := Draft{
		TestCaseID: tc.ID,
		SkillID:    tc.SkillID,
		Name:       tc.Name,
		UserPrompt: tc.UserPrompt,
		Criteria:   criteria,
		Rubric:     rubric,
		Datasets:   make([]DatasetFile, 0, len(rows)),
	}
	for _, d := range rows {
		draft.Datasets = append(draft.Datasets, DatasetFile{
			DatasetID:   pgconv.UUIDString(d.ID),
			FileName:    d.FileName,
			ContentType: d.ContentType,
			SizeBytes:   d.SizeBytes,
			ContentHash: d.ContentHash,
		})
		draft.DatasetTotalBytes += d.SizeBytes
	}
	return draft, nil
}

func validateDraft(name, prompt string) (string, string, error) {
	name = strings.TrimSpace(name)
	prompt = strings.TrimSpace(prompt)
	switch {
	case name == "":
		return "", "", fmt.Errorf("%w: 名稱不能空白", ErrInvalid)
	case utf8.RuneCountInString(name) > MaxNameChars:
		return "", "", fmt.Errorf("%w: 名稱最多 %d 個字", ErrInvalid, MaxNameChars)

	case prompt == "":
		return "", "", fmt.Errorf("%w: Prompt 不能空白", ErrInvalid)
	case utf8.RuneCountInString(prompt) > MaxPromptChars:
		return "", "", ErrPromptTooLong
	}
	return name, prompt, nil
}

const (
	MaxSimulatedUserFacts      = limits.SimulatedUserFactsMaxItems
	MaxSimulatedUserFactsChars = 1500 // one-number: simulatedUserFactsChars
)

var ErrSimulatedUserFacts = fmt.Errorf("%w: 模擬使用者的事實最多 %d 條、每條不能空白、合計最多 %d 個字",
	ErrInvalid, MaxSimulatedUserFacts, MaxSimulatedUserFactsChars)

func validSimulatedUserFacts(edited *[]string, current []string) ([]string, error) {
	if edited == nil {
		return current, nil
	}
	facts := make([]string, 0, len(*edited))
	total := 0
	for _, fact := range *edited {
		fact = strings.TrimSpace(fact)
		if fact == "" {
			return nil, ErrSimulatedUserFacts
		}
		total += utf8.RuneCountInString(fact)
		facts = append(facts, fact)
	}
	if len(facts) > MaxSimulatedUserFacts || total > MaxSimulatedUserFactsChars {
		return nil, ErrSimulatedUserFacts
	}
	return facts, nil
}

type DeleteResult struct {
	DatasetsDeleted int
}

func (s *Service) DeleteTestCase(ctx context.Context, ws identity.Workspace, id pgtype.UUID) (DeleteResult, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return DeleteResult{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := gen.New(tx)

	tc, err := q.SoftDeleteTestCase(ctx, gen.SoftDeleteTestCaseParams{ID: id, WorkspaceID: ws.ID})
	if errors.Is(err, pgx.ErrNoRows) {
		return DeleteResult{}, ErrNotFound
	}
	if err != nil {
		return DeleteResult{}, err
	}
	removed, err := q.SoftDeleteDatasetsByTestCase(ctx, gen.SoftDeleteDatasetsByTestCaseParams{
		TestCaseID: tc.ID, WorkspaceID: ws.ID,
	})
	if err != nil {
		return DeleteResult{}, err
	}
	if err := audit.Log(ctx, tx, audit.Event{
		Actor:        ws.OwnerUserID,
		Workspace:    ws.ID,
		Action:       audit.ActionTestCaseDelete,
		ResourceType: audit.ResourceTestCase,
		ResourceID:   tc.ID,
		Metadata:     map[string]any{"datasets_deleted": len(removed)},
	}); err != nil {
		return DeleteResult{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return DeleteResult{}, err
	}

	for _, d := range removed {
		s.removeDatasetObject(ctx, d)
	}
	return DeleteResult{DatasetsDeleted: len(removed)}, nil
}

type NewCriterion struct {
	Text   string
	Source string
	Check  *Check
}

func (s *Service) AddCriterion(
	ctx context.Context, ws identity.Workspace, id pgtype.UUID, added NewCriterion,
) (TestCase, error) {
	text, err := validateCriterion(added.Text)
	if err != nil {
		return TestCase{}, err
	}
	check, err := s.validateCheck(ctx, ws.ID, added.Check)
	if err != nil {
		return TestCase{}, err
	}
	source := added.Source
	if source != SourceSuggested {
		source = SourceUser
	}
	return s.mutateCriteria(ctx, ws, id, func(list []Criterion) ([]Criterion, error) {
		if len(list) >= MaxCriteria {
			return nil, fmt.Errorf("%w: 一個 Test Case 最多 %d 條驗收條件", ErrLimitExceeded, MaxCriteria)
		}
		return append(list, Criterion{ID: newCriterionID(), Text: text, Source: source, Check: check}), nil
	})
}

type CriterionEdit struct {
	Text      *string
	Confirmed *bool
}

func (s *Service) UpdateCriterion(ctx context.Context, ws identity.Workspace, id pgtype.UUID, criterionID string, edit CriterionEdit) (TestCase, error) {
	text, confirmed := edit.Text, edit.Confirmed
	var newText string
	if text != nil {
		var err error
		if newText, err = validateCriterion(*text); err != nil {
			return TestCase{}, err
		}
	}
	return s.mutateCriteria(ctx, ws, id, func(list []Criterion) ([]Criterion, error) {
		i := indexOfCriterion(list, criterionID)
		if i < 0 {
			return nil, fmt.Errorf("%w: 找不到這條驗收條件", ErrNotFound)
		}
		if text != nil && newText != list[i].Text {
			list[i].Text = newText
			list[i].ConfirmedAt = nil

			list[i].Source = SourceUser
		}
		if confirmed != nil {
			if *confirmed {
				now := time.Now().UTC()
				list[i].ConfirmedAt = &now
			} else {
				list[i].ConfirmedAt = nil
			}
		}
		return list, nil
	})
}

func (s *Service) DeleteCriterion(ctx context.Context, ws identity.Workspace, id pgtype.UUID, criterionID string) (TestCase, error) {
	return s.mutateCriteria(ctx, ws, id, func(list []Criterion) ([]Criterion, error) {
		i := indexOfCriterion(list, criterionID)
		if i < 0 {
			return nil, fmt.Errorf("%w: 找不到這條驗收條件", ErrNotFound)
		}
		return append(list[:i], list[i+1:]...), nil
	}, audit.Event{
		Actor:        ws.OwnerUserID,
		Workspace:    ws.ID,
		Action:       audit.ActionCriterionDelete,
		ResourceType: audit.ResourceTestCase,
		ResourceID:   id,
		Metadata:     map[string]any{"criterion_id": criterionID},
	})
}

func (s *Service) mutateCriteria(ctx context.Context, ws identity.Workspace, id pgtype.UUID, fn func([]Criterion) ([]Criterion, error), events ...audit.Event) (TestCase, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return TestCase{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := gen.New(tx)

	tc, err := q.LockTestCase(ctx, gen.LockTestCaseParams{ID: id, WorkspaceID: ws.ID})
	if errors.Is(err, pgx.ErrNoRows) {
		return TestCase{}, ErrNotFound
	}
	if err != nil {
		return TestCase{}, err
	}
	list, err := DecodeCriteria(tc.AcceptanceCriteria)
	if err != nil {
		return TestCase{}, err
	}
	if list, err = fn(list); err != nil {
		return TestCase{}, err
	}
	encoded, err := json.Marshal(list)
	if err != nil {
		return TestCase{}, err
	}
	updated, err := q.UpdateTestCaseCriteria(ctx, gen.UpdateTestCaseCriteriaParams{
		ID: tc.ID, WorkspaceID: ws.ID, AcceptanceCriteria: encoded,
	})
	if err != nil {
		return TestCase{}, err
	}

	if updated, err = pruneRubric(ctx, q, ws, updated, list); err != nil {
		return TestCase{}, err
	}
	for _, event := range events {
		if err := audit.Log(ctx, tx, event); err != nil {
			return TestCase{}, err
		}
	}
	return testCaseOf(updated), tx.Commit(ctx)
}

func pruneRubric(ctx context.Context, q *gen.Queries, ws identity.Workspace, tc gen.TestCase, criteria []Criterion) (gen.TestCase, error) {
	rubric, err := DecodeRubric(tc.Rubric)
	if err != nil || rubric == nil {
		return tc, err
	}
	known := make(map[string]bool, len(criteria))
	for _, c := range criteria {
		known[c.ID] = true
	}
	kept := make([]RubricItem, 0, len(rubric.Items))
	for _, it := range rubric.Items {
		if known[it.ID] {
			kept = append(kept, it)
		}
	}
	if len(kept) == len(rubric.Items) {
		return tc, nil
	}
	var encoded []byte
	if len(kept) > 0 {
		rubric.Items = kept
		if encoded, err = json.Marshal(rubric); err != nil {
			return tc, err
		}
	}
	return q.UpdateTestCaseRubric(ctx, gen.UpdateTestCaseRubricParams{
		ID: tc.ID, WorkspaceID: ws.ID, Rubric: encoded,
	})
}

func DecodeCriteria(raw []byte) ([]Criterion, error) {
	list := []Criterion{}
	if len(raw) == 0 {
		return list, nil
	}
	if err := json.Unmarshal(raw, &list); err != nil {
		return nil, fmt.Errorf("decode acceptance criteria: %w", err)
	}
	return list, nil
}

func validateCriterion(text string) (string, error) {
	text = strings.TrimSpace(text)
	if text == "" {
		return "", fmt.Errorf("%w: 驗收條件的文字不能空白", ErrInvalid)
	}
	if utf8.RuneCountInString(text) > MaxCriterionChars {
		return "", fmt.Errorf("%w: 驗收條件的文字最多 %d 個字", ErrInvalid, MaxCriterionChars)
	}
	return text, nil
}

func indexOfCriterion(list []Criterion, id string) int {
	for i := range list {
		if list[i].ID == id {
			return i
		}
	}
	return -1
}

func newCriterionID() string { return pgconv.UUIDString(newUUID()) }

const megabyteShift = 20

func humanMB(n int64) string { return fmt.Sprintf("%d MB", n>>megabyteShift) }
