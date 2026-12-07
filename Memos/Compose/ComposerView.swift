import MemosCore
import PhotosUI
import SwiftUI

/// The composer: a sheet that sits on the keyboard. Who can see the memo sits under the title,
/// the text runs edge to edge below it, and one glass bar of formatting and capture actions
/// floats above the keys beside a button that lowers them. Save is the app's only tinted glass.
struct ComposerView: View {
    let request: ComposerRequest

    @Environment(AccountSession.self) private var session
    @Environment(\.dismiss) private var dismiss
    @State private var model: ComposerModel?
    @State private var detent: PresentationDetent
    @State private var photoItems: [PhotosPickerItem] = []
    @State private var isPickingPhotos = false
    @State private var isImportingFiles = false
    @State private var isTakingPhoto = false
    @State private var isScanning = false
    @State private var isLinkingMemo = false
    @State private var confirmDiscard = false
    @State private var saved = 0
    @State private var editorFocused = false
    @State private var hasBegun = false
    /// The camera, the scanner and the memo picker grow out of the paperclip that opens them.
    @Namespace private var attachMenu
    private static let attachSource = "composer.attach"

    init(request: ComposerRequest) {
        self.request = request
        // The keyboard pushes a medium sheet to full height, so a composer that opens typing
        // starts there instead of retargeting mid-presentation. Voice capture has no keyboard.
        var opensRecording = false
        if case .new(_, _, let record, let voiceMemo, _) = request.mode { opensRecording = record || voiceMemo }
        _detent = State(initialValue: opensRecording ? .medium : .large)
    }

    var body: some View {
        NavigationStack {
            if let model {
                content(model)
            }
        }
        .presentationDetents([.medium, .large], selection: $detent)
        .presentationDragIndicator(.visible)
        // Swiping the sheet away keeps the draft; only a recording would be lost.
        .interactiveDismissDisabled(isCapturingVoice)
        .sensoryFeedback(.success, trigger: saved)
        .onAppear {
            if model == nil { model = ComposerModel(request: request, session: session) }
        }
        .onDisappear { model?.keepDraft() }
    }

    private var isCapturingVoice: Bool {
        session.voice.phase == .recording || session.voice.phase == .transcribing
    }

    private var title: LocalizedStringResource {
        if case .edit = request.mode { return "Edit memo" }
        return "New memo"
    }

