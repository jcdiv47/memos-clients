import MemosCore
import SwiftUI

/// One window's navigation: which sidebar section is showing, which memo is selected, and
/// whether the reader pane is open beside the timeline. The window's menus act on it through
/// ``FocusedValues/navigation``.
@Observable
final class MacNavigation {
    /// What the sidebar lists. Memos and a Space are the timeline; the rest are Library pages.
    enum Section: Hashable {
        case memos
        case space(String)
        case inbox
        case activity
        case attachments
        case map
        case tags
        case archived
        case view(String)

        /// The page a Library section shows, through the same screens as iOS.
        var route: Route? {
            switch self {
            case .activity: .activity
            case .attachments: .attachments
            case .map: .map
            case .tags: .tags
            case .archived: .archived
            case .view(let name): .view(name)
            case .memos, .space, .inbox: nil
            }
        }

        var isTimeline: Bool {
            switch self {
            case .memos, .space: true
            default: false
            }
        }
    }

    var section: Section = .memos
    /// The memo the keyboard acts on: highlighted in the timeline, shown in the reader.
    var selectedMemo: String?
    /// The reader pane beside the timeline. Closed by default so the timeline has the width.
    var isReaderOpen = false
    /// The memo being edited in place on the timeline.
    var inlineEditing: String?
    /// Whether the reader shows its memo in the editor rather than read-only.
    var isReaderEditing = false
    /// Bumped to put the cursor in the timeline's composer, from ⌘N or a link.
    private(set) var composerFocusRequest = 0
    /// Text a link or intent asked the composer to start with.
    var pendingComposerText: String?
    /// Whether a link or intent asked the composer to start recording a voice memo.
    var pendingRecording = false
    /// Bumped to put the cursor in the search field, from ⌘F.
    private(set) var searchFocusRequest = 0
    /// The memos the timeline shows, in order, for moving the selection with the arrow keys.
    var timelineOrder: [String] = []

    /// Puts the cursor in the timeline's composer, switching to the timeline if a Library page
    /// is showing.
    func focusComposer(text: String? = nil, record: Bool = false) {
        if !section.isTimeline { section = .memos }
        if let text, !text.isEmpty { pendingComposerText = text }
        if record { pendingRecording = true }
        composerFocusRequest += 1
    }

    func focusSearch() {
        searchFocusRequest += 1
    }

    func select(_ name: String?) {
        guard selectedMemo != name else { return }
        selectedMemo = name
        // The reader follows the selection; an edit in progress there stays with its memo.
        isReaderEditing = false
    }

    /// Opens the memo in the reader pane.
    func open(_ name: String) {
        select(name)
        isReaderOpen = true
    }

    /// Edits in place on the timeline when the memo is on it, in the reader otherwise.
    func edit(_ name: String) {
        select(name)
        if section.isTimeline, timelineOrder.contains(name) {
            isReaderEditing = false
            inlineEditing = name
        } else {
            inlineEditing = nil
            isReaderOpen = true
            isReaderEditing = true
        }
    }

    /// Moves the selection up or down the timeline by one memo.
    func moveSelection(by offset: Int) {
        guard !timelineOrder.isEmpty else { return }
        guard let current = selectedMemo, let index = timelineOrder.firstIndex(of: current) else {
            select(offset > 0 ? timelineOrder.first : timelineOrder.last)
            return
        }
        let next = min(max(index + offset, 0), timelineOrder.count - 1)
        select(timelineOrder[next])
    }
}

extension FocusedValues {
    /// The key window's navigation, for the menu bar's commands.
    @Entry var navigation: MacNavigation?
    /// The key window's open library.
    @Entry var session: AccountSession?
    /// The composer whose editor has the cursor, for the Format menu.
    @Entry var composer: ComposerModel?
}
