import MemosCore
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The Mac's composer, a card in place rather than a sheet: at the top of the timeline for a
/// new memo, in a memo's own slot when you edit it, and in the Quick Capture panel.
///
/// At rest the timeline's is one line, so it costs the timeline almost nothing; it opens up as
/// soon as it has the cursor or anything in it. ⌘↩ saves and, for a new memo, leaves the cursor
/// where it was for the next one. Escape leaves it, keeping the draft.
struct MacComposer: View {
    enum Kind: Equatable {
        /// The timeline's, for a new memo in the current Space.
        case timeline
        /// The Quick Capture panel's, with a draft of its own.
        case quickCapture
        /// Editing a memo.
        case edit(String)
    }

    let kind: Kind
    var nav: MacNavigation?
    /// After a save or cancel: an edit closes, Quick Capture hides.
    var onClose: (() -> Void)?

    @Environment(AccountSession.self) private var session
    @State private var model: ComposerModel?
    @State private var isFocused = false
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var isPickingPhotos = false
    @State private var isImportingFiles = false
    @State private var isLinkingMemo = false
    @State private var confirmDiscard = false
    @State private var isDropTargeted = false
    /// Whether this composer started the recording in progress: the app has one recorder, and
    /// only the composer it's for shows it.
    @State private var ownsRecording = false
    /// The timeline's composer stays open once you've started using it — through a click on its
    /// own menus — until you save, press Escape or select a memo.
    @State private var isEngaged = false
    @State private var id = UUID()

    private var active: ActiveComposer { .shared }
    private var editors: OpenEditors { .shared }

    /// The memo being edited, if any.
    private var editedName: String? {
        if case .edit(let name) = kind { name } else { nil }
    }

    /// Another window or pane already has this memo open in an editor.
    private var isEditedElsewhere: Bool {
        guard let editedName, let owner = editors.owners[editedName] else { return false }
        return owner != id
    }

    var body: some View {
        Group {
            if isEditedElsewhere {
                editedElsewhere
            } else if let model {
                card(model)
            } else {
                Color.clear.frame(height: 44)
            }
        }
        .onAppear {
            claimAndLoad()
            if kind == .quickCapture { isFocused = true }
        }
        .onChange(of: editedName.flatMap { editors.owners[$0] }) { claimAndLoad() }
        .onDisappear {
            model?.keepDraft()
            if let editedName, editors.owners[editedName] == id { editors.owners[editedName] = nil }
            if active.id == id { active.id = nil }
        }
        .onChange(of: isFocused) { _, focused in
            guard focused else { return }
            isEngaged = true
            active.id = id
        }
        .onChange(of: nav?.selectedMemo) {
            if kind == .timeline, !isFocused { isEngaged = false }
        }
        .onChange(of: session.selectedSpace) {
            // A new memo starts in the Space you're looking at, unless you've started writing.
            guard kind == .timeline, let model, !model.hasChanges else { return }
            self.model = makeModel()
        }
        .onChange(of: nav?.composerFocusRequest) {
            guard kind == .timeline else { return }
            if let text = nav?.pendingComposerText, let model {
                model.replaceText(ComposerModel.joining(text, to: model.text))
                nav?.pendingComposerText = nil
            }
            isFocused = true
            if nav?.pendingRecording == true {
                nav?.pendingRecording = false
                if let model { Task { await toggleRecording(model) } }
            }
        }
    }

    /// Loads the draft once this composer may: an edit waits until no other editor has the memo,
    /// so two never write the same draft or delete each other's staged files.
    private func claimAndLoad() {
        if let editedName {
            if let owner = editors.owners[editedName], owner != id { return }
            editors.owners[editedName] = id
        }
        if model == nil { model = makeModel() }
    }

    private var editedElsewhere: some View {
        HStack(spacing: Spacing.m) {
            Image(icon: .pencilLine)
            Text("This memo is open in another editor. Finish there first.")
            Spacer()
            if onClose != nil {
                Button("Close") { onClose?() }
            }
        }
        .font(.metadata)
        .foregroundStyle(.ink2)
        .padding(Spacing.xl)
        .background(.card, in: .rect(cornerRadius: Radius.card))
    }

