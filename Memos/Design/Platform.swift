import SwiftUI

// The few places the shared views touch the platform — a bitmap, a font's text style, the
// pasteboard — name it through these, so the same code builds into the iOS app (UIKit) and the
// Mac app (AppKit).

#if canImport(UIKit)
import UIKit

typealias PlatformImage = UIImage
typealias PlatformFont = UIFont

extension Image {
    init(platformImage: PlatformImage) {
        self.init(uiImage: platformImage)
    }
}

extension UIImage {
    var pngRepresentation: Data? { pngData() }
}

enum Pasteboard {
    static func copy(_ string: String) {
        UIPasteboard.general.string = string
    }

    static func copy(_ url: URL) {
        UIPasteboard.general.url = url
    }
}
#else
import AppKit

typealias PlatformImage = NSImage
typealias PlatformFont = NSFont

extension NSImage {
    /// A decoded bitmap, at its pixel size in points as `UIImage(cgImage:)` gives it.
    nonisolated convenience init(cgImage: CGImage) {
        self.init(cgImage: cgImage, size: NSSize(width: cgImage.width, height: cgImage.height))
    }

    /// The bitmap behind the image, as `UIImage.cgImage` gives it.
    nonisolated var cgImage: CGImage? {
        cgImage(forProposedRect: nil, context: nil, hints: nil)
    }

    nonisolated var pngRepresentation: Data? {
        guard let cgImage else { return nil }
        return NSBitmapImageRep(cgImage: cgImage).representation(using: .png, properties: [:])
    }
}

extension Image {
    init(platformImage: PlatformImage) {
        self.init(nsImage: platformImage)
    }
}

enum Pasteboard {
    static func copy(_ string: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(string, forType: .string)
    }

    /// As a link and as its text, so it pastes into a browser's address bar and into a document.
    static func copy(_ url: URL) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.writeObjects([url as NSURL])
        NSPasteboard.general.setString(url.absoluteString, forType: .string)
    }
}
#endif
