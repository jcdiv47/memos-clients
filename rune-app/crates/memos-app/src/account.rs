//! Where the app keeps things between launches: the signed-in session's credentials in the
//! platform keychain, which library was open last, and each account's files.
//!
//! Everything here blocks (disk, keychain, network); call it off the UI thread.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use memos_core::{
    AccountLocation, ApiError, Client, Code, CredentialStore, Credentials, Dialect, MemoStore, SharedStore, SyncEngine,
};
use serde::{Deserialize, Serialize};

const KEYCHAIN_SERVICE: &str = "dev.jcdiv47.memos.rune.session";

/// The app's data directory: `~/Library/Application Support/Memos Rune` on macOS, and the same
/// path inside the app container on iOS. `MEMOS_DATA_DIR` overrides it (tests, screenshots).
pub fn data_root() -> PathBuf {
    if let Some(dir) = std::env::var_os("MEMOS_DATA_DIR") {
        return PathBuf::from(dir);
    }
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    home.join("Library").join("Application Support").join("Memos Rune")
}

/// Which library opens at launch.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum LastSession {
    #[default]
    None,
    #[serde(rename_all = "camelCase")]
    Server { server_url: String, user: String },
    OnDevice,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub last: LastSession,
    /// "system", "light" or "dark".
    pub appearance: String,
    /// The Space each account's timeline shows, by the account's data directory.
    pub spaces: std::collections::HashMap<String, String>,
}

impl Settings {
    fn path() -> PathBuf {
        data_root().join("settings.json")
    }

    pub fn load() -> Settings {
        std::fs::read(Self::path()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    pub fn save(&self) {
        let _ = std::fs::create_dir_all(data_root());
        let _ = std::fs::write(Self::path(), serde_json::to_vec_pretty(self).unwrap_or_default());
    }

    pub fn update(f: impl FnOnce(&mut Settings)) {
        let mut s = Settings::load();
        f(&mut s);
        s.save();
    }
}

/// Credentials in the platform keychain (in memory for headless runs), cached so the keychain
/// is read once per process.
pub struct KeychainStore {
    store: rune::credentials::Credentials,
    cache: Mutex<Option<Option<Credentials>>>,
}

impl KeychainStore {
    pub fn new() -> Self {
        let store = if std::env::var_os("MEMOS_MEMORY_CREDENTIALS").is_some() {
            rune::credentials::Credentials::memory()
        } else {
            rune::credentials::Credentials::system()
        };
        KeychainStore { store, cache: Mutex::new(None) }
    }

    /// Where the session goes when the keychain refuses it. None for in-memory stores.
    fn fallback_path(&self) -> Option<PathBuf> {
        self.store.is_persistent().then(|| data_root().join("session.json"))
    }
}

fn write_private(path: &std::path::Path, bytes: &[u8]) {
    let _ = std::fs::create_dir_all(data_root());
    let tmp = path.with_extension("tmp");
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let file = std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&tmp);
        if let Ok(mut f) = file
            && f.write_all(bytes).is_ok()
        {
            let _ = std::fs::rename(&tmp, path);
        }
    }
    #[cfg(not(unix))]
    if std::fs::write(&tmp, bytes).is_ok() {
        let _ = std::fs::rename(&tmp, path);
    }
}

impl CredentialStore for KeychainStore {
    fn load(&self) -> Option<Credentials> {
        let mut cache = self.cache.lock().unwrap();
        if let Some(c) = cache.as_ref() {
            return c.clone();
        }
        let from_keychain = self.store.read(KEYCHAIN_SERVICE).ok().flatten().map(|c| c.secret().to_vec());
        let loaded = from_keychain
            .or_else(|| self.fallback_path().and_then(|p| std::fs::read(p).ok()))
            .and_then(|bytes| serde_json::from_slice::<Credentials>(&bytes).ok());
        *cache = Some(loaded.clone());
        loaded
    }

