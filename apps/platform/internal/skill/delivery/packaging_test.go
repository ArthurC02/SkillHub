package packaging

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"testing/fstest"
	"time"
	"unicode"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/ArthurC02/skillhub/apps/platform/internal/creator/workspace"
	"github.com/ArthurC02/skillhub/apps/platform/internal/shared/skillpkg"
	"github.com/ArthurC02/skillhub/apps/platform/internal/trial/design"
)

func TestRequireOwnerReadsDoesNotInspectTestLabInternals(t *testing.T) {
	svc := &Service{
		TestLab:            &testlab.Service{},
		AppliedSuggestions: func(context.Context, pgtype.UUID, pgtype.UUID) ([]AppliedSuggestion, error) { return nil, nil },
		SourceLineage:      func(context.Context, pgtype.UUID) (LineageSource, error) { return LineageSource{}, nil },
		ReadSkill: func(context.Context, pgtype.UUID, pgtype.UUID) (SkillFacts, bool, error) {
			return SkillFacts{}, false, nil
		},
		ReadVersion: func(context.Context, pgtype.UUID, pgtype.UUID) (VersionFacts, bool, error) {
			return VersionFacts{}, false, nil
		},
		ReadVersionSummaries: func(context.Context, []pgtype.UUID) (map[pgtype.UUID]VersionSummary, error) {
			return nil, nil
		},
		ReadCompatibility: func(context.Context, pgtype.UUID) (RuntimeCompatibility, bool, error) {
			return RuntimeCompatibility{}, false, nil
		},
		LineageReads: LineageReads{
			ReadPrevious: func(context.Context, pgtype.UUID, pgtype.UUID, int32) (PreviousVersion, bool, error) {
				return PreviousVersion{}, false, nil
			},
			ReadLineage: func(context.Context, pgtype.UUID) (LineageStep, bool, error) { return LineageStep{}, false, nil },
			ReadOldest:  func(context.Context, pgtype.UUID) (OldestVersion, bool, error) { return OldestVersion{}, false, nil },
		},
		ReadUnderstanding: noUnderstanding,
		CuratedSource: func(context.Context, pgtype.UUID, pgtype.UUID) (CuratedSource, bool, error) {
			return CuratedSource{}, false, nil
		},
	}
	if err := svc.requireOwnerReads(); err != nil {
		t.Fatalf("injected Test Lab owner was rejected because of its private configuration: %v", err)
	}
}

const realProfilesDir = "../../../../../contracts/packaging/profiles"

func loadRealProfiles(t *testing.T) Profiles {
	t.Helper()
	p, err := LoadProfiles(realProfilesDir)
	if err != nil {
		t.Fatalf("LoadProfiles(%s): %v", realProfilesDir, err)
	}
	if len(p) == 0 {
		t.Fatalf("no packaging profiles in %s", realProfilesDir)
	}
	return p
}

func TestTheShippedProfilesLoadAndKeepTheStandardPackageUnmodified(t *testing.T) {
	profiles := loadRealProfiles(t)
	for _, id := range TargetIDs {
		if _, ok := profiles[id]; !ok {
			t.Errorf("packaging target %q has no profile", id)
		}
	}
	std, ok := profiles["standard"]
	if !ok {
		t.Fatal("no standard profile")
	}

	if len(std.FrontmatterAdditions) != 0 {
		t.Errorf("the standard package adds frontmatter: %v", std.FrontmatterAdditions)
	}
	if std.Install.TopLevelDir != nil {
		t.Errorf("the standard package wraps the zip in %q; its root must be the package root", *std.Install.TopLevelDir)
	}
	if std.Kind != "standard_package" {
		t.Errorf("standard kind = %q, want standard_package", std.Kind)
	}
}

