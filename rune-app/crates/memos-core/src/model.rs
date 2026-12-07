//! The Memos API resources the app uses, in Connect's JSON encoding (protobuf JSON): fields are
//! lowerCamelCase, enums are their value names, `int64` travels as a string and timestamps are
//! RFC 3339. Unknown fields are ignored, so newer servers decode fine.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::content::{ContentAnalysis, tag_hierarchy};

pub type Time = DateTime<Utc>;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum Visibility {
    #[default]
    Private,
    Protected,
    Public,
    Space,
    #[serde(other, rename = "VISIBILITY_UNSPECIFIED")]
    Unspecified,
}

impl Visibility {
    pub const CHOICES: [Visibility; 3] = [Visibility::Private, Visibility::Protected, Visibility::Public];

    pub fn filter_value(self) -> &'static str {
        match self {
            Visibility::Protected => "PROTECTED",
            Visibility::Public => "PUBLIC",
            Visibility::Space => "SPACE",
            _ => "PRIVATE",
        }
    }

    pub fn from_filter_value(value: &str) -> Option<Self> {
        match value.to_ascii_uppercase().as_str() {
            "PRIVATE" => Some(Self::Private),
            "PROTECTED" => Some(Self::Protected),
            "PUBLIC" => Some(Self::Public),
            "SPACE" => Some(Self::Space),
            _ => None,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Visibility::Protected => "Workspace",
            Visibility::Public => "Public",
            Visibility::Space => "Space",
            _ => "Private",
        }
    }

    /// Space visibility needs a Space; without one a memo falls back to Private, as on the web.
    pub fn after_removing_space(self) -> Self {
        if self == Visibility::Space { Visibility::Private } else { self }
    }

    /// Moving into a Space narrows Workspace and Public to the Space's members.
    pub fn after_adding_space(self) -> Self {
        match self {
            Visibility::Protected | Visibility::Public => Visibility::Space,
            other => other,
        }
    }

    /// What a new memo starts as, from the account's default and whether it's written into a
    /// Space. A Space only ever narrows the default: Private stays Private (placing a memo in a
    /// Space doesn't share it), anything wider becomes Space.
    pub fn initial(default: Visibility, in_space: bool) -> Self {
        let base = match default {
            Visibility::Protected | Visibility::Public => default,
            _ => Visibility::Private,
        };
        if in_space { base.after_adding_space() } else { base }
    }

    /// The choices offered for a memo, with Space only when it's in one.
    pub fn choices(in_space: bool) -> Vec<Visibility> {
        let mut v = vec![Visibility::Private];
        if in_space {
            v.push(Visibility::Space);
        }
        v.extend([Visibility::Protected, Visibility::Public]);
        v
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum MemoState {
    #[default]
    Normal,
    Archived,
    #[serde(other, rename = "STATE_UNSPECIFIED")]
    Unspecified,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum RelationType {
    #[default]
    Reference,
    Comment,
    #[serde(other, rename = "TYPE_UNSPECIFIED")]
    Unspecified,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Location {
    #[serde(skip_serializing_if = "String::is_empty")]
    pub placeholder: String,
    pub latitude: f64,
    pub longitude: f64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Attachment {
    pub name: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub creator: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub filename: String,
    #[serde(rename = "type", skip_serializing_if = "String::is_empty")]
    pub mime_type: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub external_link: String,
    #[serde(with = "int64", skip_serializing_if = "is_zero")]
    pub size: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub create_time: Option<Time>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub memo: Option<String>,
}

impl Attachment {
    pub fn is_image(&self) -> bool {
        self.mime_type.starts_with("image/")
    }

    /// Just the name: what a memo sends to bind an uploaded attachment.
    pub fn reference(&self) -> Attachment {
        Attachment { name: self.name.clone(), ..Default::default() }
    }

    pub fn uid(&self) -> &str {
        last_segment(&self.name)
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MemoRef {
    pub name: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub snippet: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Relation {
    pub memo: MemoRef,
    pub related_memo: MemoRef,
    #[serde(rename = "type")]
    pub kind: RelationType,
}

impl Relation {
    pub fn reference(from: &str, to: &str, source_snippet: &str) -> Self {
        Relation {
            memo: MemoRef { name: from.into(), snippet: source_snippet.into() },
            related_memo: MemoRef { name: to.into(), snippet: String::new() },
            kind: RelationType::Reference,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Reaction {
    pub name: String,
    pub creator: String,
    pub reaction_type: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Property {
    #[serde(skip_serializing_if = "String::is_empty")]
    pub title: String,
    pub has_link: bool,
    pub has_code: bool,
    pub has_task_list: bool,
    pub has_incomplete_tasks: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Memo {
    pub name: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub creator: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub space: Option<String>,
    pub content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub location: Option<Location>,
    pub visibility: Visibility,
    pub state: MemoState,
    pub pinned: bool,
    pub attachments: Vec<Attachment>,
    pub relations: Vec<Relation>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub reactions: Vec<Reaction>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    pub property: Property,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub snippet: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub create_time: Option<Time>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub update_time: Option<Time>,
}

impl Memo {
    /// The final segment of `memos/{uid}`.
    pub fn uid(&self) -> &str {
        last_segment(&self.name)
    }

    pub fn created_at(&self) -> Time {
        self.create_time.unwrap_or(DateTime::<Utc>::UNIX_EPOCH)
    }

    pub fn updated_at(&self) -> Time {
        self.update_time.or(self.create_time).unwrap_or(DateTime::<Utc>::UNIX_EPOCH)
    }

    pub fn is_archived(&self) -> bool {
        self.state == MemoState::Archived
    }

    pub fn space_name(&self) -> Option<&str> {
        self.space.as_deref().filter(|s| !s.is_empty())
    }

    /// Comments are memos too; their parent is the memo they answer.
    pub fn is_comment(&self) -> bool {
        self.parent.as_deref().is_some_and(|p| !p.is_empty())
    }

    /// Recomputes what the server derives from content, so a memo edited offline filters the
    /// same way it will once uploaded.
    pub fn refresh_derived_fields(&mut self) {
        let analysis = ContentAnalysis::new(&self.content);
        self.tags = analysis.tags;
        self.property.title = analysis.title;
        self.property.has_link = analysis.has_link;
        self.property.has_code = analysis.has_code;
        self.property.has_task_list = analysis.has_task_list;
        self.property.has_incomplete_tasks = analysis.has_incomplete_tasks;
        self.snippet = self.content.chars().take(120).collect();
    }

    /// Tags with every ancestor of nested tags.
    pub fn tag_hierarchy(&self) -> Vec<String> {
        tag_hierarchy(&self.tags)
    }

    /// The memos this one links to, in link order.
    pub fn references(&self) -> Vec<String> {
        let mut seen = std::collections::HashSet::new();
        self.relations
            .iter()
            .filter(|r| {
                r.kind == RelationType::Reference
                    && r.memo.name == self.name
                    && r.related_memo.name != self.name
            })
            .filter(|r| seen.insert(r.related_memo.name.clone()))
            .map(|r| r.related_memo.name.clone())
            .collect()
    }

    /// The memos that link to this one ("Referenced by").
    pub fn referenced_by(&self) -> Vec<String> {
        let mut seen = std::collections::HashSet::new();
        self.relations
            .iter()
            .filter(|r| {
                r.kind == RelationType::Reference
                    && r.related_memo.name == self.name
                    && r.memo.name != self.name
            })
            .filter(|r| seen.insert(r.memo.name.clone()))
            .map(|r| r.memo.name.clone())
            .collect()
    }

    /// The snippet the server sent for the memo on the other end of a link, if any.
    pub fn relation_snippet(&self, other: &str) -> Option<&str> {
        for r in self.relations.iter().filter(|r| r.kind == RelationType::Reference) {
            if r.memo.name == self.name && r.related_memo.name == other && !r.related_memo.snippet.is_empty() {
                return Some(&r.related_memo.snippet);
            }
            if r.related_memo.name == self.name && r.memo.name == other && !r.memo.snippet.is_empty() {
                return Some(&r.memo.snippet);
            }
        }
        None
    }

    /// Replaces the outgoing links, keeping incoming ones and known snippets.
    pub fn set_references(&mut self, targets: &[String]) {
        let mut seen = std::collections::HashSet::from([self.name.clone()]);
        let targets: Vec<&String> = targets.iter().filter(|t| seen.insert((*t).clone())).collect();
        let name = self.name.clone();
        let outgoing = |r: &Relation| r.kind == RelationType::Reference && r.memo.name == name;
        let kept: Vec<Relation> = self.relations.iter().filter(|r| outgoing(r)).cloned().collect();
        self.relations.retain(|r| !outgoing(r));
        for target in targets {
            let relation = kept
                .iter()
                .find(|r| &r.related_memo.name == target)
                .cloned()
                .unwrap_or_else(|| Relation::reference(&name, target, ""));
            self.relations.push(relation);
        }
    }

    /// The links this memo sends when it uploads its references: names only.
    pub fn reference_relations(&self) -> Vec<Relation> {
        self.references().iter().map(|t| Relation::reference(&self.name, t, "")).collect()
    }

    /// Reactions grouped by emoji, in first-used order.
    pub fn reaction_counts(&self) -> Vec<(String, Vec<String>)> {
        let mut out: Vec<(String, Vec<String>)> = Vec::new();
        for r in &self.reactions {
            match out.iter_mut().find(|(e, _)| *e == r.reaction_type) {
                Some((_, creators)) => creators.push(r.creator.clone()),
                None => out.push((r.reaction_type.clone(), vec![r.creator.clone()])),
            }
        }
        out
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct User {
    pub name: String,
    pub username: String,
    pub display_name: String,
    pub email: String,
    pub avatar_url: String,
    pub description: String,
}

impl User {
    pub fn display_label(&self) -> &str {
        if self.display_name.is_empty() { &self.username } else { &self.display_name }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SpaceIcon {
    pub emoji: Option<String>,
    pub lucide: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Space {
    pub name: String,
    pub title: String,
    pub description: String,
    pub icon: SpaceIcon,
    pub member_count: i32,
}

impl Space {
    /// How the Space is named in lists: its emoji, if it has one, then its title.
    pub fn label(&self) -> String {
        match self.icon.emoji.as_deref().filter(|e| !e.is_empty()) {
            Some(emoji) => format!("{emoji} {}", self.title),
            None => self.title.clone(),
        }
    }

    /// The emoji icon, else the title's first letter.
    pub fn monogram(&self) -> String {
        if let Some(e) = self.icon.emoji.as_deref().filter(|e| !e.is_empty()) {
            return e.to_string();
        }
        self.title.chars().next().map(|c| c.to_uppercase().collect()).unwrap_or_else(|| "∗".into())
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct InstanceProfile {
    pub version: String,
    pub commit: String,
    pub demo: bool,
    pub instance_url: String,
}

/// Resource IDs the app picks itself, so a retried create can't make a duplicate.
pub fn generate_resource_id() -> String {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz123456789";
    (0..22).map(|_| ALPHABET[fastrand::usize(..ALPHABET.len())] as char).collect()
}

/// `users/mira` → `mira`.
pub fn last_segment(name: &str) -> &str {
    name.rsplit('/').next().unwrap_or(name)
}

pub fn user_resource(name: &str) -> String {
    if name.starts_with("users/") { name.to_string() } else { format!("users/{name}") }
}

fn is_zero(v: &i64) -> bool {
    *v == 0
}

/// `int64` in protobuf JSON is a string, but servers may send a number too.
pub(crate) mod int64 {
    use super::*;

    pub fn serialize<S: Serializer>(v: &i64, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&v.to_string())
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<i64, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Either {
            S(String),
            N(i64),
        }
        Ok(match Either::deserialize(d)? {
            Either::S(s) => s.parse().map_err(serde::de::Error::custom)?,
            Either::N(n) => n,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_connect_json() {
        let json = r#"{
            "name": "memos/abc", "creator": "users/mira", "content": "Hi #tag",
            "visibility": "PUBLIC", "state": "ARCHIVED", "pinned": true,
            "attachments": [{"name": "attachments/x", "type": "image/png", "size": "1234"}],
            "createTime": "2025-01-02T03:04:05Z", "futureField": 1,
            "relations": [{"memo": {"name": "memos/abc"}, "relatedMemo": {"name": "memos/def"}, "type": "REFERENCE"}]
        }"#;
        let memo: Memo = serde_json::from_str(json).unwrap();
        assert_eq!(memo.uid(), "abc");
        assert_eq!(memo.visibility, Visibility::Public);
        assert!(memo.is_archived());
        assert_eq!(memo.attachments[0].size, 1234);
        assert_eq!(memo.references(), vec!["memos/def".to_string()]);
        let back = serde_json::to_value(&memo).unwrap();
        assert_eq!(back["attachments"][0]["size"], "1234");
        assert_eq!(back["visibility"], "PUBLIC");
    }

    #[test]
    fn unknown_enum_values_decode() {
        let memo: Memo = serde_json::from_str(r#"{"visibility": "SOMETHING_NEW"}"#).unwrap();
        assert_eq!(memo.visibility, Visibility::Unspecified);
    }

    #[test]
    fn spaces_only_narrow_visibility() {
        use Visibility::*;
        assert_eq!(Visibility::initial(Private, true), Private);
        assert_eq!(Visibility::initial(Public, true), Space);
        assert_eq!(Visibility::initial(Protected, false), Protected);
        assert_eq!(Visibility::initial(Space, false), Private);
        assert_eq!(Public.after_adding_space(), Space);
        assert_eq!(Space.after_removing_space(), Private);
        assert_eq!(Visibility::choices(false), vec![Private, Protected, Public]);
    }

    #[test]
    fn resource_ids_are_valid() {
        let id = generate_resource_id();
        assert_eq!(id.len(), 22);
        assert!(id.chars().all(|c| c.is_ascii_alphanumeric()));
    }
}
