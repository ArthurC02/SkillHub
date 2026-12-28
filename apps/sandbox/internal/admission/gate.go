package admission

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"time"
)

const (
	verificationBudget = 20 * time.Second
	cacheLifetime      = time.Hour
)

var pinnedImage = regexp.MustCompile(`^([^@\s]+?)(?::[^/@:\s]+)?@sha256:([0-9a-f]{64})$`)

type Config struct {
	Image string

	CLI string

	BundleDir string

	ExemptionsPath string

	Now func() time.Time

	Timeout time.Duration
}

type Gate struct {
	cfg        Config
	repository string
	digest     string

	turn        chan struct{}
	cached      *scan
	cachedUntil time.Time
}

func New(cfg Config) (*Gate, error) {
	ref := pinnedImage.FindStringSubmatch(cfg.Image)
	switch {
	case ref == nil:
		return nil, errors.New("image admission needs an image pinned as repository@sha256:<64 hex digits>")
	case cfg.CLI == "":
		return nil, errors.New("image admission needs the path of the attestation CLI")
	case cfg.ExemptionsPath == "":
		return nil, errors.New("image admission needs the path of the vulnerability exemption file")
	}
	if cfg.Now == nil {
		cfg.Now = func() time.Time { return time.Now().UTC() }
	}
	if cfg.Timeout <= 0 {
		cfg.Timeout = verificationBudget
	}
	return &Gate{cfg: cfg, repository: ref[1], digest: ref[2], turn: make(chan struct{}, 1)}, nil
}

func (g *Gate) Admit(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, g.cfg.Timeout)
	defer cancel()
	select {
	case g.turn <- struct{}{}:
		defer func() { <-g.turn }()
	case <-ctx.Done():
		return fmt.Errorf("waiting to verify the runtime image: %w", ctx.Err())
	}

	verified := g.cached
	if verified == nil || !g.cfg.Now().Before(g.cachedUntil) {
		fresh, err := g.verify(ctx)
		if err != nil {
			return err
		}
		verified = fresh
	}
	exemptions, err := loadExemptions(g.cfg.ExemptionsPath)
	if err != nil {
		return err
	}
	now := g.cfg.Now()
	if err := judge(verified, exemptions, now); err != nil {
		return err
	}
	if verified != g.cached {
		g.cached = verified
		g.cachedUntil = earlier(now.Add(cacheLifetime), verified.expiresAt())
	}
	return nil
}

func earlier(a, b time.Time) time.Time {
	if b.Before(a) {
		return b
	}
	return a
}