func TestAProfileMayNotRewriteAFieldTheSpecDefines(t *testing.T) {
	dir := t.TempDir()
	write(t, filepath.Join(dir, "claude-code.json"), `{
	  "schema_version": "1.0", "id": "claude-code", "kind": "profile", "version": "1.0.0",
	  "display_name": "x", "support_status": "verified",
	  "install": {"locations": [], "top_level_dir": null},
	  "frontmatter_additions": {"description": "a better description"},
	  "env_vars": [], "known_limitations": []
	}`)
	if _, err := LoadProfiles(dir); err == nil {
		t.Fatal("a profile overwriting `description` was accepted; an Adapter must not rewrite a Skill's intent")
	}
}

func TestAMissingProfileDirectoryIsNoTargetsRatherThanDefaults(t *testing.T) {
	p, err := LoadProfiles(filepath.Join(t.TempDir(), "absent"))
	if err != nil {
		t.Fatalf("a missing directory is a configuration state, not an error: %v", err)
	}
	if len(p) != 0 {
		t.Fatalf("got %d targets out of nowhere; a hard-coded fallback is the second truth the endpoint exists to avoid", len(p))
	}
}

func TestWritingTheSameFilesTwiceProducesTheSameBytes(t *testing.T) {
	files := []exportFile{
		{path: "SKILL.md", data: []byte("---\nname: a\ndescription: b\n---\nbody\n")},
		{path: "scripts/run.py", data: []byte("print('hi')\n")},
		{path: "INSTALL.md", data: []byte("# install\n")},
	}
	first, err := writeZip(files, "")
	if err != nil {
		t.Fatal(err)
	}

	reversed := []exportFile{files[2], files[1], files[0]}
	time.Sleep(time.Millisecond)
	second, err := writeZip(reversed, "")
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(first, second) {
		t.Fatal("two builds of the same content produced different bytes")
	}

	zr, err := zip.NewReader(bytes.NewReader(first), int64(len(first)))
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, f := range zr.File {
		names = append(names, f.Name)
		if !f.Modified.Equal(zipEpoch) {
			t.Errorf("%s carries modification time %s, want the zip epoch %s", f.Name, f.Modified, zipEpoch)
		}
		if f.ExternalAttrs != 0 {
			t.Errorf("%s carries external attributes %d; a fixed value is what keeps the bytes stable",
				f.Name, f.ExternalAttrs)
		}
		if len(f.Extra) != 0 {
			t.Errorf("%s carries a zip extra field; canonical archives require none", f.Name)
		}
	}
	want := []string{"INSTALL.md", "SKILL.md", "scripts/run.py"}
	if strings.Join(names, ",") != strings.Join(want, ",") {
		t.Errorf("entry order %v, want %v", names, want)
	}
}

func TestTheManifestHashCoversEveryFileExceptTheManifest(t *testing.T) {
	base := []exportFile{
		{path: "SKILL.md", data: []byte("a")},
		{path: "b/c.txt", data: []byte("b")},
	}
	want, err := manifestHash(base)
	if err != nil {
		t.Fatal(err)
	}
	withManifest := append(append([]exportFile{}, base...),
		exportFile{path: ManifestFile, data: []byte(`{"packaged_at":"whenever"}`)})
	got, err := manifestHash(withManifest)
	if err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Error("the manifest changed manifest_hash; a hash that covers packaged_at cannot answer whether two builds have the same content")
	}
	changed, err := manifestHash([]exportFile{base[0], {path: "b/c.txt", data: []byte("B")}})
	if err != nil {
		t.Fatal(err)
	}
	if changed == want {
		t.Error("changing a file's bytes did not change manifest_hash")
	}
}

