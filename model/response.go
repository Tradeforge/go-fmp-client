package model

import "fmt"

type BaseResponse struct {
	PaginationHooks

	Status string `json:"status,omitempty"`

	RequestID string `json:"request_id,omitempty"`

	Count int `json:"count,omitempty"`

	Message string `json:"message,omitempty"`
}

type PaginationHooks struct {
	NextURL string `json:"next_url,omitempty"`
}

func (p PaginationHooks) NextPage() string {
	return p.NextURL
}

type ResponseError struct {
	BaseResponse

	ErrorMessage string `json:"error,omitempty"`

	StatusCode         int
	OriginalStatusCode int
}

func (e *ResponseError) Error() string {
	return fmt.Sprintf("bad status code: %d", e.StatusCode)
}
