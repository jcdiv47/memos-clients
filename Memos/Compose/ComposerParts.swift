import MemosCore
import PhotosUI
import SwiftUI

/// Your tags matching the one being typed, in the formatting bar. Tapping one finishes the tag.
struct TagSuggestions: View {
    let tags: [String]
    var onSelect: (String) -> Void

    var body: some View {
        ForEach(tags, id: \.self) { tag in
            Button { onSelect(tag) } label: {
                Text(verbatim: "#\(tag)")
                    .font(.action)
                    .lineLimit(1)
            }
            .buttonStyle(TagSuggestionStyle())
            .accessibilityLabel(Text("Add tag \(tag)"))
        }
    }
}

/// The date before the cursor, written out in full, in the formatting bar. Tapping it puts that
/// in place of what was typed.
struct DateSuggestion: View {
    let phrase: DatePhrase
    var onSelect: () -> Void

    var body: some View {
        let written = DatePhrases.formatted(phrase.date, includesTime: phrase.includesTime)
        Button(action: onSelect) {
            Label(written, icon: .calendar)
                .font(.callout.weight(.medium))
                .lineLimit(1)
        }
        .buttonStyle(TagSuggestionStyle())
        .accessibilityLabel(Text("Write out as \(written)", comment: "A composer suggestion that replaces a typed date like “tomorrow 8pm” with the full date and time."))
    }
}

struct TagSuggestionStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(.tint)
            .padding(.horizontal, Spacing.l)
            .frame(minHeight: FloatingBar.height)
            .contentShape(.rect)
            .opacity(configuration.isPressed ? Press.opacity : 1)
            // Dims the instant the finger lands, like a system bar button, and eases back on
            // release rather than snapping.
            .animation(configuration.isPressed ? nil : .memosPress, value: configuration.isPressed)
    }
}

/// The formatting, attach and record buttons as one glass group pinned to the bottom of the
/// sheet, so they ride up with the keyboard in the same animation, and a round button beside
/// them that lowers the keyboard while it's up.
struct FormattingBar<Actions: View>: View {
    var showsHideKeyboard: Bool
    @ViewBuilder var actions: Actions
    var onHideKeyboard: () -> Void

    var body: some View {
        GlassEffectContainer {
            HStack {
                group {
                    // Scrolls when it doesn't fit: a narrow phone, large text or many tags.
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 0) { actions }
                        ScrollView(.horizontal) {
                            HStack(spacing: 0) { actions }
                        }
                        .scrollIndicators(.hidden)
                    }
                }
                Spacer(minLength: Spacing.m)
                if showsHideKeyboard {
                    Button(action: onHideKeyboard) {
                        Image(icon: .chevronDown)
                    }
                    .buttonStyle(BarButtonStyle())
                    .frame(width: FloatingBar.height)
                    .glassEffect(.regular.interactive(), in: .circle)
                    .accessibilityLabel("Hide Keyboard")
                    .transition(.opacity.combined(with: .scale(scale: 0.8)))
                }
            }
        }
        .font(.barSymbol)
        .tint(.memosBlue)
        .padding(.horizontal, Metrics.screenInset)
        .padding(.vertical, Spacing.m)
    }

    private func group<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        HStack(spacing: 0) { content() }
            .buttonStyle(BarButtonStyle())
            .menuStyle(.button)
            .padding(.horizontal, Spacing.s)
            .glassEffect(.regular.interactive(), in: .capsule)
    }
}

struct BarButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .foregroundStyle(.tint)
            // The buttons have a fixed width, so the symbols stop growing where system bars do;
            // a long press shows them enlarged instead.
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .accessibilityShowsLargeContentViewer()
            .frame(width: FloatingBar.itemWidth, height: FloatingBar.height)
            .contentShape(.rect)
            .opacity(configuration.isPressed ? Press.opacity : 1)
            // Dims the instant the finger lands, like a system bar button, and eases back on
            // release rather than snapping.
            .animation(configuration.isPressed ? nil : .memosPress, value: configuration.isPressed)
    }
}

