//! Moves changes between [`MemoStore`] and the server, on its own thread.
//!
//! - Uploads queued changes in the order they were made, attachments before the memo that uses
//!   them. A connectivity failure stops the queue and retries with backoff.
//! - Fetches your memos changed since the last sync (`updated_ts >= cursor - 1s`).
//! - Once a day, and on pull-to-refresh, compares the full list to find memos deleted
//!   elsewhere, because the server keeps no record of deletions.
//! - Before uploading an edit to the text, fetches the memo and compares it with the version the
//!   edit started from. If the text changed on both sides, the local version is saved as a new
//!   memo that references the original.
//! - Writes the store to disk shortly after it changes.

use std::collections::{BTreeSet, HashSet};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use chrono::Utc;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::client::{ApiError, ApiResult, Client, Code};
use crate::model::*;
use crate::outbox::{BaseVersion, MemoField, Operation, PendingChange};
use crate::store::{MemoStore, ProfileCache};

pub type SharedStore = Arc<Mutex<MemoStore>>;
pub type Notify = Arc<dyn Fn() + Send + Sync>;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct SyncStatus {
    pub is_syncing: bool,
    pub is_online: bool,
    /// The last failure that wasn't about connectivity.
    pub last_error: Option<String>,
    pub session_expired: bool,
}

enum Command {
    /// Upload soon, coalescing quick successive edits.
    PushSoon,
    Sync { full: bool },
    /// Persist now (app going to the background).
    Flush,
    Stop,
}

/// The handle the UI keeps. Dropping it stops the thread after a final save.
pub struct SyncEngine {
    tx: Sender<Command>,
    status: Arc<Mutex<SyncStatus>>,
    client: Option<Arc<Client>>,
    store: SharedStore,
    notify: Notify,
}

const PAGE_SIZE: u32 = 1000;

impl SyncEngine {
    /// Starts the engine thread. `client` is `None` for the on-device library, which only
    /// persists. `notify` is called (from the engine thread) whenever the store or status changed.
    pub fn start(client: Option<Arc<Client>>, store: SharedStore, notify: Notify) -> Self {
        let (tx, rx) = mpsc::channel();
        let status = Arc::new(Mutex::new(SyncStatus { is_online: true, ..Default::default() }));
        let mut worker = Worker {
            client: client.clone(),
            store: store.clone(),
            status: status.clone(),
            notify: notify.clone(),
            retry_delay: Duration::from_secs(15),
            stopped: false,
            owe_full: false,
        };
        thread::Builder::new()
            .name("memos-sync".into())
            .spawn(move || {
                let mut push_at: Option<Instant> = None;
                let mut retry_at: Option<Instant> = None;
                let mut save_at: Option<Instant> = None;
                loop {
                    let next = [push_at, retry_at, save_at].into_iter().flatten().min();
                    let cmd = match next {
                        Some(at) => match rx.recv_timeout(at.saturating_duration_since(Instant::now())) {
                            Ok(c) => Some(c),
                            Err(RecvTimeoutError::Timeout) => None,
                            Err(RecvTimeoutError::Disconnected) => Some(Command::Stop),
                        },
                        None => Some(rx.recv().unwrap_or(Command::Stop)),
                    };
                    let now = Instant::now();
                    match cmd {
                        Some(Command::PushSoon) => push_at = Some(now + Duration::from_millis(500)),
                        Some(Command::Sync { full }) => {
                            push_at = None;
                            retry_at = worker.run(true, full).map(|d| Instant::now() + d);
                        }
                        Some(Command::Flush) => worker.save(),
                        Some(Command::Stop) => {
                            worker.stopped = true;
                            worker.save();
                            return;
                        }
                        None => {}
                    }
                    let now = Instant::now();
                    if push_at.is_some_and(|t| t <= now) {
                        push_at = None;
                        if let Some(d) = worker.run(false, false) {
                            retry_at = Some(now + d);
                        }
                    }
                    if retry_at.is_some_and(|t| t <= now) {
                        worker.status().is_online = true;
                        retry_at = worker.run(true, false).map(|d| Instant::now() + d);
                    }
                    if save_at.is_some_and(|t| t <= now) {
                        save_at = None;
                        worker.save();
                    }
                    if save_at.is_none() && worker.lock().is_dirty() {
                        save_at = Some(Instant::now() + Duration::from_millis(400));
                    }
                }
            })
            .expect("spawn sync thread");
        SyncEngine { tx, status, client, store, notify }
    }

