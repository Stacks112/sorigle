import PDFKit
import Vision

/// 글자가 그림으로만 든 PDF(스캔)를 iOS 의 문서 읽기로 기기 안에서 읽는다. 그림은 밖으로 나가지 않는다.
enum Scan {
    /// 글자가 없어 그림으로 읽어야 할 쪽. 쪽 번호 따위만 든 문서도 스캔으로 본다.
    static func blank(_ doc: PDFDocument) -> [Int] {
        let n = (0..<doc.pageCount).map { doc.page(at: $0)?.string?.count { $0.isLetter || $0.isNumber } ?? 0 }
        let poor = n.reduce(0, +) < n.count * 20
        return n.indices.filter { n[$0] == 0 || poor && n[$0] < 20 }
    }

    private typealias Line = (text: String, box: CGRect)
    private enum Block { case text([Line]), table([[String]], cells: [[Line]]) }

    /// 고른 쪽들을 읽어 쪽마다 글을 돌려준다. 문단은 한 줄로 잇고, 표의 칸은 탭으로 나눈다.
    @concurrent static func read(_ data: Data, _ pages: [Int], _ step: @escaping @MainActor (Double) -> Void = { _ in }) async throws -> [Int: String] {
        guard let doc = PDFDocument(data: data) else { return [:] }
        let (got, words, tight) = try await all(doc, pages, step)
        var out: [Int: String] = [:]
        for (page, block) in got {
            let t = switch block {
            case .text(let l): l.dropFirst().reduce(l.first?.text ?? "") { Paper.join($0, $1.text, tight, words) }
            case .table(let rows, _): Reader.even(rows).filter { !$0.isEmpty }.joined(separator: "\n")
            }
            if !t.isEmpty { out[page, default: ""] += (out[page] == nil ? "" : "\n") + t }
        }
        return out
    }

    /// 고른 쪽들의 문단과 표의 칸을 자리까지 돌려준다.
    static func blocks(_ doc: PDFDocument, _ pages: [Int], _ step: @escaping @MainActor (Double) -> Void) async throws -> [Paper.Block] {
        let (got, words, tight) = try await all(doc, pages, step)
        var out: [Paper.Block] = []
        for (n, block) in got {
            guard let p = doc.page(at: n) else { continue }
            let (move, size) = Paper.upright(p), back = CGAffineTransform(scaleX: size.width, y: size.height).concatenating(move.inverted())
            let groups = switch block { case .text(let l): [l]; case .table(_, let cells): cells }
            for g in groups where !g.isEmpty {
                let t = g.dropFirst().reduce(g[0].text) { Paper.join($0, $1.text, tight, words) }
                out.append(.init(text: t, parts: [.init(page: n, text: t, lines: g.map { $0.box.applying(back) }, bold: false, count: t.count)]))
            }
        }
        return out
    }

    private static func all(_ doc: PDFDocument, _ pages: [Int], _ step: @escaping @MainActor (Double) -> Void) async throws -> ([(page: Int, block: Block)], Set<String>, Bool) {
        var got: [(page: Int, block: Block)] = []
        for (i, n) in pages.enumerated() {
            try Task.checkCancellation()
            if let image = autoreleasepool(invoking: { picture(doc, n) }) { got += try await look(image).map { (n, $0) } }
            await step(Double(i + 1) / Double(pages.count))
        }
        let said: [[Line]] = got.compactMap { if case .text(let l) = $0.block { return l }; return nil }
        return (got, Paper.words(said.flatMap { $0.map(\.text) }), folded(said))
    }

    /// 긴 쪽이 2,200점인 그림. 아무것도 없는 쪽이면 없음
    private static func picture(_ doc: PDFDocument, _ n: Int) -> CGImage? {
        guard let p = doc.page(at: n) else { return nil }
        let b = p.bounds(for: .cropBox).size, size = p.rotation % 180 == 0 ? b : CGSize(width: b.height, height: b.width)
        guard size.width > 1, size.height > 1 else { return nil }
        func draw(_ long: CGFloat, _ space: CGColorSpace, _ info: UInt32) -> CGContext? {
            let k = long / max(size.width, size.height)
            guard let c = CGContext(data: nil, width: max(1, Int(size.width * k)), height: max(1, Int(size.height * k)), bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: info) else { return nil }
            c.setFillColor(gray: 1, alpha: 1); c.fill(CGRect(x: 0, y: 0, width: c.width, height: c.height))
            c.scaleBy(x: k, y: k); p.draw(with: .cropBox, to: c)
            return c
        }
        if let c = draw(160, CGColorSpaceCreateDeviceGray(), CGImageAlphaInfo.none.rawValue), let d = c.data {
            var low: UInt8 = 255, high: UInt8 = 0
            for y in 0..<c.height { let row = d.advanced(by: y * c.bytesPerRow).assumingMemoryBound(to: UInt8.self); for x in 0..<c.width { low = min(low, row[x]); high = max(high, row[x]) } }
            if high - low < 24 { return nil }
        }
        return draw(2200, CGColorSpaceCreateDeviceRGB(), CGImageAlphaInfo.noneSkipLast.rawValue)?.makeImage()
    }

    private static func look(_ image: CGImage) async throws -> [Block] {
        var ask = RecognizeDocumentsRequest()
        ask.textRecognitionOptions.automaticallyDetectLanguage = true
        do {
            var out: [Block] = []
            for d in try await ask.perform(on: image) {
                // 표의 칸도 문단으로 한 번 더 나온다. 표 안의 것은 빼고 그 자리에 표를 놓는다
                let tables = d.document.tables.map { (area: $0.boundingRegion.boundingBox.cgRect, rows: $0.rows.map { $0.map { $0.content.text.transcript.components(separatedBy: .whitespacesAndNewlines).joined(separator: " ") } }, cells: $0.rows.flatMap { $0.map { $0.content.paragraphs.flatMap { $0.lines.map { ($0.transcript, $0.boundingBox.cgRect) } } } }) }
                var put = Set<Int>()
                for p in d.document.paragraphs {
                    let box = p.boundingRegion.boundingBox.cgRect
                    if let i = tables.firstIndex(where: { $0.area.contains(CGPoint(x: box.midX, y: box.midY)) }) { if put.insert(i).inserted { out.append(.table(tables[i].rows, cells: tables[i].cells)) }; continue }
                    out.append(.text(p.lines.map { ($0.transcript, $0.boundingBox.cgRect) }))
                }
            }
            return out
        } catch {
            try Task.checkCancellation()   // 멈추면 Vision 은 제 오류를 던진다
            // 새 문서 읽기가 돌지 못하는 기기에서는 줄마다 읽는다
            var ask = RecognizeTextRequest(); ask.automaticallyDetectsLanguage = true
            return try await ask.perform(on: image).map { .text([($0.transcript, $0.boundingBox.cgRect)]) }
        }
    }

    /// 한글을 글자에서 줄바꿈한 문서인지: 문단 안의 줄이 거의 모두 오른쪽 끝까지 차 있다.
    private static func folded(_ list: [[Line]]) -> Bool {
        var all = 0, loose = 0
        for l in list where l.count > 1 {
            let edge = l.map(\.box.maxX).max()!
            for (a, b) in zip(l, l.dropFirst()) where Paper.hangul(a.text.last) && Paper.hangul(b.text.first) {
                all += 1; if edge - a.box.maxX > b.box.width / CGFloat(max(1, b.text.count)) * 1.2 { loose += 1 }
            }
        }
        return all > 0 && loose * 5 <= all
    }
}
