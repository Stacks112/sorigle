import Foundation

/// 시간순 요약: 이야기한 차례 그대로 큰 대목 → 작은 대목 → 요점. 기록의 docs.flow 에 글로 담고, 화면은 이 모양으로 읽어 그린다.
///     ## 1. 이름
///     ### 1-1. 이름 [02:00]
///     - 요점
///     - ★ 중요한 요점
struct Flow: Equatable {
    struct Point: Equatable { var text: String, star = false }
    struct Part: Equatable { var name: String, at: Double?, points: [Point] = [] }
    struct Chapter: Equatable { var name: String, parts: [Part] = [] }
    var chapters: [Chapter] = []

    init(_ text: String) {
        for raw in text.components(separatedBy: "\n") {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("### ") {
                let (s, at) = Flow.stamp(Flow.bare(line.dropFirst(4)))
                if chapters.isEmpty { chapters.append(.init(name: "")) }
                chapters[chapters.count - 1].parts.append(.init(name: s, at: at))
            } else if line.hasPrefix("## ") { chapters.append(.init(name: Flow.stamp(Flow.bare(line.dropFirst(3))).0)) }
            else if let m = line.firstMatch(of: #/^[-*•]\s+(.+)$/#) {
                var (s, at) = Flow.stamp(String(m.1).replacingOccurrences(of: "**", with: ""))
                let star = s.hasPrefix("★")
                if star { s = s.dropFirst().trimmingCharacters(in: .whitespaces) }
                if s.isEmpty { continue }
                if chapters.isEmpty { chapters.append(.init(name: "")) }
                let c = chapters.count - 1
                if chapters[c].parts.isEmpty { chapters[c].parts.append(.init(name: "", at: at)) }      // 작은 대목 없이 바로 적은 요점
                let p = chapters[c].parts.count - 1
                if chapters[c].parts[p].at == nil { chapters[c].parts[p].at = at }
                chapters[c].parts[p].points.append(.init(text: s, star: star))
            }
        }
        for c in chapters.indices { chapters[c].parts.removeAll { $0.points.isEmpty } }
        chapters.removeAll { $0.parts.isEmpty }
    }

    /// 앞에 붙은 번호("1.", "1-1.")를 뗀다. 번호는 차례대로 다시 매긴다
    private static func bare(_ s: Substring) -> String {
        s.replacingOccurrences(of: "**", with: "").trimmingCharacters(in: .whitespaces).replacingOccurrences(of: "^[0-9]+([-.][0-9]+)*[.)]? +", with: "", options: .regularExpression)
    }
    /// 끝에 붙은 시각("[1:02:03]")을 떼어 초로 바꾼다. 여럿이면 첫 시각, 쪽 번호("[p.3]")는 떼기만 한다
    private static func stamp(_ s: String) -> (String, Double?) {
        var s = s, at: Double?
        while let r = s.range(of: "\\s*[-–:]?\\s*\\[[0-9:p., ]+\\]$", options: .regularExpression) {
            if let t = s[r].firstMatch(of: #/(?:(\d{1,2}):)?(\d{1,3}):(\d{2})/#) { at = (Double(t.1 ?? "0") ?? 0) * 3600 + (Double(t.2) ?? 0) * 60 + (Double(t.3) ?? 0) }
            s = String(s[..<r.lowerBound])
        }
        return (s.trimmingCharacters(in: .whitespaces), at)
    }

    static func number(_ c: Int, _ p: Int? = nil) -> String { p.map { "\(c + 1)-\($0 + 1)." } ?? "\(c + 1)." }
    /// 복사할 글
    func plain(_ c: Int, _ p: Int) -> String {
        let x = chapters[c].parts[p]
        return ([x.name.isEmpty ? "" : "\(Flow.number(c, p)) \(x.name)"] + x.points.map { "- " + $0.text }).filter { !$0.isEmpty }.joined(separator: "\n")
    }
    var plain: String {
        chapters.indices.map { c in ([chapters[c].name.isEmpty ? "" : "\(Flow.number(c)) \(chapters[c].name)"] + chapters[c].parts.indices.map { plain(c, $0) }).filter { !$0.isEmpty }.joined(separator: "\n") }.joined(separator: "\n\n")
    }
}
