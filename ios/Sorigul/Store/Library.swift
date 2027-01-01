import SwiftUI

struct Person: Identifiable, Codable, Hashable {
    var id = UUID().uuidString, name = "", org = "", email = "", note = ""
    var rank = "", job = "", phone = "", me = false
    /// 목소리를 기억해 다음 받아쓰기에서 알아본다
    var match = false
    init() {}
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func s(_ k: CodingKeys) -> String { (try? c.decode(String.self, forKey: k)) ?? "" }
        id = s(.id); name = s(.name); org = s(.org); email = s(.email); note = s(.note); rank = s(.rank); job = s(.job); phone = s(.phone)
        me = (try? c.decode(Bool.self, forKey: .me)) ?? false; match = (try? c.decode(Bool.self, forKey: .match)) ?? false
    }
}

struct Lesson: Identifiable, Codable, Hashable {
    struct Slot: Codable, Hashable { var day = 0, start = 540, end = 600 }     // 월요일이 0, 시각은 분
    var id = UUID().uuidString, name = "", color = 0, remind = true, slots = [Slot()], room = ""
}

struct Chat: Identifiable, Codable, Hashable {
    struct Turn: Codable, Hashable { var q: String, a: String, at: Double, next: [String] = [], steps: [String] = [], refs: [String] = [] }
    var id = UUID().uuidString, name = "", model = "", board = false, turns: [Turn] = [], at = Date().timeIntervalSince1970
    var title: String { name.isEmpty ? turns.first?.q ?? "새 채팅" : name }
}

struct GoneFolder: Codable, Identifiable {
    var id: String, name: String
    var made: Double, gone: Double
    var boards: [String]
}

/// 이 기기에 든 모든 기록. 파일 하나에 기록 하나씩, 앱의 문서 폴더 안 '기록' 에 둔다.
@MainActor @Observable final class Library {
    /// 폴더를 고르지 않은 보드가 있는 곳의 이름. 바꿀 수 있다.
    nonisolated static var base: String { UserDefaults.standard.string(forKey: "base-folder") ?? "기본 폴더" }
    static let maxFolders = 30, maxWords = 1000, trashDays = 30.0

    private(set) var all: [Record] = []
    var folders: [String] = [] { didSet {
        let now = Date().timeIntervalSince1970
        made = Dictionary(uniqueKeysWithValues: Set(folders).map { ($0, made[$0] ?? now) })
        write(["folders": folders, "made": made], "_folders.json")
    } }
    /// 폴더를 만든 때
    @ObservationIgnored private var made: [String: Double] = [:]
    /// 휴지통에 있는 폴더. 안에 있던 보드도 함께 휴지통에 있다.
    private(set) var gone: [GoneFolder] = [] { didSet { writeCodable("gone", gone, "_gone.json") } }
    var words: [String] = [] { didSet { write(["words": words], "_vocab.json") } }
    var people: [Person] = [] { didSet { writeCodable("people", people, "_people.json") } }
    var lessons: [Lesson] = [] { didSet { writeCodable("lessons", lessons, "_lessons.json") } }
    var chats: [Chat] = [] { didSet { writeCodable("chats", chats, "_chats.json") } }
    var saveError: String?
    @ObservationIgnored private var loading = true
    @ObservationIgnored let home: URL

    init(home: URL = URL.documentsDirectory.appending(path: "기록", directoryHint: .isDirectory)) {
        self.home = home
        try? FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
        load()
    }

    private func load() {
        made = read("_folders.json")["made"] as? [String: Double] ?? [:]
        folders = read("_folders.json")["folders"] as? [String] ?? []
        gone = readCodable("gone", "_gone.json")
        words = read("_vocab.json")["words"] as? [String] ?? []
        people = readCodable("people", "_people.json"); lessons = readCodable("lessons", "_lessons.json"); chats = readCodable("chats", "_chats.json")
        let files = (try? FileManager.default.contentsOfDirectory(at: home, includingPropertiesForKeys: nil)) ?? []
        for f in files where f.pathExtension == "json" && !f.lastPathComponent.hasPrefix("_") {
            guard let data = try? Data(contentsOf: f), let d = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let r = Record(d) else { continue }
            if let gone = r.trashed, Date().timeIntervalSince1970 - gone > Library.trashDays * 86400 { erase(r); continue }
            all.append(r)
        }
        loading = false
        for g in gone where Date().timeIntervalSince1970 - g.gone > Library.trashDays * 86400 { erase(g) }
        sort()
    }

