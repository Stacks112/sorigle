import Foundation
import FoundationModels
import NaturalLanguage

/// 이 기기의 작은 AI(Apple Intelligence)로 하는 요약.
/// 긴 글을 한 번에 시키면 앞부분만 보거나 쓰다가 끊기므로 잘게 나눠 시킨다: 글을 조각내 요점과 할 일을 뽑고, 묶음마다 소제목을 짓고, 핵심 요약을 따로 쓴다.
/// 작은 AI가 못하는 일(묶기, 고르기, 겹침 빼기, 시각 붙이기, 줄 세우기)은 모두 여기서 셈으로 한다.
enum Digest {
    struct Line: Codable { var text: String, kind: String, mark = "", part = 0, from = 0 }
    struct Job: Codable { var task: String, due: String, part = 0 }
    struct Piece: Codable { var topic: String, lines: [Line], jobs: [Job] }

    static let kinds = ["결정", "설명", "미정", "잡담"]
    /// 틀의 소제목 가운데 따로 만드는 것. 나머지는 요점마다 어느 소제목에 드는지 AI가 고른다
    static func isCore(_ h: String) -> Bool { ["한눈에", "요약", "개요"].contains(where: h.contains) }
    static func isJob(_ h: String) -> Bool { h.contains("할 일") }
    static func isQuiz(_ h: String) -> Bool { ["핵심 질문", "예상 문제", "답과 까닭"].contains(h) }
    static func labels(_ f: Form?) -> [String]? { f.map { $0.heads.filter { !isCore($0) && !isJob($0) && !isQuiz($0) } }.flatMap { $0.count < 2 ? nil : $0 } }     // 하나뿐이면 고를 것이 없다

    // MARK: 전체
    /// 요약한 글과, 이 기기의 AI가 읽지 못해 빠진 조각의 수를 돌려준다.
    static func make(_ text: String, doc: Bool, memo: String = "", refs: String = "", form: Form?, out: String, live: (@Sendable (String) async -> Void)? = nil) async throws -> (text: String, missed: Int) {
        let parts = cut(text), foreign = tongue(text) != "ko"
        var got: [Piece] = [], missed = 0
        for (i, p) in parts.enumerated() {
            try Task.checkCancellation()
            do { got.append(sift(try await read(p, many: parts.count > 4, foreign: foreign, doc: doc, refs: refs, form: form), p, i, foreign: foreign)) }
            catch is CancellationError { throw CancellationError() }
            catch {
                missed += 1; got.append(Piece(topic: "", lines: [], jobs: []))
                if missed == 3, i == 2 { missed = parts.count; break }      // 처음 셋이 모두 안 되면 나머지도 안 된다
            }
            await live?(got.filter { !$0.lines.isEmpty }.map { "## \($0.topic)\n" + $0.lines.map(row).joined(separator: "\n") }.joined(separator: "\n\n"))
        }
        if missed == parts.count { throw Trouble("이 기기의 AI가 지금은 답하지 못해요. 잠시 뒤에 다시 하거나, 구글의 무료 키를 넣고 해 주세요.") }
        guard got.contains(where: { !$0.lines.isEmpty }) else { throw Trouble("요약할 만한 내용을 찾지 못했어요. 글이 너무 짧지 않은지 확인해 주세요.") }
        return (try await write(got, parts, memo: memo, form: form, out: out), missed)
    }

