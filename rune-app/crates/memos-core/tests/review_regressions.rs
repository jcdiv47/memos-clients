//! Regression tests for findings from the Gemini review of the sync, store and content fixes.

use memos_core::content::ContentAnalysis;
use memos_core::model::Memo;
use memos_core::outbox::{BaseVersion, Operation};
use memos_core::store::{AccountLocation, MemoStore};

fn store_with_memo(content: &str) -> (tempfile::TempDir, MemoStore) {
    let dir = tempfile::tempdir().unwrap();
    let loc = AccountLocation::server(dir.path(), "https://example.com", "users/me");
    let mut store = MemoStore::load(loc);
    let m = Memo { name: "memos/m1".into(), creator: "users/me".into(), content: content.into(), ..Default::default() };
    store.receive_own(vec![m]);
    (dir, store)
}

#[test]
fn record_conflict_keeps_concurrent_non_content_edit() {
    let (_d, mut store) = store_with_memo("v1");
    store.set_content("memos/m1", "local1".into());
    let change1 = store.state.outbox[0].clone();
    store.in_flight = Some(change1.id);

    // While split_conflict is in flight, the user pins the memo.
    store.set_pinned("memos/m1", true);
    assert!(store.own["memos/m1"].pinned);
    assert_eq!(store.state.outbox.len(), 2);

    let original = Memo { name: "memos/m1".into(), creator: "users/me".into(), content: "server".into(), pinned: false, ..Default::default() };
    let copy = Memo { name: "memos/copy1".into(), creator: "users/me".into(), content: "local1".into(), ..Default::default() };
    store.in_flight = None;
    store.complete(&change1, None);
    store.record_conflict(original, copy);

    assert!(store.own["memos/m1"].pinned, "a pin made during the split is kept");
    assert_eq!(store.state.outbox.len(), 1, "the queued pin still uploads, as pinned");
}

#[test]
fn record_conflict_keeps_concurrently_deleted_memo_deleted() {
    let (_d, mut store) = store_with_memo("v1");
    store.set_content("memos/m1", "local1".into());
    let change1 = store.state.outbox[0].clone();
    store.in_flight = Some(change1.id);

    store.delete("memos/m1");
    assert!(!store.own.contains_key("memos/m1"));

    let original = Memo { name: "memos/m1".into(), creator: "users/me".into(), content: "server".into(), ..Default::default() };
    let copy = Memo { name: "memos/copy1".into(), creator: "users/me".into(), content: "local1".into(), ..Default::default() };
    store.in_flight = None;
    store.complete(&change1, None);
    store.record_conflict(original, copy);

    assert!(!store.own.contains_key("memos/m1"), "a memo deleted during the split stays deleted");
    let delete_change = store.state.outbox[0].clone();
    assert!(delete_change.is_delete());
    store.complete(&delete_change, None);
    assert!(store.state.outbox.is_empty());
    assert!(!store.own.contains_key("memos/m1"), "and stays gone once the delete uploads");
}

#[test]
fn second_split_leaves_no_dangling_conflict() {
    let (_d, mut store) = store_with_memo("v1");
    store.set_content("memos/m1", "local1".into());
    let change1 = store.state.outbox[0].clone();
    store.in_flight = Some(change1.id);

    store.set_content("memos/m1", "local2".into());
    let change2 = store.state.outbox[1].clone();
    if let Operation::Update { base: Some(BaseVersion { content, .. }), .. } = &change2.operation {
        assert_eq!(content, "local1");
    } else {
        panic!("expected update with base");
    }

    let original = Memo { name: "memos/m1".into(), creator: "users/me".into(), content: "server".into(), ..Default::default() };
    let copy1 = Memo { name: "memos/copy1".into(), creator: "users/me".into(), content: "local1".into(), ..Default::default() };
    store.in_flight = None;
    store.complete(&change1, None);
    store.record_conflict(original.clone(), copy1);

    let copy2 = Memo { name: "memos/copy2".into(), creator: "users/me".into(), content: "local2".into(), ..Default::default() };
    store.complete(&change2, None);
    store.record_conflict(original, copy2);

    assert_eq!(store.conflict_counterpart("memos/m1"), Some("memos/copy2"));
    // The newer split replaces the older pairing rather than leaving it half-linked.
    assert_eq!(store.conflict_counterpart("memos/copy1"), None);

    store.dismiss_conflict("memos/m1");
    assert_eq!(store.conflict_counterpart("memos/m1"), None);
    assert_eq!(store.conflict_counterpart("memos/copy2"), None);
    assert_eq!(store.conflict_counterpart("memos/copy1"), None, "no dangling banner on the first copy");
}

#[test]
fn dollar_amounts_keep_tags_and_links() {
    let a = ContentAnalysis::new("Spent $5 on #lunch and $6 on #coffee");
    assert!(a.tags.contains(&"lunch".to_string()), "#lunch between $5 and $6: {:?}", a.tags);

    let b = ContentAnalysis::new("Paid $5 at https://example.com or $6");
    assert!(b.has_link, "a URL between $5 and $6");
}

#[test]
fn indented_code_holds_no_tags_or_tasks() {
    let a = ContentAnalysis::new("setup:\n\n    #include <stdio.h>\n    - [ ] not a task");
    assert!(!a.tags.contains(&"include".to_string()), "no tag from indented code: {:?}", a.tags);
    assert!(!a.has_task_list && !a.has_incomplete_tasks, "no task from indented code");
}

#[test]
fn title_with_two_italic_spans() {
    let a = ContentAnalysis::new("# *one* and *two*");
    assert_eq!(a.title, "one and two");
}
