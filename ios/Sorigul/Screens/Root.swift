import SwiftUI

enum Route: Hashable {
    case boards(BoardList), record(Record), recordMore(Record), download(Record), forms(Record), people(Record, Int), edit(Record, Int)
    case pdfs, quizzes, decks, translations, deck(Record), quiz(Record), play(Record, String), pickBoards(Basket, Bool), sources(Basket), translation(Record)
    case upload(Upload), youtube, newDeck, newQuiz, newTranslation, room(String, String?), rooms(String)
    case notices, noticeSetup, features, lessons, newLesson(Lesson?), calendar, words, autoName, persons, person(Person?), links, sharp, privacy, network, storage, ai, plans, space, about, terms, credits, guide, spread
    var hidesBar: Bool {
        switch self { case .boards, .pdfs, .quizzes, .decks, .translations: false; default: true }
    }
}

enum BoardList: Hashable {
    case all, star, folder(String), trash
    var name: String { switch self { case .all: "전체 보드"; case .star: "중요 보드"; case .folder(let f): f.isEmpty ? Library.base : f; case .trash: "휴지통" } }
}

@MainActor @Observable final class Nav {
    enum Tab: Int, CaseIterable { case home, work, chat, more }
    var tab = Tab.home
    var paths: [Tab: [Route]] = [:] { didSet { if oldValue != paths { settle(); seen() } } }
    struct Jump: Equatable { var id: String, at: Double }
    var jump: Jump?                 // 답의 시각 표시를 누르면 그 기록의 그 자리로 간다
    var picking = false             // 보드를 고르는 동안에는 탭 막대가 숨는다
    var moving = false
    /// 맨 위에서 내려와 있는 화면들. 거기서는 묻기 단추가 동그랗게 줄어든다.
    var low: [String: Bool] = [:]
    func spot(_ t: Tab? = nil) -> String { t.map { "\($0.rawValue)/0" } ?? "\(tab.rawValue)/\(path.count)" }

    var path: [Route] { paths[tab] ?? [] }
    var barHidden: Bool { picking || (path.last?.hidesBar ?? false) }
    /// 묻기 단추가 보이는 화면인가 (휴지통과 설정에는 없다)
    var askShown: Bool {
        if picking || moving { return false }
        switch path.last { case nil: return tab != .more; case .boards(.trash): return false; case .boards, .pdfs, .quizzes, .decks, .translations: return true; default: return false }
    }

    func go(_ r: Route) {
        if Finger.spent { return }
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        paths[tab, default: []].append(r)
    }
    func back(_ n: Int = 1) { let have = paths[tab]?.count ?? 0; paths[tab]?.removeLast(min(n, have)) }
    func replace(_ r: Route) { if paths[tab]?.isEmpty == false { paths[tab]![paths[tab]!.count - 1] = r } else { go(r) } }
    /// 위에 쌓인 화면 몇 장을 걷고 새 화면을 연다.
    func swap(_ n: Int, _ r: Route) { var p = paths[tab] ?? []; p.removeLast(min(n, p.count)); p.append(r); paths[tab] = p }
    func home() { paths[tab] = [] }

    /// 지금 보고 있는 기록의 "준비됐어요", "끊겼어요" 알림을 치운다
    func seen() {
        switch path.last { case .record(let r), .quiz(let r), .deck(let r), .translation(let r): Bell.clear(r.id); default: break }
    }

    @ObservationIgnored private var stopping: Task<Void, Never>?
    private func settle() {
        moving = true
        stopping?.cancel()
        stopping = Task { try? await Task.sleep(for: .milliseconds(520)); if !Task.isCancelled { moving = false } }
    }
}

