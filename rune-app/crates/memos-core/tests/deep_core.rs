//! Deep review of the sync core: each test pins down one defect (or one behaviour checked to be
//! right). A failing test here is a finding; see the comment above each test for the sequence.
//!
//! Unit tests run with `cargo test -p memos-core --test deep_core`. Server tests also need
//! `MEMOS_TEST_SERVER=http://localhost:5230` (or the 0.31 server on 5231) and are skipped without
//! it, like tests/server.rs. They expect the admin `you` / `memos-dev` and make a fresh user each.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use memos_core::content::{ContentAnalysis, continue_list, toggle_task};
use memos_core::sync::sync_blocking;
use memos_core::*;
use serde_json::{Value, json};

// MARK: Helpers

fn server() -> Option<String> {
    std::env::var("MEMOS_TEST_SERVER").ok()
}

fn client(url: &str) -> Arc<Client> {
    let c = Client::new(url, Arc::new(MemoryCredentialStore::default()), || {});
    c.detect_dialect().unwrap().expect("server speaks Memos");
    Arc::new(c)
}

/// A fresh user; returns a signed-in client and the user's name.
fn new_user(url: &str) -> (Arc<Client>, String) {
    let admin = client(url);
    admin.sign_in_password("you", "memos-dev").unwrap();
    let username = format!("t{}", generate_resource_id().to_lowercase().chars().take(10).collect::<String>());
    admin
        .call::<Value>(
            "UserService/CreateUser",
            &json!({"user": {"username": username, "password": "memos-dev", "role": "USER", "state": "NORMAL"}}),
        )
        .unwrap();
    let c = client(url);
    let user = c.sign_in_password(&username, "memos-dev").unwrap();
    (c, user.name)
}

struct Account {
    client: Arc<Client>,
    store: SharedStore,
    user: String,
    _dir: tempfile::TempDir,
}

fn account(url: &str) -> Account {
    let (client, user) = new_user(url);
    let dir = tempfile::tempdir().unwrap();
    let store = MemoStore::load(AccountLocation::server(dir.path(), url, &user));
    Account { client, store: Arc::new(Mutex::new(store)), user, _dir: dir }
}

/// The same user signed in on a second device.
fn other_device(url: &str, a: &Account) -> Arc<Client> {
    let c = client(url);
    c.sign_in_password(last_segment(&a.user), "memos-dev").unwrap();
    c
}

fn server_memo(c: &Client, name: &str) -> ApiResult<Memo> {
    c.call("MemoService/GetMemo", &json!({"name": name}))
}

fn sync(a: &Account, full: bool) -> SyncStatus {
    sync_blocking(a.client.clone(), a.store.clone(), full)
}

/// What another process (a share extension, a second app instance) does: exchange the refresh
/// token on the server, rotating it.
fn rotate_on_server(url: &str, dialect: Dialect, refresh: &str) -> String {
    let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).build().into();
    let resp = agent
        .post(&format!("{url}/{}", dialect.route("AuthService/RefreshToken")))
        .header("Content-Type", "application/json")
        .header("Cookie", format!("memos_refresh={refresh}"))
        .send(&b"{}"[..])
        .unwrap();
    assert_eq!(resp.status().as_u16(), 200, "rotation by the other process failed");
    resp.headers()
        .get_all("set-cookie")
        .iter()
        .filter_map(|v| v.to_str().ok())
        .find_map(|l| l.split_once("memos_refresh=").map(|(_, r)| r.split(';').next().unwrap().to_string()))
        .expect("rotated cookie")
}

/// A credential store shared with "another process": `on_load(n, creds)` runs after the n-th
/// load (0 is the one `Client::new` makes) and may change what's stored, as that process would.
struct SharedKeychain {
    creds: Mutex<Option<Credentials>>,
    loads: Mutex<usize>,
    on_load: Mutex<Box<dyn FnMut(usize, &mut Option<Credentials>) + Send>>,
    cleared: Mutex<bool>,
}

impl SharedKeychain {
    fn new(creds: Credentials, on_load: impl FnMut(usize, &mut Option<Credentials>) + Send + 'static) -> Arc<Self> {
        Arc::new(SharedKeychain {
            creds: Mutex::new(Some(creds)),
            loads: Mutex::new(0),
            on_load: Mutex::new(Box::new(on_load)),
            cleared: Mutex::new(false),
        })
    }
}

