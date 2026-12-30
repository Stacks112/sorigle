import Accelerate
import AVFoundation
import CoreML

/// 누가 언제 말했는지 이 기기 안에서 나눈다. 소리는 밖으로 나가지 않는다.
/// 계산은 web/speakers.js 와 같은 차례다: 10초 창마다 '그 안의 사람 셋'이 언제 말하는지 찾고(Turns 모델),
/// 사람마다 목소리의 지문을 뽑아(Voice 모델) 같은 사람끼리 묶은 뒤, 시간 줄에 다시 펼친다.
enum Voices {
    struct Turn: Equatable, Sendable { var start, end: Double, who: Int }
    struct Models { let turns, voice: MLModel }

    static let rate = 16000, window = 160_000
    static let hop = 270, field = 991, frames = 589           // Turns 모델의 한 칸(약 17ms), 한 칸이 보는 길이, 창 하나의 칸 수
    private static let sizes = [600, 400, 300, 200, 150, 100, 60]   // Voice 모델이 받는 길이(10ms 단위)
    private static let sets: [[Int]] = [[], [0], [1], [2], [0, 1], [0, 2], [1, 2]]

    static func models() throws -> Models { Models(turns: try load("Turns"), voice: try load("Voice")) }
    static func load(_ name: String) throws -> MLModel {
        guard let url = Bundle.main.url(forResource: name, withExtension: "mlmodelc") else { throw Trouble("말한 사람을 나누는 파일을 찾지 못했어요.") }
        return try MLModel(contentsOf: url)
    }

    private struct Item { var base: Int, active: [Bool], print: [Float]? = nil, weight = 0.0 }

    static func turns(_ url: URL, _ m: Models, step tell: @Sendable (Double) async -> Void) async throws -> [Turn] {
        let sound = try Sound16(url)
        var buf = try sound.read(window), start = 0, items: [Item] = [], total = buf.count
        let whole = max(1, sound.seconds * Double(rate))
        // 창은 5초씩 옮긴다. 10분까지의 짧은 녹음은 지문이 적어 흔들리므로 두 배로 촘촘히 본다
        let step = sound.seconds <= 620 ? window / 4 : window / 2
        while true {
            try Task.checkCancellation()
            let real = buf.count
            if real < window { buf += [Float](repeating: 0, count: window - real) }
            try autoreleasepool { items += try look(buf, real, start, m) }
            await tell(min(1, Double(start + real) / whole))
            if real < window { break }
            let more = try sound.read(step)
            if more.isEmpty { break }
            buf = Array(buf[step...]) + more
            start += step; total += more.count
        }
        return try spread(items, total, Double(step) / Double(window))
    }

    /// 창 하나를 보고, 그 안의 사람마다 말한 칸과 목소리의 지문을 얻는다.
    private static func look(_ sound: [Float], _ real: Int, _ start: Int, _ m: Models) throws -> [Item] {
        let got = try run(m.turns, "sound", sound, [1, 1, window], "who")
        guard got.count == frames * 7 else { throw Trouble("말한 사람을 나누지 못했어요.") }
        let good = min(frames, (real + hop - 1) / hop)
        var active = [[Bool]](repeating: [Bool](repeating: false, count: frames), count: 3), solo = active
        for f in 0..<good {
            var best = 0
            for c in 1..<7 where got[f * 7 + c] > got[f * 7 + best] { best = c }
            for w in sets[best] { active[w][f] = true; if sets[best].count == 1 { solo[w][f] = true } }
        }
        var out: [Item] = []
        for w in 0..<3 {
            let any = active[w].count { $0 }, alone = solo[w].count { $0 }
            if any == 0 { continue }
            var item = Item(base: Int((Double(start) / Double(hop)).rounded()), active: active[w])
            let mask = alone * hop >= rate * 8 / 10 ? solo[w] : any * hop >= rate * 16 / 10 ? active[w] : nil
            if let mask {
                let part = gather(sound, mask, 6 * rate)
                if let v = try mark(part, m.voice) { item.print = v; item.weight = min(6, Double(part.count) / Double(rate)) }
            }
            out.append(item)
        }
        return out
    }

