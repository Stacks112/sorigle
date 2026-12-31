import Foundation
import FoundationModels

/// 이 기기의 작은 AI로 만드는 퀴즈와 슬라이드. 요약처럼 잘게 나눠 시키고, 고르기와 확인은 셈으로 한다.
extension Digest {
    // MARK: 퀴즈
    /// 받아쓴 말에서 바로 물으면 말하다 만 것을 묻게 되므로, 먼저 뽑아 다듬은 사실(요약의 요점)에서 하나씩 묻는다. 해설은 그 사실 그대로다.
    static func quiz(_ text: String, summary: String, count: Int, short: Bool, level: String, lang: String) async throws -> [QuizItem] {
        typealias S = DynamicGenerationSchema
        let word = S(type: String.self), all = try await facts(text, summary, count * 2)
        let hard = ["easy": "이름, 날짜, 수처럼 한 번 들으면 떠올릴 수 있는 쉬운 것을 물으세요.", "hard": "까닭과 결과, 조건처럼 이어서 생각해야 답할 수 있는 것을 물으세요."][level] ?? "꼭 알아야 할 내용을 물으세요."
        var got: [[QuizItem]] = [], bad: Error?, left = all
        for _ in 0..<3 where mixed(got, count).count < count {      // 버려진 문제가 많으면 문제가 되지 못한 사실로 한 번 더 묻는다
            // 짧은 글이라 사실이 모자라면 같은 사실에서 다른 것을 묻는다
            let told = left.isEmpty ? "\n\n[이미 낸 문제]\n" + got.joined().map { "- " + $0.q }.joined(separator: "\n") : ""
            if left.isEmpty { left = all }
            for from in stride(from: 0, to: left.count, by: 4) {
                try Task.checkCancellation()
                let some = Array(left[from..<min(from + 4, left.count)])
                let one = S(name: "Item", properties: [.init(name: "number", description: "문제로 만든 사실의 번호", schema: S(type: Int.self, guides: [.range(1...some.count)])), .init(name: "question", description: "이 문장만 읽어도 무엇을 묻는지 알 수 있는, '~인가요?'로 끝나는 물음", schema: word)]
                    + (short ? [.init(name: "answer", description: "사실에 그대로 나온 낱말이나 숫자, 12자 안쪽", schema: word)]
                             : [.init(name: "answer", description: "맞는 답, 사실에 있는 말로 30자 안쪽", schema: word), .init(name: "wrong", description: "그럴듯하지만 사실과 다른 답, 맞는 답과 비슷한 길이와 모양", schema: S(arrayOf: word, minimumElements: 3, maximumElements: 3))]))
                let root = S(name: "Quiz", properties: [.init(name: "items", schema: S(arrayOf: one, minimumElements: some.count, maximumElements: some.count))])
                do {
                    let c = try await ask("아래 사실마다 \(short ? "단답형" : "객관식") 문제를 하나씩 지으세요. \(hard) 물음에 답을 적지 마세요.\(told.isEmpty ? "" : " 이미 낸 문제와 다른 것을 물으세요.")\n\n" + some.enumerated().map { "\($0.offset + 1). \($0.element)" }.joined(separator: "\n") + told, GenerationSchema(root: root, dependencies: []), 220 * some.count, as: teacher)
                    got.append(try c.value([GeneratedContent].self, forProperty: "items").compactMap {
                        let why = some[try $0.value(Int.self, forProperty: "number") - 1]
                        return sound(try $0.value(String.self, forProperty: "question"), try $0.value(String.self, forProperty: "answer"), short ? [] : try $0.value([String].self, forProperty: "wrong"), why)
                    })
                } catch is CancellationError { throw CancellationError() } catch { bad = error }
            }
            let used = Set(got.joined().map(\.why))
            left = all.filter { !used.contains($0) }
        }
        // 두 번째에 얻은 것도 글의 차례대로 놓는다
        let turn = Dictionary(all.enumerated().map { ($0.element, $0.offset) }, uniquingKeysWith: { a, _ in a })
        got = Dictionary(grouping: got.joined(), by: { (turn[$0.why] ?? 0) / 4 }).sorted { $0.key < $1.key }.map(\.value)
        let list = mixed(got, count)
        if list.isEmpty, let bad { throw bad }
        guard lang != "ko" else { return list }
        // 다 만든 뒤에 줄마다 옮긴다
        var rows = try await turned(list.flatMap { x in [("", x.q), ("", x.why)] + (x.short ? [("", x.word)] : x.choices.map { ("", $0) }) }, lang).map(\.1)[...]
        return list.map { x in
            var y = x; y.q = rows.removeFirst(); y.why = rows.removeFirst()
            if x.short { y.word = rows.removeFirst() } else { y.choices = x.choices.map { _ in rows.removeFirst() } }
            return y
        }
    }
    /// 문제와 슬라이드의 바탕이 될 사실. 요약에 넉넉히 있으면 그것을, 모자라면 글의 곳곳을 읽어 뽑는다.
    static func facts(_ text: String, _ summary: String, _ n: Int) async throws -> [String] {
        let (heads, _, jobs) = outline(summary), have = heads.flatMap(\.1).filter { $0.count > 12 && !isOpen(Line(text: $0, kind: "")) }
        if have.count >= n / 2 { return spread(have, n) }
        let (got, _) = try await skim(text, n / 4 + 2)
        let more = once(got.flatMap(\.lines)).filter { !isOpen($0) }.map(\.text).filter { $0.count > 8 }
        return spread(once(have + more + jobs.compactMap(chore) + got.flatMap(\.jobs).compactMap { chore("\($0.task) (\(tail($0)))") }), n)
    }
    /// 문제를 낼 때의 지시문. 여느 지시문을 쓰면 틀린 보기에 "회의에서"가 나온다
    private static let teacher = "당신은 배운 것을 확인하는 문제를 내는 한국어 선생님입니다. 주어진 사실만으로 문제를 내고, 지어내지 않습니다."
    /// "포스터 만들기 (민지, 기한: 금요일)"처럼 맡은 사람이나 기한이 적힌 할 일은 물을 만한 사실이다
    static func chore(_ row: String) -> String? {
        guard let m = row.firstMatch(of: /^(.+) \(([^()]+)\)$/), m.2 != "미정" else { return nil }
        let all = m.2.components(separatedBy: ", "), due = all.first { $0.hasPrefix("기한: ") }.map { "기한은 " + $0.dropFirst(4) }
        let who = all.first { !$0.hasPrefix("기한: ") && $0.range(of: "^참석자 ?[0-9]", options: .regularExpression) == nil }.map { "맡은 사람은 " + $0 }
        let told = [who, due].compactMap { $0 }
        return told.isEmpty ? nil : "\(m.1): " + told.joined(separator: ", ")
    }
    /// 글의 처음부터 끝까지 고루 고른 조각에서 요점을 뽑는다.
    static func skim(_ text: String, _ n: Int) async throws -> ([Piece], [String]) {
        let parts = spread(cut(text), n), foreign = tongue(text) != "ko"
        var got: [Piece] = [], bad: Error?
        for (i, p) in parts.enumerated() {
            try Task.checkCancellation()
            do { got.append(sift(try await read(p, many: parts.count > 4, foreign: foreign, doc: false, refs: "", form: nil), p, i, foreign: foreign)) }
            catch is CancellationError { throw CancellationError() } catch { bad = error; got.append(Piece(topic: "", lines: [], jobs: [])) }
        }
        if got.allSatisfy(\.lines.isEmpty) { throw bad ?? Trouble("자료에서 쓸 만한 내용을 찾지 못했어요. 글이 너무 짧지 않은지 확인해 주세요.") }
        return (got, parts)
    }
    /// 쓸 만한 문제인지 본다. 답이 물음에 이미 있거나, 묻는 말이 없거나, 보기가 겹치거나, 답이 그 사실에 없으면 버린다.
    static func sound(_ q: String, _ answer: String, _ wrong: [String], _ fact: String) -> QuizItem? {
        func neat(_ s: String) -> String { s.trimmingCharacters(in: CharacterSet(charactersIn: " \n\"'“”‘’").union(.whitespaces)).replacingOccurrences(of: "^([1-4][).]|[①②③④]) *", with: "", options: .regularExpression) }
        func bone(_ s: String) -> String { String(s.lowercased().filter { $0.isLetter || $0.isNumber }) }
        var q = neat(q); let a = neat(answer), w = numbers(a, wrong.map(neat), fact), all = [a] + w
        guard q.count > 7, !bone(a).isEmpty, a.count < 36, !bone(q).contains(bone(a)), q.range(of: "무엇|무슨|뭐|어떤|어떻게|어느|어디|언제|누구|누가|왜|몇|얼마|까닭|이유", options: .regularExpression) != nil else { return nil }
        if q.range(of: "[을를] ?(무엇|무슨 [가-힣]+|누구|어디|언제|얼마|몇 ?[가-힣]+)(인가|입니까|일까|이에요|예요)| (감|옴|봄|함|됨|임)했|(장소|시간|날짜|일정|이름|값)[이가] (어떻게|언제|어디서?|왜) (정했|바꿨|골랐|지었|옮겼)", options: .regularExpression) != nil { return nil }      // "기차표를 무엇인가요?", "여행을 감했나요?", "장소가 어떻게 정했나요?"
        if q.range(of: "니다[.。]?$|궁금", options: .regularExpression) != nil { return nil }      // "몇 개인지 알고 싶습니다."는 물음이 아니다
        if !"?？.。".contains(q.last!) { q += "?" }
        q = q.replacingOccurrences(of: "는가요?\\?$", with: "나요?", options: .regularExpression).replacingOccurrences(of: "([인한된될할큰른])가\\?$", with: "$1가요?", options: .regularExpression)      // "하는가?" → "하나요?"
        let vague: Set<String> = ["논의", "확인", "검토", "필요", "예정", "가능", "개선", "진행", "결정", "추가", "변경", "사용", "표시", "정리", "의견", "방안", "판단"]
        if wrong.isEmpty { return a.count <= 20 && !vague.contains(a) && bone(fact).contains(bone(a)) ? QuizItem(q: q, word: a, accept: [], why: fact) : nil }
        // 물음에 있는 말만 늘어놓은 답("해결 방안은?" → "해결 방안 필요")은 답이 아니다
        let asked = Set(q.split(separator: " ").map { bone(String($0)) }), given = a.split(separator: " ").map { bone(String($0)) }
        if vague.contains(a) || given.count > 1 && given.allSatisfy({ x in vague.contains(x) || ["따라", "대한", "대해", "위해", "통해"].contains(x) || (x.count > 1 ? bone(q).contains(x.prefix(2)) : asked.contains(x)) }) { return nil }
        // "겹치는 부분, 겹치는 요소"처럼 끝의 두루뭉술한 말만 다른 보기
        func core(_ s: String) -> String { bone(s.replacingOccurrences(of: " (부분|요소|항목|사항|내용|것)$", with: "", options: .regularExpression)) }
        if w.contains(where: { core($0) == core(a) }) { return nil }
        guard Set(all.map(bone)).count == 4, !w.contains(where: { bone($0).isEmpty || bone(fact).contains(bone($0)) || bone(q).contains(bone($0)) }), like(pairs(a), pairs(fact)) > 0.5 else { return nil }
        // 맞는 답과 거의 같은 보기. 날짜나 수가 다르면 정당한 보기다
        if a.count > 8, w.contains(where: { $0.filter(\.isNumber) == a.filter(\.isNumber) && like(pairs($0), pairs(a)) > 0.8 }) { return nil }
        if w.contains(where: badDate) { return nil }      // "30일부터 35일까지"
        // "제거, 삭제, 없어짐"처럼 뜻이 같은 보기가 섞이면 고를 수가 없다
        if ["제거|삭제|없어|없앰|지움|지워", "펜션|숙소", "구매|구입", "종료|끝남|끝냄|완료", "취소|철회", "빠르|신속"].contains(where: { same in all.filter { $0.range(of: same, options: .regularExpression) != nil }.count > 1 }) { return nil }
        if bone(a).count > 2, w.contains(where: { bone($0).contains(bone(a)) }) { return nil }      // "챗 표"가 답인데 "챗 표 자료"
        // 틀린 보기가 물음을 되풀이하기만 하면 맞는 답이 눈에 띈다
        if w.filter({ $0.count > a.count + 8 && like(apart($0), pairs(q)) > 0.5 }).count > 1 { return nil }
        // 틀린 보기의 낱말이 모두 그 사실에 나오면 그것도 맞는 말일 수 있다
        func told(_ x: Substring) -> Bool {      // "11일"에 "1일"이 들어 있다고 보지 않는다
            if let n = x.prefixMatch(of: /[0-9]+/) { return fact.range(of: "(?<![0-9])\(n.0)(?![0-9])", options: .regularExpression) != nil }
            return bone(fact).contains(bone(String(x.prefix("않없있".contains(x.first!) ? 1 : 2))))
        }
        if w.contains(where: { x in let l: [Substring] = x.split(separator: " ").filter { $0.count > 1 }; return l.count > 2 && l.allSatisfy(told) }) { return nil }
        // "개선 사항, 개선 항목, 개선 계획"처럼 말만 바꾼 보기는 고를 수가 없다
        if let first = a.split(separator: " ").first, a.contains(" "), a.count < 12, w.filter({ $0.hasPrefix(first + " ") }).count > 1 { return nil }
        return QuizItem(q: q, choices: all, answer: 0, why: fact)
    }
    /// 답이 "50개"인데 틀린 보기가 "50개 이상, 50개 미만"이면 고를 수가 없다. 가까운 다른 수로 바꾼다
    static func numbers(_ a: String, _ wrong: [String], _ fact: String) -> [String] {
        // "두 시"처럼 말로 적은 수
        let says = ["한", "두", "세", "네", "다섯", "여섯", "일곱", "여덟", "아홉", "열", "열한", "열두"]
        if wrong.count == 3, let m = a.wholeMatch(of: /((?:오전|오후|약|총|최대|최소) ?)?([가-힣]{1,2})( [가-힣]{1,2})/), let i = says.firstIndex(of: String(m.2)), wrong.contains(where: { $0.contains(m.2 + m.3) }) {
            return [i + 1, i - 1, i + 2, i - 2, i + 3].filter { says.indices.contains($0) && !fact.contains(says[$0] + m.3) }.prefix(3).map { "\(m.1 ?? "")\(says[$0])\(m.3)" }
        }
        guard wrong.count == 3, let m = a.wholeMatch(of: /((?:오전|오후|약|총|최대|최소) ?)?([0-9]{1,6})( ?[^0-9 ]{1,4})/), let n = Int(m.2), n > 0, wrong.contains(where: { $0.contains(String(m.2)) }) else { return wrong }
        let unit = m.3.trimmingCharacters(in: .whitespaces), most = unit == "시" ? (m.1 == nil ? 24 : 12) : unit == "월" ? 12 : unit == "일" ? 31 : unit == "%" ? 100 : Int.max
        let step = n >= 1000 ? n / 5 : n >= 100 ? 50 : n >= 20 ? 10 : n >= 8 ? 2 : 1, known = Set(fact.split { !$0.isNumber }.compactMap { Int($0) })
        let near = [n - step, n + step, n + 2 * step, n - 2 * step, n + 3 * step, n + 4 * step].filter { $0 > 0 && $0 <= most && !known.contains($0) }
        return near.count < 3 ? wrong : near.prefix(3).map { "\(m.1 ?? "")\($0)\(m.3)" }
    }
    /// 조각마다 돌아가며 하나씩 골라 count 개까지. 같은 사실을 비슷하게 묻는 문제는 하나만 두고, 차례는 글의 차례대로, 맞는 답의 자리는 고루 섞는다.
    static func mixed(_ got: [[QuizItem]], _ count: Int) -> [QuizItem] {
        var keep: [(Int, Int, QuizItem)] = []
        func key(_ x: QuizItem) -> String { x.short ? x.word : x.choices[x.answer] }
        // 조사만 다른 물음("시간은 몇 시", "시간이 몇 시")은 같은 물음이다
        func plain(_ s: String) -> [String] { s.split(separator: " ").map { $0.count > 2 ? String($0).replacingOccurrences(of: "[은는이가을를]$", with: "", options: .regularExpression) : String($0) } }
        for k in 0..<(got.map(\.count).max() ?? 0) {
            for (i, l) in got.enumerated() where k < l.count && keep.count < count {
                let me = pairs(l[k].q)
                if !keep.contains(where: { plain($0.2.q) == plain(l[k].q) || $0.2.why == l[k].why && (like(pairs($0.2.q), me) > 0.7 || key($0.2) == key(l[k])) }) { keep.append((i, k, l[k])) }
            }
        }
        var seats: [Int] = []
        return keep.sorted { ($0.0, $0.1) < ($1.0, $1.1) }.map { _, _, x in
            guard !x.short else { return x }
            if seats.isEmpty { seats = Array(0..<4).shuffled() }
            var c = x.choices, y = x; let a = c.remove(at: x.answer), n = seats.removeLast()
            c.shuffle(); c.insert(a, at: n); y.choices = c; y.answer = n
            return y
        }
    }

