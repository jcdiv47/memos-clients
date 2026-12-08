// Memos is a client of self-hosted Memos servers for macOS and iOS, written
// with MyGo: its interface is native UI that MyGo draws, in Go.
//
//	go tool mygo dev                  # on this Mac
//	go tool mygo dev -platform ios    # on the booted iOS simulator
//
// Development builds sign in from the environment, for tests and
// screenshots: MEMOS_DEV_SERVER and MEMOS_DEV_TOKEN (SIMCTL_CHILD_ on the
// simulator).
package main

import (
	"log"
	"net/http"
	"runtime"
	"strings"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"github.com/egoist/mygo/ui/netimage"
	"github.com/jcdiv47/memos-ios/app/memos"
)

// winState is what a window keeps of its own: its context, its router of
// pages and its editor of a memo.
type winState struct {
	c        *ui.Context
	router   *ui.Router
	editing  *ui.Signal[string]
	editMemo memos.Memo
}

var windows = map[*ui.Context]*winState{}

// window returns the state of the window of c.
func (a *App) window(c *ui.Context) *winState { return windows[c] }

func onPhone() bool { return runtime.GOOS == "ios" || runtime.GOOS == "android" }

func platformName() string {
	switch runtime.GOOS {
	case "ios":
		return "iOS"
	case "darwin":
		return "macOS"
	case "android":
		return "Android"
	}
	return strings.ToUpper(runtime.GOOS[:1]) + runtime.GOOS[1:]
}

// newWindowState makes the state of the window being made, with a router
// starting at path.
func (a *App) newWindowState(path string) *winState {
	c := ui.Current()
	w := &winState{c: c, router: ui.NewRouter(path), editing: ui.NewSignal("")}
	w.router.SystemStack = true // phones show pages as the system's stack
	windows[c] = w
	ui.OnCleanup(func() { delete(windows, c) })
	// The paper themes, light or dark as the system or the user says: the
	// app's appearance follows the choice, so the system's materials (the
	// sidebar's) do too.
	light, dark := paperThemes()
	c.SetThemes(light, dark)
	ui.Watch(a.appearance.Get, func(v, _ string) { a.setAppearance(v) })
	return w
}

// pages are the routes every window shows.
func (a *App) pages(w *winState, r *ui.Route) bool {
	switch {
	case r.Match("/"):
		r.Title("Memos")
		f := a.newFeed(feedHome, "")
		a.feedScreen(f, a.titled(w, "Memos", nil), true)
	case r.Match("/archived"):
		r.Title("Archived")
		a.feedScreen(a.newFeed(feedArchived, ""), a.titled(w, "Archived", nil), false)
	case r.Match("/search"):
		r.Title("Search")
		a.searchScreen()
	case r.Match("/tag/{tag}"):
		tag := r.Param("tag")
		r.Title("#" + tag)
		a.feedScreen(a.newFeed(feedTag, tag), a.titled(w, "#"+tag, nil), false)
	case r.Match("/memo/{id}"):
		r.Title("Memo")
		a.memoScreen(w, "memos/"+r.Param("id"))
	case r.Match("/settings"):
		r.Title("Settings")
		a.settingsScreen(w)
	default:
		return false
	}
	return true
}

// shortcuts are the keys of a window on desktops.
func (a *App) shortcuts(w *winState) {
	ui.Shortcut(ui.Cmd, ui.KeyR, a.reloadAll)
	ui.Shortcut(ui.Cmd, ui.KeyF, func() { w.router.Push("/search") })
	ui.Shortcut(ui.Cmd, ui.Key1, func() { w.router.Push("/") })
	ui.Shortcut(ui.Cmd, ui.KeyComma, func() { w.router.Push("/settings") })
}

// toasts sit near the bottom, above the capture bar.

