//! Small shared pieces: chips, section titles, empty states, relative times, the toast.

use chrono::{DateTime, Local, Utc};
use rune::{El, col, row, text};

use super::Ctx;
use crate::State;
use crate::theme::{READABLE_WIDTH, radius, space, ty};

/// A scrolling screen whose content keeps to a readable width, centred.
pub fn screen(ctx: &Ctx, key: &str, content: El) -> El {
    let bottom = if ctx.wide { space::XXXL } else { space::XL };
    col()
        .key(key.to_string())
        .w_full()
        .h_full()
        .min_h(0.0)
        .scroll(rune::ScrollSpec { stick_bottom: false })
        .child(
            col()
                .w_full()
                .items_center()
                .pt(if ctx.wide { space::XL } else { space::S })
                .pb(bottom + ctx.keyboard)
                .px(space::XL)
                .child(content.w_full().max_w(READABLE_WIDTH)),
        )
}

pub fn chip(ctx: &Ctx, key: impl Into<String>, label: impl Into<String>, selected: bool) -> El {
    let p = &ctx.p;
    row()
        .key(key.into())
        .h(30.0)
        .px(space::L)
        .center_y()
        .radius(15.0)
        .fill(if selected { p.accent_wash } else { p.well })
        .hover_fill(if selected { p.accent_wash } else { p.hairline })
        .child(text(label.into()).font(ty::FOOTNOTE).color(if selected { p.accent } else { p.ink2 }))
}

pub fn section_title(ctx: &Ctx, label: &str) -> El {
    text(label.to_uppercase()).font(ty::SECTION).color(ctx.p.ink3).pt(space::L).pb(space::XS)
}

/// A rounded group of rows, as in Settings.
pub fn group(ctx: &Ctx, rows: Vec<El>) -> El {
    let p = &ctx.p;
    let mut g = col().w_full().radius(radius::CARD).fill(p.card).border(0.5, p.hairline).clip_rounded(radius::CARD);
    let n = rows.len();
    for (i, r) in rows.into_iter().enumerate() {
        g = g.child(r);
        if i + 1 < n {
            g = g.child(rune::el().w_full().h(0.5).ml(space::XL).fill(p.hairline));
        }
    }
    g
}

pub fn empty(ctx: &Ctx, title: &str, message: &str) -> El {
    col()
        .w_full()
        .py(space::XXXL * 2.0)
        .items_center()
        .gap(space::S)
        .child(text(title.to_string()).font(ty::HEADLINE).color(ctx.p.ink2))
        .child(text(message.to_string()).font(ty::FOOTNOTE).color(ctx.p.ink3).wrap())
}

/// "Just now", "5m", "3h", "Yesterday", "Mon", "Mar 4", "Mar 4, 2023".
pub fn relative_time(t: DateTime<Utc>) -> String {
    let now = Local::now();
    let local = t.with_timezone(&Local);
    let secs = (now - local).num_seconds();
    if secs < 60 {
        return "Just now".into();
    }
    if secs < 3600 {
        return format!("{}m", secs / 60);
    }
    if local.date_naive() == now.date_naive() {
        return format!("{}h", secs / 3600);
    }
    let days = (now.date_naive() - local.date_naive()).num_days();
    if days == 1 {
        return format!("Yesterday {}", local.format("%H:%M"));
    }
    if days < 7 {
        return local.format("%a %H:%M").to_string();
    }
    if local.format("%Y").to_string() == now.format("%Y").to_string() {
        return local.format("%b %-d").to_string();
    }
    local.format("%b %-d, %Y").to_string()
}

pub fn full_time(t: DateTime<Utc>) -> String {
    t.with_timezone(&Local).format("%A, %B %-d, %Y at %H:%M").to_string()
}

pub fn toast(ctx: &Ctx, message: &str) -> El {
    let p = &ctx.p;
    col()
        .key("toast-layer")
        .w_full()
        .h_full()
        .items_center()
        .justify_end()
        .pb(ctx.safe[2] + 72.0)
        .child(
            row()
                .key("toast")
                .max_w(420.0)
                .px(space::XL)
                .py(space::L)
                .gap(space::L)
                .center_y()
                .radius(radius::INNER)
                .fill(p.ink)
                .shadow(6.0, 18.0, rune::Color::BLACK.alpha(0.2))
                .child(text(message.to_string()).font(ty::FOOTNOTE).color(p.paper).wrap().shrink())
                .child(text("Dismiss").font(ty::CAPTION).color(p.paper.alpha(0.7)).on_press(|s: &mut State| s.toast = None)),
        )
}
