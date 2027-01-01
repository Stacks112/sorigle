import AVFoundation
import PDFKit
import SwiftUI

/// 시간이 걸리는 일(받아쓰기, 요약, 퀴즈, 슬라이드, 번역)을 맡는다. 화면을 떠나도 이어진다.
@MainActor @Observable final class Work {
    /// 받아쓰기를 맡긴 뒤의 안내
    static let begun = "받아쓰기를 시작했어요.\n진행 상황은 내 작업에서 볼 수 있어요."
    struct Setup { var lang = "ko", form = "", folder = "", people = true, words = false }

    let library: Library, prefs: Prefs
    private(set) var writing: [String: String] = [:]         // 기록마다 지금 쓰고 있는 요약
    private(set) var flowing: Set<String> = []                // 쓰고 있는 것이 시간순 요약인 기록
    private(set) var busy: Set<String> = []
    @ObservationIgnored private var tasks: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private var line: Task<Void, Never>?

    init(library: Library, prefs: Prefs) {
        self.library = library; self.prefs = prefs
        library.dropped = { [weak self] r in self?.stop(r); self?.stopSummary(r) }
        for r in library.alive where !r.segments.isEmpty && r.isBoard { r.failure = nil }
        // 받아쓰다가 앱이 꺼진 기록은 다시 할 수 있게 알린다. 기기 안에서 하던 것은 mend 에서 저절로 한 번 더 한다
        for r in library.alive where r.segments.isEmpty && r.isBoard && r.failure == nil {
            r.failure = "받아쓰기가 끝나기 전에 앱이 꺼졌어요. 다시 받아쓰기를 눌러 주세요."
            if r.kind != .youtube, !again.contains(r.id) { cut.append(r) }
        }
        for r in library.alive where r.kind == .slides && r.slides.isEmpty && r.failure == nil { r.failure = "슬라이드를 다 만들기 전에 앱이 꺼졌어요. 다시 해 주세요." }
        for r in library.alive where r.kind == .trans && r.segments.isEmpty && r.failure == nil { r.failure = "번역을 다 하기 전에 앱이 꺼졌어요. 문서를 다시 골라 번역해 주세요." }
    }

    // MARK: 끊긴 일
    @ObservationIgnored private var cut: [Record] = []
    /// 저절로 다시 받아쓰기 시작한 기록. 거기서 또 꺼지면 다시 하지 않고 사용자가 누르게 둔다.
    private var again: [String] { get { UserDefaults.standard.stringArray(forKey: "again") ?? [] } set { UserDefaults.standard.set(newValue, forKey: "again") } }
    /// 묻지 않고 받아써도 되는가. 녹음이 구글로 나가는 설정이면 사용자가 누를 때만 한다.
    private var inside: Bool { !(prefs.cloudHear && prefs.hasKey) }

    /// 앱이 꺼져서 끊긴 일을 잇는다: 끝내지 못한 녹음을 보드로 남기고, 받아쓰던 것을 다시 받아쓴다. 남긴 녹음의 수를 돌려준다.
    func mend() async -> Int {
        let list = cut; cut = []
        if inside { for r in list where library.audio(r) != nil { again.append(r.id); hear(r, Setup(lang: r.lang, folder: r.folder, people: prefs.showPeople, words: prefs.useWords)) } }
        for r in library.all where r.isDoc && r.progress == nil { if let n = r.raw["reading"] as? Int { if n < 2 { reread(r) } else { r.raw["reading"] = nil; library.save(r, touch: false) } } }
        return await save(Take.left(but: Recorder.live).filter { $0.note["watch"] == nil })
    }

    @ObservationIgnored private var taking = false
    /// 애플워치에서 받아 둔 녹음을 보드로 만들고 받아쓴다. 만든 수를 돌려준다.
    func wrist() async -> Int {
        guard !taking else { return 0 }
        taking = true; defer { taking = false }
        var n = 0
        while case let k = await save(Take.left(but: Recorder.live).filter { $0.note["watch"] != nil }), k > 0 { n += k }     // 만드는 사이에 온 것까지
        return n
    }

