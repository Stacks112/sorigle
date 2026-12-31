import SwiftUI

/// 화면 위 줄(높이 56): 뒤로, 제목, 오른쪽 단추들
struct Header<Right: View>: View {
    var title: String
    var center = true
    var back = true
    var closeMark = false
    var small = false
    var lead: CGFloat = 0           // 왼쪽 제목 앞에 더 두는 자리
    var onTitle: (() -> Void)?
    var onBack: (() -> Void)?
    @ViewBuilder var right: Right
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ZStack {
            if center { Text(title).face(18, .semibold).lineLimit(1).padding(.horizontal, 64) }
            HStack(spacing: 0) {
                if back { IconButton(closeMark ? "xmark" : "chevron.left", closeMark ? "닫기" : "뒤로") { onBack.map { $0() } ?? dismiss() } }
                if !center {
                    if let onTitle {
                        Button(action: onTitle) {
                            HStack(spacing: 8) {
                                Text(title).face(18, .semibold).lineLimit(1)
                                Pic("chevron.down").face(small ? 12 : 14, .medium)
                            }
                            .frame(height: 40).contentShape(.rect)
                        }
                        .buttonStyle(.plain).padding(.leading, back ? 4 : 12)
                    } else { Text(title).face(small ? 16 : 18, .semibold).lineLimit(1).padding(.leading, back ? (small ? 4 : lead) : 12) }
                }
                Spacer(minLength: 8)
                right
            }
            .padding(.horizontal, 4).containerCornerOffset(.leading, sizeToFit: true)      // 창으로 띄우면 왼쪽 위의 창 단추를 비켜선다
        }
        .frame(height: 56)
    }
}

extension Header where Right == EmptyView {
    init(_ title: String, center: Bool = true, back: Bool = true, closeMark: Bool = false, onBack: (() -> Void)? = nil) {
        self.init(title: title, center: center, back: back, closeMark: closeMark, onTitle: nil, onBack: onBack) { EmptyView() }
    }
}

struct IconButton: View {
    let name: String, label: String, size: CGFloat, color: Color, action: () -> Void
    init(_ name: String, _ label: String, size: CGFloat = 18, color: Color = Look.ink, action: @escaping () -> Void) {
        self.name = name; self.label = label; self.size = size; self.color = color; self.action = action
    }
    var body: some View {
        Button(action: action) { Pic(name).face(size, .regular, color).frame(width: 48, height: 48).contentShape(.rect) }
            .buttonStyle(.plain).accessibilityLabel(label)
    }
}

/// 둥근 큰 단추 (높이 56 또는 44)
struct PillButton: View {
    enum Tone { case blue, main, gray, line, red, redLine, blueLine }
    let title: String
    var icon: String?
    var tone: Tone = .blue
    var height: CGFloat = 56
    var wide = true
    var on = true
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if let icon { Pic(icon).font(.system(size: 14, weight: .medium)) }
                Text(title).font(Look.font(height < 40 ? 14 : height < 50 ? 15 : 16, height < 40 ? .regular : height < 50 ? .medium : .semibold)).lineLimit(1)
            }
            .foregroundStyle(on ? ink : Look.faint)
            .padding(.horizontal, height < 40 ? 16 : 20)
            .frame(maxWidth: wide ? .infinity : nil).frame(height: height)
            .background(on ? fill : Look.off, in: .capsule)
            .overlay { if on, [.line, .redLine, .blueLine].contains(tone) { Capsule().strokeBorder(tone == .line ? Look.edge : ink, lineWidth: 1) } }
        }
        .buttonStyle(Pressed()).disabled(!on)
    }

    private var fill: Color {
        switch tone { case .blue: Look.blue; case .main: Look.main; case .gray: Look.note; case .red: Look.danger; case .line, .redLine, .blueLine: .clear }
    }
    private var ink: Color {
        switch tone { case .blue, .red: .white; case .main: Look.mainInk; case .gray, .line: Look.ink; case .redLine: Look.red; case .blueLine: Look.blue }
    }
}

