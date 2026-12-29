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
    @State private var finding = false
    @State private var query = ""
    @State private var saveTask: Task<Void, Never>?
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
                if player.ready { PlayBar(player: player, record: record) }
            }
            .overlay(alignment: .bottomTrailing) { floating(script: !two && one == .script) }
            // 자판이 올라오면 이 화면의 높이가 줄어든다. 가로세로는 창의 크기로 가린다
            .background { GeometryReader { g in Color.clear.onChange(of: g.size, initial: true) { let s = Self.window ?? g.size; wide = s.width >= 700 && s.width > s.height } } }
        .background(Look.page.ignoresSafeArea())
        .onAppear { if !player.ready { player.open(library.audio(record)) }; if record.isDoc, record.docs["summary"] == nil, AI.place == .none { one = .script } }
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
            jump(t, play: false); return .handled
        })
    }

    private var now: Double { record.kind == .youtube ? video.at : player.at }
    private func jump(_ t: Double, play: Bool) {
        if two { if left != .script { right = .script } } else { one = .script }
        if record.kind == .youtube { video.seek(t) } else { player.seek(t, play: play) }
    }

    private var top: some View {
        Header(title: record.title, center: false) {
            if wide { IconButton(two ? "rectangle.split.2x1.fill" : "rectangle.split.2x1", "화면 분할") { prefs.split.toggle() }.accessibilityAddTraits(two ? .isSelected : []) }
            Button { stage.sheet { ShareSheet(record: record) } } label: { ShareMark().stroke(Look.ink, lineWidth: 1.5).frame(width: 18, height: 18).frame(width: 48, height: 48).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("공유하기")
            if two ? (left == .script || right == .script) : one == .script { IconButton("magnifyingglass", "검색") { finding = true; typing = true } }
            IconButton("ellipsis", "더보기") { nav.go(.recordMore(record)) }.rotationEffect(.degrees(90))
        }
    }

    private var findBar: some View {
        VStack(spacing: 0) {
            HStack(spacing: 10) {
                Pic("magnifyingglass").face(18, .regular, Look.sub)
                TextField("", text: $query, prompt: Text("스크립트에서 찾기").foregroundStyle(Look.faint)).face(16).focused($typing).autocorrectionDisabled().submitLabel(.search)
                if !query.isEmpty { Text("\(hits)").face(13, .regular, Look.sub); Button { query = "" } label: { Pic("xmark.circle.fill").face(17, .regular, Look.faint) }.buttonStyle(.plain).accessibilityLabel("텍스트 지우기") }
                Button("취소") { finding = false; query = "" }.font(.system(size: 15)).foregroundStyle(Look.sub).buttonStyle(.plain)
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
                        .overlay(alignment: .bottom) { if on.wrappedValue == p { Rectangle().fill(Look.main).frame(height: 2) } }.contentShape(.rect)
                }
                .buttonStyle(.plain).accessibilityAddTraits(on.wrappedValue == p ? .isSelected : [])
            }
            Spacer()
        }
        .padding(.horizontal, 16).overlay(alignment: .bottom) { Rectangle().fill(Look.line).frame(height: 1) }
    }

    @ViewBuilder private func pane(_ p: Pane) -> some View {
        switch p {
        case .summary: SummaryPane(record: record)
        case .memo: MemoPad(text: $record.memo)
        case .script: ScriptPane(record: record, video: video, now: now, query: finding ? query : "", jump: { jump($0, play: true) })
        }
    }

    @ViewBuilder private func floating(script: Bool) -> some View {
        if !record.segments.isEmpty, two || one != .memo {
            HStack(spacing: 8) {
                if script, !record.isDoc {
                    Button { mark() } label: { Pic("bookmark").face(18).frame(width: 54, height: 54).background(Look.page, in: .circle).hairline(.circle) }.buttonStyle(Pressed()).accessibilityLabel("북마크 추가")
                }
                AskButton(small: script) { stage.sheet(tall: true) { AskSheet(record: record) } }
            }
            .padding(.trailing, script ? 24 : 20).padding(.bottom, player.ready ? 88 : 20)
        }
    }
    private func mark() {
        guard let p = record.paragraphs.last(where: { $0.start <= now + 0.05 }) ?? record.paragraphs.first else { return }
        ScriptMark.toggle(p.start, record, library, stage)
    }
}

