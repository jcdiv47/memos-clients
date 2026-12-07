//! Drives the real app headlessly. The on-device part always runs; the server part runs with
//! `MEMOS_TEST_SERVER=http://localhost:5230` (seeded by `scripts/seed_dev_server.py`).

use std::time::{Duration, Instant};

use memos_app::{Route, Session, State};
use rune::{Env, Runtime, TextEdit};

fn runtime(size: (f32, f32)) -> Runtime<State> {
    memos_app::app().headless_runtime_with_on_ready(size, Env::new(false, 2.0))
}

/// Runs frames until `done` holds, letting background threads land their updates.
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

fn memo_count(s: &State) -> usize {
    s.store().map(|st| st.own.values().filter(|m| !m.is_archived()).count()).unwrap_or(0)
}

#[test]
fn app_end_to_end() {
    let dir = tempfile::tempdir().unwrap();
    // One test function, set before any thread reads it. Headless runtimes keep credentials in
    // Rune's process-wide memory store, never the Keychain.
    unsafe {
        std::env::set_var("MEMOS_DATA_DIR", dir.path());
    }

    // A fresh install lands on sign-in.
    let mut rt = runtime((1080.0, 720.0));
    wait(&mut rt, "sign-in", |s| matches!(s.session, Session::SignedOut));
    assert!(rt.find("signin").is_some());

    // On-device library: write, tick a task, archive, all locally.
    rt.click("on-device");
    wait(&mut rt, "library", |s| matches!(s.session, Session::Open(_)));
    rt.update(|s, _| s.composer.edit = TextEdit::new("- [ ] buy milk #home"));
    rt.frame(1.0 / 60.0);
    rt.click("save");
    wait(&mut rt, "memo", |s| memo_count(s) == 1);
    let name = rt.state.store().unwrap().own.keys().next().unwrap().clone();
    assert_eq!(rt.state.store().unwrap().own[&name].tags, vec!["home"]);
    rt.update(|s, _| s.toggle_task_at(&name, "- [ ] buy milk #home", 2));
    rt.frame(1.0 / 60.0);
    assert!(rt.state.store().unwrap().own[&name].content.starts_with("- [x]"));
    rt.update(|s, _| s.go(Route::Tags));
    rt.frame(1.0 / 60.0);
    assert!(rt.find("tagchip-home").is_some());
    rt.update(|s, _| s.sign_out());
    rt.frame(1.0 / 60.0);

    // The on-device library survives closing and reopens with its memo.
    let mut rt = runtime((393.0, 852.0));
    wait(&mut rt, "sign-in", |s| matches!(s.session, Session::SignedOut));
    rt.click("on-device");
    wait(&mut rt, "library", |s| memo_count(s) == 1);
    rt.update(|s, _| s.sign_out());
    rt.frame(1.0 / 60.0);

    let Ok(server) = std::env::var("MEMOS_TEST_SERVER") else { return };

    // Server: sign in, see the seeded memos, write one and find it on the server.
    let mut rt = runtime((1080.0, 720.0));
    wait(&mut rt, "sign-in", |s| matches!(s.session, Session::SignedOut));
    rt.update(|s, _| {
        s.sign_in.server = TextEdit::new(server.clone());
        s.sign_in.username = TextEdit::new("you");
        s.sign_in.password = TextEdit::new("memos-dev");
    });
    rt.frame(1.0 / 60.0);
    rt.click("signin");
    wait(&mut rt, "signed in", |s| matches!(s.session, Session::Open(_)));
    wait(&mut rt, "first sync", |s| s.store().is_some_and(|st| st.state.last_sync_at.is_some()));
    let before = memo_count(&rt.state);
    assert!(before > 0, "seeded memos arrive");

    let content = format!("Written in the Rune app {}", memos_core::generate_resource_id());
    rt.update(|s, _| s.composer.edit = TextEdit::new(content.clone()));
    rt.frame(1.0 / 60.0);
    rt.click("save");
    wait(&mut rt, "upload", |s| memo_count(s) == before + 1 && s.store().is_some_and(|st| st.state.outbox.is_empty()));

    let client = rt.state.account().unwrap().client().unwrap().clone();
    #[derive(serde::Deserialize, Default)]
    #[serde(default)]
    struct List {
        memos: Vec<memos_core::Memo>,
    }
    let list: List = client
        .call("MemoService/ListMemos", &serde_json::json!({"pageSize": 50, "filter": "creator == \"users/you\""}))
        .unwrap();
    let created = list.memos.into_iter().find(|m| m.content == content).expect("memo reached the server");

    // Spaces: switch, write into one, move a memo out, and remember the choice.
    let spaces: Vec<String> = rt.state.store().unwrap().profile.spaces.iter().map(|sp| sp.name.clone()).collect();
    assert!(spaces.len() >= 2, "the seed makes Spaces");
    let (first, second) = (spaces[0].clone(), spaces[1].clone());
    let f = first.clone();
    rt.update(move |s, _| s.select_space(Some(f.clone())));
    rt.frame(1.0 / 60.0);
    let shown = |s: &State| {
        let q = memos_core::MemoQuery { space: s.space.clone(), ..memos_core::MemoQuery::new(memos_core::Scope::Mine) };
        s.store().unwrap().memos(&q).iter().map(|m| m.space.clone()).collect::<Vec<_>>()
    };
    assert!(shown(&rt.state).iter().all(|sp| sp.as_deref() == Some(first.as_str())), "only the Space's memos");
    assert!(rt.find(&format!("space-{}", memos_core::last_segment(&first))).is_some(), "sidebar lists Spaces");
    let in_space = format!("Into a Space {}", memos_core::generate_resource_id());
    rt.update(|s, _| s.composer.edit = TextEdit::new(in_space.clone()));
    rt.frame(1.0 / 60.0);
    rt.click("save");
    wait(&mut rt, "space upload", |s| s.store().is_some_and(|st| st.state.outbox.is_empty() && st.own.values().any(|m| m.content == in_space)));
    let made = rt.state.store().unwrap().own.values().find(|m| m.content == in_space).cloned().unwrap();
    assert_eq!(made.space.as_deref(), Some(first.as_str()));
    let remote: memos_core::Memo = client.call("MemoService/GetMemo", &serde_json::json!({"name": made.name})).unwrap();
    assert_eq!(remote.space.as_deref(), Some(first.as_str()), "the server has it in the Space");
    // Move it to the other Space, then out of every Space.
    let (n2, s2) = (made.name.clone(), second.clone());
    rt.update(move |s, _| s.move_to_space(&n2, Some(s2.clone())));
    wait(&mut rt, "move", |s| s.store().is_some_and(|st| st.state.outbox.is_empty()));
    let remote: memos_core::Memo = client.call("MemoService/GetMemo", &serde_json::json!({"name": made.name})).unwrap();
    assert_eq!(remote.space.as_deref(), Some(second.as_str()));
    let n3 = made.name.clone();
    rt.update(move |s, _| s.move_to_space(&n3, None));
    wait(&mut rt, "move out", |s| s.store().is_some_and(|st| st.state.outbox.is_empty()));
    let remote: memos_core::Memo = client.call("MemoService/GetMemo", &serde_json::json!({"name": made.name})).unwrap();
    assert_eq!(remote.space_name(), None);
    assert_ne!(remote.visibility, memos_core::Visibility::Space, "Space visibility can't outlive the Space");
    let n4 = made.name.clone();
    rt.update(move |s, _| s.delete(&n4));
    wait(&mut rt, "cleanup", |s| s.store().is_some_and(|st| st.state.outbox.is_empty()));
    let restored = {
        let mut again = runtime((393.0, 852.0));
        wait(&mut again, "restore", |s| matches!(s.session, Session::Open(_)));
        assert!(again.find("space-switcher-trigger").is_some(), "iPhone title switches Spaces");
        again.click("space-switcher-trigger");
        again.frame(1.0 / 60.0);
        let space = again.state.space.clone();
        again.update(|s, _| s.select_space(None));
        again.frame(1.0 / 60.0);
        space
    };
    assert_eq!(restored.as_deref(), Some(first.as_str()), "the Space is remembered");

    // Open it, comment, then delete it from the app.
    let n = created.name.clone();
    rt.update(|s, _| s.open_detail(&n));
    wait(&mut rt, "comments", |s| matches!(s.comments.get(&n), Some(memos_app::Load::Ready(_))));
    rt.update(|s, _| s.comment = TextEdit::new("first!"));
    rt.update(|s, _| s.post_comment(&n));
    wait(&mut rt, "comment", |s| matches!(s.comments.get(&n), Some(memos_app::Load::Ready(c)) if c.len() == 1));
    rt.update(|s, _| s.delete(&n));
    wait(&mut rt, "delete", |s| s.store().is_some_and(|st| st.state.outbox.is_empty() && !st.own.contains_key(&n)));
    assert!(client.call::<memos_core::Memo>("MemoService/GetMemo", &serde_json::json!({"name": n})).is_err());
    rt.update(|s, _| s.sign_out());
    rt.frame(1.0 / 60.0);
}
