import SwiftUI

// MARK: 자료 추가 (퀴즈와 슬라이드가 함께 쓴다)

/// 만들 거리로 넣은 자료의 번호들. 화면을 옮겨 다녀도 이어진다.
@MainActor @Observable final class Basket {
    static let most = 3
    var ids: [String] = []
    var left: Int { Self.most - ids.count }
}
extension Basket: Hashable {
    nonisolated static func == (a: Basket, b: Basket) -> Bool { a === b }
    nonisolated func hash(into h: inout Hasher) { h.combine(ObjectIdentifier(self)) }
}

struct Sources: View {
    let what: String
    let basket: Basket
    let done: () -> Void
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @Environment(Work.self) private var work

    var body: some View {
        VStack(spacing: 0) {
            Header("")
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    Text("\(what)에 쓸\n자료를 추가해 주세요").face(24, .bold).lineSpacing(3.4).frame(minHeight: 64).padding(.bottom, 16)
                    HStack(spacing: 8) {
                        card("panel", "보드") { nav.go(.pickBoards(basket, false)) }
                        card("pdf.solid", "PDF 분석") { nav.go(.pickBoards(basket, true)) }
                        card("paperclip", "파일") { FilePicker.shared.open(Reader.types) { add($0) } }
                    }
                    ForEach(basket.ids.compactMap(library.find)) { r in row(r) }
                }
                .padding(.horizontal, 18).padding(.top, 12)
            }
            Count(left: basket.left).padding(.bottom, 12)
            PillButton(title: "자료 추가 완료", on: !basket.ids.isEmpty, action: done).padding(.horizontal, 18).padding(.bottom, 24)
        }
        .background(Look.page.ignoresSafeArea())
    }
    private func card(_ icon: String, _ t: String, _ go: @escaping () -> Void) -> some View {
        Button { if basket.left < 1 { stage.say("자료는 \(Basket.most)개까지 넣을 수 있어요") } else { go() } } label: {
            VStack(spacing: 5) { Self.mark(icon, icon == "paperclip" ? 15.6 : 18).frame(height: 24); Text(t).face(14).frame(height: 20) }
                .frame(maxWidth: .infinity).frame(height: 80).background(Look.well, in: .rect(cornerRadius: 16)).contentShape(.rect)
        }
        .buttonStyle(Pressed())
    }
    private static func mark(_ icon: String, _ size: CGFloat) -> some View { Pic(icon).face(size).overlay { if icon == "pdf.solid" { Text("PDF").font(Look.font(size * 0.36, .bold)).foregroundStyle(Look.well).fixedSize() } } }
    private func row(_ r: Record) -> some View {
        HStack(spacing: 12) {
            Pic(r.isDoc ? "doc.text.fill" : "panel").font(.system(size: 17)).foregroundStyle(Look.blueText).frame(width: 48, height: 48).background(Look.mark, in: .rect(cornerRadius: 8))
            VStack(alignment: .leading, spacing: 0) { Text(r.title).face(14, .medium).lineLimit(1).frame(height: 20); Text(r.kindName).face(12, .regular, Look.faint).frame(height: 18) }
            Spacer(minLength: 8)
            IconButton("xmark", "삭제", size: 15) { basket.ids.removeAll { $0 == r.id } }
        }
        .padding(.leading, 8).padding(.trailing, 4).frame(height: 66).hairline(.rect(cornerRadius: 12))
    }
    private func add(_ u: URL) {
        do {
            if u.pathExtension.lowercased() == "pdf" { basket.ids.append(try work.add(pdf: u).id) }
            else { let t = try Reader.text(u), r = Record(title: u.deletingPathExtension().lastPathComponent, kind: .pdf); r.filename = u.lastPathComponent; r.segments = [Segment(text: t, page: 1)]; library.add(r); basket.ids.append(r.id) }
        } catch { stage.say((error as? Trouble)?.text ?? "이 파일을 열지 못했어요") }
    }
}

