import Foundation
import FoundationModels

/// 물은 것에 맞는 기록과 그 안의 글을 고른다. 짧으면 전부, 길면 물은 말과 가까운 덩이부터 담는다.
enum Seek {
    struct Block { var r: Int, i: Int, text: String, head = "" }      // 몇째 기록의 몇째 덩이인가. 요약의 덩이는 i 가 음수이고 소제목을 갖는다

    static func parts(_ q: String, _ records: [RecordText], room: Int, before: String = "", now: Date = Date(), few: Int = 1400) -> [(RecordText, String)] {
        let records = dated(q, records, now)
        if records.reduce(0, { $0 + $1.text.count }) <= room { return records.filter { !$0.text.isEmpty }.map { ($0, $0.text) } }
        let all = records.enumerated().flatMap { blocks($0.element, $0.offset) }
        // "그건 누가 해?"처럼 앞말을 이어 묻는 것은 앞의 물음까지 넣어 찾는다
        let more = !before.isEmpty && (q.count < 9 || q.range(of: "^(그|이|저)(거|건|게|것|때|럼|래|중|분|사람|일|날)|^(그럼|그러면|또|더)", options: .regularExpression) != nil)
        let marks = scores(more ? before + " " + q : q, all, records.map(\.title)), top = marks.max() ?? 0
        var used = 0, keep: [Block] = []
        // 작은 AI는 읽을 것이 많으면 엉뚱한 대목으로 답하므로 가까운 덩이만 준다 (50분 회의에 열 가지를 물어, 2,400자를 주면 여섯, 1,300자를 주면 일곱을 맞혔고 두 배 빨랐다)
        let small = room < 10_000, floor = small ? top * 0.4 : 0, room = small ? few : room
        let order = top > 0 ? all.indices.filter { marks[$0] > 0 && marks[$0] >= floor }.sorted { marks[$0] != marks[$1] ? marks[$0] > marks[$1] : $0 < $1 } + (small ? [] : all.indices.filter { marks[$0] <= 0 })
                            : Digest.spread(Array(all.indices), max(3, room / 500))      // 아무 데도 없는 말이면 처음부터 끝까지 고루
        for k in order where used + all[k].text.count <= room { keep.append(all[k]); used += all[k].text.count }
        return Dictionary(grouping: keep, by: \.r).sorted { $0.key < $1.key }.map { r, l in (records[r], l.sorted { $0.i < $1.i }.map(\.text).joined(separator: "\n\n")) }
    }
    /// "어제 회의", "지난주", "12월 3일 녹음", "가장 최근 기록"처럼 언제의 기록인지 말했으면 그때의 기록만 남긴다. 그런 기록이 없으면 모두 둔다.
    /// 날짜는 회의 속의 말("24일까지 해요")일 수도 있어서, 날짜만으로는 거르지 않고 기록을 가리키는 말이 뒤따를 때만 거른다.
    static func dated(_ q: String, _ records: [RecordText], _ now: Date) -> [RecordText] {
        guard records.count > 1 else { return records }
        var cal = Calendar(identifier: .gregorian); cal.firstWeekday = 2; cal.timeZone = .current
        let today = cal.startOfDay(for: now)
        func day(_ n: Int) -> Date { cal.date(byAdding: .day, value: n, to: today)! }
        func span(_ c: Calendar.Component, _ back: Int) -> Range<Date> { let i = cal.dateInterval(of: c, for: cal.date(byAdding: c, value: -back, to: today)!)!; return i.start..<i.end }
        let thing = "[^.?!]{0,12}(회의|녹음|기록|수업|강의|미팅|통화|이야기|얘기|파일|보드|했|한 ?(거|것))"
        func has(_ p: String) -> Bool { q.range(of: p, options: .regularExpression) != nil }
        var want: Range<Date>?
        if has("그저께\(thing)|그제\(thing)") { want = day(-2)..<day(-1) } else if has("어제\(thing)") { want = day(-1)..<today } else if has("오늘\(thing)") { want = today..<day(1) }
        else if has("지난 ?주\(thing)") { want = span(.weekOfYear, 1) } else if has("이번 ?주\(thing)") { want = span(.weekOfYear, 0) }
        else if has("지난 ?달\(thing)") { want = span(.month, 1) } else if has("이번 ?달\(thing)") { want = span(.month, 0) }
        else if let m = q.firstMatch(of: /(\d{1,2}) ?월 ?(\d{1,2}) ?일/), let a = Int(m.1), let b = Int(m.2), has("일(에|자|의|날)?\(thing)") {
            // 해를 말하지 않으면 오늘까지에서 가장 가까운 그날
            for y in [0, 1] { if let d = cal.date(from: DateComponents(year: cal.component(.year, from: today) - y, month: a, day: b)), d <= today { want = d..<cal.date(byAdding: .day, value: 1, to: d)!; break } }
        }
        let f = DateFormatter(); f.calendar = cal; f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"
        if let want { let l = records.filter { f.date(from: String($0.date.prefix(10))).map(want.contains) ?? false }; return l.isEmpty ? records : l }
        if has("(가장|제일) ?(최근|마지막|나중)|(최근|마지막|방금|직전)(에|의)?\(thing)"), let last = records.max(by: { ($0.date, $0.made) < ($1.date, $1.made) }) { return [last] }
        return records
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
    static func isWhole(_ q: String) -> Bool { q.range(of: "요약|정리해|핵심|전체|(무슨|어떤) ?(이야기|얘기|내용|회의)|뭐에 ?대|줄로|결론", options: .regularExpression) != nil || isDecided(q) }
    /// "지난 회의에서 정한 것은 뭐야?"처럼, 무엇에 대해서인지 말하지 않고 정한 것을 모두 물었는가
    static func isDecided(_ q: String) -> Bool {
        let any: Set<String> = ["지난", "이번", "오늘", "어제", "그제", "그저", "최근", "마지", "방금", "가장", "제일", "우리", "모두", "전부", "회의", "녹음", "기록", "수업", "통화", "미팅", "정한", "정했", "정해", "결정", "합의", "사항", "내용"]
        return q.range(of: "정한|정했|정해진|결정|합의", options: .regularExpression) != nil && stems(q).allSatisfy { any.contains($0) || "것거게".contains($0.first!) || $0.first!.isNumber }
    }
    /// "몇 초"를 물었으면 "3초", "삼 초"를 찾는 글자 모양
    static func sized(_ q: String) -> String? {
        let same = ["개": "(개|가지|종)", "가": "(개|가지|종)", "명": "(명|사람|분|인)", "분": "(분|명|사람|시간)", "사": "(명|사람|분|인)", "번": "(번|회|차례)", "회": "(번|회|차례)", "시": "(시|분)", "일": "(일|주)", "주": "(주|일)", "달": "(달|개월|월)"]
        return q.firstMatch(of: /몇 ?([가-힣])/).map { "([0-9]|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무|일|이|삼|사|오|육|칠|팔|구|십|백|천|만) ?" + (same[String($0.1)] ?? String($0.1)) }
    }
    /// "몇 분"을 물었는데 "네 개"라고 하는 답은 다른 이야기다
    static func fits(_ a: String, _ q: String) -> Bool {
        if let sized = sized(q) { return a.range(of: sized, options: .regularExpression) != nil }
        if q.range(of: "(비용|가격|값|요금|회비|예산|[가-힣]료)[은는이가]? ?(얼마|몇)", options: .regularExpression) != nil { return a.range(of: "원|달러|엔|유로|위안|무료|공짜|만큼|[0-9일이삼사오육칠팔구십한두세네] ?(백|천|만|억)|퍼센트|%", options: .regularExpression) != nil }
        guard q.range(of: "언제|며칠", options: .regularExpression) != nil else { return true }
        return a.range(of: "[0-9]+ ?(월|일|시|분|초|년|주)|요일|오늘|내일|모레|어제|(이번|다음|지난) ?(주|달|해)|주말|월말|연말|아침|점심|저녁|오전|오후|밤|새벽|때|날|(?<![화표장측방])면[ ,]|뒤|후|전에|직전|이후|바로|먼저|나중|아직|미정", options: .regularExpression) != nil
    }
    /// 길게 베낀 말에서 물은 낱말이 가장 많이 나온 이웃한 두 문장
    static func core(_ text: String, _ q: String) -> String {
        let l = text.replacing(/(\[(\d+:)+\d+\] ?)?참석자 ?\d+: ?/, with: "").replacing(/([.!?])\s+/, with: { "\($0.1)\n" }).components(separatedBy: "\n").filter { !$0.isEmpty }, want = stems(q)
        guard l.count > 2 else { return l.joined(separator: " ") }
        let two = (0..<(l.count - 1)).map { l[$0] + " " + l[$0 + 1] }, marks = two.map { t in want.filter(t.contains).count }
        return two[marks.firstIndex(of: marks.max()!)!]
    }
    /// 물음에서 토씨가 붙은 이름말 가운데 읽은 글에 한 번도 나오지 않은 것
    static func strange(_ q: String, _ text: String) -> String? {
        let flat = text.filter { !$0.isWhitespace }
        return q.replacingOccurrences(of: ask, with: " ", options: .regularExpression).split(separator: " ").compactMap { $0.firstMatch(of: /^([가-힣A-Za-z0-9]{2,}?)(에는|에서|에게|한테|까지|부터|으로|은|는|이|가|을|를|의|에|도)[?.!]*$/).map { String($0.1) } }.first { !flat.contains($0) }
    }
    /// AI가 옮겨 적은 근거가 정말 답이 될 만한가: 읽은 글에 있는 말이고, 물은 말과 물은 것(몇 개, 언제)이 함께 들어 있다
    static func proves(_ e: String, _ q: String, _ text: String) -> Bool {
        let me = Digest.pairs(e), want = stems(q)
        guard e.count > 5, !want.isEmpty, Double(me.intersection(Digest.pairs(text)).count) >= Double(me.count) * 0.85, Double(want.filter(e.contains).count) >= Double(want.count) * 0.5 else { return false }
        if let sized = sized(q) { return e.range(of: sized, options: .regularExpression) != nil }
        return q.range(of: "언제|며칠|날짜|기한", options: .regularExpression) != nil && Digest.hasDate(e)
    }
    /// 묻는 말투일 뿐 찾을 말은 아닌 것
    private static let ask = "언제|어디|누구|누가|무엇|무슨|뭐(야|였|지|가|를)?|몇|얼마|어떻게|어떤|왜|까지|있(어|나|는|었)|했(어|나|지)|하기로|되(어|나)|됐(어|나)|인가|(알려|정리해|요약해|말해|설명해) ?(줘|주)|(이|그|저) ?(회의|녹음|기록|거|건|것)|(세|네|다섯|한|두) ?줄(로|만)?|[?!.,]"
    /// 물음에서 찾을 말만 남긴다: 두 글자 묶음과, 한 글자 낱말
    static func words(_ q: String) -> (Set<String>, Set<Character>) {
        let want = Digest.pairs(q.replacingOccurrences(of: ask, with: " ", options: .regularExpression)).union(q.split(separator: " ").reduce(into: Set<String>()) { s, w in if w.count == 1, w.first!.isNumber { s.insert(String(w)) } })
        // "북은", "값이"처럼 한 글자 낱말은 두 글자 묶음에 걸리지 않으므로 글자 그대로 찾는다
        let solo = Set(q.replacingOccurrences(of: ask, with: " ", options: .regularExpression).split(separator: " ").filter { $0.count == 1 || $0.count == 2 && "은는이가을를도의에".contains($0.last!) }.compactMap(\.first).filter { ("가"..."힣").contains($0) && !"이그저것거수때안못더좀해돼봐줘야요할될한된둘".contains($0) })
        return (want, solo)
    }
    /// 물음의 낱말마다 앞 두 글자. 토씨("회식은"의 "식은")가 걸리지 않게 하고, "몇 초가"처럼 세는 말은 뺀다
    static func stems(_ q: String) -> [String] {
        let (_, solo) = words(q)
        return q.replacingOccurrences(of: "몇 ?[^ ]+", with: " ", options: .regularExpression).replacingOccurrences(of: ask, with: " ", options: .regularExpression).split { " ?.!,".contains($0) }
            .filter { $0.count > 2 || $0.count == 2 && !solo.contains($0.first!) }.map { String($0.prefix(2)) }
    }
    /// 답을 찾지 못했을 때 보여 줄, 물은 말이 가장 많이 나온 문단의 자리 둘까지. 물은 말이 나온 적이 없으면 없다
    static func near(_ q: String, _ records: [RecordText]) -> [String] {
        let all = records.enumerated().flatMap { r, rec in Digest.pieces(rec.text, 700).enumerated().map { Block(r: r, i: $0.offset, text: $0.element) } }
        let (_, solo) = words(q), marks = scores(q, all, records.map(\.title)), want = stems(q)
        let hits = all.indices.filter { k in marks[k] > 0 && (want.contains(where: all[k].text.contains) || solo.contains(where: all[k].text.contains)) }.sorted { marks[$0] != marks[$1] ? marks[$0] > marks[$1] : $0 < $1 }
        return hits.prefix { marks[$0] >= marks[hits[0]] * 0.6 }.compactMap { k in all[k].text.firstMatch(of: /^\[([\d:]+)\]/).map { "[" + (records.count > 1 ? "기록 \(all[k].r + 1) " : "") + $0.1 + "]" } }.prefix(2).map { $0 }
    }
    /// 덩이마다 물은 말과 얼마나 가까운가. 드문 글자 묶음이 겹칠수록 크고, 언제·몇·남은 것처럼 묻는 것이 정해진 물음은 그런 말이 든 덩이를 더 친다.
    static func scores(_ q: String, _ all: [Block], _ titles: [String]) -> [Double] {
        let (want, solo) = words(q)
        let sets = all.map { Digest.pairs($0.text) }, rare = Digest.rarity(sets), names = titles.map(Digest.pairs)
        func has(_ p: String) -> Bool { q.range(of: p, options: .regularExpression) != nil }
        let lone = solo.map { c in (c, log(Double(all.count + 1) / Double(all.filter { $0.text.contains(c) }.count + 1))) }
        // "몇 초"를 물으면 "3초"나 "삼 초"가 든 덩이를 찾는다
        let sized = sized(q)
        let unit = log(Double(all.count + 1)), until = has("(언제|며칠|몇 ?[월일시]).*까지|마감|기한|끝나|끝내"), most = has("최대|몇 ?[가-힣]+ ?까지"), when = has("언제|며칠|날짜|기한|마감|일정"), many = has("몇|얼마|숫자|가격|개수"), open = has("정하지 ?못|미정|못 ?정|남은|안 ?정"), jobs = has("할 ?일|해야|맡"), whole = isWhole(q)
        return all.indices.map { k in
            let b = all[k], t = b.text
            var s = want.reduce(0) { $0 + (sets[k].contains($1) ? rare[$1] ?? 0 : 0) }
            for (c, w) in lone where t.contains(c) { s += w }
            if titles.count > 1 { s += 0.5 * Double(want.intersection(names[b.r]).count) }
            if when, Digest.hasDate(t) { s += unit * 1.5 }
            if until, t.range(of: "([0-9]+ ?(일|월|시|분)|(이번|다음) ?[주달]|요일|내일|모레|월말|연말) ?까지", options: .regularExpression) != nil { s += unit * 1.5 }
            if many, s > 0, t.range(of: "[0-9]|(한|두|세|네|다섯|여섯|일곱|여덟|아홉|열) ?(개|명|번|곳|줄|장|시간|달|주)", options: .regularExpression) != nil { s += unit * 0.5 }
            if let sized, s > 0, t.range(of: sized, options: .regularExpression) != nil { s += unit }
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
        let rows = q.firstMatch(of: /(\d+|두|세|네|다섯|여섯|일곱) ?(줄|가지|문장)/).flatMap { m in Int(m.1) ?? ["두": 2, "세": 3, "네": 4, "다섯": 5, "여섯": 6, "일곱": 7][String(m.1)] } ?? (Seek.isDecided(q) ? 3 : 1)
        let root = S(name: "Reply", properties: [.init(name: "evidence", description: "기록에서 [질문]의 답이 들어 있는 부분을 그대로 옮긴 것, 80자 안쪽", schema: word), .init(name: "answer", description: "물음에 바로 답하는 말, 존댓말로 \(rows > 1 ? "\(rows)줄, 줄마다 서로 다른 내용" : "한 문장에서 세 문장, 여럿이면 한 줄에 하나씩")", schema: word),
                                                 .init(name: "next", description: "이 답을 듣고 더 물어볼 만한 짧은 질문, 30자 안쪽", schema: S(arrayOf: word, minimumElements: 3, maximumElements: 3))])
        let past = before.suffix(1).map { "[앞 질문]\n\($0.q)\n[앞 답]\n\($0.a.prefix(300))\n\n" }.joined()
        func once(_ parts: [(RecordText, String)]) async throws -> Got {
            let from = parts.enumerated().map { i, p in (parts.count > 1 ? "[기록 \(i + 1): \(p.0.title), \(p.0.date.prefix(10))]\n" : "[기록: \(p.0.title), \(p.0.date.prefix(10))]\n") + bare(p.1) }.joined(separator: "\n\n")
            let c = try await ask("\(from)\n[기록 끝]\n\n\(past)[질문]\n\(q)\n\n위 기록에 있는 내용만으로 [질문]에 답하세요. 기록에 숫자나 날짜, 이름이 있으면 그대로 쓰세요. 기록에 답이 없으면 '\(Prompts.notFound)'라고만 쓰세요. '기록에 따르면' 같은 머리말은 쓰지 마세요.", GenerationSchema(root: root, dependencies: []), 500)
            let read = parts.map { "\($0.0.title) \($0.0.date) \($0.1)" }.joined(separator: " ")
            var got = Got(text: sound(tidy(try c.value(String.self, forProperty: "answer")), read), next: try c.value([String].self, forProperty: "next"), proof: (try? c.value(String.self, forProperty: "evidence")) ?? "")
            // 근거는 제대로 옮겨 적고도 답은 못 찾았다고 하는 일이 있다. 근거에 물은 것이 들어 있으면 그 말만 주고 한 문장으로 답하게 한다
            if got.text.isEmpty { if Seek.proves(got.proof, q, read) { got.text = try await short(got.proof) } }
            else if copied(got.text, read) { let s = (try? await short(got.text)) ?? ""; try Task.checkCancellation(); got.text = s.isEmpty || copied(s, read) ? Seek.core(got.text, q) : s }
            // 물은 낱말이 읽은 글에 한 번도 없으면 다른 이야기로 답했기 쉽다. 뜻이 같은 말인지 되물어 아니면 버린다
            if !got.text.isEmpty, let w = Seek.strange(q, read) {
                let said = got.proof.isEmpty ? got.text : got.proof
                if !Seek.fits(said, q) { got.text = "" } else if try await !same(w, said) { got.text = "" }
            }
            return got
        }
        /// 없다는 말, 물은 것과 단위가 다른 답, 글에 없는 수를 뺀다
        func sound(_ text: String, _ from: String) -> String { blank(text) || !Seek.fits(text, q) ? "" : honest(text, from + " " + q) }
        func short(_ said: String) async throws -> String {
            let c = try await ask("[기록의 말]\n\(bare(String(said.prefix(600))))\n\n[질문]\n\(q)\n\n[기록의 말]에 나온 대로 [질문]에 한 문장으로 답하세요. 숫자와 날짜는 그대로 쓰세요. 말한 사람이 확실하지 않다고 했으면 '확실하지 않지만'이라고 적으세요.", GenerationSchema(root: S(name: "Short", properties: [.init(name: "answer", schema: word)]), dependencies: []), 160)
            return sound(tidy(try c.value(String.self, forProperty: "answer")), said)
        }
        func same(_ w: String, _ said: String) async throws -> Bool {
            let c = try await ask("[질문]\n\(q)\n\n[말]\n\(bare(String(said.prefix(400))))\n\n[물은 것]\n\(w)\n\n[말]에 [물은 것]의 이야기가 나오나요? 낱말이 달라도 뜻이 같으면 나오는 것입니다.", GenerationSchema(root: S(name: "Same", properties: [.init(name: "same", description: "[말]에 [물은 것]의 이야기가 나오면 true, 다른 이야기면 false", schema: S(type: Bool.self))]), dependencies: []), 40)
            return try c.value(Bool.self, forProperty: "same")
        }
        var parts = parts, got = Got(), trouble: Error?
        // 요약이 없는 기록의 전체를 물으면 받아쓴 말 몇 토막으로는 답할 수 없으므로, 곳곳을 읽어 요점을 뽑은 뒤 답한다
        if Seek.isWhole(q), parts.count == 1, parts[0].0.summary.isEmpty, parts[0].0.text.count > 3000 {
            parts[0].1 = Digest.once(try await skim(parts[0].0.text, 6).0.flatMap(\.lines)).map { "- " + $0.text }.joined(separator: "\n")
        }
        // AI가 같은 말을 되풀이하다 길이 한도에 걸리면 답이 깨져 실패한다. 그때와, 못 찾았다고 할 때는 가장 가까운 대목 하나만 주고 한 번 더 묻는다
        do { got = try await once(parts) } catch { try Task.checkCancellation(); trouble = error }
        if got.text.isEmpty {
            let near = Seek.isWhole(q) ? parts : Seek.parts(q, parts.map(\.0), room: 2400, before: before.last?.q ?? "", few: 650)
            if trouble != nil || near.reduce(0, { $0 + $1.1.count }) < parts.reduce(0, { $0 + $1.1.count }) {
                do { got = try await once(near); trouble = nil } catch { try Task.checkCancellation(); if let trouble { throw trouble } }     // 기록 번호가 밀리지 않게 parts 는 그대로 둔다
            }
        }
        let next = follow(got.next, q, got.text, parts)
        if !got.text.isEmpty { return (marked(lean(got.text), parts), next) }
        let near = Seek.near(q, parts.map(\.0))
        return (Prompts.notFound + (near.isEmpty ? "" : " 비슷한 이야기는 여기에 나와요. " + near.joined(separator: " ")), next)
    }
    private struct Got { var text = "", next: [String] = [], proof = "" }
    /// 앞에 옮겨 적은 기록 이름과 날짜와 말한 사람, 바로 이어 되풀이한 말("강당 뒷문은 강당 뒷문은")을 뗀다
    static func tidy(_ text: String) -> String {
        text.replacing(/\[(기록[^\]\n]*|\d{4}-\d\d-\d\d)\] ?/, with: "").replacingOccurrences(of: "(?m)^ *(\\[(\\d+:)+\\d+\\] ?)?\\[?참석자 ?[0-9]+\\]? ?: *", with: "", options: .regularExpression).replacingOccurrences(of: "(.{6,40}?)( ?\\1)+", with: "$1", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
    }
    /// 답이 아니라 받아쓴 말을 길게 그대로 베꼈는가
    static func copied(_ text: String, _ from: String) -> Bool {
        let t = bare(text).filter { !$0.isWhitespace }
        return t.count >= 60 && from.filter { !$0.isWhitespace }.contains(t.prefix(30))
    }
    /// 이어서 물어볼 질문 셋. 물음이 아니거나 답을 되풀이한 것은 빼고, 모자라면 요약의 다른 주제로 채운다
    static func follow(_ l: [String], _ q: String, _ text: String, _ parts: [(RecordText, String)]) -> [String] {
        var out: [String] = []
        for raw in l {
            let x = raw.trimmingCharacters(in: CharacterSet(charactersIn: " \"'-•")), me = pairs(x)
            if (6...45).contains(x.count), x.hasSuffix("?"), like(me, pairs(q)) < 0.8, like(me, pairs(text)) < 0.6, !out.contains(where: { like(pairs($0), me) > 0.6 }) { out.append(x) }
        }
        // 여러 기록을 읽었으면 답이 나온 기록의 주제로만 채운다
        let me = pairs(text), near = parts.max { me.intersection(pairs($0.1)).count < me.intersection(pairs($1.1)).count }
        for h in outline(near?.0.summary ?? "").0.map(\.0) where out.count < 3 && like(pairs(h), pairs(q + text)) < 0.7 && h.count < 26 { out.append("‘\(h)’에서는 무슨 이야기를 했나요?") }
        return Array(out.prefix(3))
    }
    /// "찾지 못했어요"를 제 말로 바꿔 적은 짧은 답인가
    static func blank(_ text: String) -> Bool {
        text.contains(Prompts.notFound.dropLast()) || text.count < 60 && text.range(of: "(정보|내용|언급|답)(이|은|는|가)? ?(없습니다|없어요|나와 ?있지 ?않|찾을 ?수 ?없|확인되지 ?않|포함되(어 ?있)?지 ?않)|(나와|언급되어|적혀|나타나) ?있지 ?않|(기록|녹음)에(는|서는)? ?(없|나오지 ?않)|(기록|녹음|내용|정보)[^.]{0,8}(찾지|확인하지) ?못했", options: .regularExpression) != nil
    }
    /// 읽은 글에 없는 수를 말한 줄을 뺀다. "네 개"를 "4개"로, "삼 초"를 "3초"로 적은 것은 괜찮다. 모두 빠지면 빈 글이다
    static func honest(_ text: String, _ from: String) -> String {
        let known = counts(from).union([1])       // "한 번 더", "한 가지"는 말버릇이라 따지지 않는다
        return text.components(separatedBy: "\n").filter { counts($0.replacing(/^\s*\d+[.)]\s*/, with: "")).isSubset(of: known) }.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    }
    /// 글에 나온 수: 숫자, "네 개"나 "삼 초"처럼 세는 말 앞의 수
    static func counts(_ t: String) -> Set<Int> {
        let ours = ["한": 1, "두": 2, "세": 3, "네": 4, "다섯": 5, "여섯": 6, "일곱": 7, "여덟": 8, "아홉": 9, "열": 10], theirs = ["일": 1, "이": 2, "삼": 3, "사": 4, "오": 5, "육": 6, "칠": 7, "팔": 8, "구": 9, "십": 10]
        let t = t.replacing(/\[(\d+:)+\d+\]|참석자 ?\d+/, with: " ")      // 기록의 시각과 이름의 번호는 수가 아니다
        var out = Set(t.replacing(/(\d),(\d{3})/, with: { $0.1 + $0.2 }).matches(of: /\d+/).compactMap { Int($0.0) })
        for m in t.matches(of: /(?:^|[^가-힣])(한|두|세|네|다섯|여섯|일곱|여덟|아홉|열) ?(?:개|명|줄|번|곳|장|시간|달|주|가지|분|대|살|배|차례|건|단계|칸|쪽)/) { out.insert(ours[String(m.1)]!) }
        for m in t.matches(of: /(?:^|[^가-힣])(일|이|삼|사|오|육|칠|팔|구|십) ?(?:초|분|월|년|개월|주일|층|단계|퍼센트)/) { out.insert(theirs[String(m.1)]!) }
        return out
    }
    /// 받아쓴 말을 옮긴 "제가 알아볼게요"는 누구의 말인지 알 수 없으니, 그 자리에서 말한 사람의 이름으로 바꾼다
    static func named(_ one: String, _ text: String, _ mark: String) -> String {
        guard one.range(of: "(^|[ ,])(제가|내가|저는|나는)(?= )", options: .regularExpression) != nil, let at = text.range(of: mark + " "),
              let who = text[at.upperBound...].prefix(24).firstMatch(of: #/^([^:\n\[\]]{1,20}): /#).map({ String($0.1) }), let end = who.last else { return one }
        // 받침이 있으면 이·은, 없으면 가·는. 숫자는 읽는 소리로 가린다(영 일 삼 육 칠 팔)
        let shut = "가"..."힣" ~= end ? (Int(end.unicodeScalars.first!.value) - 0xAC00) % 28 > 0 : "013678".contains(end)
        return one.replacingOccurrences(of: "(^|[ ,])(제가|내가)(?= )", with: "$1\(who)\(shut ? "이" : "가")", options: .regularExpression)
            .replacingOccurrences(of: "(^|[ ,])(저는|나는)(?= )", with: "$1\(who)\(shut ? "은" : "는")", options: .regularExpression)
    }
    /// 앞 문장들에 나온 낱말만으로 된 문장, 곧 같은 말을 되풀이한 문장을 뺀다
    static func lean(_ text: String) -> String {
        let filler: Set<String> = ["제가", "내가", "저는", "나는", "해요", "했어요", "합니다", "했습니다", "입니다", "있습니다", "됩니다"]
        var seen = Set<String>()
        return text.components(separatedBy: "\n").compactMap { (line: String) -> String? in
            let all = sentences(line)
            let kept = all.filter { (s: String) -> Bool in
                let words = s.split { !$0.isLetter && !$0.isNumber }.map(String.init).filter { $0.count > 1 && !filler.contains($0) }
                let me = Set(words.map { String($0.prefix(2)) })
                defer { seen.formUnion(me) }
                return me.isEmpty || !me.isSubset(of: seen)
            }
            return kept.isEmpty && !all.isEmpty ? nil : kept.joined().trimmingCharacters(in: .whitespaces)
        }.joined(separator: "\n")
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
                var one = String(rest[..<end]).trimmingCharacters(in: .whitespaces); rest = rest[end...]
                let hits = finds.indices.compactMap { i in finds[i].find(one).map { (i, $0.mark, $0.share) } }.filter { $0.2 > 0.25 }
                var tag = ""
                if let h = hits.max(by: { $0.2 < $1.2 }) {
                    tag = parts.count > 1 ? "[기록 \(h.0 + 1) \(h.1.dropFirst())" : h.1
                    one = named(one, parts[h.0].0.text, h.1)
                }
                out += (out.isEmpty ? "" : " ") + one + (tag.isEmpty || tag == last ? "" : " " + tag)
                if !tag.isEmpty { last = tag }
            }
            return out
        }.joined(separator: "\n")
    }
}
