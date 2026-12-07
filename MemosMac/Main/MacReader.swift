import MemosCore
import SwiftUI

/// The reader: a memo with its reactions and comments, the iOS detail screen, or the memo in the
/// editor. Lives in the inspector beside the timeline and in a memo's own window.
struct MacReader: View {
    let name: String
    @Binding var isEditing: Bool
    let zoom: Namespace.ID

    @Environment(AccountSession.self) private var session
    @Environment(MacNavigation.self) private var nav: MacNavigation?

    private var isMine: Bool { session.store.memo(named: name)?.creator == session.user }

    var body: some View {
        NavigationStack {
            Group {
                if isEditing, isMine {
                    ScrollView {
                        // Its own Save (⌘↩) and Cancel (Escape) end the edit; there's no Done
                        // here that could close it without saving.
                        MacComposer(kind: .edit(name)) { isEditing = false }
                            .padding(Spacing.xl)
                    }
                    .background(.paper)
                } else {
                    MemoDetailView(name: name, zoom: zoom)
                }
            }
            .toolbar {
                if isMine, !isEditing {
                    ToolbarItem(placement: .primaryAction) {
                        Button {
                            // One editor per memo: the one in place on the timeline gives way.
                            if nav?.inlineEditing == name { nav?.inlineEditing = nil }
                            isEditing = true
                        } label: {
                            Label("Edit", icon: .pencil)
                        }
                        .help("Edit (⌘E)")
                    }
                }
            }
        }
    }
}
