import SwiftUI
import WebKit

enum Pane: String, CaseIterable { case summary = "요약", memo = "메모", script = "스크립트" }

/// 기록 하나: 요약, 메모, 스크립트. 넓은 화면에서는 둘로 나눠 본다.
struct RecordView: View {
    @Bindable var record: Record
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    @Environment(Work.self) private var work
    @State private var left = Pane.summary
    @State private var right = Pane.script
    @State private var one = Pane.summary
    @State private var player = Player()
    @State private var video = Video()
    @State private var memo = Pad()
    @State private var finding = false
    @State private var query = ""
    @State private var saveTask: Task<Void, Never>?
    @State private var flow = false                // 요약 칸에서 시간순 요약을 보고 있는가
    @State private var spot = 0.0                  // 소리가 없는 기록에서 찾아간 자리
    @State private var pull = 0                    // 늘어나면 스크립트가 지금 대목으로 옮겨 간다
    @State private var wide = false                 // 가로로 넓을 때만 두 칸으로 나눈다
    @FocusState private var typing: Bool
    private var two: Bool { prefs.split && wide }
    private static var window: CGSize? { UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow?.bounds.size }.first }

    var body: some View {
            VStack(spacing: 0) {
                if finding { findBar } else { top }
                if two {
                    HStack(spacing: 0) {
                        VStack(spacing: 0) {
                            HStack(spacing: 0) {
                                Menu {
                                    Picker("왼쪽 화면", selection: Binding { left } set: { new in left = new; if right == new { right = Pane.allCases.last { $0 != new }! } }) { ForEach(Pane.allCases, id: \.self) { Text($0.rawValue).tag($0) } }.pickerStyle(.inline).labelsHidden()
                                } label: { HStack(spacing: 7) { Text(left.rawValue).face(15, .semibold); Pic("chevron.down").face(10, .medium) }.padding(.horizontal, 6).frame(height: 48).contentShape(.rect) }
                                .buttonStyle(.plain).padding(.leading, 16).accessibilityLabel("왼쪽 화면 탭").accessibilityValue(left.rawValue)
                                Spacer(minLength: 0)
                            }
                            Rectangle().fill(Look.line).frame(height: 1)
                            pane(left)
                        }
                        Rectangle().fill(Look.line).frame(width: 1).ignoresSafeArea(edges: .bottom)
                        VStack(spacing: 0) { tabs(Pane.allCases.filter { $0 != left }, $right); pane(right) }
                    }
                } else { tabs(record.isDoc ? [.summary, .memo, .script] : Pane.allCases, $one); pane(one) }
            }
            .overlay(alignment: .bottomTrailing) { floating }
            // 자판이 올라오면 이 화면의 높이가 줄어든다. 가로세로는 창의 크기로 가린다
            .background { GeometryReader { g in Color.clear.onChange(of: g.size, initial: true) { let s = Self.window ?? g.size; wide = s.width >= 700 && s.width > s.height } } }
            .onChange(of: two) { if two { left = one; right = one == .script ? .summary : .script } else { one = left } }
        .background(Look.page.ignoresSafeArea())
        .onAppear { if !player.ready { player.open(library.audio(record), record.title) }; if record.isDoc, record.docs["summary"] == nil, AI.place == .none { one = .script } }
        .task(id: nav.jump) {
            guard let j = nav.jump, j.id == record.id else { return }
            try? await Task.sleep(for: .milliseconds(350)); nav.jump = nil; jump(j.at, play: false)
        }
        .onDisappear { player.close(); saveTask?.cancel(); library.save(record, touch: false) }
        .onChange(of: record.memo) {
            saveTask?.cancel()
            saveTask = Task { try? await Task.sleep(for: .seconds(0.8)); if !Task.isCancelled { library.save(record) } }
        }
        .environment(\.openURL, OpenURLAction { url in
            guard url.scheme == "sorigul", let t = Double(url.lastPathComponent) else { return .systemAction }
            jump(t, play: url.host() == "play"); return .handled
        })
    }

    private var now: Double { record.kind == .youtube ? video.at : player.ready ? player.at : spot }
    private func jump(_ t: Double, play: Bool) {
        if two { if left != .script { right = .script } } else { one = .script }
        if record.kind == .youtube { video.seek(t) } else if player.ready { player.seek(t, play: play) } else { spot = t }
        pull += 1
    }

    private var top: some View {
        Header(title: record.title, center: false, small: true) {
            if wide { IconButton(two ? "rectangle.split.2x1.fill" : "rectangle.split.2x1", "화면 분할") { prefs.split.toggle() }.accessibilityAddTraits(two ? .isSelected : []) }
            Button { stage.sheet { ShareSheet(record: record) } } label: { ShareMark().stroke(Look.ink, lineWidth: 1.4).frame(width: 16.2, height: 16.6).frame(width: 48, height: 48).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("공유하기")
            if two ? (left == .script || right == .script) : one == .script { IconButton("magnifyingglass", "검색") { finding = true; typing = true } }
            IconButton("more", "더보기") { nav.go(.recordMore(record)) }
        }
    }

    private var findBar: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Pic("magnifyingglass").face(18, .regular, Look.sub)
                TextField("", text: $query, prompt: Text("스크립트에서 찾기").foregroundStyle(Look.faint)).face(16).focused($typing).autocorrectionDisabled().submitLabel(.search)
                if !query.isEmpty { Text("\(hits)").face(13, .regular, Look.sub); Button { query = "" } label: { Pic("xmark.circle.fill").face(17, .regular, Look.faint) }.buttonStyle(.plain).accessibilityLabel("텍스트 지우기") }
                Button("취소") { finding = false; query = "" }.font(Look.font(15)).foregroundStyle(Look.sub).buttonStyle(.plain)
            }
            .padding(.horizontal, 20).frame(height: 56)
            if query.isEmpty {
                ScrollView(.horizontal) { HStack(spacing: 8) { ForEach(Prompts.often(record.segments.prefix(4000).map(\.text).joined(separator: " ")), id: \.self) { w in Button { query = w } label: { Text(w).face(13).padding(.horizontal, 14).frame(height: 32).hairline(.capsule) }.buttonStyle(Pressed()) } }.padding(.horizontal, 16) }
                    .scrollIndicators(.hidden).padding(.bottom, 10)
            }
        }
    }
    private var hits: Int { record.paragraphs.reduce(0) { $0 + $1.text.lowercased().components(separatedBy: query.lowercased()).count - 1 } }

    private func tabs(_ list: [Pane], _ on: Binding<Pane>) -> some View {
        HStack(spacing: 6) {
            ForEach(list, id: \.self) { p in
                Button { on.wrappedValue = p } label: {
                    Text(p == .script && record.isDoc ? "본문" : p.rawValue).face(15, on.wrappedValue == p ? .semibold : .regular, on.wrappedValue == p ? Look.ink : Look.faint).padding(.horizontal, 6).frame(height: 48)
                        .overlay(alignment: .bottom) { if on.wrappedValue == p { Rectangle().fill(Look.tick).frame(height: 2) } }.contentShape(.rect)
                }
                .buttonStyle(.plain).accessibilityAddTraits(on.wrappedValue == p ? .isSelected : [])
            }
            Spacer()
        }
        .padding(.horizontal, 16).background(alignment: .bottom) { Rectangle().fill(Look.line).frame(height: 1) }
    }

    @ViewBuilder private func pane(_ p: Pane) -> some View {
        switch p {
        case .summary: SummaryPane(record: record, flow: $flow)
        case .memo: MemoPad(text: $record.memo, kept: memo)
        case .script:
            VStack(spacing: 0) {
                ScriptPane(record: record, video: video, now: now, playing: record.kind == .youtube || player.on, pull: pull, query: finding ? query : "", jump: { jump($0, play: true) })
                if barred { PlayBar(player: player, record: record) { marks() } }
            }
        }
    }
    private var barred: Bool { player.ready && !record.segments.isEmpty }
    private func marks() { ScriptMark.open(record, stage) { jump($0, play: false) } }

    @ViewBuilder private var floating: some View {
        let video = record.kind == .youtube && (two ? left == .script || right == .script : one == .script)
        if !record.segments.isEmpty, !finding, two || one != .memo {
            HStack(spacing: 8) {
                if video { MarksButton(count: record.marks.count, action: marks).frame(width: 54, height: 54).background(Look.page, in: .circle).hairline(.circle) }
                AskButton(small: video && !two) { stage.sheet(tall: true) { AskSheet(record: record) } }
            }
            .padding(.trailing, 20).padding(.bottom, (two ? right : one) == .script && barred ? PlayBar.height + 23 : 20)
        }
    }
}

