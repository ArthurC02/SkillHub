package admission

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"slices"
	"time"
)

const (
	scanValidity      = 30 * 24 * time.Hour
	exemptionValidity = 90 * 24 * time.Hour
)

type finding struct {
	ID       string `json:"id"`
	Severity string `json:"severity"`
	Package  string `json:"package"`
	FixState string `json:"fix_state"`
}

type scan struct {
	finishedAt time.Time
	fixable    int
	findings   []finding
}

func (s *scan) expiresAt() time.Time { return s.finishedAt.Add(scanValidity) }

func newestScan(statements []statement) (*scan, error) {
	var newest *scan
	for _, s := range statements {
		parsed, err := parseScan(s.Predicate)
		if err != nil {
			return nil, err
		}
		if newest == nil || parsed.finishedAt.After(newest.finishedAt) {
			newest = parsed
		}
	}
	return newest, nil
}

func parseScan(predicate map[string]json.RawMessage) (*scan, error) {
	var metadata struct {
		FinishedOn string `json:"scan_finished_on"`
	}
	var scanner struct {
		Result []finding `json:"result"`
	}
	var summary struct {
		Fixable *int `json:"fixable_critical_high"`
	}
	for name, into := range map[string]any{"metadata": &metadata, "scanner": &scanner, "summary": &summary} {
		if err := json.Unmarshal(predicate[name], into); err != nil {
			return nil, fmt.Errorf("scan %s is missing or malformed", name)
		}
	}
	finishedAt, err := time.Parse(time.RFC3339, metadata.FinishedOn)
	switch {
	case err != nil:
		return nil, errors.New("scan has no readable finish time")
	case scanner.Result == nil || summary.Fixable == nil:
		return nil, errors.New("scan does not say what it found")
	case slices.ContainsFunc(scanner.Result, func(f finding) bool { return f.ID == "" || f.Severity == "" || f.Package == "" }):
		return nil, errors.New("scan has a finding without an id, severity or package")
	}
	return &scan{finishedAt: finishedAt, fixable: *summary.Fixable, findings: scanner.Result}, nil
}

type exemption struct {
	ID              string `json:"id"`
	Package         string `json:"package"`
	FirstExemptedAt string `json:"first_exempted_at"`
	since           time.Time
}

func loadExemptions(path string) ([]exemption, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read the vulnerability exemption file: %w", err)
	}
	var file struct {
		Exemptions []exemption `json:"exemptions"`
	}
	if err := json.Unmarshal(raw, &file); err != nil || file.Exemptions == nil {
		return nil, errors.New("the vulnerability exemption file is malformed")
	}
	for i, e := range file.Exemptions {
		since, err := time.Parse(time.DateOnly, e.FirstExemptedAt)
		if err != nil || e.ID == "" || e.Package == "" {
			return nil, errors.New("the vulnerability exemption file has an incomplete entry")
		}
		file.Exemptions[i].since = since
	}
	return file.Exemptions, nil
}

func exempted(f finding, exemptions []exemption, now time.Time) bool {
	return slices.ContainsFunc(exemptions, func(e exemption) bool {
		return e.ID == f.ID && e.Package == f.Package && !e.since.After(now) && now.Before(e.since.Add(exemptionValidity))
	})
}

func judge(s *scan, exemptions []exemption, now time.Time) error {
	switch {
	case s.finishedAt.After(now):
		return errors.New("the scan is dated in the future")
	case !now.Before(s.expiresAt()):
		return errors.New("the scan has expired")
	case s.fixable != 0:
		return errors.New("the scan reports fixable Critical or High vulnerabilities")
	}
	for _, f := range s.findings {
		if f.Severity != "Critical" && f.Severity != "High" {
			continue
		}
		if f.FixState == "fixed" {
			return fmt.Errorf("%s in %s has a fix", f.ID, f.Package)
		}
		if !exempted(f, exemptions, now) {
			return fmt.Errorf("%s in %s has no current exemption", f.ID, f.Package)
		}
	}
	return nil
}