func TestBuildAndVersionControlResidueNeverTravels(t *testing.T) {
	src := fstest.MapFS{
		"SKILL.md":                   &fstest.MapFile{Data: []byte("---\nname: a\ndescription: b\n---\n")},
		".git/config":                &fstest.MapFile{Data: []byte("[remote]\n url = git@private\n")},
		".github/workflows/ci.yml":   &fstest.MapFile{Data: []byte("on: push\n")},
		"node_modules/left-pad/i.js": &fstest.MapFile{Data: []byte("module.exports=1\n")},
		"src/__pycache__/a.pyc":      &fstest.MapFile{Data: []byte{0}},
		".venv/bin/python":           &fstest.MapFile{Data: []byte("#!/bin/sh\n")},
		".env":                       &fstest.MapFile{Data: []byte("API_TOKEN=my-private-test-token\n")},
		"config/.env.local":          &fstest.MapFile{Data: []byte("TOKEN=secret\n")},
		".npmrc":                     &fstest.MapFile{Data: []byte("//registry/:_authToken=secret\n")},
		".aws/credentials":           &fstest.MapFile{Data: []byte("aws_secret_access_key=secret\n")},
		".config/gcloud/application_default_credentials.json": &fstest.MapFile{Data: []byte("{}")},
		".ENV":                           &fstest.MapFile{Data: []byte("TOKEN=secret\n")},
		".NPMRC":                         &fstest.MapFile{Data: []byte("token=secret\n")},
		".git-credentials":               &fstest.MapFile{Data: []byte("https://token@example.test\n")},
		".config/gcloud/credentials.db":  &fstest.MapFile{Data: []byte("secret")},
		".config/gh/hosts.yml":           &fstest.MapFile{Data: []byte("oauth_token: secret\n")},
		".env.example":                   &fstest.MapFile{Data: []byte("API_TOKEN=\n")},
		"fixtures/home/.git-credentials": &fstest.MapFile{Data: []byte("secret")},
		"examples/.config/gcloud/access_tokens.db": &fstest.MapFile{Data: []byte("secret")},
		"examples/.config/gh/hosts.yml":            &fstest.MapFile{Data: []byte("oauth_token: secret\n")},
		"scripts/run.py":                           &fstest.MapFile{Data: []byte("print(1)\n")},
		"link":                                     &fstest.MapFile{Data: []byte("SKILL.md"), Mode: fs.ModeSymlink},
	}
	files, dropped, err := collect(src)
	if err != nil {
		t.Fatal(err)
	}

	droppedPaths := map[string]string{}
	for _, e := range dropped {
		if e.Reason == "" {
			t.Errorf("%s was removed with no reason", e.Path)
		}
		droppedPaths[e.Path] = e.Reason
	}
	for path, reason := range map[string]string{
		".git/":                          ReasonExcludedDir,
		"fixtures/home/.git-credentials": ReasonCredentialFile,
		"link":                           ReasonNotRegularFile,
	} {
		if droppedPaths[path] != reason {
			t.Errorf("%s reported as %q, want %q (all removals: %v)", path, droppedPaths[path], reason, droppedPaths)
		}
	}
	got := map[string]bool{}
	for _, f := range files {
		got[f.path] = true
	}
	for _, want := range []string{"SKILL.md", "scripts/run.py", ".env.example"} {
		if !got[want] {
			t.Errorf("%s did not travel", want)
		}
	}
	for _, banned := range []string{
		".git/config", ".github/workflows/ci.yml", "node_modules/left-pad/i.js",
		"src/__pycache__/a.pyc", ".venv/bin/python", ".env", "config/.env.local",
		".npmrc", ".aws/credentials", ".config/gcloud/application_default_credentials.json",
		".ENV", ".NPMRC", ".git-credentials", ".config/gcloud/credentials.db", ".config/gh/hosts.yml",
		"fixtures/home/.git-credentials", "examples/.config/gcloud/access_tokens.db", "examples/.config/gh/hosts.yml",

		"link",
	} {
		if got[banned] {
			t.Errorf("%s travelled", banned)
		}
	}

	for _, f := range files {
		if !fs.ValidPath(f.path) || strings.Contains(f.path, "..") || strings.ContainsAny(f.path, `\`) {
			t.Errorf("%q is not a path that can be safely extracted", f.path)
		}
	}
}

func TestAProfileAddsFrontmatterFieldsWithoutTouchingTheOnesThatAreThere(t *testing.T) {
	const md = "---\nname: a\ndescription: b\n---\n\nBody stays.\n"
	unchanged, err := addFrontmatter([]byte(md), nil)
	if err != nil {
		t.Fatal(err)
	}
	if string(unchanged) != md {
		t.Fatal("a profile with no additions rewrote SKILL.md; the standard package's whole claim is that it does not")
	}
	out, err := addFrontmatter([]byte(md), map[string]any{"x-skillhub-target": "claude-code"})
	if err != nil {
		t.Fatal(err)
	}
	got := string(out)
	if !strings.Contains(got, "name: a") || !strings.Contains(got, "description: b") ||
		!strings.HasSuffix(got, "\n\nBody stays.\n") {
		t.Errorf("existing fields or body were disturbed:\n%s", got)
	}
	if !strings.Contains(got, `x-skillhub-target: "claude-code"`) {
		t.Errorf("addition missing:\n%s", got)
	}
	if _, err := addFrontmatter([]byte(md), map[string]any{"description": "hijacked"}); err == nil {
		t.Error("a reserved field was overwritten")
	}
	if _, err := addFrontmatter([]byte("no frontmatter here\n"), map[string]any{"a": "b"}); err == nil {
		t.Error("a file with no frontmatter was repaired instead of refused")
	}
}

func TestATestCaseSlugIsStableAndSafeAsADirectoryName(t *testing.T) {
	const id = "11111111-2222-4333-8444-555555555555"
	first := testCaseSlug("Monthly Report — from the ledger!", id)
	if first != testCaseSlug("Monthly Report — from the ledger!", id) {
		t.Fatal("the slug is not stable")
	}
	if first == testCaseSlug("Monthly Report — from the ledger!", "99999999-2222-4333-8444-555555555555") {
		t.Error("two test cases with the same name collide")
	}
	for _, name := range []string{"Monthly Report — from the ledger!", "只有中文", "", "a/../b"} {
		slug := testCaseSlug(name, id)
		if !slugRule.MatchString(slug) {
			t.Errorf("slug %q for name %q is not a safe directory name", slug, name)
		}
	}
}

func assertSupportStatusIsStated(t *testing.T, p Profile, out string) {
	t.Helper()
	switch p.SupportStatus {
	case "unverified":
		if !strings.Contains(out, "Support status: unverified") {
			t.Errorf("%s: an unverified target does not say so", p.ID)
		}
		if !strings.Contains(out, "nothing here promises it will work") {
			t.Errorf("%s: unverified is stated without disclaiming that it works:\n%s", p.ID, out)
		}
	case "verified":
		if !strings.Contains(out, "Support status: verified") {
			t.Errorf("%s: support status missing", p.ID)
		}

		if !strings.Contains(out, "That is not a promise about this Skill") {
			t.Errorf("%s: verified is stated without disclaiming what it covers:\n%s", p.ID, out)
		}
	default:
		t.Errorf("%s: unknown support status %q", p.ID, p.SupportStatus)
	}
}

func assertInstallInstructionsHaveAtLeastOneCheck(t *testing.T, p Profile, out string) {
	t.Helper()
	status := strings.Index(out, "**Support status:")
	firstSection := strings.Index(out, "\n## ")
	if status < 0 || firstSection < 0 || status > firstSection {
		t.Errorf("%s: the support status is not before the first section (status at %d, "+
			"first section at %d):\n%s", p.ID, status, firstSection, out)
	}
	if !strings.Contains(out, "Check that it worked") {
		t.Errorf("%s: PACK-007 wants a post-install check", p.ID)
	}
	if !strings.Contains(out, "requirements.txt") {
		t.Errorf("%s: declared dependencies are not listed", p.ID)
	}
	if strings.Contains(out, "<name>") {
		t.Errorf("%s: an unsubstituted <name> reached the instructions:\n%s", p.ID, out)
	}
}

func TestInstallInstructionsStateTheSupportStatusAndAtLeastOneCheck(t *testing.T) {
	profiles := loadRealProfiles(t)
	for _, p := range profiles.Ordered() {
		out := renderInstall(p, "demo-skill", []string{"requirements.txt: package declares external dependencies"}, mcpNeeds{})
		assertSupportStatusIsStated(t, p, out)
		assertInstallInstructionsHaveAtLeastOneCheck(t, p, out)
	}
}

func TestInstallInstructionsListWhatTheScriptsImportWithoutDeclaring(t *testing.T) {
	report := skillpkg.Report{Findings: []skillpkg.Finding{
		{Severity: skillpkg.SeverityInfo, Code: "package-dependencies", Path: "SKILL.md",
			Message: "package evidences 1 third-party dependency: pandas", Details: []string{"pandas"}},
		{Severity: skillpkg.SeverityWarning, Code: "undeclared-dependency", Path: "SKILL.md",
			Message: "code imports 1 package the package never declares: pandas", Details: []string{"pandas"}},

		{Severity: skillpkg.SeverityWarning, Code: "binary-file", Path: "bin/tool",
			Message: "an executable file"},
	}}
	notes := dependencyNotes(report)
	joined := strings.Join(notes, "\n")
	if !strings.Contains(joined, "never declares") {
		t.Errorf("the undeclared dependency is not in the install notes: %v", notes)
	}
	if strings.Contains(joined, "executable file") {
		t.Errorf("a non-dependency finding reached the dependency section: %v", notes)
	}
	out := renderInstall(loadRealProfiles(t)["standard"], "demo-skill", notes, mcpNeeds{})
	if !strings.Contains(out, "never declares") {
		t.Errorf("INSTALL.md does not carry the undeclared dependency:\n%s", out)
	}

	if strings.Contains(out, "Dependencies this package declares") {
		t.Error("the dependency heading still claims the list is only what was declared")
	}
}

func TestTheProfilesDeclareEnvVarsWithoutCredentials(t *testing.T) {
	for _, p := range loadRealProfiles(t).Ordered() {
		for _, v := range p.EnvVars {
			if v.Name == "" || v.Description == "" {
				t.Errorf("%s: env var %+v has nothing to show a user", p.ID, v)
			}
			if credentialShaped(v.Example) {
				t.Errorf("%s: env var %s carries a credential-shaped example", p.ID, v.Name)
			}
		}
	}
}

// Built from parts so this literal itself does not look like a real key to a
// secret scanner reading this file.
func credentialShaped(s string) bool {
	for _, half := range []string{"proj", "ant"} {
		if strings.Contains(s, "sk-"+half+"-") {
			return true
		}
	}
	return false
}

func write(t *testing.T, path, body string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
}

var slugRule = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)*$`)

func TestTheImprovementOriginCarriesNoSuggestionProse(t *testing.T) {
	body, err := json.Marshal(improvementOrigin{
		Kind: "improvement", EvaluationID: "e", Suggestions: []suggestionRef{
			{Category: "skill", TargetPath: "SKILL.md"},
		},
		Base: lineageHop{SkillID: "s", SkillVersionID: "v", VersionNumber: 1}, RootSource: unavailable,
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, banned := range []string{"problem", "expected_impact", "proposed_content", "excerpt", "evidence"} {
		if strings.Contains(string(body), banned) {
			t.Errorf("the improvement origin carries %q: %s", banned, body)
		}
	}
}

func TestManifestOriginRefusesWithoutOwnerReaders(t *testing.T) {
	if _, err := (&Service{}).originOf(context.Background(), identity.Workspace{}, SkillFacts{}, VersionFacts{}); err == nil {
		t.Error("manifest origin succeeded without eval and ingest owner readers")
	}
}

func TestVersionStateIsSeparateFromServeState(t *testing.T) {
	stale := Artifact{Status: "available", VersionNumber: 2, LatestVersionNumber: 5}.
		withVersionState().withServeState(time.Now().Add(time.Hour), time.Time{})
	if stale.VersionState.Value != "superseded" {
		t.Errorf("version_state = %q, want superseded", stale.VersionState.Value)
	}
	if !stale.Servable || stale.ServeState.Value != "available" {
		t.Errorf("a superseded package is still downloadable: %+v", stale)
	}

	if !strings.Contains(stale.VersionState.Label, "v2") ||
		!strings.Contains(stale.VersionState.Label, "v5") {
		t.Errorf("both numbers belong in the label, got %q", stale.VersionState.Label)
	}

	newest := Artifact{Status: "available", VersionNumber: 5, LatestVersionNumber: 5}.
		withVersionState().withServeState(time.Now().Add(-time.Hour), time.Time{})
	if newest.VersionState.Value != "current" {
		t.Errorf("version_state = %q, want current", newest.VersionState.Value)
	}
	if newest.ServeState.Value != "expired" {
		t.Errorf("expiry still decides serving on its own axis: %+v", newest)
	}
}

func TestALostPackageIsNotDescribedAsExpired(t *testing.T) {
	expiry := time.Now().Add(-24 * time.Hour)

	lost := Artifact{Status: "available"}.
		withServeState(expiry, expiry.Add(-7*24*time.Hour))
	if lost.ServeState.Value != "lost" {
		t.Errorf("serve_state = %q, want lost", lost.ServeState.Value)
	}
	if lost.Servable {
		t.Error("a lost package is not servable")
	}

	for _, want := range []string{"不是保存期到期", "重新打包", "回報"} {
		if !strings.Contains(lost.ServeState.Note, want) {
			t.Errorf("note %q is missing %q", lost.ServeState.Note, want)
		}
	}

	retired := Artifact{Status: "available"}.withServeState(expiry, expiry.Add(time.Minute))
	if retired.ServeState.Value != "expired" {
		t.Errorf("serve_state = %q, want expired", retired.ServeState.Value)
	}

	fresh := Artifact{Status: "available"}.
		withServeState(time.Now().Add(24*time.Hour), time.Now())
	if fresh.ServeState.Value != "lost" {
		t.Errorf("serve_state = %q, want lost", fresh.ServeState.Value)
	}

	rejected := Artifact{Status: "rejected"}.
		withServeState(expiry, expiry.Add(-time.Hour))
	if rejected.ServeState.Value != "rejected" {
		t.Errorf("serve_state = %q, want rejected", rejected.ServeState.Value)
	}
}

func TestQuarantinedAndPurgedServeStates(t *testing.T) {
	quarantined := Artifact{Status: "quarantined"}.
		withServeState(time.Now().Add(time.Hour), time.Time{})
	if quarantined.ServeState.Value != "quarantined" {
		t.Errorf("serve_state = %q, want quarantined", quarantined.ServeState.Value)
	}
	if quarantined.Servable {
		t.Error("a quarantined package is not servable")
	}

	purged := Artifact{Status: "available"}.
		withServeState(time.Time{}, time.Now())
	if purged.ServeState.Value != "purged" {
		t.Errorf("serve_state = %q, want purged", purged.ServeState.Value)
	}
	if purged.Servable {
		t.Error("a purged package is not servable")
	}
}

func TestTheTwoWritersOfPurgedAtStaySeparatedByTheDeadline(t *testing.T) {
	sql, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "..", "db", "queries", "reconcile.sql"))
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ query, predicate, why string }{
		{"ListArtifactsPastRetention", "expires_at <= now()",
			"retention must only ever purge rows whose deadline has passed; without this a " +
				"retention purge could be stamped before the deadline and read as a loss"},
		{"ListArtifactsClaimingObject", "expires_at > now()",
			"the reconciler must only ever mark rows that are still claiming to be downloadable; " +
				"without this a loss could be stamped after the deadline and read as an expiry"},
	} {
		body, ok := namedQuery(string(sql), tc.query)
		if !ok {
			t.Errorf("-- name: %s is gone from reconcile.sql; the `lost` derivation "+
				"in withServeState has lost half its subject", tc.query)
			continue
		}
		if !strings.Contains(body, tc.predicate) {
			t.Errorf("%s no longer has `%s`: %s", tc.query, tc.predicate, tc.why)
		}
	}
}

func namedQuery(sql, name string) (string, bool) {
	start := strings.Index(sql, "-- name: "+name+" ")
	if start < 0 {
		return "", false
	}
	rest := sql[start+1:]
	if next := strings.Index(rest, "-- name: "); next >= 0 {
		return rest[:next], true
	}
	return rest, true
}

func TestGeneratedReleasesThePackagingGate(t *testing.T) {
	reason, message := redistributionGate(RedistributionGenerated)
	if reason != "" || message != "" {
		t.Fatalf("generated must release the gate, got reason=%q message=%q", reason, message)
	}
}

func TestTheDownloadGateAnswersEveryRedistributionValue(t *testing.T) {
	for _, tc := range []struct {
		name           string
		redistribution Redistribution
		wantReason     string
	}{
		{"allowed releases", RedistributionAllowed, ""},
		{"self_supplied releases: retrieval, not redistribution", RedistributionSelfSupplied, ""},
		{"generated releases: no upstream author for a licence to protect", RedistributionGenerated, ""},
		{"blocked refuses", RedistributionBlocked, BlockedNotRedistributable},

		{"unknown refuses", "unknown", BlockedLicenseUnknown},
		{"a value nobody has written yet refuses", "value-added-next-year", BlockedLicenseUnknown},
	} {
		t.Run(tc.name, func(t *testing.T) {
			reason, message := redistributionGate(tc.redistribution)
			if reason != tc.wantReason {
				t.Errorf("gateFlags(false, %q) reason = %q, want %q", tc.redistribution, reason, tc.wantReason)
			}

			if (message == "") != (tc.wantReason == "") {
				t.Errorf("gateFlags(false, %q) = (%q, %q): a reason needs a message and a release needs none",
					tc.redistribution, reason, message)
			}

			if reason, _ := gate(SkillFacts{AccessRestricted: true, Redistribution: string(tc.redistribution)}); reason != BlockedLicenseHold {
				t.Errorf("a hold over %q gave %q, want %q", tc.redistribution, reason, BlockedLicenseHold)
			}
		})
	}
}

func TestAccessRestrictionStillOutranksGenerated(t *testing.T) {
	reason, _ := gate(SkillFacts{AccessRestricted: true, Redistribution: string(RedistributionGenerated)})
	if reason != BlockedLicenseHold {
		t.Fatalf("a hold must outrank generated, got %q", reason)
	}
}

func TestATakenDownSkillIsRefusedWhateverElseIsTrueOfIt(t *testing.T) {
	for _, tc := range []struct {
		name  string
		facts SkillFacts
		want  string
	}{
		{"taken down and otherwise free to redistribute", SkillFacts{TakenDown: true, Redistribution: string(RedistributionAllowed)}, BlockedTakenDown},
		{"taken down and held", SkillFacts{TakenDown: true, AccessRestricted: true, Redistribution: string(RedistributionAllowed)}, BlockedTakenDown},
		{"taken down and not redistributable", SkillFacts{TakenDown: true, Redistribution: string(RedistributionBlocked)}, BlockedTakenDown},
		{"not taken down and free to redistribute", SkillFacts{Redistribution: string(RedistributionAllowed)}, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			reason, message := gate(tc.facts)
			if reason != tc.want {
				t.Errorf("gate(%+v) reason = %q, want %q", tc.facts, reason, tc.want)
			}
			if (message == "") != (tc.want == "") {
				t.Errorf("gate(%+v) message = %q: a refusal needs a message and a release needs none", tc.facts, message)
			}
		})
	}
}

