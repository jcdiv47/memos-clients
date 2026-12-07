//! Which memos a timeline, search or filter shows, evaluated locally against the store.

use chrono::NaiveDate;

use crate::model::{Memo, MemoState};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum Scope {
    /// Your memos.
    #[default]
    Mine,
    /// Every creator whose memos you can read, you included.
    Everyone,
    /// Only other people's memos.
    Others,
}

/// Quick filters, as on the web's "shortcuts".
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Flag {
    Pinned,
    HasTasks,
    OpenTasks,
    HasLinks,
    HasCode,
    HasAttachments,
}

impl Flag {
    pub const ALL: [Flag; 6] = [Flag::Pinned, Flag::OpenTasks, Flag::HasTasks, Flag::HasLinks, Flag::HasCode, Flag::HasAttachments];

    pub fn label(self) -> &'static str {
        match self {
            Flag::Pinned => "Pinned",
            Flag::HasTasks => "Tasks",
            Flag::OpenTasks => "Open tasks",
            Flag::HasLinks => "Links",
            Flag::HasCode => "Code",
            Flag::HasAttachments => "Attachments",
        }
    }

    fn matches(self, m: &Memo) -> bool {
        match self {
            Flag::Pinned => m.pinned,
            Flag::HasTasks => m.property.has_task_list,
            Flag::OpenTasks => m.property.has_incomplete_tasks,
            Flag::HasLinks => m.property.has_link,
            Flag::HasCode => m.property.has_code,
            Flag::HasAttachments => !m.attachments.is_empty(),
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
pub struct MemoQuery {
    pub scope: Scope,
    pub state: MemoState,
    pub space: Option<String>,
    /// Words that must all appear (case-insensitive); `#tag` words match tags.
    pub text: String,
    /// A tag, matching nested tags too.
    pub tag: Option<String>,
    pub flags: Vec<Flag>,
    /// Memos created on this local date.
    pub day: Option<NaiveDate>,
}

impl MemoQuery {
    pub fn new(scope: Scope) -> Self {
        MemoQuery { scope, ..Default::default() }
    }

    pub fn archived() -> Self {
        MemoQuery { state: MemoState::Archived, ..Default::default() }
    }

    /// Pinned first on your own timeline; newest first everywhere else.
    pub fn pinned_first(&self) -> bool {
        self.scope == Scope::Mine && self.state == MemoState::Normal
    }

    pub fn is_filtered(&self) -> bool {
        !self.text.trim().is_empty() || self.tag.is_some() || !self.flags.is_empty() || self.day.is_some()
    }

    pub fn matches(&self, m: &Memo) -> bool {
        if let Some(space) = &self.space
            && m.space_name() != Some(space.as_str())
        {
            return false;
        }
        if let Some(tag) = &self.tag
            && !has_tag(m, tag)
        {
            return false;
        }
        if !self.flags.iter().all(|f| f.matches(m)) {
            return false;
        }
        if let Some(day) = self.day
            && m.created_at().with_timezone(&chrono::Local).date_naive() != day
        {
            return false;
        }
        let text = self.text.trim();
        if !text.is_empty() {
            let content = m.content.to_lowercase();
            for word in text.split_whitespace() {
                if let Some(tag) = word.strip_prefix('#').filter(|t| !t.is_empty()) {
                    if !has_tag(m, tag) {
                        return false;
                    }
                } else if !content.contains(&word.to_lowercase()) {
                    return false;
                }
            }
        }
        true
    }
}

fn has_tag(m: &Memo, tag: &str) -> bool {
    let tag = tag.to_lowercase();
    m.tags.iter().any(|t| {
        let t = t.to_lowercase();
        t == tag || t.starts_with(&format!("{tag}/"))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_words_tags_and_flags() {
        let mut m = Memo { content: "Buy Milk #home/errands\n- [ ] milk".into(), ..Default::default() };
        m.refresh_derived_fields();
        let q = |text: &str| MemoQuery { text: text.into(), ..Default::default() };
        assert!(q("milk buy").matches(&m));
        assert!(!q("bread").matches(&m));
        assert!(q("#home").matches(&m));
        assert!(!q("#hom").matches(&m));
        let flags = MemoQuery { flags: vec![Flag::OpenTasks], ..Default::default() };
        assert!(flags.matches(&m));
        let tag = MemoQuery { tag: Some("home/errands".into()), ..Default::default() };
        assert!(tag.matches(&m));
    }
}
