package main

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"
	"github.com/jcdiv47/memos-ios/app/memos"
)

// App is the state every window shows: the session, the feeds of memos on
// screen, and the counts of tags.
type App struct {
	client *ui.Signal[*memos.Client] // nil while signed out
	user   *ui.Signal[memos.User]
	stats  *ui.Signal[memos.Stats]
	// offline is set while the server can't be reached.
	offline *ui.Signal[bool]
	// appearance is "system", "light" or "dark".
	appearance *ui.Signal[string]

	// cur is client's value, for goroutines, which can't read signals.
	cur atomic.Pointer[memos.Client]

	// feeds are the lists of memos on screen, which edits update.
	feeds map[*Feed]bool

	// The shell (a window on desktops, tabs on phones) sets these.
	openMemo  func(name string)
	openTag   func(tag string)
	onSignIn  func()
	onSignOut func()
	// setAppearance shows the app light, dark or as the system is.
	setAppearance func(v string)
}

func newApp() *App {
	a := &App{
		client:     ui.NewSignal[*memos.Client](nil),
		user:       ui.NewSignal(memos.User{}),
		stats:      ui.NewSignalFunc(memos.Stats{}, nil),
		offline:    ui.NewSignal(false),
		appearance: ui.NewSignal("system"),
		feeds:      map[*Feed]bool{},
		setAppearance: func(v string) {
			switch v {
			case "light":
				mygo.Theme.SetSource(mygo.ThemeLight)
			case "dark":
				mygo.Theme.SetSource(mygo.ThemeDark)
			default:
				mygo.Theme.SetSource(mygo.ThemeSystem)
			}
		},
	}
	if s, ok := loadSession(); ok {
		a.setClient(memos.New(s.Server, s.Token))
		a.user.Set(s.User)
	}
	return a
}

func (a *App) setClient(api *memos.Client) {
	a.cur.Store(api)
	a.client.Set(api)
}

// apiAnyThread is the client of the session, read from any goroutine.
func (a *App) apiAnyThread() *memos.Client { return a.cur.Load() }

// signedIn reports whether there is a session; a binding reading it follows it.
func (a *App) signedIn() bool { return a.client.Get() != nil }

// api is the client of the session, or nil.
func (a *App) api() *memos.Client { return a.client.Peek() }

// run calls fn with the client on a goroutine, and done with its error on
// the main thread, through c.
func (a *App) run(c *ui.Context, fn func(ctx context.Context, api *memos.Client) error, done func(err error)) {
	api := a.api()
	if api == nil {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		defer cancel()
		err := fn(ctx, api)
		c.Post(func() {
			if err != nil && memos.IsUnauthenticated(err) && a.api() == api && api.Token != "" {
				c.Toast("Your session expired. Sign in again.")
				a.signOut()
				return
			}
			a.offline.Set(err != nil && !isServerError(err))
			if done != nil {
				done(err)
			}
		})
	}()
}

func isServerError(err error) bool {
	_, ok := err.(*memos.Error)
	return ok
}

// signIn starts the session of api, which signed in as user.
func (a *App) signIn(api *memos.Client, user memos.User) {
	saveSession(session{Server: api.Server, Token: api.Token, User: user})
	a.user.Set(user)
	a.setClient(api)
	a.offline.Set(false)
	if a.onSignIn != nil {
		a.onSignIn()
	}
}

// signOut ends the session and forgets what it cached.
func (a *App) signOut() {
	clearSession()
	a.setClient(nil)
	a.user.Set(memos.User{})
	a.stats.Set(memos.Stats{})
	if a.onSignOut != nil {
		a.onSignOut()
	}
}

// refreshMe checks the session and loads the user and the counts of tags.
func (a *App) refreshMe(c *ui.Context) {
	var me memos.User
	var st memos.Stats
	a.run(c, func(ctx context.Context, api *memos.Client) error {
		var err error
		if me, err = api.Me(ctx); err != nil {
			return err
		}
		st, err = api.Stats(ctx, me.Name)
		return err
	}, func(err error) {
		if err != nil {
			return
		}
		if me != a.user.Peek() {
			a.user.Set(me)
			api := a.api()
			saveSession(session{Server: api.Server, Token: api.Token, User: me})
		}
		a.stats.Set(st)
	})
}

