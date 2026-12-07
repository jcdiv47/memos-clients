//! A memo on its paper card: who and when, the Markdown, attachments, reactions, and the
//! actions menu.

use memos_core::{Attachment, Memo, MemoStore, Visibility, last_segment};
use rune::{El, SurfaceFit, col, el, row, spacer, text};
use rune_kit::{IconButton, IconButtonVariant, Markdown, Menu, MenuItem};

use super::Ctx;
use super::widgets::relative_time;
use crate::icons;
use crate::theme::{radius, space, ty};
use crate::State;

/// How long a memo gets in a list before it's cut, in characters.
const PREVIEW_CHARS: usize = 900;
const PREVIEW_LINES: usize = 16;

pub struct CardOptions {
    /// The full memo, on its own screen: no truncation, no tap target.
    pub full: bool,
}

pub fn memo_card(s: &State, ctx: &Ctx, store: &MemoStore, memo: &Memo, opts: CardOptions, layer: &mut Vec<El>) -> El {
    let p = &ctx.p;
    let mine = memo.creator == store.user();
    let name = memo.name.clone();
    let key = format!("memo-{}", memo.uid());

    let mut card = col()
        .key(key.clone())
        .w_full()
        .padding(space::XL)
        .gap(space::L)
        .radius(radius::CARD)
        .fill(p.card)
        .border(0.5, p.hairline);

    // Conflict and failure notices.
    if let Some(other) = store.conflict_counterpart(&memo.name) {
        let n = name.clone();
        let other = other.to_string();
        card = card.child(notice(
            ctx,
            &icons::ALERT,
            "Edited on another device. Both versions are kept.",
            Some(("Open other", Box::new(move |s: &mut State| s.open_detail(&other)))),
            Some(("Dismiss", Box::new(move |s: &mut State| s.edit(|st| st.dismiss_conflict(&n))))),
        ));
    }
    if let Some(change) = store.failed_change(&memo.name) {
        let id = change.id;
        card = card.child(notice(
            ctx,
            &icons::ALERT,
            &format!("Couldn't upload: {}", change.failure.clone().unwrap_or_default()),
            Some(("Discard change", Box::new(move |s: &mut State| s.edit(|st| st.discard_change(id))))),
            None,
        ));
    }

    card = card.child(header(s, ctx, store, memo, mine, opts.full, layer));

    // Body.
    let (source, cut) = if opts.full { (memo.content.clone(), false) } else { preview(&memo.content) };
    if !source.trim().is_empty() {
        let mut md = Markdown::new(source.clone()).wrap_anywhere(true).on_link_tx(open_link);
        if mine && !memo.is_archived() {
            let n = name.clone();
            let src = source.clone();
            md = md.on_task(move |s: &mut State, _block: &str, offset: usize, _checked: bool| s.toggle_task_at(&n, &src, offset));
        } else {
            md = md.tasks_read_only();
        }
        if opts.full {
            md = md.selectable(true);
        }
        card = card.child(md.build(&ctx.k).w_full().key(format!("{key}-body")));
    }
    if cut {
        card = card.child(text("Show more").font(ty::FOOTNOTE).color(p.accent));
    }

    if !memo.attachments.is_empty() {
        card = card.child(attachments(s, ctx, &memo.attachments, opts.full));
    }

    // Links.
    let refs = memo.references();
    let backlinks = memo.referenced_by();
    if opts.full && (!refs.is_empty() || !backlinks.is_empty()) {
        let mut links = col().w_full().gap(space::XS);
        for (label, kind, list) in [("Links to", "to", &refs), ("Referenced by", "from", &backlinks)] {
            if list.is_empty() {
                continue;
            }
            links = links.child(text(label).font(ty::CAPTION).color(p.ink3));
            for target in list {
                let snippet = store
                    .memo(target)
                    .map(|m| m.content.lines().next().unwrap_or("").to_string())
                    .or_else(|| memo.relation_snippet(target).map(str::to_string))
                    .unwrap_or_else(|| last_segment(target).to_string());
                let t = target.clone();
                links = links.child(
                    row()
                        .key(format!("{key}-link-{kind}-{}", last_segment(target)))
                        .w_full()
                        .gap(space::S)
                        .py(space::XS)
                        .center_y()
                        .child(rune::icon(&icons::LINK, 14.0).color(p.accent))
                        .child(text(snippet).font(ty::FOOTNOTE).color(p.accent).truncate().shrink())
                        .on_press(move |s: &mut State| s.open_detail(&t)),
                );
            }
        }
        card = card.child(links);
    }

    // Reactions.
    let reactions = memo.reaction_counts();
    if !reactions.is_empty() {
        let me = store.user().to_string();
        let mut r = row().w_full().gap(space::S).flex_wrap();
        for (emoji, creators) in reactions {
            let selected = creators.contains(&me);
            let (n, e) = (name.clone(), emoji.clone());
            r = r.child(
                row()
                    .key(format!("{key}-react-{emoji}"))
                    .h(28.0)
                    .px(space::M)
                    .gap(space::XS)
                    .center_y()
                    .radius(14.0)
                    .fill(if selected { p.accent_wash } else { p.well })
                    .child(text(emoji.clone()).font(ty::FOOTNOTE))
                    .child(text(creators.len().to_string()).font(ty::CAPTION).color(if selected { p.accent } else { p.ink2 }))
                    .on_press(move |s: &mut State| s.toggle_reaction(&n, &e)),
            );
        }
        card = card.child(r);
    }

    if !opts.full {
        let n = name.clone();
        card = card.hover_fill(if p.dark { p.card } else { p.card }).on_press(move |s: &mut State| s.open_detail(&n));
    }
    card
}

