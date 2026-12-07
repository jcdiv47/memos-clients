//! Memos for iOS, iPadOS and macOS, written with Rune.
//!
//! The app is one Rune window over `memos-core`: the store and sync engine live behind an
//! `Arc<Mutex<_>>` shared with the sync thread, which wakes the window whenever it changes
//! something. The view reads the store directly; handlers edit it and poke the engine.

#![forbid(unsafe_code)]

pub mod account;
pub mod icons;
pub mod theme;
mod ui;

use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::{Arc, MutexGuard};

use memos_core::outbox::BaseVersion;
use memos_core::{Attachment, Flag, MemoDraft, MemoStore, SyncStatus, Visibility};
use rune::{App, AppHandle, AppSpec, ColorScheme, ImageCache, KeyEvent, TextEdit, Tx, Waker};
use rune_kit::shell::PaneState;

use crate::account::{Account, Settings, SignIn};

/// Top-level places, in the sidebar on wide windows and the tab bar on narrow ones.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Route {
    Memos,
    Explore,
    Archive,
    Tags,
    Settings,
}

pub enum Session {
    /// Restoring the last library.
    Starting,
    SignedOut,
    Open(Account),
}

#[derive(Default)]
pub struct SignInForm {
    pub server: TextEdit,
    pub username: TextEdit,
    pub password: TextEdit,
    pub token: TextEdit,
    pub use_token: bool,
    pub busy: bool,
    /// Bumped by every sign-in attempt and by opening a library another way, so an attempt
    /// that finishes late can tell it's no longer wanted.
    pub attempt: u64,
    pub error: Option<String>,
}

#[derive(Default)]
pub struct Composer {
    pub edit: TextEdit,
    pub visibility: Option<Visibility>,
    pub attachments: Vec<Attachment>,
}

pub struct Editor {
    pub name: String,
    pub edit: TextEdit,
    pub base: Option<BaseVersion>,
}

#[derive(Default)]
pub enum Load<T> {
    #[default]
    Idle,
    Loading,
    Ready(T),
    Failed(String),
}

#[derive(Default)]
pub struct Explore {
    pub next_token: String,
    pub loading: bool,
    pub loaded: bool,
    pub exhausted: bool,
    pub error: Option<String>,
}

/// An attachment's picture, loaded on demand.
pub enum Thumb {
    Loading,
    Ready(rune::Image),
    /// Retried a while later (it may have failed offline).
    Failed(std::time::Instant),
}

pub struct State {
    pub handle: AppHandle<State>,
    pub waker: Option<Waker>,
    pub images: Option<ImageCache>,
    pub thumbs: RefCell<HashMap<String, Thumb>>,
    pub session: Session,
    pub seen_revision: u64,
    pub seen_status: SyncStatus,

    pub route: Route,
    pub tag: Option<String>,
    /// The Space the timeline shows and new memos go into; `None` is All Spaces.
    pub space: Option<String>,
    /// The open submenu of the open menu (`"visibility"`, `"space"`).
    pub submenu: Option<String>,
    pub detail: Option<String>,
    pub sidebar: PaneState,
    pub search: TextEdit,
    pub flags: Vec<Flag>,
    pub limit: usize,

    pub composer: Composer,
    pub editor: Option<Editor>,
    pub menu: Option<String>,
    pub confirm_delete: Option<String>,
    pub comment: TextEdit,
    pub comments: HashMap<String, Load<Vec<memos_core::Memo>>>,
    pub explore: Explore,
    pub toast: Option<String>,

    pub sign_in: SignInForm,
    pub appearance: String,
}

pub const PAGE: usize = 50;

