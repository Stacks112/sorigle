import Foundation

/// 워드·파워포인트·엑셀·한글 문서에서 글만 바꾼다. 글꼴, 그림, 표, 쪽 모양은 원본의 바이트를 그대로 둔다.
struct Reform {
    private let zip: Zip, kind: String
    private var parts: [(name: String, xml: [UInt8])] = []
    /// 문단 하나를 이루는 글 조각들의 자리. 문단 안의 탭과 줄바꿈에서는 나눈다.
    private struct Line { var part: Int, spots: [Range<Int>] = [], looks: [[UInt8]] = [], text = "", most = 0 }
    private var lines: [Line] = []
    /// 옮길 글. 같은 글은 한 번만 나온다.
    private(set) var rows: [String] = []

    init?(_ data: Data, _ kind: String) {
        guard ["docx", "pptx", "xlsx", "hwpx"].contains(kind), let z = Zip(data) else { return nil }
        zip = z; self.kind = kind
        let homes = switch kind {
        case "docx": ["word/document", "word/header", "word/footer", "word/footnotes", "word/endnotes"]
        case "pptx": ["ppt/slides/slide", "ppt/notesSlides/notesSlide"]
        case "xlsx": ["xl/sharedStrings", "xl/worksheets/sheet"]
        default: ["Contents/section"]
        }
        for n in z.names where n.hasSuffix(".xml") && homes.contains(where: n.hasPrefix) {
            guard let d = z.read(n) else { continue }
            // 엑셀의 글은 거의 다 sharedStrings 에 있다. 칸에 바로 적은 글이 있는 시트만 본다
            if n.hasPrefix("xl/worksheets/"), d.range(of: Data("inlineStr".utf8)) == nil { continue }
            // 다른 글자 방식(UTF-16)으로 적힌 것은 건드리지 않는다
            if d.starts(with: [0xFF, 0xFE]) || d.starts(with: [0xFE, 0xFF]) { return nil }
            parts.append((n, [UInt8](d))); scan(parts.count - 1)
        }
        // 엑셀은 ‘표’의 머리글을 따로 한 번 더 적어 두고, 둘이 다르면 파일이 깨졌다고 한다. 머리글은 그대로 둔다
        let heads = kind == "xlsx" ? Set(z.names.filter { $0.hasPrefix("xl/tables/") }.flatMap { Self.heads(z.read($0)) }) : []
        lines.removeAll { l in !l.text.contains(where: \.isLetter) || heads.contains(l.text) }
        var seen = Set<String>()
        for l in lines where seen.insert(l.text).inserted { rows.append(l.text) }
        if rows.isEmpty { return nil }
    }

    /// 옮긴 글을 넣은 새 파일. 글은 그 문단에서 가장 많이 쓰인 글꼴의 첫 조각에 넣고 나머지 조각은 비운다.
    func write(_ got: [String: String]) -> Data {
        var cuts = [[(Range<Int>, [UInt8])]](repeating: [], count: parts.count)
        for l in lines {
            guard let t = got[l.text], !t.isEmpty, t != l.text else { continue }
            for (i, s) in l.spots.enumerated() { cuts[l.part].append((s, i == l.most ? Array(Docx.clean(t.components(separatedBy: .newlines).joined(separator: " ")).utf8) : [])) }
        }
        var new: [String: Data] = [:]
        for (i, p) in parts.enumerated() where !cuts[i].isEmpty {
            // 한글은 줄이 놓인 자리를 적어 둔다. 글이 바뀌면 맞지 않으므로 지워서 다시 놓게 한다
            let all = (cuts[i] + (kind == "hwpx" ? Self.blocks("linesegarray", p.xml).map { ($0, []) } : [])).sorted { $0.0.lowerBound < $1.0.lowerBound }
            var out = Data(capacity: p.xml.count), at = 0
            for (r, t) in all where r.lowerBound >= at { out += p.xml[at..<r.lowerBound]; out += t; at = r.upperBound }
            new[p.name] = out + p.xml[at...]
        }
        if kind == "hwpx", zip.names.contains("Preview/PrvText.txt") { new["Preview/PrvText.txt"] = Data(rows.prefix(40).map { got[$0] ?? $0 }.joined(separator: "\r\n").utf8) }
        return zip.write(new)
    }