    private func makeModel() -> ComposerModel {
        let request: ComposerRequest
        switch kind {
        case .timeline:
            request = ComposerRequest(mode: .new(origin: .timeline(space: session.selectedSpace), text: nav?.pendingComposerText ?? "", record: false))
            nav?.pendingComposerText = nil
        case .quickCapture:
            request = ComposerRequest(mode: .new(origin: .timeline(space: session.selectedSpace), text: "", record: false), newMemoDraft: .quickCapture)
        case .edit(let name):
            request = ComposerRequest(mode: .edit(name))
        }
        return ComposerModel(request: request, session: session)
    }

    /// Open when there's something to show beyond the one line: the cursor, text, attachments.
    private func isExpanded(_ model: ComposerModel) -> Bool {
        kind != .timeline || isFocused || isEngaged || model.hasChanges || ownsRecording
    }

    private var isRecording: Bool {
        ownsRecording && (session.voice.phase == .recording || session.voice.phase == .transcribing)
    }

    @ViewBuilder
    private func card(_ model: ComposerModel) -> some View {
        let expanded = isExpanded(model)
        VStack(alignment: .leading, spacing: Spacing.m) {
            if expanded, !session.isOnDevice {
                AudienceChips(model: model)
                    .controlSize(.small)
                    .transition(.opacity)
            }

            if ownsRecording, session.voice.phase != .idle && session.voice.phase != .finished {
                VoiceStatus(recorder: session.voice) {
                    Task { await finishRecording(model) }
                }
                .transition(.opacity)
            }

            MemoTextView(
                model: model,
                isFocused: $isFocused,
                minHeight: expanded ? (kind == .timeline ? 44 : 88) : 20,
                maxHeight: kind == .quickCapture ? 260 : 520,
                onSubmit: { save(model) },
                onCancel: { cancel(model) }
            )
            .overlay(alignment: .topLeading) {
                if model.text.isEmpty {
                    placeholder
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }

            if !model.attachments.isEmpty || model.location != nil || model.preparing > 0 || model.isLocating {
                AttachmentStrip(model: model)
                    .controlSize(.small)
                    .transition(.opacity)
            }

            if !model.references.isEmpty {
                LinkedMemos(model: model)
            }

            if let error = model.error {
                Text(error)
                    .font(.metadata)
                    .foregroundStyle(.danger)
            } else if let notice = model.notice {
                Text(notice)
                    .font(.metadata)
                    .foregroundStyle(.ink2)
            }

            if expanded {
                bar(model)
                    .transition(.opacity)
            }
        }
        .padding(.horizontal, Spacing.xl)
        .padding(.vertical, expanded ? Spacing.l : Spacing.m + 2)
        .background(.card, in: .rect(cornerRadius: Radius.card))
        .overlay {
            RoundedRectangle(cornerRadius: Radius.card)
                .strokeBorder(isFocused || isDropTargeted ? Color.memosBlue.opacity(0.6) : Color.hairline, lineWidth: isFocused || isDropTargeted ? 1.5 : Stroke.hairline)
        }
        .shadow(color: .black.opacity(isFocused ? 0.08 : 0.03), radius: isFocused ? 10 : 3, y: 2)
        .contentShape(.rect)
        .onTapGesture { isFocused = true }
        .onDrop(of: [.fileURL], isTargeted: $isDropTargeted) { providers in
            Task { await drop(providers, into: model) }
            return true
        }
        .animation(.memosSpring, value: expanded)
        .animation(.memosSpring, value: session.voice.phase)
        .animation(.memosSpring, value: model.preparing > 0 || model.isLocating)
        .animation(.memosFade, value: model.error)
        .focusedSceneValue(\.composer, isFocused ? model : nil)
        .photosPicker(isPresented: $isPickingPhotos, selection: $photoItems, maxSelectionCount: 10, matching: .any(of: [.images, .livePhotos]))
        .onChange(of: photoItems) { _, items in
            guard !items.isEmpty else { return }
            Task {
                await model.addPhotos(items, store: session.store)
                photoItems = []
            }
        }
        .fileImporter(isPresented: $isImportingFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            if case .success(let urls) = result { model.addFiles(urls, store: session.store) }
        }
        .sheet(isPresented: $isLinkingMemo) {
            LinkMemoPicker(excluded: Set(model.references + [model.editing?.name].compactMap(\.self))) { model.link($0) }
                .frame(minWidth: 440, minHeight: 520)
        }
        .confirmationDialog("Discard your changes?", isPresented: $confirmDiscard) {
            Button("Discard", role: .destructive) { discard(model) }
            Button("Keep Draft") { close(model) }
        }
        .task { if kind != .timeline { isFocused = true } }
    }

    private var placeholder: some View {
        HStack(spacing: Spacing.s) {
            Text(kind == .quickCapture ? "Capture a thought…" : "What’s on your mind?")
            if kind == .timeline, !isFocused {
                Spacer()
                Text(verbatim: "⌘N")
                    .font(.caption.monospaced())
                    .padding(.horizontal, Spacing.xs)
                    .padding(.vertical, 1)
                    .background(.well, in: .rect(cornerRadius: 4))
            }
        }
        .font(.system(size: 14))
        .foregroundStyle(.ink3)
    }

    // MARK: The bar

    @ViewBuilder
    private func bar(_ model: ComposerModel) -> some View {
        HStack(spacing: Spacing.xs) {
            if !model.tagSuggestions.isEmpty {
                ForEach(model.tagSuggestions.prefix(6), id: \.self) { tag in
                    Button("#\(tag)") { model.completeTag(tag) }
                        .buttonStyle(SuggestionStyle())
                }
                hint("⇥")
            } else if let phrase = model.datePhrase {
                Button {
                    model.convertDate()
                } label: {
                    Label(DatePhrases.formatted(phrase.date, includesTime: phrase.includesTime), icon: .calendar)
                }
                .buttonStyle(SuggestionStyle())
                hint("⇥")
            } else {
                barButton("Task", icon: .listChecks, shortcut: "⇧⌘9") { model.format(.taskList) }
                barButton("Tag", icon: .hash, shortcut: nil) { model.insertTag() }
                Menu {
                    ForEach(MarkdownFormat.menuSections, id: \.self) { formats in
                        Section {
                            ForEach(formats, id: \.self) { format in
                                Button(format.title, icon: format.icon) { model.format(format) }
                            }
                        }
                    }
                } label: {
                    Image(icon: .type)
                }
                .menuIndicator(.hidden)
                .fixedSize()
                .help("Format")
                .disabled(model.isComposing)

                Menu {
                    Button("Photos…", icon: .images) { isPickingPhotos = true }
                    Button("Files…", icon: .folder) { isImportingFiles = true }
                    Button("Current Location", icon: .locateFixed) { Task { await model.addCurrentLocation() } }
                    Button("Link Memo…", icon: .link) { isLinkingMemo = true }
                } label: {
                    Image(icon: .paperclip)
                }
                .menuIndicator(.hidden)
                .fixedSize()
                .help("Attach — or drop files here, or paste an image")

                barButton(isRecording ? "Stop Recording" : "Record Voice Memo", icon: isRecording ? .squareFill : .mic, shortcut: nil) {
                    Task { await toggleRecording(model) }
                }
            }

            Spacer(minLength: Spacing.m)

            if kind != .timeline || model.hasChanges {
                Button(kind == .timeline ? "Clear" : "Cancel") { cancel(model, asking: true) }
                    .buttonStyle(.borderless)
                    .foregroundStyle(.ink2)
                    .keyboardShortcut(kind == .timeline ? nil : .cancelAction)
            }
            Button {
                save(model)
            } label: {
                HStack(spacing: Spacing.xs) {
                    Text("Save")
                    Text(verbatim: "⌘↩").foregroundStyle(.white.opacity(0.7))
                }
            }
            .buttonStyle(.borderedProminent)
            .tint(.memosBlue)
            .controlSize(.small)
            // On whichever composer you used last, so ⌘↩ still saves after a menu or picker took
            // the cursor, and never saves a different composer.
            .keyboardShortcut(active.id == id ? KeyboardShortcut(.return, modifiers: .command) : nil)
            .disabled(model.isEmpty || (model.editing != nil && !model.hasChanges) || isRecording || model.preparing > 0)
        }
        .buttonStyle(.borderless)
        .menuStyle(.borderlessButton)
        .foregroundStyle(.ink2)
        .tint(.ink2)
        .font(.system(size: 13))
        .animation(.memosFade, value: model.tagSuggestions.isEmpty)
        .animation(.memosFade, value: model.datePhrase == nil)
    }

    private func barButton(_ title: LocalizedStringKey, icon: Lucide, shortcut: String?, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(icon: icon)
                .frame(width: 26, height: 22)
                .contentShape(.rect)
        }
        .accessibilityLabel(title)
        .help(shortcut.map { Text("\(Text(title)) (\($0))") } ?? Text(title))
    }

