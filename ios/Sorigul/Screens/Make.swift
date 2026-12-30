import PDFKit
import QuickLook
import SwiftUI
import Translation

// MARK: YouTube
struct NewVideo: View {
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Prefs.self) private var prefs
    @Environment(Work.self) private var work
    @State private var link = ""
    @State private var name: String?
    @State private var checking = false
    @State private var setup = Work.Setup()
    @FocusState private var typing: Bool

    var body: some View {
        VStack(spacing: 0) {
            Header("YouTube 업로드")
            ScrollView { VStack(spacing: 0) {
                HStack(spacing: 8) {
                    HStack(spacing: 8) {
                        TextField("", text: $link, prompt: Text("https://").foregroundStyle(Look.faint)).face(16).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().focused($typing).submitLabel(.go).onSubmit(look)
                            .onChange(of: link) { name = nil }.accessibilityLabel("YouTube 링크")
                        if !link.isEmpty { Button { link = "" } label: { Pic("xmark.circle.fill").face(17, .regular, Look.faint) }.buttonStyle(.plain).accessibilityLabel("텍스트 지우기") }
                    }
                    .padding(.horizontal, 16).frame(height: 48).background(Look.well, in: .rect(cornerRadius: 12))
                    Button(action: look) { Group { if checking { Ring() } else { Pic("chevron.left").face(16, .regular, id == nil ? Look.sub : Look.mainInk).scaleEffect(x: -1) } }.frame(width: 48, height: 48).background(id == nil ? Look.well : Look.main, in: .rect(cornerRadius: 12)) }.buttonStyle(Pressed()).disabled(id == nil).accessibilityLabel("링크 확인")
                }
                .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 24)
                if let name, let id {
                    HStack(spacing: 14) {
                        AsyncImage(url: URL(string: "https://i.ytimg.com/vi/\(id)/mqdefault.jpg")) { $0.resizable().scaledToFill() } placeholder: { Look.note }.frame(width: 120, height: 68).clipShape(.rect(cornerRadius: 8))
                        Text(name).face(15, .medium).lineLimit(2); Spacer()
                    }
                    .padding(.horizontal, 16).padding(.bottom, 16)
                }
                Rectangle().fill(Look.ground).frame(height: 10)
                SetupRows(setup: $setup)
                if !prefs.hasKey { Notes(lines: ["YouTube 영상은 구글의 AI가 읽어요. ‘AI 키와 모델’에 무료 키를 넣어야 쓸 수 있어요.", "영상 주소가 구글로 보내져요. 모두에게 공개된 영상만 받아쓸 수 있어요."]).padding(16) }
            } }
            .scrollDismissesKeyboard(.interactively)
            PillButton(title: prefs.hasKey ? "받아쓰기" : "AI 키 넣기", on: !prefs.hasKey || name != nil) {
                guard prefs.hasKey else { nav.go(.ai); return }
                consent(stage, prefs, model: "auto") { _ = work.add(video: "https://www.youtube.com/watch?v=\(id!)", title: name!, setup: setup); nav.back(); stage.say(Work.begun) }
            }
            .foot()
        }
        .background(Look.page.ignoresSafeArea())
        .onAppear { if setup.lang == "ko", setup.form.isEmpty { setup = .init(lang: prefs.lang, people: prefs.showPeople, words: prefs.useWords) } }
    }
    private var id: String? { Video.id(link) }
    /// 영상 이름을 유튜브의 공개 주소에서 받는다.
    private func look() {
        guard let id, !checking else { if self.id == nil, !link.isEmpty { stage.say("YouTube 링크가 맞는지 확인해 주세요") }; return }
        typing = false; checking = true
        Task {
            defer { checking = false }
            let u = URL(string: "https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v=\(id)")!
            guard let (d, r) = try? await URLSession.shared.data(from: u) else { stage.say("인터넷 연결을 확인하고 다시 해 주세요"); return }
            guard (r as? HTTPURLResponse)?.statusCode == 200, let j = try? JSONSerialization.jsonObject(with: d) as? [String: Any], !j.str("title").isEmpty else { stage.say("영상을 찾지 못했어요. 공개된 영상인지 확인해 주세요"); return }
            name = j.str("title")
        }
    }
}

