import Foundation

struct Segment: Equatable {
    var start = 0.0, end = 0.0
    var text: String
    var spk: Int?
    var p = false
    var page: Int?

    init(start: Double = 0, end: Double = 0, text: String, spk: Int? = nil, p: Bool = false, page: Int? = nil) {
        self.start = start; self.end = end; self.text = text; self.spk = spk; self.p = p; self.page = page
    }
    init?(_ d: [String: Any]) {
        guard let t = d["text"] as? String else { return nil }
        text = t; start = d.num("start"); end = max(d.num("start"), d.num("end")); page = d["page"] as? Int
        if let s = d["spk"] as? Int, (1...99).contains(s) { spk = s }
        p = d.num("p") != 0
    }
    var json: [String: Any] {
        if let page { return ["page": page, "text": text] }
        var d: [String: Any] = ["start": start, "end": end, "text": text]
        if let spk { d["spk"] = spk }
        if p { d["p"] = 1 }
        return d
    }
}

/// 이어지는 조각들을 묶은 문단. 묶는 규칙은 pkg/Sorigul/app/sorigul.py 의 build_paragraphs 와 같다.
struct Paragraph: Identifiable, Equatable {
    var id: Int             // 첫 조각의 번호
    var last: Int           // 마지막 조각의 번호
    var start: Double, end: Double
    var spk: Int?, page: Int?
    var text: String

    static func build(_ segs: [Segment]) -> [Paragraph] {
        var out: [Paragraph] = []
        let fixed = segs.contains { $0.p }
        var fresh = false
        for (i, s) in segs.enumerated() {
            fresh = fresh || s.p
            let t = s.text.trimmingCharacters(in: .whitespacesAndNewlines)
            if t.isEmpty { continue }
            if let page = s.page {
                out.append(Paragraph(id: i, last: i, start: 0, end: 0, spk: nil, page: page, text: t)); continue
            }
            if var cur = out.last {
                let done = cur.text.last.map { ".?!。？！…".contains($0) } ?? false
                let cut = fixed ? fresh : s.spk != cur.spk || s.start - cur.end >= 2 || (cur.text.count >= 300 && done) || cur.text.count >= 600
                if !cut {
                    cur.text += " " + t; cur.end = s.end; cur.last = i
                    out[out.count - 1] = cur
                    continue
                }
            }
            out.append(Paragraph(id: i, last: i, start: s.start, end: s.end, spk: s.spk, page: nil, text: t))
            fresh = false
        }
        return out
    }
}

struct Doc: Equatable {
    var text: String, made: Double, model: String, form = "", formName = "", edited: Double?
    var raw: [String: Any] = [:]
    static func == (a: Doc, b: Doc) -> Bool { a.text == b.text && a.made == b.made && a.form == b.form }

    init(text: String, model: String, form: String = "", formName: String = "") {
        self.text = text; self.model = model; made = Date().timeIntervalSince1970; self.form = form; self.formName = formName
    }
    init?(_ d: [String: Any]?) {
        guard let d, let t = d["text"] as? String else { return nil }
        text = t; made = d.num("made"); model = d.str("model"); form = d.str("form"); formName = d.str("form_name")
        edited = d["edited"] as? Double; raw = d
    }
    var json: [String: Any] {
        var d = raw
        d["text"] = text; d["made"] = made; d["model"] = model
        if !form.isEmpty { d["form"] = form }
        if !formName.isEmpty { d["form_name"] = formName }
        if let edited { d["edited"] = edited }
        return d
    }
}

struct QuizItem: Equatable {
    var q: String, choices: [String] = [], answer = 0
    var word = "", accept: [String] = [], why = "", t: Double?
    var short: Bool { choices.isEmpty }

    init(q: String, choices: [String], answer: Int, why: String, t: Double? = nil) { self.q = q; self.choices = choices; self.answer = answer; self.why = why; self.t = t }
    init(q: String, word: String, accept: [String], why: String, t: Double? = nil) { self.q = q; self.word = word; self.accept = accept; self.why = why; self.t = t }
    init?(_ d: [String: Any]) {
        guard let text = d["q"] as? String else { return nil }
        q = text; why = d.str("why"); t = d["t"] as? Double
        if d.str("type") == "short" {
            word = d.str("answer"); accept = d["accept"] as? [String] ?? []
            if word.isEmpty { return nil }
        } else {
            choices = d["choices"] as? [String] ?? []; answer = d["answer"] as? Int ?? 0
            if choices.count < 2 || !choices.indices.contains(answer) { return nil }
        }
    }
    var json: [String: Any] {
        var d: [String: Any] = ["q": q, "why": why]
        if short { d["type"] = "short"; d["answer"] = word; d["accept"] = accept } else { d["choices"] = choices; d["answer"] = answer }
        d["t"] = t ?? NSNull()
        return d
    }
    func right(_ reply: String) -> Bool {
        let bare = { (s: String) in s.lowercased().filter { $0.isLetter || $0.isNumber } }
        return ([word] + accept).contains { !bare($0).isEmpty && bare($0) == bare(reply) }
    }
}

