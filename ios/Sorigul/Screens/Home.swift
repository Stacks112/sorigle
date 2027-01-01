import Combine
import SwiftUI
import UniformTypeIdentifiers

/// 새로 만드는 여덟 가지
enum Maker: String, CaseIterable, Identifiable {
    case record, file, youtube, pdf, slides, quiz, trans, chat
    var id: String { rawValue }
    var long: String { ["record": "녹음 받아쓰기", "file": "파일 받아쓰기", "youtube": "YouTube 링크", "pdf": "PDF 요약·분석", "slides": "슬라이드 만들기", "quiz": "퀴즈 만들기", "trans": "문서 번역하기", "chat": "AI 채팅하기"][rawValue]! }
    var short: String { ["record": "녹음", "file": "파일", "youtube": "YouTube", "pdf": "PDF", "slides": "AI 슬라이드", "quiz": "AI 퀴즈", "trans": "문서 번역", "chat": "AI 채팅"][rawValue]! }
}

@MainActor struct Start {
    let stage: Stage, nav: Nav, library: Library, prefs: Prefs, work: Work

    func callAsFunction(_ m: Maker) {
        switch m {
        case .record: stage.cover { RecordScreen() }
        case .file:
            if prefs.first("file") { stage.dialog { FileTip { pickSound() } } } else { pickSound() }
        case .youtube: nav.go(.youtube)
        case .pdf: pickPDF()
        case .slides: nav.go(.newDeck)
        case .quiz: nav.go(.newQuiz)
        case .trans: nav.go(.newTranslation)
        case .chat: nav.go(.room(prefs.model, nil))
        }
    }

    /// 소리·영상을 고른다. upload 가 있으면 거기에 더 넣는다.
    func pickSound(into upload: Upload? = nil) {
        FilePicker.shared.openMany(upload == nil ? [.audio, .movie, .json] : [.audio, .movie]) { urls in
            if let url = urls.first, url.pathExtension.lowercased() == "json" {
                if let d = try? Data(contentsOf: url), let r = library.importFile(d) { nav.go(.record(r)) } else { stage.say("소리글 기록 파일이 아니에요") }
                return
            }
            let sounds = urls.filter { $0.pathExtension.lowercased() != "json" }
            let to = upload ?? Upload([])
            if !to.add(sounds) { stage.say("한 번에 \(Upload.most)개까지 넣을 수 있어요") }
            if upload == nil { nav.go(.upload(to)) }
        }
    }
    func pickPDF() {
        FilePicker.shared.open([.pdf]) { url in
            do { nav.go(.record(try work.add(pdf: url))) } catch { stage.say((error as? Trouble)?.text ?? "이 PDF 파일을 열지 못했어요") }
        }
    }
}

/// 애플의 파일 고르는 창. 고른 파일은 앱 안에 복사된 것이다.
@MainActor final class FilePicker: NSObject, UIDocumentPickerDelegate {
    static let shared = FilePicker()
    private var done: (([URL]) -> Void)?
    func open(_ types: [UTType], done: @escaping (URL) -> Void) { show(types, false) { if let u = $0.first { done(u) } } }
    func openMany(_ types: [UTType], done: @escaping ([URL]) -> Void) { show(types, true) { if !$0.isEmpty { done($0) } } }
    private func show(_ types: [UTType], _ many: Bool, _ done: @escaping ([URL]) -> Void) {
        self.done = done
        let v = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
        v.allowsMultipleSelection = many
        v.delegate = self
        FilePicker.top?.present(v, animated: true)
    }
    func documentPicker(_ c: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { let d = done; done = nil; d?(urls) }
    func documentPickerWasCancelled(_ c: UIDocumentPickerViewController) { done = nil }

    static var top: UIViewController? {
        var v = UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first?.rootViewController
        while let next = v?.presentedViewController { v = next }
        return v
    }
    static func share(_ items: [Any]) {
        guard let top else { return }
        let v = UIActivityViewController(activityItems: items, applicationActivities: nil)
        v.popoverPresentationController?.sourceView = top.view
        v.popoverPresentationController?.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 1, height: 1)
        v.popoverPresentationController?.permittedArrowDirections = []
        top.present(v, animated: true)
    }
}

