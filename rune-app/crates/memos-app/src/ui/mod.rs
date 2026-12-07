//! The window: sign-in, or the library in a sidebar split view (macOS, iPad, wide windows) or a
//! single column with a tab bar (iPhone, narrow windows).

mod card;
mod detail;
mod screens;
mod settings;
mod signin;
mod widgets;

use rune::{Cx, El, col, el, row, spacer, text};
use rune_kit::shell::{Sidebar, SidebarRow, SidebarSection, SplitView, Toolbar};
use rune_kit::{IconButton, IconButtonVariant, Kit, Spinner};

use crate::icons;
use crate::theme::{Palette, WIDE_BREAKPOINT, space, ty};
use crate::{Route, Session, State};

/// What every part of the view needs to draw itself.
pub struct Ctx {
    pub p: Palette,
    pub k: Kit,
    pub wide: bool,
    /// `[top, right, bottom, left]`.
    pub safe: [f32; 4],
    pub keyboard: f32,
}

pub fn view(s: &State, cx: &mut Cx<State>) -> El {
    // The appearance picked in Settings wins over the system's.
    let dark = match s.appearance.as_str() {
        "light" => false,
        "dark" => true,
        _ => cx.system_dark(),
    };
    let p = Palette::new(dark);
    let k = p.kit();
    let (width, _) = cx.window_size();
    let ctx = Ctx { p, k, wide: width >= WIDE_BREAKPOINT, safe: cx.safe_area(), keyboard: cx.keyboard_inset() };
    let mut layer = Vec::new();
    let body = match &s.session {
        Session::Starting => splash(&ctx),
        Session::SignedOut => signin::view(s, &ctx),
        Session::Open(_) => {
            if ctx.wide {
                wide(s, &ctx, cx, &mut layer)
            } else {
                narrow(s, &ctx, &mut layer)
            }
        }
    };
    if matches!(s.session, Session::Open(_)) {
        screens::delete_dialog(s, &ctx, &mut layer);
    }
    if let Some(message) = &s.toast {
        layer.push(widgets::toast(&ctx, message));
    }
    rune_kit::root(body, layer)
}

fn splash(ctx: &Ctx) -> El {
    col().w_full().h_full().center().fill(ctx.p.paper).child(Spinner::new().size(20.0).build(&ctx.k))
}

/// The main pane's content for the current place.
fn content(s: &State, ctx: &Ctx, layer: &mut Vec<El>) -> El {
    if let Some(name) = &s.detail {
        return detail::view(s, ctx, name, layer);
    }
    match s.route {
        Route::Memos => screens::memos(s, ctx, layer),
        Route::Explore => screens::explore(s, ctx, layer),
        Route::Archive => screens::archive(s, ctx, layer),
        Route::Tags => screens::tags(s, ctx),
        Route::Settings => settings::view(s, ctx, layer),
    }
}

fn title(s: &State) -> String {
    if s.detail.is_some() {
        return "Memo".into();
    }
    match (&s.route, &s.tag) {
        (Route::Memos, Some(tag)) => format!("#{tag}"),
        (Route::Memos, None) if s.space.is_some() => s.space_title(),
        (Route::Memos, None) => "Memos".into(),
        (Route::Explore, _) => "Explore".into(),
        (Route::Archive, _) => "Archive".into(),
        (Route::Tags, _) => "Tags".into(),
        (Route::Settings, _) => "Settings".into(),
    }
}

fn sync_indicator(s: &State, ctx: &Ctx) -> El {
    let status = &s.seen_status;
    let pending = s.store().map(|st| st.state.outbox.len()).unwrap_or(0);
    if s.is_on_device() {
        return el();
    }
    if status.is_syncing {
        return Spinner::new().size(14.0).color(ctx.p.ink3).build(&ctx.k).key("sync-spinner");
    }
    if !status.is_online {
        return row()
            .gap(space::XS)
            .center_y()
            .child(rune::icon(&icons::CLOUD_OFF, 14.0).color(ctx.p.ink3))
            .child(text("Offline").font(ty::CAPTION).color(ctx.p.ink3))
            .key("sync-offline");
    }
    if pending > 0 {
        return row()
            .gap(space::XS)
            .center_y()
            .child(rune::icon(&icons::CLOCK, 14.0).color(ctx.p.ink3))
            .child(text(format!("{pending}")).font(ty::CAPTION).color(ctx.p.ink3))
            .key("sync-pending");
    }
    el()
}