private struct SummaryMenu: View {
    let form: String?, flow: Bool
    let pick: (Int) -> Void
    @Environment(Stage.self) private var stage
    var body: some View {
        VStack(spacing: 0) {
            row(0, "맞춤 요약", !flow && ["", "meeting"].contains(form ?? "") ? "checkmark" : nil)
            row(1, "시간순 요약", flow ? "checkmark" : nil)
            Rectangle().fill(Look.edge).frame(height: 0.7).padding(.horizontal, 24).frame(height: 21)
            row(2, "요약 템플릿 선택", "template", 10)
        }
        .padding(.vertical, 10).frame(width: 240)
    }
    private func row(_ i: Int, _ name: String, _ icon: String?, _ gap: CGFloat = 6) -> some View {
        Button { stage.close { pick(i) } } label: {
            HStack(spacing: gap) { Group { if let icon { Pic(icon).face(i == 2 ? 16 : 13) } else { Color.clear } }.frame(width: 24, height: 24); Text(name).face(16); Spacer(minLength: 0) }.padding(.leading, 24).frame(height: 40).contentShape(.rect)
        }
        .buttonStyle(RowPressed(inset: 0)).accessibilityAddTraits(icon == "checkmark" ? .isSelected : [])
    }
}

// MARK: 요약
private struct SummaryPane: View {
    let record: Record
    @Binding var flow: Bool          // 시간순 요약을 보고 있는가
    @Environment(Stage.self) private var stage
    @Environment(Prefs.self) private var prefs
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @Environment(Work.self) private var work

