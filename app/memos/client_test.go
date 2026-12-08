package memos

import (
	"context"
	"os"
	"testing"
	"time"
)

func TestNormalizeServer(t *testing.T) {
	for in, want := range map[string]string{
		"10.0.0.2:5230/":             "http://10.0.0.2:5230",
		" https://memos.example.com": "https://memos.example.com",
		"http://localhost:5230//":    "http://localhost:5230",
	} {
		if got := NormalizeServer(in); got != want {
			t.Errorf("NormalizeServer(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestQuote(t *testing.T) {
	if got := Quote(`a "b" \c`); got != `"a \"b\" \\c"` {
		t.Fatal(got)
	}
}

func TestFileURL(t *testing.T) {
	c := New("http://h", "")
	a := Attachment{Name: "attachments/x", Filename: "a b.png"}
	if got := c.FileURL(a, true); got != "http://h/file/attachments/x/a%20b.png?thumbnail=true" {
		t.Fatal(got)
	}
}

// liveClient returns a client of MEMOS_TEST_SERVER with MEMOS_TEST_TOKEN,
// or skips the test.
func liveClient(t *testing.T) *Client {
	server, token := os.Getenv("MEMOS_TEST_SERVER"), os.Getenv("MEMOS_TEST_TOKEN")
	if server == "" || token == "" {
		t.Skip("set MEMOS_TEST_SERVER and MEMOS_TEST_TOKEN to test against a server")
	}
	return New(server, token)
}

func TestLiveRead(t *testing.T) {
	c := liveClient(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	me, err := c.Me(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if me.Name == "" {
		t.Fatal("no user")
	}
	page, err := c.ListMemos(ctx, ListOptions{PageSize: 5, Filter: "creator == " + Quote(me.Name)})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Memos) == 0 {
		t.Fatal("no memos")
	}
	for _, m := range page.Memos {
		if m.Name == "" || m.CreateTime.IsZero() {
			t.Fatalf("memo not decoded: %+v", m)
		}
	}
	if _, err := c.Stats(ctx, me.Name); err != nil {
		t.Fatal(err)
	}
	bad := New(c.Server, "nope")
	if _, err := bad.Me(ctx); !IsUnauthenticated(err) {
		t.Fatalf("a bad token: %v", err)
	}
}

// TestLiveRoundTrip creates a private memo, edits, comments, reacts and
// deletes it again.
func TestLiveRoundTrip(t *testing.T) {
	c := liveClient(t)
	if os.Getenv("MEMOS_TEST_WRITE") == "" {
		t.Skip("set MEMOS_TEST_WRITE=1 to create and delete a memo on the server")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	m, err := c.CreateMemo(ctx, Memo{Content: "mygo client test #mygo-test", Visibility: Private})
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := c.DeleteMemo(context.Background(), m.Name); err != nil {
			t.Error(err)
		}
	}()
	if len(m.Tags) != 1 || m.Tags[0] != "mygo-test" {
		t.Errorf("tags %v", m.Tags)
	}
	m.Content += "\n\nedited"
	m.Pinned = true
	u, err := c.UpdateMemo(ctx, m, "content", "pinned")
	if err != nil {
		t.Fatal(err)
	}
	if !u.Pinned || u.Content != m.Content {
		t.Fatalf("not updated: %+v", u)
	}
	att, err := c.Upload(ctx, "hello.txt", "text/plain", []byte("hello"))
	if err != nil {
		t.Fatal(err)
	}
	if err := c.SetAttachments(ctx, m.Name, []Attachment{att}); err != nil {
		t.Fatal(err)
	}
	if _, err := c.Comment(ctx, m.Name, "a comment"); err != nil {
		t.Fatal(err)
	}
	comments, err := c.Comments(ctx, m.Name)
	if err != nil || len(comments) != 1 {
		t.Fatalf("comments %v %v", comments, err)
	}
	r, err := c.React(ctx, m.Name, "👍")
	if err != nil {
		t.Fatal(err)
	}
	got, err := c.GetMemo(ctx, m.Name)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Attachments) != 1 || len(got.Reactions) != 1 || got.CommentCount() != 1 {
		t.Fatalf("memo %+v", got)
	}
	if err := c.Unreact(ctx, r.Name); err != nil {
		t.Fatal(err)
	}
	for _, cm := range comments {
		c.DeleteMemo(ctx, cm.Name)
	}
	m.State = Archived
	if a, err := c.UpdateMemo(ctx, m, "state"); err != nil || a.State != Archived {
		t.Fatalf("archive %v %v", a.State, err)
	}
}