/// 묶음(기록)에 든 퀴즈 하나
struct Quiz: Equatable, Identifiable {
    static let levels = [("easy", "초급", "기본 개념 확인"), ("normal", "중급", "개념 간 비교 · 대조 및 응용"), ("hard", "고급", "심화 응용, 사례 적용, 복합적 사고 요구")]
    var id = UUID().uuidString, name: String, level = "easy", short = false, lang = "ko"
    var items: [QuizItem] = []

    init(name: String, level: String, short: Bool, lang: String) { self.name = name; self.level = level; self.short = short; self.lang = lang }
    init?(_ d: [String: Any]) {
        guard let n = d["name"] as? String else { return nil }
        name = n; id = d["id"] as? String ?? UUID().uuidString; level = d.str("level"); lang = d.str("lang").isEmpty ? "ko" : d.str("lang")
        items = d.list("items").compactMap(QuizItem.init); short = d["short"] as? Bool ?? items.first?.short ?? false
    }
    var json: [String: Any] { ["id": id, "name": name, "level": level, "lang": lang, "short": short, "items": items.map(\.json)] }
}

struct Slide: Equatable {
    var title: String, bullets: [String], notes = ""
    /// 표지·목차·요점·비교·순서·숫자·한마디·정리. 비어 있으면 글을 보고 정한다
    var look = ""
    init(title: String, bullets: [String], notes: String = "", look: String = "") { self.title = title; self.bullets = bullets; self.notes = notes; self.look = look }
    init?(_ d: [String: Any]) {
        guard let t = d["title"] as? String else { return nil }
        title = t; bullets = d["bullets"] as? [String] ?? []; notes = d.str("notes"); look = d.str("look")
    }
    var json: [String: Any] {
        var d: [String: Any] = ["title": title, "bullets": bullets]
        if !notes.isEmpty { d["notes"] = notes }
        if !look.isEmpty { d["look"] = look }
        return d
    }
}

struct Ask: Equatable {
    var q: String, a: String, at: Double, next: [String] = []
    var raw: [String: Any] = [:]
    static func == (a: Ask, b: Ask) -> Bool { a.q == b.q && a.a == b.a && a.at == b.at }
    init(q: String, a: String, next: [String] = []) { self.q = q; self.a = a; self.next = next; at = Date().timeIntervalSince1970 }
    init?(_ d: [String: Any]) {
        guard let q = d["q"] as? String, let a = d["a"] as? String else { return nil }
        self.q = q; self.a = a; at = d.num("at"); next = d["next"] as? [String] ?? []; raw = d
    }
    var json: [String: Any] { raw.merging(["q": q, "a": a, "at": at, "next": next]) { $1 } }
}

private func sane(_ x: Double) -> Double { min(max(x, -1e15), 1e15) }
extension [String: Any] {
    func str(_ k: String) -> String { self[k] as? String ?? "" }
    /// 다른 데서 가져온 기록의 터무니없이 큰 수는 정수로 바꿀 때 앱을 멈추게 한다
    func num(_ k: String) -> Double { sane((self[k] as? NSNumber)?.doubleValue ?? 0) }
    func dict(_ k: String) -> [String: Any] { self[k] as? [String: Any] ?? [:] }
    func list(_ k: String) -> [[String: Any]] { self[k] as? [[String: Any]] ?? [] }
}

/// 기록 하나. 파일의 모양은 docs/BACKEND_CONTRACT.md 와 같고, 모르는 칸은 raw 에 두었다가 그대로 다시 쓴다.
@Observable final class Record: Identifiable, Hashable {
    enum Kind: String { case record, file, youtube, pdf, quiz, slides, trans }