    /// 조각에서 뽑은 것으로 요약을 쓴다.
    static func write(_ got: [Piece], _ parts: [String], memo: String, form: Form?, out: String) async throws -> String {
        let all = once(got.flatMap(\.lines))
        let jobs = pick(got.flatMap(\.jobs))
        let form = form.flatMap { $0.heads.isEmpty ? nil : $0 }, few = form?.id == "simple" ? 5 : 10
        var heads: [(String, [Line])] = []        // 이야기한 주제와 그 요점
        for g in groups(got.indices.filter { i in all.contains { $0.part == i } }, parts) {
            let mine = best(all.filter { g.contains($0.part) }, g.count > 1 ? 8 : 6)
            heads.append((g.count == 1 || form != nil ? got[g[0]].topic : (try? await name(mine)) ?? got[g[0]].topic, mine))
        }
        try Task.checkCancellation()
        let (title, core) = try await gist(heads, all, memo)
        var rows: [(String, String)] = [("# ", title)]       // 앞에 붙는 표시와 글
        func add(_ h: String, _ list: [(String, String)]) { rows.append(("## ", h)); rows += list.isEmpty ? [("- ", "없음")] : list }
        func todo() -> [(String, String)] { jobs.enumerated().map { ("\($0.offset + 1). ", "\($0.element.task) (\($0.element.due.isEmpty ? "미정" : "기한: " + $0.element.due))") } }
        if let form {
            let quiz = form.heads.contains(where: isQuiz) ? try await questions(spread(all, 24)) : []
            for h in form.heads {
                if isQuiz(h) { add(h, quiz.enumerated().map { ("\($0.offset + 1). ", h == "답과 까닭" ? $0.element.1 : $0.element.0) }) }
                else { add(h, isCore(h) ? core.map { ("- ", $0) } : isJob(h) ? todo() : best(all.filter { labels(form) == nil || $0.kind == h }, few).map { ("- ", $0.text + $0.mark) }) }
            }
        } else {
            add("핵심 요약", core.map { ("- ", $0) })
            for (h, l) in heads { add(h, l.map { ("- ", $0.text + $0.mark) }) }
            if !jobs.isEmpty { add("할 일", todo()) }
        }
        if out != "ko" { rows = try await turned(rows, out) }
        return rows.map { ($0.0 == "## " ? "\n" : "") + $0.0 + $0.1 }.joined(separator: "\n")
    }
    static func row(_ l: Line) -> String { "- " + l.text + l.mark }

    // MARK: AI에게 시키는 일
    /// 한 조각에서 주제, 요점, 할 일을 뽑는다.
    static func read(_ part: String, many: Bool, foreign: Bool, doc: Bool, refs: String, form: Form?) async throws -> Piece {
        let names = labels(form).map { $0 + ["잡담"] } ?? kinds
        typealias S = DynamicGenerationSchema
        let text = S(type: String.self)
        // 외국어 글은 한국어로 쓴 요점과 글자를 맞대 볼 수 없으므로, 몇째 문단에서 나왔는지 AI에게 묻는다
        let paras = foreign ? bare(part).components(separatedBy: "\n\n") : []
        let from: [S.Property] = foreign ? [.init(name: "paragraph", description: "이 내용이 나온 문단의 번호", schema: S(type: Int.self, guides: [.range(1...max(1, paras.count))]))] : []
        let line = S(name: "Point", properties: [.init(name: "kind", schema: S(name: "Kind", anyOf: names)), .init(name: "sentence", description: "'~함', '~임'으로 끝나는 한국어 한 문장", schema: text)] + from)
        let job = S(name: "Task", properties: [.init(name: "task", description: "무엇을 어떻게 할지 드러나는 짧은 말", schema: text), .init(name: "due", description: "말한 기한, 말하지 않았으면 '미정'", schema: text)])
        let root = S(name: "Notes", properties: [
            .init(name: "topic", description: "이 부분에서 다룬 주제 이름, 15자 안쪽", schema: text),
            .init(name: "points", description: "이 부분에서 나온 중요한 내용", schema: S(arrayOf: line, maximumElements: many ? 4 : 6)),
            .init(name: "tasks", description: "누군가 앞으로 하겠다고 하거나 부탁한 일, 없으면 빈 목록", schema: S(arrayOf: job, maximumElements: 2))])
        let what = form.map { "이 글은 \($0.what)입니다. \($0.how) 정리하려고 합니다. " } ?? ""
        let hint = refs.isEmpty ? "" : "\n\n[낱말의 뜻을 아는 데에만 쓸 참고 자료]\n\(refs.prefix(500))"
        let c = try await ask("아래는 \(doc ? "문서" : "녹음을 받아쓴 글")의 한 부분입니다. \(what)여기에 나온 중요한 내용을, 읽지 않은 사람도 알 수 있게 무엇이 어떻게 되는지 풀어 쓰세요. 말투를 그대로 옮기지 말고, 인사와 농담, 자리 이야기는 '잡담'으로 고르세요.\(foreign ? " 외국어 글이지만 답은 모두 한국어로 쓰세요." : "")\(hint)\n\n[글]\n\(foreign ? paras.enumerated().map { "(\($0.offset + 1)) \($0.element)" }.joined(separator: "\n\n") : bare(part))\n[글 끝]", GenerationSchema(root: root, dependencies: []), 900)
        return Piece(topic: try c.value(String.self, forProperty: "topic"),
                     lines: try c.value([GeneratedContent].self, forProperty: "points").map { Line(text: try $0.value(String.self, forProperty: "sentence"), kind: try $0.value(String.self, forProperty: "kind"), from: foreign ? try $0.value(Int.self, forProperty: "paragraph") : 0) },
                     jobs: try c.value([GeneratedContent].self, forProperty: "tasks").map { Job(task: try $0.value(String.self, forProperty: "task"), due: try $0.value(String.self, forProperty: "due")) })
    }

