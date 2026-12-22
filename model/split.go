package model

import (
	"github.com/shopspring/decimal"

	"go.tradeforge.dev/fmp/pkg/types"
)

type GetSplitsCalendarParams struct {
	Since *types.Date `query:"from"`
	Until *types.Date `query:"to"`
}

type GetSplitsCalendarResponse struct {
	Symbol      string          `json:"symbol"`
	Date        types.Date      `json:"date"`
	Numerator   decimal.Decimal `json:"numerator"`
	Denominator decimal.Decimal `json:"denominator"`
	SplitType   string          `json:"splitType"`
}