    var body: some View {
        let doc = record.docs[flow ? "flow" : "summary"], mine = work.flowing.contains(record.id) == flow
        let live = mine || doc == nil ? work.writing[record.id] : nil      // 다른 요약을 쓰는 동안에는 다 쓴 것을 그대로 보여준다
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 8) {
                    AnchorButton { at in
                        stage.pop(at) { SummaryMenu(form: record.docs["summary"]?.form, flow: flow) { i in if i == 2 { nav.go(.forms(record)) } else { choose(i == 1) } } }
                    } label: {
                        HStack(spacing: 6) {
                            if !flow {
                                Text("일반").face(14, .regular, Look.blueText)
                                Rectangle().fill(Look.line).frame(width: 1, height: 12)
                            }
                            Text(flow ? "시간순 요약" : doc?.formName.isEmpty == false ? doc!.formName : "맞춤 요약").face(14)
                            Pic("chevron.down").face(12, .regular).padding(.horizontal, -2.6)
                        }
                        .padding(.horizontal, 12).frame(height: 36).hairline(.capsule)
                    }
                    if !flow { Button { stage.sheet { RefSheet(record: record) } } label: { HStack(spacing: 8) { Pic("paperclip").font(.system(size: 13, weight: .light)).frame(width: 16); Text("파일 추가") }.face(14).padding(.horizontal, 12).frame(height: 36).hairline(.capsule) }.buttonStyle(Pressed()) }
                }
                .padding(.bottom, 24)
                if let live {
                    HStack(spacing: 8) { Ring(size: 14); Shimmer(text: live.isEmpty ? "내용을 읽고 있어요" : "요약하고 있어요"); Spacer(); Button("멈추기") { work.stopSummary(record) }.font(Look.font(13)).foregroundStyle(Look.sub) }.padding(.bottom, 18)
                    if flow { FlowPage(record: record, flow: Flow(live)) } else { Markdown(text: Work.tidy(live)) }
                } else if flow, let doc {
                    FlowPage(record: record, flow: Flow(doc.text))
                } else if let doc {
                    Markdown(text: doc.text) { n in record.docs["summary"]?.text = Markdown.ticked(doc.text, n); library.save(record) }.frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
                        .onTapGesture { stage.sheet { SheetRow(icon: "doc.on.clipboard", title: "전체 복사") { UIPasteboard.general.string = doc.text; stage.close { stage.say("요약이 전체 복사되었어요") } }.padding(.bottom, 24) } }
                    next.padding(.top, 32)
                } else { wait }
            }
            .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 150).frame(maxWidth: .infinity, alignment: .leading)
        }
        .onAppear { if record.docs["summary"] == nil, record.docs["flow"] != nil || work.flowing.contains(record.id) { flow = true } }
        .onChange(of: work.busy.contains(record.id)) { _, on in if on { flow = work.flowing.contains(record.id) } }      // 틀을 골라 새로 요약하면 그것을 보여준다
    }

    /// 만들어 둔 것이 있으면 그것을 보여주고, 보고 있는 것을 또 고르면 다시 만든다
    private func choose(_ order: Bool) {
        let other = order != flow, had = record.docs[order ? "flow" : "summary"] != nil
        if other, had || work.busy.contains(record.id) { flow = order; return }
        again(order)
    }
    private func again(_ order: Bool) {
        guard AI.place != .none else { nav.go(.ai); return }
        guard !record.segments.isEmpty else { stage.say("\(record.said)이 있어야 요약할 수 있어요"); return }
        let go = { askSummary(stage, prefs) { flow = order; work.summarize(record, form: nil, flow: order) } }
        if record.docs[order ? "flow" : "summary"] == nil { go(); return }
        stage.dialog { AskBox(title: "다시 요약할까요?", message: "지금 요약은 새 요약으로 바뀌어요.", yes: "요약하기") { go() } }
    }

    @ViewBuilder private var wait: some View {
        VStack(spacing: 0) {
            if record.progress != nil { Progress(record: record) }
            else if let f = record.failure { Failed(record: record, text: f) }
            else if record.isDoc, record.segments.isEmpty { Failed(record: record, text: "문서의 글이 없어요") }
            else if AI.place == .none {
                Empty(icon: "sparkles", title: "요약에는 AI가 필요해요", detail: "구글의 무료 키를 넣으면 \(record.said)을 요약해요.\n요약할 때 \(record.said)이 구글로 나가요.", button: "AI 키 넣기") { nav.go(.ai) }
            } else { Empty(icon: "sparkles", title: "아직 요약이 없어요", detail: "\(record.said)을 한눈에 보기 좋게 정리해요", button: "요약하기") { again(flow) } }
        }
        .frame(maxWidth: .infinity).padding(.top, 80)
    }

    private var next: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("이 내용으로 다른 자료도 만들어 볼까요?").face(15).frame(height: 22)
            VStack(spacing: 0) {
                HStack(spacing: 6) { Pic("grid.mix").face(11); Text("이어서 만들기").face(14, .medium); Spacer() }.padding(.leading, 12).frame(height: 36).background(Look.well)
                VStack(spacing: 0) {
                    card(.slides, "발표 자료로 만들어요") { consent(stage, prefs) { nav.go(.deck(work.slides(topic: "", from: [record], lang: "ko", web: false))) } }
                    card(.quiz, "문제를 풀며 복습해요") { stage.cover { QuizOptions { l, s, n in consent(stage, prefs) { nav.go(.quiz(work.quizPack(from: [record], level: l, short: s, lang: n))) } } } }
                }
                .padding(.vertical, 8)
            }
            .clipShape(.rect(cornerRadius: 16)).hairline(.rect(cornerRadius: 16))
        }
    }
    private func card(_ m: Maker, _ about: String, _ go: @escaping () -> Void) -> some View {
        Button(action: go) {
            HStack(spacing: 12) {
                ToolMark(tool: m.rawValue, size: 20).frame(width: 40, height: 40).background(Look.well, in: .circle)
                VStack(alignment: .leading, spacing: 2) { Text(m.short).face(14, .medium).frame(height: 20); Text(about).face(13, .regular, Look.sub).lineLimit(1).frame(height: 18) }
                Spacer(minLength: 0)
                Pic("chevron.right").face(14, .regular, Look.faint).frame(width: 24)
            }
            .padding(.leading, 20).padding(.trailing, 20).frame(height: 56).contentShape(.rect)
        }
        .buttonStyle(RowPressed())
    }
}

