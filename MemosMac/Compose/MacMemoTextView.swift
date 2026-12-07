import AppKit
import MemosCore
import SwiftUI
import UniformTypeIdentifiers

/// The composer's editor on the Mac. An `NSTextView` rather than `TextEditor`, for the same
/// reasons as on iOS: formatting, list continuation and tag completion go through AppKit's
/// undoable edits and leave an input method's marked text alone. It grows with its text from
/// `minHeight` to `maxHeight`, then scrolls.
struct MemoTextView: NSViewRepresentable {
    let model: ComposerModel
    @Binding var isFocused: Bool
    var minHeight: CGFloat = 22
    var maxHeight: CGFloat = .infinity
    /// Return with ⌘ saves; plain Escape leaves the editor. Both are handled by the enclosing view
    /// through these, so the menu's ⌘↩ and a sheet's Escape still work.
    var onSubmit: (() -> Void)?
    var onCancel: (() -> Void)?

    func makeNSView(context: Context) -> NSScrollView {
        let textView = EditorTextView(usingTextLayoutManager: false)
        textView.isRichText = false
        textView.importsGraphics = false
        textView.allowsUndo = true
        textView.isAutomaticQuoteSubstitutionEnabled = false
        textView.isAutomaticDashSubstitutionEnabled = false
        textView.isAutomaticTextReplacementEnabled = true
        textView.isContinuousSpellCheckingEnabled = true
        textView.font = EditorTextView.bodyFont
        textView.textColor = .ink
        textView.insertionPointColor = .memosBlue
        textView.backgroundColor = .clear
        textView.drawsBackground = false
        textView.textContainerInset = .zero
        textView.textContainer?.lineFragmentPadding = 0
        textView.textContainer?.widthTracksTextView = true
        textView.isVerticallyResizable = true
        textView.isHorizontallyResizable = false
        textView.autoresizingMask = [.width]
        textView.setAccessibilityLabel(String(localized: "Memo"))
        textView.delegate = context.coordinator
        textView.string = model.text
        textView.setSelectedRange(model.selection)
        textView.onFormat = { [weak coordinator = context.coordinator] format in coordinator?.model.format(format) }
        textView.onPasteImages = { [weak coordinator = context.coordinator] items in
            guard let model = coordinator?.model else { return }
            Task { await model.addPastedImages(items) }
        }
        textView.onPasteFiles = { [weak coordinator = context.coordinator] urls in
            guard let coordinator else { return }
            coordinator.model.addFiles(urls, store: coordinator.store)
        }
        textView.onSubmit = onSubmit
        textView.onCancel = onCancel
        textView.onFocusChange = { [weak coordinator = context.coordinator] focused in
            coordinator?.focusChanged(focused)
        }

        let scrollView = NSScrollView()
        scrollView.drawsBackground = false
        scrollView.hasVerticalScroller = true
        scrollView.autohidesScrollers = true
        scrollView.borderType = .noBorder
        scrollView.documentView = textView

        model.editor.attach(textView) { [weak coordinator = context.coordinator, weak textView] in
            guard let coordinator, let textView else { return }
            coordinator.textDidChange(in: textView)
        }
        context.coordinator.highlight(textView)
        return scrollView
    }

