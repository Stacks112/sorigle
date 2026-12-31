import AVFoundation
import MediaPlayer
import SwiftUI

/// 마이크로 녹음한다. 앱이 뒤로 가도 이어지고, 전화를 받으면 멈춰 두었다가 끊으면 이어 간다. 소리는 적는 대로 `Take` 에 남는다.
@MainActor @Observable final class Recorder: NSObject {
    enum State { case idle, on, paused }
    private(set) var state = State.idle
    private(set) var seconds = 0.0
    private(set) var levels: [CGFloat] = Array(repeating: 0, count: 5)
    var marks: [Double] = []
    var note: String?
    /// 지금 녹음하고 있는 자리. 끝내지 못한 녹음을 찾을 때 뺀다.
    private(set) static var live: Take?
    @ObservationIgnored private(set) var take: Take?
    @ObservationIgnored private var rec: AVAudioRecorder?
    @ObservationIgnored private var before = 0.0       // 앞 조각들의 길이
    @ObservationIgnored private var timer: Timer?
    @ObservationIgnored private var watch: [NSObjectProtocol] = []
    /// 이용자가 아니라 전화나 다른 앱 때문에 멈췄는가. 그럴 때만 저절로 이어 간다.
    @ObservationIgnored private var taken = false
    /// 저절로 멈춘 녹음을 마지막으로 이어 붙인 때
    @ObservationIgnored private var rolled = Date.distantPast
    /// 녹음기가 저절로 멈춘 것을 처음 본 때
    @ObservationIgnored private var lost: Date?
    /// 저절로 멈추거나 이어진 것을 알린다. 화면을 보고 있지 않을 수 있다.
    @ObservationIgnored var tell: ((String, String) -> Void)?