    /// 0.6초에서 6초까지의 소리에서 목소리의 지문을 뽑는다.
    private static func mark(_ part: [Float], _ m: MLModel) throws -> [Float]? {
        let feats = Fbank.shared.run(part), n = feats.count / Fbank.bins
        guard n >= 60, let size = sizes.first(where: { $0 <= n }) else { return nil }
        return unit(try run(m, "feats", Array(feats[..<(size * Fbank.bins)]), [1, size, Fbank.bins], "voice"))
    }

    private static func run(_ m: MLModel, _ name: String, _ x: [Float], _ shape: [Int], _ out: String) throws -> [Float] {
        let input = MLMultiArray(MLShapedArray<Float>(scalars: x, shape: shape))
        let r = try m.prediction(from: MLDictionaryFeatureProvider(dictionary: [name: input]))
        guard let a = r.featureValue(for: out)?.multiArrayValue else { throw Trouble("말한 사람을 나누지 못했어요.") }
        return MLShapedArray<Float>(converting: a).scalars
    }

    /// 표시된 칸의 소리만 이어 붙인다. 긴 덩어리부터 most 까지.
    private static func gather(_ sound: [Float], _ mask: [Bool], _ most: Int) -> [Float] {
        var runs: [(Int, Int)] = [], f = 0
        while f < mask.count {
            if !mask[f] { f += 1; continue }
            let s = f
            while f < mask.count, mask[f] { f += 1 }
            runs.append((s, f))
        }
        var picked: [Range<Int>] = [], total = 0
        for (s, e) in runs.sorted(by: { $0.1 - $0.0 > $1.1 - $1.0 }) where total < most {
            let a = min(sound.count, s * hop), b = min(sound.count, e * hop + field - hop, a + most - total)
            if b > a { picked.append(a..<b); total += b - a }
        }
        return picked.sorted { $0.lowerBound < $1.lowerBound }.flatMap { sound[$0] }
    }

    private static func unit(_ v: [Float]) -> [Float] {
        let s = sqrt(vDSP.sumOfSquares(v))
        return s > 0 ? vDSP.divide(v, s) : v
    }

    // MARK: 묶기
    /// 가까운 지문부터 합친다(평균 연결). windows 는 지문이 나온 창: 한 창 안에서 다른 사람으로 들린 둘은 조금 더 멀리 둔다.
    /// 그 뒤에 한 사람이 둘로 갈린 것을 한 번 더 살핀다. 묶음 안이 촘촘한(깨끗한) 녹음은 여기서 달라지지 않고,
    /// 둘 다 오래(long 초) 말한 묶음은 조금 더 멀어도 합친다: 오래 말할수록 자리나 말투가 바뀌어 갈리기 쉽다.
    static func cluster(_ prints: [[Float]], _ talk: [Double], _ windows: [Int], limit: Float = 0.62, apart: Float = 0.3,
                        near: (cap: Float, ratio: Double) = (0.68, 2.6), far: (cap: Float, ratio: Double) = (0.76, 1.6), long: Double = 90) -> [Int] {
        let n = prints.count
        guard n > 0 else { return [] }
        let dim = prints[0].count, flat = prints.flatMap { $0 }
        var turned = [Float](repeating: 0, count: n * dim), d = [Float](repeating: 0, count: n * n)
        vDSP_mtrans(flat, 1, &turned, 1, vDSP_Length(dim), vDSP_Length(n))
        vDSP_mmul(flat, 1, turned, 1, &d, 1, vDSP_Length(n), vDSP_Length(n), vDSP_Length(dim))
        for i in 0..<n { for j in 0..<n { d[i * n + j] = 1 - d[i * n + j] + (windows[i] == windows[j] ? apart : 0) } }
        var size = talk.map { max(1e-3, $0) }, alive = [Bool](repeating: true, count: n), parent = Array(0..<n), members = [Int](repeating: 1, count: n)
        var inside = [Double](repeating: 0, count: n), pairs = inside
        // 줄마다 가장 가까운 짝을 적어 두면 매번 모두 훑지 않아도 된다
        var next = [Int](repeating: -1, count: n)
        func find(_ i: Int) { next[i] = -1; for j in 0..<n where j != i && alive[j] && (next[i] < 0 || d[i * n + j] < d[i * n + next[i]]) { next[i] = j } }
        for i in 0..<n { find(i) }
        func join(_ a: Int, _ b: Int) {
            let x = size[a], y = size[b], dist = Double(d[a * n + b])
            for k in 0..<n where alive[k] && k != a && k != b {
                let v = Float((Double(d[a * n + k]) * x + Double(d[b * n + k]) * y) / (x + y))
                d[a * n + k] = v; d[k * n + a] = v
            }
            inside[a] += inside[b] + x * y * dist; pairs[a] += pairs[b] + x * y; members[a] += members[b]
            size[a] = x + y; alive[b] = false; parent[b] = a
            find(a)
            for k in 0..<n where alive[k] && k != a {
                if next[k] == a || next[k] == b { find(k) } else if next[k] < 0 || d[k * n + a] < d[k * n + next[k]] { next[k] = a }
            }
        }
        while true {
            var a = -1
            for i in 0..<n where alive[i] && next[i] >= 0 && (a < 0 || d[i * n + next[i]] < d[a * n + next[a]]) { a = i }
            guard a >= 0, d[a * n + next[a]] <= limit else { break }
            join(min(a, next[a]), max(a, next[a]))
        }
        while true {
            let big = (0..<n).filter { alive[$0] && members[$0] >= 2 }
            var best: (Int, Int, Float)?
            for (k, i) in big.enumerated() {
                for j in big[(k + 1)...] {
                    let v = d[i * n + j]
                    if v >= best?.2 ?? .infinity { continue }
                    let tight = min(inside[i] / pairs[i], inside[j] / pairs[j])
                    if v <= near.cap && Double(v) <= tight * near.ratio || v <= far.cap && Double(v) <= tight * far.ratio && min(size[i], size[j]) >= long { best = (i, j, v) }
                }
            }
            guard let best else { break }
            join(best.0, best.1)
        }
        var ids: [Int: Int] = [:]
        return (0..<n).map { i in
            var r = i
            while parent[r] != r { r = parent[r] }
            if let k = ids[r] { return k }
            ids[r] = ids.count
            return ids[r]!
        }
    }