    private static func fields(_ p: String, _ list: [(String, String)], _ cap: Int) async throws -> [String] {
        let root = DynamicGenerationSchema(name: "Answer", properties: list.map { .init(name: $0.0, description: $0.1, schema: DynamicGenerationSchema(type: String.self)) })
        let c = try await ask(p, GenerationSchema(root: root, dependencies: []), cap)
        return try list.map { try c.value(String.self, forProperty: $0.0) }
    }
    private static func name(_ l: [Line]) async throws -> String {
        let s = try await fields("아래 내용을 아우르는 소제목을 지으세요.\n\n" + l.map { "- " + $0.text }.joined(separator: "\n"), [("heading", "무엇에 대한 내용인지 알 수 있는 명사, 12자 안쪽")], 60)[0]
        return clip(s, 30)
    }
    /// 배운 것을 묻는 문제와 그 답
    private static func questions(_ l: [Line]) async throws -> [(String, String)] {
        typealias S = DynamicGenerationSchema
        let one = S(name: "Question", properties: [.init(name: "question", description: "아래 내용으로 답할 수 있는 물음", schema: S(type: String.self)), .init(name: "answer", description: "답과 그 까닭 한 문장", schema: S(type: String.self))])
        let root = S(name: "Quiz", properties: [.init(name: "questions", schema: S(arrayOf: one, minimumElements: min(3, l.count), maximumElements: min(8, l.count)))])
        return try await ask("아래 내용을 배운 사람이 스스로 풀어 볼 문제와 답을 한국어로 지으세요. 서로 다른 것을 물으세요.\n\n" + l.map { "- " + $0.text }.joined(separator: "\n"), GenerationSchema(root: root, dependencies: []), 900)
            .value([GeneratedContent].self, forProperty: "questions").map { (try $0.value(String.self, forProperty: "question"), try $0.value(String.self, forProperty: "answer")) }
    }
    /// 제목과 핵심 요약. 다룬 것, 남은 것, 날짜를 따로 모아 주고 한 문장씩 쓰게 한다. 모인 것이 없으면 그 문장은 쓰지 않는다
    private static func gist(_ heads: [(String, [Line])], _ all: [Line], _ memo: String) async throws -> (String, [String]) {
        let open = all.filter(isOpen), when = all.filter { hasDate($0.text) }
        func list(_ l: [Line], _ n: Int) -> String { spread(l, n).map { "- " + $0.text }.joined(separator: "\n") }
        var p = "[다룬 것]\n" + heads.filter { !$0.1.isEmpty }.map { "- \($0.0): " + spread($0.1, 2).map(\.text).joined(separator: " / ") }.joined(separator: "\n")
        var want = [("covered", "[다룬 것]을 아울러 무엇을 이야기했는지 한 문장")]
        // 하나뿐이면 다시 쓰게 하지 않고 그대로 쓴다(다시 쓰면 뜻이 바뀌기도 한다)
        if open.count > 1 { p += "\n\n[정하지 못한 것]\n" + list(open, 4); want.append(("unresolved", "[정하지 못한 것]에 무엇이 남았는지 한 문장")) }
        if when.count > 1 { p += "\n\n[날짜]\n" + list(when, 5); want.append(("schedule", "[날짜]에 적힌 일정을 모은 한 문장")) }
        if !memo.isEmpty { p += "\n\n[사용자가 적은 메모]\n\(memo.prefix(400))" }
        var core = try await fields("아래는 이야기한 내용을 모은 것입니다. 읽지 않은 사람에게 핵심을 전하세요. 문장은 '~함', '~임'으로 끝내세요.\n\n" + p, want, 400).map(short)
        if open.count == 1 { core.insert(open[0].text, at: 1) }
        if when.count == 1, when[0].text != open.first?.text { core.append(when[0].text) }
        let title = try await fields("아래 내용에 어울리는 제목을 지으세요.\n\n" + (heads.count > 1 ? "" : core[0] + "\n") + heads.map { "- " + $0.0 }.joined(separator: "\n"), [("title", "무엇에 대한 이야기인지 알 수 있는 제목, 25자 안쪽")], 60)[0]
        return (clip(title, 40), core.filter { !$0.isEmpty })
    }
    /// 다 쓴 줄을 다른 말로 옮긴다. 시각 표시는 떼었다가 다시 붙인다.
    private static func turned(_ rows: [(String, String)], _ out: String) async throws -> [(String, String)] {
        let split = rows.map { r -> (String, String) in r.1.range(of: " \\[[^\\]]+\\]$", options: .regularExpression).map { (String(r.1[..<$0.lowerBound]), String(r.1[$0])) } ?? (r.1, "") }
        var done = rows
        for from in stride(from: 0, to: rows.count, by: 12) {
            let some = Array(split[from..<min(from + 12, rows.count)])
            let s = try await say(Prompts.trans(some.map(\.0), from: "ko", to: out), 1500)
            for (k, v) in Prompts.readRows(s, some.count) { done[from + k].1 = v.trimmingCharacters(in: .whitespaces) + some[k].1 }
        }
        return done
    }