/// 앱을 켠 채 밝기를 바꾸면 위 줄의 글자색이 예전 것으로 남는다. 위 줄에 지금 밝기를 직접 알려 준다.
private struct TopBar<Bar: View>: ViewModifier {
    let alignment: HorizontalAlignment
    @ViewBuilder let bar: () -> Bar
    @Environment(\.colorScheme) private var scheme
    func body(content: Content) -> some View { content.safeAreaBar(edge: .top, alignment: alignment, spacing: 0) { bar().environment(\.colorScheme, scheme).id(scheme) } }
}

extension View {
    /// 내용이 뒤로 지나가는 위 줄
    func topBar(_ alignment: HorizontalAlignment = .center, @ViewBuilder _ bar: @escaping () -> some View) -> some View { modifier(TopBar(alignment: alignment, bar: bar)) }
    /// 화면 맨 아래 큰 단추의 자리
    func foot() -> some View { padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 24) }
}

struct Pressed: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { configuration.label.opacity(configuration.isPressed ? 0.7 : 1) }
}

/// 누르고 있으면 줄 전체가 둥근 회색으로 밝아진다
struct RowPressed: ButtonStyle {
    var inset: CGFloat = 8
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.background { if configuration.isPressed { RoundedRectangle(cornerRadius: 10).fill(Look.note).padding(.horizontal, inset) } }
    }
}

/// 판 안의 줄 (높이 48): 그림, 글, 오른쪽 값
struct SheetRow: View {
    var icon: String?
    let title: String
    var value: String?
    var note: String?
    var mark: String?
    var tint: Color = Look.ink
    var arrow = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                if let icon { Pic(icon).face(18, .regular, tint).frame(width: 24) }
                Text(title).face(16, .regular, tint)
                if let note { Tip(note) }
                Spacer()
                if let value { Text(value).face(14, .regular, Look.sub).lineLimit(1) }
                if arrow { Pic("chevron.right").face(14, .regular, Look.faint) }
                if let mark { Pic(["checkmark": "tick", "arrow.down": "down", "arrow.up": "up"][mark] ?? mark).face(18, .regular, mark == "checkmark" ? Look.blueText : Look.faint) }
            }
            .padding(.horizontal, 24).frame(height: 48).contentShape(.rect)
        }
        .buttonStyle(RowPressed())
        .accessibilityAddTraits(mark == "checkmark" ? .isSelected : [])
    }
}

/// 켜고 끄는 줄
struct SwitchRow: View {
    var icon: String?
    let title: String
    var note: String?
    var detail: String?
    var height: CGFloat = 48
    var side: CGFloat = 24
    var size: CGFloat = 16
    @Binding var on: Bool

    var body: some View {
        HStack(spacing: 8) {
            if let icon { Pic(icon).face(18).frame(width: 24) }
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 3) { Text(title).face(size); if let note { Tip(note) } }.frame(minHeight: size > 15 ? 24 : 22)
                if let detail { Text(detail).face(12, .regular, Look.sub).rows(12, 18) }
            }
            Spacer()
            Switch(title, on: $on)
        }
        .padding(.leading, side).padding(.trailing, side - 1).frame(minHeight: height).contentShape(.rect)
    }
}

/// 기본 유리 스위치를 견줄 화면의 크기(46x26)로 줄인 것
struct Switch: View {
    let title: String
    @Binding var on: Bool
    var tint = Color(hex: 0x4C8BFF)
    init(_ title: String, on: Binding<Bool>, tint: Color = Color(hex: 0x4C8BFF)) { self.title = title; _on = on; self.tint = tint }
    var body: some View {
        Toggle(title, isOn: $on).labelsHidden().tint(tint).fixedSize().scaleEffect(x: 0.733, y: 0.94).frame(width: 46, height: 26)
            .sensoryFeedback(.selection, trigger: on)
    }
}