impl State {
    fn new(handle: AppHandle<State>) -> State {
        let settings = Settings::load();
        let mut sign_in = SignInForm::default();
        if let Ok(server) = std::env::var("MEMOS_SERVER") {
            sign_in.server = TextEdit::new(server);
        }
        State {
            handle,
            waker: None,
            images: None,
            thumbs: RefCell::new(HashMap::new()),
            session: Session::Starting,
            seen_revision: 0,
            seen_status: SyncStatus::default(),
            route: Route::Memos,
            tag: None,
            space: None,
            submenu: None,
            detail: None,
            sidebar: PaneState::new(240.0).range(200.0, 360.0),
            search: TextEdit::new(""),
            flags: vec![],
            limit: PAGE,
            composer: Composer::default(),
            editor: None,
            menu: None,
            confirm_delete: None,
            comment: TextEdit::new(""),
            comments: HashMap::new(),
            explore: Explore::default(),
            toast: None,
            sign_in,
            appearance: settings.appearance,
        }
    }

    pub fn account(&self) -> Option<&Account> {
        match &self.session {
            Session::Open(a) => Some(a),
            _ => None,
        }
    }

    /// The open store. Held only for the moment it takes to read or edit.
    pub fn store(&self) -> Option<MutexGuard<'_, MemoStore>> {
        self.account().map(|a| a.store.lock().unwrap())
    }

    /// Applies a local edit and tells the sync engine.
    pub fn edit(&mut self, f: impl FnOnce(&mut MemoStore)) {
        if let Some(a) = self.account() {
            f(&mut a.store.lock().unwrap());
            a.engine.changed();
        }
    }

    pub fn notify(&self) -> memos_core::sync::Notify {
        let waker = self.waker.clone();
        Arc::new(move || {
            if let Some(w) = &waker {
                w();
            }
        })
    }

    fn on_expired(&self) -> impl Fn() + Send + Sync + 'static {
        let handle = self.handle.clone();
        // Only the open account's own client can end it: a request still in flight from an
        // account already signed out must not sign out the one opened since.
        move || {
            handle.update(|s, _| {
                if s.account().and_then(|a| a.client()).is_some_and(|c| c.credentials().is_none()) {
                    s.session_expired();
                }
            })
        }
    }

    /// Owned handles for background work: the store and the client (None on device).
    fn remote(&self) -> Option<(memos_core::SharedStore, Arc<memos_core::Client>)> {
        let a = self.account()?;
        Some((a.store.clone(), a.client()?.clone()))
    }

    pub fn is_on_device(&self) -> bool {
        self.account().is_some_and(|a| a.on_device)
    }

    // MARK: Session

    fn restore(&mut self) {
        let notify = self.notify();
        let expired = self.on_expired();
        let handle = self.handle.clone();
        std::thread::spawn(move || {
            let account = Account::restore(notify, expired);
            handle.update(move |s, tx| {
                tx.instant();
                match account {
                    Some(a) => s.open_session(a),
                    None => s.session = Session::SignedOut,
                }
            });
        });
    }

    pub fn submit_sign_in(&mut self) {
        if self.sign_in.busy {
            return;
        }
        let form = &self.sign_in;
        let how = if form.use_token {
            SignIn::AccessToken(form.token.text.trim().to_string())
        } else {
            SignIn::Password { username: form.username.text.clone(), password: form.password.text.clone() }
        };
        let server = form.server.text.clone();
        self.sign_in.busy = true;
        self.sign_in.error = None;
        self.sign_in.attempt += 1;
        let attempt = self.sign_in.attempt;
        let notify = self.notify();
        let expired = self.on_expired();
        let handle = self.handle.clone();
        std::thread::spawn(move || {
            let result = account::sign_in(&server, how, expired).map(|(client, user, keychain)| {
                let mut account = Account::server(client, &user, notify);
                account.pending_keychain = Some(keychain);
                account
            });
            handle.update(move |s, _| {
                if s.sign_in.attempt != attempt || matches!(s.session, Session::Open(_)) {
                    // The person opened another library meanwhile: this one isn't wanted.
                    if let Ok(account) = result {
                        account.engine.stop();
                        // Revokes its refresh token; its credentials never left memory.
                        let client = account.client().cloned();
                        std::thread::spawn(move || {
                            if let Some(c) = client {
                                c.sign_out();
                            }
                        });
                    }
                    return;
                }
                s.sign_in.busy = false;
                match result {
                    Ok(account) => {
                        s.sign_in.password = TextEdit::new("");
                        s.sign_in.token = TextEdit::new("");
                        s.reset_navigation();
                        s.open_session(account);
                    }
                    Err(e) => s.sign_in.error = Some(e),
                }
            });
        });
    }

    pub fn use_on_device(&mut self) {
        // A sign-in still running is abandoned.
        self.sign_in.attempt += 1;
        self.sign_in.busy = false;
        let notify = self.notify();
        self.reset_navigation();
        self.open_session(Account::on_device(notify));
    }

    pub fn open_session(&mut self, mut account: Account) {
        // An accepted sign-in's credentials go to the keychain now (off the UI thread).
        if let Some(keychain) = account.pending_keychain.take() {
            std::thread::spawn(move || keychain.activate());
        }
        let key = account.location.directory.to_string_lossy().to_string();
        let last = match account.client() {
            Some(c) if !account.on_device => {
                account::LastSession::Server { server_url: c.server_url().into(), user: account.location.user.clone() }
            }
            _ => account::LastSession::OnDevice,
        };
        let mut settings = Settings::load();
        self.space = if account.on_device { None } else { settings.spaces.get(&key).cloned() };
        settings.last = last;
        settings.save();
        self.session = Session::Open(account);
    }

    /// Forgets the selected Space without leaving the current screen (it was deleted, or the
    /// account left it).
    fn forget_space(&mut self) {
        self.space = None;
        self.composer.visibility = None;
        if let Some(a) = self.account() {
            let key = a.location.directory.to_string_lossy().to_string();
            Settings::update(|st| {
                st.spaces.remove(&key);
            });
        }
    }

    // MARK: Spaces

    /// Shows `space` (or every Space) on the timeline and writes new memos into it.
    pub fn select_space(&mut self, space: Option<String>) {
        self.menu = None;
        self.submenu = None;
        if self.space != space {
            self.space = space.clone();
            self.composer.visibility = None;
            self.limit = PAGE;
        }
        self.go(Route::Memos);
        if let Some(a) = self.account() {
            let key = a.location.directory.to_string_lossy().to_string();
            Settings::update(|st| match space {
                Some(sp) => {
                    st.spaces.insert(key, sp);
                }
                None => {
                    st.spaces.remove(&key);
                }
            });
        }
    }

    /// The selected Space's emoji-or-letter and title, or "All Spaces".
    pub fn space_title(&self) -> String {
        let Some(name) = &self.space else { return "All Spaces".into() };
        self.store()
            .and_then(|st| st.space(name).map(|sp| sp.label()))
            .unwrap_or_else(|| "Space".into())
    }

    /// Moves a memo into a Space (narrowing who can read it) or out of every Space.
    pub fn move_to_space(&mut self, name: &str, space: Option<String>) {
        self.menu = None;
        self.submenu = None;
        let name = name.to_string();
        self.edit(|st| {
            let Some(current) = st.own.get(&name).map(|m| m.visibility) else { return };
            let visibility = if space.is_some() { current.after_adding_space() } else { current.after_removing_space() };
            st.set_audience(&name, visibility, space);
        });
    }

    pub fn set_visibility(&mut self, name: &str, visibility: Visibility) {
        self.menu = None;
        self.submenu = None;
        let space = self.store().and_then(|st| st.own.get(name).and_then(|m| m.space.clone()));
        let name = name.to_string();
        self.edit(|st| st.set_audience(&name, visibility, space));
    }

    /// Signs out of the server (forgetting its local copy) or closes the on-device library.
    pub fn sign_out(&mut self) {
        let Session::Open(account) = std::mem::replace(&mut self.session, Session::SignedOut) else { return };
        let location = account.store.lock().unwrap().location.clone();
        let client = account.client().cloned();
        let on_device = account.on_device;
        account.engine.stop();
        drop(account);
        Settings::update(|s| s.last = account::LastSession::None);
        std::thread::spawn(move || {
            if let Some(c) = client {
                c.sign_out();
            }
            if !on_device {
                MemoStore::erase(&location);
            }
        });
        self.reset_navigation();
    }

    fn session_expired(&mut self) {
        if matches!(self.session, Session::Open(_)) {
            self.sign_in.error = Some("Your session has expired. Sign in again.".into());
            self.sign_out();
        }
    }

    fn reset_navigation(&mut self) {
        self.route = Route::Memos;
        self.confirm_delete = None;
        self.tag = None;
        self.space = None;
        self.detail = None;
        self.editor = None;
        self.menu = None;
        self.submenu = None;
        self.limit = PAGE;
        self.explore = Explore::default();
        self.comments.clear();
        self.thumbs.borrow_mut().clear();
        self.seen_revision = 0;
    }

    // MARK: Navigation

    pub fn go(&mut self, route: Route) {
        self.route = route;
        self.detail = None;
        self.editor = None;
        self.menu = None;
        self.submenu = None;
        self.confirm_delete = None;
        self.limit = PAGE;
        if self.route == Route::Explore && !self.explore.loaded {
            self.load_explore();
        }
    }

    pub fn open_tag(&mut self, tag: &str) {
        self.go(Route::Memos);
        self.tag = Some(tag.to_string());
    }

    pub fn open_detail(&mut self, name: &str) {
        self.menu = None;
        self.editor = None;
        self.detail = Some(name.to_string());
        self.comment = TextEdit::new("");
        self.load_comments(name);
        // Fresh copy, with snippets for its links.
        if let Some(a) = self.account()
            && !a.on_device
        {
            let handle = self.handle.clone();
            let store = a.store.clone();
            let client = a.client().cloned();
            let name = name.to_string();
            std::thread::spawn(move || {
                let Some(client) = client else { return };
                if let Ok(memo) = client.call::<memos_core::Memo>("MemoService/GetMemo", &serde_json::json!({"name": name})) {
                    store.lock().unwrap().receive(memo);
                    handle.update(|_, _| {});
                }
            });
        }
    }

    pub fn close_detail(&mut self) {
        self.detail = None;
        self.editor = None;
        self.menu = None;
        self.submenu = None;
        self.confirm_delete = None;
    }

    // MARK: Memos

    pub fn save_composer(&mut self) {
        let content = self.composer.edit.text.trim().to_string();
        if content.is_empty() && self.composer.attachments.is_empty() {
            return;
        }
        let visibility = self.composer_visibility();
        let attachments = std::mem::take(&mut self.composer.attachments);
        let tag = self.tag.clone();
        let space = self.space.clone();
        self.edit(|store| {
            // Writing while a tag is open files the memo under it.
            let content = match tag {
                Some(tag) if !content.contains(&format!("#{tag}")) => format!("{content}\n\n#{tag}"),
                _ => content,
            };
            store.create(MemoDraft { content, visibility, attachments, space, ..Default::default() });
        });
        self.composer.edit = TextEdit::new("");
    }

    pub fn default_visibility(&self) -> Visibility {
        self.store().map(|s| s.profile.default_visibility()).unwrap_or_default()
    }

    /// What the composer will save as: the pick, or the account default narrowed by the Space.
    pub fn composer_visibility(&self) -> Visibility {
        let in_space = self.space.is_some();
        match self.composer.visibility {
            Some(v) if in_space => v,
            Some(v) => v.after_removing_space(),
            None => Visibility::initial(self.default_visibility(), in_space),
        }
    }

    pub fn start_editing(&mut self, name: &str) {
        let Some(memo) = self.store().and_then(|s| s.own.get(name).cloned()) else { return };
        self.detail = Some(name.to_string());
        self.menu = None;
        let mut edit = TextEdit::new(memo.content.clone());
        edit.focused = true;
        let base = Some(BaseVersion { update_time: memo.updated_at(), content: memo.content });
        self.editor = Some(Editor { name: name.into(), edit, base });
    }

    pub fn save_editor(&mut self) {
        let Some(editor) = self.editor.take() else { return };
        let content = editor.edit.text.clone();
        let changed = self.store().and_then(|s| s.own.get(&editor.name).map(|m| m.content != content)).unwrap_or(false);
        if changed {
            self.edit(|store| {
                store.update(&editor.name, &[memos_core::MemoField::Content], editor.base, |m| m.content = content)
            });
        }
    }

    pub fn toggle_task_at(&mut self, name: &str, source: &str, offset: usize) {
        let line = source[..offset.min(source.len())].matches('\n').count();
        let name = name.to_string();
        self.edit(|store| store.toggle_task(&name, line));
    }

    pub fn delete(&mut self, name: &str) {
        let name = name.to_string();
        self.confirm_delete = None;
        if self.detail.as_deref() == Some(name.as_str()) {
            self.close_detail();
        }
        self.edit(|store| store.delete(&name));
    }

    pub fn sync_now(&mut self, full: bool) {
        if let Some(a) = self.account() {
            a.engine.sync(full);
        }
        if self.route == Route::Explore {
            self.explore = Explore::default();
            self.load_explore();
        }
    }

    // MARK: Server-only reads

    pub fn load_explore(&mut self) {
        let Some((store, client)) = self.remote() else { return };
        if self.explore.loading || self.explore.exhausted {
            return;
        }
        self.explore.loading = true;
        self.explore.error = None;
        let token = self.explore.next_token.clone();
        let handle = self.handle.clone();
        std::thread::spawn(move || {
            let result = fetch_explore_page(&client, &store, &token);
            handle.update(move |s, _| {
                s.explore.loading = false;
                s.explore.loaded = true;
                match result {
                    Ok(next) => {
                        s.explore.exhausted = next.is_empty();
                        s.explore.next_token = next;
                    }
                    Err(e) => s.explore.error = Some(e),
                }
            });
        });
    }

    pub fn load_comments(&mut self, name: &str) {
        let Some((_, client)) = self.remote() else { return };
        self.comments.insert(name.to_string(), Load::Loading);
        let handle = self.handle.clone();
        let name = name.to_string();
        std::thread::spawn(move || {
            #[derive(serde::Deserialize, Default)]
            #[serde(default)]
            struct Resp {
                comments: Vec<memos_core::Memo>,
            }
            let result = client
                .call::<Resp>("MemoService/ListMemoComments", &serde_json::json!({"parent": name, "pageSize": 200}))
                .map(|r| r.comments);
            handle.update(move |s, _| {
                s.comments.insert(
                    name,
                    match result {
                        Ok(mut c) => {
                            c.sort_by_key(|m| m.created_at());
                            Load::Ready(c)
                        }
                        Err(e) => Load::Failed(e.to_string()),
                    },
                );
            });
        });
    }

    pub fn post_comment(&mut self, name: &str) {
        let content = self.comment.text.trim().to_string();
        let Some((_, client)) = self.remote() else { return };
        if content.is_empty() {
            return;
        }
        let visibility = self.store().and_then(|s| s.memo(name).map(|m| m.visibility)).unwrap_or_default();
        let handle = self.handle.clone();
        let name = name.to_string();
        std::thread::spawn(move || {
            let result = client.call::<memos_core::Memo>(
                "MemoService/CreateMemoComment",
                &serde_json::json!({"parent": name, "comment": {"content": content, "visibility": visibility, "state": "NORMAL"}}),
            );
            handle.update(move |s, _| match result {
                Ok(_) => {
                    // Cleared once the server has it, unless the person started another.
                    if s.comment.text.trim() == content {
                        s.comment = TextEdit::new("");
                    }
                    s.load_comments(&name);
                }
                Err(e) => s.toast = Some(format!("Couldn't post the comment: {e}")),
            });
        });
    }

    pub fn toggle_reaction(&mut self, name: &str, emoji: &str) {
        let Some((store, client)) = self.remote() else { return };
        self.menu = None;
        let handle = self.handle.clone();
        let (name, emoji) = (name.to_string(), emoji.to_string());
        std::thread::spawn(move || {
            let result = toggle_reaction(&client, &store, &name, &emoji);
            handle.update(move |s, _| {
                if let Err(e) = result {
                    s.toast = Some(format!("Couldn't react: {e}"));
                }
            });
        });
    }

    /// Picks files to attach to the composer (or the open editor's memo).
    pub fn attach_files(&mut self, tx: &mut Tx) {
        let options = rune::FileDialogOptions { title: "Attach files".into(), ..Default::default() };
        tx.pick_files(options, |s: &mut State, result, _| {
            let Ok(Some(handles)) = result else { return };
            for handle in handles {
                let name = handle.name().to_string();
                let Ok(bytes) = handle.read_bytes() else { continue };
                let mime = mime_for(&name);
                let staged = s.store().and_then(|st| st.stage_upload(&bytes, &name, mime).ok());
                if let Some(attachment) = staged {
                    s.composer.attachments.push(attachment);
                }
            }
        });
    }

    // MARK: Images

    /// The picture for an attachment, starting its download the first time it's asked for.
    pub fn thumb(&self, attachment: &Attachment) -> Option<rune::Image> {
        if let Some(t) = self.thumbs.borrow().get(&attachment.name) {
            match t {
                Thumb::Ready(img) => return Some(img.clone()),
                Thumb::Loading => return None,
                Thumb::Failed(at) if at.elapsed() < std::time::Duration::from_secs(30) => return None,
                Thumb::Failed(_) => {}
            }
        }
        let account = self.account()?;
        self.thumbs.borrow_mut().insert(attachment.name.clone(), Thumb::Loading);
        // Never lock the store here: views call this while they hold it.
        let upload = account.location.upload_file(&attachment.name);
        let staged = upload.exists().then_some(upload);
        let cache_dir = account.location.cache_directory();
        let client = account.client().cloned();
        let handle = self.handle.clone();
        let attachment = attachment.clone();
        std::thread::spawn(move || {
            let bytes = load_attachment(&attachment, staged, &cache_dir, client.as_deref());
            handle.update(move |s, _| {
                let thumb = match (bytes, &s.images) {
                    (Some(b), Some(cache)) => Thumb::Ready(cache.load(b)),
                    _ => Thumb::Failed(std::time::Instant::now()),
                };
                s.thumbs.borrow_mut().insert(attachment.name.clone(), thumb);
            });
        });
        None
    }
}