/// 시간순 요약. 작은 대목을 누르면 그 대목의 스크립트를 보거나 듣거나 복사한다
private struct FlowPage: View {
    let record: Record, flow: Flow
    @Environment(Stage.self) private var stage
    @Environment(\.openURL) private var open
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(flow.chapters.enumerated()), id: \.offset) { c, chapter in
                if !chapter.name.isEmpty {
                    HStack(alignment: .firstTextBaseline, spacing: 5) { Text(Flow.number(c)); Text(chapter.name) }.face(20, .bold, Look.head).rows(20, 30).padding(.top, c == 0 ? 0 : 34).padding(.bottom, 6).accessibilityAddTraits(.isHeader)
                }
                ForEach(Array(chapter.parts.enumerated()), id: \.offset) { p, part in
                    Button { stage.sheet { sheet(c, p) } } label: { row(c, p, part) }.buttonStyle(RowPressed(inset: -8)).accessibilityElement(children: .combine).accessibilityHint("스크립트 보기, 듣기, 복사")
                }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }
    private func row(_ c: Int, _ p: Int, _ part: Flow.Part) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if !part.name.isEmpty { HStack(alignment: .firstTextBaseline, spacing: 4) { Text(Flow.number(c, p)); Text(part.name) }.face(15, .bold).rows(15, 22).padding(.bottom, 3) }
            ForEach(Array(part.points.enumerated()), id: \.offset) { _, x in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Group {
                        if x.star { Image(systemName: "star.fill").font(.system(size: 11)).foregroundStyle(Look.star).accessibilityLabel("중요") }
                        else { Circle().strokeBorder(Look.sub, lineWidth: 1).frame(width: 6, height: 6).alignmentGuide(.firstTextBaseline) { $0[.bottom] + 2.5 }.accessibilityHidden(true) }
                    }
                    .frame(width: 14)
                    Text(x.text).face(15, .regular, Look.sub).rows(15, 22)
                }
                .padding(.vertical, 2)
            }
        }
        .multilineTextAlignment(.leading).padding(.leading, 12).padding(.vertical, 9).frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
    }
    private func sheet(_ c: Int, _ p: Int) -> some View {
        VStack(spacing: 0) {
            if let at = flow.chapters[c].parts[p].at, !record.isDoc {
                SheetRow(icon: "text.alignleft", title: "스크립트에서 보기") { stage.close { open(URL(string: "sorigul://t/0/\(Int(at))")!) } }
                if record.kind == .youtube || !record.audio.isEmpty { SheetRow(icon: "play", title: "여기부터 듣기") { stage.close { open(URL(string: "sorigul://play/0/\(Int(at))")!) } } }
            }
            SheetRow(icon: "doc.on.doc", title: "이 부분 복사") { UIPasteboard.general.string = flow.plain(c, p); stage.close { stage.say("고른 부분이 복사되었어요") } }
            SheetRow(icon: "doc.on.clipboard", title: "전체 복사") { UIPasteboard.general.string = flow.plain; stage.close { stage.say("요약이 전체 복사되었어요") } }
        }
        .padding(.bottom, 24)
    }
}

struct Progress: View {
    let record: Record
    @Environment(Work.self) private var work
    var body: some View {
        VStack(spacing: 14) {
            Dots()
            Text(record.stage).face(16, .medium).padding(.top, 8)
            if let p = record.progress, p > 0 { ProgressView(value: p).tint(Look.blue).frame(width: 220); Text("\(Int(p * 100))%").face(13, .regular, Look.sub).monospacedDigit() }
            Text("다른 화면에 있어도 이어져요").face(13, .regular, Look.sub)
            PillButton(title: "멈추기", tone: .line, height: 36, wide: false) { work.stop(record) }.padding(.top, 8)
        }
        .frame(maxWidth: .infinity)
    }
}

struct Failed: View {
    let record: Record
    let text: String
    @Environment(Stage.self) private var stage
    @Environment(Work.self) private var work
    @Environment(Prefs.self) private var prefs
    var body: some View {
        VStack(spacing: 14) {
            Pic("exclamationmark.circle").font(.system(size: 30)).foregroundStyle(Look.red)
            Text(text).face(15).multilineTextAlignment(.center).lineSpacing(4).padding(.horizontal, 24)
            if record.isBoard { PillButton(title: "다시 받아쓰기", tone: .main, height: 44, wide: false) { stage.sheet { AgainSheet(record: record) } } }
            else if record.isDoc, !record.file.isEmpty, record.segments.isEmpty { PillButton(title: "다시 읽기", tone: .main, height: 44, wide: false) { work.reread(record) } }
            else if let redo = work.retry(record) { PillButton(title: "다시 하기", tone: .main, height: 44, wide: false) { if record.kind == .slides { consent(stage, prefs, redo) } else { redo() } } }
        }
        .frame(maxWidth: .infinity)
    }
}