func TestADatasetNameThatCannotBeWrittenExcludesTheCase(t *testing.T) {
	for _, name := range []string{
		"", "   ", ".", "..",
		"nested/file.csv", `windows\file.csv`, "C:file.csv",
	} {
		if !unsafeDatasetName([]testlab.Dataset{{FileName: name}}) {
			t.Errorf("%q must be refused as a data/ child", name)
		}
	}
	for _, name := range []string{"rows.csv", "input.json", ".hidden", "a b.txt", "資料.csv"} {
		if unsafeDatasetName([]testlab.Dataset{{FileName: name}}) {
			t.Errorf("%q is a perfectly good file name and must travel", name)
		}
	}

	mixed := []testlab.Dataset{{FileName: "rows.csv"}, {FileName: "../escape.csv"}}
	if !unsafeDatasetName(mixed) {
		t.Error("a single unusable name must exclude the whole case")
	}
	if unsafeDatasetName(nil) {
		t.Error("a case with no datasets has nothing unsafe about it")
	}
}

func TestExcludedTestCaseServesLabelAndNoteForNotCurated(t *testing.T) {
	tc := ExcludedTestCase{
		TestCaseID: "id-1", Name: "My case", Reason: ExcludedNotCurated,
	}.withWords()
	if tc.Label != "未經策展" {
		t.Errorf("label = %q, want 未經策展", tc.Label)
	}
	if tc.Note != "只有平台策展的 Test Case 會隨套件散布，你自己的 Test Case 留在工作區。" {
		t.Errorf("note = %q, unexpected wording", tc.Note)
	}
}

