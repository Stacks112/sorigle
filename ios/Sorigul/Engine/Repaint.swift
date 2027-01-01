import PDFKit
import CoreText

/// PDF 를 쪽 모양 그대로 옮긴다. 원본 쪽을 그대로 깔고, 문단마다 바탕색으로 덮은 자리에 옮긴 글을 맞춰 그린다.
struct Repaint: @unchecked Sendable {
    private let doc: PDFDocument
    private let blocks: [Paper.Block]
    private let scans: Set<Int>   // 그림으로만 든 쪽
    /// 옮길 글. 같은 글은 한 번만 나온다.
    let rows: [String]

    /// 긴 문서는 읽는 데 몇 초가 걸리므로 화면을 막지 않는 자리에서 읽는다
    @concurrent static func open(_ data: Data, step: @escaping @MainActor (Double) -> Void = { _ in }) async throws -> Repaint? {
        guard let doc = PDFDocument(data: data) else { return nil }
        let scans = Scan.blank(doc)
        return Repaint(doc, scans.isEmpty ? [] : try await Scan.blocks(doc, scans, step), Set(scans))
    }

    init?(_ doc: PDFDocument, _ read: [Paper.Block] = [], _ scans: Set<Int> = []) {
        self.doc = doc; self.scans = scans
        let both = Paper.blocks(doc).filter { b in !b.parts.contains { scans.contains($0.page) } } + read
        blocks = both.enumerated().sorted { ($0.element.parts[0].page, $0.offset) < ($1.element.parts[0].page, $1.offset) }.map(\.element).filter { $0.text.contains(where: \.isLetter) }
        var seen = Set<String>()
        rows = blocks.map(\.text).filter { seen.insert($0).inserted }
        if rows.isEmpty { return nil }
    }
    /// 쪽 차례대로 이은 옮긴 글
    func text(_ got: [String: String]) -> String { blocks.map { got[$0.text] ?? $0.text }.joined(separator: "\n") }

    @concurrent func write(_ got: [String: String], to url: URL, step: @escaping @MainActor (Double) -> Void) async throws {
        guard let c = CGContext(url as CFURL, mediaBox: nil, nil) else { throw Trouble("파일을 만들지 못했어요") }
        // 두 쪽에 걸친 문단은 옮긴 글도 앞뒤 쪽에 나누어 놓는다
        var parts = [[(Paper.Part, String)]](repeating: [], count: doc.pageCount)
        for b in blocks { for (p, t) in Swift.zip(b.parts, Self.share(got[b.text] ?? b.text, b.parts.map(\.count))) { parts[p.page].append((p, t)) } }
        for n in 0..<doc.pageCount {
            try Task.checkCancellation()
            autoreleasepool { if let p = doc.page(at: n) { draw(p, parts[n], c, scan: scans.contains(n)) } }
            await step(Double(n + 1) / Double(doc.pageCount))
        }
        c.closePDF()
    }

