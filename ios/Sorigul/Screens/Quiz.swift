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
                    Text("\(what)에 쓸\n자료를 추가해 주세요").face(24, .semibold).lineSpacing(3.4).frame(minHeight: 64).padding(.bottom, 16)
                    HStack(spacing: 8) {
                        card("rectangle.leftthird.inset.filled", "보드") { nav.go(.pickBoards(basket, false)) }
                        card("doc.text.fill", "PDF 분석") { nav.go(.pickBoards(basket, true)) }
                        card("paperclip", "파일") { FilePicker.shared.open([.pdf, .plainText, .rtf]) { add($0) } }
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
            VStack(spacing: 5) { Pic(icon).face(18).frame(height: 24); Text(t).face(14).frame(height: 20) }
                .frame(maxWidth: .infinity).frame(height: 80).background(Look.well, in: .rect(cornerRadius: 16)).contentShape(.rect)
        }
        .buttonStyle(Pressed())
    }
    private func row(_ r: Record) -> some View {
        HStack(spacing: 12) {
            Pic(r.isDoc ? "doc.text.fill" : "rectangle.leftthird.inset.filled").font(.system(size: 17)).foregroundStyle(Look.blueText).frame(width: 48, height: 48).background(Look.mark, in: .rect(cornerRadius: 8))
            VStack(alignment: .leading, spacing: 0) { Text(r.title).face(14, .medium).lineLimit(1).frame(height: 20); Text(r.kindName).face(12, .regular, Look.faint).frame(height: 18) }
            Spacer(minLength: 8)
            IconButton("xmark", "삭제", size: 15) { basket.ids.removeAll { $0 == r.id } }
        }
        .padding(.leading, 8).padding(.trailing, 4).frame(height: 66).hairline(.rect(cornerRadius: 12))
    }
    private func add(_ u: URL) {
        do {
            if u.pathExtension.lowercased() == "pdf" { basket.ids.append(try work.add(pdf: u).id) }
            else if let t = Reader.text(u) { let r = Record(title: u.deletingPathExtension().lastPathComponent, kind: .pdf); r.filename = u.lastPathComponent; r.segments = [Segment(text: t, page: 1)]; library.add(r); basket.ids.append(r.id) } else { stage.say("이 파일에서 글자를 찾지 못했어요") }
        } catch { stage.say((error as? Trouble)?.text ?? "이 파일을 열지 못했어요") }
    }
}

