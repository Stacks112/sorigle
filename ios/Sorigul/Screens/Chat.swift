import SwiftUI

/// 물은 것에 맞는 기록과 그 안의 글을 고른다. 짧으면 전부, 길면 낱말이 겹치는 문단부터 담는다.
enum Finder {
    static func parts(_ q: String, _ records: [RecordText], room: Int) -> [(RecordText, String)] {
        let total = records.reduce(0) { $0 + $1.text.count }
        if total <= room { return records.filter { !$0.text.isEmpty }.map { ($0, $0.text) } }
        let words = Set(Prompts.often(q + " " + q))
        func score(_ s: String) -> Int { let l = s.lowercased(); return words.reduce(0) { $0 + (l.contains($1) ? 1 : 0) } }
        var rows: [(r: Int, i: Int, s: Int, t: String)] = []
        for (r, rec) in records.enumerated() {
            if !rec.summary.isEmpty { rows.append((r, -1, 1 + score(rec.title) * 2 + score(rec.summary), "(요약) " + rec.summary)) }
            for (i, p) in rec.text.components(separatedBy: "\n\n").enumerated() where !p.isEmpty { rows.append((r, i, score(p) * 2 + score(rec.title), p)) }
        }
        var used = 0, keep: [(r: Int, i: Int, s: Int, t: String)] = []
        for row in rows.sorted(by: { $0.s != $1.s ? $0.s > $1.s : ($0.r, $0.i) < ($1.r, $1.i) }) {
            if used + row.t.count > room { continue }
            keep.append(row); used += row.t.count
        }
        return Dictionary(grouping: keep, by: \.r).sorted { $0.key < $1.key }.map { r, l in (records[r], l.sorted { $0.i < $1.i }.map(\.t).joined(separator: "\n\n")) }
    }
}

/// 처음 한 번, 적은 내용이 밖으로 나간다는 것을 알리고 허락을 받는다.
@MainActor func consent(_ stage: Stage, _ prefs: Prefs, model: String? = nil, _ go: @escaping () -> Void) {
    let ours = AI.spot(model) == .ours
    if ours, !Ours.left.plus, Ours.left.ask == 0 {
        stage.dialog { AskBox(title: "구독하면 쓸 수 있어요", message: "무료로는 요약만 할 수 있어요.\n질문, 퀴즈, 슬라이드는 구독하거나\n내 구글 키를 넣으면 쓸 수 있어요.", no: "닫기", yes: "요금제 보기") { stage.plans() } }
        return
    }
    guard ours || AI.spot(model) == .google, prefs.first("ai") else { go(); return }
    stage.dialog {
        VStack(spacing: 0) {
            Text("AI 기능 사용 동의").face(16, .semibold).frame(height: 24)
            Text(ours ? "답을 만들기 위해 적은 말과 답에 필요한\n받아쓴 글이, 소리글 서버를 거쳐 구글 AI로 가요." : "답을 만들기 위해 적은 말과 답에 필요한\n받아쓴 글이, 내가 넣은 키로 구글에 보내져요.").face(14).multilineTextAlignment(.center).lineSpacing(3.3).padding(.vertical, 14).frame(maxWidth: .infinity).background(Look.well, in: .rect(cornerRadius: 8)).padding(.top, 12)
            Text.filled(ours ? "소리글 서버는 글을 저장하지 않아요. 비밀스러운 내용은 넣지 마세요." : "무료 키로 보낸 글은 구글이 제품을 고치는 데 쓸 수 있어요. 비밀스러운 내용은 넣지 마세요.").face(14, .regular, Look.sub).multilineTextAlignment(.center).lineSpacing(3.3).padding(.top, 16)
            PillButton(title: "동의하고 계속", tone: .blue, height: 44) { stage.close { prefs.done("ai"); go() } }.padding(.top, 24)
            PillButton(title: "취소", tone: .gray, height: 44) { stage.close() }.padding(.top, 8)
        }
        .padding(.horizontal, 18).padding(.vertical, 24)
    }
}

/// 요약은 기록의 글을 통째로 보내므로 할 때마다 묻는다. ‘다음부터 묻지 않기’를 고르면 받아쓴 뒤의 자동 요약도 된다.
@MainActor func askSummary(_ stage: Stage, _ prefs: Prefs, _ go: @escaping () -> Void) {
    guard [.google, .ours].contains(AI.spot(nil, .sum)), prefs.asksSummary else { go(); return }
    stage.dialog { SummaryBox(go: go) }
}

private struct SummaryBox: View {
    let go: () -> Void
    @Environment(Stage.self) private var stage
    @Environment(Prefs.self) private var prefs
    @State private var never = false
    private let ours = AI.spot(nil, .sum) == .ours
    var body: some View {
        VStack(spacing: 0) {
            Text(ours ? "받아쓴 글을 보내 요약할까요?" : "받아쓴 글을 구글로 보낼까요?").face(16, .semibold).frame(minHeight: 24)
            Text(ours ? "요약을 만들려면 이 기록의 글과 메모,\n참고 자료가 소리글 서버를 거쳐 구글 AI로 가요.\n녹음은 보내지 않아요." : "요약을 만들려면 이 기록의 글과 메모,\n참고 자료가 내가 넣은 키로 구글에 보내져요.\n녹음은 보내지 않아요.").face(14).multilineTextAlignment(.center).lineSpacing(3.3).fixedSize(horizontal: false, vertical: true).padding(.vertical, 14).frame(maxWidth: .infinity).background(Look.well, in: .rect(cornerRadius: 8)).padding(.top, 12)
            Text.filled(ours ? "소리글 서버는 글을 저장하지 않아요.\n\(Ours.left.line)" : "무료 키로 보낸 글은 구글이 제품을 고치는 데 쓸 수 있어요. 비밀스러운 내용은 넣지 마세요.").face(14, .regular, Look.sub).multilineTextAlignment(.center).lineSpacing(3.3).fixedSize(horizontal: false, vertical: true).padding(.top, 16)
            Button { never.toggle() } label: {
                HStack(spacing: 8) { Pic(never ? "checkmark.circle.fill" : "circle").face(18, .regular, never ? Look.blue : Look.faint); Text("다음부터 묻지 않기").face(14) }.frame(height: 44).contentShape(.rect)
            }
            .buttonStyle(Pressed()).accessibilityAddTraits(never ? .isSelected : []).padding(.top, 8)
            PillButton(title: "보내고 요약하기", tone: .blue, height: 44) { stage.close { if never { prefs.asksSummary = false }; go() } }.padding(.top, 8)
            PillButton(title: "취소", tone: .gray, height: 44) { stage.close() }.padding(.top, 8)
        }
        .padding(.horizontal, 18).padding(.vertical, 24)
    }
}