// MARK: 슬라이드
struct NewDeck: View {
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    @Environment(Work.self) private var work
    @State private var topic = ""
    @State private var basket = Basket()
    @State private var lang = "ko"
    @State private var web = true
    @FocusState private var typing: Bool

    var body: some View {
        VStack(spacing: 0) {
            Header("AI 슬라이드")
            ScrollView { VStack(spacing: 0) {
                VStack(spacing: 0) {
                    ZStack(alignment: .topLeading) {
                        TextEditor(text: $topic).face(14).lineSpacing(3.3).scrollContentBackground(.hidden).focused($typing).padding(.horizontal, 10).padding(.vertical, 3)
                            .onChange(of: topic) { if topic.count > 7000 { topic = String(topic.prefix(7000)) } }
                        if topic.isEmpty { Text("어떤 발표를 준비하세요? 주제와 요구 사항을 적어 주세요\n(예) 우리 동네 가게를 소개하는 자료를 5장으로 만들어 줘").face(14, .regular, Look.faint).lineSpacing(3.3).padding(.leading, 15).padding(.top, 11).allowsHitTesting(false) }
                    }
                    .frame(height: 200).hairline(.rect(cornerRadius: 12), typing ? Look.blue : Look.edge)
                    Text("(\(topic.count.formatted())/7,000)").face(12, .regular, Look.faint).frame(maxWidth: .infinity, minHeight: 18, alignment: .trailing).padding(.top, 8).padding(.bottom, 16)
                }
                .padding(.horizontal, 16).padding(.top, 8)
                Rectangle().fill(Look.ground).frame(height: 10)
                PickRow(title: "내 자료 추가", value: "\(basket.ids.count)개") { nav.go(.sources(basket)) }
                PickRow(title: "언어", value: Lang.name(lang)) { stage.sheet { PickSheet(title: "언어", items: Lang.trans, now: lang, big: 16) { lang = $0 } } }
                SwitchRow(title: "웹 검색", note: "주제에 맞는 새 소식을 웹에서도 찾아 넣어요.\n구글 키가 있을 때만 돼요.", height: 56, side: 16, size: 16, on: $web)
            } }
            .scrollDismissesKeyboard(.interactively)
            PillButton(title: "새 슬라이드", on: !topic.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !basket.ids.isEmpty) {
                guard AI.place != .none else { nav.go(.ai); return }
                consent(stage, prefs) { nav.replace(.deck(work.slides(topic: topic, from: basket.ids.compactMap(library.find), lang: lang, web: web))) }
            }
            .foot()
        }
        .background(Look.page.ignoresSafeArea())
        .onAppear { if prefs.first("slides") { stage.cover { Intro(kind: .slides) { prefs.done("slides") } } } }
    }
}

struct SourcesPage: View {
    let basket: Basket
    @Environment(Nav.self) private var nav
    var body: some View { Sources(what: "AI 슬라이드", basket: basket) { nav.back() } }
}

/// 글 16에 값 14, 화살표가 붙는 줄
struct PickRow: View {
    let title: String, value: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 4) { Text(title).face(16); Spacer(); Text(value).face(14, .regular, Look.sub).lineLimit(1); Pic("chevron.right").face(14, .regular, Look.sub).frame(width: 24) }.padding(.horizontal, 16).frame(height: 56).contentShape(.rect)
        }
        .buttonStyle(RowPressed(inset: 4)).accessibilityElement(children: .ignore).accessibilityLabel(title).accessibilityValue(value).accessibilityAddTraits(.isButton)
    }
}