fn load_attachment(
    attachment: &Attachment,
    staged: Option<std::path::PathBuf>,
    cache_dir: &std::path::Path,
    client: Option<&memos_core::Client>,
) -> Option<Vec<u8>> {
    if let Some(path) = staged {
        return std::fs::read(path).ok();
    }
    let cached = cache_dir.join(attachment.uid());
    if let Ok(b) = std::fs::read(&cached) {
        return Some(b);
    }
    let client = client?;
    let url = client.attachment_url(attachment, true);
    let bytes = client.download(&url, attachment.external_link.is_empty()).ok()?;
    let _ = std::fs::create_dir_all(cache_dir);
    let _ = std::fs::write(&cached, &bytes);
    Some(bytes)
}

fn fetch_explore_page(client: &memos_core::Client, store: &memos_core::SharedStore, token: &str) -> Result<String, String> {
    #[derive(serde::Deserialize, Default)]
    #[serde(rename_all = "camelCase", default)]
    struct Page {
        memos: Vec<memos_core::Memo>,
        next_page_token: String,
    }
    let page: Page = client
        .call(
            "MemoService/ListMemos",
            &serde_json::json!({"pageSize": 50, "pageToken": token, "orderBy": "create_time desc"}),
        )
        .map_err(|e| e.to_string())?;
    let mut store = store.lock().unwrap();
    store.receive_others(page.memos);
    store.state.others_fetched_at = Some(chrono::Utc::now());
    Ok(page.next_page_token)
}