struct Root: View {
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Prefs.self) private var prefs
    @Environment(Library.self) private var library
    @Environment(Work.self) private var work

    @Environment(\.horizontalSizeClass) private var size
    var body: some View {
        ZStack(alignment: .bottom) {
            // 자판이 올라와도 뒤 화면과 탭 막대는 제자리에 있고, 위에 뜬 창만 비켜선다
            ZStack(alignment: .bottom) {
                ForEach(Nav.Tab.allCases, id: \.self) { tab in
                    NavigationStack(path: Binding { nav.paths[tab] ?? [] } set: { nav.paths[tab] = $0 }) {
                        Group {
                            switch tab { case .home: Home(); case .work: WorkTab(); case .chat: ChatTab(); case .more: MoreTab() }
                        }
                        .toolbar(.hidden, for: .navigationBar)
                        .navigationDestination(for: Route.self) { Page(route: $0).toolbar(.hidden, for: .navigationBar).navigationBarBackButtonHidden() }
                    }
                    .opacity(nav.tab == tab ? 1 : 0).allowsHitTesting(nav.tab == tab).accessibilityHidden(nav.tab != tab)
                }
                if nav.askShown {
                    HStack { Spacer(); AskButton(slim: nav.low[nav.spot()] ?? false) { stage.sheet(tall: true) { AskSheet(record: nil) } } }
                        .padding(.trailing, 20).padding(.bottom, size == .compact ? 94 : 77)   // 좁은 화면에서는 탭 막대 위로 올린다
                        .transition(.identity)
                }
                if !nav.barHidden { VStack(spacing: 0) { Spacer(minLength: 0); Bar() }.ignoresSafeArea(edges: .bottom).transition(.opacity) }
            }
            .ignoresSafeArea(.keyboard, edges: .bottom)
            StageView()
        }
        .animation(.easeOut(duration: 0.18), value: nav.barHidden)
        .tint(Look.blueText)
        .onAppear { dress(); stage.plans = { stage.close { nav.go(.plans) } } }
        .onChange(of: prefs.theme) { dress() }
        .onChange(of: library.saveError) { if let e = library.saveError { stage.say(e) } }
        .onChange(of: work.trouble) { if let e = work.trouble { work.trouble = nil; stage.dialog { if Ours.sums, !prefs.hasKey, !Ours.left.plus, e.contains("구글 키를 넣으면") { AskBox(title: "잠시만요", message: e, no: "닫기", yes: "요금제 보기") { nav.go(.plans) } } else { AskBox(title: "잠시만요", message: e, no: "닫기", yes: "확인") {} } } } }
    }

    private func dress() {
        for case let s as UIWindowScene in UIApplication.shared.connectedScenes { for w in s.windows { w.overrideUserInterfaceStyle = prefs.theme.style; Finger.watch(w) } }
    }
}

private struct Page: View {
    let route: Route
    var body: some View {
        switch route {
        case .boards(let b): Boards(list: b).id(b)
        case .record(let r): RecordView(record: r)
        case .recordMore(let r): RecordMore(record: r)
        case .download(let r): Download(records: [r])
        case .forms(let r): FormPicker(record: r)
        case .people(let r, let p): Rename(record: r, para: p)
        case .edit(let r, let n): EditScript(record: r, start: n)
        case .pdfs: PDFList()
        case .quizzes: QuizList()
        case .decks: DeckList()
        case .translations: TransList()
        case .deck(let r): DeckView(record: r)
        case .quiz(let r): QuizPack(record: r)
        case .play(let r, let id): QuizPlay(record: r, id: id)
        case .pickBoards(let b, let pdf): PickBoards(basket: b, pdf: pdf)
        case .sources(let b): SourcesPage(basket: b)
        case .translation(let r): TransView(record: r)
        case .upload(let u): UploadView(upload: u)
        case .youtube: NewVideo()
        case .newDeck: NewDeck()
        case .newQuiz: NewQuiz()
        case .newTranslation: NewTrans()
        case .room(let m, let id): Room(model: m, chat: id).id(id ?? m)
        case .rooms(let id): Rooms(now: id)
        case .notices: Notices()
        case .noticeSetup: NoticeSetup()
        case .features: Features()
        case .lessons: Lessons()
        case .newLesson(let l): NewLesson(old: l)
        case .calendar: CalendarView()
        case .words: Words()
        case .autoName: AutoName()
        case .persons: Persons()
        case .person(let p): PersonEdit(old: p)
        case .links: Links()
        case .privacy: Privacy()
        case .sharp: Sharp()
        case .network: Network()
        case .storage: Storage()
        case .ai: AISetup()
        case .plans: Plans()
        case .space: SpaceSetup()
        case .about: About()
        case .terms: Terms()
        case .credits: Credits()
        case .guide: Guide()
        case .spread: Spread()
        }
    }
}

/// 위 줄을 숨겨도 왼쪽 끝을 밀어 뒤로 갈 수 있게 한다.
extension UINavigationController: @retroactive UIGestureRecognizerDelegate {
    open override func viewDidLoad() {
        super.viewDidLoad()
        interactivePopGestureRecognizer?.delegate = self
    }
    public func gestureRecognizerShouldBegin(_ g: UIGestureRecognizer) -> Bool { viewControllers.count > 1 }
}

/// 아래의 유리 막대. 기본 부품을 그대로 쓰고 가운데에 파란 + 단추를 얹는다.
private struct Bar: View {
    @Environment(Nav.self) private var nav
    @Environment(Stage.self) private var stage