fn header(s: &State, ctx: &Ctx, store: &MemoStore, memo: &Memo, mine: bool, full: bool, layer: &mut Vec<El>) -> El {
    let p = &ctx.p;
    let mut h = row().w_full().gap(space::S).center_y();
    if !mine {
        let author = memo.creator.strip_prefix("users/").unwrap_or(&memo.creator).to_string();
        h = h.child(avatar(ctx, &author)).child(text(author).font(ty::FOOTNOTE).color(p.ink).truncate());
    }
    let mut when = relative_time(memo.created_at());
    if full {
        when = super::widgets::full_time(memo.created_at());
    }
    h = h.child(text(when).font(ty::FOOTNOTE).color(p.ink3).truncate().shrink());
    if memo.update_time.is_some() && (memo.updated_at() - memo.created_at()).num_seconds() > 60 && full {
        h = h.child(text(format!("· edited {}", relative_time(memo.updated_at()))).font(ty::FOOTNOTE).color(p.ink3));
    }
    if let Some(icon) = visibility_icon(memo.visibility) {
        h = h.child(rune::icon(icon, 13.0).color(p.ink3).help(memo.visibility.label()));
    }
    // The Space a memo is in, unless the timeline already shows only that Space.
    if let Some(space_name) = memo.space_name().filter(|sp| s.space.as_deref() != Some(*sp)) {
        let title = store.space(space_name).map(|sp| sp.label()).unwrap_or_else(|| "Space".into());
        let target = space_name.to_string();
        h = h.child(
            text(title)
                .key(format!("space-chip-{}", memo.uid()))
                .font(ty::CAPTION)
                .color(p.ink2)
                .px(space::S)
                .py(1.0)
                .radius(radius::TIGHT)
                .fill(p.well)
                .help("Show this Space")
                .on_press(move |s: &mut State| s.select_space(Some(target.clone()))),
        );
    }
    if store.is_waiting_to_sync(&memo.name) && !store.is_on_device() {
        h = h.child(rune::icon(&icons::CLOCK, 13.0).color(p.ink3).help("Waiting to sync"));
    }
    h = h.child(spacer());
    if memo.pinned {
        h = h.child(rune::icon(&icons::PIN, 14.0).color(p.accent).help("Pinned"));
    }
    if mine {
        h = h.child(actions_menu(s, ctx, store, memo, layer));
    } else if !store.is_on_device() {
        h = h.child(reaction_menu(s, ctx, store, memo, layer));
    }
    h
}