// tags are the user's tags, by count then name.
func (a *App) tags() []tagCount {
	counts := a.stats.Get().TagCounts
	out := make([]tagCount, 0, len(counts))
	for _, k := range slices.Sorted(maps.Keys(counts)) {
		out = append(out, tagCount{k, counts[k]})
	}
	slices.SortStableFunc(out, func(x, y tagCount) int { return y.n - x.n })
	return out
}

type tagCount struct {
	tag string
	n   int
}

// FeedKind is what a feed lists.
type FeedKind int

const (
	feedHome FeedKind = iota
	feedArchived
	feedTag
	feedSearch
	feedMemo // one memo, named by the query, for its page
)

// Feed is a list of the user's memos, paged in from the server.
type Feed struct {
	a     *App
	c     *ui.Context
	kind  FeedKind
	query *ui.Signal[string] // the tag, or the words searched

	items      *ui.Signal[[]memos.Memo]
	loading    *ui.Signal[bool] // a page is coming
	refreshing *ui.Signal[bool] // pulled to refresh
	loaded     *ui.Signal[bool] // the first page came
	err        *ui.Signal[string]
	next       string
	gen        int
}

const pageSize = 30

// newFeed makes a feed in the component being made, which it lasts as long
// as, and loads its first page.
func (a *App) newFeed(kind FeedKind, query string) *Feed {
	// What shows before the server answers: the timeline saved on this
	// device, or the memo as a list on screen has it.
	var first []memos.Memo
	switch kind {
	case feedHome:
		if api, u := a.client.Peek(), a.user.Peek(); api != nil {
			first = loadTimelineCache(api.Server, u.Name)
		}
	case feedMemo:
		for g := range a.feeds {
			if i := slices.IndexFunc(g.items.Peek(), func(m memos.Memo) bool { return m.Name == query }); i >= 0 {
				first = []memos.Memo{g.items.Peek()[i]}
				break
			}
		}
	}
	f := &Feed{
		a: a, c: ui.Current(), kind: kind, query: ui.NewSignal(query),
		items:      ui.NewSignalFunc(first, nil),
		loading:    ui.NewSignal(kind != feedSearch),
		refreshing: ui.NewSignal(false),
		loaded:     ui.NewSignal(len(first) > 0 || kind == feedSearch),
		err:        ui.NewSignal(""),
	}
	a.feeds[f] = true
	ui.OnCleanup(func() { delete(a.feeds, f) })
	if kind != feedSearch {
		f.c.Post(func() {
			if a.feeds[f] {
				f.reload()
			}
		})
	}
	return f
}

// filter is the CEL filter of the feed.
func (f *Feed) filter() string {
	parts := []string{"creator == " + memos.Quote(f.a.user.Peek().Name)}
	q := strings.TrimSpace(f.query.Peek())
	switch f.kind {
	case feedTag:
		parts = append(parts, "tag in ["+memos.Quote(q)+"]")
	case feedSearch:
		for _, w := range strings.Fields(q) {
			if strings.HasPrefix(w, "#") && len(w) > 1 {
				parts = append(parts, "tag in ["+memos.Quote(w[1:])+"]")
			} else {
				parts = append(parts, "content.contains("+memos.Quote(w)+")")
			}
		}
	}
	return strings.Join(parts, " && ")
}

func (f *Feed) options() memos.ListOptions {
	o := memos.ListOptions{PageSize: pageSize, Filter: f.filter(), OrderBy: "pinned desc, create_time desc"}
	if f.kind == feedArchived {
		o.State = memos.Archived
		o.OrderBy = "create_time desc"
	}
	return o
}

// reload fetches the feed again from its start, as many memos as it shows.
func (f *Feed) reload() {
	if f.a.user.Peek().Name == "" {
		// Signed in with a token whose user comes with refreshMe: wait for it.
		f.whenUser(f.reload)
		return
	}
	f.gen++
	gen := f.gen
	if f.kind == feedMemo {
		f.reloadMemo(gen)
		return
	}
	o := f.options()
	o.PageSize = min(max(len(f.items.Peek()), pageSize), 200)
	f.loading.Set(true)
	var page memos.Page
	f.a.run(f.c, func(ctx context.Context, api *memos.Client) error {
		var err error
		page, err = api.ListMemos(ctx, o)
		return err
	}, func(err error) {
		if gen != f.gen {
			return
		}
		f.loading.Set(false)
		f.refreshing.Set(false)
		f.loaded.Set(true)
		if err != nil {
			f.err.Set(errorMessage(err))
			return
		}
		f.err.Set("")
		f.items.Set(page.Memos)
		f.next = page.NextPageToken
		if f.kind == feedHome {
			api := f.a.api()
			go saveTimelineCache(api.Server, f.a.user.Peek().Name, page.Memos)
		}
	})
}