impl CredentialStore for SharedKeychain {
    fn load(&self) -> Option<Credentials> {
        let n = {
            let mut l = self.loads.lock().unwrap();
            let n = *l;
            *l += 1;
            n
        };
        let mut creds = self.creds.lock().unwrap();
        let returned = creds.clone();
        (self.on_load.lock().unwrap())(n, &mut creds);
        returned
    }

    fn save(&self, credentials: Option<&Credentials>) {
        if credentials.is_none() {
            *self.cleared.lock().unwrap() = true;
        }
        *self.creds.lock().unwrap() = credentials.cloned();
    }
}

// MARK: 1. Data loss and false conflicts (server)

/// Another device removes a memo's attachment (the server deletes an unbound attachment). This
/// device, not having pulled yet, adds a photo and edits the text in one save. UpdateMemo answers
/// NOT_FOUND ("attachment not found") and `upload_update` treats that as "the memo is gone":
/// `remove_missing` drops the memo and every queued change for it. The edit is lost.
#[test]
fn attachment_removed_elsewhere_does_not_lose_the_edit() {
    let Some(url) = server() else { return };
    let a = account(&url);
    let name = {
        let mut s = a.store.lock().unwrap();
        let x = s.stage_upload(b"first file", "first.txt", "text/plain").unwrap();
        s.create(MemoDraft { content: "with a file".into(), attachments: vec![x], ..Default::default() })
    };
    assert_eq!(sync(&a, true).last_error, None);
    assert_eq!(server_memo(&a.client, &name).unwrap().attachments.len(), 1);

    // The laptop removes the file.
    let laptop = other_device(&url, &a);
    laptop
        .call::<Memo>("MemoService/UpdateMemo", &json!({"memo": {"name": name, "attachments": []}, "updateMask": "attachments"}))
        .unwrap();

    // The phone adds a photo and rewrites the text in one save.
    {
        let mut s = a.store.lock().unwrap();
        let y = s.stage_upload(b"second file", "second.txt", "text/plain").unwrap();
        s.update(&name, &[MemoField::Attachments, MemoField::Content], None, |m| {
            m.attachments.push(y);
            m.content = "edited with a photo".into();
        });
    }
    sync(&a, false);

    let local = a.store.lock().unwrap().own.get(&name).map(|m| m.content.clone());
    let remote = server_memo(&a.client, &name).unwrap().content;
    assert!(
        local.as_deref() == Some("edited with a photo") || remote == "edited with a photo",
        "the edit is gone: local={local:?} server={remote:?}"
    );
}

/// The create reached the server but its response was lost (timeout). The person then edits the
/// memo; the edit merges into the queued create. The retry gets ALREADY_EXISTS, fetches the
/// server copy (old text) and `complete` stores it over the local edit, which never uploads.
#[test]
fn create_recovered_after_lost_response_keeps_later_edit() {
    let Some(url) = server() else { return };
    let a = account(&url);
    let name = a.store.lock().unwrap().create(MemoDraft { content: "first draft".into(), ..Default::default() });
    // The first attempt went through; its answer never arrived.
    a.client
        .call::<Memo>(
            "MemoService/CreateMemo",
            &json!({"memo": {"content": "first draft", "visibility": "PRIVATE", "state": "NORMAL"}, "memoId": last_segment(&name)}),
        )
        .unwrap();
    a.store.lock().unwrap().set_content(&name, "second draft".into());
    sync(&a, false);

    let local = a.store.lock().unwrap().own[&name].content.clone();
    let remote = server_memo(&a.client, &name).unwrap().content;
    assert_eq!((local.as_str(), remote.as_str()), ("second draft", "second draft"));
}