fn actions_menu(s: &State, ctx: &Ctx, store: &MemoStore, memo: &Memo, layer: &mut Vec<El>) -> El {
    let key = format!("menu-{}", memo.uid());
    let open = s.menu.as_deref() == Some(key.as_str());
    let n = memo.name.clone();
    let k2 = key.clone();
    let trigger = IconButton::new(&icons::MORE)
        .variant(IconButtonVariant::GhostMuted)
        .label("More")
        .expanded(open)
        .on_press(move |s: &mut State| s.menu = if s.menu.as_deref() == Some(k2.as_str()) { None } else { Some(k2.clone()) })
        .build(&ctx.k)
        .key(format!("{key}-trigger"));
    let pinned = memo.pinned;
    let archived = memo.is_archived();
    let mut menu = Menu::new(key.clone()).label("Memo actions").trigger(trigger).open(open).on_close(|s: &mut State| {
        s.menu = None;
        s.submenu = None;
    });
    if !archived {
        let (a, b, c) = (n.clone(), n.clone(), n.clone());
        menu = menu
            .item(MenuItem::new("Edit").icon(&icons::PEN).on_select(move |s: &mut State| s.start_editing(&a)))
            .item(MenuItem::new(if pinned { "Unpin" } else { "Pin" }).icon(&icons::PIN).on_select(move |s: &mut State| {
                s.menu = None;
                s.edit(|st| st.set_pinned(&b, !pinned));
            }))
            .item(MenuItem::new("Copy text").on_select_tx(move |s: &mut State, tx| {
                s.menu = None;
                if let Some(text) = s.store().and_then(|st| st.memo(&c).map(|m| m.content.clone())) {
                    tx.copy(text);
                }
            }));
        if !s.is_on_device() {
            let visibility = memo.visibility;
            let entries = Visibility::choices(memo.space_name().is_some())
                .into_iter()
                .map(|v| {
                    let n = n.clone();
                    rune_kit::MenuEntry::Item(Box::new(
                        MenuItem::new(v.label()).checked(visibility == v).on_select(move |s: &mut State| s.set_visibility(&n, v)),
                    ))
                })
                .collect();
            menu = menu.item(
                MenuItem::new(format!("Visibility: {}", visibility.label()))
                    .key(format!("{key}-visibility"))
                    .submenu(entries, open && s.submenu.as_deref() == Some("visibility"))
                    .on_submenu(|s: &mut State, open| s.submenu = open.then(|| "visibility".into()))
                    // A tap or click opens it too; hover alone does nothing on touch screens.
                    .on_select(|s: &mut State| s.submenu = Some("visibility".into())),
            );
            if !store.profile.spaces.is_empty() {
                let current = memo.space_name().map(str::to_string);
                let mut entries = vec![{
                    let n = n.clone();
                    rune_kit::MenuEntry::Item(Box::new(
                        MenuItem::new("No Space").checked(current.is_none()).on_select(move |s: &mut State| s.move_to_space(&n, None)),
                    ))
                }];
                for sp in &store.profile.spaces {
                    let (n, target) = (n.clone(), sp.name.clone());
                    entries.push(rune_kit::MenuEntry::Item(Box::new(
                        MenuItem::new(sp.label())
                            .checked(current.as_deref() == Some(sp.name.as_str()))
                            .on_select(move |s: &mut State| s.move_to_space(&n, Some(target.clone()))),
                    )));
                }
                menu = menu.item(
                    MenuItem::new("Move to Space")
                        .icon(&icons::SPACE)
                        .key(format!("{key}-space"))
                        .submenu(entries, open && s.submenu.as_deref() == Some("space"))
                        .on_submenu(|s: &mut State, open| s.submenu = open.then(|| "space".into()))
                        .on_select(|s: &mut State| s.submenu = Some("space".into())),
                );
            }
        }
    }
    let (a, d) = (n.clone(), n.clone());
    menu = menu
        .separator()
        .item(MenuItem::new(if archived { "Restore" } else { "Archive" }).icon(&icons::ARCHIVE).on_select(move |s: &mut State| {
            s.menu = None;
            s.edit(|st| st.set_archived(&a, !archived));
        }))
        .item(MenuItem::new("Delete").icon(&icons::TRASH).danger(true).on_select(move |s: &mut State| {
            s.menu = None;
            s.confirm_delete = Some(d.clone());
        }));
    menu.build(&ctx.k, layer)
}

fn reaction_menu(s: &State, ctx: &Ctx, store: &MemoStore, memo: &Memo, layer: &mut Vec<El>) -> El {
    let key = format!("react-{}", memo.uid());
    let open = s.menu.as_deref() == Some(key.as_str());
    let k2 = key.clone();
    let trigger = IconButton::new(&icons::SMILE)
        .variant(IconButtonVariant::GhostMuted)
        .label("React")
        .expanded(open)
        .on_press(move |s: &mut State| s.menu = if s.menu.as_deref() == Some(k2.as_str()) { None } else { Some(k2.clone()) })
        .build(&ctx.k)
        .key(format!("{key}-trigger"));
    let mut menu = Menu::new(key).label("React").trigger(trigger).open(open).on_close(|s: &mut State| s.menu = None);
    for emoji in store.profile.reaction_choices() {
        let (n, e) = (memo.name.clone(), emoji.clone());
        menu = menu.item(MenuItem::new(emoji).on_select(move |s: &mut State| s.toggle_reaction(&n, &e)));
    }
    menu.build(&ctx.k, layer)
}

pub fn visibility_icon(v: Visibility) -> Option<&'static rune::Icon> {
    match v {
        Visibility::Public => Some(&icons::GLOBE),
        Visibility::Protected => Some(&icons::USERS),
        Visibility::Space => Some(&icons::SPACE),
        _ => None,
    }
}

pub fn avatar(ctx: &Ctx, name: &str) -> El {
    let initial = name.chars().next().map(|c| c.to_uppercase().collect::<String>()).unwrap_or_default();
    let hue = name.bytes().fold(0u32, |h, b| h.wrapping_mul(31).wrapping_add(b as u32)) % 360;
    row()
        .size(22.0, 22.0)
        .radius(11.0)
        .center()
        .fill(rune::oklch(if ctx.p.dark { 0.45 } else { 0.62 }, 0.1, hue as f32))
        .child(text(initial).font(ty::CAPTION).color(rune::Color::WHITE))
}

