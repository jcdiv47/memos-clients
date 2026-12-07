import MemosCore
import SwiftUI

/// The sidebar: Memos and the Spaces, the Inbox, the Library's pages and saved views, each with
/// the count that matters. ⌘0 is Memos and ⌘1–⌘9 the Spaces, from the View menu.
struct MacSidebar: View {
    @Bindable var nav: MacNavigation
    @Environment(AccountSession.self) private var session
    @State private var newSpace: String?

    var body: some View {
        let counts = session.store.ownCounts()
        let selection = Binding<MacNavigation.Section?>(get: { nav.section }, set: { if let section = $0 { nav.section = section } })
        List(selection: selection) {
            Section {
                row(.memos, title: Text("Memos"), icon: .notepadText, count: counts.values.reduce(0, +))
                if !session.isOnDevice {
                    let unread = session.store.profile.unreadNotifications
                    Label("Inbox", icon: .bell)
                        .badge(unread)
                        .tag(MacNavigation.Section.inbox)
                }
            }

            if !session.isOnDevice {
                Section {
                    ForEach(session.store.profile.spaces, id: \.name) { space in
                        row(.space(space.name), title: Text(verbatim: space.title), icon: .squareStack, count: counts[space.name] ?? 0)
                            .contextMenu {
                                Button("New Memo in \(space.title)", icon: .squarePen) {
                                    nav.section = .space(space.name)
                                    nav.focusComposer()
                                }
                            }
                    }
                } header: {
                    HStack {
                        Text("Spaces")
                        Spacer()
                        Button {
                            newSpace = ""
                        } label: {
                            Image(icon: .plus)
                        }
                        .buttonStyle(.borderless)
                        .disabled(!session.isOnline)
                        .help("New Space")
                    }
                }
            }

            Section("Library") {
                Label("Activity", icon: .calendar).tag(MacNavigation.Section.activity)
                Label("Attachments", icon: .paperclip).tag(MacNavigation.Section.attachments)
                Label("Map", icon: .map).tag(MacNavigation.Section.map)
                Label("Tags", icon: .hash).tag(MacNavigation.Section.tags)
                Label("Archived", icon: .archive).tag(MacNavigation.Section.archived)
            }

            if !session.store.profile.views.isEmpty {
                Section("Saved views") {
                    ForEach(session.store.profile.views, id: \.name) { view in
                        Label {
                            Text(view.displayTitle)
                        } icon: {
                            Text(view.emoji ?? "🔖")
                        }
                        .tag(MacNavigation.Section.view(view.name))
                    }
                }
            }
        }
        .listStyle(.sidebar)
        .safeAreaInset(edge: .bottom) { AccountFooter() }
        .alert("New Space", isPresented: Binding(get: { newSpace != nil }, set: { if !$0 { newSpace = nil } })) {
            TextField("Title", text: Binding(get: { newSpace ?? "" }, set: { newSpace = $0 }))
            Button("Create") { createSpace() }
            Button("Cancel", role: .cancel) { newSpace = nil }
        }
    }

    private func row(_ section: MacNavigation.Section, title: Text, icon: Lucide, count: Int) -> some View {
        Label { title } icon: { Image(icon: icon) }
            .badge(count)
            .tag(section)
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
                nav.section = .space(space.name)
            }
        }
    }
}

/// Who's signed in and whether everything has reached the server, at the foot of the sidebar.
private struct AccountFooter: View {
    @Environment(AccountSession.self) private var session
    @Environment(\.openSettings) private var openSettings

    var body: some View {
        Button {
            openSettings()
        } label: {
            HStack(spacing: Spacing.m) {
                if session.isOnDevice {
                    Image(icon: .laptop)
                        .frame(width: AvatarSize.small, height: AvatarSize.small)
                } else {
                    UserAvatar(user: session.user, size: AvatarSize.small)
                }
                VStack(alignment: .leading, spacing: 0) {
                    Text(verbatim: name)
                        .font(.callout.weight(.medium))
                        .foregroundStyle(.ink)
                    Text(status)
                        .font(.caption)
                        .foregroundStyle(.ink2)
                }
                .lineLimit(1)
                Spacer(minLength: 0)
                Image(icon: .settings)
                    .foregroundStyle(.ink2)
            }
            .padding(.horizontal, Spacing.l)
            .padding(.vertical, Spacing.m)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .help("Settings (⌘,)")
    }

    private var name: String {
        if session.isOnDevice { return String(localized: "On This iPhone") }
        return session.store.profile.user?.displayLabel ?? ResourceName.lastSegment(session.user)
    }

    private var status: String {
        if session.isOnDevice { return String(localized: "Not synced") }
        if session.engine?.isSyncing == true { return String(localized: "Syncing…") }
        let pending = session.store.outbox.count
        if !session.isOnline {
            return pending > 0 ? String(localized: "Offline · \(pending) waiting") : String(localized: "Offline")
        }
        return pending > 0 ? String(localized: "\(pending) waiting to upload") : String(localized: "Up to date")
    }
}