extension Stage {
    /// 고른 파일의 글을 넘긴다. 스캔한 PDF 는 기기 안에서 글자를 읽느라 걸려서 그렇게 알린다.
    func read(_ u: URL, _ got: @escaping (String) -> Void) {
        func fail(_ e: any Error) { say((e as? Trouble)?.text ?? "이 파일을 열지 못했어요") }
        let scan = Reader.scanned(u)
        guard scan || Reader.thick(u) else { do { got(try Reader.text(u)) } catch { fail(error) }; return }
        say(scan ? "스캔한 문서라 글자를 읽고 있어요" : "쪽이 많은 문서라 글자를 읽고 있어요")
        Task { do { got(try await Reader.read(u)) } catch { fail(error) } }
    }
}

private struct FileTip: View {
    let go: () -> Void
    @Environment(Stage.self) private var stage
    @Environment(Prefs.self) private var prefs
    var body: some View {
        AskBox(title: "파일 위치 안내", message: "음성 메모나 다른 앱에 있는 녹음은\n‘공유 → 파일에 저장’을 먼저 해 주세요.\n그러면 다음 화면에서 고를 수 있어요.", no: "다시 보지 않기", yes: "확인", onNo: { prefs.done("file"); go() }, onYes: go)
    }
}

/// 스페이스 이름 앞 두 글자를 넣은 네모
struct SpaceMark: View {
    let size: CGFloat
    @Environment(Prefs.self) private var prefs
    var body: some View {
        RoundedRectangle(cornerRadius: size * 0.27).fill(Color(hex: 0x2F9E63)).frame(width: size, height: size)
            .overlay(Text(prefs.space.prefix(2)).font(Look.font(size * 0.43, .semibold)).foregroundStyle(.white))
    }
}

struct Home: View {
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    @Environment(Work.self) private var work

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Banners().padding(.top, 40)
                ScrollView(.horizontal) {
                    HStack(spacing: 8) {
                        ForEach(Maker.allCases.filter { !prefs.hidden.contains($0.rawValue) }) { m in
                            Button { start(m) } label: {
                                VStack(alignment: .leading, spacing: 8) { ToolMark(tool: m.rawValue, size: 18); Text(m.long).face(15, .medium) }
                                    .padding(.horizontal, 16).frame(height: 70).hairline(.rect(cornerRadius: 16)).contentShape(.rect)
                            }
                            .buttonStyle(Pressed())
                        }
                        Button { stage.sheet { HomeSetup() } } label: { Pic("gearshape").face(18).frame(width: 44, height: 44).hairline(.circle).contentShape(.circle) }.buttonStyle(Pressed()).accessibilityLabel("홈 사용자 지정").padding(.leading, 8)
                    }
                    .padding(.leading, 16).padding(.trailing, 24)
                }
                .scrollIndicators(.hidden).modifier(EdgeFade()).padding(.top, 24)
                Text("최근 작업 내역").face(16, .bold).padding(.horizontal, 16).padding(.top, 28).padding(.bottom, 1.5)
                if recent.isEmpty {
                    VStack(spacing: 6) {
                        Text("아직 작업한 내역이 없어요").face(15, .medium)
                        Text("녹음하거나 파일을 올리면 여기에 모여요").face(13, .regular, Look.sub)
                    }
                    .frame(maxWidth: .infinity).frame(height: 160)
                }
                LazyVStack(spacing: 8) {
                    ForEach(recent) { r in
                        Button { nav.go(r.route) } label: { RecentRow(record: r) }.buttonStyle(Pressed())
                            .onLongPress { stage.sheet { BoardMenu(record: r) } }
                    }
                    if library.alive.count > recent.count {
                        Button { nav.tab = .work } label: { Text("내 작업 더보기").face(15, .medium).padding(.horizontal, 20).frame(height: 44).background(Look.note, in: .capsule) }.buttonStyle(Pressed())
                    }
                }
                .padding(.horizontal, 16).padding(.top, 16)
            }
            .padding(.bottom, 150)
        }
        .contentMargins(.top, -20, for: .scrollContent).topBar { top }.scrollEdgeEffectStyle(.hard, for: .top).askAware(.home)
        .background(Look.page.ignoresSafeArea())
    }
    /// 내리면 뒤로 지나가는 내용이 흐리게 비치는 위 줄
    private var top: some View {
        HStack(spacing: 0) {
            Button { stage.sheet { SpaceSheet() } } label: {
                HStack(spacing: 8.8) {
                    SpaceMark(size: 30)
                    Text(prefs.space).face(18, .bold).lineLimit(1)
                    Pic("chevron.down").face(13.5, .medium).padding(.leading, 2)
                }
                .padding(.leading, 9).frame(height: 48).frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityLabel("스페이스 선택")
            IconButton("bell", "알림") { nav.go(.notices) }
                .overlay(alignment: .topLeading) { if library.notices.contains(where: { $0.ended > prefs.looked }) { Circle().fill(Look.dot).frame(width: 5, height: 5).offset(x: 33, y: 12).allowsHitTesting(false).accessibilityHidden(true) } }
            IconButton("calendar", "캘린더") { stage.sheet { ScheduleSheet() } }
        }
        .padding(.leading, 16).padding(.trailing, 4).containerCornerOffset(.leading, sizeToFit: true).frame(height: 56)
    }
    private var recent: [Record] { Array(library.alive.sorted { $0.updated > $1.updated }.prefix(10)) }
    private var start: Start { Start(stage: stage, nav: nav, library: library, prefs: prefs, work: work) }
}

