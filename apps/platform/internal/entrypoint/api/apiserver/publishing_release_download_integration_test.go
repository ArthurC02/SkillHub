package apiserver_test

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

func acquisitionsPath(address string) string {
	return "/publications" + strings.TrimPrefix(address, "/p") + "/acquisitions"
}

func acquireRelease(t *testing.T, c *client, address, releaseID string) (int, map[string]any) {
	t.Helper()
	return postJSON(t, c, acquisitionsPath(address), `{"release_id":"`+releaseID+`"}`)
}

func listedReleaseIDs(t *testing.T, a *api, address string) []string {
	t.Helper()
	code, body := publicRead(t, a, address)
	if code != http.StatusOK {
		t.Fatalf("GET %s: %d %v", address, code, body)
	}
	var ids []string
	for _, release := range objects(t, body["releases"]) {
		id, _ := release["release_id"].(string)
		ids = append(ids, id)
	}
	return ids
}

func versionIDAt(t *testing.T, pool *pgxpool.Pool, skillID string, number int) string {
	t.Helper()
	var id string
	if err := pool.QueryRow(context.Background(),
		"SELECT id::text FROM skill_versions WHERE skill_id = $1 AND version_number = $2",
		mustUUID(t, skillID), number).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func skillReleasedTwice(t *testing.T, author *client, prefix string) (skillID, skillName, address string) {
	t.Helper()
	skillID, skillName, address = publishedSkill(t, author, prefix)
	if again := uploadedSkill(t, author, skillName, "A second way."); again != skillID {
		t.Fatalf("the second upload became skill %s, want a new version of %s", again, skillID)
	}
	if code, body := publish(t, author, skillID, `{"rights_attested":true}`); code != http.StatusOK {
		t.Fatalf("second release: %d %v", code, body)
	}
	return skillID, skillName, address
}

func TestEveryListedReleaseCanBeAcquiredAndNamingNoneTakesTheNewest(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	alice := a.login(t, freshName("release-pick-alice"))
	skillID, skillName, address := skillReleasedTwice(t, alice, "release-pick")
	ids := listedReleaseIDs(t, a, address)
	if len(ids) != 2 || ids[0] == "" || ids[1] == "" || ids[0] == ids[1] {
		t.Fatalf("release ids = %v, want two distinct ones", ids)
	}
	_, public := publicRead(t, a, address)
	if release, _ := public["release"].(map[string]any); release["release_id"] != ids[0] {
		t.Errorf("current release = %v, want release_id %s", public["release"], ids[0])
	}

	for _, tc := range []struct {
		name, body string
		version    int
	}{
		{"no body", "", 2},
		{"an empty object", `{}`, 2},
		{"a null release", `{"release_id":null}`, 2},
		{"the newest release", `{"release_id":"` + ids[0] + `"}`, 2},
		{"the earlier release", `{"release_id":"` + ids[1] + `"}`, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			bob := a.login(t, freshName("release-pick-bob"))

			code, body := postJSON(t, bob, acquisitionsPath(address), tc.body)

			want := skillName + "-v1-standard.zip"
			if tc.version == 2 {
				want = skillName + "-v2-standard.zip"
			}
			if code != http.StatusCreated || body["file_name"] != want {
				t.Fatalf("got %d %v, want 201 and %s", code, body, want)
			}
			if n := countRow(t, pool, `SELECT count(*) FROM download_artifacts WHERE workspace_id = $1 AND skill_version_id = $2`,
				mustUUID(t, bob.workspaceID), mustUUID(t, versionIDAt(t, pool, skillID, tc.version))); n != 1 {
				t.Errorf("the download record names version %d %d times, want 1", tc.version, n)
			}
		})
	}
}

func TestAReleaseThatCannotBeNamedIsRefusedAndBuildsNothing(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	alice := a.login(t, freshName("release-name-alice"))
	bob := a.login(t, freshName("release-name-bob"))
	_, _, address := publishedSkill(t, alice, "release-name")
	carol := a.login(t, freshName("release-name-carol"))
	_, _, otherAddress := publishedSkill(t, carol, "release-other")
	foreign := listedReleaseIDs(t, a, otherAddress)[0]

	for _, tc := range []struct {
		name, body string
		want       int
	}{
		{"truncated JSON", `{`, http.StatusBadRequest},
		{"not an object", `[]`, http.StatusBadRequest},
		{"not a UUID", `{"release_id":"newest"}`, http.StatusBadRequest},
		{"an empty string", `{"release_id":""}`, http.StatusBadRequest},
		{"a number", `{"release_id":1}`, http.StatusBadRequest},
		{"an unknown release", `{"release_id":"00000000-0000-4000-8000-0000000000ad"}`, http.StatusNotFound},
		{"another publication's release", `{"release_id":"` + foreign + `"}`, http.StatusNotFound},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if code, body := postJSON(t, bob, acquisitionsPath(address), tc.body); code != tc.want {
				t.Errorf("got %d %v, want %d", code, body, tc.want)
			}
		})
	}
	if n := countRow(t, pool, `SELECT count(*) FROM download_artifacts WHERE workspace_id = $1`, mustUUID(t, bob.workspaceID)); n != 0 {
		t.Errorf("refused acquisitions left %d artifacts in bob's workspace", n)
	}
}

