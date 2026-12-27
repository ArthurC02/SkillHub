package apiserver_test

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

type weeklyOutcome struct {
	week, start, end         time.Time
	met, downloaded, matched int64
	partial                  bool
	note                     string
}

func weeklyOutcomes(t *testing.T, tx pgx.Tx, from, to string) []weeklyOutcome {
	t.Helper()
	raw, err := os.ReadFile("../../../../../../tools/analytics/weekly-outcomes.sql")
	if err != nil {
		t.Fatal(err)
	}
	query := psqlRender(t, string(raw), map[string]string{"from": "'" + from + "'", "to": "'" + to + "'"})
	rows, err := tx.Query(context.Background(), query)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []weeklyOutcome
	for rows.Next() {
		var row weeklyOutcome
		if err := rows.Scan(&row.week, &row.start, &row.end, &row.met, &row.downloaded,
			&row.matched, &row.partial, &row.note); err != nil {
			t.Fatal(err)
		}
		out = append(out, row)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

type outcomeEvaluation struct {
	status, overall, at string
	superseded          bool
}

func seedOutcomeEvaluation(t *testing.T, tx pgx.Tx, f fixture, evaluation outcomeEvaluation) {
	t.Helper()
	runID := seedRunAt(t, tx, f, "succeeded", "2042-01-07T10:00:00Z")
	if _, err := tx.Exec(context.Background(), `INSERT INTO evaluations
		(workspace_id, run_id, status, overall, evidence_complete, created_at, evaluated_at, superseded_at)
		VALUES ($1, $2, $3, $4, true, '2042-01-07T10:00:00Z', nullif($5, '')::timestamptz,
		        CASE WHEN $6 THEN '2042-01-19T10:00:00Z'::timestamptz END)`,
		mustUUID(t, f.workspaceID), mustUUID(t, runID), evaluation.status, evaluation.overall,
		evaluation.at, evaluation.superseded); err != nil {
		t.Fatal(err)
	}
}

type weeklyOutcomeCase struct {
	name             string
	evaluation       outcomeEvaluation
	downloads        []string
	repeat           bool
	differentVersion bool
	want             [2][3]int64
}

var weeklyOutcomeCases = []weeklyOutcomeCase{
	{
		name:       "same-week",
		evaluation: outcomeEvaluation{status: "completed", overall: "met", at: "2042-01-07T11:00:00Z"},
		downloads:  []string{"2042-01-08T10:00:00Z"}, want: [2][3]int64{{1, 1, 1}, {}},
	},
	{
		name:       "download-before-evaluation",
		evaluation: outcomeEvaluation{status: "completed", overall: "met", at: "2042-01-12T11:00:00Z"},
		downloads:  []string{"2042-01-06T10:00:00Z"}, want: [2][3]int64{{1, 1, 1}, {}},
	},
	{
		name:       "repeated-records",
		evaluation: outcomeEvaluation{status: "completed", overall: "met", at: "2042-01-07T11:00:00Z"},
		downloads:  []string{"2042-01-08T10:00:00Z", "2042-01-09T10:00:00Z"},
		repeat:     true, want: [2][3]int64{{1, 1, 1}, {}},
	},
	{
		name:       "different-version",
		evaluation: outcomeEvaluation{status: "completed", overall: "met", at: "2042-01-07T11:00:00Z"},
		downloads:  []string{"2042-01-08T10:00:00Z"}, differentVersion: true,
		want: [2][3]int64{{1, 1, 0}, {}},
	},
	{
		name: "execution-without-evaluation", downloads: []string{"2042-01-08T10:00:00Z"},
		want: [2][3]int64{{0, 1, 0}, {}},
	},
	{
		name:       "not-met",
		evaluation: outcomeEvaluation{status: "completed", overall: "not_met", at: "2042-01-07T11:00:00Z"},
		downloads:  []string{"2042-01-08T10:00:00Z"}, want: [2][3]int64{{0, 1, 0}, {}},
	},
	{
		name:       "unfinished-evaluation",
		evaluation: outcomeEvaluation{status: "pending", overall: "met", at: "2042-01-07T11:00:00Z"},
		downloads:  []string{"2042-01-08T10:00:00Z"}, want: [2][3]int64{{0, 1, 0}, {}},
	},
	{
		name:       "cross-week",
		evaluation: outcomeEvaluation{status: "completed", overall: "met", at: "2042-01-07T11:00:00Z"},
		downloads:  []string{"2042-01-13T00:00:00Z"}, want: [2][3]int64{{1, 0, 0}, {0, 1, 0}},
	},
	{
		name:       "completed-next-week",
		evaluation: outcomeEvaluation{status: "completed", overall: "met", at: "2042-01-13T00:00:00Z"},
		downloads:  []string{"2042-01-13T00:00:00Z"}, want: [2][3]int64{{}, {1, 1, 1}},
	},
	{
		name:       "legacy-evaluation-time",
		evaluation: outcomeEvaluation{status: "completed", overall: "met"},
		downloads:  []string{"2042-01-08T10:00:00Z"}, want: [2][3]int64{{1, 1, 1}, {}},
	},
	{
		name:       "historical-met-evaluation",
		evaluation: outcomeEvaluation{status: "completed", overall: "met", at: "2042-01-07T11:00:00Z", superseded: true},
		downloads:  []string{"2042-01-08T10:00:00Z"}, want: [2][3]int64{{1, 1, 1}, {}},
	},
	{
		name:       "no-download",
		evaluation: outcomeEvaluation{status: "completed", overall: "met", at: "2042-01-07T11:00:00Z"},
		want:       [2][3]int64{{1, 0, 0}, {}},
	},
	{name: "empty-weeks"},
}

func seedWeeklyOutcomeCase(t *testing.T, tx pgx.Tx, f fixture, tc weeklyOutcomeCase, download fixture) {
	t.Helper()
	seedRunAt(t, tx, f, "succeeded", "2042-01-07T10:00:00Z")
	if tc.evaluation.status != "" {
		seedOutcomeEvaluation(t, tx, f, tc.evaluation)
		if tc.repeat {
			seedOutcomeEvaluation(t, tx, f, tc.evaluation)
		}
	}
	for _, at := range tc.downloads {
		seedDownloadAt(t, tx, download, at)
	}
}

func assertCompleteOutcomeWeek(t *testing.T, row weeklyOutcome, index int, want [3]int64) {
	t.Helper()
	if got := [3]int64{row.met, row.downloaded, row.matched}; got != want {
		t.Errorf("week %d counts = %v, want %v", index, got, want)
	}
	wantStart := time.Date(2042, time.January, 6+7*index, 0, 0, 0, 0, time.UTC)
	if row.week.Format("2006-01-02") != wantStart.Format("2006-01-02") ||
		!row.start.Equal(wantStart) || !row.end.Equal(wantStart.AddDate(0, 0, 7)) || row.partial {
		t.Errorf("week %d bounds = %+v, want a complete UTC week starting %v", index, row, wantStart)
	}
	for _, note := range []string{"不等於使用者確認驗收", "傳輸完成", "成功安裝", "缺值回退 created_at", "包含已被取代", "不證明收集管線正常"} {
		if !strings.Contains(row.note, note) {
			t.Errorf("week %d precision note omits %q", index, note)
		}
	}
}

func TestWeeklyOutcomesCountExactVersionsWithinUTCWeeks(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	for _, tc := range weeklyOutcomeCases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(t, a, pool, "weekly-"+tc.name)
			download := f
			if tc.differentVersion {
				version := seedVersion(t, pool, f.workspaceID, f.skillID, "weekly-second-version")
				download.versionID = uuidText(version.ID)
			}
			tx, err := pool.Begin(context.Background())
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = tx.Rollback(context.Background()) }()
			if _, err := tx.Exec(context.Background(), "SET LOCAL TIME ZONE 'America/Los_Angeles'"); err != nil {
				t.Fatal(err)
			}
			seedWeeklyOutcomeCase(t, tx, f, tc, download)
			rows := weeklyOutcomes(t, tx, "2042-01-06T00:00:00Z", "2042-01-20T00:00:00Z")
			if len(rows) != 2 {
				t.Fatalf("weekly rows = %d, want two including empty weeks", len(rows))
			}
			for i, row := range rows {
				assertCompleteOutcomeWeek(t, row, i, tc.want[i])
			}
		})
	}
}