fn toolbar_actions(s: &State, ctx: &Ctx) -> El {
    let mut r = row().gap(space::XS).center_y().child(sync_indicator(s, ctx));
    if !s.is_on_device() {
        r = r.child(
            IconButton::new(&icons::REFRESH)
                .variant(IconButtonVariant::GhostMuted)
                .label("Sync now")
                .shortcut("⌘R")
                .on_press(|s: &mut State| s.sync_now(true))
                .build(&ctx.k)
                .key("sync-now"),
        );
    }
    r
}

fn wide(s: &State, ctx: &Ctx, cx: &mut Cx<State>, layer: &mut Vec<El>) -> El {
    let main = col().key("main").w_full().h_full().fill(ctx.p.paper).child(content(s, ctx, layer));
    let mut toolbar = Toolbar::new().title(title(s)).trailing(toolbar_actions(s, ctx));
    if s.detail.is_some() {
        toolbar = toolbar.leading(
            IconButton::new(&icons::BACK)
                .variant(IconButtonVariant::GhostMuted)
                .label("Back")
                .on_press(|s: &mut State| s.close_detail())
                .build(&ctx.k)
                .key("back"),
        );
    }
    let split = SplitView::new(main)
        .sidebar(&s.sidebar, |s: &mut State| &mut s.sidebar, sidebar(s, ctx))
        .toolbar(toolbar)
        .titlebar_inset(cx.titlebar_inset())
        .reduced_motion(cx.is_reduced_motion())
        .build(&ctx.k);
    // iPad: keep the toolbar clear of the status bar and the sidebar's foot clear of the home
    // indicator. (Zero on macOS.)
    let [top, right, bottom, left] = ctx.safe;
    let bottom = bottom.max(ctx.keyboard);
    if top + right + bottom + left == 0.0 {
        return split;
    }
    col().key("safe-area").w_full().h_full().fill(ctx.p.paper).pt(top).pr(right).pb(bottom).pl(left).child(split)
}

fn sidebar(s: &State, ctx: &Ctx) -> El {
    let k = &ctx.k;
    let (spaces, space_counts) = match s.store() {
        Some(st) if !st.is_on_device() => (st.profile.spaces.clone(), st.space_counts()),
        _ => (vec![], Default::default()),
    };
    let (has_others, on_device, tags, counts) = match s.store() {
        Some(st) => (
            st.profile.has_other_creators,
            st.is_on_device(),
            st.tag_counts().into_iter().filter(|(t, _)| !t.contains('/')).take(30).collect::<Vec<_>>(),
            (st.own.values().filter(|m| !m.is_archived()).count(), st.own.values().filter(|m| m.is_archived()).count()),
        ),
        None => (false, false, vec![], (0, 0)),
    };
    let at = |route: &Route| s.detail.is_none() && &s.route == route;
    let row_for = |label: &str, icon: &'static rune::Icon, route: Route, key: &str, detail: Option<usize>| {
        let selected = at(&route) && (route != Route::Memos || (s.tag.is_none() && s.space.is_none()));
        let mut r = SidebarRow::new(label).icon(icon).height(32.0).selected(selected).on_select(move |s: &mut State, _| {
            if route == Route::Memos {
                s.select_space(None);
            }
            s.go(route.clone());
            s.tag = None;
        });
        if let Some(n) = detail {
            r = r.detail(n.to_string());
        }
        r.build(k).key(key.to_string())
    };
    let mut sb = Sidebar::new().label("Library").row_gap(2.0).header(row_for("Memos", &icons::HOME, Route::Memos, "nav-memos", Some(counts.0)));
    if has_others && !on_device {
        sb = sb.header(row_for("Explore", &icons::COMPASS, Route::Explore, "nav-explore", None));
    }
    sb = sb
        .header(row_for("Archive", &icons::ARCHIVE, Route::Archive, "nav-archive", (counts.1 > 0).then_some(counts.1)))
        .header(row_for("Tags", &icons::TAG, Route::Tags, "nav-tags", None));
    if !spaces.is_empty() {
        let space_row = |name: Option<String>, label: String| {
            let n = space_counts.get(&name).copied().unwrap_or(0);
            let selected = s.detail.is_none() && s.route == Route::Memos && s.tag.is_none() && s.space == name;
            let key = format!("space-{}", name.as_deref().map(memos_core::last_segment).unwrap_or("all"));
            SidebarRow::new(label)
                .height(28.0)
                .detail(n.to_string())
                .selected(selected)
                .on_select(move |s: &mut State, _| {
                    s.tag = None;
                    s.select_space(name.clone());
                })
                .build(k)
                .key(key)
        };
        let mut rows = vec![space_row(None, "∗ All Spaces".into())];
        rows.extend(spaces.iter().map(|sp| space_row(Some(sp.name.clone()), sp.label())));
        sb = sb.section(SidebarSection::new("Spaces").key("spaces-section").rows(rows));
    }
    if !tags.is_empty() {
        let rows: Vec<El> = tags
            .into_iter()
            .map(|(tag, n)| {
                let t = tag.clone();
                SidebarRow::new(format!("#{tag}"))
                    .height(28.0)
                    .detail(n.to_string())
                    .selected(s.detail.is_none() && s.route == Route::Memos && s.tag.as_deref() == Some(tag.as_str()))
                    .on_select(move |s: &mut State, _| s.open_tag(&t))
                    .build(k)
                    .key(format!("tag-{tag}"))
            })
            .collect();
        sb = sb.section(SidebarSection::new("Top tags").key("tags-section").rows(rows));
    }
    sb.footer(row_for("Settings", &icons::SETTINGS, Route::Settings, "nav-settings", None)).build(k)
}

