import MemosCore
import SwiftUI

/// The floating glass bottom bar on the timeline and Library.
///
/// Compact semantic clusters sit in the thumb zone instead of a full-width bar: a leading browse
/// capsule (Library, Filter, Search) and a trailing capture capsule (Compose with a long-press
/// menu for quick task, photo, camera, scan and location capture, plus one-tap Dictate). The open
/// gap between them keeps memos visible down to the bottom edge, and scrolling down minimizes the
/// bar to the Compose button alone.
struct CaptureBar: View {
    var source = SheetSource.captureField
    let zoom: Namespace.ID
    var showsLibrary = false
    var showsFilter = false
    var isMinimized = false
    var onSearch: () -> Void
    var onLibrary: (() -> Void)? = nil

    @Environment(AccountSession.self) private var session
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Namespace private var glass

    private var voice: VoiceRecorder { session.voice }

    private var effectiveMinimized: Bool {
        isMinimized && !voice.isRecording && !dynamicTypeSize.isAccessibilitySize && !UIAccessibility.isVoiceOverRunning
    }

    private var voiceFailure: String? {
        if case .failed(let message) = voice.phase { message } else { nil }
    }

    var body: some View {
        VStack(spacing: Spacing.m) {
            if let voiceFailure {
                Toast(message: voiceFailure)
                    .transition(reduceMotion ? .opacity : .asymmetric(
                        insertion: .offset(y: Spacing.s).combined(with: .opacity),
                        removal: .opacity
                    ))
                    .task(id: voiceFailure) {
                        guard (try? await Task.sleep(for: .seconds(2.5))) != nil else { return }
                        withAnimation(.memosFade) { voice.reset() }
                    }
            }

            GlassEffectContainer(spacing: Spacing.m) {
                HStack(spacing: Spacing.m) {
                    if voice.isRecording {
                        recordingCapsule
                    } else {
                        if !effectiveMinimized {
                            browseCapsule
                                .transition(reduceMotion ? .opacity : .opacity.combined(with: .scale(scale: 0.85, anchor: .leading)))
                        }
                        Spacer(minLength: 0)
                        captureCapsule
                    }
                }
            }
        }
        .padding(.horizontal, Metrics.screenInset)
        .padding(.bottom, Spacing.xs)
        .readableWidth()
        .animation(.memosSpring, value: voice.isRecording)
        .animation(.memosSpring, value: effectiveMinimized)
        .animation(.memosFade, value: voiceFailure)
        .sensoryFeedback(trigger: voice.isRecording) { _, recording in
            recording ? .start : .stop
        }
        .sensoryFeedback(.warning, trigger: voiceFailure) { _, new in new != nil }
    }

    // MARK: Browse & Find

    @ViewBuilder
    private var browseCapsule: some View {
        if showsLibrary || showsFilter {
            HStack(spacing: 0) {
                if showsLibrary, let onLibrary {
                    Button(action: onLibrary) {
                        Image(icon: .library)
                    }
                    .accessibilityLabel("Library")
                }
                if showsFilter {
                    FilterMenu()
                }
                Button(action: onSearch) {
                    Image(icon: .search)
                }
                .accessibilityLabel("Search")
            }
            .buttonStyle(BottomBarButtonStyle())
            .menuStyle(.button)
            .padding(.horizontal, Spacing.s)
            .glassEffect(.regular.interactive(), in: .capsule)
            .glassEffectID("browse", in: glass)
        } else {
            Button(action: onSearch) {
                Image(icon: .search)
            }
            .buttonStyle(BottomBarButtonStyle(width: FloatingBar.height))
            .glassEffect(.regular.interactive(), in: .capsule)
            .glassEffectID("browse", in: glass)
            .accessibilityLabel("Search")
        }
    }

    // MARK: Capture