/// 요약의 글: # 제목, ## 소제목, ### 작은 제목, - 목록, - [ ] 할 일, 표, 인용, 코드. 시각 표시는 누르면 그 자리로 간다.
struct Markdown: View {
    let text: String
    /// 할 일의 네모를 눌렀을 때. 몇 번째 줄인지 준다
    var tick: ((Int) -> Void)? = nil
    /// 요약, 소리챗의 답(한 줄 22, 글자째 넘기고 일부만 골라 복사), AI 채팅의 답(한 줄 20)
    enum Place { case doc, talk, room }
    var place = Place.doc
    private struct Row { var kind: Int, depth: Int, text: AttributedString, gap: CGFloat, mark: String? = nil, at = 0, table: [[AttributedString]] = [] }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, r in
                switch r.kind {
                case 1: Text(r.text).face(28, .bold, Look.head).padding(.top, r.gap)
                case 2: Text(r.text).face(24, .bold, Look.head).padding(.top, r.gap)
                case 3: Text(r.text).face(20, .bold, Look.head).padding(.top, r.gap)
                case 4: HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Group { if let m = r.mark { Text(m).face(15).fixedSize() } else { Circle().fill(Look.ink).frame(width: 4.5, height: 4.5).alignmentGuide(.firstTextBaseline) { $0[.bottom] + 3.3 }.padding(.trailing, 3) } }.frame(width: 22, alignment: .trailing)
                    line(r.text)
                }.offset(y: place == .talk ? -2 : 0).padding(.leading, CGFloat(r.depth) * 18).padding(.top, r.gap)
                case 5: HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Button { tick?(r.at) } label: { CheckMark(on: r.mark != nil).frame(width: 18, height: 18).frame(width: 22, alignment: .trailing).contentShape(.rect.inset(by: -8)) }.buttonStyle(.plain).disabled(tick == nil).alignmentGuide(.firstTextBaseline) { $0[.bottom] - 3.5 }
                        .accessibilityLabel("할 일").accessibilityValue(r.mark != nil ? "끝냄" : "아직").accessibilityAddTraits(.isToggle)
                    Text(r.text).strikethrough(r.mark != nil).face(15, .regular, r.mark != nil ? Look.sub : Look.ink)
                }.padding(.leading, CGFloat(r.depth) * 18).padding(.top, r.gap)
                case 6: sheet(r.table).padding(.top, r.gap)
                case 7: Text(r.text).font(.system(size: 13, design: .monospaced)).foregroundStyle(Look.ink).padding(14).frame(maxWidth: .infinity, alignment: .leading).background(Look.note, in: .rect(cornerRadius: 12)).padding(.top, r.gap)
                case 8: Text(r.text).face(15, .regular, Look.sub).padding(.leading, 14).overlay(alignment: .leading) { Rectangle().fill(Look.line).frame(width: 3) }.padding(.top, r.gap)
                case 9: Text(r.text).face(17, .bold, Look.head).padding(.top, r.gap)
                default: line(r.text).offset(y: place == .talk ? -2 : 0).padding(.top, place == .talk ? min(r.gap, 8) : r.gap)
                }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    @ViewBuilder private func line(_ t: AttributedString) -> some View {
        switch place {
        case .doc: Text(t).face(15)
        case .talk: Flowing(text: t)        // 한 줄을 22 로 늘리면 글이 아래로 붙으므로, 부르는 쪽에서 2 올린다
        case .room: Text(t).face(15).rows(15, 20)
        }
    }

    /// 칸이 넷까지는 폭에 맞추고, 더 많으면 옆으로 민다
    @ViewBuilder private func sheet(_ rows: [[AttributedString]]) -> some View {
        let many = (rows.first?.count ?? 0) > 4
        let body = VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { i, row in
                HStack(alignment: .top, spacing: 0) {
                    ForEach(Array(row.enumerated()), id: \.offset) { _, c in Text(c).face(14, i == 0 ? .semibold : .regular).padding(.horizontal, 10).padding(.vertical, 9).frame(width: many ? 132 : nil, alignment: .leading).frame(maxWidth: many ? nil : .infinity, alignment: .leading) }
                }
                .background(i == 0 ? Look.note : .clear)
                if i < rows.count - 1 { Rectangle().fill(Look.line).frame(height: 1) }
            }
        }
        .clipShape(.rect(cornerRadius: 12)).overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Look.line, lineWidth: 1))
        if many { ScrollView(.horizontal, showsIndicators: false) { body } } else { body }
    }

    private var rows: [Row] {
        var out: [Row] = [], table: [[String]] = [], code: [String]?
        func close() {   // 모아 둔 표를 놓는다. 둘째 줄이 |---|---| 이면 뺀다
            guard !table.isEmpty else { return }
            let cells = table.filter { !$0.allSatisfy { !$0.isEmpty && $0.allSatisfy { "-: ".contains($0) } } }, wide = cells.map(\.count).max() ?? 0
            if !cells.isEmpty { out.append(.init(kind: 6, depth: 0, text: "", gap: out.isEmpty ? 0 : 12, table: cells.map { c in (0..<wide).map { Markdown.inline(($0 < c.count ? c[$0] : "")[...]) } })) }
            table = []
        }
        for (at, raw) in text.components(separatedBy: "\n").enumerated() {
            if raw.trimmingCharacters(in: .whitespaces).hasPrefix("```") {
                close()
                if let c = code { out.append(.init(kind: 7, depth: 0, text: AttributedString(c.joined(separator: "\n")), gap: 10)); code = nil } else { code = [] }
                continue
            }
            if code != nil { code!.append(raw); continue }
            let bar = raw.trimmingCharacters(in: .whitespaces)
            if bar.hasPrefix("|"), bar.count > 2 { table.append(bar.dropFirst().dropLast(bar.hasSuffix("|") ? 1 : 0).components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }); continue }
            close()
            let depth = raw.prefix { $0 == " " }.count / 2
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty || line == "---" { continue }
            let first = out.isEmpty
            if line.hasPrefix("### ") { out.append(.init(kind: 3, depth: 0, text: Markdown.inline(line.dropFirst(4)), gap: first ? 0 : 32)) }
            else if line.hasPrefix("## ") { out.append(.init(kind: 2, depth: 0, text: Markdown.inline(line.dropFirst(3)), gap: first ? 0 : 32)) }
            else if line.hasPrefix("# ") { out.append(.init(kind: 1, depth: 0, text: Markdown.inline(line.dropFirst(2)), gap: first ? 0 : 32)) }
            else if let m = line.firstMatch(of: #/^#{4,6}\s+/#) { out.append(.init(kind: 9, depth: 0, text: Markdown.inline(line[m.range.upperBound...]), gap: first ? 0 : 20)) }
            else if let m = line.firstMatch(of: #/^(?:[-*•]\s+)?\[([ xX✓])\]\s+/#) { out.append(.init(kind: 5, depth: min(depth, 3), text: Markdown.inline(line[m.range.upperBound...]), gap: 8, mark: m.1 == " " ? nil : "x", at: at)) }
            else if line.hasPrefix("> ") { out.append(.init(kind: 8, depth: 0, text: Markdown.inline(line.dropFirst(2)), gap: first ? 0 : 10)) }
            else if line.hasPrefix("- ") || line.hasPrefix("* ") || line.hasPrefix("• ") { out.append(.init(kind: 4, depth: min(depth, 3), text: Markdown.inline(line.dropFirst(2)), gap: 8)) }
            else if let m = line.firstMatch(of: #/^\d{1,3}[.)]\s/#) { out.append(.init(kind: 4, depth: min(depth, 3), text: Markdown.inline(line[m.range.upperBound...]), gap: 8, mark: String(m.0.dropLast()))) }
            else { out.append(.init(kind: 0, depth: 0, text: Markdown.inline(line[...]), gap: first ? 0 : 10)) }
        }
        close()
        if let c = code, !c.isEmpty { out.append(.init(kind: 7, depth: 0, text: AttributedString(c.joined(separator: "\n")), gap: 10)) }
        return out
    }
    /// 글만 있는 파일에 넣을 때: 제목과 굵은 글씨 표시를 빼고 할 일은 네모로 적는다
    static func plain(_ text: String) -> String {
        [("(?m)^#+ ", ""), ("(?m)^(\\s*)(?:[-*•]\\s+)?\\[ \\]\\s+", "$1☐ "), ("(?m)^(\\s*)(?:[-*•]\\s+)?\\[[xX✓]\\]\\s+", "$1☑ "), ("\\*\\*|`", "")].reduce(text) { $0.replacingOccurrences(of: $1.0, with: $1.1, options: .regularExpression) }
    }
    /// n 번째 줄의 할 일을 끝냄과 아직 사이에서 바꾼다
    static func ticked(_ text: String, _ n: Int) -> String {
        var lines = text.components(separatedBy: "\n")
        guard lines.indices.contains(n), let m = lines[n].firstMatch(of: #/\[([ xX✓])\]/#) else { return text }
        lines[n].replaceSubrange(m.range, with: m.1 == " " ? "[x]" : "[ ]")
        return lines.joined(separator: "\n")
    }

    static func inline(_ s: Substring) -> AttributedString {
        // 나란히 붙은 시각은 한 괄호로 묶는다: [00:08] [00:19] → [00:08, 00:19]
        var out = AttributedString(), rest = String(s).replacingOccurrences(of: "(?<=[0-9])\\] ?\\[(?=[0-9])", with: ", ", options: .regularExpression)[...]
        while let m = rest.firstMatch(of: /\[(기록 \d+ )?((?:\d{1,2}:)?\d{1,3}:\d{2}(?:, ?(?:\d{1,2}:)?\d{1,3}:\d{2})*)\]/) {
            out += bold(rest[..<m.range.lowerBound])
            let n = m.1.map { $0.filter(\.isNumber) } ?? "0"
            out += AttributedString(m.1 == nil ? "[" : "")
            for (i, one) in m.2.split(separator: ",").enumerated() {
                let t = one.split(separator: ":").reduce(0) { $0 * 60 + (Int($1.trimmingCharacters(in: .whitespaces)) ?? 0) }
                if i > 0 { out += AttributedString(", ") }
                var a = AttributedString((m.1.map(String.init) ?? "") + clock(Double(t)))
                a.link = URL(string: "sorigul://t/\(n)/\(t)"); a.foregroundColor = m.1 == nil ? Look.ink : Look.blueText
                if m.1 != nil { a.font = Look.font(12) }
                out += a
            }
            out += AttributedString(m.1 == nil ? "]" : "")
            rest = rest[m.range.upperBound...]
        }
        return out + bold(rest)
    }
    private static func bold(_ s: Substring) -> AttributedString {
        var out = AttributedString()
        for (i, part) in s.components(separatedBy: "**").enumerated() {
            for (k, bit) in part.components(separatedBy: "`").enumerated() {
                var a = AttributedString(bit); if i % 2 == 1 { a.inlinePresentationIntent = .stronglyEmphasized }
                if k % 2 == 1 { a.font = .system(size: 14, design: .monospaced) }
                out += a
            }
        }
        return out
    }
}

/// 채팅 답의 한 문단. 글자째 줄을 넘기고 일부만 골라 복사할 수 있게 UITextView 로 그린다.
private struct Flowing: UIViewRepresentable {
    let text: AttributedString

    func makeCoordinator() -> C { C() }
    func makeUIView(context: Context) -> UITextView {
        let v = UITextView()
        v.isEditable = false; v.isScrollEnabled = false; v.backgroundColor = .clear; v.textContainerInset = .zero; v.textContainer.lineFragmentPadding = 0
        v.linkTextAttributes = [:]; v.delegate = context.coordinator
        v.setContentHuggingPriority(.required, for: .vertical)
        return v
    }
    func updateUIView(_ v: UITextView, context: Context) {
        context.coordinator.open = context.environment.openURL
        guard context.coordinator.text != text else { return }
        context.coordinator.text = text; v.attributedText = drawn; v.invalidateIntrinsicContentSize()
    }
    func sizeThatFits(_ size: ProposedViewSize, uiView v: UITextView, context: Context) -> CGSize? {
        let fit = v.sizeThatFits(CGSize(width: max(size.width ?? .greatestFiniteMagnitude, 24), height: .greatestFiniteMagnitude))
        return CGSize(width: min(fit.width, size.width ?? fit.width), height: fit.height)
    }
    private var drawn: NSAttributedString {
        func font(_ n: CGFloat, _ w: Font.Weight = .regular) -> UIFont { UIFont(name: Look.fontName(w), size: n) ?? .systemFont(ofSize: n) }
        let p = NSMutableParagraphStyle(), out = NSMutableAttributedString()
        p.minimumLineHeight = 22; p.maximumLineHeight = 22; p.lineBreakStrategy = []
        for r in text.runs {
            var how: [NSAttributedString.Key: Any] = [.font: font(15), .foregroundColor: UIColor(r.swiftUI.foregroundColor ?? Look.ink), .paragraphStyle: p]
            if r.inlinePresentationIntent?.contains(.stronglyEmphasized) == true { how[.font] = font(15, .bold) }
            if let f = r.swiftUI.font { how[.font] = f == Look.font(12) ? font(12) : UIFont.monospacedSystemFont(ofSize: 14, weight: .regular) }
            if let u = r.link { how[.link] = u }
            out.append(NSAttributedString(string: String(text[r.range].characters), attributes: how))
        }
        return out
    }

    final class C: NSObject, UITextViewDelegate {
        var text: AttributedString?
        var open: OpenURLAction?
        func textView(_ v: UITextView, primaryActionFor item: UITextItem, defaultAction: UIAction) -> UIAction? {
            guard case .link(let u) = item.content else { return defaultAction }
            return UIAction { [open] _ in open?(u) }
        }
    }
}

// MARK: 스크립트
struct Face: View {
    let spk: Int
    var size: CGFloat = 24
    /// 기억해 둔 목소리로 이름이 저절로 붙었다는 표시
    var guess = false
    /// 어두운 화면과 밝은 화면의 바탕
    static let colors: [(UInt32, UInt32)] = [(0x174B43, 0x9BD3C8), (0x0F3357, 0x9ABEE1), (0x3C2162, 0xC6ADEB), (0x1C686C, 0xA4F1F5), (0x28225B, 0xB1AEE5), (0x5E3320, 0xEBC0AC), (0x582440, 0xEBB4CB), (0x43521C, 0xCFDDA4)]
    var body: some View {
        let c = Look.pair(Face.colors[(max(1, spk) - 1) % Face.colors.count].0, Face.colors[(max(1, spk) - 1) % Face.colors.count].1)
        let k = size / 24
        ZStack {
            c
            Group { Circle().frame(width: 7.8 * k, height: 7.8 * k).offset(y: -2.7 * k); Ellipse().frame(width: 19 * k, height: 14 * k).offset(y: 11.5 * k) }.foregroundStyle(Look.page.mix(with: c, by: 0.18))
        }
        .frame(width: size, height: size).clipShape(.circle)
        .overlay(alignment: .bottomTrailing) {
            if guess { Text("AI").font(.system(size: 7 * k, weight: .bold)).foregroundStyle(.white).padding(.horizontal, 2.5 * k).frame(height: 10 * k).background(Look.blue, in: .capsule).overlay(Capsule().stroke(Look.page, lineWidth: 1)).offset(x: 4 * k, y: 1 * k) }
        }
        .accessibilityLabel(guess ? "목소리로 알아본 이름" : "").accessibilityHidden(!guess)
    }
}

private struct ScriptPane: View {
    let record: Record
    let video: Video
    let now: Double
    let playing: Bool
    let pull: Int
    let query: String
    let jump: (Double) -> Void
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @State private var follow = true
    @State private var seen: Set<Int> = []

    var body: some View {
        VStack(spacing: 0) {
            if record.kind == .youtube { VideoView(video: video, link: record.link).frame(maxWidth: .infinity).frame(height: videoHeight).background(.black) }
            if record.segments.isEmpty {
                Group {
                    if record.progress != nil { Progress(record: record) } else { Failed(record: record, text: record.failure ?? "\(record.said)이 없어요") }
                }
                .frame(maxHeight: .infinity)
            } else {
                let kept = ScriptMark.ids(record)
                ScrollViewReader { scroll in
                    ScrollView {
                        VStack(spacing: 0) {
                        if !record.speakers.isEmpty { people }
                        LazyVStack(alignment: .leading, spacing: 0) {
                            ForEach(record.paragraphs) { p in
                                Row(record: record, p: p, now: here(p) ? max(now, p.start) : nil, query: query).background(kept.contains(p.id) ? Look.kept : .clear).id(p.id)
                                    .contentShape(.rect)
                                    .onTapGesture { if p.page == nil, !Finger.spent { follow = true; jump(p.start) } }
                                    .onLongPress { stage.sheet { ParaMenu(record: record, para: p) } }
                            }
                        }
                        .scrollTargetLayout().padding(.top, 16).padding(.bottom, 96)
                        }
                    }
                    .onScrollTargetVisibilityChange(idType: Int.self, threshold: 0.2) { seen = Set($0) }
                    .onScrollPhaseChange { _, new in if new == .interacting { follow = false } }
                    .onChange(of: current) { if follow, playing { show(scroll) } }
                    .onChange(of: pull) { follow = true; show(scroll) }
                    .onChange(of: query) { if !query.isEmpty, let p = record.paragraphs.first(where: { $0.text.localizedCaseInsensitiveContains(query) }) { scroll.scrollTo(p.id, anchor: .top) } }
                    .overlay(alignment: .bottom) {
                        if let c = current, !seen.isEmpty, !seen.contains(c) {
                            Button { follow = true; show(scroll) } label: {
                                HStack(spacing: 5) { Pic("arrow.triangle.2.circlepath").face(13, .regular, Look.mainInk); Text("재생위치로").face(15, .medium, Look.mainInk) }.padding(.horizontal, 20).frame(height: 44).background(Look.main, in: .capsule)
                            }
                            .buttonStyle(Pressed()).padding(.bottom, 28).transition(.opacity)
                        }
                    }
                }
            }
        }
    }
    private var videoHeight: CGFloat { min(332, (UIScreen.main.bounds.width) * 9 / 16) }
    private func show(_ scroll: ScrollViewProxy) { if let c = current { withAnimation(.easeInOut(duration: 0.3)) { scroll.scrollTo(c, anchor: UnitPoint(x: 0, y: 0.25)) } } }
    private var current: Int? { now > 0 || record.kind != .youtube ? (record.paragraphs.last { $0.page == nil && $0.start <= now + 0.05 } ?? record.paragraphs.first { $0.page == nil })?.id : nil }
    private func here(_ p: Paragraph) -> Bool { p.id == current }

    private var people: some View {
        Button { stage.sheet { PeopleSheet(record: record) } } label: {
            HStack(spacing: 4) {
                Pic("person.2").face(15); Text("참석자 \(record.speakers.count)명").face(15, .medium)
                Spacer()
                HStack(spacing: -6) { ForEach(record.speakers.prefix(5), id: \.self) { Face(spk: $0) } }.padding(.trailing, 11)
                Text("더보기").face(14, .regular, Look.faint); Pic("chevron.right").face(12, .regular, Look.faint)
            }
            .padding(.horizontal, 16).frame(height: 51).overlay(alignment: .bottom) { Rectangle().fill(Look.line).frame(height: 1) }.contentShape(.rect)
        }
        .buttonStyle(Pressed())
    }

    private struct Row: View {
        let record: Record
        let p: Paragraph
        let now: Double?
        let query: String
        var body: some View {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) {
                    if let page = p.page { Text("\(page)쪽").face(13, .semibold, Look.sub) }
                    else {
                        Face(spk: p.spk ?? 1, guess: p.spk.map(record.guessed.contains) ?? false).padding(.trailing, 4)
                        if p.spk != nil { Text(record.name(p.spk)).face(15, .bold) }
                        Text(clock(p.start)).face(13, .regular, Look.sub).monospacedDigit()
                    }
                    Spacer(minLength: 0)
                }
                .frame(height: 22)
                Text(words.filled).face(15).accessibilityLabel(p.text).padding(.leading, p.page == nil ? 36 : 0).fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 16).frame(maxWidth: .infinity, alignment: .leading)
        }
        /// 지금 나오는 대목과 찾는 말에 바탕을 칠한다.
        private var words: AttributedString {
            var out = AttributedString()
            if now != nil, p.page == nil {
                for i in p.id...p.last where record.segments.indices.contains(i) {
                    let s = record.segments[i]
                    let t = s.text.trimmingCharacters(in: .whitespacesAndNewlines); if t.isEmpty { continue }
                    var a = AttributedString(t)
                    let until = i < p.last && record.segments.indices.contains(i + 1) ? record.segments[i + 1].start : max(s.end, s.start + 0.5)
                    if now! >= s.start - 0.05, now! < until { a.backgroundColor = Look.playing }
                    out += a + AttributedString(" ")
                }
            } else { out = AttributedString(p.text) }
            if !query.isEmpty {
                var from = out.startIndex
                while from < out.endIndex, let r = out[from...].range(of: query, options: .caseInsensitive) { out[r].backgroundColor = Color(hex: 0xF5BE2E).opacity(0.45); from = r.upperBound }
            }
            return out
        }
    }
}

