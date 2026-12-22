package rest

import (
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strings"

	"github.com/go-resty/resty/v2"
)

const redactedValue = "REDACTED"

const (
	apiKeyQueryParam  = "apikey"
	apiKeyHeader      = "apikey"
	authorizationName = "authorization"
)

var apiKeyQueryPattern = regexp.MustCompile(`(?i)(` + apiKeyQueryParam + `=)[^&"'\s]*`)

type redactor struct {
	apiKey string
}

func (r redactor) redact(s string) string {
	if r.apiKey != "" {
		s = strings.ReplaceAll(s, r.apiKey, redactedValue)
		if escaped := url.QueryEscape(r.apiKey); escaped != r.apiKey {
			s = strings.ReplaceAll(s, escaped, redactedValue)
		}
	}
	return apiKeyQueryPattern.ReplaceAllString(s, "${1}"+redactedValue)
}

func (r redactor) redactHeaders(h http.Header) http.Header {
	redacted := make(http.Header, len(h))
	for name, values := range h {
		lowered := strings.ToLower(name)
		cleaned := make([]string, len(values))
		for i, v := range values {
			if lowered == authorizationName || lowered == apiKeyHeader {
				cleaned[i] = redactedValue
				continue
			}
			cleaned[i] = r.redact(v)
		}
		redacted[name] = cleaned
	}
	return redacted
}

func (r redactor) sanitizeError(err error) error {
	if err == nil {
		return nil
	}
	message := r.redact(err.Error())

	var urlErr *url.Error
	if errors.As(err, &urlErr) {
		err = &url.Error{
			Op:  urlErr.Op,
			URL: r.redact(urlErr.URL),
			Err: urlErr.Err,
		}
	}
	return &redactedError{message: message, err: err}
}

type redactedError struct {
	message string
	err     error
}

func (e *redactedError) Error() string {
	return e.message
}

func (e *redactedError) Unwrap() error {
	return e.err
}

var _ resty.Logger = (*restyLogger)(nil)

type restyLogger struct {
	logger   *slog.Logger
	redactor redactor
}

func (l *restyLogger) Errorf(format string, v ...any) {
	l.logger.Error(l.redactor.redact(fmt.Sprintf(format, v...)))
}

func (l *restyLogger) Warnf(format string, v ...any) {
	l.logger.Warn(l.redactor.redact(fmt.Sprintf(format, v...)))
}

func (l *restyLogger) Debugf(format string, v ...any) {
	l.logger.Debug(l.redactor.redact(fmt.Sprintf(format, v...)))
}

type requestLogger struct {
	*restyLogger
}

func (l *requestLogger) Errorf(format string, v ...any) {
	l.Warnf(format, v...)
}