@MainActor enum ScriptMark {
    static func on(_ t: Double, _ r: Record) -> Bool { r.marks.contains { abs($0 - t) < 0.6 } }
    static func toggle(_ t: Double, _ r: Record, _ l: Library, _ s: Stage) {
        if on(t, r) { r.marks.removeAll { abs($0 - t) < 0.6 }; s.say("북마크를 지웠어요") } else { r.marks = (r.marks + [t]).sorted(); s.say("\(clock(t))에 북마크를 추가했어요") }
        l.save(r)
    }
}

/// '맞춤 요약' 알약 아래에 뜨는 상자
private struct SummaryMenu: View {
    let form: String?
    let pick: (Int) -> Void
    @Environment(Stage.self) private var stage
    var body: some View {
        VStack(spacing: 0) {
            row(0, "맞춤 요약", ["", "meeting"].contains(form ?? "") ? "checkmark" : nil)
            row(1, "짧은 요약", form == "simple" ? "checkmark" : nil)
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
    @Environment(Stage.self) private var stage
    @Environment(Prefs.self) private var prefs
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @Environment(Work.self) private var work
    @State private var basic = false

    var body: some View {
        let live = work.writing[record.id], doc = record.docs["summary"]
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 8) {
                    AnchorButton { at in
                        stage.pop(at) { SummaryMenu(form: doc?.form) { i in if i == 2 { nav.go(.forms(record)) } else { again(i == 0 ? nil : Prompts.forms[0]) } } }
                    } label: {
                        HStack(spacing: 6) {
                            Text("일반").face(14, .regular, Look.blueText)
                            Rectangle().fill(Look.line).frame(width: 1, height: 12)
                            Text(doc?.formName.isEmpty == false ? doc!.formName : "맞춤 요약").face(14)
                            Pic("chevron.down").face(10, .regular)
                        }
                        .padding(.horizontal, 12).frame(height: 36).hairline(.capsule)
                    }
                    Button { stage.sheet { RefSheet(record: record) } } label: { HStack(spacing: 8) { Pic("paperclip").frame(width: 16); Text("파일 추가") }.face(14).padding(.horizontal, 12).frame(height: 36).hairline(.capsule) }.buttonStyle(Pressed())
                }
                .padding(.bottom, 24)
                if let live {
                    HStack(spacing: 8) { Ring(size: 14); Shimmer(text: live.isEmpty ? "내용을 읽고 있어요" : "요약하고 있어요"); Spacer(); Button("멈추기") { work.stopSummary(record) }.font(.system(size: 13)).foregroundStyle(Look.sub) }.padding(.bottom, 18)
                    Markdown(text: Work.tidy(live))
                } else if let doc {
                    Markdown(text: doc.text).textSelection(.enabled)
                        .contextMenu { Button("전체 복사", systemImage: "doc.on.doc") { UIPasteboard.general.string = doc.text; stage.say("요약을 복사했어요") } }
                    next.padding(.top, 48)
                } else { wait }
            }
            .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 150).frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func again(_ form: Form?) {
        guard AI.place != .none else { nav.go(.ai); return }
        guard !record.segments.isEmpty else { stage.say("받아쓴 글이 있어야 요약할 수 있어요"); return }
        if record.docs["summary"] == nil { work.summarize(record, form: form); return }
        stage.dialog { AskBox(title: "다시 요약할까요?", message: "지금 요약은 새 요약으로 바뀌어요.", yes: "요약하기") { work.summarize(record, form: form) } }
    }

    @ViewBuilder private var wait: some View {
        VStack(spacing: 0) {
            if record.progress != nil { Progress(record: record) }
            else if let f = record.failure { Failed(record: record, text: f) }
            else if AI.place == .none {
                Empty(icon: "sparkles", title: "요약에는 AI가 필요해요", detail: "구글의 무료 키를 넣으면 받아쓴 글을 요약해요.\n요약할 때 받아쓴 글이 구글로 나가요.", button: "AI 키 넣기") { nav.go(.ai) }
            } else { Empty(icon: "sparkles", title: "아직 요약이 없어요", detail: "받아쓴 글을 한눈에 보기 좋게 정리해요", button: "요약하기") { again(nil) } }
        }
        .frame(maxWidth: .infinity).padding(.top, 80)
    }

