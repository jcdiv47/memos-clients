package main

import (
	"context"
	"strings"
	"time"

	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
	"github.com/egoist/mygo/ui/markdown"
	"github.com/jcdiv47/memos-ios/app/memos"
)

var (
	listCell   = s.Of(s.Width(s.Fill), s.MaxWidth(readableWidth+2*spaceXL), s.AlignSelf(s.Center), s.Padding(spaceS, spaceXL))
	screenHead = s.Of(s.Width(s.Fill), s.MaxWidth(readableWidth+2*spaceXL), s.AlignSelf(s.Center), s.Padding(spaceL, spaceXL, spaceS, spaceXL), s.Gap(spaceM))
	banner     = s.Of(row, s.Width(s.Fill), s.Padding(spaceS, spaceL), s.Radius(radiusInner), s.Background(s.Palette.SurfaceHover), small)
	emptyState = s.Of(s.Width(s.Fill), s.Padding(48, spaceXXL), s.Gap(spaceM), s.Align(s.Center))
)

// feedScreen lists a feed's memos as cards, paging in more as they scroll
// by, with the capture bar under them on the timeline.
func (a *App) feedScreen(f *Feed, header func(), capture bool) {
	ui.Column().Style(screen).Children(func() {
		if header != nil {
			ui.Column().Style(screenHead).Children(header)
		}
		ui.Show(func() bool { return f.err.Get() != "" }, func() {
			ui.Box().Style(screenHead, s.PaddingY(0)).Children(func() {
				ui.Row().Style(banner).Children(func() {
					ui.Icon(icOffline).Style(icon14, muted)
					ui.Text(f.err).Style(s.Grow(1), s.Shrink(1), muted)
					ui.Button("Retry").OnClick(f.reload)
				})
			})
		})
		list := ui.List(f.items, func(m memos.Memo) string { return m.Name }, func(m memos.Memo, _ ui.ListRow) {
			ui.Box().Style(listCell).Children(func() { a.memoCard(m) })
		}).EstimatedRowHeight(160).NearEnd(6).EndReached(func(int) { f.more() }).
			RowLabel(func(m memos.Memo) string { return m.Snippet }).
			Label("Memos").Style(s.Grow(1), s.Width(s.Fill), s.MinHeight(0))
		list.Children(func() {
			ui.Column().Style(emptyState).Children(func() {
				ui.Show(func() bool { return !f.loaded.Get() || f.loading.Get() }, func() {
					ui.Spinner()
				}, func() {
					ui.Icon(icNotes).Style(s.Width(32), s.Height(32), muted)
					ui.Text(func() string {
						switch f.kind {
						case feedArchived:
							return "Nothing archived"
						case feedSearch:
							if f.query.Get() == "" {
								return "Search your memos by words, or #tags"
							}
							return "No memos match"
						case feedTag:
							return "No memos with this tag"
						}
						return "No memos yet. Write your first one below."
					}).Style(muted, s.TextAlign(s.Center))
				})
			})
		})
		list.Element.PullToRefresh(f.refreshing, f.reload)
		// More is coming at the end.
		ui.Show(func() bool { return f.loading.Get() && len(f.items.Get()) > 0 && !f.refreshing.Get() }, func() {
			ui.Box().Style(s.Position(s.Absolute), s.Top(8), s.Right(16)).Children(func() {
				ui.Spinner().Style(s.Width(16), s.Height(16))
			})
		})
		if capture {
			k := newComposer(memos.Memo{})
			ui.Box().Style(s.Width(s.Fill), s.Padding(spaceS, spaceL, spaceL, spaceL)).Children(func() {
				ui.Column().Style(captureBar).Children(func() {
					a.composerView(k, 1, 8, nil)
				})
			})
		}
	})
}

