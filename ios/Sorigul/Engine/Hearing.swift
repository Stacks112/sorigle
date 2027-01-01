import AVFoundation
import Speech

struct Trouble: LocalizedError {
    let text: String
    init(_ text: String) { self.text = text }
    var errorDescription: String? { text }
}

/// 받아쓴 낱말 하나와 그 시각
struct Word: Equatable, Sendable {
    var start, end: Double, text: String
    var sure = 1.0   // 받아쓰기가 얼마나 확신했는지. 두 언어로 받아쓸 때만 잰다
    var ends: Bool { text.trimmingCharacters(in: .whitespaces).last.map { ".?!。？！".contains($0) } ?? false }
}

/// 이 기기 안에서 소리를 글로 바꾼다. 소리는 밖으로 나가지 않는다.
enum Hearing {
    typealias Step = @Sendable (_ done: Double, _ note: String) async -> Void

    static func canHear(_ lang: String) async -> Bool {
        if lang == "auto" { let ko = await canHear("ko"), en = await canHear("en"); return ko && en }
        let l = Lang.locale(lang)
        if SpeechTranscriber.isAvailable, await SpeechTranscriber.supportedLocale(equivalentTo: l) != nil { return true }
        return await DictationTranscriber.supportedLocale(equivalentTo: l) != nil
    }

    /// people: 말한 사람도 나눈다. 나누지 못하면 글만 돌려준다.
    /// cloud: 이용자의 키로 구글에 보내 받아쓴다. 안 되면 기기의 받아쓰기로 넘어가지 않고 까닭을 알린다. 참석자는 이때에도 기기 안에서 나눈다.
    /// keen: 내려받은 모델로 더 정확하게 받아쓴다. 안 되면 기기의 받아쓰기로 한다. 돌려주는 keen 은 정말로 그 모델이 썼는지
    /// crowd: 내려받은 모델로 참석자를 더 정확하게 나눈다. 안 되면 앱에 든 모델로 한다.
    static func write(_ url: URL, lang: String, words: [String], people: Bool, cloud: Bool = false, keen: Bool = false, crowd: Bool = false, step: @escaping Step) async throws -> (segs: [Segment], keen: Bool) {
        let sound = try await soundOnly(url)
        defer { if sound != url { try? FileManager.default.removeItem(at: sound) } }
        let part: Step = { await step(people ? $0 * 0.6 : $0, $1) }
        var said: [Word] = [], keen = keen && !cloud
        if cloud { said = try await AI.shared.hear(sound, lang: lang, words: words, step: part) } else if keen {
            do { said = try await KeenEar.hear(sound, model: await Keen.shared.home, lang: lang, step: part); await Keen.shared.settle() } catch {
                if error is CancellationError || Task.isCancelled { throw CancellationError() }
                keen = false
            }
        }
        if !cloud, !keen { said = try await hear(sound, lang: lang, words: words, step: part) }
        if people, !said.isEmpty {
            do {
                let tell: @Sendable (Double) async -> Void = { await step(0.6 + $0 * 0.39, "참석자를 나누는 중..") }
                var turns: [Voices.Turn] = []
                if crowd {
                    // 앱을 새로 깐 뒤 첫 번에는 모델을 기기에 맞게 다시 준비하느라 1분쯤 걸린다
                    await step(0.6, "참석자 구분을 준비하는 중..")
                    do { let home = await Keen.crowd.home; turns = try await KeenEar.away { try await Voices.turns(sound, Crowd(home), Voices.load("Voice"), step: tell) }; await Keen.crowd.settle() } catch { if error is CancellationError || Task.isCancelled { throw CancellationError() } }
                }
                if turns.isEmpty { turns = try await Voices.turns(sound, Voices.models(), step: tell) }
                if !turns.isEmpty { return (Voices.lines(said, turns), keen) }
            } catch is CancellationError { throw CancellationError() } catch {}
        }
        return (lines(said), keen)
    }

    /// 받아쓴 글에서 who 번호의 사람이 말한 대목으로 목소리의 지문을 얻는다.
    static func tone(_ url: URL, _ segs: [Segment], _ who: Set<Int>) async throws -> [Float]? {
        let sound = try await soundOnly(url)
        defer { if sound != url { try? FileManager.default.removeItem(at: sound) } }
        return try Voices.tone(sound, spans(segs, who), Voices.load("Voice"))
    }
    /// 받아쓴 글의 사람들을 기억해 둔 목소리와 견주어 이름을 찾는다.
    static func names(_ url: URL, _ segs: [Segment], _ known: [Voices.Known]) async throws -> [Int: String] {
        let sound = try await soundOnly(url)
        defer { if sound != url { try? FileManager.default.removeItem(at: sound) } }
        let model = try Voices.load("Voice")
        var heard: [Int: [Float]] = [:]
        for who in Set(segs.compactMap(\.spk)) { heard[who] = try Voices.tone(sound, spans(segs, [who]), model) }
        return Voices.match(heard, known)
    }
    private static func spans(_ segs: [Segment], _ who: Set<Int>) -> [(Double, Double)] { segs.filter { $0.spk.map(who.contains) ?? false }.map { ($0.start, $0.end) } }