    private func draw(_ p: PDFPage, _ list: [(Paper.Part, String)], _ c: CGContext, scan: Bool) {
        let (move, size) = Paper.upright(p)   // 돌려 놓은 쪽은 보이는 모양을 기준으로 삼는다
        var box = CGRect(origin: .zero, size: size)
        c.beginPDFPage([kCGPDFContextMediaBox: Data(bytes: &box, count: MemoryLayout<CGRect>.size)] as CFDictionary)
        c.saveGState(); p.draw(with: .cropBox, to: c); c.restoreGState()
        let ink = Ink(p, box.size, rough: scan), spots = list.map { $0.0.lines.map { let r = $0.applying(move), on = r.intersection(box); return on.isEmpty ? r : on } }, whole = spots.map { $0.dropFirst().reduce($0[0]) { $0.union($1) } }
        let left = whole.map(\.minX).min() ?? 0, right = max(whole.map(\.maxX).max() ?? 0, box.maxX - left)   // 오른쪽 여백은 왼쪽과 같다고 본다
        // 글꼴의 이름이 없는 PDF 가 많다. 획이 이 쪽의 보통 글보다 뚜렷이 두꺼우면 굵은 글씨로 본다
        let seen = spots.map(ink.colors), high = spots.map { s in s.map(\.height).sorted()[s.count / 2] }, thick = list.indices.map { seen[$0].stroke / high[$0] }
        // 스캔한 줄의 높이는 기울기와 글자에 따라 들쭉날쭉하다. 비슷한 크기는 하나로 맞춘다
        let common = zip(list, high).flatMap { Array(repeating: $1, count: min(400, $0.0.text.count)) }.sorted(), even = common.isEmpty ? 0 : common[common.count / 2], tall = high.map { scan && abs($0 / even - 1) < 0.35 ? even : $0 }
        let usual = list.indices.flatMap { i in Array(repeating: thick[i], count: min(400, list[i].0.text.count)) }.sorted(), plain = usual.isEmpty ? 0 : usual[usual.count / 3]
        var jobs: [() -> Void] = []
        for (i, (part, text)) in list.enumerated() {
            // 세로로 돌려 쓴 글과 바뀌지 않은 글은 원본 그대로 둔다
            guard text != part.text, whole[i].height < whole[i].width * 1.5 || part.text.count < 4 else { continue }
            let tall = tall[i], me = whole[i], colors = seen[i]
            for (s, back) in Swift.zip(spots[i], colors.backs) { c.setFillColor(back); c.fill(s.insetBy(dx: scan ? -tall * 0.2 : -1, dy: -tall * (scan ? 0.15 : 0.06))) }
            // 다른 글이나 선, 그림에 닿기 전까지 넓혀 쓴다. 양옆이 비슷하게 비었으면 가운데, 오른쪽에 붙어 있으면 오른쪽에 맞춘다
            let west = ink.room(me, .minXEdge, left, colors.backs[0]), east = ink.room(me, .maxXEdge, max(right, me.maxX), colors.backs[0])
            let middle = spots[i].allSatisfy { abs($0.midX - me.midX) < tall * 0.6 } && west > tall * 0.7 && abs(west - east) < max(tall * 0.8, west * 0.08)
            let way: CTTextAlignment = middle ? .center : spots[i].count == 1 && east < tall * 0.5 && west > tall * 3 ? .right : .natural
            let pad = tall * 0.25, reach = min(west, east) - pad
            var area = middle ? me.insetBy(dx: -max(0, reach), dy: 0) : way == .right ? CGRect(x: me.minX - west + pad, y: me.minY, width: me.width + west - pad, height: me.height) : CGRect(x: me.minX, y: me.minY, width: me.width + max(0, east - pad), height: me.height)
            if spots[i].count > 2, way == .natural { area.size.width = me.width }
            let down = ink.room(area, .minYEdge, max(0, me.minY - tall * 1.4), colors.backs[0])
            area = CGRect(x: area.minX, y: area.minY - max(0, down - tall * 0.15), width: area.width, height: area.height + max(0, down - tall * 0.15))
            let step = spots[i].count > 1 ? (spots[i][0].midY - spots[i].last!.midY) / CGFloat(spots[i].count - 1) : 0
            jobs.append { Self.set(text, in: area, top: me.maxY, size: tall * 0.9, step: step, bold: part.bold || !scan && thick[i] > plain * 1.3, color: colors.fore, way, c) }
        }
        jobs.forEach { $0() }   // 덮기를 다 한 뒤에 쓴다
        c.endPDFPage()
    }

    /// 자리에 들어갈 때까지 글자를 줄여 그린다. 첫 줄의 높이는 원본에 맞춘다.
    private static func set(_ text: String, in area: CGRect, top: CGFloat, size: CGFloat, step: CGFloat, bold: Bool, color: CGColor, _ side: CTTextAlignment, _ c: CGContext) {
        var s = size, way = side
        while true {
            let font = CTFontCreateUIFontForLanguage(bold ? .emphasizedSystem : .system, s, nil)!
            var gap = max(0, min(step, s * 1.7) - s * 1.25) * s / size
            let style = withUnsafeBytes(of: &gap) { g in withUnsafeBytes(of: &way) { w in
                CTParagraphStyleCreate([CTParagraphStyleSetting(spec: .lineSpacingAdjustment, valueSize: MemoryLayout<CGFloat>.size, value: g.baseAddress!), CTParagraphStyleSetting(spec: .alignment, valueSize: MemoryLayout<CTTextAlignment>.size, value: w.baseAddress!)], 2)
            } }
            let all = NSAttributedString(string: text, attributes: [.init(kCTFontAttributeName as String): font, .init(kCTForegroundColorAttributeName as String): color, .init(kCTParagraphStyleAttributeName as String): style])
            let setter = CTFramesetterCreateWithAttributedString(all), need = CTFramesetterSuggestFrameSizeWithConstraints(setter, .init(), nil, CGSize(width: area.width, height: .greatestFiniteMagnitude), nil)
            if need.height <= area.height + s * 0.1 || s <= max(4, size * 0.45) {
                let high = max(need.height, area.height) + s
                CTFrameDraw(CTFramesetterCreateFrame(setter, .init(), CGPath(rect: CGRect(x: area.minX, y: top + s * 0.1 - high, width: area.width + 1, height: high), transform: nil), nil), c)
                return
            }
            s *= min(0.96, max(0.7, sqrt(area.height / need.height) * 1.2))
        }
    }

    /// 글을 몫대로 나눈다. 낱말 사이에서만 자른다.
    static func share(_ t: String, _ sizes: [Int]) -> [String] {
        guard sizes.count > 1 else { return [t] }
        var left = Substring(t), out: [String] = [], rest = sizes.reduce(0, +)
        for n in sizes.dropLast() {
            var at = left.index(left.startIndex, offsetBy: left.count * n / max(1, rest))
            if left.contains(" ") { while at < left.endIndex, left[at] != " " { at = left.index(after: at) } }
            out.append(String(left[..<at])); left = left[at...].drop { $0 == " " }; rest -= n
        }
        return out + [String(left)]
    }

