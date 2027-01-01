import AVFoundation
import NanoKit

/// 내려받은 모델로 소리를 글로 바꾼다. 소리는 밖으로 나가지 않는다.
enum KeenEar {
    /// 오래 걸리는 일을 화면과 다른 줄에서 하고, 그만두라고 하면 그만둔다.
    static func away<T: Sendable>(_ go: @escaping @Sendable () async throws -> T) async throws -> T {
        let t = Task.detached(priority: .userInitiated, operation: go)
        return try await withTaskCancellationHandler { try await t.value } onCancel: { t.cancel() }
    }

    private static let full = 560_000             // 한 번에 듣는 가장 긴 소리(35초)

    static func hear(_ sound: URL, model home: URL, lang: String, step: @escaping Hearing.Step) async throws -> [Word] {
        try await away {
            await step(0, "받아쓰기를 준비하는 중")
            let src = try Sound16(sound), total = src.seconds
            guard total > 0.3 else { throw Trouble("녹음이 너무 짧아서 받아쓸 수 없어요.") }
            let engine = try NanoRuntime(root: home, mode: .batch, language: lang), most = max(1, engine.width) * 2
            var out: [Word] = [], buf: [Float] = [], base = 0, end = false
            await step(0, "받아쓰기 중..")
            while !end || buf.count >= 320 {
                try Task.checkCancellation()
                while !end, buf.count < (most + 1) * full { let more = try src.read(full); buf += more; end = more.count < full }
                var cuts: [Range<Int>] = [], a = 0
                while cuts.count < most, buf.count - a >= 320 {
                    if buf.count - a > full { let c = quiet(buf, a); cuts.append(a..<c); a = c } else if end { cuts.append(a..<buf.count); a = buf.count } else { break }
                }
                if cuts.isEmpty { break }
                for (r, c) in zip(try listen(engine, cuts.map { Array(buf[$0]) }), cuts) { out += words(r, at: Double(base + c.lowerBound) / 16000, gap: ["ja", "zh"].contains(lang) ? "" : " ") }
                buf.removeFirst(a); base += a
                await step(min(0.99, Double(base) / 16000 / total), "받아쓰기 중..")
            }
            return lang == "ko" ? Digits.write(calm(out)) : out
        }
    }
    /// 뜻 없이 끄는 소리(어, 음)를 뺀다. 그 말만으로 대답한 문장("음.")은 그대로 둔다.
    static func calm(_ w: [Word]) -> [Word] { w.filter { !["어", "음", "으음", "어어"].contains($0.text.trimmingCharacters(in: .whitespacesAndNewlines).trimmingCharacters(in: CharacterSet(charactersIn: ",…"))) } }
    /// 묶어서 듣는다. 같은 말만 되풀이하다 글자 한도에 걸린 소리는 반으로 나누어 다시 듣는다. 한 대목도 말없이 빠뜨리지 않는다.
    private static func listen(_ engine: NanoRuntime, _ parts: [[Float]]) throws -> [Said] {
        let all = try autoreleasepool { try engine.transcribe(parts) }
        return try zip(all, parts).map { r, x in
            guard r.cut else { return Said(r, x.count) }
            guard x.count > 64_000 else { return Said(once(r.text), x.count) }   // 4초까지 나누어도 그러면 되풀이만 걷어 낸다
            let c = quiet(x, 0, x.count * 3 / 8, x.count * 5 / 8), two = try listen(engine, [Array(x[..<c]), Array(x[c...])]), at = Double(c) / 16000
            return Said(text: [two[0].text, two[1].text].filter { !$0.isEmpty }.joined(separator: " "), words: two[0].words + two[1].words.map { ($0.0, $0.1 + at, $0.2 + at) })
        }
    }
    /// 네 번 넘게 이어서 되풀이한 말을 한 번만 남긴다.
    static func once(_ t: String) -> String { t.replacingOccurrences(of: "(.{1,40}?)(?:\\s*\\1){3,}", with: "$1", options: .regularExpression) }
    private struct Said {
        var text: String, words: [(String, Double, Double)]
        init(text: String, words: [(String, Double, Double)]) { self.text = text; self.words = words }
        init(_ r: NanoResult, _ count: Int) { if r.words.isEmpty { self.init(r.text, count) } else { self.init(text: r.text, words: r.words.map { ($0.text, $0.start, $0.end) }) } }
        /// 시각을 알 수 없는 글은 그 소리 안에 고르게 놓는다.
        init(_ t: String, _ count: Int) {
            let w = t.split(whereSeparator: \.isWhitespace).map(String.init), one = Double(count) / 16000 / Double(max(1, w.count))
            text = t; words = w.enumerated().map { ($1, Double($0) * one, Double($0 + 1) * one) }
        }
    }
    /// a 에서 26~30초 뒤의 가장 조용한 곳
    static func quiet(_ x: [Float], _ a: Int, _ from: Int = 416_000, _ to: Int = 480_000) -> Int {
        var low = Float.infinity, cut = a + to
        x.withUnsafeBufferPointer { p in
            for c in stride(from: a + to, through: a + from, by: -160) { var e: Float = 0; for i in (c - 400)..<(c + 400) { e += p[i] * p[i] }; if e < low { low = e; cut = c } }
        }
        return cut
    }
    /// 글을 낱말마다 나눈다. 띄어쓰기와 부호는 글에 있는 그대로 앞뒤 낱말에 붙인다.
    private static func words(_ s: Said, at: Double, gap: String) -> [Word] {
        var out: [Word] = [], i = s.text.startIndex
        for (t, a, b) in s.words {
            let r = s.text.range(of: t, range: i..<s.text.endIndex)
            out.append(Word(start: at + a, end: at + b, text: r.map { String(s.text[i..<$0.upperBound]) } ?? "")); i = r?.upperBound ?? i
        }
        if out.isEmpty { return [] }
        out[out.count - 1].text += s.text[i...]; out[0].text = gap + out[0].text
        return out
    }
}
