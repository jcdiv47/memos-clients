//! The list screens: your memos with the composer, Explore, Archive and Tags.

use memos_core::{Flag, MemoQuery, MemoState, Scope, Visibility};
use rune::{El, KeyEvent, col, row, spacer, text};
use rune_kit::{Button, ButtonVariant, ControlSize, IconButton, IconButtonVariant, Menu, MenuItem, Spinner, TextArea, TextInput};

use super::Ctx;
use super::card::{CardOptions, human_size, memo_card};
use super::widgets::{chip, empty, screen};
use crate::icons;
use crate::theme::{radius, space, ty};
use crate::{PAGE, State};

pub fn memos(s: &State, ctx: &Ctx, layer: &mut Vec<El>) -> El {
    let query = MemoQuery {
        scope: Scope::Mine,
        text: s.search.text.clone(),
        tag: s.tag.clone(),
        flags: s.flags.clone(),
        space: s.space.clone(),
        ..Default::default()
    };
    let mut content = col().w_full().gap(space::L);
    content = content.child(composer(s, ctx, layer));
    content = content.child(search_and_filters(s, ctx));
    if let Some(tag) = &s.tag {
        content = content.child(
            row()
                .gap(space::S)
                .center_y()
                .child(chip(ctx, "tag-filter", format!("#{tag}  ✕"), true).on_press(|s: &mut State| s.tag = None)),
        );
    }
    let (title, message) = match &s.space {
        None => ("You haven't written anything yet.".to_string(), "Jot something down above.".to_string()),
        Some(_) => (format!("Nothing in {} yet", s.space_title()), "What you write here goes into this Space.".to_string()),
    };
    content = content.child(list(s, ctx, &query, layer, &title, &message));
    screen(ctx, "memos-screen", content)
}

pub fn archive(s: &State, ctx: &Ctx, layer: &mut Vec<El>) -> El {
    let query = MemoQuery { state: MemoState::Archived, text: s.search.text.clone(), ..Default::default() };
    let content = col()
        .w_full()
        .gap(space::L)
        .child(search_field(s, ctx))
        .child(list(s, ctx, &query, layer, "Nothing archived", "Archived memos leave your timeline but stay searchable here."));
    screen(ctx, "archive-screen", content)
}

pub fn explore(s: &State, ctx: &Ctx, layer: &mut Vec<El>) -> El {
    let query = MemoQuery { scope: Scope::Everyone, text: s.search.text.clone(), ..Default::default() };
    let mut content = col().w_full().gap(space::L).child(search_field(s, ctx));
    content = content.child(list(s, ctx, &query, layer, "Nothing to explore yet", "Memos others share with you appear here."));
    if let Some(e) = &s.explore.error {
        content = content.child(text(format!("Couldn't load more: {e}")).font(ty::FOOTNOTE).color(ctx.p.danger).wrap());
    }
    if s.explore.loading {
        content = content.child(row().w_full().justify_center().py(space::L).child(Spinner::new().size(16.0).build(&ctx.k)));
    } else if s.explore.loaded && !s.explore.exhausted {
        content = content.child(
            Button::new("Load older")
                .variant(ButtonVariant::Ghost)
                .on_press(|s: &mut State| {
                    // Show the next page as it arrives, not behind another "Show more".
                    s.limit += 50;
                    s.load_explore();
                })
                .build(&ctx.k)
                .key("explore-more"),
        );
    }
    screen(ctx, "explore-screen", content)
}