extension View {
    /// 길게 누르면 판이 열린다. 짧게 누르는 것과 밀기를 막지 않는다.
    func onLongPress(_ action: @escaping () -> Void) -> some View {
        simultaneousGesture(LongPressGesture(minimumDuration: 0.45).onEnded { _ in UIImpactFeedbackGenerator(style: .medium).impactOccurred(); action(); Finger.spent = true })
    }
}

extension Record {
    var route: Route {
        switch kind { case .quiz: .quiz(self); case .slides: .deck(self); case .trans: .translation(self); default: .record(self) }
    }
    var tool: String { ["record": "record", "file": "file", "youtube": "youtube", "pdf": "pdf", "quiz": "quiz", "slides": "slides", "trans": "trans"][kind.rawValue]! }
    var kindName: String { ["record": "녹음", "file": "파일", "youtube": "YouTube", "pdf": "PDF", "quiz": "AI 퀴즈", "slides": "AI 슬라이드", "trans": "문서 번역"][kind.rawValue]! }
    var kindIcon: String { ["record": "mic.fill", "file": "doc.clip", "youtube": "play.rectangle.fill", "pdf": "doc.fill", "quiz": "checkmark.square.fill", "slides": "rectangle.fill.on.rectangle.fill", "trans": "character.bubble.fill"][kind.rawValue]! }
}

private struct RecentRow: View {
    let record: Record
    var body: some View {
        HStack(spacing: 16) {
            Pic(record.kindIcon).face(12, .medium).frame(width: 30, height: 30).background(Look.well, in: .circle)
            VStack(alignment: .leading, spacing: 7) {
                Text(record.title).face(15, .medium).lineLimit(1)
                if record.progress != nil { Text(record.stage).face(12, .regular, Look.blueText) }
                else if record.failure != nil { Text("확인이 필요해요").face(12, .regular, Look.red) }
                else { Text(dayText(record.created)).face(12, .regular, Look.dim) }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12).frame(height: 66).hairline(.rect(cornerRadius: 16), Look.rim).contentShape(.rect)
    }
}

/// 6초마다 한 칸씩 넘어가는 알림 카드. 소리글 쓰는 법을 알려 준다.
private struct Banners: View {
    private struct Item { let tag: String, title: String, icon: String, from: UInt32, to: UInt32, dark: Bool, go: Route? }
    private var items: [Item] { (Keen.able && !prefs.keen ? [Self.keen] : []) + Self.usual }
    private static let keen = Item(tag: "추천", title: "받아쓰기 모델을 내려받으면\n더 정확하게 받아써요", icon: "waveform", from: 0xDFF3F6, to: 0xBFE3EA, dark: false, go: .sharp)
    private static let usual = [
        Item(tag: "안심", title: "녹음은 이 기기 안에만\n두고 받아써요", icon: "lock.shield.fill", from: 0xE4F4EA, to: 0xC9E9D6, dark: false, go: .privacy),
        Ours.sums ? Item(tag: "시작", title: "한 달에 1시간까지\nAI 요약을 무료로 써 보세요", icon: "sparkles", from: 0xE3EDFF, to: 0xC5DBFF, dark: false, go: .plans)
            : Item(tag: "시작", title: "구글의 무료 키를 넣고\n요약과 질문을 써 보세요", icon: "key.fill", from: 0xE3EDFF, to: 0xC5DBFF, dark: false, go: .ai),
        Item(tag: "도움", title: "자주 쓰는 말을 단어장에\n넣으면 더 정확해요", icon: "character.book.closed.fill", from: 0x20253A, to: 0x2B3560, dark: true, go: .words),
        Item(tag: "학습", title: "강의를 받아쓰고\n퀴즈로 복습해 보세요", icon: "checklist", from: 0xFBEADB, to: 0xF6D5B8, dark: false, go: .newQuiz),
        Item(tag: "도움", title: "윈도우와 안드로이드의\n소리글 기록도 열려요", icon: "arrow.left.arrow.right.circle.fill", from: 0xEFE8FF, to: 0xD9CBFF, dark: false, go: .guide),
    ]
    @Environment(Nav.self) private var nav
    @Environment(Prefs.self) private var prefs
    @State private var at: Int? = 510   // 카드가 다섯이든 여섯이든 첫 카드에서 시작한다
    @State private var dragging = false
    private let clock = Timer.publish(every: 6, on: .main, in: .common).autoconnect()