    static func hear(_ sound: URL, lang: String, words: [String], sure: Bool = false, step: @escaping Step) async throws -> [Word] {
        if lang == "auto" { return try await Mix.hear(sound, words: words, step: step) }
        let file: AVAudioFile
        do { file = try AVAudioFile(forReading: sound) } catch { throw Trouble("이 파일의 소리를 읽지 못했어요. 다른 형식(m4a, mp3, wav)으로 다시 해 주세요.") }
        let total = Double(file.length) / file.fileFormat.sampleRate
        guard total > 0.3 else { throw Trouble("녹음이 너무 짧아서 받아쓸 수 없어요.") }

        let want = Lang.locale(lang)
        if SpeechTranscriber.isAvailable, let l = await SpeechTranscriber.supportedLocale(equivalentTo: want) {
            // 한국어는 빠르기를 바꿔 두 번 더 듣고 합친다. 다른 언어에서 나아지는지는 재 보지 않아 한 번만 듣는다
            let more = lang == "ko" && !sure ? Again.rates : [], share = 1 / Double(more.count + 1)
            func once(_ rate: Double?, _ step: @escaping Step) async throws -> [Word] {
                let m = SpeechTranscriber(locale: l, transcriptionOptions: [], reportingOptions: [], attributeOptions: sure || !more.isEmpty ? [.audioTimeRange, .transcriptionConfidence] : [.audioTimeRange])
                return try await run(m, m.results, { $0.text }, { $0.range }, file, total, words, step, bent: rate.map { (sound, $0) })
            }
            var said = try await once(nil) { await step($0 * share, $1) }
            if more.isEmpty { return said }
            said = Again.plain(said)
            for (i, rate) in more.enumerated() {
                do { said = Again.join(said, Again.plain(try await once(rate) { await step((Double(i + 1) + $0) * share, $1) }, rate: rate)) } catch { if error is CancellationError || Task.isCancelled { throw CancellationError() } }   // 다시 듣지 못하면 먼저 들은 것으로 한다
            }
            return said
        }
        if let l = await DictationTranscriber.supportedLocale(equivalentTo: want) {
            let m = DictationTranscriber(locale: l, contentHints: [], transcriptionOptions: [.punctuation], reportingOptions: [], attributeOptions: sure ? [.audioTimeRange, .transcriptionConfidence] : [.audioTimeRange])
            return try await run(m, m.results, { $0.text }, { $0.range }, file, total, words, step)
        }
        throw Trouble("이 기기에서는 \(Lang.name(lang)) 받아쓰기를 할 수 없어요. 다른 언어를 골라 주세요.")
    }

