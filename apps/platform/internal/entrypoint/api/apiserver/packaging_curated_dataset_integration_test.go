package apiserver_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestCuratedDatasetBytesTravelThroughForksWithoutCopyingPrivateCases(t *testing.T) {
	for _, target := range []string{"standard", "claude-code", "claude-agent-sdk"} {
		for _, depth := range []int{1, 3} {
			t.Run(target+strings.Repeat("-fork", depth), func(t *testing.T) {
				pool := requireDB(t)
				a := newAPI(t, pool)
				owner, skillID, curatedCase, privateCase := curatedDatasetFork(t, a, pool, depth)
				path := packagingPath(skillID, latestVersionID(t, pool, skillID))
				code, body := postJSON(t, owner, path,
					`{"target":"`+target+`","include_test_cases":true}`)
				if code != http.StatusCreated {
					t.Fatalf("packaging: %d, %v", code, body)
				}
				if body["includes_test_cases"] != true {
					t.Fatalf("curated dataset did not travel: %v", body)
				}
				assertCuratedDatasetBytes(t, zipEntries(t, a, body["content_hash"].(string)))
				assertCuratedDatasetPreview(t, owner, path, target, curatedCase, privateCase)
				var copied int
				if err := pool.QueryRow(context.Background(),
					`SELECT count(*) FROM test_cases WHERE workspace_id = $1`,
					mustUUID(t, owner.workspaceID)).Scan(&copied); err != nil {
					t.Fatal(err)
				}
				if copied != 1 {
					t.Fatalf("fork workspace has %d cases, want only its own private case", copied)
				}
			})
		}
	}
}

func TestCuratedDatasetInADeepForkStaysOutWhenTheUserOptsOut(t *testing.T) {
	pool := requireDB(t)
	a := newAPI(t, pool)
	owner, skillID, curatedCase, privateCase := curatedDatasetFork(t, a, pool, 3)
	path := packagingPath(skillID, latestVersionID(t, pool, skillID))
	code, body := postJSON(t, owner, path, `{"target":"standard","include_test_cases":false}`)
	if code != http.StatusCreated {
		t.Fatalf("packaging: %d, %v", code, body)
	}
	for name := range zipEntries(t, a, body["content_hash"].(string)) {
		if strings.HasPrefix(name, "test-cases/") {
			t.Errorf("opted-out test case traveled: %s", name)
		}
	}
	var preview map[string]any
	if code := getJSON(t, owner.Client, owner.base+path+"/preview?target=standard&include_test_cases=false", &preview); code != http.StatusOK {
		t.Fatalf("preview: %d, %v", code, preview)
	}
	excluded := preview["excluded_test_cases"].([]any)
	if len(excluded) != 2 || len(preview["included_test_cases"].([]any)) != 0 {
		t.Fatalf("preview = %v, want both cases excluded", preview)
	}
	for _, value := range excluded {
		row := value.(map[string]any)
		if (row["test_case_id"] != curatedCase && row["test_case_id"] != privateCase) || row["reason"] != "user_opted_out" {
			t.Errorf("excluded = %v, want original case identities with user_opted_out", row)
		}
	}
}

func curatedDatasetFork(t *testing.T, a *api, pool *pgxpool.Pool, depth int) (*client, string, string, string) {
	t.Helper()
	curator := a.login(t, "dataset-curator-"+t.Name())
	makeCatalog(t, pool, curator.workspaceID)
	source, _ := packagedSkill(t, a, pool, curator, "dataset-source")
	curatedCase := seedTestCase(t, pool, curator.workspaceID, source)
	seedPortableDataset(t, a, pool, curator.workspaceID, curatedCase, "example.csv", []byte("item,count\nexample,2\n"))
	owner := a.login(t, "dataset-forker-"+t.Name())
	forkID := source
	for range depth {
		forkID = postFork(t, owner, forkID, http.StatusCreated).SkillID
	}
	privateCase := seedTestCase(t, pool, owner.workspaceID, forkID)
	seedPortableDataset(t, a, pool, owner.workspaceID, privateCase, "private.csv", []byte("PRIVATE-DATASET-MUST-STAY\n"))
	return owner, forkID, curatedCase, privateCase
}

func seedPortableDataset(t *testing.T, a *api, pool *pgxpool.Pool, workspaceID, caseID, name string, data []byte) {
	t.Helper()
	key := "datasets/" + caseID + "/" + name
	if err := a.packages.Put(context.Background(), key, data); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(data)
	_, err := pool.Exec(context.Background(), `
		INSERT INTO datasets (workspace_id, test_case_id, file_name, content_type,
		                      size_bytes, content_hash, object_key, expires_at)
		VALUES ($1, $2, $3, 'text/csv', $4, $5, $6, now() + interval '90 days')`,
		mustUUID(t, workspaceID), mustUUID(t, caseID), name, len(data), "sha256:"+hex.EncodeToString(sum[:]), key)
	if err != nil {
		t.Fatal(err)
	}
}

func assertCuratedDatasetBytes(t *testing.T, entries map[string][]byte) {
	t.Helper()
	var casePath string
	caseCount := 0
	for name, content := range entries {
		if bytes.Contains(content, []byte("PRIVATE-DATASET-MUST-STAY")) {
			t.Fatalf("private dataset leaked in %s", name)
		}
		if strings.Contains(name, "test-cases/") && strings.HasSuffix(name, "/case.json") {
			casePath = name
			caseCount++
		}
	}
	if caseCount != 1 {
		t.Fatalf("portable cases = %d, want exactly the curated case", caseCount)
	}
	var portable struct {
		Datasets []struct {
			File        string `json:"file"`
			SHA256      string `json:"sha256"`
			ContentType string `json:"content_type"`
		} `json:"datasets"`
	}
	if err := json.Unmarshal(entries[casePath], &portable); err != nil {
		t.Fatal(err)
	}
	if len(portable.Datasets) != 1 {
		t.Fatalf("portable dataset references = %v, want one", portable.Datasets)
	}
	dataset := portable.Datasets[0]
	if dataset.File != "data/example.csv" || dataset.ContentType != "text/csv" ||
		dataset.SHA256 != "575e118c2df9b7a9c88b35239c7a2daf334c62828fcb5edab9190836b30294c6" {
		t.Errorf("portable dataset metadata = %+v", dataset)
	}
	dataPath := strings.TrimSuffix(casePath, "case.json") + "data/example.csv"
	if !bytes.Equal(entries[dataPath], []byte("item,count\nexample,2\n")) {
		t.Errorf("curated dataset bytes at %s = %q", dataPath, entries[dataPath])
	}
}

func assertCuratedDatasetPreview(t *testing.T, owner *client, path, target, curatedCase, privateCase string) {
	t.Helper()
	var preview map[string]any
	if code := getJSON(t, owner.Client, owner.base+path+"/preview?target="+target+"&include_test_cases=true", &preview); code != http.StatusOK {
		t.Fatalf("preview: %d, %v", code, preview)
	}
	included := preview["included_test_cases"].([]any)
	if len(included) != 1 || included[0].(map[string]any)["test_case_id"] != curatedCase {
		t.Fatalf("included = %v, want original curated case %s", included, curatedCase)
	}
	excluded := preview["excluded_test_cases"].([]any)
	if len(excluded) != 1 || excluded[0].(map[string]any)["test_case_id"] != privateCase ||
		excluded[0].(map[string]any)["reason"] != "user_uploaded_dataset" {
		t.Fatalf("excluded = %v, want private dataset case %s", excluded, privateCase)
	}
}