/// 보내기 단추. 답을 쓰는 동안에는 멈춤으로 바뀐다.
private struct SendButton: View {
    let on: Bool, busy: Bool
    var size: CGFloat = 32
    let send: () -> Void, stop: () -> Void
    var body: some View {
        Button { busy ? stop() : send() } label: {
            Pic(busy ? "stop.fill" : "arrow.up").font(.system(size: busy ? 12 : 16, weight: .semibold)).foregroundStyle(on || busy ? Look.mainInk : Look.faint).frame(width: size, height: size).background(on || busy ? Look.main : Look.off, in: .circle)
        }
        .buttonStyle(Pressed()).disabled(!on && !busy).accessibilityLabel(busy ? "멈추기" : "보내기")
    }
}

/// 생각하는 동안 화면 아래에서 숨 쉬는 푸른 빛
private struct Glow: View {
    var body: some View {
        TimelineView(.animation) { now in
            let w = (sin(now.date.timeIntervalSinceReferenceDate * 2.4) + 1) / 2
            Circle().fill(RadialGradient(colors: [Look.blue.opacity(0.15), Look.blue.opacity(0)], center: .center, startRadius: 0, endRadius: 335))
                .frame(width: 670, height: 670).scaleEffect(0.96 + 0.1 * w).opacity(0.8 + 0.2 * w).offset(y: 250)
        }
        .frame(maxWidth: .infinity).allowsHitTesting(false).accessibilityHidden(true)
    }
}

private struct Spinner: View {
    var body: some View {
        TimelineView(.animation) { now in
            let t = now.date.timeIntervalSinceReferenceDate
            RoundedRectangle(cornerRadius: 4 + 4 * abs(sin(t * 1.6))).fill(Look.blue).frame(width: 14, height: 14).rotationEffect(.degrees(t * 140)).frame(width: 18, height: 18)
        }
        .accessibilityHidden(true)
    }
}

/// 묻고 답한 한 쌍
private struct TurnView: View {
    let turn: Chat.Turn
    let last: Bool
    /// AI 채팅에서 묻고 답한 것
    var room = false
    let ask: (String) -> Void
    let open: (Int, Double) -> Void
    @Environment(Stage.self) private var stage
    @State private var steps = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Bubble(text: turn.q, room: room)
            if !turn.steps.isEmpty {
                Button { withAnimation(.easeInOut(duration: 0.2)) { steps.toggle() } } label: {
                    HStack(spacing: 0) { Text("근거와 처리 과정 보기").face(15, .regular, Look.sub); Pic("chevron.right").font(.system(size: 16)).foregroundStyle(Look.sub).frame(width: 24).rotationEffect(.degrees(steps ? 90 : 0)); Spacer(minLength: 0) }.frame(height: 24).contentShape(.rect)
                }
                .buttonStyle(.plain).padding(.top, 32).accessibilityValue(steps ? "펼쳐짐" : "접힘")
                if steps { Steps(list: turn.steps).padding(.top, 8).padding(.bottom, 8).transition(.opacity) }
            }
            Markdown(text: turn.a, place: room ? .room : .talk).textSelection(.enabled).padding(.top, room ? 34 : turn.steps.isEmpty ? 32 : 8)
                .environment(\.openURL, OpenURLAction { u in
                    guard u.scheme == "sorigul" else { return .systemAction }
                    open(Int(u.pathComponents.dropFirst().first ?? "0") ?? 0, Double(u.lastPathComponent) ?? 0); return .handled
                })
            IconButton("doc.on.doc", "복사", size: 16, color: Look.sub) { UIPasteboard.general.string = turn.a; stage.say("답을 복사했어요") }.frame(width: 44, height: 44).padding(.top, room ? 28 : 0)
            if last, !turn.next.isEmpty {
                Text("연결 질문").face(18, .semibold).frame(height: 28).padding(.top, 32).padding(.bottom, 12)
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(turn.next, id: \.self) { n in
                        Button { ask(n) } label: { HStack(spacing: 8) { Corner().stroke(Look.sub, lineWidth: 1).frame(width: 7, height: 6.5).offset(x: 1, y: -2.7).frame(width: 14); Text(n).multilineTextAlignment(.leading) }.face(14).padding(.horizontal, 12).frame(minHeight: 36).hairline(.rect(cornerRadius: 18)) }.buttonStyle(Pressed())
                    }
                }
            }
        }
    }
}

/// 이어서 물을 말 앞의 꺾인 줄
private struct Corner: Shape {
    func path(in r: CGRect) -> Path {
        Path { p in p.move(to: .init(x: 0.5, y: 0)); p.addLine(to: .init(x: 0.5, y: r.maxY - 2)); p.addQuadCurve(to: .init(x: 2, y: r.maxY - 0.5), control: .init(x: 0.5, y: r.maxY - 0.5)); p.addLine(to: .init(x: r.maxX, y: r.maxY - 0.5)) }
    }
}

/// 답을 만들며 한 일: 그림과 세로줄로 이어 보여 준다
private struct Steps: View {
    let list: [String]
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(list.enumerated()), id: \.offset) { _, s in
                let two = s.split(separator: "|", maxSplits: 1).map(String.init)
                HStack(alignment: .top, spacing: 8) {
                    VStack(spacing: 2) { Pic("square.grid.2x2").font(.system(size: 14)).foregroundStyle(Look.ink).frame(width: 22, height: 22); Rectangle().fill(Look.line).frame(width: 1) }
                    VStack(alignment: .leading, spacing: 8) {
                        Text(two[0]).face(15).frame(height: 22)
                        HStack(spacing: 5) { Text("대상").font(Look.font(11)).foregroundStyle(Look.sub).padding(.horizontal, 7).frame(height: 18).background(Look.well, in: .capsule).hairline(.capsule); Text(two.count > 1 ? two[1] : "인터넷").face(13).lineLimit(1) }
                    }
                }
                .frame(height: 64, alignment: .top)
            }
            HStack(spacing: 8) { Pic("checkmark.circle").font(.system(size: 16)).foregroundStyle(Look.ink).frame(width: 22, height: 22); Text("완료").face(15) }
        }
    }
}

private struct Bubble: View {
    let text: String
    var room = false
    var body: some View { Text(text).face(15).rows(15, room ? 18 : 22).padding(.horizontal, 14).padding(.vertical, 10).background(Look.well, in: .rect(cornerRadius: 12)).padding(.leading, 48).frame(maxWidth: .infinity, alignment: .trailing) }
}

// MARK: 소리챗 판
struct AskSheet: View {
    let record: Record?
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    @State private var chat = Chat(board: true)
    @State private var text = ""
    @State private var picks: [Mention] = []
    @State private var web = false
    @State private var fast = false
    @State private var asking: String?
    @State private var live = ""
    @State private var stageText = ""
    @State private var task: Task<Void, Never>?
    @State private var history = false
    @State private var ready = false
    @State private var panel: Panel?
    @State private var done: [String] = []
    @State private var opened = false
    @State private var room: CGFloat = 700        // 묻는 칸 위에 남은 높이
    @FocusState private var typing: Bool
    private enum Panel { case tools, models, mention }

