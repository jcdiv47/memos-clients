//! Changes to your own memos that haven't reached the server yet. Changes upload in the order
//! they were made; the memo's current local state is what gets sent.

use std::collections::BTreeSet;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::model::Time;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PendingChange {
    pub id: Uuid,
    /// `memos/{uid}`. The app picks the UID for new memos.
    pub memo: String,
    pub operation: Operation,
    pub created_at: Time,
    pub attempts: u32,
    /// Set when the server rejected the change for a reason retrying won't fix. The change
    /// stays queued, and visible, until the person deals with it.
    pub failure: Option<String>,
    /// Every text this device gave the memo while the change waited (newest last). Finding one
    /// of them on the server means an earlier attempt landed and only its answer was lost, not
    /// that someone else edited the memo.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub own_texts: Vec<String>,
}

/// How many of a change's own texts are remembered.
const OWN_TEXTS_LIMIT: usize = 16;

impl PendingChange {
    /// Remembers `text` as one this device wrote.
    pub fn remember_text(&mut self, text: &str) {
        self.own_texts.retain(|t| t != text);
        self.own_texts.push(text.to_string());
        if self.own_texts.len() > OWN_TEXTS_LIMIT {
            self.own_texts.remove(0);
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Operation {
    Create,
    Update { fields: BTreeSet<MemoField>, base: Option<BaseVersion> },
    Delete,
    /// Uploads a staged file for `memo` before the memo itself is created or updated.
    UploadAttachment { attachment: String },
}

/// An update-mask path the app sends.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MemoField {
    Content,
    Visibility,
    Pinned,
    State,
    Space,
    Location,
    Attachments,
    /// The memos this one links to, sent as the complete set.
    Relations,
}

impl MemoField {
    /// The field-mask path in protobuf JSON (lowerCamelCase).
    pub fn path(self) -> &'static str {
        match self {
            MemoField::Content => "content",
            MemoField::Visibility => "visibility",
            MemoField::Pinned => "pinned",
            MemoField::State => "state",
            MemoField::Space => "space",
            MemoField::Location => "location",
            MemoField::Attachments => "attachments",
            MemoField::Relations => "relations",
        }
    }
}

/// The server version an edit started from, to detect that someone else changed the text.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct BaseVersion {
    pub update_time: Time,
    pub content: String,
}

impl PendingChange {
    pub fn new(memo: impl Into<String>, operation: Operation) -> Self {
        PendingChange { id: Uuid::new_v4(), memo: memo.into(), operation, created_at: Utc::now(), attempts: 0, failure: None, own_texts: vec![] }
    }

    /// Whether uploading this change sends the memo's text.
    pub fn sent_content(&self) -> bool {
        match &self.operation {
            Operation::Create => true,
            Operation::Update { fields, .. } => fields.contains(&MemoField::Content),
            _ => false,
        }
    }

    pub fn is_create(&self) -> bool {
        matches!(self.operation, Operation::Create)
    }

    pub fn is_delete(&self) -> bool {
        matches!(self.operation, Operation::Delete)
    }
}

/// Adds `change`, merging it into what's queued for the same memo where the result uploads the
/// same thing in fewer requests. `in_flight` is the change uploading right now; never merged into.
pub fn enqueue(outbox: &mut Vec<PendingChange>, change: PendingChange, in_flight: Option<Uuid>) {
    let mergeable = |e: &PendingChange| e.memo == change.memo && Some(e.id) != in_flight && e.failure.is_none();
    // A merge target must come after every attachment upload queued for the memo.
    let last_upload = outbox
        .iter()
        .rposition(|e| e.memo == change.memo && matches!(e.operation, Operation::UploadAttachment { .. }));
    let after_uploads = |i: usize| last_upload.is_none_or(|u| i > u);

    match &change.operation {
        Operation::Update { fields, base } => {
            // A queued create sends the memo's latest state anyway.
            if let Some(i) = outbox.iter().position(|e| mergeable(e) && e.is_create())
                && after_uploads(i)
            {
                return;
            }
            if let Some(i) = outbox.iter().rposition(mergeable)
                && after_uploads(i)
                && let Operation::Update { fields: existing, base: existing_base } = &mut outbox[i].operation
            {
                existing.extend(fields.iter().copied());
                if existing_base.is_none() {
                    *existing_base = base.clone();
                }
                for text in &change.own_texts {
                    outbox[i].remember_text(text);
                }
                return;
            }
            outbox.push(change);
        }
        Operation::Delete => {
            let had_create = outbox.iter().any(|e| mergeable(e) && e.is_create());
            // Nothing queued for the memo matters once it's deleted, failed changes included.
            outbox.retain(|e| e.memo != change.memo || Some(e.id) == in_flight);
            // A memo that never reached the server needs no delete.
            if had_create && !outbox.iter().any(|e| e.memo == change.memo) {
                return;
            }
            outbox.push(change);
        }
        Operation::Create | Operation::UploadAttachment { .. } => outbox.push(change),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn update(memo: &str, fields: &[MemoField]) -> PendingChange {
        PendingChange::new(memo, Operation::Update { fields: fields.iter().copied().collect(), base: None })
    }

    #[test]
    fn updates_merge_into_create() {
        let mut q = vec![];
        enqueue(&mut q, PendingChange::new("memos/a", Operation::Create), None);
        enqueue(&mut q, update("memos/a", &[MemoField::Content]), None);
        assert_eq!(q.len(), 1);
    }

    #[test]
    fn updates_merge_together_but_not_into_in_flight() {
        let mut q = vec![];
        enqueue(&mut q, update("memos/a", &[MemoField::Content]), None);
        enqueue(&mut q, update("memos/a", &[MemoField::Pinned]), None);
        assert_eq!(q.len(), 1);
        let Operation::Update { fields, .. } = &q[0].operation else { panic!() };
        assert_eq!(fields.len(), 2);
        let id = q[0].id;
        enqueue(&mut q, update("memos/a", &[MemoField::State]), Some(id));
        assert_eq!(q.len(), 2);
    }

    #[test]
    fn delete_of_unsent_memo_drops_everything() {
        let mut q = vec![];
        enqueue(&mut q, PendingChange::new("memos/a", Operation::Create), None);
        enqueue(&mut q, PendingChange::new("memos/a", Operation::Delete), None);
        assert!(q.is_empty());
        enqueue(&mut q, update("memos/b", &[MemoField::Content]), None);
        enqueue(&mut q, PendingChange::new("memos/b", Operation::Delete), None);
        assert_eq!(q.len(), 1);
        assert!(q[0].is_delete());
    }

    #[test]
    fn updates_wait_behind_uploads() {
        let mut q = vec![];
        enqueue(&mut q, PendingChange::new("memos/a", Operation::Create), None);
        enqueue(&mut q, PendingChange::new("memos/a", Operation::UploadAttachment { attachment: "attachments/x".into() }), None);
        enqueue(&mut q, update("memos/a", &[MemoField::Attachments]), None);
        assert_eq!(q.len(), 3);
    }
}
