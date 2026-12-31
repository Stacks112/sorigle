import Foundation
import FoundationModels

/// 물은 것에 맞는 기록과 그 안의 글을 고른다. 짧으면 전부, 길면 물은 말과 가까운 덩이부터 담는다.
enum Seek {
    struct Block { var r: Int, i: Int, text: String, head = "" }      // 몇째 기록의 몇째 덩이인가. 요약의 덩이는 i 가 음수이고 소제목을 갖는다

    static func parts(_ q: String, _ records: [RecordText], room: Int, before: String = "") -> [(RecordText, String)] {
        if records.reduce(0, { $0 + $1.text.count }) <= room { return records.filter { !$0.text.isEmpty }.map { ($0, $0.text) } }
        let all = records.enumerated().flatMap { blocks($0.element, $0.offset) }
        // "그건 누가 해?"처럼 앞말을 이어 묻는 것은 앞의 물음까지 넣어 찾는다
        let more = !before.isEmpty && (q.count < 9 || q.range(of: "^(그|이|저)(거|건|게|것|때|럼|래|중|분|사람|일|날)|^(그럼|그러면|또|더)", options: .regularExpression) != nil)
        let marks = scores(more ? before + " " + q : q, all, records.map(\.title)), top = marks.max() ?? 0
        var used = 0, keep: [Block] = []
        // 작은 AI는 읽을 것이 많으면 엉뚱한 대목으로 답하므로 가까운 덩이만 준다 (50분 회의에 열 가지를 물어, 2,400자를 주면 여섯, 1,300자를 주면 일곱을 맞혔고 두 배 빨랐다)
        let small = room < 10_000, floor = small ? top * 0.4 : 0, room = small ? 1400 : room
        let order = top > 0 ? all.indices.filter { marks[$0] > 0 && marks[$0] >= floor }.sorted { marks[$0] != marks[$1] ? marks[$0] > marks[$1] : $0 < $1 } + (small ? [] : all.indices.filter { marks[$0] <= 0 })
                            : Digest.spread(Array(all.indices), max(3, room / 500))      // 아무 데도 없는 말이면 처음부터 끝까지 고루
        for k in order where used + all[k].text.count <= room { keep.append(all[k]); used += all[k].text.count }
        return Dictionary(grouping: keep, by: \.r).sorted { $0.key < $1.key }.map { r, l in (records[r], l.sorted { $0.i < $1.i }.map(\.text).joined(separator: "\n\n")) }
    }
    /// 이웃한 문단을 500자쯤씩 한 덩이로 묶는다. 한 문장만 떼어 주면 무슨 이야기인지 알 수 없다. 요약은 소제목마다 한 덩이다.
    static func blocks(_ rec: RecordText, _ r: Int) -> [Block] {
        var out: [Block] = [], cur = ""
        let heads = rec.summary.components(separatedBy: "\n## ").filter { $0.contains("\n") }
        for (n, s) in heads.enumerated() { let h = s.prefix { $0 != "\n" }.trimmingCharacters(in: CharacterSet(charactersIn: "# ")); out.append(Block(r: r, i: n - heads.count, text: "(요약) " + String(s.prefix(900)).trimmingCharacters(in: .whitespacesAndNewlines), head: h)) }
        func close() { if !cur.isEmpty { out.append(Block(r: r, i: out.count, text: cur)); cur = "" } }
        for p in Digest.pieces(rec.text, 700) {
            if cur.count + p.count > 600 { close() }
            cur += (cur.isEmpty ? "" : "\n\n") + p
        }
        close()
        return out
    }
    /// 한 대목이 아니라 기록 전체를 두고 묻는가
    static func isWhole(_ q: String) -> Bool { q.range(of: "요약|정리해|핵심|전체|(무슨|어떤) ?(이야기|얘기|내용|회의)|뭐에 ?대|줄로|결론", options: .regularExpression) != nil }
    /// 덩이마다 물은 말과 얼마나 가까운가. 드문 글자 묶음이 겹칠수록 크고, 언제·몇·남은 것처럼 묻는 것이 정해진 물음은 그런 말이 든 덩이를 더 친다.
    static func scores(_ q: String, _ all: [Block], _ titles: [String]) -> [Double] {
        let ask = "언제|어디|누구|누가|무엇|무슨|뭐(야|였|지|가|를)?|몇|얼마|어떻게|어떤|왜|까지|있(어|나|는|었)|했(어|나|지)|하기로|되(어|나)|됐(어|나)|인가|(알려|정리해|요약해|말해|설명해) ?(줘|주)|(이|그|저) ?(회의|녹음|기록|거|건|것)|(세|네|다섯|한|두) ?줄(로|만)?|[?!.,]"
        let want = Digest.pairs(q.replacingOccurrences(of: ask, with: " ", options: .regularExpression)).union(q.split(separator: " ").reduce(into: Set<String>()) { s, w in if w.count == 1, w.first!.isNumber { s.insert(String(w)) } })
        let sets = all.map { Digest.pairs($0.text) }, rare = Digest.rarity(sets), names = titles.map(Digest.pairs)
        func has(_ p: String) -> Bool { q.range(of: p, options: .regularExpression) != nil }
        let unit = log(Double(all.count + 1)), until = has("(언제|며칠|몇 ?[월일시]).*까지|마감|기한|끝나|끝내"), most = has("최대|몇 ?[가-힣]+ ?까지"), when = has("언제|며칠|날짜|기한|마감|일정"), many = has("몇|얼마|숫자|가격|개수"), open = has("정하지 ?못|미정|못 ?정|남은|안 ?정"), jobs = has("할 ?일|해야|맡"), whole = isWhole(q)
        return all.indices.map { k in
            let b = all[k], t = b.text
            var s = want.reduce(0) { $0 + (sets[k].contains($1) ? rare[$1] ?? 0 : 0) }
            if titles.count > 1 { s += 0.5 * Double(want.intersection(names[b.r]).count) }
            if when, Digest.hasDate(t) { s += unit * 1.5 }
            if until, t.range(of: "([0-9]+ ?(일|월|시|분)|(이번|다음) ?[주달]|요일|내일|모레|월말|연말) ?까지", options: .regularExpression) != nil { s += unit * 1.5 }
            if many, s > 0, t.range(of: "[0-9]|(한|두|세|네|다섯|여섯|일곱|여덟|아홉|열) ?(개|명|번|곳|줄|장|시간|달|주)", options: .regularExpression) != nil { s += unit * 0.5 }
            if most, s > 0, t.range(of: "([0-9]+|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열) ?(개|명|번|곳|줄|장|시간|분|초|달|주) ?까지|최대 ?([0-9]|한|두|세|네|다섯|열)", options: .regularExpression) != nil { s += unit }
            if open, Digest.isOpen(.init(text: t, kind: "")) || t.range(of: "아직 ?(안|못|정|미)|나중에 ?(다시 )?(정|결정|논의|얘기|이야기)|(정|결정)(을|이|은)? ?(못|안) ?(했|됐|된|한)|고민(이|을|해|중)|정해야", options: .regularExpression) != nil { s += unit * 1.5 }
            if jobs, Digest.isJob(b.head) { s += unit * 4 }
            if whole, b.i < 0 { s += Digest.isCore(b.head) ? unit * 3 : unit * 2 }
            return s * (b.i < 0 ? 1.2 : 1)      // 같은 값이면 다듬은 글(요약)을 먼저
        }
    }
}