    func start() async throws {
        guard await AVAudioApplication.requestRecordPermission() else {
            throw Trouble("마이크를 쓸 수 없어요. 설정 앱에서 소리글의 마이크를 켜 주세요.")
        }
        Player.live?.pause()                                // 듣던 소리가 녹음에 섞이지 않게
        try open()
        let t = try Take()
        take = t; Recorder.live = t
        guard roll() else { drop(); throw Trouble("녹음을 시작하지 못했어요. 다른 앱이 마이크를 쓰고 있는지 확인해 주세요.") }
        seconds = 0; before = 0; marks = []; taken = false; state = .on
        let c = NotificationCenter.default
        watch = [c.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] n in
            let i = n.userInfo, began = (i?[AVAudioSessionInterruptionTypeKey] as? UInt) == AVAudioSession.InterruptionType.began.rawValue
            let lid = (i?[AVAudioSessionInterruptionReasonKey] as? UInt) == AVAudioSession.InterruptionReason.builtInMicMuted.rawValue
            let go = AVAudioSession.InterruptionOptions(rawValue: i?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0).contains(.shouldResume)
            MainActor.assumeIsolated { if began { self?.hold(lid ? "덮개를 닫아 마이크가 꺼졌어요" : "다른 앱이 소리를 써서 녹음을 멈춰 두었어요") } else if go { self?.again() } }
        }]
        if #available(iOS 27.0, *) {
            watch.append(c.addObserver(forName: AVAudioSession.resumptionRecommendationNotification, object: nil, queue: .main) { [weak self] n in
                let go = (n.userInfo?[AVAudioSession.resumptionContextKey] as? AVAudioSession.ResumptionContext)?.recommendation == .shouldResume
                MainActor.assumeIsolated { if go { self?.again() } }
            })
        }
        timer = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.tick() } }
    }

    /// 마이크를 연다
    private func open() throws {
        let s = AVAudioSession.sharedInstance()
        // 이어폰이 되면 좋은 소리로 받고, 안 되면 통화 소리로 받는다
        do { try s.setCategory(.playAndRecord, mode: .default, options: [.allowBluetoothHFP, .bluetoothHighQualityRecording, .defaultToSpeaker]) }
        catch { try s.setCategory(.playAndRecord, mode: .default, options: [.allowBluetoothHFP, .defaultToSpeaker]) }
        try? s.setPrefersNoInterruptionsFromSystemAlerts(true)      // 전화벨에는 멈추지 않고, 받았을 때만 멈춘다
        try s.setActive(true)
    }

    /// 새 조각에 적기 시작한다. 끊겨도 읽히는 형식으로 못 적는 기기면 m4a 로 적는다.
    private func roll() -> Bool {
        guard let take else { return false }
        for kind in ["aac", "m4a"] {
            let u = take.next(kind)
            if let r = try? AVAudioRecorder(url: u, settings: [AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 1, AVEncoderBitRateKey: 96000]) {
                r.isMeteringEnabled = true
                if r.record() { rec = r; return true }
            }
            try? FileManager.default.removeItem(at: u)
        }
        return false
    }

    private func tick() {
        guard let rec, state == .on else { return }
        guard rec.isRecording else {
            // 전화나 다른 앱이 가져간 것이면 곧 알림이 온다(hold). 그때는 도로 빼앗지 않는다
            if lost == nil { lost = Date() }
            guard Date().timeIntervalSince(lost!) > 0.4 else { return }
            part()
            let room = (try? URL.applicationSupportDirectory.resourceValues(forKeys: [.volumeAvailableCapacityKey]).volumeAvailableCapacity) ?? .max
            // 이어폰을 빼거나 끼워 마이크가 바뀐 것이면 새 조각에 바로 이어 적는다. 곧바로 또 멈추면 되풀이하지 않는다
            if room >= 50_000_000, Date().timeIntervalSince(rolled) > 5 {
                rolled = Date()
                if (try? open()) != nil, roll() { return }
            }
            // 저장 공간이 찼거나 마이크를 잃어 저절로 멈췄다. 적은 데까지는 남아 있다
            state = .paused; levels = Array(repeating: 0, count: 5); taken = true
            note = room < 50_000_000 ? "저장 공간이 가득 차서 멈췄어요. 여기까지는 남아 있어요" : "녹음이 멈췄어요. 여기까지는 남아 있어요"
            tell?("녹음이 멈췄어요", "여기까지는 남아 있어요. 눌러서 확인해 주세요")
            return
        }
        seconds = max(seconds, before + rec.currentTime)
        rec.updateMeters()
        let v = CGFloat(max(0, min(1, (rec.averagePower(forChannel: 0) + 50) / 45)))
        levels = Array(levels.dropFirst()) + [v]
    }

    /// 적던 조각을 닫는다. 이어서 녹음하면 다음 조각에 적는다.
    private func part() { rec?.stop(); rec = nil; before = seconds; lost = nil }

    func pause() { rec?.pause(); state = .paused; levels = Array(repeating: 0, count: 5) }
    func resume() {
        note = nil; try? open()
        if rec?.record() == true { state = .on; taken = false; return }
        part()
        if roll() { state = .on; taken = false } else { note = "녹음을 다시 시작하지 못했어요" }
    }

    /// 전화나 다른 앱이 소리를 가져갔다
    private func hold(_ why: String) {
        // 이용자가 멈춰 둔 사이였으면 조각만 닫아 두고, 이어 갈 때는 이용자를 기다린다
        if state == .paused, !taken { if rec != nil { part() }; return }
        guard state == .on || taken, note != why else { return }
        // 멈춘 조각은 닫고 새 조각에 이어 적는다. 끊긴 녹음기를 다시 켜면 앞의 소리를 덮을 수 있다
        if state == .on { part(); state = .paused; levels = Array(repeating: 0, count: 5) }
        taken = true; note = why
        tell?("녹음이 멈췄어요", why + ". 여기까지는 남아 있어요")
    }
    /// 소리를 돌려받았다. 이용자가 멈춘 것이면 그대로 둔다.
    private func again() {
        guard taken, state == .paused else { return }
        resume()
        guard state == .on else { tell?("녹음이 멈춰 있어요", "눌러서 ‘재개’를 누르면 이어서 녹음해요"); return }
        let said = "멈췄던 녹음을 이어 가고 있어요"
        note = said; tell?("다시 녹음하고 있어요", said)
        Task { [weak self] in try? await Task.sleep(for: .seconds(6)); if self?.note == said { self?.note = nil } }
    }

    func stop() {
        if let rec { seconds = max(seconds, before + rec.currentTime) }
        rec?.stop(); rec = nil
        timer?.invalidate(); timer = nil
        watch.forEach(NotificationCenter.default.removeObserver); watch = []
        state = .idle; taken = false
        try? AVAudioSession.sharedInstance().setPrefersNoInterruptionsFromSystemAlerts(false)
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    /// 녹음 자리를 치운다. 기록으로 옮긴 뒤나 취소한 때에만 부른다.
    func drop() { take?.drop(); take = nil; Recorder.live = nil }
    func cancel() { stop(); drop() }
}

/// 기록에 딸린 녹음을 듣는다.
@MainActor @Observable final class Player {
    private(set) var on = false
    private(set) var at = 0.0
    private(set) var length = 0.0
    var rate: Float = 1 { didSet { if on { player?.rate = rate; show() } } }
    /// 지금 열려 있는 것. 녹음을 시작하면 멈춘다.
    private(set) static weak var live: Player?
    @ObservationIgnored private var title = ""
    @ObservationIgnored private var still: NSKeyValueObservation?
    @ObservationIgnored private var keys: [(MPRemoteCommand, Any)] = []
    @ObservationIgnored private var player: AVPlayer?
    @ObservationIgnored private var watch: Any?
    @ObservationIgnored private var end: NSObjectProtocol?
    @ObservationIgnored private var seeking = 0