    let id: String
    var title: String
    var filename = ""
    var date = ""
    var people = ""
    var lang = "ko"
    var quality = ""
    var engine = ""
    var created: Double
    var updated: Double
    var duration = 0.0
    var trashed: Double?
    var kind: Kind
    var segments: [Segment] = [] { didSet { paragraphs = Paragraph.build(segments) } }
    private(set) var paragraphs: [Paragraph] = []
    var docs: [String: Doc] = [:]
    var folder = ""
    var star = false
    var memo = ""
    var audio = ""
    var link = ""
    var file = ""
    var terms: [String] = []
    var names: [String: String] = [:]
    var marks: [Double] = []
    var asks: [Ask] = []
    var quizzes: [Quiz] = []
    var slides: [Slide] = []
    var from: [String] = []
    var trans: [String: Any] = [:]
    /// 켜 둔 공유 링크와 끄는 암호. 다른 기기로 옮기는 파일에는 담지 않는다(exported)
    struct Link: Codable, Equatable, Sendable { var id: String, pass: String }
    var shared: Link?
    /// 공유 페이지에 마지막으로 올린 글의 지문
    @ObservationIgnored var sharedPrint = ""
    /// 공유 페이지에 올린 녹음의 지문(Shares.face). 아직 다 올리지 않았으면 비어 있다
    var sharedSound = ""
    /// 받아쓰는 중이면 얼마나 했는지(0~1). 파일에는 적지 않는다. failure 는 잘못된 까닭이고, 다시 켜도 보이게 적어 둔다.
    var progress: Double?
    var stage = ""
    var failure: String?
    @ObservationIgnored var raw: [String: Any] = [:]

    static func == (a: Record, b: Record) -> Bool { a === b }
    func hash(into h: inout Hasher) { h.combine(id) }

    static func newID() -> String {
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyyMMdd-HHmmss"
        return f.string(from: .now) + "-" + String(format: "%06x", UInt32.random(in: 0..<(1 << 24)))
    }

    init(title: String, kind: Kind, id: String = Record.newID()) {
        self.id = id; self.title = title; self.kind = kind
        let now = Date().timeIntervalSince1970
        created = now; updated = now
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"; date = f.string(from: .now)
    }

    init?(_ d: [String: Any], id: String? = nil) {
        guard let rid = id ?? d["id"] as? String, let segs = d["segments"] as? [[String: Any]] else { return nil }
        self.id = rid
        let doc = d.str("source") == "doc"
        kind = Kind(rawValue: d.str("app_kind")) ?? (doc ? .pdf : d.str("link").isEmpty ? (d.str("filename").isEmpty ? .record : .file) : .youtube)
        title = d.str("title").isEmpty ? (doc ? "문서" : "녹음") : d.str("title")
        created = d.num("created"); updated = d.num("updated") == 0 ? d.num("created") : d.num("updated"); duration = d.num("duration")
        filename = d.str("filename"); date = d.str("date"); people = d.str("people"); lang = d.str("lang"); quality = d.str("quality"); engine = d.str("engine")
        folder = d.str("folder"); star = d["star"] as? Bool ?? false; memo = d.str("memo"); audio = d.str("audio"); link = d.str("link"); file = d.str("file")
        terms = d["terms"] as? [String] ?? []; names = d["spk_names"] as? [String: String] ?? [:]
        marks = (d["marks"] as? [NSNumber] ?? []).map { sane($0.doubleValue) }
        trashed = (d["trashed"] as? NSNumber)?.doubleValue
        docs = d.dict("docs").compactMapValues { Doc($0 as? [String: Any]) }
        asks = d.list("asks").compactMap(Ask.init)
        quizzes = d.list("quizzes").compactMap(Quiz.init)
        if quizzes.isEmpty, let q = Quiz(d.dict("quiz").merging(["name": "퀴즈 1"]) { a, _ in a }), !q.items.isEmpty { quizzes = [q] } // 다른 소리글이 만든 퀴즈
        slides = d.dict("slides").list("items").compactMap(Slide.init)
        trans = d.dict("trans"); from = d["made_from"] as? [String] ?? []
        failure = d["failure"] as? String
        let l = d.dict("app_share"); if !l.str("id").isEmpty { shared = Link(id: l.str("id"), pass: l.str("pass")); sharedPrint = l.str("print"); sharedSound = l.str("sound") }
        raw = d
        segments = segs.compactMap(Segment.init)
        paragraphs = Paragraph.build(segments)
    }

    var isDoc: Bool { kind == .pdf }
    /// 화면에서 이 기록의 글을 부르는 말
    var said: String { isDoc ? "문서의 글" : "받아쓴 글" }
    /// 받아쓴 기록(보드)인가. 퀴즈·슬라이드·번역은 저마다의 목록에만 나온다.
    var isBoard: Bool { [.record, .file, .youtube].contains(kind) }