    fn save(&self, credentials: Option<&Credentials>) {
        *self.cache.lock().unwrap() = Some(credentials.cloned());
        let fallback = self.fallback_path();
        match credentials {
            Some(c) => {
                let bytes = serde_json::to_vec(c).unwrap_or_default();
                match self.store.write(KEYCHAIN_SERVICE, &c.user, &bytes) {
                    Ok(()) => {
                        if let Some(p) = &fallback {
                            let _ = std::fs::remove_file(p);
                        }
                    }
                    // A build without keychain entitlements (an ad-hoc signed Simulator or
                    // development build) can't write the keychain: keep the session in a file
                    // only this user can read, inside the app's own data directory.
                    Err(e) => {
                        eprintln!("memos: keychain unavailable ({e:?}); keeping the session in the app's data directory");
                        if let Some(p) = &fallback {
                            write_private(p, &bytes);
                        }
                    }
                }
            }
            None => {
                let _ = self.store.delete(KEYCHAIN_SERVICE);
                if let Some(p) = &fallback {
                    let _ = std::fs::remove_file(p);
                }
            }
        }
    }
}

/// One open library: a server account or the on-device one.
pub struct Account {
    pub engine: SyncEngine,
    /// Where the store's files are; fixed for the account's life, readable without the lock.
    pub location: AccountLocation,
    pub store: SharedStore,
    pub on_device: bool,
}

impl Account {
    pub fn client(&self) -> Option<&Arc<Client>> {
        self.engine.client()
    }

    /// Opens the library the app had open last, if any.
    pub fn restore(notify: memos_core::sync::Notify, on_expired: impl Fn() + Send + Sync + 'static) -> Option<Account> {
        match Settings::load().last {
            LastSession::None => None,
            LastSession::OnDevice => Some(Account::on_device(notify)),
            LastSession::Server { server_url, user } => {
                let keychain = Arc::new(KeychainStore::new());
                let saved = keychain.load()?;
                if saved.server_url != server_url || saved.user != user {
                    return None;
                }
                let client = Arc::new(Client::new(&server_url, keychain, on_expired));
                Some(Account::server(client, &user, notify))
            }
        }
    }

    pub fn on_device(notify: memos_core::sync::Notify) -> Account {
        let location = AccountLocation::on_device(&data_root());
        let store = Arc::new(Mutex::new(MemoStore::load(location.clone())));
        Settings::update(|s| s.last = LastSession::OnDevice);
        Account { engine: SyncEngine::start(None, store.clone(), notify), location, store, on_device: true }
    }

    pub fn server(client: Arc<Client>, user: &str, notify: memos_core::sync::Notify) -> Account {
        let location = AccountLocation::server(&data_root(), client.server_url(), user);
        let store = Arc::new(Mutex::new(MemoStore::load(location.clone())));
        Settings::update(|s| s.last = LastSession::Server { server_url: client.server_url().into(), user: user.into() });
        let engine = SyncEngine::start(Some(client), store.clone(), notify);
        engine.sync(false);
        Account { engine, location, store, on_device: false }
    }
}

/// How someone signs in.
#[derive(Clone, Debug)]
pub enum SignIn {
    Password { username: String, password: String },
    AccessToken(String),
}

/// Checks the server, signs in and returns the ready client and the user's resource name.
pub fn sign_in(server: &str, how: SignIn, on_expired: impl Fn() + Send + Sync + 'static) -> Result<(Arc<Client>, String), String> {
    let url = Client::normalized_server_url(server).ok_or("Enter the address of your Memos server.")?;
    let keychain = Arc::new(KeychainStore::new());
    let client = Client::new(&url, keychain, on_expired);
    match client.detect_dialect() {
        Ok(Some(_)) => {}
        Ok(None) => {
            return Err(format!(
                "That doesn't look like a Memos server, or it's older than {}.",
                Dialect::OLDEST_SUPPORTED_RELEASE
            ));
        }
        Err(e) => return Err(format!("Couldn't reach the server: {e}")),
    }
    let user = match how {
        SignIn::Password { username, password } => client.sign_in_password(username.trim(), &password),
        SignIn::AccessToken(token) => client.sign_in_access_token(&token),
    }
    .map_err(describe)?;
    Ok((Arc::new(client), user.name))
}

fn describe(e: ApiError) -> String {
    match e.code {
        Code::Unauthenticated | Code::InvalidArgument | Code::NotFound | Code::PermissionDenied if e.message.is_empty() => {
            "The username or password is wrong.".into()
        }
        _ => e.to_string(),
    }
}