func TestAPublicationThatIsNotOfferedRefusesItsEarlierReleaseToo(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	alice := a.login(t, freshName("release-gone-alice"))
	bob := a.login(t, freshName("release-gone-bob"))
	skillID, _, address := skillReleasedTwice(t, alice, "release-gone")
	earlier := listedReleaseIDs(t, a, address)[1]

	for _, tc := range []struct {
		name, assignment, want string
	}{
		{"held", "access_restriction = 'license-review'", "held"},
		{"taken down", "access_restriction = NULL, takedown_at = now(), takedown_reason = 'fixture'", "taken_down"},
		{"blocked", "takedown_at = NULL, takedown_reason = NULL, redistribution = 'blocked'", "not_redistributable"},
	} {
		setSkill(t, pool, skillID, tc.assignment)
		if code, body := acquireRelease(t, bob, address, earlier); code != http.StatusConflict || body["reason"] != tc.want {
			t.Errorf("%s: %d %v, want 409 %s", tc.name, code, body, tc.want)
		}
	}
	setSkill(t, pool, skillID, "redistribution = 'self_supplied'")
	if code, body := deleteJSON(t, alice, "/skills/"+skillID+"/publication"); code != http.StatusOK {
		t.Fatalf("delist: %d %v", code, body)
	}
	if code, body := acquireRelease(t, bob, address, earlier); code != http.StatusConflict || body["reason"] != "delisted" {
		t.Errorf("delisted: %d %v, want 409 delisted", code, body)
	}
	if n := countRow(t, pool, `SELECT count(*) FROM download_artifacts WHERE workspace_id = $1`, mustUUID(t, bob.workspaceID)); n != 0 {
		t.Errorf("refused acquisitions left %d artifacts in bob's workspace", n)
	}
}

func TestAnEarlierBundleReleaseIsCheckedAgainstItsOwnMembers(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	alice := a.login(t, freshName("release-bundle-alice"))
	bob := a.login(t, freshName("release-bundle-bob"))
	registerPublisher(t, alice, freshName("release-bundle"))
	bundle, skillIDs, skillNames := bundleOfTwo(t, alice, "release-bundle")
	code, published := postJSON(t, alice, "/me/bundles/"+bundle+"/publication", `{"rights_attested":true}`)
	if code != http.StatusOK {
		t.Fatalf("publishing 1.0.0: %d %v", code, published)
	}
	address, _ := published["address"].(string)
	if code, body := createBundle(t, alice, bundle, "1.1.0", newestVersionID(t, alice, skillIDs[0])); code != http.StatusCreated {
		t.Fatalf("bundle 1.1.0: %d %v", code, body)
	}
	if code, body := postJSON(t, alice, "/me/bundles/"+bundle+"/publication", `{"version":"1.1.0","rights_attested":true}`); code != http.StatusOK {
		t.Fatalf("publishing 1.1.0: %d %v", code, body)
	}
	earlier := listedReleaseIDs(t, a, address)[1]

	if code, body := acquireRelease(t, bob, address, earlier); code != http.StatusCreated || body["file_name"] != bundle+"-1.0.0.zip" {
		t.Fatalf("the earlier release: %d %v, want 201 and %s-1.0.0.zip", code, body, bundle)
	}

	carol := a.login(t, freshName("release-bundle-carol"))
	for _, tc := range []struct {
		name, assignment, want string
	}{
		{"held", "access_restriction = 'license-review'", "held"},
		{"taken down", "access_restriction = NULL, takedown_at = now(), takedown_reason = 'fixture'", "taken_down"},
		{"blocked", "takedown_at = NULL, takedown_reason = NULL, redistribution = 'blocked'", "not_redistributable"},
		{"deleted", "redistribution = 'self_supplied', deleted_at = now()", "withdrawn"},
	} {
		setSkill(t, pool, skillIDs[1], tc.assignment)
		code, body := acquireRelease(t, carol, address, earlier)
		if message, _ := body["error"].(string); code != http.StatusConflict || body["reason"] != tc.want || !strings.Contains(message, skillNames[1]) {
			t.Errorf("%s: %d %v, want 409 %s naming %s", tc.name, code, body, tc.want, skillNames[1])
		}
	}
	if n := countRow(t, pool, `SELECT count(*) FROM download_artifacts WHERE workspace_id = $1`, mustUUID(t, carol.workspaceID)); n != 0 {
		t.Errorf("refused acquisitions left %d artifacts in carol's workspace", n)
	}
	if code, body := acquire(t, carol, address); code != http.StatusCreated || body["file_name"] != bundle+"-1.1.0.zip" {
		t.Errorf("the newest release, which lacks that member: %d %v, want 201 and %s-1.1.0.zip", code, body, bundle)
	}
}

