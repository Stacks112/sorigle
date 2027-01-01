import Foundation
import FoundationModels
import NaturalLanguage

/// 이 기기의 작은 AI(Apple Intelligence)로 하는 요약.
/// 긴 글을 한 번에 시키면 앞부분만 보거나 쓰다가 끊기므로 잘게 나눠 시킨다: 글을 조각내 요점과 할 일을 뽑고, 묶음마다 소제목을 짓고, 핵심 요약을 따로 쓴다.
/// 작은 AI가 못하는 일(묶기, 고르기, 겹침 빼기, 시각 붙이기, 줄 세우기)은 모두 여기서 셈으로 한다.
enum Digest {
    struct Line: Codable { var text: String, kind: String, mark = "", part = 0, from = 0 }
    struct Job: Codable { var task: String, due: String, who = "", part = 0 }
    struct Piece: Codable { var topic: String, lines: [Line], jobs: [Job] }

    static let kinds = ["결정", "설명", "미정", "잡담"]
    /// 틀의 소제목 가운데 따로 만드는 것. 나머지는 요점마다 어느 소제목에 드는지 AI가 고른다
    static func isCore(_ h: String) -> Bool { ["한눈에", "요약", "개요"].contains(where: h.contains) }
    static func isJob(_ h: String) -> Bool { h.contains("할 일") }
    static func isQuiz(_ h: String) -> Bool { ["핵심 질문", "예상 문제", "답과 까닭"].contains(h) }
    static func labels(_ f: Form?) -> [String]? { f.map { $0.heads.filter { !isCore($0) && !isJob($0) && !isQuiz($0) } }.flatMap { $0.count < 2 ? nil : $0 } }     // 하나뿐이면 고를 것이 없다

    // MARK: 전체
    /// 요약한 글과 시간순 요약, 이 기기의 AI가 읽지 못해 빠진 조각의 수를 돌려준다. 오래 걸리는 것은 읽기이므로 한 번 읽어 둘 다 만든다.
    /// brief 가 거짓이면 시간순 요약만 만든다.
    static func make(_ text: String, doc: Bool, memo: String = "", refs: String = "", form: Form?, out: String, brief: Bool = true, live: (@Sendable (String) async -> Void)? = nil) async throws -> (text: String, flow: String, missed: Int) {
        let all = text, parts = cut(text), foreign = tongue(text) != "ko", little = parts.count < 3
        var got: [Piece] = [], missed = 0
        for (i, p) in parts.enumerated() {
            try Task.checkCancellation()
            do { got.append(sift(try await read(p, many: parts.count > 4, little: little, foreign: foreign, doc: doc, refs: refs, form: form), p, i, little: little, foreign: foreign)) }
            catch is CancellationError { throw CancellationError() }
            catch {
                missed += 1; got.append(Piece(topic: "", lines: [], jobs: []))
                if missed == 3, i == 2 { missed = parts.count; break }      // 처음 셋이 모두 안 되면 나머지도 안 된다
            }
            await live?(got.filter { !$0.lines.isEmpty }.map { "## \($0.topic)\n" + $0.lines.map(row).joined(separator: "\n") }.joined(separator: "\n\n"))
        }
        if missed == parts.count { throw Trouble("이 기기의 AI가 지금은 답하지 못해요. 잠시 뒤에 다시 하거나, 구글의 무료 키를 넣고 해 주세요.") }
        guard got.contains(where: { !$0.lines.isEmpty }) else { throw Trouble("요약할 만한 내용을 찾지 못했어요. 글이 너무 짧지 않은지 확인해 주세요.") }
        // 짧은 녹음은 할 일을 적어 두려는 것일 때가 많다. 말로 "~해야 돼"라고 한 것은 AI가 빠뜨려도 챙긴다
        if little, !doc, !foreign { for i in got.indices { got[i].jobs += duties(parts[i], beside: got[i].jobs, i) } }
        if !doc, !foreign { for i in got.indices { for k in got[i].jobs.indices where got[i].jobs[k].who.isEmpty { got[i].jobs[k].who = taker(got[i].jobs[k].task, parts[i]) } } }
        let text = brief ? try await write(got, parts, memo: memo, form: form, out: out) : ""
        do { return (foreign ? text : noon(text, all), foreign ? try await flow(got, parts, out: out) : noon(try await flow(got, parts, out: out), all), missed) }
        catch let e where brief && !(e is CancellationError) { return (foreign ? text : noon(text, all), "", missed) }      // 시간순 요약이 안 되어도 다 쓴 요약은 살린다
    }

    /// 이야기한 차례 그대로 적는 시간순 요약. 조각 하나가 작은 대목 하나이고, 이웃한 것끼리 묶어 큰 대목으로 삼는다. (모양은 Flow)
    static func flow(_ got: [Piece], _ parts: [String], out: String) async throws -> String {
        let all = once(got.flatMap(\.lines))
        var rows: [(String, String)] = [], used: [String] = []
        for (c, g) in chapters(got.indices.filter { i in all.contains { $0.part == i } }, parts).enumerated() {
            try Task.checkCancellation()
            let mine = all.filter { g.contains($0.part) }
            var top = g.count > 1 ? (try? await name(spread(mine, 10))) ?? "" : ""
            if top.isEmpty || used.contains(where: { like(pairs($0), pairs(top)) > 0.8 }) { top = got[g[0]].topic }      // 앞에 쓴 이름과 같으면 첫 작은 대목의 이름으로
            used.append(top)
            rows.append(("## \(Flow.number(c)) ", top))
            let star = mine.max { weight($0) < weight($1) }.flatMap { weight($0) > 0 ? $0.text : nil }
            for (k, i) in g.enumerated() {
                rows.append(("### \(Flow.number(c, k)) ", got[i].topic + (parts[i].range(of: "^\\[(p\\.)?[0-9:]+\\]", options: .regularExpression).map { " " + parts[i][$0] } ?? "")))
                rows += mine.filter { $0.part == i }.map { ($0.text == star ? "- ★ " : "- ", $0.text) }
            }
        }
        if out != "ko" { rows = try await turned(rows, out) }
        return rows.map { ($0.0.hasPrefix("## ") ? "\n" : "") + $0.0 + $0.1 }.joined(separator: "\n").trimmingCharacters(in: .newlines)
    }
    /// 정한 것, 날짜, 숫자, 남은 문제일수록 무겁다
    static func weight(_ l: Line) -> Int { (l.kind == "결정" ? 1 : 0) + (hasDate(l.text) ? 2 : 0) + (l.text.contains(where: \.isNumber) ? 1 : 0) + (isOpen(l) ? 1 : 0) }