    private static func ask(_ p: String, _ schema: GenerationSchema, _ cap: Int) async throws -> GeneratedContent {
        try await patient { try await LanguageModelSession(instructions: AI.system).respond(to: p, schema: schema, options: GenerationOptions(maximumResponseTokens: cap)).content }
    }
    private static func say(_ p: String, _ cap: Int) async throws -> String {
        try await patient { try await LanguageModelSession(instructions: AI.system).respond(to: p, options: GenerationOptions(maximumResponseTokens: cap)).content }
    }
    /// 앱이 뒤로 가면 기기가 AI를 잠시 막으므로 풀릴 때까지 기다리고, 그 밖의 까닭으로 못 하면 한 번만 더 한다.
    private static func patient<T>(_ run: () async throws -> T) async throws -> T {
        var tries = 0, waits = 0
        while true {
            do { return try await run() } catch {
                try Task.checkCancellation()
                if busy(error), waits < 40 { waits += 1; try await Task.sleep(for: .seconds(15)); continue }
                tries += 1
                if tries > 1 { throw error }
            }
        }
    }
    private static func busy(_ e: Error) -> Bool {
        if #available(iOS 27.0, macOS 27.0, *), let e = e as? LanguageModelError { if case .rateLimited = e { return true }; return false }
        if let e = e as? LanguageModelSession.GenerationError, case .rateLimited = e { return true }
        return false
    }

    // MARK: 셈으로 하는 일
    /// 조각 하나의 글자 수. 크게 하면 AI가 조각의 앞부분에서만 뽑는다(1시간 30분 회의로 견줘 2,400자보다 1,600자가 나았다)
    static let room = 1600
    /// 글을 문단 사이에서 조각낸다. 짧은 글도 주제를 나눌 수 있게 셋쯤으로 나눈다.
    static func cut(_ text: String) -> [String] {
        let room = min(Digest.room, max(450, text.count / 3 + 200))
        var parts: [String] = [], cur = ""
        for para in text.components(separatedBy: "\n\n") where !para.isEmpty {
            for p in para.count > room ? sliced(para, room) : [para] {
                if cur.count + p.count > room, !cur.isEmpty { parts.append(cur); cur = "" }
                cur += (cur.isEmpty ? "" : "\n\n") + p
            }
        }
        if cur.count < room / 5, let last = parts.popLast() { cur = last + "\n\n" + cur }      // 끝에 조금 남은 것은 앞에 붙인다
        if !cur.isEmpty { parts.append(cur) }
        return parts
    }
    /// 한 문단이 너무 길면 문장 사이에서 나누고, 나눈 것마다 그 문단의 시각을 붙인다.
    private static func sliced(_ para: String, _ room: Int) -> [String] {
        let mark = para.range(of: "^\\[(p\\.)?[0-9:]+\\] ", options: .regularExpression).map { String(para[$0]) } ?? ""
        var out: [String] = [], cur = ""
        for one in sentences(String(para.dropFirst(mark.count))) {
            var s = one
            while s.count > room { out.append(mark + s.prefix(room)); s = String(s.dropFirst(room)) }
            if cur.count + s.count > room, !cur.isEmpty { out.append(mark + cur); cur = "" }
            cur += s
        }
        return cur.isEmpty ? out : out + [mark + cur]
    }
    private static func sentences(_ s: String) -> [String] {
        let t = NLTokenizer(unit: .sentence); t.string = s
        return t.tokens(for: s.startIndex..<s.endIndex).map { String(s[$0]) }
    }
    static func bare(_ s: String) -> String { s.replacingOccurrences(of: "(?m)^\\[(p\\.)?[0-9:]+\\] ", with: "", options: .regularExpression) }
    /// 글이 어느 말로 되어 있는가. 요약은 늘 한국어로 쓰고, 다른 말로 달라고 하면 다 쓴 뒤에 옮긴다
    static func tongue(_ s: String) -> String {
        let n = NLLanguageRecognizer(); n.processString(String(bare(s).prefix(4000)))
        let c = n.dominantLanguage?.rawValue ?? "ko"
        return c.hasPrefix("zh") ? "zh" : c
    }

