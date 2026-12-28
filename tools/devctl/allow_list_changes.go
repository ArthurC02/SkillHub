package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	allowListFile = "tools/content/seed-skills.json"

	changeAdd      = "add"
	changeReject   = "reject"
	changeWithdraw = "withdraw"
)

var allowListRecordedBeforeTheRule = map[string]string{
	"add-data-dictionary":     "add 508c50629f05",
	"add-iso3166":             "add 25c1a2be6536",
	"ai-written-check":        "add a9ecd0e15d78",
	"brand-guidelines":        "add f39dc9548ae6",
	"copyright-creative-work": "add 1c383a58a665",
	"course-quiz-builder":     "add c5441982b534",
	"cringe-check":            "add 57be628425bd",
	"csv-to-json":             "add 8c460fe265c5",
	"data-analyst":            "add 9dae28e6b9e3",
	"data-cleanliness-scan":   "add a16577c4989e",
	"data-comparability":      "add 9f456a2e7020",
	"data-shape":              "add 6d7c40b25665",
	"date-wrangling":          "add 6efb3edc0462",
	"document-format-skills":  "add 68da7a68e3e8",
	"docx":                    "add 72e816cc8c4e",
	"excel-date-to-text":      "add 186f7f7c2499",
	"excel-deduplicate":       "add ffd5f78ecea9",
	"excel-delete":            "add eded0238a250",
	"excel-filter":            "add 02eb1ef27224",
	"excel-find-duplicates":   "add d0ea35431afa",
	"excel-format":            "add 0b9d5dda7fd8",
	"excel-freeze":            "add c3b33502efb5",
	"excel-insert":            "add aee0c2325650",
	"excel-mapping-replace":   "add b197541bc24a",
	"excel-merge":             "add 5d2b65d85b18",
	"excel-regex-clean":       "add 4655a3f34c8b",
	"excel-scout":             "add 209fdf60eb10",
	"excel-sort":              "add e6c025cbb4b7",
	"excel-split":             "add 047755247318",
	"excel-validate":          "add 3a075622a28b",
	"full-review":             "add a7abc344eb37",
	"handoff":                 "add 0cb7524422a9",
	"https://github.com/0x-man/mindmap-skill":                                        "reject 408862213288",
	"https://github.com/7abushahla/ieee-paper-skills":                                "reject a67e19b1e321",
	"https://github.com/PaodingAI/skills":                                            "reject 72543a68ccc0",
	"https://github.com/anthropics/skills#doc-coauthoring":                           "reject cf5c54a71659",
	"https://github.com/appautomaton/document-SKILLs":                                "reject 015769a0fbde",
	"https://github.com/danielrosehill/Claude-Data-Wrangler-plugin#data-to-document": "reject 18b04ea68b86",
	"https://github.com/inhouseseo/superseo-skills":                                  "reject e31c4046ba1a",
	"https://github.com/nexu-io/html-anything":                                       "reject d0d9f4aef45c",
	"https://github.com/umarmsharif/ai-presentation-builder":                         "reject f697f74024d0",
	"https://github.com/w95/awesome-claude-corporate-skills":                         "reject 950e5e4d1330",
	"humanizer":                 "add 638a5cf9804a",
	"internal-comms":            "add b5cf794d42bc",
	"json-restructure":          "add 1453d5dde1f2",
	"line-edit":                 "add be58ab81097e",
	"pdf":                       "add f1f6e3226d11",
	"pii-flag":                  "add 6aadd2ea734c",
	"pptx":                      "add 710518bf5666",
	"shorten":                   "add 95500d271a77",
	"sokrati":                   "add 1dd5aca4c288",
	"standardise-country-names": "add 16b86f7a1c15",
	"text-to-numeric":           "add ce6d00d2a7a0",
	"unicode-consistency":       "add d12bdea4eb40",
	"xlsx":                      "add d166cc966577",
}

