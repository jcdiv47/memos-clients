package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/egoist/mygo/ui"
	"github.com/jcdiv47/memos-ios/app/memos"
)

var testServerURL string

// fakeServer is a Memos server of a few memos, in memory.
type fakeServer struct {
	mu       sync.Mutex
	memos    []memos.Memo
	comments map[string][]memos.Memo
	requests []string
}

func newFakeServer(t *testing.T) (*fakeServer, *httptest.Server) {
	now := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	f := &fakeServer{comments: map[string][]memos.Memo{}}
	f.memos = []memos.Memo{
		{Name: "memos/a", Creator: "users/ada", Content: "Pinned note about #work", Pinned: true, Visibility: "PRIVATE", State: "NORMAL", Tags: []string{"work"}, CreateTime: now.Add(-48 * time.Hour)},
		{Name: "memos/b", Creator: "users/ada", Content: "- [ ] buy milk\n- [x] call mom", Visibility: "PUBLIC", State: "NORMAL", CreateTime: now.Add(-time.Hour)},
		{Name: "memos/c", Creator: "users/ada", Content: "Old thought", Visibility: "PRIVATE", State: "ARCHIVED", CreateTime: now.Add(-400 * time.Hour)},
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.requests = append(f.requests, r.Method+" "+r.URL.Path)
		if r.Header.Get("Authorization") != "Bearer good" {
			w.WriteHeader(401)
			io.WriteString(w, `{"code":16,"message":"unauthenticated"}`)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		enc := json.NewEncoder(w)
		p := strings.TrimPrefix(r.URL.Path, "/api/")
		switch {
		case p == "auth/me":
			enc.Encode(map[string]any{"user": memos.User{Name: "users/ada", Username: "ada", DisplayName: "Ada"}})
		case strings.HasSuffix(p, ":getStats"):
			enc.Encode(memos.Stats{TotalMemoCount: 2, TagCounts: map[string]int{"work": 1}})
		case p == "memos" && r.Method == "GET":
			state := r.URL.Query().Get("state")
			if state == "" {
				state = "NORMAL"
			}
			filter := r.URL.Query().Get("filter")
			var out []memos.Memo
			for _, m := range f.memos {
				if m.State != state {
					continue
				}
				if strings.Contains(filter, `tag in ["work"]`) && !strings.Contains(m.Content, "#work") {
					continue
				}
				if i := strings.Index(filter, "content.contains(\""); i >= 0 {
					q := filter[i+len("content.contains(\""):]
					q = q[:strings.IndexByte(q, '"')]
					if !strings.Contains(m.Content, q) {
						continue
					}
				}
				out = append(out, m)
			}
			enc.Encode(memos.Page{Memos: out})
		case p == "memos" && r.Method == "POST":
			var m memos.Memo
			json.NewDecoder(r.Body).Decode(&m)
			m.Name, m.Creator, m.CreateTime = "memos/new", "users/ada", now
			f.memos = append([]memos.Memo{m}, f.memos...)
			enc.Encode(m)
		case strings.HasSuffix(p, "/comments") && r.Method == "GET":
			enc.Encode(map[string]any{"comments": f.comments[strings.TrimSuffix(p, "/comments")]})
		case strings.HasSuffix(p, "/comments") && r.Method == "POST":
			var m memos.Memo
			json.NewDecoder(r.Body).Decode(&m)
			name := strings.TrimSuffix(p, "/comments")
			m.Name, m.Creator, m.CreateTime = name+"-c", "users/ada", now
			f.comments[name] = append(f.comments[name], m)
			enc.Encode(m)
		case strings.HasPrefix(p, "memos/"):
			for i, m := range f.memos {
				if m.Name != p {
					continue
				}
				switch r.Method {
				case "GET":
					enc.Encode(m)
				case "PATCH":
					var u memos.Memo
					json.NewDecoder(r.Body).Decode(&u)
					for _, field := range strings.Split(r.URL.Query().Get("updateMask"), ",") {
						switch field {
						case "content":
							m.Content = u.Content
						case "pinned":
							m.Pinned = u.Pinned
						case "state":
							m.State = u.State
						case "visibility":
							m.Visibility = u.Visibility
						}
					}
					f.memos[i] = m
					enc.Encode(m)
				case "DELETE":
					f.memos = append(f.memos[:i], f.memos[i+1:]...)
					io.WriteString(w, "{}")
				}
				return
			}
			w.WriteHeader(404)
			io.WriteString(w, `{"code":5,"message":"not found"}`)
		default:
			w.WriteHeader(404)
		}
	}))
	t.Cleanup(srv.Close)
	testServerURL = srv.URL
	return f, srv
}