    private var captureCapsule: some View {
        HStack(spacing: 0) {
            Menu {
                Button("New Task", icon: .listChecks) {
                    session.capture(initialAction: .task, from: source)
                }
                Button("Photo Library", icon: .images) {
                    session.capture(initialAction: .photoLibrary, from: source)
                }
                if CameraPicker.isAvailable {
                    Button("Take Photo", icon: .camera) {
                        session.capture(initialAction: .camera, from: source)
                    }
                }
                if DocumentScanner.isSupported {
                    Button("Scan Document", icon: .scanText) {
                        session.capture(initialAction: .scanDocument, from: source)
                    }
                }
                Button("Current Location", icon: .locateFixed) {
                    session.capture(initialAction: .location, from: source)
                }
            } label: {
                composeIcon
            } primaryAction: {
                session.capture(from: source)
            }
            .buttonStyle(BottomBarButtonStyle(
                width: effectiveMinimized ? FloatingBar.height : FloatingBar.itemWidth,
                tint: .memosBlue
            ))
            .menuStyle(.button)
            .accessibilityLabel(session.drafts.hasNewMemoDraft ? Text("Continue draft") : Text("Capture a thought"))
            .accessibilityHint("Hold for more capture options")
            .accessibilityIdentifier("captureField")

            if !effectiveMinimized {
                Button {
                    Task { await voice.start() }
                } label: {
                    Image(icon: .mic)
                }
                .buttonStyle(BottomBarButtonStyle())
                .accessibilityLabel("Dictate")
                .accessibilityHint("Records a voice memo")
                .transition(.opacity.combined(with: .scale(scale: 0.8)))
            }
        }
        .padding(.horizontal, effectiveMinimized ? 0 : Spacing.s)
        .glassEffect(.regular.interactive(), in: .capsule)
        .glassEffectID("capture", in: glass)
        .matchedTransitionSource(id: source, in: zoom)
    }

    private var composeIcon: some View {
        Image(icon: session.drafts.hasNewMemoDraft ? .pencilLine : .squarePen)
            .contentTransition(.symbolEffect(.replace))
            .overlay(alignment: .topTrailing) {
                if session.drafts.hasNewMemoDraft {
                    Circle()
                        .fill(.memosBlue)
                        .frame(width: 6, height: 6)
                        .offset(x: 4, y: -3)
                        .transition(.opacity)
                        .accessibilityHidden(true)
                }
            }
            .animation(.memosFade, value: session.drafts.hasNewMemoDraft)
    }

    // MARK: Recording

    private var recordingCapsule: some View {
        HStack(spacing: Spacing.m) {
            Button {
                voice.cancel()
                voice.reset()
            } label: {
                Image(icon: .x)
                    .font(.barSymbol)
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                    .foregroundStyle(.ink)
                    .frame(width: Metrics.minTapTarget, height: FloatingBar.height)
                    .contentShape(.rect)
            }
            .buttonStyle(.glyphPress)
            .accessibilityLabel("Cancel recording")

            Waveform(levels: voice.levels)
                .frame(maxWidth: .infinity)

            if let started = voice.startedAt {
                Text(started, style: .timer)
                    .font(.metadata.monospacedDigit())
                    .foregroundStyle(.ink2)
                    .fixedSize()
            }

            Button {
                stopRecording()
            } label: {
                Image(icon: .squareFill)
                    .font(.barSymbol)
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                    .foregroundStyle(.memosBlue)
                    .frame(width: Metrics.minTapTarget, height: FloatingBar.height)
                    .contentShape(.rect)
            }
            .buttonStyle(.glyphPress)
            .accessibilityLabel("Stop and transcribe")
        }
        .padding(.horizontal, Spacing.xs)
        .frame(maxWidth: .infinity, minHeight: FloatingBar.height)
        .glassEffect(.regular.interactive(), in: .capsule)
        .glassEffectID("capture", in: glass)
        .matchedTransitionSource(id: source, in: zoom)
    }

    private func stopRecording() {
        // The composer opens right away; the transcript streams into it.
        session.composer = ComposerRequest(mode: .new(origin: .timeline(space: session.selectedSpace), text: "", record: false, voiceMemo: true), source: source)
        Task { _ = await session.voice.stop(client: session.client, online: session.isOnline) }
    }
}

/// A symbol button inside the floating bottom bar: matches the composer's bar button sizing and
/// press feel, and enlarges on long-press at accessibility text sizes.
private struct BottomBarButtonStyle: ButtonStyle {
    var width: CGFloat = FloatingBar.itemWidth
    var tint: Color = .ink

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.barSymbol)
            .foregroundStyle(tint)
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .accessibilityShowsLargeContentViewer()
            .frame(width: width, height: FloatingBar.height)
            .contentShape(.rect)
            .opacity(configuration.isPressed ? Press.opacity : 1)
            .animation(configuration.isPressed ? nil : .memosPress, value: configuration.isPressed)
    }
}

/// The filter button in the bottom bar: quick filters for the timeline, and saved views.
struct FilterMenu: View {
    @Environment(AccountSession.self) private var session

