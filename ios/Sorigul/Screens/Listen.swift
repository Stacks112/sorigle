import SwiftUI

/// 스크립트 아래의 재생 막대: 폭 전체의 띠, 시각, 단추들
struct PlayBar: View {
    static let height: CGFloat = 86
    let player: Player
    let record: Record
    let openMarks: () -> Void
    @Environment(Stage.self) private var stage
    @State private var hold: Double?

    var body: some View {
        ZStack(alignment: .top) {
            HStack {
                Text(clock(hold ?? player.at)).foregroundStyle(Look.blueText)
                Spacer()
                Text(clock(player.length)).foregroundStyle(Look.faint)
            }
            .font(.system(size: 12)).monospacedDigit().frame(height: 16).padding(.horizontal, 12).padding(.top, 16)
            ZStack {
                HStack(spacing: 16) {
                    button("gobackward.5", "5초 뒤로", 21) { player.seek(player.at - 5) }
                    button(player.on ? "pause.fill" : "play.fill", player.on ? "일시정지" : "재생", 25) { player.toggle() }
                    button("goforward.5", "5초 앞으로", 21) { player.seek(player.at + 5) }
                }
                HStack {
                    Button { stage.sheet(grip: false) { SpeedSheet(player: player) } } label: { Text(SpeedSheet.short(player.rate)).face(16, .medium).frame(minWidth: 48).frame(height: 48).contentShape(.rect) }
                        .buttonStyle(Pressed()).accessibilityLabel("재생 속도").accessibilityValue(SpeedSheet.short(player.rate))
                    Spacer()
                    MarksButton(count: record.marks.count, action: openMarks)
                }
                .padding(.horizontal, 20)
            }
            .frame(height: 48).padding(.top, 26)
            track
        }
        .frame(height: PlayBar.height, alignment: .top)
        .background(Look.page.ignoresSafeArea(edges: .bottom))
    }

    private func button(_ icon: String, _ label: String, _ size: CGFloat, _ go: @escaping () -> Void) -> some View {
        Button(action: go) { Pic(icon).face(size).frame(width: 48, height: 48).contentShape(.rect) }.buttonStyle(Pressed()).accessibilityLabel(label)
    }

    private var track: some View {
        GeometryReader { g in
            let long = max(0.1, player.length)
            ZStack(alignment: .leading) {
                Look.ground
                Look.blueText.frame(width: g.size.width * min(1, (hold ?? player.at) / long))
                ForEach(record.marks, id: \.self) { m in Circle().fill(Look.keep).frame(width: 6, height: 6).offset(x: g.size.width * min(1, m / long)) }
            }
            .frame(height: 10)
            .frame(maxHeight: .infinity, alignment: .top).contentShape(.rect)
            .gesture(DragGesture(minimumDistance: 0)
                .onChanged { hold = max(0, min(1, $0.location.x / g.size.width)) * long }
                .onEnded { _ in if let h = hold { player.seek(h) }; hold = nil })
        }
        .frame(height: 18)
        .accessibilityElement().accessibilityLabel("재생 위치").accessibilityValue(clock(player.at)).accessibilityAdjustableAction { player.seek(player.at + ($0 == .increment ? 10 : -10)) }
    }
}

/// 책갈피 그림과 몇 개인지
struct MarksButton: View {
    let count: Int
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Pic("bookmark").face(20).frame(width: 48, height: 48)
                .overlay { if count > 0 { Text("\(count)").font(.system(size: 11, weight: .bold)).foregroundStyle(.white).padding(.horizontal, 4).frame(minWidth: 18).frame(height: 18).background(Look.keep, in: .capsule).offset(x: 9, y: -7) } }
                .contentShape(.rect)
        }
        .buttonStyle(Pressed()).accessibilityLabel("북마크 목록").accessibilityValue("\(count)개")
    }
}

private struct SpeedSheet: View {
    @Bindable var player: Player
    private static let low: Float = 0.5, high: Float = 4
    static func short(_ v: Float) -> String { (v == v.rounded() ? String(Int(v)) : String(format: "%.1f", v)) + "x" }