fn attachments(s: &State, ctx: &Ctx, list: &[Attachment], full: bool) -> El {
    let p = &ctx.p;
    let images: Vec<&Attachment> = list.iter().filter(|a| a.is_image()).collect();
    let files: Vec<&Attachment> = list.iter().filter(|a| !a.is_image()).collect();
    let mut out = col().w_full().gap(space::S);
    if !images.is_empty() {
        let size = if full || images.len() == 1 { 220.0 } else { 110.0 };
        let mut grid = row().w_full().gap(space::S).flex_wrap();
        for a in images {
            let tile = el().key(format!("img-{}", a.uid())).size(size, size).radius(radius::TIGHT).fill(p.well).clip_rounded(radius::TIGHT);
            let tile = match s.thumb(a) {
                Some(img) => tile.pixels_fit(img.pixels(), SurfaceFit::Fill),
                None => tile,
            };
            grid = grid.child(tile);
        }
        out = out.child(grid);
    }
    for a in files {
        let size = if a.size > 0 { format!(" · {}", human_size(a.size)) } else { String::new() };
        out = out.child(
            row()
                .key(format!("file-{}", a.uid()))
                .w_full()
                .gap(space::M)
                .px(space::L)
                .py(space::M)
                .center_y()
                .radius(radius::INNER)
                .fill(p.well)
                .child(rune::icon(&icons::FILE, 16.0).color(p.ink2))
                .child(text(format!("{}{size}", if a.filename.is_empty() { "File" } else { &a.filename })).font(ty::FOOTNOTE).color(p.ink).truncate().shrink()),
        );
    }
    out
}

pub fn human_size(bytes: i64) -> String {
    let b = bytes as f64;
    if b < 1024.0 {
        format!("{bytes} B")
    } else if b < 1024.0 * 1024.0 {
        format!("{:.0} KB", b / 1024.0)
    } else {
        format!("{:.1} MB", b / 1024.0 / 1024.0)
    }
}

/// Cuts a long memo for the list, at a line boundary, outside any code fence.
fn preview(content: &str) -> (String, bool) {
    if content.chars().count() <= PREVIEW_CHARS && content.lines().count() <= PREVIEW_LINES {
        return (content.to_string(), false);
    }
    let mut out = String::new();
    let mut fence = false;
    for (i, line) in content.lines().enumerate() {
        if (i >= PREVIEW_LINES || out.chars().count() + line.chars().count() > PREVIEW_CHARS) && !fence {
            break;
        }
        if line.trim_start().starts_with("```") {
            fence = !fence;
        }
        out.push_str(line);
        out.push('\n');
    }
    if out.is_empty() {
        out = content.chars().take(PREVIEW_CHARS).collect();
    }
    (out.trim_end().to_string(), true)
}

type Action = Box<dyn Fn(&mut State) + 'static>;

fn notice(ctx: &Ctx, icon: &'static rune::Icon, message: &str, primary: Option<(&str, Action)>, secondary: Option<(&str, Action)>) -> El {
    let p = &ctx.p;
    let mut actions = row().gap(space::L);
    for (label, f) in [primary, secondary].into_iter().flatten() {
        actions = actions.child(text(label.to_string()).font(ty::CAPTION).color(p.accent).on_press(move |s: &mut State| f(s)));
    }
    col()
        .w_full()
        .gap(space::S)
        .padding(space::L)
        .radius(radius::INNER)
        .fill(p.warning.alpha(0.12))
        .child(
            row()
                .w_full()
                .gap(space::S)
                .child(rune::icon(icon, 14.0).color(p.warning))
                .child(text(message.to_string()).font(ty::FOOTNOTE).color(p.ink).wrap().shrink()),
        )
        .child(actions)
}

/// Opens a link pressed in a memo: `memos://memos/<id>` and the web's `/m/<id>` open that memo,
/// `#tag` links open the tag, anything else goes to the system.
pub fn open_link(s: &mut State, url: &str, tx: &mut rune::Tx) {
    let url = url.trim();
    if let Some(name) = url.strip_prefix("memos://").filter(|n| n.starts_with("memos/")) {
        s.open_detail(name);
    } else if let Some(uid) = url.strip_prefix("/m/") {
        s.open_detail(&format!("memos/{uid}"));
    } else if let Some(tag) = url.strip_prefix('#').filter(|t| !t.is_empty()) {
        s.open_tag(tag);
    } else if let Err(e) = tx.open_url(url) {
        s.toast = Some(format!("Couldn't open the link: {e}"));
    }
}
