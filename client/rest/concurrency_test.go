package rest

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestConcurrentRequestsShareTheClientWithoutRacing(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"ok":true}`)
	}))
	t.Cleanup(srv.Close)

	c := New("TESTKEY_DO_NOT_LOG_concurrency", slog.New(slog.NewTextHandler(io.Discard, nil)))
	c.HTTP.SetBaseURL(srv.URL)

	const goroutines = 8
	var wg sync.WaitGroup
	errs := make([]error, goroutines)

	for i := range goroutines {
		wg.Add(1)
		go func() {
			defer wg.Done()
			var out map[string]any
			_, err := c.CallURL(context.Background(), http.MethodGet, "/stable/anything", &out)
			errs[i] = err
		}()
	}
	wg.Wait()

	for i, err := range errs {
		require.NoErrorf(t, err, "goroutine %d", i)
	}
}

func TestClientTimeoutIsSetOnceAtConstruction(t *testing.T) {
	t.Parallel()

	c := New("TESTKEY_DO_NOT_LOG_timeout", slog.New(slog.NewTextHandler(io.Discard, nil)))

	require.Equal(t, DefaultClientTimeout, c.HTTP.GetClient().Timeout)
}