    /// 받아쓰기나 만들기가 끝난 때. 이름이나 폴더만 고쳐도 바뀌는 updated 와 다르다. 적어 둔 것이 없으면 만든 때로 본다.
    var ended: Double {
        get { let t = raw.num("app_ended"); return t == 0 ? created : t }
        set { raw["app_ended"] = newValue }
    }
    /// 볼 것이 들어 있는가
    var made: Bool { !segments.isEmpty || !slides.isEmpty || quizzes.contains { !$0.items.isEmpty } }

    /// 기억해 둔 목소리로 이름이 저절로 붙은 사람들. 사용자가 이름을 고르면 빠진다.
    var guessed: [Int] {
        get { (raw["spk_guess"] as? [NSNumber] ?? []).map(\.intValue) }
        set { raw["spk_guess"] = newValue.isEmpty ? nil : newValue }
    }
    var speakers: [Int] { Array(Set(segments.compactMap(\.spk))).sorted() }
    /// 이 대목들을 다른 사람의 말로 바꾼다. 문단이 나뉜 자리는 그대로 둔다.
    func give(_ list: some Sequence<Int>, to spk: Int) {
        var segs = segments
        for q in paragraphs { segs[q.id].p = true }
        for i in list { segs[i].spk = spk }
        segments = segs
    }
    func name(_ spk: Int?) -> String { let n = spk ?? 1; return names[String(n)] ?? "참석자 \(n)" }

    var script: String { text(stamps: true) }

    func text(stamps: Bool, people: Bool = true) -> String {
        paragraphs.map { p in
            if let page = p.page { return stamps ? "[p.\(page)] \(p.text)" : p.text }
            return (stamps ? "[\(clock(p.start))] " : "") + (people && p.spk != nil ? name(p.spk) + ": " : "") + p.text
        }.joined(separator: "\n\n")
    }

    var json: [String: Any] {
        var d = raw
        d["id"] = id; d["title"] = title; d["filename"] = filename; d["created"] = created; d["updated"] = updated
        d["date"] = date; d["people"] = people; d["duration"] = duration; d["lang"] = lang; d["quality"] = quality; d["engine"] = engine
        d["segments"] = segments.map(\.json); d["script"] = script.isEmpty ? "" : script + "\n"
        d["docs"] = docs.mapValues(\.json); d["folder"] = folder; d["star"] = star; d["memo"] = memo; d["audio"] = audio; d["terms"] = terms
        d["app_kind"] = kind.rawValue
        func put(_ k: String, _ v: Any, _ empty: Bool) { if empty { d.removeValue(forKey: k) } else { d[k] = v } }
        put("spk_names", names, names.isEmpty); put("marks", marks, marks.isEmpty); put("asks", asks.map(\.json), asks.isEmpty)
        put("link", link, link.isEmpty); put("file", file, file.isEmpty); put("trans", trans, trans.isEmpty); put("made_from", from, from.isEmpty)
        put("app_share", ["id": shared?.id ?? "", "pass": shared?.pass ?? "", "print": sharedPrint, "sound": sharedSound], shared == nil)
        put("failure", failure ?? "", failure == nil); put("trashed", trashed ?? 0, trashed == nil)
        let first = quizzes.first { !$0.items.isEmpty }     // 다른 소리글은 'quiz' 한 칸만 읽는다
        put("quiz", d.dict("quiz").merging(["items": first?.items.map(\.json) ?? [], "level": first?.level ?? "normal", "made": d.dict("quiz")["made"] ?? updated]) { $1 }, first == nil)
        put("quizzes", quizzes.map(\.json), quizzes.isEmpty)
        put("slides", d.dict("slides").merging(["items": slides.map(\.json), "of": "script", "made": d.dict("slides")["made"] ?? updated]) { $1 }, slides.isEmpty)
        if isDoc { d["source"] = "doc"; d["pages"] = max(Int(raw.num("pages")), segments.compactMap(\.page).max() ?? 0) }
        return d
    }

    /// 다른 기기로 옮기는 파일의 모양. 이 기기에만 뜻이 있는 칸은 뺀다.
    var exported: [String: Any] {
        let drop: Set<String> = ["id", "audio", "updated", "spk_voices", "spk_auto", "digest", "notes", "fix_undo", "spk_undo", "trashed", "file", "failure", "made_from", "app_ended", "app_share", "app_ask"]
        return json.filter { !drop.contains($0.key) && !$0.key.contains("voice") && !$0.key.hasPrefix("todo_") }
    }
}