    private func save(_ takes: [Take]) async -> Int {
        var n = 0
        for take in takes {
            var note = take.note
            let tries = (note["tries"] as? Int ?? 0) + 1
            note["tries"] = tries; take.note = note
            // 살리다가 앱이 또 꺼졌던 녹음이면, 다듬지도 받아쓰지도 않고 소리만 남긴다
            guard let url = try? await take.seal(plain: tries > 2) else { if take.hollow { take.drop() }; continue }
            if (try? keep(take, url, late: true, quiet: !inside || tries > 2)) != nil { take.drop(); n += 1 }
        }
        return n
    }

    /// 녹음을 보드로 만들고 받아쓴다. late 는 나중에 살려 낸 녹음(만든 때를 녹음한 때로 적는다), quiet 면 받아쓰지 않고 둔다.
    func keep(_ take: Take, _ url: URL, late: Bool = false, quiet: Bool = false) throws {
        let n = take.note, name = n.str("title").trimmingCharacters(in: .whitespaces)
        let setup = n["watch"] != nil ? prefs.setup : Setup(lang: n.str("lang").isEmpty ? prefs.lang : n.str("lang"), form: n.str("form"), folder: n.str("folder"), people: n["people"] as? Bool ?? true, words: n["words"] as? Bool ?? false)
        let r = try add(sound: url, title: name.isEmpty ? "녹음" : name, kind: .record, memo: n.str("memo"), marks: n["marks"] as? [Double] ?? [], setup: setup, move: true, quiet: quiet, made: late ? n["began"] as? Double : nil)
        // 시간표와 일정의 녹음은 받아쓴 뒤에 [수업 이름] 뒤로 이름을 지어 붙인다. 직접 바꾼 이름은 그대로 둔다
        if !n.str("plan").isEmpty { r.raw["title_head"] = n.str("plan") } else if !name.isEmpty, !name.hasSuffix(" 녹음") { r.raw["title_by"] = "user" }
        if quiet, n["watch"] != nil { r.failure = inside ? "워치에서 온 녹음이에요. 다시 받아쓰기를 눌러 주세요." : "워치에서 온 녹음이에요. 다시 받아쓰기를 누르면 구글로 보내 받아써요." }
        if !n.list("refs").isEmpty { r.raw["refs"] = n.list("refs") }
        library.save(r, touch: false)
    }

    // MARK: 소리와 영상
    /// 소리 파일을 기록 폴더로 옮기고 받아쓴다. move: 우리가 녹음한 임시 파일이면 옮긴다.
    func add(sound url: URL, title: String, kind: Record.Kind, memo: String = "", marks: [Double] = [], setup: Setup, move: Bool, quiet: Bool = false, made: Double? = nil) throws -> Record {
        let r = Record(title: title, kind: kind)
        r.audio = r.id + "." + url.pathExtension.lowercased()
        let to = library.home.appending(path: r.audio)
        if move { try FileManager.default.moveItem(at: url, to: to) } else { try FileManager.default.copyItem(at: url, to: to) }
        if kind == .file { r.filename = url.lastPathComponent }
        r.memo = memo; r.marks = marks; r.folder = setup.folder; r.lang = setup.lang
        if let made { r.created = made }
        if quiet { r.failure = "녹음하다가 앱이 꺼졌어요. 그때까지의 소리는 있으니 다시 받아쓰기를 눌러 주세요." }
        library.add(r)
        if !quiet { hear(r, setup) }
        return r
    }

    func add(video link: String, title: String, setup: Setup) -> Record {
        let r = Record(title: title, kind: .youtube)
        r.link = link; r.folder = setup.folder; r.lang = setup.lang
        library.add(r)
        hear(r, setup)
        return r
    }

