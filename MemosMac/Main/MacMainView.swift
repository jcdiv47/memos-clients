import MemosCore
import SwiftUI

/// The main window: the sidebar, the timeline or a Library page filling the rest, and the memo
/// reader as an inspector that opens beside it only when asked, so the timeline keeps the width
/// the rest of the time.
///
/// The shared screens navigate as they do on iOS, by pushing onto ``AccountSession/path`` and
/// setting the session's presentation flags. This view routes each of those to its Mac place:
/// a memo to the reader, a Library page to the sidebar, the composer to the timeline's.
struct MacMainView: View {
    @Environment(AccountSession.self) private var session
    @Environment(\.openWindow) private var openWindow
    @Environment(\.openSettings) private var openSettings
    @State private var nav = MacNavigation()
    @State private var search = SearchModel()
    @State private var isSearchPresented = false
    @FocusState private var isSearchFocused: Bool
    @State private var columns = NavigationSplitViewVisibility.all
    @Namespace private var zoom

    var body: some View {
        @Bindable var session = session
        @Bindable var nav = nav
        NavigationSplitView(columnVisibility: $columns) {
            MacSidebar(nav: nav)
                .navigationSplitViewColumnWidth(min: 190, ideal: 230, max: 320)
        } detail: {
            NavigationStack(path: $session.path) {
                main
                    .navigationDestination(for: Route.self) { route in
                        RouteDestination(route: route, zoom: zoom)
                    }
            }
            .inspector(isPresented: $nav.isReaderOpen) {
                reader
                    .inspectorColumnWidth(min: 340, ideal: 480, max: 1100)
            }
        }
        .searchable(
            text: $search.text,
            tokens: $search.tokens,
            isPresented: $isSearchPresented,
            placement: .toolbar,
            prompt: Text("Search memos, #tags")
        ) { token in
            if case .tag = token {
                Text(token.label)
            } else {
                Label(token.label, icon: token.icon)
            }
        }
        .searchFocused($isSearchFocused)
        .toolbar { MainToolbar(nav: nav) }
        .navigationTitle(MainToolbar.title(for: nav.section, in: session))
        .navigationSubtitle(MainToolbar.subtitle(for: nav.section, in: session))
        .focusedSceneValue(\.navigation, nav)
        .focusedSceneValue(\.session, session)
        .environment(nav)
        .environment(\.openURL, OpenURLAction(handler: handle))
        .onAppear {
            restoreSection()
            PendingLinks.drain(into: session)
        }
        .onChange(of: nav.section) { _, section in show(section) }
        .onChange(of: session.selectedSpace) { _, space in
            // A link or intent switched Space; the sidebar follows.
            if nav.section.isTimeline { nav.section = space.map { .space($0) } ?? .memos }
        }
        .onChange(of: session.path) { _, path in route(path) }
        .onChange(of: session.composer?.id) { _, _ in takeComposerRequest() }
        .onChange(of: session.isInboxPresented) { _, presented in
            guard presented else { return }
            session.isInboxPresented = false
            nav.section = .inbox
        }
        .onChange(of: session.isSettingsPresented) { _, presented in
            guard presented else { return }
            session.isSettingsPresented = false
            openSettings()
        }
        .onChange(of: session.isQuickVoiceMemoPresented) { _, presented in
            guard presented else { return }
            session.isQuickVoiceMemoPresented = false
            session.capture(record: true)
        }
        .onChange(of: session.pendingSearch, initial: true) { _, pending in
            guard let pending else { return }
            search.text = pending.text
            search.tokens = pending.tokens
            isSearchPresented = true
            session.pendingSearch = nil
        }
        .onChange(of: isSearchPresented) { _, searching in
            if searching {
                search.begin(in: session)
            } else {
                search.end()
            }
        }
        .onChange(of: nav.searchFocusRequest) {
            isSearchPresented = true
            isSearchFocused = true
        }
    }

    // MARK: Columns

    @ViewBuilder
    private var main: some View {
        Group {
            if isSearchPresented {
                SearchContent(search: search)
                    .frame(maxWidth: MacTimeline.columnWidth)
                    .frame(maxWidth: .infinity)
            } else {
                switch nav.section {
                case .memos, .space:
                    MacTimeline(nav: nav)
                case .inbox:
                    InboxView()
                case let section:
                    if let route = section.route {
                        RouteDestination(route: route, zoom: zoom)
                    }
                }
            }
        }
        .background(.paper)
    }

    @ViewBuilder
    private var reader: some View {
        @Bindable var nav = nav
        if let name = nav.selectedMemo {
            MacReader(name: name, isEditing: $nav.isReaderEditing, zoom: zoom)
                .id(name)
        } else {
            ContentUnavailableView("No memo selected", icon: .notepadText, description: Text("Select a memo to read it here."))
                .background(.paper)
        }
    }