    /// 잡담과 묻는 말, 글에 없는 말을 빼고, 말끝을 다듬고, 나온 시각을 붙인다.
    static func sift(_ p: Piece, _ part: String, _ n: Int, foreign: Bool = false) -> Piece {
        let find = Finder(part), own = pairs(part)
        var out = Piece(topic: clip(p.topic, 30), lines: [], jobs: [])
        for l in p.lines where l.kind != "잡담" {
            let t = short(l.text), hit = foreign ? find.nth(l.from) : find.find(t)
            guard !t.hasSuffix("?"), t.count > 5, let hit, hit.share > 0.12 else { continue }
            out.lines.append(Line(text: t, kind: l.kind, mark: " " + hit.mark, part: n))
        }
        for j in p.jobs {
            var t = short(j.task); let due = pairs(j.due)
            if t.hasSuffix(" 필요") { t = String(t.dropLast(3)) } else if t.hasSuffix("함"), (t.split(separator: " ").last?.count ?? 0) > 2 { t = String(t.dropLast()) }      // "검토함" → "검토", "정함"은 그대로
            // 글에 없는 기한은 지어낸 것이다. ‘21일부터’는 기한이 아니다
            let when = hasDate(j.due) && !j.due.hasSuffix("부터") && (foreign || due.isSubset(of: own)) ? short(j.due).replacingOccurrences(of: "까지", with: "").trimmingCharacters(in: .whitespaces) : ""
            if !when.isEmpty { t = t.replacingOccurrences(of: when + "까지 ", with: "") }
            // ‘~있음’, ‘~됨’으로 끝나는 것은 할 일이 아니라 설명이다
            guard t.count > 5, !["?", "있음", "없음", "됨", "임"].contains(where: t.hasSuffix) else { continue }
            out.jobs.append(Job(task: t, due: when, part: n))
        }
        return out
    }
    static func isOpen(_ l: Line) -> Bool { l.kind == "미정" || l.text.range(of: "미정|정하지 못|정해지지|결정되지|(확인|논의|검토|정리|고민)(이|가)? ?(더 )?필요", options: .regularExpression) != nil }
    static func hasDate(_ s: String) -> Bool { s.range(of: "[0-9]+ ?(월|일)|요일|(이번|다음|지난) ?(주|달)|내일|모레|연말|월말", options: .regularExpression) != nil }