    var body: some View {
        ZStack(alignment: .top) {
            GlassBar(tab: nav.tab) { tab in
                if tab == nav.tab { nav.home() } else { nav.tab = tab }
            }
            Button { stage.sheet { NewSheet() } } label: {
                Pic("plus").font(.system(size: 20, weight: .medium)).foregroundStyle(.white).frame(width: 42, height: 42).background(Look.blue, in: .circle)
                    .padding(3).background(Look.page, in: .circle)
            }
            .buttonStyle(Pressed()).accessibilityLabel("새로 만들기").padding(.top, 6.75)
        }
        .frame(height: Self.high)
    }
    /// 화면 맨 아래부터 잰 막대 높이. 유리 62 아래에 아이패드는 15, 아이폰은 21이 빈다.
    private static let high: CGFloat = UIDevice.current.userInterfaceIdiom == .pad ? 77 : 83
}

private struct GlassBar: UIViewRepresentable {
    let tab: Nav.Tab
    let pick: (Nav.Tab) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(pick) }
    func makeUIView(context: Context) -> UITabBar {
        let bar = UITabBar()
        bar.traitOverrides.horizontalSizeClass = .compact
        let names = [("홈", "tab.home"), ("내 작업", "tab.box"), ("", ""), ("AI 채팅", "tab.talk"), ("더보기", "tab.more")]
        bar.items = names.enumerated().map { i, n in
            let item = UITabBarItem(title: n.0, image: Self.draw(n.1, false), selectedImage: Self.draw(n.1, true))
            item.tag = i; item.isEnabled = i != 2
            item.isAccessibilityElement = i != 2
            return item
        }
        bar.tintColor = UIColor(Look.pick); bar.unselectedItemTintColor = .label
        bar.delegate = context.coordinator
        return bar
    }
    func sizeThatFits(_ size: ProposedViewSize, uiView: UITabBar, context: Context) -> CGSize? { size.replacingUnspecifiedDimensions(by: CGSize(width: 375, height: 77)) }
    /// 24x24 칸의 선 그림. 고르면 속을 채우고, 문과 이음매는 비운다.
    private static func draw(_ name: String, _ on: Bool) -> UIImage? {
        if name == "tab.more" {
            return UIGraphicsImageRenderer(size: CGSize(width: 24, height: 24)).image { _ in
                let r = on ? 2.35 : 1.6, step = on ? 6.85 : 6.4
                for k in -1...1 { UIBezierPath(ovalIn: CGRect(x: 12 + Double(k) * step - r, y: 12 - r, width: r * 2, height: r * 2)).fill() }
            }.withRenderingMode(.alwaysTemplate)
        }
        guard let shell = Glyph.all[name]?.lines.first?.path else { return nil }
        let gaps = Glyph.all[name + ".gaps"]?.lines.first?.path
        return UIGraphicsImageRenderer(size: CGSize(width: 24, height: 24)).image { c in
            let g = c.cgContext; g.setLineWidth(1.5); g.setLineCap(.round); g.setLineJoin(.round)
            g.addPath(shell.cgPath); g.drawPath(using: on ? .fillStroke : .stroke)
            if on { g.setBlendMode(.clear) }
            if on, name == "tab.home" { g.addPath(UIBezierPath(roundedRect: CGRect(x: 9.6, y: 13.5, width: 4.8, height: 12), cornerRadius: 1.2).cgPath); g.fillPath() }
            else if let gaps { g.addPath(gaps.cgPath); g.strokePath() }
        }.withRenderingMode(.alwaysTemplate)
    }
    func updateUIView(_ bar: UITabBar, context: Context) {
        context.coordinator.pick = pick
        let i = [0, 1, 3, 4][tab.rawValue]
        if bar.selectedItem?.tag != i { bar.selectedItem = bar.items?[i] }
    }
    final class Coordinator: NSObject, UITabBarDelegate {
        var pick: (Nav.Tab) -> Void
        init(_ p: @escaping (Nav.Tab) -> Void) { pick = p }
        func tabBar(_ bar: UITabBar, didSelect item: UITabBarItem) {
            guard item.tag != 2 else { return }
            pick([Nav.Tab.home, .work, .home, .chat, .more][item.tag])
        }
    }
}

struct AskButton: View {
    var small = false
    var slim = false
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Group {
                if small { Spark(size: 44) } else { AskShape(t: slim ? 1 : 0).animation(.easeInOut(duration: 0.27), value: slim) }
            }
            .shadow(color: .black.opacity(0.06), radius: 6, y: 1)
        }
        .buttonStyle(Pressed()).accessibilityLabel("소리챗")
    }
}

