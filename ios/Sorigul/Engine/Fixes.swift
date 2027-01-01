#if canImport(UIKit)
import UIKit
#else
import Foundation
#endif

/// 단어장의 낱말과 소리가 거의 같은데 다르게 적힌 말을 찾아 바로잡는다. 설치판의 `suggest_fixes` 와 같은 방법이다.
enum Fixes {
    struct Fix: Equatable, Sendable { var from, to: String, gap: Int }

    /// 낱말 뒤에 붙는 조사와 ‘~이다’ 꼴
    static let josa = Set("""
        으로부터 에서부터 이라든지 로부터 에서는 에서도 에서의 으로는 으로도 으로써 으로서 에게서 한테서 이라고 이라는 이라도 이라면 \
        입니다 이지만 이므로 이면서 까지는 까지도 부터는 에서 에게 한테 께서 으로 로써 로서 로는 로도 처럼 보다 까지 부터 마다 조차 \
        마저 밖에 이나 이며 이고 이란 이라 라고 라는 라도 라면 와의 과의 에는 에도 에의 만의 만을 만이 들이 들은 들을 들의 들과 들도 \
        이다 인데 이면 이랑 하고는 을 를 은 는 이 가 의 에 와 과 도 만 로 나 며 고 란 들 랑
        """.split(separator: " ").map(String.init))

    private static let latin = "\\u00c0-\\u00d6\\u00d8-\\u00f6\\u00f8-\\u024f\\u1e00-\\u1eff"
    private static let bound = "(?<![0-9A-Za-z가-힣\(latin)])"
    private static let tail = "(?=(?:\(josa.sorted { ($0.count, $0) > ($1.count, $1) }.joined(separator: "|")))?요?(?![0-9A-Za-z가-힣\(latin)]))"
    private static let token = try! NSRegularExpression(pattern: "[0-9A-Za-z가-힣\(latin)]+")
    private static let english = try! NSRegularExpression(pattern: "(?<![0-9A-Za-z\(latin)])[A-Za-z\(latin)][A-Za-z0-9\(latin)]*")

    private static func korean(_ s: String) -> Bool { s.unicodeScalars.contains { (0xAC00...0xD7A3).contains($0.value) } }

    /// 한글은 첫소리·가운뎃소리·끝소리로 풀고 나머지는 소문자로. 띄어쓰기는 뺀다.
    static func sounds(_ s: String) -> [UInt32] {
        var out: [UInt32] = []
        for u in s.unicodeScalars {
            let v = u.value
            if (0xAC00...0xD7A3).contains(v) {
                let c = v - 0xAC00
                out.append(0x1100 + c / 588); out.append(0x1161 + c % 588 / 28)
                if c % 28 > 0 { out.append(0x11A7 + c % 28) }
            } else if !u.properties.isWhitespace { out += u.properties.lowercaseMapping.unicodeScalars.map(\.value) }
        }
        return out
    }

    /// 귀에 들리는 대로 적은 꼴. 받침은 뒤의 빈 첫소리로 넘기고(픽업 → 피겁), ㅐ·ㅔ나 ㄱ·ㅋ·ㄲ처럼 받아쓰기가 자주 헷갈리는 소리는 하나로 본다.
    static func heard(_ s: String) -> [UInt32] {
        let first: [UInt32] = [0, 0, 2, 3, 3, 5, 6, 7, 7, 9, 9, 11, 12, 12, 12, 0, 3, 7, 11]           // ㄱㄲㅋ ㄷㄸㅌ ㅂㅃㅍ ㅅㅆ ㅈㅉㅊ ㅇㅎ
        let vowel: [UInt32] = [0, 1, 2, 3, 4, 1, 6, 3, 8, 9, 10, 10, 12, 13, 14, 10, 16, 17, 18, 20, 20]   // ㅐㅔ ㅒㅖ ㅙㅚㅞ ㅢㅣ
        // 받침 하나하나: 남는 받침과 뒤로 넘어가는 첫소리
        let stay: [UInt32] = [0, 1, 1, 1, 4, 4, 4, 7, 8, 1, 16, 8, 8, 8, 17, 8, 16, 17, 17, 7, 7, 21, 7, 7, 1, 7, 17, 7]
        let left: [UInt32] = [0, 0, 0, 1, 0, 4, 4, 0, 0, 8, 8, 8, 8, 8, 8, 8, 0, 0, 17, 0, 0, 0, 0, 0, 0, 0, 0, 0]
        let move: [Int] = [11, 0, 1, 9, 2, 12, 2, 3, 5, 0, 6, 7, 9, 16, 17, 5, 6, 7, 9, 9, 10, 11, 12, 14, 15, 16, 17, 11]
        let u = Array(s.precomposedStringWithCanonicalMapping.filter { !$0.isWhitespace }.unicodeScalars)
        func part(_ i: Int) -> (Int, Int, Int)? { u.indices.contains(i) && (0xAC00...0xD7A3).contains(u[i].value) ? { ($0 / 588, $0 % 588 / 28, $0 % 28) }(Int(u[i].value) - 0xAC00) : nil }
        var out: [UInt32] = [], carry: Int?
        for i in u.indices {
            guard let (a, b, c) = part(i) else { out += u[i].properties.lowercaseMapping.unicodeScalars.map(\.value); carry = nil; continue }
            out.append(0x1100 + first[carry ?? a]); out.append(0x1161 + vowel[b]); carry = nil
            if c > 0, c != 21, let next = part(i + 1), next.0 == 11 { carry = move[c]; if left[c] > 0 { out.append(0x11A7 + left[c]) } }
            else if c > 0 { out.append(0x11A7 + stay[c]) }
        }
        return out
    }

