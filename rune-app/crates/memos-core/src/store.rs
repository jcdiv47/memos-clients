//! The local copy of one account: every memo you wrote (archived ones included), the other
//! people's memos you've seen, and the queue of changes waiting to upload.
//!
//! Every edit lands here first and shows immediately; the sync engine uploads the queue and
//! folds server changes back in. Server data never overwrites a memo with queued changes.
//!
//! The on-device library uses the same store with no queue: its edits are final as they land,
//! and its attachments stay in the upload area for good.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::content::toggle_task;
use crate::model::*;
use crate::outbox::{BaseVersion, MemoField, Operation, PendingChange, enqueue};
use crate::query::MemoQuery;

/// Where one account's files live.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AccountLocation {
    pub directory: PathBuf,
    /// `users/{username}`.
    pub user: String,
    pub on_device: bool,
}

impl AccountLocation {
    pub fn server(root: &Path, server_url: &str, user: &str) -> Self {
        let key: String = format!("{server_url}-{user}")
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '.' { c } else { '_' })
            .collect();
        AccountLocation { directory: root.join("Accounts").join(key), user: user.into(), on_device: false }
    }

    pub fn on_device(root: &Path) -> Self {
        AccountLocation { directory: root.join("OnDevice"), user: "users/me".into(), on_device: true }
    }

    pub fn uploads_directory(&self) -> PathBuf {
        self.directory.join("Uploads")
    }

    pub fn upload_file(&self, attachment: &str) -> PathBuf {
        self.uploads_directory().join(last_segment(attachment))
    }

    pub fn cache_directory(&self) -> PathBuf {
        self.directory.join("Files")
    }

    pub fn exists(&self) -> bool {
        self.directory.join("own.json").exists()
    }
}

/// Sync bookkeeping, persisted with the memos.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct SyncState {
    /// The newest `update_time` seen from the server.
    pub cursor: Option<Time>,
    pub last_sync_at: Option<Time>,
    pub last_full_compare_at: Option<Time>,
    pub outbox: Vec<PendingChange>,
    /// Memo pairs split by a text conflict: each memo maps to its counterpart.
    pub conflicts: HashMap<String, String>,
    pub others_fetched_at: Option<Time>,
}

/// Everything about the account besides memos that the app shows offline.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ProfileCache {
    pub user: Option<User>,
    pub instance: Option<InstanceProfile>,
    pub spaces: Vec<Space>,
    /// The `memo_visibility` setting.
    pub default_visibility: Option<String>,
    /// Whether someone else's memos are readable (shows the Mine / Everyone toggle).
    pub has_other_creators: bool,
    /// The instance's reaction set, or empty for the built-in one.
    pub reactions: Vec<String>,
    pub unread_notifications: u32,
}

impl ProfileCache {
    pub const DEFAULT_REACTIONS: [&'static str; 8] = ["👍", "❤️", "💡", "🎉", "👀", "😂", "🙏", "🌱"];

    pub fn reaction_choices(&self) -> Vec<String> {
        if self.reactions.is_empty() {
            Self::DEFAULT_REACTIONS.iter().map(|s| s.to_string()).collect()
        } else {
            self.reactions.clone()
        }
    }

    pub fn default_visibility(&self) -> Visibility {
        self.default_visibility.as_deref().and_then(Visibility::from_filter_value).unwrap_or(Visibility::Private)
    }
}

/// What a new memo is made of.
#[derive(Clone, Debug, Default)]
pub struct MemoDraft {
    pub content: String,
    pub visibility: Visibility,
    pub space: Option<String>,
    pub location: Option<Location>,
    pub pinned: bool,
    /// Staged with [`MemoStore::stage_upload`].
    pub attachments: Vec<Attachment>,
    pub references: Vec<String>,
    pub uid: Option<String>,
}

pub struct MemoStore {
    pub location: AccountLocation,
    pub own: HashMap<String, Memo>,
    pub others: HashMap<String, Memo>,
    pub state: SyncState,
    pub profile: ProfileCache,
    /// Bumped on every change, so derived lists can cache against it.
    pub revision: u64,
    /// The change the sync engine is uploading right now. Never merged into.
    pub in_flight: Option<Uuid>,
    dirty: bool,
    /// Set by local edits, cleared by the sync engine when it picks them up.
    pub local_change: bool,
}

/// The most other people's memos kept for offline reading, newest first.
const OTHERS_CACHE_LIMIT: usize = 3000;

impl MemoStore {
    /// Loads the account's files, or starts empty.
    pub fn load(location: AccountLocation) -> Self {
        let read = |name: &str| fs::read(location.directory.join(name)).ok();
        let memos = |name: &str| -> HashMap<String, Memo> {
            read(name)
                .and_then(|b| serde_json::from_slice::<Vec<Memo>>(&b).ok())
                .unwrap_or_default()
                .into_iter()
                .map(|m| (m.name.clone(), m))
                .collect()
        };
        let own = memos("own.json");
        let others = memos("others.json");
        let state = read("state.json").and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let mut profile: ProfileCache = read("profile.json").and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        if location.on_device && profile.user.is_none() {
            profile.user = Some(User {
                name: location.user.clone(),
                username: last_segment(&location.user).to_string(),
                display_name: "On this device".into(),
                ..Default::default()
            });
        }
        MemoStore { location, own, others, state, profile, revision: 1, in_flight: None, dirty: false, local_change: false }
    }

