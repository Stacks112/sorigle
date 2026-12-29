import SwiftUI

/// 소리글이 직접 그린 얇은 선 그림. 여기에 없는 이름은 애플의 그림(SF Symbols)을 쓴다.
/// 크기는 글자처럼 .face(18) 로 정하고, 색도 글자색을 따른다.
struct Pic: View {
    let name: String
    init(_ name: String) { self.name = name }
    @Environment(\.font) private var font
    @Environment(\.fontResolutionContext) private var context
    var body: some View {
        if let g = Glyph.all[name] {
            let side = (font ?? .body).resolve(in: context).pointSize * 4 / 3
            ZStack {
                ForEach(g.lines.indices, id: \.self) { i in Drawn(path: g.lines[i].path).stroke(style: .init(lineWidth: g.lines[i].width * side / 24, lineCap: .round, lineJoin: .round)) }
                if let f = g.solid { Drawn(path: f).fill() }
            }
            .frame(width: side, height: side)
        } else { let f = (font ?? .body).resolve(in: context); Image(systemName: name).font(.system(size: f.pointSize, weight: f.weight)) }
    }
    private struct Drawn: Shape {
        let path: Path
        func path(in r: CGRect) -> Path { path.applying(.init(scaleX: r.width / 24, y: r.height / 24)) }
    }
}

struct Glyph {
    var lines: [(path: Path, width: CGFloat)] = []
    var solid: Path?

    /// 24x24 칸에 그리는 짧은 글. M 옮기기, L 선, H·V 가로·세로 선, C·Q 굽은 선, Z 닫기,
    /// O 동그라미(가운데 x y, 반지름), R 둥근 네모(x y 너비 높이 모서리), D 채운 점, W 이 뒤의 선 굵기, F 닫고 속을 채우기
    init(_ text: String) {
        var it = text.split(separator: " ").makeIterator(), path = Path(), width: CGFloat = 1.4, fill = Path()
        func n() -> CGFloat { it.next().flatMap { Double($0) }.map { CGFloat($0) } ?? 0 }
        func p() -> CGPoint { let x = n(), y = n(); return .init(x: x, y: y) }
        while let c = it.next() {
            let at = path.currentPoint ?? .zero
            switch c {
            case "M": path.move(to: p())
            case "L": path.addLine(to: p())
            case "H": path.addLine(to: .init(x: n(), y: at.y))
            case "V": path.addLine(to: .init(x: at.x, y: n()))
            case "C": let a = p(), b = p(), e = p(); path.addCurve(to: e, control1: a, control2: b)
            case "Q": let a = p(), e = p(); path.addQuadCurve(to: e, control: a)
            case "Z": path.closeSubpath()
            case "O": let m = p(), r = n(); path.addEllipse(in: .init(x: m.x - r, y: m.y - r, width: r * 2, height: r * 2))
            case "R": let o = p(), s = p(), r = n(); path.addRoundedRect(in: .init(x: o.x, y: o.y, width: s.x, height: s.y), cornerSize: .init(width: r, height: r))
            case "D": let m = p(), r = n(); fill.addEllipse(in: .init(x: m.x - r, y: m.y - r, width: r * 2, height: r * 2))
            case "F": path.closeSubpath(); fill.addPath(path); lines.append((path, width)); path = Path()
            case "W": if !path.isEmpty { lines.append((path, width)) }; path = Path(); width = n()
            default: break
            }
        }
        if !path.isEmpty { lines.append((path, width)) }
        if !fill.isEmpty { solid = fill }
    }

