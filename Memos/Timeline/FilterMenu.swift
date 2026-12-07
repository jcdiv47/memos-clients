import MemosCore
import SwiftUI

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