    func hear(_ r: Record, _ setup: Setup) {
        r.failure = nil; r.progress = 0; r.stage = "차례를 기다리는 중"; r.lang = setup.lang
        let before = line
        let words = setup.words ? library.words : []
        Shift.shared.begin(r.id, r.title) { (r.progress ?? 0, r.stage) }
        let task = Task {
            defer { Shift.shared.end(r.id); again.removeAll { $0 == r.id } }
            await before?.value
            guard !Task.isCancelled, r.trashed == nil else { r.progress = nil; return }
            let app = UIApplication.shared
            app.isIdleTimerDisabled = true
            defer { app.isIdleTimerDisabled = false; r.progress = nil; tasks[r.id] = nil }
            let step: Hearing.Step = { @MainActor done, note in r.progress = done; r.stage = note }
            do {
                var segs: [Segment]
                if r.kind == .youtube {
                    r.stage = "영상을 받아쓰는 중"
                    let got = try await AI.shared.watch(r.link, lang: setup.lang, step: step)
                    segs = got.segs
                    if segs.isEmpty { throw Trouble("영상에서 말소리를 찾지 못했어요. 공개된 영상인지 확인해 주세요.") }
                    r.duration = segs.last!.end; r.engine = "cloud"
                    if !got.whole { trouble = "영상이 길어서 \(clock(r.duration))까지만 받아썼어요." }
                } else {
                    guard let url = library.audio(r) else { throw Trouble("녹음 파일을 찾지 못했어요.") }
                    r.duration = (try? await AVURLAsset(url: url).load(.duration).seconds) ?? 0
                    let cloud = prefs.cloudHear && prefs.hasKey
                    let out = try await Hearing.write(url, lang: setup.lang, words: words, people: setup.people, cloud: cloud, keen: prefs.keen && Keen.shared.hears(setup.lang), crowd: prefs.crowd && Keen.crowd.fits, step: step)
                    segs = out.segs; r.engine = cloud ? "cloud" : out.keen ? "cohere" : ""; r.quality = r.engine
                    if segs.isEmpty { throw Trouble("녹음에서 말소리를 찾지 못했어요. 소리가 너무 작거나 비어 있는 파일일 수 있어요.") }
                }
                segs = await Fixes.tidy(segs, words)
                if !setup.people { segs = segs.map { var s = $0; s.spk = nil; return s } }
                r.segments = segs
                r.names = r.names.filter { k, _ in segs.contains { $0.spk == Int(k) } && !r.guessed.contains(Int(k) ?? 0) }
                r.guessed = []
                let known = Ears.shared.known(library.people)
                if setup.people, !known.isEmpty, let url = library.audio(r) {
                    r.stage = "아는 목소리를 찾는 중"
                    for (who, name) in (try? await Hearing.names(url, segs, known)) ?? [:] where r.names[String(who)] == nil { r.names[String(who)] = name; r.guessed.append(who) }
                }
                done(r); library.save(r)
                tell(r.title, "받아쓰기가 끝났어요", r.id)
                if free {
                    if prefs.autoTitle, r.raw["title_by"] == nil || r.raw.str("title_by") == "auto" { await name(r) }
                    if prefs.autoSummary { summarize(r, form: prefs.form(setup.form), refs: RefSheet.text(r)) }
                }
            } catch is CancellationError {
                r.failure = r.segments.isEmpty ? "받아쓰기를 멈췄어요. 녹음은 그대로 있어요." : nil
                library.save(r, touch: false)
            } catch {
                // 다시 받아쓰다 안 되면 먼저 받아쓴 글이 그대로 있으므로, 기록에 표시를 남기지 않고 까닭만 알린다
                let why = (error as? Trouble)?.text ?? "받아쓰지 못했어요. 녹음은 그대로 있으니 다시 해 주세요."
                if r.segments.isEmpty { r.failure = why } else { trouble = why }
                library.save(r, touch: false)
                tell(r.title, "받아쓰지 못했어요", r.id)
            }
        }
        line = task; tasks[r.id] = task
    }

    func stop(_ r: Record) { tasks[r.id]?.cancel(); tasks[r.id] = nil }

    private func name(_ r: Record) async {
        let t = RecordText(r)
        // 이 기기의 AI는 글의 앞부분만 보고 이름을 지으므로, 요약이 있으면 거기서 지은 제목을 쓴다
        var got = AI.spot(nil, .name) == .device && t.summary.hasPrefix("# ") ? String(t.summary.prefix { $0 != "\n" }) : nil
        if got == nil { got = try? await AI.shared.ask(Prompts.title(t, t.text), job: .name) }
        guard let s = got else { return }
        let clean = s.split(separator: "\n").first.map { String($0).trimmingCharacters(in: CharacterSet(charactersIn: " \"'“”#*.")) } ?? ""
        if !clean.isEmpty, clean.count <= 60 { let head = r.raw.str("title_head"); r.title = head.isEmpty ? clean : "[\(head)] \(clean)"; r.raw["title_by"] = "ai"; library.save(r) }
    }