fn narrow(s: &State, ctx: &Ctx, layer: &mut Vec<El>) -> El {
    let [top, right, _, left] = ctx.safe;
    let p = &ctx.p;
    let mut header = row().key("header").w_full().h(52.0).px(space::XL).gap(space::S).center_y();
    if s.detail.is_some() {
        header = header.child(
            IconButton::new(&icons::BACK)
                .variant(IconButtonVariant::GhostMuted)
                .label("Back")
                .on_press(|s: &mut State| s.close_detail())
                .build(&ctx.k)
                .key("back"),
        );
    }
    let heading = text(title(s)).font(if s.detail.is_some() { ty::HEADLINE } else { ty::TITLE }).color(p.ink).truncate();
    let switchable = s.detail.is_none() && s.route == Route::Memos && s.tag.is_none();
    header = header
        .child(if switchable { space_switcher(s, ctx, heading, layer) } else { heading })
        .child(spacer())
        .child(toolbar_actions(s, ctx));
    let mut page = col()
        .key("page")
        .w_full()
        .h_full()
        .fill(p.paper)
        .pt(top)
        .pl(left)
        .pr(right)
        .child(header)
        .child(col().key("content").w_full().grow(1.0).min_h(0.0).child(content(s, ctx, layer)));
    if s.detail.is_none() {
        page = page.child(tab_bar(s, ctx));
    }
    page
}

/// On iPhone the title opens a menu of Spaces, as in the SwiftUI app.
fn space_switcher(s: &State, ctx: &Ctx, heading: El, layer: &mut Vec<El>) -> El {
    let (spaces, counts) = match s.store() {
        Some(st) if !st.is_on_device() && !st.profile.spaces.is_empty() => (st.profile.spaces.clone(), st.space_counts()),
        _ => return heading,
    };
    let open = s.menu.as_deref() == Some("space-switcher");
    let trigger = row()
        .key("space-switcher-trigger")
        .gap(space::XS)
        .center_y()
        .role("button")
        .label(format!("{}, switch Space", title(s)))
        .child(heading)
        .child(rune::icon(&rune_kit::glyphs::CHEVRON_DOWN, 16.0).color(ctx.p.ink3))
        .on_press(|s: &mut State| {
            s.menu = if s.menu.as_deref() == Some("space-switcher") { None } else { Some("space-switcher".into()) }
        });
    let item = |name: Option<String>, label: String| {
        let n = counts.get(&name).copied().unwrap_or(0);
        rune_kit::MenuItem::new(label)
            .description(if n == 1 { "1 memo".to_string() } else { format!("{n} memos") })
            .checked(s.space == name)
            .on_select(move |s: &mut State| s.select_space(name.clone()))
    };
    let mut menu = rune_kit::Menu::new("space-switcher")
        .label("Spaces")
        .trigger(trigger)
        .open(open)
        .min_width(240.0)
        .on_close(|s: &mut State| s.menu = None)
        .item(item(None, "∗ All Spaces".into()))
        .separator();
    for sp in spaces {
        menu = menu.item(item(Some(sp.name.clone()), sp.label()));
    }
    menu.build(&ctx.k, layer)
}