    private static func run<S: AsyncSequence & Sendable>(_ module: any SpeechModule, _ results: S, _ text: @escaping @Sendable (S.Element) -> AttributedString, _ range: @escaping @Sendable (S.Element) -> CMTimeRange, _ file: AVAudioFile, _ total: Double, _ words: [String], _ step: @escaping Step, bent: (URL, Double)? = nil) async throws -> [Word] {
        do {
            if let need = try await AssetInventory.assetInstallationRequest(supporting: [module]) {
                await step(0, "받아쓰기에 필요한 언어를 내려받는 중")
                try await need.downloadAndInstall()
            }
        } catch { throw Trouble("받아쓰기에 필요한 언어를 내려받지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요.") }
        await step(0, "받아쓰기 중..")

        let analyzer = SpeechAnalyzer(modules: [module])
        if !words.isEmpty {
            let context = AnalysisContext()
            context.contextualStrings[.general] = Array(words.prefix(100))
            try await analyzer.setContext(context)
        }
        let reader = Task {
            var out: [Word] = []
            for try await r in results {
                out += split(text(r), range(r))
                await step(min(0.99, range(r).end.seconds * (bent?.1 ?? 1) / total), "받아쓰기 중..")
            }
            return out
        }
        do {
            let end: CMTime?
            if let bent {
                guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module]) else { throw Trouble("이 소리를 받아쓸 수 없어요.") }
                let src = try Bent(bent.0, bent.1, format)
                end = try await analyzer.analyzeSequence(AsyncStream(unfolding: { src.next() }))
                if let why = src.trouble { throw why }
            } else { end = try await analyzer.analyzeSequence(from: file) }
            if let end { try await analyzer.finalizeAndFinish(through: end) } else { await analyzer.cancelAndFinishNow() }
            let out = try await reader.value
            try Task.checkCancellation()
            return out
        } catch {
            reader.cancel()
            await analyzer.cancelAndFinishNow()
            throw error
        }
    }

    /// 받아쓴 글을 낱말마다 나눈다. 시각이 없는 부호는 앞 낱말에 붙인다.
    static func split(_ text: AttributedString, _ range: CMTimeRange) -> [Word] {
        var out: [Word] = []
        for piece in text.runs {
            let word = String(text[piece.range].characters)
            if let at = piece.audioTimeRange { out.append(Word(start: at.start.seconds, end: at.end.seconds, text: word, sure: piece.transcriptionConfidence ?? 1)) }
            else if out.isEmpty { out.append(Word(start: range.start.seconds, end: range.start.seconds, text: word)) }
            else { out[out.count - 1].text += word }
        }
        if out.count == 1, out[0].end <= out[0].start { out[0].end = range.end.seconds }
        return out
    }

    /// 낱말을 문장 크기의 조각으로 묶는다. cut: 이 낱말부터는 꼭 새 조각
    static func lines(_ words: [Word], cut: (Int) -> Bool = { _ in false }) -> [Segment] {
        var out: [Segment] = [], cur = Segment(text: "")
        func flush() {
            cur.text = cur.text.trimmingCharacters(in: .whitespacesAndNewlines)
            if cur.text.contains(where: { $0.isLetter || $0.isNumber }) { out.append(cur) }   // 점만 남은 조각은 버린다
            cur.text = ""
        }
        for (i, w) in words.enumerated() {
            if !cur.text.isEmpty, w.start - cur.end > 0.8 || cut(i) { flush() }
            if cur.text.isEmpty { cur.start = w.start }
            cur.text += w.text
            cur.end = w.end
            if w.ends && cur.text.count > 8 || cur.text.count > 200 { flush() }
        }
        flush()
        return out
    }

    /// 영상이면 소리만 꺼낸다.
    static func soundOnly(_ url: URL) async throws -> URL {
        let asset = AVURLAsset(url: url)
        let video = (try? await asset.loadTracks(withMediaType: .video)) ?? []
        if video.isEmpty { return url }
        let sound = (try? await asset.loadTracks(withMediaType: .audio)) ?? []
        guard !sound.isEmpty, let job = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else { throw Trouble("이 영상에는 소리가 없어요.") }
        let out = URL.temporaryDirectory.appending(path: UUID().uuidString + ".m4a")
        try await job.export(to: out, as: .m4a)
        return out
    }
}

/// 녹음의 빠르기와 높낮이를 함께 바꿔 받아쓰기에 조금씩 건넨다. 소리의 1초에 든 값은 그대로 두고 1초의 길이만 다르게 적는 것과 같다.
private final class Bent: @unchecked Sendable {
    private let src: Sound16, from: AVAudioFormat, to: AVAudioFormat, conv: AVAudioConverter
    private(set) var trouble: Error?
    private var done = false

    init(_ sound: URL, _ rate: Double, _ format: AVAudioFormat) throws {
        src = try Sound16(sound); to = format
        guard let f = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: Double(Voices.rate) * rate, channels: 1, interleaved: false), let c = AVAudioConverter(from: f, to: format) else { throw Trouble("이 파일의 소리를 읽지 못했어요.") }
        from = f; conv = c
    }
    func next() -> AnalyzerInput? {
        guard !done, !Task.isCancelled, let buf = AVAudioPCMBuffer(pcmFormat: to, frameCapacity: AVAudioFrameCount(to.sampleRate)) else { return nil }
        var wrong: NSError?
        let state = conv.convert(to: buf, error: &wrong) { [self] n, status in
            do {
                let x = try src.read(max(Int(n), 4096))
                guard !x.isEmpty, let part = AVAudioPCMBuffer(pcmFormat: from, frameCapacity: AVAudioFrameCount(x.count)) else { status.pointee = .endOfStream; return nil }
                part.frameLength = part.frameCapacity
                x.withUnsafeBufferPointer { part.floatChannelData![0].update(from: $0.baseAddress!, count: x.count) }
                status.pointee = .haveData
                return part
            } catch { trouble = error; status.pointee = .endOfStream; return nil }
        }
        if state == .endOfStream || state == .error { done = true }
        if let wrong { trouble = wrong }
        return buf.frameLength > 0 ? AnalyzerInput(buffer: buf) : nil
    }
}
