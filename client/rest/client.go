package rest

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"time"

	"github.com/go-resty/resty/v2"

	"go.tradeforge.dev/fmp/encoder"
	"go.tradeforge.dev/fmp/model"
)

const (
	apiURL        = "https://financialmodelingprep.com"
	clientVersion = "v0.0.0"

	DefaultRetryCount    = 3
	DefaultClientTimeout = 300 * time.Second
)

func New(
	apiKey string,
	logger *slog.Logger,
) *Client {
	if logger == nil {
		logger = slog.Default()
	}
	red := redactor{apiKey: apiKey}

	c := resty.New()

	c.SetBaseURL(apiURL)
	c.SetRetryCount(DefaultRetryCount)
	c.SetTimeout(DefaultClientTimeout)
	c.SetHeader("User-Agent", fmt.Sprintf("Tradeforge client/%v", clientVersion))
	c.SetHeader("Accept", "application/json")
	c.SetQueryParam(apiKeyQueryParam, apiKey)
	c.SetLogger(&restyLogger{logger: logger, redactor: red})

	return &Client{
		HTTP:     c,
		encoder:  encoder.New(),
		logger:   logger,
		redactor: red,
	}
}

type Client struct {
	HTTP     *resty.Client
	encoder  *encoder.Encoder
	logger   *slog.Logger
	redactor redactor
}

func (c *Client) Call(ctx context.Context, method, path string, params, response any, opts ...model.RequestOption) (*resty.Response, error) {
	uri, err := c.encoder.EncodeParams(path, params)
	if err != nil {
		return nil, fmt.Errorf("encoding params: %w", err)
	}
	return c.CallURL(ctx, method, uri, response, opts...)
}

func (c *Client) CallURL(ctx context.Context, method, uri string, response any, opts ...model.RequestOption) (*resty.Response, error) {
	options := mergeOptions(opts...)

	scheduled := method == http.MethodGet && model.IsScheduledRetryContext(ctx)
	execute := func(attemptCtx context.Context) (*resty.Response, error) {
		req, err := c.newRequest(attemptCtx, options, response, scheduled)
		if err != nil {
			return nil, err
		}
		return req.Execute(method, uri)
	}
	var res *resty.Response
	var err error
	if scheduled {
		res, err = c.executeScheduled(ctx, execute, options.IgnoredErrorStatusCodes)
	} else {
		res, err = execute(ctx)
	}
	if err != nil {
		return nil, fmt.Errorf("failed to execute request: %w", c.redactor.sanitizeError(err))
	}
	if res.IsError() {
		if slices.Contains(options.IgnoredErrorStatusCodes, res.StatusCode()) {
			return res, nil
		}
		responseError := c.parseResponseError(res)
		if scheduled && isGatewayStatus(res.StatusCode()) {
			c.logger.WarnContext(ctx, "fmp gateway failure", slog.Int("status", res.StatusCode()))
			return res, fmt.Errorf("service responded with an unexpected error code: %w", responseError)
		}
		if responseError != nil {
			c.logger.Error(
				"response error",
				slog.String("url", c.redactor.redact(uri)),
				slog.Int("status", responseError.StatusCode),
				slog.String("error message", responseError.ErrorMessage),
			)
		} else {
			c.logger.Error(
				"response error",
				slog.String("url", c.redactor.redact(uri)),
				slog.Int("status", res.StatusCode()),
				slog.String("error message", res.Status()),
				slog.String("response", c.redactor.redact(string(res.Body()))),
			)
		}
		return res, fmt.Errorf("service responded with an unexpected error code: %w", responseError)
	}

	if options.Trace {
		c.logger.Debug(
			"request",
			slog.String("url", c.redactor.redact(uri)),
			slog.Any("request headers", c.redactor.redactHeaders(res.Request.Header)),
			slog.Any("response headers", c.redactor.redactHeaders(res.Header())),
		)
	}
	return res, nil
}

func (c *Client) newRequest(ctx context.Context, options *model.RequestOptions, response any, scheduled bool) (*resty.Request, error) {
	req := c.HTTP.R().SetContext(ctx)
	req.SetLogger(&requestLogger{restyLogger: &restyLogger{logger: c.logger, redactor: c.redactor}})
	if scheduled {
		req.AddRetryCondition(func(*resty.Response, error) bool { return false })
		req.SetLogger(&scheduledAttemptLogger{
			restyLogger: &restyLogger{logger: c.logger, redactor: c.redactor},
			ctx:         ctx,
		})
	}
	if options.Body != nil {
		b, err := json.Marshal(options.Body)
		if err != nil {
			return nil, fmt.Errorf("failed to marshal body: %w", err)
		}
		req.SetBody(b)
	}
	req.SetQueryParamsFromValues(options.QueryParams)
	req.SetHeaderMultiValues(options.Headers)
	req.SetResult(response).SetError(&model.ResponseError{})
	req.SetHeader("Content-Type", options.ContentType)
	return req, nil
}

func (c *Client) parseResponseError(res *resty.Response) *model.ResponseError {
	if res == nil {
		return nil
	}
	responseError := res.Error().(*model.ResponseError)
	responseError.StatusCode = res.StatusCode()
	responseError.ErrorMessage = c.redactor.redact(res.String())

	return responseError
}

func mergeOptions(opts ...model.RequestOption) *model.RequestOptions {
	options := &model.RequestOptions{
		ContentType: "application/json",
	}
	for _, o := range opts {
		o(options)
	}

	return options
}
