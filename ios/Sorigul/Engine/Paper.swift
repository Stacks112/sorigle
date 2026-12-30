import PDFKit

/// PDF 의 글을 문단으로 되살린다. PDF 에는 종이의 줄마다 따로 적혀 있어서, 그대로 번역하면 문장이 토막 난다.
enum Paper {
    private struct Row { let text: String, box: CGRect, page: Int }

    static func text(_ doc: PDFDocument) -> String { pages(doc).filter { !$0.isEmpty }.joined(separator: "\n") }

    /// 쪽마다 글. 다음 쪽으로 이어지는 문단은 시작한 쪽에 둔다.
    static func pages(_ doc: PDFDocument) -> [String] {
        let rows = rows(doc, tabs: true).map(\.0), words = words(rows.map(\.text))
        let edge = rows.indices.map { margin(rows, $0) }
        // 한글 문서에는 낱말에서 줄을 바꾸는 것과 글자에서 바꾸는 것이 있다. 이어지는 줄이 거의 모두 오른쪽 끝까지 차 있으면 글자에서 바꾸는 문서다
        let folds = rows.indices.dropFirst().filter { hangul(rows[$0 - 1].text.last) && hangul(rows[$0].text.first) && runs(rows[$0 - 1], rows[$0], edge[$0 - 1], false) }
        let loose = folds.count { !runs(rows[$0 - 1], rows[$0], edge[$0 - 1], true) }, tight = loose * 5 <= folds.count
        var out = Array(repeating: [String](), count: doc.pageCount), on = 0
        for (i, r) in rows.enumerated() {
            guard i > 0, let last = out[on].last, runs(rows[i - 1], r, edge[i - 1], tight) else { on = r.page; out[on].append(r.text); continue }
            out[on][out[on].count - 1] = join(last, r.text, tight, words)
        }
        return out.map { $0.joined(separator: "\n") }
    }

