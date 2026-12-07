//! The keychain store: a sign-in in progress keeps its credentials to itself until accepted,
//! and every load sees what another process stored since. Headless runs use Rune's
//! process-wide in-memory credential store in place of the Keychain, so nothing real is touched.

use memos_app::account::KeychainStore;
use memos_core::{CredentialStore, Credentials, Dialect};

fn creds(user: &str, refresh: &str) -> Credentials {
    Credentials {
        server_url: "http://localhost:5230".into(),
        user: user.into(),
        access_token: "a".into(),
        access_token_expiry: chrono::Utc::now(),
        refresh_token: Some(refresh.into()),
        dialect: Dialect::Current,
    }
}

#[test]
fn deferred_sign_in_and_read_through() {
    let dir = tempfile::tempdir().unwrap();
    unsafe { std::env::set_var("MEMOS_DATA_DIR", dir.path()) };
    // Puts Rune's credentials in headless (shared, in-memory) mode.
    let _rt = memos_app::app().headless_runtime((400.0, 400.0), rune::Env::new(false, 1.0));

    let active = KeychainStore::new();
    active.save(Some(&creds("users/b", "b1")));

    // A sign-in still in progress writes nothing, and its sign-out deletes nothing.
    let pending = KeychainStore::deferred();
    pending.save(Some(&creds("users/a", "a1")));
    assert_eq!(active.load().unwrap().user, "users/b");
    pending.save(None);
    assert_eq!(active.load().unwrap().user, "users/b", "an abandoned sign-in leaves the session alone");

    // Accepted: it goes to the keychain.
    let accepted = KeychainStore::deferred();
    accepted.save(Some(&creds("users/c", "c1")));
    accepted.activate();
    assert_eq!(active.load().unwrap().user, "users/c");

    // Another process rotates the refresh token; the next load sees it.
    let other_process = KeychainStore::new();
    other_process.save(Some(&creds("users/c", "c2")));
    assert_eq!(accepted.load().unwrap().refresh_token.as_deref(), Some("c2"));
}
