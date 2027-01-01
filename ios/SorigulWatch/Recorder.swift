import AVFoundation
import WatchConnectivity
import WatchKit

/// 워치의 녹음과 아이폰으로 보내기. 소리는 도중에 끊겨도 읽히는 형식(ADTS)으로 적고, 아이폰이 다 받았다고 할 때까지 지우지 않는다.
/// 파일 이름은 녹음을 시작한 때(1970년부터의 초)다.
@MainActor @Observable final class Recorder: NSObject {
    enum State { case idle, on, paused }
    private(set) var state = State.idle
    private(set) var left = 0            // 아직 아이폰으로 못 보낸 녹음
    var trouble: String?
    @ObservationIgnored private var rec: AVAudioRecorder?
    @ObservationIgnored private var kept = 0.0
    /// 전화 같은 것으로 끊겨 먼저 닫은 조각들의 길이
    @ObservationIgnored private var before = 0.0
    @ObservationIgnored private var asking = false
    /// 전화 같은 다른 소리 때문에 멈췄는가. 그럴 때만 저절로 이어 간다.
    @ObservationIgnored private var taken = false

    nonisolated static let home = URL.applicationSupportDirectory.appending(path: "takes", directoryHint: .isDirectory)

    override init() {
        super.init()
        try? FileManager.default.createDirectory(at: Self.home, withIntermediateDirectories: true)
        NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] n in
            let kind = (n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init)
            let go = AVAudioSession.InterruptionOptions(rawValue: n.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0).contains(.shouldResume)
            MainActor.assumeIsolated {
                guard let self else { return }
                if kind == .began, self.state != .idle { if self.state == .on { self.pause(); self.taken = true }; self.part() } else if kind == .ended, go, self.taken { self.resume() }
            }
        }
        WCSession.default.delegate = self
        WCSession.default.activate()
        count()
    }

    var seconds: Double { state == .on ? max(kept, before + (rec?.currentTime ?? 0)) : kept }

    func start() {
        guard state == .idle, !asking else { return }
        asking = true
        Task {
            defer { asking = false }
            guard await AVAudioApplication.requestRecordPermission() else { trouble = "마이크를 쓸 수 없어요. 아이폰의 워치 앱에서 소리글의 마이크를 켜 주세요."; return }
            do {
                let s = AVAudioSession.sharedInstance()
                try s.setCategory(.record); try? s.setPrefersNoInterruptionsFromSystemAlerts(true); try s.setActive(true)
                guard let r = roll() else { throw CocoaError(.fileWriteUnknown) }
                rec = r; kept = 0; before = 0; state = .on; WKInterfaceDevice.current().play(.start)
            } catch { trouble = "녹음을 시작하지 못했어요. 잠시 뒤에 다시 해 주세요."; try? AVAudioSession.sharedInstance().setActive(false) }
        }
    }
    /// 끊겨도 읽히는 형식으로 못 적는 워치면 m4a 로 적는다
    private func roll() -> AVAudioRecorder? {
        var at = Int(Date().timeIntervalSince1970)
        while ["aac", "m4a"].contains(where: { FileManager.default.fileExists(atPath: Self.home.appending(path: "\(at).\($0)").path) }) { at += 1 }
        let name = String(at)
        for kind in ["aac", "m4a"] {
            let u = Self.home.appending(path: name + "." + kind)
            if let r = try? AVAudioRecorder(url: u, settings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 24000, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 48000]) { r.delegate = self; if r.record() { return r } }
            try? FileManager.default.removeItem(at: u)
        }
        return nil
    }
    func pause() { guard state == .on, let rec else { return }; kept = max(kept, before + rec.currentTime); rec.pause(); state = .paused; WKInterfaceDevice.current().play(.click) }
    /// 적던 파일을 닫아 먼저 보낸다. 끊긴 녹음기를 다시 켜면 앞의 소리를 덮을 수 있어, 이어서는 새 파일에 적는다. 아이폰에는 보드가 둘 생긴다.
    private func part() { guard let r = rec else { return }; rec = nil; before = kept; r.stop(); send() }
    func resume() {
        guard state == .paused else { return }
        taken = false
        try? AVAudioSession.sharedInstance().setActive(true)
        if rec?.record() != true { part(); rec = roll() }
        if rec != nil { state = .on; WKInterfaceDevice.current().play(.click) } else { trouble = "이어서 녹음하지 못했어요. 끝내기를 누르면 여기까지의 소리를 보내요." }
    }
    func stop() {
        guard state != .idle else { return }
        let long = seconds, r = rec, tail = long - before
        r?.stop(); done()
        // 길이를 잘못 알 수도 있으니 파일까지 작을 때만 버린다
        if let r, tail < 1, (try? r.url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0 < 8000 { try? FileManager.default.removeItem(at: r.url) }
        if long < 1 { trouble = "너무 짧아서 저장하지 않았어요." }
        send()
    }
    private func done() { rec = nil; kept = 0; before = 0; state = .idle; taken = false; try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation); WKInterfaceDevice.current().play(.stop) }

    private var files: [URL] {
        let all = (try? FileManager.default.contentsOfDirectory(at: Self.home, includingPropertiesForKeys: nil)) ?? []
        return all.filter { $0.lastPathComponent != rec?.url.lastPathComponent }.sorted { $0.lastPathComponent < $1.lastPathComponent }
    }
    private func count() { left = files.count }

    /// 아직 보내지 않은 녹음을 모두 보낸다. 아이폰이 멀리 있으면 워치가 갖고 있다가 가까워질 때 보낸다.
    private func send() {
        count()
        let s = WCSession.default
        guard s.activationState == .activated else { s.activate(); return }
        let going = Set(s.outstandingFileTransfers.map(\.file.fileURL.lastPathComponent))
        // 보냈는데 받았다는 답이 한 시간 넘게 없으면 다시 보낸다
        let sent = UserDefaults.standard.dictionary(forKey: "sent") as? [String: Double] ?? [:], old = Date().timeIntervalSince1970 - 3600
        for u in files where !going.contains(u.lastPathComponent) && sent[u.lastPathComponent] ?? 0 < old { s.transferFile(u, metadata: nil) }
    }

    /// 아이폰이 받았다고 답한 녹음을 지운다
    private func got(_ name: String) {
        for u in files where u.deletingPathExtension().lastPathComponent == name { try? FileManager.default.removeItem(at: u); mark(u.lastPathComponent, nil) }
        count()
    }
    private func mark(_ file: String, _ when: Double?) {
        var sent = UserDefaults.standard.dictionary(forKey: "sent") as? [String: Double] ?? [:]
        sent[file] = when; UserDefaults.standard.set(sent, forKey: "sent")
    }
}

