import MemosCore
import SwiftUI

/// Memos, or a Space: the composer at the top, always one keystroke away (⌘N), and the cards
/// below in a column as wide as reads well. The keyboard drives it: ↑ and ↓ move between
/// memos, Return edits in place, Space opens the reader, and the Memo menu acts on the
/// selection.
struct MacTimeline: View {
    @Bindable var nav: MacNavigation

    @Environment(AccountSession.self) private var session
    @Environment(\.openWindow) private var openWindow
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var feed = OthersFeed()
    @FocusState private var isListFocused: Bool

    private var query: MemoQuery {
        let filter = session.quickFilter.flatMap { try? MemoFilter($0.filterClause) }
        return MemoQuery(scope: session.effectiveScope, space: session.selectedSpace, filter: filter)
    }

    private var memos: [Memo] {
        let all = session.memos(query)
        return session.effectiveScope == .everyone ? feed.visible(all, online: session.isOnline) : all
    }

    var body: some View {
        let memos = self.memos
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: Metrics.cardGap) {
                    MacComposer(kind: .timeline, nav: nav)
                        .padding(.bottom, Spacing.s)
                        .id(Self.composerID)

                    if session.effectiveScope == .everyone, !session.isOnline, let fetched = session.store.state.othersFetchedAt {
                        Text("Updated \(fetched.formatted(.relative(presentation: .named)))")
                            .font(.metadata)
                            .foregroundStyle(.ink2)
                            .frame(maxWidth: .infinity)
                    }

                    ForEach(memos, id: \.name) { memo in
                        row(memo)
                            .id(memo.name)
                            .transition(reduceMotion ? AnyTransition.opacity : AnyTransition.opacity.combined(with: .scale(scale: 0.98, anchor: .top)))
                    }

                    if session.effectiveScope == .everyone, feed.hasMore, session.isOnline {
                        ProgressView()
                            .controlSize(.small)
                            .frame(maxWidth: .infinity)
                            .task(id: memos.count) { await feed.loadMore(using: session.engine, me: session.user) }
                    }
                }
                .padding(.horizontal, Spacing.xxl)
                .padding(.vertical, Spacing.xl)
                .frame(maxWidth: Self.columnWidth)
                .frame(maxWidth: .infinity)
            }
            .scrollContentBackground(.hidden)
            .background(.paper)
            .animation(.memosSpring, value: memos.map(\.name))
            .focusable()
            .focusEffectDisabled()
            .focused($isListFocused)
            .onMoveCommand { direction in
                // Only while the list itself has the keyboard, not a control inside a card.
                guard isListFocused, nav.inlineEditing == nil else { return }
                switch direction {
                case .up: nav.moveSelection(by: -1)
                case .down: nav.moveSelection(by: 1)
                default: return
                }
                if let selected = nav.selectedMemo {
                    withAnimation(.memosSpring) { proxy.scrollTo(selected) }
                }
            }
            .onKeyPress(.return) {
                guard isListFocused, nav.inlineEditing == nil, let selected = nav.selectedMemo, isMine(selected) else { return .ignored }
                nav.edit(selected)
                return .handled
            }
            .onKeyPress(.space) {
                guard isListFocused, nav.selectedMemo != nil else { return .ignored }
                nav.isReaderOpen.toggle()
                return .handled
            }
            .onKeyPress(.escape) {
                guard isListFocused else { return .ignored }
                if nav.isReaderOpen {
                    nav.isReaderOpen = false
                } else if nav.selectedMemo != nil {
                    nav.select(nil)
                } else {
                    return .ignored
                }
                return .handled
            }
            .onChange(of: nav.composerFocusRequest) {
                withAnimation(.memosSpring) { proxy.scrollTo(Self.composerID, anchor: .top) }
            }
            .onChange(of: nav.selectedMemo) { _, selected in
                // Selected from the reader, a link or the menu: bring it into view.
                guard let selected, !isListFocused else { return }
                withAnimation(.memosSpring) { proxy.scrollTo(selected) }
            }
        }
        .overlay {
            if memos.isEmpty && session.store.isLoaded && !(session.effectiveScope == .everyone && feed.isLoading) {
                emptyState
                    .padding(.top, 160)
                    .allowsHitTesting(session.quickFilter != nil)
            }
        }
        .onAppear(perform: resetFeed)
        .onChange(of: memos.map(\.name), initial: true) { _, names in nav.timelineOrder = names }
        .onChange(of: session.selectedSpace) { resetFeed() }
        .onChange(of: session.quickFilter) { resetFeed() }
        .onChange(of: session.scope) { resetFeed() }
        .onDisappear { nav.timelineOrder = [] }
    }

    /// Wide enough for a photo grid and a code block; narrow enough to read without turning your
    /// head. Wider than iOS's readable width because the Mac's type is smaller.
    static let columnWidth: CGFloat = 760
    private static let composerID = "timeline.composer"

    private func isMine(_ name: String) -> Bool {
        session.store.memo(named: name)?.creator == session.user
    }

    @ViewBuilder
    private func row(_ memo: Memo) -> some View {
        if nav.inlineEditing == memo.name {
            MacComposer(kind: .edit(memo.name), nav: nav) {
                nav.inlineEditing = nil
                isListFocused = true
            }
        } else {
            MacMemoRow(
                memo: memo,
                isSelected: nav.selectedMemo == memo.name,
                showsSpace: session.selectedSpace == nil,
                namesEveryAuthor: session.effectiveScope == .everyone
            )
            .onTapGesture {
                nav.select(memo.name)
                isListFocused = true
            }
            .simultaneousGesture(TapGesture(count: 2).onEnded {
                nav.open(memo.name)
            })
            .contextMenu {
                MacMemoActions(memo: memo)
            }
        }
    }

    private func resetFeed() {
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
            }
        }
    }
}

