import AppKit
import MemosCore
import SwiftUI

/// The menu bar. Everything you do often has a key: new memo and search, the memo you've
/// selected, moving between Spaces, and Markdown formatting while you write.
struct MemosCommands: Commands {
    @FocusedValue(\.navigation) private var nav
    @FocusedValue(\.session) private var session
    @FocusedValue(\.composer) private var composer
    @Environment(\.openWindow) private var openWindow

    var body: some Commands {
        // Not TextEditingCommands or InspectorCommands: their ⌘F, ⌘E and inspector toggle
        // would shadow Find Memos, Edit and the reader's ⌥⌘0.
        SidebarCommands()
        ToolbarCommands()

        CommandGroup(replacing: .newItem) {
            Button("New Memo") { nav?.focusComposer() }
                .keyboardShortcut("n")
                .disabled(nav == nil)
            Button("Quick Capture") { QuickCapture.show(using: openWindow) }
                .keyboardShortcut("n", modifiers: [.control, .option, .command])
            Button("New Voice Memo") { nav?.focusComposer(record: true) }
                .keyboardShortcut("n", modifiers: [.option, .command])
                .disabled(nav == nil)
            Divider()
            Button("Memos Window") { openWindow(id: MacWindow.main) }
                .keyboardShortcut("1", modifiers: [.shift, .command])
        }

        CommandGroup(after: .textEditing) {
            Divider()
            Button("Find Memos") { nav?.focusSearch() }
                .keyboardShortcut("f")
                .disabled(nav == nil)
        }

        CommandMenu("Memo") {
            // While you're writing, the keys belong to the text.
            MemoMenu(nav: nav, session: session, isWriting: composer != nil)
        }

        CommandMenu("Format") {
            ForEach(Array(MarkdownFormat.menuSections.enumerated()), id: \.offset) { index, formats in
                if index > 0 { Divider() }
                ForEach(formats, id: \.self) { format in
                    Button(format.title) { composer?.format(format) }
                        .keyboardShortcut(format.shortcut)
                        .disabled(composer == nil || composer?.isComposing == true)
                }
            }
            Divider()
            Button("Tag") { composer?.insertTag() }
                .keyboardShortcut("t", modifiers: [.shift, .command])
                .disabled(composer == nil)
        }

        CommandGroup(before: .sidebar) {
            ViewMenu(nav: nav, session: session)
        }
    }
}

/// Acts on the selected memo.
private struct MemoMenu: View {
    let nav: MacNavigation?
    let session: AccountSession?
    var isWriting = false
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        let memo = isWriting ? nil : nav?.selectedMemo.flatMap { session?.store.memo(named: $0) }
        let isMine = memo != nil && memo?.creator == session?.user
        // Every action checks again when it runs: typing in the search field or a comment
        // publishes no composer, and the selected memo isn't what those keys are for.
        Button("Open") { nav?.isReaderOpen.toggle() }
            .keyboardShortcut("0", modifiers: [.option, .command])
            .disabled(nav == nil)
        Button("Open in New Window") {
            if let memo { openWindow(id: MacWindow.memo, value: memo.name) }
        }
        .keyboardShortcut("o", modifiers: [.option, .command])
        .disabled(memo == nil)
        Divider()
        Button("Edit") { if let memo, !TextInput.isActive { nav?.edit(memo.name) } }
            .keyboardShortcut("e")
            .disabled(!isMine)
        Button(memo?.pinned == true ? "Unpin" : "Pin") {
            guard let memo, !TextInput.isActive else { return }
            withAnimation(.memosSpring) { session?.store.setPinned(memo.name, !memo.pinned) }
        }
        .keyboardShortcut("p", modifiers: [.shift, .command])
        .disabled(!isMine)
        Button(memo?.isArchived == true ? "Restore" : "Archive") {
            guard let memo, !TextInput.isActive else { return }
            withAnimation(.memosSpring) { session?.store.setArchived(memo.name, !memo.isArchived) }
            // The selection moves on, as it does in Mail.
            if memo.isArchived == false { nav?.moveSelection(by: 1) }
        }
        .keyboardShortcut("a", modifiers: [.control, .command])
        .disabled(!isMine)
        // No key: ⌘⌫ belongs to the text you're typing.
        Button("Delete…") { if let memo { MemoDeletion.confirm(memo, in: session) } }
            .disabled(!isMine)
        Divider()
        Button("Copy Text") { if let memo, !TextInput.isActive { Pasteboard.copy(memo.content) } }
            .keyboardShortcut("c", modifiers: [.option, .command])
            .disabled(memo == nil)
        Button("Copy Link") {
            if let memo, !TextInput.isActive, let link = session?.webURL(for: memo) { Pasteboard.copy(link) }
        }
        .keyboardShortcut("c", modifiers: [.shift, .option, .command])
        .disabled(memo == nil || session?.isOnDevice == true)
    }
}