    private func sort() { all.sort { $0.created > $1.created } }

    // MARK: 보기
    /// 알림 목록: 받아쓰기나 만들기가 끝난 것 가운데 새것 서른 개
    var notices: [Record] { Array(alive.filter { $0.progress == nil && $0.made }.sorted { $0.ended > $1.ended }.prefix(30)) }
    var alive: [Record] { all.filter { $0.trashed == nil } }
    var boards: [Record] { alive.filter(\.isBoard) }
    /// 휴지통에 따로 보이는 것. 폴더째 지운 보드는 폴더 안에 있다.
    var trash: [Record] { let inside = Set(gone.flatMap(\.boards)); return all.filter { $0.trashed != nil && !inside.contains($0.id) } }
    func inside(_ g: GoneFolder) -> [Record] { all.filter { $0.trashed != nil && g.boards.contains($0.id) } }
    func kind(_ k: Record.Kind) -> [Record] { alive.filter { $0.kind == k } }
    func find(_ id: String) -> Record? { all.first { $0.id == id } }

    // MARK: 저장
    func path(_ r: Record) -> URL { home.appending(path: r.id + (r.trashed == nil ? ".json" : ".trash.json")) }
    func audio(_ r: Record) -> URL? {
        guard !r.audio.isEmpty, !r.audio.contains("/") else { return nil }
        let u = home.appending(path: r.audio)
        return FileManager.default.fileExists(atPath: u.path) ? u : nil
    }
    func attached(_ r: Record) -> URL? { r.file.isEmpty || r.file.contains("/") ? nil : home.appending(path: r.file) }

    func add(_ r: Record) { all.append(r); sort(); save(r, touch: false) }

    /// 완전히 지운 기록은 쓰지 않는다. 화면을 닫거나 받아쓰기·요약이 끝나며 늦게 부른 저장이 지운 파일을 되살리지 않게 한다.
    func save(_ r: Record, touch: Bool = true) {
        guard all.contains(where: { $0 === r }) else { return }
        if touch { r.updated = Date().timeIntervalSince1970 }
        write(r.json, path(r).lastPathComponent)
        noted(r, false)
    }

    func move(_ list: [Record], to folder: String) { for r in list { r.folder = folder; save(r) } }

    /// 버린 기록의 받아쓰기와 요약을 멈추게 한다 (Work 가 채운다)
    @ObservationIgnored var dropped: (Record) -> Void = { _ in }
    /// 저장하거나 완전히 지운 기록을 아이폰의 검색에 알린다 (SorigulApp 이 채운다)
    @ObservationIgnored var noted: (Record, Bool) -> Void = { _, _ in }

    func toTrash(_ list: [Record]) {
        for r in list {
            dropped(r)
            let old = path(r)
            r.trashed = Date().timeIntervalSince1970
            save(r, touch: false)
            if FileManager.default.fileExists(atPath: path(r).path) { try? FileManager.default.removeItem(at: old) }
        }
    }
    func restore(_ list: [Record]) {
        for r in list {
            let old = path(r)
            r.trashed = nil
            if !folders.contains(r.folder) { r.folder = "" }
            save(r, touch: false)
            if FileManager.default.fileExists(atPath: path(r).path) { try? FileManager.default.removeItem(at: old) }
        }
    }
    /// 되돌릴 수 없다. 화면에서 먼저 묻고 부른다.
    func erase(_ r: Record) {
        dropped(r)
        for u in [path(r), audio(r), attached(r)].compactMap({ $0 }) { try? FileManager.default.removeItem(at: u) }
        all.removeAll { $0.id == r.id }
        noted(r, true)
    }
    func erase(_ g: GoneFolder) { inside(g).forEach(erase); gone.removeAll { $0.id == g.id } }
    func emptyTrash() { gone.forEach(erase); trash.forEach(erase) }

    func renameFolder(_ old: String, _ new: String) {
        if old.isEmpty { UserDefaults.standard.set(new, forKey: "base-folder"); let f = folders; folders = f; return }
        made[new] = made[old]
        folders = folders.map { $0 == old ? new : $0 }
        for r in all where r.folder == old { r.folder = new; save(r, touch: false) }
    }
    /// 수업과 이름이 같은 폴더를 만든다. 이미 있거나 자리가 없으면 그대로 둔다.
    func folder(for l: Lesson) { if !folders.contains(l.name), folders.count < Library.maxFolders { folders.append(l.name) } }