    /// 한 쪽에 놓인 문단 하나(또는 두 쪽에 걸친 문단의 한 토막). lines 는 줄마다의 자리
    struct Part { let page: Int; var text: String, lines: [CGRect], bold: Bool, count: Int }
    struct Block { var text: String, parts: [Part] }
    /// 쪽의 자리를 눈에 보이는 모양(돌려 놓은 것까지)의 자리로 옮기는 셈과 그 크기
    static func upright(_ p: PDFPage) -> (CGAffineTransform, CGSize) {
        let turn = p.transform(for: .cropBox), box = p.bounds(for: .cropBox).applying(turn)
        return (turn.concatenating(.init(translationX: -box.minX, y: -box.minY)), box.size)
    }
    /// 자리까지 아는 문단들. 표처럼 한 줄에서 멀리 떨어진 글은 칸으로 나눈다.
    static func blocks(_ doc: PDFDocument) -> [Block] {
        let all = rows(doc, tabs: false), rows = all.map(\.0), bold = all.map(\.1)
        let words = words(rows.map(\.text)), edge = rows.indices.map { margin(rows, $0) }
        let folds = rows.indices.dropFirst().filter { hangul(rows[$0 - 1].text.last) && hangul(rows[$0].text.first) && runs(rows[$0 - 1], rows[$0], edge[$0 - 1], false) }
        let tight = folds.count { !runs(rows[$0 - 1], rows[$0], edge[$0 - 1], true) } * 5 <= folds.count
        var out: [Block] = [], home: [Int] = [], last: [Int] = []   // home: 줄이 든 문단, last: 문단의 마지막 줄
        for (i, r) in rows.enumerated() {
            // 표의 칸은 바로 앞줄이 아니라 몇 줄 앞이 그 칸의 윗줄이다
            let above = (max(0, i - 12)..<i).reversed().first { j in
                let a = rows[j]
                return a.page == r.page ? r.box.midY < a.box.minY && r.box.minX < a.box.maxX && r.box.maxX > a.box.minX : j == i - 1
            }
            guard let up = above, last[home[up]] == up, runs(rows[up], r, edge[up], tight) else { home.append(out.count); last.append(i); out.append(Block(text: r.text, parts: [Part(page: r.page, text: r.text, lines: [r.box], bold: bold[i], count: r.text.count)])); continue }   // 굵기는 첫 줄을 따른다
            let b = home[up]; home.append(b); last[b] = i
            out[b].text = join(out[b].text, r.text, tight, words)
            if out[b].parts.last!.page == r.page { let k = out[b].parts.count - 1; out[b].parts[k].lines.append(r.box); out[b].parts[k].count += r.text.count; out[b].parts[k].text += " " + r.text }
            else { out[b].parts.append(Part(page: r.page, text: r.text, lines: [r.box], bold: bold[i], count: r.text.count)) }
        }
        return out
    }
    /// 종이의 줄들과 굵은 글씨인지. 멀리 떨어진 칸은 나누고, tabs 면 한 줄의 칸들을 탭으로 이어 표의 줄로 만든다
    private static func rows(_ doc: PDFDocument, tabs: Bool) -> [(Row, Bool)] {
        var out: [(Row, Bool)] = []
        for n in 0..<doc.pageCount {
            guard let p = doc.page(at: n), let all = p.selection(for: p.bounds(for: tabs ? .mediaBox : .cropBox)), let whole = p.string as NSString? else { continue }
            var open = false
            for l in all.selectionsByLine() {
                let raw = l.string ?? "", thick = !tabs && heavy(l)
                for (t, box) in cells(l, p, whole) {
                    // 웹 브라우저가 만든 PDF 는 한 줄을 여러 토막으로 적는다. 같은 높이에서 바로 옆에 이어지면 한 줄이다
                    if let (a, b) = out.last, a.page == n, abs(a.box.midY - box.midY) < max(a.box.height, box.height) * 0.3, case let gap = box.minX - a.box.maxX, gap > -box.height * 0.3, tabs || gap < box.height * 1.1 {
                        let blank = gap >= box.height * 1.1 ? "\t" : open || raw.first?.isWhitespace == true || gap > box.height * 0.1 ? " " : ""
                        out[out.count - 1] = (Row(text: a.text + blank + t, box: a.box.union(box), page: n), b && thick)
                    } else { out.append((Row(text: t, box: box, page: n), thick)) }
                    open = raw.last.map { $0 == " " || $0 == "\u{A0}" } == true
                }
            }
        }
        return out
    }
    private static func heavy(_ l: PDFSelection) -> Bool {
        guard let a = l.attributedString, a.length > 0 else { return false }
        var n = 0
        a.enumerateAttribute(.font, in: NSRange(location: 0, length: a.length)) { f, r, _ in
            guard let f, CFGetTypeID(f as CFTypeRef) == CTFontGetTypeID() else { return }
            let t = CTFontCopyTraits(f as! CTFont) as NSDictionary, name = CTFontCopyPostScriptName(f as! CTFont) as String
            if (t[kCTFontWeightTrait] as? Double ?? 0) > 0.25 || ["Bold", "bold", "Heavy", "Black"].contains(where: name.contains) { n += r.length }
        }
        return n * 2 > a.length
    }
    private static func cells(_ l: PDFSelection, _ p: PDFPage, _ whole: NSString) -> [(String, CGRect)] {
        let all = (l.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines), box = l.bounds(for: p)
        guard !all.isEmpty else { return [] }
        guard l.numberOfTextRanges(on: p) == 1, case let r = l.range(at: 0, on: p), r.length > 2, NSMaxRange(r) <= whole.length else { return [(all, box)] }
        var out: [(String, CGRect)] = [], from = r.location, edge: CGRect?, end = r.location
        func add() {
            let t = (p.selection(for: NSRange(location: from, length: end - from))?.string ?? "").components(separatedBy: .newlines).joined(separator: " ").trimmingCharacters(in: .whitespaces)
            if !t.isEmpty, let edge { out.append((t, CGRect(x: edge.minX, y: box.minY, width: edge.width, height: box.height))) }
        }
        for i in r.location..<NSMaxRange(r) {
            let u = whole.character(at: i); if u == 32 || u == 9 || u == 10 || u == 13 || u == 0xA0 { continue }
            // characterBounds 는 빈칸을 세지 않아 번호가 어긋난다. 한 글자를 고른 자리로 잰다
            guard let b = p.selection(for: NSRange(location: i, length: 1))?.bounds(for: p), b.width > 0 else { continue }
            if let e = edge, b.minX - e.maxX > box.height * 1.1 { add(); from = i; edge = b } else { edge = edge?.union(b) ?? b }
            end = i + 1
        }
        add()
        return out.count > 1 ? out : [(all, box)]
    }

    /// 줄의 처음과 끝이 아닌 낱말들. 줄에서 나뉘지 않은 것이 확실하다.
    static func words(_ lines: [String]) -> Set<String> { Set(lines.flatMap { $0.split(separator: " ").dropFirst().dropLast().map(String.init) }) }

    /// 이어지는 두 줄을 잇는다. tight 는 한글을 글자에서 줄바꿈한 문서
    static func join(_ a: String, _ b: String, _ tight: Bool, _ words: Set<String>) -> String {
        if a.hasSuffix("-"), a.dropLast().last?.isLetter == true, b.first?.isLowercase == true { return a.dropLast() + b }
        return a + (solid(a) && solid(b, front: true) || tight && split(a, b, words) ? "" : " ") + b
    }

    /// 띄어 쓰지 않는 글자(가나, 한자, 태국 글자)로 끝나거나 시작하는지
    private static func solid(_ s: String, front: Bool = false) -> Bool {
        guard let c = front ? s.first : s.last, let v = c.unicodeScalars.first?.value else { return false }
        return cjk(c) && !hangul(c) || (0x3000...0x303F).contains(v) || (0xFF00...0xFFEF).contains(v) || (0x0E00...0x0E7F).contains(v)
    }
    private static func letter(_ r: Row) -> CGFloat { r.box.width / CGFloat(max(1, r.text.count)) }

