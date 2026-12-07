import MemosCore
import SwiftUI

/// Home. One clean row at the top (the “…” menu for Inbox and Settings, and the title with its
/// Space menu) and compact floating glass clusters at the bottom (Library, Filter and Search on
/// the leading side; Dictate and Compose on the trailing side). Memos flow crisp all the way to
/// the bottom edge, and scrolling down minimizes the bar to Compose alone.
struct TimelineScreen: View {
    /// False when an enclosing split view presents the composer, Inbox and Settings itself.
    var presentsSheets = true
    /// The split view's namespace, so cards and buttons here are sources for the sheets it
    /// presents.
    var sharedZoom: Namespace.ID?

    @Environment(AccountSession.self) private var session
    @Namespace private var ownZoom
    @State private var search = SearchModel()

    /// Sheets (the composer, Inbox and Settings) grow out of the control or card that opened them.
    private var zoom: Namespace.ID { sharedZoom ?? ownZoom }

    var body: some View {
        @Bindable var session = session
        NavigationStack(path: $session.path) {
            TimelineRoot(search: search, zoom: zoom)
                .navigationDestination(for: Route.self) { route in
                    RouteDestination(route: route, zoom: zoom)
                }
        }
        .sheet(item: presentsSheets ? $session.composer : .constant(nil)) { request in
            ComposerView(request: request)
                .zoomTransition(from: request.source, in: zoom)
        }
        .sheet(isPresented: presentsSheets ? $session.isInboxPresented : .constant(false)) {
            InboxView()
                .zoomTransition(from: session.accountSheetSource, in: zoom)
        }
        .sheet(isPresented: presentsSheets ? $session.isSettingsPresented : .constant(false)) {
            SettingsView()
                .zoomTransition(from: session.accountSheetSource, in: zoom)
        }
        .sheet(isPresented: presentsSheets ? $session.isQuickVoiceMemoPresented : .constant(false)) {
            QuickVoiceMemoSheet()
        }
        .environment(\.openURL, OpenURLAction { url in
            handle(url)
        })
    }

    private func handle(_ url: URL) -> OpenURLAction.Result {
        guard url.scheme == "memos" else { return .systemAction }
        if url.host() == "tag" {
            let tag = url.path().dropFirst().removingPercentEncoding ?? String(url.path().dropFirst())
            session.path.append(.filtered(title: "#\(tag)", tokens: [.tag(tag)]))
        } else {
            session.open(url)
        }
        return .handled
    }
}

/// The timeline itself, with the toolbars and search attached.
private struct TimelineRoot: View {
    @Bindable var search: SearchModel
    let zoom: Namespace.ID

    @Environment(AccountSession.self) private var session
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var feed = OthersFeed()
    @State private var scrollBar = BottomBarScrollTracker()
    @State private var isSearching = false
    /// Drives `.searchable`'s presentation separately from ``isSearching`` so the search modifier
    /// is only attached while searching (keeping `UINavigationController`'s bottom toolbar unused
    /// on the timeline) and still transitions `false -> true` once mounted to focus the field.
    @State private var isSearchBarPresented = false
    @State private var newSpace: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var query: MemoQuery {
        let filter = session.quickFilter.flatMap { try? MemoFilter($0.filterClause) }
        return MemoQuery(scope: session.effectiveScope, space: session.selectedSpace, filter: filter)
    }

    private var memos: [Memo] {
        let all = session.memos(query)
        return session.effectiveScope == .everyone ? feed.visible(all, online: session.isOnline) : all
    }

