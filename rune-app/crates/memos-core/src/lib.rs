//! Platform-independent core of the Memos app: the Connect-JSON API client (both the current
//! `memos.api` and 0.31's `memos.api.v1`), the offline store with its outbox, and the sync engine.
//! Nothing here touches UI; the Rune app (`memos-app`) drives it.

pub mod client;
pub mod content;
pub mod dialect;
pub mod model;
pub mod outbox;
pub mod query;
pub mod store;
pub mod sync;

pub use client::{ApiError, ApiResult, Client, Code, CredentialStore, Credentials, MemoryCredentialStore};
pub use dialect::Dialect;
pub use model::*;
pub use outbox::{MemoField, Operation, PendingChange};
pub use query::{Flag, MemoQuery, Scope};
pub use store::{AccountLocation, MemoDraft, MemoStore, ProfileCache, SyncState};
pub use sync::{SharedStore, SyncEngine, SyncStatus};