    /// 그 줄이 든 단의 오른쪽 끝. 위아래 가까운 줄들에서 잰다.
    private static func margin(_ rows: [Row], _ i: Int) -> CGFloat {
        let me = rows[i], close = rows[max(0, i - 40)..<min(rows.count, i + 41)].filter { $0.page == me.page }
        // 오른쪽에 다른 단이나 칸이 있으면 거기까지가 끝이다
        let wall = close.filter { $0.box.minX >= me.box.maxX && $0.box.minY < me.box.maxY && $0.box.maxY > me.box.minY }.map(\.box.minX).min() ?? .infinity
        let near = close.filter { $0.box.minX < me.box.maxX && $0.box.maxX > me.box.minX && $0.box.maxX <= wall }.map(\.box.maxX).sorted()
        // 옆 칸까지 아직 멀면 줄이 저절로 바뀐 것이 아니다. 단 사이의 틈은 글자 두 개쯤으로 본다
        return max(me.box.maxX, near[near.count * 9 / 10], wall == .infinity ? 0 : wall - me.box.height * 2)
    }

    /// b 가 a 에서 이어지는 줄인지: 바로 아래에 있고 글자 크기가 같고, b 의 첫 낱말이 a 의 남은 자리에 들어가지 않는다.
    private static func runs(_ a: Row, _ b: Row, _ edge: CGFloat, _ tight: Bool) -> Bool {
        if a.text.contains("\t") || b.text.contains("\t") { return false }
        if b.text.range(of: "^([•●○▪■◆·∙*※→–-]|[0-9]{1,3}[.)]|[(]?[A-Za-z가-힣0-9][)]|[①-⑳]) ?", options: .regularExpression) != nil { return false }
        if a.page == b.page {
            let gap = a.box.minY - b.box.maxY
            guard b.box.minX < a.box.maxX, b.box.maxX > a.box.minX, b.box.midY < a.box.minY, gap < a.box.height * 1.2 else { return false }
        } else if let c = a.text.last, ".!?。！？:".contains(c) { return false }
        guard abs(a.box.height - b.box.height) < max(a.box.height, b.box.height) * 0.25 else { return false }
        let c = b.text.first!, size = letter(b), room = edge - a.box.maxX
        // 글자에서 줄을 바꾸는 글은 한 글자, 나머지는 첫 낱말이 들어갈 자리가 남았는지 본다. 줄 앞에 올 수 없는 부호가 뒤따르면 그만큼 더 비워 둔다
        let one = cjk(c) && (!hangul(c) || tight), next = b.text.dropFirst().first.map { "。、，．.,!?！？」』）)ーっゃゅょッャュョ".contains($0) } == true
        let word = one ? (next ? 2.2 : 1.2) : CGFloat(b.text.prefix { !$0.isWhitespace }.count) + (a.text.last.map { ".!?".contains($0) } == true ? 0 : 0.9)
        return room < size * word && a.text.count >= 8
    }
    static func hangul(_ c: Character?) -> Bool { c?.unicodeScalars.first.map { (0xAC00...0xD7A3).contains($0.value) } ?? false }
    private static func cjk(_ c: Character) -> Bool { hangul(c) || c.unicodeScalars.first.map { (0x3040...0x30FF).contains($0.value) || (0x3400...0x9FFF).contains($0.value) } ?? false }

    /// 한 낱말이 두 줄로 나뉜 것인지. 앞뒤가 모두 한글일 때만 본다.
    private static func split(_ a: String, _ b: String, _ words: Set<String>) -> Bool {
        guard let x = a.last, let y = b.first, hangul(x), hangul(y) else { return false }
        let head = a.split(separator: " ").last.map(String.init) ?? a
        let tail = b.prefix { !$0.isWhitespace }.trimmingCharacters(in: .punctuationCharacters)
        if words.contains(head + tail) || tail == "다" && "니었았했됐겠있없이한된린진난간온".contains(x) { return true }
        if head.count == 1 { return !"수것때그이저한두세네더잘안못및등또꼭다곧왜참각전후내제첫몇새옛온말일날곳분명개번년월".contains(head) }
        return ends.contains(tail) || ["니다", "습니다", "으로", "에서", "에게", "까지", "부터", "하는", "하고", "하여", "합니다", "됩니다", "입니다"].contains { tail.hasPrefix($0) }
    }
    private static let ends: Set<String> = ["은", "는", "을", "를", "가", "과", "와", "의", "에", "도", "만", "로", "며", "고", "면", "서", "요", "기", "지", "게", "던", "된", "될", "했다", "였다", "이다", "한다", "된다", "들", "들이", "들은", "들을", "들의", "라는", "라고", "이라는", "처럼", "보다", "마다", "밖에", "어", "아", "여", "음", "함", "됨"]
}