/// An update reached the server but its response was lost. The person edits again; the edit
/// merges into the same queued change, keeping the old base. The retry sees the server text (our
/// own first edit) differ from the base and from the local text, and splits a conflict with
/// ourselves: a duplicate memo and a banner.
#[test]
fn update_retried_after_lost_response_is_not_a_conflict() {
    let Some(url) = server() else { return };
    let a = account(&url);
    let name = a.store.lock().unwrap().create(MemoDraft { content: "v0".into(), ..Default::default() });
    sync(&a, true);
    a.store.lock().unwrap().set_content(&name, "v1".into());
    // The first upload of v1 went through; its answer never arrived.
    a.client
        .call::<Memo>("MemoService/UpdateMemo", &json!({"memo": {"name": name, "content": "v1"}, "updateMask": "content,updateTime"}))
        .unwrap();
    a.store.lock().unwrap().set_content(&name, "v2".into());
    sync(&a, false);

    let s = a.store.lock().unwrap();
    assert_eq!(s.conflict_counterpart(&name), None, "false conflict with our own earlier edit");
    assert_eq!(server_memo(&a.client, &name).unwrap().content, "v2");
}

/// A text conflict is being split (laptop and phone both edited). While the split's requests run,
/// the person edits the memo again. `record_conflict` then overwrites the local memo with the
/// server text, and the queued edit uploads that server text instead: the second edit is lost.
/// (The UI edit is injected from the credential store, which the sync thread reads during the
/// split's first request while it holds no store lock — the same window a UI edit has.)
#[test]
fn edit_made_while_a_conflict_splits_survives() {
    let Some(url) = server() else { return };
    let a = account(&url);
    let name = a.store.lock().unwrap().create(MemoDraft { content: "original".into(), ..Default::default() });
    sync(&a, true);
    let laptop = other_device(&url, &a);
    laptop
        .call::<Memo>("MemoService/UpdateMemo", &json!({"memo": {"name": name, "content": "laptop edit"}, "updateMask": "content,updateTime"}))
        .unwrap();
    a.store.lock().unwrap().set_content(&name, "phone edit 1".into());

    // A second session of the same phone, with an access token that needs refreshing, so the
    // first request of the next sync reads the credential store.
    let mut creds = a.client.credentials().unwrap();
    creds.access_token_expiry = chrono::Utc::now() - chrono::Duration::minutes(1);
    let store = a.store.clone();
    let target = name.clone();
    let keychain = SharedKeychain::new(creds, move |n, _| {
        if n == 1 {
            store.lock().unwrap().set_content(&target, "phone edit 2".into());
        }
    });
    let phone = Arc::new(Client::new(&url, keychain, || {}));
    sync_blocking(phone.clone(), a.store.clone(), false);

    let s = a.store.lock().unwrap();
    let kept = s.own.values().any(|m| m.content == "phone edit 2");
    let contents: Vec<&str> = s.own.values().map(|m| m.content.as_str()).collect();
    assert!(kept, "the edit made during the split is gone; memos now: {contents:?}");
}

/// Pinning and archiving don't move `update_time` (the app leaves it alone, as the web does), so
/// the `updated_ts >= cursor - 1s` change fetch never sees them: another device's archive shows
/// up only at the next full comparison, up to a day later.
#[test]
fn archive_on_another_device_reaches_an_incremental_pull() {
    let Some(url) = server() else { return };
    let a = account(&url);
    let first = a.store.lock().unwrap().create(MemoDraft { content: "first".into(), ..Default::default() });
    sync(&a, true);
    std::thread::sleep(Duration::from_millis(2100));
    a.store.lock().unwrap().create(MemoDraft { content: "second".into(), ..Default::default() });
    sync(&a, false);

    // The other device runs the same app code: archive through its own store.
    let laptop_dir = tempfile::tempdir().unwrap();
    let laptop_client = other_device(&url, &a);
    let laptop_store: SharedStore =
        Arc::new(Mutex::new(MemoStore::load(AccountLocation::server(laptop_dir.path(), &url, &a.user))));
    sync_blocking(laptop_client.clone(), laptop_store.clone(), true);
    laptop_store.lock().unwrap().set_archived(&first, true);
    sync_blocking(laptop_client.clone(), laptop_store.clone(), false);
    assert!(server_memo(&a.client, &first).unwrap().is_archived());

    sync(&a, false);
    assert!(a.store.lock().unwrap().own[&first].is_archived(), "the phone still shows the memo as not archived");
}

