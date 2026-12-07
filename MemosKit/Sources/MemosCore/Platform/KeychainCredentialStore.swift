import Foundation
import Security

/// Keeps ``Credentials`` in the Keychain, in an access group the app shares with its widgets and
/// share extension. Falls back to the app's own Keychain when the group isn't entitled (an
/// unsigned simulator build).
public final class KeychainCredentialStore: CredentialStore {
    private let service: String
    private let accessGroup: String?
    private static let account = "session"

    public init(service: String = "app.memos.session", accessGroup: String? = SharedContainer.keychainAccessGroup) {
        self.service = service
        self.accessGroup = accessGroup
    }

    public func load() -> Credentials? {
        for (group, dataProtection) in variants {
            var query = baseQuery(group: group, dataProtection: dataProtection)
            query[kSecReturnData as String] = true
            query[kSecMatchLimit as String] = kSecMatchLimitOne
            var result: CFTypeRef?
            if SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
               let data = result as? Data,
               let credentials = try? JSONDecoder().decode(Credentials.self, from: data) {
                return credentials
            }
        }
        return nil
    }

    public func save(_ credentials: Credentials?) {
        for (group, dataProtection) in variants {
            SecItemDelete(baseQuery(group: group, dataProtection: dataProtection) as CFDictionary)
        }
        guard let credentials, let data = try? JSONEncoder().encode(credentials) else { return }
        for (group, dataProtection) in variants {
            var item = baseQuery(group: group, dataProtection: dataProtection)
            item[kSecValueData as String] = data
            item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            if SecItemAdd(item as CFDictionary, nil) == errSecSuccess { return }
        }
    }

    private var groups: [String?] {
        accessGroup.map { [$0, nil] } ?? [nil]
    }

    /// Each place to try, in order. On the Mac the data protection keychain needs a signed app
    /// with a team; an ad-hoc signed development build falls back to the login keychain.
    private var variants: [(group: String?, dataProtection: Bool)] {
        let protected = groups.map { ($0, true) }
        #if os(macOS)
        return protected + [(nil, false)]
        #else
        return protected
        #endif
    }

    private func baseQuery(group: String?, dataProtection: Bool = true) -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: Self.account,
        ]
        if dataProtection { query[kSecUseDataProtectionKeychain as String] = true }
        if let group { query[kSecAttrAccessGroup as String] = group }
        return query
    }
}

/// Locations shared by the app and its extensions.
public enum SharedContainer {
    /// From Info.plist (`MemosAppGroup`), which every target sets from the same build setting.
    public static var appGroup: String {
        Bundle.main.object(forInfoDictionaryKey: "MemosAppGroup") as? String ?? "group.app.memos"
    }

    /// From Info.plist (`MemosKeychainGroup`), which carries the team prefix.
    public static var keychainAccessGroup: String? {
        (Bundle.main.object(forInfoDictionaryKey: "MemosKeychainGroup") as? String).flatMap { $0.hasPrefix("$(") ? nil : $0 }
    }

    /// The app group container, or Application Support when the group isn't entitled.
    public static var directory: URL { resolvedDirectory }

    private static let resolvedDirectory: URL = {
        let files = FileManager.default
        if let group = files.containerURL(forSecurityApplicationGroupIdentifier: appGroup) {
            #if os(macOS)
            // On the Mac the call returns a path whether or not the app is entitled to the group,
            // and a sandboxed app that isn't can't write there: every save would fail quietly.
            if (try? files.createDirectory(at: group, withIntermediateDirectories: true)) != nil,
               files.isWritableFile(atPath: group.path) {
                return group
            }
            #else
            return group
            #endif
        }
        let support = URL.applicationSupportDirectory
        try? files.createDirectory(at: support, withIntermediateDirectories: true)
        return support
    }()

    /// Settings shared with the extensions: which account is signed in. The app's own defaults
    /// when the group container isn't available, as for an unentitled Mac build, whose writes to
    /// the group's suite wouldn't last.
    public static var defaults: UserDefaults {
        guard usesAppGroup else { return .standard }
        return UserDefaults(suiteName: appGroup) ?? .standard
    }

    /// Whether ``directory`` is the shared app group container.
    private static var usesAppGroup: Bool {
        resolvedDirectory != URL.applicationSupportDirectory
    }
}
