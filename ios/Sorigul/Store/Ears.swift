import Foundation

/// 참석자의 목소리를 기억했다가 다음 받아쓰기에서 알아본다.
/// 목소리의 지문은 개인 정보다. 사용자가 켠 참석자의 것만 앱 안쪽 폴더에 따로 두고, 기록이나 내보내는 파일에는 넣지 않는다.
/// 파일 앱과 백업에도 나오지 않으며, 끄거나 참석자를 지우면 바로 지운다.
@MainActor @Observable final class Ears {
    static let shared = Ears()
    private struct Print: Codable { var record: String, voice: [Float] }
    private static let most = 8          // 참석자마다 기억하는 녹음 수
    private var kept: [String: [Print]] = [:]
    @ObservationIgnored private let file = URL.applicationSupportDirectory.appending(path: "voices.json")

    private init() { kept = (try? JSONDecoder().decode([String: [Print]].self, from: Data(contentsOf: file))) ?? [:] }

    /// 목소리를 기억한 녹음의 수
    func count(_ id: String) -> Int { kept[id]?.count ?? 0 }

    func known(_ people: [Person]) -> [Voices.Known] {
        people.filter(\.match).compactMap { p in kept[p.id].flatMap { Voices.blend($0.map(\.voice)) }.map { .init(name: p.name, voice: $0) } }
    }

    /// 사용자가 이 참석자라고 정한 대목에서 목소리를 기억한다. 저절로 붙은 이름에서는 배우지 않는다. 말이 너무 적으면 false.
    @discardableResult func learn(_ p: Person, from r: Record, _ library: Library) async -> Bool {
        guard p.match, let sound = library.audio(r) else { return false }
        let who = Set(r.speakers.filter { r.name($0) == p.name && !r.guessed.contains($0) })
        guard !who.isEmpty, let v = try? await Hearing.tone(sound, r.segments, who) else { return false }
        guard library.people.contains(where: { $0.id == p.id && $0.match }) else { return false }      // 그사이 끄거나 지웠다
        kept[p.id] = Array(((kept[p.id] ?? []).filter { $0.record != r.id } + [Print(record: r.id, voice: v)]).suffix(Ears.most))
        write()
        return true
    }
    /// 막 켰을 때: 이미 이 이름을 붙여 둔 새 기록 셋에서 배운다.
    func learn(_ p: Person, _ library: Library) async {
        for r in library.boards.filter({ $0.names.values.contains(p.name) && library.audio($0) != nil }).prefix(3) { await learn(p, from: r, library) }
    }

    /// 앱을 켤 때: 기억을 끄거나 목록에서 사라진 사람의 것이 남아 있으면 지운다.
    func tidy(_ people: [Person]) {
        let on = Set(people.filter(\.match).map(\.id)), left = kept.filter { on.contains($0.key) }
        if left.count != kept.count { kept = left; write() }
    }

    func forget(_ id: String) { if kept.removeValue(forKey: id) != nil { write() } }

    private func write() {
        try? FileManager.default.createDirectory(at: .applicationSupportDirectory, withIntermediateDirectories: true)
        try? JSONEncoder().encode(kept).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        var u = file, v = URLResourceValues()
        v.isExcludedFromBackup = true
        try? u.setResourceValues(v)
    }
}