    var body: some View {
        ZStack(alignment: .bottom) {
            if asking != nil { Glow() }
            HStack(spacing: 0) {
                VStack(spacing: 0) { head; talk.overlay { if panel != nil { Color.clear.contentShape(.rect).onTapGesture { show(nil) } } }; composer.zIndex(1) }.frame(maxWidth: .infinity)
            }
            if history { recent.background(Look.page).transition(.move(edge: .trailing)) }
        }
        .coordinateSpace(.named("ask")).clipped()
        .onAppear { load() }
        .onDisappear { task?.cancel() }
        .task {
            try? await Task.sleep(for: .milliseconds(240)); ready = true
        }
    }

    private var head: some View {
        HStack(spacing: 0) {
            Spark(size: 22)
            Text("소리챗").face(18, .semibold).padding(.leading, 12)
            Tip(record == nil ? "내 기록에서 찾아 답해요. 답이 틀릴 수 있으니 시각 표시를 눌러 확인해 주세요." : "이 기록에서 찾아 답해요. 답이 틀릴 수 있으니 시각 표시를 눌러 확인해 주세요.", size: 19, color: Look.faint).padding(.leading, 4)
            Text("Beta").font(Look.font(11.5, .medium)).foregroundStyle(Look.blueText).frame(width: 35, height: 18).background(Look.pair(0x0D2851, 0xE0EAFE), in: .capsule).padding(.leading, 3)
            Spacer()
            if record == nil { IconButton("list.bullet", "최근 채팅") { typing = false; withAnimation(.easeInOut(duration: 0.3)) { history = true } } }
            IconButton("compose", "새 채팅") { fresh() }
        }
        .padding(.leading, 18).padding(.trailing, 4).containerCornerOffset(.leading, sizeToFit: true).frame(height: 56)
    }