func (f *fakeServer) memo(name string) memos.Memo {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, m := range f.memos {
		if m.Name == name {
			return m
		}
	}
	return memos.Memo{}
}

// waitFor runs frames until cond holds, as answers of the server come.
func waitFor(t *testing.T, tt *ui.Tester, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		tt.Advance(50 * time.Millisecond)
		if cond() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s; texts: %q", what, tt.Texts())
}

func newTestApp(t *testing.T, token string) (*App, *fakeServer) {
	f, srv := newFakeServer(t)
	t.Setenv("MEMOS_DATA_DIR", t.TempDir())
	if token != "" {
		t.Setenv("MEMOS_DEV_SERVER", srv.URL)
		t.Setenv("MEMOS_DEV_TOKEN", token)
	} else {
		t.Setenv("MEMOS_DEV_SERVER", "")
		t.Setenv("MEMOS_DEV_TOKEN", "")
		t.Setenv("MEMOS_DEV_RESET", "1")
	}
	a := newApp()
	a.setAppearance = func(string) {}
	a.openMemo = func(name string) { a.window(ui.Current()).router.Push("/memo/" + memos.LastSegment(name)) }
	a.openTag = func(tag string) { a.window(ui.Current()).router.Push("/tag/" + tag) }
	t.Cleanup(func() {
		for c := range windows {
			delete(windows, c)
		}
	})
	return a, f
}

func checkClean(t *testing.T, tt *ui.Tester) {
	t.Helper()
	if u := tt.Untracked(); len(u) > 0 {
		t.Errorf("signals read untracked: %v", u)
	}
	if w := tt.OwnedWrites(); len(w) > 0 {
		t.Errorf("signals written in views: %v", w)
	}
	if e := tt.StaticEffects(); len(e) > 0 {
		t.Errorf("effects reading no signal: %v", e)
	}
}

func TestTimelineAndMemoPage(t *testing.T) {
	a, _ := newTestApp(t, "good")
	tt := ui.NewTester(a.desktopView, 1000, 760)
	defer tt.Close()
	waitFor(t, tt, "the timeline", func() bool { return tt.HasText("buy milk") })
	if tt.HasText("Old thought") {
		t.Error("an archived memo shows on the timeline")
	}
	waitFor(t, tt, "the tags", func() bool { return tt.HasText("work") })
	// Open the memo: its page shows it, with its comments.
	r, _ := tt.Find("Pinned note about #work")
	tt.ClickAt(ui.Point{X: r.X + 20, Y: r.Y + r.H/2})
	waitFor(t, tt, "the memo's page", func() bool { return tt.HasText("No comments") })
	if !tt.HasText("Pinned note about") {
		t.Errorf("the memo's page shows %q", tt.Texts())
	}
	checkClean(t, tt)
}

func TestCreateMemo(t *testing.T) {
	a, f := newTestApp(t, "good")
	tt := ui.NewTester(a.desktopView, 1000, 760)
	defer tt.Close()
	waitFor(t, tt, "the timeline", func() bool { return tt.HasText("buy milk") })
	if err := tt.Focus("Write a memo"); err != nil {
		t.Fatal(err)
	}
	tt.Type("Hello from the test")
	if err := tt.Click("Save"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, tt, "the new memo", func() bool { return f.memo("memos/new").Content == "Hello from the test" })
	waitFor(t, tt, "the new memo on the timeline", func() bool { return tt.HasText("Hello from the test") })
	checkClean(t, tt)
}

// testWindow is the state of the one window a test shows.
func testWindow() *winState {
	for _, w := range windows {
		return w
	}
	return nil
}