    pub fn user(&self) -> &str {
        &self.location.user
    }

    pub fn is_on_device(&self) -> bool {
        self.location.on_device
    }

    pub fn is_dirty(&self) -> bool {
        self.dirty
    }

    /// Writes everything to disk atomically.
    pub fn save(&mut self) -> io::Result<()> {
        fs::create_dir_all(&self.location.directory)?;
        let write = |name: &str, bytes: Vec<u8>| -> io::Result<()> {
            let path = self.location.directory.join(name);
            let tmp = path.with_extension("tmp");
            fs::write(&tmp, bytes)?;
            fs::rename(tmp, path)
        };
        let own: Vec<&Memo> = self.own.values().collect();
        let others: Vec<&Memo> = self.others.values().collect();
        write("own.json", serde_json::to_vec(&own)?)?;
        write("others.json", serde_json::to_vec(&others)?)?;
        write("state.json", serde_json::to_vec(&self.state)?)?;
        write("profile.json", serde_json::to_vec(&self.profile)?)?;
        self.dirty = false;
        Ok(())
    }

    /// Removes every file of this account.
    pub fn erase(location: &AccountLocation) {
        let _ = fs::remove_dir_all(&location.directory);
    }

    // MARK: Reading

    pub fn memo(&self, name: &str) -> Option<&Memo> {
        self.own.get(name).or_else(|| self.others.get(name))
    }

    pub fn is_waiting_to_sync(&self, name: &str) -> bool {
        self.state.outbox.iter().any(|c| c.memo == name)
    }

    pub fn failed_change(&self, name: &str) -> Option<&PendingChange> {
        self.state.outbox.iter().find(|c| c.memo == name && c.failure.is_some())
    }

    pub fn conflict_counterpart(&self, name: &str) -> Option<&str> {
        self.state.conflicts.get(name).map(String::as_str)
    }

    /// Memos for a timeline, search or filter, in timeline order.
    pub fn memos(&self, query: &MemoQuery) -> Vec<&Memo> {
        use crate::query::Scope;
        let me = self.user();
        let mut out: Vec<&Memo> = match query.scope {
            Scope::Mine => self.own.values().filter(|m| m.state == query.state).collect(),
            Scope::Everyone => {
                let mut v: Vec<&Memo> = self.own.values().filter(|m| m.state == query.state).collect();
                if query.state == MemoState::Normal {
                    v.extend(self.others.values().filter(|m| m.state == MemoState::Normal && m.creator != me && !m.is_comment()));
                }
                v
            }
            Scope::Others => self.others.values().filter(|m| m.state == MemoState::Normal && m.creator != me && !m.is_comment()).collect(),
        };
        out.retain(|m| !m.is_comment() && query.matches(m));
        let pinned_first = query.pinned_first();
        out.sort_by(|a, b| {
            if pinned_first && a.pinned != b.pinned {
                return b.pinned.cmp(&a.pinned);
            }
            b.created_at().cmp(&a.created_at()).then_with(|| b.name.cmp(&a.name))
        });
        out
    }

