import SwiftUI

extension Slide {
    typealias Part = (head: String, text: String)

    /// "머리말: 설명"을 나눈다. 시각(9:30)이나 주소의 쌍점은 나누지 않는다.
    static func part(_ s: String) -> Part {
        guard let i = s.indices.first(where: { s[$0] == "：" || s[$0] == ":" && s[s.index(after: $0)...].first?.isWhitespace == true }), s.distance(from: s.startIndex, to: i) <= 28 else { return ("", s) }
        return (s[..<i].trimmingCharacters(in: .whitespaces), s[s.index(after: i)...].trimmingCharacters(in: .whitespaces))
    }
    var lines: [String] { bullets.filter { !$0.isEmpty } }
    var parts: [Part] { lines.map(Self.part) }

    /// 실제로 놓을 모양. 적힌 모양에 글이 맞지 않으면 요점이나 카드로 놓는다.
    func shape(cover: Bool) -> String {
        if cover { return "표지" }
        let p = parts, named = !p.isEmpty && p.allSatisfy { !$0.head.isEmpty && !$0.text.isEmpty }
        return switch look {
        case "목차" where p.count >= 2: "목차"
        case "비교" where named && (2...3).contains(p.count): "비교"
        case "순서" where named && (2...5).contains(p.count): "순서"
        case "숫자" where named && (1...4).contains(p.count) && p.allSatisfy { $0.head.contains(where: \.isNumber) && $0.head.count <= 14 }: "숫자"
        case "한마디" where p.count <= 1: "한마디"
        case "정리": "정리"
        default: named && (2...4).contains(p.count) ? "카드" : "요점"
        }
    }
}

/// 슬라이드 한 장. 모양(표지·목차·요점·비교·순서·숫자·한마디·정리)마다 다르게 놓는다.
/// 글이 그 모양에 맞지 않으면 요점으로 놓는다. 크기는 모두 폭에서 셈해서 작은 그림과 PDF 가 똑같다.
struct SlidePage: View {
    let slide: Slide
    let n: Int
    let cover: Bool

    private static let deep = Color(hex: 0x1C4A38), green = Color(hex: 0x2A9560), pale = Color(hex: 0xEDF6F1), ink = Color(hex: 0x17181A), soft = Color(hex: 0x5D6168), rule = Color(hex: 0xDFE5E1)
    private typealias Part = Slide.Part
    private var parts: [Part] { slide.parts }
    private var look: String { slide.shape(cover: cover) }

