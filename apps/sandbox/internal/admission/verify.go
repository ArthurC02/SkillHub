package admission

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

const (
	githubRepository = "ArthurC02/SkillHub"
	signerWorkflow   = githubRepository + "/.github/workflows/runtime-image.yml"
	sbomPredicate    = "https://spdx.dev/Document/v2.3"
	scanPredicate    = "https://in-toto.io/attestation/vulns/v0.1"

	outputLimit  = 16 << 20
	pipeDrainFor = time.Second
)

var errOutputTooLarge = errors.New("verifier output exceeds its limit")

type statement struct {
	PredicateType string `json:"predicateType"`
	Subject       []struct {
		Digest map[string]string `json:"digest"`
	} `json:"subject"`
	Predicate map[string]json.RawMessage `json:"predicate"`
}

func (g *Gate) verify(ctx context.Context) (*scan, error) {
	if _, err := g.statements(ctx, sbomPredicate); err != nil {
		return nil, fmt.Errorf("SBOM attestation: %w", err)
	}
	reports, err := g.statements(ctx, scanPredicate)
	if err != nil {
		return nil, fmt.Errorf("scan attestation: %w", err)
	}
	newest, err := newestScan(reports)
	if err != nil {
		return nil, fmt.Errorf("scan attestation: %w", err)
	}
	return newest, nil
}

func (g *Gate) statements(ctx context.Context, predicateType string) ([]statement, error) {
	output, err := g.runCLI(ctx, predicateType)
	if err != nil {
		return nil, err
	}
	var results []struct {
		VerificationResult struct {
			Statement statement `json:"statement"`
		} `json:"verificationResult"`
	}
	if err := json.Unmarshal(output, &results); err != nil || len(results) == 0 {
		return nil, errors.New("verifier reported no readable statement")
	}
	statements := make([]statement, 0, len(results))
	for _, r := range results {
		s := r.VerificationResult.Statement
		if s.PredicateType != predicateType || s.Predicate == nil || !g.isSubjectOf(s) {
			return nil, errors.New("verified statement is not the requested predicate of this image")
		}
		statements = append(statements, s)
	}
	return statements, nil
}

func (g *Gate) isSubjectOf(s statement) bool {
	for _, subject := range s.Subject {
		if subject.Digest["sha256"] == g.digest {
			return true
		}
	}
	return false
}

func (g *Gate) runCLI(ctx context.Context, predicateType string) ([]byte, error) {
	args := []string{"attestation", "verify", "oci://" + g.repository + "@sha256:" + g.digest}
	if g.cfg.BundleDir == "" {
		args = append(args, "--bundle-from-oci")
	} else {
		args = append(args, "--bundle", filepath.Join(g.cfg.BundleDir, "sha256-"+g.digest+".jsonl"))
	}
	args = append(args, "--repo", githubRepository, "--signer-workflow", signerWorkflow,
		"--predicate-type", predicateType, "--format", "json")

	cmd := exec.CommandContext(ctx, g.cfg.CLI, args...)
	output := &cappedOutput{}
	cmd.Stdout = output
	cmd.Env = slices.DeleteFunc(os.Environ(), func(v string) bool { return strings.HasPrefix(v, "SKILLHUB_") })
	cmd.WaitDelay = pipeDrainFor
	err := cmd.Run()
	switch {
	case output.overflowed:
		return nil, errOutputTooLarge
	case ctx.Err() != nil:
		return nil, fmt.Errorf("verification did not finish: %w", ctx.Err())
	case err != nil:
		return nil, fmt.Errorf("verification failed: %w", err)
	}
	return output.kept.Bytes(), nil
}

type cappedOutput struct {
	kept       bytes.Buffer
	overflowed bool
}

func (c *cappedOutput) Write(p []byte) (int, error) {
	if c.kept.Len()+len(p) > outputLimit {
		c.overflowed = true
		return 0, errOutputTooLarge
	}
	return c.kept.Write(p)
}
