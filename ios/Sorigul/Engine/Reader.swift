import Compression
import PDFKit
import UIKit
import UniformTypeIdentifiers

/// 여러 문서 파일에서 글만 꺼낸다. 문단 하나, 표의 가로줄 하나가 글의 한 줄이 되고 표의 칸은 탭으로 나눈다.
enum Reader {
    /// 파일 고르는 창에 내놓을 종류. 이 기기가 모르는 확장자는 확장자만으로 만든 종류로 찾는다.
    static var types: [UTType] {
        [.pdf, .plainText, .rtf, .commaSeparatedText] + ["docx", "pptx", "xlsx", "hwpx", "csv", "srt", "md"].flatMap { e in
            UTType.types(tag: e, tagClass: .filenameExtension, conformingTo: nil) + [UTType(filenameExtension: e)].compactMap { $0 }
        }
    }

    /// 스캔한 PDF 면 그림에서 글자를 읽고(쪽마다 1초 안팎, 처음에는 준비가 더 걸림), 나머지는 text 와 같다.
    static func scanned(_ u: URL) -> Bool { u.pathExtension.lowercased() == "pdf" && PDFDocument(url: u).map { !$0.isLocked && !Scan.blank($0).isEmpty } == true }
    static func thick(_ u: URL) -> Bool { u.pathExtension.lowercased() == "pdf" && (PDFDocument(url: u)?.pageCount ?? 0) > Paper.many }
    static func read(_ u: URL, _ step: @escaping @MainActor (Double) -> Void = { _ in }) async throws -> String {
        guard scanned(u), let data = try? Data(contentsOf: u), data.count <= 30_000_000, let doc = PDFDocument(data: data) else { return try text(u) }
        var pages = Paper.pages(doc)
        for (n, t) in try await Scan.read(data, Scan.blank(doc), step) where t.count > pages[n].count { pages[n] = t }
        let t = pages.filter { !$0.isEmpty }.joined(separator: "\n")
        guard !t.isEmpty else { throw Trouble("이 파일에서 글자를 찾지 못했어요") }
        return t
    }