func main() {
	a := newApp()
	loadPrefs(a)
	netimage.SetClient(&http.Client{Transport: &memos.AuthTransport{Client: a.apiAnyThread}})
	a.openMemo = func(name string) {
		if w := a.window(ui.Current()); w != nil {
			w.router.Push("/memo/" + memos.LastSegment(name))
		}
	}
	a.openTag = func(tag string) {
		if w := a.window(ui.Current()); w != nil {
			w.router.Push("/tag/" + tag)
		}
	}
	mygo.App.WhenReady(func() {
		if onPhone() {
			a.startPhone()
		} else {
			a.startDesktop()
		}
	})
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}

// startDesktop opens the window of a desktop: a sidebar of places and tags
// beside the page shown.
func (a *App) startDesktop() {
	var win *mygo.Window
	win = mygo.NewWindow(mygo.WindowOptions{
		Title:          "Memos",
		Width:          1100,
		Height:         760,
		MinWidth:       640,
		MinHeight:      480,
		StateKey:       "main",
		TitleBarStyle:  mygo.TitleBarHiddenInset,
		TitleBarHeight: 52,
		Vibrancy:       mygo.VibrancySidebar,
		Content:        ui.View(func() { a.desktopView() }),
	})
	_ = win
	a.onSignIn = func() {}
	a.onSignOut = func() {}
}

var (
	sidebarWidth = s.Of(s.Width(232), s.Height(s.Fill), s.NoShrink(true))
	divider      = s.Of(s.Width(1), s.Height(s.Fill), s.Background(s.Palette.Border))
	topBar       = s.Of(row, s.Width(s.Fill), s.Height(52), s.NoShrink(true), s.Padding(0, spaceXL))
)

func (a *App) desktopView() {
	c := ui.Current()
	w := a.newWindowState("/")
	a.shortcuts(w)
	vibrant := c.Vibrancy()
	c.Root().Style(s.Dynamic(func() s.Attr {
		if vibrant.Get() {
			return s.Background(s.Transparent)
		}
		return s.Attr{}
	}))
	ui.Show(a.signedIn, func() {
		a.refreshMe(c)
		ui.Row().Style(fill).Children(func() {
			ui.Column().Style(sidebarWidth, s.Dynamic(func() s.Attr {
				if vibrant.Get() {
					return s.Background(s.Transparent)
				}
				return s.Background(s.Palette.SurfaceHover)
			})).Children(func() { a.sidebar(w, vibrant) })
			ui.Box().Style(divider)
			ui.Column().Style(s.Grow(1), s.MinWidth(0), s.Height(s.Fill), s.Background(s.Palette.Background)).Children(func() {
				ui.Row().Style(topBar).DragWindow().Children(func() {
					ui.Show(w.router.CanGoBack, func() {
						ui.ButtonBase().Style(iconButton).Label("Back").OnClick(w.router.Back).
							Children(func() { ui.Icon(icBack).Style(icon18) })
					})
					ui.Spacer()
					ui.Show(a.offline, func() {
						ui.Row().Style(plainChip, muted).Children(func() {
							ui.Icon(icOffline).Style(s.Width(12), s.Height(12))
							ui.Text("Offline")
						})
					})
					ui.ButtonBase().Style(iconButton).Label("Refresh").Tooltip("Refresh (⌘R)").OnClick(a.reloadAll).
						Children(func() { ui.Icon(icRefresh).Style(icon16) })
				})
				w.router.View(func(r *ui.Route) {
					if !a.pages(w, r) {
						ui.Text("Not found")
					}
				})
			})
		})
		a.editorDialog(w)
	}, func() {
		ui.Column().Style(fill, s.Background(s.Palette.Background)).Children(func() {
			ui.Box().Style(s.Width(s.Fill), s.Height(52), s.NoShrink(true)).DragWindow()
			a.signInScreen()
		})
	})
}