    @ViewBuilder
    private func content(_ model: ComposerModel) -> some View {
        @Bindable var model = model
        VStack(alignment: .leading, spacing: Metrics.blockGap) {
            // Who can see a memo means nothing where nobody else can; on-device memos are private.
            if !session.isOnDevice {
                AudienceChips(model: model)
            }

            if session.voice.phase != .idle && session.voice.phase != .finished {
                VoiceStatus(recorder: session.voice) {
                    Task { await finishRecording(model) }
                }
                .transition(.opacity)
            }

            MemoTextView(model: model, isFocused: $editorFocused)
                .overlay(alignment: .topLeading) {
                    if model.text.isEmpty {
                        Text("Capture a thought…")
                            .font(.memoBody)
                            .foregroundStyle(.ink2)
                            .padding(.top, 8)
                            .padding(.leading, 5)
                            .allowsHitTesting(false)
                            .accessibilityHidden(true)
                    }
                }
                // The text lines up with the chips above it.
                .padding(.horizontal, -5)

            if !model.attachments.isEmpty || model.location != nil || model.preparing > 0 || model.isLocating {
                AttachmentStrip(model: model)
                    .transition(.opacity)
            }

            if !model.references.isEmpty {
                LinkedMemos(model: model)
            }

            if let error = model.error {
                Text(error)
                    .font(.metadata)
                    .foregroundStyle(.danger)
                    .transition(.opacity)
            } else if let notice = model.notice {
                Text(notice)
                    .font(.metadata)
                    .foregroundStyle(.ink2)
                    .transition(.opacity)
            }
        }
        .padding(.horizontal, Metrics.screenInset)
        .padding(.bottom, Spacing.m)
        // Rows that come and go above and below the text ease the editor aside instead of
        // shoving it.
        .animation(.memosSpring, value: session.voice.phase)
        .animation(.memosSpring, value: model.preparing > 0 || model.isLocating)
        // A message fades in under the text rather than appearing between frames.
        .animation(.memosFade, value: model.error)
        .animation(.memosFade, value: model.notice)
        // In the sheet's own layout rather than a keyboard toolbar: the input accessory attaches
        // after the keyboard lands, so the bar popped in and the editor shrank a second time.
        .safeAreaBar(edge: .bottom) {
            FormattingBar(showsHideKeyboard: editorFocused) {
                // Suggestions take the formatting buttons' place while a tag or a date is typed,
                // so the bar never changes height under the text.
                if !model.tagSuggestions.isEmpty {
                    TagSuggestions(tags: model.tagSuggestions) { model.completeTag($0) }
                        .transition(.opacity)
                } else if let phrase = model.datePhrase {
                    DateSuggestion(phrase: phrase) { model.convertDate() }
                        .transition(.opacity)
                } else {
                    formattingActions(model)
                        .disabled(model.isComposing)
                        .transition(.opacity)
                }
                captureActions(model)
            } onHideKeyboard: {
                editorFocused = false
            }
            .animation(.memosFade, value: model.tagSuggestions.isEmpty)
            .animation(.memosFade, value: model.datePhrase == nil)
            .animation(.memosFade, value: editorFocused)
        }
        .navigationTitle(Text(title))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button(role: .cancel) {
                    if model.hasChanges { confirmDiscard = true } else { close(model) }
                }
                // Points at Cancel, which asked, rather than rising from the bottom of the sheet.
                .confirmationDialog("Discard this memo?", isPresented: $confirmDiscard) {
                    Button("Discard", role: .destructive) { discard(model) }
                    Button("Keep Draft") { close(model) }
                }
            }
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") { save(model) }
                    .buttonStyle(.glassProminent)
                    .tint(.memosBlue)
                    .disabled(model.isEmpty || (model.editing != nil && !model.hasChanges) || isCapturingVoice || model.preparing > 0)
                    .keyboardShortcut(.return, modifiers: .command)
            }
        }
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
        .fullScreenCover(isPresented: $isTakingPhoto) {
            CameraPicker { image in
                isTakingPhoto = false
                if let image { Task { await model.addCameraPhoto(image, store: session.store) } }
            }
            .ignoresSafeArea()
            .zoomTransition(from: Self.attachSource, in: attachMenu)
        }
        .fullScreenCover(isPresented: $isScanning) {
            DocumentScanner { pages in
                isScanning = false
                Task { await model.addScan(pages, store: session.store) }
            }
            .ignoresSafeArea()
            .zoomTransition(from: Self.attachSource, in: attachMenu)
        }
        .sheet(isPresented: $isLinkingMemo) {
            LinkMemoPicker(excluded: Set(model.references + [model.editing?.name].compactMap(\.self))) { model.link($0) }
                .zoomTransition(from: Self.attachSource, in: attachMenu)
        }
        .task { await begin(model) }
    }

    @ViewBuilder
    private func formattingActions(_ model: ComposerModel) -> some View {
        Button { model.format(.taskList) } label: { Image(icon: .listChecks) }
            .accessibilityLabel("Task")
        Button { model.insertTag() } label: { Image(icon: .hash) }
            .accessibilityLabel("Tag")
        // Everything else, bold and lists included, lives in the menu so the bar stays one group
        // with room for the hide-keyboard button on a 402-point phone.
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
        .accessibilityLabel("Format")
    }

    @ViewBuilder
    private func captureActions(_ model: ComposerModel) -> some View {
        Menu {
            Button("Photo Library", icon: .images) { isPickingPhotos = true }
            if CameraPicker.isAvailable {
                Button("Take Photo", icon: .camera) { isTakingPhoto = true }
            }
            if DocumentScanner.isSupported {
                Button("Scan Document", icon: .scanText) { isScanning = true }
            }
            Button("Files", icon: .folder) { isImportingFiles = true }
            Button("Current Location", icon: .locateFixed) { Task { await model.addCurrentLocation() } }
            Button("Link Memo", icon: .link) { isLinkingMemo = true }
        } label: {
            Image(icon: .paperclip)
        }
        .accessibilityLabel("Attach")
        .matchedTransitionSource(id: Self.attachSource, in: attachMenu)
        Button {
            Task { await toggleRecording(model) }
        } label: {
            Image(icon: session.voice.isRecording ? .squareFill : .mic)
                .contentTransition(.symbolEffect(.replace))
        }
        .accessibilityLabel(session.voice.isRecording ? Text("Stop recording") : Text("Record voice memo"))
    }

    // MARK: Lifecycle

    private func begin(_ model: ComposerModel) async {
        // The task runs again when the camera's full-screen cover goes away; that's no new start.
        guard !hasBegun else { return }
        hasBegun = true
        guard case .new(_, _, let record, let voiceMemo, let initialAction) = request.mode else {
            editorFocused = true
            return
        }
        if voiceMemo {
            // The capture bar stopped a recording; its transcript streams in here.
            await waitForTranscript(model)
        } else if record {
            await session.voice.start()
        } else if let initialAction {
            await perform(initialAction, on: model)
        } else {
            editorFocused = true
        }
    }

    private func perform(_ action: ComposerInitialAction, on model: ComposerModel) async {
        switch action {
        case .task:
            if !model.text.isEmpty && !model.text.hasSuffix("\n") {
                model.replaceText(model.text + "\n")
            }
            model.format(.taskList)
            editorFocused = true
        case .photoLibrary:
            isPickingPhotos = true
        case .camera:
            if CameraPicker.isAvailable { isTakingPhoto = true } else { editorFocused = true }
        case .scanDocument:
            if DocumentScanner.isSupported { isScanning = true } else { editorFocused = true }
        case .location:
            editorFocused = true
            await model.addCurrentLocation()
        }
    }

    private func toggleRecording(_ model: ComposerModel) async {
        if session.voice.isRecording {
            await finishRecording(model)
        } else {
            await session.voice.start()
        }
    }

    private func finishRecording(_ model: ComposerModel) async {
        let before = model.text
        guard let recording = await session.voice.stop(client: session.client, online: session.isOnline) else { return }
        apply(recording, to: model, after: before)
    }

    private func waitForTranscript(_ model: ComposerModel) async {
        // A restored draft stays ahead of the transcript.
        let before = model.text
        while session.voice.phase == .transcribing || session.voice.phase == .recording {
            let combined = ComposerModel.joining(session.voice.transcript, to: before)
            if model.text != combined { model.replaceText(combined) }
            try? await Task.sleep(for: .milliseconds(100))
        }
        if let recording = session.voice.lastRecording {
            apply(recording, to: model, after: before)
        }
    }

    private func apply(_ recording: VoiceRecorder.Recording, to model: ComposerModel, after text: String) {
        model.replaceText(ComposerModel.joining(recording.transcript, to: text))
        model.addAudio(recording.file, store: session.store)
        session.voice.reset()
        editorFocused = true
    }

    private func save(_ model: ComposerModel) {
        guard model.save(to: session.store) else { return }
        saved += 1
        dismiss()
    }

    /// Closes the composer; the draft stays for next time.
    private func close(_ model: ComposerModel) {
        session.voice.cancel()
        session.voice.reset()
        model.keepDraft()
        dismiss()
    }

    private func discard(_ model: ComposerModel) {
        session.voice.cancel()
        session.voice.reset()
        model.discard(store: session.store)
        dismiss()
    }
}