private struct Count: View {
    let left: Int
    var body: some View {
        HStack(spacing: 4) { Text("추가 가능한 자료").foregroundStyle(Look.sub); Text("\(left)개").fontWeight(.semibold).foregroundStyle(Look.blueText); Text("/ \(Basket.most)개").foregroundStyle(Look.sub) }
            .font(.system(size: 14)).frame(height: 20).accessibilityElement(children: .combine)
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
                            BoardCard(record: r, chosen: mine.contains(r.id)) { stage.sheet { BoardMenu(record: r) } }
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
    private func label(_ t: String) -> some View { Text(t).face(16).frame(height: 24).padding(.top, 24).padding(.bottom, 12) }
    private func box(_ k: String, _ name: String, _ about: String) -> some View {
        let on = level == k
        return Button { level = k } label: {
            HStack(spacing: 8) {
                VStack(alignment: .leading, spacing: 0) { Text(name).face(14, .medium).frame(height: 20); Text(about).face(12, .regular, Look.sub).frame(height: 18) }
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
            Header(title: record.title, center: false) { IconButton("ellipsis", "더보기") { stage.sheet { PackMenu(record: record) { nav.back() } } }.rotationEffect(.degrees(90)) }
            ScrollView {
                LazyVStack(spacing: 0) { ForEach(record.quizzes.reversed()) { row($0) } }.padding(.top, 6).padding(.bottom, 100)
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
        HStack(spacing: 0) {
            Button { if q.items.isEmpty { if !work.busy(record) { work.quiz(record, again: q.id) } } else { nav.go(.play(record, q.id)) } } label: {
                HStack(spacing: 14) {
                    if q.items.isEmpty, work.busy(record) { Ring(size: 22).frame(width: 32, height: 32) }
                    else { Text("Q").font(.system(size: 19, weight: .heavy)).foregroundStyle(Look.blue).frame(width: 32, height: 32).background(Color(hex: 0xEAF1FF), in: .circle) }
                    VStack(alignment: .leading, spacing: 2) {
                        Text(q.name).face(14, .medium).lineLimit(1).frame(height: 20)
                        if !q.items.isEmpty { HStack(spacing: 4) { tag(Quiz.levels.first { $0.0 == q.level }?.1 ?? "중급"); tag(q.short ? "주관식" : "객관식") } }
                        else if work.busy(record) { Text("퀴즈 만드는 중...").face(12, .regular, Look.blueText).frame(height: 18) }
                        else { Text((record.failure ?? "만들지 못했어요.") + " 누르면 다시 만들어요.").face(12, .regular, Look.red).lineLimit(2) }
                    }
                    Spacer(minLength: 0)
                }
                .padding(.leading, 22).frame(height: 74).contentShape(.rect)
            }
            .buttonStyle(RowPressed())
            if !(q.items.isEmpty && work.busy(record)) { IconButton("ellipsis", "더보기", size: 15, color: Look.faint) { stage.sheet { OneMenu(record: record, quiz: q) } }.rotationEffect(.degrees(90)).padding(.trailing, 10) }
        }
    }
    private func tag(_ t: String) -> some View { Text(t).face(10, .regular, Look.sub).padding(.horizontal, 8).frame(height: 20).background(Look.well, in: .capsule) }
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
                Text(quiz?.name ?? "").font(.system(size: 18, weight: .semibold)).foregroundStyle(Look.page).lineLimit(1).padding(.horizontal, 64)
                HStack { IconButton("chevron.left", "뒤로", color: Look.page) { leave() }; Spacer() }
            }
            .padding(.horizontal, 4).frame(height: 56)
            HStack(spacing: 8) {
                GeometryReader { g in
                    ZStack(alignment: .leading) { Capsule().fill(Color(hex: 0x184DB7)); Capsule().fill(.white).frame(width: g.size.width * CGFloat(min(items.count, at + 1)) / CGFloat(max(1, items.count))) }
                }
                .frame(height: 12)
                (Text("\(min(items.count, at + 1))").fontWeight(.semibold).foregroundStyle(.white) + Text("/ \(items.count)").foregroundStyle(.white.opacity(0.5))).font(.system(size: 14)).monospacedDigit().fixedSize()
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
            ScrollViewReader { scroll in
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
                            HStack(spacing: 8) { Pic(ok ? "checkmark.circle.fill" : "xmark.circle.fill").font(.system(size: 24)).symbolRenderingMode(.palette).foregroundStyle(.white, ok ? Color(hex: 0x28C26C) : Color(hex: 0xEE4A3E)).frame(width: 28, height: 28); Text(ok ? "정답입니다" : "오답입니다").face(20, .semibold) }.frame(height: 28)
                            if q.short, !ok { Text("정답: \(q.word)").face(15, .semibold).frame(minHeight: 24).padding(.top, 12) }
                            if !q.why.isEmpty { Text(q.why).face(14).lineSpacing(5).padding(.top, q.short && !ok ? 4 : 8) }
                        }
                        .transition(.opacity)
                    }
                }
                .padding(.horizontal, 24).padding(.top, 36).padding(.bottom, 24).id("all")
            }
            .scrollBounceBehavior(.basedOnSize).scrollDismissesKeyboard(.interactively)
            .onChange(of: checked) { if checked { Task { try? await Task.sleep(for: .milliseconds(60)); withAnimation(.easeInOut(duration: 0.25)) { scroll.scrollTo("all", anchor: .bottom) } } } }
            }
            PillButton(title: "다음", height: 52, on: checked || picked != nil || !word.trimmingCharacters(in: .whitespaces).isEmpty) {
                if checked { withAnimation(.easeInOut(duration: 0.25)) { if at + 1 >= (record.quizzes.first { $0.id == id }?.items.count ?? 0) { over = true } else { at += 1 }; picked = nil; word = ""; checked = false } }
                else { typing = false; if ok { right += 1 }; withAnimation(.easeInOut(duration: 0.2)) { checked = true } }
            }
            .padding(.horizontal, 24).padding(.vertical, 24)
        }
    }

    private func choice(_ q: QuizItem, _ i: Int) -> some View {
        let good = checked && i == q.answer, bad = checked && i == picked && i != q.answer
        return Button { picked = i } label: {
            Text(q.choices[i]).face(14).multilineTextAlignment(.leading).lineSpacing(4).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.vertical, 20).frame(minHeight: 62)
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
            Clap().frame(width: 160, height: 120)
            Text("퀴즈 풀이를 완료했어요!").face(24, .semibold).frame(height: 32).padding(.top, 4)
            (Text("\(n)개 중 ").foregroundStyle(Look.ink) + Text("\(right)개").bold().foregroundStyle(Look.blueText) + Text("를 맞히셨어요!").foregroundStyle(Look.ink)).font(.system(size: 16)).frame(height: 24).padding(.top, 8)
            Spacer()
            PillButton(title: "퀴즈 다시 풀기", height: 52) { withAnimation(.easeInOut(duration: 0.25)) { over = false; at = 0; right = 0 } }.padding(.horizontal, 24).padding(.vertical, 24)
        }
    }
}

/// 손뼉과 색종이. 2.4초마다 되풀이한다.
private struct Clap: View {
    private static let bits: [(CGFloat, CGFloat, UInt32)] = [(-52, 22, 0x5C7CFA), (-34, -34, 0xF27BB5), (6, -52, 0xF5BE2E), (40, -26, 0x28C26C), (54, 14, 0x6D5DF6), (26, 34, 0x5C7CFA)]
    var body: some View {
        TimelineView(.animation) { t in
            let p = t.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 2.4) / 2.4
            let clap = p < 0.4 ? abs(sin(p / 0.4 * .pi * 3)) : 0
            ZStack {
                ForEach(Self.bits.indices, id: \.self) { i in
                    let b = Self.bits[i], k = min(1, max(0, (p - 0.1) / 0.5))
                    RoundedRectangle(cornerRadius: 1).fill(Color(hex: b.2)).frame(width: 8, height: 8).rotationEffect(.degrees(k * 220 + Double(i) * 40))
                        .offset(x: b.0 * (0.35 + 0.65 * k), y: b.1 * (0.35 + 0.65 * k) + 16 * k * k).opacity(p < 0.1 ? 0 : 1 - k)
                }
                Text("👏").font(.system(size: 54)).scaleEffect(1 + 0.08 * clap).rotationEffect(.degrees(-6 * clap))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .accessibilityHidden(true)
    }
}
