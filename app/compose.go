package main

import (
	"slices"
	"strings"

	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"github.com/jcdiv47/memos-ios/app/memos"
)

// draft is a memo being written: a new one, or an edit of memo.
type draft struct {
	name        string
	memo        memos.Memo
	content     string
	visibility  string
	attachments []memos.Attachment
}

// composer is the state of a memo being written.
type composer struct {
	base        memos.Memo // the memo edited; zero for a new one
	text        *ui.Signal[string]
	visibility  *ui.Signal[string]
	attachments *ui.Signal[[]memos.Attachment]
	uploading   *ui.Signal[int]
	saving      *ui.Signal[bool]
	input       *ui.TextAreaElement
}

func newComposer(base memos.Memo) *composer {
	vis := base.Visibility
	if vis == "" {
		vis = memos.Private
	}
	return &composer{
		base:        base,
		text:        ui.NewSignal(base.Content),
		visibility:  ui.NewSignal(vis),
		attachments: ui.NewSignalFunc(slices.Clone(base.Attachments), nil),
		uploading:   ui.NewSignal(0),
		saving:      ui.NewSignal(false),
	}
}

func (k *composer) empty() bool {
	return strings.TrimSpace(k.text.Get()) == "" && len(k.attachments.Get()) == 0
}

func (k *composer) busy() bool { return k.uploading.Get() > 0 || k.saving.Get() }

func (k *composer) reset() {
	k.text.Set("")
	k.attachments.Set(nil)
}

var (
	captureBar = s.Of(
		s.Width(s.Fill), s.MaxWidth(readableWidth), s.AlignSelf(s.Center),
		s.Padding(spaceM, spaceL), s.Gap(spaceS),
		s.Background(s.Palette.Surface), s.Radius(22),
		s.BorderWidth(0.5), s.BorderColor(s.Palette.Border),
		s.Shadow(s.BoxShadow{Y: 4, Blur: 18, Color: s.RGBA(0, 0, 0, 0.08)}),
	)
	captureInput = s.Of(
		s.Width(s.Fill), s.Background(s.Transparent), s.BorderWidth(0), s.Padding(6, 4),
		s.FontSize(15), s.MinHeight(0), s.Focused(s.BorderWidth(0)),
	)
	sendButton = s.Of(
		s.Width(32), s.Height(32), s.Padding(0), s.Radius(999), s.Align(s.Center), s.Justify(s.Center),
		s.Background(s.Palette.Accent), s.TextColor(s.Palette.AccentText), s.BorderWidth(0),
		s.Hover(s.Background(s.Palette.AccentHover)), s.Pressed(s.Background(s.Palette.AccentPressed)),
		s.Disabled(s.Opacity(0.35)),
	)
	pillButton = s.Of(
		row, s.Gap(spaceXS), s.Height(28), s.Padding(0, 10), s.Radius(999), small,
		s.Background(s.Transparent), s.BorderWidth(0), muted,
		s.Hover(s.Background(s.Palette.SurfaceHover)), s.Pressed(s.Background(s.Palette.SurfacePressed)),
	)
)

