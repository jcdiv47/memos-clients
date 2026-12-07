//! The Memos look, carried over from the SwiftUI app: warm paper, ink text and Memos Blue,
//! in light and dark. Every padding and corner comes from the scales here.

use rune::color::hex;
use rune::{Color, TextStyle};
use rune_kit::{Kit, PaletteSeed};

/// A 4-point spacing scale.
pub mod space {
    pub const XXS: f32 = 2.0;
    pub const XS: f32 = 4.0;
    pub const S: f32 = 6.0;
    pub const M: f32 = 8.0;
    pub const L: f32 = 12.0;
    pub const XL: f32 = 16.0;
    pub const XXL: f32 = 24.0;
    pub const XXXL: f32 = 32.0;
}

/// Corner radii, smaller as surfaces nest.
pub mod radius {
    pub const TIGHT: f32 = 6.0;
    pub const INNER: f32 = 10.0;
    pub const CARD: f32 = 16.0;
    pub const PANEL: f32 = 24.0;
}

/// The widest a column of text runs before it gets hard to read.
pub const READABLE_WIDTH: f32 = 680.0;
/// Narrower windows get the phone layout.
pub const WIDE_BREAKPOINT: f32 = 760.0;
pub const MIN_TAP: f32 = 44.0;

pub mod ty {
    use super::TextStyle;
    pub const LARGE_TITLE: TextStyle = TextStyle::new(28.0, 700.0).lh(34.0);
    pub const TITLE: TextStyle = TextStyle::new(20.0, 650.0).lh(26.0);
    pub const HEADLINE: TextStyle = TextStyle::new(15.0, 600.0).lh(20.0);
    pub const BODY: TextStyle = TextStyle::new(15.0, 400.0).lh(22.0);
    pub const CALLOUT: TextStyle = TextStyle::new(14.0, 400.0).lh(20.0);
    pub const FOOTNOTE: TextStyle = TextStyle::new(13.0, 400.0).lh(18.0);
    pub const CAPTION: TextStyle = TextStyle::new(12.0, 500.0).lh(16.0);
    pub const SECTION: TextStyle = TextStyle::new(12.0, 600.0).lh(16.0).tracking(0.4);
}

/// The app's semantic colours for one appearance.
#[derive(Clone, Copy, Debug)]
pub struct Palette {
    pub dark: bool,
    /// The page behind everything.
    pub paper: Color,
    /// A slightly deeper page, behind the sidebar.
    pub paper2: Color,
    /// Cards: the opaque paper every memo sits on.
    pub card: Color,
    /// Wells: code, chips, inputs inside cards.
    pub well: Color,
    pub ink: Color,
    pub ink2: Color,
    pub ink3: Color,
    pub hairline: Color,
    pub accent: Color,
    pub accent_wash: Color,
    pub danger: Color,
    pub warning: Color,
}

fn c(s: &str) -> Color {
    hex(s).unwrap_or(Color::BLACK)
}

impl Palette {
    pub fn new(dark: bool) -> Self {
        if dark {
            let accent = c("#67A9ED");
            Palette {
                dark,
                paper: c("#1B1917"),
                paper2: c("#141210"),
                card: c("#252421"),
                well: c("#302F2C"),
                ink: c("#E9E8E3"),
                ink2: c("#A7A49F"),
                ink3: c("#76746F"),
                hairline: c("#3B3936"),
                accent,
                accent_wash: accent.alpha(0.16),
                danger: c("#EF675C"),
                warning: c("#E3A44A"),
            }
        } else {
            let accent = c("#305880");
            Palette {
                dark,
                paper: c("#FAF9F5"),
                paper2: c("#F1EFE8"),
                card: c("#FFFFFF"),
                well: c("#EFEDE6"),
                ink: c("#242011"),
                ink2: c("#6B6961"),
                ink3: c("#888680"),
                hairline: c("#DAD9D4"),
                accent,
                accent_wash: accent.alpha(0.12),
                danger: c("#C44039"),
                warning: c("#B7791F"),
            }
        }
    }

    /// rune-kit components, derived from the same paper, ink and blue.
    pub fn kit(&self) -> Kit {
        let mut k = Kit::from_palette(PaletteSeed { bg: self.paper, fg: self.ink, accent: self.accent });
        k.c.page = self.paper;
        k.c.text_base = self.ink;
        k.c.text_strong = self.ink;
        k.c.text_muted = self.ink2;
        k.c.text_weak = self.ink2;
        k.c.text_faint = self.ink3;
        k
    }
}
