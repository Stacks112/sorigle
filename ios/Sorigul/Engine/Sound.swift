import AVFoundation
import MediaPlayer
import SwiftUI

/// 마이크로 녹음한다. 앱이 뒤로 가도 이어지고, 전화가 오면 멈춰 두고 알린다.
@MainActor @Observable final class Recorder: NSObject {
    enum State { case idle, on, paused }
    private(set) var state = State.idle
    private(set) var seconds = 0.0
    private(set) var levels: [CGFloat] = Array(repeating: 0, count: 5)
    var marks: [Double] = []
    var note: String?
    @ObservationIgnored private var rec: AVAudioRecorder?
    @ObservationIgnored private var timer: Timer?
    @ObservationIgnored private var watch: NSObjectProtocol?
    @ObservationIgnored private(set) var url: URL?

    func start() async throws {
        guard await AVAudioApplication.requestRecordPermission() else {
            throw Trouble("마이크를 쓸 수 없어요. 설정 앱에서 소리글의 마이크를 켜 주세요.")
        }
        let s = AVAudioSession.sharedInstance()
        try s.setCategory(.playAndRecord, mode: .default, options: [.allowBluetoothHFP, .defaultToSpeaker])
        try s.setActive(true)
        let u = URL.temporaryDirectory.appending(path: "rec-\(UUID().uuidString).m4a")
        let r = try AVAudioRecorder(url: u, settings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 96000])
        r.isMeteringEnabled = true
        guard r.record() else { throw Trouble("녹음을 시작하지 못했어요. 다른 앱이 마이크를 쓰고 있는지 확인해 주세요.") }
        rec = r; url = u; seconds = 0; marks = []; state = .on
        watch = NotificationCenter.default.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] n in
            let began = (n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue
            MainActor.assumeIsolated { if began, self?.state == .on { self?.pause(); self?.note = "다른 앱이 소리를 써서 녹음을 멈춰 두었어요" } }
        }
        timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.tick() } }
    }

    private func tick() {
        guard let rec, state == .on else { return }
        seconds = rec.currentTime
        rec.updateMeters()
        let v = CGFloat(max(0, min(1, (rec.averagePower(forChannel: 0) + 50) / 45)))
        levels = Array(levels.dropFirst()) + [v]
    }

    func pause() { rec?.pause(); state = .paused; levels = Array(repeating: 0, count: 5) }
    func resume() { note = nil; try? AVAudioSession.sharedInstance().setActive(true); if rec?.record() == true { state = .on } else { note = "녹음을 다시 시작하지 못했어요" } }

    /// 끝내고 녹음 파일의 자리를 돌려준다.
    func stop() -> URL? {
        if let rec { seconds = max(seconds, rec.currentTime) }
        rec?.stop(); rec = nil
        timer?.invalidate(); timer = nil
        if let watch { NotificationCenter.default.removeObserver(watch) }
        state = .idle
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        return url
    }

    func cancel() { if let u = stop() { try? FileManager.default.removeItem(at: u) }; url = nil }
}

/// 기록에 딸린 녹음을 듣는다.
@MainActor @Observable final class Player {
    private(set) var on = false
    private(set) var at = 0.0
    private(set) var length = 0.0
    var rate: Float = 1 { didSet { if on { player?.rate = rate } } }
    @ObservationIgnored private var player: AVPlayer?
    @ObservationIgnored private var watch: Any?
    @ObservationIgnored private var end: NSObjectProtocol?
    @ObservationIgnored private var seeking = 0

    private(set) var ready = false

    func open(_ url: URL?) {
        close()
        guard let url, FileManager.default.fileExists(atPath: url.path) else { return }
        let item = AVPlayerItem(url: url)
        item.audioTimePitchAlgorithm = .timeDomain          // 네 배까지 빨라져도 목소리 높이는 그대로
        let p = AVPlayer(playerItem: item)
        p.actionAtItemEnd = .pause
        player = p; ready = true
        if let q = try? AVAudioPlayer(contentsOf: url) { length = q.duration }
        else { Task { let t = (try? await item.asset.load(.duration).seconds) ?? 0; if player === p, t.isFinite { length = t } } }
        watch = p.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 10), queue: .main) { [weak self] t in
            MainActor.assumeIsolated { if let self, self.on, self.seeking == 0, t.seconds.isFinite { self.at = min(self.length, t.seconds) } }
        }
        end = NotificationCenter.default.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: item, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.on = false; self?.at = self?.length ?? 0 }
        }
    }
    func close() {
        player?.pause()
        if let watch { player?.removeTimeObserver(watch) }
        if let end { NotificationCenter.default.removeObserver(end) }
        player = nil; watch = nil; end = nil; ready = false; on = false; at = 0; length = 0; seeking = 0
    }

    func toggle() { on ? pause() : play() }
    func play() {
        guard let player else { return }
        try? AVAudioSession.sharedInstance().setCategory(.playback)
        try? AVAudioSession.sharedInstance().setActive(true)
        if at >= length - 0.1 { seek(0) }
        on = true; player.rate = rate
    }
    func pause() { player?.pause(); on = false }
    func seek(_ t: Double, play: Bool = false) {
        guard let player else { return }
        at = max(0, min(max(0, length - 0.05), t)); seeking += 1
        player.seek(to: CMTime(seconds: at, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) { _ in Task { @MainActor in self.seeking = max(0, self.seeking - 1) } }
        if play, !on { self.play() }
    }
}