    var body: some View {
        Group {
            if isSearching {
                SearchContent(search: search)
                    .searchable(text: $search.text, tokens: $search.tokens, isPresented: $isSearchBarPresented, prompt: "Memos, #tags, filters") { token in
                        // A tag's “#” already says what it is.
                        if case .tag = token {
                            Text(token.label)
                        } else {
                            Label(token.label, icon: token.icon)
                        }
                    }
                    .textInputAutocapitalization(.never)
                    .searchScopes($search.scope, activation: .onSearchPresentation) {
                        if session.showsScopeToggle {
                            Text("Mine").tag(MemoQuery.Scope.mine)
                            Text("Everyone").tag(MemoQuery.Scope.everyone)
                        }
                    }
                    .toolbar {
                        DefaultToolbarItem(kind: .search, placement: .bottomBar)
                    }
                    .task {
                        // Flip after mount so SwiftUI's search controller sees the edge and
                        // raises the keyboard.
                        guard !isSearchBarPresented else { return }
                        await Task.yield()
                        if isSearching { isSearchBarPresented = true }
                    }
            } else {
                timeline
                    .overlay(alignment: .bottom) {
                        CaptureBar(
                            zoom: zoom,
                            showsLibrary: sizeClass != .regular,
                            showsFilter: true,
                            isMinimized: scrollBar.isMinimized,
                            onSearch: { isSearching = true },
                            onLibrary: { session.path.append(.library) }
                        )
                    }
            }
        }
        .background(.paper)
        .navigationTitle("Memos")
        .navigationSubtitle(subtitle)
        // The Space menu grows out of the title. `.inlineLarge` drops the title menu, so the
        // title is inline.
        .toolbarTitleDisplayMode(.inline)
        // The on-device library has no Spaces, and nobody else's memos, to choose from.
        .toolbarTitleMenu(if: !session.isOnDevice) { TitleMenu(newSpace: $newSpace) }
        .toolbar { toolbar }
        .onChange(of: isSearching) { _, searching in
            if searching {
                search.begin(in: session)
            } else {
                isSearchBarPresented = false
                search.end()
                scrollBar.expand()
            }
        }
        .onChange(of: isSearchBarPresented) { wasPresented, presented in
            if wasPresented && !presented { isSearching = false }
        }
        .onChange(of: session.pendingSearch, initial: true) { _, pending in
            guard let pending else { return }
            search.text = pending.text
            search.tokens = pending.tokens
            isSearching = true
            session.pendingSearch = nil
        }
        .alert("New Space", isPresented: Binding(get: { newSpace != nil }, set: { if !$0 { newSpace = nil } })) {
            TextField("Title", text: Binding(get: { newSpace ?? "" }, set: { newSpace = $0 }))
            Button("Create") { createSpace() }
            Button("Cancel", role: .cancel) { newSpace = nil }
        }
    }

    private var subtitle: String {
        if session.isOnDevice {
            // Says where the memos are, in place of a Space that can't exist here.
            return ([String(localized: "On This iPhone")] + [session.quickFilter?.label].compactMap(\.self)).joined(separator: " · ")
        }
        var parts = [session.selectedSpaceTitle]
        if session.showsScopeToggle && session.scope == .everyone { parts.append(String(localized: "Everyone")) }
        if let filter = session.quickFilter { parts.append(filter.label) }
        if !session.isOnline { parts.append(String(localized: "Offline")) }
        return parts.joined(separator: " · ")
    }

    // MARK: Timeline

    private var timeline: some View {
        let memos = self.memos
        return List {
            if session.effectiveScope == .everyone, !session.isOnline, let fetched = session.store.state.othersFetchedAt {
                Text("Updated \(fetched.formatted(.relative(presentation: .named)))")
                    .font(.metadata)
                    .foregroundStyle(.ink2)
                    .frame(maxWidth: .infinity)
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
            }

            ForEach(memos, id: \.name) { memo in
                TimelineRow(memo: memo, zoom: zoom, showsSpace: session.selectedSpace == nil, namesEveryAuthor: session.effectiveScope == .everyone)
                    .id(memo.name)
                    // A memo you just saved settles in from the top of its slot.
                    .transition(reduceMotion ? AnyTransition.opacity : AnyTransition.opacity.combined(with: .scale(scale: 0.98, anchor: .top)))
            }

            if session.effectiveScope == .everyone, feed.hasMore, session.isOnline {
                ProgressView()
                    .frame(maxWidth: .infinity)
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                    .task(id: memos.count) { await feed.loadMore(using: session.engine, me: session.user) }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        // Clears the floating bottom bar so the last memo can scroll completely above it while
        // keeping the full screen crisp down to the bottom edge.
        .contentMargins(.bottom, FloatingBar.height + Spacing.xl, for: .scrollContent)
        .trackBottomBarScroll(scrollBar)
        .animation(.memosSpring, value: memos.map(\.name))
        // VoiceOver: a rotor that jumps between the tags on the timeline.
        .accessibilityRotor("Tags") {
            ForEach(memos.filter { !$0.tags.isEmpty }, id: \.name) { memo in
                ForEach(memo.tags, id: \.self) { tag in
                    AccessibilityRotorEntry(Text(verbatim: "#\(tag)"), id: memo.name)
                }
            }
        }
        .overlay {
            if memos.isEmpty && session.store.isLoaded && !(session.effectiveScope == .everyone && feed.isLoading) {
                emptyState
            }
        }
        .refreshable(if: session.engine != nil) {
            await session.engine?.sync(fullCompare: true)
            if session.effectiveScope == .everyone {
                feed.reload()
                await feed.loadMore(using: session.engine, me: session.user)
            }
        }
        .onAppear(perform: resetFeed)
        .onChange(of: session.selectedSpace) { resetFeed() }
        .onChange(of: session.quickFilter) { resetFeed() }
        .onChange(of: session.scope) { resetFeed() }
    }

    private func resetFeed() {
        scrollBar.expand()
        feed.reset(to: .init(space: session.selectedSpace, filter: session.quickFilter?.filterClause))
    }

    @ViewBuilder
    private var emptyState: some View {
        if let quickFilter = session.quickFilter {
            ContentUnavailableView {
                Label("Nothing here", icon: .funnel)
            } description: {
                Text("No memos match \(quickFilter.label) in \(session.selectedSpaceTitle).", comment: "The filter's name, then a Space's name or All Spaces.")
            } actions: {
                Button("Clear Filter") { session.quickFilter = nil }
            }
        } else {
            ContentUnavailableView {
                Label("No memos yet", icon: .squarePen)
            } description: {
                session.selectedSpace == nil ? Text("Capture a thought and it lands here.") : Text("Nothing in \(session.selectedSpaceTitle) yet.")
            } actions: {
                Button("Capture a Thought") { session.capture(from: SheetSource.emptyTimeline) }
                    .buttonStyle(.glass)
                    .matchedTransitionSource(id: SheetSource.emptyTimeline, in: zoom)
            }
        }
    }

    // MARK: Toolbars

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .topBarLeading) {
            AccountMenu()
        }
        // Inbox and Settings grow out of the button, and shrink back into it.
        .matchedTransitionSource(id: SheetSource.accountMenu, in: zoom)
    }

