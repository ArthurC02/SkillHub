package wiring

import (
	"encoding"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"os"
	"strings"

	"github.com/ArthurC02/skillhub/apps/platform/internal/foundation/runtime/envx"
	trace "github.com/ArthurC02/skillhub/apps/platform/internal/trial/evidence"
)

func PostureFromEnv() envx.Posture {
	return envx.Posture{
		AppURL:              os.Getenv("APP_URL"),
		SecureCookies:       os.Getenv("COOKIE_INSECURE") != "1",
		DevLogin:            os.Getenv("DEV_LOGIN") == "1",
		DevCORSOrigin:       strings.TrimSpace(os.Getenv("DEV_CORS_ORIGIN")),
		ImportAllowInsecure: os.Getenv("IMPORT_ALLOW_INSECURE") == "1",
		ImportExtraHosts:    strings.TrimSpace(os.Getenv("IMPORT_EXTRA_HOSTS")),
	}
}

const withheldLogRecord = `{"level":"ERROR","msg":"log record withheld: it could not be masked"}`

func InstallLogging() {
	slog.SetDefault(NewLogger(os.Stderr))
}

func NewLogger(out io.Writer) *slog.Logger {
	return slog.New(slog.NewJSONHandler(maskedLog{out}, &slog.HandlerOptions{ReplaceAttr: spellStringers}))
}

func spellStringers(_ []string, a slog.Attr) slog.Attr {
	if a.Value.Kind() != slog.KindAny {
		return a
	}
	switch v := a.Value.Any().(type) {
	case error, json.Marshaler, encoding.TextMarshaler:
		return a
	case fmt.Stringer:
		return slog.String(a.Key, fmt.Sprint(v))
	}
	return a
}

type maskedLog struct{ out io.Writer }

func (m maskedLog) Write(record []byte) (int, error) {
	masked, err := (&trace.Masker{}).Mask(record)
	line := []byte(masked.Payload)
	if err != nil {
		line = []byte(withheldLogRecord)
	}
	if _, err := m.out.Write(append(line, '\n')); err != nil {
		return 0, err
	}
	return len(record), nil
}