    var body: some View {
        Menu {
            Section {
                ForEach(SearchToken.commonFilters, id: \.self) { token in
                    Button {
                        withAnimation(.memosSpring) { session.quickFilter = session.quickFilter == token ? nil : token }
                    } label: {
                        Label(token.label, icon: session.quickFilter == token ? .check : token.icon)
                    }
                }
            }
            if !session.store.profile.views.isEmpty {
                Section("Saved views") {
                    ForEach(session.store.profile.views, id: \.name) { view in
                        Button {
                            session.path.append(.view(view.name))
                        } label: {
                            Text(verbatim: "\(view.emoji.map { "\($0) " } ?? "")\(view.displayTitle)")
                        }
                    }
                }
            }
            if session.quickFilter != nil {
                Button("Clear Filter", icon: .x, role: .destructive) { withAnimation(.memosSpring) { session.quickFilter = nil } }
            }
        } label: {
            // Ink at rest; Memos Blue once a filter is on, since that's a selection.
            Image(icon: session.quickFilter == nil ? .funnel : .funnelFill)
                .foregroundStyle(session.quickFilter == nil ? Color.ink : Color.memosBlue)
                .contentTransition(.symbolEffect(.replace))
        }
        .accessibilityLabel("Filter")
        .accessibilityValue(session.quickFilter.map { Text($0.label) } ?? Text(verbatim: ""))
    }
}

/// Tracks vertical scroll direction to minimize the bottom bar while reading down and restore it
/// on scroll-up or at the edges. Only `isMinimized` is observable so scrolling never invalidates
/// views on intermediate frames.
@Observable
final class BottomBarScrollTracker {
    struct Snapshot: Equatable {
        var offset: CGFloat
        var maxOffset: CGFloat
    }

    private(set) var isMinimized = false

    @ObservationIgnored private var anchorOffset: CGFloat = 0
    @ObservationIgnored private var lastOffset: CGFloat = 0
    @ObservationIgnored private var lastDirection = 0

    private static let minScrollableRange: CGFloat = 120
    private static let topRevealZone: CGFloat = 24
    private static let bottomRevealZone: CGFloat = 44
    private static let collapseDistance: CGFloat = 44
    private static let expandDistance: CGFloat = 20

    func expand() {
        if isMinimized { isMinimized = false }
        lastDirection = 0
        anchorOffset = lastOffset
    }

    func update(_ snapshot: Snapshot) {
        guard snapshot.maxOffset >= Self.minScrollableRange else {
            if isMinimized { isMinimized = false }
            anchorOffset = 0
            lastOffset = 0
            lastDirection = 0
            return
        }

        // Ignore rubber-banding past the top edge.
        if snapshot.offset < 0 {
            if isMinimized { isMinimized = false }
            anchorOffset = 0
            lastOffset = 0
            lastDirection = 0
            return
        }

        // Ignore rubber-banding past the bottom edge; reveal the bar at the end of the list.
        if snapshot.offset > snapshot.maxOffset {
            if isMinimized { isMinimized = false }
            anchorOffset = snapshot.maxOffset
            lastOffset = snapshot.maxOffset
            lastDirection = 0
            return
        }

        let y = snapshot.offset
        if y <= Self.topRevealZone || snapshot.maxOffset - y <= Self.bottomRevealZone {
            if isMinimized { isMinimized = false }
            anchorOffset = y
            lastOffset = y
            lastDirection = 0
            return
        }

        let delta = y - lastOffset
        guard abs(delta) > 0.5 else { return }
        let direction = delta > 0 ? 1 : -1
        if direction != lastDirection {
            anchorOffset = lastOffset
            lastDirection = direction
        }

        if direction > 0, !isMinimized, y - anchorOffset >= Self.collapseDistance {
            isMinimized = true
        } else if direction < 0, isMinimized, anchorOffset - y >= Self.expandDistance {
            isMinimized = false
        }
        lastOffset = y
    }
}

extension View {
    /// Connects a scrollable view's vertical offset to ``BottomBarScrollTracker``.
    func trackBottomBarScroll(_ tracker: BottomBarScrollTracker) -> some View {
        onScrollGeometryChange(for: BottomBarScrollTracker.Snapshot.self) { geometry in
            BottomBarScrollTracker.Snapshot(
                offset: geometry.contentOffset.y + geometry.contentInsets.top,
                maxOffset: max(0, geometry.contentSize.height + geometry.contentInsets.top + geometry.contentInsets.bottom - geometry.containerSize.height)
            )
        } action: { _, snapshot in
            tracker.update(snapshot)
        }
    }
}
