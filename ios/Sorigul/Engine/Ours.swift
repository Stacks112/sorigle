import CryptoKit
import DeviceCheck
import Foundation
import StoreKit

/// 소리글 서버(저장소의 server/). 구글 키가 없는 사람의 글을 받아 구글 AI 의 답을 돌려준다.
/// 요약할 때 녹음은 보내지 않는다. 녹음은 이용자가 ‘링크로 공유’를 켠 기록의 것만 올린다. 앱에 서버 주소(Info.plist 의 SorigulServer)가 없으면 이 기능은 아예 보이지 않는다.
/// 서버는 사람을 묻지 않는다: 진짜 소리글 앱인지는 App Attest 로, 구독했는지는 App Store 가 서명한 거래로만 안다.
actor Ours {
    static let shared = Ours()
    static let host: String? = (Bundle.main.object(forInfoDictionaryKey: "SorigulServer") as? String).flatMap { $0.hasPrefix("https://") ? $0 : nil }
    static var ready: Bool { host != nil && DCAppAttestService.shared.isSupported }
    /// 요약도 하는 서버인가. 구글 키 없이 공유 페이지만 켠 서버일 수 있어, 서버가 알려 준 대로 따른다
    static var sums: Bool { ready && UserDefaults.standard.bool(forKey: "oursAI") }
    static let plans = ["io.github.stacks112.sorigul.plus.month"]

    enum Job: String { case sum, ask, name }
    /// 이번 달(구독은 이번 결제 기간)에 남은 것
    struct Left: Codable, Equatable {
        var plus = false, sum = 3600, ask = 0
        var line: String { (plus ? "구독 · 요약 " : "무료 · 이번 달 요약 ") + Left.time(sum) + (plus ? ", 질문 \(ask)번 남음" : " 남음") }
        static func time(_ s: Int) -> String { let m = s / 60; return m >= 60 ? "\(m / 60)시간" + (m % 60 > 0 ? " \(m % 60)분" : "") : "\(m)분" }
    }
    /// 서버가 마지막으로 알려 준 것
    static var left: Left {
        get { UserDefaults.standard.data(forKey: "oursLeft").flatMap { try? JSONDecoder().decode(Left.self, from: $0) } ?? Left() }
        set { UserDefaults.standard.set(try? JSONEncoder().encode(newValue), forKey: "oursLeft") }
    }

    private var ticket: (text: String, at: Date)?
    private var joining: Task<String, Error>?

    func write(_ job: Job, _ prompt: String, system: String, turns: [AI.Turn], image: Data?, seconds: Double, live: (@Sendable (String) async -> Void)?) async throws -> String {
        var d: [String: Any] = ["job": job.rawValue, "system": system, "prompt": prompt]
        if !turns.isEmpty { d["turns"] = turns.map { ["q": $0.q, "a": $0.a] } }
        if let image { d["image"] = image.base64EncodedString() }
        if seconds > 0 { d["seconds"] = Int(seconds.rounded(.up)) }
        let (bytes, code) = try await send("/v1/write", d)
        do {
            if code != 200 { var all = Data(); for try await b in bytes { all.append(b); if all.count > 20_000 { break } }; throw Ours.trouble(Ours.read(all), job) }
            var text = ""
            for try await line in bytes.lines {
                guard line.hasPrefix("data:") else { continue }
                let e = Ours.read(Data(line.dropFirst(5).utf8))
                if let t = e["t"] as? String { text += t; await live?(text) }
                if e["left"] != nil { Ours.note(e) }
                if e["error"] != nil { throw Ours.trouble(e, job) }
                if e["done"] != nil { return text.trimmingCharacters(in: .whitespacesAndNewlines) }
            }
            throw Ours.trouble(["error": "cut"], job)
        } catch let e as URLError { throw e.code == .cancelled ? CancellationError() : text(e) }
    }

    /// 앱을 켤 때 한 번: 이 서버가 요약도 하는지 묻는다. 이 기기나 사람을 알리는 것은 보내지 않는다.
    func hello() async { if Ours.ready { _ = try? await challenge() } }

    /// 얼마나 남았는지 서버에 묻는다.
    func look() async throws -> Left {
        let (bytes, code) = try await send("/v1/left", [:])
        var all = Data(); for try await b in bytes { all.append(b); if all.count > 20_000 { break } }
        let d = Ours.read(all); guard code == 200 else { throw Ours.trouble(d, .sum) }
        Ours.note(d); return Ours.left
    }

    /// 공유 페이지를 올리거나 고친다(doc 이 있을 때). 없으면 페이지를 지운다. 주소와 암호를 앱이 지으므로 다시 보내도 둘이 되지 않는다.
    func share(_ l: Record.Link, _ doc: [String: Any]?) async throws {
        var d: [String: Any] = ["id": l.id, "pass": l.pass]
        if let doc { d["doc"] = doc } else { d["off"] = true }
        let (bytes, code) = try await send("/v1/share", d)
        var all = Data(); for try await b in bytes { all.append(b); if all.count > 20_000 { break } }
        guard code != 200 else { return }
        switch Ours.read(all).str("error") {
        case "many": throw Trouble("링크를 너무 많이 만들었어요. 안 쓰는 링크를 끄거나 내일 다시 해 주세요.")
        case "long": throw Trouble("글이 너무 길어 링크로 공유할 수 없어요.")
        case "bad": throw Trouble("공유할 글이 없어요.")
        case "none": throw Shares.Lost()
        default: throw Trouble("링크를 만들지 못했어요. 잠시 뒤에 다시 해 주세요.")
        }
    }

    /// 녹음 한 조각의 크기. 서버의 SOUND.piece 와 같다
    static let piece = 1_000_000
    /// 공유 페이지에 들려줄 녹음(m4a)을 조각으로 올린다. 끊겼다가 다시 하면 받은 데서 이어 간다. 셀룰러로 보낼지는 ‘모바일 네트워크’ 설정을 따른다.
    func sound(_ l: Record.Link, _ file: URL, step: @escaping @MainActor (Double) -> Void) async throws {
        let h = try FileHandle(forReadingFrom: file); defer { try? h.close() }
        var sha = SHA256(), size = 0
        while let b = try h.read(upToCount: Ours.piece), !b.isEmpty { sha.update(data: b); size += b.count }
        let mark = Data(Data(sha.finalize()).prefix(16)).base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        var d: [String: Any] = ["id": l.id, "pass": l.pass, "mark": mark, "size": size], tail = Data(), last = -1, same = 0
        while true {
            let r = try await tell("/v1/sound", d, tail)
            if r["done"] != nil { await step(1); return }
            guard let i = r["next"] as? Int, i >= 0, i * Ours.piece < size else { throw Trouble("녹음을 올리지 못했어요.") }
            same = i == last ? same + 1 : 0; last = i; if same > 3 { throw Trouble("녹음을 올리지 못했어요.") }
            await step(Double(i * Ours.piece) / Double(size))
            try h.seek(toOffset: UInt64(i * Ours.piece)); tail = try h.read(upToCount: Ours.piece) ?? Data(); d["i"] = i
        }
    }
    /// 공유 페이지에서 녹음만 지운다
    func mute(_ l: Record.Link) async throws { _ = try await tell("/v1/sound", ["id": l.id, "pass": l.pass, "off": true], Data()) }
    private func tell(_ path: String, _ d: [String: Any], _ tail: Data) async throws -> [String: Any] {
        let (bytes, code) = try await send(path, d, tail: tail)
        var all = Data(); for try await b in bytes { all.append(b); if all.count > 20_000 { break } }
        let r = Ours.read(all); if code == 200 { return r }
        switch r.str("error") {
        case "none": throw Shares.Lost()
        case "many", "long": throw Shares.Big()
        default: throw Trouble("녹음을 올리지 못했어요.")
        }
    }

    // MARK: 보내기
    /// tail 이 있으면 글 뒤에 그대로 붙여 보낸다(앞 네 바이트는 글의 길이)
    private func send(_ path: String, _ d: [String: Any], tail: Data? = nil) async throws -> (URLSession.AsyncBytes, Int) {
        var body = d
        if tail == nil, let r = await Ours.receipt() { body["receipt"] = r }
        for go in 0..<3 {
            try Task.checkCancellation()
            do {
                body["challenge"] = try await challenge()
                let key = try await device(); var data = try JSONSerialization.data(withJSONObject: body)
                if let tail { data = withUnsafeBytes(of: UInt32(data.count).bigEndian) { Data($0) } + data + tail }
                let proof = try await DCAppAttestService.shared.generateAssertion(key, clientDataHash: Data(SHA256.hash(data: data)))
                var r = try request("POST", path); r.httpBody = data
                if tail != nil { r.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type"); r.allowsCellularAccess = UserDefaults.standard.bool(forKey: "cellular") }
                r.setValue(key, forHTTPHeaderField: "x-key"); r.setValue(proof.base64EncodedString(), forHTTPHeaderField: "x-proof")
                let (bytes, resp) = try await URLSession.shared.bytes(for: r), code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                guard code == 401, go < 2 else { return (bytes, code) }
                var all = Data(); for try await b in bytes { all.append(b); if all.count > 2000 { break } }
                ticket = nil; if Ours.read(all).str("error") == "device" { forget(key) }
            } catch let e as DCError where e.code == .invalidKey && go < 2 { forget(UserDefaults.standard.string(forKey: "oursKey") ?? "") }
            catch let e as DCError { throw Trouble(e.code == .serverUnavailable ? "애플 서버에서 이 앱을 확인하지 못했어요. 잠시 뒤에 다시 해 주세요." : "이 기기에서 소리글 앱인지 확인하지 못했어요. 앱을 새 판으로 바꾸고 다시 해 주세요.") }
            catch let e as URLError {
                if tail != nil, e.networkUnavailableReason == .cellular { throw Shares.Wait() }
                throw e.code == .cancelled ? CancellationError() : text(e)
            }
        }
        throw Ours.trouble([:], .sum)
    }
    private func request(_ method: String, _ path: String) throws -> URLRequest {
        guard let host = Ours.host, let url = URL(string: host + path) else { throw Trouble(AI.needKey) }
        var r = URLRequest(url: url, timeoutInterval: 180); r.httpMethod = method; r.cachePolicy = .reloadIgnoringLocalCacheData
        r.setValue("application/json", forHTTPHeaderField: "Content-Type"); return r
    }
    private func challenge() async throws -> String {
        if let t = ticket, t.at > .now - 600 { return t.text }
        let (data, resp) = try await URLSession.shared.data(for: request("GET", "/v1/challenge")), d = Ours.read(data), text = d.str("challenge")
        guard (resp as? HTTPURLResponse)?.statusCode == 200, !text.isEmpty else { throw Ours.trouble([:], .sum) }
        UserDefaults.standard.set(d["ai"] as? Bool ?? true, forKey: "oursAI")
        ticket = (text, .now); return text
    }

    /// 이 기기의 열쇠. 처음 한 번 만들어 애플의 확인을 받아 서버에 알린다. 앱을 지우면 함께 사라진다.
    private func device() async throws -> String {
        if let k = UserDefaults.standard.string(forKey: "oursKey") { return k }
        if let joining { return try await joining.value }
        let c = try await challenge()
        let t = Task { () throws -> String in
            let key = try await DCAppAttestService.shared.generateKey()
            let proof = try await DCAppAttestService.shared.attestKey(key, clientDataHash: Data(SHA256.hash(data: Data(c.utf8))))
            var r = try request("POST", "/v1/device"); r.httpBody = try JSONSerialization.data(withJSONObject: ["challenge": c, "key": key, "proof": proof.base64EncodedString()])
            let (data, resp) = try await URLSession.shared.data(for: r)
            guard (resp as? HTTPURLResponse)?.statusCode == 200 else { throw Ours.trouble(Ours.read(data), .sum) }
            UserDefaults.standard.set(key, forKey: "oursKey"); return key
        }
        joining = t; defer { joining = nil }
        return try await t.value
    }
    private func forget(_ key: String) { if UserDefaults.standard.string(forKey: "oursKey") == key { UserDefaults.standard.removeObject(forKey: "oursKey") } }

    static func receipt() async -> String? {
        for await one in Transaction.currentEntitlements { if case .verified(let t) = one, plans.contains(t.productID), t.revocationDate == nil { return one.jwsRepresentation } }
        return nil
    }

    // MARK: 답 읽기
    private static func read(_ d: Data) -> [String: Any] { (try? JSONSerialization.jsonObject(with: d) as? [String: Any]) ?? [:] }
    private static func note(_ d: [String: Any]) {
        let l = d.dict("left"); guard !l.isEmpty else { return }
        left = Left(plus: d["plan"] == nil ? left.plus : d.str("plan") == "plus", sum: Int(l.num("sum")), ask: Int(l.num("ask")))
    }
    private func text(_ e: URLError) -> Trouble { Trouble(e.code == .networkConnectionLost ? "답을 받다가 연결이 끊겼어요. 다시 하면 남은 시간을 더 쓰지 않아요." : "소리글 서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요.") }
    static func trouble(_ d: [String: Any], _ job: Job) -> Trouble {
        switch d.str("error") {
        case "limit":
            note(d); let l = left, need = Int(d.num("need"))
            if job == .ask { return Trouble(l.plus ? "이번 결제 기간의 질문을 다 썼어요. ‘AI 키와 모델’에 내 구글 키를 넣으면 계속 쓸 수 있어요." : "무료로는 요약만 할 수 있어요. ‘AI 키와 모델’에 내 구글 키를 넣으면 이 기능도 쓸 수 있어요.") }
            let rest = l.plus ? "이번 결제 기간의 요약" : "이번 달 무료 요약"
            return Trouble(l.sum < 60 ? "\(rest) 시간을 다 썼어요. ‘AI 키와 모델’에 내 구글 키를 넣으면 계속 쓸 수 있어요." : "\(rest) 시간이 \(Left.time(l.sum)) 남았는데, 이 기록은 \(Left.time(max(60, need)))이에요.")
        case "off": UserDefaults.standard.set(false, forKey: "oursAI"); return Trouble(AI.needKey)
        case "rest": return Trouble("오늘은 소리글 AI를 쓰는 사람이 많아 잠시 쉬고 있어요. 내일 다시 해 주세요.")
        case "blocked": return Trouble("구글의 안전 기준에 걸려 답을 받지 못했어요.")
        case "long": return Trouble("글이 너무 길어 한 번에 보낼 수 없어요.")
        case "cut": return Trouble("답을 받다가 연결이 끊겼어요. 다시 하면 남은 시간을 더 쓰지 않아요.")
        case "empty": return Trouble("AI가 빈 답을 돌려줬어요. 다시 해 주세요.")
        case "device": return Trouble("이 기기에서 소리글 앱인지 확인하지 못했어요. 앱을 새 판으로 바꾸고 다시 해 주세요.")
        default: return Trouble("지금 소리글의 AI가 붐벼요. 잠시 뒤에 다시 해 주세요.")
        }
    }
}