    var body: some View {
        GeometryReader { g in
            let wide = min(328, g.size.width - 48)
            ScrollView(.horizontal) {
                LazyHStack(spacing: 8) {
                    let items = items
                    ForEach(0..<1000, id: \.self) { i in card(items[i % items.count], i % items.count + 1, now: i == at).frame(width: wide, height: 78) }
                }
                .scrollTargetLayout()
            }
            .scrollTargetBehavior(.viewAligned).scrollPosition(id: $at, anchor: .center).scrollIndicators(.hidden)
            .safeAreaPadding(.horizontal, (g.size.width - wide) / 2)
            .onScrollPhaseChange { _, new in dragging = new == .interacting }
        }
        .frame(height: 78)
        .onReceive(clock) { _ in
            guard !dragging, nav.tab == .home, nav.path.isEmpty, !UIAccessibility.isReduceMotionEnabled, let i = at else { return }
            if i > 900 { at = 510 + i % items.count } else { withAnimation(Move.banner) { at = i + 1 } }
        }
    }

    private func card(_ b: Item, _ n: Int, now: Bool) -> some View {
        Button { if let r = b.go { nav.go(r) } } label: {
            HStack {
                Text(b.title).font(Look.font(15, .semibold)).lineSpacing(4).multilineTextAlignment(.leading).foregroundStyle(b.dark ? .white : Color(hex: 0x17181A))
                Spacer()
                Pic(b.icon).font(.system(size: 36)).symbolRenderingMode(.hierarchical).foregroundStyle(b.dark ? Color(hex: 0x9FB8FF) : Color(hex: 0x3A5A8C)).padding(.trailing, 26)
            }
            .padding(.leading, 20).padding(.top, 8).frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(LinearGradient(colors: [Color(hex: b.from), Color(hex: b.to)], startPoint: .topLeading, endPoint: .bottomTrailing))
            .overlay(alignment: .topLeading) {
                Text(b.tag).font(Look.font(11, .medium)).foregroundStyle(.white).padding(.horizontal, 8).padding(.vertical, 2.5)
                    .background(b.dark ? Color(hex: 0x4C8BFF) : Color(hex: 0x17181A), in: UnevenRoundedRectangle(bottomLeadingRadius: 5, bottomTrailingRadius: 5)).padding(.leading, 20)
            }
            .overlay(alignment: .bottomTrailing) { Text("\(n)/\(items.count)").font(Look.font(11)).foregroundStyle(.white).padding(.horizontal, 8).padding(.vertical, 3).background(.black.opacity(0.45), in: .capsule).padding(8).opacity(now ? 1 : 0) }
            .clipShape(.rect(cornerRadius: 14))
        }
        .buttonStyle(Pressed())
    }
}

struct NewSheet: View {
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    @Environment(Work.self) private var work
    var body: some View {
        VStack(spacing: 22) {
            Text("새로 만들기").face(18, .semibold).frame(height: 28)
            // 늦게 그리는 격자는 판이 내려가기 시작하면 칸이 먼저 사라진다
            Grid(horizontalSpacing: 8, verticalSpacing: 8) {
                ForEach(0..<3, id: \.self) { r in GridRow { ForEach(0..<3, id: \.self) { c in if r * 3 + c < Maker.allCases.count { let m = Maker.allCases[r * 3 + c]
                    Button { let start = Start(stage: stage, nav: nav, library: library, prefs: prefs, work: work); stage.close { start(m) } } label: {
                        VStack(spacing: 14.5) { ToolMark(tool: m.rawValue, size: 24, quiet: true); Text(m.short).face(12, .medium) }.padding(.bottom, 2)
                            .frame(maxWidth: .infinity).frame(height: 78).hairline(.rect(cornerRadius: 16)).contentShape(.rect)
                    }
                    .buttonStyle(Pressed())
                } else { Color.clear.frame(height: 1) } } } }
            }
        }
        .padding(.horizontal, 24).padding(.top, 14).padding(.bottom, 32)
    }
}

private struct HomeSetup: View {
    @Environment(Prefs.self) private var prefs
    var body: some View {
        VStack(spacing: 0) {
            Text("홈 사용자 지정").face(18, .bold).frame(height: 24).padding(.top, 15).padding(.bottom, 13)
            ForEach(Maker.allCases) { m in
                HStack(spacing: 10) {
                    Text(m.short).face(16)
                    Spacer()
                    Switch(m.short, on: Binding { !prefs.hidden.contains(m.rawValue) } set: { on in if on { prefs.hidden.removeAll { $0 == m.rawValue } } else { prefs.hidden.append(m.rawValue) } })
                }
                .padding(.leading, 24).padding(.trailing, 23).frame(height: 48)
            }
        }
        .padding(.bottom, 24)
    }
}

private struct SpaceSheet: View {
    @Environment(Stage.self) private var stage
    @Environment(Prefs.self) private var prefs
    @Environment(Nav.self) private var nav
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("스페이스").face(18, .semibold).frame(height: 28).padding(.leading, 24).padding(.top, 12).padding(.bottom, 12)
            Button { stage.close() } label: {
                HStack(spacing: 13) {
                    SpaceMark(size: 38)
                    VStack(alignment: .leading, spacing: 4) { Text(prefs.space).face(15, .semibold); Text("이 기기에만 저장").face(13, .regular, Look.sub) }
                    Spacer()
                    Pic("checkmark").face(16, .medium).padding(.trailing, 4)
                }
                .padding(.horizontal, 25).frame(height: 66).contentShape(.rect)
            }
            .buttonStyle(RowPressed())
            Text("스페이스 이름은 더보기의 일반에서 바꿀 수 있어요").face(13, .regular, Look.sub).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).frame(height: 42).background(Look.well, in: .rect(cornerRadius: 12)).padding(.horizontal, 24).padding(.top, 12)
        }
        .padding(.bottom, 36)
    }
}

