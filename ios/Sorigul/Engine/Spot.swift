import CoreSpotlight
import UniformTypeIdentifiers

/// 아이폰·아이패드의 검색(홈 화면에서 아래로 쓸기)에서 기록을 찾게 한다. 찾아보기 글은 iOS 가 이 기기 안에만 둔다.
/// 검색 결과에는 제목과 날짜와 폴더, 요약의 앞부분이 보인다. 휴지통에 넣거나 지운 기록은 뺀다.
@MainActor final class Spot {
    static let shared = Spot()
    static let head = "find-"
    private static let mark = Data("2".utf8), most = 60_000
    private let index = CSSearchableIndex(name: "record")
    private var dirty: [String: Record?] = [:]
    private var wait: Task<Void, Never>?

    /// 바뀐 기록을 적어 두었다가 잠시 뒤에 한꺼번에 고친다. 받아쓰는 동안에는 여러 번 저장된다.
    func note(_ r: Record, gone: Bool) {
        dirty[r.id] = .some(gone || r.trashed != nil ? nil : r)
        wait?.cancel()
        wait = Task { try? await Task.sleep(for: .seconds(3)); if !Task.isCancelled { flush() } }
    }

    func flush() {
        wait?.cancel(); wait = nil
        guard !dirty.isEmpty, CSSearchableIndex.isIndexingAvailable() else { return }
        let items = dirty.values.compactMap { $0.map(Spot.item) }, out = dirty.filter { $0.value == nil }.map(\.key)
        dirty = [:]
        if !items.isEmpty { index.indexSearchableItems(items) }
        if !out.isEmpty { index.deleteSearchableItems(withIdentifiers: out) }
    }

    /// 있던 기록을 모두 넣는다. 이 기능이 없던 판에서 올라왔거나 iOS 가 찾아보기 글을 비웠을 때만 한다. 넣었다는 표시(`mark`)는 찾아보기 글과 함께 있다가 함께 비워진다.
    func fill(_ all: [Record]) {
        guard CSSearchableIndex.isIndexingAvailable() else { return }
        Task {
            guard (try? await index.fetchLastClientState()) != Spot.mark else { return }
            index.beginBatch()
            index.indexSearchableItems(all.filter { $0.trashed == nil }.map(Spot.item), completionHandler: nil)
            try? await index.endBatch(withClientState: Spot.mark)
        }
    }

    /// 요약에서 꾸밈 표시를 뺀 글. 요약이 없으면 받아쓴 글의 앞부분.
    private static func gist(_ r: Record) -> String {
        let doc = (r.docs["summary"] ?? r.docs["flow"] ?? r.docs.values.first)?.text ?? ""
        guard !doc.isEmpty else { return r.paragraphs.prefix(12).map(\.text).joined(separator: " ") }
        return doc.replacing(#/\*\*|`|\[[0-9:]+\]|(?m:^[ \t]*(#+|[-*>]( \[[ x]\])?|[|]?[-:| ]{3,}$))/#, with: "").replacing("|", with: " ").split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    /// 요약의 소제목. 찾는 말로 넣는다
    static func heads(_ r: Record) -> [String] {
        let all = r.docs.values.flatMap { $0.text.split(separator: "\n") }.filter { $0.hasPrefix("## ") || $0.hasPrefix("### ") }
        let names = all.map { $0.replacing(#/^#+ +([0-9]+(-[0-9]+)?\.? +)?|\[[0-9:]+\]/#, with: "").trimmingCharacters(in: .whitespaces) }
        return Array(names.filter { $0.count > 1 && !["핵심 요약", "할 일", "한눈에 보기"].contains($0) }.prefix(40))
    }

    private static func item(_ r: Record) -> CSSearchableItem {
        let a = CSSearchableItemAttributeSet(contentType: .text), day = Date(timeIntervalSince1970: r.created)
        a.title = r.title
        let when = [day.formatted(Date.FormatStyle(date: .long, time: .shortened, locale: Locale(identifier: "ko_KR"))), r.folder].filter { !$0.isEmpty }.joined(separator: " · ")
        a.contentDescription = when + "\n" + String(gist(r).prefix(2000))
        a.contentCreationDate = day
        a.textContent = String(([r.memo] + r.docs.values.map(\.text) + r.segments.map(\.text)).filter { !$0.isEmpty }.joined(separator: "\n").prefix(most))
        a.keywords = Array(r.names.values) + heads(r)
        let i = CSSearchableItem(uniqueIdentifier: r.id, domainIdentifier: "record", attributeSet: a)
        i.expirationDate = .distantFuture
        return i
    }
}
