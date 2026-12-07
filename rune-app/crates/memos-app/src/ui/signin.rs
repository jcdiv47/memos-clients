//! The first screen: sign in to a Memos server, or keep memos on this device only.

use rune::{El, col, row, text};
use rune_kit::{Button, ButtonVariant, ControlSize, TextInput};

use super::Ctx;
use crate::icons;
use crate::theme::{radius, space, ty};
use crate::State;

pub fn view(s: &State, ctx: &Ctx) -> El {
    let p = &ctx.p;
    let k = &ctx.k;
    let f = &s.sign_in;
    let [top, right, bottom, left] = ctx.safe;

    let field = |label: &str, input: El| col().w_full().gap(space::XS).child(text(label.to_string()).font(ty::CAPTION).color(p.ink2)).child(input);

    let server = TextInput::new(&f.server)
        .width(None)
        .placeholder("memos.example.com")
        .label("Server")
        .on_edit(|s: &mut State| &mut s.sign_in.server)
        .on_submit(|s: &mut State, tx| tx.focus(if s.sign_in.use_token { "token" } else { "username" }, false))
        .build(k)
        .key("server");

    let mut form = col().w_full().gap(space::L).child(field("Server", server));
    if f.use_token {
        let token = TextInput::new(&f.token)
            .width(None)
            .placeholder("Personal access token")
            .label("Access token")
            .secure()
            .on_edit(|s: &mut State| &mut s.sign_in.token)
            .on_submit(|s: &mut State, _| s.submit_sign_in())
            .build(k)
            .key("token")
    ;
        form = form.child(field("Access token", token));
    } else {
        let username = TextInput::new(&f.username)
            .width(None)
            .placeholder("Username")
            .label("Username")
            .on_edit(|s: &mut State| &mut s.sign_in.username)
            .on_submit(|_: &mut State, tx| tx.focus("password", false))
            .build(k)
            .key("username")
    ;
        let password = TextInput::new(&f.password)
            .width(None)
            .placeholder("Password")
            .label("Password")
            .secure()
            .on_edit(|s: &mut State| &mut s.sign_in.password)
            .on_submit(|s: &mut State, _| s.submit_sign_in())
            .build(k)
            .key("password")
    ;
        form = form.child(field("Username", username)).child(field("Password", password));
    }
    if let Some(e) = &f.error {
        form = form.child(text(e.clone()).font(ty::FOOTNOTE).color(p.danger).wrap().key("signin-error"));
    }
    let submit = Button::new(if f.busy { "Signing in…" } else { "Sign in" })
        .variant(ButtonVariant::Submit)
        .control_size(ControlSize::Large)
        .on_press(|s: &mut State| s.submit_sign_in())
        .build(k)
        .key("signin")
;
    let switch = Button::new(if f.use_token { "Use a password instead" } else { "Use an access token instead" })
        .variant(ButtonVariant::Ghost)
        .on_press(|s: &mut State| {
            s.sign_in.use_token = !s.sign_in.use_token;
            s.sign_in.error = None;
        })
        .build(k)
        .key("signin-mode");
    form = form.child(submit).child(row().w_full().justify_center().child(switch));

    let on_device = col()
        .w_full()
        .gap(space::S)
        .padding(space::XL)
        .radius(radius::CARD)
        .fill(p.card)
        .border(0.5, p.hairline)
        .child(
            row()
                .gap(space::M)
                .center_y()
                .child(rune::icon(&icons::PHONE, 18.0).color(p.accent))
                .child(text("No server?").font(ty::HEADLINE).color(p.ink)),
        )
        .child(
            text("Keep memos on this device only. Nothing is uploaded, and you can sign in to a server later.")
                .font(ty::FOOTNOTE)
                .color(p.ink2)
                .wrap(),
        )
        .child(
            Button::new("Use on this device")
                .variant(ButtonVariant::Neutral)
                .on_press(|s: &mut State| s.use_on_device())
                .build(k)
                .key("on-device"),
        );

    let card = col()
        .key("signin-card")
        .w_full()
        .max_w(400.0)
        .gap(space::XXL)
        .child(
            col()
                .gap(space::S)
                .items_center()
                .child(logo(ctx))
                .child(text("Memos").font(crate::theme::ty::LARGE_TITLE).color(p.ink))
                .child(text("Sign in to your self-hosted Memos.").font(ty::CALLOUT).color(p.ink2)),
        )
        .child(form)
        .child(on_device);

    col()
        .key("signin-screen")
        .w_full()
        .h_full()
        .fill(p.paper)
        .scroll(rune::ScrollSpec { stick_bottom: false })
        .child(
            col()
                .w_full()
                .items_center()
                .pt(top + if ctx.wide { 72.0 } else { 40.0 })
                .pb(bottom.max(ctx.keyboard) + space::XXL)
                .pl(left + space::XL)
                .pr(right + space::XL)
                .child(card),
        )
}

fn logo(ctx: &Ctx) -> El {
    let p = &ctx.p;
    row()
        .size(64.0, 64.0)
        .radius(16.0)
        .center()
        .fill(p.accent)
        .child(rune::icon(&icons::PEN, 30.0).color(rune::Color::WHITE))
}