    /// Your memos per Space; the `None` key counts every memo, in a Space or not.
    pub fn space_counts(&self) -> HashMap<Option<String>, usize> {
        let mut counts: HashMap<Option<String>, usize> = HashMap::from([(None, 0)]);
        for m in self.own.values().filter(|m| m.state == MemoState::Normal) {
            *counts.entry(None).or_default() += 1;
            if let Some(space) = m.space_name() {
                *counts.entry(Some(space.to_string())).or_default() += 1;
            }
        }
        counts
    }

    /// The Space named `name`, if this account is a member.
    pub fn space(&self, name: &str) -> Option<&Space> {
        self.profile.spaces.iter().find(|s| s.name == name)
    }

    /// How many of your memos carry each tag, most-used first.
    pub fn tag_counts(&self) -> Vec<(String, usize)> {
        let mut counts: HashMap<String, usize> = HashMap::new();
        for m in self.own.values().filter(|m| m.state == MemoState::Normal) {
            for t in m.tag_hierarchy() {
                *counts.entry(t).or_default() += 1;
            }
        }
        let mut v: Vec<_> = counts.into_iter().collect();
        v.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        v
    }

    /// Memo counts per day (local date), for the activity heatmap.
    pub fn daily_counts(&self) -> HashMap<chrono::NaiveDate, usize> {
        let mut counts = HashMap::new();
        for m in self.own.values().filter(|m| m.state == MemoState::Normal) {
            *counts.entry(m.created_at().with_timezone(&chrono::Local).date_naive()).or_default() += 1;
        }
        counts
    }

    // MARK: Local changes

    /// Copies a file into the upload area and returns the attachment that stands in for it until
    /// it uploads.
    pub fn stage_upload(&self, data: &[u8], filename: &str, mime_type: &str) -> io::Result<Attachment> {
        let attachment = Attachment {
            name: format!("attachments/{}", generate_resource_id()),
            filename: filename.into(),
            mime_type: mime_type.into(),
            size: data.len() as i64,
            creator: self.user().into(),
            create_time: Some(Utc::now()),
            ..Default::default()
        };
        fs::create_dir_all(self.location.uploads_directory())?;
        fs::write(self.location.upload_file(&attachment.name), data)?;
        Ok(attachment)
    }

    /// Whether `attachment` exists only on this device so far.
    pub fn is_staged(&self, attachment: &Attachment) -> bool {
        self.location.upload_file(&attachment.name).exists()
    }

    fn queue(&mut self, change: PendingChange) {
        if self.is_on_device() {
            return;
        }
        enqueue(&mut self.state.outbox, change, self.in_flight);
    }

    /// Creates a memo locally and queues its upload.
    pub fn create(&mut self, draft: MemoDraft) -> String {
        let now = Utc::now();
        let mut memo = Memo {
            name: format!("memos/{}", draft.uid.unwrap_or_else(generate_resource_id)),
            creator: self.user().into(),
            content: draft.content,
            visibility: if draft.space.is_none() { draft.visibility.after_removing_space() } else { draft.visibility },
            state: MemoState::Normal,
            pinned: draft.pinned,
            space: draft.space,
            location: draft.location,
            attachments: draft.attachments.clone(),
            create_time: Some(now),
            update_time: Some(now),
            ..Default::default()
        };
        memo.refresh_derived_fields();
        memo.set_references(&draft.references);
        let name = memo.name.clone();
        let has_refs = !draft.references.is_empty();
        self.own.insert(name.clone(), memo.clone());
        if has_refs {
            self.reflect_references(&[memo]);
        }
        for a in draft.attachments.iter().filter(|a| self.is_staged(a)).cloned().collect::<Vec<_>>() {
            self.queue(PendingChange::new(&name, Operation::UploadAttachment { attachment: a.name }));
        }
        self.queue(PendingChange::new(&name, Operation::Create));
        self.did_change(true);
        name
    }