    private var blank: Bool { chat.turns.isEmpty && asking == nil }
    private var talk: some View {
        ScrollViewReader { scroll in
            ScrollView {
                if blank { hello.frame(maxWidth: .infinity, alignment: .leading) } else { VStack(alignment: .leading, spacing: 28) {
                    ForEach(Array(chat.turns.enumerated()), id: \.offset) { i, t in TurnView(turn: t, last: i == chat.turns.count - 1 && asking == nil, ask: { send($0) }, open: { jump(t, $0, $1) }) }
                    if let asking {
                        VStack(alignment: .leading, spacing: 18) {
                            Bubble(text: asking)
                            VStack(alignment: .leading, spacing: 16) {
                                HStack(spacing: 8) { Spinner(); Shimmer(text: stageText) }
                                if !done.isEmpty {
                                    VStack(alignment: .leading, spacing: 0) {
                                        Button { withAnimation(.easeInOut(duration: 0.2)) { opened.toggle() } } label: { HStack(spacing: 8) { Pic("doc.text").font(.system(size: 15)); Text("근거와 처리 과정 보기").face(14, .medium); Spacer(); Pic("chevron.down").font(.system(size: 11, weight: .medium)).rotationEffect(.degrees(opened ? 180 : 0)) }.foregroundStyle(Look.ink).padding(.horizontal, 14).frame(height: 38).contentShape(.rect) }.buttonStyle(.plain)
                                        if opened { VStack(alignment: .leading, spacing: 9) { ForEach(done, id: \.self) { Text($0.replacingOccurrences(of: "|", with: ": ")).face(13, .regular, Look.sub).lineLimit(1) } }.padding(.horizontal, 14).padding(.bottom, 12) }
                                    }
                                    .background(Look.well, in: .rect(cornerRadius: 12)).transition(.opacity)
                                }
                            }
                            if !live.isEmpty { Markdown(text: Prompts.answer(live).0, place: .talk) }
                        }
                    }
                    Color.clear.frame(height: 1).id("end")
                }
                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20).padding(.vertical, 16) }
            }
            .defaultScrollAnchor(blank ? .bottom : nil)          // 첫 인사는 묻는 칸 바로 위에 붙는다
            .scrollDismissesKeyboard(.interactively)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { room = $0 }
            .onChange(of: chat.turns.count) { withAnimation(.easeInOut(duration: 0.3)) { scroll.scrollTo("end", anchor: .bottom) } }
            .onChange(of: asking) { if asking != nil { withAnimation(.easeInOut(duration: 0.3)) { scroll.scrollTo("end", anchor: .bottom) } } }
        }
    }

    private var hello: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(record == nil ? "내 받아쓰기 내용에서\n궁금한 내용을 물어보세요" : "이 기록에서\n궁금한 내용을 물어보세요").face(20, .bold).lineSpacing(5).fixedSize(horizontal: false, vertical: true).padding(.bottom, 17.5)
            ForEach(Array(tips.enumerated()), id: \.offset) { i, t in
                if ready {
                    Button { send(t) } label: { HStack(spacing: 6) { Pic(icons[i]).font(.system(size: 13)).frame(width: 16); Text(t) }.face(14).padding(.horizontal, 12).frame(height: 36).hairline(.capsule) }.buttonStyle(Pressed())
                } else { HStack(spacing: 8) { Bone().frame(width: 20); Bone().frame(width: [180, 100, 80, 120][i]) }.frame(height: 20).frame(height: 36) }
            }
        }
        .padding(.horizontal, 20).padding(.bottom, 40)
    }
    private var icons: [String] { record == nil ? ["info.circle", "book", "checkmark.circle", "doc"] : ["text.alignleft", "checkmark.circle", "bubble", "doc"] }
    private var tips: [String] { record == nil ? ["소리챗으로 무엇을 할 수 있나요?", "최근 회의 결정 사항 정리", "오늘 할 일 정리", "다음 업무 준비하기"] : ["핵심만 세 줄로 알려 줘", "정해진 것과 할 일은?", "가장 많이 나온 이야기는?", "이어서 확인할 것은?"] }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 16) {
            if !picks.isEmpty {
                ScrollView(.horizontal) { HStack(spacing: 6) { ForEach(picks, id: \.self) { p in Button { picks.removeAll { $0 == p } } label: { HStack(spacing: 5) { Text("@" + p.name(library)).lineLimit(1); Pic("xmark").font(.system(size: 10)) }.face(13, .regular, Look.blueText).padding(.horizontal, 10).frame(height: 28).background(Look.mark, in: .capsule) }.buttonStyle(Pressed()) } } }.scrollIndicators(.hidden).padding(.bottom, -6)
            }
            TextField("", text: $text, prompt: Text(record == nil ? "@로 참석자, 폴더, 보드를 선택해 물어보세요" : "이 기록에 대해 물어보세요").foregroundStyle(Look.faint), axis: .vertical).face(15).lineLimit(1...6).focused($typing).frame(minHeight: 22)
                .onChange(of: text) { if record == nil, word != nil { show(.mention) } else if panel == .mention { show(nil) } }
            HStack(spacing: 0) {
                tool("plus", "도구", on: panel == .tools) { typing = false; show(panel == .tools ? nil : .tools) }
                if record == nil { tool("at", "멘션", on: false) { if panel == .mention { show(nil) } else { if word == nil { text += text.isEmpty || text.hasSuffix(" ") ? "@" : " @" }; typing = true; show(.mention) } }.padding(.leading, 6) }
                if web { Button { web = false } label: { HStack(spacing: 4) { Pic("globe"); Text("웹 검색"); Pic("xmark").font(.system(size: 10)) }.face(13, .regular, Look.blueText).padding(.horizontal, 10).frame(height: 28).background(Look.mark, in: .capsule) }.buttonStyle(Pressed()).padding(.leading, 8) }
                Spacer()
                Button { typing = false; show(panel == .models ? nil : .models) } label: { HStack(spacing: 6) { Text(fast ? "빠름" : "표준"); Pic("chevron.down").font(.system(size: 10, weight: .medium)) }.face(14, .regular, asking == nil ? Look.ink : Look.faint).frame(width: 72, height: 34).background(panel == .models ? Look.note : .clear, in: .capsule).contentShape(.rect) }.buttonStyle(Pressed()).disabled(asking != nil).accessibilityLabel("AI 모델 선택").accessibilityValue(fast ? "빠름" : "표준")
                SendButton(on: !clean.isEmpty, busy: asking != nil, send: { send(text) }, stop: { task?.cancel() }).padding(.leading, 8)
            }
        }
        .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 8).background(Look.page, in: .rect(cornerRadius: 24))
        .overlay { if typing || !text.isEmpty { RoundedRectangle(cornerRadius: 24).strokeBorder(Look.rainbow, lineWidth: 1) } else { RoundedRectangle(cornerRadius: 24).strokeBorder(Look.edge, lineWidth: 1) } }
        .animation(.easeInOut(duration: 0.2), value: typing)
        .overlay(alignment: .top) { VStack(spacing: 0) { if let panel { board(panel).transition(.opacity) } }.frame(height: 0, alignment: .bottom).offset(y: -8) }
        .padding(.horizontal, 16).padding(.bottom, 16)
    }
    private func tool(_ icon: String, _ name: String, on: Bool, _ go: @escaping () -> Void) -> some View {
        Button(action: go) { Pic(icon).face(15, .regular, asking == nil ? Look.ink : Look.faint).frame(width: 32, height: 32).background(on ? Look.note : .clear, in: .circle).contentShape(.rect) }.buttonStyle(Pressed()).disabled(asking != nil).accessibilityLabel(name).accessibilityAddTraits(on ? .isSelected : [])
    }
    private func show(_ p: Panel?) { withAnimation(.easeInOut(duration: 0.2)) { panel = p } }

    /// 묻는 칸 바로 위에 뜨는 넓은 상자
    private func board(_ p: Panel) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            switch p {
            case .tools:
                choice("square.and.arrow.up.on.square", "연결", "캘린더와 미리 알림 이어 쓰기") { stage.close { nav.go(.links) } }
                choice("globe", "웹 검색", "인터넷에서도 찾아 답하기", on: web) { if AI.place == .google { web.toggle(); show(nil) } else { stage.close { nav.go(.ai) } } }
            case .models:
                Text("AI 모델 선택").face(13, .regular, Look.sub).frame(height: 18)
                choice("sparkle.magnifyingglass", "표준", "여러 자료를 살펴보거나 까다로운 질문에 알맞아요", on: !fast) { fast = false; show(nil) }
                choice("hare", "빠름", "금방 확인할 수 있는 간단한 질문에 알맞아요", on: fast) { fast = true; show(nil) }
            case .mention: MentionList(word: word ?? "", height: min(236, room - 8)) { m in
                if !picks.contains(m) { picks.append(m) }
                if let i = text.lastIndex(of: "@") { text = String(text[..<i]) }
                show(nil)
            }
            }
        }
        .padding(p == .mention ? 0 : 12).frame(maxWidth: .infinity, alignment: .leading)
        .background(Look.page, in: .rect(cornerRadius: 20)).clipShape(.rect(cornerRadius: 20)).hairline(.rect(cornerRadius: 20))
    }
    private func choice(_ icon: String, _ name: String, _ about: String, on: Bool = false, _ go: @escaping () -> Void) -> some View {
        Button(action: go) {
            HStack(spacing: 8) {
                Pic(icon).face(17).frame(width: 24)
                VStack(alignment: .leading, spacing: 0) { Text(name).face(15, .medium).frame(height: 22); Text(about).face(13, .regular, Look.sub).lineLimit(1).frame(height: 18) }
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 8).frame(height: 56).background(on ? Look.note : .clear, in: .rect(cornerRadius: 12)).contentShape(.rect)
        }
        .buttonStyle(RowPressed(inset: 0)).accessibilityAddTraits(on ? .isSelected : [])
    }
    /// 지금 적고 있는 '@낱말'
    private var word: String? {
        guard let i = text.lastIndex(of: "@"), i == text.startIndex || text[text.index(before: i)].isWhitespace else { return nil }
        let w = text[text.index(after: i)...]
        return w.contains(where: \.isWhitespace) ? nil : String(w)
    }
    private var clean: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var recent: some View {
        VStack(spacing: 0) {
            ZStack { Text("최근 채팅").face(16, .semibold); HStack { IconButton("chevron.left", "뒤로") { withAnimation(.easeInOut(duration: 0.3)) { history = false } }; Spacer() } }.padding(.horizontal, 8).frame(height: 48).padding(.top, 4)
            ChatHistory(board: true) { c in chat = c; withAnimation(.easeInOut(duration: 0.3)) { history = false } }
        }
        .frame(maxHeight: .infinity, alignment: .top)
    }

    private func load() { if let record { chat.turns = record.asks.map { .init(q: $0.q, a: $0.a, at: $0.at, next: $0.next) } } }
    private func fresh() {
        task?.cancel()
        if let record, !record.asks.isEmpty {
            stage.dialog { AskBox(title: "새로 시작할까요?", message: "이 기록에서 묻고 답한 내용이 지워져요.", yes: "새 채팅", tone: .red) { record.asks = []; library.save(record); chat = Chat(board: true) } }
        } else { chat = Chat(board: true) }
    }

    private func send(_ raw: String) {
        let q = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, asking == nil else { return }
        guard AI.place != .none else { stage.close { nav.go(.ai) }; return }
        consent(stage, prefs) { run(q) }
    }

    private func run(_ q: String) {
        text = ""; typing = false; show(nil); done = []; opened = false; asking = q; live = ""; stageText = "무엇을 찾을지 정하는 중…"
        let scope = record.map { [$0] } ?? library.alive.filter { r in !r.segments.isEmpty && r.kind != .trans && (picks.isEmpty || picks.contains { $0.has(r) }) }
        let texts = scope.map { RecordText($0) }
        let before = chat.turns.suffix(4).map { AI.Turn(q: $0.q, a: $0.a) }
        let google = AI.place == .google, useWeb = web && google, model = fast && google ? "fast" : nil
        task = Task {
            defer { asking = nil; live = "" }
            do {
                try await Task.sleep(for: .milliseconds(350))
                let parts = await Task.detached { Finder.parts(q, texts, room: AI.room) }.value
                withAnimation(.easeInOut(duration: 0.2)) { done = trail(texts.count, parts.map(\.0.title), false) }
                stageText = parts.isEmpty ? "답을 쓰는 중…" : "기록 \(parts.count)개를 읽는 중…"
                let prompt = parts.isEmpty
                    ? "사용자는 받아쓰기 앱 ‘소리글’을 쓰고 있습니다. 소리글은 녹음·파일·YouTube를 글로 바꾸고 요약, 질문, 퀴즈, 슬라이드, 문서 번역을 합니다. 아직 찾을 수 있는 기록이 없습니다.\n\n[질문]\n\(q)\n\n짧고 친절하게 답하세요."
                    : Prompts.ask(q, parts) + (useWeb ? "\n기록에 없는 것은 웹에서 찾아 답해도 됩니다. 그때는 웹에서 찾았다고 적으세요." : "")
                let got = try await AI.shared.ask(prompt, turns: before, web: useWeb, model: model) { part in await MainActor.run { live = part; stageText = "답을 쓰는 중…" } }
                let (a, next) = Prompts.answer(got)
                let steps = trail(texts.count, parts.map(\.0.title), useWeb)
                let turn = Chat.Turn(q: q, a: a, at: Date().timeIntervalSince1970, next: next, steps: steps, refs: parts.map(\.0.id))
                chat.turns.append(turn)
                if let record { record.asks.append(Ask(q: q, a: a, next: next)); library.save(record) } else { keep() }
            } catch is CancellationError { stage.say("답을 멈췄어요"); text = q } catch { stage.say((error as? Trouble)?.text ?? "답을 받지 못했어요. 잠시 뒤에 다시 해 주세요"); text = q }
        }
    }
    private func trail(_ n: Int, _ names: [String], _ web: Bool) -> [String] { ["기록 찾기|기록 \(n)개"] + names.prefix(8).enumerated().map { "기록 \($0.offset + 1) 읽기|\($0.element)" } + (web ? ["웹 검색|인터넷"] : []) }
    private func keep() { chat.at = Date().timeIntervalSince1970; library.chats.removeAll { $0.id == chat.id }; library.chats.insert(chat, at: 0) }

    private func jump(_ t: Chat.Turn, _ n: Int, _ at: Double) {
        guard let r = record ?? library.find(t.refs.indices.contains(n - 1) ? t.refs[n - 1] : t.refs.first ?? "") else { stage.say("이 기록을 찾지 못했어요"); return }
        nav.jump = .init(id: r.id, at: at)
        stage.close { if record == nil { nav.go(.record(r)) } }
    }
}