    /// 바꾸기·넣기·빼기 횟수. limit 을 넘으면 limit + 1
    static func gap(_ a: [UInt32], _ b: [UInt32], _ limit: Int) -> Int {
        if abs(a.count - b.count) > limit { return limit + 1 }
        var prev = Array(0...b.count)
        for i in 0..<a.count {
            var cur = [i + 1] + [Int](repeating: 0, count: b.count), low = i + 1
            for j in 0..<b.count {
                cur[j + 1] = min(prev[j] + (a[i] == b[j] ? 0 : 1), prev[j + 1] + 1, cur[j] + 1)
                low = min(low, cur[j + 1])
            }
            if low > limit { return limit + 1 }
            prev = cur
        }
        return prev[b.count]
    }

    /// lines 에서 words 의 낱말과 비슷하지만 다르게 적힌 말
    static func find(_ lines: [String], _ words: [String]) -> [Fix] {
        let exact = Set(words), folded = Set(words.map { $0.lowercased() })
        var singles = Set<String>(), pairs = Set<[String]>(), found: [Fix] = []
        for line in lines {
            let ns = line as NSString
            var last: NSRange?
            for m in token.matches(in: line, range: NSRange(location: 0, length: ns.length)) {
                let t = ns.substring(with: m.range)
                singles.insert(t)
                if let p = last, m.range.location == p.upperBound + 1, ns.character(at: p.upperBound) == 32 { pairs.insert([ns.substring(with: p), t]) }
                last = m.range
            }
        }
        func offer(_ from: String, _ to: String, _ gap: Int) {
            if from == to || exact.contains(from) || found.contains(where: { $0.from == from && $0.to == to }) { return }
            let low = from.lowercased()
            if folded.contains(low), low != to.lowercased() { return }      // 다른 낱말로 이미 알고 있는 말
            found.append(Fix(from: from, to: to, gap: gap))
        }
        let ones = singles.filter(korean).map(Array.init), twos = pairs.filter { korean($0[0]) && korean($0[1]) }.map { (Array($0[0]), Array($0[1])) }
        for word in words where korean(word) {
            let flat = word.filter { !$0.isWhitespace }, size = flat.count
            guard size >= 3 else { continue }
            let want = sounds(flat), limit = want.count <= 9 ? 1 : want.count <= 14 ? 2 : 3
            for t in ones where t.count >= size - 1 && !String(t).hasPrefix(flat) {
                var best: (Int, String)?
                for n in [size, size - 1, size + 1] where n >= 2 && t.count >= n && t.count - n <= 4 {    // 뒤에 조사보다 긴 말이 더 있으면 다른 낱말
                    let head = String(t.prefix(n)), d = gap(sounds(head), want, limit)
                    if d > 0, d <= limit, best.map({ d < $0.0 }) ?? true { best = (d, head) }
                }
                if let (d, head) = best { offer(head, word, d) }
            }
            for (a, b) in twos {
                let need = size - a.count
                guard need >= 1, b.count >= need else { continue }
                let rest = String(b.dropFirst(need))
                if !rest.isEmpty, !josa.contains(rest), !(rest.hasSuffix("요") && (rest.count == 1 || josa.contains(String(rest.dropLast())))) { continue }
                let head = String(b.prefix(need)), d = gap(sounds(String(a) + head), want, limit)
                if d <= limit { offer(String(a) + " " + head, word, d) }
            }
        }
        let latins = words.filter { !korean($0) && !$0.contains(" ") && $0.count >= 3 && $0.contains { $0.isASCII && $0.isLetter } }
        if !latins.isEmpty {
            var said = Set<String>()
            for line in lines { for m in english.matches(in: line, range: NSRange(location: 0, length: (line as NSString).length)) { said.insert((line as NSString).substring(with: m.range)) } }
            for word in latins {
                let low = word.lowercased(), limit = low.count < 5 ? 0 : low.count < 9 ? 1 : 2
                for t in said where abs(t.count - low.count) <= limit {
                    let tl = t.lowercased()
                    if tl == low { offer(t, word, 0) }
                    else if limit > 0, tl.first == low.first { let d = gap(sounds(tl), sounds(low), limit); if d <= limit { offer(t, word, d) } }
                }
            }
        }
        return found
    }