/// ⓘ 를 누르면 흰 풍선이 잠깐 떴다가 저절로 사라진다
struct Tip: View {
    let text: String
    @State private var open = false
    @State private var timer: Task<Void, Never>?
    let size: CGFloat
    let color: Color
    init(_ text: String, size: CGFloat = 16, color: Color = Look.sub) { self.text = text; self.size = size; self.color = color }

    var body: some View {
        Button {
            timer?.cancel()
            withAnimation(.easeInOut(duration: 0.2)) { open.toggle() }
            timer = Task { try? await Task.sleep(for: .seconds(3)); if !Task.isCancelled { withAnimation(.easeInOut(duration: 0.2)) { open = false } } }
        } label: { Pic("info.circle").face(size, .regular, color).frame(width: size + 6, height: 32).contentShape(.rect) }
        .buttonStyle(.plain).accessibilityLabel("설명").accessibilityHint(text)
        .overlay(alignment: .bottomLeading) {
            if open { Balloon(text: text).fixedSize().offset(x: size / 2 - 42, y: -26).transition(.opacity) }
        }
        .zIndex(10)
    }
}

struct Balloon: View {
    let text: String
    /// 폭을 정해 주지 않으면 한 줄일 때의 높이로 자리를 잡아, 두 줄부터 아래로 밀린다
    private var wide: CGFloat {
        let font = UIFont(name: Look.fontName(.regular), size: 12) ?? .systemFont(ofSize: 12)
        return min(155, text.split(separator: "\n").map { ceil((String($0) as NSString).size(withAttributes: [.font: font]).width) + 1 }.max() ?? 0)
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(text).face(12, .regular, Color(hex: 0x333438)).rows(12, 18).frame(width: wide, alignment: .leading).fixedSize(horizontal: false, vertical: true)
                .padding(.horizontal, 16).padding(.vertical, 12).background(.white, in: .rect(cornerRadius: 8))
            Path { p in p.move(to: .zero); p.addLine(to: CGPoint(x: 20, y: 0)); p.addLine(to: CGPoint(x: 10, y: 8)); p.closeSubpath() }
                .fill(.white).frame(width: 20, height: 8).padding(.leading, 35)
        }
        .shadow(color: .black.opacity(0.25), radius: 8, y: 2)
    }
}

/// 가운데 창의 내용: 제목, 설명, (글 칸), 단추 둘
struct AskBox: View {
    let title: String
    var message: String?
    var no = "취소"
    var yes = "확인"
    var tone: PillButton.Tone = .blue
    var stacked = false
    var onNo: () -> Void = {}
    let onYes: () -> Void
    @Environment(Stage.self) private var stage

    var body: some View {
        VStack(spacing: 0) {
            Text(title).face(16, .semibold).multilineTextAlignment(.center).frame(minHeight: 24)
            if let message { Text(message).face(14, .regular, Look.sub).multilineTextAlignment(.center).rows(14, 20).padding(.top, 12) }
            Group {
                if stacked { VStack(spacing: 8) { yesButton; noButton } } else { HStack(spacing: 8) { noButton; yesButton } }
            }
            .padding(.top, message == nil ? 36 : 24)
        }
        .padding(.horizontal, 18).padding(.vertical, 24)
    }
    private var noButton: some View { PillButton(title: no, tone: .gray, height: 44) { stage.close(then: onNo) } }
    private var yesButton: some View { PillButton(title: yes, tone: tone, height: 44) { stage.close(then: onYes) } }
}

/// 이름을 묻는 창 (밑줄 칸, 글자 수 한도)
struct NameBox: View {
    let title: String, hint: String, limit: Int, start: String
    let onYes: (String) -> Void
    @State private var text = ""
    @FocusState private var typing: Bool
    @Environment(Stage.self) private var stage