    // MARK: 시간 줄에 펼치기
    /// share: 창이 겹치는 만큼 줄이는 몫. 무게에 곱하면 실제로 말한 초가 된다.
    private static func spread(_ all: [Item], _ total: Int, _ share: Double) throws -> [Turn] {
        let strong = all.filter { $0.print != nil }
        guard !strong.isEmpty else { return [] }
        let core = strong.count > 1200 ? Array(strong.sorted { $0.weight > $1.weight }.prefix(1200)) : strong
        let labels = cluster(core.map { $0.print! }, core.map { $0.weight * share }, core.map(\.base))
        try Task.checkCancellation()
        func middle(_ items: [Item], _ labels: [Int], _ k: Int) -> [[Float]] {
            var sums = [[Float]](repeating: [Float](repeating: 0, count: core[0].print!.count), count: k)
            for (it, l) in zip(items, labels) { sums[l] = vDSP.add(sums[l], vDSP.multiply(Float(it.weight), it.print!)) }
            return sums.map(unit)
        }
        var k = labels.max()! + 1, talk = [Double](repeating: 0, count: k), center = middle(core, labels, k)
        for (it, l) in zip(core, labels) { talk[l] += it.weight * share }
        // 아주 조금만 말한 묶음은 가장 가까운 묶음에 붙인다
        let whole = talk.reduce(0, +), least = max(min(share < 0.5 ? 4 : 5, whole * 0.06), whole * 0.004)
        let keep = (0..<k).filter { talk[$0] >= least }
        if !keep.isEmpty, keep.count < k { center = keep.map { center[$0] }; k = keep.count }
        func nearest() -> [Int] {
            strong.map { it in
                let near = center.map { vDSP.dot($0, it.print!) }
                return near.indices.max { near[$0] < near[$1] }!
            }
        }
        var who = nearest()
        let again = middle(strong, who, k)          // 붙은 것까지 넣어 가운데를 다시 잡고 한 번 더 고른다
        for c in 0..<k where who.contains(c) { center[c] = again[c] }
        who = nearest()
        let count = (total + hop - 1) / hop + 1
        var votes = [[UInt16]](repeating: [UInt16](repeating: 0, count: count), count: k)
        for (it, l) in zip(strong, who) { for f in 0..<frames where it.active[f] && it.base + f < count { votes[l][it.base + f] += 1 } }
        var line = [Int](repeating: -1, count: count), prev = -1
        for g in 0..<count {
            var most: UInt16 = 0
            for c in 0..<k where votes[c][g] > most || votes[c][g] == most && most > 0 && c == prev { most = votes[c][g]; line[g] = c }
            if line[g] >= 0 { prev = line[g] }
        }
        return smooth(line, Double(total) / Double(rate))
    }