pub fn tags(s: &State, ctx: &Ctx) -> El {
    let p = &ctx.p;
    let counts = s.store().map(|st| st.tag_counts()).unwrap_or_default();
    if counts.is_empty() {
        return screen(ctx, "tags-screen", empty(ctx, "No tags yet", "Add #tags to your memos to group them."));
    }
    let mut cloud = row().w_full().gap(space::S).flex_wrap();
    for (tag, n) in counts {
        let depth = tag.matches('/').count();
        let t = tag.clone();
        cloud = cloud.child(
            row()
                .key(format!("tagchip-{tag}"))
                .h(34.0)
                .px(space::L)
                .gap(space::S)
                .center_y()
                .radius(17.0)
                .fill(p.card)
                .border(0.5, p.hairline)
                .hover_fill(p.well)
                .child(text(format!("#{tag}")).font(ty::CALLOUT).color(if depth > 0 { p.ink2 } else { p.ink }))
                .child(text(n.to_string()).font(ty::CAPTION).color(p.ink3))
                .on_press(move |s: &mut State| s.open_tag(&t)),
        );
    }
    screen(ctx, "tags-screen", cloud)
}

/// The memos matching `query`, newest first (pinned first on your timeline), in pages.
fn list(s: &State, ctx: &Ctx, query: &MemoQuery, layer: &mut Vec<El>, empty_title: &str, empty_message: &str) -> El {
    let Some(store) = s.store() else { return col() };
    let memos = store.memos(query);
    if memos.is_empty() {
        return if query.is_filtered() {
            empty(ctx, "No matches", "Try other words, or clear the filters.")
        } else {
            empty(ctx, empty_title, empty_message)
        };
    }
    let total = memos.len();
    let mut out = col().key("memo-list").w_full().gap(space::L);
    for memo in memos.into_iter().take(s.limit) {
        out = out.child(memo_card(s, ctx, &store, memo, CardOptions { full: false }, layer));
    }
    if total > s.limit {
        out = out.child(
            Button::new(format!("Show more ({} left)", total - s.limit))
                .variant(ButtonVariant::Ghost)
                .on_press(|s: &mut State| s.limit += PAGE)
                .build(&ctx.k)
                .key("show-more"),
        );
    }
    drop(store);
    out
}

/// "Delete this memo?", mounted once for the whole window so it works from any screen.
pub fn delete_dialog(s: &State, ctx: &Ctx, layer: &mut Vec<El>) {
    let Some(name) = s.confirm_delete.clone() else { return };
    let n = name.clone();
    let actions = row()
        .gap(space::M)
        .justify_end()
        .w_full()
        .child(Button::new("Cancel").variant(ButtonVariant::Ghost).on_press(|s: &mut State| s.confirm_delete = None).build(&ctx.k).key("delete-cancel"))
        .child(Button::new("Delete").variant(ButtonVariant::Danger).on_press(move |s: &mut State| s.delete(&n)).build(&ctx.k).key("delete-confirm"));
    rune_kit::Dialog::new("delete-dialog", "Delete this memo?")
        .description("It's removed from every device. This can't be undone.")
        .open(true)
        .width(360.0)
        .fit()
        .footer(actions)
        .on_close(|s: &mut State| s.confirm_delete = None)
        .build(&ctx.k, layer);
}

fn search_field(s: &State, ctx: &Ctx) -> El {
    let field = TextInput::new(&s.search)
        .width(None)
        .placeholder("Search memos")
        .label("Search")
        .leading_icon(&icons::SEARCH)
        .on_edit(|s: &mut State| &mut s.search)
        .on_change(|s: &mut State, _| s.limit = PAGE);
    let field = if s.search.text.is_empty() { field } else { field.clear_button() };
    field.build(&ctx.k).key("search")
}

fn search_and_filters(s: &State, ctx: &Ctx) -> El {
    let mut flags = row().w_full().gap(space::S).flex_wrap();
    for flag in Flag::ALL {
        let on = s.flags.contains(&flag);
        flags = flags.child(chip(ctx, format!("flag-{}", flag.label()), flag.label(), on).on_press(move |s: &mut State| {
            if let Some(i) = s.flags.iter().position(|f| *f == flag) {
                s.flags.remove(i);
            } else {
                s.flags.push(flag);
            }
            s.limit = PAGE;
        }));
    }
    col().w_full().gap(space::M).child(search_field(s, ctx)).child(flags)
}