    var body: some View {
        VStack(spacing: 0) {
            HStack { Text("재생 속도").face(14, .regular, Look.sub); Spacer(); Text(String(format: "%.1fx", player.rate)).face(14, .semibold).monospacedDigit() }.frame(height: 20).padding(.horizontal, 22).padding(.top, 9)
            GeometryReader { g in
                let w = g.size.width, at = w * CGFloat((player.rate - Self.low) / (Self.high - Self.low))
                ZStack(alignment: .leading) {
                    Capsule().fill(Look.well).frame(height: 6)
                    ForEach(1..<7, id: \.self) { i in Rectangle().fill(Look.page).frame(width: 1, height: 6).offset(x: w * CGFloat(i) / 7) }
                    Capsule().fill(Look.blueText).frame(width: at, height: 6)
                    Circle().fill(.white).frame(width: 20, height: 20).overlay(Circle().strokeBorder(Look.blueText, lineWidth: 4)).offset(x: at - 10)
                    ForEach(0..<8, id: \.self) { i in Text(Self.short(Self.low + Float(i) / 2)).face(11, .regular, Look.faint).frame(width: 40).offset(x: w * CGFloat(i) / 7 - 20, y: 27) }
                }
                .frame(maxHeight: .infinity).contentShape(.rect)
                .gesture(DragGesture(minimumDistance: 0).onChanged { v in
                    let raw = Self.low + Float(max(0, min(1, v.location.x / w))) * (Self.high - Self.low), new = (raw * 10).rounded() / 10
                    if new != player.rate { player.rate = new }
                })
            }
            .frame(height: 28).padding(.horizontal, 28).padding(.top, 8)
            .sensoryFeedback(.selection, trigger: player.rate)
            .accessibilityElement().accessibilityLabel("재생 속도").accessibilityValue(Self.short(player.rate))
            .accessibilityAdjustableAction { player.rate = max(Self.low, min(Self.high, ((player.rate + ($0 == .increment ? 0.1 : -0.1)) * 10).rounded() / 10)) }
        }
        .padding(.bottom, 40)
    }
}

/// 북마크한 문단들. 녹음하면서 누른 자리는 그때 나오던 문단이 된다.
@MainActor enum ScriptMark {
    static func para(_ t: Double, _ r: Record) -> Paragraph? { r.paragraphs.last { $0.page == nil && $0.start <= t + 0.6 } ?? r.paragraphs.first { $0.page == nil } }
    static func ids(_ r: Record) -> Set<Int> { Set(r.marks.compactMap { para($0, r)?.id }) }
    static func on(_ p: Paragraph, _ r: Record) -> Bool { ids(r).contains(p.id) }
    static func toggle(_ p: Paragraph, _ r: Record, _ l: Library) {
        if on(p, r) { r.marks.removeAll { para($0, r)?.id == p.id } } else { r.marks = (r.marks + [p.start]).sorted() }
        l.save(r)
    }
    static func open(_ r: Record, _ s: Stage, go: @escaping (Double) -> Void) {
        if r.marks.isEmpty { s.dialog(width: 280, fill: Look.note) { MarkGuide() } } else { s.sheet { MarkSheet(record: r, go: go) } }
    }
}

private struct MarkSheet: View {
    let record: Record
    let go: (Double) -> Void
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    var body: some View {
        ScrollView {
            VStack(spacing: 4) {
                ForEach(record.marks, id: \.self) { m in
                    let p = ScriptMark.para(m, record)
                    Button { stage.close { go(m) } } label: {
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 8) { if p?.spk != nil { Text(record.name(p?.spk)).face(15, .bold) }; Text(clock(m)).face(13, .regular, Look.sub).monospacedDigit() }.frame(height: 24)
                            Text(p?.text ?? "").face(15).lineLimit(2).multilineTextAlignment(.leading)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 16).padding(.trailing, 72).padding(.top, 29).padding(.bottom, 12).contentShape(.rect)
                    }
                    .buttonStyle(Pressed())
                    .overlay(alignment: .topTrailing) {
                        Button { withAnimation(.easeInOut(duration: 0.2)) { record.marks.removeAll { $0 == m } }; library.save(record); if record.marks.isEmpty { stage.close() } } label: { Pic("minus").face(15).frame(width: 44, height: 44).contentShape(.rect) }
                            .buttonStyle(.plain).padding(.trailing, 16).padding(.top, 8).accessibilityLabel("북마크 삭제")
                    }
                }
            }
        }
        .scrollBounceBehavior(.basedOnSize).frame(maxHeight: 560).fixedSize(horizontal: false, vertical: true)
        .padding(.top, 1).padding(.bottom, 28)
    }
}