    /// 0.3초보다 짧은 조각은 버리고, 같은 사람의 0.5초 안쪽 틈은 잇는다. 번호는 처음 말한 차례대로 1부터.
    static func smooth(_ line: [Int], _ total: Double, sec: Double = Double(hop) / Double(rate), off: Double = Double(field - hop) / 2 / Double(rate)) -> [Turn] {
        var out: [Turn] = [], g = 0, order: [Int: Int] = [:]
        while g < line.count {
            let c = line[g], s = g
            while g < line.count, line[g] == c { g += 1 }
            if c < 0 || Double(g - s) * sec < 0.3 { continue }
            let a = Double(s) * sec + off, b = min(total, Double(g) * sec + off)
            if b <= a { continue }
            let who = order[c] ?? order.count + 1
            order[c] = who
            if let last = out.last, last.who == who, a - last.end <= 0.5 { out[out.count - 1].end = b } else { out.append(Turn(start: a, end: b, who: who)) }
        }
        return out
    }
}

// MARK: 여덟 사람까지 듣는 모델로 나누기
extension Voices {
    /// 10분 안팎으로 고르게 나누어 듣고(한 번에 여덟 사람까지), 대목이 바뀌면 자리도 바뀌므로 목소리의 지문으로 같은 사람을 잇는다.
    static func turns(_ url: URL, _ crowd: Crowd, _ voice: MLModel, step tell: @escaping @Sendable (Double) async -> Void) async throws -> [Turn] {
        struct Seat { let part, seat: Int, talk: Double, print: [Float]? }
        let sound = try Sound16(url), all = sound.seconds, n = max(1, Int((all / 600).rounded())), each = Int((all / Double(n) * 100).rounded(.up))   // 10ms 칸
        var odds: [[Float]] = [], seats: [Seat] = []
        for part in 0..<n {
            let x = try sound.read(at: Double(part * each) / 100, each * 160)
            if x.isEmpty { break }
            var p = try await crowd.hear(x) { await tell((Double(part) + $0 * 0.9) / Double(n)) }
            if part < n - 1 { p = Array(p.prefix(each * Crowd.seats)) }
            odds.append(p)
            if n > 1 {
                for (seat, spans) in alone(p).enumerated() {
                    let talk = Double(stride(from: seat, to: p.count, by: Crowd.seats).count { p[$0] > sure }) / 100, off = Double(part * each) / 100
                    if talk >= 1 { seats.append(Seat(part: part, seat: seat, talk: talk, print: try tone(url, spans.map { ($0.0 + off, $0.1 + off) }, voice, least: 0.6))) }
                }
            }
            await tell(Double(part + 1) / Double(n))
        }
        var who = [[Int]](repeating: Array(0..<Crowd.seats), count: odds.count)
        if n > 1 {
            who = who.map { $0.map { _ in -1 } }
            let marked = seats.filter { $0.print != nil }, labels = link(marked.map { $0.print! }, marked.map { min(120, $0.talk) }, marked.map(\.part))
            var talk: [Int: Double] = [:]
            for (s, l) in zip(marked, labels) { talk[l, default: 0] += s.talk }
            for (s, l) in zip(marked, labels) where talk[l]! >= 4 { who[s.part][s.seat] = l }     // 모두 합쳐 4초도 말하지 않은 목소리는 잘못 들은 것으로 본다
        }
        var line = [Int](repeating: -1, count: each * n + 8)
        for (part, p) in odds.enumerated() {
            for f in 0..<(p.count / Crowd.seats) {
                var most = sure
                for k in 0..<Crowd.seats where who[part][k] >= 0 && p[f * Crowd.seats + k] > most { most = p[f * Crowd.seats + k]; line[part * each + f] = who[part][k] }
            }
        }
        return smooth(line, all, sec: 0.01, off: 0)
    }
    /// 이만큼은 넘어야 말한 것으로 친다
    private static let sure: Float = 0.6