    // MARK: XML 훑기
    /// 문단(p, 엑셀은 si·is)과 그 안의 글(t)의 자리를 찾는다. 문단 안에 글상자나 표가 있으면 그 앞뒤를 나눈다.
    private mutating func scan(_ part: Int) {
        let x = parts[part].xml, wraps: Set<String> = kind == "xlsx" ? ["si", "is"] : ["p"], breaks: Set<String> = ["tab", "br", "cr", "lineBreak"], skips: Set<String> = ["rPh", "fld"]
        var open: [Line] = [], text = false, skip = 0, run = 0, look: [UInt8]?   // look: 지금 글 조각의 글꼴을 적은 부분
        func flush(_ l: inout Line, _ out: inout [Line]) {
            l.text = l.text.components(separatedBy: .newlines).joined(separator: " ").trimmingCharacters(in: .whitespaces)
            if !l.text.isEmpty { l.most = Self.main(l); out.append(l) }
            l = Line(part: part)
        }
        Self.walk(x) { tag, name, prefix, kindOf, range in
            guard prefix != "m" else { return }   // 수식
            switch (tag, kindOf) {
            case (true, .open), (true, .single):
                if skips.contains(name), kindOf == .open { skip += 1; if !open.isEmpty { flush(&open[open.count - 1], &lines) } }
                else if wraps.contains(name), kindOf == .open { if !open.isEmpty { flush(&open[open.count - 1], &lines) }; open.append(Line(part: part)) }
                else if name == "r" || name == "run", kindOf == .open { run = name == "r" ? range.upperBound : range.lowerBound; look = nil }
                else if name == "t", kindOf == .open { text = true; if look == nil { look = run < range.lowerBound ? Array(x[run..<range.lowerBound]) : [] } }
                else if breaks.contains(name), !open.isEmpty { flush(&open[open.count - 1], &lines) }
                else if ["nbSpace", "fwSpace"].contains(name), text, !open.isEmpty { open[open.count - 1].text += " " }
            case (true, .close):
                if skips.contains(name) { skip = max(0, skip - 1) }
                else if wraps.contains(name), var l = open.popLast() { flush(&l, &lines) }
                else if name == "t" { text = false }
            default:
                if text, skip == 0, !open.isEmpty { open[open.count - 1].spots.append(range); open[open.count - 1].looks.append(look ?? []); open[open.count - 1].text += Self.plain(x[range]) }
            }
        }
    }
    private static func main(_ l: Line) -> Int {
        var size: [[UInt8]: Int] = [:]
        for (s, k) in Swift.zip(l.spots, l.looks) { size[k, default: 0] += s.count }
        let most = size.values.max()
        return l.looks.firstIndex { size[$0] == most } ?? 0
    }

    private enum Way { case open, close, single, text }
    /// tag 면 꺾쇠(이름, 앞이름, 여닫이), 아니면 꺾쇠 사이의 글
    private static func walk(_ x: [UInt8], _ see: (Bool, String, String, Way, Range<Int>) -> Void) {
        var i = 0
        let lt = UInt8(ascii: "<"), gt = UInt8(ascii: ">")
        while i < x.count {
            guard x[i] == lt else {
                let end = x[i...].firstIndex(of: lt) ?? x.count
                see(false, "", "", .text, i..<end); i = end; continue
            }
            if i + 2 < x.count, x[i + 1] == UInt8(ascii: "!") {
                if x[i + 2] == UInt8(ascii: "-") { i = find("-->", x, i + 4) ?? x.count; continue }
                if x[i + 2] == UInt8(ascii: "[") { i = find("]]>", x, i + 9) ?? x.count; continue }
            }
            var j = i + 1, quote: UInt8 = 0
            while j < x.count, quote != 0 || x[j] != gt { if quote != 0 { if x[j] == quote { quote = 0 } } else if x[j] == 34 || x[j] == 39 { quote = x[j] }; j += 1 }
            guard j < x.count else { return }
            let first = i + 1 < x.count ? x[i + 1] : 0
            if first != UInt8(ascii: "?"), first != UInt8(ascii: "!") {
                let shut = first == UInt8(ascii: "/"), a = i + (shut ? 2 : 1)
                let b = x[a..<j].firstIndex { $0 <= 32 || $0 == UInt8(ascii: "/") } ?? j
                let full = String(decoding: x[a..<b], as: UTF8.self).split(separator: ":", maxSplits: 1).map(String.init)
                see(true, full.last ?? "", full.count > 1 ? full[0] : "", shut ? .close : x[j - 1] == UInt8(ascii: "/") ? .single : .open, i..<(j + 1))
            }
            i = j + 1
        }
    }
    private static func find(_ s: String, _ x: [UInt8], _ from: Int) -> Int? {
        let k = Array(s.utf8); var i = from
        while i + k.count <= x.count { if x[i] == k[0], x[i..<i + k.count].elementsEqual(k) { return i + k.count }; i += 1 }
        return nil
    }
    /// 그 이름의 꺾쇠가 열려서 닫힐 때까지의 자리들
    private static func blocks(_ name: String, _ x: [UInt8]) -> [Range<Int>] {
        var out: [Range<Int>] = [], from: Int?
        walk(x) { tag, n, _, way, r in
            guard tag, n == name else { return }
            switch way { case .open: from = r.lowerBound; case .single: out.append(r); default: if let f = from { out.append(f..<r.upperBound); from = nil } }
        }
        return out
    }
    /// 엑셀 표의 머리글들
    private static func heads(_ d: Data?) -> [String] {
        guard let d else { return [] }
        return String(decoding: d, as: UTF8.self).matches(of: /<(?:\w+:)?tableColumn\s[^>]*?\sname="([^"]*)"/).map { plain(Array($0.1.utf8)[...]) }
    }
    nonisolated(unsafe) private static let marks = /&(#x[0-9A-Fa-f]+|#[0-9]+|amp|lt|gt|quot|apos);/
    /// &amp; 같은 적기를 글자로 되돌린다.
    private static func plain(_ b: ArraySlice<UInt8>) -> String {
        let s = String(decoding: b, as: UTF8.self)
        guard s.contains("&") else { return s }
        return s.replacing(marks) { m in
            switch m.1 {
            case "amp": "&"
            case "lt": "<"
            case "gt": ">"
            case "quot": "\""
            case "apos": "'"
            default: (m.1.hasPrefix("#x") ? UInt32(m.1.dropFirst(2), radix: 16) : UInt32(m.1.dropFirst())).flatMap(Unicode.Scalar.init).map { String(Character($0)) } ?? ""
            }
        }
    }
}