    /// Applies `edit` to one of your memos and queues the fields it touched.
    pub fn update(&mut self, name: &str, fields: &[MemoField], base: Option<BaseVersion>, edit: impl FnOnce(&mut Memo)) {
        let Some(before) = self.own.get(name).cloned() else { return };
        let mut memo = before.clone();
        edit(&mut memo);
        let mut fields: BTreeSet<MemoField> = fields.iter().copied().collect();
        // The server refuses to move a Space-visibility memo unless the visibility is sent too.
        if fields.contains(&MemoField::Space) || fields.contains(&MemoField::Visibility) {
            fields.insert(MemoField::Space);
            fields.insert(MemoField::Visibility);
        }
        if memo.content != before.content {
            memo.refresh_derived_fields();
        }
        // With no server to stamp it, the edit time is set here. Pinning and archiving don't count.
        if self.is_on_device() && !fields.iter().all(|f| matches!(f, MemoField::Pinned | MemoField::State)) {
            memo.update_time = Some(Utc::now());
        }
        self.own.insert(name.into(), memo.clone());
        if memo.references() != before.references() || (memo.snippet != before.snippet && !memo.references().is_empty()) {
            self.reflect_references(&[memo.clone()]);
        }
        if self.is_on_device() {
            for a in before.attachments.iter().filter(|a| !memo.attachments.iter().any(|b| b.name == a.name)) {
                let _ = fs::remove_file(self.location.upload_file(&a.name));
            }
        }
        let new_uploads: Vec<String> = memo
            .attachments
            .iter()
            .filter(|a| self.is_staged(a) && !before.attachments.iter().any(|b| b.name == a.name))
            .map(|a| a.name.clone())
            .collect();
        for attachment in new_uploads {
            self.queue(PendingChange::new(name, Operation::UploadAttachment { attachment }));
        }
        let base = fields
            .contains(&MemoField::Content)
            .then(|| base.unwrap_or(BaseVersion { update_time: before.updated_at(), content: before.content.clone() }));
        let sends_text = fields.contains(&MemoField::Content);
        let mut change = PendingChange::new(name, Operation::Update { fields, base });
        if sends_text {
            change.remember_text(&memo.content);
        }
        self.queue(change);
        self.did_change(true);
    }

    pub fn set_content(&mut self, name: &str, content: String) {
        self.update(name, &[MemoField::Content], None, |m| m.content = content);
    }

    pub fn set_pinned(&mut self, name: &str, pinned: bool) {
        self.update(name, &[MemoField::Pinned], None, |m| m.pinned = pinned);
    }

    pub fn set_archived(&mut self, name: &str, archived: bool) {
        self.update(name, &[MemoField::State], None, |m| m.state = if archived { MemoState::Archived } else { MemoState::Normal });
    }

    /// Moves a memo between Spaces and audiences.
    pub fn set_audience(&mut self, name: &str, visibility: Visibility, space: Option<String>) {
        self.update(name, &[MemoField::Visibility, MemoField::Space], None, |m| {
            m.visibility = if space.is_none() { visibility.after_removing_space() } else { visibility };
            m.space = space;
        });
    }

    pub fn toggle_task(&mut self, name: &str, line: usize) {
        let Some(memo) = self.own.get(name) else { return };
        let content = toggle_task(&memo.content, line);
        if content != memo.content {
            self.set_content(name, content);
        }
    }

    pub fn delete(&mut self, name: &str) {
        let Some(memo) = self.own.remove(name) else { return };
        for a in &memo.attachments {
            if self.is_staged(a) {
                let _ = fs::remove_file(self.location.upload_file(&a.name));
            }
        }
        self.queue(PendingChange::new(name, Operation::Delete));
        self.state.conflicts.remove(name);
        self.reflect_reference_sources(&[(name.to_string(), String::new(), vec![])]);
        self.did_change(true);
    }

    pub fn dismiss_conflict(&mut self, name: &str) {
        if let Some(other) = self.state.conflicts.remove(name) {
            self.state.conflicts.remove(&other);
        }
        self.did_change(false);
    }