    /// 자리마다 혼자 말한 때(초)
    private static func alone(_ p: [Float]) -> [[(Double, Double)]] {
        let s = Crowd.seats
        var out = [[(Double, Double)]](repeating: [], count: s), now = -1, from = 0
        for f in 0...(p.count / s) {
            let on = f < p.count / s ? (0..<s).filter { p[f * s + $0] > 0.35 } : [], k = on.count == 1 && p[f * s + on[0]] > sure ? on[0] : -1
            if k == now { continue }
            if now >= 0, f - from >= 60 { out[now].append((Double(from) / 100, Double(f) / 100)) }
            now = k; from = f
        }
        return out
    }

    /// 가까운 지문부터 합친다(평균 연결). 한 대목 안에서 다른 자리였던 둘은 합치지 않는다.
    static func link(_ prints: [[Float]], _ talk: [Double], _ parts: [Int], limit: Float = 0.55) -> [Int] {
        var sets = prints.indices.map { [$0] }
        func far(_ a: [Int], _ b: [Int]) -> Float {
            var sum = 0.0, w = 0.0
            for i in a { for j in b { if parts[i] == parts[j] { return .infinity }; let x = talk[i] * talk[j]; sum += x * Double(1 - vDSP.dot(prints[i], prints[j])); w += x } }
            return Float(sum / w)
        }
        while true {
            var best: (Int, Int, Float)?
            for i in sets.indices { for j in sets.indices where j > i { let d = far(sets[i], sets[j]); if d <= limit, d < best?.2 ?? .infinity { best = (i, j, d) } } }
            guard let best else { break }
            sets[best.0] += sets[best.1]; sets.remove(at: best.1)
        }
        var out = [Int](repeating: 0, count: prints.count)
        for (k, s) in sets.enumerated() { for i in s { out[i] = k } }
        return out
    }
}

// MARK: 받아쓴 낱말에 사람 붙이기
extension Voices {
    /// 낱말마다 말한 사람을 붙여 조각으로 묶는다. 문단은 사람이 바뀌거나 1분을 넘길 때 나뉜다.
    static func lines(_ words: [Word], _ turns: [Turn]) -> [Segment] {
        let who = people(words, turns)
        var order: [Int: Int] = [:], out: [Segment] = [], at = 0, from = 0.0
        for var s in Hearing.lines(words, cut: { $0 > 0 && who[$0] != who[$0 - 1] }) {
            while at < words.count - 1, words[at].start < s.start { at += 1 }
            let w = who[at], k = order[w] ?? min(99, order.count + 1)
            order[w] = k; s.spk = k
            if out.last?.spk != k || s.end - from > 60 { s.p = true; from = s.start }
            out.append(s)
        }
        return out
    }

    static func people(_ words: [Word], _ turns: [Turn]) -> [Int] {
        guard let first = turns.first else { return words.map { _ in 1 } }
        var out: [Int] = [], j = 0
        for w in words {
            while j < turns.count, turns[j].end <= w.start { j += 1 }
            var share: [Int: Double] = [:], k = j
            while k < turns.count, turns[k].start < w.end {
                share[turns[k].who, default: 0] += min(w.end, turns[k].end) - max(w.start, turns[k].start); k += 1
            }
            if let best = share.max(by: { ($0.value, -$0.key) < ($1.value, -$1.key) }) { out.append(best.key); continue }
            // 겹치는 말이 없으면 2초 안에서 가까운 사람, 그것도 없으면 앞 낱말의 사람
            let near = turns[max(0, j - 1)..<min(turns.count, j + 1)].map { (max($0.start - w.end, w.start - $0.end), $0.who) }.min { $0.0 < $1.0 }
            out.append(near.flatMap { $0.0 <= 2 ? $0.1 : nil } ?? out.last ?? first.who)
        }
        func gap(_ i: Int) -> Double { words[i].start - words[i - 1].end }
        // 사람이 바뀌는 자리를 두 낱말 안에서 문장 끝이나 쉬는 자리로 옮긴다
        for i in words.indices.dropFirst() where out[i] != out[i - 1] && !words[i - 1].ends {
            var best = i, most = -Double.infinity
            for k in max(1, i - 2)...min(words.count - 1, i + 2) {
                if abs(words[k].start - words[i].start) > 1.2 || k < i && out[k..<i].contains(where: { $0 != out[i - 1] }) || k > i && out[i..<k].contains(where: { $0 != out[i] }) { continue }
                let v = (words[k - 1].ends ? 2 : 0) + min(1, max(0, gap(k))) * 1.5 - Double(abs(k - i)) * 0.2
                if v > most { most = v; best = k }
            }
            let a = out[i - 1], b = out[i]
            if best < i { for q in best..<i { out[q] = b } } else if best > i { for q in i..<best { out[q] = a } }
        }
        // 문장 도중에 1초 안쪽으로 잠깐 끼인 다른 사람은 앞뒤와 같은 사람으로 돌린다
        var i = 0
        while i < out.count {
            var e = i
            while e < out.count, out[e] == out[i] { e += 1 }
            if i > 0, e < out.count, out[i - 1] == out[e], words[e - 1].end - words[i].start <= 1,
               !words[i - 1].ends && gap(i) < 1 || !words[e - 1].ends && gap(e) < 1 { for q in i..<e { out[q] = out[i - 1] } }
            i = e
        }
        return out
    }
}

