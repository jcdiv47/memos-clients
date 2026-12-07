//! Which API a server speaks. Memos 0.31 serves `memos.api.v1`; later servers dropped the
//! version from the package and renamed a few fields. The client speaks Connect JSON to both,
//! which matches fields by name, and translates the few fields and methods 0.31 named
//! differently on the way out and back.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Dialect {
    /// `memos.api` (26.x and `main`).
    #[default]
    Current,
    /// `memos.api.v1` (0.31).
    V1,
}

impl Dialect {
    pub const OLDEST_SUPPORTED_RELEASE: &'static str = "0.31.0";

    pub fn package(self) -> &'static str {
        match self {
            Dialect::Current => "memos.api",
            Dialect::V1 => "memos.api.v1",
        }
    }

    /// Whether a server reporting `version` is new enough. Releases up to 0.31 are `0.x.y`;
    /// later and development builds report other forms.
    pub fn supports_version(version: &str) -> bool {
        let mut parts = version.split('.');
        match (parts.next(), parts.next().and_then(|m| m.parse::<u32>().ok())) {
            (Some("0"), Some(minor)) => minor >= 31,
            _ => true,
        }
    }

    /// The route path for `Service/Method` (e.g. `MemoService/ListMemos`).
    pub fn route(self, method: &str) -> String {
        let (service, name) = method.split_once('/').unwrap_or((method, ""));
        let name = match (self, method) {
            (Dialect::V1, "UserService/ListUserStats") => "ListAllUserStats",
            _ => name,
        };
        format!("{}.{service}/{name}", self.package())
    }

    pub fn translate_request(self, method: &str, mut body: Value) -> Value {
        if self != Dialect::V1 {
            return body;
        }
        let Some(json) = body.as_object_mut() else { return body };
        match method {
            "MemoService/CreateMemoComment"
            | "MemoService/ListMemoComments"
            | "MemoService/ListMemoReactions"
            | "MemoService/UpsertMemoReaction"
            | "MemoService/ListMemoRelations"
            | "MemoService/ListMemoAttachments" => rename(json, "parent", "name"),
            "UserService/BatchGetUsers" => {
                if let Some(Value::Array(names)) = json.remove("names") {
                    let names = names
                        .into_iter()
                        .map(|n| match n {
                            Value::String(s) => Value::String(s.trim_start_matches("users/").to_string()),
                            other => other,
                        })
                        .collect();
                    json.insert("usernames".into(), Value::Array(names));
                }
            }
            "UserService/UpdateUserSetting" => rename(json, "userSetting", "setting"),
            "InstanceService/UpdateInstanceSetting" => rename(json, "instanceSetting", "setting"),
            "UserService/ListUserStats" => {
                json.remove("parent");
            }
            "AuthService/SignIn" => {
                if let Some(Value::Object(sso)) = json.get_mut("ssoCredentials") {
                    rename(sso, "identityProvider", "idpName");
                }
            }
            _ => {}
        }
        body
    }

    pub fn translate_response(self, method: &str, mut body: Value) -> Value {
        if self != Dialect::V1 {
            return body;
        }
        let Some(json) = body.as_object_mut() else { return body };
        match method {
            "MemoService/ListMemoComments" => rename(json, "memos", "comments"),
            "AuthService/SignIn" => rename(json, "accessTokenExpiresAt", "accessTokenExpireTime"),
            "AuthService/RefreshToken" => rename(json, "expiresAt", "accessTokenExpireTime"),
            "UserService/GetUserStats" => rename(json, "tagCount", "tagCounts"),
            "UserService/ListUserStats" => {
                rename(json, "stats", "userStats");
                if let Some(Value::Array(stats)) = json.get_mut("userStats") {
                    for stat in stats.iter_mut().filter_map(Value::as_object_mut) {
                        rename(stat, "tagCount", "tagCounts");
                    }
                }
            }
            "UserService/ListUserSettings" => rename(json, "settings", "userSettings"),
            "InstanceService/BatchGetInstanceSettings" => rename(json, "settings", "instanceSettings"),
            _ => {}
        }
        body
    }
}

fn rename(json: &mut Map<String, Value>, from: &str, to: &str) {
    if let Some(v) = json.remove(from) {
        json.insert(to.into(), v);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn routes() {
        assert_eq!(Dialect::Current.route("MemoService/ListMemos"), "memos.api.MemoService/ListMemos");
        assert_eq!(Dialect::V1.route("UserService/ListUserStats"), "memos.api.v1.UserService/ListAllUserStats");
    }

    #[test]
    fn translates_v1() {
        let req = Dialect::V1.translate_request("UserService/BatchGetUsers", json!({"names": ["users/a", "b"]}));
        assert_eq!(req, json!({"usernames": ["a", "b"]}));
        let resp = Dialect::V1.translate_response("AuthService/RefreshToken", json!({"accessToken": "t", "expiresAt": "x"}));
        assert_eq!(resp, json!({"accessToken": "t", "accessTokenExpireTime": "x"}));
        let same = Dialect::Current.translate_response("AuthService/RefreshToken", json!({"expiresAt": "x"}));
        assert_eq!(same, json!({"expiresAt": "x"}));
    }

    #[test]
    fn versions() {
        assert!(Dialect::supports_version("0.31.2"));
        assert!(!Dialect::supports_version("0.30.0"));
        assert!(Dialect::supports_version("26.11.0"));
        assert!(Dialect::supports_version("dev"));
    }
}
