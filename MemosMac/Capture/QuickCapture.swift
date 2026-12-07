import AppKit
import Carbon.HIToolbox
import MemosCore
import SwiftUI

/// Capture from anywhere: a small floating panel with the composer, from ⌃⌥⌘N in any app or
/// the menu bar. Saving or Escape closes it and hands the keyboard back to the app you were in.
enum QuickCapture {
    /// Whether Memos was in the background when the panel opened, so closing it can go back.
    @MainActor static var cameFromAnotherApp = false

    @MainActor
    static func show(using openWindow: OpenWindowAction) {
        cameFromAnotherApp = !NSApp.isActive
        openWindow(id: MacWindow.quickCapture)
        NSApp.activate()
    }
}

struct QuickCaptureView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismissWindow) private var dismissWindow

    var body: some View {
        Group {
            if let session = model.session {
                MacComposer(kind: .quickCapture, onClose: close)
                    .environment(session)
                    .padding(Spacing.m)
                    .id(ObjectIdentifier(session))
            } else {
                ContentUnavailableView("Not signed in", icon: .circleUserRound, description: Text("Open Memos to sign in or start an on-device library."))
                    .padding()
            }
        }
        .frame(width: 560)
        .fixedSize(horizontal: false, vertical: true)
        .background(.paper)
        .tint(.memosBlue)
        .onExitCommand(perform: close)
    }

    private func close() {
        dismissWindow(id: MacWindow.quickCapture)
        if QuickCapture.cameFromAnotherApp {
            QuickCapture.cameFromAnotherApp = false
            NSApp.hide(nil)
        }
    }
}

/// ⌃⌥⌘N, everywhere. A Carbon hot key: it needs no Accessibility permission and works in the
/// sandbox. Off when the menu bar item is turned off.
@MainActor
@Observable
final class QuickCaptureHotKey {
    static let shared = QuickCaptureHotKey()
    static let enabledKey = "quickCapture.globalShortcut"

    /// Set by a view that can open windows: the main window or the menu bar item.
    @ObservationIgnored var onPress: (() -> Void)?

    @ObservationIgnored private var hotKey: EventHotKeyRef?
    @ObservationIgnored private var handler: EventHandlerRef?

    var isEnabled = UserDefaults.standard.object(forKey: QuickCaptureHotKey.enabledKey) as? Bool ?? true {
        didSet {
            guard isEnabled != oldValue else { return }
            UserDefaults.standard.set(isEnabled, forKey: Self.enabledKey)
            isEnabled ? register() : unregister()
        }
    }

    func registerIfEnabled() {
        if isEnabled { register() }
    }

    private func register() {
        guard hotKey == nil else { return }
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, _, _ in
            Task { @MainActor in QuickCaptureHotKey.shared.onPress?() }
            return noErr
        }, 1, &spec, nil, &handler)
        let id = EventHotKeyID(signature: OSType(0x4D454D4F), id: 1) // "MEMO"
        RegisterEventHotKey(UInt32(kVK_ANSI_N), UInt32(controlKey | optionKey | cmdKey), id, GetApplicationEventTarget(), 0, &hotKey)
    }

    private func unregister() {
        if let hotKey { UnregisterEventHotKey(hotKey) }
        if let handler { RemoveEventHandler(handler) }
        hotKey = nil
        handler = nil
    }
}

/// The menu bar item: capture, and the way back to the app.
/// Whether the menu bar item shows. Not `@AppStorage`: bound to `MenuBarExtra(isInserted:)`,
/// that re-renders the menu bar in a loop.
@Observable
final class MenuBarSettings {
    static let shared = MenuBarSettings()
    private static let key = "menuBarExtra.shown"

    var isShown = UserDefaults.standard.object(forKey: MenuBarSettings.key) as? Bool ?? true {
        didSet { UserDefaults.standard.set(isShown, forKey: Self.key) }
    }
}

struct MenuBarMenu: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        Button("Quick Capture") { QuickCapture.show(using: openWindow) }
            .keyboardShortcut("n", modifiers: [.control, .option, .command])
        Button("Open Memos") {
            openWindow(id: MacWindow.main)
            NSApp.activate()
        }
        if let session = model.session {
            let pinned = session.memos(MemoQuery(scope: .mine)).filter(\.pinned).prefix(5)
            if !pinned.isEmpty {
                Divider()
                Section("Pinned") {
                    ForEach(Array(pinned), id: \.name) { memo in
                        // Blurred memos stay blurred here too, as in the widgets.
                        Button(session.store.profile.tagBlurRules.blurs(memo) ? String(localized: "Sensitive content") : memo.displayTitle) {
                            openWindow(id: MacWindow.memo, value: memo.name)
                            NSApp.activate()
                        }
                    }
                }
            }
        }
        Divider()
        Button(QuickCaptureHotKey.shared.isEnabled ? "Turn Off Global Shortcut" : "Turn On Global Shortcut ⌃⌥⌘N") {
            QuickCaptureHotKey.shared.isEnabled.toggle()
        }
        Button("Hide from Menu Bar") { MenuBarSettings.shared.isShown = false }
        Button("Quit Memos") { NSApp.terminate(nil) }
            .keyboardShortcut("q")
    }
}
