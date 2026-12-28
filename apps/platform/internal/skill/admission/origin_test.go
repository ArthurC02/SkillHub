package ingest

import (
	"context"
	"maps"
	"net/http"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	identity "github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/observability/audit"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/db/gen"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/persistence/pgconv"
	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/textx"
)

const (
	pinnedSHA   = "0123456789abcdef0123456789abcdef01234567"
	repoAddress = "https://github.com/o/r"
	demoAddress = repoAddress + "/tree/HEAD/skills/demo"
	pinnedZip   = "https://codeload.github.com/o/r/zip/" + pinnedSHA
	headZip     = "https://codeload.github.com/o/r/zip/refs/heads/main"
)

type countedRequests struct {
	served codeloadStub
	seen   map[string]int
}

func (c countedRequests) RoundTrip(req *http.Request) (*http.Response, error) {
	c.seen[req.URL.String()]++
	return c.served.RoundTrip(req)
}

func githubServing(t *testing.T, served codeloadStub) (*URLFetcher, map[string]int) {
	t.Helper()
	original := devClient
	t.Cleanup(func() { devClient = original })
	seen := map[string]int{}
	devClient = &http.Client{Transport: countedRequests{served: served, seen: seen}}
	return &URLFetcher{Allowed: DefaultAllowedHosts(), AllowInsecure: true}, seen
}

func repoZip(t *testing.T, top string, files map[string]string) string {
	t.Helper()
	under := map[string]string{}
	for name, content := range files {
		under[top+"/"+name] = content
	}
	return string(zipBytes(t, under))
}

func curatedRepo() map[string]string {
	return map[string]string{
		"LICENSE":               "MIT",
		"README.md":             "readme",
		"skills/demo/SKILL.md":  "demo",
		"skills/demo/ref.md":    "ref",
		"skills/other/SKILL.md": "other",
	}
}

func editedRepo(edit func(map[string]string)) map[string]string {
	files := maps.Clone(curatedRepo())
	edit(files)
	return files
}

func pinnedRow(address string) gen.ListSourcesToCheckRow {
	ref := pinnedSHA
	return gen.ListSourcesToCheckRow{SourceUrl: &address, SourceRef: &ref, ContentHash: "uploaded-bytes"}
}

func inspectOne(fetcher SourceFetcher, row gen.ListSourcesToCheckRow) sourceProbe {
	archives := archivesFor(fetcher, []gen.ListSourcesToCheckRow{row})
	return inspectSource(context.Background(), archives, row, "")
}

