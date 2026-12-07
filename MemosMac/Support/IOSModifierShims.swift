import SwiftUI

// The shared screens in `Memos/` are written for iOS. These stand in for the iOS-only modifiers
// and placements they use, so the same files build for the Mac, where each either has no meaning
// (a keyboard type, a title's display mode) or maps onto its Mac counterpart (a toolbar edge).

enum MacTitleDisplayMode {
    case automatic, inline, large
}

enum MacTextInputAutocapitalization {
    case never, words, sentences, characters
}

enum MacListSectionSpacing {
    case `default`, compact
}

enum MacKeyboardType {
    case `default`, URL, emailAddress, asciiCapable, numberPad
}

extension View {
    func navigationBarTitleDisplayMode(_ mode: MacTitleDisplayMode) -> some View { self }
    func textInputAutocapitalization(_ autocapitalization: MacTextInputAutocapitalization?) -> some View { self }
    func keyboardType(_ type: MacKeyboardType) -> some View { self }
    func presentationDragIndicator(_ visibility: Visibility) -> some View { self }
    func listSectionSpacing(_ spacing: MacListSectionSpacing) -> some View { self }
}

extension ToolbarItemPlacement {
    static var topBarLeading: ToolbarItemPlacement { .navigation }
    static var topBarTrailing: ToolbarItemPlacement { .primaryAction }
}

extension ListStyle where Self == InsetListStyle {
    /// iOS's grouped cards; the Mac's inset list is the nearest.
    static var insetGrouped: InsetListStyle { .inset }
}

extension SearchFieldPlacement {
    /// iOS's search field under the title; the Mac puts it in the toolbar.
    static func navigationBarDrawer(displayMode: MacSearchDrawerDisplayMode) -> SearchFieldPlacement { .toolbar }
}

enum MacSearchDrawerDisplayMode {
    case automatic, always
}

extension View {
    /// iOS zooms sheets out of their source; a Mac sheet drops from the title bar instead. (The
    /// plain form is `Motion.swift`'s, which takes an optional namespace.)
    func matchedTransitionSource(
        id: some Hashable,
        in namespace: Namespace.ID,
        configuration: (MacTransitionSourceConfiguration) -> MacTransitionSourceConfiguration
    ) -> some View { self }
}

extension ToolbarContent {
    func matchedTransitionSource(id: some Hashable, in namespace: Namespace.ID) -> some ToolbarContent { self }
}

/// Stands in for iOS's matched-transition source configuration, whose styling has no Mac effect.
struct MacTransitionSourceConfiguration {
    func background(_ style: some ShapeStyle) -> Self { self }
    func clipShape(_ shape: some Shape) -> Self { self }
}

extension ContentShapeKinds {
    /// The shape a context menu lifts on iOS; the Mac doesn't lift, so it's just the hit area.
    static var contextMenuPreview: ContentShapeKinds { .interaction }
}