    /// Drops a change the server keeps rejecting. The memo is refreshed on the next sync.
    pub fn discard_change(&mut self, id: Uuid) {
        let Some(change) = self.state.outbox.iter().find(|c| c.id == id).cloned() else { return };
        self.state.outbox.retain(|c| c.id != id);
        if change.is_create() {
            self.own.remove(&change.memo);
            self.state.outbox.retain(|c| c.memo != change.memo);
        }
        self.state.cursor = None;
        self.did_change(true);
    }

    // MARK: Server results (used by the sync engine)

    /// Folds in your memos from the server. A memo with queued changes keeps its local version.
    pub fn receive_own(&mut self, memos: Vec<Memo>) {
        if memos.is_empty() {
            return;
        }
        let mut received = Vec::new();
        for memo in memos {
            if self.is_waiting_to_sync(&memo.name) {
                continue;
            }
            let previous = self.own.get(&memo.name).or_else(|| self.others.get(&memo.name));
            let stored = keeping_snippets(memo, previous);
            self.others.remove(&stored.name);
            self.own.insert(stored.name.clone(), stored.clone());
            received.push(stored);
        }
        received.extend(self.pending_link_sources());
        self.reflect_references(&received);
        self.did_change_quietly();
    }

    /// Replaces the local copy with the server's complete list, dropping memos deleted elsewhere.
    pub fn replace_own(&mut self, memos: Vec<Memo>) {
        let server: HashSet<&str> = memos.iter().map(|m| m.name.as_str()).collect();
        let gone: Vec<String> = self
            .own
            .keys()
            .filter(|n| !server.contains(n.as_str()) && !self.is_waiting_to_sync(n))
            .cloned()
            .collect();
        for n in gone {
            self.own.remove(&n);
        }
        self.receive_own(memos);
        self.did_change_quietly();
    }

    pub fn receive_others(&mut self, memos: Vec<Memo>) {
        if memos.is_empty() {
            return;
        }
        let me = self.user().to_string();
        let (mine, theirs): (Vec<Memo>, Vec<Memo>) = memos.into_iter().partition(|m| m.creator == me);
        let mut sources = Vec::new();
        for memo in theirs {
            let previous = self.others.get(&memo.name).cloned();
            let stored = keeping_snippets(memo, previous.as_ref());
            sources.push(stored.clone());
            self.others.insert(stored.name.clone(), stored);
        }
        sources.extend(self.pending_link_sources());
        self.reflect_references(&sources);
        if self.others.len() > OTHERS_CACHE_LIMIT {
            let mut all: Vec<Memo> = self.others.drain().map(|(_, m)| m).collect();
            all.sort_by_key(|m| std::cmp::Reverse(m.created_at()));
            all.truncate(OTHERS_CACHE_LIMIT);
            self.others = all.into_iter().map(|m| (m.name.clone(), m)).collect();
        }
        self.receive_own(mine);
        self.did_change_quietly();
    }

    /// Stores a memo fetched on its own (opening a memo, a comment's parent).
    pub fn receive(&mut self, memo: Memo) {
        if memo.creator == self.user() {
            self.receive_own(vec![memo]);
        } else {
            self.receive_others(vec![memo]);
        }
    }

    /// The server says the memo doesn't exist: remove it, unless its create is still queued.
    pub fn remove_missing(&mut self, name: &str) {
        if self.own.get(name).is_none() && self.others.get(name).is_none() {
            return;
        }
        if self.state.outbox.iter().any(|c| c.memo == name && c.is_create()) {
            return;
        }
        self.own.remove(name);
        self.others.remove(name);
        self.state.outbox.retain(|c| c.memo != name);
        self.did_change_quietly();
    }

    /// Records a finished upload. `memo` is the server's version, when the change returned one.
    pub fn complete(&mut self, change: &PendingChange, server_memo: Option<Memo>) {
        self.state.outbox.retain(|c| c.id != change.id);
        if change.is_delete() {
            self.state.outbox.retain(|c| c.memo != change.memo);
        }
        if let Some(memo) = server_memo
            && self.own.contains_key(&memo.name)
        {
            let still_queued = self.is_waiting_to_sync(&memo.name);
            if still_queued {
                let local = self.own.get_mut(&memo.name).unwrap();
                local.update_time = memo.update_time;
                local.reactions = memo.reactions.clone();
                // A later text edit rebases onto the text that just uploaded.
                if change.sent_content() {
                    self.rebase_queued_updates(&memo);
                }
            } else {
                let stored = keeping_snippets(memo.clone(), self.own.get(&memo.name));
                self.own.insert(memo.name.clone(), stored);
            }
            if let Some(stored) = self.own.get(&memo.name).cloned() {
                self.reflect_references(&[stored]);
            }
        }
        self.did_change_quietly();
    }

