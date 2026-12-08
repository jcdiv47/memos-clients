package main

import (
	"context"
	"mime"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/egoist/mygo/ui"
	"github.com/jcdiv47/memos-ios/app/memos"
)

// update writes the fields mask names of m, showing the edit at once and
// the server's memo once it answers.
func (a *App) update(c *ui.Context, m memos.Memo, done func(memos.Memo), mask ...string) {
	a.replace(m)
	var out memos.Memo
	a.run(c, func(ctx context.Context, api *memos.Client) error {
		var err error
		out, err = api.UpdateMemo(ctx, m, mask...)
		return err
	}, func(err error) {
		if err != nil {
			c.Toast("Couldn't save: " + errorMessage(err))
			a.reloadAll()
			return
		}
		a.replace(out)
		if done != nil {
			done(out)
		}
		if slices.ContainsFunc(mask, func(f string) bool { return f == "pinned" || f == "state" || f == "content" }) {
			a.reloadAll()
		}
	})
}

func (a *App) togglePin(c *ui.Context, m memos.Memo) {
	m.Pinned = !m.Pinned
	a.update(c, m, nil, "pinned")
}

func (a *App) archive(c *ui.Context, m memos.Memo, archived bool) {
	m.State = memos.Normal
	msg := "Restored"
	if archived {
		m.State = memos.Archived
		msg = "Archived"
	}
	a.remove(m.Name)
	a.update(c, m, func(memos.Memo) {
		c.ToastAction(msg, "Undo", func() { a.archive(c, m, !archived) })
	}, "state")
}

func (a *App) setVisibility(c *ui.Context, m memos.Memo, v string) {
	m.Visibility = v
	a.update(c, m, nil, "visibility")
}

// remove deletes a memo, after the user confirmed.
func (a *App) deleteMemo(c *ui.Context, m memos.Memo, done func()) {
	a.remove(m.Name)
	a.run(c, func(ctx context.Context, api *memos.Client) error {
		return api.DeleteMemo(ctx, m.Name)
	}, func(err error) {
		if err != nil {
			c.Toast("Couldn't delete: " + errorMessage(err))
		} else {
			c.Toast("Deleted")
		}
		a.reloadAll()
		if done != nil {
			done()
		}
	})
}

// save creates a memo, or edits the one of draft.name, with its content,
// visibility and attachments.
func (a *App) save(c *ui.Context, d draft, done func(m memos.Memo, err error)) {
	var out memos.Memo
	a.run(c, func(ctx context.Context, api *memos.Client) error {
		var err error
		if d.name == "" {
			out, err = api.CreateMemo(ctx, memos.Memo{Content: d.content, Visibility: d.visibility, Attachments: refs(d.attachments)})
			return err
		}
		m := d.memo
		m.Content, m.Visibility = d.content, d.visibility
		if out, err = api.UpdateMemo(ctx, m, "content", "visibility"); err != nil {
			return err
		}
		if !sameAttachments(d.memo.Attachments, d.attachments) {
			if err = api.SetAttachments(ctx, m.Name, d.attachments); err != nil {
				return err
			}
			out, err = api.GetMemo(ctx, m.Name)
		}
		return err
	}, func(err error) {
		if err == nil {
			if d.name == "" {
				for f := range a.feeds {
					if f.kind == feedHome {
						f.items.Set(append([]memos.Memo{out}, f.items.Peek()...))
					}
				}
			} else {
				a.replace(out)
			}
			a.reloadAll()
		}
		done(out, err)
	})
}

func refs(atts []memos.Attachment) []memos.Attachment {
	out := make([]memos.Attachment, len(atts))
	for i, at := range atts {
		out[i] = memos.Attachment{Name: at.Name, Filename: at.Filename, Type: at.Type}
	}
	return out
}

func sameAttachments(x, y []memos.Attachment) bool {
	return slices.EqualFunc(x, y, func(a, b memos.Attachment) bool { return a.Name == b.Name })
}

// upload sends the files at paths as attachments, calling done with each
// as it lands.
func (a *App) upload(c *ui.Context, paths []string, done func(memos.Attachment), failed func(error)) {
	for _, p := range paths {
		var att memos.Attachment
		a.run(c, func(ctx context.Context, api *memos.Client) error {
			data, err := os.ReadFile(p)
			if err != nil {
				return err
			}
			typ := mime.TypeByExtension(strings.ToLower(filepath.Ext(p)))
			if typ == "" {
				typ = "application/octet-stream"
			}
			if i := strings.IndexByte(typ, ';'); i >= 0 {
				typ = typ[:i]
			}
			att, err = api.Upload(ctx, filepath.Base(p), typ, data)
			return err
		}, func(err error) {
			if err != nil {
				failed(err)
				return
			}
			done(att)
		})
	}
}

// react toggles the user's reaction of emoji on m.
func (a *App) react(c *ui.Context, m memos.Memo, emoji string, done func(memos.Memo)) {
	me := a.user.Peek().Name
	var mine string
	for _, r := range m.Reactions {
		if r.ReactionType == emoji && r.Creator == me {
			mine = r.Name
		}
	}
	var out memos.Memo
	a.run(c, func(ctx context.Context, api *memos.Client) error {
		var err error
		if mine != "" {
			err = api.Unreact(ctx, mine)
		} else {
			_, err = api.React(ctx, m.Name, emoji)
		}
		if err != nil {
			return err
		}
		out, err = api.GetMemo(ctx, m.Name)
		return err
	}, func(err error) {
		if err != nil {
			c.Toast("Couldn't react: " + errorMessage(err))
			return
		}
		a.replace(out)
		if done != nil {
			done(out)
		}
	})
}

var taskLine = regexp.MustCompile(`^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\].*)$`)

// toggleTask checks or unchecks the task on line (from 1) of m's content.
func (a *App) toggleTask(c *ui.Context, m memos.Memo, line int, checked bool) {
	lines := strings.Split(m.Content, "\n")
	if line < 1 || line > len(lines) {
		return
	}
	sub := taskLine.FindStringSubmatch(lines[line-1])
	if sub == nil {
		return
	}
	mark := " "
	if checked {
		mark = "x"
	}
	lines[line-1] = sub[1] + mark + sub[3]
	m.Content = strings.Join(lines, "\n")
	a.update(c, m, nil, "content")
}