extension Digest {
    /// 문단으로 나누고, 너무 긴 문단은 문장 사이에서 나눈다.
    static func pieces(_ text: String, _ room: Int) -> [String] { text.components(separatedBy: "\n\n").filter { !$0.isEmpty }.flatMap { $0.count > room ? sliced($0, room) : [$0] } }

    /// 이 기기의 AI로 하는 답. 답이 들어 있는 말을 먼저 옮겨 적게 하면 엉뚱한 대목으로 답하는 일이 준다(열 물음에 여섯 → 일곱). 시각은 AI에게 맡기면 지어내므로, 문장마다 그 말이 나온 문단을 셈으로 찾아 붙인다.
    /// 돌려주는 것: (답, 이어서 물어볼 질문)
    static func answer(_ q: String, _ parts: [(RecordText, String)], before: [AI.Turn] = [], live: (@Sendable (String) async -> Void)? = nil) async throws -> (String, [String]) {
        typealias S = DynamicGenerationSchema
        let word = S(type: String.self)
        let rows = q.firstMatch(of: /(\d+|두|세|네|다섯|여섯|일곱) ?(줄|가지|문장)/).flatMap { m in Int(m.1) ?? ["두": 2, "세": 3, "네": 4, "다섯": 5, "여섯": 6, "일곱": 7][String(m.1)] } ?? 1
        let root = S(name: "Reply", properties: [.init(name: "evidence", description: "기록에서 [질문]의 답이 들어 있는 부분을 그대로 옮긴 것, 80자 안쪽", schema: word), .init(name: "answer", description: "물음에 바로 답하는 말, 존댓말로 \(rows > 1 ? "\(rows)줄, 줄마다 서로 다른 내용" : "한 문장에서 세 문장, 여럿이면 한 줄에 하나씩")", schema: word),
                                                 .init(name: "next", description: "이 답을 듣고 더 물어볼 만한 짧은 질문, 30자 안쪽", schema: S(arrayOf: word, minimumElements: 3, maximumElements: 3))])
        let past = before.suffix(1).map { "[앞 질문]\n\($0.q)\n[앞 답]\n\($0.a.prefix(300))\n\n" }.joined()
        var parts = parts
        // 요약이 없는 기록의 전체를 물으면 받아쓴 말 몇 토막으로는 답할 수 없으므로, 곳곳을 읽어 요점을 뽑은 뒤 답한다
        if Seek.isWhole(q), parts.count == 1, parts[0].0.summary.isEmpty, parts[0].0.text.count > 3000 {
            parts[0].1 = once(try await skim(parts[0].0.text, 6).0.flatMap(\.lines)).map { "- " + $0.text }.joined(separator: "\n")
        }
        let from = parts.enumerated().map { i, p in (parts.count > 1 ? "[기록 \(i + 1): \(p.0.title)]\n" : "[기록]\n") + bare(p.1) }.joined(separator: "\n\n")
        let c = try await ask("\(from)\n[기록 끝]\n\n\(past)[질문]\n\(q)\n\n위 기록에 있는 내용만으로 [질문]에 답하세요. 기록에 숫자나 날짜, 이름이 있으면 그대로 쓰세요. 기록에 답이 없으면 '\(Prompts.notFound)'라고만 쓰세요. '기록에 따르면' 같은 머리말은 쓰지 마세요.", GenerationSchema(root: root, dependencies: []), 500)
        let text = try c.value(String.self, forProperty: "answer").trimmingCharacters(in: .whitespacesAndNewlines)
        let next = follow(try c.value([String].self, forProperty: "next"), q, text, parts)
        if text.contains(Prompts.notFound.dropLast()) { return (Prompts.notFound, next) }
        return (marked(honest(text, parts.map { $0.0.text + $0.0.summary + $0.1 }.joined()), parts), next)
    }
    /// 이어서 물어볼 질문 셋. 물음이 아니거나 답을 되풀이한 것은 빼고, 모자라면 요약의 다른 주제로 채운다
    static func follow(_ l: [String], _ q: String, _ text: String, _ parts: [(RecordText, String)]) -> [String] {
        var out: [String] = []
        for raw in l {
            let x = raw.trimmingCharacters(in: CharacterSet(charactersIn: " \"'-•")), me = pairs(x)
            if (6...45).contains(x.count), x.hasSuffix("?"), like(me, pairs(q)) < 0.8, like(me, pairs(text)) < 0.6, !out.contains(where: { like(pairs($0), me) > 0.6 }) { out.append(x) }
        }
        for h in parts.flatMap({ outline($0.0.summary).0.map(\.0) }) where out.count < 3 && like(pairs(h), pairs(q + text)) < 0.7 && h.count < 26 { out.append("‘\(h)’에서는 무슨 이야기를 했나요?") }
        return Array(out.prefix(3))
    }
    /// 기록에 없는 수를 말한 문장을 뺀다. "네 개"를 "4개"로 적은 것은 괜찮다. 모두 빠지면 그대로 둔다
    static func honest(_ text: String, _ from: String) -> String {
        let flat = from.filter { !$0.isWhitespace && $0 != "," }, words = ["한", "두", "세", "네", "다섯", "여섯", "일곱", "여덟", "아홉", "열"]
        let lines = text.components(separatedBy: "\n").filter { line in
            line.filter { $0 != "," }.matches(of: /(\d+) ?([가-힣%])/).allSatisfy { m in
                let n = Int(m.1) ?? 0
                return flat.contains(m.1 + m.2) || (1...10).contains(n) && flat.contains(words[n - 1] + m.2)
            }
        }
        return lines.allSatisfy { $0.trimmingCharacters(in: .whitespaces).isEmpty } ? text : lines.joined(separator: "\n")
    }
    /// 답의 문장마다 그 말이 나온 자리를 붙인다. 뚜렷한 자리가 없으면 붙이지 않고, 앞 문장과 같은 자리는 되풀이하지 않는다.
    static func marked(_ text: String, _ parts: [(RecordText, String)]) -> String {
        let finds = parts.map { Digest.Finder($0.0.text) }
        var last = ""
        return text.replacingOccurrences(of: "(?m)^\\[?참석자 ?[0-9]+\\]? ?: *| ?\\[(기록 ?[0-9]+)?[ :0-9p.]*\\]", with: "", options: .regularExpression).components(separatedBy: "\n").map { line in
            guard line.count > 3 else { return line }
            var out = "", rest = line[...]
            while !rest.isEmpty {
                let end = rest.range(of: "(?<=[다요음함됨임까])[.!?]+( +|$)|(?<=[.!?]) +", options: .regularExpression)?.upperBound ?? rest.endIndex
                let one = String(rest[..<end]).trimmingCharacters(in: .whitespaces); rest = rest[end...]
                let hits = finds.indices.compactMap { i in finds[i].find(one).map { (i, $0.mark, $0.share) } }.filter { $0.2 > 0.25 }
                var tag = ""
                if let h = hits.max(by: { $0.2 < $1.2 }) { tag = parts.count > 1 ? "[기록 \(h.0 + 1) \(h.1.dropFirst())" : h.1 }
                out += (out.isEmpty ? "" : " ") + one + (tag.isEmpty || tag == last ? "" : " " + tag)
                if !tag.isEmpty { last = tag }
            }
            return out
        }.joined(separator: "\n")
    }
}