    private func hint(_ key: String) -> some View {
        Text(verbatim: key)
            .font(.caption.monospaced())
            .foregroundStyle(.ink3)
            .padding(.leading, Spacing.xs)
    }

    // MARK: Actions

    private func save(_ model: ComposerModel) {
        guard !isRecording, model.preparing == 0 else { return }
        guard model.save(to: session.store) else { return }
        switch kind {
        case .timeline:
            // Ready for the next one, with the cursor still here.
            self.model = makeModel()
            isFocused = true
        case .quickCapture:
            // The panel keeps its state while hidden; the next capture starts clean.
            self.model = makeModel()
            onClose?()
        case .edit:
            onClose?()
        }
    }

    private func cancel(_ model: ComposerModel, asking: Bool = false) {
        switch kind {
        case .timeline:
            if asking, model.hasChanges {
                confirmDiscard = true
            } else {
                model.keepDraft()
                isFocused = false
                isEngaged = false
            }
        case .quickCapture, .edit:
            if asking, model.hasChanges {
                confirmDiscard = true
            } else {
                close(model)
            }
        }
    }

    private func close(_ model: ComposerModel) {
        stopOwnedRecording()
        model.keepDraft()
        isFocused = false
        onClose?()
    }

    private func discard(_ model: ComposerModel) {
        stopOwnedRecording()
        model.discard(store: session.store)
        switch kind {
        case .timeline:
            self.model = makeModel()
            isEngaged = false
        case .quickCapture:
            self.model = makeModel()
            onClose?()
        case .edit:
            onClose?()
        }
    }