    func updateNSView(_ scrollView: NSScrollView, context: Context) {
        guard let textView = scrollView.documentView as? EditorTextView else { return }
        let coordinator = context.coordinator
        if coordinator.model !== model {
            // A new draft in the same editor, after a save or a Space change: its edits go through
            // this text view, and the last memo's typing isn't something ⌘Z should bring back.
            coordinator.model = model
            model.editor.attach(textView) { [weak coordinator, weak textView] in
                guard let coordinator, let textView else { return }
                coordinator.textDidChange(in: textView)
            }
            coordinator.undo.removeAllActions()
        }
        coordinator.isFocused = $isFocused
        textView.onSubmit = onSubmit
        textView.onCancel = onCancel
        // Text set from outside, like a transcript or a restored draft. Marked text belongs to the
        // input method until it's committed, so it's never replaced.
        if !textView.hasMarkedText(), textView.string != model.text {
            coordinator.isUpdating = true
            textView.string = model.text
            let length = (model.text as NSString).length
            textView.setSelectedRange(NSRange(location: min(model.selection.location, length), length: 0))
            coordinator.isUpdating = false
            coordinator.highlight(textView)
        }
        textView.wantsFocus = isFocused
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView scrollView: NSScrollView, context: Context) -> CGSize? {
        guard let textView = scrollView.documentView as? NSTextView,
              let container = textView.textContainer, let layout = textView.layoutManager
        else { return nil }
        let width = proposal.width ?? 400
        if container.size.width != width {
            container.size = NSSize(width: width, height: .greatestFiniteMagnitude)
        }
        layout.ensureLayout(for: container)
        let used = layout.usedRect(for: container).height
        let line = layout.defaultLineHeight(for: textView.font ?? EditorTextView.bodyFont)
        // An empty last line (after a Return) isn't in the used rect; the caret still sits on it.
        let extra = textView.string.hasSuffix("\n") ? line : 0
        let height = min(max(used + extra, minHeight, line), maxHeight)
        return CGSize(width: width, height: height.rounded(.up))
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(model: model, isFocused: $isFocused)
    }

    @MainActor
    final class Coordinator: NSObject, NSTextViewDelegate {
        var model: ComposerModel
        var isFocused: Binding<Bool>
        var isUpdating = false
        private static let tagKey = NSAttributedString.Key("memosTag")

        /// This editor's own undo history, so starting a new memo clears it without touching any
        /// other field in the window.
        let undo = UndoManager()

        func undoManager(for view: NSTextView) -> UndoManager? { undo }

        /// The store staged files go into, from the session the model was made for.
        var store: MemoStore { model.store }

        init(model: ComposerModel, isFocused: Binding<Bool>) {
            self.model = model
            self.isFocused = isFocused
        }

        func textDidChange(_ notification: Notification) {
            guard let textView = notification.object as? NSTextView else { return }
            textDidChange(in: textView)
        }

        func textDidChange(in textView: NSTextView) {
            sync(textView, textChanged: true)
        }

        func textViewDidChangeSelection(_ notification: Notification) {
            guard let textView = notification.object as? NSTextView else { return }
            sync(textView, textChanged: false)
        }

        private func sync(_ textView: NSTextView, textChanged: Bool) {
            guard !isUpdating else { return }
            let wasComposing = model.isComposing
            let isComposing = textView.hasMarkedText()
            model.editorDidChange(text: textView.string, selection: textView.selectedRange(), isComposing: isComposing)
            // Committing marked text can change nothing but the marking.
            if !isComposing, textChanged || wasComposing { highlight(textView) }
        }

        func focusChanged(_ focused: Bool) {
            if isFocused.wrappedValue != focused { isFocused.wrappedValue = focused }
        }

        /// Return continues a list, as one undoable edit with the line break. Tab takes the first
        /// tag suggestion, the way a completion list works everywhere else on the Mac.
        func textView(_ textView: NSTextView, doCommandBy selector: Selector) -> Bool {
            guard !textView.hasMarkedText() else { return false }
            switch selector {
            case #selector(NSResponder.insertNewline(_:)):
                guard textView.undoManager?.isUndoing != true, textView.undoManager?.isRedoing != true,
                      let edit = MarkdownEditing.continueList(in: textView.string, selection: textView.selectedRange())
                else { return false }
                return model.editor.apply(edit)
            case #selector(NSResponder.insertTab(_:)):
                if let tag = model.tagSuggestions.first {
                    model.completeTag(tag)
                    return true
                }
                if model.datePhrase != nil {
                    model.convertDate()
                    return true
                }
                return false
            default:
                return false
            }
        }

