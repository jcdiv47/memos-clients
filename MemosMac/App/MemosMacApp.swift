import AppKit
import MemosCore
import SwiftUI

@main
struct MemosMacApp: App {
    @NSApplicationDelegateAdaptor private var appDelegate: MacAppDelegate
    @State private var model = AppModel.shared
    @State private var menuBar = MenuBarSettings.shared

    var body: some Scene {
        // One main window: the sidebar, the timeline and its composer are one place, and a second
        // copy would share the same navigation and draft. Memos open in windows of their own.
        Window("Memos", id: MacWindow.main) {
            MacRootView()
                .environment(model)
                .task { await model.restore() }
                .onOpenURL { url in PendingLinks.open(url) }
                .modifier(QuickCaptureShortcut())
        }
        .handlesExternalEvents(matching: ["*"])
        .defaultSize(width: 1180, height: 820)
        .windowToolbarStyle(.unified(showsTitle: true))
        .commands { MemosCommands() }

        // A memo of its own, to keep beside whatever you're working on.
        WindowGroup("Memo", id: MacWindow.memo, for: String.self) { $name in
            MacMemoWindow(name: name)
                .environment(model)
        }
        // Links go to the main window, never to an empty memo window.
        .handlesExternalEvents(matching: [])
        .defaultSize(width: 560, height: 680)
        .windowToolbarStyle(.unified(showsTitle: false))

        // Capture from anywhere: ⌃⌥⌘N, or the menu bar.
        Window("Quick Capture", id: MacWindow.quickCapture) {
            QuickCaptureView()
                .environment(model)
        }
        .windowStyle(.hiddenTitleBar)
        .windowResizability(.contentSize)
        .windowLevel(.floating)
        .defaultPosition(.top)
        .restorationBehavior(.disabled)

        Settings {
            MacSettingsView()
                .environment(model)
        }

        MenuBarExtra(isInserted: $menuBar.isShown) {
            MenuBarMenu()
                .environment(model)
        } label: {
            Image(icon: .squarePen)
                .accessibilityLabel("Memos")
                // Mounted whenever the item shows, so ⌃⌥⌘N works with no window open.
                .modifier(QuickCaptureShortcut())
        }
    }
}

enum MacWindow {
    static let main = "main"
    static let memo = "memo"
    static let quickCapture = "quick-capture"
}

/// The app's lifecycle around its windows: saving before it quits, syncing as it comes forward.
final class MacAppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        QuickCaptureHotKey.shared.registerIfEnabled()
        NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated {
                guard let session = AppModel.shared.session else { return }
                Task { await session.didBecomeActive() }
            }
        }
        NotificationCenter.default.addObserver(forName: NSApplication.didResignActiveNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated {
                guard let session = AppModel.shared.session else { return }
                Task { await session.didEnterBackground() }
            }
        }
    }

    /// The menu bar item keeps Quick Capture a click away with no window open.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        false
    }

    /// Writes the local copy, the queue and any draft to disk before quitting.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let session = AppModel.shared.session else { return .terminateNow }
        Task {
            await session.stop()
            sender.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }

    /// Clicking the Dock icon with every window closed brings the timeline back.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        !hasVisibleWindows
    }
}

/// Signed out, the sign-in screen; signed in, the timeline. The same phases as iOS.
struct MacRootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Group {
            switch model.phase {
            case .launching:
                Color.paper
            case .signedOut:
                SignInView()
                    .frame(width: 460, height: 640)
            case .open(let session):
                MacMainView()
                    .environment(session)
                    // A new tree for each library, so no screen's state carries over from the last one.
                    .id(ObjectIdentifier(session))
                    .sheet(isPresented: Binding(get: { model.sessionExpired && session.client != nil }, set: { model.sessionExpired = $0 })) {
                        if let client = session.client {
                            SignInView(resuming: client.serverURL)
                                .frame(width: 460, height: 600)
                                .interactiveDismissDisabled()
                        }
                    }
            }
        }
        .frame(minWidth: 460, minHeight: 520)
        .tint(.memosBlue)
    }
}

/// Settings in its own window, ⌘,: the account screens shared with iOS, and the Mac's own.
struct MacSettingsView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        TabView {
            Tab("Account", image: Lucide.circleUserRound.assetName) {
                Group {
                    if let session = model.session {
                        SettingsView()
                            .environment(session)
                    } else {
                        ContentUnavailableView("Not signed in", icon: .circleUserRound, description: Text("Sign in from the Memos window to change settings."))
                    }
                }
                .frame(width: 520, height: 640)
            }
            Tab("Quick Capture", image: Lucide.keyboard.assetName) {
                QuickCaptureSettings()
                    .frame(width: 520)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .tint(.memosBlue)
    }
}

private struct QuickCaptureSettings: View {
    @State private var hotKey = QuickCaptureHotKey.shared
    @State private var menuBar = MenuBarSettings.shared

    var body: some View {
        Form {
            Toggle(isOn: $hotKey.isEnabled) {
                Text("Global shortcut ⌃⌥⌘N")
                Text("Opens Quick Capture from any app.")
            }
            Toggle(isOn: $menuBar.isShown) {
                Text("Show in menu bar")
                Text("Quick Capture and your pinned memos, a click away.")
            }
        }
        .formStyle(.grouped)
    }
}

/// A memo in a window of its own. It has a navigation of its own, so the Memo menu acts on
/// this memo while the window is key.
struct MacMemoWindow: View {
    let name: String?
    @Environment(AppModel.self) private var model
    @State private var nav = MacNavigation()
    @Namespace private var zoom

    var body: some View {
        @Bindable var nav = nav
        Group {
            if let session = model.session, let name {
                MacReader(name: name, isEditing: $nav.isReaderEditing, zoom: zoom)
                    .environment(session)
                    .environment(nav)
                    .focusedSceneValue(\.session, session)
                    .focusedSceneValue(\.navigation, nav)
                    .onAppear { nav.selectedMemo = name }
            } else {
                ContentUnavailableView("No memo", icon: .fileQuestionMark)
            }
        }
        .frame(minWidth: 380, minHeight: 360)
        .tint(.memosBlue)
    }
}

/// Links that arrive before a library is open, as when a `memos://` link launches the app.
@MainActor
enum PendingLinks {
    private static var waiting: [URL] = []

    static func open(_ url: URL) {
        if let session = AppModel.shared.session {
            session.open(url)
        } else {
            waiting.append(url)
        }
    }

    /// Called once the main window shows a library.
    static func drain(into session: AccountSession) {
        let urls = waiting
        waiting = []
        urls.forEach(session.open)
    }
}

/// Gives the global shortcut a way to open the Quick Capture window.
private struct QuickCaptureShortcut: ViewModifier {
    @Environment(\.openWindow) private var openWindow

    func body(content: Content) -> some View {
        content.onAppear {
            QuickCaptureHotKey.shared.onPress = { [openWindow] in QuickCapture.show(using: openWindow) }
        }
    }
}