    /// Swaps a staged attachment for the uploaded one in the memo that uses it.
    pub fn complete_upload(&mut self, change: &PendingChange, attachment: Attachment, staged_name: &str) {
        self.state.outbox.retain(|c| c.id != change.id);
        if let Some(memo) = self.own.get_mut(&change.memo)
            && let Some(slot) = memo.attachments.iter_mut().find(|a| a.name == staged_name)
        {
            *slot = attachment;
        }
        let _ = fs::remove_file(self.location.upload_file(staged_name));
        self.did_change_quietly();
    }

    pub fn record_attempt(&mut self, id: Uuid, failure: Option<String>) {
        if let Some(c) = self.state.outbox.iter_mut().find(|c| c.id == id) {
            c.attempts += 1;
            c.failure = failure;
        }
        self.did_change_quietly();
    }

    /// Text changed on both sides: the device's version became `copy`, and `original` returns to
    /// the server's text. Both get the banner.
    ///
    /// A text edit made while the split was uploading keeps the local memo as it is: that edit
    /// is still queued and is checked against the server (and split again if need be) when it
    /// uploads.
    ///
    /// Other edits made meanwhile (pinning, moving, files) stay too: only the text returns to the
    /// server's. A memo deleted meanwhile stays deleted, and the copy then stands alone.
    pub fn record_conflict(&mut self, original: Memo, copy: Memo) {
        self.own.insert(copy.name.clone(), copy.clone());
        let Some(local) = self.own.get_mut(&original.name) else {
            self.did_change_quietly();
            return;
        };
        let queued: Vec<&PendingChange> = self.state.outbox.iter().filter(|c| c.memo == original.name).collect();
        let newer_text_queued = queued.iter().any(|c| c.sent_content());
        if queued.is_empty() {
            *local = original.clone();
        } else if !newer_text_queued {
            local.content = original.content.clone();
            local.update_time = original.update_time;
            local.reactions = original.reactions.clone();
            local.refresh_derived_fields();
        }
        // A memo split again pairs with its newest copy; the older copy's banner goes.
        for name in [&original.name, &copy.name] {
            if let Some(old) = self.state.conflicts.remove(name.as_str()) {
                self.state.conflicts.remove(&old);
            }
        }
        self.state.conflicts.insert(original.name.clone(), copy.name.clone());
        self.state.conflicts.insert(copy.name.clone(), original.name.clone());
        self.did_change_quietly();
    }

    /// Drops attachments the server no longer has, without queuing a change: the change being
    /// uploaded sends the memo's current attachments.
    pub fn remove_attachments(&mut self, name: &str, gone: &HashSet<String>) {
        if let Some(memo) = self.own.get_mut(name) {
            memo.attachments.retain(|a| !gone.contains(&a.name));
            self.did_change_quietly();
        }
    }

    /// Drops links to memos the server no longer has, without queuing a change.
    pub fn remove_references(&mut self, name: &str, targets: &HashSet<String>) {
        let Some(memo) = self.own.get_mut(name) else { return };
        let keep: Vec<String> = memo.references().into_iter().filter(|t| !targets.contains(t)).collect();
        memo.set_references(&keep);
        let memo = memo.clone();
        self.reflect_references(&[memo]);
        self.did_change_quietly();
    }

    /// Moves the change-fetch cursor to the newest `update_time` a pull saw.
    pub fn advance_cursor(&mut self, memos: &[Memo]) {
        if let Some(newest) = memos.iter().map(Memo::updated_at).max()
            && self.state.cursor.is_none_or(|c| newest > c)
        {
            self.state.cursor = Some(newest);
        }
    }

    pub fn set_profile(&mut self, profile: ProfileCache) {
        if profile != self.profile {
            self.profile = profile;
            self.did_change_quietly();
        }
    }