    static let all: [String: Glyph] = {
        let bookmark = "M 5.8 5.6 Q 5.8 3.5 7.9 3.5 H 16.1 Q 18.2 3.5 18.2 5.6 V 20.4 L 12 16.9 L 5.8 20.4 Z "
        let calendar = "R 3.8 4.6 16.4 16 3 M 3.8 8.8 H 20.2 M 7.6 3.1 V 4.6 M 16.4 3.1 V 4.6 "
        let copy = "R 4 7.6 11.4 12.8 2.6 M 8.6 3.8 H 16.9 Q 19.8 3.8 19.8 6.7 V 16.4 "
        var d: [String: String] = [
            "trash": "M 4 6.6 H 20 M 9 6.6 V 5 Q 9 3.4 10.6 3.4 H 13.4 Q 15 3.4 15 5 V 6.6 M 6 6.6 V 18.4 Q 6 20.6 8.2 20.6 H 15.8 Q 18 20.6 18 18.4 V 6.6 M 10 10.8 V 16.4 M 14 10.8 V 16.4",
            "refresh": "M 3.6 11.4 C 4 7 7.6 3.8 12 3.8 C 15.4 3.8 18.4 5.8 19.8 8.7 M 3.4 6.4 V 11.4 H 8.2 M 20.4 12.6 C 20 17 16.4 20.2 12 20.2 C 8.6 20.2 5.6 18.2 4.2 15.3 M 20.6 17.6 V 12.6 H 15.8",
            "xmark": "M 4.8 4.8 L 19.2 19.2 M 19.2 4.8 L 4.8 19.2",
            "naming": "M 9.5 7 H 5.5 Q 3 7 3 9.5 V 14.5 Q 3 17 5.5 17 H 9.5 M 15.5 7 H 18.5 Q 21 7 21 9.5 V 14.5 Q 21 17 18.5 17 H 15.5 M 12.5 5.6 V 18.4 M 10.4 4 Q 12.5 4 12.5 5.6 Q 12.5 4 14.6 4 M 10.4 20 Q 12.5 20 12.5 18.4 Q 12.5 20 14.6 20",
            "pencil": "M 4.6 19.4 L 5.5 15.4 L 15.3 5.2 Q 16.6 3.9 17.9 5.2 L 18.7 6 Q 20 7.3 18.7 8.6 L 8.6 18.5 Z M 13.6 20 H 20",
            "folder": "M 2.5 6.6 Q 2.5 4.3 4.8 4.3 H 8.4 L 10.9 7 H 19.2 Q 21.5 7 21.5 9.3 V 17.3 Q 21.5 19.6 19.2 19.6 H 4.8 Q 2.5 19.6 2.5 17.3 Z",
            "folder.solid": "M 2.5 6.6 Q 2.5 4.3 4.8 4.3 H 8.4 L 10.9 7 H 19.2 Q 21.5 7 21.5 9.3 V 17.3 Q 21.5 19.6 19.2 19.6 H 4.8 Q 2.5 19.6 2.5 17.3 F",
            "audio": "M 3.6 8 V 16 M 7.8 5.8 V 18.2 M 12 3.4 V 20.6 M 16.2 5.8 V 18.2 M 20.4 8 V 16",
            "compose": "M 12.4 3.9 H 7 Q 3.4 3.9 3.4 7.5 V 17 Q 3.4 20.6 7 20.6 H 16.5 Q 20.1 20.6 20.1 17 V 13.4 M 9.3 14.9 L 9.7 11.6 L 17.7 3.6 Q 18.9 2.5 20 3.6 L 20.4 4 Q 21.5 5.1 20.4 6.3 L 12.4 14.3 Z",
            "tick": "W 1.6 M 5.6 12.2 L 9.9 16.5 L 18.4 8",
            "down": "W 1.6 M 12 3.9 V 20 M 5 13 L 12 20 L 19 13",
            "up": "W 1.6 M 12 20.1 V 4 M 5 11 L 12 4 L 19 11",
            "doc.text": "R 3.9 2.6 16.2 18.8 2.8 M 8.4 8.4 H 15.6 M 8.4 12 H 15.6 M 8.4 15.6 H 12.4",
            "person.crop.circle": "O 12 12 8.7 O 12 9.9 2.9 M 6.4 18.5 Q 8 15.2 12 15.2 Q 16 15.2 17.6 18.5",
            "person": "O 12 8 4.1 M 4.6 20.2 C 4.6 16.6 7.8 14.6 12 14.6 C 16.2 14.6 19.4 16.6 19.4 20.2",
            "person.2": "O 9.2 8 3.5 M 2.2 18.4 C 3.6 15.6 6.2 14.2 9.2 14.2 C 12.2 14.2 14.8 15.6 16.2 18.4 M 15.2 4.8 C 18.2 5.4 18.2 10.6 15.2 11.2 M 17.6 14.4 C 19.6 15 21 16.4 21.8 18.4",
            "bell": "M 5.2 17.6 Q 3.9 17.6 4.5 16.4 C 5.6 14.4 5.8 12.6 5.8 10.2 C 5.8 6.5 8.5 3.8 12 3.8 C 15.5 3.8 18.2 6.5 18.2 10.2 C 18.2 12.6 18.4 14.4 19.5 16.4 Q 20.1 17.6 18.8 17.6 Z M 9.4 20.3 Q 12 21.7 14.6 20.3",
            "globe": "O 12 12 9 M 3.9 9 H 20.1 M 3.9 15 H 20.1 M 12 3 C 7.4 7.6 7.4 16.4 12 21 M 12 3 C 16.6 7.6 16.6 16.4 12 21",
            "magnifyingglass": "O 10.8 10.8 6.6 M 15.6 15.6 L 20.4 20.4",
            "back5": "M 4.7 4.2 V 8 H 8.5 M 4 12 C 4 16.4 7.6 20 12 20 C 16.4 20 20 16.4 20 12 C 20 7.6 16.4 4 12 4 C 9.2 4 6.7 5.5 5.3 7.7 W 1.3 M 14 9 H 11 L 10.6 11.7 C 11.6 11 14.2 11.1 14.2 13.2 C 14.2 15.4 11.3 15.7 10.2 14.4",
            "ahead5": "M 19.3 4.2 V 8 H 15.5 M 20 12 C 20 16.4 16.4 20 12 20 C 7.6 20 4 16.4 4 12 C 4 7.6 7.6 4 12 4 C 14.8 4 17.3 5.5 18.7 7.7 W 1.3 M 14 9 H 11 L 10.6 11.7 C 11.6 11 14.2 11.1 14.2 13.2 C 14.2 15.4 11.3 15.7 10.2 14.4",
            "play.big": "W 2.4 M 5.2 3.2 L 18.3 11.75 L 5.2 20.3 F",
            "chevron.left": "M 15.4 3.8 L 7.8 11.75 L 15.4 19.7",
            "chevron.down": "W 2 M 6 9.1 L 12 15 L 18 9.1",
            "chevron.right": "W 2 M 9.2 6.2 L 15.2 12 L 9.2 17.8",
            "more": "D 12 5.7 1.35 D 12 12 1.35 D 12 18.3 1.35",
            "slider.horizontal.3": "M 3.8 8 H 11.4 O 14 8 2.5 M 16.6 8 H 20.2 M 3.8 16 H 7.4 O 10 16 2.5 M 12.6 16 H 20.2",
            "square.grid.2x2": "R 3.7 3.7 6.8 6.8 1.7 R 13.5 3.7 6.8 6.8 1.7 R 3.7 13.5 6.8 6.8 1.7 O 16.9 16.9 3.4",
            "gift": "M 4.8 11.4 V 18.4 Q 4.8 20.6 7 20.6 H 17 Q 19.2 20.6 19.2 18.4 V 11.4 R 3.4 7.4 17.2 4 1.3 M 12 7.4 V 20.6 M 12 7.4 C 7.6 7.4 6.6 3.4 9.2 3.4 C 11.2 3.4 12 5.4 12 7.4 C 12 5.4 12.8 3.4 14.8 3.4 C 17.4 3.4 16.4 7.4 12 7.4",
            "lock": "R 4.8 10.4 14.4 10.2 2.6 M 8 10.4 V 8 C 8 5.4 9.6 3.6 12 3.6 C 14.4 3.6 16 5.4 16 8 V 10.4 M 12 14.2 V 16.8",
            "internaldrive": "M 4.4 6.6 C 4.4 4.8 7.8 3.6 12 3.6 C 16.2 3.6 19.6 4.8 19.6 6.6 C 19.6 8.4 16.2 9.6 12 9.6 C 7.8 9.6 4.4 8.4 4.4 6.6 V 17.4 C 4.4 19.2 7.8 20.4 12 20.4 C 16.2 20.4 19.6 19.2 19.6 17.4 V 6.6 M 4.4 12 C 4.4 13.8 7.8 15 12 15 C 16.2 15 19.6 13.8 19.6 12",
            "info.circle": "O 12 12 8.6 M 12 11.2 V 16 D 12 8.2 1",
            "mic": "R 8.6 3.4 6.8 11 3.4 M 5.4 11 C 5.4 15 8.2 17.4 12 17.4 C 15.8 17.4 18.6 15 18.6 11 M 12 17.4 V 20.6",
            "checkmark.circle": "O 12 12 9 M 8.2 12.3 L 10.9 15 L 15.9 9.5",
            "alarm": "O 12 12.9 7.9 M 12 8.8 V 13.2 H 15.6 M 3.2 6.6 L 6.6 3.7 M 20.8 6.6 L 17.4 3.7",
            "pin": "M 12 21.2 C 12 21.2 5 14.9 5 9.7 C 5 5.6 8.1 2.7 12 2.7 C 15.9 2.7 19 5.6 19 9.7 C 19 14.9 12 21.2 12 21.2 O 12 9.6 2.4",
            "character.book.closed": "R 4.8 3.4 14.4 17.2 2.6 M 8.2 3.4 V 20.6 W 1.3 M 11 15 L 13.6 8.4 L 16.2 15 M 12 12.8 H 15.2",
            "share": "O 6.2 12 2.7 O 17.4 6 2.7 O 17.4 18 2.7 M 8.6 10.7 L 15 7.3 M 8.6 13.3 L 15 16.7",
            "spark": "M 12 3 C 12.8 8.8 15.2 11.2 21 12 C 15.2 12.8 12.8 15.2 12 21 C 11.2 15.2 8.8 12.8 3 12 C 8.8 11.2 11.2 8.8 12 3 Z",
            "pdf": "M 7.4 3.4 H 14.4 L 19.4 8.2 V 18.4 Q 19.4 20.6 17.2 20.6 H 6.8 Q 4.6 20.6 4.6 18.4 V 5.6 Q 4.6 3.4 6.8 3.4 Z W 1.1 M 7.4 15.4 V 11.4 H 8.6 C 10.2 11.4 10.2 13.8 8.6 13.8 H 7.4 M 11 11.4 V 15.4 H 11.6 C 13.9 15.4 13.9 11.4 11.6 11.4 Z M 14.8 15.4 V 11.4 H 16.8 M 14.8 13.4 H 16.4",
            "quiz": "R 3.4 8 12.6 12.6 2.6 M 8 5.6 Q 8 3.4 10.2 3.4 H 18.4 Q 20.6 3.4 20.6 5.6 V 13.8 Q 20.6 16 18.4 16 M 6.8 14.4 L 9 16.6 L 12.8 12.4",
            "slides": "R 3.4 4 17.2 12.2 2.4 M 12 16.2 V 20.4 M 8.2 20.4 H 15.8 M 8 12.6 V 10.8 M 12 12.6 V 7.8 M 16 12.6 V 9.4",
            "trans": "M 3.6 4.8 H 8.8 C 8.8 8.2 7.2 10.6 3.8 12 M 12 3.4 V 12.6 M 12 7.8 H 14.2 M 12.2 20.6 L 16.4 11 L 20.6 20.6 M 13.8 17.2 H 19 M 4.4 15.4 V 17.4 Q 4.4 19.4 6.4 19.4 H 8.4",
            "tab.home": "M 3.15 18.4 V 9.9 Q 3.15 8.5 4.3 7.7 L 10.6 3.3 Q 12 2.3 13.4 3.3 L 19.7 7.7 Q 20.85 8.5 20.85 9.9 V 18.4 Q 20.85 21.2 18.05 21.2 H 5.95 Q 3.15 21.2 3.15 18.4 Z",
            "tab.home.gaps": "M 9.25 21.2 V 14.4 Q 9.25 12.9 10.75 12.9 H 13.25 Q 14.75 12.9 14.75 14.4 V 21.2",
            "tab.box": "M 3.6 8.4 L 5.4 4.9 Q 6.1 3.5 7.6 3.5 H 16.4 Q 17.9 3.5 18.6 4.9 L 20.4 8.4 V 17.6 Q 20.4 20.4 17.6 20.4 H 6.4 Q 3.6 20.4 3.6 17.6 Z",
            "tab.box.gaps": "M 3.6 7.7 H 20.4 M 9.7 11.5 H 14.3",
            "tab.talk": "M 12 3.1 C 17.5 3.1 21.9 6.6 21.9 11 C 21.9 15.4 17.5 18.9 12 18.9 C 11.2 18.9 10.5 18.8 9.8 18.7 L 5.2 20.9 L 4.8 16.5 C 3.1 15.1 2.1 13.1 2.1 11 C 2.1 6.6 6.5 3.1 12 3.1 Z",
            "half": "O 12 12 9.4 W 0.1 M 12 2.6 C 17.2 2.6 21.4 6.8 21.4 12 C 21.4 17.2 17.2 21.4 12 21.4 F",
            "shield.lock": "M 11 2.6 Q 12 2.1 13 2.6 L 19.2 5.6 Q 20.1 6.1 20.1 7.1 V 12.6 Q 20.1 15.6 17.6 17.6 L 12.8 21.4 Q 12 22 11.2 21.4 L 6.4 17.6 Q 3.9 15.6 3.9 12.6 V 7.1 Q 3.9 6.1 4.8 5.6 Z R 8.2 10.4 7.6 5.8 1 M 9.8 10.4 V 9.7 C 9.8 7 14.2 7 14.2 9.7 V 10.4",
            "bars": "M 2.6 16.4 Q 2.6 15.3 3.7 15.3 H 9 V 21.4 H 3.7 Q 2.6 21.4 2.6 20.3 Z M 9 21.4 V 10.7 Q 9 9.6 10.1 9.6 H 15.2 V 21.4 H 9 M 15.2 21.4 V 3.7 Q 15.2 2.6 16.3 2.6 H 20.3 Q 21.4 2.6 21.4 3.7 V 20.3 Q 21.4 21.4 20.3 21.4 H 15.2",
            "drive": "M 2.4 11.6 L 5.2 6 Q 5.9 4.7 7.3 4.7 H 16.7 Q 18.1 4.7 18.8 6 L 21.6 11.6 R 2 10.9 20 8.3 2.2 M 5.6 15.1 H 9.6",
            "grid.mix": "W 1 R 2.5 2.5 8.4 8.4 2 F R 13.1 2.5 8.4 8.4 2 F R 2.5 13.1 8.4 8.4 2 F W 2 O 17.3 17.3 3.8",
            "panel": "R 2.7 3.7 18.6 16.6 3 M 8 3.7 V 20.3",
            "pdf.solid": "M 3.4 4.9 Q 3.4 1.6 6.7 1.6 H 15.2 L 20.6 7 V 19.1 Q 20.6 22.4 17.3 22.4 H 6.7 Q 3.4 22.4 3.4 19.1 F",
            "board": "R 3.4 4.4 17.2 15.2 2.6 M 9 4.4 V 19.6",
            "megaphone": "M 3.6 10.2 Q 3.6 9.4 4.4 9.4 H 7.6 L 17.2 4.6 V 19 L 7.6 14.4 H 4.4 Q 3.6 14.4 3.6 13.6 Z M 8 14.6 L 9.2 20 H 11.8 L 10.8 16 M 20.4 10 V 13.8",
            "bubble": "M 6.2 4.2 H 17.8 Q 20.6 4.2 20.6 7 V 14 Q 20.6 16.8 17.8 16.8 H 13 L 8.6 20.4 V 16.8 H 6.2 Q 3.4 16.8 3.4 14 V 7 Q 3.4 4.2 6.2 4.2 Z",
            "questionmark.bubble": "M 6.2 4.2 H 17.8 Q 20.6 4.2 20.6 7 V 14 Q 20.6 16.8 17.8 16.8 H 13 L 8.6 20.4 V 16.8 H 6.2 Q 3.4 16.8 3.4 14 V 7 Q 3.4 4.2 6.2 4.2 Z M 9.7 8.8 C 9.7 6.2 14.3 6.2 14.3 8.9 C 14.3 10.5 12 10.5 12 12 D 12 14.2 0.9",
            "book": "M 12 6.6 C 10 5 6.6 4.4 3.6 4.8 V 18.6 C 6.6 18.2 10 18.8 12 20.4 C 14 18.8 17.4 18.2 20.4 18.6 V 4.8 C 17.4 4.4 14 5 12 6.6 V 20.4",
            "antenna.radiowaves.left.and.right": "D 12 12 1.6 M 8.6 15.4 C 6.7 13.5 6.7 10.5 8.6 8.6 M 15.4 8.6 C 17.3 10.5 17.3 13.5 15.4 15.4 M 5.8 18.2 C 2.4 14.8 2.4 9.2 5.8 5.8 M 18.2 5.8 C 21.6 9.2 21.6 14.8 18.2 18.2",
            "bell.slash": "M 6 16.8 V 10.4 C 6 6.8 8.7 4 12 4 C 15.3 4 18 6.8 18 10.4 V 16.8 M 4.4 16.8 H 19.6 M 10.2 20.2 H 13.8 M 4 4 L 20.4 20.4",
            "plus.circle": "O 12 12 8.6 M 12 8.4 V 15.6 M 8.4 12 H 15.6",
            "photo.badge.plus": "M 20.4 11.4 V 17.6 Q 20.4 20.2 17.8 20.2 H 6.2 Q 3.6 20.2 3.6 17.6 V 6.4 Q 3.6 3.8 6.2 3.8 H 12.4 M 3.8 16.6 L 8.6 11.8 L 15.8 19.8 M 13.4 17.2 L 16 14.6 L 20.2 18.4 M 17.8 3 V 8.6 M 15 5.8 H 20.6",
            "doc.clip": "M 18.4 9.8 V 6.2 Q 18.4 3.6 15.8 3.6 H 6.6 Q 4 3.6 4 6.2 V 17.8 Q 4 20.4 6.6 20.4 H 11.4 M 7.8 8 H 14.6 M 7.8 11.4 H 14.6 M 7.8 14.8 H 11 M 13.8 15.4 V 18 C 13.8 21.6 20.4 21.6 20.4 18 V 14.8 C 20.4 12.2 16.8 12.2 16.8 14.8 V 18",
            "doc.badge.plus": "R 4.6 3.4 14.8 17.2 2.6 M 12 8.6 V 15.4 M 8.6 12 H 15.4",
            "doc.badge.ellipsis": "R 4.6 3.4 14.8 17.2 2.6 M 8.4 8.6 H 15.6 D 8.8 14.6 0.9 D 12 14.6 0.9 D 15.2 14.6 0.9",
            "undo": "M 8.4 5.4 L 5.4 8 L 8.4 10.6 M 5.6 8 H 14 C 20 8 20 17.4 14 17.4 H 6.6",
            "redo": "M 15.6 5.4 L 18.6 8 L 15.6 10.6 M 18.4 8 H 10 C 4 8 4 17.4 10 17.4 H 17.4",
            "dots": "D 6.4 7.2 0.9 D 6.4 12 0.9 D 6.4 16.8 0.9 M 9.8 7.2 H 18.8 M 9.8 12 H 18.8 M 9.8 16.8 H 18.8",
            "numbers": "M 4.9 6.6 L 6.5 5.4 V 10 M 4.6 14.4 C 4.8 13 7.4 13 7.2 14.8 C 7.1 15.8 5.2 17 4.6 18 H 7.5 M 11 7.2 H 19.6 M 11 12 H 19.6 M 11 16.8 H 19.6",
            "outdent": "M 4.6 6.4 H 19.4 M 4.6 10.2 H 12.6 M 4.6 13.8 H 12.6 M 4.6 17.6 H 19.4 M 18.6 9.4 L 15.8 12 L 18.6 14.6",
            "indent": "M 4.6 6.4 H 19.4 M 11.4 10.2 H 19.4 M 11.4 13.8 H 19.4 M 4.6 17.6 H 19.4 M 5.4 9.4 L 8.2 12 L 5.4 14.6",
            "template": "R 3.6 3.6 16.8 16.8 2.8 M 3.6 8.8 H 20.4 M 9 8.8 V 20.4 M 12.6 12.8 H 17 M 12.6 16.2 H 17",
        ]
        d["bookmark"] = bookmark
        d["bookmark.plus"] = bookmark + "M 12 7.4 V 12.6 M 9.4 10 H 14.6"
        d["doc.on.doc"] = copy
        d["doc.on.clipboard"] = copy + "W 1.3 M 7.4 17 L 9.7 11 L 12 17 M 8.3 15 H 11.1"
        d["calendar"] = calendar
        d["calendar.badge.plus"] = calendar + "M 12 12.6 V 17.4 M 9.6 15 H 14.4"
        // 다섯 갈래 별과 톱니는 셈으로 그린다
        func ring(_ count: Int, _ y: Double, _ radius: (Int) -> Double) -> String {
            var out = ""
            for i in 0..<count {
                let a = Double(i) * 2 * Double.pi / Double(count), r = radius(i)
                out += (i == 0 ? "M " : "L ") + "\(12 + r * sin(a)) \(y - r * cos(a)) "
            }
            return out + "Z"
        }
        d["star"] = ring(10, 12.9) { $0 % 2 == 0 ? 10.2 : 4.7 }
        d["star.slash"] = ring(10, 12.9) { $0 % 2 == 0 ? 10.2 : 4.7 } + " M 4 4 L 20.4 20.4"
        d["gearshape"] = ring(72, 12) { 8.5 + 0.95 * cos(Double($0) * Double.pi / 6) } + " O 12 12 2.9"
        return d.mapValues { Glyph($0) }
    }()
}
