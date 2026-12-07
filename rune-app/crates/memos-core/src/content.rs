//! What the server derives from a memo's Markdown (tags, title, content flags), recomputed on
//! the device so memos edited offline filter the same way, plus small text edits such as
//! toggling a task.

/// Derived facts about a memo's content.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ContentAnalysis {
    pub tags: Vec<String>,
    pub title: String,
    pub has_link: bool,
    pub has_code: bool,
    pub has_task_list: bool,
    pub has_incomplete_tasks: bool,
}

impl ContentAnalysis {
    pub fn new(content: &str) -> Self {
        let mut out = ContentAnalysis::default();
        let mut in_fence: Option<String> = None;
        let mut in_math = false;
        let mut tags = Vec::new();
        let mut first_block = true;
        for line in content.lines() {
            let trimmed = line.trim_start();
            if let Some(fence) = &in_fence {
                if trimmed.starts_with(fence.as_str()) {
                    in_fence = None;
                }
                continue;
            }
            if in_math {
                if trimmed.starts_with("$$") {
                    in_math = false;
                }
                continue;
            }
            if let Some(fence) = fence_marker(trimmed) {
                out.has_code = true;
                in_fence = Some(fence);
                first_block = false;
                continue;
            }
            if trimmed.starts_with("$$") {
                in_math = !trimmed[2..].contains("$$");
                first_block = false;
                continue;
            }
            if trimmed.is_empty() {
                continue;
            }
            if first_block {
                first_block = false;
                if let Some(title) = heading_text(trimmed) {
                    out.title = title.to_string();
                }
            }
            if let Some(checked) = task_marker(line) {
                out.has_task_list = true;
                if !checked {
                    out.has_incomplete_tasks = true;
                }
            }
            let spans = literal_spans(line);
            if spans.iter().any(|(s, e)| line[*s..*e].starts_with('`')) {
                out.has_code = true;
            }
            tags.extend(scan_tags(line, &spans).into_iter().map(|m| m.tag));
            if !out.has_link && contains_link(line) {
                out.has_link = true;
            }
        }
        out.tags = tag_hierarchy(&tags);
        out
    }
}

/// One `#tag` found in text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TagMatch {
    /// Without the `#`.
    pub tag: String,
    /// Byte range of the whole `#tag`.
    pub start: usize,
    pub end: usize,
}

fn is_tag_char(c: char) -> bool {
    c.is_alphanumeric() || "_-+&".contains(c) || is_emoji(c)
}

fn is_emoji(c: char) -> bool {
    matches!(c as u32, 0x1F300..=0x1FAFF | 0x2600..=0x27BF | 0x1F000..=0x1F2FF)
}

fn is_boundary(c: char) -> bool {
    !(c.is_alphanumeric() || matches!(c, '_' | '#' | '&' | '/'))
}

/// Finds `#tags` following the server's rules closely enough for local filtering: a tag starts
/// after whitespace or punctuation, runs through letters, numbers, emoji and `_ - + &`, and
/// nests with `/`. Byte ranges in `excluded` (code, math) never start a tag.
pub fn scan_tags(text: &str, excluded: &[(usize, usize)]) -> Vec<TagMatch> {
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut out = Vec::new();
    let mut i = 0;
    let mut previous: Option<char> = None;
    let mut backslashes = 0;
    while i < chars.len() {
        let (pos, c) = chars[i];
        if c == '#'
            && backslashes % 2 == 0
            && previous.is_none_or(is_boundary)
            && !excluded.iter().any(|(s, e)| pos >= *s && pos < *e)
        {
            let mut j = i + 1;
            let mut last_end = j;
            while j < chars.len() {
                let next = chars[j].1;
                if is_tag_char(next) {
                    j += 1;
                    last_end = j;
                } else if matches!(next, '/' | '\'' | '\u{2019}') && chars.get(j + 1).is_some_and(|(_, f)| is_tag_char(*f)) {
                    j += 1;
                } else {
                    break;
                }
            }
            if last_end > i + 1 {
                let end = chars.get(last_end).map_or(text.len(), |(p, _)| *p);
                out.push(TagMatch { tag: text[pos + 1..end].to_string(), start: pos, end });
                previous = Some(chars[last_end - 1].1);
                backslashes = 0;
                i = last_end;
                continue;
            }
        }
        backslashes = if c == '\\' { backslashes + 1 } else { 0 };
        previous = Some(c);
        i += 1;
    }
    out
}

/// Adds every ancestor of nested tags and removes duplicates, keeping first-seen order.
pub fn tag_hierarchy(tags: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for tag in tags {
        let mut prefix = String::new();
        for segment in tag.split('/').filter(|s| !s.is_empty()) {
            if !prefix.is_empty() {
                prefix.push('/');
            }
            prefix.push_str(segment);
            if !out.contains(&prefix) {
                out.push(prefix.clone());
            }
        }
    }
    out
}

/// Byte ranges of inline `code` and `$math$` spans in one line.
pub fn literal_spans(line: &str) -> Vec<(usize, usize)> {
    let bytes = line.as_bytes();
    let mut spans = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'`' || b == b'$' {
            let mut run = 1;
            while i + run < bytes.len() && bytes[i + run] == b {
                run += 1;
            }
            let delim = &line[i..i + run];
            if let Some(close) = line[i + run..].find(delim) {
                let end = i + run + close + run;
                // `$5 and $6` isn't math: math can't start before a space.
                if b == b'$' && line[i + run..].starts_with(' ') {
                    i += run;
                    continue;
                }
                spans.push((i, end));
                i = end;
                continue;
            }
            i += run;
            continue;
        }
        i += 1;
    }
    spans
}