// memoScreen is a memo's page: all it says, its files, its reactions and
// its comments, which the user can add to.
func (a *App) memoScreen(w *winState, name string) {
	c := ui.Current()
	f := a.newFeed(feedMemo, name)
	comments := ui.NewSignalFunc[[]memos.Memo](nil, nil)
	loadComments := func() {
		var got []memos.Memo
		a.run(c, func(ctx context.Context, api *memos.Client) error {
			var err error
			got, err = api.Comments(ctx, name)
			return err
		}, func(err error) {
			if err == nil {
				comments.Set(got)
			}
		})
	}
	loadComments()
	reply := ui.NewSignal("")
	sending := ui.NewSignal(false)
	send := func() {
		text := strings.TrimSpace(reply.Peek())
		if text == "" || sending.Peek() {
			return
		}
		sending.Set(true)
		a.run(c, func(ctx context.Context, api *memos.Client) error {
			_, err := api.Comment(ctx, name, text)
			return err
		}, func(err error) {
			sending.Set(false)
			if err != nil {
				c.Toast("Couldn't comment: " + errorMessage(err))
				return
			}
			reply.Set("")
			loadComments()
			f.reload()
		})
	}
	memo := func() (memos.Memo, bool) {
		items := f.items.Get()
		if len(items) == 0 {
			return memos.Memo{}, false
		}
		return items[0], true
	}
	ui.ScrollView().Style(screen).PullToRefresh(f.refreshing, func() { f.reload(); loadComments() }).Children(func() {
		ui.Column().Style(column, s.PaddingBottom(48)).Children(func() {
			ui.Dynamic(func() {
				m, ok := memo()
				if !ok {
					ui.Column().Style(emptyState).Children(func() {
						ui.Show(func() bool { return f.err.Get() == "" && !f.loaded.Get() }, func() { ui.Spinner() }, func() {
							ui.Text(func() string {
								if e := f.err.Get(); e != "" {
									return e
								}
								return "This memo is gone."
							}).Style(muted)
						})
					})
					return
				}
				opts := a.markdownOptions(c, func() memos.Memo { return m })
				ui.Column().Style(card, s.Gap(spaceL)).
					ContextMenu(func(menu *ui.Menu) { a.memoMenu(c, menu, m, w.router.Back) }).
					Children(func() {
						ui.Row().Style(row, s.Width(s.Fill)).Children(func() {
							if m.Pinned {
								ui.Icon(icPin).Style(icon14, accent)
							}
							ui.Text(fullTime(m.CreateTime)).Style(meta, s.Grow(1), s.Shrink(1), s.SingleLine(true))
							ui.Row().Style(plainChip, muted).Children(func() {
								ui.Icon(visibilityIcon(m.Visibility)).Style(s.Width(12), s.Height(12))
								ui.Text(visibilityName(m.Visibility))
							})
							ui.ButtonBase().Style(iconButton).Label("More").
								Menu(func(menu *ui.Menu) { a.memoMenu(c, menu, m, w.router.Back) }).
								Children(func() { ui.Icon(icMore).Style(icon18) })
						})
						markdown.View(linkTags(m.Content), opts)
						a.attachments(c, m, false)
						if !m.UpdateTime.IsZero() && m.UpdateTime.Sub(m.CreateTime) > time.Minute {
							ui.Text("Edited " + relativeTime(m.UpdateTime, time.Now())).Style(meta)
						}
						ui.Row().Style(wrapRow, s.Align(s.Center)).Children(func() {
							a.reactionChips(c, m, nil)
							ui.ButtonBase().Style(pillButton).Label("Add reaction").
								Menu(func(menu *ui.Menu) {
									for _, e := range []string{"👍", "❤️", "😂", "🎉", "🤔", "👀", "🔥", "✅"} {
										menu.Item(e).OnClick(func() { a.react(c, m, e, nil) })
									}
								}).
								Children(func() { ui.Icon(icSmile).Style(icon16) })
						})
					})
			})
			ui.Show(func() bool { _, ok := memo(); return ok }, func() {
				ui.Row().Style(row, s.PaddingTop(spaceL)).Children(func() {
					ui.Icon(icComment).Style(icon16, muted)
					ui.Text(func() string {
						switch n := len(comments.Get()); n {
						case 0:
							return "No comments"
						case 1:
							return "1 comment"
						default:
							return itoa(n) + " comments"
						}
					}).Style(heading, s.FontSize(15))
				})
				ui.For(comments, func(m memos.Memo) string { return m.Name }, func(cm memos.Memo) {
					ui.Column().Style(card, s.Padding(spaceL), s.Gap(spaceS)).
						ContextMenu(func(menu *ui.Menu) {
							menu.Item("Copy Text").OnClick(func() { c.WriteClipboard(cm.Content) })
							if cm.Creator == a.user.Peek().Name {
								menu.Item("Delete…").Danger().OnClick(func() { a.confirmDelete(c, cm, loadComments) })
							}
						}).
						Children(func() {
							ui.Row().Style(row).Children(func() {
								ui.Text(strings.TrimPrefix(cm.Creator, "users/")).Style(small, s.FontWeight(s.Semibold))
								ui.Text(func() string { return relativeTime(cm.CreateTime, c.Now()) }).Style(meta)
							})
							markdown.View(linkTags(cm.Content), a.markdownOptions(c, func() memos.Memo { return cm }))
						})
				})
				ui.Row().Style(captureBar, s.MaxWidth(10000), row, s.Align(s.End)).Children(func() {
					ui.TextArea(reply).Lines(1, 6).Placeholder("Add a comment…").OnSubmit(send).
						Style(captureInput, s.Grow(1), s.Shrink(1)).Label("Comment")
					ui.Show(sending, func() { ui.Spinner().Style(s.Width(16), s.Height(16)) })
					ui.ButtonBase().Style(sendButton, s.NoShrink(true), s.MarginBottom(2)).Label("Send comment").
						Disabled(func() bool { return strings.TrimSpace(reply.Get()) == "" || sending.Get() }).
						OnClick(send).Children(func() { ui.Icon(icSend).Style(icon18) })
				})
			})
		})
	})
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	var b []byte
	for ; n > 0; n /= 10 {
		b = append([]byte{byte('0' + n%10)}, b...)
	}
	return string(b)
}