    pub fn status(&self) -> SyncStatus {
        self.status.lock().unwrap().clone()
    }

    pub fn client(&self) -> Option<&Arc<Client>> {
        self.client.as_ref()
    }

    pub fn store(&self) -> &SharedStore {
        &self.store
    }

    /// Call after a local edit.
    pub fn changed(&self) {
        let _ = self.tx.send(Command::PushSoon);
    }

    /// Pushes queued changes, then pulls the server's. `full` also finds memos deleted elsewhere.
    pub fn sync(&self, full: bool) {
        let _ = self.tx.send(Command::Sync { full });
    }

    pub fn flush(&self) {
        let _ = self.tx.send(Command::Flush);
    }

    pub fn stop(&self) {
        let _ = self.tx.send(Command::Stop);
    }

    /// Fetches one memo (blocking) and stores it; a memo the server no longer has is removed.
    pub fn refresh(&self, name: &str) -> ApiResult<Memo> {
        let client = self.client.as_ref().ok_or_else(|| ApiError::new(Code::Unimplemented, "offline library"))?;
        match fetch(client, name) {
            Ok(memo) => {
                self.store.lock().unwrap().receive(memo.clone());
                (self.notify)();
                Ok(memo)
            }
            Err(e) if matches!(e.code, Code::NotFound | Code::PermissionDenied) => {
                self.store.lock().unwrap().remove_missing(name);
                (self.notify)();
                Err(e)
            }
            Err(e) => Err(e),
        }
    }

    /// One page of the memos anyone can show you, for the Everyone timeline. Cached for offline.
    pub fn fetch_page(&self, filter: Option<&str>, page_token: &str, page_size: u32) -> ApiResult<(Vec<Memo>, String)> {
        let client = self.client.as_ref().ok_or_else(|| ApiError::new(Code::Unimplemented, "offline library"))?;
        let mut req = json!({"pageSize": page_size, "pageToken": page_token, "orderBy": "create_time desc"});
        if let Some(f) = filter {
            req["filter"] = json!(f);
        }
        let resp: ListMemos = client.call("MemoService/ListMemos", &req)?;
        let mut store = self.store.lock().unwrap();
        store.receive_others(resp.memos.clone());
        store.state.others_fetched_at = Some(Utc::now());
        drop(store);
        (self.notify)();
        Ok((resp.memos, resp.next_page_token))
    }

    /// Comments on a memo (blocking).
    pub fn comments(&self, name: &str) -> ApiResult<Vec<Memo>> {
        let client = self.client.as_ref().ok_or_else(|| ApiError::new(Code::Unimplemented, "offline library"))?;
        #[derive(Deserialize, Default)]
        #[serde(default)]
        struct Resp {
            comments: Vec<Memo>,
        }
        let resp: Resp = client.call("MemoService/ListMemoComments", &json!({"parent": name, "pageSize": 200}))?;
        Ok(resp.comments)
    }

    /// Posts a comment (blocking).
    pub fn add_comment(&self, name: &str, content: &str) -> ApiResult<Memo> {
        let client = self.client.as_ref().ok_or_else(|| ApiError::new(Code::Unimplemented, "offline library"))?;
        let visibility = self.store.lock().unwrap().memo(name).map(|m| m.visibility).unwrap_or_default();
        client.call(
            "MemoService/CreateMemoComment",
            &json!({"parent": name, "comment": {"content": content, "visibility": visibility, "state": "NORMAL"}}),
        )
    }

    /// Adds or removes your reaction (blocking), then refreshes the memo.
    pub fn toggle_reaction(&self, name: &str, emoji: &str) -> ApiResult<()> {
        let client = self.client.as_ref().ok_or_else(|| ApiError::new(Code::Unimplemented, "offline library"))?;
        let existing = {
            let store = self.store.lock().unwrap();
            let me = store.user().to_string();
            store
                .memo(name)
                .and_then(|m| m.reactions.iter().find(|r| r.creator == me && r.reaction_type == emoji).map(|r| r.name.clone()))
        };
        match existing {
            Some(reaction) => client.call::<Value>("MemoService/DeleteMemoReaction", &json!({"name": reaction}))?,
            None => client.call::<Value>(
                "MemoService/UpsertMemoReaction",
                &json!({"parent": name, "reaction": {"contentId": name, "reactionType": emoji}}),
            )?,
        };
        self.refresh(name).map(|_| ())
    }
}