private struct Count: View {
    let left: Int
    var body: some View {
        HStack(spacing: 4) { Text("추가 가능한 자료").foregroundStyle(Look.sub); HStack(spacing: 0) { Text("\(left)개").fontWeight(.semibold).foregroundStyle(Look.blueText); Text("/ \(Basket.most)개").foregroundStyle(Look.sub) } }
            .font(Look.font(14)).frame(height: 20).accessibilityElement(children: .combine)
    }
}

struct PickBoards: View {
    let basket: Basket, pdf: Bool
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @State private var mine: [String] = []

    var body: some View {
        let items = library.alive.filter { (pdf ? $0.isDoc : $0.isBoard) && !$0.segments.isEmpty && !basket.ids.contains($0.id) }
        VStack(spacing: 0) {
            Header("내 자료 추가").background(Look.page.ignoresSafeArea(edges: .top))
            Count(left: basket.left - mine.count).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 18).padding(.vertical, 12)
            if items.isEmpty { Text("추가할 수 있는 보드가 없어요").face(15, .regular, Look.faint).frame(maxWidth: .infinity, maxHeight: .infinity).padding(.bottom, 28) }
            else {
                ScrollView {
                    LazyVStack(spacing: 12) {
                        ForEach(items) { r in
                            BoardCard(record: r, chosen: mine.contains(r.id), menu: false) {}
                                .onTapGesture {
                                    if let i = mine.firstIndex(of: r.id) { mine.remove(at: i) }
                                    else if mine.count < basket.left { mine.append(r.id) } else { stage.say("자료는 \(Basket.most)개까지 넣을 수 있어요") }
                                }
                                .accessibilityAddTraits(mine.contains(r.id) ? .isSelected : [])
                        }
                    }
                    .padding(.horizontal, 18).padding(.bottom, 12)
                }
            }
            PillButton(title: mine.isEmpty ? "자료 추가" : "\(mine.count)개 자료 추가", on: !mine.isEmpty) { basket.ids += mine; nav.back() }.padding(.horizontal, 18).padding(.top, 12).padding(.bottom, 24)
        }
        .background(Look.ground.ignoresSafeArea())
    }
}

// MARK: 퀴즈
struct NewQuiz: View {
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    @Environment(Work.self) private var work
    @State private var basket = Basket()
    var body: some View {
        Sources(what: "AI 퀴즈", basket: basket) {
            guard AI.place != .none else { nav.go(.ai); return }
            let list = basket.ids.compactMap(library.find)
            stage.cover { QuizOptions { level, short, lang in consent(stage, prefs) { nav.replace(.quiz(work.quizPack(from: list, level: level, short: short, lang: lang))) } } }
        }
        .onAppear { if prefs.first("quiz") { stage.cover { Intro(kind: .quiz) { prefs.done("quiz") } } } }
    }
}

struct QuizOptions: View {
    let go: (String, Bool, String) -> Void
    @Environment(Stage.self) private var stage
    @State private var level = "easy"
    @State private var short = false
    @State private var lang = "ko"
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack { Spacer(); IconButton("xmark", "닫기") { stage.close() } }.padding(.horizontal, 4).frame(height: 56)
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text("퀴즈 옵션을 선택해 주세요").face(24, .semibold).frame(height: 32)
                    label("난이도")
                    VStack(spacing: 12) { ForEach(Quiz.levels, id: \.0) { k, name, about in box(k, name, about) } }
                    label("유형")
                    Slider3(items: [("0", "객관식"), ("1", "주관식")], now: short ? "1" : "0") { short = $0 == "1" }
                    label("언어")
                    Slider3(items: [("ko", "한국어"), ("en", "영어"), ("ja", "일본어")], now: lang) { lang = $0 }
                }
                .padding(.horizontal, 18).padding(.top, 12)
            }
            PillButton(title: "퀴즈 만들기") { let (l, s, n) = (level, short, lang); stage.close { go(l, s, n) } }.padding(.horizontal, 18).padding(.top, 12).padding(.bottom, 24)
        }
        .background(Look.page.ignoresSafeArea())
    }
    private func label(_ t: String) -> some View { Text(t).face(16, .medium).frame(height: 24).padding(.top, 24).padding(.bottom, 12) }
    private func box(_ k: String, _ name: String, _ about: String) -> some View {
        let on = level == k
        return Button { level = k } label: {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 0) { Text(name).face(15, .medium).frame(height: 22); Text(about).face(12, .regular, Look.sub).frame(height: 18) }
                Spacer()
                Circle().strokeBorder(on ? Look.blue : Look.edge, lineWidth: on ? 6 : 1.5).frame(width: 20, height: 20)
            }
            .padding(.leading, 20).padding(.trailing, 22).frame(height: 56).hairline(.rect(cornerRadius: 12), on ? Look.blue : Look.edge).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// 고른 칸이 미끄러지는 갈래 막대
