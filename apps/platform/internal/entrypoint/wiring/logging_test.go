package wiring

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"log/slog"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

var loggedSecret = "sk-" + strings.Repeat("A", 24)

type describesItself struct{ key string }

func (d describesItself) String() string { return "client " + d.key }

func oneLogRecord(t *testing.T, raw []byte) map[string]any {
	t.Helper()
	var record map[string]any
	if err := json.Unmarshal(raw, &record); err != nil {
		t.Fatalf("not one JSON record: %v: %q", err, raw)
	}
	return record
}

func TestTheLoggerMasksSecretsWhereverARecordCarriesThem(t *testing.T) {
	signed := &url.URL{Scheme: "https", Host: "store.example", Path: "/o", RawQuery: "X-Amz-Signature=deadbeef"}
	for _, tc := range []struct {
		name  string
		log   func(*slog.Logger)
		field string
		want  any
	}{
		{"message", func(l *slog.Logger) { l.Info("key " + loggedSecret) }, "msg", "key [REDACTED]"},
		{"string attribute", func(l *slog.Logger) { l.Info("m", "a", "key "+loggedSecret) }, "a", "key [REDACTED]"},
		{"wrapped error", func(l *slog.Logger) { l.Info("m", "error", fmt.Errorf("dial: %w", errors.New(loggedSecret))) },
			"error", "dial: [REDACTED]"},
		{"stringer", func(l *slog.Logger) { l.Info("m", "client", describesItself{loggedSecret}) }, "client", "client [REDACTED]"},
		{"signed url", func(l *slog.Logger) { l.Info("m", "url", signed) }, "url", "https://store.example/o[REDACTED]"},
		{"nil stringer", func(l *slog.Logger) { l.Info("m", "url", (*url.URL)(nil)) }, "url", "<nil>"},
		{"nested groups", func(l *slog.Logger) {
			l.Info("m", slog.Group("outer", slog.Group("inner", "a", loggedSecret)))
		}, "outer", map[string]any{"inner": map[string]any{"a": "[REDACTED]"}}},
		{"attribute bound with With", func(l *slog.Logger) { l.With("a", loggedSecret).Info("m") }, "a", "[REDACTED]"},
		{"list", func(l *slog.Logger) { l.Info("m", "a", []string{loggedSecret}) }, "a", []any{"[REDACTED]"}},
		{"a key that names a secret", func(l *slog.Logger) { l.Info("m", "password", "hunter2") }, "password", "[REDACTED]"},
		{"an ordinary value is untouched", func(l *slog.Logger) { l.Info("m", "job", "purge-audit") }, "job", "purge-audit"},
		{"a record that cannot be masked is withheld", func(l *slog.Logger) { l.Info("a\x00" + loggedSecret) },
			"msg", "log record withheld: it could not be masked"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var out bytes.Buffer

			tc.log(NewLogger(&out))

			if strings.Contains(out.String(), loggedSecret) {
				t.Errorf("the secret was written: %s", out.String())
			}
			if got := oneLogRecord(t, out.Bytes())[tc.field]; !reflect.DeepEqual(got, tc.want) {
				t.Errorf("%s = %#v, want %#v", tc.field, got, tc.want)
			}
		})
	}
}

func TestInstalledLoggingCarriesTheStandardLibraryLogToStderrMasked(t *testing.T) {
	stderr, err := os.Create(filepath.Join(t.TempDir(), "stderr"))
	if err != nil {
		t.Fatal(err)
	}
	logger, writer, flags, realStderr := slog.Default(), log.Writer(), log.Flags(), os.Stderr
	t.Cleanup(func() {
		slog.SetDefault(logger)
		log.SetOutput(writer)
		log.SetFlags(flags)
		os.Stderr = realStderr
		_ = stderr.Close()
	})
	os.Stderr = stderr

	InstallLogging()
	log.Print("from the standard library " + loggedSecret)

	raw, err := os.ReadFile(stderr.Name())
	if err != nil {
		t.Fatal(err)
	}
	record := oneLogRecord(t, raw)
	if record["level"] != "INFO" || record["msg"] != "from the standard library [REDACTED]" {
		t.Errorf("record = %v, want an INFO record with the key masked", record)
	}
}
