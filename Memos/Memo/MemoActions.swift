import MemosCore
import SwiftUI

/// The actions on a memo, shared by the context menu, the detail menu and VoiceOver.
struct MemoActions: View {
    let memo: Memo
    var forAccessibility = false
    /// What the composer grows out of on Edit: the memo's card, or the menu Edit is in.
    var editSource: String?
    /// Opens the reaction picker in place; without it, React opens the memo.
    var onReact: (() -> Void)?

    @Environment(AccountSession.self) private var session

    var body: some View {
        let isMine = memo.creator == session.user
        if isMine {
            Button(memo.pinned ? "Unpin" : "Pin" as LocalizedStringKey, icon: memo.pinned ? .pinOff : .pin) {
                withAnimation(.memosSpring) { session.store.setPinned(memo.name, !memo.pinned) }
            }
            if !forAccessibility {
                Button("Edit", icon: .pencil) { session.edit(memo.name, from: editSource) }
            }
            Button(memo.isArchived ? "Restore" : "Archive" as LocalizedStringKey, icon: memo.isArchived ? .archiveRestore : .archive) {
                withAnimation(.memosSpring) { session.store.setArchived(memo.name, !memo.isArchived) }
            }
        }
        if !session.isOnDevice {
            Button("React", icon: .smilePlus) {
                if let onReact { onReact() } else { session.path.append(.memo(memo.name)) }
            }
        }
        if let link = session.webURL(for: memo) {
            Button("Copy Link", icon: .link) {
                Pasteboard.copy(link)
            }
        }
        if !forAccessibility {
            Button("Copy Text", icon: .copy) {
                Pasteboard.copy(memo.content)
            }
        }
    }
}
