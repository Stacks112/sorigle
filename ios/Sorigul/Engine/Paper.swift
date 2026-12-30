import PDFKit

/// PDF 의 글을 문단으로 되살린다. PDF 에는 종이의 줄마다 따로 적혀 있어서, 그대로 번역하면 문장이 토막 난다.
enum Paper {
    private struct Row { let text: String, box: CGRect, page: Int }

    static func text(_ doc: PDFDocument) -> String {
        var rows: [Row] = []
        for n in 0..<doc.pageCount {
            guard let p = doc.page(at: n), let all = p.selection(for: p.bounds(for: .mediaBox)) else { continue }
            for l in all.selectionsByLine() {
                let t = (l.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if !t.isEmpty { rows.append(Row(text: t, box: l.bounds(for: p), page: n)) }
            }
        }
        let words = Set(rows.flatMap { $0.text.split(separator: " ").dropFirst().dropLast().map(String.init) })
        let edge = rows.indices.map { margin(rows, $0) }
        // 한글 문서에는 낱말에서 줄을 바꾸는 것과 글자에서 바꾸는 것이 있다. 이어지는 줄이 거의 모두 오른쪽 끝까지 차 있으면 글자에서 바꾸는 문서다
        let folds = rows.indices.dropFirst().filter { rows[$0 - 1].text.last.map(hangul) == true && rows[$0].text.first.map(hangul) == true && runs(rows[$0 - 1], rows[$0], edge[$0 - 1], false) }
        let loose = folds.count { !runs(rows[$0 - 1], rows[$0], edge[$0 - 1], true) }, tight = loose * 5 <= folds.count
        var out: [String] = []
        for (i, r) in rows.enumerated() {
            guard i > 0, let last = out.last, runs(rows[i - 1], r, edge[i - 1], tight) else { out.append(r.text); continue }
            if last.hasSuffix("-"), last.dropLast().last?.isLetter == true, r.text.first?.isLowercase == true { out[out.count - 1] = last.dropLast() + r.text }
            else { out[out.count - 1] = last + (solid(last) && solid(r.text, front: true) || tight && split(rows[i - 1].text, r.text, words) ? "" : " ") + r.text }
        }
        return out.joined(separator: "\n")
    }

    /// 띄어 쓰지 않는 글자(가나, 한자, 태국 글자)로 끝나거나 시작하는지
    private static func solid(_ s: String, front: Bool = false) -> Bool {
        guard let c = front ? s.first : s.last, let v = c.unicodeScalars.first?.value else { return false }
        return cjk(c) && !hangul(c) || (0x3000...0x303F).contains(v) || (0xFF00...0xFFEF).contains(v) || (0x0E00...0x0E7F).contains(v)
    }
    private static func letter(_ r: Row) -> CGFloat { r.box.width / CGFloat(max(1, r.text.count)) }

    /// 그 줄이 든 단의 오른쪽 끝. 위아래 가까운 줄들에서 잰다.
    private static func margin(_ rows: [Row], _ i: Int) -> CGFloat {
        let me = rows[i], near = rows[max(0, i - 40)..<min(rows.count, i + 41)].filter { $0.page == me.page && $0.box.minX < me.box.maxX && $0.box.maxX > me.box.minX }.map(\.box.maxX).sorted()
        return max(me.box.maxX, near[near.count * 9 / 10])
    }

    /// b 가 a 에서 이어지는 줄인지: 바로 아래에 있고 글자 크기가 같고, b 의 첫 낱말이 a 의 남은 자리에 들어가지 않는다.
    private static func runs(_ a: Row, _ b: Row, _ edge: CGFloat, _ tight: Bool) -> Bool {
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
    private static func hangul(_ c: Character) -> Bool { c.unicodeScalars.first.map { (0xAC00...0xD7A3).contains($0.value) } ?? false }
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