enum Mention: Hashable {
    case person(String), folder(String), board(String)
    @MainActor func name(_ l: Library) -> String { switch self { case .person(let n): n; case .folder(let f): f.isEmpty ? Library.base : f; case .board(let id): l.find(id)?.title ?? "보드" } }
    @MainActor func has(_ r: Record) -> Bool { switch self { case .person(let n): r.speakers.contains { r.name($0) == n } || r.people.contains(n); case .folder(let f): r.folder == f; case .board(let id): r.id == id } }
}

/// '@'를 적으면 묻는 칸 위에 뜨는 목록: 참석자, 폴더, 보드
private struct MentionList: View {
    let word: String
    let height: CGFloat
    let pick: (Mention) -> Void
    @Environment(Library.self) private var library
    var body: some View {
        let groups = all.map { ($0.0, $0.1.filter { word.isEmpty || $0.name(library).localizedCaseInsensitiveContains(word) }) }.filter { !$0.1.isEmpty }
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                if groups.isEmpty { Text("맞는 것이 없어요").face(14, .regular, Look.sub).frame(maxWidth: .infinity).frame(height: 120) }
                ForEach(Array(groups.enumerated()), id: \.element.0) { i, g in
                    Text(g.0).face(13, .regular, Look.sub).frame(height: 18).padding(.top, i == 0 ? 0 : 16).padding(.bottom, 8)
                    ForEach(g.1, id: \.self) { m in
                        Button { pick(m) } label: {
                            HStack(spacing: 8) {
                                switch m {
                                case .person: EmptyView()
                                case .folder: Pic("folder").face(15).frame(width: 20)
                                case .board: Pic("doc.text").face(15).frame(width: 20)
                                }
                                Text(m.name(library)).face(15).lineLimit(1)
                                if case .person(let n) = m, library.people.contains(where: { $0.me && $0.name == n }) { Text("나").face(10, .regular, Look.sub).frame(width: 25, height: 22).background(Look.well, in: .capsule) }
                                Spacer(minLength: 0)
                            }
                            .frame(height: 42).contentShape(.rect)
                        }
                        .buttonStyle(RowPressed(inset: -8))
                    }
                }
            }
            .padding(12)
        }
        .scrollIndicators(.hidden).frame(height: max(120, height))
        .mask(LinearGradient(stops: [.init(color: .black, location: 0), .init(color: .black, location: 0.8), .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom))
    }
    private var all: [(String, [Mention])] {
        var seen = Set<String>()
        let people = library.people.sorted { ($0.me ? 0 : 1) < ($1.me ? 0 : 1) }.map(\.name) + library.boards.flatMap { $0.names.values.sorted() }
        return [("참석자", people.filter { !$0.isEmpty && seen.insert($0).inserted }.map { .person($0) }), ("폴더", ([""] + library.folders).map { .folder($0) }), ("보드", library.boards.filter { !$0.segments.isEmpty }.prefix(100).map { .board($0.id) })]
    }
}