// composerView is the field a memo is written in, with its files, who can
// see it, and the button that saves it. done runs once it saved.
func (a *App) composerView(k *composer, minLines, maxLines int, done func(memos.Memo)) {
	c := ui.Current()
	save := func() {
		if k.empty() || k.busy() {
			return
		}
		k.saving.Set(true)
		d := draft{name: k.base.Name, memo: k.base, content: strings.TrimSpace(k.text.Peek()),
			visibility: k.visibility.Peek(), attachments: k.attachments.Peek()}
		a.save(c, d, func(m memos.Memo, err error) {
			k.saving.Set(false)
			if err != nil {
				c.Toast("Couldn't save: " + errorMessage(err))
				return
			}
			if k.base.Name == "" {
				k.reset()
			}
			if done != nil {
				done(m)
			}
		})
	}
	attach := func() {
		go func() {
			paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{Title: "Attach Files", Multiple: true})
			if err != nil || len(paths) == 0 {
				return
			}
			c.Post(func() {
				k.uploading.Update(func(n int) int { return n + len(paths) })
				a.upload(c, paths, func(at memos.Attachment) {
					k.uploading.Update(func(n int) int { return n - 1 })
					k.attachments.Update(func(as []memos.Attachment) []memos.Attachment {
						return append(slices.Clone(as), at)
					})
				}, func(err error) {
					k.uploading.Update(func(n int) int { return n - 1 })
					c.Toast("Couldn't upload: " + errorMessage(err))
				})
			})
		}()
	}

	ui.Show(func() bool { return len(k.attachments.Get()) > 0 || k.uploading.Get() > 0 }, func() {
		ui.Row().Style(wrapRow).Children(func() {
			ui.For(k.attachments, func(at memos.Attachment) string { return at.Name }, func(at memos.Attachment) {
				ui.Row().Style(plainChip).Children(func() {
					ui.Icon(icClip).Style(s.Width(12), s.Height(12), muted)
					ui.Text(at.Filename).Style(s.MaxWidth(180), s.SingleLine(true), s.NoWrap(true))
					ui.ButtonBase().Style(iconButton, s.Width(18), s.Height(18)).Label("Remove " + at.Filename).
						OnClick(func() {
							k.attachments.Update(func(as []memos.Attachment) []memos.Attachment {
								return slices.DeleteFunc(slices.Clone(as), func(x memos.Attachment) bool { return x.Name == at.Name })
							})
						}).Children(func() { ui.Icon(icClose).Style(s.Width(11), s.Height(11)) })
				})
			})
			ui.Show(func() bool { return k.uploading.Get() > 0 }, func() {
				ui.Row().Style(plainChip, muted).Children(func() {
					ui.Spinner().Style(s.Width(12), s.Height(12))
					ui.Textf("Uploading %d…", k.uploading)
				})
			})
		})
	})
	k.input = ui.TextArea(k.text).Lines(minLines, maxLines).Placeholder("Any thoughts…").
		Capitalize(ui.CapitalizeSentences).OnSubmit(save)
	k.input.Style(captureInput).Label("Write a memo")
	ui.Row().Style(row, s.Width(s.Fill)).Children(func() {
		ui.ButtonBase().Style(iconButton).Label("Attach files").OnClick(attach).
			Children(func() { ui.Icon(icClip).Style(icon18) })
		ui.ButtonBase().Style(pillButton).Label("Visibility").
			Menu(func(m *ui.Menu) {
				for _, v := range []string{memos.Private, memos.Protected, memos.Public} {
					m.Item(visibilityName(v)).Radio(k.visibility.Peek() == v).OnClick(func() { k.visibility.Set(v) })
				}
			}).
			Children(func() {
				ui.Icon(func() *ui.SVG { return visibilityIcon(k.visibility.Get()) }).Style(icon14)
				ui.Text(func() string { return visibilityName(k.visibility.Get()) })
			})
		ui.Spacer()
		ui.Show(k.saving, func() { ui.Spinner().Style(s.Width(16), s.Height(16)) })
		ui.ButtonBase().Style(sendButton).Label("Save").
			Disabled(func() bool { return k.empty() || k.busy() }).
			OnClick(save).
			Children(func() { ui.Icon(icSend).Style(icon18) })
	})
}

// edit opens the editor of m in the window that asked.
func (a *App) edit(m memos.Memo) {
	if w := a.window(ui.Current()); w != nil {
		w.editMemo = m
		w.editing.Set(m.Name)
	}
}

// editorDialog is a window's editor of a memo, shown while its editing
// names one.
func (a *App) editorDialog(w *winState) {
	ui.DialogFor(w.editing, func(name string, panel ui.Element) {
		k := newComposer(w.editMemo)
		panel.Style(s.Width(s.Percent(92)), s.MaxWidth(640), s.Padding(spaceXL), s.Gap(spaceL), s.Radius(radiusCard))
		ui.Row().Style(row, s.Width(s.Fill)).Children(func() {
			ui.Text("Edit Memo").Style(heading, s.Grow(1))
			ui.ButtonBase().Style(iconButton).Label("Cancel").OnClick(func() { w.editing.Set("") }).
				Children(func() { ui.Icon(icClose).Style(icon18) })
		})
		ui.Column().Style(well, s.Width(s.Fill), s.Gap(spaceS), s.Background(s.Palette.Background)).Children(func() {
			a.composerView(k, 6, 18, func(memos.Memo) { w.editing.Set("") })
		})
		k.input.AutoFocus()
	})
}