    private var next: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("이 내용으로 결과물을 만들어볼까요?").face(17, .semibold)
            HStack(spacing: 8) { card(.slides, "발표 자료로 만들어요") { nav.go(.deck(work.slides(topic: "", from: [record], lang: "ko", web: false))) }; card(.quiz, "문제를 풀며 복습해요") { stage.cover { QuizOptions { l, s, n in consent(stage, prefs) { nav.go(.quiz(work.quizPack(from: [record], level: l, short: s, lang: n))) } } } } }
        }
    }
    private func card(_ m: Maker, _ about: String, _ go: @escaping () -> Void) -> some View {
        Button(action: go) {
            HStack(spacing: 12) { ToolMark(tool: m.rawValue, size: 24); VStack(alignment: .leading, spacing: 3) { Text(m.short).face(15, .medium); Text(about).face(12, .regular, Look.sub).lineLimit(1) }; Spacer(minLength: 0) }
                .padding(.horizontal, 16).frame(height: 72).hairline(.rect(cornerRadius: 16)).contentShape(.rect)
        }
        .buttonStyle(Pressed())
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
    var body: some View {
        VStack(spacing: 14) {
            Pic("exclamationmark.circle").font(.system(size: 30)).foregroundStyle(Look.red)
            Text(text).face(15).multilineTextAlignment(.center).lineSpacing(4).padding(.horizontal, 24)
            if record.isBoard { PillButton(title: "다시 받아쓰기", tone: .main, height: 44, wide: false) { stage.sheet { AgainSheet(record: record) } } }
        }
        .frame(maxWidth: .infinity)
    }
}

/// 요약의 글: # 제목, ## 소제목, ### 작은 제목, - 목록. 시각 표시는 누르면 그 자리로 간다.
struct Markdown: View {
    let text: String
    private struct Row { var kind: Int, depth: Int, text: AttributedString, gap: CGFloat }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, r in
                switch r.kind {
                case 1: Text(r.text).face(28, .bold).padding(.top, r.gap)
                case 2: Text(r.text).face(24, .bold).padding(.top, r.gap)
                case 3: Text(r.text).face(20, .bold).padding(.top, r.gap)
                case 4: HStack(alignment: .firstTextBaseline, spacing: 11) { Text("•").face(15); Text(r.text).face(15) }.padding(.leading, 13 + CGFloat(r.depth) * 18).padding(.top, r.gap)
                default: Text(r.text).face(15).padding(.top, r.gap)
                }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private var rows: [Row] {
        var out: [Row] = []
        for raw in text.components(separatedBy: "\n") {
            let depth = raw.prefix { $0 == " " }.count / 2
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty || line == "---" { continue }
            let first = out.isEmpty
            if line.hasPrefix("### ") { out.append(.init(kind: 3, depth: 0, text: Markdown.inline(line.dropFirst(4)), gap: first ? 0 : 32)) }
            else if line.hasPrefix("## ") { out.append(.init(kind: 2, depth: 0, text: Markdown.inline(line.dropFirst(3)), gap: first ? 0 : 32)) }
            else if line.hasPrefix("# ") { out.append(.init(kind: 1, depth: 0, text: Markdown.inline(line.dropFirst(2)), gap: first ? 0 : 32)) }
            else if line.hasPrefix("- ") || line.hasPrefix("* ") || line.hasPrefix("• ") { out.append(.init(kind: 4, depth: min(depth, 3), text: Markdown.inline(line.dropFirst(2)), gap: 8)) }
            else { out.append(.init(kind: 0, depth: 0, text: Markdown.inline(line[...]), gap: first ? 0 : 10)) }
        }
        return out
    }