    /// 조각에서 뽑은 것으로 요약을 쓴다.
    static func write(_ got: [Piece], _ parts: [String], memo: String, form: Form?, out: String) async throws -> String {
        let said = parts.count < 3 ? parts.joined(separator: "\n") : ""
        let jobs = pick(got.flatMap(\.jobs))
        let all = once(got.flatMap(\.lines).filter { !settled($0, jobs) && !groundless($0, said) }).map { l in var l = l; l.text = ahead(l.text, said); return l }
        let form = form.flatMap { $0.heads.isEmpty ? nil : $0 }, few = form?.id == "simple" ? 5 : 10
        let heads = try await headed(got, parts, all, plain: form != nil)        // 이야기한 주제와 그 요점
        try Task.checkCancellation()
        let (title, points) = try await gist(heads, all, memo), core = points.map { ahead($0, said) }
        var rows: [(String, String)] = [("# ", title)]       // 앞에 붙는 표시와 글
        func add(_ h: String, _ list: [(String, String)]) { rows.append(("## ", h)); rows += list.isEmpty ? [("- ", "없음")] : list }
        func todo() -> [(String, String)] { jobs.enumerated().map { ("\($0.offset + 1). ", "\($0.element.task) (\(tail($0.element)))") } }
        if let form {
            let quiz = form.heads.contains(where: isQuiz) ? try await questions(spread(all, 24)) : []
            for h in form.heads {
                if isQuiz(h) { add(h, quiz.enumerated().map { ("\($0.offset + 1). ", h == "답과 까닭" ? $0.element.1 : $0.element.0) }) }
                else { add(h, isCore(h) ? core.map { ("- ", $0) } : isJob(h) ? todo() : best(all.filter { labels(form) == nil || $0.kind == h }, few).map { ("- ", $0.text + $0.mark) }) }
            }
        } else {
            add("핵심 요약", core.map { ("- ", $0) })
            for (h, l) in heads { add(h, l.map { ("- ", $0.text + $0.mark) }) }
            if parts.count < 3, jobs.count > 1 { rows.insert(("- ", "할 일 \(jobs.count)가지: " + jobs.prefix(5).map { bareJob($0.task) }.joined(separator: ", ") + (jobs.count > 5 ? " 등" : "")), at: 2 + core.count) }
            if !jobs.isEmpty { add("할 일", todo()) }
        }
        if out != "ko" { rows = try await turned(rows, out) }
        return rows.map { ($0.0 == "## " ? "\n" : "") + $0.0 + $0.1 }.joined(separator: "\n")
    }
    /// 요점을 주제로 묶고 이름을 짓는다. plain 이면 이름을 새로 짓지 않고 첫 요점이 나온 조각의 주제를 쓴다
    static func headed(_ got: [Piece], _ parts: [String], _ all: [Line], plain: Bool) async throws -> [(String, [Line])] {
        var heads: [(String, [Line])] = []
        for g in topics(all, parts) {
            try Task.checkCancellation()
            let mine = best(g, 6), first = got[g[0].part].topic
            heads.append((plain || parts.count == 1 && fits(first, mine, []) ? first : (try? await name(mine, not: heads.map(\.0))) ?? first, mine))
        }
        return heads
    }
    static func row(_ l: Line) -> String { "- " + l.text + l.mark }
    /// 할 일 끝의 괄호 안: 맡은 쪽과 기한. 둘 다 말하지 않았으면 미정
    static func tail(_ j: Job) -> String { let l = [j.who, j.due.isEmpty ? "" : "기한: " + j.due].filter { !$0.isEmpty }; return l.isEmpty ? "미정" : l.joined(separator: ", ") }

    // MARK: AI에게 시키는 일
    /// 한 조각에서 주제, 요점, 할 일을 뽑는다.
    static func read(_ part: String, many: Bool, little: Bool = false, foreign: Bool, doc: Bool, refs: String, form: Form?) async throws -> Piece {
        let names = labels(form).map { $0 + ["잡담"] } ?? kinds
        typealias S = DynamicGenerationSchema
        let text = S(type: String.self)
        // 외국어 글은 한국어로 쓴 요점과 글자를 맞대 볼 수 없으므로, 몇째 문단에서 나왔는지 AI에게 묻는다
        let paras = foreign ? bare(part).components(separatedBy: "\n\n") : []
        let from: [S.Property] = foreign ? [.init(name: "paragraph", description: "이 내용이 나온 문단의 번호", schema: S(type: Int.self, guides: [.range(1...max(1, paras.count))]))] : []
        let line = S(name: "Point", properties: [.init(name: "kind", schema: S(name: "Kind", anyOf: names)), .init(name: "sentence", description: "'~함', '~임'으로 끝나는 한국어 한 문장", schema: text)] + from)
        let job = S(name: "Task", properties: [.init(name: "task", description: "무엇을 어떻게 할지 드러나는 짧은 말", schema: text), .init(name: "who", description: "그 일을 하기로 했거나 부탁받은 사람 또는 팀의 이름, 글에 나오지 않으면 '미정'", schema: text), .init(name: "due", description: "말한 기한, 말하지 않았으면 '미정'", schema: text)])
        let root = S(name: "Notes", properties: [
            .init(name: "topic", description: "이 부분에서 다룬 주제 이름, 15자 안쪽", schema: text),
            .init(name: "points", description: "이 부분에서 나온 중요한 내용", schema: S(arrayOf: line, maximumElements: many ? 4 : 6)),
            .init(name: "tasks", description: "누군가 앞으로 하겠다고 하거나 부탁한 일, 없으면 빈 목록", schema: S(arrayOf: job, maximumElements: little ? 6 : 2))])
        let what = form.map { "이 글은 \($0.what)입니다. \($0.how) 정리하려고 합니다. " } ?? ""
        let hint = refs.isEmpty ? "" : "\n\n[낱말의 뜻을 아는 데에만 쓸 참고 자료]\n\(refs.prefix(500))"
        let c = try await ask("아래는 \(doc ? "문서" : "녹음을 받아쓴 글")의 한 부분입니다. \(what)여기에 나온 중요한 내용을, 읽지 않은 사람도 알 수 있게 무엇이 어떻게 되는지 풀어 쓰세요. 말투를 그대로 옮기지 말고, 인사와 농담, 자리 이야기는 '잡담'으로 고르세요.\(little ? " 한 사람이 여러 가지를 말했으면 하나씩 나눠 모두 적고, 아직 하지 않은 일은 '~할 예정임'으로 쓰세요." : "")\(foreign ? " 외국어 글이지만 답은 모두 한국어로 쓰세요." : "")\(hint)\n\n[글]\n\(foreign ? paras.enumerated().map { "(\($0.offset + 1)) \($0.element)" }.joined(separator: "\n\n") : bare(part))\n[글 끝]", GenerationSchema(root: root, dependencies: []), 900)
        return Piece(topic: try c.value(String.self, forProperty: "topic"),
                     lines: try c.value([GeneratedContent].self, forProperty: "points").map { Line(text: try $0.value(String.self, forProperty: "sentence"), kind: try $0.value(String.self, forProperty: "kind"), from: foreign ? try $0.value(Int.self, forProperty: "paragraph") : 0) },
                     jobs: try c.value([GeneratedContent].self, forProperty: "tasks").map { Job(task: try $0.value(String.self, forProperty: "task"), due: try $0.value(String.self, forProperty: "due"), who: try $0.value(String.self, forProperty: "who")) })
    }