    pub fn mark_synced(&mut self, full: bool) {
        let now = Utc::now();
        self.state.last_sync_at = Some(now);
        if full {
            self.state.last_full_compare_at = Some(now);
        }
        self.did_change_quietly();
    }

    // MARK: Links

    /// Your memos whose links haven't uploaded yet; they win over what a fetched memo says.
    fn pending_link_sources(&self) -> Vec<Memo> {
        let names: HashSet<&str> = self
            .state
            .outbox
            .iter()
            .filter(|c| match &c.operation {
                Operation::Create => true,
                Operation::Update { fields, .. } => fields.contains(&MemoField::Relations),
                _ => false,
            })
            .map(|c| c.memo.as_str())
            .collect();
        names.into_iter().filter_map(|n| self.own.get(n).cloned()).collect()
    }

    fn reflect_references(&mut self, memos: &[Memo]) {
        let sources: Vec<(String, String, Vec<String>)> =
            memos.iter().map(|m| (m.name.clone(), m.snippet.clone(), m.references())).collect();
        self.reflect_reference_sources(&sources);
    }

    /// Keeps the other end of each link in step: a memo that `sources` link to lists them under
    /// "Referenced by", and one they stopped linking to doesn't.
    fn reflect_reference_sources(&mut self, sources: &[(String, String, Vec<String>)]) {
        if sources.is_empty() {
            return;
        }
        let source_names: HashSet<&str> = sources.iter().map(|s| s.0.as_str()).collect();
        let mut wanted: HashMap<&str, Vec<(&str, &str)>> = HashMap::new();
        for (name, snippet, refs) in sources {
            for t in refs {
                wanted.entry(t.as_str()).or_default().push((name.as_str(), snippet.as_str()));
            }
        }
        let adjust = |memo: &Memo| -> Option<Memo> {
            let is_backlink = |r: &Relation| {
                r.kind == RelationType::Reference && r.related_memo.name == memo.name && source_names.contains(r.memo.name.as_str())
            };
            let want = wanted.get(memo.name.as_str()).cloned().unwrap_or_default();
            let current: Vec<&Relation> = memo.relations.iter().filter(|r| is_backlink(r)).collect();
            let same_names = current.iter().map(|r| r.memo.name.as_str()).eq(want.iter().map(|w| w.0));
            let snippet_changed = current.iter().zip(&want).any(|(r, w)| r.memo.snippet != w.1 && !w.1.is_empty());
            if same_names && !snippet_changed {
                return None;
            }
            let mut memo = memo.clone();
            let old: Vec<Relation> = current.into_iter().cloned().collect();
            memo.relations.retain(|r| !is_backlink(r));
            for (source, snippet) in want {
                let snippet = if snippet.is_empty() {
                    old.iter().find(|r| r.memo.name == source).map(|r| r.memo.snippet.clone()).unwrap_or_default()
                } else {
                    snippet.to_string()
                };
                memo.relations.push(Relation::reference(source, &memo.name, &snippet));
            }
            Some(memo)
        };
        let touches = |name: &str, memo: &Memo| {
            wanted.contains_key(name) || memo.relations.iter().any(|r| source_names.contains(r.memo.name.as_str()))
        };
        let own_changes: Vec<Memo> = self.own.iter().filter(|(n, m)| touches(n, m)).filter_map(|(_, m)| adjust(m)).collect();
        let others_changes: Vec<Memo> = self.others.iter().filter(|(n, m)| touches(n, m)).filter_map(|(_, m)| adjust(m)).collect();
        for m in own_changes {
            self.own.insert(m.name.clone(), m);
        }
        for m in others_changes {
            self.others.insert(m.name.clone(), m);
        }
    }

    fn rebase_queued_updates(&mut self, memo: &Memo) {
        for c in self.state.outbox.iter_mut().filter(|c| c.memo == memo.name) {
            if let Operation::Update { base: Some(base), .. } = &mut c.operation {
                *base = BaseVersion { update_time: memo.updated_at(), content: memo.content.clone() };
            }
        }
    }

