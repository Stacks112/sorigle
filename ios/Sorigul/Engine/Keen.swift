import CoreML
import NanoKit
import UIKit

/// ‘더 정확한 받아쓰기’. 이용자가 켰을 때만 모델을 한 번 내려받아 이 기기 안에서 받아쓴다. 소리와 글은 밖으로 나가지 않는다.
@MainActor @Observable final class Keen {
    static let shared = Keen()
    enum State: Equatable { case none, getting, fitting, ready, halted(String) }
    private(set) var state: State = .none
    private(set) var got = 0
    @ObservationIgnored private var job: Task<Void, Never>?
    nonisolated static let home = URL.applicationSupportDirectory.appending(path: "nano")
    /// 다 받고 이 기기에 맞게 준비까지 끝났다는 표시
    private nonisolated static var seal: URL { home.appending(path: "ready") }
    /// 받는 것 말고도 비어 있어야 하는 자리: 기기에 맞게 바꾼 사본이 따로 생긴다
    private nonisolated static let spare = 2_500_000_000
    nonisolated static var bytes: Int { NanoShelf.bytes }
    /// 처음 받을 때 비어 있어야 하는 자리
    nonisolated static var room: String { ByteCountFormatter.string(fromByteCount: Int64(bytes + spare), countStyle: .file) }
    nonisolated static var size: String { ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file) }

    /// 이 모델이 돌 만한 기기인가: 뉴럴 엔진이 있고 메모리가 4GB 이상
    nonisolated static let able: Bool = {
        #if targetEnvironment(simulator)
        return true
        #else
        return ProcessInfo.processInfo.physicalMemory > 3_500_000_000 && MLModel.availableComputeDevices.contains { if case .neuralEngine = $0 { true } else { false } }
        #endif
    }()

    private init() {
        got = NanoFetch.got(Self.home)
        if FileManager.default.fileExists(atPath: Self.seal.path) { state = .ready } else if got > 0 { state = .halted("") }
    }
    func hears(_ lang: String) -> Bool { state == .ready && NanoShelf.langs.contains(lang) }
    var part: Double { Double(got) / Double(Self.bytes) }

    /// 내려받고 이 기기에 맞게 준비한다. 받다 만 것이 있으면 이어 받는다.
    func get() {
        guard job == nil, state != .ready else { return }
        state = .getting
        job = Task {
            let app = UIApplication.shared; app.isIdleTimerDisabled = true
            var hold = UIBackgroundTaskIdentifier.invalid
            hold = app.beginBackgroundTask { app.endBackgroundTask(hold); hold = .invalid }
            defer { app.isIdleTimerDisabled = false; if hold != .invalid { app.endBackgroundTask(hold) }; job = nil }
            do {
                try FileManager.default.createDirectory(at: Self.home, withIntermediateDirectories: true)
                var home = Self.home, keep = URLResourceValues(); keep.isExcludedFromBackup = true; try home.setResourceValues(keep)
                home.removeAllCachedResourceValues()
                let room = try home.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]).volumeAvailableCapacityForImportantUsage ?? 0
                let need = Int64(Self.bytes - got + Self.spare)
                guard room >= need else { throw Trouble("빈 공간이 \(ByteCountFormatter.string(fromByteCount: need, countStyle: .file)) 넘게 있어야 해요. 지금은 \(ByteCountFormatter.string(fromByteCount: room, countStyle: .file))예요.") }
                try await NanoFetch(root: home).run { @MainActor in self.got = $0 }
                state = .fitting
                try await Self.fit()
                try Data().write(to: Self.seal)
                state = .ready
            } catch is CancellationError { state = got > 0 ? .halted("") : .none
            } catch { state = .halted(Self.why(error)) }
        }
    }
    func stop() { job?.cancel() }
    /// 받은 것을 모두 지운다.
    func drop() async {
        job?.cancel(); await job?.value
        try? FileManager.default.removeItem(at: Self.home)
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

    /// 처음 한 번은 모델을 이 기기에 맞게 바꾸느라 몇 분이 걸린다. 받은 바로 뒤에 미리 해 둔다.
    private nonisolated static func fit() async throws {
        try await KeenEar.away { _ = try NanoRuntime(root: home, mode: .batch, language: "ko").transcribe([[Float]](repeating: (0..<80_000).map { sin(Float($0) * 0.05) * 0.01 }, count: 2)) }
    }
}