impl Drop for SyncEngine {
    fn drop(&mut self) {
        self.stop();
    }
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct ListMemos {
    memos: Vec<Memo>,
    next_page_token: String,
}

fn fetch(client: &Client, name: &str) -> ApiResult<Memo> {
    client.call("MemoService/GetMemo", &json!({"name": name}))
}

/// Quotes a CEL string literal.
pub fn cel_quote(s: &str) -> String {
    format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""))
}

struct Worker {
    client: Option<Arc<Client>>,
    store: SharedStore,
    status: Arc<Mutex<SyncStatus>>,
    notify: Notify,
    retry_delay: Duration,
    stopped: bool,
    /// A full comparison was asked for (or due) but failed; the retry does it again.
    owe_full: bool,
}

impl Worker {
    fn lock(&self) -> MutexGuard<'_, MemoStore> {
        self.store.lock().unwrap()
    }

    fn status(&self) -> MutexGuard<'_, SyncStatus> {
        self.status.lock().unwrap()
    }

    fn save(&self) {
        let mut store = self.lock();
        if store.is_dirty() {
            let _ = store.save();
        }
    }

    fn notify(&self) {
        (self.notify)();
    }

    /// Runs a push (and a pull when asked). Returns a retry delay when it should run again.
    fn run(&mut self, pull: bool, full: bool) -> Option<Duration> {
        let client = self.client.clone()?;
        if self.stopped || self.status().session_expired {
            return None;
        }
        self.status().is_syncing = true;
        self.notify();
        client.update_dialect_after_server_upgrade();
        // Owed until a pull completes, even if the upload part fails first.
        self.owe_full |= pull && full;
        let mut retry = self.push_queue(&client);
        if pull && retry.is_none() {
            let full = full || self.owe_full || self.daily_compare_due();
            match self.pull(&client, full) {
                Ok(()) => {
                    self.owe_full = false;
                    self.status().last_error = None;
                }
                Err(e) => {
                    self.owe_full |= full;
                    retry = self.handle(e);
                }
            }
            if retry.is_none() {
                self.refresh_profile(&client);
            }
        }
        {
            let mut s = self.status();
            s.is_syncing = false;
            if retry.is_none() {
                s.is_online = true;
            }
        }
        self.lock().local_change = false;
        self.notify();
        retry
    }

    fn daily_compare_due(&self) -> bool {
        self.lock().state.last_full_compare_at.is_none_or(|t| (Utc::now() - t).num_hours() >= 24)
    }

    /// Records an error; returns a retry delay for ones that may pass.
    fn handle(&mut self, e: ApiError) -> Option<Duration> {
        if e.is_connectivity() {
            self.status().is_online = false;
            return Some(self.backoff());
        }
        if e.is_session_expired() {
            // Only a session the client has given up on (its refresh failed and it dropped the
            // credentials) is over; an `unauthenticated` answer to one call isn't.
            if self.client.as_ref().is_some_and(|c| c.credentials().is_none()) {
                self.status().session_expired = true;
            } else {
                self.status().last_error = Some(e.to_string());
            }
            return None;
        }
        self.status().last_error = Some(e.to_string());
        None
    }

    fn backoff(&mut self) -> Duration {
        let d = self.retry_delay;
        self.retry_delay = (self.retry_delay * 2).min(Duration::from_secs(300));
        d
    }

    // MARK: Upload

    fn next_change(&self) -> Option<PendingChange> {
        let store = self.lock();
        let mut blocked = HashSet::new();
        for change in &store.state.outbox {
            // A delete never waits: it makes everything before it moot.
            if change.is_delete() && change.failure.is_none() {
                return Some(change.clone());
            }
            if change.failure.is_some() || blocked.contains(&change.memo) {
                blocked.insert(change.memo.clone());
                continue;
            }
            return Some(change.clone());
        }
        None
    }

    fn push_queue(&mut self, client: &Client) -> Option<Duration> {
        while !self.stopped {
            let change = self.next_change()?;
            self.lock().in_flight = Some(change.id);
            let result = self.upload(client, &change);
            self.lock().in_flight = None;
            self.notify();
            match result {
                Ok(()) => self.retry_delay = Duration::from_secs(15),
                Err(e) if e.is_connectivity() || e.is_session_expired() => return self.handle(e),
                Err(e) => {
                    let permanent = matches!(
                        e.code,
                        Code::InvalidArgument | Code::PermissionDenied | Code::FailedPrecondition | Code::ResourceExhausted | Code::OutOfRange
                    );
                    if permanent || change.attempts + 1 >= 5 {
                        self.lock().record_attempt(change.id, Some(e.to_string()));
                    } else {
                        self.lock().record_attempt(change.id, None);
                        self.status().last_error = Some(e.to_string());
                        return Some(self.backoff());
                    }
                }
            }
        }
        None
    }

    fn upload(&self, client: &Client, change: &PendingChange) -> ApiResult<()> {
        match &change.operation {
            Operation::UploadAttachment { attachment } => self.upload_attachment(client, change, attachment),
            Operation::Create => self.upload_create(client, change),
            Operation::Update { fields, base } => self.upload_update(client, change, fields, base.as_ref()),
            Operation::Delete => {
                match client.call::<Value>("MemoService/DeleteMemo", &json!({"name": change.memo})) {
                    Ok(_) => {}
                    Err(e) if e.code == Code::NotFound => {}
                    Err(e) => return Err(e),
                }
                self.lock().complete(change, None);
                Ok(())
            }
        }
    }

    /// Links to memos whose own create is still queued; sent in a later change.
    fn waiting_references(&self, memo: &Memo) -> HashSet<String> {
        let store = self.lock();
        memo.references()
            .into_iter()
            .filter(|t| store.state.outbox.iter().any(|c| &c.memo == t && c.is_create()))
            .collect()
    }

    fn has_retryable_wait(&self, waiting: &HashSet<String>) -> bool {
        self.lock().state.outbox.iter().any(|c| c.is_create() && c.failure.is_none() && waiting.contains(&c.memo))
    }

    fn uploaded_attachments(&self, memo: &Memo) -> Vec<Value> {
        let store = self.lock();
        memo.attachments.iter().filter(|a| !store.is_staged(a)).map(|a| json!({"name": a.name})).collect()
    }

    fn outgoing_relations(&self, memo: &Memo) -> Vec<Value> {
        let waiting = self.waiting_references(memo);
        memo.reference_relations()
            .into_iter()
            .filter(|r| !waiting.contains(&r.related_memo.name))
            .map(|r| serde_json::to_value(r).unwrap())
            .collect()
    }

    fn upload_create(&self, client: &Client, change: &PendingChange) -> ApiResult<()> {
        let Some(local) = self.lock().own.get(&change.memo).cloned() else {
            self.lock().complete(change, None);
            return Ok(());
        };
        let relations = self.outgoing_relations(&local);
        let mut memo = json!({
            "content": local.content,
            "visibility": local.visibility,
            "state": "NORMAL",
            "attachments": self.uploaded_attachments(&local),
            "relations": relations,
            "createTime": local.create_time,
        });
        if let Some(space) = local.space_name() {
            memo["space"] = json!(space);
        }
        if let Some(loc) = &local.location {
            memo["location"] = serde_json::to_value(loc).unwrap();
        }
        let request = json!({"memo": memo, "memoId": local.uid()});
        let mut recovered = false;
        let mut created: Memo = match client.call("MemoService/CreateMemo", &request) {
            Ok(m) => m,
            // A linked memo or a bound attachment is gone.
            Err(e) if e.code == Code::NotFound => {
                if !self.drop_missing_links_and_files(client, &change.memo)? {
                    return Err(e);
                }
                return self.upload_create(client, change);
            }
            // The earlier attempt went through (ALREADY_EXISTS, or attachments already bound).
            Err(e) if !e.is_connectivity() && !e.is_session_expired() => {
                recovered = true;
                fetch(client, &change.memo).map_err(|_| e)?
            }
            Err(e) => return Err(e),
        };
        // An earlier attempt landed but its answer was lost, and the memo changed here since:
        // send what differs, or the server's older copy would replace the local one.
        if recovered {
            let differs = differing_fields(&local, &created, &self.uploaded_attachments(&local), &relations);
            if !differs.is_empty() {
                created = client.call("MemoService/UpdateMemo", &self.update_request(&local, &differs))?;
            }
        }
        // Pinning and archiving aren't part of a create.
        let mut follow_up = vec![];
        if local.pinned != created.pinned {
            follow_up.push("pinned");
        }
        if local.state != created.state {
            follow_up.push("state");
        }
        if !follow_up.is_empty() {
            created = client.call(
                "MemoService/UpdateMemo",
                &json!({"memo": {"name": created.name, "pinned": local.pinned, "state": local.state}, "updateMask": format!("{},updateTime", follow_up.join(","))}),
            )?;
        }
        let waiting = self.waiting_references(&local);
        if self.has_retryable_wait(&waiting) {
            self.lock().update(&change.memo, &[MemoField::Relations], None, |_| {});
        }
        self.lock().complete(change, Some(created));
        Ok(())
    }

    fn update_request(&self, memo: &Memo, fields: &BTreeSet<MemoField>) -> Value {
        let mut body = serde_json::to_value(memo).unwrap();
        let obj = body.as_object_mut().unwrap();
        obj.remove("updateTime");
        obj.insert("attachments".into(), Value::Array(self.uploaded_attachments(memo)));
        obj.insert("relations".into(), Value::Array(self.outgoing_relations(memo)));
        let mut paths: Vec<&str> = fields.iter().map(|f| f.path()).collect();
        // Every change stamps update_time, which is what lets other devices' change fetches see
        // it. (The web leaves it alone for pinning, archiving and audience changes, which then
        // only reach other devices at the next full comparison.)
        paths.push("updateTime");
        json!({"memo": body, "updateMask": paths.join(",")})
    }

    fn upload_update(&self, client: &Client, change: &PendingChange, fields: &BTreeSet<MemoField>, base: Option<&BaseVersion>) -> ApiResult<()> {
        let Some(local) = self.lock().own.get(&change.memo).cloned() else {
            self.lock().complete(change, None);
            return Ok(());
        };
        if fields.contains(&MemoField::Content)
            && let Some(base) = base
        {
            let remote = match fetch(client, &change.memo) {
                Ok(m) => m,
                Err(e) if e.code == Code::NotFound => {
                    self.lock().remove_missing(&change.memo);
                    return Ok(());
                }
                Err(e) => return Err(e),
            };
            // The text is compared directly: if it differs from the version the edit started
            // from, someone else changed it. Unless it's a text this device wrote: then an
            // earlier attempt landed and only its answer was lost.
            let ours = change.own_texts.iter().any(|t| *t == remote.content);
            if remote.content != base.content && remote.content != local.content && !ours {
                let mut other = fields.clone();
                other.remove(&MemoField::Content);
                return self.split_conflict(client, change, &local, remote, &other);
            }
        }
        let request = self.update_request(&local, fields);
        match client.call::<Memo>("MemoService/UpdateMemo", &request) {
            Ok(updated) => {
                if fields.contains(&MemoField::Relations) && self.has_retryable_wait(&self.waiting_references(&local)) {
                    self.lock().update(&change.memo, &[MemoField::Relations], None, |_| {});
                }
                self.lock().complete(change, Some(updated));
                Ok(())
            }
            // The memo, a memo it links to, or a file it holds is gone. Only the first means
            // dropping the memo here; the others drop the link or file and try again.
            Err(e) if e.code == Code::NotFound => match fetch(client, &change.memo) {
                Err(gone) if gone.code == Code::NotFound => {
                    self.lock().remove_missing(&change.memo);
                    Ok(())
                }
                Err(other) => Err(other),
                Ok(_) => {
                    if self.drop_missing_links_and_files(client, &change.memo)? {
                        return self.upload_update(client, change, fields, base);
                    }
                    Err(e)
                }
            },
            Err(e) => Err(e),
        }
    }

    /// Drops links to memos and files the server no longer has; says whether there were any.
    fn drop_missing_links_and_files(&self, client: &Client, name: &str) -> ApiResult<bool> {
        let links = self.drop_missing_references(client, name)?;
        let files = self.drop_missing_attachments(client, name)?;
        Ok(links || files)
    }

    /// Drops uploaded attachments the server no longer has (another device removed them from
    /// the memo, which deletes them); says whether there were any.
    fn drop_missing_attachments(&self, client: &Client, name: &str) -> ApiResult<bool> {
        let uploaded: Vec<String> = {
            let store = self.lock();
            let Some(memo) = store.own.get(name) else { return Ok(false) };
            memo.attachments.iter().filter(|a| !store.is_staged(a)).map(|a| a.name.clone()).collect()
        };
        let mut missing = HashSet::new();
        for attachment in uploaded {
            match client.call::<Value>("AttachmentService/GetAttachment", &json!({"name": attachment})) {
                Ok(_) => {}
                Err(e) if matches!(e.code, Code::NotFound | Code::PermissionDenied) => {
                    missing.insert(attachment);
                }
                Err(e) => return Err(e),
            }
        }
        if missing.is_empty() {
            return Ok(false);
        }
        self.lock().remove_attachments(name, &missing);
        Ok(true)
    }

    /// Drops links to memos the server no longer has; says whether there were any.
    fn drop_missing_references(&self, client: &Client, name: &str) -> ApiResult<bool> {
        let Some(memo) = self.lock().own.get(name).cloned() else { return Ok(false) };
        let waiting = self.waiting_references(&memo);
        let mut missing = HashSet::new();
        for target in memo.references().into_iter().filter(|t| !waiting.contains(t)) {
            match fetch(client, &target) {
                Ok(_) => {}
                Err(e) if matches!(e.code, Code::NotFound | Code::PermissionDenied) => {
                    missing.insert(target);
                }
                Err(e) => return Err(e),
            }
        }
        if missing.is_empty() {
            return Ok(false);
        }
        self.lock().remove_references(name, &missing);
        Ok(true)
    }

    /// Saves the local text as a new memo that references the original, and returns the
    /// original to the server's text.
    fn split_conflict(&self, client: &Client, change: &PendingChange, local: &Memo, remote: Memo, other: &BTreeSet<MemoField>) -> ApiResult<()> {
        // The copy's ID comes from the change, so a retry finds the copy instead of making another.
        let copy_id = change.id.to_string();
        let mut copy = json!({"content": local.content, "visibility": local.visibility, "state": "NORMAL"});
        if let Some(space) = local.space_name() {
            copy["space"] = json!(space);
        }
        let saved: Memo = match client.call("MemoService/CreateMemo", &json!({"memo": copy, "memoId": copy_id})) {
            Ok(m) => m,
            Err(e) if !e.is_connectivity() && !e.is_session_expired() => fetch(client, &format!("memos/{copy_id}")).map_err(|_| e)?,
            Err(e) => return Err(e),
        };
        let relation = Relation::reference(&saved.name, &remote.name, "");
        let _ = client.call::<Value>("MemoService/SetMemoRelations", &json!({"name": saved.name, "relations": [relation]}));
        let mut original = remote;
        if !other.is_empty() {
            let mut request = self.update_request(local, other);
            request["memo"]["content"] = json!(original.content);
            original = client.call("MemoService/UpdateMemo", &request)?;
        }
        let copy = fetch(client, &saved.name).unwrap_or(saved);
        let mut store = self.lock();
        store.complete(change, None);
        store.record_conflict(original, copy);
        Ok(())
    }

    fn upload_attachment(&self, client: &Client, change: &PendingChange, name: &str) -> ApiResult<()> {
        let (file, placeholder) = {
            let store = self.lock();
            let placeholder = store.own.get(&change.memo).and_then(|m| m.attachments.iter().find(|a| a.name == name).cloned());
            (store.location.upload_file(name), placeholder)
        };
        let Ok(data) = std::fs::read(&file) else {
            // The file is gone; drop it from the memo rather than block the queue.
            let mut store = self.lock();
            store.update(&change.memo, &[MemoField::Attachments], None, |m| m.attachments.retain(|a| a.name != name));
            store.complete(change, None);
            return Ok(());
        };
        let Some(placeholder) = placeholder else {
            self.lock().complete(change, None);
            return Ok(());
        };
        let uploaded = client.upload_attachment(&data, &placeholder.filename, &placeholder.mime_type, last_segment(name))?;
        self.lock().complete_upload(change, uploaded, name);
        Ok(())
    }

    // MARK: Download

    fn pull(&self, client: &Client, full: bool) -> ApiResult<()> {
        let me = self.lock().user().to_string();
        let mine = format!("creator == {}", cel_quote(&me));
        let cursor = self.lock().state.cursor;
        if full || cursor.is_none() {
            let mut all = vec![];
            for state in ["NORMAL", "ARCHIVED"] {
                all.extend(fetch_all(client, &mine, state, None)?);
            }
            let mut store = self.lock();
            store.advance_cursor(&all);
            store.replace_own(all);
            store.mark_synced(true);
        } else if let Some(cursor) = cursor {
            let since = (cursor - chrono::Duration::seconds(1)).to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
            let filter = format!("{mine} && updated_ts >= timestamp({})", cel_quote(&since));
            let mut changed = vec![];
            for state in ["NORMAL", "ARCHIVED"] {
                changed.extend(fetch_all(client, &filter, state, Some("update_time asc"))?);
            }
            // Only once both fetches succeeded, so a failure can't skip a window of changes.
            let mut store = self.lock();
            store.advance_cursor(&changed);
            store.receive_own(changed);
            store.mark_synced(false);
        }
        self.notify();
        Ok(())
    }

    /// Refreshes the user, default visibility, Spaces, whether others' memos are readable, the
    /// instance's reactions and the unread count. Each part is best-effort.
    fn refresh_profile(&self, client: &Client) {
        let me = self.lock().user().to_string();
        let mut profile: ProfileCache = self.lock().profile.clone();
        if let Ok(user) = client.current_user() {
            profile.user = Some(user);
        }
        #[derive(Deserialize, Default)]
        #[serde(rename_all = "camelCase", default)]
        struct General {
            memo_visibility: String,
        }
        #[derive(Deserialize, Default)]
        #[serde(rename_all = "camelCase", default)]
        struct Setting {
            general_setting: General,
        }
        if let Ok(s) = client.call::<Setting>("UserService/GetUserSetting", &json!({"name": format!("{me}/settings/GENERAL")})) {
            let v = s.general_setting.memo_visibility;
            profile.default_visibility = (!v.is_empty()).then_some(v);
        }
        #[derive(Deserialize, Default)]
        #[serde(rename_all = "camelCase", default)]
        struct Spaces {
            spaces: Vec<Space>,
            next_page_token: String,
        }
        let mut spaces = vec![];
        let mut token = String::new();
        loop {
            match client.call::<Spaces>("SpaceService/ListSpaces", &json!({"pageSize": 100, "pageToken": token})) {
                Ok(page) => {
                    spaces.extend(page.spaces);
                    token = page.next_page_token;
                    if token.is_empty() {
                        spaces.sort_by_key(|s| s.title.to_lowercase());
                        profile.spaces = spaces;
                        break;
                    }
                }
                Err(_) => break,
            }
        }
        #[derive(Deserialize, Default)]
        #[serde(rename_all = "camelCase", default)]
        struct Stat {
            name: String,
            total_memo_count: i64,
        }
        #[derive(Deserialize, Default)]
        #[serde(rename_all = "camelCase", default)]
        struct Stats {
            user_stats: Vec<Stat>,
        }
        if let Ok(stats) = client.call::<Stats>("UserService/ListUserStats", &json!({"parent": "users/-"})) {
            let mine = format!("{me}/stats");
            profile.has_other_creators = stats.user_stats.iter().any(|s| s.name != mine && s.total_memo_count > 0);
        }
        if let Ok(instance) = client.call_public::<InstanceProfile>("InstanceService/GetInstanceProfile", &json!({})) {
            profile.instance = Some(instance);
        }
        #[derive(Deserialize, Default)]
        #[serde(rename_all = "camelCase", default)]
        struct Related {
            reactions: Vec<String>,
        }
        #[derive(Deserialize, Default)]
        #[serde(rename_all = "camelCase", default)]
        struct InstanceSetting {
            memo_related_setting: Related,
        }
        if let Ok(s) = client.call::<InstanceSetting>("InstanceService/GetInstanceSetting", &json!({"name": "instance/settings/MEMO_RELATED"})) {
            profile.reactions = s.memo_related_setting.reactions;
        }
        #[derive(Deserialize, Default)]
        #[serde(default)]
        struct Notification {
            status: String,
        }
        #[derive(Deserialize, Default)]
        #[serde(default)]
        struct Notifications {
            notifications: Vec<Notification>,
        }
        if let Ok(n) = client.call::<Notifications>("UserService/ListUserNotifications", &json!({"parent": me})) {
            profile.unread_notifications = n.notifications.iter().filter(|n| n.status == "UNREAD").count() as u32;
        }
        if !self.stopped {
            self.lock().set_profile(profile);
        }
    }
}