func TestAnEarlierReleaseIsScannedAgainWhenItIsAcquired(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	alice := a.login(t, freshName("release-scan-alice"))
	bob := a.login(t, freshName("release-scan-bob"))
	skillID, skillName, address := skillReleasedTwice(t, alice, "release-scan")
	earlier := listedReleaseIDs(t, a, address)[1]
	var key string
	if err := pool.QueryRow(context.Background(), "SELECT package_object_key FROM skill_versions WHERE id = $1",
		mustUUID(t, versionIDAt(t, pool, skillID, 1))).Scan(&key); err != nil {
		t.Fatal(err)
	}
	if err := a.packages.Put(context.Background(), key, zipOf(t, map[string]string{
		"SKILL.md": packagingSKILLMD(skillName),
		".env":     "OPENAI_API_KEY=sk-thisisnotarealkeybutitmatchesthepattern0123456789\n",
	})); err != nil {
		t.Fatal(err)
	}

	code, body := acquireRelease(t, bob, address, earlier)

	if code != http.StatusUnprocessableEntity || body["reason"] != "validation_blocked" {
		t.Errorf("the release whose package now fails the scan: %d %v, want 422 validation_blocked", code, body)
	}
	if code, body := acquire(t, bob, address); code != http.StatusCreated {
		t.Errorf("the newest release: %d %v, want 201", code, body)
	}
}

func TestEachReleaseIsPackagedWithTheLicenseThatReleaseDeclared(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	alice := a.login(t, freshName("release-license-alice"))
	bob := a.login(t, freshName("release-license-bob"))
	registerPublisher(t, alice, freshName("release-license"))
	name := freshName("release-license-skill")
	code, reply := postSource(t, alice, zipOf(t, map[string]string{
		"SKILL.md": "---\nname: " + name + "\ndescription: Turn one thing into another.\n---\n# " + name + "\n\nDo it.\n",
	}))
	if code != http.StatusCreated {
		t.Fatalf("upload: %d %v", code, reply)
	}
	skillID, _ := skillsOf(t, reply)[0]["skill_id"].(string)
	setSkill(t, pool, skillID, "redistribution = 'generated'")
	var address string
	for _, body := range []string{
		`{"rights_attested":true}`,
		`{"rights_attested":true,"declared_license":"MIT"}`,
		`{"rights_attested":true,"declared_license":"Apache-2.0"}`,
	} {
		code, published := publish(t, alice, skillID, body)
		if code != http.StatusOK {
			t.Fatalf("publishing %s: %d %v", body, code, published)
		}
		address, _ = published["address"].(string)
	}
	ids := listedReleaseIDs(t, a, address)

	for _, tc := range []struct{ name, releaseID, want string }{
		{"the release declaring Apache-2.0", ids[0], "Apache-2.0"},
		{"the release declaring MIT", ids[1], "MIT"},
		{"the release declaring nothing", ids[2], ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			code, body := acquireRelease(t, bob, address, tc.releaseID)
			if code != http.StatusCreated {
				t.Fatalf("got %d %v, want 201", code, body)
			}
			got, _, _ := acquiredLicense(t, a, body["content_hash"].(string))
			declared := ""
			if got.Expression != nil {
				declared = *got.Expression
			}
			if declared != tc.want {
				t.Errorf("manifest license = %q, want %q", declared, tc.want)
			}
		})
	}
}

func TestPublishingAnOlderVersionAgainMakesItTheNewestRelease(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	alice := a.login(t, freshName("rollback-alice"))
	bob := a.login(t, freshName("rollback-bob"))
	skillID, skillName, address := skillReleasedTwice(t, alice, "rollback")

	code, body := publish(t, alice, skillID, `{"rights_attested":true,"version_id":"`+versionIDAt(t, pool, skillID, 1)+`"}`)

	if code != http.StatusOK {
		t.Fatalf("publishing version 1 again: %d %v", code, body)
	}
	releases := objects(t, body["releases"])
	if len(releases) != 3 || releases[0]["version_number"] != float64(1) ||
		releases[1]["version_number"] != float64(2) || releases[2]["version_number"] != float64(1) {
		t.Errorf("releases = %v, want versions 1, 2, 1 newest first", releases)
	}
	if code, got := acquire(t, bob, address); code != http.StatusCreated || got["file_name"] != skillName+"-v1-standard.zip" {
		t.Errorf("acquiring after the rollback: %d %v, want version 1", code, got)
	}
}
