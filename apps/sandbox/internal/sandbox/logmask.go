package sandbox

import (
	"io"
	"sync"
)

const releasedRunsStillMasked = 32

type LogSecrets struct {
	mu       sync.Mutex
	live     map[string][]string
	released [][]string
}

func (s *LogSecrets) Writer(out io.Writer) io.Writer {
	return maskedLog{secrets: s, out: out}
}

func (s *LogSecrets) hold(id string, secrets []string) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.live == nil {
		s.live = map[string][]string{}
	}
	s.live[id] = secrets
}

func (s *LogSecrets) release(id string) {
	if s == nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	secrets, held := s.live[id]
	if !held {
		return
	}
	delete(s.live, id)
	s.released = append(s.released, secrets)
	s.released = s.released[max(0, len(s.released)-releasedRunsStillMasked):]
}

func (s *LogSecrets) scrub(line string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, secrets := range s.live {
		line = mask(line, secrets)
	}
	for _, secrets := range s.released {
		line = mask(line, secrets)
	}
	return line
}

type maskedLog struct {
	secrets *LogSecrets
	out     io.Writer
}

func (w maskedLog) Write(line []byte) (int, error) {
	if _, err := io.WriteString(w.out, w.secrets.scrub(string(line))); err != nil {
		return 0, err
	}
	return len(line), nil
}