/// 긴 알약(0)에서 동그라미(1)로. 오른쪽부터 줄어들고, 절반쯤부터 서로 겹쳐 바뀐다.
private struct AskShape: View, Animatable {
    var t: CGFloat
    var animatableData: CGFloat { get { t } set { t = newValue } }
    var body: some View {
        let fade = min(1, max(0, (t - 0.4) / 0.5))
        ZStack(alignment: .bottomTrailing) {
            HStack(spacing: 5) { Spark(size: 20); Text("소리챗").face(15, .medium).fixedSize() }
                .frame(width: 112).frame(width: 112 - 62 * t, height: 44 + 6 * t, alignment: .leading).clipShape(.capsule).background(Look.page, in: .capsule)
                .overlay(Capsule().strokeBorder(Look.rainbow, lineWidth: 1))
                .opacity(1 - fade)
            Spark(size: 42)
                .overlay { Circle().fill(.white).frame(width: 16, height: 16).overlay { Image(systemName: "sparkle").font(.system(size: 9, weight: .bold)).foregroundStyle(Look.rainbow) }.offset(x: 15, y: -12) }
                .shadow(color: .black.opacity(0.14), radius: 8, y: 3).padding(4).opacity(fade)
        }
        .contentShape(.rect)
    }
}

/// 스크롤이 맨 위에서 내려왔는지 알려서 묻기 단추를 줄이고 늘린다.
private struct AskAware: ViewModifier {
    let tab: Nav.Tab?
    @Environment(Nav.self) private var nav
    @State private var spot: String?
    @State private var low = false
    func body(content: Content) -> some View {
        content
            .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.contentInsets.top > 2 } action: { _, now in low = now; if let spot { nav.low[spot] = now } }
            .onAppear {
                // 밀어서 돌아올 때는 위 화면이 아직 쌓여 있으므로, 처음 정한 자리를 그대로 쓴다
                let s = spot ?? nav.spot(tab); spot = s; nav.low[s] = low
            }
            .onDisappear { if let spot { nav.low[spot] = nil } }
    }
}
extension View {
    func askAware(_ tab: Nav.Tab? = nil) -> some View { modifier(AskAware(tab: tab)) }
}

/// 소리글의 묻기 표시: 무지개 동그라미 안의 말소리 물결
struct Spark: View {
    var size: CGFloat = 24
    var body: some View {
        Circle().fill(AngularGradient(colors: [Color(hex: 0x6FD3F5), Color(hex: 0x3F6BFF), Color(hex: 0x9A5CF0), Color(hex: 0xF27BB5), Color(hex: 0x6FD3F5)], center: .center))
            .frame(width: size, height: size)
            .overlay {
                HStack(spacing: size * 0.07) {
                    ForEach([0.26, 0.5, 0.34], id: \.self) { h in Capsule().fill(.white).frame(width: size * 0.1, height: size * h) }
                }
            }
    }
}

/// 기능마다의 그림
struct ToolMark: View {
    let tool: String
    var size: CGFloat = 20
    var quiet = false       // 만들기 판에서는 마이크가 회색
    var body: some View { mark.accessibilityHidden(true) }
    @ViewBuilder private var mark: some View {
        switch tool {
        case "record": sign("mic.fill", quiet ? Color(hex: 0x8E8F93) : Color(hex: 0x3F7BFF))
        case "file": sign("folder.fill", Color(hex: 0xF5BE2E)).overlay(alignment: .bottomTrailing) { Circle().fill(Color(hex: 0x3F87F5)).frame(width: size * 0.42, height: size * 0.42).overlay { Pic("plus").font(.system(size: size * 0.26, weight: .heavy)).foregroundStyle(.white) }.offset(x: size * 0.02, y: -size * 0.02) }
        case "youtube": box(Color(hex: 0xE8423F), wide: true) { Pic("play.fill").font(.system(size: size * 0.36)).foregroundStyle(.white) }
        case "pdf": box(Color(hex: 0x12A150)) { Text("PDF").font(Look.font(size * 0.3, .heavy)).foregroundStyle(.white) }
        case "slides": box(Color(hex: 0xEE6B2F)) { Pic("rectangle.on.rectangle.angled").font(.system(size: size * 0.45, weight: .bold)).foregroundStyle(.white) }
        case "quiz": box(Color(hex: 0x6D5DF6)) { Text("Q").font(Look.font(size * 0.58, .heavy)).foregroundStyle(.white) }
        case "trans": box(Color(hex: 0x4B83F0)) { Pic("character.bubble.fill").font(.system(size: size * 0.52)).foregroundStyle(.white) }
        default: box(Color(hex: 0x1F6BFF)) { Text("AI").font(Look.font(size * 0.48, .heavy)).foregroundStyle(.white) }
        }
    }
    private func sign(_ n: String, _ c: Color) -> some View { Pic(n).font(.system(size: size * 0.85)).foregroundStyle(c).frame(width: size * 1.15, height: size) }
    private func box(_ c: Color, wide: Bool = false, @ViewBuilder _ v: () -> some View) -> some View {
        RoundedRectangle(cornerRadius: size * 0.24).fill(c).frame(width: size * (wide ? 1.15 : 0.95), height: size * (wide ? 0.8 : 0.95)).overlay(content: v).frame(height: size)
    }
}
