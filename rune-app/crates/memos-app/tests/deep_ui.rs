//! Deep UI review: headless reproductions of UI-layer bugs. Each test runs against its own
//! on-device library in a private data directory (serialized, since the data directory is
//! process-wide).

use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use memos_app::{Session, State};
use rune::{Env, Runtime, TextEdit};

static LOCK: Mutex<()> = Mutex::new(());

fn data_dir() -> &'static std::path::Path {
    static DIR: OnceLock<tempfile::TempDir> = OnceLock::new();
    DIR.get_or_init(|| {
        let d = tempfile::tempdir().unwrap();
        unsafe {
            std::env::set_var("MEMOS_DATA_DIR", d.path());
            std::env::set_var("MEMOS_MEMORY_CREDENTIALS", "1");
        }
        d
    })
    .path()
}

fn wait(rt: &mut Runtime<State>, what: &str, done: impl Fn(&State) -> bool) {
    let start = Instant::now();
    rt.frame(0.0);
    while !done(&rt.state) {
        assert!(start.elapsed() < Duration::from_secs(20), "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(20));
        rt.frame(1.0 / 60.0);
    }
    rt.frame(1.0 / 60.0);
}

/// A fresh on-device library with `memos` written into it.
fn library(size: (f32, f32), memos: &[&str]) -> (MutexGuard<'static, ()>, Runtime<State>) {
    let guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = data_dir();
    let _ = std::fs::remove_dir_all(dir);
    std::fs::create_dir_all(dir).unwrap();
    let mut rt = memos_app::app().headless_runtime_with_on_ready(size, Env::new(false, 2.0));
    wait(&mut rt, "sign-in", |s| matches!(s.session, Session::SignedOut));
    rt.click("on-device");
    wait(&mut rt, "library", |s| matches!(s.session, Session::Open(_)));
    for m in memos {
        rt.update(|s, _| {
            s.composer.edit = TextEdit::new(*m);
            s.save_composer();
        });
        rt.frame(1.0 / 60.0);
    }
    rt.frame(1.0 / 60.0);
    (guard, rt)
}

fn name_of(rt: &Runtime<State>, content_prefix: &str) -> (String, String) {
    let st = rt.state.store().unwrap();
    let m = st.own.values().find(|m| m.content.starts_with(content_prefix)).expect("memo");
    (m.name.clone(), m.uid().to_string())
}

/// The key of the first live element whose label or text is `label`, under `within` if given.
fn key_with_label(rt: &Runtime<State>, label: &str, role: Option<&str>) -> Option<String> {
    rt.elements()
        .into_iter()
        .filter(|e| !e.exiting)
        .filter(|e| role.is_none_or(|r| e.role == r))
        .find(|e| e.label.as_deref() == Some(label) || e.text.as_deref() == Some(label))
        .map(|e| e.path)
}


fn key(k: rune::Key) -> rune::KeyEvent {
    rune::KeyEvent { key: k, mods: Default::default() }
}

fn cmd(c: char) -> rune::KeyEvent {
    rune::KeyEvent { key: rune::Key::Command(c), mods: rune::Mods { cmd: true, ..Default::default() } }
}

fn type_text(rt: &mut Runtime<State>, t: &str) {
    rt.key(key(rune::Key::Text(t.into())));
    rt.frame(1.0 / 60.0);
}

/// Opens the memo's actions menu and picks `item`.
fn pick(rt: &mut Runtime<State>, uid: &str, item: &str) {
    rt.click(&format!("menu-{uid}-trigger"));
    let path = key_with_label(rt, item, None).unwrap_or_else(|| panic!("menu item {item:?}"));
    rt.click(&path);
}

#[test]
fn delete_from_detail_shows_confirmation() {
    let (_g, mut rt) = library((1080.0, 720.0), &["Delete me from the detail screen"]);
    let (name, uid) = name_of(&rt, "Delete me");
    rt.click(&format!("memo-{uid}"));
    assert_eq!(rt.state.detail.as_deref(), Some(name.as_str()), "tapping the card opens it");
    pick(&mut rt, &uid, "Delete");
    assert_eq!(rt.state.confirm_delete.as_deref(), Some(name.as_str()));
    assert!(rt.find("delete-confirm").is_some(), "Delete on the detail screen asks for confirmation");
}

#[test]
fn stale_delete_confirmation_pops_up_after_leaving_detail() {
    let (_g, mut rt) = library((1080.0, 720.0), &["Stale confirmation"]);
    let (_, uid) = name_of(&rt, "Stale");
    rt.click(&format!("memo-{uid}"));
    pick(&mut rt, &uid, "Delete");
    // Nothing visible happened, so the person goes back to the timeline...
    rt.click("back");
    // ...where a confirmation they never asked for now appears.
    assert!(rt.find("delete-confirm").is_none(), "no stale delete dialog on the timeline");
}

#[test]
fn task_checkbox_in_list_toggles_without_opening_detail() {
    let (_g, mut rt) = library((1080.0, 720.0), &["- [ ] buy milk"]);
    let (name, uid) = name_of(&rt, "- [ ] buy");
    rt.click(&format!("memo-{uid}-body/b0/i0"));
    let content = rt.state.store().unwrap().own[&name].content.clone();
    assert!(content.starts_with("- [x]"), "checkbox toggles: {content:?}");
    assert_eq!(rt.state.detail, None, "ticking a task doesn't also open the memo");
}

#[test]
fn return_inserts_newline_in_composer() {
    let (_g, mut rt) = library((1080.0, 720.0), &[]);
    rt.click("composer");
    type_text(&mut rt, "first line");
    rt.key(key(rune::Key::Enter));
    rt.frame(1.0 / 60.0);
    type_text(&mut rt, "second line");
    assert_eq!(rt.state.composer.edit.text, "first line\nsecond line", "Return starts a new line in a memo");
}

#[test]
fn return_inserts_newline_in_editor() {
    let (_g, mut rt) = library((1080.0, 720.0), &["edit me"]);
    let (_, uid) = name_of(&rt, "edit me");
    pick(&mut rt, &uid, "Edit");
    assert!(rt.state.editor.is_some());
    rt.key(key(rune::Key::End));
    rt.key(key(rune::Key::Enter));
    rt.frame(1.0 / 60.0);
    type_text(&mut rt, "more");
    let text = rt.state.editor.as_ref().map(|e| e.edit.text.clone()).unwrap_or_default();
    assert_eq!(text, "edit me\nmore", "Return starts a new line while editing");
}

#[test]
fn cmd_return_saves_composer() {
    let (_g, mut rt) = library((1080.0, 720.0), &[]);
    rt.click("composer");
    type_text(&mut rt, "saved with the keyboard");
    rt.key(rune::KeyEvent { key: rune::Key::Enter, mods: rune::Mods { cmd: true, ..Default::default() } });
    rt.frame(1.0 / 60.0);
    assert_eq!(rt.state.store().unwrap().own.len(), 1);
}

#[test]
fn cmd_n_focuses_composer() {
    let (_g, mut rt) = library((1080.0, 720.0), &[]);
    rt.key(cmd('n'));
    rt.frame(1.0 / 60.0);
    rt.frame(1.0 / 60.0);
    type_text(&mut rt, "typed after cmd-n");
    assert_eq!(rt.state.composer.edit.text, "typed after cmd-n", "⌘N puts the caret in the composer");
}

#[test]
fn cmd_f_focuses_search() {
    let (_g, mut rt) = library((1080.0, 720.0), &[]);
    rt.key(cmd('f'));
    rt.frame(1.0 / 60.0);
    rt.frame(1.0 / 60.0);
    type_text(&mut rt, "needle");
    assert_eq!(rt.state.search.text, "needle", "⌘F puts the caret in search");
}

#[test]
fn editor_focus_cancel_back_escape_ok() {
    let (_g, mut rt) = library((1080.0, 720.0), &["focus me"]);
    let (_, uid) = name_of(&rt, "focus me");
    pick(&mut rt, &uid, "Edit");
    rt.frame(1.0 / 60.0);
    type_text(&mut rt, "X");
    let text = rt.state.editor.as_ref().map(|e| e.edit.text.clone()).unwrap_or_default();
    assert!(text.contains('X'), "the editor has focus when it opens: {text:?}");
    rt.click("edit-cancel");
    assert!(rt.state.editor.is_none());
    pick(&mut rt, &uid, "Edit");
    rt.click("back");
    assert!(rt.state.editor.is_none() && rt.state.detail.is_none());
    pick(&mut rt, &uid, "Edit");
    // The first Escape leaves the field, the second cancels editing, the third closes the memo.
    for _ in 0..2 {
        rt.key(key(rune::Key::Escape));
        rt.frame(1.0 / 60.0);
    }
    assert!(rt.state.editor.is_none(), "Escape cancels editing");
    rt.key(key(rune::Key::Escape));
    rt.frame(1.0 / 60.0);
    assert!(rt.state.detail.is_none(), "Escape again closes the memo");
}

#[test]
fn menu_toggles_closed_from_trigger() {
    let (_g, mut rt) = library((1080.0, 720.0), &["menu toggle"]);
    let (_, uid) = name_of(&rt, "menu toggle");
    rt.click(&format!("menu-{uid}-trigger"));
    assert_eq!(rt.state.menu.as_deref(), Some(format!("menu-{uid}").as_str()));
    assert!(key_with_label(&rt, "Delete", None).is_some());
    // A second press on the trigger closes it (it's under the scrim, so the scrim closes it).
    rt.click(&format!("menu-{uid}-trigger"));
    assert_eq!(rt.state.menu, None, "the trigger closes its open menu");
    assert_eq!(rt.state.detail, None, "closing the menu doesn't open the memo");
}

#[test]
fn opening_menu_does_not_open_detail() {
    let (_g, mut rt) = library((1080.0, 720.0), &["menu inside card"]);
    let (_, uid) = name_of(&rt, "menu inside");
    rt.click(&format!("menu-{uid}-trigger"));
    assert_eq!(rt.state.detail, None, "the More button doesn't also open the memo");
}

#[test]
fn show_more_pages() {
    let many: Vec<String> = (0..55).map(|i| format!("memo number {i}")).collect();
    let refs: Vec<&str> = many.iter().map(String::as_str).collect();
    let (_g, mut rt) = library((1080.0, 720.0), &refs);
    assert!(rt.find("show-more").is_some());
    assert!(rt.accessibility_action("show-more", rune::accesskit::Action::Click, None));
    rt.frame(1.0 / 60.0);
    assert_eq!(rt.state.limit, 100);
    assert!(rt.find("show-more").is_none());
}

#[test]
fn appearance_dark_applies_to_the_palette() {
    let (_g, mut rt) = library((1080.0, 720.0), &[]);
    // System appearance is light (Env::new(false, ..)).
    let paper = |rt: &Runtime<State>| rt.elements().into_iter().find(|e| e.key.as_deref() == Some("main")).map(|e| e.fill);
    let light = paper(&rt);
    rt.update(|s, _| s.go(memos_app::Route::Settings));
    rt.frame(1.0 / 60.0);
    let dark_seg = key_with_label(&rt, "Dark", None).expect("Dark segment");
    rt.click(&dark_seg);
    assert_eq!(rt.state.appearance, "dark");
    rt.frame(1.0 / 60.0);
    let after = paper(&rt);
    let _ = std::fs::remove_file(data_dir().join("settings.json"));
    assert_ne!(light, after, "choosing Dark repaints the app dark");
}

#[test]
fn cmd_f_from_detail_focuses_search() {
    let (_g, mut rt) = library((1080.0, 720.0), &["open me then search"]);
    let (_, uid) = name_of(&rt, "open me");
    rt.click(&format!("memo-{uid}"));
    assert!(rt.state.detail.is_some());
    rt.key(cmd('f'));
    rt.frame(1.0 / 60.0);
    rt.frame(1.0 / 60.0);
    type_text(&mut rt, "needle");
    assert_eq!(rt.state.search.text, "needle", "⌘F from an open memo goes to search");
}

#[test]
fn cmd_n_from_settings_focuses_composer() {
    let (_g, mut rt) = library((1080.0, 720.0), &[]);
    rt.update(|s, _| s.go(memos_app::Route::Settings));
    rt.frame(1.0 / 60.0);
    rt.key(cmd('n'));
    rt.frame(1.0 / 60.0);
    rt.frame(1.0 / 60.0);
    type_text(&mut rt, "from settings");
    assert_eq!(rt.state.composer.edit.text, "from settings", "⌘N from Settings puts the caret in the composer");
}

#[test]
fn editor_cmd_return_saves_without_panic() {
    let (_g, mut rt) = library((1080.0, 720.0), &["save me"]);
    let (name, uid) = name_of(&rt, "save me");
    pick(&mut rt, &uid, "Edit");
    rt.key(key(rune::Key::End));
    type_text(&mut rt, "!");
    rt.key(rune::KeyEvent { key: rune::Key::Enter, mods: rune::Mods { cmd: true, ..Default::default() } });
    rt.frame(1.0 / 60.0);
    rt.frame(1.0 / 60.0);
    assert!(rt.state.editor.is_none());
    assert_eq!(rt.state.store().unwrap().own[&name].content, "save me!");
}

// MARK: Server (MEMOS_TEST_SERVER=http://localhost:5230)

fn server_library(size: (f32, f32)) -> Option<(MutexGuard<'static, ()>, Runtime<State>)> {
    let server = std::env::var("MEMOS_TEST_SERVER").ok()?;
    let guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = data_dir();
    let _ = std::fs::remove_dir_all(dir);
    std::fs::create_dir_all(dir).unwrap();
    let mut rt = memos_app::app().headless_runtime_with_on_ready(size, Env::new(false, 2.0));
    wait(&mut rt, "sign-in", |s| matches!(s.session, Session::SignedOut));
    rt.update(|s, _| {
        s.sign_in.server = TextEdit::new(server.clone());
        s.sign_in.username = TextEdit::new("you");
        s.sign_in.password = TextEdit::new("memos-dev");
        s.submit_sign_in();
    });
    wait(&mut rt, "signed in", |s| matches!(s.session, Session::Open(_)));
    wait(&mut rt, "first sync", |s| s.store().is_some_and(|st| st.state.last_sync_at.is_some() && !st.profile.spaces.is_empty()));
    Some((guard, rt))
}

#[test]
fn server_on_device_during_sign_in_is_overridden() {
    let Ok(server) = std::env::var("MEMOS_TEST_SERVER") else { return };
    let _g = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let dir = data_dir();
    let _ = std::fs::remove_dir_all(dir);
    std::fs::create_dir_all(dir).unwrap();
    let mut rt = memos_app::app().headless_runtime_with_on_ready((1080.0, 720.0), Env::new(false, 2.0));
    wait(&mut rt, "sign-in", |s| matches!(s.session, Session::SignedOut));
    rt.update(|s, _| {
        s.sign_in.server = TextEdit::new(server.clone());
        s.sign_in.username = TextEdit::new("you");
        s.sign_in.password = TextEdit::new("memos-dev");
    });
    rt.frame(1.0 / 60.0);
    rt.click("signin");
    assert!(rt.state.sign_in.busy);
    // While it signs in, "Use on this device" is still live; the person picks it.
    rt.click("on-device");
    assert!(rt.state.is_on_device());
    rt.update(|s, _| s.go(memos_app::Route::Settings));
    wait(&mut rt, "sign-in finishes", |s| !s.sign_in.busy);
    assert!(rt.state.is_on_device(), "the library the person chose stays open");
    assert_eq!(rt.state.route, memos_app::Route::Settings, "and they stay where they were");
}

#[test]
fn server_space_chip_selects_space_not_detail() {
    let Some((_g, mut rt)) = server_library((1080.0, 720.0)) else { return };
    // Needs a seeded memo in a Space; the shared dev server may not have one right now.
    let has = |s: &State| s.store().is_some_and(|st| st.own.values().any(|m| m.space.is_some() && !m.is_archived()));
    for _ in 0..100 {
        if has(&rt.state) {
            break;
        }
        std::thread::sleep(Duration::from_millis(20));
        rt.frame(1.0 / 60.0);
    }
    if !has(&rt.state) {
        eprintln!("skipped: no memo in a Space on the server");
        return;
    }
    let (uid, content, space) = {
        let st = rt.state.store().unwrap();
        let m = st.own.values().find(|m| m.space.is_some() && !m.is_archived()).cloned();
        drop(st);
        let m = m.expect("seeded memo in a Space");
        (m.uid().to_string(), m.content.lines().next().unwrap().to_string(), m.space.clone())
    };
    rt.update(|s, _| s.search = TextEdit::new(content.clone()));
    rt.frame(1.0 / 60.0);
    rt.click(&format!("space-chip-{uid}"));
    assert_eq!(rt.state.detail, None, "the Space chip doesn't open the memo");
    assert_eq!(rt.state.space, space, "the Space chip shows that Space");
}

fn tap(rt: &mut Runtime<State>, key: &str, t: &mut f64) {
    let (x, y) = rt.find(key).unwrap_or_else(|| panic!("no {key}"));
    rt.touch(1, rune::TouchPhase::Started, x, y, *t);
    *t += 0.08;
    rt.frame(0.08);
    rt.touch(1, rune::TouchPhase::Ended, x, y, *t);
    for _ in 0..30 {
        *t += 1.0 / 60.0;
        rt.frame(1.0 / 60.0);
    }
}

fn first_own(rt: &Runtime<State>) -> String {
    let st = rt.state.store().unwrap();
    st.memos(&memos_core::MemoQuery::new(memos_core::Scope::Mine)).first().map(|m| m.uid().to_string()).unwrap()
}

/// On iPhone and iPad (touch), tapping "Visibility: …" or "Move to Space" must open the submenu.
#[test]
fn server_visibility_submenu_opens_on_tap() {
    let Some((_g, mut rt)) = server_library((393.0, 852.0)) else { return };
    rt.set_touch_controls(true);
    let uid = first_own(&rt);
    let mut t = 10.0;
    tap(&mut rt, &format!("menu-{uid}-trigger"), &mut t);
    assert_eq!(rt.state.menu.as_deref(), Some(format!("menu-{uid}").as_str()), "tap opens the actions menu");
    tap(&mut rt, &format!("menu-{uid}-visibility"), &mut t);
    assert_eq!(rt.state.submenu.as_deref(), Some("visibility"), "tapping Visibility opens its submenu");
}

#[test]
fn server_space_submenu_opens_on_click() {
    let Some((_g, mut rt)) = server_library((1080.0, 720.0)) else { return };
    let uid = first_own(&rt);
    rt.click(&format!("menu-{uid}-trigger"));
    rt.click(&format!("menu-{uid}-space"));
    rt.frame(0.5);
    assert_eq!(rt.state.submenu.as_deref(), Some("space"), "clicking Move to Space opens its submenu");
}

/// Control: resting the mouse on the row does open it (desktop hover path).
#[test]
fn server_visibility_submenu_opens_on_hover() {
    let Some((_g, mut rt)) = server_library((1080.0, 720.0)) else { return };
    let uid = first_own(&rt);
    rt.click(&format!("menu-{uid}-trigger"));
    let (x, y) = rt.find(&format!("menu-{uid}-visibility")).unwrap();
    rt.pointer_move(x, y);
    for _ in 0..30 {
        rt.frame(1.0 / 60.0);
    }
    assert_eq!(rt.state.submenu.as_deref(), Some("visibility"));
    let public = key_with_label(&rt, "Public", None).expect("Public in the submenu");
    rt.click(&public);
    assert_eq!(rt.state.menu, None);
}

/// iPad: the wide layout (SplitView) never applies `Cx::safe_area`, so the toolbar and sidebar sit
/// under the status bar and the sidebar footer under the home indicator.
#[test]
fn ipad_wide_layout_respects_safe_area() {
    let (_g, mut rt) = library((834.0, 1194.0), &["safe area"]);
    rt.set_safe_area([24.0, 0.0, 20.0, 0.0]);
    rt.frame(1.0 / 60.0);
    rt.frame(1.0 / 60.0);
    let rect = |rt: &Runtime<State>, key: &str| rt.elements().into_iter().find(|e| e.key.as_deref() == Some(key)).map(|e| e.rect).unwrap();
    let memos = rect(&rt, "nav-memos");
    let settings = rect(&rt, "nav-settings");
    // The toolbar's title and sidebar toggle: drawn things starting above the status bar line.
    let under_status_bar: Vec<_> = rt
        .elements()
        .into_iter()
        .filter(|e| (e.text.is_some() || e.role == "button" || e.role == "icon") && e.rect[1] < 24.0 && e.rect[3] > 0.0)
        .map(|e| (e.path, e.rect))
        .collect();
    println!("nav-memos {memos:?} nav-settings {settings:?} under status bar {under_status_bar:#?}");
    assert!(under_status_bar.is_empty(), "nothing interactive under the status bar: {under_status_bar:?}");
    assert!(memos[1] >= 24.0, "first sidebar row clears the status bar: {memos:?}");
    assert!(settings[1] + settings[3] <= 1194.0 - 20.0, "sidebar footer clears the home indicator: {settings:?}");
}


/// Links in a memo open (the SwiftUI app hands them to the system; `#tag` opens the tag).
#[test]
fn links_in_memo_are_clickable() {
    let (_g, mut rt) = library((1080.0, 720.0), &["Read [the docs](https://usememos.com/docs) later"]);
    let (_, uid) = name_of(&rt, "Read");
    rt.click(&format!("memo-{uid}"));
    rt.frame(1.0 / 60.0);
    // The AccessKit tree (what VoiceOver sees); the compact `a11y_json` has no role names.
    let a11y = rt.accessibility_json().to_string();
    let links = a11y.matches("\"link\"").count();
    println!("link nodes in a11y tree: {links}");
    assert!(links > 0, "the memo's link is a link (focusable, pressable), not styled text");
}