    static func inline(_ s: Substring) -> AttributedString {
        var out = AttributedString(), rest = s
        while let m = rest.firstMatch(of: /\[(?:기록 \d+ )?(?:(\d{1,2}):)?(\d{1,3}):(\d{2})\]/) {
            out += bold(rest[..<m.range.lowerBound])
            let t = (m.1.flatMap { Int($0) } ?? 0) * 3600 + Int(m.2)! * 60 + Int(m.3)!
            var a = AttributedString(String(m.0.dropFirst().dropLast()))
            a.link = URL(string: "sorigul://t/\(m.0.firstMatch(of: /기록 (\d+)/).map { String($0.output.1) } ?? "0")/\(t)"); a.font = .system(size: 12); a.foregroundColor = Look.blueText
            out += a; rest = rest[m.range.upperBound...]
        }
        return out + bold(rest)
    }
    private static func bold(_ s: Substring) -> AttributedString {
        var out = AttributedString()
        for (i, part) in s.components(separatedBy: "**").enumerated() { var a = AttributedString(part); if i % 2 == 1 { a.inlinePresentationIntent = .stronglyEmphasized }; out += a }
        return out
    }
}

// MARK: 스크립트
struct Face: View {
    let spk: Int
    var size: CGFloat = 24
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
    }
}

private struct ScriptPane: View {
    let record: Record
    let video: Video
    let now: Double
    let query: String
    let jump: (Double) -> Void
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @State private var follow = true

    var body: some View {
        VStack(spacing: 0) {
            if record.kind == .youtube { VideoView(video: video, link: record.link).frame(maxWidth: .infinity).frame(height: videoHeight).background(.black) }
            if record.segments.isEmpty {
                Group {
                    if record.progress != nil { Progress(record: record) } else { Failed(record: record, text: record.failure ?? "받아쓴 글이 없어요") }
                }
                .frame(maxHeight: .infinity)
            } else {
                if !record.speakers.isEmpty { people }
                ScrollViewReader { scroll in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 0) {
                            ForEach(record.paragraphs) { p in
                                Row(record: record, p: p, now: here(p) ? now : nil, query: query).id(p.id)
                                    .contentShape(.rect)
                                    .onTapGesture { if p.page == nil { follow = true; jump(p.start) } }
                                    .onLongPress { stage.sheet { ParaMenu(record: record, para: p) } }
                            }
                        }
                        .padding(.top, 12).padding(.bottom, 150)
                    }
                    .onScrollPhaseChange { _, new in if new == .interacting { follow = false } }
                    .onChange(of: current) { if follow, let c = current { withAnimation(.easeInOut(duration: 0.3)) { scroll.scrollTo(c, anchor: UnitPoint(x: 0, y: 0.25)) } } }
                    .onChange(of: query) { if !query.isEmpty, let p = record.paragraphs.first(where: { $0.text.localizedCaseInsensitiveContains(query) }) { scroll.scrollTo(p.id, anchor: .top) } }
                }
            }
        }
    }
    private var videoHeight: CGFloat { min(332, (UIScreen.main.bounds.width) * 9 / 16) }
    private var current: Int? { now > 0 ? record.paragraphs.last { $0.page == nil && $0.start <= now + 0.05 }?.id : nil }
    private func here(_ p: Paragraph) -> Bool { p.id == current }

    private var people: some View {
        Button { stage.sheet { PeopleSheet(record: record) } } label: {
            HStack(spacing: 7) {
                Pic("person.2").face(15); Text("참석자 \(record.speakers.count)명").face(14, .medium)
                Spacer()
                HStack(spacing: -7) { ForEach(record.speakers.prefix(5), id: \.self) { Face(spk: $0, size: 22) } }
                Text("더보기").face(13, .regular, Look.faint); Pic("chevron.right").face(11, .medium, Look.faint)
            }
            .padding(.horizontal, 16).frame(height: 50).overlay(alignment: .bottom) { Rectangle().fill(Look.line).frame(height: 1) }.contentShape(.rect)
        }
        .buttonStyle(Pressed())
    }

    private struct Row: View {
        let record: Record
        let p: Paragraph
        let now: Double?
        let query: String
        var body: some View {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    if let page = p.page { Text("\(page)쪽").face(13, .semibold, Look.sub) }
                    else {
                        Face(spk: p.spk ?? 1).padding(.trailing, 4)
                        if p.spk != nil { Text(record.name(p.spk)).face(15, .bold) }
                        Text(clock(p.start)).face(13, .regular, Look.sub).monospacedDigit()
                        if ScriptMark.on(p.start, record) { Pic("bookmark.fill").face(12, .regular, Look.blueText) }
                    }
                    Spacer(minLength: 0)
                }
                .frame(height: 24)
                Text(words).face(15).padding(.leading, p.page == nil ? 36 : 0).fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, 16).padding(.vertical, 12)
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
                    if now! >= s.start - 0.05, now! < until { a.backgroundColor = Look.mark; a.foregroundColor = Look.blueText }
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
                SheetRow(icon: "pencil", title: "스크립트 편집") { stage.close { nav.go(.edit(record, para.id)) } }
                SheetRow(icon: ScriptMark.on(para.start, record) ? "bookmark" : "bookmark.plus", title: ScriptMark.on(para.start, record) ? "북마크 지우기" : "북마크 추가") { stage.close { ScriptMark.toggle(para.start, record, library, stage) } }
            }
            SheetRow(icon: "doc.on.doc", title: "단락 복사") { UIPasteboard.general.string = para.text; stage.close { stage.say("단락을 복사했어요") } }
            SheetRow(icon: "doc.on.clipboard", title: "스크립트 전체 복사") { UIPasteboard.general.string = record.script; stage.close { stage.say("스크립트를 모두 복사했어요") } }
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
                        Button { if let p = record.paragraphs.first(where: { $0.spk == s }) { stage.close { nav.go(.people(record, p.id)) } } } label: { HStack(spacing: 8) { Face(spk: s); Text(record.name(s)).face(15); Spacer() }.padding(.horizontal, 24).frame(height: 48).contentShape(.rect) }.buttonStyle(RowPressed())
                    }
                }
            }
            .frame(height: CGFloat(min(8, record.speakers.count)) * 48)
        }
        .padding(.bottom, 24)
    }
}