private struct Slider3: View {
    let items: [(String, String)], now: String
    let pick: (String) -> Void
    @Namespace private var space
    var body: some View {
        HStack(spacing: 4) {
            ForEach(items, id: \.0) { k, name in
                Button { withAnimation(.easeInOut(duration: 0.2)) { pick(k) } } label: {
                    Text(name).face(14, .medium).frame(maxWidth: .infinity).frame(height: 36)
                        .background { if k == now { Capsule().fill(Look.page).matchedGeometryEffect(id: "on", in: space) } }.contentShape(.capsule)
                }
                .buttonStyle(.plain).accessibilityAddTraits(k == now ? .isSelected : [])
            }
        }
        .padding(2).background(Look.note, in: .capsule).hairline(.capsule, Look.note)
    }
}

/// 한 묶음에 든 퀴즈들
struct QuizPack: View {
    let record: Record
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    @Environment(Work.self) private var work

    var body: some View {
        VStack(spacing: 0) {
            Header(title: record.title, center: false) { IconButton("more", "더보기") { stage.sheet { PackMenu(record: record) { nav.back() } } } }
            ScrollView {
                LazyVStack(spacing: 4) { ForEach(record.quizzes.reversed()) { row($0) } }.padding(.top, 8).padding(.bottom, 100)
            }
        }
        .overlay(alignment: .bottomTrailing) {
            PillButton(title: "새 퀴즈", icon: "plus", tone: .main, height: 44, wide: false, on: !work.busy(record)) {
                guard AI.place != .none else { nav.go(.ai); return }
                stage.cover { QuizOptions { level, short, lang in consent(stage, prefs) { work.quiz(record, level: level, short: short, lang: lang) } } }
            }
            .padding(.trailing, 18).padding(.bottom, 24)
        }
        .background(Look.page.ignoresSafeArea())
    }

    private func row(_ q: Quiz) -> some View {
        ZStack(alignment: .trailing) {
            Button { if q.items.isEmpty { if !work.busy(record) { consent(stage, prefs) { work.quiz(record, again: q.id) } } } else { nav.go(.play(record, q.id)) } } label: {
                HStack(spacing: 14) {
                    if q.items.isEmpty, work.busy(record) { Ring(size: 22).frame(width: 32, height: 32) }
                    else { Text("Q").font(Look.font(22, .semibold)).foregroundStyle(Look.blue).frame(width: 32, height: 32).background(Color(hex: 0xEAF1FF), in: .circle) }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(q.name).face(15, .medium).lineLimit(1).frame(height: 22)
                        if !q.items.isEmpty { HStack(spacing: 4) { tag(Quiz.levels.first { $0.0 == q.level }?.1 ?? "중급"); tag(q.short ? "주관식" : "객관식") } }
                        else if work.busy(record) { Text("퀴즈 만드는 중...").face(12, .regular, Look.blueText).frame(height: 18) }
                        else { Text((record.failure ?? "만들지 못했어요.") + " 누르면 다시 만들어요.").face(12, .regular, Look.red).lineLimit(2) }
                    }
                    Spacer(minLength: 0)
                }
                .padding(.leading, 14).padding(.trailing, 56).frame(height: q.items.isEmpty ? 67 : 70).contentShape(.rect)
            }
            .buttonStyle(RowPressed())
            if !(q.items.isEmpty && work.busy(record)) { IconButton("more", "더보기", size: 15, color: Look.faint) { stage.sheet { OneMenu(record: record, quiz: q) } }.padding(.trailing, 2) }
        }
        .padding(.horizontal, 8)
    }
    private func tag(_ t: String) -> some View { Text(t).face(10, .regular, Look.sub).padding(.horizontal, 8).frame(height: 22).background(Look.well, in: .capsule) }
}