    private func createSpace() {
        guard let title = newSpace?.trimmingCharacters(in: .whitespaces), !title.isEmpty else { return }
        newSpace = nil
        Task {
            var request = Memos_Api_CreateSpaceRequest()
            request.space.title = title
            guard let client = session.client else { return }
            if let space = try? await client.call(client.spaces.createSpace(request:headers:), request) {
                session.store.profile.spaces.append(space)
                session.selectedSpace = space.name
            }
        }
    }
}

/// The Space menu that grows out of the title: Mine / Everyone at the top, then Spaces with
/// how many of your memos each holds.
private struct TitleMenu: View {
    @Binding var newSpace: String?
    @Environment(AccountSession.self) private var session

    var body: some View {
        @Bindable var session = session
        let counts = session.store.ownCounts()
        if session.showsScopeToggle {
            Picker("Show", selection: $session.scope) {
                Label("Mine", icon: .user).tag(MemoQuery.Scope.mine)
                Label("Everyone", icon: .users).tag(MemoQuery.Scope.everyone)
            }
            .pickerStyle(.palette)
        }
        Section {
            spaceButton(nil, title: String(localized: "All Spaces"), monogram: "∗", count: counts[nil] ?? 0)
            ForEach(session.store.profile.spaces, id: \.name) { space in
                spaceButton(space.name, title: space.title, monogram: space.monogram, count: counts[space.name] ?? 0)
            }
        }
        Button("New Space…", icon: .plus) { newSpace = "" }
            .disabled(!session.isOnline)
    }

    private func spaceButton(_ name: String?, title: String, monogram: String, count: Int) -> some View {
        Button {
            session.selectedSpace = name
        } label: {
            // A menu shows a second Text in the label as the subtitle.
            Label(title, icon: session.selectedSpace == name ? .check : (name == nil ? .layers : .squareStack))
            Text("\(count) memos")
        }
    }
}

/// The “…” menu in the title row, opening Inbox and Settings. Inbox is rarely urgent, so unread
/// notifications show as a dot rather than a count.
private struct AccountMenu: View {
    @Environment(AccountSession.self) private var session
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let unread = session.store.profile.unreadNotifications
        Menu {
            // Notifications come from the server; the on-device library has none.
            if !session.isOnDevice {
                Button {
                    session.accountSheetSource = SheetSource.accountMenu
                    session.isInboxPresented = true
                } label: {
                    Label("Inbox", icon: .bell)
                    // A menu shows a second Text in the label as the subtitle.
                    if unread > 0 { Text("\(unread) unread") }
                }
            }
            Button("Settings", icon: .settings) {
                session.accountSheetSource = SheetSource.accountMenu
                session.isSettingsPresented = true
            }
        } label: {
            // The bar's symbols are Ink: Memos Blue is for tags, links and what's selected.
            Image(icon: .ellipsis)
                .foregroundStyle(.ink)
                .overlay(alignment: .topTrailing) {
                    if unread > 0 {
                        UnreadDot(ringed: true)
                            .offset(x: 5, y: -11)
                            // Pops in when a sync brings something new, rather than appearing, and
                            // fades once read: bounce only on arrival.
                            .transition(.asymmetric(
                                insertion: reduceMotion
                                    ? AnyTransition.opacity.animation(.memosFade)
                                    : AnyTransition.scale(scale: 0.5).combined(with: .opacity).animation(.reactionPop),
                                removal: AnyTransition.opacity.animation(.memosFade)
                            ))
                    }
                }
                .animation(reduceMotion ? .memosFade : .reactionPop, value: unread > 0)
        }
        .accessibilityLabel("Account")
        .accessibilityValue(unread > 0 ? Text("\(unread) unread") : Text(verbatim: ""))
    }
}