    /// 폴더를 안에 있는 보드와 함께 휴지통으로 옮긴다.
    func dropFolder(_ name: String) {
        let list = boards.filter { $0.folder == name }, now = Date().timeIntervalSince1970
        gone.append(GoneFolder(id: Record.newID(), name: name, made: made[name] ?? now, gone: now, boards: list.map(\.id)))
        toTrash(list)
        folders.removeAll { $0 == name }
    }
    func restore(_ g: GoneFolder) {
        let list = inside(g)
        if !folders.contains(g.name) { made[g.name] = g.made; folders.append(g.name) }
        list.forEach { $0.folder = g.name }
        restore(list)
        gone.removeAll { $0.id == g.id }
    }

    /// 이 녹음에 이미 있는 사람의 이름을 주면 그 사람과 하나가 된다.
    func rename(_ spk: Int, _ name: String, in r: Record) {
        if let to = r.speakers.first(where: { $0 != spk && r.name($0) == name }) {
            r.give(r.segments.indices.filter { r.segments[$0].spk == spk }, to: to)
            r.names.removeValue(forKey: String(spk)); r.guessed.removeAll { $0 == spk || $0 == to }
            save(r)
            return
        }
        if name.isEmpty { r.names.removeValue(forKey: String(spk)) } else { r.names[String(spk)] = name }
        r.guessed.removeAll { $0 == spk }
        save(r)
    }

    // MARK: 주고받기
    func exportFile(_ r: Record) throws -> URL {
        let d: [String: Any] = ["app": "sorigul", "kind": "record", "format": 1, "version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") ?? "", "record": r.exported]
        let u = URL.temporaryDirectory.appending(path: Library.safe(r.title) + ".sorigul.json")
        try JSONSerialization.data(withJSONObject: d, options: [.prettyPrinted, .withoutEscapingSlashes]).write(to: u, options: .atomic)
        return u
    }

    func importFile(_ data: Data) -> Record? {
        guard let d = try? JSONSerialization.jsonObject(with: data) as? [String: Any], d.str("app") == "sorigul", d.str("kind") == "record",
              d.num("format") == 1, let src = d["record"] as? [String: Any], let r = Record(src, id: Record.newID()) else { return nil }
        r.audio = ""; r.file = ""; r.trashed = nil; r.failure = nil; r.shared = nil
        if !folders.contains(r.folder) { r.folder = "" }
        add(r)
        return r
    }

    static func safe(_ name: String) -> String {
        let s = name.components(separatedBy: CharacterSet(charactersIn: "\\/:*?\"<>|\n\r\t")).joined(separator: "_").trimmingCharacters(in: CharacterSet(charactersIn: " ."))
        return s.isEmpty ? "녹음" : String(s.prefix(80))
    }

    /// 녹음 파일들이 차지하는 크기
    var soundBytes: Int {
        all.compactMap { audio($0) }.reduce(0) { $0 + ((try? $1.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0) }
    }
    func dropSounds() { for r in all { if let u = audio(r) { try? FileManager.default.removeItem(at: u); r.audio = ""; save(r, touch: false) } } }

    // MARK: 파일
    private func read(_ name: String) -> [String: Any] {
        guard let data = try? Data(contentsOf: home.appending(path: name)) else { return [:] }
        return (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }
    private func readCodable<T: Codable>(_ key: String, _ name: String) -> [T] {
        let list = read(name).list(key)
        return list.compactMap { d in (try? JSONSerialization.data(withJSONObject: d)).flatMap { try? JSONDecoder().decode(T.self, from: $0) } }
    }
    private func writeCodable<T: Codable>(_ key: String, _ items: [T], _ name: String) {
        let list = items.compactMap { (try? JSONEncoder().encode($0)).flatMap { try? JSONSerialization.jsonObject(with: $0) } }
        write([key: list], name)
    }
    /// 임시 파일에 다 쓴 뒤 바꿔치기하므로 쓰다가 꺼져도 앞의 것이 남는다.
    private func write(_ d: [String: Any], _ name: String) {
        guard !loading else { return }
        do {
            try JSONSerialization.data(withJSONObject: d, options: [.withoutEscapingSlashes, .sortedKeys]).write(to: home.appending(path: name), options: .atomic)
            saveError = nil
        } catch { saveError = "저장하지 못했어요. 기기의 저장 공간을 확인해 주세요." }
    }
}