private struct PackMenu: View {
    let record: Record
    let gone: () -> Void
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    var body: some View {
        VStack(spacing: 0) {
            SheetRow(icon: "doc.badge.ellipsis", title: "추가 자료 보기") { stage.close { stage.sheet { UsedSources(record: record) } } }
            SheetRow(icon: "pencil", title: "이름 변경") { stage.close { stage.dialog { NameBox(title: "이름 변경", hint: record.title, limit: 48, start: record.title) { record.title = $0; library.save(record) } } } }
            SheetRow(icon: "trash", title: "삭제", tint: Look.red) { stage.close { stage.dialog { AskBox(title: "퀴즈를 삭제할까요?", message: "삭제한 항목은 복구할 수 없어요", yes: "삭제", tone: .red) { gone(); library.erase(record) } } } }
        }
        .padding(.top, 8).padding(.bottom, 24)
    }
}

private struct OneMenu: View {
    let record: Record, quiz: Quiz
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    var body: some View {
        VStack(spacing: 0) {
            SheetRow(icon: "pencil", title: "이름 변경") { stage.close { stage.dialog { NameBox(title: "이름 변경", hint: quiz.name, limit: 48, start: quiz.name) { n in if let i = at { record.quizzes[i].name = n; library.save(record) } } } } }
            SheetRow(icon: "trash", title: "삭제", tint: Look.red) { stage.close { stage.dialog { AskBox(title: "퀴즈를 삭제할까요?", message: "삭제한 항목은 복구할 수 없어요", yes: "삭제", tone: .red) { if let i = at { record.quizzes.remove(at: i); library.save(record) } } } } }
        }
        .padding(.top, 8).padding(.bottom, 24)
    }
    private var at: Int? { record.quizzes.firstIndex { $0.id == quiz.id } }
}

private struct UsedSources: View {
    let record: Record
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    var body: some View {
        let list = record.from.compactMap(library.find)
        VStack(alignment: .leading, spacing: 0) {
            ZStack { Text("추가 자료 보기").face(16, .semibold); HStack { IconButton("arrow.left", "뒤로") { stage.close() }; Spacer() } }.padding(.horizontal, 8).frame(height: 52)
            if list.isEmpty { Text("자료가 지워졌어요").face(14, .regular, Look.sub).frame(maxWidth: .infinity).frame(height: 64) }
            ForEach(list) { r in VStack(alignment: .leading, spacing: 0) { Text(r.title).face(15, .medium).lineLimit(1).frame(height: 22); Text("\(r.isDoc ? "PDF 분석" : "보드") | \(r.kindName)").face(12, .regular, Look.faint).frame(height: 18) }.padding(.horizontal, 24).frame(height: 64) }
        }
        .padding(.bottom, 24)
    }
}

/// 퀴즈 풀기
struct QuizPlay: View {
    let record: Record, id: String
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @State private var at = 0
    @State private var picked: Int?
    @State private var word = ""
    @State private var checked = false
    @State private var right = 0
    @State private var over = false
    @FocusState private var typing: Bool