    // MARK: 문서
    func add(pdf url: URL, folder: String = "") throws -> Record {
        guard let data = try? Data(contentsOf: url), let doc = PDFDocument(data: data), !doc.isLocked else { throw Trouble("이 PDF 파일을 열지 못했어요. 암호가 걸려 있는지 확인해 주세요.") }
        let r = Record(title: url.deletingPathExtension().lastPathComponent, kind: .pdf)
        r.file = r.id + ".pdf"; r.filename = url.lastPathComponent; r.folder = folder
        try FileManager.default.copyItem(at: url, to: library.home.appending(path: r.file))
        r.raw["pages"] = doc.pageCount
        read(r, data, doc)
        return r
    }
    /// 문서의 글을 다시 읽는다.
    func reread(_ r: Record) {
        guard r.progress == nil, let data = try? Data(contentsOf: library.home.appending(path: r.file)), let doc = PDFDocument(data: data) else { return }
        r.failure = nil; read(r, data, doc)
    }
    private func read(_ r: Record, _ data: Data, _ doc: PDFDocument) {
        let big = doc.pageCount > Paper.many, (early, bare) = big ? ([], []) : (Paper.pages(doc), Scan.blank(doc))
        func fill(_ p: [String]) { r.segments = p.enumerated().compactMap { $1.isEmpty ? nil : Segment(text: $1, page: $0 + 1) } }
        func next() { if free, prefs.autoSummary { summarize(r, form: nil, refs: RefSheet.text(r)) } }
        if !big { fill(early) }
        guard big || !bare.isEmpty else { if library.find(r.id) == nil { library.add(r) } else { library.save(r) }; next(); return }
        // 쪽이 많은 문서와 글자가 그림으로 든 쪽은 뒤에서 읽는다. 읽다가 앱이 꺼지면 다음에 켤 때 한 번 더 읽는다(mend)
        r.raw["reading"] = (r.raw["reading"] as? Int ?? 0) + 1
        _ = make(r, "글자를 읽는 중") {
            defer { r.raw["reading"] = nil }
            let (pages, blank) = big ? await Paper.read(data) : (early, bare)
            if big { guard !Task.isCancelled else { throw Trouble("글자 읽기를 멈췄어요") }; fill(pages) }
            var all = pages
            if !blank.isEmpty { do { for (n, t) in try await Scan.read(data, blank, { r.progress = $0 }) where t.count > all[n].count { all[n] = t } }
            catch { guard Task.isCancelled else { throw error }; if r.segments.isEmpty { throw Trouble("글자 읽기를 멈췄어요") }; return }
            fill(all) }
            if r.segments.isEmpty { throw Trouble("이 PDF에서 글자를 찾지 못했어요.") }
            next()
        }
    }
    /// 만들기에 쓸 자료 가운데 아직 글자를 읽고 있는 PDF 를 기다린다.
    private func settle(_ list: [Record]) async throws -> String {
        while list.contains(where: { $0.kind == .pdf && $0.progress != nil }) { try await Task.sleep(for: .seconds(0.3)) }
        let text = list.map(\.script).filter { !$0.isEmpty }.joined(separator: "\n\n")
        if !list.isEmpty, text.isEmpty { throw Trouble("고른 자료에 글이 없어요") }
        return text
    }

