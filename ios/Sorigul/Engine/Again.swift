import Foundation

/// 같은 녹음을 빠르기를 조금 바꿔 다시 받아쓴 글들을 하나로 합친다.
/// iOS 의 받아쓰기는 여럿이 겹쳐 말하거나 작게 말한 대목에서 낱말을 빠뜨리는데, 빠르기를 바꿔 들으면 빠뜨리는 자리가 달라진다.
/// 셈만 하고 AI는 쓰지 않는다. 시험은 ios/tools/test_again.swift
enum Again {
    /// 다시 들을 때의 빠르기. 0.82 보다 느리면 받아쓰기가 무너진다(ios/README.md)
    static let rates = [0.88, 1.1]
    /// 이만큼도 자신 없는 낱말은 빼는 편이 낫다고 본다. 0~0.4 에서는 결과가 거의 같다
    private static let least = 0.2

    /// 견줄 때 쓰는 글자만 남긴다.
    static func key(_ s: String) -> String { String(s.lowercased().unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) }) }

    /// 낱말 가운데 찍힌 점("자전.거")은 받아쓰기의 흠이라 뺀다. 말끝 뒤의 점("했어요.그래서")은 문장이 끝난 것이라 띄운다.
    static func dotted(_ s: String) -> String {
        guard s.dropFirst().dropLast().contains(".") else { return s }
        return s.replacingOccurrences(of: "([다요죠까네해야어아지래냐니자게음임함됨])\\.(?=[가-힣])", with: "$1. ", options: .regularExpression)
            .replacingOccurrences(of: "([가-힣])\\.(?=[가-힣])", with: "$1", options: .regularExpression)
    }

    /// 낱말마다 앞에 한 칸을 두고, 부호뿐인 낱말은 앞 낱말에 붙인다. rate 로 바꿔 들은 시각은 제자리로 돌린다.
    static func plain(_ words: [Word], rate: Double = 1) -> [Word] {
        var out: [Word] = []
        for w in words {
            let t = dotted(w.text.trimmingCharacters(in: .whitespacesAndNewlines))
            if key(t).isEmpty { if !out.isEmpty { out[out.count - 1].text += t }; continue }
            out.append(Word(start: w.start * rate, end: w.end * rate, text: " " + t, sure: w.sure))
        }
        return out
    }

    /// 두 글에서 거의 같은 때(1.5초 안)에 나온 같은 낱말의 짝을 차례가 어긋나지 않게, 글자 수가 가장 많아지게 고른다.
    static func pins(_ a: [Word], _ b: [Word]) -> [(Int, Int)] {
        let ka = a.map { key($0.text) }, kb = b.map { key($0.text) }
        var pairs: [(Int, Int)] = [], low = 0
        for i in a.indices {
            while low < b.count, b[low].start < a[i].start - 1.5 { low += 1 }
            var j = low
            while j < b.count, b[j].start <= a[i].start + 1.5 { if ka[i] == kb[j] { pairs.append((i, j)) }; j += 1 }
        }
        guard !pairs.isEmpty else { return [] }
        var best = [Int](repeating: 0, count: pairs.count), from = [Int](repeating: -1, count: pairs.count)
        for x in pairs.indices {
            let (i, j) = pairs[x], size = ka[i].count
            best[x] = size
            for y in stride(from: x - 1, through: max(0, x - 160), by: -1) where pairs[y].0 < i && pairs[y].1 < j && best[y] + size > best[x] { best[x] = best[y] + size; from[x] = y }
        }
        var x = best.indices.max { best[$0] < best[$1] }!, out: [(Int, Int)] = []
        while x >= 0 { out.append(pairs[x]); x = from[x] }
        return out.reversed()
    }

    /// 말이 0.3초 넘게 쉰 자리에서 나눈다. 멀리 떨어진 말끼리 겨루다 한쪽이 통째로 빠지지 않게 한다.
    /// 놓친 말 뒤의 낱말은 놓친 만큼 길게 적히므로, 진짜로 말한 끝쪽의 길이로 본다.
    private static func apart(_ a: ArraySlice<Word>, _ b: ArraySlice<Word>) -> [([Word], [Word])] {
        var out: [([Word], [Word])] = [], end = 0.0
        let all = (a.map { ($0, true) } + b.map { ($0, false) }).map { (from: max($0.0.start, $0.0.end - 0.4 - 0.2 * Double(key($0.0.text).count)), word: $0.0, first: $0.1) }.enumerated().sorted { ($0.element.from, $0.offset) < ($1.element.from, $1.offset) }.map(\.element)
        for w in all {
            if out.isEmpty || w.from - end > 0.3 { out.append(([], [])) }
            if w.first { out[out.count - 1].0.append(w.word) } else { out[out.count - 1].1.append(w.word) }
            end = max(end, w.word.end)
        }
        return out
    }

    /// 두 글이 같은 낱말은 그대로 두고, 그 사이의 다른 대목은 더 자신 있는 쪽을 고른다. 같으면 a 를 둔다.
    static func join(_ a: [Word], _ b: [Word]) -> [Word] {
        func worth(_ w: [Word]) -> Double { w.reduce(0) { $0 + ($1.sure - least) * Double(key($1.text).count) } }
        var out: [Word] = [], i0 = 0, j0 = 0
        for (i, j) in pins(a, b) + [(a.count, b.count)] {
            for (x, y) in apart(a[i0..<i], b[j0..<j]) { out += worth(y) > worth(x) ? y : x }
            if i < a.count { var w = a[i]; let s = max(w.sure, b[j].sure); w.sure = s + (1 - s) / 2; out.append(w) }   // 두 번 다 들은 낱말은 더 믿는다
            i0 = i + 1; j0 = j + 1
        }
        for i in out.indices.dropFirst() { out[i].start = max(out[i].start, out[i - 1].start); out[i].end = max(out[i].end, out[i].start) }
        return out
    }
}