struct DeckView: View {
    let record: Record
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @State private var pages: PDFDocument?
    @State private var at = 0
    @State private var badge = false
    @State private var hide: Task<Void, Never>?
    var body: some View {
        VStack(spacing: 0) {
            Header(title: record.title, center: false) { IconButton("more", "더보기") { stage.sheet { ItemMenu(record: record, first: record.slides.isEmpty ? [] : [("square.and.arrow.down", "PPT 다운로드", { export("pptx") }), ("square.and.arrow.down", "PDF 다운로드", { export("pdf") })], extra: record.slides.allSatisfy { $0.notes.isEmpty } ? [] : [("doc.on.doc", "말할 내용 복사", copy)]) { nav.back() } } } }
            if record.slides.isEmpty { Group { if record.progress != nil { Progress(record: record) } else { Failed(record: record, text: record.failure ?? "슬라이드가 없어요") } }.frame(maxHeight: .infinity) }
            else {
                ZStack(alignment: .topLeading) {
                    Look.note
                    if let pages {
                        Pages(document: pages, moved: { n in
                            // 넘기기를 멈추면 나타나 2초 뒤에 사라진다
                            hide?.cancel()
                            hide = Task {
                                try? await Task.sleep(for: .milliseconds(90)); if Task.isCancelled { return }
                                at = n; withAnimation(.easeInOut(duration: 0.15)) { badge = true }
                                try? await Task.sleep(for: .seconds(2)); if Task.isCancelled { return }
                                withAnimation(.easeInOut(duration: 0.25)) { badge = false }
                            }
                        }, tapped: { n in
                            guard record.slides.indices.contains(n), !record.slides[n].notes.isEmpty else { return }
                            stage.sheet { NotesSheet(n: n + 1, text: record.slides[n].notes) }
                        })
                    }
                    Text("\(at + 1)/\(record.slides.count)").font(Look.font(10.5)).monospacedDigit().foregroundStyle(.white)
                        .padding(.horizontal, 4.5).frame(height: 18).background(.black.opacity(0.5), in: .rect(cornerRadius: 3.5))
                        .padding(.leading, 12).padding(.top, 8).opacity(badge ? 1 : 0).allowsHitTesting(false)
                }
            }
        }
        .background(Look.page.ignoresSafeArea())
        .task(id: record.slides.count) { if !record.slides.isEmpty { pages = PDFDocument(data: data()) } }
    }
    private func copy() { UIPasteboard.general.string = record.slides.enumerated().map { "\($0.offset + 1). \($0.element.title)\n\($0.element.notes)" }.joined(separator: "\n\n"); stage.say("말할 내용을 복사했어요") }
    private func data() -> Data {
        let d = NSMutableData()
        var box = CGRect(x: 0, y: 0, width: 960, height: 540)
        guard let to = CGDataConsumer(data: d), let c = CGContext(consumer: to, mediaBox: &box, nil) else { return Data() }
        for (i, s) in record.slides.enumerated() {
            ImageRenderer(content: SlidePage(slide: s, n: i + 1, cover: i == 0).frame(width: 960, height: 540)).render { _, draw in c.beginPDFPage(nil); draw(c); c.endPDFPage() }
        }
        c.closePDF()
        return d as Data
    }
    private func export(_ type: String) {
        let u = URL.temporaryDirectory.appending(path: Library.safe(record.title) + "." + type)
        do { try (type == "pptx" ? Pptx.write(record.title, record.slides) : data()).write(to: u); FilePicker.share([u]) } catch { stage.say("파일을 만들지 못했어요") }
    }
}

private struct NotesSheet: View {
    let n: Int, text: String
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("\(n)쪽에서 말할 내용").face(18, .semibold)
            ScrollView { Text(text).face(16).lineSpacing(5).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled) }.frame(maxHeight: 320).fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 24).padding(.top, 16).padding(.bottom, 24)
    }
}

/// 쪽을 이어서 넘기고 두 손가락으로 키워 보는 자리.
private struct Pages: UIViewRepresentable {
    let document: PDFDocument
    let moved: (Int) -> Void, tapped: (Int) -> Void
    func makeCoordinator() -> Watch { Watch() }
    func makeUIView(context: Context) -> PDFView {
        let v = PDFView()
        v.displayMode = .singlePageContinuous; v.displayDirection = .vertical
        v.pageBreakMargins = .init(top: 4.5, left: 4.5, bottom: 4.5, right: 4.5); v.pageShadowsEnabled = false
        v.backgroundColor = UIColor(Look.note); v.document = document; v.autoScales = true
        context.coordinator.watch(v)
        DispatchQueue.main.async { v.goToFirstPage(nil) }
        return v
    }
    func updateUIView(_ v: PDFView, context: Context) {
        context.coordinator.moved = moved; context.coordinator.tapped = tapped
        if v.document !== document { v.document = document; v.autoScales = true }
    }
    final class Watch: NSObject, UIGestureRecognizerDelegate {
        var moved: (Int) -> Void = { _ in }, tapped: (Int) -> Void = { _ in }
        private weak var view: PDFView?
        private var seen: NSKeyValueObservation?
        func watch(_ v: PDFView) {
            view = v
            let tap = UITapGestureRecognizer(target: self, action: #selector(tap(_:))); tap.delegate = self; v.addGestureRecognizer(tap)
            guard let s = v.subviews.lazy.compactMap({ $0 as? UIScrollView }).first else { return }
            seen = s.observe(\.contentOffset) { [weak self] s, _ in MainActor.assumeIsolated {
                guard let self, let v = self.view, s.isDragging || s.isDecelerating, let p = v.currentPage, let d = v.document else { return }
                self.moved(d.index(for: p))
            } }
        }
        @objc private func tap(_ g: UITapGestureRecognizer) {
            guard let v = view, let p = v.page(for: g.location(in: v), nearest: false), let d = v.document else { return }
            tapped(d.index(for: p))
        }
        func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith o: UIGestureRecognizer) -> Bool { true }
    }
}