    // MARK: 요약
    /// 받아쓴 뒤에 묻지 않고 요약하고 이름을 지어도 되는가. 글이 구글로 나가면 ‘다음부터 묻지 않기’를 고른 사람만 된다.
    private var free: Bool { switch AI.spot(nil, .sum) { case .device: true; case .google, .ours: !prefs.asksSummary; case .none: false } }
    /// flow 면 시간순 요약을 만든다. 이 기기의 AI는 한 번 읽어 요약과 시간순 요약을 함께 만든다.
    func summarize(_ r: Record, form: Form?, refs: String = "", lang: String = "ko", flow: Bool = false) {
        guard !busy.contains(r.id) else { return }
        busy.insert(r.id); writing[r.id] = ""; if flow { flowing.insert(r.id) }
        let t = RecordText(r), new = r.docs["summary"] == nil && r.kind != .pdf
        Shift.shared.begin("sum" + r.id, r.title) { (0, "요약하는 중") }
        tasks["sum" + r.id] = Task {
            defer { Shift.shared.end("sum" + r.id); busy.remove(r.id); writing[r.id] = nil; flowing.remove(r.id); tasks["sum" + r.id] = nil }
            do {
                let by = AI.name(.sum), id = r.id
                let live: @Sendable (String) async -> Void = { @MainActor [weak self] in self?.writing[id] = $0 }
                var text = "", order = ""
                if AI.spot(nil, .sum) == .device {      // 작은 AI에는 나눠서 시킨다
                    let got = try await Digest.make(t.text, doc: t.doc, memo: t.memo, refs: refs, form: form, out: lang, brief: !flow, live: live)
                    text = got.text; order = got.flow
                    if got.missed > 0 { trouble = "이 기기의 AI가 읽지 못한 부분이 있어, 그 부분은 요약에서 빠졌어요." }
                } else if flow {
                    order = Work.tidy(try await AI.shared.ask(Prompts.flow(t, source: try await Work.fit(t.text, .sum), out: lang), job: .sum, seconds: r.duration, live: live))
                    if Flow(order).chapters.isEmpty { throw Trouble("시간순으로 정리하지 못했어요. 한 번 더 해 주세요.") }
                } else {
                    text = try await AI.shared.ask(Prompts.summary(t, source: try await Work.fit(t.text, .sum), form: form, refs: refs, out: lang), job: .sum, seconds: r.duration, live: live)
                }
                if !flow { r.docs["summary"] = Doc(text: Work.tidy(text), model: by, form: form?.id ?? "meeting", formName: form?.name ?? "") }
                // 덤으로 만든 시간순 요약이 다른 AI로 따로 만들어 둔 것을 덮지 않게 한다
                if !order.isEmpty, flow || r.docs["flow"] == nil || r.docs["flow"]?.model == by { r.docs["flow"] = Doc(text: order, model: by) }
                library.save(r)
                tell(r.title, "요약이 끝났어요", r.id)
                if new, !flow, prefs.autoTitle, ["", "auto"].contains(r.raw.str("title_by")) { await name(r) }
            } catch is CancellationError {} catch { r.failure = r.segments.isEmpty ? r.failure : nil; trouble = (error as? Trouble)?.text ?? "요약하지 못했어요. 잠시 뒤에 다시 해 주세요."; tell(r.title, trouble ?? "", r.id) }
        }
    }
    func stopSummary(_ r: Record) { tasks["sum" + r.id]?.cancel() }
    var trouble: String?