struct ChatHistory: View {
    let board: Bool
    let open: (Chat) -> Void
    @Environment(Library.self) private var library
    @Environment(Stage.self) private var stage
    var body: some View {
        let list = library.chats.filter { $0.board == board && !$0.turns.isEmpty }.sorted { $0.at > $1.at }
        if list.isEmpty { Empty(icon: "bubble", title: "아직 나눈 채팅이 없어요") }
        else {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(list.enumerated()), id: \.element.id) { i, c in
                        if i == 0 || day(list[i - 1]) != day(c) { Text(day(c)).face(14, .regular, Look.faint).frame(height: 24).padding(.horizontal, 24).padding(.top, i == 0 ? 18 : 10).padding(.bottom, 2) }
                        HStack(spacing: 0) {
                            Button { open(c) } label: {
                                HStack(spacing: 8) {
                                    Pic("tab.talk").face(16, .regular, Look.faint).frame(width: 24)
                                    VStack(alignment: .leading, spacing: 2) { Text(c.title).face(14).lineLimit(1).frame(height: 20); Text(dayText(c.at)).face(13, .regular, Look.sub).frame(height: 20) }
                                    Spacer(minLength: 0)
                                }
                                .padding(.leading, 24).frame(height: 58).contentShape(.rect)
                            }
                            .buttonStyle(RowPressed())
                            Button { stage.sheet { SheetRow(icon: "trash", title: "삭제", tint: Look.red) { library.chats.removeAll { $0.id == c.id }; stage.close() }.padding(.top, 8).padding(.bottom, 24) } } label: { Pic("more").face(15, .regular, Look.faint).frame(width: 48, height: 48).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("더보기").padding(.trailing, 18)
                        }
                    }
                }
                .padding(.bottom, 40)
            }
        }
    }
    private func day(_ c: Chat) -> String {
        let d = Date(timeIntervalSince1970: c.at), cal = Calendar.current
        if cal.isDateInToday(d) { return "오늘" }; if cal.isDateInYesterday(d) { return "어제" }
        return d > .now.addingTimeInterval(-7 * 86400) ? "지난 7일" : "이전"
    }
}

// MARK: AI 채팅
struct Brain: Identifiable, Hashable {
    let id: String, name: String, about: String
    static func of(_ id: String) -> Brain {
        if id == "auto" { return .init(id: id, name: "자동", about: "지금 쓸 수 있는 것 가운데 알맞은 모델이 답해요") }
        if id == "device" { return .init(id: id, name: "Apple Intelligence", about: "이 기기 안에서만 답해요. 밖으로 나가지 않아요") }
        guard !id.isEmpty else { return .init(id: id, name: "지난 모델", about: "이 채팅에서 쓴 모델을 알 수 없어요") }
        let name = id.split(separator: "-").map { $0.prefix(1).uppercased() + $0.dropFirst() }.joined(separator: " ")
        return .init(id: id, name: name, about: id.contains("lite") ? "가볍고 빨라요" : id.contains("pro") ? "어려운 문제를 깊이 생각해요" : "빠르고 두루 잘해요")
    }
    static func all() async -> [Brain] {
        guard AI.place != .none else { return [] }
        return ["auto"].map(of) + (AI.hasDevice ? [of("device")] : []) + (await AI.shared.list()).map(of)
    }
}

private struct BrainMark: View {
    let brain: Brain
    var size: CGFloat = 32
    var body: some View {
        if brain.id == "auto" { Spark(size: size) }
        else {
            let hue = brain.id == "device" ? Color(hex: 0x8A8D96) : brain.id.contains("lite") ? Color(hex: 0x1FAF6B) : brain.id.contains("pro") ? Color(hex: 0x9A5CF0) : Color(hex: 0x3F7BFF)
            Circle().fill(hue.gradient).frame(width: size, height: size).overlay(Pic(brain.id == "device" ? "ipad.and.iphone" : brain.id.contains("lite") ? "bolt.fill" : brain.id.contains("pro") ? "brain" : "sparkle").font(.system(size: size * 0.48, weight: .semibold)).foregroundStyle(.white))
        }
    }
}

struct ChatTab: View {
    @Environment(Nav.self) private var nav
    @Environment(Prefs.self) private var prefs
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    @State private var brains: [Brain]?
    var body: some View {
        let chats = library.chats.filter { !$0.board && !$0.turns.isEmpty }.sorted { $0.at > $1.at }
        Group {
            if !chats.isEmpty {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 8) {
                        Text("지난 기록을 보거나 새 채팅을 시작해 보세요").face(15, .semibold).frame(height: 22).padding(.top, 18)
                        ForEach(chats) { c in
                            HStack(spacing: 0) {
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(c.title).face(16, .medium).lineLimit(1).frame(height: 24)
                                    HStack(spacing: 4) { BrainMark(brain: .of(c.model), size: 20); Text(Brain.of(c.model).name).face(14, .medium, Look.faint) }.frame(height: 20)
                                }
                                .frame(maxWidth: .infinity, alignment: .leading)
                                Button { menu(c) } label: { Pic("more").face(18.6, .regular, Look.faint).frame(width: 48, height: 48).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("더보기")
                            }
                            .padding(.leading, 16).padding(.trailing, 16).frame(height: 80).background(Look.card, in: .rect(cornerRadius: 16)).contentShape(.rect)
                            .onTapGesture { nav.go(.room(c.model, c.id)) }.onLongPress { menu(c) }
                        }
                    }
                    .padding(.horizontal, 18).padding(.bottom, 150)
                }
                .askAware(.chat)
            } else if let brains {
                if brains.isEmpty { Empty(icon: "sparkles", title: "채팅에는 AI가 필요해요", detail: "구글의 무료 키를 넣으면\n여러 모델과 이야기할 수 있어요", button: "AI 키 넣기") { nav.go(.ai) } }
                else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("이야기할 AI 모델을 골라 보세요").face(15, .semibold).frame(height: 22).padding(.top, 16).padding(.bottom, 8)
                            ForEach(brains) { b in
                                Button { nav.go(.room(b.id, nil)) } label: {
                                    HStack(spacing: 10) {
                                        BrainMark(brain: b, size: 24)
                                        VStack(alignment: .leading, spacing: 4) { Text(b.name).face(16, .semibold).frame(height: 24); Text(b.about).face(14, .regular, Look.sub).lineLimit(1).frame(height: 20) }
                                        Spacer()
                                    }
                                    .padding(.horizontal, 10).frame(height: 64).background(Look.card, in: .rect(cornerRadius: 16)).contentShape(.rect)
                                }
                                .buttonStyle(Pressed())
                            }
                        }
                        .padding(.horizontal, 16).padding(.bottom, 150)
                    }
                    .scrollIndicators(.hidden)
                }
            } else { Dots().frame(maxHeight: .infinity) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .topBar {
            HStack(spacing: 0) {
                Text("AI 채팅").face(24, .bold)
                Spacer()
                IconButton("info.circle", "이용 안내") { stage.dialog { AskBox(title: "AI 채팅", message: "고른 모델과 바로 이야기해요.\n내 기록에서 찾으려면 소리챗을 써 보세요.", no: "닫기", yes: "확인") {} } }
                IconButton("compose", "새 채팅") { if AI.place == .none { nav.go(.ai) } else { stage.sheet { BrainSheet(now: prefs.model) { b in prefs.model = b.id; nav.go(.room(b.id, nil)) } } } }
            }
            .padding(.leading, 16).padding(.trailing, 4).containerCornerOffset(.leading, sizeToFit: true).frame(height: 56)
        }
        .scrollEdgeEffectStyle(.hard, for: .top)
        .background(Look.ground.ignoresSafeArea())
        .task(id: prefs.hasKey) { brains = await Brain.all() }
    }
    private func menu(_ c: Chat) { stage.sheet { ChatMenu(chat: c) } }
}

