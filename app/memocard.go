package main

import (
	"github.com/egoist/mygo"
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"github.com/egoist/mygo/ui/markdown"
	"github.com/egoist/mygo/ui/netimage"
	"github.com/jcdiv47/memos-ios/app/memos"
)

var (
	cardHover   = s.Hover(s.BorderColor(s.Palette.BorderStrong))
	cardContent = s.Of(s.Width(s.Fill), s.MaxHeight(380), s.Overflow(s.Clip))
	thumb       = s.Of(s.Width(104), s.Height(104), s.Radius(radiusTight), s.Overflow(s.Clip), s.Cursor(s.CursorPointer))
	wideThumb   = s.Of(s.Width(s.Fill), s.Height(220), s.Radius(radiusInner), s.Overflow(s.Clip), s.Cursor(s.CursorPointer))
	wrapRow     = s.Of(s.Direction(s.Horizontal), s.Wrap(true), s.Gap(spaceS), s.Width(s.Fill))
	fileRow     = s.Of(well, row, s.Padding(spaceM, spaceL), s.Width(s.Fill), s.Cursor(s.CursorPointer))
)

// markdownOptions are the options of a memo's Markdown: tags that open
// their memos, tasks that check off, and images from the server.
func (a *App) markdownOptions(c *ui.Context, m func() memos.Memo) *markdown.Options {
	return &markdown.Options{
		OnLink: func(dest string) {
			if tag, ok := tagOf(dest); ok {
				if a.openTag != nil {
					a.openTag(tag)
				}
				return
			}
			c.OpenURL(dest)
		},
		OnTask: func(line int, checked bool) {
			memo := m()
			if memo.Creator == a.user.Peek().Name {
				a.toggleTask(c, memo, line, checked)
			}
		},
		LoadImage: a.loadImage,
		WrapCode:  true,
	}
}

// memoCard is a memo in a list: when it was written, what it says, its
// files and pictures, its reactions and comments, and a menu of what to do
// with it.
func (a *App) memoCard(m memos.Memo) {
	c := ui.Current()
	opts := a.markdownOptions(c, func() memos.Memo { return m })
	// No selection of its own: a click on the text opens the memo, whose
	// page selects text; links, tags and tasks still take their clicks.
	opts.ShareSelection = true
	ui.Column().Style(card, cardHover, s.Cursor(s.CursorPointer)).
		Label("Memo").
		OnClick(func() { a.openMemo(m.Name) }).
		ContextMenu(func(menu *ui.Menu) { a.memoMenu(c, menu, m, nil) }).
		Children(func() {
			a.memoHeader(c, m, true)
			content := linkTags(m.Content)
			ui.Column().Style(cardContent).Children(func() {
				markdown.View(content, opts)
			})
			if longContent(m.Content) {
				ui.Text("Show more").Style(accent, small, s.FontWeight(s.Medium))
			}
			a.attachments(c, m, true)
			a.memoFooter(c, m)
		})
}

// memoHeader is the line above a memo: pinned, when, who can see it, and
// the menu.
func (a *App) memoHeader(c *ui.Context, m memos.Memo, compact bool) {
	ui.Row().Style(row, s.Width(s.Fill)).Children(func() {
		if m.Pinned {
			ui.Icon(icPin).Style(icon14, accent)
		}
		when := func() string { return relativeTime(m.CreateTime, c.Now()) }
		if !compact {
			when = func() string { return fullTime(m.CreateTime) }
		}
		ui.Text(when).Style(meta)
		ui.Icon(visibilityIcon(m.Visibility)).Style(icon14, muted).Label(visibilityName(m.Visibility))
		if m.State == memos.Archived {
			ui.Text("Archived").Style(plainChip, muted)
		}
		if m.Location != nil && m.Location.Placeholder != "" {
			ui.Icon(icMapPin).Style(icon14, muted)
			ui.Text(m.Location.Placeholder).Style(meta, s.SingleLine(true), s.Shrink(1))
		}
		ui.Spacer()
		ui.ButtonBase().Style(iconButton).Label("More").
			Menu(func(menu *ui.Menu) { a.memoMenu(c, menu, m, nil) }).
			Children(func() { ui.Icon(icMore).Style(icon18) })
	})
}