    // MARK: Routing the shared screens

    private func restoreSection() {
        nav.section = session.selectedSpace.map { .space($0) } ?? .memos
    }

    private func show(_ section: MacNavigation.Section) {
        session.path = []
        isSearchPresented = false
        nav.inlineEditing = nil
        switch section {
        case .memos: session.selectedSpace = nil
        case .space(let name): session.selectedSpace = name
        default: break
        }
    }

    /// A memo pushed by a shared screen opens in the reader rather than over the page; the
    /// Library hub becomes its first page in the sidebar. Other pages, like a tag's memos, push
    /// as they do on iOS.
    private func route(_ path: [Route]) {
        guard let last = path.last else { return }
        switch last {
        case .memo(let name):
            session.path.removeLast()
            nav.open(name)
        case .library:
            session.path.removeLast()
            nav.section = .activity
        default:
            break
        }
    }

    /// The composer opened by a link, an intent or a shared screen's Edit: a new memo goes to the
    /// timeline's composer, an edit to wherever the memo is.
    private func takeComposerRequest() {
        guard let request = session.composer else { return }
        session.composer = nil
        switch request.mode {
        case .new(_, let text, let record, _, _):
            nav.focusComposer(text: text, record: record)
        case .edit(let name):
            nav.edit(name)
        }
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

/// The window's toolbar: what's showing, then the actions you reach for most — a new memo, the
/// filter, sync and the reader.
private struct MainToolbar: ToolbarContent {
    let nav: MacNavigation
    @Environment(AccountSession.self) private var session

    var body: some ToolbarContent {
        ToolbarItemGroup(placement: .primaryAction) {
            Button("New Memo", icon: .squarePen) { nav.focusComposer() }
                .help("New Memo (⌘N)")
            if nav.section.isTimeline {
                FilterMenu()
                    .help("Filter")
                if session.showsScopeToggle {
                    ScopePicker()
                }
            }
            if session.engine != nil {
                SyncButton()
            }
            Button {
                nav.isReaderOpen.toggle()
            } label: {
                Label("Reader", icon: .panelRight)
            }
            .help(nav.isReaderOpen ? "Hide Reader (⌥⌘0)" : "Show Reader (⌥⌘0)")
        }
    }

    static func title(for section: MacNavigation.Section, in session: AccountSession) -> String {
        switch section {
        case .memos: String(localized: "Memos")
        case .space: session.selectedSpaceTitle
        case .inbox: String(localized: "Inbox")
        case .activity: String(localized: "Activity")
        case .attachments: String(localized: "Attachments")
        case .map: String(localized: "Map")
        case .tags: String(localized: "Tags")
        case .archived: String(localized: "Archived")
        case .view(let name): session.store.profile.views.first { $0.name == name }?.displayTitle ?? String(localized: "Saved view")
        }
    }

    static func subtitle(for section: MacNavigation.Section, in session: AccountSession) -> String {
        var parts: [String] = []
        if session.isOnDevice {
            parts.append(String(localized: "On This iPhone"))
        } else if !session.isOnline {
            parts.append(String(localized: "Offline"))
        }
        if section.isTimeline {
            if session.showsScopeToggle && session.scope == .everyone { parts.append(String(localized: "Everyone")) }
            if let filter = session.quickFilter { parts.append(filter.label) }
        }
        return parts.joined(separator: " · ")
    }
}

/// Mine or Everyone, when someone else's memos are readable to you.
private struct ScopePicker: View {
    @Environment(AccountSession.self) private var session

    var body: some View {
        @Bindable var session = session
        Picker("Show", selection: $session.scope) {
            Label("Mine", icon: .user).tag(MemoQuery.Scope.mine)
            Label("Everyone", icon: .users).tag(MemoQuery.Scope.everyone)
        }
        .pickerStyle(.segmented)
        .labelStyle(.iconOnly)
        .help("Mine or everyone’s memos")
    }
}

/// Syncs now; spins while a sync is running, and says when the server can't be reached.
struct SyncButton: View {
    @Environment(AccountSession.self) private var session

    var body: some View {
        let syncing = session.engine?.isSyncing == true
        Button {
            Task { await session.engine?.sync(fullCompare: true) }
        } label: {
            Label("Sync", icon: session.isOnline ? .refreshCw : .cloudUpload)
                .symbolEffect(.rotate, isActive: syncing)
        }
        .disabled(syncing)
        .help(session.isOnline ? "Sync Now (⌘R)" : "Offline: changes are saved here and upload when you’re back")
    }
}