    /// AI가 한 번에 읽을 수 있게 줄인다. 구글은 대개 그대로, 기기 안의 AI는 부분마다 메모를 뽑아 잇는다.
    nonisolated static func fit(_ text: String, _ job: Ours.Job = .ask) async throws -> String {
        guard text.count > AI.room(nil, job) else { return text }
        if AI.spot(nil, job) != .device { return String(text.prefix(AI.spot(nil, job) == .ours ? 560_000 : 600_000)) }
        var notes = text
        for _ in 0..<3 where notes.count > AI.room {
            var parts: [String] = [], cur = ""
            for para in notes.components(separatedBy: "\n") {
                if cur.count + para.count > AI.room, !cur.isEmpty { parts.append(cur); cur = "" }
                cur += para + "\n"
            }
            if !cur.isEmpty { parts.append(cur) }
            var out: [String] = []
            for p in parts { try Task.checkCancellation(); out.append(try await AI.shared.ask(Prompts.notes(String(p.prefix(AI.room * 2))), cap: 700)) }
            notes = out.joined(separator: "\n")
        }
        return String(notes.prefix(AI.room * 2))
    }
    nonisolated static func tidy(_ s: String) -> String {
        var t = s
        if t.hasPrefix("```") { t = t.split(separator: "\n", omittingEmptySubsequences: false).dropFirst().joined(separator: "\n").replacingOccurrences(of: "```", with: "") }
        return t.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // MARK: 퀴즈, 슬라이드, 번역
    func busy(_ r: Record) -> Bool { r.progress != nil }
    /// 새 묶음을 만들고 그 안에 첫 퀴즈를 만든다.
    func quizPack(from list: [Record], level: String, short: Bool, lang: String) -> Record {
        let n = (library.kind(.quiz).compactMap { $0.title.hasPrefix("내 퀴즈 ") ? Int($0.title.dropFirst(5)) : nil }.max() ?? 0) + 1
        let r = Record(title: "내 퀴즈 \(n)", kind: .quiz)
        r.from = list.map(\.id)
        quiz(r, level: level, short: short, lang: lang)
        return r
    }
    func quiz(_ r: Record, level: String, short: Bool, lang: String) {
        let n = (r.quizzes.compactMap { $0.name.hasPrefix("퀴즈 ") ? Int($0.name.dropFirst(3)) : nil }.max() ?? 0) + 1
        let q = Quiz(name: "퀴즈 \(n)", level: level, short: short, lang: lang)
        r.quizzes.append(q); quiz(r, again: q.id)
    }
    func quiz(_ r: Record, again id: String) {
        guard let q = r.quizzes.first(where: { $0.id == id }) else { return }
        let list = r.from.compactMap(library.find)
        r.failure = nil
        _ = make(r, "퀴즈 만드는 중...") { [weak self] in
            let source = try await self?.settle(list) ?? ""
            if source.isEmpty { throw Trouble("퀴즈에 쓴 자료가 지워졌어요.") }
            let got = AI.place == .device ? try await Digest.quiz(source, summary: list.compactMap { $0.docs["summary"]?.text }.joined(separator: "\n"), count: 20, short: q.short, level: q.level, lang: q.lang)
                : Prompts.readQuiz(try await AI.shared.ask(Prompts.quiz(try await Work.fit(source), count: 20, short: q.short, level: q.level, lang: q.lang)))
            if got.isEmpty { throw Trouble("문제를 만들지 못했어요. 자료의 글이 너무 짧지 않은지 확인해 주세요.") }
            if let i = r.quizzes.firstIndex(where: { $0.id == id }) { r.quizzes[i].items = got }
            self?.tell(r.title, "퀴즈가 준비됐어요", r.id)
        }
    }
    func slides(topic: String, from list: [Record], lang: String, web: Bool) -> Record {
        let first = topic.split(separator: "\n").first.map(String.init) ?? list.first?.title ?? "새 슬라이드"
        let r = Record(title: String(first.prefix(60)), kind: .slides)
        r.from = list.map(\.id)
        r.raw["app_ask"] = ["topic": topic, "lang": lang, "web": web] as [String: Any]
        return slides(r)
    }
    /// 기록에 적어 둔 주제와 자료로 만든다. 그래서 앱을 껐다 켠 뒤에도 다시 할 수 있다.
    @discardableResult private func slides(_ r: Record) -> Record {
        let how = r.raw.dict("app_ask"), topic = how.str("topic"), lang = how["lang"] as? String ?? "ko", web = how["web"] as? Bool ?? false
        return make(r, "슬라이드를 만드는 중") { [weak self] in
            let list = r.from.compactMap { self?.library.find($0) }
            if list.isEmpty, topic.isEmpty { throw Trouble("슬라이드에 쓴 자료가 지워졌어요.") }
            let source = try await self?.settle(list) ?? ""
            r.slides = AI.place == .device ? try await Digest.slides(topic, source, summary: list.count == 1 ? list[0].docs["summary"]?.text ?? "" : "", lang: lang) : Prompts.readSlides(try await AI.shared.ask(Prompts.slides(topic, source.isEmpty ? "" : try await Work.fit(source), count: 12, lang: lang), system: "당신은 발표 자료를 만드는 사람입니다. 요청한 형식만 씁니다.", web: web && AI.place == .google))
            if r.slides.isEmpty { throw Trouble("슬라이드를 만들지 못했어요. 주제를 조금 더 자세히 적고 다시 해 주세요.") }
            self?.tell(r.title, "슬라이드가 준비됐어요", r.id)
        }
    }
    /// inside 면 기기 안의 애플 번역으로, 아니면 AI로 옮긴다.
    func translate(_ url: URL, from: String, to lang: String, inside: Bool) throws -> Record {
        guard (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0 <= 20_000_000 else { throw Trouble("20MB 이하인 파일만 번역할 수 있어요") }
        let subs = url.pathExtension.lowercased() == "srt"
        func cut(_ text: String) throws -> (table: [[String]], all: [String], words: [Int]) {
            guard text.count <= 300_000 else { throw Trouble("30만 자까지만 번역할 수 있어요") }
            // 자막은 사이의 빈 줄이 있어야 자막 파일로 다시 쓸 수 있다
            let lines = text.components(separatedBy: .newlines).map { $0.contains("\t") ? $0 : $0.trimmingCharacters(in: .whitespaces) }.filter { subs || !$0.isEmpty }
            // 표의 줄은 칸마다 따로 옮긴다. 숫자와 기호뿐인 칸은 그대로 둔다
            let table = lines.map { $0.components(separatedBy: "\t") }, all = table.flatMap { $0 }, words = all.indices.filter { all[$0].contains(where: \.isLetter) }
            guard !words.isEmpty else { throw Trouble("이 파일에서 글자를 찾지 못했어요.") }
            return (table, all, words)
        }
        let r = Record(title: url.deletingPathExtension().lastPathComponent, kind: .trans)
        r.filename = url.lastPathComponent; r.lang = lang
        // 워드·파워포인트·엑셀·한글은 글자 자리만 바꾼 같은 모양의 파일을 만들고, 화면에는 그 파일의 글을 보여 준다
        let kind = url.pathExtension.lowercased()
        if let form = (try? Data(contentsOf: url)).flatMap({ Reform($0, kind) }) {
            guard form.rows.reduce(0, { $0 + $1.count }) <= 300_000 else { throw Trouble("30만 자까지만 번역할 수 있어요") }
            return make(r, "번역하는 중") { [weak self] in
                guard let self else { return }
                let out = try await turn(form.rows, from, lang, inside, r)
                r.file = r.id + "." + kind
                let to = library.home.appending(path: r.file)
                try form.write(Dictionary(zip(form.rows, out)) { a, _ in a }).write(to: to, options: .atomic)
                r.segments = [Segment(text: try Reader.text(to), page: 1)]
                tell(r.title, "번역이 끝났어요", r.id)
            }
        }
        // PDF 는 쪽을 그대로 깔고 문단 자리에 옮긴 글을 놓는다
        if kind == "pdf", let data = try? Data(contentsOf: url) {
            guard PDFDocument(data: data)?.isLocked == false else { throw Trouble("이 PDF 파일을 열지 못했어요. 암호가 걸려 있는지 확인해 주세요.") }
            return make(r, "글자를 읽는 중") { [weak self] in
                guard let form = try await Repaint.open(data, step: { r.progress = $0 }) else { throw Trouble("이 파일에서 글자를 찾지 못했어요.") }
                guard form.rows.reduce(0, { $0 + $1.count }) <= 300_000 else { throw Trouble("30만 자까지만 번역할 수 있어요") }
                guard let self else { return }
                r.stage = "번역하는 중"; r.progress = 0
                let got = Dictionary(zip(form.rows, try await turn(form.rows, from, lang, inside, r))) { a, _ in a }
                r.stage = "문서를 만드는 중"; r.progress = 0
                let name = r.id + ".pdf"
                do { try await form.write(got, to: library.home.appending(path: name)) { r.progress = $0 }; r.file = name } catch { try Task.checkCancellation() }   // 못 만들면 글만 보여 준다
                r.segments = [Segment(text: form.text(got), page: 1)]
                tell(r.title, "번역이 끝났어요", r.id)
            }
        }
        let (table, all, words) = try cut(Reader.text(url))
        return make(r, "번역하는 중") { [weak self] in
            guard let self else { return }
            let out = try await turn(words.map { all[$0] }, from, lang, inside, r)
            var whole = all, at = 0
            for (k, v) in zip(words, out) { whole[k] = v.components(separatedBy: .newlines).joined(separator: " ") }
            let done = table.map { row in defer { at += row.count }; return whole[at..<at + row.count].joined(separator: "\t") }
            r.segments = [Segment(text: done.joined(separator: "\n"), page: 1)]
            tell(r.title, "번역이 끝났어요", r.id)
        }
    }
    /// 줄마다 옮긴다. inside: 이 기기의 번역으로
    private func turn(_ rows: [String], _ from: String, _ lang: String, _ inside: Bool, _ r: Record) async throws -> [String] {
        if inside { return try await OnDevice.translate(rows, from: from, to: lang) { r.progress = $0 } }
        var out = rows, i = 0
        while i < rows.count {
            var j = i, size = 0
            while j < rows.count, size < 1500 { size += rows[j].count; j += 1 }
            // 답에서 빠진 줄은 그 줄만 한 번 더 시킨다
            var left = Array(i..<j)
            for go in 0..<2 where !left.isEmpty {
                let got = Prompts.readRows(try await AI.shared.ask(Prompts.trans(left.map { rows[$0] }, from: from, to: lang), system: "당신은 번역가입니다. 요청한 형식만 씁니다."), left.count)
                if got.isEmpty, go == 0 { throw Trouble("번역하지 못했어요. 잠시 뒤에 다시 해 주세요.") }
                for (k, v) in got { out[left[k]] = v }
                left = left.enumerated().filter { got[$0.offset] == nil }.map(\.element)
            }
            i = j
            r.progress = Double(i) / Double(rows.count)
        }
        return out
    }

    /// 멈추었거나 하지 못한 만들기를 처음부터 다시 하는 길. 앱을 껐다 켜면 고른 파일이 없으므로 사라진다.
    private var redo: [String: () -> Void] = [:]
    /// 이 기록을 다시 하는 길. 슬라이드는 앱을 껐다 켰어도 적어 둔 주제로 다시 만든다.
    func retry(_ r: Record) -> (() -> Void)? {
        if let go = redo[r.id] { return go }
        guard r.kind == .slides, r.slides.isEmpty, !r.raw.dict("app_ask").isEmpty else { return nil }
        return { [weak self] in guard r.progress == nil else { return }; r.failure = nil; self?.slides(r) }
    }

    private func make(_ r: Record, _ stage: String, _ run: @escaping @MainActor () async throws -> Void) -> Record {
        r.progress = 0; r.stage = stage; redo[r.id] = nil
        if library.find(r.id) == nil { library.add(r) } else { library.save(r) }
        Shift.shared.begin(r.id, r.title) { (r.progress ?? 0, r.stage) }
        tasks[r.id] = Task {
            defer { Shift.shared.end(r.id); r.progress = nil; tasks[r.id] = nil }
            do { try await run(); done(r) } catch {
                r.failure = error is CancellationError ? "만들기를 멈췄어요." : (error as? Trouble)?.text ?? "만들지 못했어요. 잠시 뒤에 다시 해 주세요."
                if !(error is CancellationError) { tell(r.title, r.failure ?? "", r.id) }      // 앱이 뒤에 있는 동안 조용히 멈춰 있지 않게
                redo[r.id] = { [weak self] in guard r.progress == nil else { return }; r.failure = nil; _ = self?.make(r, stage, run) }
            }
            library.save(r)
        }
        return r
    }

    // MARK: 알림
    /// 끝난 때를 적어 알림 목록 맨 위에 읽지 않은 것으로 올린다.
    private func done(_ r: Record) { r.ended = Date().timeIntervalSince1970; prefs.read.removeAll { $0 == r.id } }

    private func tell(_ title: String, _ body: String, _ id: String = "") {
        guard UIApplication.shared.applicationState != .active else { return Bell.clear(id) }
        if prefs.notify { Bell.done(title, body, id) }
    }
}