/// 이름 변경 / (더) / 삭제
struct ItemMenu: View {
    let record: Record
    var first: [(String, String, () -> Void)] = []
    var extra: [(String, String, () -> Void)] = []
    var gone: () -> Void = {}
    @Environment(Stage.self) private var stage
    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(first.enumerated()), id: \.offset) { _, e in SheetRow(icon: e.0, title: e.1) { stage.close(then: e.2) } }
            SheetRow(icon: "pencil", title: "이름 변경") { stage.close { stage.dialog { RenameBox(record: record) } } }
            ForEach(Array(extra.enumerated()), id: \.offset) { _, e in SheetRow(icon: e.0, title: e.1) { stage.close(then: e.2) } }
            SheetRow(icon: "trash", title: "삭제", tint: Look.red) { stage.close { stage.dialog { TrashBox(records: [record], done: gone) } } }
        }
        .padding(.top, 8).padding(.bottom, 24)
    }
}

// MARK: 번역
struct NewTrans: View {
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Prefs.self) private var prefs
    @Environment(Work.self) private var work
    @State private var file: URL?
    @State private var from = ""
    @State private var to = ""
    @State private var fetch: TranslationSession.Configuration?
    @State private var waiting = false
    var body: some View {
        VStack(spacing: 0) {
            Header("문서 번역")
            ScrollView { VStack(spacing: 0) {
                VStack(alignment: .leading, spacing: 0) {
                    Notes(lines: ["30만 자, 20MB 까지 번역해요. (pdf, docx, pptx, xlsx, hwpx, csv, srt, txt)", "글이 길수록 시간이 더 걸려요.", "문서의 모양은 그대로 두고 글만 바꿔요.", "문서에 넣은 그림 속의 글자는 옮기지 않아요."], fill: Look.well, gap: 2, round: 16, near: true)
                    if let file {
                        HStack(spacing: 12) { ToolMark(tool: file.pathExtension.lowercased() == "pdf" ? "pdf" : "file", size: 22); Text(file.lastPathComponent).face(15).lineLimit(1); Spacer(); IconButton("xmark", "빼기", size: 13, color: Look.sub) { self.file = nil } }.padding(.leading, 16).frame(height: 56).hairline(.rect(cornerRadius: 16)).padding(.top, 10)
                    } else { PillButton(title: "파일 추가", height: 44) { FilePicker.shared.open(Reader.types) { file = $0 } }.padding(.top, 10) }
                }
                .padding(.horizontal, 16).padding(.top, 8)
                Rectangle().fill(Look.ground).frame(height: 10).padding(.top, 24)
                VStack(alignment: .leading, spacing: 8) {
                    Text("번역 언어 설정").face(14).frame(height: 22)
                    HStack(spacing: 12) {
                        pill("원본 언어", $from)
                        Pic("arrow.right").face(16).frame(width: 20)
                        pill("번역 언어", $to)
                    }
                }
                .padding(.horizontal, 16).padding(.top, 24)
            } }
            PillButton(title: waiting ? "언어 자료를 받는 중" : "번역하기", on: file != nil && !from.isEmpty && !to.isEmpty && !waiting) {
                guard from != to else { stage.say("원본과 다른 언어를 골라 주세요"); return }
                if AI.place == .google { consent(stage, prefs) { start(inside: false) }; return }
                Task {
                    switch await OnDevice.state(from, to) {
                    case .installed: start(inside: true)
                    case .supported:
                        guard OnDevice.roomy else { stage.say("기기의 저장 공간이 모자라 언어 자료를 받을 수 없어요"); return }
                        fetch = .init(source: OnDevice.lang(from), target: OnDevice.lang(to)); waiting = true
                    default: if AI.place == .none { nav.go(.ai) } else { consent(stage, prefs) { start(inside: false) } }
                    }
                }
            }
            .foot()
        }
        .background(Look.page.ignoresSafeArea())
        // 언어 자료가 없으면 애플의 내려받기 창이 뜬다. 다 받으면 바로 번역한다.
        .translationTask(fetch) { session in
            var shut = false
            do { try await session.prepareTranslation() } catch { shut = true }
            guard waiting, !Task.isCancelled else { return }
            // 이미 받는 중이면 창도 오류도 없이 바로 돌아온다. 그때는 아래에서 다 받을 때까지 기다린다.
            let ready = await OnDevice.state(from, to) == .installed
            if ready || shut { settle(ready); return }
            // 받기가 멈춘 채 굳을 수 있으므로(저장 공간이 찼을 때 봄) 끝없이 기다리지 않는다.
            try? await Task.sleep(for: .seconds(300))
            if waiting, !Task.isCancelled { settle(false, "받기가 오래 걸려요. 번역 앱에서 언어를 확인해 주세요") }
        }
        .task(id: waiting) {
            while waiting, !Task.isCancelled {
                try? await Task.sleep(for: .seconds(2))
                if waiting, !Task.isCancelled, await OnDevice.state(from, to) == .installed { settle(true) }
            }
        }
        .onChange(of: from + ">" + to) { waiting = false; fetch = nil }
        .onAppear { if prefs.first("trans") { stage.sheet { TransIntro { prefs.done("trans") } } } }
    }
    private func settle(_ ready: Bool, _ why: String = "언어 자료를 다 받은 뒤에 번역할 수 있어요") {
        guard waiting else { return }
        waiting = false; fetch = nil
        if ready { start(inside: true) } else { stage.say(why) }
    }
    private func start(inside: Bool) {
        guard let file else { return }
        do { nav.replace(.translation(try work.translate(file, from: from, to: to, inside: inside))) } catch { stage.say((error as? Trouble)?.text ?? "이 파일을 열지 못했어요") }
    }
    private func pill(_ t: String, _ v: Binding<String>) -> some View {
        Button { stage.sheet { PickSheet(title: t, items: Lang.trans, now: v.wrappedValue, big: 18) { v.wrappedValue = $0 } } } label: {
            Text(v.wrappedValue.isEmpty ? "선택" : Lang.name(v.wrappedValue)).face(16).frame(maxWidth: .infinity).frame(height: 46).hairline(.capsule).contentShape(.capsule)
        }
        .buttonStyle(Pressed()).accessibilityLabel(t).accessibilityValue(v.wrappedValue.isEmpty ? "선택" : Lang.name(v.wrappedValue))
    }
}