    /// 쪽을 작게 그려 놓고 글자와 바탕의 색을 알아낸다.
    private struct Ink {
        private var dots: [UInt8], wide: Int, high: Int, size: CGSize, noise: Int   // noise: 이만큼까지는 바탕의 얼룩으로 본다
        private static let scale: CGFloat = 2
        init(_ p: PDFPage, _ s: CGSize, rough: Bool) {
            noise = rough ? 120 : 20
            let k = min(Self.scale, 3000 / max(s.width, s.height, 1)); size = s
            wide = max(1, Int(s.width * k)); high = max(1, Int(s.height * k)); dots = .init(repeating: 255, count: wide * high * 4)
            let (w, h) = (wide, high)
            dots.withUnsafeMutableBytes { b in
                guard let c = CGContext(data: b.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return }
                c.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: w, height: h)); c.scaleBy(x: k, y: k); p.draw(with: .cropBox, to: c)
            }
        }
        private func see(_ r: CGRect, _ each: (Int) -> Void) {
            let k = CGFloat(wide) / size.width, x0 = max(0, Int(r.minX * k)), x1 = min(wide - 1, Int(r.maxX * k)), y0 = max(0, high - 1 - Int(r.maxY * k)), y1 = min(high - 1, high - 1 - Int(r.minY * k))
            guard x0 <= x1, y0 <= y1 else { return }
            for y in y0...y1 { for x in x0...x1 { each((y * wide + x) * 4) } }
        }
        /// 그 자리에서 한쪽으로 바탕색만 이어지는 길이. until 은 거기서 멈출 자리
        func room(_ r: CGRect, _ edge: CGRectEdge, _ until: CGFloat, _ back: CGColor) -> CGFloat {
            let b = (back.components ?? [1, 1, 1]).map { Int($0 * 255) }, step = size.width / CGFloat(wide), most = edge == .minXEdge ? r.minX - until : edge == .maxXEdge ? until - r.maxX : r.minY - until
            var d = step * 2
            while d < most {
                let line = switch edge { case .minXEdge: CGRect(x: r.minX - d, y: r.minY, width: 0, height: r.height); case .maxXEdge: CGRect(x: r.maxX + d, y: r.minY, width: 0, height: r.height); default: CGRect(x: r.minX, y: r.minY - d, width: r.width, height: 0) }
                var hit = false
                see(line) { i in if abs(Int(dots[i]) - b[0]) + abs(Int(dots[i + 1]) - b[1]) + abs(Int(dots[i + 2]) - b[2]) > noise { hit = true } }
                if hit { return max(0, d - step) }
                d += step
            }
            return max(0, most)
        }
        /// 줄마다 바탕은 가장 많은 색, 글자는 바탕에서 가장 먼 색들의 평균. stroke 는 획의 두께
        func colors(_ lines: [CGRect]) -> (backs: [CGColor], fore: CGColor, stroke: CGFloat) {
            var backs: [CGColor] = [], cover = 0.0, rises = 0.0, best = (0, [Int]())
            for l in lines {
                var tally = [Int32](repeating: 0, count: 32768), top = 0, b = 0
                see(l.insetBy(dx: -2, dy: -1)) { i in
                    let k = Int(dots[i] >> 3) << 10 | Int(dots[i + 1] >> 3) << 5 | Int(dots[i + 2] >> 3)
                    tally[k] += 1; if tally[k] > top { top = Int(tally[k]); b = i }
                }
                backs.append(color([b]))
                let (r, g, u) = (Int(dots[b]), Int(dots[b + 1]), Int(dots[b + 2]))
                var far: [(d: Int, at: Int)] = [], most = 0, count = [Int](repeating: 0, count: 766)
                see(l) { i in let d = abs(Int(dots[i]) - r) + abs(Int(dots[i + 1]) - g) + abs(Int(dots[i + 2]) - u); far.append((d, i)); most = max(most, d); count[d] += 1 }
                guard most > 30 else { continue }
                var last = (d: 0, at: -8), sum = 0
                for f in far { sum += f.d; if f.at == last.at + 4, f.d * 2 >= most, last.d * 2 < most { rises += 1 }; last = f }
                cover += Double(sum) / Double(most)
                // 가장 먼 2% 의 색
                var line = most, left = max(1, far.count / 50); while line > 0, left > 0 { left -= count[line]; line -= 1 }
                if most > best.0 { best = (most, far.filter { $0.d > line }.map(\.at)) }
            }
            return (backs, best.1.isEmpty ? CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 1) : color(best.1), cover / max(1, rises))
        }
        private func color(_ at: [Int]) -> CGColor {
            let n = CGFloat(max(1, at.count)) * 255, sum = { (k: Int) in CGFloat(at.reduce(0) { $0 + Int(dots[$1 + k]) }) / n }
            return CGColor(srgbRed: sum(0), green: sum(1), blue: sum(2), alpha: 1)
        }
    }
}