        func textView(_ textView: NSTextView, menu: NSMenu, for event: NSEvent, at charIndex: Int) -> NSMenu? {
            guard textView.isEditable, !textView.hasMarkedText() else { return menu }
            let format = NSMenuItem(title: String(localized: "Format"), action: nil, keyEquivalent: "")
            format.image = NSImage(named: Lucide.type.assetName)
            let submenu = NSMenu(title: String(localized: "Format"))
            for (index, section) in MarkdownFormat.menuSections.enumerated() {
                if index > 0 { submenu.addItem(.separator()) }
                for item in section {
                    let menuItem = NSMenuItem(title: item.title, action: #selector(EditorTextView.applyFormat(_:)), keyEquivalent: "")
                    menuItem.representedObject = item
                    menuItem.image = NSImage(named: item.icon.assetName)
                    submenu.addItem(menuItem)
                }
            }
            format.submenu = submenu
            // AppKit's own Font submenu would style the text rather than write Markdown.
            for item in menu.items where item.submenu?.items.contains(where: { $0.action == #selector(NSFontManager.addFontTrait(_:)) }) == true {
                menu.removeItem(item)
            }
            menu.insertItem(.separator(), at: 0)
            menu.insertItem(format, at: 0)
            return menu
        }

        /// Tags turn Memos Blue, Markdown's syntax recedes to Ink 3, and list items hang their
        /// wrapped lines under the text after the marker, as on iOS. Only colour and paragraph
        /// indents change, so the selection, the undo stack and any marked text are untouched.
        func highlight(_ textView: NSTextView) {
            guard !textView.hasMarkedText(), let storage = textView.textStorage else { return }
            let text = textView.string
            let font = textView.font ?? EditorTextView.bodyFont
            let styling = EditorStyling(text: text, font: font)
            if styling != applied {
                applied = styling
                let whole = NSRange(location: 0, length: storage.length)
                storage.beginEditing()
                storage.removeAttribute(Self.tagKey, range: whole)
                storage.addAttribute(.paragraphStyle, value: EditorTextView.paragraph, range: whole)
                storage.addAttribute(.foregroundColor, value: NSColor.ink, range: whole)
                for range in styling.syntax {
                    storage.addAttribute(.foregroundColor, value: NSColor.ink3, range: range)
                }
                for range in styling.tags {
                    storage.addAttributes([.foregroundColor: NSColor.memosBlue, Self.tagKey: true], range: range)
                }
                for indent in styling.indents {
                    let paragraph = EditorTextView.paragraph.mutableCopy() as! NSMutableParagraphStyle
                    paragraph.headIndent = indent.width
                    storage.addAttribute(.paragraphStyle, value: paragraph, range: indent.range)
                }
                storage.endEditing()
            }
            textView.typingAttributes[.foregroundColor] = NSColor.ink
            textView.typingAttributes[.paragraphStyle] = EditorTextView.paragraph
            textView.typingAttributes[Self.tagKey] = nil
        }

        /// What the text was last styled with, so a keystroke that moves nothing restyles nothing.
        private var applied: EditorStyling?
    }
}

final class EditorTextView: NSTextView {
    /// A little larger than the Mac's 13-point body: this is for writing, not for reading a list.
    static let bodyFont = NSFont.systemFont(ofSize: 14)
    /// Room between lines, so a paragraph of notes reads like the memo it becomes.
    static let paragraph: NSParagraphStyle = {
        let style = NSMutableParagraphStyle()
        style.lineSpacing = 3
        return style
    }()

    var onFormat: ((MarkdownFormat) -> Void)?
    /// Images pasted or dropped into the text, which become attachments rather than text.
    var onPasteImages: (([NSItemProvider]) -> Void)?
    /// Files pasted or dropped into the text, which become attachments too.
    var onPasteFiles: (([URL]) -> Void)?
    var onSubmit: (() -> Void)?
    var onCancel: (() -> Void)?
    var onFocusChange: ((Bool) -> Void)?

    override func becomeFirstResponder() -> Bool {
        let became = super.becomeFirstResponder()
        if became { onFocusChange?(true) }
        return became
    }

    override func resignFirstResponder() -> Bool {
        let resigned = super.resignFirstResponder()
        if resigned { onFocusChange?(false) }
        return resigned
    }

    // MARK: Keys

    override func keyDown(with event: NSEvent) {
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        if event.keyCode == 36 || event.keyCode == 76, flags == .command, let onSubmit, !hasMarkedText() {
            onSubmit()
            return
        }
        // Escape is word completion in a text view; here it leaves the editor, as in a sheet.
        if event.keyCode == 53, flags.isEmpty, let onCancel, !hasMarkedText() {
            onCancel()
            return
        }
        super.keyDown(with: event)
    }

