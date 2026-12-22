package model

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestExchangeTradingHours_UnmarshalJSON(t *testing.T) {
	open := []byte(`{"name":"NYSE","open":"9:30 AM","close":"4:00 PM","timezone":"America/New_York","isMarketOpen":true}`)
	closed := []byte(`{"name":"NYSE","open":"9:30 AM","close":"4:00 PM","timezone":"America/New_York","isMarketOpen":false}`)

	var hours ExchangeTradingHours
	require.NoError(t, json.Unmarshal(open, &hours))
	assert.True(t, hours.IsMarketOpen)

	require.NoError(t, json.Unmarshal(closed, &hours))
	assert.False(t, hours.IsMarketOpen)

	require.NoError(t, json.Unmarshal(open, &hours))
	assert.True(t, hours.IsMarketOpen)
}

func TestExchangeTradingHours_PreservesMarketStatus(t *testing.T) {
	hours := ExchangeTradingHours{IsMarketOpen: true}

	missing := []byte(`{"name":"NYSE","open":"9:30 AM","close":"4:00 PM","timezone":"America/New_York"}`)
	require.NoError(t, json.Unmarshal(missing, &hours))
	assert.True(t, hours.IsMarketOpen)

	null := []byte(`{"name":"NYSE","open":"9:30 AM","close":"4:00 PM","timezone":"America/New_York","isMarketOpen":null}`)
	require.NoError(t, json.Unmarshal(null, &hours))
	assert.True(t, hours.IsMarketOpen)

	invalid := []byte(`{"name":"NYSE","open":"9:30 AM","close":"invalid","timezone":"America/New_York","isMarketOpen":false}`)
	require.ErrorContains(t, json.Unmarshal(invalid, &hours), "parsing closing hours")
	assert.True(t, hours.IsMarketOpen)
}