private struct ScheduleSheet: View {
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    var body: some View {
        VStack(spacing: 22) {
            Text("내 일정").face(18, .semibold).frame(height: 28)
            HStack(spacing: 8) {
                card("alarm.fill", 0xE5554C, "시간표", "시간표를 넣고\n수업 시작 전 알림 받기", false) { nav.go(.lessons) }
                card("calendar", 0xE5554C, "캘린더", "캘린더를 연결하고\n일정에서 바로 녹음하기", true) { nav.go(.calendar) }
            }
        }
        .padding(.horizontal, 24).padding(.top, 14).padding(.bottom, 48)
    }
    private func card(_ icon: String, _ tint: UInt32, _ title: String, _ about: String, _ new: Bool, _ go: @escaping () -> Void) -> some View {
        Button { stage.close(then: go) } label: {
            VStack(spacing: 0) {
                Pic(icon).font(.system(size: 18)).foregroundStyle(Color(hex: tint)).frame(height: 24).padding(.top, 12)
                Text(title).face(13, .medium).frame(height: 20).padding(.top, 7)
                Text(about).face(11, .regular, Look.sub).multilineTextAlignment(.center).lineSpacing(1).padding(.top, 3)
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity).frame(height: 106).hairline(.rect(cornerRadius: 16)).contentShape(.rect)
            .overlay(alignment: .top) { if new { Text("NEW").font(Look.font(10, .semibold)).foregroundStyle(.white).padding(.horizontal, 8).frame(height: 18).background(Color(hex: 0xEF3E6E), in: .capsule).offset(y: -10) } }
        }
        .buttonStyle(Pressed()).accessibilityLabel(title)
    }
}
