package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"

	"github.com/egoist/mygo"
	"github.com/jcdiv47/memos-ios/app/memos"
)

// session is what signing in keeps: the server, the token and who it is.
type session struct {
	Server string     `json:"server"`
	Token  string     `json:"token"`
	User   memos.User `json:"user"`
}

const secretKey = "session"

// dataDir is where the app keeps its files: the cache of memos and, where
// the system has no credential store, the session.
func dataDir() string {
	if dir := os.Getenv("MEMOS_DATA_DIR"); dir != "" {
		os.MkdirAll(dir, 0o700)
		return dir
	}
	dir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil || dir == "" {
		dir = filepath.Join(os.TempDir(), "memos-mygo")
	}
	os.MkdirAll(dir, 0o700)
	return dir
}

// devSession is the session the environment gives a development build, for
// tests and screenshots: MEMOS_DEV_SERVER and MEMOS_DEV_TOKEN. It is never
// stored, so it touches no Keychain.
func devSession() (session, bool) {
	server, token := os.Getenv("MEMOS_DEV_SERVER"), os.Getenv("MEMOS_DEV_TOKEN")
	if server == "" || token == "" {
		return session{}, false
	}
	return session{Server: memos.NormalizeServer(server), Token: token}, true
}

// loadSession returns the session stored, if any.
func loadSession() (session, bool) {
	if s, ok := devSession(); ok {
		return s, true
	}
	if os.Getenv("MEMOS_DEV_RESET") != "" {
		clearSession()
		return session{}, false
	}
	data, err := mygo.Secrets.Get(secretKey)
	if err != nil {
		data, err = os.ReadFile(filepath.Join(dataDir(), "session.json"))
	}
	if err != nil {
		return session{}, false
	}
	var s session
	if json.Unmarshal(data, &s) != nil || s.Server == "" || s.Token == "" {
		return session{}, false
	}
	return s, true
}

// saveSession keeps the session in the system's credential store, or in a
// file only the user reads where there is none.
func saveSession(s session) error {
	if _, ok := devSession(); ok {
		return nil
	}
	data, err := json.Marshal(s)
	if err != nil {
		return err
	}
	if err := mygo.Secrets.Set(secretKey, data); err == nil {
		os.Remove(filepath.Join(dataDir(), "session.json"))
		return nil
	} else if !errors.Is(err, errors.ErrUnsupported) {
		// A store that refused: fall back to the file all the same.
	}
	return os.WriteFile(filepath.Join(dataDir(), "session.json"), data, 0o600)
}

func clearSession() {
	mygo.Secrets.Delete(secretKey)
	os.Remove(filepath.Join(dataDir(), "session.json"))
	os.Remove(filepath.Join(dataDir(), "timeline.json"))
}

// The first page of the timeline is kept on disk, so the app opens on what
// it showed last, offline too.

type cachedTimeline struct {
	Server string       `json:"server"`
	User   string       `json:"user"`
	Memos  []memos.Memo `json:"memos"`
}

func loadTimelineCache(server, user string) []memos.Memo {
	data, err := os.ReadFile(filepath.Join(dataDir(), "timeline.json"))
	if err != nil {
		return nil
	}
	var c cachedTimeline
	if json.Unmarshal(data, &c) != nil || c.Server != server || c.User != user {
		return nil
	}
	return c.Memos
}

func saveTimelineCache(server, user string, ms []memos.Memo) {
	if len(ms) > 60 {
		ms = ms[:60]
	}
	data, err := json.Marshal(cachedTimeline{Server: server, User: user, Memos: ms})
	if err != nil {
		return
	}
	tmp := filepath.Join(dataDir(), "timeline.json.tmp")
	if os.WriteFile(tmp, data, 0o600) == nil {
		os.Rename(tmp, filepath.Join(dataDir(), "timeline.json"))
	}
}