    /// 글마다 잘못 적힌 말을 단어장의 낱말로 바꾼다. 묻지 않고 바꾸므로 띄어쓰기나 대소문자만 다른 말, 소리가 같은 말만 바꾼다:
    /// ‘바로피겁’은 ‘바로픽업’으로 바꾸지만 ‘아이폰’은 단어장에 ‘아이콘’이 있어도 그대로 둔다. 영문은 사전에 없는 말(real 이 거짓)만 바꾼다.
    static func apply(_ lines: [String], _ words: [String], _ found: [Fix], real: (String) -> Bool) -> [String] {
        let known = words.flatMap { [$0, $0.filter { !$0.isWhitespace }] }
        let sure = found.filter { $0.gap == 0 || (korean($0.from) ? heard($0.from) == heard($0.to) : !real($0.from)) }
        var out = lines
        for (from, all) in Dictionary(grouping: sure, by: \.from).sorted(by: { ($0.key.count, $0.key) > ($1.key.count, $1.key) }) {
            let near = all.map(\.gap).min()!, best = all.filter { $0.gap == near }
            guard best.count == 1, let find = pattern(from) else { continue }       // 두 낱말과 똑같이 비슷하면 어느 쪽인지 모른다
            for i in out.indices where out[i].contains(from) {
                let ns = NSMutableString(string: out[i])
                for m in find.matches(in: out[i], range: NSRange(location: 0, length: ns.length)).reversed() {
                    let rest = ns.substring(from: m.range.location)
                    if known.contains(where: { $0.count >= from.count && rest.hasPrefix($0) }) { continue }     // 여기에는 이미 맞게 적혀 있다
                    ns.replaceCharacters(in: m.range, with: best[0].to)
                }
                out[i] = ns as String
            }
        }
        return out
    }

    /// 낱말의 앞머리에서만 찾고, 뒤에는 조사만 올 수 있다. 영문은 낱말 전체가 같을 때만
    private static func pattern(_ from: String) -> NSRegularExpression? {
        let e = NSRegularExpression.escapedPattern(for: from)
        return try? NSRegularExpression(pattern: korean(from) ? bound + e + tail : bound + e + "(?![0-9A-Za-z\(latin)])")
    }
}

#if canImport(UIKit)
extension Fixes {
    /// 받아쓴 글에 단어장을 쓴다.
    @MainActor static func tidy(_ segs: [Segment], _ words: [String]) async -> [Segment] {
        guard !words.isEmpty, !segs.isEmpty else { return segs }
        let texts = segs.map(\.text)
        let found = await Task.detached(priority: .userInitiated) { find(texts, words) }.value
        guard !found.isEmpty else { return segs }
        let book = UITextChecker()
        let fixed = apply(texts, words, found) { w in
            book.rangeOfMisspelledWord(in: w, range: NSRange(location: 0, length: (w as NSString).length), startingAt: 0, wrap: false, language: "en_US").location == NSNotFound
        }
        return zip(segs, fixed).map { var s = $0; s.text = $1; return s }
    }
}
#endif