    var body: some View {
        let quiz = record.quizzes.first { $0.id == id }, items = quiz?.items ?? []
        VStack(spacing: 0) {
            ZStack {
                Text(quiz?.name ?? "").font(Look.font(18, .semibold)).foregroundStyle(Look.page).lineLimit(1).padding(.horizontal, 64)
                HStack { IconButton("chevron.left", "뒤로", color: Look.page) { leave() }; Spacer() }.containerCornerOffset(.leading, sizeToFit: true)
            }
            .padding(.horizontal, 4).frame(height: 56)
            HStack(spacing: 8) {
                GeometryReader { g in
                    ZStack(alignment: .leading) { Capsule().fill(Color(hex: 0x184DB7)); Capsule().fill(.white).frame(width: g.size.width * CGFloat(min(items.count, at + 1)) / CGFloat(max(1, items.count))).animation(.easeInOut(duration: 0.25), value: at) }
                }
                .frame(height: 12)
                (Text("\(min(items.count, at + 1))").fontWeight(.semibold).kerning(1).foregroundStyle(.white) + Text("/").kerning(1.5).foregroundStyle(.white.opacity(0.55)) + Text("\(items.count)").foregroundStyle(.white.opacity(0.55))).font(Look.font(14)).monospacedDigit().fixedSize()
            }
            .padding(.leading, 24).padding(.trailing, 20).padding(.top, 3).frame(height: 56).accessibilityElement(children: .ignore).accessibilityLabel("\(items.count)개 중 \(min(items.count, at + 1))번째")
            Group { if over { result(items.count) } else if items.indices.contains(at) { question(items[at]) } else { Color.clear } }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background { UnevenRoundedRectangle(topLeadingRadius: 24, topTrailingRadius: 24).fill(Look.page).ignoresSafeArea(edges: .bottom) }
        }
        .background(Look.blue.ignoresSafeArea())
    }

    private func leave() { if over || (at == 0 && !checked && picked == nil && word.isEmpty) { nav.back() } else { stage.dialog { AskBox(title: "퀴즈 풀이를 중단할까요?", yes: "중단") { nav.back() } } } }