    var body: some View {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        VStack(spacing: 0) {
            Text(title).face(16, .semibold).frame(height: 24).padding(.top, 0.5)
            HStack(spacing: 6) {
                TextField("", text: $text, prompt: Text(hint).foregroundStyle(Look.faint)).face(17, .regular, Look.head).focused($typing).submitLabel(.return)
                    .onChange(of: text) { if text.count > limit { text = String(text.prefix(limit)) } }
                if typing, !text.isEmpty {
                    Button { text = "" } label: { Pic("xmark.circle.fill").face(17, .regular, Look.wipe) }.buttonStyle(.plain).padding(.trailing, 5).accessibilityLabel("텍스트 지우기")
                }
            }
            .frame(height: 41).overlay(alignment: .bottom) { Rectangle().fill(typing ? Look.blue : Look.faint).frame(height: typing ? 2 : 1) }.padding(.top, 3)
            Text("최대 \(limit)자까지 입력할 수 있어요").face(12, .regular, Look.faint).frame(maxWidth: .infinity, minHeight: 18, alignment: .leading).padding(.top, 8)
            HStack(spacing: 8) {
                PillButton(title: "취소", tone: .gray, height: 44) { stage.close() }
                PillButton(title: "확인", height: 44, on: !clean.isEmpty && clean != start) { stage.close { onYes(clean) } }
            }
            .padding(.top, 24)
        }
        .padding(.horizontal, 18).padding(.vertical, 24)
        .onAppear { text = start; Task { try? await Task.sleep(for: .milliseconds(120)); typing = true } }
    }
}

/// 목록이 비었을 때
struct Empty: View {
    let icon: String, title: String
    var detail: String?
    var button: String?
    var plus = false
    var tint: Color?
    var low: CGFloat = 113          // 아래에 남기는 자리. 탭 막대가 없는 화면은 56
    var action: () -> Void = {}

    var body: some View {
        VStack(spacing: 0) {
            if icon == "calendar.page" { Page().frame(height: 32) }
            else { Pic(icon).font(.system(size: detail == nil ? 24 : 27)).foregroundStyle(tint ?? (detail == nil ? Look.pale : Look.faint)).frame(height: detail == nil ? 28 : 32) }
            Text(title).face(detail == nil ? 14 : 16, detail == nil ? .regular : .medium, detail == nil ? Look.sub : Look.ink).frame(minHeight: detail == nil ? 20 : 24).padding(.top, 16)
            if let detail { Text(detail).face(14, .regular, Look.sub).multilineTextAlignment(.center).rows(14, 20).padding(.top, 4) }
            if let button { PillButton(title: button, icon: plus ? "plus" : nil, tone: .main, height: 44, wide: false, action: action).padding(.top, 24) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity).padding(.bottom, low)
    }
}

/// 달력 한 장. 빈 캘린더 화면에 쓴다
private struct Page: View {
    var body: some View {
        VStack(spacing: 0) {
            Color(hex: 0xE5554C).frame(height: 7)
            VStack(spacing: 2) { ForEach(0..<2, id: \.self) { r in HStack(spacing: 2.5) { ForEach(0..<3, id: \.self) { c in RoundedRectangle(cornerRadius: 1).fill(r == 1 && c == 1 ? Color(hex: 0xE5554C) : Color(hex: 0xB9BCC2)).frame(width: 3.5, height: 3.5) } } } }
                .frame(maxWidth: .infinity, maxHeight: .infinity).background(.white)
        }
        .frame(width: 24, height: 22).clipShape(.rect(cornerRadius: 4)).hairline(.rect(cornerRadius: 4))
        .accessibilityHidden(true)
    }
}

/// 점 네 개가 차례로 커졌다 작아진다
struct Dots: View {
    var body: some View {
        TimelineView(.animation) { now in
            let t = now.date.timeIntervalSinceReferenceDate
            HStack(spacing: 7) {
                ForEach(0..<4, id: \.self) { i in
                    let wave = max(0, sin((t * 5.2) - Double(i) * 0.9))
                    Circle().fill(Look.sub).frame(width: 7, height: 7).scaleEffect(0.6 + 0.5 * wave).opacity(0.4 + 0.6 * wave)
                }
            }
        }
        .accessibilityLabel("불러오는 중")
    }
}

/// 돌아가는 가는 고리
struct Ring: View {
    var size: CGFloat = 16
    @State private var turn = false
    var body: some View {
        Circle().trim(from: 0, to: 0.3).stroke(Look.ink, style: StrokeStyle(lineWidth: 1.8, lineCap: .round)).frame(width: size, height: size)
            .rotationEffect(.degrees(turn ? 360 : 0))
            .onAppear { withAnimation(.linear(duration: 0.9).repeatForever(autoreverses: false)) { turn = true } }
    }
}

/// 글자 위로 빛이 지나간다 (생각하는 동안)
struct Shimmer: View {
    let text: String
    var size: CGFloat = 15
    var body: some View {
        TimelineView(.animation) { now in
            let p = now.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 1.6) / 1.6
            Text(text).font(Look.font(size)).foregroundStyle(
                LinearGradient(stops: [.init(color: Look.faint, location: 0), .init(color: Look.faint, location: max(0, p * 1.4 - 0.4)), .init(color: Look.ink, location: min(1, max(0, p * 1.4 - 0.2))), .init(color: Look.faint, location: min(1, p * 1.4)), .init(color: Look.faint, location: 1)], startPoint: .leading, endPoint: .trailing))
        }
    }
}