func TestTagLinkInCard(t *testing.T) {
	a, _ := newTestApp(t, "good")
	tt := ui.NewTester(a.desktopView, 1000, 760)
	defer tt.Close()
	waitFor(t, tt, "the timeline", func() bool { return tt.HasText("buy milk") })
	r, _ := tt.Find("Pinned note about #work")
	tt.ClickAt(ui.Point{X: r.X + 140, Y: r.Y + r.H/2})
	waitFor(t, tt, "the tag's page", func() bool { return ui.Untrack(testWindow().router.Path) == "/tag/work" })
	waitFor(t, tt, "the tag's memos", func() bool { return tt.HasText("Pinned note about #work") && !tt.HasText("buy milk") })
	checkClean(t, tt)
}

func TestTaskToggle(t *testing.T) {
	a, f := newTestApp(t, "good")
	tt := ui.NewTester(a.desktopView, 1000, 760)
	defer tt.Close()
	waitFor(t, tt, "the timeline", func() bool { return tt.HasText("buy milk") })
	w := testWindow()
	m := f.memo("memos/b")
	w.c.Post(func() { a.toggleTask(w.c, m, 1, true) })
	waitFor(t, tt, "the task checked", func() bool { return strings.HasPrefix(f.memo("memos/b").Content, "- [x] buy milk") })
}

func TestArchiveAndRestore(t *testing.T) {
	a, f := newTestApp(t, "good")
	tt := ui.NewTester(a.desktopView, 1000, 760)
	defer tt.Close()
	waitFor(t, tt, "the timeline", func() bool { return tt.HasText("buy milk") })
	w := testWindow()
	w.c.Post(func() { a.archive(w.c, f.memo("memos/b"), true) })
	waitFor(t, tt, "the memo archived", func() bool { return f.memo("memos/b").State == "ARCHIVED" && !tt.HasText("buy milk") })
	w.c.Post(func() { w.router.Push("/archived") })
	waitFor(t, tt, "the archive", func() bool { return tt.HasText("buy milk") && tt.HasText("Old thought") })
	w.c.Post(func() { a.archive(w.c, f.memo("memos/b"), false) })
	waitFor(t, tt, "the memo restored", func() bool { return f.memo("memos/b").State == "NORMAL" && !tt.HasText("buy milk") })
	checkClean(t, tt)
}

func TestSearch(t *testing.T) {
	a, _ := newTestApp(t, "good")
	tt := ui.NewTester(a.desktopView, 1000, 760)
	defer tt.Close()
	waitFor(t, tt, "the timeline", func() bool { return tt.HasText("buy milk") })
	testWindow().c.Post(func() { testWindow().router.Push("/search") })
	waitFor(t, tt, "the search page", func() bool { return tt.HasText("Search your memos by words, or #tags") })
	if err := tt.Focus("Search memos"); err != nil {
		t.Fatal(err)
	}
	tt.Type("milk")
	waitFor(t, tt, "the results", func() bool { return tt.HasText("buy milk") && !tt.HasText("Pinned note about #work") })
	checkClean(t, tt)
}

func TestSignIn(t *testing.T) {
	a, f := newTestApp(t, "")
	_ = f
	tt := ui.NewTester(a.desktopView, 1000, 760)
	defer tt.Close()
	if !tt.HasText("Sign in to your Memos server.") {
		t.Fatalf("no sign-in: %q", tt.Texts())
	}
	srv := testServerURL
	tt.Focus("Server")
	tt.Type(srv)
	tt.Focus("Access token")
	tt.Type("bad")
	tt.Click("Sign In")
	waitFor(t, tt, "the refusal", func() bool { return tt.HasText("The server didn't accept this token.") })
	tt.Focus("Access token")
	tt.Key(ui.Cmd, ui.KeyA)
	tt.Type("good")
	tt.Click("Sign In")
	waitFor(t, tt, "the timeline", func() bool { return tt.HasText("buy milk") })
	if a.user.Peek().Name != "users/ada" {
		t.Errorf("signed in as %q", a.user.Peek().Name)
	}
	checkClean(t, tt)
}
