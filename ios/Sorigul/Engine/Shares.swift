import CryptoKit
import Foundation

/// 링크로 공유한 기록들. 켠 기록의 글(요약, 스크립트, 이름, 북마크)만 소리글 서버에 두고, 녹음·메모·소리챗은 보내지 않는다.
/// 기록을 고치면 페이지도 고치고, 끄거나 기록을 버리면 페이지를 지운다. 인터넷이 끊겨 못 지운 것은 적어 두었다가 다시 지운다.
@MainActor @Observable final class Shares {
    static let shared = Shares()
    static var ready: Bool { Ours.ready }
    typealias Link = Record.Link
    /// 서버에 그 페이지가 없거나 암호가 맞지 않는다
    struct Lost: Error {}

    /// 아직 서버에서 지우지 못한 페이지
    private(set) var owed: [Link] = UserDefaults.standard.data(forKey: "sharesOwed").flatMap { try? JSONDecoder().decode([Link].self, from: $0) } ?? [] {
        didSet { UserDefaults.standard.set(try? JSONEncoder().encode(owed), forKey: "sharesOwed") }
    }
    @ObservationIgnored private var making: Set<String> = []        // 만들고 있는 주소
    @ObservationIgnored private var sending: Set<String> = []       // 고쳐 올리고 있는 기록
    @ObservationIgnored private var waiting: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private var paying: Task<Void, Never>?

    static func url(_ l: Link) -> String { (Ours.host ?? "") + "/s/" + l.id }
    private static func token(_ n: Int) -> String {
        Data((0..<n).map { _ in UInt8.random(in: 0...255) }).base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    /// 서버에 보낼 글. 아는 칸만 골라 담는다
    static func doc(_ r: Record) -> [String: Any] {
        let used = Set(r.speakers.map(String.init))
        return ["title": r.title, "day": dayText(r.created), "long": r.duration, "sum": r.docs["summary"]?.text ?? "", "form": r.docs["summary"]?.formName ?? "", "flow": r.docs["flow"]?.text ?? "",
                "names": r.names.filter { used.contains($0.key) }, "words": Prompts.often(r.paragraphs.map(\.text).joined(separator: "\n")), "marks": r.marks,
                "paras": r.paragraphs.map { p in var d: [String: Any] = ["x": p.text]; if let n = p.page { d["p"] = n } else { d["t"] = p.start }; if let s = p.spk { d["s"] = s }; return d }]
    }
    private static func print(_ d: [String: Any]) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: d, options: .sortedKeys)) ?? Data()
        return Data(SHA256.hash(data: data)).base64EncodedString()
    }

    /// 링크를 켠다. 다 올라간 뒤에 돌아온다. 껐다 켜면 새 주소가 되고, 예전 주소는 되살아나지 않는다.
    func open(_ r: Record, _ library: Library) async throws {
        let l = Link(id: Shares.token(16), pass: Shares.token(32)), d = Shares.doc(r)
        // 보내는 사이에 앱이 꺼져도 지울 수 있게 먼저 적어 둔다
        owed.append(l); making.insert(l.id); defer { making.remove(l.id) }
        do { try await Ours.shared.share(l, d) } catch { making.remove(l.id); pay(); throw error is Lost ? Trouble("링크를 만들지 못했어요. 잠시 뒤에 다시 해 주세요.") : error }
        guard r.trashed == nil, library.find(r.id) === r else { making.remove(l.id); pay(); return }
        r.shared = l; r.sharedPrint = Shares.print(d); library.save(r, touch: false)
        owed.removeAll { $0 == l }
    }
    /// 링크를 끈다. 서버에서 지웠으면 true, 아직이면 false(인터넷이 되면 마저 지운다)
    func close(_ r: Record, _ library: Library) async -> Bool {
        guard let l = r.shared else { return true }
        waiting.removeValue(forKey: r.id)?.cancel()
        r.shared = nil; r.sharedPrint = ""; owe(l); library.save(r, touch: false)
        await pay().value
        return !owed.contains(l)
    }
    private func owe(_ l: Link) { if !owed.contains(l) { owed.append(l) } }

    /// 기록이 저장되거나 지워질 때마다 불린다
    func note(_ r: Record, _ gone: Bool, _ library: Library) {
        guard let l = r.shared else { return }
        if gone || r.trashed != nil {
            waiting.removeValue(forKey: r.id)?.cancel()
            // 버린 기록은 링크도 끈다. 되살려도 저절로 다시 켜지지 않는다
            r.shared = nil; r.sharedPrint = ""; owe(l); if !gone { library.save(r, touch: false) }
            pay(); return
        }
        waiting[r.id]?.cancel()
        waiting[r.id] = Task { try? await Task.sleep(for: .seconds(4)); if !Task.isCancelled { waiting[r.id] = nil; await renew(r, library) } }
    }
    /// 페이지가 기록과 다르면 새 글로 바꾼다
    func renew(_ r: Record, _ library: Library) async {
        guard Shares.ready, !sending.contains(r.id) else { return }
        sending.insert(r.id); defer { sending.remove(r.id) }
        while let l = r.shared {
            let d = Shares.doc(r), mark = Shares.print(d); guard mark != r.sharedPrint else { return }
            guard (try? await Ours.shared.share(l, d)) != nil else { return }      // 다음에 저장하거나 앱을 열 때 다시 한다
            if r.shared == l { r.sharedPrint = mark; library.save(r, touch: false) } else { owe(l); pay() }      // 올리는 사이에 껐으면 다시 지운다
        }
    }
    /// 앱을 열 때: 못 지운 것을 지우고, 못 고친 것을 고친다
    func resume(_ library: Library) { guard Shares.ready else { return }; pay(); Task { for r in library.alive where r.shared != nil { await renew(r, library) } } }

    @discardableResult private func pay() -> Task<Void, Never> {
        let before = paying
        let t = Task { await before?.value; for l in owed where !making.contains(l.id) { do { try await Ours.shared.share(l, nil); owed.removeAll { $0 == l } } catch is Lost { owed.removeAll { $0 == l } } catch { break } } }
        paying = t; return t
    }
}