// MARK: 기억해 둔 목소리로 알아보기
extension Voices {
    struct Known: Sendable { let name: String, voice: [Float] }

    /// 한 사람이 말한 대목들에서 목소리의 지문 하나를 뽑는다. 긴 대목부터 most 초까지 쓰고, 말이 least 초보다 적으면 nil.
    static func tone(_ url: URL, _ spans: [(Double, Double)], _ m: MLModel, most: Double = 60, least: Double = 6) throws -> [Float]? {
        let sound = try Sound16(url)
        var got: [(v: [Float], w: Float)] = [], sum = 0.0
        for (a, b) in spans.sorted(by: { $0.1 - $0.0 > $1.1 - $1.0 }) where sum < most {
            var s = a
            while b - s >= 1.5, s - a < 18, sum < most {
                try Task.checkCancellation()
                let long = min(6, b - s)
                if let v = try autoreleasepool(invoking: { try mark(sound.read(at: s, Int(long * Double(rate))), m) }) { got.append((v, Float(long))); sum += long }
                s += long
            }
        }
        guard sum >= least else { return nil }
        func middle(_ list: [(v: [Float], w: Float)]) -> [Float] { unit(list.reduce([Float](repeating: 0, count: got[0].v.count)) { vDSP.add($0, vDSP.multiply($1.w, $1.v)) }) }
        // 다른 사람의 말이 섞인 조각은 가운데에서 멀다. 먼 넷 가운데 하나를 빼고 다시 잡는다
        let first = middle(got), near = got.sorted { vDSP.dot($0.v, first) > vDSP.dot($1.v, first) }
        return middle(Array(near.prefix(max(1, near.count * 3 / 4))))
    }

    /// 여러 녹음에서 얻은 지문의 가운데
    static func blend(_ list: [[Float]]) -> [Float]? {
        guard let first = list.first else { return nil }
        return unit(list.dropFirst().reduce(first) { $0.count == $1.count ? vDSP.add($0, $1) : $0 })
    }

    /// 사람 번호마다 기억해 둔 목소리 가운데 가장 닮은 이름. 한 이름은 한 사람에게만 붙이고, 닮은 정도가 limit 에 못 미치면 붙이지 않는다.
    static func match(_ heard: [Int: [Float]], _ known: [Known], limit: Float = 0.55) -> [Int: String] {
        var pairs: [(Float, Int, String)] = [], out: [Int: String] = [:]
        for (who, v) in heard { for k in known where k.voice.count == v.count { pairs.append((vDSP.dot(v, k.voice), who, k.name)) } }
        for (like, who, name) in pairs.sorted(by: { $0.0 > $1.0 }) where like >= limit && out[who] == nil && !out.values.contains(name) { out[who] = name }
        return out
    }
}

/// 소리 파일을 16kHz 한 줄로 조금씩 읽는다. 긴 녹음도 한꺼번에 올리지 않는다.
final class Sound16 {
    private let file: AVAudioFile, conv: AVAudioConverter, out: AVAudioFormat
    private var done = false
    var seconds: Double { Double(file.length) / file.processingFormat.sampleRate }