    static func fields(_ p: String, _ list: [(String, String)], _ cap: Int, as role: String = AI.system) async throws -> [String] {
        let root = DynamicGenerationSchema(name: "Answer", properties: list.map { .init(name: $0.0, description: $0.1, schema: DynamicGenerationSchema(type: String.self)) })
        let c = try await ask(p, GenerationSchema(root: root, dependencies: []), cap, as: role)
        return try list.map { try c.value(String.self, forProperty: $0.0) }
    }
    /// 어느 이야기에나 붙는 말. 이것만으로 된 이름은 무엇에 대한 것인지 알려 주지 못한다
    static let vague = "기능|개선|사항|방안|계획|논의|회의|핵심|내용|관리|변경|작업|진행|관련|일정|정리|주요|전반|시스템|통신|시각화|검토|결정|설정|방식|및|의|을|를|과|와| "
    /// 소제목. 요점에 나온 말로 되어 있고 앞에 쓴 것과 다른지 확인해서, 아니면 한 번 더 묻는다
    static func fits(_ s: String, _ l: [Line], _ used: [String]) -> Bool {
        let own = pairs(s.replacingOccurrences(of: vague, with: "", options: .regularExpression))
        return s.count <= 22 && !s.contains(",") && !own.isEmpty && like(own, l.reduce(into: []) { $0.formUnion(pairs($1.text)) }) > 0.6 && !used.contains { like(pairs($0), pairs(s)) > 0.8 }
    }
    private static func name(_ l: [Line], not used: [String] = []) async throws -> String {
        let list = l.map { "- " + $0.text }.joined(separator: "\n")
        let s = clip(try await fields("아래는 회의록의 한 대목입니다. 이 대목에 붙일 소제목을 지으세요. 여러 문장이 함께 다루는 것의 이름을 내용에 나온 낱말로 쓰고, '개선'이나 '방안' 같은 말은 붙이지 마세요.\n\n" + list, [("heading", "'주차 자리 배정', '회비 걷는 방법'처럼 무엇의 무엇인지 드러나는 명사구")], 60)[0], 30)
        guard !fits(s, l, used) else { return s }
        let t = clip(try await fields("아래 내용에서 가장 많이 다룬 것의 이름을, 내용에 나온 낱말로 적으세요. '기능 개선'처럼 어디에나 붙는 이름은 안 됩니다.\n\n" + list, [("heading", "내용에 나온 낱말로 된 명사 두세 낱말")], 60)[0], 30)
        return fits(t, l, used) || (t.count < s.count && s.count > 22) ? t : s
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
        // 주제가 많으면 AI는 소제목을 줄줄이 옮겨 적는다. 낱말만 고르게 하고 문장은 여기서 짠다
        let wide = heads.count > 4 ? try? await scope(p) : nil
        try Task.checkCancellation()
        var want = wide == nil ? [("covered", "[다룬 것]을 아울러 무엇을 이야기했는지 한 문장")] : []
        // 하나뿐이면 다시 쓰게 하지 않고 그대로 쓴다(다시 쓰면 뜻이 바뀌기도 한다)
        if open.count > 1 { p += "\n\n[정하지 못한 것]\n" + list(open, 4); want.append(("unresolved", "[정하지 못한 것]에 무엇이 남았는지 한 문장")) }
        if when.count > 1 { p += "\n\n[날짜]\n" + list(when, 5); want.append(("schedule", "[날짜]에 적힌 일정을 모은 한 문장")) }
        if !memo.isEmpty { p += "\n\n[사용자가 적은 메모]\n\(memo.prefix(400))" }
        var core = want.isEmpty ? [] : try await fields("아래는 이야기한 내용을 모은 것입니다. 읽지 않은 사람에게 핵심을 전하세요. 문장은 '~함', '~임'으로 끝내세요.\n\n" + p, want, 400).map { short($0.replacingOccurrences(of: "^[^:.,]{2,40}: +", with: "", options: .regularExpression)) }
        if let wide { core.insert(wide, at: 0) }
        if open.count == 1 { core.insert(open[0].text, at: 1) }
        if when.count == 1, when[0].text != open.first?.text { core.append(when[0].text) }
        let often = often(all), names = heads.map(\.0)
        var title = ""
        for _ in 0..<2 where title.isEmpty {
            let t = try await fields("아래 내용에 어울리는 제목을 지으세요.\n\n" + (heads.count > 1 ? "" : core[0] + "\n") + names.map { "- " + $0 }.joined(separator: "\n") + (often.count > 1 ? "\n\n[자주 나온 말]\n" + often.joined(separator: ", ") : ""), [("title", "무엇에 대한 이야기인지 알 수 있는 제목, 25자 안쪽")], 60, as: namer)[0]
                .replacingOccurrences(of: "^(회의록|회의|제목|요약) ?[:：] ?", with: "", options: .regularExpression)
            if about(t, names, all) { title = t }
        }
        if title.isEmpty { title = heads.sorted { $0.1.count > $1.1.count }.prefix(2).map(\.0).joined(separator: ", ") }
        return (clip(title, 40), once(core.filter { !$0.isEmpty }))
    }
    /// 핵심 요약에서 거의 같은 말을 되풀이한 문장은 자세한 쪽 하나만 남긴다
    static func once(_ all: [String]) -> [String] {
        var out: [String] = []
        for s in all {
            if let i = out.firstIndex(where: { like(pairs($0), pairs(s)) > 0.75 }) { if s.count > out[i].count { out[i] = s } } else { out.append(s) }
        }
        return out
    }
    /// 이야기한 것을 "가, 나, 다 등 무엇을 다룸"으로 적는다
    private static func scope(_ p: String) async throws -> String? {
        typealias S = DynamicGenerationSchema
        let root = S(name: "Scope", properties: [.init(name: "whole", description: "이 자리에서 다룬 일 전체를 부르는 이름, 15자 안쪽의 명사", schema: S(type: String.self)), .init(name: "items", description: "그 안에서 살핀 서로 다른 것, 10자 안쪽의 명사", schema: S(arrayOf: S(type: String.self), minimumElements: 4, maximumElements: 5))])
        let c = try await ask("아래는 한 자리에서 이야기한 내용입니다.\n\n" + p, GenerationSchema(root: root, dependencies: []), 200, as: namer), whole = try c.value(String.self, forProperty: "whole")
        return covered(like(apart(whole), pairs(p)) > 0.6 ? whole : "", try c.value([String].self, forProperty: "items"))
    }
    /// 요점 여럿에 나온 낱말. 이야기의 중심을 놓치지 않게 제목을 지을 때 함께 준다
    static func often(_ l: [Line]) -> [String] {
        var n: [String: Int] = [:]
        for x in l {
            n.merge(Set(x.text.components(separatedBy: CharacterSet.letters.inverted).map { $0.count > 2 ? $0.replacingOccurrences(of: "(에서|에게|으로|은|는|이|가|을|를|의|에|로|과|와|도|만)$", with: "", options: .regularExpression) : $0 }
                .filter { $0.count > 1 && $0.range(of: "^(\(vague)|기존|현재|새로|이번|다음|경우|추가|표시|확인|필요|예정|통해|위해|대한|관한|있음|없음)$|(함|됨|임|음|할|한|된|될|하는|되는|있는|하고|되고|하여|되어|하며|되며|해야|하기)$", options: .regularExpression) == nil }).map { ($0, 1) }, uniquingKeysWith: +)
        }
        return n.filter { $0.value > max(2, l.count / 12) }.sorted { ($1.value, $0.key) < ($0.value, $1.key) }.prefix(5).map(\.key)
    }
    /// 제목이 이야기한 내용에 나온 말로 되어 있는가. 낱말만 늘어놓은 것도 제목이 아니다
    static func about(_ s: String, _ heads: [String], _ l: [Line]) -> Bool {
        let own = apart(s.replacingOccurrences(of: vague, with: " ", options: .regularExpression))
        return !own.isEmpty && s.filter({ $0 == "," }).count < 2 && like(own, (heads + l.map(\.text)).reduce(into: []) { $0.formUnion(pairs($1)) }) > 0.6
    }
    /// 낱말마다 따로 본 글자 짝. 낱말 사이를 붙이면 새로 지은 이름이 내용에 없는 것처럼 보인다
    static func apart(_ s: String) -> Set<String> { s.split(separator: " ").reduce(into: []) { $0.formUnion(pairs(String($1))) } }
    /// 겹치거나 전체 이름과 같은 것은 빼고 문장으로 잇는다. 셋이 안 되면 짜지 않는다
    static func covered(_ whole: String, _ items: [String]) -> String? {
        let w = clip(whole, 24)
        var out: [String] = []
        for x in items.map({ clip($0, 20) }) where x.count > 1 && !(out + [w]).contains(where: { like(pairs($0), pairs(x)) > 0.8 }) { out.append(x) }
        guard out.count > 2 else { return nil }
        guard w.count > 1, let u = w.unicodeScalars.last?.value else { return out.joined(separator: ", ") + " 등을 다룸" }
        return out.joined(separator: ", ") + " 등 " + w + ((0xAC00...0xD7A3).contains(u) && (u - 0xAC00) % 28 == 0 ? "를" : "을") + " 다룸"
    }
    /// 다 쓴 줄을 다른 말로 옮긴다. 시각 표시는 떼었다가 다시 붙인다.
    static func turned(_ rows: [(String, String)], _ out: String) async throws -> [(String, String)] {
        let split = rows.map { r -> (String, String) in r.1.range(of: " \\[[^\\]]+\\]$", options: .regularExpression).map { (String(r.1[..<$0.lowerBound]), String(r.1[$0])) } ?? (r.1, "") }
        var done = rows
        for from in stride(from: 0, to: rows.count, by: 12) {
            let some = Array(split[from..<min(from + 12, rows.count)])
            let s = try await say(Prompts.trans(some.map(\.0), from: "ko", to: out), 1500)
            for (k, v) in Prompts.readRows(s, some.count) { done[from + k].1 = v.trimmingCharacters(in: .whitespaces) + some[k].1 }
        }
        return done
    }