private struct ParaMenu: View {
    let record: Record
    let para: Paragraph
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    var body: some View {
        VStack(spacing: 0) {
            if para.page == nil {
                SheetRow(icon: "person.crop.circle", title: "참석자 이름 변경") { stage.close { nav.go(.people(record, para.id)) } }
                // 다시 받아쓰는 동안 고치면, 새 글이 들어온 뒤에 고친 글이 다른 문단에 적힌다
                SheetRow(icon: "pencil", title: "스크립트 편집") { stage.close { if record.progress == nil { nav.go(.edit(record, para.id)) } else { stage.say("다시 받아쓰는 중이에요. 끝난 뒤에 고쳐 주세요") } } }
                SheetRow(icon: ScriptMark.on(para, record) ? "bookmark" : "bookmark.plus", title: ScriptMark.on(para, record) ? "북마크 삭제" : "북마크 추가") { stage.close { let off = ScriptMark.on(para, record); ScriptMark.toggle(para, record, library); if off { stage.say("북마크가 삭제되었어요") } } }
            }
            SheetRow(icon: "doc.on.doc", title: "단락 복사") { UIPasteboard.general.string = para.text; stage.close { stage.say("단락이 복사되었어요") } }
            SheetRow(icon: "doc.on.clipboard", title: "스크립트 전체 복사") { UIPasteboard.general.string = record.script; stage.close { stage.say("스크립트가 전체 복사되었어요") } }
        }
        .padding(.bottom, 24)
    }
}