func TestWeeklyOutcomesClipPartialWeeksAndKeepHalfOpenBounds(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	f := newFixture(t, a, pool, "weekly-boundaries")
	tx, err := pool.Begin(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(context.Background()) }()
	for _, at := range []string{"2042-01-07T23:59:59Z", "2042-01-08T00:00:00Z", "2042-01-15T00:00:00Z"} {
		version := f
		version.versionID = uuidText(seedVersion(t, pool, f.workspaceID, f.skillID, "weekly-"+at).ID)
		seedOutcomeEvaluation(t, tx, version, outcomeEvaluation{status: "completed", overall: "met", at: at})
		seedDownloadAt(t, tx, version, at)
	}
	rows := weeklyOutcomes(t, tx, "2042-01-08T00:00:00Z", "2042-01-15T00:00:00Z")
	if len(rows) != 2 {
		t.Fatalf("partial-week rows = %d, want 2", len(rows))
	}
	for i, row := range rows {
		want := [3]int64{}
		if i == 0 {
			want = [3]int64{1, 1, 1}
		}
		if got := [3]int64{row.met, row.downloaded, row.matched}; got != want || !row.partial {
			t.Errorf("partial week %d = %+v, want counts %v and partial=true", i, row, want)
		}
	}
	if !rows[0].start.Equal(time.Date(2042, time.January, 8, 0, 0, 0, 0, time.UTC)) ||
		!rows[1].end.Equal(time.Date(2042, time.January, 15, 0, 0, 0, 0, time.UTC)) {
		t.Errorf("partial range was expanded: %+v", rows)
	}
}
