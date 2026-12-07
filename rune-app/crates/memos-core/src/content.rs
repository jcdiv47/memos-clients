//! What the server derives from a memo's Markdown (tags, title, content flags), recomputed on
//! the device so memos edited offline, and the whole on-device library, filter the same way.
//! Plus the small text edits lists need: toggling a task, continuing a list on Return.
//!
//! The block rules follow the SwiftUI app's `BlockParser` (fences, display math, headings,
//! lists); where it and the server disagree, the server wins (only an H1 is a title, and links
//! follow GFM autolinking), since that's what synced memos carry.

use unicode_properties::{GeneralCategoryGroup, UnicodeEmoji, UnicodeGeneralCategory};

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

enum Open {
    Code(Fence),
    Math(usize),
}

impl ContentAnalysis {
    pub fn new(content: &str) -> Self {
        let mut out = ContentAnalysis::default();
        let mut tags = Vec::new();
        let mut open: Option<Open> = None;
        let mut first_block = true;
        let mut previous_blank = true;
        let mut in_list = false;
        let mut in_indented_code = false;
        for line in content.split('\n') {
            match &open {
                Some(Open::Code(fence)) => {
                    if closes_code(line, fence) {
                        open = None;
                    }
                    continue;
                }
                Some(Open::Math(length)) => {
                    if closes_math(line, *length) {
                        open = None;
                    }
                    continue;
                }
                None => {}
            }
            let trimmed = line.trim();
            if trimmed.is_empty() {
                previous_blank = true;
                in_list = false;
                continue;
            }
            if let Some(fence) = code_fence(line) {
                out.has_code = true;
                open = Some(Open::Code(fence));
                first_block = false;
                previous_blank = false;
                in_indented_code = false;
                continue;
            }
            if let Some(length) = math_fence(line) {
                open = Some(Open::Math(length));
                first_block = false;
                previous_blank = false;
                in_indented_code = false;
                continue;
            }
            // An indented code block: four spaces or a tab, after a blank line, outside a list.
            in_indented_code = unindented(line).is_none() && !in_list && (previous_blank || in_indented_code);
            previous_blank = false;
            if in_indented_code {
                // Code: no heading, task, tag or link in it counts.
                first_block = false;
                continue;
            }

            if let Some((level, text)) = heading(trimmed) {
                if first_block && level == 1 {
                    out.title = plain_text(text);
                }
            } else if list_item(line).is_some() {
                in_list = true;
            }
            first_block = false;

            if let Some(checked) = task_marker(line) {
                out.has_task_list = true;
                if !checked {
                    out.has_incomplete_tasks = true;
                }
            }
            let spans = literal_spans(line);
            if spans.iter().any(|(s, _)| line[*s..].starts_with('`')) {
                out.has_code = true;
            }
            tags.extend(scan_tags(line, &spans).into_iter().map(|m| m.tag));
            if !out.has_link && contains_link(&without_spans(line, &spans)) {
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

/// Letters and numbers of any script with their combining marks (vowel signs, viramas,
/// accents), emoji with their joiners, variation selectors and skin tones, and `_ - + &`.
fn is_tag_char(c: char) -> bool {
    if c.is_alphanumeric() || "_-+&".contains(c) {
        return true;
    }
    if c.general_category_group() == GeneralCategoryGroup::Mark {
        return true;
    }
    // Zero-width joiner and the emoji variation selector hold emoji sequences together.
    if c == '\u{200D}' || c == '\u{FE0F}' {
        return true;
    }
    !c.is_ascii() && (c.is_emoji_char() || c.is_emoji_component())
}

fn is_boundary(c: char) -> bool {
    !(c.is_alphanumeric() || matches!(c, '_' | '#' | '&' | '/') || c.general_category_group() == GeneralCategoryGroup::Mark)
}

/// Finds `#tags` following the server's rules closely enough for local filtering: a tag starts
/// after whitespace or punctuation, runs through letters, numbers, marks, emoji and `_ - + &`,
/// and nests with `/`. Byte ranges in `excluded` (code, math) never start a tag.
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

/// Byte ranges of inline `code` and `$math$` spans in one line. A backtick run closes on a run
/// of the same length; math can't open before a space (`$5 and $6` is money), and a link's
/// destination is never math.
pub fn literal_spans(line: &str) -> Vec<(usize, usize)> {
    let bytes = line.as_bytes();
    let mut spans = Vec::new();
    let mut i = 0;
    let mut backslashes = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if (b == b'`' || b == b'$') && !(b == b'$' && backslashes % 2 == 1) {
            let mut run = 1;
            while i + run < bytes.len() && bytes[i + run] == b {
                run += 1;
            }
            let end = if b == b'$' { math_end(line, i, run) } else { closing_run(line, i + run, b, run) };
            if let Some(end) = end {
                spans.push((i, end));
                i = end;
                backslashes = 0;
                continue;
            }
            i += run;
            backslashes = 0;
            continue;
        }
        // `](url)`: skip the destination, which may hold `$`.
        if b == b']' && line[i..].starts_with("](")
            && let Some(close) = line[i + 2..].find(')')
        {
            i += 2 + close + 1;
            backslashes = 0;
            continue;
        }
        backslashes = if b == b'\\' { backslashes + 1 } else { 0 };
        i += 1;
    }
    spans
}

/// Where a run of exactly `length` `byte`s closes a span opened before `from`.
fn closing_run(line: &str, from: usize, byte: u8, length: usize) -> Option<usize> {
    let bytes = line.as_bytes();
    let mut j = from;
    while j < bytes.len() {
        if bytes[j] == byte {
            let mut run = 1;
            while j + run < bytes.len() && bytes[j + run] == byte {
                run += 1;
            }
            if run == length {
                return Some(j + run);
            }
            j += run;
        } else {
            j += 1;
        }
    }
    None
}

/// Where `$…$` math opened by a run of `length` dollars at `start` closes, as in the SwiftUI
/// app's `InlineSpans`: the first run of the same length decides. A single `$` must have text
/// right after it, and its closing `$` text right before it and no digit after it, so
/// `$5 and $6` stays money.
fn math_end(line: &str, start: usize, length: usize) -> Option<usize> {
    let open_end = start + length;
    if length == 1 && line[open_end..].chars().next().is_none_or(char::is_whitespace) {
        return None;
    }
    let bytes = line.as_bytes();
    let mut j = open_end;
    while j < bytes.len() {
        if bytes[j] != b'$' {
            j += 1;
            continue;
        }
        let mut run = 1;
        while j + run < bytes.len() && bytes[j + run] == b'$' {
            run += 1;
        }
        if run == length {
            if length == 1 {
                let before = line[..j].chars().next_back();
                if before.is_some_and(char::is_whitespace) || bytes.get(j + 1).is_some_and(u8::is_ascii_digit) {
                    return None;
                }
            }
            return Some(j + run);
        }
        j += run;
    }
    None
}

fn without_spans(line: &str, spans: &[(usize, usize)]) -> String {
    let mut out = String::with_capacity(line.len());
    let mut cursor = 0;
    for (s, e) in spans {
        out.push_str(&line[cursor..*s]);
        out.push(' ');
        cursor = *e;
    }
    out.push_str(&line[cursor..]);
    out
}

/// Whether text holds a link as the server's GFM renderer sees it: a Markdown link, or an
/// autolinked URL (`http://`, `https://` or `www.` at a word start with a host after it) or
/// email address.
pub fn contains_link(text: &str) -> bool {
    if text.contains("](") {
        return true;
    }
    let lower = text.to_ascii_lowercase();
    // GFM autolinks start a line, follow whitespace, or follow `*`, `_`, `~`, `(` (and `<` for
    // the explicit `<https://…>` form).
    let starts_word = |i: usize| i == 0 || lower[..i].chars().next_back().is_some_and(|c| c.is_ascii_whitespace() || "*_~(<".contains(c));
    for prefix in ["https://", "http://", "www."] {
        for (i, _) in lower.match_indices(prefix) {
            let host = lower[i + prefix.len()..].chars().next();
            if starts_word(i) && host.is_some_and(|c| c.is_ascii_alphanumeric()) {
                return true;
            }
        }
    }
    contains_email(text)
}

/// A GFM extended autolink email: `local@domain.tld`.
fn contains_email(text: &str) -> bool {
    let bytes = text.as_bytes();
    for (at, _) in text.match_indices('@') {
        let local = bytes[..at].iter().rev().take_while(|b| b.is_ascii_alphanumeric() || b".+-_".contains(b)).count();
        if local == 0 {
            continue;
        }
        let domain: Vec<u8> = bytes[at + 1..].iter().copied().take_while(|b| b.is_ascii_alphanumeric() || b"-_.".contains(b)).collect();
        let domain = String::from_utf8_lossy(&domain);
        let domain = domain.trim_end_matches('.');
        let parts: Vec<&str> = domain.split('.').collect();
        if parts.len() >= 2
            && parts.iter().all(|p| !p.is_empty())
            && !domain.ends_with('-')
            && !domain.ends_with('_')
        {
            return true;
        }
    }
    false
}

/// A code fence's marker: the character and how many of it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Fence {
    marker: char,
    length: usize,
}

/// Strips up to three leading spaces, as CommonMark allows before a fence. Four spaces or a
/// tab indent too far.
fn unindented(line: &str) -> Option<&str> {
    let spaces = line.bytes().take_while(|b| *b == b' ').count();
    if spaces >= 4 || line[spaces..].starts_with('\t') {
        return None;
    }
    Some(&line[spaces..])
}

fn code_fence(line: &str) -> Option<Fence> {
    let body = unindented(line)?;
    let marker = body.chars().next().filter(|c| *c == '`' || *c == '~')?;
    let length = body.chars().take_while(|c| *c == marker).count();
    if length < 3 {
        return None;
    }
    // ```` ```echo hi``` ```` is inline code, not a fence.
    if marker == '`' && body[length..].contains('`') {
        return None;
    }
    Some(Fence { marker, length })
}

fn closes_code(line: &str, fence: &Fence) -> bool {
    let Some(body) = unindented(line) else { return false };
    let length = body.chars().take_while(|c| *c == fence.marker).count();
    length >= fence.length && body[length * fence.marker.len_utf8()..].trim().is_empty()
}

/// The length of a `$$` fence opening display math. `$$x$$` on one line is inline math.
fn math_fence(line: &str) -> Option<usize> {
    let body = unindented(line)?;
    let length = body.bytes().take_while(|b| *b == b'$').count();
    (length >= 2 && !body[length..].contains('$')).then_some(length)
}

fn closes_math(line: &str, fence: usize) -> bool {
    let Some(body) = unindented(line) else { return false };
    let length = body.bytes().take_while(|b| *b == b'$').count();
    length >= fence && body[length..].trim().is_empty()
}

/// `# Title #` → `(1, "Title")`.
fn heading(trimmed: &str) -> Option<(usize, &str)> {
    let hashes = trimmed.bytes().take_while(|b| *b == b'#').count();
    if !(1..=6).contains(&hashes) || !trimmed[hashes..].starts_with(' ') {
        return None;
    }
    let mut text = trimmed[hashes..].trim();
    // Closing hashes go, when a space separates them from the text.
    let without = text.trim_end_matches('#');
    if without.len() < text.len() && (without.is_empty() || without.ends_with(' ')) {
        text = without.trim_end();
    }
    Some((hashes, text))
}

/// Inline Markdown reduced to its text: link and image text without their targets, without
/// code, emphasis and strikethrough markers.
fn plain_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while !rest.is_empty() {
        let image = rest.starts_with("![");
        if image || rest.starts_with('[') {
            let open = if image { 2 } else { 1 };
            if let Some(close) = rest[open..].find("](")
                && let Some(end) = rest[open + close + 2..].find(')')
            {
                out.push_str(&rest[open..open + close]);
                rest = &rest[open + close + 2 + end + 1..];
                continue;
            }
        }
        let c = rest.chars().next().unwrap();
        rest = &rest[c.len_utf8()..];
        out.push(c);
    }
    for marker in ["**", "__", "~~", "`"] {
        out = out.replace(marker, "");
    }
    let out = out.trim();
    // Single `*` or `_` emphasis around the whole title.
    // Emphasis markers come off in pairs: `*a* and *b*` → `a and b`.
    let mut text = out.to_string();
    for marker in ['*', '_'] {
        let count = text.matches(marker).count();
        if count >= 2 && count % 2 == 0 {
            text = text.replace(marker, "");
        }
    }
    text.trim().to_string()
}

/// A list item's marker: `- `, `* `, `+ `, or up to nine digits and `.` or `)`. Returns the
/// marker as written (with its trailing space) and the rest of the line.
fn list_item(line: &str) -> Option<(&str, &str)> {
    let body = line.trim_start_matches([' ', '\t']);
    for bullet in ["- ", "* ", "+ "] {
        if let Some(rest) = body.strip_prefix(bullet) {
            return Some((&body[..2], rest));
        }
    }
    let digits = body.bytes().take_while(u8::is_ascii_digit).count();
    if (1..=9).contains(&digits) {
        let after = &body[digits..];
        if after.starts_with(". ") || after.starts_with(") ") {
            return Some((&body[..digits + 2], &after[2..]));
        }
    }
    None
}

/// `Some(checked)` when the line is a task list item (`- [ ]`, `* [x]`, `1. [X]`).
pub fn task_marker(line: &str) -> Option<bool> {
    let (_, rest) = list_item(line)?;
    let mark = rest.get(..3)?;
    let ends = rest.len() == 3 || rest[3..].starts_with(' ');
    if !ends {
        return None;
    }
    match mark {
        "[ ]" => Some(false),
        "[x]" | "[X]" => Some(true),
        _ => None,
    }
}

/// Checks or unchecks the task on `line` (0-based). Returns the content unchanged when that
/// line isn't a task.
pub fn toggle_task(content: &str, line: usize) -> String {
    let mut lines: Vec<String> = content.split('\n').map(str::to_string).collect();
    let Some(text) = lines.get_mut(line) else { return content.to_string() };
    let Some(checked) = task_marker(text) else { return content.to_string() };
    let Some((_, rest)) = list_item(text) else { return content.to_string() };
    // The marker itself, never a `[x]` later in the text.
    let at = text.len() - rest.len();
    text.replace_range(at..at + 3, if checked { "[ ]" } else { "[x]" });
    lines.join("\n")
}

/// Every task line in `content`: (line index, checked, text after the marker).
pub fn tasks(content: &str) -> Vec<(usize, bool, String)> {
    content
        .split('\n')
        .enumerate()
        .filter_map(|(i, l)| {
            let checked = task_marker(l)?;
            let (_, rest) = list_item(l)?;
            Some((i, checked, rest.get(3..).unwrap_or("").trim().to_string()))
        })
        .collect()
}

/// Continues a list on Return: given the line before the caret, the prefix the next line
/// should start with, or `None` for an ordinary newline.
pub fn continue_list(line: &str) -> Option<String> {
    let indent: String = line.chars().take_while(|c| *c == ' ' || *c == '\t').collect();
    let (marker, _) = list_item(line)?;
    let digits = marker.bytes().take_while(u8::is_ascii_digit).count();
    let next = if digits > 0 {
        let n: u64 = marker[..digits].parse().ok()?;
        format!("{}{}", n + 1, &marker[digits..])
    } else {
        marker.to_string()
    };
    let task = if task_marker(line).is_some() { "[ ] " } else { "" };
    Some(format!("{indent}{next}{task}"))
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
        assert_eq!(continue_list("9) nine").as_deref(), Some("10) "));
        assert_eq!(continue_list("1. [ ] first").as_deref(), Some("2. [ ] "));
        assert_eq!(continue_list("plain"), None);
    }

