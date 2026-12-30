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
        if Ours.ready, job != .ask || !hasDevice || Ours.left.ask > 0 { return .ours }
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
    func ask(_ prompt: String, system: String = AI.system, turns: [Turn] = [], web: Bool = false, video: String? = nil, image: Data? = nil, model: String? = nil, job: Ours.Job = .ask, seconds: Double = 0, live: (@Sendable (String) async -> Void)? = nil) async throws -> String {
        switch video != nil && Key.read() != nil ? .google : AI.spot(model, job) {
        case .google:
            var talk: [[String: Any]] = turns.flatMap { [["role": "user", "parts": [["text": $0.q]]], ["role": "model", "parts": [["text": $0.a]]]] }
            var parts: [[String: Any]] = [["text": prompt]]
            if let video { parts.insert(["file_data": ["file_uri": video]], at: 0) }
            if let image { parts.insert(["inline_data": ["mime_type": "image/jpeg", "data": image.base64EncodedString()]], at: 0) }
            talk.append(["role": "user", "parts": parts])
            return try await google(talk, system: system, web: web, pick: model, live: live)
        case .ours:
            if video != nil { throw Trouble("YouTube 영상을 받아쓰려면 구글의 무료 키가 필요해요. 더보기의 ‘AI 키와 모델’에서 넣어 주세요.") }
            return try await Ours.shared.write(job, prompt, system: system, turns: turns, image: image, seconds: seconds, live: live)
        case .device:
            if video != nil { throw Trouble("YouTube 영상을 받아쓰려면 구글의 무료 키가 필요해요. 더보기의 ‘AI 키와 모델’에서 넣어 주세요.") }
            let before = turns.suffix(3).map { "[앞 질문]\n\($0.q)\n[앞 답]\n\($0.a)\n\n" }.joined()
            let chat = LanguageModelSession(instructions: system)
            do {
                var last = ""
                for try await part in chat.streamResponse(to: before + prompt) { last = part.content; await live?(last) }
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

    private func google(_ talk: [[String: Any]], system: String, web: Bool, pick: String? = nil, live: (@Sendable (String) async -> Void)?) async throws -> String {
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
            for go in 0..<2 {
                try Task.checkCancellation()
                var gen: [String: Any] = ["maxOutputTokens": 32768]
                if !plain.contains(model) { gen["thinkingConfig"] = ["thinkingLevel": "low"] }
                var body: [String: Any] = ["system_instruction": ["parts": [["text": system]]], "contents": talk, "generationConfig": gen]
                if web { body["tools"] = [["google_search": [String: Any]()]] }
                let (code, text, error) = try await stream(model, body, live)
                if code == 200 {
                    if !text.isEmpty { return text }
                    why = "구글의 AI가 빈 답을 돌려줬어요. 다시 해 주세요."; break
                }
                if code == 401 || code == 403 && error.contains("API key") || code == 400 && error.contains("API key") { throw Trouble("구글이 이 키를 받아 주지 않았어요. 더보기의 ‘AI 키와 모델’에서 키를 다시 넣어 주세요.") }
                if code == 400, !plain.contains(model) { plain.insert(model); continue }
                if code == 429 { rest[model] = .now + 600; why = "구글의 무료 한도를 다 쓴 것 같아요. 잠시 뒤나 내일 다시 해 주세요."; break }
                if code >= 500, go == 0 { why = "지금 구글의 AI가 붐벼요. 잠시 뒤에 다시 해 주세요."; try await Task.sleep(for: .seconds(4)); continue }
                rest[model] = .now + 600
                break
            }
        }
        throw Trouble(why)
    }

    private func request(_ method: String, _ path: String, _ body: [String: Any]?, key: String?) throws -> URLRequest {
        guard let key = key ?? Key.read(), let url = URL(string: AI.host + path) else { throw Trouble(AI.needKey) }
        var r = URLRequest(url: url, timeoutInterval: 300)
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

    private func stream(_ model: String, _ body: [String: Any], _ live: (@Sendable (String) async -> Void)?) async throws -> (Int, String, String) {
        let r = try request("POST", "/v1beta/models/\(model):streamGenerateContent?alt=sse", body, key: nil)
        do {
            let (bytes, resp) = try await URLSession.shared.bytes(for: r)
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            var text = "", bad = ""
            for try await line in bytes.lines {
                guard code == 200 else { bad += line; continue }
                guard line.hasPrefix("data:"), let d = try? JSONSerialization.jsonObject(with: Data(line.dropFirst(5).utf8)) as? [String: Any] else { continue }
                if let e = d["error"] as? [String: Any] { return (Int(e.num("code")), "", e.str("message")) }
                if !d.dict("promptFeedback").str("blockReason").isEmpty { throw Trouble("구글의 안전 기준에 걸려 답을 받지 못했어요.") }
                let more = (d.list("candidates").first ?? [:]).dict("content").list("parts").filter { $0["thought"] as? Bool != true }.map { $0.str("text") }.joined()
                if !more.isEmpty { text += more; await live?(text) }
            }
            return (code, text.trimmingCharacters(in: .whitespacesAndNewlines), bad)
        } catch let e as URLError { throw e.code == .cancelled ? CancellationError() : AI.offline }
    }

    // MARK: 구글로 받아쓰기 (설정에서 켠 때에만): 말한 사람까지 나눈다
    /// 긴 소리는 답이 도중에 끊기므로 10분씩 보낸다. 앞 조각과 20초를 겹쳐 보내, 겹친 곳의 말한 사람으로 번호를 잇는다.
    func hear(_ url: URL, lang: String, words: [String], step: @escaping Hearing.Step) async throws -> [Segment] {
        let asset = AVURLAsset(url: url)
        let total = try await asset.load(.duration).seconds
        guard total > 0.3 else { throw Trouble("녹음이 너무 짧아서 받아쓸 수 없어요.") }
        var out: [Segment] = [], from = 0.0, next = 1
        while from < total {
            try Task.checkCancellation()
            let start = max(0, from - 20), end = min(total, from + 600)
            await step(from / total, "구글의 AI가 받아쓰는 중")
            let part = try await piece(asset, start, end, lang, words)
            var who: [String: Int] = [:]
            for label in Set(part.map(\.1)).sorted() where !label.isEmpty {
                var votes: [Int: Double] = [:]
                for (s, l) in part where l == label {
                    for o in out { if let k = o.spk { votes[k, default: 0] += max(0, min(o.end, s.end) - max(o.start, s.start)) } }
                }
                if let best = votes.max(by: { $0.value < $1.value }), best.value > 0.5, !who.values.contains(best.key) { who[label] = best.key }
                else if next <= 99 { who[label] = next; next += 1 }
            }
            for (s, l) in part where (s.start + s.end) / 2 >= from { var s = s; s.spk = who[l]; out.append(s) }
            from = end
        }
        guard !out.isEmpty else { throw Trouble("녹음에서 말소리를 찾지 못했어요. 소리가 너무 작거나 비어 있는 파일일 수 있어요.") }
        return out
    }

    private func piece(_ asset: AVURLAsset, _ a: Double, _ b: Double, _ lang: String, _ words: [String]) async throws -> [(Segment, String)] {
        guard let job = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetAppleM4A) else { throw Trouble("이 파일의 소리를 읽지 못했어요.") }
        job.timeRange = CMTimeRange(start: CMTime(seconds: a, preferredTimescale: 1000), end: CMTime(seconds: b, preferredTimescale: 1000))
        let cut = URL.temporaryDirectory.appending(path: UUID().uuidString + ".m4a")
        defer { try? FileManager.default.removeItem(at: cut) }
        try await job.export(to: cut, as: .m4a)
        let data = try Data(contentsOf: cut)

        let noUp = Trouble("구글로 소리를 올리지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요.")
        var r = try request("POST", "/upload/v1beta/files", ["file": ["display_name": "sound"]], key: nil)
        for (k, v) in ["Protocol": "resumable", "Command": "start", "Header-Content-Length": String(data.count), "Header-Content-Type": "audio/mp4"] { r.setValue(v, forHTTPHeaderField: "X-Goog-Upload-" + k) }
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
        var setup: [String: Any] = ["mode": ["type": "verbatim", "diarization_mode": "speaker", "timestamp_granularities": ["word"]], "language_codes": [Lang.locale(lang).identifier]]
        if !words.isEmpty { setup["custom_vocabulary"] = Array(words.prefix(1000)) }
        let ask: [String: Any] = ["model": AI.hearModel, "input": [["type": "audio", "uri": file.str("uri"), "mime_type": "audio/mp4"]], "generation_config": ["transcription_config": setup], "store": false]
        var (code, d) = try await call("POST", "/v1beta/interactions", ask)
        for _ in 0..<200 where code == 200 && ["in_progress", "queued"].contains(d.str("status")) && !d.str("id").isEmpty {
            try await Task.sleep(for: .seconds(3))
            (code, d) = try await call("GET", "/v1beta/interactions/" + d.str("id").replacingOccurrences(of: "interactions/", with: ""))
        }
        guard code == 200, ["", "completed"].contains(d.str("status")) else {
            throw Trouble((code == 429 ? "구글의 무료 한도를 다 쓴 것 같아요. " : "구글의 AI로 받아쓰지 못했어요. ") + "잠시 뒤에 다시 하거나, 받아쓰는 방식을 ‘이 기기 안에서’로 바꿔 주세요.")
        }
        return AI.words(d).map { s, l in var s = s; s.start += a; s.end = min(b, s.end + a); return (s, l) }
    }

    /// 답의 낱말 시각으로 문장 크기의 조각을 만든다: (조각, 말한 사람 표시)
    static func words(_ d: [String: Any]) -> [(Segment, String)] {
        func sec(_ v: Any?) -> Double? {
            if let n = v as? NSNumber { return n.doubleValue }
            if let s = v as? String { return Double(s.replacingOccurrences(of: "s", with: "").trimmingCharacters(in: .whitespaces)) }
            if let o = v as? [String: Any] { return o.num("seconds") + o.num("nanos") / 1e9 }
            return nil
        }
        var blocks = d.list("steps").filter { ["", "model_output"].contains($0.str("type")) }.flatMap { $0.list("content") }
        if blocks.isEmpty { blocks = d.list("outputs") }
        var out: [(Segment, String)] = []
        for block in blocks {
            var cur: (Segment, String)?
            for w in block.list("annotations") {
                let word = w.str("text").trimmingCharacters(in: .whitespaces)
                guard !word.isEmpty, let t0 = sec(w["start_offset"]) ?? sec(w["end_offset"]) else { continue }
                let t1 = max(t0, sec(w["end_offset"]) ?? t0), who = w.str("speaker")
                if let c = cur, (!who.isEmpty && who != c.1) || t0 - c.0.end >= 0.8 || (c.0.text.last.map { ".?!。？！".contains($0) } ?? false) && c.0.text.count >= 50 || c.0.text.count > 200 {
                    out.append(c); cur = nil
                }
                if cur == nil { cur = (Segment(start: t0, end: t1, text: word), who) } else { cur!.0.text += " " + word; cur!.0.end = t1 }
            }
            if let cur { out.append(cur) }
        }
        return out
    }
}