/// Moving between Memos, the Spaces and Library, and syncing.
private struct ViewMenu: View {
    let nav: MacNavigation?
    let session: AccountSession?

    var body: some View {
        Button("Memos") { nav?.section = .memos }
            .keyboardShortcut("0")
            .disabled(nav == nil)
        ForEach(Array((session?.store.profile.spaces ?? []).prefix(9).enumerated()), id: \.element.name) { index, space in
            Button(space.title) { nav?.section = .space(space.name) }
                .keyboardShortcut(KeyEquivalent(Character(String(index + 1))))
        }
        if session?.isOnDevice == false {
            Button("Inbox") { nav?.section = .inbox }
                .keyboardShortcut("i", modifiers: [.shift, .command])
        }
        Menu("Library") {
            Button("Activity") { nav?.section = .activity }
                .keyboardShortcut("1", modifiers: [.option, .command])
            Button("Attachments") { nav?.section = .attachments }
                .keyboardShortcut("2", modifiers: [.option, .command])
            Button("Map") { nav?.section = .map }
                .keyboardShortcut("3", modifiers: [.option, .command])
            Button("Tags") { nav?.section = .tags }
                .keyboardShortcut("4", modifiers: [.option, .command])
            Button("Archived") { nav?.section = .archived }
                .keyboardShortcut("5", modifiers: [.option, .command])
        }
        .disabled(nav == nil)
        if let session, session.showsScopeToggle {
            Divider()
            Button(session.scope == .everyone ? "Show Only Mine" : "Show Everyone’s") {
                session.scope = session.scope == .everyone ? .mine : .everyone
            }
            .keyboardShortcut("e", modifiers: [.shift, .command])
        }
        Divider()
        Button("Sync Now") {
            Task { await session?.engine?.sync(fullCompare: true) }
        }
        .keyboardShortcut("r")
        .disabled(session?.engine == nil)
        Divider()
    }
}

extension MarkdownFormat {
    /// The Format menu's keys: the ones every Mac editor uses for the inline styles, and ⇧⌘
    /// with a digit for blocks, as in Notes.
    var shortcut: KeyboardShortcut? {
        switch self {
        case .bold: KeyboardShortcut("b")
        case .italic: KeyboardShortcut("i")
        case .strikethrough: KeyboardShortcut("x", modifiers: [.shift, .command])
        case .code: KeyboardShortcut("c", modifiers: [.shift, .command])
        case .heading1: KeyboardShortcut("1", modifiers: [.control, .command])
        case .heading2: KeyboardShortcut("2", modifiers: [.control, .command])
        case .heading3: KeyboardShortcut("3", modifiers: [.control, .command])
        case .bulletList: KeyboardShortcut("8", modifiers: [.shift, .command])
        case .numberedList: KeyboardShortcut("7", modifiers: [.shift, .command])
        case .taskList: KeyboardShortcut("9", modifiers: [.shift, .command])
        case .quote: KeyboardShortcut("'")
        case .link: KeyboardShortcut("k")
        case .codeBlock: KeyboardShortcut("c", modifiers: [.control, .command])
        }
    }
}

/// Whether the keyboard is in a text field or editor, where the Memo menu's keys mean nothing.
@MainActor
enum TextInput {
    static var isActive: Bool {
        NSApp.keyWindow?.firstResponder is NSText
    }
}

/// Deleting a memo, after asking, as everywhere on the Mac.
@MainActor
enum MemoDeletion {
    static func confirm(_ memo: Memo, in session: AccountSession?) {
        guard let session else { return }
        let alert = NSAlert()
        alert.messageText = String(localized: "Delete this memo?")
        alert.informativeText = session.isOnDevice
            ? String(localized: "It’s removed from this iPhone, along with its attachments.", comment: "Shows as this iPad or this Mac through the catalog's device variations.")
            : String(localized: "It’s removed everywhere, along with its comments.")
        alert.alertStyle = .warning
        alert.addButton(withTitle: String(localized: "Delete")).hasDestructiveAction = true
        alert.addButton(withTitle: String(localized: "Cancel"))
        guard alert.runModal() == .alertFirstButtonReturn else { return }
        withAnimation(.memosSpring) { session.store.delete(memo.name) }
    }
}
