import BackgroundTasks
import UIKit

/// 받아쓰거나 만드는 동안 다른 앱으로 가거나 화면을 꺼도 일이 이어지게 iOS 에 맡긴다. 얼마나 했는지는 iOS 가 잠금 화면에 보여 준다.
/// iOS 가 맡아 주지 않으면(시뮬레이터, 기기가 바쁠 때) 앱이 앞에 있는 동안에만 하고, 뒤로 가 멈춘 일은 앱을 다시 열면 이어진다.
@MainActor final class Shift {
    static let shared = Shift()
    typealias Look = @MainActor () -> (part: Double, stage: String)
    private var jobs: [(id: String, title: String, look: Look)] = []
    private var over = 0
    private var asked: String?
    private var task: BGContinuedProcessingTask?
    private var beat: Task<Void, Never>?

    private init() {
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in MainActor.assumeIsolated { Shift.shared.ask() } }
    }

    func begin(_ id: String, _ title: String, _ look: @escaping Look) {
        jobs.removeAll { $0.id == id }; jobs.append((id, title, look)); ask()
    }

    func end(_ id: String) {
        guard jobs.contains(where: { $0.id == id }) else { return }
        jobs.removeAll { $0.id == id }; over += 1
        guard jobs.isEmpty else { return }
        over = 0; beat?.cancel(); beat = nil
        if let task { task.progress.completedUnitCount = task.progress.totalUnitCount; task.setTaskCompleted(success: true) } else if let asked { BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: asked) }
        task = nil; asked = nil
    }

    private func ask() {
        guard let job = jobs.first, asked == nil, let app = Bundle.main.bundleIdentifier else { return }
        let id = app + ".work." + UUID().uuidString, box = BGTaskScheduler.shared
        guard box.register(forTaskWithIdentifier: id, using: .main, launchHandler: { t in MainActor.assumeIsolated { Shift.shared.take(t, id) } }) else { return }
        do { try box.submit(BGContinuedProcessingTaskRequest(identifier: id, title: job.title, subtitle: "곧 시작해요")); asked = id } catch {}
    }

    private func take(_ t: BGTask, _ id: String) {
        guard let t = t as? BGContinuedProcessingTask, asked == id, !jobs.isEmpty else { t.setTaskCompleted(success: true); return }
        task = t
        t.expirationHandler = { Task { @MainActor in Shift.shared.lose(id) } }
        t.progress.totalUnitCount = 1000
        beat = Task {
            var last = 0.0, still = 0
            while !Task.isCancelled, let job = jobs.first {
                let now = job.look(), all = Double(over + jobs.count)
                // 오래 걸리는 대목에서도 멈춘 것으로 보이지 않게 조금씩 나아간다
                let real = (Double(over) + jobs.reduce(0) { $0 + min(1, max(0, $1.look().part)) }) / all
                if real > last { last = real; still = 0 } else { still += 1; if still % 5 == 0 { last = min(0.99, last + 0.001) } }
                t.progress.completedUnitCount = Int64(last * 1000)
                t.updateTitle(job.title, subtitle: jobs.count > 1 ? "\(now.stage) 남은 일 \(jobs.count)개" : now.stage)
                try? await Task.sleep(for: .seconds(1))
            }
        }
    }

    /// iOS 가 도로 가져갔다. 일은 멈추지 않고 두었다가, 앱이 앞으로 오면 다시 맡긴다.
    private func lose(_ id: String) {
        guard asked == id else { return }
        beat?.cancel(); beat = nil
        task?.setTaskCompleted(success: false); task = nil; asked = nil
    }
}