func TestASeedSkillIsComparedWithTheDefaultBranchByItsDirectoryAndTheRootLicence(t *testing.T) {
	cases := []struct {
		name string
		edit func(map[string]string)
		want sourceProbe
	}{
		{"nothing changed", func(map[string]string) {}, sourceUnchanged},
		{"only the readme and a sibling changed", func(f map[string]string) {
			f["README.md"], f["skills/other/SKILL.md"] = "new", "new"
		}, sourceUnchanged},
		{"a file in the directory changed", func(f map[string]string) { f["skills/demo/ref.md"] = "rewritten" }, sourceContentChanged},
		{"a file joined the directory", func(f map[string]string) { f["skills/demo/run.py"] = "print()" }, sourceContentChanged},
		{"the directory is gone", func(f map[string]string) {
			delete(f, "skills/demo/SKILL.md")
			delete(f, "skills/demo/ref.md")
		}, sourceContentChanged},
		{"the root licence was rewritten", func(f map[string]string) { f["LICENSE"] = "proprietary" }, sourceContentChanged},
		{"the root licence was removed", func(f map[string]string) { delete(f, "LICENSE") }, sourceContentChanged},
		{"another root licence appeared", func(f map[string]string) { f["LICENSE-APACHE"] = "apache" }, sourceContentChanged},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			fetcher, _ := githubServing(t, codeloadStub{
				demoAddress: "",
				pinnedZip:   repoZip(t, "r-"+pinnedSHA, curatedRepo()),
				headZip:     repoZip(t, "r-main", editedRepo(tc.edit)),
			})

			if got := inspectOne(fetcher, pinnedRow(demoAddress)); got != tc.want {
				t.Fatalf("probe = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestASeedSkillThatIsTheWholeRepositoryIsComparedByEveryFile(t *testing.T) {
	address := repoAddress + "/tree/HEAD"
	for _, tc := range []struct {
		name, readme string
		want         sourceProbe
	}{
		{"the same files under another top directory", "readme", sourceUnchanged},
		{"a file changed", "rewritten", sourceContentChanged},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fetcher, _ := githubServing(t, codeloadStub{
				address:   "",
				pinnedZip: repoZip(t, "r-"+pinnedSHA, curatedRepo()),
				headZip:   repoZip(t, "r-main", editedRepo(func(f map[string]string) { f["README.md"] = tc.readme })),
			})

			if got := inspectOne(fetcher, pinnedRow(address)); got != tc.want {
				t.Fatalf("probe = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestAnUpstreamThatCannotBeComparedIsNotReportedAsUnchanged(t *testing.T) {
	curated := repoZip(t, "r-"+pinnedSHA, curatedRepo())
	current := repoZip(t, "r-main", curatedRepo())
	emptied := repoZip(t, "r-"+pinnedSHA, map[string]string{"README.md": "readme"})
	plain := repoAddress
	cases := []struct {
		name   string
		served codeloadStub
		row    gen.ListSourcesToCheckRow
	}{
		{"the pinned commit cannot be fetched", codeloadStub{demoAddress: "", headZip: current}, pinnedRow(demoAddress)},
		{"the default branch cannot be fetched", codeloadStub{demoAddress: "", pinnedZip: curated}, pinnedRow(demoAddress)},
		{
			"the default branch is not an archive",
			codeloadStub{demoAddress: "", pinnedZip: curated, headZip: "not a zip"}, pinnedRow(demoAddress),
		},
		{
			"the pinned commit does not hold the directory",
			codeloadStub{demoAddress: "", pinnedZip: emptied, headZip: current}, pinnedRow(demoAddress),
		},
		{
			"an imported git source cannot be fetched again",
			codeloadStub{plain: ""}, gen.ListSourcesToCheckRow{SourceUrl: &plain, ContentHash: "h"},
		},
		{
			"an imported git source has nothing to compare against",
			codeloadStub{plain: ""}, gen.ListSourcesToCheckRow{SourceUrl: &plain},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			fetcher, _ := githubServing(t, tc.served)

			if got := inspectOne(fetcher, tc.row); got != sourceUncompared {
				t.Fatalf("probe = %v, want uncompared", got)
			}
		})
	}
}

func TestASeedDirectoryThatNoLongerAnswersIsUnavailableAndNothingIsDownloaded(t *testing.T) {
	fetcher, seen := githubServing(t, codeloadStub{})

	got := inspectOne(fetcher, pinnedRow(demoAddress))

	if got != sourceUnavailable || len(seen) != 1 || seen[demoAddress] != 1 {
		t.Fatalf("probe = %v after requests %v, want unavailable after asking only for the recorded address", got, seen)
	}
}

func TestSkillsOfOneRepositoryDownloadItOnce(t *testing.T) {
	other := repoAddress + "/tree/HEAD/skills/other"
	for _, tc := range []struct {
		name   string
		served codeloadStub
		want   sourceProbe
	}{
		{"both archives answer", codeloadStub{
			pinnedZip: repoZip(t, "r-"+pinnedSHA, curatedRepo()), headZip: repoZip(t, "r-main", curatedRepo()),
		}, sourceUnchanged},
		{"the default branch fails", codeloadStub{pinnedZip: repoZip(t, "r-"+pinnedSHA, curatedRepo())}, sourceUncompared},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tc.served[demoAddress], tc.served[other] = "", ""
			fetcher, seen := githubServing(t, tc.served)
			rows := []gen.ListSourcesToCheckRow{pinnedRow(demoAddress), pinnedRow(other)}
			archives := archivesFor(fetcher, rows)

			for _, row := range rows {
				if got := inspectSource(context.Background(), archives, row, ""); got != tc.want {
					t.Fatalf("probe of %s = %v, want %v", *row.SourceUrl, got, tc.want)
				}
			}

			if seen[pinnedZip] != 1 || seen[headZip] != 1 || len(archives.held) != 0 {
				t.Fatalf("requests %v, %d archives still held; want each archive once and then released", seen, len(archives.held))
			}
		})
	}
}

func TestOnlyACatalogueAddressWithAFullCommitIsComparedWithItsDefaultBranch(t *testing.T) {
	ref := func(s string) *string { return &s }
	for _, tc := range []struct {
		name, address string
		ref           *string
		want          pinnedOrigin
		pinned        bool
	}{
		{"a directory", demoAddress, ref(pinnedSHA), pinnedOrigin{repoAddress, repoAddress + "/tree/" + pinnedSHA, "skills/demo"}, true},
		{"the whole repository", repoAddress + "/tree/HEAD", ref(pinnedSHA), pinnedOrigin{repoAddress, repoAddress + "/tree/" + pinnedSHA, ""}, true},
		{"a commit one digit short", demoAddress, ref(pinnedSHA[1:]), pinnedOrigin{}, false},
		{"a commit one digit long", demoAddress, ref(pinnedSHA + "0"), pinnedOrigin{}, false},
		{"a branch as the ref", demoAddress, ref("main"), pinnedOrigin{}, false},
		{"no ref", demoAddress, nil, pinnedOrigin{}, false},
		{"a branch in the address", repoAddress + "/tree/main/skills/demo", ref(pinnedSHA), pinnedOrigin{}, false},
		{"a repository address", repoAddress, ref(pinnedSHA), pinnedOrigin{}, false},
		{"plain http", "http://github.com/o/r/tree/HEAD", ref(pinnedSHA), pinnedOrigin{}, false},
		{"another host", "https://example.com/o/r/tree/HEAD", ref(pinnedSHA), pinnedOrigin{}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, pinned := pinnedOriginOf(&tc.address, tc.ref)

			if got != tc.want || pinned != tc.pinned {
				t.Fatalf("pinnedOriginOf = %+v, %v; want %+v, %v", got, pinned, tc.want, tc.pinned)
			}
		})
	}
}

func TestLicenceFilesAreRecognisedByTheirName(t *testing.T) {
	for name, want := range map[string]bool{
		"LICENSE": true, "license": true, "Licence.md": true, "COPYING.txt": true, "LICENSE-MIT": true,
		"README.md": false, "NOTICE": false,
	} {
		if got := isLicenceName(name); got != want {
			t.Errorf("isLicenceName(%q) = %v, want %v", name, got, want)
		}
	}
}

func TestASweepCountsEveryOutcomeItDidNotFindUnchanged(t *testing.T) {
	for _, tc := range []struct {
		name  string
		probe sourceProbe
		want  SourceSweep
	}{
		{"unchanged", sourceUnchanged, SourceSweep{}},
		{"unavailable", sourceUnavailable, SourceSweep{Unavailable: 1}},
		{"changed", sourceContentChanged, SourceSweep{Changed: 1}},
		{"uncompared", sourceUncompared, SourceSweep{Uncompared: 1}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var got SourceSweep
			got.count(tc.probe)
			if got != tc.want {
				t.Fatalf("sweep = %+v, want %+v", got, tc.want)
			}
		})
	}
}

func TestAnOriginThatIsNotAPinnedGitHubAddressIsRefusedByName(t *testing.T) {
	valid := UploadedOrigin{
		SkillID: "00000000-0000-0000-0000-000000000001", ContentHash: "h",
		SourceURL: demoAddress, SourceRef: pinnedSHA,
	}
	for _, tc := range []struct {
		name  string
		spoil func(*UploadedOrigin)
		want  string
	}{
		{"plain http", func(o *UploadedOrigin) { o.SourceURL = "http://github.com/o/r/tree/HEAD" }, "https"},
		{"another host", func(o *UploadedOrigin) { o.SourceURL = "https://gitlab.com/o/r/tree/HEAD" }, "允許清單"},
		{"an import host that is not github.com", func(o *UploadedOrigin) {
			o.SourceURL = "https://codeload.github.com/o/r/tree/HEAD"
		}, "允許清單"},
		{"credentials", func(o *UploadedOrigin) { o.SourceURL = "https://u:p@github.com/o/r/tree/HEAD" }, "帳號密碼"},
		{"a query", func(o *UploadedOrigin) { o.SourceURL = demoAddress + "?x=1" }, "查詢字串"},
		{"a branch address", func(o *UploadedOrigin) { o.SourceURL = repoAddress + "/tree/main" }, "40 hex commit"},
		{"a short commit", func(o *UploadedOrigin) { o.SourceRef = "abc123" }, "40 hex commit"},
		{"a skill the import did not create", func(o *UploadedOrigin) { o.SkillID = "" }, "no skill id"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			origin := valid
			origin.Skill = "seed/demo"
			tc.spoil(&origin)

			tally, err := RecordUploadedOrigins(context.Background(), nil, nil, []UploadedOrigin{origin})

			if tally != (OriginTally{}) || err == nil ||
				!strings.Contains(err.Error(), "seed/demo: ") || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("tally %+v, err %v; want a refusal of seed/demo mentioning %q", tally, err, tc.want)
			}
		})
	}
}