private struct TransIntro: View {
    let seen: () -> Void
    @Environment(Stage.self) private var stage
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("AI 문서 번역").face(20, .semibold).frame(height: 28)
            Text("파일만 올리면 돼요.\n문서의 모양은 그대로 두고 글만 바꿔 드려요.").face(16).lineSpacing(4.9).frame(minHeight: 48).padding(.top, 8)
            Drawing(kind: .papers).frame(maxWidth: .infinity).padding(.vertical, 24)
            PillButton(title: "AI 문서 번역하기") { stage.close() }
        }
        .padding(.horizontal, 24).padding(.top, 20).padding(.bottom, 24).onAppear(perform: seen)
    }
}

struct TransView: View {
    let record: Record
    @State private var plain = false
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    var body: some View {
        let text = record.segments.first?.text ?? "", wide = Self.widths(text)
        VStack(spacing: 0) {
            Header(title: record.title, center: false) {
                if !text.isEmpty { IconButton("doc.on.doc", "전체 복사") { UIPasteboard.general.string = text; stage.say("번역을 모두 복사했어요") }; IconButton("square.and.arrow.up", "내보내기") { share(text) } }
                IconButton("more", "더보기") { stage.sheet { ItemMenu(record: record) { nav.back() } } }
            }
            if text.isEmpty { Group { if record.progress != nil { Progress(record: record) } else { Failed(record: record, text: record.failure ?? "번역한 글이 없어요") } }.frame(maxHeight: .infinity) }
            else if let made, !plain { tabs; MadeDoc(url: made).id(record.updated) }
            else { if made != nil { tabs }; ScrollView { LazyVStack(alignment: .leading, spacing: 12) { ForEach(Array(text.components(separatedBy: "\n").enumerated()), id: \.offset) { line($0.element, wide: wide[$0.offset]) } }.padding(16).padding(.bottom, 40).frame(maxWidth: .infinity, alignment: .leading) } }
        }
        .background(Look.page.ignoresSafeArea())
    }
    /// 원본의 모양을 살려 만든 파일. 한글 문서는 이 기기에서 그려 볼 수 없어 글만 보여 준다
    private var made: URL? {
        guard let u = library.attached(record), FileManager.default.fileExists(atPath: u.path), u.pathExtension == "pdf" || QLPreviewController.canPreview(u as NSURL) else { return nil }
        return u
    }
    private var tabs: some View {
        HStack(spacing: 6) {
            ForEach([false, true], id: \.self) { p in
                Button { plain = p } label: {
                    Text(p ? "글" : "문서").face(15, plain == p ? .semibold : .regular, plain == p ? Look.ink : Look.faint).padding(.horizontal, 6).frame(height: 48)
                        .overlay(alignment: .bottom) { if plain == p { Rectangle().fill(Look.tick).frame(height: 2) } }.contentShape(.rect)
                }
                .buttonStyle(.plain).accessibilityAddTraits(plain == p ? .isSelected : [])
            }
            Spacer()
        }
        .padding(.horizontal, 16).background(alignment: .bottom) { Rectangle().fill(Look.line).frame(height: 1) }
    }
    /// 줄마다 그 줄이 든 표의 칸 수. 표가 아닌 줄은 1
    private static func widths(_ text: String) -> [Int] {
        var out = text.components(separatedBy: "\n").map { $0.count { $0 == "\t" } + 1 }, i = 0
        while i < out.count {
            var j = i; while j < out.count, out[j] > 1 { j += 1 }
            if j > i { let most = out[i..<j].max()!; for k in i..<j { out[k] = most } }
            i = j + 1
        }
        return out
    }
    /// 표의 줄은 칸을 나란히 놓는다. 칸이 많으면 가운뎃점으로 이어 적는다.
    @ViewBuilder private func line(_ s: String, wide: Int) -> some View {
        let some = s.components(separatedBy: "\t"), cells = some + Array(repeating: "", count: max(0, wide - some.count))
        if cells.count > 1, cells.count < 6 {
            HStack(alignment: .top, spacing: 12) { ForEach(cells.indices, id: \.self) { Text(cells[$0]).face(15).lineSpacing(5).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) } }
                .padding(.bottom, 12).overlay(alignment: .bottom) { Rectangle().fill(Look.line).frame(height: 1) }
        } else { Text(cells.filter { !$0.isEmpty }.joined(separator: " · ")).face(15).lineSpacing(5).textSelection(.enabled) }
    }
    @Environment(Library.self) private var library
    /// 원본의 모양을 살려 만든 파일이 있으면 그것을, 자막은 자막 파일로, 표는 쉼표로 나눈 표로, 나머지는 워드 문서로 내보낸다.
    private func share(_ text: String) {
        let from = (record.filename as NSString).pathExtension.lowercased()
        if let made = library.attached(record), FileManager.default.fileExists(atPath: made.path) {
            let u = URL.temporaryDirectory.appending(path: Library.safe(record.title) + "." + made.pathExtension)
            do { try? FileManager.default.removeItem(at: u); try FileManager.default.copyItem(at: made, to: u); FilePicker.share([u]) } catch { stage.say("파일을 만들지 못했어요") }
            return
        }
        let type = from == "srt" ? "srt" : ["csv", "xlsx"].contains(from) ? "csv" : "docx"
        let u = URL.temporaryDirectory.appending(path: Library.safe(record.title) + "." + type)
        do { try (type == "srt" ? Data((text + "\n").utf8) : type == "csv" ? Reader.csv(text) : Docx.write([(record.title, .title), (text, .plain)])).write(to: u, options: .atomic); FilePicker.share([u]) } catch { stage.say("파일을 만들지 못했어요") }
    }
}