private struct ChatMenu: View {
    let chat: Chat
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    var body: some View {
        VStack(spacing: 0) {
            SheetRow(icon: "pencil", title: "이름 변경") { stage.close { stage.dialog { NameBox(title: "이름 변경", hint: "채팅 이름", limit: 48, start: chat.title) { n in if let i = library.chats.firstIndex(where: { $0.id == chat.id }) { library.chats[i].name = n } } } } }
            SheetRow(icon: "trash", title: "삭제", tint: Look.red) { stage.close { stage.dialog { AskBox(title: "채팅을 삭제할까요?", message: "나눈 이야기가 지워지고 되돌릴 수 없어요.", yes: "삭제", tone: .red) { library.chats.removeAll { $0.id == chat.id } } } } }
        }
        .padding(.top, 8).padding(.bottom, 24)
    }
}

/// 채팅방에서 여는 지난 채팅 목록. 고르면 그 방으로 바꿔 들어간다.
struct Rooms: View {
    let now: String
    @Environment(Nav.self) private var nav
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    var body: some View {
        let chats = library.chats.filter { !$0.board && !$0.turns.isEmpty }.sorted { $0.at > $1.at }
        VStack(spacing: 0) {
            Header(title: "최근 채팅") { IconButton("compose", "새 채팅") { nav.swap(2, .room(prefs.model, "new-" + UUID().uuidString)) } }
            if chats.isEmpty { Empty(icon: "bubble", title: "아직 나눈 채팅이 없어요") }
            else {
                ScrollView {
                    LazyVStack(spacing: 0) {
                        ForEach(chats) { c in
                            HStack(spacing: 0) {
                                Button { if Finger.spent { return }; if c.id == now { nav.back() } else { nav.swap(2, .room(c.model, c.id)) } } label: {
                                    VStack(alignment: .leading, spacing: 4) {
                                        Text(c.title).face(15).lineLimit(1).frame(height: 22)
                                        HStack(spacing: 4) { BrainMark(brain: .of(c.model), size: 20); Text(Brain.of(c.model).name).face(14, .regular, Look.faint) }.frame(height: 22)
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 24).frame(height: 72).contentShape(.rect)
                                }
                                .buttonStyle(RowPressed()).onLongPress { menu(c) }
                                Button { menu(c) } label: { Pic("more").face(18.6, .regular, Look.faint).frame(width: 48, height: 48).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("더보기").padding(.trailing, 8)
                            }
                        }
                    }
                    .padding(.top, 12).padding(.bottom, 40)
                }
            }
        }
        .background(Look.page.ignoresSafeArea())
    }
    private func menu(_ c: Chat) { stage.sheet { ChatMenu(chat: c) } }
}

struct Room: View {
    let model: String
    let chat: String?
    @Environment(Nav.self) private var nav
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    @State private var brain = Brain.of("auto")
    @State private var now = Chat()
    @State private var text = ""
    @State private var web = false
    @State private var refs: (String, String)?
    @State private var asking: String?
    @State private var live = ""
    @State private var task: Task<Void, Never>?
    @State private var hint = 0
    @FocusState private var typing: Bool
    private let hints = ["무엇이든 물어보세요", "이메일 초안을 부탁해 보세요", "어려운 글을 쉽게 풀어 달라고 해 보세요", "여행 계획을 함께 세워 보세요"]

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                IconButton("chevron.left", "뒤로") { nav.back() }
                Button { typing = false; stage.sheet { BrainSheet(now: brain.id) { swap($0) } } } label: { HStack(spacing: 8) { BrainMark(brain: brain, size: 24); Text(brain.name).face(18, .semibold).lineLimit(1); Pic("chevron.down").face(12, .medium) }.frame(height: 48).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("AI 모델 선택").accessibilityValue(brain.name)
                Spacer()
                IconButton("list.bullet", "최근 채팅") { typing = false; nav.go(.rooms(now.id)) }
                IconButton("compose", "새 채팅") { task?.cancel(); now = Chat(model: brain.id) }
            }
            .padding(.horizontal, 4).containerCornerOffset(.leading, sizeToFit: true).frame(height: 56)
            if now.turns.isEmpty, asking == nil {
                VStack(spacing: 0) { BrainMark(brain: brain, size: 48); Text(brain.name).face(16, .semibold).frame(height: 24).padding(.top, 16); Text(brain.about).face(14, .regular, Look.sub).multilineTextAlignment(.center).frame(minHeight: 20).padding(.top, 4) }.padding(.bottom, 56).frame(maxWidth: .infinity, maxHeight: .infinity).contentShape(.rect).onTapGesture { typing = false }
            } else {
                ScrollViewReader { scroll in
                    ScrollView {
                        VStack(alignment: .leading, spacing: 28) {
                            ForEach(Array(now.turns.enumerated()), id: \.offset) { _, t in TurnView(turn: t, last: false, room: true, ask: { _ in }, open: { _, _ in }) }
                            if let asking { VStack(alignment: .leading, spacing: 18) { Bubble(text: asking, room: true); if live.isEmpty { HStack(spacing: 8) { Ring(); Text("답변 구성 중...").face(15, .regular, Look.sub) } } else { Markdown(text: live, place: .room) } } }
                            Color.clear.frame(height: 1).id("end")
                        }
                        .padding(.horizontal, 18).padding(.vertical, 18)
                    }
                    .scrollDismissesKeyboard(.interactively)
                    .onAppear { scroll.scrollTo("end", anchor: .bottom) }
                    .onChange(of: now.turns.count) { withAnimation(.easeInOut(duration: 0.3)) { scroll.scrollTo("end", anchor: .bottom) } }
                    .onChange(of: asking) { if asking != nil { withAnimation(.easeInOut(duration: 0.3)) { scroll.scrollTo("end", anchor: .bottom) } } }
                }
            }
            composer
        }
        .background(Look.page.ignoresSafeArea())
        .onAppear {
            guard now.turns.isEmpty else { return }
            brain = .of(model); now.model = model
            if let chat, let c = library.chats.first(where: { $0.id == chat }) { now = c }
        }
        .onChange(of: library.chats.count) { if asking == nil, !now.turns.isEmpty, !library.chats.contains(where: { $0.id == now.id }) { now = Chat(model: brain.id) } }
        .onDisappear { if !(nav.paths[nav.tab] ?? []).contains(where: { if case .rooms = $0 { true } else { false } }) { task?.cancel() } }
        .task { while !Task.isCancelled { try? await Task.sleep(for: .seconds(4)); withAnimation(.easeInOut(duration: 0.3)) { hint += 1 } } }
    }

    private var composer: some View {
        VStack(alignment: .leading, spacing: 20) {
            if let refs { HStack(spacing: 8) { Pic("doc.text"); Text(refs.0).lineLimit(1); Button { self.refs = nil } label: { Pic("xmark").font(.system(size: 11)) }.accessibilityLabel("빼기") }.face(13).padding(.horizontal, 12).frame(height: 32).background(Look.note, in: .capsule) }
            ZStack(alignment: .leading) {
                if text.isEmpty { Text(now.turns.isEmpty ? hints[hint % hints.count] : "필요한 내용을 입력해 주세요").face(15, .regular, Look.faint).id(hint).transition(.opacity).allowsHitTesting(false) }
                TextField("", text: $text, axis: .vertical).face(15).lineLimit(1...6).focused($typing).accessibilityLabel("메시지")
            }
            .frame(minHeight: 20)
            HStack(spacing: 2) {
                Button { FilePicker.shared.open(Reader.types) { attach($0) } } label: { Pic("plus").face(14).frame(width: 32, height: 32).contentShape(.rect) }.buttonStyle(Pressed()).accessibilityLabel("자료 첨부")
                if brain.id != "device" { Button { web.toggle() } label: { HStack(spacing: 4) { Pic("globe").face(13, .regular, web ? Look.blueText : Look.ink).frame(width: 16); Text("웹 검색") }.face(14, .regular, web ? Look.blueText : Look.ink).padding(.horizontal, 6).frame(height: 34).background(web ? Look.mark : .clear, in: .capsule).contentShape(.rect) }.buttonStyle(Pressed()).accessibilityAddTraits(web ? .isSelected : []) }
                Spacer()
                SendButton(on: !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, busy: asking != nil, size: 34, send: send, stop: { task?.cancel() })
            }
        }
        .padding(.horizontal, 20).padding(.top, 20).padding(.bottom, 20)
        .background {
            let shape = UnevenRoundedRectangle(topLeadingRadius: 24, topTrailingRadius: 24)
            shape.fill(Look.page).overlay(shape.strokeBorder(Look.edge, lineWidth: 1)).padding(.horizontal, -1).padding(.bottom, -60).ignoresSafeArea(edges: .bottom)
        }
    }

    private func swap(_ b: Brain) { guard b.id != brain.id else { return }; task?.cancel(); brain = b; now = Chat(model: b.id); prefs.model = b.id }
    private func attach(_ u: URL) { stage.read(u) { refs = (u.lastPathComponent, String($0.prefix(60000))) } }

    private func send() {
        let q = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, asking == nil else { return }
        guard AI.place != .none else { nav.go(.ai); return }
        consent(stage, prefs, model: brain.id) {
            text = ""; asking = q; live = ""
            let before = now.turns.suffix(10).map { AI.Turn(q: $0.q, a: $0.a) }, file = refs, id = brain.id, useWeb = web
            refs = nil
            task = Task {
                defer { asking = nil; live = "" }
                do {
                    let a = try await AI.shared.ask((file.map { "[첨부 자료: \($0.0)]\n\($0.1.prefix(AI.room(id)))\n[자료 끝]\n\n" } ?? "") + q, system: "당신은 친절하고 정확한 한국어 비서입니다. 모르는 것은 모른다고 말하고 지어내지 않습니다. 필요하면 '## ' 소제목과 '- ' 목록을 씁니다.", turns: before, web: useWeb, model: id) { part in await MainActor.run { live = part } }
                    now.turns.append(.init(q: q, a: a, at: Date().timeIntervalSince1970)); now.at = Date().timeIntervalSince1970
                    library.chats.removeAll { $0.id == now.id }; library.chats.insert(now, at: 0)
                } catch is CancellationError { text = q } catch { text = q; stage.say((error as? Trouble)?.text ?? "답을 받지 못했어요. 잠시 뒤에 다시 해 주세요") }
            }
        }
    }
}