    // MARK: 슬라이드
    /// 요약이 있으면 그것으로, 없으면 글의 곳곳을 읽어 장마다 따로 쓴다. 글이 없으면 주제만으로 쓴다.
    static func slides(_ topic: String, _ text: String, summary: String, lang: String) async throws -> [Slide] {
        var heads: [(String, [String])] = [], core: [String] = [], jobs: [String] = []
        if !text.isEmpty {
            (heads, core, jobs) = outline(summary)
            if heads.count < 3 {
                let (got, parts) = try await skim(text, 12)
                let all = once(got.flatMap(\.lines))
                heads = try await headed(got, parts, all, plain: false).map { ($0.0, $0.1.map(\.text)) }
                jobs = pick(got.flatMap(\.jobs)).map(\.task)
            }
            if !topic.isEmpty, heads.count > 6 {      // 적은 주제와 가까운 것부터
                let want = pairs(topic), near = heads.indices.sorted { like(want, pairs(heads[$0].0 + heads[$0].1.joined())) > like(want, pairs(heads[$1].0 + heads[$1].1.joined())) }.prefix(6)
                heads = near.sorted().map { heads[$0] }
            }
            heads = spread(heads, 7)
        }
        let wish = topic.isEmpty ? "" : "[발표 주제와 요구 사항]\n\(topic.prefix(600))\n\n", stuff = heads.isEmpty ? "" : "[다룰 내용]\n" + heads.map { "- \($0.0)" }.joined(separator: "\n") + "\n\n"
        let top = try await fields("\(wish)\(stuff)발표 자료의 표지를 지으세요.", [("title", "발표 제목, 20자 안쪽"), ("subtitle", "무엇을 이야기하는지 알려 주는 부제목, 30자 안쪽"), ("audience", "이 발표를 들을 사람, 10자 안쪽의 명사")], 120, as: maker).map { clip($0, 40) }
        if heads.isEmpty {
            typealias S = DynamicGenerationSchema
            let root = S(name: "Plan", properties: [.init(name: "sections", description: "발표에서 차례로 다룰 서로 다른 내용, 15자 안쪽의 명사", schema: S(arrayOf: S(type: String.self), minimumElements: 4, maximumElements: 6))])
            heads = try await ask("\(wish)발표의 차례를 짜세요. 인사와 목차, 정리는 넣지 마세요.", GenerationSchema(root: root, dependencies: []), 160, as: maker).value([String].self, forProperty: "sections").map { (clip($0, 24), []) }
        }
        var out = [Slide(title: top[0], bullets: [top[1], top[2]], look: "표지"), Slide(title: "목차", bullets: heads.map(\.0), look: "목차")], told: [String] = []
        for (h, l) in heads {
            try Task.checkCancellation()
            guard let (all, note) = try? await points(h, l, wish, l.isEmpty ? told : []), !all.isEmpty else { continue }
            let rows = l.isEmpty ? unsaid(all, told) : all
            out.append(Slide(title: h, bullets: rows, notes: note, look: "요점")); told += rows
        }
        if out.count == 2 { throw Trouble("이 기기의 AI가 지금은 답하지 못해요. 잠시 뒤에 다시 하거나, 구글의 무료 키를 넣고 해 주세요.") }
        if jobs.count > 1 { out.append(Slide(title: "앞으로 할 일", bullets: spread(jobs, 5), look: "요점")) }
        // 같은 모양이 길게 이어지지 않게, 숫자가 있으면 가운데에 숫자 장을 하나 둔다
        if out.count > 4, let n = try? await figures(heads.flatMap(\.1)), !n.isEmpty { out.insert(Slide(title: "숫자로 보기", bullets: n, look: "숫자"), at: 2 + (out.count - 2) / 2) }
        let end = core.count > 2 ? core : core + told
        if let s = try? await recap(end), !s.isEmpty { out.append(Slide(title: "정리", bullets: s, look: "정리")) }
        guard lang != "ko" else { return out }
        // 다 쓴 뒤에 줄마다 옮긴다
        var rows = try await turned(out.flatMap { s in [("", s.title)] + s.bullets.map { ("", $0) } + (s.notes.isEmpty ? [] : [("", s.notes)]) }, lang).map(\.1)[...]
        return out.map { s in
            Slide(title: rows.removeFirst(), bullets: s.bullets.map { _ in rows.removeFirst() }, notes: s.notes.isEmpty ? "" : rows.removeFirst(), look: s.look)
        }
    }
    /// 다 써 둔 요약을 소제목과 줄로 나눈다: (주제와 그 요점, 핵심 요약, 할 일)
    static func outline(_ summary: String) -> ([(String, [String])], [String], [String]) {
        var heads: [(String, [String])] = [], core: [String] = [], jobs: [String] = [], now = ""
        for raw in summary.components(separatedBy: "\n") {
            let s = raw.trimmingCharacters(in: .whitespaces)
            if s.hasPrefix("## ") { now = s.dropFirst(3).trimmingCharacters(in: .whitespaces); if !isCore(now), !isJob(now), !isQuiz(now) { heads.append((now, [])) }; continue }
            guard !now.isEmpty, let m = s.firstMatch(of: /^(?:[-•*]|\d+[.)])\s+(?:\[[ x]\]\s*)?(?:★\s*)?(.+)$/) else { continue }
            let t = String(m.1).replacingOccurrences(of: "( ?\\[(p\\.)?[0-9:]+\\])+$|\\*\\*", with: "", options: .regularExpression)
            if t == "없음" { continue }
            if isCore(now) { core.append(t) } else if isJob(now) { jobs.append(t.replacingOccurrences(of: " \\(미정\\)$", with: "", options: .regularExpression)) } else if !isQuiz(now) { heads[heads.count - 1].1.append(t) }
        }
        return (heads.filter { !$0.1.isEmpty }, core, jobs)
    }
    /// 슬라이드를 만들 때의 지시문. 여느 지시문을 쓰면 표지에 "회의 녹음 정리"라고 적는다
    private static let maker = "당신은 발표 자료를 만드는 한국어 편집자입니다. 다룰 내용을 받으면 그 안의 말로만 쓰고, 지어내지 않습니다."
    /// 한 장의 내용: "머리말: 설명" 두 줄에서 네 줄과 말할 내용
    private static func points(_ head: String, _ lines: [String], _ wish: String, _ told: [String]) async throws -> ([String], String) {
        typealias S = DynamicGenerationSchema
        let word = S(type: String.self)
        let one = S(name: "Row", properties: [.init(name: "label", description: "그 줄을 한눈에 알려 주는 명사, 10자 안쪽", schema: word), .init(name: "text", description: "설명, 45자 안쪽", schema: word)])
        let root = S(name: "Page", properties: [.init(name: "rows", schema: S(arrayOf: one, minimumElements: 2, maximumElements: 4)), .init(name: "speech", description: "발표자가 듣는 사람에게 할 말, 줄의 내용을 이어서 풀어 주는 두 문장", schema: word)])
        let from = lines.isEmpty ? "널리 알려진 확실한 것만 쓰고, 지어낸 숫자나 이름은 쓰지 마세요." : "아래 내용만으로 쓰세요."
        let c = try await ask("\(wish)발표 자료의 한 장을 쓰세요. 이 장의 제목은 '\(head)'입니다. \(from) 줄마다 서로 다른 것을 말하세요.\(told.isEmpty ? "" : " 아래는 앞 장에서 이미 한 말이니 되풀이하지 마세요.\n\n[앞에서 한 말]\n" + told.suffix(12).map { "- " + $0 }.joined(separator: "\n"))\(lines.isEmpty ? "" : "\n\n" + spread(lines, 8).map { "- " + $0 }.joined(separator: "\n"))", GenerationSchema(root: root, dependencies: []), 420, as: maker)
        return (rowed(try c.value([GeneratedContent].self, forProperty: "rows").map { (try $0.value(String.self, forProperty: "label"), try $0.value(String.self, forProperty: "text")) }, lines), said(try c.value(String.self, forProperty: "speech"), head))
    }
    /// 머리말과 설명을 한 줄로 잇는다. 같은 말을 되풀이한 줄과, 자료에 없는 숫자나 자료에 없는 말로 된 줄은 뺀다. 그래서 두 줄이 안 되면 자료의 줄을 그대로 쓴다
    static func rowed(_ l: [(String, String)], _ from: [String]) -> [String] {
        let known = Set(from.joined(separator: " ").split { !$0.isNumber }.map(String.init)), words = from.reduce(into: Set<String>()) { $0.formUnion(pairs($1)) }
        var out: [String] = [], sets: [Set<String>] = []
        for (a, b) in l {
            let h = clip(a.replacingOccurrences(of: ":", with: " "), 16), t = short(b), s = pairs(t)
            guard !h.isEmpty, t.count > 5, !sets.contains(where: { like($0, s) > 0.7 }) else { continue }
            if !from.isEmpty, !Set((h + " " + t).split { !$0.isNumber }.map(String.init)).isSubset(of: known) { continue }
            if !from.isEmpty, like(apart(t), words) < 0.5 { continue }
            // 머리말도 자료에 없는 말이면 떼고 설명만 둔다
            let own = apart(h.replacingOccurrences(of: vague, with: " ", options: .regularExpression)), odd = !from.isEmpty && !own.isEmpty && like(own, words) < 0.5
            out.append(odd ? t : h + ": " + t); sets.append(s)
        }
        for t in from where out.count < 2 {
            let s = pairs(t); if !sets.contains(where: { like($0, s) > 0.5 }) { out.append(t); sets.append(s) }
        }
        return out
    }
    /// 앞 장에서 한 말을 되풀이한 줄은 뺀다. 다 빼면 장이 비므로 두 줄은 남긴다
    static func unsaid(_ rows: [String], _ told: [String]) -> [String] {
        func label(_ s: String) -> String { String(s.prefix { $0 != ":" }).filter { !$0.isWhitespace } }
        let new = rows.filter { r in !told.contains { label($0) == label(r) || like(pairs($0), pairs(r)) > 0.6 } }
        return new.count > 1 ? new : Array((new + rows.filter { !new.contains($0) }).prefix(2))
    }
    /// 말할 내용이 제목을 되풀이한 것뿐이면 비워 둔다
    static func said(_ s: String, _ head: String) -> String { let t = s.trimmingCharacters(in: .whitespacesAndNewlines); return t.count < 15 || like(pairs(t), pairs(head)) > 0.7 && t.count < head.count + 12 ? "" : t }
    /// 숫자로 보여 줄 만한 것: "숫자와 단위: 그 숫자의 뜻". 숫자가 들어간 줄에서만 뽑고, 그 줄에 없는 숫자는 뺀다
    private static func figures(_ l: [String]) async throws -> [String] {
        let some = l.filter { $0.range(of: "[0-9]+ ?(\(units))", options: .regularExpression) != nil }
        guard some.count > 1 else { return [] }
        typealias S = DynamicGenerationSchema
        let one = S(name: "Figure", properties: [.init(name: "number", description: "숫자와 단위만, 8자 안쪽", schema: S(type: String.self)), .init(name: "meaning", description: "그 숫자가 무엇인지, 30자 안쪽", schema: S(type: String.self))])
        let root = S(name: "Figures", properties: [.init(name: "figures", schema: S(arrayOf: one, minimumElements: 2, maximumElements: min(4, some.count)))])
        return figured(try await ask("아래 내용에서 크게 보여 줄 만한 숫자를 고르세요. 날짜는 빼세요.\n\n" + spread(some, 8).map { "- " + $0 }.joined(separator: "\n"), GenerationSchema(root: root, dependencies: []), 220)
            .value([GeneratedContent].self, forProperty: "figures").map { (try $0.value(String.self, forProperty: "number"), try $0.value(String.self, forProperty: "meaning")) }, some)
    }
    private static let units = "개|명|원|만|억|천|%|퍼센트|배|분|시간|초|번|회|건|점|권|대|곳|년|달|kg|km"
    static func figured(_ l: [(String, String)], _ from: [String]) -> [String] {
        let flat = from.map { $0.filter { !$0.isWhitespace } }
        var out: [String] = [], seen: Set<String> = []
        for (a, b) in l {
            var n = a.trimmingCharacters(in: .whitespaces); let t = short(b)
            // 숫자만 적었으면 자료에서 단위를 찾아 붙인다. 단위가 없거나("10버튼") "3개 반"처럼 잘린 것은 뺀다
            if n.allSatisfy(\.isNumber) {
                guard let r = from.lazy.compactMap({ s in s.range(of: "(?<![0-9.,])\(n) ?(\(units))(?! ?반)", options: .regularExpression).map { String(s[$0]) } }).first else { continue }
                n = r
            }
            guard like(apart(t), from.reduce(into: []) { $0.formUnion(pairs($1)) }) >= 0.5 else { continue }
            guard n.contains(where: \.isNumber), n.count <= 10, !hasDate(n), t.count > 4, seen.insert(n).inserted, flat.contains(where: { $0.contains(n.filter { !$0.isWhitespace }) }) else { continue }
            out.append(n + ": " + t)
        }
        return out.count > 1 ? out : []
    }
    private static func recap(_ l: [String]) async throws -> [String] {
        typealias S = DynamicGenerationSchema
        let root = S(name: "Recap", properties: [.init(name: "lines", description: "꼭 기억할 것 하나, 35자 안쪽의 한 문장", schema: S(arrayOf: S(type: String.self), minimumElements: 3, maximumElements: 4))])
        return try await ask("발표를 마치며 보여 줄 정리를 쓰세요. 아래 내용만으로, 서로 다른 것을 쓰세요.\n\n" + spread(l, 10).map { "- " + $0 }.joined(separator: "\n"), GenerationSchema(root: root, dependencies: []), 220, as: maker).value([String].self, forProperty: "lines").map(short).filter { $0.count > 5 }
    }
}
