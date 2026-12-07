//! A blocking Connect-JSON client for one Memos instance, with the session handling the web
//! client does: a short-lived access token in memory, refreshed through the `memos_refresh`
//! cookie before it expires and once more when a call comes back unauthenticated.
//!
//! Calls block; run them off the UI thread.

use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine;
use chrono::{DateTime, Utc};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::dialect::Dialect;
use crate::model::{Attachment, User};

/// A failed call, reduced to the distinctions the app acts on.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ApiError {
    pub code: Code,
    pub message: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Code {
    Canceled,
    Unknown,
    InvalidArgument,
    DeadlineExceeded,
    NotFound,
    AlreadyExists,
    PermissionDenied,
    ResourceExhausted,
    FailedPrecondition,
    Aborted,
    OutOfRange,
    Unimplemented,
    Internal,
    Unavailable,
    DataLoss,
    Unauthenticated,
}

impl Code {
    fn parse(s: &str) -> Code {
        match s {
            "canceled" => Code::Canceled,
            "invalid_argument" => Code::InvalidArgument,
            "deadline_exceeded" => Code::DeadlineExceeded,
            "not_found" => Code::NotFound,
            "already_exists" => Code::AlreadyExists,
            "permission_denied" => Code::PermissionDenied,
            "resource_exhausted" => Code::ResourceExhausted,
            "failed_precondition" => Code::FailedPrecondition,
            "aborted" => Code::Aborted,
            "out_of_range" => Code::OutOfRange,
            "unimplemented" => Code::Unimplemented,
            "internal" => Code::Internal,
            "unavailable" => Code::Unavailable,
            "data_loss" => Code::DataLoss,
            "unauthenticated" => Code::Unauthenticated,
            _ => Code::Unknown,
        }
    }

    fn from_http(status: u16) -> Code {
        match status {
            400 => Code::InvalidArgument,
            401 => Code::Unauthenticated,
            403 => Code::PermissionDenied,
            404 => Code::NotFound,
            408 => Code::DeadlineExceeded,
            409 => Code::AlreadyExists,
            429 | 502 | 503 | 504 => Code::Unavailable,
            501 => Code::Unimplemented,
            _ => Code::Unknown,
        }
    }
}

impl ApiError {
    pub fn new(code: Code, message: impl Into<String>) -> Self {
        ApiError { code, message: message.into() }
    }

    pub fn session_expired() -> Self {
        ApiError::new(Code::Unauthenticated, "Your session has expired. Sign in again.")
    }

    /// The request never got an answer: no network, DNS failure, timeout, dropped connection.
    pub fn is_connectivity(&self) -> bool {
        matches!(self.code, Code::Unavailable | Code::DeadlineExceeded)
    }

    pub fn is_session_expired(&self) -> bool {
        self.code == Code::Unauthenticated
    }
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if self.message.is_empty() { write!(f, "{:?}", self.code) } else { f.write_str(&self.message) }
    }
}

impl std::error::Error for ApiError {}

pub type ApiResult<T> = Result<T, ApiError>;

/// What it takes to talk to one instance as one user.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Credentials {
    pub server_url: String,
    /// `users/{username}`.
    pub user: String,
    pub access_token: String,
    pub access_token_expiry: DateTime<Utc>,
    /// Value of the `memos_refresh` cookie. Rotated on every refresh. `None` for access-token
    /// sign-ins.
    pub refresh_token: Option<String>,
    #[serde(default)]
    pub dialect: Dialect,
}

/// Persists credentials: the platform keychain in the app, memory in tests.
pub trait CredentialStore: Send + Sync {
    fn load(&self) -> Option<Credentials>;
    fn save(&self, credentials: Option<&Credentials>);
}

#[derive(Default)]
pub struct MemoryCredentialStore(Mutex<Option<Credentials>>);

impl CredentialStore for MemoryCredentialStore {
    fn load(&self) -> Option<Credentials> {
        self.0.lock().unwrap().clone()
    }
    fn save(&self, credentials: Option<&Credentials>) {
        *self.0.lock().unwrap() = credentials.cloned();
    }
}