/// 묶음 목록의 카드 (모서리 20)와 그 안의 줄 (높이 56)
struct Group20<Content: View>: View {
    var title: String?
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let title { Text(title).face(14, .regular, Look.sub).frame(height: 20).padding(.leading, 16) }
            VStack(spacing: 0) { content }.background(Look.card, in: .rect(cornerRadius: 20)).clipShape(.rect(cornerRadius: 20))
        }
    }
}

struct LinkRow: View {
    var icon: String?
    let title: String
    var value: String?
    var tint: Color = Look.ink
    var arrow = true
    var last = false
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                if let icon { Pic(icon).face(18, .regular, tint == Look.ink ? Look.sub : tint).frame(width: 24) }
                Text(title).face(16, .regular, tint)
                Spacer()
                if let value { Text(value).face(14, .regular, Look.sub).lineLimit(1).padding(.trailing, arrow ? -4 : 0) }
                if arrow { Pic("chevron.right").face(14, .regular, Look.faint).frame(width: 24) }
            }
            .padding(.horizontal, 16).frame(height: 56).padding(.bottom, last ? 0 : 1).contentShape(.rect)
            .overlay(alignment: .bottom) { if !last { Rectangle().fill(Look.line).frame(height: 1).padding(.leading, icon == nil ? 16 : 48).padding(.trailing, 16) } }
        }
        .buttonStyle(RowPressed(inset: 4))
    }
}