    /// 이름을 지을 때의 지시문. 여느 지시문의 "회의나 통화 녹음"은 이야기한 내용이 아닌데도 제목으로 새어 나온다
    static let namer = "당신은 글의 이름을 짓는 한국어 편집자입니다. 글에 나온 말로 짓고, 글에 없는 말은 쓰지 않습니다."
    static func ask(_ p: String, _ schema: GenerationSchema, _ cap: Int, as role: String = AI.system) async throws -> GeneratedContent {
        try await patient { try await LanguageModelSession(instructions: role).respond(to: p, schema: schema, options: GenerationOptions(maximumResponseTokens: cap)).content }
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
    static func sliced(_ para: String, _ room: Int) -> [String] {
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
    static func sentences(_ s: String) -> [String] {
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
    static func sift(_ p: Piece, _ part: String, _ n: Int, little: Bool = false, foreign: Bool = false) -> Piece {
        let find = Finder(part), own = pairs(part)
        // 스스로를 말한 사람이 한 명뿐이면 요약에 옮겨 적힌 "내가"는 그 사람이다
        let me = Set(voices(part).filter { $0.text.range(of: "(^|[ ,.])(제가|내가|저는|나는)(?= )", options: .regularExpression) != nil }.map(\.who)), mine = me.count == 1 ? me.first! : ""
        var out = Piece(topic: clip(p.topic, 30), lines: [], jobs: [])
        for l in p.lines where l.kind != "잡담" {
            let t = foreign ? short(l.text) : noon(undated(short(l.text), part), part), hit = foreign ? find.nth(l.from) : find.find(t)
            guard !t.hasSuffix("?"), !badDate(t), t.count > 5, let hit, hit.share > 0.12 else { continue }
            out.lines.append(Line(text: named(t, by: mine), kind: l.kind, mark: " " + hit.mark, part: n))
        }
        for j in p.jobs {
            var t = short(j.task).replacingOccurrences(of: "([가-힣]{2})(할 것|[을를] 함)$", with: "$1", options: .regularExpression); let due = pairs(j.due)
            if t.hasSuffix(" 필요") || t.hasSuffix(" 완료") { t = String(t.dropLast(3)) } else if t.hasSuffix("함"), (t.split(separator: " ").last?.count ?? 0) > 2 { t = String(t.dropLast()) }      // "검토함" → "검토", "정함"은 그대로
            // 글에 없는 기한은 지어낸 것이다. ‘21일부터’나 ‘2일부터 5일까지’는 기한이 아니다
            let when = hasDate(j.due) && !j.due.contains("부터") && !passing(j.due, part) && (foreign || due.isSubset(of: own)) ? short(j.due).replacingOccurrences(of: "까지", with: "").trimmingCharacters(in: .whitespaces) : ""
            if !when.isEmpty { t = t.replacingOccurrences(of: when + "까지 ", with: "") }
            // ‘~있음’, ‘~됨’으로 끝나는 것은 할 일이 아니라 설명이다
            // 날짜를 빼면 남는 것이 없는 줄("24일부터 진행")은 무엇을 할지 알 수 없다
            guard t.replacingOccurrences(of: "[0-9]+ ?[월일](부터|까지|에)?|(이번|다음) ?[주달](부터|까지|에)?", with: "", options: .regularExpression).trimmingCharacters(in: .whitespaces).count > (little ? 3 : 4), t.count > (little ? 3 : 5), !["?", "있음", "없음", "됨", "임", "다녀옴"].contains(where: t.hasSuffix), t.range(of: "[았었였했갔왔됐샀렸졌났]음$", options: .regularExpression) == nil else { continue }      // "표를 샀음"처럼 지난 일도 할 일이 아니다
            t = t.replacingOccurrences(of: "([가-힣]{2})[을를] ([가-힣]{2})$", with: "$1 $2", options: .regularExpression)      // "방식을 검토" → "방식 검토"
            t = doing(t)
            out.jobs.append(Job(task: t, due: when, who: person(j.who, t, part), part: n))
        }
        return out
    }
    /// "~을 해야 돼", "~도 사야 하고"처럼 해야 한다고 말한 것 가운데 이미 적은 할 일에 없는 것. 묻는 말과 하지 말자는 말은 뺀다
    static func duties(_ part: String, beside jobs: [Job], _ n: Int) -> [Job] {
        let vagueThing: Set<String> = ["걸로", "거로", "것으로", "이걸로", "그걸로", "데로", "때", "쪽으로", "말", "얘기", "이야기", "생각"]
        let skip: Set<String> = ["오늘", "내일", "지금", "이제", "바로", "빨리", "얼른", "꼭", "다시", "또", "네", "예", "응", "그리고", "그래서", "그러니까", "먼저", "일단", "우리", "우리가", "우리는", "제가", "저는", "내가", "나는", "거", "것", "걸", "게", "그거", "이거", "저거", "그것", "이것", "잘", "좀", "더", "다", "많이", "같이", "직접", "미리", "뭐", "뭘", "무엇을", "어떻게", "새로", "하나", "그럼", "근데", "하고", "아마", "정말", "진짜"]
        var out: [Job] = [], known = jobs.map { $0.task.filter { !$0.isWhitespace } }
        for m in bare(part).matches(of: /((?:[가-힣A-Za-z0-9]+ ){0,3})([가-힣]+)야 ?((?:되|돼|된|될|됩|하|한|할|합|해|겠)[가-힣]*)([.?!,]?)/) {
            let end = String(m.3), v = String(m.2)
            guard m.4 != "?", end.range(of: "나$|나요$|는지|을지|할지|될지|까$|까요$", options: .regularExpression) == nil, !v.hasSuffix("말아"), !v.hasSuffix("않아") else { continue }
            // 앞 이야기에서 넘어온 말은 뺀다: "끊어야 되고 숙소를" 에서 "되고"
            var words = m.1.split(separator: " ").map(String.init)
            if let i = words.lastIndex(where: { $0.range(of: "(고|서|면|데|거든|니까|지만|잖아|거|거는|돼|요|다)$", options: .regularExpression) != nil && $0.count > 1 }) { words.removeFirst(i + 1) }
            words = words.filter { !skip.contains($0) }
            guard let last = words.popLast(), !last.isEmpty else { continue }
            let noun = last.count > 1 ? last.replacingOccurrences(of: "(을|를|도|은|는|이|가)$", with: "", options: .regularExpression) : last
            let verb = v == "해" ? "" : v == "사" ? "구매" : v.hasSuffix("해") && v.count > 2 ? String(v.dropLast()) : stem(v)
            guard let verb, !noun.isEmpty, !vagueThing.contains(noun) else { continue }
            // "가스 끊는 것도 전화해야"의 ‘것’으로는 이미 적었는지 알 수 없으니 앞의 낱말과 하는 일로 본다
            if ["것", "거", "건"].contains(noun), let head = words.first.map({ $0.count > 1 ? $0.replacingOccurrences(of: "(을|를|도|은|는|이|가)$", with: "", options: .regularExpression) : $0 }), known.contains(where: { $0.contains(head) && $0.contains(verb) }) { continue }
            let task = (words + [noun, verb]).filter { !$0.isEmpty }.joined(separator: " ")
            add(task, noun, "")
        }
        // "제가 마이크 빌려 올게요"처럼 스스로 하겠다고 한 것
        for para in bare(part).components(separatedBy: "\n\n") {
            guard let c = para.range(of: ": "), para.distance(from: para.startIndex, to: c.lowerBound) <= 24 else { continue }
            let who = String(para[..<c.lowerBound])
            for m in para[c.upperBound...].matches(of: /((?:[가-힣A-Za-z0-9]+ ){1,4})([가-힣]+)게(?:요)?(?=[ .,!]|$)/) {
                var words = m.1.split(separator: " ").map(String.init).filter { !skip.contains($0) }
                if let i = words.lastIndex(where: { $0.range(of: "(고|서|면|거든|니까|지만|요|다)$", options: .regularExpression) != nil && $0.count > 1 }) { words.removeFirst(i + 1) }
                guard let verb = promise(String(m.2)), let first = words.first, let last = words.popLast() else { continue }
                let noun = first.count > 1 ? first.replacingOccurrences(of: "(을|를|도|은|는|이|가)$", with: "", options: .regularExpression) : first
                guard !vagueThing.contains(noun) else { continue }
                add((words + [last.count > 1 ? last.replacingOccurrences(of: "(을|를|도|은|는)$", with: "", options: .regularExpression) : last, verb]).joined(separator: " "), noun, who)
            }
        }
        func add(_ task: String, _ noun: String, _ who: String) {
            guard task.count > 3, !known.contains(where: { $0.contains(noun) || like(pairs($0), pairs(task)) > 0.45 }) else { return }
            known.append(task.filter { !$0.isWhitespace }); out.append(Job(task: task, due: "", who: who.isEmpty ? "" : person(who, task, part), part: n))
        }
        return out
    }
    /// "올(게요)" → "오기", "예약할" → "예약". 모임을 이끄는 말("시작할게요", "넘어갈게요")과 무엇인지 모를 "할게요"는 할 일이 아니다
    private static func promise(_ v: String) -> String? {
        guard !["할", "말할", "말씀드릴", "시작할", "넘어갈", "마칠", "끝낼", "들을", "기다릴", "갈", "볼", "해볼", "이야기할", "얘기할", "설명할", "있을", "드릴", "들어갈"].contains(v), let u = v.unicodeScalars.last?.value, (0xAC00...0xD7A3).contains(u), (u - 0xAC00) % 28 == 8 else { return nil }
        if v.hasSuffix("할"), v.count > 2 { return String(v.dropLast()) }
        if v == "살" { return "구매" }
        if ["만들", "들", "열", "걸", "팔", "밀"].contains(where: v.hasSuffix) { return v + "기" }
        if v.hasSuffix("을"), v.count > 1 { return v.dropLast() + "기" }
        return Unicode.Scalar(u - 8).map { v.dropLast() + String(Character($0)) + "기" }
    }
    /// "받아" → "받기", "끊어" → "끊기". 줄어든 꼴("보내", "가")은 그대로 ‘기’를 붙인다
    private static func stem(_ v: String) -> String? {
        let odd = ["빌려": "빌리기", "맡겨": "맡기기", "옮겨": "옮기기", "챙겨": "챙기기", "알려": "알리기", "고쳐": "고치기", "와": "오기", "봐": "보기", "줘": "주기", "바꿔": "바꾸기", "배워": "배우기", "써": "쓰기", "만들어": "만들기", "물어봐": "물어보기", "알아봐": "알아보기", "들러": "들르기", "골라": "고르기", "불러": "부르기", "정해": "정하기", "전해": "전하기"]
        for (k, t) in odd where v == k { return t }
        guard let u = v.unicodeScalars.last?.value, (0xAC00...0xD7A3).contains(u) else { return nil }
        return (v.count > 1 && (v.hasSuffix("아") || v.hasSuffix("어")) ? String(v.dropLast()) : v) + "기"
    }
    /// 할 일의 끝을 "~기"로: "기차표 끊음" → "기차표 끊기", "자료 보냄" → "자료 보내기"
    static func doing(_ s: String) -> String {
        if let r = s.range(of: "(끊|찾|받|걷|씻|닦|읽|적|넣|놓|뽑|접|심|싣|얻|잡|갚|섞)음$", options: .regularExpression) { return s[..<r.lowerBound] + s[r].dropLast() + "기" }
        let ends = ["알아봄": "알아보기", "물어봄": "물어보기", "보냄": "보내기", "옮김": "옮기기", "고침": "고치기", "빌림": "빌리기", "맡김": "맡기기", "챙김": "챙기기", "올림": "올리기", "가져옴": "가져오기", "만듦": "만들기", "바꿈": "바꾸기", "버림": "버리기", "채움": "채우기", "비움": "비우기", "치움": "치우기", "구함": "구하기"]
        for (k, t) in ends where s.hasSuffix(" " + k) { return s.dropLast(k.count) + t }
        return s
    }
    /// 핵심 요약에 늘어놓을 때의 할 일: "숙소를 예약해야 함" → "숙소를 예약"
    static func bareJob(_ s: String) -> String { s.replacingOccurrences(of: "(해야 함|하기|할 예정임|해야 됨)$", with: "", options: .regularExpression) }
    /// 문단마다 말한 사람과 말
    static func voices(_ part: String) -> [(who: String, text: String)] {
        bare(part).components(separatedBy: "\n\n").map { p in
            guard let c = p.range(of: ": "), p.distance(from: p.startIndex, to: c.lowerBound) <= 24 else { return ("", p) }
            return (String(p[..<c.lowerBound]), String(p[c.upperBound...]))
        }
    }
    static func named(_ s: String, by who: String) -> String { who.isEmpty ? s : named(s, who) }
    /// "제가", "나는"을 말한 사람의 이름으로 바꾼다. 받침이 있으면 이·은, 없으면 가·는. 숫자는 읽는 소리로 가린다(영 일 삼 육 칠 팔)
    static func named(_ s: String, _ who: String) -> String {
        guard let end = who.last else { return s }
        let shut = "가"..."힣" ~= end ? (Int(end.unicodeScalars.first!.value) - 0xAC00) % 28 > 0 : "013678".contains(end)
        return s.replacingOccurrences(of: "(^|[ ,])(제가|내가)(?= )", with: "$1\(who)\(shut ? "이" : "가")", options: .regularExpression)
            .replacingOccurrences(of: "(^|[ ,])(저는|나는)(?= )", with: "$1\(who)\(shut ? "은" : "는")", options: .regularExpression)
            .replacingOccurrences(of: "^(내|제)(?= [가-힣])", with: "\(who)의", options: .regularExpression)
    }
    /// 맡은 쪽의 이름을 둘까지. 작은 AI는 그 문단에서 말한 사람을 그냥 적기도 하므로 글로 확인되는 것만 남긴다:
    /// 말 속에 온전한 낱말로 나온 이름이거나, 그 일을 이야기한 문단에서 스스로 하겠다고 한 참석자.
    static func person(_ s: String, _ task: String, _ part: String) -> String {
        let vague: Set<String> = ["미정", "없음", "우리", "제가", "저희", "모두", "전체", "누군가", "담당자", "사람", "참석자", "본인", "사용자", "작성자", "상대", "상대방"]
        let paras = voices(part)
        // 사람이나 팀으로 불린 적이 있어야 한다. 이야깃거리의 이름("천막")도 온전한 낱말로 나오기 때문이다
        let team = "(팀|실|부서?|파트|본부|센터|위원회|회사|학교|반)$", called = " ?(님|씨|선생|교수|대표|이사|부장|차장|과장|대리|팀장|실장|매니저|한테|에게|께|이가|이는|이랑)"
        let want = pairs(task), after = "(팀|측|쪽|파트)?(장|님|씨)*(이|가|은|는|을|를|의|에|도|만|과|와|랑|께|한테|에게|에서|하고|으로|로|부터|이랑|께서|이나|나)?(?![가-힣A-Za-z0-9])"
        var out: [String] = []
        for x in s.split(whereSeparator: { ",/·&()".contains($0) }) {
            let t = x.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "(?<=[가-힣]{2}) ?님$", with: "", options: .regularExpression)
            guard (2...12).contains(t.count), !vague.contains(t), !out.contains(t) else { continue }
            let named = paras.contains { $0.text.range(of: "(?<![가-힣A-Za-z0-9])" + NSRegularExpression.escapedPattern(for: t) + after, options: .regularExpression) != nil }
            let someone = t.range(of: team, options: .regularExpression) != nil || paras.contains { $0.text.range(of: "(?<![가-힣A-Za-z0-9])" + NSRegularExpression.escapedPattern(for: t) + called, options: .regularExpression) != nil }
            if (named && someone) || paras.contains(where: { $0.who == t && like(want, pairs($0.text)) > 0.3 && $0.text.range(of: "제가|저희가|내가|[할볼둘줄릴길올갈쓸들릴킬] ?게(요|\\b)|겠습니다|겠어요", options: .regularExpression) != nil }) { out.append(t) }
        }
        return out.prefix(2).joined(separator: ", ")
    }
    /// 맡겠다고 스스로 말한 참석자. "인터넷은 내가 할게", "제가 수레 빌려 올게요", 그리고 바로 앞 말을 받은 "그건 제가 할게요"만 본다
    static func taker(_ task: String, _ part: String) -> String {
        let flat = task.filter { !$0.isWhitespace }, want = pairs(task), all = voices(part), will = "([가-힣]*[할볼둘줄릴길올갈쓸들킬를살낼보낼맡을] ?[게께]요?|[가-힣]*겠습니다|[가-힣]*겠어요|[가-힣]*[할]래요?)(?![가-힣])"
        func bared(_ w: String) -> String { w.count > 2 ? w.replacingOccurrences(of: "(은|는|도|을|를|이|가)$", with: "", options: .regularExpression) : w }
        func hits(_ s: String, _ p: String) -> [[String]] {
            guard let r = try? NSRegularExpression(pattern: p) else { return [] }
            return r.matches(in: s, range: NSRange(s.startIndex..., in: s)).map { m in (1..<m.numberOfRanges).map { Range(m.range(at: $0), in: s).map { String(s[$0]) } ?? "" } }
        }
        for (i, v) in all.enumerated() where !v.who.isEmpty {
            for h in hits(v.text, "([가-힣A-Za-z0-9]{2,}?)(?:은|는|도)? (?:제가|내가) (?:[가-힣]+ ){0,2}?" + will) where flat.contains(bared(h[0])) { return v.who }
            for h in hits(v.text, "(?:제가|내가|저는|나는) ([가-힣A-Za-z0-9]{2,}) ((?:[가-힣A-Za-z0-9]+ ){0,2}?)" + will) {
                // 같은 물건이라도 다른 일일 수 있으니 하는 일까지 본다: "빌려 올게요"와 "빌리기"는 첫 글자가 같다
                let thing = bared(h[0]); guard let r = flat.range(of: thing) else { continue }
                let deed = flat[r.upperBound...].drop { "을를은는도".contains($0) }.first
                if like(want, pairs(h.joined(separator: " "))) > 0.3 || (h[1] + h[2]).split(separator: " ").contains(where: { $0.first == deed }) { return v.who }
            }
            // "네, 그건 제가 할게요": 바로 앞 사람의 마지막 말에 든 일이다
            guard i > 0, all[i - 1].who != v.who, !hits(v.text, "^(?:(?:네|예|응|아|어|그럼|그러면|좋아요|좋아|알겠습니다|알겠어요|그건|그거|그거는|그것은|그것도|이건)[,.]? ?){0,3}((?:제가|내가)) ?(?:할|맡을|맡아서 할|처리할|챙길|준비할)[게께]요?(?![가-힣])").isEmpty, let last = sentences(all[i - 1].text).last else { continue }
            if let head = task.split(separator: " ").first.map({ bared(String($0)) }), head.count > 1, last.contains(head) || like(want, pairs(last)) > 0.5 { return v.who }
        }
        return ""
    }
    static func isOpen(_ l: Line) -> Bool { l.kind == "미정" || l.text.range(of: "미정|정하지 못|정해지지|결정되지|(확인|논의|검토|정리|고민)(이|가)? ?(더 )?필요", options: .regularExpression) != nil }
    /// 13월이나 98일처럼 없는 날짜는 잘못 들은 것이다. "10일 동안", "100일"처럼 날수를 센 말과도 가른다
    static func badDate(_ s: String) -> Bool { s.range(of: "(?<![0-9])(3[2-9]|[4-9][0-9]) ?일 ?(날|까지|부터|에)", options: .regularExpression) != nil }
    /// "3월 1일 됐으니까", "이사가 7일이니까"처럼 까닭으로 말한 날짜는 기한이 아니다
    static func passing(_ due: String, _ part: String) -> Bool {
        guard let d = due.firstMatch(of: /(?:[0-9]{1,2}월 ?)?[0-9]{1,2}일/).map({ String($0.0) }) else { return false }
        let day = "(?<![0-9])" + NSRegularExpression.escapedPattern(for: d)
        return part.range(of: day + " ?(이|도)? ?(됐|되었|이니까|이라서|인데|이잖아)", options: .regularExpression) != nil && part.range(of: day + " ?(까지|전에|안에)", options: .regularExpression) == nil
    }
    /// 까닭으로 말한 날짜를 일하는 날로 옮겨 적은 줄("3월 1일에 표 예약")에서 그 날짜를 뺀다
    static func undated(_ s: String, _ part: String) -> String {
        s.matches(of: /(?:[0-9]{1,2}월 ?)?[0-9]{1,2}일/).map { String($0.0) }.filter { passing($0, part) }.reduce(s) {
            $0.replacingOccurrences(of: "(?<![0-9])" + NSRegularExpression.escapedPattern(for: $1) + "(에는|에)? (?=[^ ])", with: "", options: .regularExpression)
        }
    }
    /// "두 시"라고만 말한 것을 "오후 두 시"로 적은 것에서, 글에 없는 때를 뺀다
    static func noon(_ s: String, _ part: String) -> String {
        [("오후", "오후|저녁|점심|낮|밤|퇴근|(1[3-9]|2[0-4]) ?(시|:)"), ("오전", "오전|아침|새벽|출근")].reduce(s) { t, w in
            t.contains(w.0) && part.range(of: w.1, options: .regularExpression) == nil ? t.replacingOccurrences(of: w.0 + " ?(?=([0-9]{1,2}|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|열한|열두) ?(시|:))", with: "", options: .regularExpression) : t
        }
    }
    static func hasDate(_ s: String) -> Bool { s.range(of: "(?<![0-9])(0?[1-9]|1[0-2]) ?월|(?<![0-9])(0?[1-9]|[12][0-9]|3[01]) ?일(?! ?(동안|간|째))|요일|(이번|다음|지난) ?(주|달)|내일|모레|연말|월말", options: .regularExpression) != nil }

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
    /// 사람이 할 일로 보이는가. ‘무엇을 확인’, ‘무엇을 제작’처럼 끝나고, 무엇인지 알 만큼 길다. ("세트를 표현하는 기능 제공"은 기능의 설명이다)
    static func isDoing(_ s: String) -> Bool {
        s.count > 9 && s.range(of: "(확인|검토|정리|제작|준비|작업|작성|논의|요청|조사|문의|공유|전달|예약|구매|주문|신청|등록|수정|개선|추가|연락|보고|점검|발송|제출|결정|확정|시험|테스트|조정|섭외|답변|업로드|올림|보냄|정함|기)$", options: .regularExpression) != nil
    }
    /// 할 일은 기한을 말한 것을 먼저 챙기고, 나머지는 처음부터 끝까지 고루 열 개까지. 할 일로 보이는 것이 넉넉하면 그것만 남긴다
    static func pick(_ l: [Job]) -> [Job] {
        var out: [Job] = [], sets: [Set<String>] = []
        for x in l.sorted(by: { ($0.due.isEmpty ? 1 : 0, $0.part) < ($1.due.isEmpty ? 1 : 0, $1.part) }) { let s = pairs(x.task); if !sets.contains(where: { like($0, s) > 0.6 }) { out.append(x); sets.append(s) } }
        // 사기로 한 것의 값을 치르는 일은 따로 적지 않는다: "카메라 구매", "카메라 결제 진행"
        out = out.filter { x in
            guard let r = x.task.range(of: "(을|를)? ?(바로 )?결제( 진행)?(하기)?$", options: .regularExpression), r.lowerBound > x.task.startIndex else { return true }
            let what = x.task[..<r.lowerBound]; return !out.contains { $0.task != x.task && $0.task.contains(what) && $0.task.range(of: "구매|구입|주문|사기", options: .regularExpression) != nil }
        }
        let dated = Array(out.filter { !$0.due.isEmpty }.prefix(6)), sure = out.filter { $0.due.isEmpty && (isDoing($0.task) || !$0.who.isEmpty) }, rest = sure.count > 4 ? sure : out.filter(\.due.isEmpty)
        return (dated + spread(rest, 10 - dated.count)).enumerated().sorted { ($0.element.part, $0.offset) < ($1.element.part, $1.offset) }.map(\.element)
    }

    /// 요점을 주제끼리 묶는다. 한 조각에서도 이야기가 바뀌므로, 받아쓴 글을 조각보다 잘게(600자쯤) 나눠 이웃하거나 같은 말을 하는 것끼리 묶고, 요점은 나온 때를 보고 넣는다.
    /// 주제는 1,800자에 하나쯤, 셋에서 열둘까지. (두 회의를 사람이 읽을 만하게 나눈 것과 견줘 고른 수)
    static func topics(_ all: [Line], _ parts: [String]) -> [[Line]] {
        var units: [(part: Int, marks: Set<String>, text: String)] = []
        for (n, p) in parts.enumerated() {
            for para in p.components(separatedBy: "\n\n") {
                let mark = para.range(of: "^\\[(p\\.)?[0-9:]+\\]", options: .regularExpression).map { String(para[$0]) } ?? "", text = bare(para)
                if let u = units.last, u.part == n, u.text.count + text.count <= 600 || u.text.count < 240 { units[units.count - 1].marks.insert(mark); units[units.count - 1].text += " " + text }
                else { units.append((n, [mark], text)) }
            }
        }
        let want = min(12, max(3, (parts.reduce(0) { $0 + $1.count } + 900) / 1800)), sets = units.map { pairs($0.text) }, rare = rarity(sets), n = units.count
        func heft(_ s: Set<String>) -> Double { s.reduce(0) { $0 + (rare[$1] ?? 0) } }
        let size = sets.map(heft), most = max(4, n * 9 / (want * 5) + 1)
        let near = (0..<n).map { a in (0..<n).map { b in a == b ? 0 : heft(sets[a].intersection(sets[b])) / sqrt(max(1, size[a] * size[b])) + (abs(a - b) == 1 ? 0.3 : 0) } }
        var g = (0..<n).map { [$0] }
        while g.count > want {
            var top = (-1.0, 0, 0)
            for i in g.indices { for j in g.indices where j > i && g[i].count + g[j].count <= most {
                let beside = g[i].contains { a in g[j].contains { abs(a - $0) == 1 } }
                let v = g[i].reduce(0.0) { s, a in s + g[j].reduce(0) { $0 + near[a][$1] } } / Double(g[i].count * g[j].count) + (beside ? 0.15 : 0)
                if v > top.0 { top = (v, i, j) }
            } }
            guard top.0 > -1 else { break }
            g[top.1] += g[top.2]; g.remove(at: top.2)
        }
        var out = [[Line]](repeating: [], count: g.count)
        for l in all {
            let mark = l.mark.trimmingCharacters(in: .whitespaces), u = units.firstIndex { $0.part == l.part && $0.marks.contains(mark) } ?? units.firstIndex { $0.part == l.part } ?? 0
            out[g.firstIndex { $0.contains(u) } ?? 0].append(l)
        }
        return out.filter { !$0.isEmpty }.sorted { ($0[0].part, when($0[0])) < ($1[0].part, when($1[0])) }
    }
    private static func when(_ l: Line) -> Int { l.mark.split { !$0.isNumber }.reduce(0) { $0 * 60 + (Int($1) ?? 0) } }

    /// 이웃한 조각을 차례 그대로 큰 대목으로 묶는다. 대목 하나는 조각 둘에서 다섯까지이고, 앞뒤 이야기가 가장 덜 닮은 자리에서 나눈다.
    static func chapters(_ ids: [Int], _ parts: [String]) -> [[Int]] {
        let n = ids.count, want = max(1, Int((Double(n) / 3.5).rounded()))
        guard want > 1 else { return ids.isEmpty ? [] : [ids] }
        let sets = ids.map { pairs(bare(parts[$0])) }, rare = rarity(sets)
        func heft(_ s: Set<String>) -> Double { s.reduce(0) { $0 + (rare[$1] ?? 0) } }
        func both(_ r: Range<Int>) -> Set<String> { sets[r].reduce(into: []) { $0.formUnion($1) } }
        /// i 번째 앞에서 끊을 때 앞뒤 둘씩이 얼마나 닮았는가
        let near = (0...n).map { i -> Double in
            guard i > 0, i < n else { return 0 }
            let a = both(max(0, i - 2)..<i), b = both(i..<min(n, i + 2))
            return heft(a.intersection(b)) / sqrt(max(1, heft(a) * heft(b)))
        }
        // 처음 j 조각을 c 대목으로 나누는 가장 나은 길
        var cost = [[Double]](repeating: .init(repeating: .infinity, count: n + 1), count: want + 1), from = [[Int]](repeating: .init(repeating: 0, count: n + 1), count: want + 1)
        cost[0][0] = 0
        for c in 1...want { for j in 2...n { for size in 2...5 where j >= size {
            let v = cost[c - 1][j - size] + near[j - size]
            if v < cost[c][j] { cost[c][j] = v; from[c][j] = j - size }
        } } }
        var out: [[Int]] = [], j = n
        for c in stride(from: want, to: 0, by: -1) { out.insert(Array(ids[from[c][j]..<j]), at: 0); j = from[c][j] }
        return out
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
        return all.map { spell(ending($0)) }.joined(separator: ". ")
    }
    /// 작은 AI가 자주 틀리는 토씨와 말끝: "교실으로" → "교실로", "자연스럽음" → "자연스러움", "줄어듬" → "줄어듦"
    static func spell(_ s: String) -> String {
        func tail(_ c: Character) -> UInt32 { guard let u = c.unicodeScalars.first?.value, (0xAC00...0xD7A3).contains(u) else { return 0 }; return (u - 0xAC00) % 28 }
        func open(_ c: Character) -> Character { Character(Unicode.Scalar(c.unicodeScalars.first!.value - tail(c))!) }
        var c = Array(s), i = 1
        while i + 1 < c.count { if c[i] == "으", c[i + 1] == "로", "가"..."힣" ~= c[i - 1], [0, 8].contains(tail(c[i - 1])) { c.remove(at: i) } else { i += 1 } }
        if c.count > 2, c.last == "음", tail(c[c.count - 2]) == 17, !"좁입잡뽑씹접집업굽꼽".contains(c[c.count - 2]) { c[c.count - 2] = open(c[c.count - 2]); c[c.count - 1] = "움" }
        return String(c).replacingOccurrences(of: "(?<![가-힣])감 하고 ", with: "가고 ", options: .regularExpression).replacingOccurrences(of: "(?<=[가-힣])옴 하고 ", with: "오고 ", options: .regularExpression).replacingOccurrences(of: "(?<=[가-힣])함 하고 ", with: "하고 ", options: .regularExpression).replacingOccurrences(of: "(?<=[가-힣])됨 하고 ", with: "되고 ", options: .regularExpression).replacingOccurrences(of: "(?<=[았었했갔왔됐있없])음 하고 ", with: "고 ", options: .regularExpression)
            .replacingOccurrences(of: "(줄어|늘어|만|힘|모여|스며|접어|파고)듬$", with: "$1듦", options: .regularExpression)
            .replacingOccurrences(of: "(?<![가-힣])정(되(?=[지었어])|돼|됐|됨)", with: "정해$1", options: .regularExpression).replacingOccurrences(of: "정해되지", with: "정해지지").replacingOccurrences(of: "정해되었", with: "정해졌").replacingOccurrences(of: "정해되어", with: "정해져").replacingOccurrences(of: "정해돼", with: "정해져").replacingOccurrences(of: "정해됐", with: "정해졌").replacingOccurrences(of: "정해됨", with: "정해짐")
    }
    /// "누가 만들지 정하지 못함"인데 할 일에는 맡은 사람이 있으면, 묻고 바로 정한 것이다
    static func settled(_ l: Line, _ jobs: [Job]) -> Bool {
        isOpen(l) && l.text.range(of: "누가|누구|담당|맡을|[가-힣]자(가|는|를|이)? ", options: .regularExpression) != nil && jobs.contains { !$0.who.isEmpty && $0.part == l.part && like(pairs(bareJob($0.task)), pairs(l.text)) > 0.6 }
    }
    /// 짧은 글에서 망설이거나 물은 말이 하나도 없는데 "진행 여부 미정"이라고 한 것은 지어낸 것이다
    static func groundless(_ l: Line, _ text: String) -> Bool {
        !text.isEmpty && l.text.range(of: "미정|정하지 못|정해지지|결정되지", options: .regularExpression) != nil && text.range(of: "[가-힣]지 |모르|아직|고민|나중|글쎄|미정|미뤄|못|안 |생각해|다음에|누가|누구|언제|어디|얼마|어떻게|\\?", options: .regularExpression) == nil
    }
    /// 해야 한다고 말했을 뿐인데 다 한 것처럼 끝낸 문장: "숙소를 예약함" → "숙소를 예약해야 함". 이미 했다고 말한 적이 있으면 그대로 둔다
    static func ahead(_ s: String, _ text: String) -> String {
        // "펜션 예약에 대한 결정이 필요함": 정하자는 말이 없었으면 그 일이 필요한 것이다
        if !text.isEmpty, let r = s.range(of: "에 (대한|관한) (결정|계획)(과|및|이나)? ?(결정|계획)?이 필요함$", options: .regularExpression), let end = s[..<r.lowerBound].unicodeScalars.last?.value, (0xAC00...0xD7A3).contains(end), text.range(of: "결정|정하|정해|정할|계획", options: .regularExpression) == nil { return s[..<r.lowerBound] + ((end - 0xAC00) % 28 > 0 ? "이" : "가") + " 필요함" }
        // "여행을 다녀옴": 갈 것이라고 말했고 갔다 왔다는 말이 없으면 앞으로의 일이다
        for (end, will, would, did) in [("다녀옴", "다녀올", "다녀오(는|려|기|자)|다녀올", "다녀왔|다녀온"), ("감", "갈", "(?<![가-힣])(가는|갈|가려|가기|가자)", "(?<![가-힣])(갔|간 )"), ("떠남", "떠날", "떠나(는|려|기|자)|떠날", "떠났|떠난")] where s.hasSuffix(" " + end) {
            if text.range(of: would, options: .regularExpression) != nil, text.range(of: did, options: .regularExpression) == nil { return s.dropLast(end.count) + will + " 예정임" }
        }
        guard let r = s.range(of: "(예약|구매|구입|신청|주문|준비|제출|등록|결제|연락|문의|예매|신고|수거|이전)(함|했음)$", options: .regularExpression) else { return s }
        let deed = s[r].prefix(2), must = deed == "구매" || deed == "구입" ? "(구매|구입)(을|를|도)? ?해야|사야" : "\(deed)(을|를|도)? ?해야", did = deed == "구매" || deed == "구입" ? "(구매|구입)(을|를)? ?했|샀" : "\(deed)(을|를)? ?했"
        guard text.range(of: must, options: .regularExpression) != nil, text.range(of: did, options: .regularExpression) == nil else { return s }
        return s[..<r.lowerBound] + deed + "해야 함"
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
        // "빌려 올 거예요", "제가 할게요" → "빌려 올 예정임", "제가 할 예정임"
        if let r = t.range(of: " ?(거예요|거에요|겁니다|거야|거다|게요)$", options: .regularExpression), let u = t[..<r.lowerBound].unicodeScalars.last?.value, (0xAC00...0xD7A3).contains(u), (u - 0xAC00) % 28 == 8 { return t[..<r.lowerBound] + " 예정임" }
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