/// 만든 문서를 쪽 모양 그대로 보여 준다.
private struct MadeDoc: View {
    let url: URL
    @State private var pdf: PDFDocument?
    var body: some View {
        Group {
            if url.pathExtension != "pdf" { Glance(url: url) } else if let pdf { Pages(document: pdf, moved: { _ in }, tapped: { _ in }) } else { Color.clear }
        }
        .ignoresSafeArea(edges: .bottom).task { if url.pathExtension == "pdf" { pdf = PDFDocument(url: url) } }
    }
}
private struct Glance: UIViewControllerRepresentable {
    let url: URL
    func makeCoordinator() -> One { One(url) }
    func makeUIViewController(context: Context) -> QLPreviewController { let v = QLPreviewController(); v.dataSource = context.coordinator; return v }
    func updateUIViewController(_ v: QLPreviewController, context: Context) {}
    final class One: NSObject, QLPreviewControllerDataSource {
        let url: URL
        init(_ u: URL) { url = u }
        func numberOfPreviewItems(in c: QLPreviewController) -> Int { 1 }
        func previewController(_ c: QLPreviewController, previewItemAt i: Int) -> any QLPreviewItem { url as NSURL }
    }
}

// MARK: 목록들
private struct ItemRow: View {
    let record: Record
    @Environment(Nav.self) private var nav
    @Environment(Stage.self) private var stage
    var body: some View {
        Button { nav.go(record.route) } label: {
            if record.kind == .slides {
                HStack(spacing: 13) {
                    Group { if let s = record.slides.first { SlidePage(slide: s, n: 1, cover: true) } else { Look.note.overlay(ToolMark(tool: "slides", size: 24)) } }.frame(width: 119, height: 67).clipShape(.rect(cornerRadius: 12))
                    VStack(alignment: .leading, spacing: 4) { Text(record.title).face(14, .medium).lineLimit(2).multilineTextAlignment(.leading).frame(minHeight: 20); state }
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 16).frame(height: 76).contentShape(.rect)
            } else {
                HStack(spacing: 0) {
                    VStack(alignment: .leading, spacing: 4) { Text(record.title).face(14, .medium).lineLimit(1).frame(height: 20); state }.padding(.leading, 16)
                    Spacer(minLength: 0)
                    Button { menu() } label: { Pic("more").face(18.6, .regular, Look.faint).frame(width: 44, height: 44).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("더보기").padding(.trailing, 12)
                }
                .frame(height: 66).hairline(.rect(cornerRadius: 16)).contentShape(.rect).padding(.horizontal, 18)
            }
        }
        .buttonStyle(RowPressed()).onLongPress { menu() }
    }
    private func menu() { stage.sheet { ItemMenu(record: record) } }
    @ViewBuilder private var state: some View {
        if record.progress != nil { HStack(spacing: 6) { Ring(size: 10); Text(record.stage).face(13, .regular, Look.blueText) }.frame(height: 18) } else if record.failure != nil { Text("확인이 필요해요").face(13, .regular, Look.red).frame(height: 18) } else { Text(dayText(record.created)).face(record.kind == .slides ? 13 : 12, .regular, Look.sub).frame(height: 18) }
    }
}

/// 목록을 처음 볼 때 한 번 나오는 안내: 길게 누르면 메뉴가 나온다
private struct HoldTip: View {
    let done: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("작업을 정리하고 싶으세요?").face(16, .semibold).frame(height: 24)
            Text("항목을 길게 누르거나 더보기(⋮)를 누르면 메뉴가 나와요").face(14, .regular, Look.sub).lineLimit(1).minimumScaleFactor(0.8).frame(height: 20).padding(.top, 2)
            Color.white.frame(height: 72).overlay {
                VStack(alignment: .leading, spacing: 8) { Capsule().fill(Color(hex: 0xDDE1E8)).frame(width: 150, height: 12); Capsule().fill(Color(hex: 0xEDEFF3)).frame(width: 96, height: 9) }
                    .padding(.horizontal, 14).frame(width: 190, height: 52, alignment: .leading).background(Color(hex: 0xF7F8FA), in: .rect(cornerRadius: 10))
                    .overlay(alignment: .trailing) { ZStack { Circle().fill(Color(hex: 0x2F9E63).opacity(0.22)).frame(width: 34); Circle().strokeBorder(Color(hex: 0x2F9E63), lineWidth: 2).frame(width: 22); Pic("hand.point.up.left.fill").font(.system(size: 22)).foregroundStyle(Color(hex: 0xE8A97C)).offset(x: 12, y: 13) }.offset(x: 4) }
            }
            .clipShape(.rect(cornerRadius: 12)).padding(.top, 12).accessibilityHidden(true)
            PillButton(title: "확인", height: 44, action: done).padding(.top, 20)
        }
        .padding(.horizontal, 20).padding(.top, 16).padding(.bottom, 20).background(Look.well, in: .rect(cornerRadius: 16)).padding(.horizontal, 16)
    }
}