extension Recorder: AVAudioRecorderDelegate {
    /// 저절로 끝난 녹음(자리가 모자라거나 다른 소리에 밀렸을 때)도 그때까지의 소리를 보낸다
    nonisolated func audioRecorderDidFinishRecording(_ r: AVAudioRecorder, successfully ok: Bool) { let u = r.url; Task { @MainActor in if rec?.url == u { done(); send() } } }
    nonisolated func audioRecorderEncodeErrorDidOccur(_ r: AVAudioRecorder, error: Error?) { let u = r.url; Task { @MainActor in if rec?.url == u { trouble = "녹음이 도중에 끊겼어요. 그때까지의 소리는 아이폰으로 보내요."; stop() } } }
}

extension Recorder: WCSessionDelegate {
    nonisolated func session(_ s: WCSession, activationDidCompleteWith st: WCSessionActivationState, error: Error?) { Task { @MainActor in if st == .activated { send() } } }
    nonisolated func sessionReachabilityDidChange(_ s: WCSession) { Task { @MainActor in send() } }
    nonisolated func session(_ s: WCSession, didFinish t: WCSessionFileTransfer, error: Error?) {
        let file = t.file.fileURL.lastPathComponent, ok = error == nil
        Task { @MainActor in if ok { mark(file, Date().timeIntervalSince1970) }; count() }
    }
    nonisolated func session(_ s: WCSession, didReceiveUserInfo info: [String: Any] = [:]) { if let n = info["got"] as? String { Task { @MainActor in got(n) } } }
}
