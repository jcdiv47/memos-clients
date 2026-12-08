package main

import (
	"os"
	"path/filepath"
	"strings"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

var (
	section     = s.Of(card, s.Padding(0, spaceXL), s.Gap(0))
	sectionHead = s.Of(small, muted, s.FontWeight(s.Semibold), s.PaddingTop(spaceL), s.PaddingLeft(spaceXS))
	settingRow  = s.Of(row, s.Width(s.Fill), s.MinHeight(48), s.Padding(spaceM, 0), s.Gap(spaceL))
	avatar      = s.Of(s.Width(52), s.Height(52), s.Radius(999), s.Background(wash), accent,
		s.Align(s.Center), s.Justify(s.Center), s.FontSize(22), s.FontWeight(s.Semibold))
	stat      = s.Of(s.Grow(1), s.Basis(0), s.Gap(2), s.Align(s.Center), s.Padding(spaceL, 0))
	statValue = s.Of(s.FontSize(20), s.FontWeight(s.Semibold))
)

// settingsScreen shows the account, the look of the app, and signing out.
func (a *App) settingsScreen(w *winState) {
	c := ui.Current()
	a.refreshMe(c)
	ui.ScrollView().Style(screen).Children(func() {
		ui.Column().Style(column, s.Gap(spaceS)).Children(func() {
			a.titled(w, "Settings", nil)()
			ui.Column().Style(card).Children(func() {
				ui.Row().Style(row, s.Gap(spaceL)).Children(func() {
					a.avatar(52, 22)
					ui.Column().Style(s.Gap(2), s.Grow(1), s.Shrink(1)).Children(func() {
						ui.Text(func() string { return a.user.Get().Title() }).Style(heading)
						ui.Text(func() string { return "@" + a.user.Get().Username }).Style(meta)
						ui.Text(func() string {
							if api := a.client.Get(); api != nil {
								return api.Server
							}
							return ""
						}).Style(meta, s.SingleLine(true))
					})
				})
				ui.Row().Style(s.Width(s.Fill), s.Background(s.Palette.SurfaceHover), s.Radius(radiusInner)).Children(func() {
					statBox := func(label string, v func() string) {
						ui.Column().Style(stat).Children(func() {
							ui.Text(v).Style(statValue)
							ui.Text(label).Style(meta)
						})
					}
					statBox("Memos", func() string { return itoa(a.stats.Get().TotalMemoCount) })
					statBox("Tags", func() string { return itoa(len(a.stats.Get().TagCounts)) })
					statBox("To-dos", func() string { return itoa(a.stats.Get().MemoTypeStats.UndoCount) })
					statBox("Links", func() string { return itoa(a.stats.Get().MemoTypeStats.LinkCount) })
				})
			})

			ui.Text("APPEARANCE").Style(sectionHead)
			ui.Column().Style(card).Children(func() {
				choice := ui.NewSignal(map[string]int{"system": 0, "light": 1, "dark": 2}[a.appearance.Peek()])
				ui.Watch(choice.Get, func(i, _ int) {
					v := []string{"system", "light", "dark"}[i]
					if v != a.appearance.Peek() {
						a.appearance.Set(v)
						savePrefs(a)
					}
				})
				ui.Segmented(choice, "System", "Light", "Dark").Style(s.Width(s.Fill))
			})

			if w.router.InSystemStack() {
				ui.Text("LIBRARY").Style(sectionHead)
				ui.Column().Style(section).Children(func() {
					navRow := func(icon *ui.SVG, label, path string) {
						ui.Row().Style(settingRow, s.Cursor(s.CursorPointer)).Role(ui.RoleButton).Label(label).
							OnClick(func() { w.router.Push(path) }).Children(func() {
							ui.Icon(icon).Style(icon18, accent)
							ui.Text(label).Style(s.Grow(1))
							ui.Icon(icChevron).Style(icon16, muted)
						})
					}
					navRow(icArchive, "Archived", "/archived")
				})
			}

			ui.Text("ACCOUNT").Style(sectionHead)
			ui.Column().Style(section).Children(func() {
				ui.Row().Style(settingRow, s.Cursor(s.CursorPointer)).Role(ui.RoleButton).Label("Sign Out").
					OnClick(func() { a.confirmSignOut(c) }).Children(func() {
					ui.Icon(icLogOut).Style(icon18, s.TextColor(s.Palette.Danger))
					ui.Text("Sign Out").Style(s.TextColor(s.Palette.Danger), s.Grow(1))
				})
			})
			ui.Text("Memos for "+platformName()+" · built with MyGo").Style(meta, s.AlignSelf(s.Center), s.PaddingTop(spaceL))
		})
	})
}

func (a *App) confirmSignOut(c *ui.Context) {
	go func() {
		res, err := mygo.Dialog.Message(mygo.MessageOptions{
			Type:         mygo.MessageQuestion,
			Title:        "Sign out?",
			Message:      "The memos saved on this device for this account are removed. They stay on the server.",
			Buttons:      []string{"Sign Out", "Cancel"},
			CancelButton: 1,
		})
		c.Post(func() {
			if err == nil && res.Button == 0 {
				a.signOut()
			}
		})
	}()
}

// The app's preferences, in a file of its data.

func loadPrefs(a *App) {
	data, err := os.ReadFile(filepath.Join(dataDir(), "appearance"))
	if err == nil {
		switch v := strings.TrimSpace(string(data)); v {
		case "light", "dark", "system":
			a.appearance.Set(v)
		}
	}
}

func savePrefs(a *App) {
	os.WriteFile(filepath.Join(dataDir(), "appearance"), []byte(a.appearance.Peek()), 0o600)
}

// avatar is the user's initial in a circle.
func (a *App) avatar(size, fontSize float32) {
	ui.Box().Style(avatar, s.Width(size), s.Height(size), s.NoShrink(true)).Children(func() {
		ui.Text(func() string {
			t := a.user.Get().Title()
			if t == "" {
				return "?"
			}
			return strings.ToUpper(string([]rune(t)[:1]))
		}).Style(s.FontSize(fontSize), s.FontWeight(s.Semibold), s.TextAlign(s.Center))
	})
}