fn toggle_reaction(client: &memos_core::Client, store: &memos_core::SharedStore, name: &str, emoji: &str) -> Result<(), String> {
    let existing = {
        let store = store.lock().unwrap();
        let me = store.user().to_string();
        store
            .memo(name)
            .and_then(|m| m.reactions.iter().find(|r| r.creator == me && r.reaction_type == emoji).map(|r| r.name.clone()))
    };
    let result = match existing {
        Some(reaction) => client.call::<serde_json::Value>("MemoService/DeleteMemoReaction", &serde_json::json!({"name": reaction})),
        None => client.call::<serde_json::Value>(
            "MemoService/UpsertMemoReaction",
            &serde_json::json!({"parent": name, "reaction": {"contentId": name, "reactionType": emoji}}),
        ),
    };
    result.map_err(|e| e.to_string())?;
    let memo: memos_core::Memo =
        client.call("MemoService/GetMemo", &serde_json::json!({"name": name})).map_err(|e| e.to_string())?;
    store.lock().unwrap().receive(memo);
    Ok(())
}

pub fn mime_for(name: &str) -> &'static str {
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "heic" => "image/heic",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "txt" | "md" => "text/plain",
        "json" => "application/json",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "zip" => "application/zip",
        _ => "application/octet-stream",
    }
}