fn fetch_all(client: &Client, filter: &str, state: &str, order_by: Option<&str>) -> ApiResult<Vec<Memo>> {
    let mut memos = vec![];
    let mut token = String::new();
    loop {
        let mut req = json!({"filter": filter, "state": state, "pageSize": PAGE_SIZE, "pageToken": token});
        if let Some(o) = order_by {
            req["orderBy"] = json!(o);
        }
        let resp: ListMemos = client.call("MemoService/ListMemos", &req)?;
        memos.extend(resp.memos);
        token = resp.next_page_token;
        if token.is_empty() {
            return Ok(memos);
        }
    }
}

/// Runs one push-and-pull on the calling thread. For tests and command-line tools.
pub fn sync_blocking(client: Arc<Client>, store: SharedStore, full: bool) -> SyncStatus {
    let status = Arc::new(Mutex::new(SyncStatus { is_online: true, ..Default::default() }));
    let mut worker = Worker {
        client: Some(client),
        store,
        status: status.clone(),
        notify: Arc::new(|| {}),
        retry_delay: Duration::from_secs(15),
        stopped: false,
        owe_full: false,
    };
    worker.run(true, full);
    status.lock().unwrap().clone()
}

/// The fields where `local` (what this device has) and `server` disagree, for re-sending after a
/// create whose answer was lost. `attachments` and `relations` are what an upload would send.
fn differing_fields(local: &Memo, server: &Memo, attachments: &[Value], relations: &[Value]) -> BTreeSet<MemoField> {
    let mut fields = BTreeSet::new();
    if local.content != server.content {
        fields.insert(MemoField::Content);
    }
    if local.visibility != server.visibility {
        fields.insert(MemoField::Visibility);
    }
    if local.space_name() != server.space_name() {
        fields.insert(MemoField::Space);
        fields.insert(MemoField::Visibility);
    }
    if local.location != server.location {
        fields.insert(MemoField::Location);
    }
    let names = |list: &[Value]| list.iter().filter_map(|v| v["name"].as_str().map(str::to_string)).collect::<Vec<_>>();
    if names(attachments) != server.attachments.iter().map(|a| a.name.clone()).collect::<Vec<_>>() {
        fields.insert(MemoField::Attachments);
    }
    let targets = |list: &[Value]| list.iter().filter_map(|v| v["relatedMemo"]["name"].as_str().map(str::to_string)).collect::<Vec<_>>();
    if targets(relations) != server.references() {
        fields.insert(MemoField::Relations);
    }
    fields
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::client::{CredentialStore, MemoryCredentialStore};
    use crate::store::{AccountLocation, MemoDraft};

    /// A full comparison asked for while the upload part fails stays owed for the retry.
    #[test]
    fn full_comparison_stays_owed_when_the_upload_fails() {
        let dir = tempfile::tempdir().unwrap();
        let url = "http://127.0.0.1:9";
        let mut store = MemoStore::load(AccountLocation::server(dir.path(), url, "users/me"));
        store.create(MemoDraft { content: "queued".into(), ..Default::default() });
        let keychain = Arc::new(MemoryCredentialStore::default());
        keychain.save(Some(&crate::Credentials {
            server_url: url.into(),
            user: "users/me".into(),
            access_token: "a".into(),
            access_token_expiry: Utc::now() + chrono::Duration::hours(1),
            refresh_token: Some("r".into()),
            dialect: crate::Dialect::Current,
        }));
        let mut worker = Worker {
            client: Some(Arc::new(Client::new(url, keychain, || {}))),
            store: Arc::new(Mutex::new(store)),
            status: Arc::new(Mutex::new(SyncStatus { is_online: true, ..Default::default() })),
            notify: Arc::new(|| {}),
            retry_delay: Duration::from_secs(15),
            stopped: false,
            owe_full: false,
        };
        assert!(worker.run(true, true).is_some(), "a connectivity failure schedules a retry");
        assert!(worker.owe_full, "and the retry still does the full comparison");
    }
}