/// 점으로 시작하는 안내 상자
struct Notes: View {
    let lines: [String]
    var size: CGFloat = 14
    var fill: Color = Look.note
    var tint: Color = Look.ink
    var gap: CGFloat = 0            // 줄 높이(12 는 18, 14 는 20) 말고 더 띄우는 만큼
    var pad: CGFloat = 14
    var round: CGFloat = 20
    var near = false                // 점과 글을 더 붙인다
    var body: some View {
        let high: CGFloat = size < 13 ? 18 : 20, dot: CGFloat = near ? 4.5 : 12
        VStack(alignment: .leading, spacing: gap) {
            ForEach(lines, id: \.self) { line in
                HStack(alignment: .top, spacing: (near ? 12 : 16) - dot) { Text("•").rows(size, high).fixedSize().frame(width: dot).accessibilityHidden(true); Text(line).rows(size, high).fixedSize(horizontal: false, vertical: true) }.face(size, .regular, tint)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.vertical, pad).background(fill, in: .rect(cornerRadius: round))
    }
}

struct Divide: View {
    var side: CGFloat = 24
    var body: some View { Rectangle().fill(Look.line).frame(height: 1).padding(.horizontal, side) }
}

/// 작은 상자 안의 줄들
struct PopList: View {
    var title: String?
    let rows: [(String, String?, Bool)]            // 이름, 설명, 골랐는가
    let pick: (Int) -> Void
    @Environment(Stage.self) private var stage
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let title { Text(title).face(13, .regular, Look.sub).padding(.horizontal, 12).frame(height: 34) }
            ForEach(rows.indices, id: \.self) { i in
                Button { stage.close { pick(i) } } label: {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(rows[i].0).face(15, rows[i].2 ? .medium : .regular)
                        if let d = rows[i].1 { Text(d).face(12, .regular, Look.sub) }
                    }
                    .padding(.horizontal, 12).frame(minWidth: 168, maxWidth: .infinity, minHeight: rows[i].1 == nil ? 42 : 54, alignment: .leading)
                    .background(rows[i].2 ? Look.note : .clear, in: .rect(cornerRadius: 10)).contentShape(.rect)
                }
                .buttonStyle(RowPressed(inset: 0)).accessibilityAddTraits(rows[i].2 ? .isSelected : [])
            }
        }
        .padding(6)
    }
}

/// 누르면 제 자리를 알려 주는 단추 (작은 상자를 곁에 띄울 때)
struct AnchorButton<Label: View>: View {
    let action: (CGRect) -> Void
    @ViewBuilder let label: Label
    @State private var frame = CGRect.zero
    var body: some View {
        Button { action(frame) } label: { label }.buttonStyle(Pressed())
            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frame = $0 }
    }
}

/// 세 점을 이은 공유 그림 (기본 그림 가운데에는 없어서 직접 그린다)
struct ShareMark: Shape {
    func path(in r: CGRect) -> Path {
        let d = r.width * 0.27, a = CGPoint(x: r.minX + d / 2, y: r.midY), b = CGPoint(x: r.maxX - d / 2, y: r.minY + d / 2 + 0.5), c = CGPoint(x: r.maxX - d / 2, y: r.maxY - d / 2 - 0.5)
        var p = Path()
        for q in [a, b, c] { p.addEllipse(in: CGRect(x: q.x - d / 2, y: q.y - d / 2, width: d, height: d)) }
        for q in [b, c] {
            let l = hypot(q.x - a.x, q.y - a.y), u = CGPoint(x: (q.x - a.x) / l * d / 2, y: (q.y - a.y) / l * d / 2)
            p.move(to: CGPoint(x: a.x + u.x, y: a.y + u.y)); p.addLine(to: CGPoint(x: q.x - u.x, y: q.y - u.y))
        }
        return p
    }
}

/// 옆으로 미는 줄에서, 더 있는 쪽의 끝이 옅어진다.
struct EdgeFade: ViewModifier {
    var width: CGFloat = 48
    @State private var ends: [CGFloat] = [0, 0]     // 왼쪽과 오른쪽에 가려진 만큼 (0...1)
    func body(content: Content) -> some View {
        content
            .onScrollGeometryChange(for: [CGFloat].self) { g in
                [min(1, max(0, g.contentOffset.x / 12)), min(1, max(0, (g.contentSize.width - g.containerSize.width - g.contentOffset.x) / 12))]
            } action: { _, now in ends = now }
            .mask {
                HStack(spacing: 0) {
                    LinearGradient(colors: [.black.opacity(1 - ends[0]), .black], startPoint: .leading, endPoint: .trailing).frame(width: width)
                    Color.black
                    LinearGradient(colors: [.black, .black.opacity(1 - ends[1])], startPoint: .leading, endPoint: .trailing).frame(width: width)
                }
            }
    }
}