/// Re-renders when the sync thread changed the store or its status.
fn poll(s: &mut State, _: f64, _: &mut Tx) -> bool {
    let Some(a) = s.account() else { return false };
    let revision = a.store.lock().unwrap().revision;
    let status = a.engine.status();
    if status.session_expired {
        s.session_expired();
        return true;
    }
    if let Some(space) = s.space.clone() {
        let gone = s.store().is_some_and(|st| st.profile.user.is_some() && st.state.last_sync_at.is_some() && st.space(&space).is_none());
        if gone {
            s.forget_space();
        }
    }
    if revision != s.seen_revision || status != s.seen_status {
        s.seen_revision = revision;
        s.seen_status = status;
        return true;
    }
    false
}

fn on_key(s: &mut State, ev: &KeyEvent, tx: &mut Tx) -> bool {
    if !matches!(s.session, Session::Open(_)) {
        return false;
    }
    if ev.is_command('n') {
        s.go(Route::Memos);
        tx.focus("composer", false);
        return true;
    }
    if ev.is_command('f') {
        s.close_detail();
        if s.route != Route::Memos && s.route != Route::Archive {
            s.go(Route::Memos);
        }
        tx.focus("search", false);
        return true;
    }
    if ev.is_command('r') {
        s.sync_now(ev.mods.shift);
        return true;
    }
    if ev.is_command(',') {
        s.go(Route::Settings);
        return true;
    }
    if rune_kit::shell::is_sidebar_toggle(ev) {
        s.sidebar.toggle();
        return true;
    }
    if matches!(ev.key, rune::Key::Escape) {
        if s.menu.is_some() {
            s.menu = None;
            return true;
        }
        if s.editor.is_some() {
            s.editor = None;
            return true;
        }
        if s.detail.is_some() {
            s.close_detail();
            return true;
        }
    }
    false
}

pub fn appearance_scheme(appearance: &str) -> ColorScheme {
    match appearance {
        "light" => ColorScheme::Light,
        "dark" => ColorScheme::Dark,
        _ => ColorScheme::System,
    }
}

pub fn app() -> App<State> {
    let spec = AppSpec {
        min_size: Some((340.0, 480.0)),
        setup: Some(|s: &mut State, waker: Waker| {
            s.images = Some(ImageCache::new(waker.clone()));
            s.waker = Some(waker);
        }),
        poll: Some(poll),
        on_key: Some(on_key),
        scenes: ui::SCENES,
        ..AppSpec::new("Memos", (1080.0, 720.0), || unreachable!("init comes from App::init"), ui::view)
    };
    let app = App::new(spec);
    let handle = app.handle();
    let ready = handle.clone();
    let scheme = appearance_scheme(&Settings::load().appearance);
    app.init(move || State::new(handle))
        .color_scheme(scheme)
        .standard_menus()
        .on_ready(move |_| {
            ready.update(|s, _| {
                if matches!(s.session, Session::Starting) {
                    s.restore();
                }
            })
        })
}

pub fn run() {
    rune::prewarm_gpu();
    app().run();
}

pub use ui::view;