private struct PeopleSheet: View {
    let record: Record
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 4) { Text("참석자").face(16, .bold); Text("\(record.speakers.count)명").face(16, .bold, Look.blueText) }.padding(.horizontal, 24).padding(.top, 19).padding(.bottom, 17)
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(record.speakers, id: \.self) { s in
                        Button { if let p = record.paragraphs.first(where: { $0.spk == s }) { stage.close { nav.go(.people(record, p.id)) } } } label: { HStack(spacing: 8) { Face(spk: s, guess: record.guessed.contains(s)); Text(record.name(s)).face(15); Spacer() }.padding(.horizontal, 24).frame(height: 48).contentShape(.rect) }.buttonStyle(RowPressed())
                    }
                }
            }
            .frame(height: CGFloat(min(8, record.speakers.count)) * 48)
        }
        .padding(.bottom, 24)
    }
}

@MainActor @Observable final class Video: NSObject, WKScriptMessageHandler {
    var at = 0.0
    @ObservationIgnored weak var web: WKWebView?
    func seek(_ t: Double) { at = t; web?.evaluateJavaScript("go(\(t))") }
    nonisolated func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { MainActor.assumeIsolated { if let t = m.body as? Double { at = t } } }

    /// 주소에서 영상의 이름(11자)을 찾는다.
    nonisolated static func id(_ link: String) -> String? {
        guard let u = URLComponents(string: link.trimmingCharacters(in: .whitespaces)), let host = u.host?.lowercased() else { return nil }
        var v: String?
        if host == "youtu.be" { v = u.path.split(separator: "/").first.map(String.init) }
        else if host == "youtube.com" || host.hasSuffix(".youtube.com") {
            v = u.queryItems?.first { $0.name == "v" }?.value
            let p = u.path.split(separator: "/")
            if v == nil, p.count >= 2, ["shorts", "live", "embed"].contains(String(p[0])) { v = String(p[1]) }
        }
        return v.flatMap { $0.range(of: "^[A-Za-z0-9_-]{11}$", options: .regularExpression) == nil ? nil : $0 }
    }
}