func containsHan(s string) bool {
	for _, r := range s {
		if unicode.Is(unicode.Han, r) {
			return true
		}
	}
	return false
}

func assertProfileProseIsChineseAndKeepsTheReviewedOriginal(t *testing.T, p Profile) {
	t.Helper()
	const original = "（原文："

	prose := map[string][]string{
		"verification_steps": p.VerificationSteps,
		"known_limitations":  p.KnownLimitations,
		"notes":              p.Notes,
	}
	for _, v := range p.EnvVars {
		prose["env_vars["+v.Name+"].description"] = []string{v.Description}
	}
	for _, loc := range p.Install.Locations {
		prose["install.locations["+loc.Scope+"].description"] = []string{loc.Description}
	}

	for field, items := range prose {
		for i, s := range items {
			if !containsHan(s) {
				t.Errorf("%s %s[%d] has no Chinese, so the packaging screen and the\n"+
					"downloaded INSTALL.md show a reader English on a zh-Hant page:\n%s", p.ID, field, i, s)
			}
			if !strings.Contains(s, original) {
				t.Errorf("%s %s[%d] dropped the reviewed original. The English wording is what\n"+
					"was reviewed; a translation that replaces it deletes that review:\n%s", p.ID, field, i, s)
			}
		}
	}
}

