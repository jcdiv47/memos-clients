package memos

import (
	"context"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Visibilities and states, as the server names them.
const (
	Private   = "PRIVATE"
	Protected = "PROTECTED"
	Public    = "PUBLIC"

	Normal   = "NORMAL"
	Archived = "ARCHIVED"
)

// User is an account of the server.
type User struct {
	Name        string    `json:"name"` // users/{username}
	Username    string    `json:"username"`
	DisplayName string    `json:"displayName"`
	Email       string    `json:"email"`
	AvatarURL   string    `json:"avatarUrl"`
	Description string    `json:"description"`
	Role        string    `json:"role"`
	CreateTime  time.Time `json:"createTime"`
}

// Title is the name to show for the user.
func (u User) Title() string {
	if u.DisplayName != "" {
		return u.DisplayName
	}
	return u.Username
}

// Attachment is a file of a memo.
type Attachment struct {
	Name         string    `json:"name,omitempty"` // attachments/{id}
	Creator      string    `json:"creator,omitempty"`
	Filename     string    `json:"filename"`
	Type         string    `json:"type"`
	Content      []byte    `json:"content,omitempty"` // only to upload
	ExternalLink string    `json:"externalLink,omitempty"`
	Memo         string    `json:"memo,omitempty"`
	Size         Int64     `json:"size,omitempty"`
	CreateTime   time.Time `json:"createTime,omitzero"`
}

// IsImage reports whether the attachment is a picture.
func (a Attachment) IsImage() bool { return strings.HasPrefix(a.Type, "image/") }

// Int64 is an int64 that protobuf's JSON writes as a string.
type Int64 int64

func (n *Int64) UnmarshalJSON(b []byte) error {
	s := strings.Trim(string(b), `"`)
	if s == "" || s == "null" {
		*n = 0
		return nil
	}
	v, err := strconv.ParseInt(s, 10, 64)
	*n = Int64(v)
	return err
}

// MemoRef names a memo another relates to.
type MemoRef struct {
	Name    string `json:"name"`
	Snippet string `json:"snippet,omitempty"`
}

// Relation links two memos: a reference or a comment.
type Relation struct {
	Memo        MemoRef `json:"memo"`
	RelatedMemo MemoRef `json:"relatedMemo"`
	Type        string  `json:"type"` // REFERENCE or COMMENT
}

// Reaction is an emoji a user left on a memo.
type Reaction struct {
	Name         string    `json:"name,omitempty"`
	Creator      string    `json:"creator,omitempty"`
	ReactionType string    `json:"reactionType"`
	CreateTime   time.Time `json:"createTime,omitzero"`
}

// Location is where a memo was written.
type Location struct {
	Placeholder string  `json:"placeholder,omitempty"`
	Latitude    float64 `json:"latitude,omitempty"`
	Longitude   float64 `json:"longitude,omitempty"`
}

// Property is what the server found in a memo's content.
type Property struct {
	Title              string `json:"title,omitempty"`
	HasLink            bool   `json:"hasLink,omitempty"`
	HasCode            bool   `json:"hasCode,omitempty"`
	HasTaskList        bool   `json:"hasTaskList,omitempty"`
	HasIncompleteTasks bool   `json:"hasIncompleteTasks,omitempty"`
}

// Memo is a note.
type Memo struct {
	Name        string       `json:"name,omitempty"` // memos/{id}
	Creator     string       `json:"creator,omitempty"`
	Space       string       `json:"space,omitempty"`
	Content     string       `json:"content"`
	Location    *Location    `json:"location,omitempty"`
	Visibility  string       `json:"visibility,omitempty"`
	State       string       `json:"state,omitempty"`
	Pinned      bool         `json:"pinned"`
	Attachments []Attachment `json:"attachments"`
	Relations   []Relation   `json:"relations"`
	Reactions   []Reaction   `json:"reactions,omitempty"`
	Parent      string       `json:"parent,omitempty"`
	Tags        []string     `json:"tags,omitempty"`
	Property    Property     `json:"property,omitzero"`
	Snippet     string       `json:"snippet,omitempty"`
	CreateTime  time.Time    `json:"createTime,omitzero"`
	UpdateTime  time.Time    `json:"updateTime,omitzero"`
}

// ID is the last segment of the memo's name.
func (m Memo) ID() string { return LastSegment(m.Name) }

// LastSegment returns what follows a resource name's last slash.
func LastSegment(name string) string {
	if i := strings.LastIndexByte(name, '/'); i >= 0 {
		return name[i+1:]
	}
	return name
}

// CommentCount counts the comments the memo's relations list.
func (m Memo) CommentCount() int {
	n := 0
	for _, r := range m.Relations {
		if r.Type == "COMMENT" && r.RelatedMemo.Name == m.Name {
			n++
		}
	}
	return n
}

// Me returns the user the token signs in.
func (c *Client) Me(ctx context.Context) (User, error) {
	var out struct {
		User User `json:"user"`
	}
	err := c.do(ctx, "GET", "auth/me", nil, nil, &out)
	return out.User, err
}

// SignIn signs in with a password and returns the user and the access
// token, which the client keeps.
func (c *Client) SignIn(ctx context.Context, username, password string) (User, error) {
	body := map[string]any{"passwordCredentials": map[string]string{"username": username, "password": password}}
	var out struct {
		User        User   `json:"user"`
		AccessToken string `json:"accessToken"`
	}
	if err := c.do(ctx, "POST", "auth/signin", nil, body, &out); err != nil {
		return User{}, err
	}
	c.Token = out.AccessToken
	return out.User, nil
}

// InstanceProfile is what the server says of itself.
type InstanceProfile struct {
	Version string `json:"version"`
	Mode    string `json:"mode"`
	Owner   string `json:"owner"`
}

// Profile returns the server's profile, which needs no sign-in.
func (c *Client) Profile(ctx context.Context) (InstanceProfile, error) {
	var out InstanceProfile
	err := c.do(ctx, "GET", "instance/profile", nil, nil, &out)
	return out, err
}

// ListOptions choose the memos ListMemos returns.
type ListOptions struct {
	PageSize  int
	PageToken string
	// Filter is a CEL expression, as `creator == "users/ada" && tag in ["work"]`.
	Filter  string
	State   string // Normal (the default) or Archived
	OrderBy string // as "pinned desc, display_time desc"
}

// Page is a page of memos and the token of the next.
type Page struct {
	Memos         []Memo `json:"memos"`
	NextPageToken string `json:"nextPageToken"`
}

// ListMemos returns a page of memos.
func (c *Client) ListMemos(ctx context.Context, o ListOptions) (Page, error) {
	q := url.Values{}
	if o.PageSize > 0 {
		q.Set("pageSize", strconv.Itoa(o.PageSize))
	}
	if o.PageToken != "" {
		q.Set("pageToken", o.PageToken)
	}
	if o.Filter != "" {
		q.Set("filter", o.Filter)
	}
	if o.State != "" {
		q.Set("state", o.State)
	}
	if o.OrderBy != "" {
		q.Set("orderBy", o.OrderBy)
	}
	var out Page
	err := c.do(ctx, "GET", "memos", q, nil, &out)
	return out, err
}

// GetMemo returns a memo by name (memos/{id}).
func (c *Client) GetMemo(ctx context.Context, name string) (Memo, error) {
	var out Memo
	err := c.do(ctx, "GET", name, nil, nil, &out)
	return out, err
}

// CreateMemo creates a memo of m's content, visibility, attachments and
// relations.
func (c *Client) CreateMemo(ctx context.Context, m Memo) (Memo, error) {
	if m.Visibility == "" {
		m.Visibility = Private
	}
	if m.State == "" {
		m.State = Normal
	}
	var out Memo
	err := c.do(ctx, "POST", "memos", nil, m, &out)
	return out, err
}

// UpdateMemo writes the fields of m that mask names (as "content",
// "pinned", "state", "visibility", "attachments") and returns the memo.
func (c *Client) UpdateMemo(ctx context.Context, m Memo, mask ...string) (Memo, error) {
	q := url.Values{"updateMask": {strings.Join(mask, ",")}}
	var out Memo
	err := c.do(ctx, "PATCH", m.Name, q, m, &out)
	return out, err
}

// DeleteMemo deletes a memo.
func (c *Client) DeleteMemo(ctx context.Context, name string) error {
	return c.do(ctx, "DELETE", name, nil, nil, nil)
}

// Comments returns a memo's comments, oldest first.
func (c *Client) Comments(ctx context.Context, name string) ([]Memo, error) {
	var out struct {
		Comments []Memo `json:"comments"`
	}
	err := c.do(ctx, "GET", name+"/comments", url.Values{"pageSize": {"200"}}, nil, &out)
	// The server lists them newest first; a conversation reads oldest first.
	slices.SortStableFunc(out.Comments, func(a, b Memo) int { return a.CreateTime.Compare(b.CreateTime) })
	return out.Comments, err
}

// Comment adds a comment to a memo.
func (c *Client) Comment(ctx context.Context, name, content string) (Memo, error) {
	var out Memo
	err := c.do(ctx, "POST", name+"/comments", nil, Memo{Content: content, Visibility: Private, State: Normal}, &out)
	return out, err
}

// React leaves an emoji on a memo.
func (c *Client) React(ctx context.Context, name, emoji string) (Reaction, error) {
	var out Reaction
	body := map[string]any{"name": name, "reaction": Reaction{ReactionType: emoji}}
	err := c.do(ctx, "POST", name+"/reactions", nil, body, &out)
	return out, err
}

// Unreact removes a reaction (memos/{id}/reactions/{id}).
func (c *Client) Unreact(ctx context.Context, reaction string) error {
	return c.do(ctx, "DELETE", reaction, nil, nil, nil)
}

// Stats are the counts of a user's memos.
type Stats struct {
	TotalMemoCount int            `json:"totalMemoCount"`
	TagCounts      map[string]int `json:"tagCounts"`
	PinnedMemos    []string       `json:"pinnedMemos"`
	MemoTypeStats  struct {
		LinkCount int `json:"linkCount"`
		CodeCount int `json:"codeCount"`
		TodoCount int `json:"todoCount"`
		UndoCount int `json:"undoCount"`
	} `json:"memoTypeStats"`
	MemoCreatedTimestamps []time.Time `json:"memoCreatedTimestamps"`
}

// Stats returns the counts of user's memos (users/{username}).
func (c *Client) Stats(ctx context.Context, user string) (Stats, error) {
	var out Stats
	err := c.do(ctx, "GET", user+":getStats", nil, nil, &out)
	return out, err
}

// Upload creates an attachment of data, not yet part of a memo.
func (c *Client) Upload(ctx context.Context, filename, mime string, data []byte) (Attachment, error) {
	var out Attachment
	err := c.do(ctx, "POST", "attachments", nil, Attachment{Filename: filename, Type: mime, Content: data}, &out)
	return out, err
}

// SetAttachments makes a memo's attachments exactly these.
func (c *Client) SetAttachments(ctx context.Context, name string, atts []Attachment) error {
	refs := make([]Attachment, len(atts))
	for i, a := range atts {
		refs[i] = Attachment{Name: a.Name, Filename: a.Filename, Type: a.Type}
	}
	return c.do(ctx, "PATCH", name+"/attachments", nil, map[string]any{"name": name, "attachments": refs}, nil)
}

// Quote writes s as a CEL string literal.
func Quote(s string) string {
	var b strings.Builder
	b.WriteByte('"')
	for _, r := range s {
		switch r {
		case '"', '\\':
			b.WriteByte('\\')
			b.WriteRune(r)
		case '\n':
			b.WriteString(`\n`)
		default:
			b.WriteRune(r)
		}
	}
	b.WriteByte('"')
	return b.String()
}