    init(_ url: URL) throws {
        file = try AVAudioFile(forReading: url)
        out = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(Voices.rate), channels: 1, interleaved: false)!
        guard let c = AVAudioConverter(from: file.processingFormat, to: out) else { throw Trouble("이 파일의 소리를 읽지 못했어요.") }
        conv = c; conv.downmix = true
    }
    /// 가운데 어디서든 읽는다.
    func read(at start: Double, _ count: Int) throws -> [Float] {
        file.framePosition = max(0, min(file.length, AVAudioFramePosition(start * file.processingFormat.sampleRate)))
        conv.reset(); done = false
        return try read(count)
    }
    func read(_ count: Int) throws -> [Float] {
        var all: [Float] = []
        while all.count < count, !done {
            let buf = AVAudioPCMBuffer(pcmFormat: out, frameCapacity: AVAudioFrameCount(count - all.count))!
            var trouble: NSError?
            let state = conv.convert(to: buf, error: &trouble) { [file] n, status in
                let left = file.length - file.framePosition
                guard left > 0, let part = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: min(AVAudioFrameCount(left), max(n, 4096))),
                      (try? file.read(into: part)) != nil, part.frameLength > 0 else { status.pointee = .endOfStream; return nil }
                status.pointee = .haveData
                return part
            }
            if let trouble { throw trouble }
            all += UnsafeBufferPointer(start: buf.floatChannelData![0], count: Int(buf.frameLength))
            if state == .endOfStream || state == .error { done = true }
        }
        return all
    }
}

/// 소리를 목소리 모델이 읽는 값으로 바꾼다 (Kaldi 방식 fbank 80칸, 평균 빼기).
private final class Fbank: @unchecked Sendable {
    static let shared = Fbank(), bins = 80
    private let size = 512, length = 400, shift = 160
    private let window: [Float], bank: [Float], fft = vDSP_create_fftsetup(9, FFTRadix(kFFTRadix2))!

    private init() {
        window = (0..<400).map { Float(0.54 - 0.46 * cos(2 * Double.pi * Double($0) / 399)) }
        func mel(_ f: Double) -> Double { 1127 * log(1 + f / 700) }
        let low = mel(20), gap = (mel(Double(Voices.rate) / 2) - low) / Double(Fbank.bins + 1)
        var b = [Float](repeating: 0, count: 256 * Fbank.bins)
        for i in 0..<Fbank.bins {
            let left = low + Double(i) * gap
            for k in 1..<256 {
                let m = (mel(Double(k * Voices.rate) / 512) - left) / gap
                if m > 0, m < 2 { b[k * Fbank.bins + i] = Float(m <= 1 ? m : 2 - m) }
            }
        }
        bank = b
    }
    func run(_ x: [Float]) -> [Float] {
        let n = x.count < length ? 0 : 1 + (x.count - length) / shift, bins = Fbank.bins
        guard n > 0 else { return [] }
        var power = [Float](repeating: 0, count: n * 256), re = [Float](repeating: 0, count: 256), im = re
        for f in 0..<n {
            var part = vDSP.multiply(32768, x[(f * shift)..<(f * shift + length)])
            part = vDSP.add(-vDSP.mean(part), part)
            for i in stride(from: length - 1, to: 0, by: -1) { part[i] -= 0.97 * part[i - 1] }
            part[0] *= 0.03
            part = vDSP.multiply(part, window) + [Float](repeating: 0, count: size - length)
            re.withUnsafeMutableBufferPointer { r in im.withUnsafeMutableBufferPointer { m in
                var z = DSPSplitComplex(realp: r.baseAddress!, imagp: m.baseAddress!)
                part.withUnsafeBytes { vDSP_ctoz($0.bindMemory(to: DSPComplex.self).baseAddress!, 2, &z, 1, 256) }
                vDSP_fft_zrip(fft, &z, 1, 9, FFTDirection(FFT_FORWARD))
                power.withUnsafeMutableBufferPointer { vDSP_zvmags(&z, 1, $0.baseAddress! + f * 256, 1, 256) }
            } }
        }
        power = vDSP.divide(power, 4)       // vDSP 는 두 배로 돌려준다
        var out = [Float](repeating: 0, count: n * bins)
        vDSP_mmul(power, 1, bank, 1, &out, 1, vDSP_Length(n), vDSP_Length(bins), 256)
        out = vForce.log(vDSP.maximum(out, [Float](repeating: 1.1920929e-7, count: out.count)))
        for b in 0..<bins {
            var mean: Float = 0
            vDSP_meanv(Array(stride(from: b, to: out.count, by: bins).map { out[$0] }), 1, &mean, vDSP_Length(n))
            for f in 0..<n { out[f * bins + b] -= mean }
        }
        return out
    }
}