/// MemoVisibility and Space, as opaque chips inside the sheet, plus a one-tap suggestion such as
/// “Share with Studio”.
struct AudienceChips: View {
    @Bindable var model: ComposerModel
    @Environment(AccountSession.self) private var session

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.m) {
                Menu {
                    Picker("Visibility", selection: $model.visibility) {
                        ForEach(MemoVisibility.choices.filter { $0 != .space || model.space != nil }, id: \.self) { visibility in
                            Label(label(for: visibility), icon: visibility.icon).tag(visibility)
                        }
                    }
                } label: {
                    Label(label(for: model.visibility), icon: model.visibility.icon)
                }
                .buttonStyle(.chip)

                Menu {
                    Button {
                        withAnimation(.memosSpring) { model.setSpace(nil) }
                    } label: {
                        Label("No Space", icon: model.space == nil ? .check : .squareDashed)
                    }
                    ForEach(session.store.profile.spaces, id: \.name) { space in
                        Button {
                            // Animated, so the suggestion it may offer grows in.
                            withAnimation(.memosSpring) { model.setSpace(space.name) }
                        } label: {
                            Label(space.title, icon: model.space == space.name ? .check : .squareStack)
                        }
                    }
                } label: {
                    Label(session.space(named: model.space)?.title ?? String(localized: "No Space"), icon: .squareStack)
                }
                .buttonStyle(.chip)

                if let suggestion = model.suggestion, suggestion != model.visibility, suggestion != .space || model.space != nil {
                    Button {
                        withAnimation(.memosSpring) { model.applySuggestion() }
                    } label: {
                        Label(suggestionTitle(suggestion), icon: suggestion.icon)
                    }
                    .buttonStyle(.prominentChip)
                    .accessibilityLabel(suggestionLabel(suggestion))
                    // Grows out of the chips beside it, never from nothing.
                    .transition(.scale(scale: 0.9, anchor: .leading).combined(with: .opacity))
                }
            }
        }
        .scrollClipDisabled()
        // The row sits right under the navigation bar, which would otherwise treat it as the
        // content scrolling beneath it and draw a band of blur behind the title.
        .scrollEdgeEffectHidden(true, for: .top)
    }

    private func label(for visibility: MemoVisibility) -> String {
        if visibility == .space, let title = session.space(named: model.space)?.title {
            return String(localized: "\(title) members", comment: "The Space visibility chip in the composer: only members of the named Space can read the memo.")
        }
        return visibility.label
    }

    /// What the suggestion chip shows. Sharing with the Space is just “Share”: the Space chip
    /// beside it already names the Space, and the full phrase overflows the sheet on a phone.
    /// VoiceOver reads ``suggestionLabel(_:)``.
    private func suggestionTitle(_ visibility: MemoVisibility) -> String {
        visibility == .space ? String(localized: "Share") : suggestionLabel(visibility)
    }

    private func suggestionLabel(_ visibility: MemoVisibility) -> String {
        switch visibility {
        case .space:
            if let title = session.space(named: model.space)?.title {
                String(localized: "Share with \(title)", comment: "A composer suggestion that makes the memo visible to the members of the named Space.")
            } else {
                String(localized: "Share with Space", comment: "A composer suggestion that makes the memo visible to the members of its Space, when the Space's name isn't known.")
            }
        case .protected: String(localized: "Share with everyone signed in")
        case .public: String(localized: "Make public")
        default: String(localized: "Make private")
        }
    }
}

/// Attachments and the place, in a row above the chips, each removable.
struct AttachmentStrip: View {
    @Bindable var model: ComposerModel
    @Environment(AccountSession.self) private var session

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Spacing.m) {
                if let location = model.location {
                    chip {
                        Label(location.placeholder, icon: .mapPin)
                            .font(.supporting)
                            .padding(.horizontal, Spacing.l)
                            .frame(height: 64)
                    } remove: {
                        withAnimation(.memosSpring) { model.location = nil }
                    }
                }
                ForEach(model.attachments, id: \.name) { attachment in
                    chip {
                        if attachment.isImage {
                            AttachmentImage(attachment: attachment)
                                .frame(width: 64, height: 64)
                        } else {
                            VStack(spacing: Spacing.xs) {
                                Image(icon: attachment.icon)
                                Text(attachment.filename)
                                    .font(.fine)
                                    .lineLimit(1)
                                    .truncationMode(.middle)
                            }
                            .foregroundStyle(.ink2)
                            .frame(width: 88, height: 64)
                        }
                    } remove: {
                        model.remove(attachment, store: session.store)
                    }
                }
                if model.isLocating || model.preparing > 0 {
                    ProgressView().frame(width: 64, height: 64)
                }
            }
            .padding(.top, Spacing.s)
        }
        .scrollClipDisabled()
    }

    private func chip<Content: View>(@ViewBuilder content: () -> Content, remove: @escaping () -> Void) -> some View {
        content()
            .foregroundStyle(.ink)
            .background(.well)
            .clipShape(.rect(cornerRadius: Radius.inner))
            .overlay(alignment: .topTrailing) {
                Button(action: remove) {
                    // A white x on a dark disc reads over any photo. Lucide symbols are one
                    // layer, so the disc is drawn rather than a palette colour.
                    Image(icon: .x)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(Spacing.xs)
                        .background(.black.opacity(0.6), in: .circle)
                }
                .offset(x: Spacing.s, y: -Spacing.s)
                .accessibilityLabel("Remove")
            }
    }
}

/// The memos the draft links to, each removable.
struct LinkedMemos: View {
    let model: ComposerModel
    @Environment(AccountSession.self) private var session

    var body: some View {
        VStack(alignment: .leading, spacing: Spacing.xs) {
            ForEach(model.references, id: \.self) { name in
                LinkedMemoRow(snippet: session.linkSnippet(name, from: model.editing), direction: .referencing) {
                    Button {
                        model.unlink(name)
                    } label: {
                        Image(icon: .circleXFill)
                            .foregroundStyle(.ink3)
                            .frame(minWidth: 28, minHeight: 28)
                            .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Remove Link")
                }
                .padding(.vertical, -Spacing.xs)
                .transition(.opacity)
            }
        }
    }
}

/// Shown at the top of the composer while a voice memo records or transcribes.
struct VoiceStatus: View {
    let recorder: VoiceRecorder
    var onStop: () -> Void

    var body: some View {
        HStack(spacing: Spacing.l) {
            switch recorder.phase {
            case .recording:
                Waveform(levels: recorder.levels)
                    .frame(maxWidth: .infinity, alignment: .leading)
                if let started = recorder.startedAt {
                    Text(started, style: .timer)
                        .font(.metadata.monospacedDigit())
                        .foregroundStyle(.ink2)
                }
                Button("Stop", icon: .squareFill, action: onStop)
                    .labelStyle(.iconOnly)
                    .buttonStyle(.glass)
            case .transcribing:
                ProgressView()
                Text("Transcribing…")
                    .font(.metadata)
                    .foregroundStyle(.ink2)
                Spacer()
            case .failed(let message):
                Label(message, icon: .micOff)
                    .font(.metadata)
                    .foregroundStyle(.danger)
            default:
                EmptyView()
            }
        }
        .frame(minHeight: 36)
    }
}