struct PDFList: View {
    @State private var sort = Sort.made
    @State private var up = false
    @Environment(Library.self) private var library
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Prefs.self) private var prefs
    @Environment(Work.self) private var work
    var body: some View {
        let items = sort.of(library.kind(.pdf), up), start = Start(stage: stage, nav: nav, library: library, prefs: prefs, work: work)
        VStack(spacing: 0) {
            Header(title: "PDF 분석") { if !items.isEmpty { IconButton("plus", "PDF 추가") { start(.pdf) } } }
            SortButton(sort: $sort, up: $up).padding(.trailing, 16)
            if items.isEmpty { Empty(icon: "doc.text.fill", title: "보드가 비어있어요", detail: "PDF에서 궁금한 내용을 물어보고\n원하는 정보를 찾아보세요", button: "PDF 분석", plus: true) { start(.pdf) } }
            else { ScrollView { LazyVStack(spacing: 12) { ForEach(items) { r in BoardCard(record: r) { stage.sheet { BoardMenu(record: r) } }.onTapGesture { nav.go(r.route) } } }.padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 150) }.askAware() }
        }
        .background(Look.ground.ignoresSafeArea())
    }
}

private struct ItemList: View {
    let kind: Record.Kind, title: String, icon: String, empty: String, detail: String, button: String
    var plus = true
    let to: Route
    @Environment(Library.self) private var library
    @Environment(Nav.self) private var nav
    @Environment(Prefs.self) private var prefs
    var body: some View {
        let items = library.kind(kind), tip = "hold-" + kind.rawValue
        VStack(spacing: 0) {
            Header(title: title, center: !items.isEmpty, lead: 4) { if !items.isEmpty || kind == .slides { IconButton("plus", "새로 만들기") { nav.go(to) } } }
            if items.isEmpty { Empty(icon: icon, title: empty, detail: detail, button: button, plus: plus) { nav.go(to) } }
            else { ScrollView { LazyVStack(spacing: kind == .slides ? 0 : 8) { if prefs.first(tip) { HoldTip { withAnimation(.easeInOut(duration: 0.25)) { prefs.done(tip) } }.padding(.bottom, kind == .slides ? 20 : 8) }; ForEach(items) { ItemRow(record: $0) } }.padding(.top, 8).padding(.bottom, 150) }.askAware() }
        }
        .background(Look.page.ignoresSafeArea())
    }
}
struct QuizList: View { var body: some View { ItemList(kind: .quiz, title: "AI 퀴즈", icon: "checkmark.square.fill", empty: "퀴즈 목록이 비어있어요", detail: "내 자료를 추가하고 퀴즈를 생성해 보세요", button: "내 자료 추가", to: .newQuiz) } }
struct DeckList: View { var body: some View { ItemList(kind: .slides, title: "AI 슬라이드", icon: "rectangle.fill.on.rectangle.fill", empty: "슬라이드가 비어있어요", detail: "주제나 내 자료로 발표 자료를 만들어 보세요", button: "새 슬라이드", to: .newDeck) } }
struct TransList: View { var body: some View { ItemList(kind: .trans, title: "AI 문서 번역", icon: "character.bubble.fill", empty: "번역된 문서가 없어요", detail: "원하는 파일을 다른 말로 번역해 보세요", button: "문서 번역하기", plus: false, to: .newTranslation) } }