type originFixture struct {
	pool       *pgxpool.Pool
	svc        *Service
	catalogues []pgtype.UUID
}

func newOriginFixture(t *testing.T) originFixture {
	t.Helper()
	pool := requireCreationDB(t)
	return originFixture{pool: pool, svc: &Service{
		Pool: pool, Store: &creationTestStore{},
		IndexSkill: func(context.Context, pgx.Tx, SkillProjection) error { return nil },
	}}
}

func (f originFixture) catalogueWorkspace(t *testing.T) identity.Workspace {
	t.Helper()
	ws := seedCreationWorkspace(t, f.pool, "origin-catalogue")
	mark := func(catalogue bool) {
		if _, err := f.pool.Exec(context.Background(),
			`UPDATE workspaces SET is_catalog = $2 WHERE id = $1`, ws.ID, catalogue); err != nil {
			t.Fatal(err)
		}
	}
	mark(true)
	t.Cleanup(func() { mark(false) })
	ws.IsCatalog = true
	return ws
}

func (f originFixture) upload(t *testing.T, ws identity.Workspace, data []byte) UploadedOrigin {
	t.Helper()
	res, err := f.svc.UploadZip(context.Background(), ws, data)
	if err != nil || len(res.Imported) != 1 {
		t.Fatalf("upload: %+v, %v", res, err)
	}
	return UploadedOrigin{
		Skill: "seed/alpha", SkillID: pgconv.UUIDString(res.Imported[0].Skill.ID),
		ContentHash: textx.SHA256Hex(data), SourceURL: demoAddress, SourceRef: pinnedSHA,
	}
}

