package trace

import (
	"bytes"
	"encoding/json"
	"fmt"
	"unicode/utf8"
)

const maxSearchSources = 5

func validateSearchEvidence(tool, raw json.RawMessage) error {
	var name string
	if json.Unmarshal(tool, &name) != nil || name != "mcp__skillhub__web_search" {
		return fmt.Errorf("%w: search evidence requires the platform search tool", ErrInvalid)
	}
	var evidence struct {
		Query      *string         `json:"query"`
		SourceURLs *[]string       `json:"source_urls"`
		CostUSD    json.RawMessage `json:"cost_usd"`
		Truncated  *bool           `json:"truncated"`
	}
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&evidence); err != nil {
		return fmt.Errorf("%w: invalid search evidence: %w", ErrInvalid, err)
	}
	if evidence.Query == nil || evidence.SourceURLs == nil || evidence.CostUSD == nil || evidence.Truncated == nil {
		return fmt.Errorf("%w: search evidence requires query, source_urls, cost_usd and truncated", ErrInvalid)
	}
	if n := utf8.RuneCountInString(*evidence.Query); n < 1 || n > 1000 {
		return fmt.Errorf("%w: search query must contain 1 to 1000 characters", ErrInvalid)
	}
	if len(*evidence.SourceURLs) > maxSearchSources {
		return fmt.Errorf("%w: search evidence exceeds 5 sources", ErrInvalid)
	}
	for _, url := range *evidence.SourceURLs {
		if n := utf8.RuneCountInString(url); n < 1 || n > 2048 {
			return fmt.Errorf("%w: search source URL must contain 1 to 2048 characters", ErrInvalid)
		}
	}
	return validateSearchCost(evidence.CostUSD)
}

func validateSearchCost(raw json.RawMessage) error {
	if !bytes.Equal(raw, []byte("null")) {
		var cost float64
		if err := json.Unmarshal(raw, &cost); err != nil || cost < 0 {
			return fmt.Errorf("%w: search cost must be a nonnegative number or null", ErrInvalid)
		}
	}
	return nil
}