const REFRESH_COOKIE: &str = "memos_refresh";
/// Refresh this long before stated expiry, for clock skew.
const EXPIRY_MARGIN_SECS: i64 = 60;

pub struct Client {
    server_url: String,
    agent: ureq::Agent,
    dialect: Mutex<Dialect>,
    store: Arc<dyn CredentialStore>,
    cached: Mutex<Option<Credentials>>,
    /// Serializes refreshes so concurrent calls share one rotation.
    refresh_lock: Mutex<()>,
    on_session_expired: Box<dyn Fn() + Send + Sync>,
}

struct RawResponse {
    status: u16,
    set_cookies: Vec<String>,
    content_type: String,
    body: Vec<u8>,
}

impl Client {
    pub fn new(server_url: &str, store: Arc<dyn CredentialStore>, on_session_expired: impl Fn() + Send + Sync + 'static) -> Self {
        let saved = store.load();
        let dialect = saved.as_ref().filter(|c| c.server_url == server_url).map(|c| c.dialect).unwrap_or_default();
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(60)))
            .timeout_connect(Some(Duration::from_secs(15)))
            .http_status_as_error(false)
            .user_agent("Memos-Rune/0.1")
            .build()
            .into();
        Client {
            server_url: server_url.trim_end_matches('/').to_string(),
            agent,
            dialect: Mutex::new(dialect),
            cached: Mutex::new(saved),
            store,
            refresh_lock: Mutex::new(()),
            on_session_expired: Box::new(on_session_expired),
        }
    }

    pub fn server_url(&self) -> &str {
        &self.server_url
    }

    pub fn dialect(&self) -> Dialect {
        *self.dialect.lock().unwrap()
    }

    pub fn credentials(&self) -> Option<Credentials> {
        self.cached.lock().unwrap().clone()
    }

    /// Normalizes what someone types into the server field: adds `https://` when no scheme is
    /// given and drops trailing slashes, keeping any sub-path.
    pub fn normalized_server_url(text: &str) -> Option<String> {
        let mut s = text.trim().to_string();
        if s.is_empty() {
            return None;
        }
        if !s.contains("://") {
            s = format!("https://{s}");
        }
        while s.ends_with('/') {
            s.pop();
        }
        let (scheme, rest) = s.split_once("://")?;
        let scheme = scheme.to_ascii_lowercase();
        if scheme != "http" && scheme != "https" {
            return None;
        }
        let host = rest.split('/').next().unwrap_or("");
        if host.is_empty() || host.contains(' ') {
            return None;
        }
        Some(format!("{scheme}://{rest}"))
    }

    // MARK: Transport

    fn post(&self, path: &str, body: Vec<u8>, headers: &[(&str, String)], timeout: Option<Duration>) -> ApiResult<RawResponse> {
        let url = format!("{}/{}", self.server_url, path);
        let mut req = self.agent.post(&url).header("Content-Type", "application/json").header("Connect-Protocol-Version", "1");
        for (k, v) in headers {
            req = req.header(*k, v);
        }
        if let Some(t) = timeout {
            req = req.config().timeout_global(Some(t)).build();
        }
        let mut resp = req.send(&body[..]).map_err(transport_error)?;
        let status = resp.status().as_u16();
        let set_cookies = resp
            .headers()
            .get_all("set-cookie")
            .iter()
            .filter_map(|v| v.to_str().ok().map(str::to_string))
            .collect();
        let content_type = resp
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        let body = resp.body_mut().with_config().limit(256 * 1024 * 1024).read_to_vec().map_err(transport_error)?;
        Ok(RawResponse { status, set_cookies, content_type, body })
    }

    /// One unary Connect call with explicit headers; translates for the server's dialect.
    fn unary<Resp: DeserializeOwned>(&self, method: &str, request: &impl Serialize, headers: &[(&str, String)]) -> ApiResult<(Resp, Vec<String>)> {
        let dialect = self.dialect();
        let body = serde_json::to_value(request).map_err(|e| ApiError::new(Code::Internal, e.to_string()))?;
        let body = dialect.translate_request(method, body);
        let raw = self.post(&dialect.route(method), serde_json::to_vec(&body).unwrap(), headers, None)?;
        if raw.status != 200 {
            return Err(connect_error(&raw));
        }
        let value: Value = if raw.body.is_empty() {
            json!({})
        } else {
            serde_json::from_slice(&raw.body).map_err(|e| ApiError::new(Code::Internal, format!("Unexpected response: {e}")))?
        };
        let value = dialect.translate_response(method, value);
        let resp = serde_json::from_value(value).map_err(|e| ApiError::new(Code::Internal, format!("Unexpected response: {e}")))?;
        Ok((resp, raw.set_cookies))
    }

    /// An authenticated call. Refreshes the token first when it's about to expire, and retries
    /// once after a refresh when the server answers `unauthenticated`.
    pub fn call<Resp: DeserializeOwned>(&self, method: &str, request: &impl Serialize) -> ApiResult<Resp> {
        let token = self.valid_access_token()?;
        match self.unary(method, request, &[("Authorization", format!("Bearer {token}"))]) {
            Ok((r, _)) => Ok(r),
            Err(e) if e.code == Code::Unauthenticated => {
                let refreshed = self.refresh(&token)?;
                self.unary(method, request, &[("Authorization", format!("Bearer {refreshed}"))]).map(|(r, _)| r)
            }
            Err(e) => Err(e),
        }
    }

    /// A call that needs no session (instance profile before sign-in).
    pub fn call_public<Resp: DeserializeOwned>(&self, method: &str, request: &impl Serialize) -> ApiResult<Resp> {
        self.unary(method, request, &[]).map(|(r, _)| r)
    }

    /// Downloads a file from the instance's file server (attachments), authenticated.
    pub fn download(&self, url: &str, authorized: bool) -> ApiResult<Vec<u8>> {
        let mut req = self.agent.get(url);
        if authorized {
            req = req.header("Authorization", format!("Bearer {}", self.valid_access_token()?));
        }
        let mut resp = req.call().map_err(transport_error)?;
        let status = resp.status().as_u16();
        if !(200..300).contains(&status) {
            return Err(ApiError::new(Code::from_http(status), format!("HTTP {status}")));
        }
        resp.body_mut().with_config().limit(512 * 1024 * 1024).read_to_vec().map_err(transport_error)
    }

    /// The URL of an attachment's file: its external link, or `/file/{name}/{filename}`.
    pub fn attachment_url(&self, attachment: &Attachment, thumbnail: bool) -> String {
        if !attachment.external_link.is_empty() {
            return attachment.external_link.clone();
        }
        let mut url = format!("{}/file/{}", self.server_url, attachment.name);
        if !attachment.filename.is_empty() {
            url.push('/');
            url.push_str(&percent_encode(&attachment.filename));
        }
        if thumbnail {
            url.push_str("?thumbnail=true");
        }
        url
    }

    // MARK: Dialect

    /// Finds out which API the server speaks and switches to it. `Ok(None)` when neither answers
    /// like Memos: a wrong address, or a server older than 0.31.
    pub fn detect_dialect(&self) -> ApiResult<Option<Dialect>> {
        let mut connectivity = None;
        for dialect in [Dialect::Current, Dialect::V1] {
            let path = dialect.route("InstanceService/GetInstanceProfile");
            match self.post(&path, b"{}".to_vec(), &[], Some(Duration::from_secs(15))) {
                // A server without the route answers with its web app's HTML instead.
                Ok(r) if r.status == 200 && r.content_type.starts_with("application/json") => {
                    *self.dialect.lock().unwrap() = dialect;
                    return Ok(Some(dialect));
                }
                Ok(_) => {}
                Err(e) => connectivity = Some(e),
            }
        }
        match connectivity {
            Some(e) => Err(e),
            None => Ok(None),
        }
    }

    /// Moves to the current API once a 0.31 server has been upgraded, and saves the switch.
    pub fn update_dialect_after_server_upgrade(&self) {
        if self.dialect() != Dialect::V1 {
            return;
        }
        if let Ok(Some(Dialect::Current)) = self.detect_dialect() {
            // Start from what's stored, not the cache: another process may have rotated the
            // refresh token since, and writing the cached one back would revoke the session.
            let Some(mut credentials) = self.store.load().or_else(|| self.credentials()) else { return };
            if credentials.server_url != self.server_url {
                return;
            }
            credentials.dialect = Dialect::Current;
            self.store_credentials(Some(credentials));
        }
    }

    // MARK: Sign-in

    pub fn sign_in_password(&self, username: &str, password: &str) -> ApiResult<User> {
        self.sign_in(json!({"passwordCredentials": {"username": username, "password": password}}))
    }

    pub fn sign_in_sso(&self, identity_provider: &str, code: &str, redirect_uri: &str, code_verifier: Option<&str>) -> ApiResult<User> {
        let mut sso = json!({"identityProvider": identity_provider, "code": code, "redirectUri": redirect_uri});
        if let Some(v) = code_verifier {
            sso["codeVerifier"] = json!(v);
        }
        self.sign_in(json!({"ssoCredentials": sso}))
    }

    fn sign_in(&self, request: Value) -> ApiResult<User> {
        #[derive(Deserialize, Default)]
        #[serde(rename_all = "camelCase", default)]
        struct SignInResponse {
            user: User,
            access_token: String,
            access_token_expire_time: Option<DateTime<Utc>>,
        }
        let (resp, cookies): (SignInResponse, _) = self.unary("AuthService/SignIn", &request, &[])?;
        self.store_credentials(Some(Credentials {
            server_url: self.server_url.clone(),
            user: resp.user.name.clone(),
            access_token: resp.access_token,
            access_token_expiry: resp.access_token_expire_time.unwrap_or_else(|| Utc::now() + chrono::Duration::minutes(15)),
            refresh_token: refresh_cookie(&cookies),
            dialect: self.dialect(),
        }));
        Ok(resp.user)
    }

    /// Signs in with a personal access token, which stands in for the access token until it
    /// expires or is revoked.
    pub fn sign_in_access_token(&self, token: &str) -> ApiResult<User> {
        let token = token.trim();
        let (resp, _): (CurrentUser, _) = self.unary("AuthService/GetCurrentUser", &json!({}), &[("Authorization", format!("Bearer {token}"))])?;
        if resp.user.name.is_empty() {
            return Err(ApiError::new(Code::Unauthenticated, "The server didn't accept the token."));
        }
        self.store_credentials(Some(Credentials {
            server_url: self.server_url.clone(),
            user: resp.user.name.clone(),
            access_token: token.to_string(),
            access_token_expiry: DateTime::<Utc>::MAX_UTC,
            refresh_token: None,
            dialect: self.dialect(),
        }));
        Ok(resp.user)
    }

    /// Revokes the refresh token when it can, and forgets the credentials either way.
    pub fn sign_out(&self) {
        if let Some(c) = self.credentials()
            && let Some(refresh) = &c.refresh_token
        {
            let _ = self.unary::<Value>(
                "AuthService/SignOut",
                &json!({}),
                &[("Authorization", format!("Bearer {}", c.access_token)), ("Cookie", format!("{REFRESH_COOKIE}={refresh}"))],
            );
        }
        self.store_credentials(None);
    }

    pub fn current_user(&self) -> ApiResult<User> {
        self.call::<CurrentUser>("AuthService/GetCurrentUser", &json!({})).map(|r| r.user)
    }

    fn store_credentials(&self, credentials: Option<Credentials>) {
        self.store.save(credentials.as_ref());
        *self.cached.lock().unwrap() = credentials;
    }

    // MARK: Session

    fn valid_access_token(&self) -> ApiResult<String> {
        let credentials = self.credentials().ok_or_else(ApiError::session_expired)?;
        if (credentials.access_token_expiry - Utc::now()).num_seconds() > EXPIRY_MARGIN_SECS {
            return Ok(credentials.access_token);
        }
        self.refresh(&credentials.access_token)
    }

    /// Exchanges the refresh cookie for a new access token, unless another call already
    /// replaced `token` while this one waited.
    fn refresh(&self, token: &str) -> ApiResult<String> {
        let _guard = self.refresh_lock.lock().unwrap();
        if let Some(c) = self.credentials()
            && c.access_token != token
            && (c.access_token_expiry - Utc::now()).num_seconds() > EXPIRY_MARGIN_SECS
        {
            return Ok(c.access_token);
        }
        self.perform_refresh()
    }

    /// Exchanges the stored refresh cookie for a new access token. Another process (a second
    /// window, an extension) may rotate the cookie at any moment, revoking the one this process
    /// holds, so a rejection only ends the session when the store still holds the cookie that
    /// was rejected; otherwise the newer one is tried, as often as it keeps changing.
    fn perform_refresh(&self) -> ApiResult<String> {
        #[derive(Deserialize, Default)]
        #[serde(rename_all = "camelCase", default)]
        struct RefreshResponse {
            access_token: String,
            access_token_expire_time: Option<DateTime<Utc>>,
        }
        const MAX_TRIES: usize = 8;
        for _ in 0..MAX_TRIES {
            let Some(mut credentials) = self.store.load().or_else(|| self.credentials()) else {
                self.expire();
                return Err(ApiError::session_expired());
            };
            let Some(refresh_token) = credentials.refresh_token.clone().filter(|t| !t.is_empty()) else {
                self.expire();
                return Err(ApiError::session_expired());
            };
            let cookie = [("Cookie", format!("{REFRESH_COOKIE}={refresh_token}"))];
            match self.unary::<RefreshResponse>("AuthService/RefreshToken", &json!({}), &cookie) {
                Ok((resp, cookies)) => {
                    credentials.access_token = resp.access_token.clone();
                    credentials.access_token_expiry =
                        resp.access_token_expire_time.unwrap_or_else(|| Utc::now() + chrono::Duration::minutes(15));
                    if let Some(rotated) = refresh_cookie(&cookies).filter(|t| !t.is_empty()) {
                        credentials.refresh_token = Some(rotated);
                    }
                    self.store_credentials(Some(credentials));
                    return Ok(resp.access_token);
                }
                Err(e) if e.code == Code::Unauthenticated => {
                    match self.store.load() {
                        Some(latest) if latest.refresh_token.as_deref().is_some_and(|t| !t.is_empty() && t != refresh_token) => {
                            // Rotated elsewhere meanwhile: try theirs.
                            *self.cached.lock().unwrap() = Some(latest);
                        }
                        _ => {
                            self.expire();
                            return Err(e);
                        }
                    }
                }
                Err(e) => return Err(e),
            }
        }
        Err(ApiError::new(Code::Unavailable, "The session kept changing while refreshing; try again."))
    }

    fn expire(&self) {
        self.store_credentials(None);
        (self.on_session_expired)();
    }

    // MARK: Attachments

    /// Uploads one file through `AttachmentService.UploadAttachment`, in the chunk size the
    /// server asks for. The caller picks the ID, so a retry after a lost response finds the
    /// finished upload instead of making a second one. Falls back to a plain
    /// `CreateAttachment` on servers without chunked uploads.
    pub fn upload_attachment(&self, data: &[u8], filename: &str, mime_type: &str, attachment_id: &str) -> ApiResult<Attachment> {
        let b64 = base64::engine::general_purpose::STANDARD;
        let result = (|| {
            #[derive(Deserialize, Default)]
            #[serde(rename_all = "camelCase", default)]
            struct UploadResponse {
                upload_id: String,
                #[serde(with = "crate::model::int64")]
                committed_size: i64,
                max_chunk_size: i32,
                attachment: Option<Attachment>,
            }
            let start = json!({
                "spec": {
                    "attachment": {"filename": filename, "type": mime_type},
                    "attachmentId": attachment_id,
                    "totalSize": data.len().to_string(),
                },
                "writeOffset": "0",
            });
            let mut resp: UploadResponse = self.call("AttachmentService/UploadAttachment", &start)?;
            let chunk = (resp.max_chunk_size as usize).max(64 * 1024);
            let upload_id = resp.upload_id.clone();
            loop {
                if let Some(a) = resp.attachment.take() {
                    return Ok(a);
                }
                let offset = resp.committed_size as usize;
                if offset >= data.len() && !data.is_empty() {
                    return Err(ApiError::new(Code::DataLoss, "The upload didn't finish."));
                }
                let end = (offset + chunk).min(data.len());
                let request = json!({
                    "uploadId": upload_id,
                    "writeOffset": offset.to_string(),
                    "data": b64.encode(&data[offset..end]),
                    "finishWrite": end == data.len(),
                });
                resp = self.call("AttachmentService/UploadAttachment", &request)?;
                if data.is_empty() && resp.attachment.is_none() {
                    return Err(ApiError::new(Code::DataLoss, "The upload didn't finish."));
                }
            }
        })();
        match result {
            Ok(a) => Ok(a),
            Err(e) if e.code == Code::Unimplemented || e.code == Code::NotFound && self.dialect() == Dialect::V1 => {
                let request = json!({
                    "attachment": {"filename": filename, "type": mime_type, "content": b64.encode(data)},
                    "attachmentId": attachment_id,
                });
                self.call("AttachmentService/CreateAttachment", &request)
            }
            Err(e) if e.is_connectivity() => Err(e),
            // A retry of a finished upload: the server reports the duplicate ID as an internal
            // error rather than ALREADY_EXISTS, so look before giving up.
            Err(e) => self
                .call::<Attachment>("AttachmentService/GetAttachment", &json!({"name": format!("attachments/{attachment_id}")}))
                .map_err(|_| e),
        }
    }
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct CurrentUser {
    user: User,
}