    private func question(_ q: QuizItem) -> some View {
        let ok = q.short ? q.right(word) : picked == q.answer
        return VStack(spacing: 0) {
            ZStack { ScrollViewReader { scroll in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    Text(q.q).face(20, .semibold).lineSpacing(4).frame(minHeight: 28, alignment: .leading).padding(.bottom, 24)
                    if q.short {
                        HStack(spacing: 6) {
                            TextField("", text: $word, prompt: Text("정답을 입력해 주세요").foregroundStyle(Look.faint)).face(18).focused($typing).disabled(checked).submitLabel(.done)
                            if typing, !word.isEmpty { Button { word = "" } label: { Pic("xmark.circle.fill").face(17, .regular, Look.faint).frame(width: 24, height: 24) }.buttonStyle(.plain).accessibilityLabel("입력 내용 지우기") }
                        }
                        .frame(height: 28).padding(.bottom, 8)
                        .overlay(alignment: .bottom) { Rectangle().fill(checked ? (ok ? Look.green : Look.danger) : typing ? Look.blue : Look.faint).frame(height: checked || typing ? 2 : 1) }
                    } else { VStack(spacing: 12) { ForEach(q.choices.indices, id: \.self) { choice(q, $0) } } }
                    if checked {
                        VStack(alignment: .leading, spacing: 0) {
                            if !q.short { Divide(side: 0).padding(.top, 48).padding(.bottom, 24) } else { Color.clear.frame(height: 32) }
                            HStack(spacing: 8) { Pic(ok ? "checkmark.circle.fill" : "xmark.circle.fill").font(.system(size: 26)).symbolRenderingMode(.palette).foregroundStyle(.white, ok ? Color(hex: 0x28C26C) : Color(hex: 0xEE4A3E)).frame(width: 28, height: 28); Text(ok ? "정답입니다" : "오답입니다").face(20, .semibold) }.frame(height: 28)
                            if q.short, !ok { Text("정답: \(q.word)").face(16, .semibold).frame(minHeight: 24).padding(.top, 12) }
                            if !q.why.isEmpty { Text(q.why).face(15).rows(15, 22).padding(.top, q.short && !ok ? 4 : 8) }
                        }
                    }
                }
                .padding(.horizontal, 24).padding(.top, 36).padding(.bottom, 36).id("all")
            }
            .scrollBounceBehavior(.basedOnSize).scrollDismissesKeyboard(.interactively)
            .onChange(of: checked) { if checked { Task { try? await Task.sleep(for: .milliseconds(30)); withAnimation(.easeInOut(duration: 0.35)) { scroll.scrollTo("all", anchor: .bottom) } } } }
            } .id(at).transition(.asymmetric(insertion: .modifier(active: Turn(p: 1), identity: Turn(p: 0)), removal: .modifier(active: Turn(p: -1), identity: Turn(p: 0)))) }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .clipShape(.rect(topLeadingRadius: 24, topTrailingRadius: 24))
            PillButton(title: "다음", height: 52, on: checked || picked != nil || !word.trimmingCharacters(in: .whitespaces).isEmpty) {
                if checked {
                    let last = at + 1 >= (record.quizzes.first { $0.id == id }?.items.count ?? 0)
                    withAnimation(last ? nil : .linear(duration: 0.25)) { if last { over = true } else { at += 1 }; picked = nil; word = ""; checked = false }
                }
                else { typing = false; if ok { right += 1 }; checked = true }
            }
            .padding(.horizontal, 24).padding(.vertical, 24).transaction { $0.animation = nil }
        }
    }

    private func choice(_ q: QuizItem, _ i: Int) -> some View {
        let good = checked && i == q.answer, bad = checked && i == picked && i != q.answer
        return Button { picked = i } label: {
            Text(q.choices[i]).face(15).multilineTextAlignment(.leading).rows(15, 22).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.vertical, 20).frame(minHeight: 62)
                .background(good ? Self.green : bad ? Self.red : .clear, in: .rect(cornerRadius: 16))
                .hairline(.rect(cornerRadius: 16), good ? Color(hex: 0x28C26C) : bad ? Color(hex: 0xEE4A3E) : i == picked && !checked ? Look.blue : Look.edge, 1.2).contentShape(.rect)
        }
        .buttonStyle(.plain).allowsHitTesting(!checked).accessibilityAddTraits(i == picked ? .isSelected : []).accessibilityValue(good ? "정답입니다" : bad ? "오답입니다" : "")
    }
    private static let green = Color(uiColor: UIColor { UIColor(hex: $0.userInterfaceStyle == .dark ? 0x12502B : 0xDDF6E7) })
    private static let red = Color(uiColor: UIColor { UIColor(hex: $0.userInterfaceStyle == .dark ? 0x6A1D15 : 0xFCE0DC) })

    private func result(_ n: Int) -> some View {
        VStack(spacing: 0) {
            Spacer()
            Clap().frame(width: 160, height: 120).padding(.top, 42)
            Text("퀴즈 풀이를 완료했어요!").face(24, .bold).frame(height: 32).padding(.top, -2)
            (Text("\(n)개 중 ").foregroundStyle(Look.ink) + Text("\(right)개").bold().foregroundStyle(Look.blueText) + Text("를 맞히셨어요!").foregroundStyle(Look.ink)).font(Look.font(16)).frame(height: 24).padding(.top, 8)
            Spacer()
            PillButton(title: "퀴즈 다시 풀기", height: 52) { over = false; at = 0; right = 0 }.padding(.horizontal, 24).padding(.vertical, 24)
        }
    }
}

/// 문제가 옆으로 넘어간다. 새 문제는 앞 절반 동안 나타나고, 지난 문제는 뒤 절반 동안 흐려진다.
private struct Turn: ViewModifier, Animatable {
    var p: CGFloat
    var animatableData: CGFloat { get { p } set { p = newValue } }
    func body(content: Content) -> some View {
        let p = p
        content.opacity(p > 0 ? min(1, 2 - 2 * p) : min(1, 2 + 2 * p)).visualEffect { c, g in c.offset(x: g.size.width * p) }
    }
}