// sidebar lists the places, the user's tags and the settings, choosing the
// router's page.
func (a *App) sidebar(w *winState, vibrant ui.Reader[bool]) {
	page := ui.NewSignal(ui.Untrack(w.router.Path))
	ui.Watch(w.router.Path, func(p, _ string) { page.Set(p) })
	ui.Watch(page.Get, func(p, _ string) {
		if p != "" && p != w.router.Path() {
			w.router.Push(p)
		}
	})
	ui.Box().Style(s.Height(52), s.NoShrink(true), s.Width(s.Fill)).DragWindow()
	ui.Sidebar(page, func() {
		ui.SidebarItem("/", icHome, "Memos")
		ui.SidebarItem("/search", icSearch, "Search")
		ui.SidebarItem("/archived", icArchive, "Archived")
		ui.SidebarSection("Tags", ui.NewSignal(true), func() {
			ui.For(a.tags, func(t tagCount) string { return t.tag }, func(t tagCount) {
				ui.SidebarItem("/tag/"+t.tag, icHash, t.tag).Tooltip(itoa(t.n) + " memos")
			})
		})
	}).Label("Places").Style(s.Grow(1), s.Dynamic(func() s.Attr {
		if vibrant.Get() {
			return s.Background(s.Transparent)
		}
		return s.Attr{}
	}))
	ui.Row().Style(row, s.Padding(spaceM, spaceL), s.Width(s.Fill), s.Cursor(s.CursorPointer)).
		Role(ui.RoleButton).Label("Settings").OnClick(func() { w.router.Push("/settings") }).
		Children(func() {
			a.avatar(28, 13)
			ui.Column().Style(s.Grow(1), s.Shrink(1), s.Gap(0)).Children(func() {
				ui.Text(func() string { return a.user.Get().Title() }).Style(small, s.FontWeight(s.Semibold), s.SingleLine(true))
				ui.Text(func() string { return "@" + a.user.Get().Username }).Style(meta, s.SingleLine(true))
			})
			ui.Icon(icSettings).Style(icon16, muted)
		})
}

// startPhone shows the tabs of a phone, or signing in first.
func (a *App) startPhone() {
	var tabs *mygo.Tabs
	var signin *mygo.Window
	showSignIn := func() {
		signin = mygo.NewWindow(mygo.WindowOptions{Title: "Sign In", Content: ui.View(func() {
			a.newWindowState("/")
			ui.Column().Style(fill).Children(a.signInScreen)
		})})
	}
	showTabs := func() {
		if tabs != nil {
			return
		}
		tab := func(path string) *mygo.Window {
			return mygo.NewWindow(mygo.WindowOptions{Title: "Memos", Hidden: true, Content: ui.View(func() { a.phoneView(path) })})
		}
		var err error
		tabs, err = mygo.NewTabs(
			mygo.TabItem{Title: "Memos", Symbol: "note.text", Window: tab("/")},
			mygo.TabItem{Title: "Search", Symbol: "magnifyingglass", Window: tab("/search")},
			mygo.TabItem{Title: "Settings", Symbol: "gearshape", Window: tab("/settings")},
		)
		if err != nil {
			log.Print(err)
		}
	}
	a.onSignIn = func() {
		showTabs()
		if signin != nil {
			signin.Close()
			signin = nil
		}
	}
	a.onSignOut = func() {
		if signin == nil {
			showSignIn()
		}
	}
	if a.api() != nil {
		showTabs()
	} else {
		showSignIn()
	}
}

// phoneView is a tab's window: its pages under the system's bar.
func (a *App) phoneView(path string) {
	c := ui.Current()
	w := a.newWindowState(path)
	ui.Column().Style(fill, s.Background(s.Palette.Background)).Children(func() {
		ui.Show(a.signedIn, func() {
			if path == "/" {
				a.refreshMe(c)
			}
			w.router.View(func(r *ui.Route) {
				if !a.pages(w, r) {
					ui.Text("Not found")
				}
			})
			a.editorDialog(w)
		})
	})
}
