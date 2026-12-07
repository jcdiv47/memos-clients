//! Account, sync, appearance and the library on this device.

use rune::{El, col, row, spacer, text};
use rune_kit::{Button, ButtonVariant, ControlSize, SegmentedControl};

use super::Ctx;
use super::widgets::{group, relative_time, screen, section_title};
use crate::account::Settings;
use crate::theme::{space, ty};
use crate::{State, appearance_scheme};

fn line(ctx: &Ctx, label: &str, value: impl Into<String>) -> El {
    row()
        .w_full()
        .min_h(44.0)
        .px(space::XL)
        .py(space::M)
        .gap(space::L)
        .center_y()
        .child(text(label.to_string()).font(ty::CALLOUT).color(ctx.p.ink))
        .child(spacer())
        .child(text(value.into()).font(ty::CALLOUT).color(ctx.p.ink2).truncate().shrink())
}

pub fn view(s: &State, ctx: &Ctx, _layer: &mut Vec<El>) -> El {
    let p = &ctx.p;
    let k = &ctx.k;
    let Some(store) = s.store() else { return col() };
    let on_device = store.is_on_device();
    let mut content = col().w_full().gap(space::S);

    // Account.
    content = content.child(section_title(ctx, "Account"));
    let user = store.profile.user.clone().unwrap_or_default();
    let mut rows = vec![];
    if on_device {
        rows.push(line(ctx, "Library", "On this device"));
    } else {
        rows.push(line(ctx, "Name", user.display_label().to_string()));
        if let Some(c) = s.account().and_then(|a| a.client()) {
            rows.push(line(ctx, "Server", c.server_url().to_string()));
            rows.push(line(ctx, "API", match c.dialect() {
                memos_core::Dialect::Current => "memos.api",
                memos_core::Dialect::V1 => "memos.api.v1 (0.31)",
            }));
        }
        if let Some(v) = store.profile.instance.as_ref().map(|i| i.version.clone()).filter(|v| !v.is_empty()) {
            rows.push(line(ctx, "Server version", v));
        }
    }
    content = content.child(group(ctx, rows));

    // Sync.
    if !on_device {
        content = content.child(section_title(ctx, "Sync"));
        let status = &s.seen_status;
        let state = if status.is_syncing {
            "Syncing…".to_string()
        } else if !status.is_online {
            "Offline — changes upload when you're back".into()
        } else {
            store.state.last_sync_at.map(|t| format!("Synced {}", relative_time(t).to_lowercase())).unwrap_or_else(|| "Not synced yet".into())
        };
        let mut rows = vec![
            line(ctx, "Status", state),
            line(ctx, "Waiting to upload", store.state.outbox.len().to_string()),
            line(ctx, "Memos on this device", store.own.len().to_string()),
        ];
        if let Some(e) = &status.last_error {
            rows.push(
                row()
                    .w_full()
                    .px(space::XL)
                    .py(space::M)
                    .child(text(format!("Last error: {e}")).font(ty::FOOTNOTE).color(p.danger).wrap().shrink()),
            );
        }
        rows.push(
            row().w_full().px(space::XL).py(space::M).child(
                Button::new("Sync everything now")
                    .variant(ButtonVariant::Neutral)
                    .control_size(ControlSize::Regular)
                    .on_press(|s: &mut State| s.sync_now(true))
                    .build(k)
                    .key("settings-sync"),
            ),
        );
        content = content.child(group(ctx, rows));
        let failed: Vec<_> = store.state.outbox.iter().filter(|c| c.failure.is_some()).cloned().collect();
        if !failed.is_empty() {
            content = content.child(section_title(ctx, "Couldn't upload"));
            let rows = failed
                .into_iter()
                .map(|c| {
                    let id = c.id;
                    let memo = store.memo(&c.memo).map(|m| m.content.lines().next().unwrap_or("").to_string()).unwrap_or_else(|| c.memo.clone());
                    col()
                        .w_full()
                        .px(space::XL)
                        .py(space::M)
                        .gap(space::XS)
                        .child(text(memo).font(ty::CALLOUT).color(p.ink).truncate())
                        .child(text(c.failure.unwrap_or_default()).font(ty::FOOTNOTE).color(p.danger).wrap())
                        .child(
                            Button::new("Discard change")
                                .variant(ButtonVariant::Ghost)
                                .control_size(ControlSize::Small)
                                .on_press(move |s: &mut State| s.edit(|st| st.discard_change(id)))
                                .build(k),
                        )
                })
                .collect();
            content = content.child(group(ctx, rows));
        }
    }
    drop(store);

    // Appearance.
    content = content.child(section_title(ctx, "Appearance"));
    let choices = ["System", "Light", "Dark"];
    let selected = match s.appearance.as_str() {
        "light" => 1,
        "dark" => 2,
        _ => 0,
    };
    content = content.child(group(
        ctx,
        vec![row().w_full().px(space::XL).py(space::M).child(
            SegmentedControl::new(&choices, Some(selected))
                .label("Appearance")
                .on_pick(|s: &mut State, i, tx| {
                    s.appearance = ["system", "light", "dark"][i].to_string();
                    let value = s.appearance.clone();
                    tx.set_color_scheme(appearance_scheme(&value));
                    Settings::update(|st| st.appearance = value);
                })
                .build(k)
                .key("appearance"),
        )],
    ));

    // Library.
    content = content.child(section_title(ctx, if on_device { "Library" } else { "Account" }));
    let sign_out = Button::new(if on_device { "Close this library" } else { "Sign out" })
        .variant(ButtonVariant::Danger)
        .control_size(ControlSize::Regular)
        .on_press(|s: &mut State| s.sign_out())
        .build(k)
        .key("sign-out");
    let note = if on_device {
        "Your memos stay on this device. You can open them again from the first screen."
    } else {
        "Signing out removes this account's memos from this device. Anything not yet uploaded is lost."
    };
    content = content.child(group(
        ctx,
        vec![col().w_full().px(space::XL).py(space::L).gap(space::M).child(text(note).font(ty::FOOTNOTE).color(p.ink2).wrap()).child(sign_out)],
    ));
    content = content.child(
        text(format!("Memos for {} · built with Rune", if cfg!(target_os = "ios") { "iOS" } else { "macOS" }))
            .font(ty::CAPTION)
            .color(p.ink3)
            .pt(space::XL)
            .self_center(),
    );
    screen(ctx, "settings-screen", content)
}