/// A memo's card on the Mac timeline, ringed in Memos Blue while it's selected.
struct MacMemoRow: View {
    let memo: Memo
    var isSelected = false
    var showsSpace = true
    var namesEveryAuthor = false

    @Environment(AccountSession.self) private var session

    var body: some View {
        let isMine = memo.creator == session.user
        MemoCard(memo: memo, showsSpace: showsSpace, showsAuthor: namesEveryAuthor || !isMine)
            .overlay {
                RoundedRectangle(cornerRadius: Radius.card)
                    .strokeBorder(Color.memosBlue, lineWidth: 2)
                    .opacity(isSelected ? 1 : 0)
            }
            .contentShape(.rect(cornerRadius: Radius.card))
            .accessibilityAddTraits(isSelected ? .isSelected : [])
    }
}

/// A memo's context menu on the Mac: the iOS actions, the reader, a window of its own and,
/// for your own memos, Delete.
struct MacMemoActions: View {
    let memo: Memo

    @Environment(AccountSession.self) private var session
    @Environment(MacNavigation.self) private var nav
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        let isMine = memo.creator == session.user
        Button("Open", icon: .panelRight) { nav.open(memo.name) }
        Button("Open in New Window", icon: .appWindow) { openWindow(id: MacWindow.memo, value: memo.name) }
        Divider()
        if isMine {
            Button("Edit", icon: .pencil) { nav.edit(memo.name) }
            Button(memo.pinned ? "Unpin" : "Pin" as LocalizedStringKey, icon: memo.pinned ? .pinOff : .pin) {
                withAnimation(.memosSpring) { session.store.setPinned(memo.name, !memo.pinned) }
            }
            Button(memo.isArchived ? "Restore" : "Archive" as LocalizedStringKey, icon: memo.isArchived ? .archiveRestore : .archive) {
                withAnimation(.memosSpring) { session.store.setArchived(memo.name, !memo.isArchived) }
            }
            if !session.isOnDevice, !session.store.profile.spaces.isEmpty {
                Menu("Move to", icon: .squareStack) {
                    Button("No Space") { session.store.setAudience(memo.name, visibility: memo.visibility, space: nil) }
                    ForEach(session.store.profile.spaces, id: \.name) { space in
                        Button(space.title) {
                            session.store.setAudience(memo.name, visibility: VisibilityRules.afterAddingSpace(memo.visibility), space: space.name)
                        }
                    }
                }
            }
        }
        Divider()
        if let link = session.webURL(for: memo) {
            Button("Copy Link", icon: .link) { Pasteboard.copy(link) }
        }
        Button("Copy Text", icon: .copy) { Pasteboard.copy(memo.content) }
        if isMine {
            Divider()
            Button("Delete…", icon: .trash, role: .destructive) { MemoDeletion.confirm(memo, in: session) }
        }
    }
}