/// 북마크가 하나도 없을 때 쓰는 법을 알려 주는 창 (두 장)
private struct MarkGuide: View {
    @Environment(Stage.self) private var stage
    @State private var page = 0
    var body: some View {
        VStack(spacing: 0) {
            Text(page == 0 ? "단락을 길게 누르면\n북마크를 남길 수 있어요" : "녹음하는 동안에도\n중요한 곳을 표시해 두세요").face(18, .semibold).multilineTextAlignment(.center).lineSpacing(6).frame(height: 56).padding(.top, 33)
            picture.frame(width: 232, height: 218).padding(.top, 24).accessibilityHidden(true)
            HStack(spacing: 8) { ForEach(0..<2, id: \.self) { Circle().fill($0 == page ? Look.ink : Look.faint.opacity(0.5)).frame(width: 6, height: 6) } }.padding(.top, 16)
            HStack {
                if page == 1 { Button { turn(0) } label: { HStack(spacing: 8) { Pic("chevron.left").face(13, .medium, Look.sub); Text("이전").face(14) }.frame(width: 68, height: 44).contentShape(.rect) } }
                Spacer()
                Button { page == 0 ? turn(1) : stage.close() } label: { HStack(spacing: 8) { Text(page == 0 ? "다음" : "닫기").face(14); Pic(page == 0 ? "chevron.right" : "xmark").face(13, .medium, Look.sub) }.frame(width: 68, height: 44).contentShape(.rect) }
            }
            .buttonStyle(Pressed()).padding(.horizontal, 12).padding(.top, 8).padding(.bottom, 24)
        }
    }
    private func turn(_ n: Int) { withAnimation(.easeInOut(duration: 0.25)) { page = n } }

    @ViewBuilder private var picture: some View {
        ZStack {
            UnevenRoundedRectangle(topLeadingRadius: 14, topTrailingRadius: 14).fill(page == 0 ? .white : .black).overlay(UnevenRoundedRectangle(topLeadingRadius: 14, topTrailingRadius: 14).strokeBorder(Look.faint, lineWidth: 3)).frame(width: 166)
            if page == 0 {
                VStack(alignment: .leading, spacing: 18) { bars(1, [110, 70]); Color.clear.frame(height: 52); bars(3, [118, 96, 60]) }.frame(width: 130)
                bars(2, [168, 128]).padding(14).frame(width: 208, alignment: .leading).background(.white, in: .rect(cornerRadius: 10)).shadow(color: .black.opacity(0.22), radius: 10, y: 3).offset(y: -22)
                Pic("bookmark.plus").font(.system(size: 17)).foregroundStyle(.white).frame(width: 46, height: 46).background(Look.keep, in: .circle).offset(x: 96, y: -50)
            } else {
                VStack(spacing: 0) {
                    HStack(spacing: 5) { Circle().fill(Look.red).frame(width: 5, height: 5); Text("녹음 중").font(.system(size: 11)).foregroundStyle(Color(hex: 0x9A9CA3)) }
                    Text("동아리 회의").font(.system(size: 13, weight: .semibold)).foregroundStyle(.white).padding(.top, 6)
                    HStack(spacing: 4) { ForEach(0..<20, id: \.self) { i in Capsule().fill(i < 7 ? .white : Color(hex: 0x4A4B50)).frame(width: 2, height: [6, 10, 7, 12, 8][i % 5]) } }.frame(height: 14).padding(.top, 26)
                    HStack(spacing: 6) { Pic("bookmark.fill").font(.system(size: 13)); Text("북마크").font(.system(size: 14, weight: .semibold)) }.foregroundStyle(Look.keep).frame(width: 116, height: 42).background(Look.keep.opacity(0.18), in: .capsule).padding(.top, 26)
                }
            }
        }
        .id(page).transition(.opacity)
    }
    private func bars(_ spk: Int, _ w: [CGFloat]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 5) { Face(spk: spk, size: 12); Capsule().fill(Color(hex: 0x3A3B3F)).frame(width: 28, height: 5) }
            ForEach(w, id: \.self) { Capsule().fill(Color(hex: 0xC9CBD1)).frame(width: $0, height: 5) }
        }
    }
}