    /// 같은 말을 되풀이한 줄은 하나만 남긴다.
    static func once(_ l: [Line]) -> [Line] {
        var out: [Line] = [], sets: [Set<String>] = []
        for x in l { let s = pairs(x.text); if !sets.contains(where: { like($0, s) > 0.6 }) { out.append(x); sets.append(s) } }
        return out
    }
    static func like(_ a: Set<String>, _ b: Set<String>) -> Double { a.isEmpty || b.isEmpty ? 0 : Double(a.intersection(b).count) / Double(min(a.count, b.count)) }
    /// 너무 많으면 조각마다 고루 남긴다. 한 조각에서는 숫자가 있거나 정한 것·못 정한 것을 먼저, 되도록 다른 때에 나온 것을 고른다. 차례는 말한 차례 그대로.
    static func best(_ l: [Line], _ n: Int) -> [Line] {
        guard l.count > n else { return l }
        func worth(_ i: Int, _ seen: Set<String>) -> Int {
            (l[i].kind == "설명" ? 0 : 1) + (l[i].text.contains(where: \.isNumber) ? 1 : 0) + (isOpen(l[i]) ? 1 : 0) + (seen.contains(l[i].mark) ? 0 : 2) - (l[i].text.count < 18 ? 3 : 0)
        }
        var turn: [(Int, Int)] = []      // (그 조각에서 몇 번째로 고른 것인가, 자리)
        for (_, ids) in Dictionary(grouping: l.indices, by: { l[$0].part }) {
            var left = ids, seen: Set<String> = []
            while let i = left.max(by: { (worth($0, seen), -$0) < (worth($1, seen), -$1) }) { turn.append((ids.count - left.count, i)); seen.insert(l[i].mark); left.removeAll { $0 == i } }
        }
        return turn.sorted { $0 < $1 }.prefix(n).map(\.1).sorted().map { l[$0] }
    }
    /// 목록에서 고르게 n개
    static func spread<T>(_ l: [T], _ n: Int) -> [T] { l.count <= n ? l : (0..<n).map { l[$0 * l.count / n] } }
    /// 할 일은 기한을 말한 것을 먼저 챙기고, 나머지는 처음부터 끝까지 고루 열 개까지
    static func pick(_ l: [Job]) -> [Job] {
        var out: [Job] = [], sets: [Set<String>] = []
        for x in l.sorted(by: { ($0.due.isEmpty ? 1 : 0, $0.part) < ($1.due.isEmpty ? 1 : 0, $1.part) }) { let s = pairs(x.task); if !sets.contains(where: { like($0, s) > 0.6 }) { out.append(x); sets.append(s) } }
        let dated = Array(out.filter { !$0.due.isEmpty }.prefix(6)), rest = out.filter(\.due.isEmpty)
        return (dated + spread(rest, 10 - dated.count)).enumerated().sorted { ($0.element.part, $0.offset) < ($1.element.part, $1.offset) }.map(\.element)
    }

    /// 조각이 많으면 이웃하거나 같은 말을 하는 것끼리 묶어 여덟 묶음까지로 줄인다. 한 묶음은 조각 넷까지.
    static func groups(_ ids: [Int], _ parts: [String]) -> [[Int]] {
        var g = ids.map { [$0] }
        guard g.count > 8 else { return g }
        let sets = Dictionary(uniqueKeysWithValues: ids.map { ($0, pairs(bare(parts[$0]))) }), rare = rarity(Array(sets.values)), most = max(4, (ids.count + 7) / 8 + 1)
        func weight(_ s: Set<String>) -> Double { s.reduce(0) { $0 + (rare[$1] ?? 0) } }
        let size = sets.mapValues(weight)
        var near: [Int: [Int: Double]] = [:]
        for a in ids { for b in ids where b > a { near[a, default: [:]][b] = weight(sets[a]!.intersection(sets[b]!)) / sqrt(max(1, size[a]! * size[b]!)) + (b - a == 1 ? 0.08 : 0) } }
        while g.count > 8 {
            var top = (-1.0, 0, 0)
            for i in g.indices { for j in g.indices where j > i && g[i].count + g[j].count <= most {
                let v = g[i].reduce(0.0) { s, a in s + g[j].reduce(0) { $0 + near[min(a, $1)]![max(a, $1)]! } } / Double(g[i].count * g[j].count) - 0.01 * Double(g[i].count + g[j].count)
                if v > top.0 { top = (v, i, j) }
            } }
            guard top.0 > -1 else { break }
            g[top.1] = (g[top.1] + g[top.2]).sorted(); g.remove(at: top.2)
        }
        return g.sorted { $0[0] < $1[0] }
    }