// memoMenu fills the menu of a memo. after runs once the memo went, as
// its page closing.
func (a *App) memoMenu(c *ui.Context, menu *ui.Menu, m memos.Memo, after func()) {
	mine := m.Creator == a.user.Peek().Name
	if mine && m.State != memos.Archived {
		menu.Item("Edit").OnClick(func() { a.edit(m) })
		pin := "Pin"
		if m.Pinned {
			pin = "Unpin"
		}
		menu.Item(pin).OnClick(func() { a.togglePin(c, m) })
	}
	menu.Item("Copy Text").OnClick(func() {
		c.WriteClipboard(m.Content)
		c.Toast("Copied")
	})
	if api := a.api(); api != nil {
		menu.Item("Copy Link").OnClick(func() {
			c.WriteClipboard(api.Server + "/" + m.Name)
			c.Toast("Link copied")
		})
	}
	if !mine {
		return
	}
	if m.State != memos.Archived {
		menu.Submenu("Visibility", func(sub *ui.Menu) {
			for _, v := range []string{memos.Private, memos.Protected, memos.Public} {
				sub.Item(visibilityName(v)).Radio(m.Visibility == v).OnClick(func() { a.setVisibility(c, m, v) })
			}
		})
	}
	menu.Separator()
	if m.State == memos.Archived {
		menu.Item("Restore").OnClick(func() { a.archive(c, m, false) })
	} else {
		menu.Item("Archive").OnClick(func() {
			a.archive(c, m, true)
			if after != nil {
				after()
			}
		})
	}
	menu.Item("Delete…").Danger().OnClick(func() { a.confirmDelete(c, m, after) })
}

// confirmDelete asks before deleting a memo.
func (a *App) confirmDelete(c *ui.Context, m memos.Memo, after func()) {
	go func() {
		res, err := mygo.Dialog.Message(mygo.MessageOptions{
			Type:         mygo.MessageWarning,
			Title:        "Delete this memo?",
			Message:      "It will be deleted from the server, with its comments. This can't be undone.",
			Buttons:      []string{"Delete", "Cancel"},
			CancelButton: 1, DestructiveButtons: []int{0},
		})
		c.Post(func() {
			if err == nil && res.Button == 0 {
				a.deleteMemo(c, m, after)
			}
		})
	}()
}

// attachments shows a memo's pictures as thumbnails and its other files
// as rows.
func (a *App) attachments(c *ui.Context, m memos.Memo, compact bool) {
	api := a.api()
	if api == nil || len(m.Attachments) == 0 {
		return
	}
	var images, files []memos.Attachment
	for _, at := range m.Attachments {
		if at.IsImage() {
			images = append(images, at)
		} else {
			files = append(files, at)
		}
	}
	if len(images) > 0 {
		ui.Row().Style(wrapRow).Children(func() {
			for _, at := range images {
				st := thumb
				if len(images) == 1 {
					st = wideThumb
				}
				netimage.Image(api.FileURL(at, true), netimage.Options{MaxSide: 900, Placeholder: s.Palette.SurfaceHover}).
					Style(st).Label(at.Filename).
					OnClick(func() { c.OpenURL(api.FileURL(at, false)) })
			}
		})
	}
	for _, at := range files {
		ui.Row().Style(fileRow).Label(at.Filename).
			OnClick(func() { c.OpenURL(api.FileURL(at, false)) }).
			Children(func() {
				ui.Icon(icFile).Style(icon16, muted)
				ui.Text(at.Filename).Style(s.Grow(1), s.Shrink(1), s.SingleLine(true), s.NoWrap(true), s.FontSize(14))
				ui.Text(humanSize(at.Size)).Style(meta)
			})
	}
}

// memoFooter shows the reactions and the count of comments.
func (a *App) memoFooter(c *ui.Context, m memos.Memo) {
	n := m.CommentCount()
	if n == 0 && len(m.Reactions) == 0 {
		return
	}
	ui.Row().Style(wrapRow, s.Align(s.Center)).Children(func() {
		a.reactionChips(c, m, nil)
		if n > 0 {
			ui.Row().Style(plainChip, muted).Children(func() {
				ui.Icon(icComment).Style(s.Width(12), s.Height(12))
				ui.Textf("%d", n)
			})
		}
	})
}

// reactionChips shows the reactions of m by emoji, with their counts; a
// click toggles the user's own.
func (a *App) reactionChips(c *ui.Context, m memos.Memo, done func(memos.Memo)) {
	type group struct {
		emoji string
		n     int
		mine  bool
	}
	var groups []group
	me := a.user.Peek().Name
	for _, r := range m.Reactions {
		i := -1
		for j := range groups {
			if groups[j].emoji == r.ReactionType {
				i = j
			}
		}
		if i < 0 {
			groups = append(groups, group{emoji: r.ReactionType})
			i = len(groups) - 1
		}
		groups[i].n++
		groups[i].mine = groups[i].mine || r.Creator == me
	}
	for _, g := range groups {
		st := plainChip
		if g.mine {
			st = chip
		}
		ui.Row().Style(st, s.Cursor(s.CursorPointer)).Label("React " + g.emoji).
			OnClick(func() { a.react(c, m, g.emoji, done) }).
			Children(func() {
				ui.Text(g.emoji)
				ui.Textf("%d", g.n)
			})
	}
}
