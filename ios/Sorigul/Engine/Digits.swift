import Foundation

/// 소리대로 적힌 수를 숫자로 바꾼다. ("십사일부터 이십사일까지" → "14일부터 24일까지", "백오십 명" → "150 명")
/// ‘더 정확한 받아쓰기’는 수를 한글로 적을 때가 있다. 열보다 큰 수 뒤에 세는 말이 이어질 때만 바꾼다: ‘만일’, ‘십분 활용’, ‘십이지장’은 그대로 둔다.
/// 시험은 ios/tools/test_digits.swift
enum Digits {
    private static let one = "[일이삼사오육칠팔구]"
    private static let number = "((?:[이삼사오육칠팔구]?백)?(?:[이삼사오육칠팔구]십\(one)?|십\(one))|[이삼사오육칠팔구]?백)"
    /// 붙여 적힌 것. 세는 말 뒤에는 조사 같은 것만 올 수 있다
    private static let tight = try! NSRegularExpression(pattern: "^\(number)(개월|시간|퍼센트|프로|일|월|년|분|초|개|명|번|주|줄)(?=$|[^가-힣]|부터|까지|에|은|는|이|가|을|를|의|로|으로|도|만|쯤|간|동안|정도|날|입|요|짜리|씩|째|내|전|후|뒤|마다|보다|처럼|하고|과|와|랑|인|임|라)")
    private static let whole = try! NSRegularExpression(pattern: "^\(number)$")
    /// 띄어 적힌 것의 뒷말
    private static let after = try! NSRegularExpression(pattern: "^(개월|시간|퍼센트|프로|년|분|초|개|명|번|주|줄|층|세기|살|회|위|장|원|만 ?원)")

    static func value(_ s: String) -> Int {
        var all = 0, now = 0
        for c in s {
            if c == "백" { all += max(1, now) * 100; now = 0 } else if c == "십" { all += max(1, now) * 10; now = 0 } else { now = (Array("일이삼사오육칠팔구").firstIndex(of: c) ?? -1) + 1 }
        }
        return all + now
    }

    /// 낱말의 시각은 그대로 두고 글자만 바꾼다.
    static func write(_ words: [Word]) -> [Word] {
        var out = words
        func hit(_ r: NSRegularExpression, _ s: String) -> NSTextCheckingResult? { r.firstMatch(in: s, range: NSRange(location: 0, length: (s as NSString).length)) }
        for i in words.indices {
            let t = words[i].text.trimmingCharacters(in: .whitespaces), lead = String(words[i].text.prefix { $0 == " " })
            guard t.contains(where: { "십백".contains($0) }) else { continue }
            let next = i + 1 < words.count ? words[i + 1].text.trimmingCharacters(in: .whitespaces) : ""
            if hit(whole, t) != nil, hit(after, next) != nil { out[i].text = lead + String(value(t)) }
            else if let m = hit(tight, t) {
                let n = (t as NSString).substring(with: m.range(at: 1)), unit = (t as NSString).substring(with: m.range(at: 2))
                // 32일은 없고, ‘백일’은 잔치 이름이기도 하다
                if unit == "일" && !(11...31).contains(value(n)) || unit == "월" && value(n) > 12 || n == "백" && !["퍼센트", "프로", "명", "개"].contains(unit) { continue }
                out[i].text = lead + String(value(n)) + t.dropFirst(n.count)
            }
        }
        return out
    }
}
