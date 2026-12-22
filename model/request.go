package model

import (
	"context"
	"net/http"
	"net/url"
)

type scheduledRetryContextKey struct{}

func WithScheduledRetries(ctx context.Context) context.Context {
	return context.WithValue(ctx, scheduledRetryContextKey{}, true)
}

func IsScheduledRetryContext(ctx context.Context) bool {
	enabled, _ := ctx.Value(scheduledRetryContextKey{}).(bool)
	return enabled
}

type RequestOptions struct {
	Body any

	Headers http.Header

	QueryParams url.Values

	ContentType string

	IgnoredErrorStatusCodes []int

	Trace bool
}

type RequestOption func(o *RequestOptions)

func Body(body any) RequestOption {
	return func(o *RequestOptions) {
		o.Body = body
	}
}

func Header(key, value string) RequestOption {
	return func(o *RequestOptions) {
		if o.Headers == nil {
			o.Headers = make(http.Header)
		}

		o.Headers.Add(key, value)
	}
}

func QueryParam(key, value string) RequestOption {
	return func(o *RequestOptions) {
		if o.QueryParams == nil {
			o.QueryParams = make(url.Values)
		}

		o.QueryParams.Add(key, value)
	}
}

func WithContentType(contentType string) RequestOption {
	return func(o *RequestOptions) {
		o.ContentType = contentType
	}
}

func WithIgnoredErrorStatusCodes(codes ...int) RequestOption {
	return func(o *RequestOptions) {
		o.IgnoredErrorStatusCodes = codes
	}
}

func WithTrace(trace bool) RequestOption {
	return func(o *RequestOptions) {
		o.Trace = trace
	}
}