/// Checked correct: an attachment upload whose response was lost is found on retry (same ID)
/// instead of failing or duplicating.
#[test]
fn attachment_upload_retry_after_lost_response_finds_the_file() {
    let Some(url) = server() else { return };
    let a = account(&url);
    let (name, staged) = {
        let mut s = a.store.lock().unwrap();
        let x = s.stage_upload(b"once only", "once.txt", "text/plain").unwrap();
        let name = s.create(MemoDraft { content: "file".into(), attachments: vec![x.clone()], ..Default::default() });
        (name, x)
    };
    a.client.upload_attachment(b"once only", "once.txt", "text/plain", staged.uid()).unwrap();
    let status = sync(&a, false);
    assert_eq!(status.last_error, None);
    let remote = server_memo(&a.client, &name).unwrap();
    assert_eq!(remote.attachments.len(), 1);
    assert_eq!(remote.attachments[0].name, staged.name);
}

/// Checked correct (no server needed): a queued change for a memo that's no longer stored is
/// completed through the `let … = self.lock()… else { self.lock()… }` paths without deadlocking
/// (edition 2024 drops the scrutinee's guard before the `else` block).
#[test]
fn change_for_a_missing_memo_completes_without_deadlock() {
    let dir = tempfile::tempdir().unwrap();
    let mut store = MemoStore::load(AccountLocation::server(dir.path(), "http://127.0.0.1:9", "users/me"));
    store.state.outbox.push(PendingChange::new(
        "memos/gone",
        Operation::Update { fields: [MemoField::Pinned].into_iter().collect(), base: None },
    ));
    store.state.outbox.push(PendingChange::new("memos/gone-too", Operation::Create));
    let store: SharedStore = Arc::new(Mutex::new(store));
    let client = Arc::new(Client::new("http://127.0.0.1:9", Arc::new(MemoryCredentialStore::default()), || {}));
    let (tx, rx) = std::sync::mpsc::channel();
    let s = store.clone();
    std::thread::spawn(move || tx.send(sync_blocking(client, s, false)).unwrap());
    rx.recv_timeout(Duration::from_secs(5)).expect("sync thread deadlocked");
    assert!(store.lock().unwrap().state.outbox.is_empty());
}

// MARK: 2. Session handling (server)

/// Another process refreshes at the same moment, twice in a row (app + share extension). Swift's
/// `performRefresh` keeps re-reading the shared store while it holds a newer token and only
/// expires the session if the token it sent is still the stored one (`expire(ifStill:)`). The
/// Rust client retries once, then wipes the shared store and reports the session expired, signing
/// out every process although the store holds a valid token.
#[test]
fn refresh_survives_two_rotations_by_another_process() {
    let Some(url) = server() else { return };
    let (signed_in, _) = new_user(&url);
    let dialect = signed_in.dialect();
    let mut creds = signed_in.credentials().unwrap();
    creds.access_token_expiry = chrono::Utc::now() - chrono::Duration::minutes(1);
    let server_url = url.clone();
    // Loads 1 and 3 are the ones whose token gets sent; the other process rotates it right after.
    let keychain = SharedKeychain::new(creds, move |n, stored| {
        if n == 1 || n == 3 {
            let c = stored.as_mut().unwrap();
            c.refresh_token = Some(rotate_on_server(&server_url, dialect, c.refresh_token.as_deref().unwrap()));
        }
    });
    let expired = Arc::new(Mutex::new(false));
    let flag = expired.clone();
    let phone = Client::new(&url, keychain.clone(), move || *flag.lock().unwrap() = true);
    let result = phone.current_user();
    assert!(result.is_ok(), "call failed: {result:?}");
    assert!(!*expired.lock().unwrap() && !*keychain.cleared.lock().unwrap(), "signed out with a valid token in the store");
}