fn composer(s: &State, ctx: &Ctx, layer: &mut Vec<El>) -> El {
    let p = &ctx.p;
    let c = &s.composer;
    let has_content = !c.edit.text.trim().is_empty() || !c.attachments.is_empty();
    let area = TextArea::new(&c.edit)
        .width(None)
        .placeholder(if s.tag.is_some() { "Write under this tag…" } else { "Any thoughts…" })
        .label("New memo")
        .plain()
        .auto_grow(2, 14)
        .return_inserts_newline(true)
        .spellcheck(true)
        .on_edit(|s: &mut State| &mut s.composer.edit)
        .on_key(composer_key)
        .build(&ctx.k)
        .key("composer");

    let mut attachments = row().w_full().gap(space::S).flex_wrap();
    for (i, a) in c.attachments.iter().enumerate() {
        attachments = attachments.child(
            row()
                .key(format!("staged-{}", a.uid()))
                .h(28.0)
                .px(space::M)
                .gap(space::S)
                .center_y()
                .radius(14.0)
                .fill(p.well)
                .child(rune::icon(&icons::PAPERCLIP, 12.0).color(p.ink2))
                .child(text(format!("{} · {}", a.filename, human_size(a.size))).font(ty::CAPTION).color(p.ink2).truncate())
                .child(text("✕").font(ty::CAPTION).color(p.ink3).on_press(move |s: &mut State| {
                    if i < s.composer.attachments.len() {
                        s.composer.attachments.remove(i);
                    }
                })),
        );
    }

    let visibility = s.composer_visibility();
    let mut bar = row().w_full().gap(space::XS).center_y().child(
        IconButton::new(&icons::PAPERCLIP)
            .variant(IconButtonVariant::GhostMuted)
            .label("Attach files")
            .on_press_tx(|s: &mut State, tx| s.attach_files(tx))
            .build(&ctx.k)
            .key("attach"),
    );
    if !s.is_on_device() {
        bar = bar.child(visibility_menu(s, ctx, visibility, layer));
    }
    bar = bar.child(spacer()).child(
        Button::new("Save")
            .variant(if has_content { ButtonVariant::Submit } else { ButtonVariant::Neutral })
            .control_size(ControlSize::Regular)
            .shortcut("⌘↩")
            .on_press(|s: &mut State| s.save_composer())
            .build(&ctx.k)
            .key("save"),
    );

    let mut card = col()
        .key("composer-card")
        .w_full()
        .padding(space::L)
        .gap(space::S)
        .radius(radius::CARD)
        .fill(p.card)
        .border(0.5, p.hairline)
        .child(area);
    if !c.attachments.is_empty() {
        card = card.child(attachments);
    }
    card.child(bar)
}

fn composer_key(s: &mut State, ev: &KeyEvent, _: &mut rune::Tx) -> bool {
    if matches!(ev.key, rune::Key::Enter) && (ev.mods.cmd || ev.mods.ctrl) {
        s.save_composer();
        return true;
    }
    false
}

fn visibility_menu(s: &State, ctx: &Ctx, current: Visibility, layer: &mut Vec<El>) -> El {
    let key = "composer-visibility";
    let open = s.menu.as_deref() == Some(key);
    let trigger = Button::new(current.label())
        .variant(ButtonVariant::Ghost)
        .control_size(ControlSize::Small)
        .expanded(open)
        .on_press(|s: &mut State| s.menu = if s.menu.as_deref() == Some("composer-visibility") { None } else { Some("composer-visibility".into()) })
        .build(&ctx.k)
        .key("visibility-trigger");
    let mut menu = Menu::new(key).label("Visibility").trigger(trigger).open(open).on_close(|s: &mut State| s.menu = None);
    for v in Visibility::choices(s.space.is_some()) {
        menu = menu.item(MenuItem::new(v.label()).checked(v == current).on_select(move |s: &mut State| {
            s.composer.visibility = Some(v);
            s.menu = None;
        }));
    }
    menu.build(&ctx.k, layer)
}
