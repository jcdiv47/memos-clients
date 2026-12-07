//! One memo on its own: the full text (or the editor), links, reactions and comments.

use rune::{El, KeyEvent, col, row, spacer, text};
use rune_kit::{Button, ButtonVariant, ControlSize, Spinner, TextArea};

use super::Ctx;
use super::card::{CardOptions, avatar, memo_card};
use super::widgets::{empty, relative_time, screen, section_title};
use crate::theme::{radius, space, ty};
use crate::{Load, State};

pub fn view(s: &State, ctx: &Ctx, name: &str, layer: &mut Vec<El>) -> El {
    let Some(store) = s.store() else { return col() };
    let Some(memo) = store.memo(name).cloned() else {
        return screen(ctx, "detail-screen", empty(ctx, "Memo not found", "It may have been deleted on another device."));
    };
    let mut content = col().w_full().gap(space::L);
    match &s.editor {
        Some(editor) if editor.name == name => content = content.child(editor_card(s, ctx)),
        _ => content = content.child(memo_card(s, ctx, &store, &memo, CardOptions { full: true }, layer)),
    }
    drop(store);
    if !s.is_on_device() {
        content = content.child(comments(s, ctx, name));
    }
    screen(ctx, "detail-screen", content)
}

fn editor_card(s: &State, ctx: &Ctx) -> El {
    let p = &ctx.p;
    let Some(editor) = &s.editor else { return col() };
    let area = TextArea::new(&editor.edit)
        .width(None)
        .label("Edit memo")
        .plain()
        .auto_grow(6, 40)
        .return_inserts_newline(true)
        .spellcheck(true)
        .on_edit(|s: &mut State| &mut s.editor.as_mut().expect("editing").edit)
        .on_key(editor_key)
        .build(&ctx.k)
        .key("editor");
    let actions = row()
        .w_full()
        .gap(space::M)
        .center_y()
        .child(text("Markdown · ⌘↩ to save").font(ty::CAPTION).color(p.ink3))
        .child(spacer())
        .child(Button::new("Cancel").variant(ButtonVariant::Ghost).control_size(ControlSize::Regular).on_press(|s: &mut State| s.editor = None).build(&ctx.k).key("edit-cancel"))
        .child(Button::new("Save").variant(ButtonVariant::Submit).control_size(ControlSize::Regular).on_press(|s: &mut State| s.save_editor()).build(&ctx.k).key("edit-save"));
    col()
        .key("editor-card")
        .w_full()
        .padding(space::L)
        .gap(space::M)
        .radius(radius::CARD)
        .fill(p.card)
        .border(1.0, p.accent.alpha(0.5))
        .child(area)
        .child(actions)
}

fn editor_key(s: &mut State, ev: &KeyEvent, _: &mut rune::Tx) -> bool {
    if matches!(ev.key, rune::Key::Enter) && (ev.mods.cmd || ev.mods.ctrl) {
        s.save_editor();
        return true;
    }
    false
}

fn comments(s: &State, ctx: &Ctx, name: &str) -> El {
    let p = &ctx.p;
    let mut out = col().key("comments").w_full().gap(space::M).child(section_title(ctx, "Comments"));
    match s.comments.get(name) {
        None | Some(Load::Idle) => {}
        Some(Load::Loading) => out = out.child(row().w_full().justify_center().py(space::L).child(Spinner::new().size(16.0).build(&ctx.k))),
        Some(Load::Failed(e)) => out = out.child(text(format!("Couldn't load comments: {e}")).font(ty::FOOTNOTE).color(p.danger).wrap()),
        Some(Load::Ready(list)) if list.is_empty() => out = out.child(text("No comments yet.").font(ty::FOOTNOTE).color(p.ink3)),
        Some(Load::Ready(list)) => {
            for c in list {
                let author = c.creator.strip_prefix("users/").unwrap_or(&c.creator).to_string();
                out = out.child(
                    col()
                        .key(format!("comment-{}", c.uid()))
                        .w_full()
                        .gap(space::S)
                        .padding(space::L)
                        .radius(radius::INNER)
                        .fill(p.card)
                        .border(0.5, p.hairline)
                        .child(
                            row()
                                .gap(space::S)
                                .center_y()
                                .child(avatar(ctx, &author))
                                .child(text(author).font(ty::FOOTNOTE).color(p.ink))
                                .child(text(relative_time(c.created_at())).font(ty::CAPTION).color(p.ink3)),
                        )
                        .child(
                            rune_kit::Markdown::new(c.content.clone())
                                .tasks_read_only()
                                .on_link_tx(super::card::open_link)
                                .build(&ctx.k)
                                .w_full(),
                        ),
                );
            }
        }
    }
    let n = name.to_string();
    let n2 = name.to_string();
    let input = TextArea::new(&s.comment)
        .width(None)
        .placeholder("Add a comment…")
        .label("Comment")
        .auto_grow(1, 8)
        .return_inserts_newline(true)
        .on_edit(|s: &mut State| &mut s.comment)
        .on_key(move |s: &mut State, ev: &KeyEvent, _| {
            if matches!(ev.key, rune::Key::Enter) && (ev.mods.cmd || ev.mods.ctrl) {
                s.post_comment(&n2);
                return true;
            }
            false
        })
        .build(&ctx.k)
        .key("comment-input");
    out.child(
        col().w_full().gap(space::S).child(input).child(
            row().w_full().justify_end().child(
                Button::new("Comment")
                    .variant(ButtonVariant::Neutral)
                    .control_size(ControlSize::Regular)
                    .on_press(move |s: &mut State| s.post_comment(&n))
                    .build(&ctx.k)
                    .key("comment-post"),
            ),
        ),
    )
}
