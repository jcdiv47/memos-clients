package main

import (
	"context"
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"github.com/jcdiv47/memos-ios/app/memos"
)

var (
	signInPage = s.Of(screen, s.Align(s.Center), s.Justify(s.Center), s.Padding(spaceXXL))
	signInCard = s.Of(card, s.MaxWidth(420), s.Padding(spaceXXL), s.Gap(spaceL))
	appMark    = s.Of(s.Width(56), s.Height(56), s.Radius(14), s.Background(s.Palette.Accent),
		s.TextColor(s.Palette.AccentText), s.Align(s.Center), s.Justify(s.Center), s.AlignSelf(s.Center))
	fieldLabel = s.Of(small, muted, s.FontWeight(s.Medium))
)

// signInScreen asks for the server and a way in: a personal access token,
// or a username and password.
func (a *App) signInScreen() {
	c := ui.Current()
	server := ui.NewSignal("")
	method := ui.NewSignal(0) // 0: token, 1: password
	token := ui.NewSignal("")
	username := ui.NewSignal("")
	password := ui.NewSignal("")
	busy := ui.NewSignal(false)
	failure := ui.NewSignal("")

	ready := func() bool {
		if strings.TrimSpace(server.Get()) == "" {
			return false
		}
		if method.Get() == 0 {
			return strings.TrimSpace(token.Get()) != ""
		}
		return username.Get() != "" && password.Get() != ""
	}
	submit := func() {
		if !ui.Untrack(ready) || busy.Peek() {
			return
		}
		busy.Set(true)
		failure.Set("")
		api := memos.New(server.Peek(), strings.TrimSpace(token.Peek()))
		byPassword := method.Peek() == 1
		user, pass := strings.TrimSpace(username.Peek()), password.Peek()
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			var me memos.User
			var err error
			if byPassword {
				api.Token = ""
				me, err = api.SignIn(ctx, user, pass)
			} else {
				me, err = api.Me(ctx)
			}
			c.Post(func() {
				busy.Set(false)
				switch {
				case memos.IsUnauthenticated(err):
					if byPassword {
						failure.Set("The username or password is wrong.")
					} else {
						failure.Set("The server didn't accept this token.")
					}
				case err != nil:
					failure.Set(errorMessage(err))
				case me.Name == "":
					failure.Set("This server didn't say who you are. Is it a Memos server?")
				default:
					password.Set("")
					a.signIn(api, me)
				}
			})
		}()
	}

	ui.ScrollView().Style(screen).Children(func() {
		ui.Column().Style(signInPage, s.MinHeight(s.Percent(100))).Children(func() {
			ui.Column().Style(signInCard).Children(func() {
				ui.Column().Style(appMark).Children(func() { ui.Icon(icNotes).Style(s.Width(28), s.Height(28)) })
				ui.Text("Memos").Style(title, s.AlignSelf(s.Center))
				ui.Text("Sign in to your Memos server.").Style(muted, s.AlignSelf(s.Center), s.TextAlign(s.Center))

				ui.Text("Server").Style(fieldLabel)
				ui.TextInput(server).Placeholder("https://memos.example.com").
					Keyboard(ui.KeyboardURL).Capitalize(ui.CapitalizeNone).Autocorrect(false).
					ReturnKey(ui.ReturnNext).Label("Server").Style(s.Width(s.Fill)).AutoFocus()

				ui.Segmented(method, "Access Token", "Password").Style(s.Width(s.Fill))
				ui.Show(func() bool { return method.Get() == 0 }, func() {
					ui.Column().Style(s.Width(s.Fill), s.Gap(spaceS)).Children(func() {
						ui.Text("Personal access token").Style(fieldLabel)
						ui.TextInput(token).Placeholder("memos_pat_…").Password(true).
							Capitalize(ui.CapitalizeNone).Autocorrect(false).ReturnKey(ui.ReturnGo).
							OnSubmit(submit).Label("Access token").Style(s.Width(s.Fill))
						ui.Text("Create one in the web app under Settings › My Account.").Style(meta, s.NoWrap(false))
					})
				}, func() {
					ui.Column().Style(s.Width(s.Fill), s.Gap(spaceS)).Children(func() {
						ui.Text("Username").Style(fieldLabel)
						ui.TextInput(username).Autofill(ui.AutofillUsername).
							Capitalize(ui.CapitalizeNone).Autocorrect(false).ReturnKey(ui.ReturnNext).Label("Username").Style(s.Width(s.Fill))
						ui.Text("Password").Style(fieldLabel)
						ui.TextInput(password).Password(true).Autofill(ui.AutofillPassword).
							ReturnKey(ui.ReturnGo).OnSubmit(submit).Label("Password").Style(s.Width(s.Fill))
					})
				})
				ui.Show(func() bool { return failure.Get() != "" }, func() {
					ui.Text(failure).Style(errorText)
				})
				ui.PrimaryButton(func() string {
					if busy.Get() {
						return "Signing In…"
					}
					return "Sign In"
				}).Disabled(func() bool { return !ready() || busy.Get() }).OnClick(submit).
					Style(s.Width(s.Fill), s.Height(40))
			})
		})
	})
}
