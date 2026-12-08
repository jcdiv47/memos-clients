package main

import (
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/egoist/mygo/ui"
	"github.com/jcdiv47/memos-ios/app/memos"
)

// tagScheme is the destination of the links that tags in a memo become.
const tagScheme = "memos-tag:"

var tagPattern = regexp.MustCompile(`(^|[\s(（，。,;])#([\p{L}\p{N}_/\-]+)`)

// linkTags turns the #tags of Markdown into links to tagScheme, leaving code
// alone, so that a click on one shows its memos.
func linkTags(src string) string {
	if !strings.Contains(src, "#") {
		return src
	}
	var b strings.Builder
	fenced := false
	for i, line := range strings.Split(src, "\n") {
		if i > 0 {
			b.WriteByte('\n')
		}
		trimmed := strings.TrimLeft(line, " ")
		if strings.HasPrefix(trimmed, "```") || strings.HasPrefix(trimmed, "~~~") {
			fenced = !fenced
		}
		if fenced || strings.HasPrefix(line, "    ") || strings.HasPrefix(line, "\t") || !strings.Contains(line, "#") {
			b.WriteString(line)
			continue
		}
		// Outside code spans: the even parts between backticks.
		parts := strings.Split(line, "`")
		for j := range parts {
			if j%2 == 0 {
				parts[j] = tagPattern.ReplaceAllStringFunc(parts[j], func(m string) string {
					sub := tagPattern.FindStringSubmatch(m)
					return sub[1] + "[#" + sub[2] + "](" + tagScheme + url.PathEscape(sub[2]) + ")"
				})
			}
		}
		b.WriteString(strings.Join(parts, "`"))
	}
	return b.String()
}

// tagOf returns the tag of a link linkTags made.
func tagOf(dest string) (string, bool) {
	if !strings.HasPrefix(dest, tagScheme) {
		return "", false
	}
	t, err := url.PathUnescape(strings.TrimPrefix(dest, tagScheme))
	return t, err == nil
}

// loadImage downloads an image of Markdown, with the session's token when it
// is on the server.
func (a *App) loadImage(src string) (ui.ImageSource, error) {
	req, err := http.NewRequest("GET", src, nil)
	if err != nil {
		return nil, err
	}
	if api := a.apiAnyThread(); api != nil && strings.HasPrefix(src, api.Server+"/") {
		req.Header.Set("Authorization", "Bearer "+api.Token)
	}
	res, err := imageHTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return nil, fmt.Errorf("image: %s", res.Status)
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, 32<<20))
	if err != nil {
		return nil, err
	}
	return ui.DecodeImage(data)
}

var imageHTTP = &http.Client{Timeout: 60 * time.Second}

// relativeTime says when t was, as a timeline does: "now", "5m", "3h",
// "Yesterday", "Mon", "Mar 4", "Mar 4, 2024".
func relativeTime(t, now time.Time) string {
	t = t.Local()
	d := now.Sub(t)
	switch {
	case d < time.Minute:
		return "Just now"
	case d < time.Hour:
		return fmt.Sprintf("%dm ago", int(d.Minutes()))
	case d < 12*time.Hour || sameDay(t, now):
		if d < 6*time.Hour {
			return fmt.Sprintf("%dh ago", int(d.Hours()))
		}
		return t.Format("15:04")
	case sameDay(t, now.AddDate(0, 0, -1)):
		return "Yesterday " + t.Format("15:04")
	case d < 6*24*time.Hour:
		return t.Format("Mon 15:04")
	case t.Year() == now.Year():
		return t.Format("Jan 2")
	}
	return t.Format("Jan 2, 2006")
}

func sameDay(a, b time.Time) bool {
	ay, am, ad := a.Date()
	by, bm, bd := b.Date()
	return ay == by && am == bm && ad == bd
}

// fullTime is a memo's time on its page.
func fullTime(t time.Time) string { return t.Local().Format("Mon, Jan 2, 2006 at 15:04") }

func visibilityName(v string) string {
	switch v {
	case memos.Public:
		return "Public"
	case memos.Protected:
		return "Workspace"
	}
	return "Private"
}

func humanSize(n memos.Int64) string {
	f := float64(n)
	switch {
	case f >= 1<<20:
		return fmt.Sprintf("%.1f MB", f/(1<<20))
	case f >= 1<<10:
		return fmt.Sprintf("%.0f KB", f/(1<<10))
	}
	return fmt.Sprintf("%d B", n)
}

// longContent reports whether a card should cut content short.
func longContent(s string) bool {
	return len(s) > 900 || strings.Count(s, "\n") > 16
}