    /// 글자 두 개씩의 묶음. 빈칸과 부호는 뺀다
    static func pairs(_ s: String) -> Set<String> {
        let c = Array(s.lowercased().filter { $0.isLetter || $0.isNumber })
        return c.count < 2 ? [] : Set((0..<c.count - 1).map { String(c[$0...$0 + 1]) })
    }
    static func rarity(_ sets: [Set<String>]) -> [String: Double] {
        var n: [String: Int] = [:]
        for s in sets { for x in s { n[x, default: 0] += 1 } }
        return n.mapValues { log(Double(sets.count + 1) / Double($0)) }
    }
    /// 문장이 글의 어느 문단에서 나왔는지 찾는다. 드문 글자 묶음이 많이 겹치는 문단이 그 자리다.
    struct Finder {
        private var marks: [String] = [], sets: [Set<String>] = [], rare: [String: Double] = [:]
        init(_ text: String) {
            for p in text.components(separatedBy: "\n\n") {
                guard p.hasPrefix("["), let e = p.firstIndex(of: "]") else { continue }
                marks.append(String(p[...e])); sets.append(Digest.pairs(String(p[p.index(after: e)...])))
            }
            rare = Digest.rarity(sets)
        }
        func nth(_ n: Int) -> (mark: String, share: Double)? { marks.indices.contains(n - 1) ? (marks[n - 1], 1) : nil }
        func find(_ s: String) -> (mark: String, share: Double)? {
            let want = Digest.pairs(s), none = log(Double(sets.count + 1)), all = want.reduce(0) { $0 + (rare[$1] ?? none) }
            guard all > 0 else { return nil }
            let got = sets.map { p in want.reduce(0) { $0 + (p.contains($1) ? rare[$1] ?? 0 : 0) } }
            guard let i = got.indices.max(by: { got[$0] < got[$1] }) else { return nil }
            return (marks[i], got[i] / all)
        }
    }

    static func clip(_ s: String, _ n: Int) -> String {
        let t = s.split(separator: "\n").first.map { $0.trimmingCharacters(in: CharacterSet(charactersIn: " \"'“”‘’#*.-")) } ?? ""
        guard t.count > n else { return t }
        let head = t.prefix(n)
        return String(head.lastIndex(of: " ").map { head[..<$0] } ?? head)
    }
    /// 말끝을 ‘~함’, ‘~임’으로 줄인다. ("추가됩니다." → "추가됨", "있어요" → "있음")
    static func short(_ s: String) -> String {
        // 말하다가 되풀이한 것("다음 주, 다음 주")은 한 번만 남긴다
        let all = s.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "([^,]{3,}?)(, ?\\1)+(?![가-힣0-9])", with: "$1", options: .regularExpression).replacingOccurrences(of: "([다요])\\. +(?=\\S)", with: "$1.\n", options: .regularExpression).components(separatedBy: "\n").filter { !$0.isEmpty }
        return all.map(ending).joined(separator: ". ")
    }
    private static func ending(_ s: String) -> String {
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: ".-• ")), c = Array(t)
        func swap(_ drop: Int, _ add: String) -> String { String(c.dropLast(drop)) + add }
        /// 뒤에서 drop 글자를 떼고 남은 끝 글자의 받침을 ㅁ으로 바꾼다. was: 그 글자의 받침이 이것일 때만 (0 없음, 4 ㄴ, 17 ㅂ)
        func close(_ drop: Int, _ was: UInt32) -> String? {
            guard c.count > drop, let u = c[c.count - drop - 1].unicodeScalars.first?.value, (0xAC00...0xD7A3).contains(u), (u - 0xAC00) % 28 == was, let v = Unicode.Scalar(u - was + 16) else { return nil }
            return String(c.dropLast(drop + 1)) + String(Character(v))
        }
        for ask in ["해 주세요", "해주세요", "해 달라", "해달라"] where t.hasSuffix(ask) { return swap(ask.count, " 필요") }
        if t.hasSuffix("습니다") { return swap(3, "음") }
        if t.hasSuffix("니다") { return close(2, 17) ?? t }
        if t.hasSuffix("이에요") { return swap(3, "임") }
        if t.hasSuffix("하세요") { return swap(3, "함") }
        if t.hasSuffix("해요") { return swap(2, "함") }
        if t.hasSuffix("돼요") || t.hasSuffix("되요") { return swap(2, "됨") }
        if t.hasSuffix("어요") || t.hasSuffix("아요"), c.count > 2, close(2, 0) == nil { return swap(2, "음") }
        if t.hasSuffix("는다") { return swap(2, "음") }
        if t.hasSuffix("다"), c.count > 1 { return close(1, 4) ?? close(1, 0) ?? (close(1, 8) == nil ? swap(1, "음") : t) }
        return t
    }
}