/// 두 손이 1.5초마다 세 번 마주치고, 칠 때마다 색종이가 튄다.
private struct Clap: View {
    @Environment(\.accessibilityReduceMotion) private var still
    private static let bits: [[(CGFloat, CGFloat, Double, UInt32)]] = [
        [(81, -27, -30, 0x5C7CFA), (-81, -10, 10, 0xF27BB5), (59, -3, 30, 0x28C26C), (-31, 37, -20, 0xF5BE2E)],
        [(71, -33, 10, 0xF27BB5), (-85, -13, -30, 0x28C26C), (42, 6, -20, 0xF5BE2E), (-13, 47, 30, 0x5C7CFA)],
        [(-28, -28, -30, 0x5C7CFA), (65, -4, 30, 0x28C26C), (-56, 20, -20, 0xF5BE2E), (46, 27, 10, 0xF27BB5)]]
    /// 손이 다가가기 시작하는 때
    private static let beats = [0.0, 0.335, 0.635]
    var body: some View {
        TimelineView(.animation(paused: still)) { now in
            let t = still ? 1 : now.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.5)
            let near = Self.beats.map { b in t < b ? 0 : t < b + 0.08 ? (t - b) / 0.08 : t < b + 0.3 ? 1 - Self.soft((t - b - 0.08) / 0.22) : 0 }.max() ?? 0
            ZStack {
                ForEach(0..<3, id: \.self) { k in
                    let p = (t - Self.beats[k] - 0.06) / 0.27
                    if p > 0, p < 1 {
                        ForEach(0..<4, id: \.self) { i in
                            let b = Self.bits[k][i]
                            RoundedRectangle(cornerRadius: 1.5).fill(Color(hex: b.3)).frame(width: 11, height: 11).rotationEffect(.degrees(b.2)).offset(x: b.0 * (1 + 0.07 * p), y: b.1 * (1 + 0.07 * p)).opacity(min(1, p * 8) * (1 - p) * 0.9)
                        }
                    }
                }
                Hand(skin: Color(hex: 0xE9B98C), line: .clear).offset(x: -8 + 6.5 * near)
                Hand(skin: Color(hex: 0xFFD9BA), line: Color(hex: 0xE3AF84)).offset(x: 8 - 6.5 * near)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .accessibilityHidden(true)
    }
    private static func soft(_ x: Double) -> Double { x * x * (3 - 2 * x) }
}

private struct Hand: View {
    let skin: Color, line: Color
    var body: some View {
        Canvas { c, _ in
            func stroke(_ a: CGPoint, _ b: CGPoint, _ w: CGFloat, _ color: Color) { var p = Path(); p.move(to: a); p.addLine(to: b); c.stroke(p, with: .color(color), style: .init(lineWidth: w, lineCap: .round)) }
            for (a, b) in [(CGPoint(x: 32, y: 28), CGPoint(x: 19, y: 5)), (.init(x: 26, y: 31), .init(x: 12, y: 7)), (.init(x: 21, y: 35), .init(x: 7, y: 12)), (.init(x: 18, y: 42), .init(x: 5, y: 20))] { stroke(a, b, 9, skin) }
            c.fill(Path(ellipseIn: CGRect(x: 11.5, y: 20, width: 36, height: 35)), with: .color(skin))
            stroke(.init(x: 42, y: 34), .init(x: 41, y: 15), 8, skin)
            for (a, b) in [(CGPoint(x: 25.5, y: 27), CGPoint(x: 15.5, y: 10.5)), (.init(x: 20.5, y: 31), .init(x: 10, y: 14)), (.init(x: 16.5, y: 36), .init(x: 6.5, y: 20.5))] { stroke(a, b, 1.2, line) }
        }
        .frame(width: 48, height: 56)
    }
}