// MARK: 재생
private struct PlayBar: View {
    let player: Player
    let record: Record
    @State private var hold: Double?
    var body: some View {
        VStack(spacing: 0) {
            GeometryReader { g in
                let at = (hold ?? player.at) / max(0.1, player.length)
                ZStack(alignment: .leading) {
                    Rectangle().fill(Look.line).frame(height: 3)
                    Rectangle().fill(Look.blue).frame(width: g.size.width * at, height: 3)
                    ForEach(record.marks, id: \.self) { m in Circle().fill(Look.blueText).frame(width: 6, height: 6).offset(x: g.size.width * m / max(0.1, player.length) - 3) }
                    Circle().fill(Look.blue).frame(width: hold == nil ? 11 : 16, height: hold == nil ? 11 : 16).offset(x: g.size.width * at - 6)
                }
                .frame(maxHeight: .infinity).contentShape(.rect)
                .gesture(DragGesture(minimumDistance: 0).onChanged { hold = max(0, min(1, $0.location.x / g.size.width)) * player.length }.onEnded { _ in if let h = hold { player.seek(h) }; hold = nil })
            }
            .frame(height: 18).accessibilityElement().accessibilityLabel("재생 위치").accessibilityValue(clock(player.at)).accessibilityAdjustableAction { player.seek(player.at + ($0 == .increment ? 10 : -10)) }
            HStack(spacing: 4) {
                Text(clock(hold ?? player.at) + " / " + clock(player.length)).face(13, .regular, Look.sub).monospacedDigit().frame(maxWidth: .infinity, alignment: .leading)
                IconButton("gobackward.5", "5초 앞으로") { player.seek(player.at - 5) }
                Button { player.toggle() } label: { Pic(player.on ? "pause.fill" : "play.fill").font(.system(size: 18)).foregroundStyle(Look.mainInk).frame(width: 44, height: 44).background(Look.main, in: .circle) }.buttonStyle(Pressed()).accessibilityLabel(player.on ? "일시정지" : "재생")
                IconButton("goforward.5", "5초 뒤로") { player.seek(player.at + 5) }
                Button { let all: [Float] = [1, 1.25, 1.5, 2, 0.75]; player.rate = all[((all.firstIndex(of: player.rate) ?? 0) + 1) % all.count] } label: { Text("\(Double(player.rate).formatted())x").face(14, .medium).frame(width: 52, height: 32).hairline(.capsule) }.buttonStyle(Pressed()).accessibilityLabel("재생 속도").frame(maxWidth: .infinity, alignment: .trailing)
            }
            .padding(.horizontal, 16).frame(height: 54)
        }
        .background(Look.page.ignoresSafeArea(edges: .bottom))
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
