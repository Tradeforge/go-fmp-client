package market

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"go.tradeforge.dev/fmp/model"
)

func TestGetAllExchangesTradingHours(t *testing.T) {
	client := newTestHTTPClient(t)
	ctx := context.Background()

	res, err := client.GetAllExchangesTradingHours(ctx)
	require.NoError(t, err)
	require.NotEmpty(t, res)

	for _, eth := range res {
		assert.NotEmpty(t, eth.Exchange, "Exchange name should not be empty")
		assert.NotEmpty(t, eth.OpeningHour, "OpeningHour should not be empty")
		assert.NotEmpty(t, eth.ClosingHour, "ClosingHour should not be empty")
		assert.NotEmpty(t, eth.TimeZone, "TimeZone should not be empty")
	}
}

func TestGetExchangeHolidays(t *testing.T) {
	client := newTestHTTPClient(t)
	ctx := context.Background()

	res, err := client.GetExchangeHolidays(ctx, model.GetExchangeHolidaysParams{
		Exchange: "NYSE",
		Year:     2025,
	})
	require.NoError(t, err)
	require.NotEmpty(t, res)

	for _, h := range res {
		assert.NotEmpty(t, h.Date, "Holiday date should not be empty")
		assert.NotEmpty(t, h.Name, "Holiday name should not be empty")
	}
}

func TestGetExchangeHolidaysLocal(t *testing.T) {
	tests := []struct {
		name    string
		entries string
		want    model.GetExchangeHolidaysResponse
		wantErr string
	}{
		{
			name: "numeric year",
			entries: `[
				{"year":2025,"2025-12-25":"Christmas"},
				{"year":2026,"2026-01-01":"New Year's Day","2026-12-25":"Christmas"}
			]`,
			want: model.GetExchangeHolidaysResponse{
				{Date: "2026-01-01", Name: "New Year's Day"},
				{Date: "2026-12-25", Name: "Christmas"},
			},
		},
		{name: "nonmatching year", entries: `[{"year":2025,"2025-12-25":"Christmas"}]`},
		{name: "no holidays", entries: `[{"year":2026}]`},
		{name: "empty list", entries: `[]`},
		{name: "empty entry", entries: `[{}]`, wantErr: "year"},
		{name: "null entry", entries: `[null]`, wantErr: "year"},
		{name: "missing year", entries: `[{"2026-01-01":"New Year's Day"}]`, wantErr: "year"},
		{name: "null year", entries: `[{"year":null}]`, wantErr: "year"},
		{name: "string year", entries: `[{"year":"2026"}]`, wantErr: "year"},
		{name: "fractional year", entries: `[{"year":2026.5}]`, wantErr: "year"},
		{name: "zero year", entries: `[{"year":0}]`, wantErr: "year"},
		{name: "negative year", entries: `[{"year":-1}]`, wantErr: "year"},
		{name: "overflowing year", entries: `[{"year":9223372036854775808}]`, wantErr: "year"},
		{
			name:    "impossible date",
			entries: `[{"year":2026,"2026-01-01":"New Year's Day"},{"year":2026,"2026-02-30":"Holiday"}]`,
			wantErr: "holiday date",
		},
		{
			name:    "malformed date",
			entries: `[{"year":2026,"2026-01-01":"New Year's Day"},{"year":2026,"2026-2-03":"Holiday"}]`,
			wantErr: "holiday date",
		},
		{name: "null name", entries: `[{"year":2026,"2026-01-01":null}]`, wantErr: "holiday name"},
		{name: "numeric name", entries: `[{"year":2026,"2026-01-01":42}]`, wantErr: "holiday name"},
		{name: "blank name", entries: `[{"year":2026,"2026-01-01":" "}]`, wantErr: "holiday name"},
		{
			name:    "discard partially decoded response",
			entries: `[{"year":2026,"2026-01-01":"New Year's Day"},{"year":2026,"2026-12-25":null}]`,
			wantErr: "holiday name",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, GetExchangeHolidaysPath, r.URL.Path)
				assert.Equal(t, "NYSE", r.URL.Query().Get("exchange"))
				w.Header().Set("Content-Type", "application/json")
				_, _ = w.Write([]byte(`{"stockMarketHolidays":` + tt.entries + `}`))
			}))
			t.Cleanup(server.Close)
			client := NewHTTPClient(HTTPClientConfig{APIKey: "test-key"}, nil)
			client.ClockClient.HTTP.SetBaseURL(server.URL).SetRetryCount(0)

			got, err := client.GetExchangeHolidays(context.Background(), model.GetExchangeHolidaysParams{
				Exchange: "NYSE", Year: 2026,
			})
			if tt.wantErr != "" {
				require.ErrorContains(t, err, tt.wantErr)
				assert.Nil(t, got)
				return
			}
			require.NoError(t, err)
			assert.ElementsMatch(t, tt.want, got)
			for _, holiday := range got {
				assert.Equal(t, string(holiday.Date), holiday.Date.Time().Format(time.DateOnly))
				assert.Equal(t, string(holiday.Date), holiday.Date.String())
			}
		})
	}
}

func TestGetExchangeHolidaysCanceledRequest(t *testing.T) {
	client := NewHTTPClient(HTTPClientConfig{APIKey: "test-key"}, nil)
	client.ClockClient.HTTP.SetBaseURL("http://127.0.0.1").SetRetryCount(0)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	got, err := client.GetExchangeHolidays(ctx, model.GetExchangeHolidaysParams{Exchange: "NYSE", Year: 2026})
	require.ErrorIs(t, err, context.Canceled)
	assert.Nil(t, got)
}