fn tab_bar(s: &State, ctx: &Ctx) -> El {
    let p = &ctx.p;
    let bottom = if ctx.keyboard > 0.0 { 0.0 } else { ctx.safe[2] };
    let (has_others, on_device) = s.store().map(|st| (st.profile.has_other_creators, st.is_on_device())).unwrap_or_default();
    let tab = |label: &'static str, icon: &'static rune::Icon, route: Route| {
        let selected = s.route == route;
        let color = if selected { p.accent } else { p.ink3 };
        col()
            .key(format!("tab-{}", label.to_lowercase()))
            .grow(1.0)
            .h(50.0)
            .center()
            .gap(2.0)
            .role("tab")
            .label(label)
            .child(rune::icon(icon, 22.0).color(color))
            .child(text(label).font(ty::CAPTION).color(color))
            .on_press(move |s: &mut State| {
                if s.route == route && route == Route::Memos {
                    // Tapping Memos again goes back to the whole timeline.
                    s.tag = None;
                }
                s.go(route.clone());
                s.tag = None;
            })
    };
    let mut bar = row().key("tab-bar").w_full().pb(bottom).fill(p.paper2).child(tab("Memos", &icons::HOME, Route::Memos));
    if has_others && !on_device {
        bar = bar.child(tab("Explore", &icons::COMPASS, Route::Explore));
    }
    bar.child(tab("Tags", &icons::TAG, Route::Tags))
        .child(tab("Archive", &icons::ARCHIVE, Route::Archive))
        .child(tab("Settings", &icons::SETTINGS, Route::Settings))
}

/// Headless scenes for `--snap`, populated from an on-device library with sample memos.
pub static SCENES: &[(&str, fn(&mut State))] = &[
    ("signin", |s| s.session = Session::SignedOut),
    ("memos", |s| sample(s, Route::Memos)),
    ("tags", |s| sample(s, Route::Tags)),
    ("settings", |s| sample(s, Route::Settings)),
    ("detail", |s| {
        sample(s, Route::Memos);
        let first = s
            .store()
            .and_then(|st| st.memos(&memos_core::MemoQuery::new(memos_core::Scope::Mine)).first().map(|m| m.name.clone()));
        if let Some(name) = first {
            s.detail = Some(name);
        }
    }),
];

fn sample(s: &mut State, route: Route) {
    let dir = std::env::temp_dir().join(format!("memos-rune-scene-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let location = memos_core::AccountLocation::on_device(&dir);
    let store = memos_core::MemoStore::load(location.clone());
    let store = std::sync::Arc::new(std::sync::Mutex::new(store));
    {
        let mut st = store.lock().unwrap();
        for (content, pinned) in [
            ("Self-hosting note: `memos --port 5230 --data ~/.memos` and back up the SQLite file nightly. #til", false),
            ("# Groceries\n- [x] Oat milk\n- [ ] Sourdough\n- [ ] Lemons #home/errands", true),
            ("Reading **The Overstory** again. The chapter on the chestnut is still the best opening I know. #books", false),
            ("Idea: a weekly review template.\n\n1. What moved?\n2. What stalled?\n3. One thing to drop. #ideas", false),
        ] {
            st.create(memos_core::MemoDraft { content: content.into(), pinned, ..Default::default() });
        }
    }
    let engine = memos_core::SyncEngine::start(None, store.clone(), std::sync::Arc::new(|| {}));
    s.session = Session::Open(crate::account::Account { engine, pending_keychain: None, location, store, on_device: true });
    s.space = None;
    s.route = route;
}