type allowList struct {
	Sources  map[string]any    `json:"sources"`
	Skills   []map[string]any  `json:"skills"`
	Rejected []map[string]any  `json:"rejected"`
	Changes  []allowListChange `json:"changes"`
}

type allowListChange struct {
	Action      string `json:"action"`
	Skill       string `json:"skill"`
	Entry       string `json:"entry"`
	NominatedBy string `json:"nominated_by"`
	Date        string `json:"date"`
	Reason      string `json:"reason"`
	Category    string `json:"category"`
}

func allowListProblems(root string) []string {
	data, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(allowListFile)))
	if err != nil {
		return []string{fmt.Sprintf("%s: %v", allowListFile, err)}
	}
	return allowListChangeProblems(data, allowListRecordedBeforeTheRule)
}

func allowListChangeProblems(data []byte, baseline map[string]string) []string {
	var list allowList
	if err := json.Unmarshal(data, &list); err != nil {
		return []string{fmt.Sprintf("%s: %v", allowListFile, err)}
	}
	listed, problems := list.entries()
	recorded := map[string]string{}
	for key, state := range baseline {
		recorded[key] = state
	}
	for i, change := range list.Changes {
		for _, flaw := range change.flaws() {
			problems = append(problems, fmt.Sprintf("changes[%d] (%s): %s", i, change.Skill, flaw))
		}
		if change.Action == changeWithdraw {
			delete(recorded, change.Skill)
		} else {
			recorded[change.Skill] = change.Action + " " + change.Entry
		}
	}
	for _, key := range sortedKeys(listed) {
		if listed[key] != recorded[key] {
			action, entry, _ := strings.Cut(listed[key], " ")
			problems = append(problems, fmt.Sprintf(
				`%s is new or changed without a change record: append one to changes with "action": %q, "skill": %q, "entry": %q`,
				key, action, key, entry))
		}
	}
	for _, key := range sortedKeys(recorded) {
		if _, ok := listed[key]; !ok {
			problems = append(problems, fmt.Sprintf(
				`%s was removed without a change record: append one to changes with "action": %q, "skill": %q`,
				key, changeWithdraw, key))
		}
	}
	return problems
}

func (l allowList) entries() (map[string]string, []string) {
	listed := map[string]string{}
	var problems []string
	put := func(key, action string, content ...any) {
		if _, ok := listed[key]; ok {
			problems = append(problems, key+" is listed twice")
		}
		encoded, err := json.Marshal(content)
		if err != nil {
			problems = append(problems, fmt.Sprintf("%s: %v", key, err))
		}
		sum := sha256.Sum256(encoded)
		listed[key] = action + " " + hex.EncodeToString(sum[:6])
	}
	for _, skill := range l.Skills {
		name, _ := skill["name"].(string)
		source, _ := skill["source_id"].(string)
		put(name, changeAdd, skill, l.Sources[source])
	}
	for _, rejected := range l.Rejected {
		key, _ := rejected["url"].(string)
		if skill, ok := rejected["skill"].(string); ok {
			key += "#" + skill
		}
		put(key, changeReject, rejected)
	}
	return listed, problems
}

func (c allowListChange) flaws() []string {
	var flaws []string
	switch c.Action {
	case changeAdd, changeReject, changeWithdraw:
	default:
		flaws = append(flaws, "action must be add, reject or withdraw")
	}
	switch c.Category {
	case "documents", "writing", "data":
	default:
		flaws = append(flaws, "category must be documents, writing or data")
	}
	if _, err := time.Parse(time.DateOnly, c.Date); err != nil {
		flaws = append(flaws, "date must be YYYY-MM-DD")
	}
	for _, field := range []struct{ name, value string }{
		{"skill", c.Skill}, {"nominated_by", c.NominatedBy}, {"reason", c.Reason},
	} {
		if strings.TrimSpace(field.value) == "" {
			flaws = append(flaws, field.name+" is required")
		}
	}
	return flaws
}