// reloadMemo fetches the memo of a memo's page.
func (f *Feed) reloadMemo(gen int) {
	name := f.query.Peek()
	f.loading.Set(true)
	var m memos.Memo
	f.a.run(f.c, func(ctx context.Context, api *memos.Client) error {
		var err error
		m, err = api.GetMemo(ctx, name)
		return err
	}, func(err error) {
		if gen != f.gen {
			return
		}
		f.loading.Set(false)
		f.refreshing.Set(false)
		f.loaded.Set(true)
		switch {
		case memos.IsNotFound(err):
			f.err.Set("")
			f.items.Set(nil)
		case err != nil:
			f.err.Set(errorMessage(err))
		default:
			f.err.Set("")
			f.items.Set([]memos.Memo{m})
		}
	})
}

// whenUser runs fn once the session's user is known.
func (f *Feed) whenUser(fn func()) {
	f.c.After(200*time.Millisecond, func() {
		if f.a.feeds[f] && f.a.api() != nil {
			if f.a.user.Peek().Name == "" {
				f.whenUser(fn)
			} else {
				fn()
			}
		}
	})
}

// more fetches the next page, if there is one.
func (f *Feed) more() {
	if f.next == "" || f.loading.Peek() {
		return
	}
	gen := f.gen
	o := f.options()
	o.PageToken = f.next
	f.loading.Set(true)
	var page memos.Page
	f.a.run(f.c, func(ctx context.Context, api *memos.Client) error {
		var err error
		page, err = api.ListMemos(ctx, o)
		return err
	}, func(err error) {
		if gen != f.gen {
			return
		}
		f.loading.Set(false)
		if err != nil {
			f.err.Set(errorMessage(err))
			return
		}
		seen := map[string]bool{}
		items := slices.Clone(f.items.Peek())
		for _, m := range items {
			seen[m.Name] = true
		}
		for _, m := range page.Memos {
			if !seen[m.Name] {
				items = append(items, m)
			}
		}
		f.items.Set(items)
		f.next = page.NextPageToken
	})
}

// replace puts m in place of the memo of its name, in every feed.
func (a *App) replace(m memos.Memo) {
	for f := range a.feeds {
		items := f.items.Peek()
		if i := slices.IndexFunc(items, func(x memos.Memo) bool { return x.Name == m.Name }); i >= 0 {
			items = slices.Clone(items)
			items[i] = m
			f.items.Set(items)
		}
	}
}

// remove takes the memo of name out of every feed.
func (a *App) remove(name string) {
	for f := range a.feeds {
		items := f.items.Peek()
		if slices.ContainsFunc(items, func(x memos.Memo) bool { return x.Name == name }) {
			f.items.Set(slices.DeleteFunc(slices.Clone(items), func(x memos.Memo) bool { return x.Name == name }))
		}
	}
}

// reloadAll fetches every feed again, after an edit that moves memos
// between them or within them.
func (a *App) reloadAll() {
	for f := range a.feeds {
		if f.kind != feedSearch || f.query.Peek() != "" {
			f.reload()
		}
	}
	if c := a.anyContext(); c != nil {
		a.refreshMe(c)
	}
}

func (a *App) anyContext() *ui.Context {
	for f := range a.feeds {
		return f.c
	}
	return nil
}

// errorMessage says what went wrong, for people.
func errorMessage(err error) string {
	if err == nil {
		return ""
	}
	if e, ok := err.(*memos.Error); ok {
		if e.Message != "" {
			return e.Message
		}
		return fmt.Sprintf("The server answered %d.", e.Status)
	}
	msg := err.Error()
	switch {
	case strings.Contains(msg, "connection refused"), strings.Contains(msg, "no such host"),
		strings.Contains(msg, "network is unreachable"), strings.Contains(msg, "i/o timeout"),
		strings.Contains(msg, "deadline exceeded"):
		return "Can't reach the server. Showing what was saved on this device."
	}
	return msg
}