/// Whether the line contains a Markdown link or a bare URL.
pub fn contains_link(text: &str) -> bool {
    text.contains("](") || text.contains("http://") || text.contains("https://") || text.contains("www.")
}

fn fence_marker(trimmed: &str) -> Option<String> {
    for marker in ["```", "~~~"] {
        if trimmed.starts_with(marker) {
            let len = trimmed.chars().take_while(|c| *c == marker.chars().next().unwrap()).count();
            return Some(marker[..1].repeat(len));
        }
    }
    None
}

fn heading_text(trimmed: &str) -> Option<&str> {
    let hashes = trimmed.chars().take_while(|c| *c == '#').count();
    if (1..=6).contains(&hashes) && trimmed[hashes..].starts_with(' ') {
        Some(trimmed[hashes..].trim())
    } else {
        None
    }
}

/// `Some(checked)` when the line is a task list item (`- [ ]`, `* [x]`, `1. [ ]`).
pub fn task_marker(line: &str) -> Option<bool> {
    let rest = list_marker_rest(line.trim_start())?;
    let mut chars = rest.chars();
    if chars.next()? != '[' {
        return None;
    }
    let mark = chars.next()?;
    if chars.next()? != ']' {
        return None;
    }
    if !matches!(chars.next(), None | Some(' ')) {
        return None;
    }
    match mark {
        ' ' => Some(false),
        'x' | 'X' => Some(true),
        _ => None,
    }
}

fn list_marker_rest(trimmed: &str) -> Option<&str> {
    for bullet in ["- ", "* ", "+ "] {
        if let Some(rest) = trimmed.strip_prefix(bullet) {
            return Some(rest);
        }
    }
    let digits = trimmed.chars().take_while(|c| c.is_ascii_digit()).count();
    if digits > 0 {
        let rest = &trimmed[digits..];
        return rest.strip_prefix(". ").or_else(|| rest.strip_prefix(") "));
    }
    None
}

/// Checks or unchecks the task on `line` (0-based). Returns the content unchanged when that
/// line isn't a task.
pub fn toggle_task(content: &str, line: usize) -> String {
    let mut lines: Vec<String> = content.split('\n').map(str::to_string).collect();
    let Some(text) = lines.get_mut(line) else { return content.to_string() };
    let Some(checked) = task_marker(text) else { return content.to_string() };
    let (from, to) = if checked { ("[x]", "[ ]") } else { ("[ ]", "[x]") };
    let pos = if checked { text.find("[x]").or_else(|| text.find("[X]")) } else { text.find(from) };
    if let Some(pos) = pos {
        text.replace_range(pos..pos + 3, to);
    }
    lines.join("\n")
}

/// Every task line in `content`: (line index, checked, text after the marker).
pub fn tasks(content: &str) -> Vec<(usize, bool, String)> {
    content
        .split('\n')
        .enumerate()
        .filter_map(|(i, l)| {
            let checked = task_marker(l)?;
            let rest = list_marker_rest(l.trim_start())?;
            Some((i, checked, rest.get(3..).unwrap_or("").trim().to_string()))
        })
        .collect()
}

/// Continues a list on Return: given the line before the caret, the prefix the next line
/// should start with, or `None` for an ordinary newline.
pub fn continue_list(line: &str) -> Option<String> {
    let indent: String = line.chars().take_while(|c| *c == ' ' || *c == '\t').collect();
    let trimmed = &line[indent.len()..];
    if task_marker(line).is_some() {
        let bullet = &trimmed[..2];
        return Some(format!("{indent}{bullet}[ ] "));
    }
    for bullet in ["- ", "* ", "+ "] {
        if trimmed.starts_with(bullet) {
            return Some(format!("{indent}{bullet}"));
        }
    }
    let digits = trimmed.chars().take_while(|c| c.is_ascii_digit()).count();
    if digits > 0 && trimmed[digits..].starts_with(". ") {
        let n: u64 = trimmed[..digits].parse().ok()?;
        return Some(format!("{indent}{}. ", n + 1));
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_tags_and_hierarchy() {
        let a = ContentAnalysis::new("# Trip\nPacking for #travel/japan and #food.\n`#notatag` $#nope$");
        assert_eq!(a.title, "Trip");
        assert_eq!(a.tags, vec!["travel", "travel/japan", "food"]);
        assert!(a.has_code);
    }

    #[test]
    fn ignores_tags_in_fences_and_urls() {
        let a = ContentAnalysis::new("```\n#include\n```\nsee https://x.com/#anchor a#b \\#esc");
        assert!(a.tags.is_empty(), "{:?}", a.tags);
        assert!(a.has_link);
        assert!(a.has_code);
    }

    #[test]
    fn tasks_and_toggle() {
        let content = "- [ ] milk\n- [x] eggs\n1. [ ] bread";
        let a = ContentAnalysis::new(content);
        assert!(a.has_task_list && a.has_incomplete_tasks);
        assert_eq!(toggle_task(content, 0), "- [x] milk\n- [x] eggs\n1. [ ] bread");
        assert_eq!(toggle_task(content, 1), "- [ ] milk\n- [ ] eggs\n1. [ ] bread");
        assert_eq!(tasks(content).len(), 3);
        assert_eq!(tasks(content)[2].2, "bread");
    }

    #[test]
    fn continues_lists() {
        assert_eq!(continue_list("  - [x] done").as_deref(), Some("  - [ ] "));
        assert_eq!(continue_list("3. three").as_deref(), Some("4. "));
        assert_eq!(continue_list("plain"), None);
    }
}
