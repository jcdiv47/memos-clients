//! Runs against a real server, current or 0.31:
//! `MEMOS_TEST_SERVER=http://localhost:5230 cargo test -p memos-core --test server`.
//! Expects the admin from `scripts/seed_dev_server.py` (`you` / `memos-dev`) and creates a fresh
//! user per test. Skipped when the variable isn't set.

use std::sync::{Arc, Mutex};

use memos_core::sync::sync_blocking;
use memos_core::*;
use serde_json::{Value, json};

fn server() -> Option<String> {
    std::env::var("MEMOS_TEST_SERVER").ok()
}

fn client(url: &str) -> Arc<Client> {
    let c = Client::new(url, Arc::new(MemoryCredentialStore::default()), || {});
    c.detect_dialect().unwrap().expect("server speaks Memos");
    Arc::new(c)
}

struct Account {
    client: Arc<Client>,
    store: SharedStore,
    user: String,
    _dir: tempfile::TempDir,
}

fn account(url: &str) -> Account {
    let admin = client(url);
    admin.sign_in_password("you", "memos-dev").unwrap();
    let username = format!("t{}", generate_resource_id().to_lowercase().chars().take(10).collect::<String>());
    admin
        .call::<Value>(
            "UserService/CreateUser",
            &json!({"user": {"username": username, "password": "memos-dev", "role": "USER", "state": "NORMAL"}}),
        )
        .unwrap();
    let client = client(url);
    let user = client.sign_in_password(&username, "memos-dev").unwrap();
    let dir = tempfile::tempdir().unwrap();
    let store = MemoStore::load(AccountLocation::server(dir.path(), url, &user.name));
    Account { client, store: Arc::new(Mutex::new(store)), user: user.name, _dir: dir }
}

fn other_device(url: &str, a: &Account) -> Arc<Client> {
    let c = client(url);
    c.sign_in_password(last_segment(&a.user), "memos-dev").unwrap();
    c
}

fn server_memo(c: &Client, name: &str) -> ApiResult<Memo> {
    c.call("MemoService/GetMemo", &json!({"name": name}))
}

#[test]
fn offline_memo_uploads_with_its_id_and_edits_follow() {
    let Some(url) = server() else { return };
    let a = account(&url);
    let name = a.store.lock().unwrap().create(MemoDraft { content: "Written on a plane #travel".into(), ..Default::default() });
    let status = sync_blocking(a.client.clone(), a.store.clone(), true);
    assert_eq!(status.last_error, None);
    assert!(a.store.lock().unwrap().state.outbox.is_empty());
    let remote = server_memo(&a.client, &name).unwrap();
    assert_eq!(remote.content, "Written on a plane #travel");
    assert_eq!(remote.tags, vec!["travel"]);

    // Edit, pin, archive.
    {
        let mut s = a.store.lock().unwrap();
        s.set_content(&name, "Landed #travel".into());
        s.set_pinned(&name, true);
    }
    sync_blocking(a.client.clone(), a.store.clone(), false);
    let remote = server_memo(&a.client, &name).unwrap();
    assert_eq!(remote.content, "Landed #travel");
    assert!(remote.pinned);

    a.store.lock().unwrap().set_archived(&name, true);
    sync_blocking(a.client.clone(), a.store.clone(), false);
    assert!(server_memo(&a.client, &name).unwrap().is_archived());

    a.store.lock().unwrap().delete(&name);
    sync_blocking(a.client.clone(), a.store.clone(), false);
    assert!(server_memo(&a.client, &name).is_err());
}

#[test]
fn pulls_changes_from_another_device_and_finds_deletions() {
    let Some(url) = server() else { return };
    let a = account(&url);
    let other = other_device(&url, &a);
    let made: Memo = other
        .call("MemoService/CreateMemo", &json!({"memo": {"content": "from the laptop", "visibility": "PRIVATE", "state": "NORMAL"}}))
        .unwrap();
    sync_blocking(a.client.clone(), a.store.clone(), false);
    assert_eq!(a.store.lock().unwrap().own[&made.name].content, "from the laptop");

    other.call::<Value>("MemoService/DeleteMemo", &json!({"name": made.name})).unwrap();
    sync_blocking(a.client.clone(), a.store.clone(), true);
    assert!(!a.store.lock().unwrap().own.contains_key(&made.name));
}

#[test]
fn text_changed_on_both_sides_splits_into_a_copy() {
    let Some(url) = server() else { return };
    let a = account(&url);
    let name = a.store.lock().unwrap().create(MemoDraft { content: "original".into(), ..Default::default() });
    sync_blocking(a.client.clone(), a.store.clone(), true);

    let other = other_device(&url, &a);
    other
        .call::<Memo>("MemoService/UpdateMemo", &json!({"memo": {"name": name, "content": "laptop edit"}, "updateMask": "content,updateTime"}))
        .unwrap();
    a.store.lock().unwrap().set_content(&name, "phone edit".into());
    sync_blocking(a.client.clone(), a.store.clone(), false);

    let s = a.store.lock().unwrap();
    assert_eq!(s.own[&name].content, "laptop edit");
    let copy = s.conflict_counterpart(&name).expect("conflict recorded").to_string();
    assert_eq!(s.own[&copy].content, "phone edit");
    assert!(s.state.outbox.is_empty());
}

#[test]
fn attachment_uploads_before_its_memo() {
    let Some(url) = server() else { return };
    let a = account(&url);
    let name = {
        let mut s = a.store.lock().unwrap();
        let attachment = s.stage_upload(b"hello attachment", "note.txt", "text/plain").unwrap();
        s.create(MemoDraft { content: "with a file".into(), attachments: vec![attachment], ..Default::default() })
    };
    let status = sync_blocking(a.client.clone(), a.store.clone(), false);
    assert_eq!(status.last_error, None);
    let remote = server_memo(&a.client, &name).unwrap();
    assert_eq!(remote.attachments.len(), 1);
    assert_eq!(remote.attachments[0].filename, "note.txt");
    let url = a.client.attachment_url(&remote.attachments[0], false);
    assert_eq!(a.client.download(&url, true).unwrap(), b"hello attachment");
}

#[test]
fn links_and_backlinks() {
    let Some(url) = server() else { return };
    let a = account(&url);
    let (target, source) = {
        let mut s = a.store.lock().unwrap();
        let target = s.create(MemoDraft { content: "target".into(), ..Default::default() });
        let source = s.create(MemoDraft { content: "source".into(), references: vec![target.clone()], ..Default::default() });
        (target, source)
    };
    sync_blocking(a.client.clone(), a.store.clone(), false);
    sync_blocking(a.client.clone(), a.store.clone(), false);
    let remote = server_memo(&a.client, &source).unwrap();
    assert_eq!(remote.references(), vec![target.clone()]);
    assert_eq!(a.store.lock().unwrap().own[&target].referenced_by(), vec![source]);
}

#[test]
fn profile_and_everyone_feed() {
    let Some(url) = server() else { return };
    let a = account(&url);
    sync_blocking(a.client.clone(), a.store.clone(), true);
    let s = a.store.lock().unwrap();
    assert_eq!(s.profile.user.as_ref().unwrap().name, a.user);
    assert!(s.profile.instance.is_some());
}