    fn did_change(&mut self, _own: bool) {
        self.revision += 1;
        self.dirty = true;
        self.local_change = true;
    }

    fn did_change_quietly(&mut self) {
        self.revision += 1;
        self.dirty = true;
    }
}

/// The server leaves snippets out of list responses; keep the ones a single fetch brought.
fn keeping_snippets(mut memo: Memo, previous: Option<&Memo>) -> Memo {
    let Some(previous) = previous else { return memo };
    for r in memo.relations.iter_mut() {
        if let Some(known) = previous
            .relations
            .iter()
            .find(|k| k.memo.name == r.memo.name && k.related_memo.name == r.related_memo.name)
        {
            if r.memo.snippet.is_empty() {
                r.memo.snippet = known.memo.snippet.clone();
            }
            if r.related_memo.snippet.is_empty() {
                r.related_memo.snippet = known.related_memo.snippet.clone();
            }
        }
    }
    memo
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::query::{MemoQuery, Scope};

    fn store() -> (tempfile::TempDir, MemoStore) {
        let dir = tempfile::tempdir().unwrap();
        let loc = AccountLocation::server(dir.path(), "https://x", "users/me");
        (dir, MemoStore::load(loc))
    }

    #[test]
    fn create_update_delete_queue() {
        let (_d, mut s) = store();
        let name = s.create(MemoDraft { content: "hello #a".into(), ..Default::default() });
        assert_eq!(s.own[&name].tags, vec!["a"]);
        s.set_pinned(&name, true);
        assert_eq!(s.state.outbox.len(), 1, "update merges into the queued create");
        let memos = s.memos(&MemoQuery::new(Scope::Mine));
        assert_eq!(memos.len(), 1);
        s.delete(&name);
        assert!(s.state.outbox.is_empty());
        assert!(s.own.is_empty());
    }

    #[test]
    fn server_data_never_overwrites_queued_edits() {
        let (_d, mut s) = store();
        let mut server = Memo { name: "memos/a".into(), creator: "users/me".into(), content: "v1".into(), ..Default::default() };
        s.receive_own(vec![server.clone()]);
        s.set_content("memos/a", "local".into());
        server.content = "v2".into();
        s.receive_own(vec![server]);
        assert_eq!(s.own["memos/a"].content, "local");
    }

    #[test]
    fn backlinks_follow_references() {
        let (_d, mut s) = store();
        s.receive_own(vec![Memo { name: "memos/t".into(), creator: "users/me".into(), ..Default::default() }]);
        let name = s.create(MemoDraft { content: "see".into(), references: vec!["memos/t".into()], ..Default::default() });
        assert_eq!(s.own["memos/t"].referenced_by(), vec![name.clone()]);
        s.delete(&name);
        assert!(s.own["memos/t"].referenced_by().is_empty());
    }

    #[test]
    fn spaces_filter_and_count() {
        let (_d, mut s) = store();
        s.create(MemoDraft { content: "in a space".into(), space: Some("spaces/home".into()), visibility: Visibility::Space, ..Default::default() });
        s.create(MemoDraft { content: "nowhere".into(), ..Default::default() });
        let q = MemoQuery { space: Some("spaces/home".into()), ..MemoQuery::new(Scope::Mine) };
        assert_eq!(s.memos(&q).len(), 1);
        assert_eq!(s.memos(&MemoQuery::new(Scope::Mine)).len(), 2);
        let counts = s.space_counts();
        assert_eq!(counts[&None], 2);
        assert_eq!(counts[&Some("spaces/home".to_string())], 1);
        // Leaving a Space drops Space visibility to Private.
        let name = s.memos(&q)[0].name.clone();
        s.set_audience(&name, Visibility::Space, None);
        assert_eq!(s.own[&name].visibility, Visibility::Private);
        assert_eq!(s.own[&name].space, None);
    }

    #[test]
    fn saves_and_loads() {
        let (_d, mut s) = store();
        s.create(MemoDraft { content: "persist me".into(), ..Default::default() });
        s.save().unwrap();
        let again = MemoStore::load(s.location.clone());
        assert_eq!(again.own.len(), 1);
        assert_eq!(again.state.outbox.len(), 1);
    }
}