func TestShippedProfilesSpeakTheInterfaceLanguageAndKeepTheReviewedOriginal(t *testing.T) {
	for _, p := range loadRealProfiles(t).Ordered() {
		assertProfileProseIsChineseAndKeepsTheReviewedOriginal(t, p)
	}
}

func TestManifestWritesTheSourceVersionTimeUnderBothNames(t *testing.T) {
	if ManifestSchemaVersion != "1.4" {
		t.Fatalf("the platform-written understanding landed in 1.4; version says %s", ManifestSchemaVersion)
	}
	m := Manifest{PackagedAt: "2026-08-17T09:00:00Z", SourceVersionCreatedAt: "2026-08-17T09:00:00Z"}
	blob, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	var back map[string]any
	if err := json.Unmarshal(blob, &back); err != nil {
		t.Fatal(err)
	}
	if back["packaged_at"] != back["source_version_created_at"] {
		t.Fatalf("the two names disagree about one fact: %v vs %v", back["packaged_at"], back["source_version_created_at"])
	}
	if _, ok := back["packaged_at"]; !ok {
		t.Fatal("the deprecated field is still required; dropping it is a major version")
	}
}

func noUnderstanding(context.Context, pgtype.UUID, pgtype.UUID) (Understanding, bool, error) {
	return Understanding{}, false, nil
}