func (f originFixture) record(origin UploadedOrigin) (OriginTally, error) {
	return RecordUploadedOrigins(context.Background(), f.pool, f.catalogues, []UploadedOrigin{origin})
}

type storedSource struct {
	kind, address, ref string
	changed            bool
	audited            int
}

func (f originFixture) stored(t *testing.T, origin UploadedOrigin) storedSource {
	t.Helper()
	var got storedSource
	if err := f.pool.QueryRow(context.Background(), `
		SELECT s.source_type, coalesce(s.source_url, ''), coalesce(s.source_ref, ''), s.content_changed_at IS NOT NULL,
		       (SELECT count(*) FROM audit_events a WHERE a.resource_id = s.id AND a.action = $2)
		FROM skill_versions v JOIN skill_sources s ON s.id = v.source_id
		WHERE v.skill_id = $1`, origin.SkillID, audit.ActionSourceOriginRecorded).
		Scan(&got.kind, &got.address, &got.ref, &got.changed, &got.audited); err != nil {
		t.Fatal(err)
	}
	return got
}

func TestAnOriginIsRecordedOnceForACatalogueUploadAndThenWatched(t *testing.T) {
	f := newOriginFixture(t)
	ws := f.catalogueWorkspace(t)
	f.catalogues = []pgtype.UUID{ws.ID}
	origin := f.upload(t, ws, zipBytes(t, map[string]string{"SKILL.md": namedSkillMD("alpha")}))

	for _, want := range []OriginTally{{Recorded: 1}, {Unchanged: 1}} {
		if tally, err := f.record(origin); err != nil || tally != want {
			t.Fatalf("tally %+v, err %v; want %+v", tally, err, want)
		}
	}
	if got := f.stored(t, origin); got != (storedSource{kind: "git", address: demoAddress, ref: pinnedSHA, audited: 1}) {
		t.Fatalf("after two runs the source is %+v", got)
	}

	repinned := origin
	repinned.SourceRef = strings.Repeat("a", 40)
	if tally, err := f.record(repinned); err != nil || tally != (OriginTally{Recorded: 1}) {
		t.Fatalf("a new pin: tally %+v, err %v", tally, err)
	}
	moved := repinned
	moved.SourceURL = repoAddress + "/tree/HEAD/elsewhere"
	if _, err := f.record(moved); err == nil || !strings.Contains(err.Error(), "different address") {
		t.Fatalf("another address: err %v, want it refused", err)
	}

	fetcher, _ := githubServing(t, codeloadStub{
		demoAddress: "",
		"https://codeload.github.com/o/r/zip/" + repinned.SourceRef: repoZip(t, "r-a", curatedRepo()),
		headZip: repoZip(t, "r-main", editedRepo(func(files map[string]string) { files["LICENSE"] = "new terms" })),
	})
	f.svc.Fetcher = fetcher
	if _, err := f.svc.CheckSources(context.Background(), 1000); err != nil {
		t.Fatal(err)
	}
	want := storedSource{kind: "git", address: demoAddress, ref: repinned.SourceRef, changed: true, audited: 2}
	if got := f.stored(t, origin); got != want {
		t.Fatalf("after the recheck the source is %+v, want %+v", got, want)
	}
}

func TestAnOrdinaryWorkspacesUploadIsNeverGivenAnOrigin(t *testing.T) {
	f := newOriginFixture(t)
	f.catalogues = []pgtype.UUID{f.catalogueWorkspace(t).ID}
	ordinary := seedCreationWorkspace(t, f.pool, "origin-ordinary")
	origin := f.upload(t, ordinary, zipBytes(t, map[string]string{"SKILL.md": namedSkillMD("alpha")}))

	tally, err := f.record(origin)

	if tally != (OriginTally{}) || err == nil || !strings.Contains(err.Error(), "seed/alpha: no catalogue skill") {
		t.Fatalf("tally %+v, err %v; want seed/alpha refused", tally, err)
	}
	if got := f.stored(t, origin); got != (storedSource{kind: "upload"}) {
		t.Fatalf("the ordinary upload's source is now %+v", got)
	}
}
