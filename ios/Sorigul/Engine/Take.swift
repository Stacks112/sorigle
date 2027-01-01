import AVFoundation

/// 녹음 한 번의 자리. 앱이 꺼지거나 전원이 나가도 그때까지의 소리가 남도록, 도중에 끊겨도 읽히는 형식(ADTS)으로 적다가 다 끝나면 m4a 로 옮겨 담는다.
/// 녹음이 저절로 멈췄다가 이어지면 조각이 하나씩 늘어난다. 옆의 note.json 에는 제목, 메모, 북마크가 있다.
struct Take: Sendable {
    static let home = URL.applicationSupportDirectory.appending(path: "takes", directoryHint: .isDirectory)
    let at: URL

    init() throws {
        at = Self.home.appending(path: Record.newID(), directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: at, withIntermediateDirectories: true)
    }
    init(at: URL) { self.at = at }

    /// 끝내지 못한 녹음. 지금 녹음하고 있는 것은 뺀다.
    static func left(but live: Take?) -> [Take] {
        let all = (try? FileManager.default.contentsOfDirectory(at: home, includingPropertiesForKeys: nil)) ?? []
        return all.filter { $0.lastPathComponent != live?.at.lastPathComponent }.sorted { $0.lastPathComponent < $1.lastPathComponent }.map { Take(at: $0) }
    }

    var parts: [URL] {
        let all = (try? FileManager.default.contentsOfDirectory(at: at, includingPropertiesForKeys: nil)) ?? []
        return all.filter { Int($0.deletingPathExtension().lastPathComponent) != nil }.sorted { Int($0.deletingPathExtension().lastPathComponent)! < Int($1.deletingPathExtension().lastPathComponent)! }
    }
    func next(_ kind: String) -> URL { at.appending(path: "\(parts.count).\(kind)") }

    var note: [String: Any] {
        get { (try? Data(contentsOf: at.appending(path: "note.json"))).flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:] }
        nonmutating set { try? JSONSerialization.data(withJSONObject: newValue).write(to: at.appending(path: "note.json"), options: .atomic) }
    }
    /// 소리라고 할 것이 없는가 (0.3초쯤)
    var hollow: Bool { parts.reduce(0) { $0 + Self.size($1) } < 4000 }
    private static func size(_ u: URL) -> Int { (try? FileManager.default.attributesOfItem(atPath: u.path)[.size] as? Int) ?? 0 }
    func drop() { try? FileManager.default.removeItem(at: at) }

    /// 온전한 조각이 어디까지인지와 그 길이. ADTS 는 조각마다 제 크기가 앞에 적혀 있다.
    static func whole(_ d: Data) -> (bytes: Int, seconds: Double) {
        let rates = [96000.0, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350]
        return d.withUnsafeBytes { (b: UnsafeRawBufferPointer) in
            var i = 0, s = 0.0
            while i + 7 <= b.count, b[i] == 0xFF, b[i + 1] & 0xF6 == 0xF0 {
                let size = Int(b[i + 3] & 3) << 11 | Int(b[i + 4]) << 3 | Int(b[i + 5]) >> 5, rate = Int(b[i + 2] >> 2) & 15
                guard size > 7, i + size <= b.count, rate < rates.count else { break }
                i += size; s += 1024 * Double(b[i - size + 6] & 3 + 1) / rates[rate]
            }
            return (i, s)
        }
    }

    /// 조각을 이어 녹음 파일 하나로 만든다. 못 옮겨 담으면 이어 붙인 것을 그대로 준다. plain 이면 옮겨 담지 않는다.
    func seal(plain: Bool = false) async throws -> URL {
        let parts = parts, fm = FileManager.default
        guard let first = parts.first else { throw Trouble("녹음된 소리가 없어요.") }
        let line = at.appending(path: "line.aac"), out = at.appending(path: "whole.m4a")
        try? fm.removeItem(at: line); try? fm.removeItem(at: out)
        // 이름은 aac 인데 ADTS 로 읽히지 않으면(그런 기기가 있을지 몰라) 건드리지 않고 있는 그대로 다룬다
        if parts.allSatisfy({ $0.pathExtension == "aac" && (Self.size($0) < 1000 || Self.whole((try? Data(contentsOf: $0, options: .mappedIfSafe)) ?? Data()).bytes > 0) }) {
            var seconds = 0.0
            fm.createFile(atPath: line.path, contents: nil)
            let pen = try FileHandle(forWritingTo: line); defer { try? pen.close() }
            for p in parts {
                let d = try Data(contentsOf: p, options: .mappedIfSafe), w = Self.whole(d)
                seconds += w.seconds
                for i in stride(from: 0, to: w.bytes, by: 1 << 22) { try pen.write(contentsOf: d[i..<min(w.bytes, i + 1 << 22)]) }
            }
            guard seconds > 0 else { throw Trouble("녹음된 소리가 없어요.") }
            if plain { return line }
            guard let job = AVAssetExportSession(asset: AVURLAsset(url: line, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true]), presetName: AVAssetExportPresetPassthrough) else { return line }
            do { try await job.export(to: out, as: .m4a) } catch { return line }
            guard let f = try? AVAudioFile(forReading: out), abs(Double(f.length) / f.fileFormat.sampleRate - seconds) < 1 else { return line }
            return out
        }
        if parts.count == 1 || plain {
            // 속이 이름과 다르면 읽히지 않으니 속에 맞는 이름으로 바꾼다
            let head = (try? Data(contentsOf: first, options: .mappedIfSafe).prefix(8)).map { String(decoding: $0, as: UTF8.self) } ?? ""
            guard first.pathExtension == "aac", let kind = head.hasSuffix("ftyp") ? "m4a" : head.hasPrefix("caff") ? "caf" : nil else { return first }
            let to = first.deletingPathExtension().appendingPathExtension(kind)
            try fm.moveItem(at: first, to: to); return to
        }
        // 처음부터 m4a 로 적어야 했던 기기에서 녹음이 저절로 멈췄다가 이어진 때
        let film = AVMutableComposition()
        guard let track = film.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) else { return first }
        for p in parts {
            let a = AVURLAsset(url: p, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
            guard let t = try? await a.loadTracks(withMediaType: .audio).first, let long = try? await a.load(.duration) else { continue }
            try track.insertTimeRange(CMTimeRange(start: .zero, duration: long), of: t, at: film.duration)
        }
        guard let job = AVAssetExportSession(asset: film, presetName: AVAssetExportPresetAppleM4A) else { return first }
        try await job.export(to: out, as: .m4a)
        return out
    }
}
