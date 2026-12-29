import AVFoundation
import Speech

struct Trouble: LocalizedError {
    let text: String
    init(_ text: String) { self.text = text }
    var errorDescription: String? { text }
}

/// 이 기기 안에서 소리를 글로 바꾼다. 소리는 밖으로 나가지 않는다.
enum Hearing {
    typealias Step = @Sendable (_ done: Double, _ note: String) async -> Void

    static func canHear(_ lang: String) async -> Bool {
        let l = Lang.locale(lang)
        if SpeechTranscriber.isAvailable, await SpeechTranscriber.supportedLocale(equivalentTo: l) != nil { return true }
        return await DictationTranscriber.supportedLocale(equivalentTo: l) != nil
    }

    static func write(_ url: URL, lang: String, words: [String], step: @escaping Step) async throws -> [Segment] {
        let sound = try await soundOnly(url)
        defer { if sound != url { try? FileManager.default.removeItem(at: sound) } }
        let file: AVAudioFile
        do { file = try AVAudioFile(forReading: sound) } catch { throw Trouble("이 파일의 소리를 읽지 못했어요. 다른 형식(m4a, mp3, wav)으로 다시 해 주세요.") }
        let total = Double(file.length) / file.fileFormat.sampleRate
        guard total > 0.3 else { throw Trouble("녹음이 너무 짧아서 받아쓸 수 없어요.") }

        let want = Lang.locale(lang)
        if SpeechTranscriber.isAvailable, let l = await SpeechTranscriber.supportedLocale(equivalentTo: want) {
            let m = SpeechTranscriber(locale: l, transcriptionOptions: [], reportingOptions: [], attributeOptions: [.audioTimeRange])
            return try await run(m, m.results, { $0.text }, { $0.range }, file, total, words, step)
        }
        if let l = await DictationTranscriber.supportedLocale(equivalentTo: want) {
            let m = DictationTranscriber(locale: l, contentHints: [], transcriptionOptions: [.punctuation], reportingOptions: [], attributeOptions: [.audioTimeRange])
            return try await run(m, m.results, { $0.text }, { $0.range }, file, total, words, step)
        }
        throw Trouble("이 기기에서는 \(Lang.name(lang)) 받아쓰기를 할 수 없어요. 다른 언어를 골라 주세요.")
    }

    private static func run<S: AsyncSequence & Sendable>(_ module: any SpeechModule, _ results: S, _ text: @escaping @Sendable (S.Element) -> AttributedString, _ range: @escaping @Sendable (S.Element) -> CMTimeRange, _ file: AVAudioFile, _ total: Double, _ words: [String], _ step: @escaping Step) async throws -> [Segment] {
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
            context.contextualStrings[.general] = words
            try await analyzer.setContext(context)
        }
        let reader = Task {
            var out: [Segment] = []
            for try await r in results {
                out += split(text(r), range(r))
                await step(min(0.99, range(r).end.seconds / total), "받아쓰기 중..")
            }
            return out
        }
        do {
            if let end = try await analyzer.analyzeSequence(from: file) { try await analyzer.finalizeAndFinish(through: end) } else { await analyzer.cancelAndFinishNow() }
            let out = try await reader.value
            try Task.checkCancellation()
            return out
        } catch {
            reader.cancel()
            await analyzer.cancelAndFinishNow()
            throw error
        }
    }

    /// 낱말마다 붙은 시각을 보고 문장 크기의 조각으로 나눈다.
    static func split(_ text: AttributedString, _ range: CMTimeRange) -> [Segment] {
        var out: [Segment] = []
        var cur = Segment(start: range.start.seconds, end: range.start.seconds, text: "")
        func flush() {
            cur.text = cur.text.trimmingCharacters(in: .whitespacesAndNewlines)
            if cur.text.contains(where: { $0.isLetter || $0.isNumber }) { out.append(cur) }   // 점만 남은 조각은 버린다
            cur.text = ""
        }
        for piece in text.runs {
            let word = String(text[piece.range].characters)
            let at = piece.audioTimeRange
            if let at, !cur.text.isEmpty, at.start.seconds - cur.end > 0.8 { flush() }
            if cur.text.isEmpty { cur.start = at?.start.seconds ?? cur.end }
            cur.text += word
            cur.end = at?.end.seconds ?? cur.end
            let last = cur.text.trimmingCharacters(in: .whitespaces).last
            if (last.map { ".?!。？！".contains($0) } ?? false) && cur.text.count > 8 || cur.text.count > 200 { flush() }
        }
        if cur.end <= cur.start { cur.end = range.end.seconds }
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
