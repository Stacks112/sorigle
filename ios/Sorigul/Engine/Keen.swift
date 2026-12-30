import CoreML
import NanoKit
import UIKit

/// 이용자가 켰을 때만 한 번 내려받아 이 기기 안에서 쓰는 모델. 소리와 글은 밖으로 나가지 않는다.
@MainActor @Observable final class Keen {
    /// ‘더 정확한 받아쓰기’
    static let shared = Keen("nano", NanoShelf.parts, spare: 2_500_000_000) { home in
        try NanoShelf.lay(home); try NanoShelf.join(home)
        _ = try NanoRuntime(root: home, mode: .batch, language: "ko").transcribe([[Float]](repeating: (0..<80_000).map { sin(Float($0) * 0.05) * 0.01 }, count: 2))
    }
    /// ‘더 정확한 참석자 구분’
    static let crowd = Keen("crowd", Crowd.parts, spare: 1_000_000_000) { home in _ = try await Crowd(home).hear((0..<32_000).map { sin(Float($0) * 0.05) * 0.01 }) }
    enum State: Equatable { case none, getting, fitting, ready, halted(String) }
    private(set) var state: State = .none
    private(set) var got = 0
    @ObservationIgnored private var job: Task<Void, Never>?
    nonisolated let home: URL
    /// 받을 파일, 그 크기, 받는 것 말고도 비어 있어야 하는 자리(기기에 맞게 바꾼 사본이 따로 생긴다)
    @ObservationIgnored private let parts: [NanoShelf.Part]
    @ObservationIgnored private let bytes: Int
    @ObservationIgnored private let spare: Int
    /// 받은 뒤 이 기기에 맞게 준비한다. 처음 한 번은 몇 분이 걸리므로 미리 해 둔다.
    @ObservationIgnored private let fit: @Sendable (URL) async throws -> Void
    /// 다 받고 준비까지 끝났다는 표시. 안에는 그때 앱이 깔린 자리를 적는다: 앱을 새로 깔면 자리가 바뀌고 준비도 다시 해야 한다.
    private var seal: URL { home.appending(path: "ready") }
    private var free: Int {
        var u = URL.applicationSupportDirectory; u.removeAllCachedResourceValues()
        return Int((try? u.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]))?.volumeAvailableCapacityForImportantUsage ?? 0)
    }
    /// 다시 준비해야 하는데 그럴 자리가 없다. 그대로 돌리면 몇 분을 헛돌다 실패하므로 처음부터 쓰지 않는다.
    var cramped: Bool { state == .ready && (try? String(contentsOf: seal, encoding: .utf8)) != Bundle.main.bundlePath && free < spare }
    /// 지금 이 모델로 해도 되는가
    var fits: Bool { state == .ready && !cramped }
    /// 이 자리에 깔린 앱에서 돌았다고 적는다.
    func settle() { if state == .ready { try? Data(Bundle.main.bundlePath.utf8).write(to: seal) } }
    /// 처음 받을 때 비어 있어야 하는 자리
    var room: String { ByteCountFormatter.string(fromByteCount: Int64(bytes + spare), countStyle: .file) }
    /// 다시 준비할 때 비어 있어야 하는 자리
    var again: String { ByteCountFormatter.string(fromByteCount: Int64(spare), countStyle: .file) }
    var size: String { ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file) }

    /// 이 모델이 돌 만한 기기인가: 뉴럴 엔진이 있고 메모리가 4GB 이상
    nonisolated static let able: Bool = {
        #if targetEnvironment(simulator)
        return true
        #else
        return ProcessInfo.processInfo.physicalMemory > 3_500_000_000 && MLModel.availableComputeDevices.contains { if case .neuralEngine = $0 { true } else { false } }
        #endif
    }()

    private init(_ name: String, _ parts: [NanoShelf.Part], spare: Int, fit: @escaping @Sendable (URL) async throws -> Void) {
        home = URL.applicationSupportDirectory.appending(path: name); self.parts = parts; self.spare = spare; self.fit = fit
        bytes = parts.reduce(0) { $0 + $1.size }
        got = NanoFetch.got(home, parts)
        if FileManager.default.fileExists(atPath: seal.path) { state = .ready } else if got > 0 { state = .halted("") }
    }
    func hears(_ lang: String) -> Bool { NanoShelf.langs.contains(lang) && fits }
    var part: Double { Double(got) / Double(bytes) }

    /// 내려받고 이 기기에 맞게 준비한다. 받다 만 것이 있으면 이어 받는다.
    func get() {
        guard job == nil, state != .ready else { return }
        state = .getting
        job = Task {
            let app = UIApplication.shared; app.isIdleTimerDisabled = true
            var hold = UIBackgroundTaskIdentifier.invalid
            hold = app.beginBackgroundTask { app.endBackgroundTask(hold); hold = .invalid }
            let id = "model-" + home.lastPathComponent
            Shift.shared.begin(id, self === Keen.shared ? "더 정확한 받아쓰기" : "더 정확한 참석자 구분") { (self.part * 0.8, self.state == .fitting ? "이 기기에 맞게 준비하는 중" : "모델을 받는 중") }
            defer { Shift.shared.end(id); app.isIdleTimerDisabled = false; if hold != .invalid { app.endBackgroundTask(hold) }; job = nil }
            do {
                try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
                var home = home, keep = URLResourceValues(); keep.isExcludedFromBackup = true; try home.setResourceValues(keep)
                let room = Int64(free), need = Int64(bytes - got + spare)
                guard room >= need else { throw Trouble("빈 공간이 \(ByteCountFormatter.string(fromByteCount: need, countStyle: .file)) 넘게 있어야 해요. 지금은 \(ByteCountFormatter.string(fromByteCount: room, countStyle: .file))예요.") }
                try await NanoFetch(root: home, parts: parts).run { @MainActor in self.got = $0 }
                state = .fitting
                let fit = fit, at = home; try await KeenEar.away { try await fit(at) }
                state = .ready; settle()
            } catch is CancellationError { state = got > 0 ? .halted("") : .none
            } catch { state = .halted(Self.why(error)) }
        }
    }
    func stop() { job?.cancel() }
    /// 받은 것을 모두 지운다.
    func drop() async {
        job?.cancel(); await job?.value
        try? FileManager.default.removeItem(at: home)
        got = 0; state = .none
    }

    private nonisolated static func why(_ e: Error) -> String {
        switch e as? NanoHalt {
        case .wifi: "와이파이에 연결하면 이어 받을 수 있어요."
        case .offline: "인터넷 연결이 끊겼어요. 받은 데부터 이어 받을 수 있어요."
        case .server: "지금은 내려받을 수 없어요. 잠시 뒤에 다시 해 주세요."
        case .broken: "받은 파일이 올바르지 않아 쓰지 않았어요. 다시 받아 주세요."
        case nil: (e as? Trouble)?.text ?? ((e as NSError).domain == NSCocoaErrorDomain && (e as NSError).code == NSFileWriteOutOfSpaceError ? "빈 공간이 모자라요." : "이 기기에서 준비하지 못했어요. 빈 공간을 늘리고 다시 해 주세요.")
        }
    }
}