fn refresh_cookie(set_cookies: &[String]) -> Option<String> {
    let needle = format!("{REFRESH_COOKIE}=");
    for line in set_cookies {
        if let Some(pos) = line.find(&needle) {
            let rest = &line[pos + needle.len()..];
            return Some(rest.split([';', ',']).next().unwrap_or("").to_string());
        }
    }
    None
}

fn connect_error(raw: &RawResponse) -> ApiError {
    #[derive(Deserialize)]
    struct Err {
        code: Option<String>,
        message: Option<String>,
    }
    if raw.content_type.starts_with("application/json")
        && let Ok(e) = serde_json::from_slice::<Err>(&raw.body)
        && let Some(code) = e.code
    {
        return ApiError::new(Code::parse(&code), e.message.unwrap_or_default());
    }
    ApiError::new(Code::from_http(raw.status), format!("The server answered HTTP {}.", raw.status))
}

fn transport_error(e: ureq::Error) -> ApiError {
    match e {
        ureq::Error::Timeout(_) => ApiError::new(Code::DeadlineExceeded, "The server took too long to answer."),
        ureq::Error::BodyExceedsLimit(_) => ApiError::new(Code::ResourceExhausted, "The response was too large."),
        other => ApiError::new(Code::Unavailable, other.to_string()),
    }
}

fn percent_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_urls() {
        assert_eq!(Client::normalized_server_url(" memos.example.com/ ").as_deref(), Some("https://memos.example.com"));
        assert_eq!(Client::normalized_server_url("http://h:5230/sub/").as_deref(), Some("http://h:5230/sub"));
        assert_eq!(Client::normalized_server_url("ftp://x"), None);
        assert_eq!(Client::normalized_server_url(""), None);
    }

    #[test]
    fn parses_refresh_cookie() {
        let cookies = vec!["other=1; Path=/".to_string(), "memos_refresh=abc123; HttpOnly; Path=/".to_string()];
        assert_eq!(refresh_cookie(&cookies).as_deref(), Some("abc123"));
        assert_eq!(refresh_cookie(&[]), None);
    }
}