    private(set) var ready = false

    func open(_ url: URL?, _ title: String) {
        close(); self.title = title
        guard let url, FileManager.default.fileExists(atPath: url.path) else { return }
        let item = AVPlayerItem(url: url)
        item.audioTimePitchAlgorithm = .timeDomain          // 네 배까지 빨라져도 목소리 높이는 그대로
        let p = AVPlayer(playerItem: item)
        p.actionAtItemEnd = .pause
        player = p; ready = true; Player.live = self
        // 전화가 오거나 이어폰을 빼면 iOS 가 멈춘다. 그때 단추도 멈춘 모양으로 바꾼다
        still = p.observe(\.timeControlStatus) { [weak self] p, _ in
            Task { @MainActor in if let self, self.player === p, self.on, p.timeControlStatus == .paused { self.on = false; self.show() } }
        }
        if let q = try? AVAudioPlayer(contentsOf: url) { length = q.duration }
        else { Task { let t = (try? await item.asset.load(.duration).seconds) ?? 0; if player === p, t.isFinite { length = t } } }
        watch = p.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 10), queue: .main) { [weak self] t in
            MainActor.assumeIsolated { if let self, self.on, self.seeking == 0, t.seconds.isFinite { self.at = min(self.length, t.seconds) } }
        }
        end = NotificationCenter.default.addObserver(forName: AVPlayerItem.didPlayToEndTimeNotification, object: item, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.on = false; self?.at = self?.length ?? 0; self?.show() }
        }
    }
    func close() {
        player?.pause()
        if let watch { player?.removeTimeObserver(watch) }
        if let end { NotificationCenter.default.removeObserver(end) }
        for (k, t) in keys { k.removeTarget(t) }
        if !keys.isEmpty { MPNowPlayingInfoCenter.default().nowPlayingInfo = nil }
        player = nil; watch = nil; end = nil; still = nil; keys = []; ready = false; on = false; at = 0; length = 0; seeking = 0
    }

    func toggle() { on ? pause() : play() }
    func play() {
        guard let player, Recorder.live == nil else { return }
        try? AVAudioSession.sharedInstance().setCategory(.playback)
        try? AVAudioSession.sharedInstance().setActive(true)
        if at >= length - 0.1 { seek(0) }
        on = true; player.rate = rate; reach(); show()
    }
    func pause() { player?.pause(); on = false; show() }
    func seek(_ t: Double, play: Bool = false) {
        guard let player else { return }
        at = max(0, min(max(0, length - 0.05), t)); seeking += 1
        player.seek(to: CMTime(seconds: at, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero) { _ in Task { @MainActor in self.seeking = max(0, self.seeking - 1) } }
        if play, !on { self.play() } else { show() }
    }

    // MARK: 잠금 화면
    /// 잠금 화면과 제어 센터에 무엇을 듣는지 보인다. 한 번이라도 재생한 뒤에만.
    private func show() {
        guard !keys.isEmpty else { return }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = [MPMediaItemPropertyTitle: title, MPMediaItemPropertyPlaybackDuration: length, MPNowPlayingInfoPropertyElapsedPlaybackTime: at,
                                                           MPNowPlayingInfoPropertyPlaybackRate: on ? Double(rate) : 0, MPNowPlayingInfoPropertyDefaultPlaybackRate: Double(rate)]
    }
    /// 거기서 누른 단추를 받는다
    private func reach() {
        guard keys.isEmpty else { return }
        let c = MPRemoteCommandCenter.shared()
        c.skipBackwardCommand.preferredIntervals = [5]; c.skipForwardCommand.preferredIntervals = [5]
        func add(_ k: MPRemoteCommand, _ go: @escaping @MainActor (Player, Double) -> Void) {
            keys.append((k, k.addTarget { @Sendable [weak self] e in
                let t = (e as? MPChangePlaybackPositionCommandEvent)?.positionTime ?? 0
                Task { @MainActor in if let self { go(self, t) } }
                return .success
            }))
        }
        add(c.playCommand) { p, _ in p.play() }
        add(c.pauseCommand) { p, _ in p.pause() }
        add(c.togglePlayPauseCommand) { p, _ in p.toggle() }
        add(c.skipBackwardCommand) { p, _ in p.seek(p.at - 5) }
        add(c.skipForwardCommand) { p, _ in p.seek(p.at + 5) }
        add(c.changePlaybackPositionCommand) { p, t in p.seek(t) }
    }
}