    static func text(_ u: URL) throws -> String {
        let size = (try? u.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0, kind = u.pathExtension.lowercased()
        guard size <= 30_000_000 else { throw Trouble("30MB 이하인 파일만 넣을 수 있어요") }
        let t: String
        switch kind {
        case "pdf":
            guard let d = PDFDocument(url: u), !d.isLocked else { throw Trouble("이 PDF 파일을 열지 못했어요. 암호가 걸려 있는지 확인해 주세요.") }
            t = Paper.text(d)
        case "docx", "pptx", "xlsx", "hwpx":
            guard let z = try? Zip(Data(contentsOf: u, options: .mappedIfSafe)) else { throw Trouble("이 파일을 열지 못했어요. 암호가 걸려 있는지 확인해 주세요.") }
            t = (kind == "xlsx" ? sheets(z) : pages(z, kind).flatMap { Rows.read($0, soft: kind == "pptx") }).joined(separator: "\n")
        case "rtf": t = (try? NSAttributedString(url: u, options: [.documentType: NSAttributedString.DocumentType.rtf], documentAttributes: nil))?.string ?? ""
        case "csv": t = even(cells(plain(u))).joined(separator: "\n")
        case "srt": t = lines(plain(u))
        default: t = plain(u)
        }
        guard t.contains(where: { !$0.isWhitespace }) else { throw Trouble("이 파일에서 글자를 찾지 못했어요") }
        return t
    }

    // MARK: 글 파일
    /// UTF-8 이 아니면 옛 한글 윈도우 글자표(CP949)부터 맞춰 본다.
    static func plain(_ u: URL) -> String {
        guard let d = try? Data(contentsOf: u) else { return "" }
        var out = ""
        if d.starts(with: [0xFF, 0xFE]) || d.starts(with: [0xFE, 0xFF]) { out = String(data: d, encoding: .utf16) ?? "" }
        else if let s = String(data: d, encoding: .utf8) { out = s }
        else {
            let old: [CFStringEncodings] = [.dosKorean, .dosJapanese, .GB_18030_2000, .big5]
            let maybe = old.map { CFStringConvertEncodingToNSStringEncoding(CFStringEncoding($0.rawValue)) } + [String.Encoding.windowsCP1252.rawValue]
            out = maybe.lazy.compactMap { String(data: d, encoding: .init(rawValue: $0)) }.first ?? ""
        }
        return (out.hasPrefix("\u{FEFF}") ? String(out.dropFirst()) : out).replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
    }

    /// 줄마다 칸 수가 다르면 빈칸을 채워 맞춘다. 칸 사이는 탭이다. 글이 하나도 없는 줄은 빈 줄
    static func even(_ rows: [[String]]) -> [String] {
        let most = rows.map(\.count).max() ?? 0
        return rows.map { r in r.allSatisfy(\.isEmpty) ? "" : (r + Array(repeating: "", count: most - r.count)).joined(separator: "\t") }
    }

    /// 쉼표로 나눈 표. 따옴표 안의 쉼표와 줄바꿈은 칸의 글이다.
    static func cells(_ s: String) -> [[String]] {
        var out: [[String]] = [], row: [String] = [], now = "", quoted = false, skip = false
        let c = Array(s)
        for i in c.indices {
            if skip { skip = false; continue }
            if quoted {
                if c[i] != "\"" { now.append(c[i] == "\n" || c[i] == "\t" ? " " : c[i]) } else if i + 1 < c.count, c[i + 1] == "\"" { now.append("\""); skip = true } else { quoted = false }
            } else if c[i] == "\"", now.isEmpty { quoted = true } else if c[i] == "," { row.append(now); now = "" }
            else if c[i] == "\n" { out.append(row + [now]); row = []; now = "" } else { now.append(c[i] == "\t" ? " " : c[i]) }
        }
        if !row.isEmpty || !now.isEmpty { out.append(row + [now]) }
        return out.filter { $0.contains { !$0.isEmpty } }
    }
    static func csv(_ text: String) -> Data {
        Data(("\u{FEFF}" + text.components(separatedBy: "\n").map { $0.components(separatedBy: "\t").map { x in x.contains { ",\"".contains($0) } ? "\"" + x.replacingOccurrences(of: "\"", with: "\"\"") + "\"" : x }.joined(separator: ",") }.joined(separator: "\r\n") + "\r\n").utf8)
    }

    /// 자막: 두 줄로 나뉜 말은 한 줄로 잇고, 자막 사이의 빈 줄은 남긴다.
    static func lines(_ s: String) -> String {
        var out: [String] = [], said: [String] = []
        func shut() { if !said.isEmpty { out.append(said.joined(separator: " ")); said = [] } }
        for l in s.components(separatedBy: "\n").map({ $0.trimmingCharacters(in: .whitespaces) }) {
            if l.isEmpty { shut(); if out.last?.isEmpty == false { out.append("") } }
            else if l.contains("-->") || said.isEmpty && Int(l) != nil && out.last?.isEmpty != false { shut(); out.append(l) } else { said.append(l) }
        }
        shut()
        while out.last?.isEmpty == true { out.removeLast() }
        return out.joined(separator: "\n")
    }

    // MARK: 워드·파워포인트·한글
    /// 글이 든 XML 들을 읽는 차례로
    private static func pages(_ z: Zip, _ kind: String) -> [Data] {
        let number = { (s: String) in Int(s.filter(\.isNumber)) ?? 0 }
        switch kind {
        case "docx": return [z.read("word/document.xml")].compactMap { $0 }
        case "hwpx": return z.names.filter { $0.hasPrefix("Contents/section") && $0.hasSuffix(".xml") }.sorted { number($0) < number($1) }.compactMap(z.read)
        default:
            let link = links(z, "ppt/_rels/presentation.xml.rels", "ppt/")
            var order: [String] = []
            Walk.run(z.read("ppt/presentation.xml")) { n, a in if n == "sldId", let f = a["r:id"].flatMap({ link[$0] }) { order.append(f) } }
            if order.isEmpty { order = z.names.filter { $0.hasPrefix("ppt/slides/slide") && $0.hasSuffix(".xml") }.sorted { number($0) < number($1) } }
            return order.compactMap(z.read)
        }
    }
    private static func links(_ z: Zip, _ name: String, _ home: String) -> [String: String] {
        var out: [String: String] = [:]
        Walk.run(z.read(name)) { n, a in if n == "Relationship", let i = a["Id"], let t = a["Target"] { out[i] = t.hasPrefix("/") ? String(t.dropFirst()) : home + t } }
        return out
    }

    // MARK: 엑셀
    private static func sheets(_ z: Zip) -> [String] {
        var words: [String] = [], now = "", on = false, sound = false
        Walk.run(z.read("xl/sharedStrings.xml"), { n, _ in if n == "si" { now = "" } else if n == "rPh" { sound = true } else if n == "t" { on = !sound } },
                 { n in if n == "si" { words.append(now) } else if n == "rPh" { sound = false } else if n == "t" { on = false } }, { if on { now += $0 } })
        // 날짜는 수로 적혀 있고, 칸의 모양이 날짜인지로만 알 수 있다
        var custom: [Int: Bool] = [:], dated: [Bool] = [], inside = false
        Walk.run(z.read("xl/styles.xml"), { n, a in
            let id = Int(a["numFmtId"] ?? "") ?? 0
            if n == "numFmt" { custom[id] = (a["formatCode"] ?? "").replacing(/"[^"]*"|\[[^\]]*\]|\\./, with: "").contains { "ymdhsYMDHS".contains($0) } } else if n == "cellXfs" { inside = true }
            else if n == "xf", inside { dated.append(custom[id] ?? ((14...22).contains(id) || (27...36).contains(id) || (45...47).contains(id) || (50...58).contains(id))) }
        }, { if $0 == "cellXfs" { inside = false } })
        let link = links(z, "xl/_rels/workbook.xml.rels", "xl/")
        var list: [(String, String)] = [], old = false
        Walk.run(z.read("xl/workbook.xml")) { n, a in
            if n == "workbookPr" { old = ["1", "true"].contains(a["date1904"] ?? "") }
            if n == "sheet", a["state"] ?? "visible" == "visible", let f = a["r:id"].flatMap({ link[$0] }) { list.append((a["name"] ?? "", f)) }
        }
        let day = DateFormatter(); day.locale = .init(identifier: "en_US_POSIX"); day.timeZone = .gmt
        func value(_ v: String, _ type: String, _ style: Int) -> String {
            switch type {
            case "s": return Int(v).flatMap { words.indices.contains($0) ? words[$0] : nil } ?? ""
            case "b": return v == "1" ? "TRUE" : "FALSE"
            case "", "n":
                guard let x = Double(v) else { return v }
                if dated.indices.contains(style), dated[style], x >= 0, x < 2_958_466 {
                    day.dateFormat = x < 1 ? "HH:mm" : x == x.rounded() ? "yyyy-MM-dd" : "yyyy-MM-dd HH:mm"
                    return day.string(from: Date(timeIntervalSince1970: ((x - (old ? 24107 : 25569)) * 86400).rounded()))
                }
                return x == x.rounded() && abs(x) < 1e15 ? String(Int(x)) : String(format: "%.10g", x)
            default: return v
            }
        }
        var out: [String] = []
        for (name, file) in list {
            var rows: [[String]] = [], row: [String] = [], type = "", style = 0, text = "", on = false, sound = false
            Walk.run(z.read(file), { n, a in
                switch n {
                case "row": row = []
                case "c":
                    type = a["t"] ?? ""; style = Int(a["s"] ?? "") ?? 0; text = ""
                    let at = (a["r"] ?? "").prefix { $0.isLetter }.unicodeScalars.reduce(0) { min(100_000, $0 * 26 + Int($1.value) - 64) } - 1
                    while row.count < min(at, 500) { row.append("") }
                case "rPh": sound = true
                case "v", "t": on = !sound
                default: break
                }
            }, { n in
                switch n {
                case "v", "t": on = false
                case "rPh": sound = false
                case "c": row.append(value(text, type, style).components(separatedBy: .whitespacesAndNewlines).joined(separator: " "))
                case "row":
                    while row.last?.isEmpty == true { row.removeLast() }
                    if !row.isEmpty { rows.append(row) }
                default: break
                }
            }, { if on { text += $0 } })
            if !rows.isEmpty { out += (list.count > 1 ? [name] : []) + Reader.even(rows) }
        }
        return out
    }
}

/// 워드(w:), 파워포인트(a:), 한글(hp:)은 문단 p, 글 t, 표 tr·tc 의 이름이 같아서 한 가지로 읽는다.
private final class Rows {
    private var sinks: [[String]] = [[]], said: [String] = [], on = 0, off = 0
    /// 겉모양, 지운 글, 옛 프로그램용 사본, 쪽 번호, 머리말·꼬리말
    private static let skip: Set<String> = ["pPr", "Fallback", "moveFrom", "del", "fld", "header", "footer", "hiddenComment"]

    /// soft: 문단 안에서 줄을 바꾼 것을 빈칸으로 본다
    static func read(_ d: Data, soft: Bool) -> [String] {
        let r = Rows()
        Walk.run(d, { n, _ in
            if skip.contains(n) { r.off += 1 }
            guard r.off == 0 else { return }
            switch n {
            case "p": r.flush(); r.said.append("")
            case "tr": r.flush(); r.sinks.append([])
            case "tc": r.sinks.append([])
            case "t": r.on += 1
            case "tab": r.add(" ")
            case "br", "cr", "lineBreak": r.add(soft ? " " : "\n")
            case "nbSpace", "fwSpace": r.add(" ")
            case "noBreakHyphen", "hyphen": r.add("-")
            default: break
            }
        }, { n in
            if skip.contains(n) { r.off -= 1; return }
            guard r.off == 0 else { return }
            switch n {
            case "p": r.flush(); if !r.said.isEmpty { r.said.removeLast() }
            case "tc" where r.sinks.count > 2: let x = r.sinks.removeLast(); r.sinks[r.sinks.count - 1].append(x.joined(separator: " ").replacingOccurrences(of: "\n", with: " ").replacingOccurrences(of: "\t", with: " "))
            case "tr" where r.sinks.count > 1: let x = r.sinks.removeLast(); if x.contains(where: { !$0.isEmpty }) { r.sinks[r.sinks.count - 1].append(x.joined(separator: "\t")) }
            case "t": r.on -= 1
            default: break
            }
        }, { if r.on > 0, r.off == 0 { r.add($0) } })
        return r.sinks.flatMap { $0 }
    }
    private func add(_ s: String) { if !said.isEmpty { said[said.count - 1] += s } }
    /// 문단 안에 표나 글상자가 들어 있으면 그 앞까지의 글을 먼저 내놓는다.
    private func flush() {
        guard let s = said.last else { return }
        for l in s.components(separatedBy: "\n").map({ $0.trimmingCharacters(in: .whitespaces) }) where !l.isEmpty { sinks[sinks.count - 1].append(l) }
        said[said.count - 1] = ""
    }
}

/// XML 을 처음부터 끝까지 훑는다. 이름은 앞의 "w:" 같은 것을 떼고 준다.
private final class Walk: NSObject, XMLParserDelegate {
    private let start: (String, [String: String]) -> Void, end: (String) -> Void, text: (String) -> Void
    private init(_ a: @escaping (String, [String: String]) -> Void, _ b: @escaping (String) -> Void, _ c: @escaping (String) -> Void) { start = a; end = b; text = c }
    static func run(_ d: Data?, _ start: @escaping (String, [String: String]) -> Void, _ end: @escaping (String) -> Void = { _ in }, _ text: @escaping (String) -> Void = { _ in }) {
        guard let d else { return }
        let w = Walk(start, end, text), p = XMLParser(data: d)
        p.shouldResolveExternalEntities = false; p.delegate = w; p.parse()
    }
    private static func bare(_ s: String) -> String { s.lastIndex(of: ":").map { String(s[s.index(after: $0)...]) } ?? s }
    func parser(_ p: XMLParser, didStartElement n: String, namespaceURI: String?, qualifiedName: String?, attributes a: [String: String]) { start(Walk.bare(n), a) }
    func parser(_ p: XMLParser, didEndElement n: String, namespaceURI: String?, qualifiedName: String?) { end(Walk.bare(n)) }
    func parser(_ p: XMLParser, foundCharacters s: String) { text(s) }
}

/// zip 파일에서 하나씩 꺼내 읽는다. 저장(0)과 deflate(8)만 있으면 된다.
struct Zip {
    private struct Item { let way: Int, crc: Int, small: Int, full: Int, at: Int }
    private let d: Data
    private var items: [String: Item] = [:]
    private(set) var names: [String] = []

    init?(_ data: Data) {
        d = data
        // 맨 뒤의 목차 자리(PK 5 6)를 뒤에서부터 찾는다
        guard d.count > 22, let tail = d.range(of: Data([0x50, 0x4B, 5, 6]), options: .backwards, in: d.startIndex + max(0, d.count - 65_557)..<d.endIndex)?.lowerBound,
              let count = n(tail - d.startIndex + 10, 2), var at = n(tail - d.startIndex + 16, 4) else { return nil }
        for _ in 0..<count {
            guard n(at, 4) == 0x02014B50, let flag = n(at + 8, 2), let way = n(at + 10, 2), let crc = n(at + 16, 4), let small = n(at + 20, 4), let full = n(at + 24, 4), let a = n(at + 28, 2), let b = n(at + 30, 2), let c = n(at + 32, 2), let from = n(at + 42, 4),
                  let name = part(at + 46, a) else { return nil }
            if flag & 1 == 0 { let s = String(decoding: name, as: UTF8.self); items[s] = Item(way: way, crc: crc, small: small, full: full, at: from); names.append(s) }
            at += 46 + a + b + c
        }
        if names.isEmpty { return nil }
    }
    func read(_ name: String) -> Data? {
        // 풀었을 때 지나치게 큰 것은 열지 않는다
        guard let i = items[name], i.full <= 80_000_000, n(i.at, 4) == 0x04034B50, let a = n(i.at + 26, 2), let b = n(i.at + 28, 2), let raw = part(i.at + 30 + a + b, i.small) else { return nil }
        if i.way == 0 { return raw }
        guard i.way == 8, i.full > 0 else { return nil }
        var out = Data(count: i.full)
        let got = out.withUnsafeMutableBytes { o in raw.withUnsafeBytes { r in
            compression_decode_buffer(o.bindMemory(to: UInt8.self).baseAddress!, i.full, r.bindMemory(to: UInt8.self).baseAddress!, raw.count, nil, COMPRESSION_ZLIB)
        } }
        return got == i.full ? out : nil
    }
    /// 몇 개만 새것으로 바꾼 묶음. 나머지는 눌러 놓은 그대로 옮긴다.
    func write(_ new: [String: Data]) -> Data {
        var out = Data(), index = Data(), count = 0
        func b(_ v: Int, _ size: Int) -> Data { Data((0..<size).map { UInt8(truncatingIfNeeded: v >> ($0 * 8)) }) }
        for name in names {
            guard let i = items[name] else { continue }
            var way = i.way, crc = i.crc, full = i.full, body = Data()
            if let d = new[name] { full = d.count; crc = Docx.crc(d); (way, body) = Self.press(d) }
            else if i.small > 0 { guard let a = n(i.at + 26, 2), let c = n(i.at + 28, 2), let raw = part(i.at + 30 + a + c, i.small) else { continue }; body = raw }
            let at = out.count, info = b(20, 2) + b(0x800, 2) + b(way, 2) + b(0, 2) + b(0x21, 2) + b(crc, 4) + b(body.count, 4) + b(full, 4) + b(name.utf8.count, 2) + b(0, 2)
            out += b(0x04034b50, 4) + info + Data(name.utf8) + body
            index += b(0x02014b50, 4) + b(20, 2) + info + b(0, 2) + b(0, 2) + b(0, 2) + b(0, 4) + b(at, 4) + Data(name.utf8); count += 1
        }
        let at = out.count
        return out + index + b(0x06054b50, 4) + b(0, 4) + b(count, 2) + b(count, 2) + b(index.count, 4) + b(at, 4) + b(0, 2)
    }
    private static func press(_ d: Data) -> (Int, Data) {
        var out = Data(count: d.count + 64)
        let room = out.count, got = out.withUnsafeMutableBytes { o in d.withUnsafeBytes { r in
            compression_encode_buffer(o.bindMemory(to: UInt8.self).baseAddress!, room, r.bindMemory(to: UInt8.self).baseAddress!, d.count, nil, COMPRESSION_ZLIB)
        } }
        return got > 0 && got < d.count ? (8, out.prefix(got)) : (0, d)
    }
    private func part(_ at: Int, _ size: Int) -> Data? { at >= 0 && size > 0 && at + size <= d.count ? Data(d[(d.startIndex + at)..<(d.startIndex + at + size)]) : nil }
    private func n(_ at: Int, _ size: Int) -> Int? {
        guard at >= 0, at + size <= d.count else { return nil }
        return (0..<size).reduce(0) { $0 | Int(d[d.startIndex + at + $1]) << ($1 * 8) }
    }
}
