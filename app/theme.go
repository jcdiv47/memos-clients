package main

import (
	s "github.com/egoist/mygo/style"
	"github.com/egoist/mygo/ui"
)

// The app's look, as the iOS app's design system has it: paper for the
// screen, cards for what you wrote, a well recessed in a card, ink for
// text and Memos Blue for what you do.

func rgb(r, g, b float64) s.Color {
	return s.RGBA(uint8(r*255+0.5), uint8(g*255+0.5), uint8(b*255+0.5), 1)
}

var (
	paperLight, paperDark       = rgb(0.9807, 0.9768, 0.9611), rgb(0.1044, 0.0988, 0.0897)
	cardLight, cardDark         = rgb(1, 1, 1), rgb(0.1471, 0.1401, 0.1286)
	wellLight, wellDark         = rgb(0.9365, 0.9282, 0.9026), rgb(0.1907, 0.1833, 0.1714)
	pressedLight, pressedDark   = rgb(0.8985, 0.8894, 0.8611), rgb(0.2206, 0.2130, 0.2008)
	inkLight, inkDark           = rgb(0.1412, 0.1262, 0.0667), rgb(0.9147, 0.9085, 0.8917)
	ink2Light, ink2Dark         = rgb(0.4183, 0.4119, 0.3817), rgb(0.6540, 0.6440, 0.6236)
	hairlineLight, hairlineDark = rgb(0.8554, 0.8514, 0.8314), rgb(0.2307, 0.2231, 0.2108)
	blueLight, blueDark         = rgb(0.1884, 0.3451, 0.5017), rgb(0.4035, 0.6649, 0.9285)

	// Paper is the screen behind the cards, and Card a memo's face: in
	// the theme, Background and Surface.
	wash = s.LightDark(blueLight.Alpha(0.12), blueDark.Alpha(0.16))
)

// paperThemes returns the light and dark themes of the app.
func paperThemes() (light, dark *ui.Theme) {
	l := *ui.LightTheme()
	l.Background, l.Surface, l.SurfaceHover, l.SurfacePressed = paperLight, cardLight, wellLight, pressedLight
	l.Border, l.Text, l.TextMuted = hairlineLight, inkLight, ink2Light
	l.Radius = 10
	d := *ui.DarkTheme()
	d.Background, d.Surface, d.SurfaceHover, d.SurfacePressed = paperDark, cardDark, wellDark, pressedDark
	d.Border, d.Text, d.TextMuted = hairlineDark, inkDark, ink2Dark
	d.Radius = 10
	return l.WithAccent(blueLight), d.WithAccent(blueDark)
}

// Spacing and radii, from the iOS app's tokens.
const (
	spaceXS  = 4
	spaceS   = 6
	spaceM   = 8
	spaceL   = 12
	spaceXL  = 16
	spaceXXL = 24

	radiusTight = 6
	radiusInner = 10
	radiusCard  = 16

	readableWidth = 680
)

var (
	fill   = s.Of(s.Width(s.Fill), s.Height(s.Fill))
	grow   = s.Grow(1)
	muted  = s.TextColor(s.Palette.TextMuted)
	small  = s.FontSize(12)
	accent = s.TextColor(s.Palette.Accent)

	screen = s.Of(fill, s.Background(s.Palette.Background))

	// card is the opaque surface every memo is drawn on.
	card = s.Of(
		s.Width(s.Fill), s.Padding(spaceXL), s.Gap(spaceL),
		s.Background(s.Palette.Surface), s.Radius(radiusCard),
		s.BorderWidth(0.5), s.BorderColor(s.Palette.Border),
	)
	// well is a recess inside a card: a file, a notice.
	well = s.Of(s.Padding(spaceL), s.Background(s.Palette.SurfaceHover), s.Radius(radiusInner))

	// column is a scrolling screen's column of cards, a readable width.
	column = s.Of(s.Width(s.Fill), s.MaxWidth(readableWidth), s.AlignSelf(s.Center), s.Padding(spaceXL), s.Gap(spaceL))

	title   = s.Of(s.FontSize(22), s.FontWeight(s.Bold))
	heading = s.Of(s.FontSize(17), s.FontWeight(s.Semibold))
	meta    = s.Of(small, muted, s.NoWrap(true))

	row = s.Of(s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceM))

	chip = s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS),
		s.Padding(3, 8), s.Radius(999), s.Background(wash), accent, small,
		s.Cursor(s.CursorPointer),
	)
	plainChip = s.Of(
		s.Direction(s.Horizontal), s.Align(s.Center), s.Gap(spaceXS),
		s.Padding(3, 8), s.Radius(999), s.Background(s.Palette.SurfaceHover), small,
	)

	iconButton = s.Of(
		s.Width(32), s.Height(32), s.Padding(0), s.Radius(999), s.Align(s.Center), s.Justify(s.Center),
		s.Background(s.Transparent), s.BorderWidth(0), muted,
		s.Hover(s.Background(s.Palette.SurfaceHover)), s.Pressed(s.Background(s.Palette.SurfacePressed)),
	)
	icon16 = s.Of(s.Width(16), s.Height(16))
	icon18 = s.Of(s.Width(18), s.Height(18))
	icon14 = s.Of(s.Width(14), s.Height(14))

	errorText = s.Of(s.TextColor(s.Palette.Danger), small)
)
