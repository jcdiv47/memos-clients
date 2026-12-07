import MemosCore
import SwiftUI

/// One memo on the timeline, with its swipe actions: leading pins, trailing archives or edits.
struct TimelineRow: View {
    let memo: Memo
    let zoom: Namespace.ID
    var showsSpace = true
    var highlights: [String] = []
    /// Names the author on your own memos too, as the Everyone feed does so its cards line up.
    /// Elsewhere a memo without a name is yours.
    var namesEveryAuthor = false

    @Environment(AccountSession.self) private var session
    @State private var swipeCommits = 0

    private var isMine: Bool { memo.creator == session.user }

    var body: some View {
        Button {
            session.path.append(.memo(memo.name))
        } label: {
            MemoCard(memo: memo, highlights: highlights, showsSpace: showsSpace, showsAuthor: namesEveryAuthor || !isMine)
                // Editing from swipe or context menu grows the composer sheet out of the card.
                .matchedTransitionSource(id: memo.name, in: zoom) { source in
                    source
                        .background(.card)
                        .clipShape(RoundedRectangle(cornerRadius: Radius.card))
                }
        }
        // Settles under the finger without dimming the white card grey.
        .buttonStyle(.cardPress)
        // Half the gap above and half below, so neighbouring cards sit one gap apart.
        .listRowInsets(EdgeInsets(top: Metrics.cardGap / 2, leading: Metrics.screenInset, bottom: Metrics.cardGap / 2, trailing: Metrics.screenInset))
        .listRowSeparator(.hidden)
        .listRowBackground(Color.clear)
        .swipeActions(edge: .leading, allowsFullSwipe: true) {
            if isMine && memo.isArchived {
                Button {
                    swipeCommits += 1
                    withAnimation(.memosSpring) { session.store.setArchived(memo.name, false) }
                } label: {
                    Label("Restore", icon: .archiveRestore)
                }
                .tint(.memosBlue)
            } else if isMine {
                Button {
                    swipeCommits += 1
                    withAnimation(.memosSpring) { session.store.setPinned(memo.name, !memo.pinned) }
                } label: {
                    Label(memo.pinned ? "Unpin" : "Pin" as LocalizedStringKey, icon: memo.pinned ? .pinOff : .pin)
                }
                .tint(.memosBlue)
            }
        }
        // Archived memos are the only ones deleted by swipe, and never by a full swipe.
        .swipeActions(edge: .trailing, allowsFullSwipe: !memo.isArchived) {
            if isMine && memo.isArchived {
                Button(role: .destructive) {
                    swipeCommits += 1
                    withAnimation(.memosSpring) { session.store.delete(memo.name) }
                } label: {
                    Label("Delete", icon: .trash)
                }
                .tint(.danger)
            } else if isMine {
                Button {
                    swipeCommits += 1
                    withAnimation(.memosSpring) { session.store.setArchived(memo.name, true) }
                } label: {
                    Label("Archive", icon: .archive)
                }
                .tint(.ink2)
                // After Archive, so a full swipe still archives.
                Button {
                    // The card opens into the editor.
                    session.edit(memo.name, from: memo.name)
                } label: {
                    Label("Edit", icon: .pencil)
                }
                .tint(.memosBlue)
            }
        }
        .sensoryFeedback(.impact(weight: .medium), trigger: swipeCommits)
        .contextMenu { MemoActions(memo: memo, editSource: memo.name) }
        .accessibilityElement(children: .combine)
        .accessibilityActions { MemoActions(memo: memo, forAccessibility: true) }
    }
}
