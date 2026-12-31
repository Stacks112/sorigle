import AVFoundation
import Foundation
import FoundationModels

/// 요약·질문·번역·퀴즈·슬라이드를 만드는 AI.
/// 사용자가 자기 구글 키를 넣었으면 그 키로 구글에 보내고, 아니면 소리글 서버(주소가 있을 때만)나 이 기기의 Apple Intelligence 를 쓴다.
/// 저절로 밖으로 보내지 않는다: 처음 보내기 전에, 요약은 할 때마다 묻는다.
actor AI {
    static let shared = AI()
    static let system = "당신은 회의나 통화 녹음을 받아쓴 글을 정리하는 한국어 비서입니다. 받아쓴 글에 있는 내용만 쓰고, 없는 내용은 지어내지 않습니다. 음성 인식이 잘못 알아들은 낱말은 문맥에 맞게 바로잡아 읽습니다. 답은 한국어로 쓰고, 인사말이나 머리말, 맺음말 없이 요청한 형식만 씁니다."
    static let needKey = "이 기능에는 AI가 필요해요. 더보기의 ‘AI 키와 모델’에서 구글의 무료 키를 넣어 주세요."
    static let host = "https://generativelanguage.googleapis.com"
    static let fallback = "gemini-3.8-flash"
    static let hearModel = "gemini-transcribe-1"

    enum Place { case google, ours, device, none }
    static var place: Place { spot() }
    /// 이 모델에 물으면 글이 어디로 가는가. 고르지 않았으면 기본 모델을 따른다. 이 기기의 AI를 고른 사람의 글은 키가 있어도 구글로 보내지 않는다.
    static func spot(_ model: String? = nil, _ job: Ours.Job = .ask) -> Place {
        if (model ?? UserDefaults.standard.string(forKey: "model")) == "device", hasDevice { return .device }
        if Key.read() != nil { return .google }
        // 무료로는 요약만 된다. 질문은 이 기기의 AI가 있으면 거기서 답한다.
        if Ours.sums, job != .ask || !hasDevice || Ours.left.ask > 0 { return .ours }
        return hasDevice ? .device : .none
    }
    static var hasDevice: Bool { if case .available = SystemLanguageModel.default.availability { return true }; return false }
    static var name: String { name(.ask) }
    static func name(_ job: Ours.Job) -> String { switch spot(nil, job) { case .google: "구글 Gemini"; case .ours: "소리글 AI"; case .device: "Apple Intelligence"; case .none: "" } }

    private var models: [String]?
    private var rest: [String: Date] = [:]
    private var plain: Set<String> = []

    struct Turn { var q: String, a: String }

    /// prompt 에 답한다. live 는 답이 자라는 대로 지금까지의 글을 받는다.
    func ask(_ prompt: String, system: String = AI.system, turns: [Turn] = [], web: Bool = false, image: Data? = nil, model: String? = nil, job: Ours.Job = .ask, seconds: Double = 0, cap: Int = 2500, live: (@Sendable (String) async -> Void)? = nil) async throws -> String {
        switch AI.spot(model, job) {
        case .google:
            var talk: [[String: Any]] = turns.flatMap { [["role": "user", "parts": [["text": $0.q]]], ["role": "model", "parts": [["text": $0.a]]]] }
            var parts: [[String: Any]] = [["text": prompt]]
            if let image { parts.insert(["inline_data": ["mime_type": "image/jpeg", "data": image.base64EncodedString()]], at: 0) }
            talk.append(["role": "user", "parts": parts])
            return try await google(talk, system: system, web: web, pick: model, live: live).text
        case .ours:
            return try await Ours.shared.write(job, prompt, system: system, turns: turns, image: image, seconds: seconds, live: live)
        case .device:
            let before = turns.suffix(3).map { "[앞 질문]\n\($0.q)\n[앞 답]\n\($0.a)\n\n" }.joined()
            // 작은 모델은 숫자를 끝없이 세는 일이 있어 답의 길이(cap, 토큰)를 막아 둔다
            let chat = LanguageModelSession(instructions: system)
            do {
                var last = ""
                for try await part in chat.streamResponse(to: before + prompt, options: GenerationOptions(maximumResponseTokens: cap)) { last = part.content; await live?(last) }
                return last.trimmingCharacters(in: .whitespacesAndNewlines)
            } catch is CancellationError { throw CancellationError() } catch { throw Trouble("이 기기의 AI가 답을 만들지 못했어요. 글이 길면 구글의 무료 키를 넣고 다시 해 주세요.") }
        case .none: throw Trouble(AI.needKey)
        }
    }

    /// 한 번에 읽힐 수 있는 글자 수
    static var room: Int { room() }
    static func room(_ model: String? = nil, _ job: Ours.Job = .ask) -> Int { spot(model, job) == .device ? 2400 : 150_000 }

    /// 고를 수 있는 구글 모델들. 못 받으면 기본 하나만.
    func list() async -> [String] {
        guard Key.read() != nil else { return [] }
        if models == nil, let (code, d) = try? await call("GET", "/v1beta/models?pageSize=1000"), code == 200 { models = AI.rank(d.list("models")) }
        return Array((models ?? [AI.fallback]).prefix(8))
    }

    // MARK: 구글
    func forget() { models = nil; rest = [:]; plain = [] }

    /// 키가 맞는지 모델 목록을 받아 확인한다.
    func check(_ key: String) async throws -> [String] {
        let (code, d) = try await call("GET", "/v1beta/models?pageSize=1000", key: key)
        guard code == 200 else { throw Trouble(code == 400 || code == 401 || code == 403 ? "구글이 이 키를 받아 주지 않았어요. 빠짐없이 그대로 붙여 넣었는지 확인해 주세요." : "구글에서 답을 받지 못했어요. 잠시 뒤에 다시 해 주세요.") }
        let list = AI.rank(d.list("models"))
        models = list
        return list
    }

    static func rank(_ list: [[String: Any]]) -> [String] {
        let skip = ["image", "tts", "live", "transcribe", "omni", "embedding", "robotics", "preview", "audio", "banana", "exp"]
        func age(_ s: String) -> Double { s.split(separator: "-").dropFirst().first.flatMap { Double($0) } ?? 0 }
        let ids = list.filter { ($0["supportedGenerationMethods"] as? [String] ?? []).contains("generateContent") }
            .map { $0.str("name").replacingOccurrences(of: "models/", with: "") }
            .filter { id in id.range(of: "^gemini-[a-z0-9.\\-]{1,80}$", options: .regularExpression) != nil && !skip.contains { id.contains($0) } }
        let solid = ids.filter { $0.contains("flash") && !$0.hasSuffix("-latest") }.sorted { age($0) > age($1) }
        let flash = solid.filter { !$0.contains("lite") }, lite = solid.filter { $0.contains("lite") }
        let first = Array(flash.prefix(2)) + lite.prefix(1) + flash.dropFirst(2)
        return first + ids.filter { !first.contains($0) }
    }

    /// spare: 구글이 앞의 모양을 받아 주지 않을 때 대신 보낼 말. part: 끊긴 반쪽도 쓸 수 있는지(이어서 시킬 때). 돌려주는 cut 은 글이 도중에 끊겼는지
    private func google(_ talk: [[String: Any]], spare: [[String: Any]]? = nil, system: String, web: Bool = false, pick: String? = nil, wait: Double = 300, part: Bool = false, live: (@Sendable (String) async -> Void)?) async throws -> (text: String, cut: Bool) {
        var talk = talk, spare = spare, torn = 0
        if models == nil, let (code, d) = try? await call("GET", "/v1beta/models?pageSize=1000"), code == 200 { models = AI.rank(d.list("models")) }
        let fixed = pick ?? UserDefaults.standard.string(forKey: "model") ?? "auto"
        var list = (["auto", "fast", "device"].contains(fixed) ? [] : [fixed]) + (models ?? [AI.fallback])
        if fixed == "fast" { list = list.filter { $0.contains("lite") } + list }
        if list.isEmpty { list = [AI.fallback] }
        var seen = Set<String>(); list = list.filter { seen.insert($0).inserted }
        let tired = list.filter { (rest[$0] ?? .distantPast) > .now }
        list = Array((list.filter { !tired.contains($0) } + tired).prefix(5))

        var why = "구글의 AI로 글을 만들지 못했어요. 잠시 뒤에 다시 해 주세요."
        for model in list {
            for go in 0..<3 {
                try Task.checkCancellation()
                var gen: [String: Any] = ["maxOutputTokens": 32768]
                if !plain.contains(model) { gen["thinkingConfig"] = ["thinkingLevel": "LOW"] }
                var body: [String: Any] = ["system_instruction": ["parts": [["text": system]]], "contents": talk, "generationConfig": gen]
                if web { body["tools"] = [["google_search": [String: Any]()]] }
                let (code, text, error, end) = try await stream(model, body, wait, live)
                if code == 200 {
                    // 끝났다는 표시 없이 그치면 도중에 끊긴 것이다. 다시 시키고, 세 번째도 끊기면 반쪽을 다 된 것처럼 내놓지 않고 알린다
                    if end.isEmpty {
                        torn += 1; why = "구글에서 답을 받다가 끊겼어요. 다시 해 주세요."
                        if part, torn > 1, !text.isEmpty { return (text, true) }
                        if torn > 2 { throw Trouble(why) }
                        continue
                    }
                    // 쓰다가 안전 기준에 걸려 멈춘 것도 반쪽이다
                    if ["SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "RECITATION"].contains(end) {
                        if part, !text.isEmpty { return (text, true) }
                        throw Trouble("구글의 안전 기준에 걸려 답을 받지 못했어요.")
                    }
                    if !text.isEmpty { return (text, end == "MAX_TOKENS") }
                    why = "구글의 AI가 빈 답을 돌려줬어요. 다시 해 주세요."; break
                }
                if code == 401 || code == 403 && error.contains("API key") || code == 400 && error.contains("API key") { throw Trouble("구글이 이 키를 받아 주지 않았어요. 더보기의 ‘AI 키와 모델’에서 키를 다시 넣어 주세요.") }
                if code == 400, let other = spare { talk = other; spare = nil; continue }
                if code == 400, !plain.contains(model) { plain.insert(model); continue }
                if code == 429 { rest[model] = .now + 600; why = "구글의 무료 한도를 다 쓴 것 같아요. 잠시 뒤나 내일 다시 해 주세요."; break }
                if code >= 500, go == 0 { why = "지금 구글의 AI가 붐벼요. 잠시 뒤에 다시 해 주세요."; try await Task.sleep(for: .seconds(4)); continue }
                rest[model] = .now + 600
                break
            }
        }
        throw Trouble(why)
    }

    private func request(_ method: String, _ path: String, _ body: [String: Any]?, key: String?, wait: Double = 300) throws -> URLRequest {
        guard let key = key ?? Key.read(), let url = URL(string: AI.host + path) else { throw Trouble(AI.needKey) }
        var r = URLRequest(url: url, timeoutInterval: wait)
        r.httpMethod = method
        r.setValue(key, forHTTPHeaderField: "x-goog-api-key")
        r.allowsCellularAccess = true
        if let body { r.httpBody = try JSONSerialization.data(withJSONObject: body); r.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        return r
    }

    func call(_ method: String, _ path: String, _ body: [String: Any]? = nil, key: String? = nil) async throws -> (Int, [String: Any]) {
        let r = try request(method, path, body, key: key)
        do {
            let (data, resp) = try await URLSession.shared.data(for: r)
            return ((resp as? HTTPURLResponse)?.statusCode ?? 0, (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:])
        } catch let e as URLError { throw e.code == .cancelled ? CancellationError() : AI.offline }
    }
    static let offline = Trouble("구글 서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요.")

    private func stream(_ model: String, _ body: [String: Any], _ wait: Double, _ live: (@Sendable (String) async -> Void)?) async throws -> (Int, String, String, String) {
        let r = try request("POST", "/v1beta/models/\(model):streamGenerateContent?alt=sse", body, key: nil, wait: wait)
        do {
            let (bytes, resp) = try await URLSession.shared.bytes(for: r)
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            var text = "", bad = "", end = ""
            for try await line in bytes.lines {
                guard code == 200 else { bad += line; continue }
                guard line.hasPrefix("data:"), let d = try? JSONSerialization.jsonObject(with: Data(line.dropFirst(5).utf8)) as? [String: Any] else { continue }
                if let e = d["error"] as? [String: Any] { return (Int(e.num("code")), "", e.str("message"), "") }
                if !d.dict("promptFeedback").str("blockReason").isEmpty { throw Trouble("구글의 안전 기준에 걸려 답을 받지 못했어요.") }
                let one = d.list("candidates").first ?? [:]
                if !one.str("finishReason").isEmpty { end = one.str("finishReason") }
                let more = one.dict("content").list("parts").filter { $0["thought"] as? Bool != true }.map { $0.str("text") }.joined()
                if !more.isEmpty { text += more; await live?(text) }
            }
            return (code, text.trimmingCharacters(in: .whitespacesAndNewlines), bad, end)
        } catch let e as URLError { throw e.code == .cancelled ? CancellationError() : AI.offline }
    }

    // MARK: YouTube
    /// 공개된 YouTube 영상의 말을 받아쓴다. 그림은 빼고 소리만 읽힌다. 글이 길어 도중에 끊기면 끊긴 곳부터 이어서 시킨다.
    /// 끝까지 받아쓰지 못했으면 whole 이 false
    func watch(_ link: String, lang: String, step: @escaping Hearing.Step) async throws -> (segs: [Segment], whole: Bool) {
        guard Key.read() != nil else { throw Trouble("YouTube 영상을 받아쓰려면 구글의 무료 키가 필요해요. 더보기의 ‘AI 키와 모델’에서 넣어 주세요.") }
        var out: [Segment] = []
        for _ in 0..<40 {
            let from = out.popLast()?.start.rounded(.down) ?? 0, before = out
            func talk(_ how: [String: Any]?) -> [[String: Any]] {
                var film: [String: Any] = ["file_data": ["file_uri": link]]
                if let how { film["video_metadata"] = how; film["media_processing"] = "STATIC" }
                return [["role": "user", "parts": [film, ["text": Prompts.video(lang, after: before)]]]]
            }
            let start: [String: Any] = from > 0 ? ["start_offset": "\(Int(from))s"] : [:]
            let more: [Segment], cut: Bool
            do {
                let got = try await google(talk(start.merging(["content_layers": ["AUDIO"]]) { a, _ in a }), spare: talk(from > 0 ? start : nil), system: "당신은 영상의 말을 그대로 받아쓰는 사람입니다.", wait: 900, part: true) { text in
                    if let last = AI.moved(Prompts.readVideo(text), from).last { await step(0, "영상을 받아쓰는 중 \(clock(last.start))") }
                }
                more = AI.moved(Prompts.readVideo(got.text), from); cut = got.cut
            } catch where !(error is CancellationError) && !before.isEmpty { return (before, false) }
            out = before + more
            if !cut { return (out, true) }
            guard let last = more.last, last.start > from + 30 else { break }
        }
        return (out, false)
    }
    /// 중간부터 읽힌 영상의 시각이 읽힌 곳부터 센 것이면 처음부터 센 것으로 옮긴다.
    static func moved(_ s: [Segment], _ from: Double) -> [Segment] {
        guard let first = s.first, first.start < from - 5 else { return s }
        return s.map { var x = $0; x.start += from; x.end += from; return x }
    }

    // MARK: 구글로 받아쓰기 (설정에서 켠 때에만)
    /// 글과 낱말의 시각만 받는다. 말한 사람은 이 기기에서 녹음 전체를 듣고 나눈다(구글은 15분까지만 나눠서, 긴 녹음에서는 사람 번호가 이어지지 않는다).
    /// 긴 소리는 20분씩 보낸다. 앞뒤로 10초를 더 보내고, 경계 가까이의 가장 긴 쉼에서 이어 붙인다.
    func hear(_ url: URL, lang: String, words: [String], step: @escaping Hearing.Step) async throws -> [Word] {
        let asset = AVURLAsset(url: url), total = try await asset.load(.duration).seconds
        guard total > 0.3 else { throw Trouble("녹음이 너무 짧아서 받아쓸 수 없어요.") }
        var out: [Word] = [], from = 0.0
        while from < total {
            try Task.checkCancellation()
            let to = total - from < 1260 ? total : from + 1200
            await step(from / total, "구글의 AI가 받아쓰는 중")
            let got = try await piece(asset, max(0, from - 10), min(total, to + 10), lang, words), cut = to == total ? .infinity : AI.seam(got, to)
            var part = got.filter { let m = ($0.start + $0.end) / 2; return m >= from && m < cut }
            if !out.isEmpty, !Lang.solid(lang), let f = part.first, f.text.first?.isWhitespace != true { part[0].text = " " + f.text }
            out += part; from = cut
        }
        return ["ko", "auto"].contains(lang) ? KeenEar.calm(out) : out
    }
    /// at 앞뒤 8초 안에서 말이 가장 오래 쉬는 곳
    static func seam(_ w: [Word], _ at: Double) -> Double {
        var best = 0.0, cut = at
        for (a, b) in zip(w, w.dropFirst()) {
            let x = max(a.end, at - 8), y = min(b.start, at + 8)
            if y - x > best { best = y - x; cut = (x + y) / 2 }
        }
        return cut
    }

    private func piece(_ asset: AVURLAsset, _ a: Double, _ b: Double, _ lang: String, _ words: [String]) async throws -> [Word] {
        guard let job = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else { throw Trouble("이 파일의 소리를 읽지 못했어요.") }
        job.timeRange = CMTimeRange(start: CMTime(seconds: a, preferredTimescale: 1000), end: CMTime(seconds: b, preferredTimescale: 1000))
        let cut = URL.temporaryDirectory.appending(path: UUID().uuidString + ".m4a")
        defer { try? FileManager.default.removeItem(at: cut) }
        try await job.export(to: cut, as: .m4a)
        let data = try Data(contentsOf: cut)

        let noUp = Trouble("구글로 소리를 올리지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요.")
        var r = try request("POST", "/upload/v1beta/files", ["file": ["display_name": "sound"]], key: nil)
        for (k, v) in ["Protocol": "resumable", "Command": "start", "Header-Content-Length": String(data.count), "Header-Content-Type": "audio/m4a"] { r.setValue(v, forHTTPHeaderField: "X-Goog-Upload-" + k) }
        let mobile = UserDefaults.standard.bool(forKey: "cellular")
        r.allowsCellularAccess = mobile
        let opened: URLResponse
        do { opened = try await URLSession.shared.data(for: r).1 } catch let e as URLError where !mobile && e.networkUnavailableReason == .cellular {
            throw Trouble("녹음을 와이파이에서만 보내게 되어 있어요. 와이파이에 연결하거나 더보기의 ‘모바일 네트워크’에서 켜 주세요.")
        } catch { throw noUp }
        guard let place = opened as? HTTPURLResponse, let to = place.value(forHTTPHeaderField: "x-goog-upload-url"),
              to.hasPrefix(AI.host + "/upload/"), let up = URL(string: to) else { throw noUp }
        var put = URLRequest(url: up, timeoutInterval: 600)
        put.httpMethod = "POST"; put.allowsCellularAccess = mobile
        put.setValue("0", forHTTPHeaderField: "X-Goog-Upload-Offset"); put.setValue("upload, finalize", forHTTPHeaderField: "X-Goog-Upload-Command")
        guard let sent = (try? await URLSession.shared.upload(for: put, from: data))?.0 else { throw noUp }
        let file = ((try? JSONSerialization.jsonObject(with: sent) as? [String: Any]) ?? [:]).dict("file")
        let name = file.str("name")
        guard name.hasPrefix("files/") else { throw noUp }
        // 멈추거나 잘못된 때에도 올린 소리는 지운다
        defer { Task.detached { _ = try? await self.call("DELETE", "/v1beta/" + name) } }

        var state = file.str("state")
        for _ in 0..<60 where state == "PROCESSING" { try await Task.sleep(for: .seconds(1)); state = try await call("GET", "/v1beta/" + name).1.str("state") }
        var setup: [String: Any] = ["mode": ["type": "verbatim", "timestamp_granularities": ["word"]], "language_codes": (lang == "auto" ? ["ko", "en"] : [lang]).map(Lang.google)]
        if !words.isEmpty { setup["custom_vocabulary"] = Array(words.prefix(1000)) }
        let ask: [String: Any] = ["model": AI.hearModel, "input": [["type": "audio", "uri": file.str("uri"), "mime_type": "audio/m4a"]], "generation_config": ["transcription_config": setup], "store": false]
        var (code, d) = try await call("POST", "/v1beta/interactions", ask)
        for _ in 0..<200 where code == 200 && ["in_progress"].contains(d.str("status")) && !d.str("id").isEmpty {
            try await Task.sleep(for: .seconds(3))
            (code, d) = try await call("GET", "/v1beta/interactions/" + d.str("id").replacingOccurrences(of: "interactions/", with: ""))
        }
        guard code == 200, ["", "completed"].contains(d.str("status")) else {
            throw Trouble((code == 429 ? "구글의 무료 한도를 다 쓴 것 같아요. " : "구글의 AI로 받아쓰지 못했어요. ") + "잠시 뒤에 다시 하거나, 받아쓰는 방식을 ‘이 기기 안에서’로 바꿔 주세요.")
        }
        return AI.words(d, b - a, solid: Lang.solid(lang)).map { Word(start: $0.start + a, end: min(b, $0.end + a), text: $0.text) }
    }

    /// 답에서 낱말과 시각을 꺼낸다. 띄어쓰기와 부호는 답의 글에 있는 그대로 낱말에 붙인다. solid: 띄어 쓰지 않는 언어
    static func words(_ d: [String: Any], _ length: Double, solid: Bool) -> [Word] {
        func sec(_ v: Any?) -> Double? { (v as? NSNumber)?.doubleValue ?? (v as? String).flatMap { Double($0.replacingOccurrences(of: "s", with: "").trimmingCharacters(in: .whitespaces)) } }
        var out: [Word] = []
        for block in d.list("steps").filter({ $0.str("type") == "model_output" }).flatMap({ $0.list("content") }) {
            let text = Array(block.str("text").utf8), list = block.list("annotations").filter { sec($0["end_offset"]) != nil }
            if list.isEmpty {   // 시각이 없는 글은 그 소리 안에 고르게 놓는다
                let w = block.str("text").split(whereSeparator: \.isWhitespace), one = length / Double(max(1, w.count))
                out += w.enumerated().map { Word(start: Double($0) * one, end: Double($0 + 1) * one, text: (solid ? "" : " ") + $1) }
            }
            var at = 0
            for (i, w) in list.enumerated() {
                let t1 = sec(w["end_offset"])!, t0 = min(t1, sec(w["start_offset"]) ?? out.last?.end ?? 0)
                // 글에서의 자리는 글자 수가 아니라 바이트 수다
                if let b = w["end_index"] as? Int, b > at, b <= text.count {
                    let stop = min(text.count, max(b, i + 1 < list.count ? list[i + 1]["start_index"] as? Int ?? b : text.count))
                    let e = text[b..<stop].firstIndex { $0 <= 32 } ?? stop
                    out.append(Word(start: t0, end: t1, text: String(decoding: text[at..<e], as: UTF8.self))); at = e
                } else if !w.str("text").isEmpty { out.append(Word(start: t0, end: t1, text: (solid || out.isEmpty ? "" : " ") + w.str("text").trimmingCharacters(in: .whitespaces))) }
            }
        }
        return out
    }
}
