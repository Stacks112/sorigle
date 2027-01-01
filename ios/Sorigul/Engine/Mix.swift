import AVFoundation

/// 한국어와 영어가 섞인 말을 기기 안에서 받아쓴다.
/// 받아쓰기는 모르는 언어를 통째로 빠뜨리거나 낮은 확신으로 지어내므로, 두 언어로 따로 듣고 대목마다 더 확실한 쪽을 고른다.
/// 한국어는 영어 바로 뒤의 첫 낱말을 자주 놓쳐서, 영어로 말한 대목을 조용하게 지운 소리로 한 번 더 듣는다.
enum Mix {
    static func hear(_ sound: URL, words: [String], step: @escaping Hearing.Step) async throws -> [Word] {
        let ko = trim(try await Hearing.hear(sound, lang: "ko", words: words, sure: true) { await step($0 * 0.33, $1) })
        let en = trim(try await Hearing.hear(sound, lang: "en", words: words, sure: true) { await step(0.33 + $0 * 0.33, $1) })
        let spans = english(ko, en)
        guard !spans.isEmpty else { return ko }
        let left = try await mute(sound, spans)
        defer { try? FileManager.default.removeItem(at: left) }
        return blend(trim(try await Hearing.hear(left, lang: "ko", words: words, sure: true) { await step(0.66 + $0 * 0.34, $1) }), en)
    }

    /// 모르는 말을 건너뛴 다음 낱말은 건너뛴 만큼 길게 적힌다. 진짜로 말한 끝쪽만 남긴다.
    private static func trim(_ w: [Word]) -> [Word] { w.map { var x = $0; x.start = max(x.start, x.end - 0.4 - 0.2 * Double(x.text.count)); return x } }

    /// 0.1초마다 어느 언어인지(영어면 true). 더 확실한 쪽을 고르되, 바뀔 때마다 turn 만큼 값을 치러 한 낱말에 흔들리지 않게 한다.
    private static func sides(_ ko: [Word], _ en: [Word], turn: Double = 1.5) -> [Bool] {
        let n = slot(max(ko.map(\.end).max() ?? 0, en.map(\.end).max() ?? 0)) + 1
        func sure(_ w: [Word]) -> [Double] { var s = [Double](repeating: 0, count: n); for x in w where x.end >= x.start { for i in slot(x.start)...slot(x.end) { s[i] = max(s[i], x.sure) } }; return s }
        let s = [sure(ko), sure(en)]
        var best = [0.0, 0.0], from = [[Int]](repeating: [0, 1], count: n)
        for i in 0..<n {
            let old = best
            for k in 0...1 { if old[1 - k] - turn > old[k] { from[i][k] = 1 - k }; best[k] = max(old[k], old[1 - k] - turn) + s[k][i] }
        }
        var out = [Bool](repeating: false, count: n), k = best[1] > best[0] ? 1 : 0
        for i in stride(from: n - 1, through: 0, by: -1) { out[i] = k == 1; k = from[i][k] }
        // 한국어가 놓친 자리를 영어가 낮은 확신으로 지어낸 것은 버린다
        var i = 0
        while i < n {
            guard out[i] else { i += 1; continue }
            let end = out[i...].firstIndex(of: false) ?? n, said = en.filter { (i..<end).contains(slot(($0.start + $0.end) / 2)) }
            if said.reduce(0, { $0 + $1.sure }) < Double(said.count) * 0.5 { for j in i..<end { out[j] = false } }
            i = end
        }
        return out
    }
    private static func slot(_ t: Double) -> Int { max(0, Int(t * 10)) }
    private static func kept(_ w: [Word], _ sides: [Bool], _ english: Bool) -> [Word] { w.filter { sides[slot(($0.start + $0.end) / 2)] == english } }

    /// 영어로 말한 대목들. 그 사이의 쉼에는 놓친 한국어가 있을 수 있어 넣지 않는다.
    static func english(_ ko: [Word], _ en: [Word]) -> [ClosedRange<Double>] {
        var out: [ClosedRange<Double>] = []
        for w in kept(en, sides(ko, en), true) where w.end >= w.start {
            if let last = out.last, w.start - last.upperBound < 0.6 { out[out.count - 1] = last.lowerBound...max(last.upperBound, w.end) } else { out.append(w.start...w.end) }
        }
        return out
    }

    static func blend(_ ko: [Word], _ en: [Word]) -> [Word] {
        let s = sides(ko, en)
        var out = (kept(ko, s, false).map { ($0, false) } + kept(en, s, true).map { ($0, true) }).sorted { $0.0.start < $1.0.start }
        for i in out.indices.dropFirst() where out[i].1 != out[i - 1].1 && out[i].0.text.first?.isWhitespace != true && out[i - 1].0.text.last?.isWhitespace != true { out[i].0.text = " " + out[i].0.text }
        return out.map(\.0)
    }

    /// 그 대목들을 조용하게 지운 소리. 낱말의 끝은 실제보다 0.5초쯤 일찍 적히므로, 그 뒤의 가장 조용한 자리까지 지운다.
    /// 영어의 꼬리가 남으면 한국어 받아쓰기가 뒤의 말까지 놓친다.
    @concurrent private static func mute(_ sound: URL, _ spans: [ClosedRange<Double>]) async throws -> URL {
        let src = try Sound16(sound), ear = try Sound16(sound), size = 800
        let spans = try spans.map { s in
            let x = try ear.read(at: s.upperBound, 12_800)
            let loud = stride(from: 0, to: max(1, x.count - size), by: size).map { i in x[i..<min(x.count, i + size)].reduce(Float(0)) { $0 + $1 * $1 } }
            return s.lowerBound...(s.upperBound + Double((loud.indices.min { loud[$0] < loud[$1] } ?? 0) * size) / 16000)
        }
        let to = URL.temporaryDirectory.appending(path: UUID().uuidString + ".m4a"), rate = 16000.0
        let file = try AVAudioFile(forWriting: to, settings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: rate, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 48000])
        var at = 0, first = 0
        while true {
            try Task.checkCancellation()
            var x = try src.read(160_000)
            guard !x.isEmpty, let b = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(x.count)) else { break }
            while first < spans.count, Int(spans[first].upperBound * rate) <= at { first += 1 }
            for s in spans[first...] {
                let a = Int(s.lowerBound * rate) - at, z = Int(s.upperBound * rate) - at
                if a >= x.count { break }
                for i in max(0, a)..<max(max(0, a), min(x.count, z)) { x[i] = 0 }
            }
            b.frameLength = AVAudioFrameCount(x.count)
            x.withUnsafeBufferPointer { b.floatChannelData![0].update(from: $0.baseAddress!, count: x.count) }
            try file.write(from: b); at += x.count
        }
        return to
    }
}
