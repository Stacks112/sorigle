import Foundation
import Translation

/// 애플이 기기에 넣어 둔 번역. 글이 밖으로 나가지 않는다. 언어 자료만 처음 한 번 애플에서 내려받는다.
@MainActor enum OnDevice {
    static func lang(_ code: String) -> Locale.Language { Locale.Language(identifier: code == "zh" ? "zh-Hans" : code) }

    static func state(_ from: String, _ to: String) async -> LanguageAvailability.Status { await LanguageAvailability().status(from: lang(from), to: lang(to)) }

    /// 언어 자료를 받을 자리가 있는지. 재지 못하면 있는 것으로 본다.
    static var roomy: Bool {
        guard let n = try? URL.homeDirectory.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage else { return true }
        return n > 500_000_000
    }

    /// 줄마다 옮긴다. 숫자나 기호만 있는 줄은 그대로 둔다. step 은 끝난 만큼(0~1)을 받는다.
    static func translate(_ rows: [String], from: String, to: String, step: (Double) -> Void) async throws -> [String] {
        let session = TranslationSession(installedSource: lang(from), target: lang(to))
        let work = rows.indices.filter { rows[$0].contains(where: \.isLetter) }
        var out = rows, at = 0
        do {
            while at < work.count {
                try Task.checkCancellation()
                let part = work[at..<min(at + 20, work.count)]
                for r in try await session.translations(from: part.map { .init(sourceText: rows[$0], clientIdentifier: String($0)) }) {
                    if let i = r.clientIdentifier.flatMap({ Int($0) }), out.indices.contains(i) { out[i] = r.targetText }
                }
                at = part.endIndex
                step(Double(at) / Double(work.count))
            }
        } catch let e where e is CancellationError || Task.isCancelled { throw CancellationError() } catch {
            throw Trouble(TranslationError.notInstalled ~= error ? "번역에 쓰는 언어 자료가 이 기기에 없어요. 다시 번역하기를 눌러 받아 주세요." : "이 기기에서 번역하지 못했어요. 잠시 뒤에 다시 해 주세요.")
        }
        return out
    }
}