    override func cancelOperation(_ sender: Any?) {
        if let onCancel, !hasMarkedText() {
            onCancel()
        } else {
            super.cancelOperation(sender)
        }
    }

    @objc func applyFormat(_ sender: NSMenuItem) {
        guard let format = sender.representedObject as? MarkdownFormat else { return }
        guard isEditable, !hasMarkedText() else { return }
        onFormat?(format)
    }

    // MARK: Paste and drop

    /// ⌘V and Paste alike. An image copied from a web page also carries its URL; the image is
    /// what was meant. A file copied in Finder attaches rather than pasting its path.
    override func paste(_ sender: Any?) {
        if attachFromPasteboard(.general) { return }
        super.paste(sender)
    }

    override func pasteAsPlainText(_ sender: Any?) {
        if attachFromPasteboard(.general) { return }
        super.pasteAsPlainText(sender)
    }

    override var readablePasteboardTypes: [NSPasteboard.PasteboardType] {
        super.readablePasteboardTypes + [.fileURL, .png, .tiff]
    }

    override func performDragOperation(_ sender: any NSDraggingInfo) -> Bool {
        if attachFromPasteboard(sender.draggingPasteboard) { return true }
        return super.performDragOperation(sender)
    }

    /// Attaches the files or images on `pasteboard`. False when it holds neither, so the text
    /// behaviour applies.
    private func attachFromPasteboard(_ pasteboard: NSPasteboard) -> Bool {
        guard isEditable else { return false }
        if let onPasteFiles,
           let urls = pasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL],
           !urls.isEmpty {
            onPasteFiles(urls)
            return true
        }
        guard let onPasteImages, let items = pasteboard.pasteboardItems else { return false }
        let providers: [NSItemProvider] = items.compactMap { item in
            guard let type = item.types.compactMap({ UTType($0.rawValue) }).first(where: { $0.conforms(to: .image) }),
                  let data = item.data(forType: NSPasteboard.PasteboardType(type.identifier))
            else { return nil }
            let provider = NSItemProvider()
            provider.registerDataRepresentation(for: type) { completion in
                completion(data, nil)
                return nil
            }
            return provider
        }
        guard !providers.isEmpty else { return false }
        onPasteImages(providers)
        return true
    }

    // MARK: Focus

    /// Focus as SwiftUI asked for it, applied once the view is in a window.
    var wantsFocus = false {
        didSet {
            guard wantsFocus != oldValue else { return }
            if wantsFocus {
                focusIfNeeded()
            } else {
                Task { @MainActor [weak self] in
                    guard let self, !self.wantsFocus, let window = self.window, window.firstResponder === self else { return }
                    window.makeFirstResponder(nil)
                }
            }
        }
    }

    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        focusIfNeeded()
    }

    private func focusIfNeeded() {
        guard wantsFocus, window != nil else { return }
        // Later: becoming first responder during a SwiftUI update re-enters it.
        Task { @MainActor [weak self] in
            guard let self, self.wantsFocus, let window = self.window, window.firstResponder !== self else { return }
            window.makeFirstResponder(self)
        }
    }
}

/// The composer model's handle on its text view, for edits that have to go through AppKit to be
/// undoable.
final class EditorProxy {
    private weak var textView: NSTextView?
    private var didEdit: (() -> Void)?

    func attach(_ textView: NSTextView, didEdit: @escaping () -> Void) {
        self.textView = textView
        self.didEdit = didEdit
    }

    var isAttached: Bool { textView != nil }

    /// The text and selection as the text view has them right now.
    var snapshot: (text: String, selection: NSRange)? {
        textView.map { ($0.string, $0.selectedRange()) }
    }

    /// Applies `edit` as one undoable step. Refused while an input method is composing.
    @discardableResult
    func apply(_ edit: TextEdit) -> Bool {
        guard let textView, !textView.hasMarkedText(),
              NSMaxRange(edit.range) <= (textView.string as NSString).length,
              textView.shouldChangeText(in: edit.range, replacementString: edit.replacement)
        else { return false }
        textView.textStorage?.replaceCharacters(in: edit.range, with: edit.replacement)
        textView.didChangeText()
        textView.setSelectedRange(edit.selection)
        textView.scrollRangeToVisible(edit.selection)
        didEdit?()
        return true
    }
}