struct BrainSheet: View {
    let now: String
    let pick: (Brain) -> Void
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @State private var brains: [Brain]?
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("AI 모델 선택").face(16, .semibold).frame(height: 24).padding(.horizontal, 12)
            Text("모델을 고르면 새 채팅이 시작돼요").face(14, .regular, Look.sub).frame(height: 20).padding(.top, 4).padding(.bottom, 12).padding(.horizontal, 12)
            ScrollView {
                VStack(spacing: 8) {
                    if brains?.isEmpty == true {
                        VStack(spacing: 16) { Text("구글의 무료 키를 넣으면\n여러 모델과 이야기할 수 있어요").face(14, .regular, Look.sub).multilineTextAlignment(.center); PillButton(title: "AI 키 넣기", height: 44, wide: false) { stage.close { nav.go(.ai) } } }.frame(maxWidth: .infinity).padding(.top, 8)
                    }
                    if brains == nil { Dots().frame(maxWidth: .infinity).frame(height: 120) }
                    ForEach(brains ?? []) { b in
                        Button { stage.close { pick(b) } } label: { HStack(spacing: 10) { BrainMark(brain: b, size: 24); VStack(alignment: .leading, spacing: 2) { Text(b.name).face(15, .medium).frame(height: 22); Text(b.about).face(14, .regular, Look.sub).frame(height: 20) }; Spacer() }.padding(.horizontal, 10).frame(height: 64).overlay { if b.id == now { RoundedRectangle(cornerRadius: 16).strokeBorder(Look.main, lineWidth: 1) } }.contentShape(.rect) }.buttonStyle(Pressed()).accessibilityAddTraits(b.id == now ? .isSelected : [])
                    }
                }
            }
            .frame(height: min(600, CGFloat(max(2, brains?.count ?? 2)) * 72 - 8))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 12).padding(.top, 8).padding(.bottom, 24).task { brains = await Brain.all() }
    }
}

/// 글이 들어올 자리. 어두운 띠가 왼쪽에서 오른쪽으로 지나간다.
private struct Bone: View {
    @State private var start = Date.now
    var body: some View {
        TimelineView(.animation) { now in
            let p = now.date.timeIntervalSince(start).truncatingRemainder(dividingBy: 1.5) / 1.5 * 2
            RoundedRectangle(cornerRadius: 10).fill(LinearGradient(colors: [Look.note, Look.ground, Look.note], startPoint: .init(x: p - 0.5, y: 0.5), endPoint: .init(x: p + 0.5, y: 0.5)))
        }
        .accessibilityHidden(true)
    }
}