    private func drop(_ providers: [NSItemProvider], into model: ComposerModel) async {
        var urls: [URL] = []
        for provider in providers {
            if let url = await Self.fileURL(from: provider) { urls.append(url) }
        }
        if !urls.isEmpty { model.addFiles(urls, store: session.store) }
    }

    nonisolated private static func fileURL(from provider: NSItemProvider) async -> URL? {
        await withCheckedContinuation { continuation in
            _ = provider.loadObject(ofClass: URL.self) { url, _ in
                continuation.resume(returning: url)
            }
        }
    }

    private func stopOwnedRecording() {
        guard ownsRecording else { return }
        ownsRecording = false
        session.voice.cancel()
        session.voice.reset()
    }

    private func toggleRecording(_ model: ComposerModel) async {
        if isRecording {
            await finishRecording(model)
        } else if session.voice.phase != .recording, session.voice.phase != .transcribing {
            ownsRecording = true
            await session.voice.start()
            if !session.voice.isRecording { ownsRecording = session.voice.phase != .idle }
        }
    }

    private func finishRecording(_ model: ComposerModel) async {
        let before = model.text
        defer { ownsRecording = false }
        guard let recording = await session.voice.stop(client: session.client, online: session.isOnline) else { return }
        model.replaceText(ComposerModel.joining(recording.transcript, to: before))
        model.addAudio(recording.file, store: session.store)
        session.voice.reset()
        isFocused = true
    }
}

/// A tag or date the composer suggests, Memos Blue in a faint wash.
private struct SuggestionStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 12, weight: .medium))
            .lineLimit(1)
            .foregroundStyle(Color.memosBlue)
            .padding(.horizontal, Spacing.m)
            .padding(.vertical, 3)
            .background(Color.accentWash, in: .capsule)
            .opacity(configuration.isPressed ? Press.opacity : 1)
    }
}

/// The composer you used last, which ⌘↩ saves.
@Observable
final class ActiveComposer {
    static let shared = ActiveComposer()
    var id: UUID?
}

/// Which composer has each memo open for editing, across every window.
@Observable
final class OpenEditors {
    static let shared = OpenEditors()
    var owners: [String: UUID] = [:]
}