// searchScreen searches the user's memos by words and #tags, and lists the
// tags to start from.
func (a *App) searchScreen() {
	c := ui.Current()
	query := ui.NewSignal("")
	f := a.newFeed(feedSearch, "")
	var cancel func()
	ui.Watch(query.Get, func(q, _ string) {
		if cancel != nil {
			cancel()
		}
		cancel = c.After(300*time.Millisecond, func() {
			f.query.Set(strings.TrimSpace(q))
			if f.query.Peek() == "" {
				f.items.Set(nil)
				return
			}
			f.items.Set(nil)
			f.loaded.Set(false)
			f.reload()
		})
	})
	a.feedScreen(f, func() {
		ui.SearchField(query).Placeholder("Search memos").Style(s.Width(s.Fill)).Label("Search memos").AutoFocus()
		ui.Show(func() bool { return query.Get() == "" && len(a.stats.Get().TagCounts) > 0 }, func() {
			ui.Row().Style(wrapRow).Children(func() {
				ui.For(a.tags, func(t tagCount) string { return t.tag }, func(t tagCount) {
					ui.Row().Style(chip).Label("#" + t.tag).OnClick(func() { query.Set("#" + t.tag) }).Children(func() {
						ui.Text("#" + t.tag)
						ui.Textf("%d", t.n).Style(s.Opacity(0.6))
					})
				})
			})
		})
	}, false)
}

// titled is a screen's title above its content, on desktops; the system's
// bar shows it on phones.
func (a *App) titled(w *winState, text string, trailing func()) func() {
	return func() {
		if w.router.InSystemStack() {
			if trailing != nil {
				ui.Row().Style(row, s.Width(s.Fill), s.Justify(s.End)).Children(trailing)
			}
			return
		}
		ui.Row().Style(row, s.Width(s.Fill)).Children(func() {
			ui.Text(text).Style(title, s.Grow(1))
			if trailing != nil {
				trailing()
			}
		})
	}
}