private struct VideoView: UIViewRepresentable {
    let video: Video
    let link: String
    func makeUIView(context: Context) -> WKWebView {
        let c = WKWebViewConfiguration()
        c.allowsInlineMediaPlayback = true; c.mediaTypesRequiringUserActionForPlayback = []
        c.userContentController.add(video, name: "at")
        let v = WKWebView(frame: .zero, configuration: c)
        v.isOpaque = false; v.backgroundColor = .black; v.scrollView.isScrollEnabled = false
        video.web = v
        if let id = Video.id(link) {
            v.loadHTMLString("""
            <meta name=viewport content="width=device-width,initial-scale=1"><style>html,body,#p{margin:0;width:100%;height:100%;background:#000;overflow:hidden}</style><div id=p></div>
            <script src="https://www.youtube.com/iframe_api"></script><script>var y;function onYouTubeIframeAPIReady(){y=new YT.Player('p',{width:'100%',height:'100%',videoId:'\(id)',playerVars:{playsinline:1,rel:0}});
            setInterval(function(){if(y&&y.getPlayerState&&y.getPlayerState()==1)webkit.messageHandlers.at.postMessage(y.getCurrentTime())},250)}function go(t){if(y&&y.seekTo){y.seekTo(t,true);y.playVideo()}}</script>
            """, baseURL: URL(string: "https://io.github.stacks112.sorigul"))
        }
        return v
    }
    func updateUIView(_ v: WKWebView, context: Context) {}
    static func dismantleUIView(_ v: WKWebView, coordinator: ()) { v.configuration.userContentController.removeAllScriptMessageHandlers(); v.loadHTMLString("", baseURL: nil) }
}