    var body: some View {
        GeometryReader { g in
            let u = g.size.width / 100
            ZStack(alignment: .topLeading) {
                switch look {
                case "표지": front(u)
                case "목차": index(u)
                case "한마디": word(u)
                case "정리": last(u)
                default:
                    Color.white
                    VStack(alignment: .leading, spacing: 0) {
                        Rectangle().fill(Self.green).frame(width: u * 5, height: u * 0.55)
                        Text(slide.title).font(Look.font(u * 3.7, .bold)).lineLimit(2).padding(.top, u * 1.6)
                        Group {
                            switch look {
                            case "카드": cards(u)
                            case "비교": versus(u)
                            case "순서": steps(u)
                            case "숫자": figures(u)
                            default: rows(u)
                            }
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).padding(.top, u * 3.2)
                    }
                    .minimumScaleFactor(0.55).foregroundStyle(Self.ink).padding(.horizontal, u * 6).padding(.top, u * 5).padding(.bottom, u * 5.5)
                }
                if !cover { Text("\(n)").font(Look.font(u * 1.4)).foregroundStyle(look == "정리" ? .white.opacity(0.7) : Self.soft).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing).padding(u * 2.2) }
            }
        }
        .aspectRatio(16 / 9, contentMode: .fit).clipped()
        .accessibilityElement(children: .combine)
    }

    /// 표지와 정리의 바탕: 초록 물결과 큰 동그라미
    private func ground(_ u: CGFloat) -> some View {
        ZStack(alignment: .topLeading) {
            LinearGradient(colors: [Self.deep, Self.green], startPoint: .topLeading, endPoint: .bottomTrailing)
            Circle().fill(.white.opacity(0.06)).frame(width: u * 46, height: u * 46).offset(x: u * 68, y: u * -12)
            Circle().strokeBorder(.white.opacity(0.12), lineWidth: u * 0.35).frame(width: u * 30, height: u * 30).offset(x: u * 78, y: u * 30)
        }
    }
    private func front(_ u: CGFloat) -> some View {
        let b = slide.bullets.filter { !$0.isEmpty }
        return ZStack(alignment: .leading) {
            ground(u)
            VStack(alignment: .leading, spacing: 0) {
                Rectangle().fill(.white).frame(width: u * 7, height: u * 0.6)
                Text(slide.title).font(Look.font(u * 5.8, .bold)).lineSpacing(u * 0.8).lineLimit(3).padding(.top, u * 3)
                if let s = b.first { Text(s).font(Look.font(u * 2.5)).lineLimit(2).opacity(0.88).padding(.top, u * 2.4) }
                if b.count > 1 {
                    if slide.look.isEmpty { ForEach(b[1..<min(3, b.count)], id: \.self) { Text($0).font(Look.font(u * 2.5)).lineLimit(1).opacity(0.88).padding(.top, u) } }
                    else { Text(b[1]).font(Look.font(u * 1.9, .semibold)).lineLimit(1).padding(.horizontal, u * 2).frame(height: u * 4.4).overlay { Capsule().strokeBorder(.white.opacity(0.75), lineWidth: u * 0.16) }.padding(.top, u * 4) }
                }
            }
            .minimumScaleFactor(0.5).foregroundStyle(.white).padding(.leading, u * 8).padding(.trailing, u * 18).padding(.vertical, u * 4).frame(maxHeight: .infinity)
        }
    }
    private func index(_ u: CGFloat) -> some View {
        let list = Array(slide.bullets.filter { !$0.isEmpty }.prefix(12)), two = list.count > 6, half = two ? (list.count + 1) / 2 : list.count
        return HStack(spacing: 0) {
            ZStack(alignment: .topLeading) {
                Self.deep
                VStack(alignment: .leading, spacing: u * 1.8) { Rectangle().fill(.white).frame(width: u * 5, height: u * 0.55); Text(slide.title).font(Look.font(u * 4.2, .bold)).lineLimit(3).minimumScaleFactor(0.5) }
                    .foregroundStyle(.white).padding(u * 5)
            }
            .frame(width: u * 28)
            HStack(alignment: .top, spacing: u * 4) {
                ForEach(two ? [0, 1] : [0], id: \.self) { c in
                    VStack(spacing: 0) {
                        ForEach(Array((c == 0 ? list[..<half] : list[half...]).enumerated()), id: \.offset) { i, t in
                            HStack(spacing: u * 1.8) { Text(String(format: "%02d", c * half + i + 1)).font(Look.font(u * 2.2, .bold)).foregroundStyle(Self.green).monospacedDigit(); Text(t).font(Look.font(u * (two ? 1.9 : 2.3), .medium)).lineLimit(2).minimumScaleFactor(0.6); Spacer(minLength: 0) }
                                .frame(maxHeight: u * 8).overlay(alignment: .bottom) { Rectangle().fill(Self.rule).frame(height: u * 0.12) }
                        }
                    }
                }
            }
            .foregroundStyle(Self.ink).padding(.horizontal, u * 5).padding(.vertical, u * 4).frame(maxWidth: .infinity, maxHeight: .infinity).background(.white)
        }
    }
    private func rows(_ u: CGFloat) -> some View {
        // 글이 많으면 줄마다 따로 줄지 않게 처음부터 모두 작게 놓는다
        let p = Array(parts.prefix(7)), all = p.reduce(0) { $0 + $1.head.count + $1.text.count }, full = p.count > 5 || all > 260, size = u * (all > 420 ? 1.55 : full ? 1.9 : 2.5)
        return VStack(alignment: .leading, spacing: u * (full ? 1.5 : 2.6)) {
            ForEach(p.indices, id: \.self) { i in
                HStack(alignment: .firstTextBaseline, spacing: u * 1.6) {
                    Circle().fill(Self.green).frame(width: u * 0.9, height: u * 0.9).offset(y: -u * 0.45)
                    (p[i].head.isEmpty ? Text(p[i].text) : Text("\(Text(p[i].head).font(Look.font(size, .bold)))  \(p[i].text)")).font(Look.font(size)).lineSpacing(u * 0.6)
                }
            }
        }
    }
    private func cards(_ u: CGFloat) -> some View {
        let p = parts, wide = p.count == 4 ? 2 : p.count
        return Grid(horizontalSpacing: u * 2, verticalSpacing: u * 2) {
            ForEach(0..<(p.count + wide - 1) / wide, id: \.self) { r in
                GridRow {
                    ForEach(r * wide..<min(p.count, (r + 1) * wide), id: \.self) { i in
                        VStack(alignment: .leading, spacing: u * 1.2) {
                            if wide > 2 || p.count == 2 { Text("\(i + 1)").font(Look.font(u * 1.8, .bold)).foregroundStyle(.white).frame(width: u * 3.6, height: u * 3.6).background(Self.green, in: .circle).padding(.bottom, u * 0.6) }
                            Text(p[i].head).font(Look.font(u * 2.6, .bold)).lineLimit(2)
                            Text(p[i].text).font(Look.font(u * 2.1)).foregroundStyle(Self.soft).lineSpacing(u * 0.6)
                        }
                        .padding(u * 2.4).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).background(Self.pale, in: .rect(cornerRadius: u * 1.4))
                    }
                }
            }
        }
    }
    private func versus(_ u: CGFloat) -> some View {
        let p = parts
        return HStack(spacing: u * 2) {
            ForEach(p.indices, id: \.self) { i in
                VStack(alignment: .leading, spacing: 0) {
                    Text(p[i].head).font(Look.font(u * 2.3, .bold)).lineLimit(1).foregroundStyle(.white).padding(.horizontal, u * 2.2).frame(maxWidth: .infinity, alignment: .leading).frame(height: u * 5.6).background(i == 0 ? Self.deep : i == 1 ? Self.green : Self.soft)
                    VStack(alignment: .leading, spacing: u * 1.5) {
                        ForEach(Array(p[i].text.components(separatedBy: " / ").prefix(6).enumerated()), id: \.offset) { _, t in
                            HStack(alignment: .firstTextBaseline, spacing: u * 1.1) { Circle().fill(Self.green).frame(width: u * 0.7, height: u * 0.7).offset(y: -u * 0.35); Text(t).font(Look.font(u * 2.15)).lineSpacing(u * 0.5) }
                        }
                    }
                    .padding(u * 2.2).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).background(Self.pale)
                }
                .clipShape(.rect(cornerRadius: u * 1.4))
            }
        }
    }
    private func steps(_ u: CGFloat) -> some View {
        let p = parts
        return HStack(alignment: .top, spacing: 0) {
            ForEach(p.indices, id: \.self) { i in
                VStack(alignment: .leading, spacing: u * 1.3) {
                    HStack(spacing: 0) {
                        Text("\(i + 1)").font(Look.font(u * 2.2, .bold)).foregroundStyle(.white).frame(width: u * 5, height: u * 5).background(Self.green, in: .circle)
                        Rectangle().fill(i == p.count - 1 ? .clear : Self.green.opacity(0.35)).frame(height: u * 0.35)
                    }
                    Text(p[i].head).font(Look.font(u * 2.5, .bold)).lineLimit(2).padding(.top, u * 0.8).padding(.trailing, u * 2)
                    Text(p[i].text).font(Look.font(u * 2.05)).foregroundStyle(Self.soft).lineSpacing(u * 0.6).padding(.trailing, u * 2)
                }
                .frame(maxWidth: .infinity, alignment: .topLeading)
            }
        }
        .padding(.top, u * 4)
    }
    private func figures(_ u: CGFloat) -> some View {
        let p = parts
        return HStack(alignment: .top, spacing: u * 3) {
            ForEach(p.indices, id: \.self) { i in
                VStack(alignment: .leading, spacing: u * 1.6) {
                    Text(p[i].head).font(Look.font(u * (p.count > 3 ? 4.6 : 6), .bold)).foregroundStyle(Self.green).lineLimit(1).minimumScaleFactor(0.4)
                    Rectangle().fill(Self.rule).frame(height: u * 0.2)
                    Text(p[i].text).font(Look.font(u * 2.3)).foregroundStyle(Self.soft).lineSpacing(u * 0.6)
                }
                .frame(maxWidth: .infinity, alignment: .topLeading)
            }
        }
        .padding(.top, u * 5)
    }
    private func word(_ u: CGFloat) -> some View {
        ZStack {
            Self.pale
            VStack(spacing: u * 3) {
                if let b = slide.bullets.first(where: { !$0.isEmpty }) { Text(slide.title).font(Look.font(u * 2.1, .semibold)).foregroundStyle(Self.green).lineLimit(1); Text(b).font(Look.font(u * 4, .bold)).lineSpacing(u * 1.2) } else { Text(slide.title).font(Look.font(u * 4, .bold)).lineSpacing(u * 1.2) }
                Rectangle().fill(Self.green).frame(width: u * 7, height: u * 0.55)
            }
            .multilineTextAlignment(.center).minimumScaleFactor(0.5).foregroundStyle(Self.ink).padding(.horizontal, u * 12).padding(.vertical, u * 5)
        }
    }
    private func last(_ u: CGFloat) -> some View {
        let p = Array(parts.prefix(6))
        return ZStack(alignment: .topLeading) {
            ground(u)
            VStack(alignment: .leading, spacing: u * 3.4) {
                Text(slide.title).font(Look.font(u * 4.2, .bold)).lineLimit(2)
                VStack(alignment: .leading, spacing: u * (p.count > 4 ? 1.7 : 2.6)) {
                    ForEach(p.indices, id: \.self) { i in
                        HStack(alignment: .firstTextBaseline, spacing: u * 1.6) {
                            Image(systemName: "checkmark.circle.fill").font(.system(size: u * 2.4))
                            (p[i].head.isEmpty ? Text(p[i].text) : Text("\(Text(p[i].head).font(Look.font(u * 2.5, .bold)))  \(p[i].text)")).font(Look.font(u * 2.5)).lineSpacing(u * 0.6)
                        }
                    }
                }
            }
            .minimumScaleFactor(0.55).foregroundStyle(.white).padding(.leading, u * 8).padding(.trailing, u * 16).padding(.vertical, u * 7)
        }
    }
}
