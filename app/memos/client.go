// Package memos is a client of the Memos server's JSON REST API (Memos
// 26.x, the `memos.api` package served under /api). It holds no UI and no
// state but the server's address and the session's token, so the app's
// views and its tests share it.
package memos

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Client talks to one server with one access token.
type Client struct {
	// Server is the server's root, as "https://memos.example.com", with no
	// trailing slash.
	Server string
	// Token is a personal access token or the access token a password
	// sign-in returned. Empty for requests made before signing in.
	Token string
	// HTTP makes the requests; nil is a client with a 30 second timeout.
	HTTP *http.Client
}

// New returns a client of server, normalizing its address: a missing
// scheme is http, and trailing slashes go.
func New(server, token string) *Client {
	return &Client{Server: NormalizeServer(server), Token: token}
}

// NormalizeServer turns what a user typed into a server's root URL.
func NormalizeServer(server string) string {
	server = strings.TrimSpace(server)
	if server != "" && !strings.Contains(server, "://") {
		server = "http://" + server
	}
	return strings.TrimRight(server, "/")
}

var defaultHTTP = &http.Client{Timeout: 30 * time.Second}

func (c *Client) http() *http.Client {
	if c.HTTP != nil {
		return c.HTTP
	}
	return defaultHTTP
}

// Error is a request the server refused.
type Error struct {
	Status  int    // the HTTP status
	Code    any    // the RPC code, a number or a name
	Message string // the server's message
}

func (e *Error) Error() string {
	if e.Message != "" {
		return e.Message
	}
	return fmt.Sprintf("server answered %d", e.Status)
}

// IsUnauthenticated reports whether err says the token is missing, expired
// or revoked.
func IsUnauthenticated(err error) bool {
	var e *Error
	return errors.As(err, &e) && (e.Status == http.StatusUnauthorized || e.Code == "unauthenticated" || e.Code == float64(16))
}

// IsNotFound reports whether err says the resource does not exist.
func IsNotFound(err error) bool {
	var e *Error
	return errors.As(err, &e) && e.Status == http.StatusNotFound
}

// do sends a request to path (under /api) with body as JSON, and decodes
// the answer into out when it is not nil.
func (c *Client) do(ctx context.Context, method, path string, query url.Values, body, out any) error {
	u := c.Server + "/api/" + strings.TrimPrefix(path, "/")
	if len(query) > 0 {
		u += "?" + query.Encode()
	}
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, u, rd)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("Accept", "application/json")
	if c.Token != "" {
		req.Header.Set("Authorization", "Bearer "+c.Token)
	}
	res, err := c.http().Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 64<<20))
	if err != nil {
		return err
	}
	if res.StatusCode >= 300 {
		e := &Error{Status: res.StatusCode}
		var msg struct {
			Code    any    `json:"code"`
			Message string `json:"message"`
		}
		if json.Unmarshal(data, &msg) == nil {
			e.Code, e.Message = msg.Code, msg.Message
		} else {
			e.Message = strings.TrimSpace(string(data))
		}
		return e
	}
	if out == nil || len(data) == 0 {
		return nil
	}
	return json.Unmarshal(data, out)
}

// FileURL is where an attachment's bytes are, the thumbnail of an image
// when thumbnail is set.
func (c *Client) FileURL(a Attachment, thumbnail bool) string {
	if a.ExternalLink != "" {
		return a.ExternalLink
	}
	u := c.Server + "/file/" + a.Name
	if a.Filename != "" {
		u += "/" + url.PathEscape(a.Filename)
	}
	if thumbnail {
		u += "?thumbnail=true"
	}
	return u
}

// AuthTransport adds the client's token to requests to its server alone,
// for the images that ui/netimage downloads.
type AuthTransport struct {
	Base   http.RoundTripper
	Client func() *Client
}

func (t *AuthTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	base := t.Base
	if base == nil {
		base = http.DefaultTransport
	}
	if c := t.Client(); c != nil && c.Token != "" && strings.HasPrefix(req.URL.String(), c.Server+"/") {
		req = req.Clone(req.Context())
		req.Header.Set("Authorization", "Bearer "+c.Token)
	}
	return base.RoundTrip(req)
}