/// Upgrading a 0.31 server: `update_dialect_after_server_upgrade` saves the *cached* credentials
/// with the new dialect. If another process rotated the refresh token since this client loaded
/// it, the store goes back to the revoked token, and the next refresh signs everyone out. Swift's
/// `saveDialect` starts from `store.load()`.
#[test]
fn dialect_upgrade_keeps_a_refresh_token_rotated_by_another_process() {
    let Some(url) = server() else { return };
    let probe = client(&url);
    if probe.dialect() != Dialect::Current {
        return; // needs a current server, which the stored V1 dialect gets upgraded to
    }
    let keychain = Arc::new(MemoryCredentialStore::default());
    let creds = Credentials {
        server_url: url.trim_end_matches('/').to_string(),
        user: "users/someone".into(),
        access_token: "access".into(),
        access_token_expiry: chrono::Utc::now() + chrono::Duration::hours(1),
        refresh_token: Some("refresh-1".into()),
        dialect: Dialect::V1,
    };
    keychain.save(Some(&creds));
    let phone = Client::new(&url, keychain.clone(), || {});
    assert_eq!(phone.dialect(), Dialect::V1);
    // The share extension refreshes meanwhile.
    keychain.save(Some(&Credentials { refresh_token: Some("refresh-2".into()), ..creds.clone() }));

    phone.update_dialect_after_server_upgrade();
    assert_eq!(phone.dialect(), Dialect::Current);
    let stored = keychain.load().unwrap();
    assert_eq!(stored.dialect, Dialect::Current);
    assert_eq!(stored.refresh_token.as_deref(), Some("refresh-2"), "the rotated refresh token was overwritten");
}

// MARK: 3. Content analysis vs Swift's ContentAnalysis / TagScanner (and the server)

fn tags(content: &str) -> Vec<String> {
    ContentAnalysis::new(content).tags
}

/// Triple backticks with text after them on the same line are an inline code span, not a fence
/// (Swift `BlockParser.fence` refuses a backtick fence whose info string has a backtick). Rust
/// opens a fence and drops every tag to the end of the memo.
#[test]
fn inline_triple_backticks_do_not_swallow_later_tags() {
    assert_eq!(tags("```echo hi```\n#after"), vec!["after"]);
}

/// `$$x$$` on one line is inline math (Swift `mathFence` refuses a `$` after the fence). Rust skips
/// the whole line, tags included.
#[test]
fn one_line_display_math_keeps_tags_on_the_line() {
    assert_eq!(tags("$$x$$ #inline"), vec!["inline"]);
}

/// Four spaces before a fence make it indented code text, not a fence (Swift `unindented`).
#[test]
fn four_space_indented_backticks_are_not_a_fence() {
    assert_eq!(tags("    ```\n#indented"), vec!["indented"]);
}

/// A fence closes only on a line of the marker alone (Swift `closesCode`); Rust closes on any line
/// starting with it, so the tags inside and after swap.
#[test]
fn fence_closes_only_on_a_bare_marker() {
    assert_eq!(tags("```js\n#a\n```python\n#b\n```\n#c"), vec!["c"]);
}

/// Swift scans grapheme clusters and accepts combining marks; Rust scans scalars and stops at the
/// first mark, virama or zero-width joiner. The server keeps them too.
#[test]
fn tags_keep_combining_marks() {
    assert_eq!(tags("#हिन्दी"), vec!["हिन्दी"]);
    assert_eq!(tags("#เมื่อ"), vec!["เมื่อ"]);
    assert_eq!(tags("#cafe\u{301}"), vec!["cafe\u{301}"]);
}

#[test]
fn tags_keep_zwj_emoji_sequences() {
    assert_eq!(tags("#👨‍👩‍👧 family"), vec!["👨‍👩‍👧"]);
}

/// Swift's `heading` drops closing hashes; so does the server.
#[test]
fn title_drops_closing_hashes() {
    assert_eq!(ContentAnalysis::new("# Title #\nbody").title, "Title");
}

/// With an uppercase `[X]` marker and a lowercase `[x]` later in the text, Rust toggles the one in
/// the text, corrupting it and leaving the task checked. Swift matches `[x]` case-insensitively,
/// which finds the marker.
#[test]
fn toggling_an_uppercase_checked_task_edits_the_marker() {
    assert_eq!(toggle_task("- [X] see [x] below", 0), "- [ ] see [x] below");
}

/// Return on a numbered task: Rust slices the first two bytes as the bullet, giving `1.[ ] `
/// (no space, not incremented). Swift continues `2. [ ] `-style numbering via `LinePrefix`.
#[test]
fn numbered_task_continues_as_a_numbered_task() {
    let next = continue_list("1. [ ] first").unwrap();
    assert!(next == "2. [ ] " || next == "1. [ ] ", "got {next:?}");
}