    /// From real memos where the earlier analysis disagreed with the server.
    #[test]
    fn titles_match_the_server() {
        assert_eq!(ContentAnalysis::new("## Not a title\nbody").title, "");
        assert_eq!(ContentAnalysis::new("### Installation").title, "");
        assert_eq!(ContentAnalysis::new("# [Weibo-nsh](https://github.com/x/y)").title, "Weibo-nsh");
        assert_eq!(ContentAnalysis::new("# **Bold** `code` title #").title, "Bold code title");
        assert_eq!(ContentAnalysis::new("intro\n# Later heading").title, "");
        assert_eq!(ContentAnalysis::new("# *one* and *two*").title, "one and two");
        assert_eq!(ContentAnalysis::new("# snake_case title").title, "snake_case title");
    }

    #[test]
    fn dollar_amounts_are_not_math() {
        let a = ContentAnalysis::new("Spent $5 on #lunch and $6 on #coffee");
        assert_eq!(a.tags, vec!["lunch", "coffee"]);
        assert!(ContentAnalysis::new("Paid $5 at https://example.com or $6").has_link);
        assert!(ContentAnalysis::new("$x #notatag$ #tag").tags == vec!["tag"], "real math still hides its contents");
    }

    #[test]
    fn indented_code_holds_no_tags_or_tasks() {
        let a = ContentAnalysis::new("setup:\n\n    #include <stdio.h>\n    - [ ] not a task");
        assert!(a.tags.is_empty(), "{:?}", a.tags);
        assert!(!a.has_task_list);
        let b = ContentAnalysis::new("- item\n    - [ ] nested task #t");
        assert!(b.has_task_list, "indented lines inside a list aren't code");
        assert_eq!(b.tags, vec!["t"]);
    }

    #[test]
    fn links_match_the_server() {
        let link = |s: &str| ContentAnalysis::new(s).has_link;
        assert!(!link("https:// example.com/x"), "a space after the scheme");
        assert!(!link("setup:\n\n    curl https://{PUBLIC_URL}/login"), "inside indented code");
        assert!(!link("再用\u{00a0}https://example.com"), "after a no-break space");
        assert!(link("write to someone47@example.com"), "an email address");
        assert!(link("see (https://example.com)"));
        assert!(link("www.example.com"));
        assert!(!link("a.b@c"), "no domain dot");
        assert!(!link("`https://example.com`"), "in code");
        assert!(link("- item\n    https://example.com"), "a list continuation isn't code");
    }
}
