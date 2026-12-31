import CoreSpotlight
import EventKit
import SwiftUI
import UserNotifications

@main
struct SorigulApp: App {
    @UIApplicationDelegateAdaptor(Porch.self) private var porch
    @State private var stage = Stage()
    @State private var nav = Nav()
    @State private var library: Library
    @State private var prefs: Prefs
    @State private var work: Work
    @Environment(\.scenePhase) private var phase

    init() {
        let l = Library(), p = Prefs()
        _library = State(initialValue: l); _prefs = State(initialValue: p); _work = State(initialValue: Work(library: l, prefs: p))
        UNUserNotificationCenter.current().delegate = Tap.shared
        Wrist.shared.open()
        l.noted = { [weak l] r, gone in Spot.shared.note(r, gone: gone); if let l { Shares.shared.note(r, gone, l) } }
        SorigulApp.sweep()
    }

    var body: some Scene {
        WindowGroup {
            Root().environment(stage).environment(nav).environment(library).environment(prefs).environment(work)
                .onOpenURL { url in open(url) }
                .onContinueUserActivity(CSSearchableItemActionType) { a in if let id = a.userInfo?[CSSearchableItemActivityIdentifier] as? String { Tap.shared.press(Spot.head + id) } }
                .onAppear { Tap.shared.go = tapped; Ears.shared.tidy(library.people); Shop.shared.open(); Spot.shared.fill(library.alive); if Keen.able { if prefs.keen { Keen.shared.get() }; if prefs.crowd { Keen.crowd.get() } } }
                .task { let n = await work.mend(); if n > 0 { stage.say(n == 1 ? "앱이 꺼지기 전까지의 녹음을 보드로 남겼어요" : "앱이 꺼지기 전까지의 녹음 \(n)개를 보드로 남겼어요") } }
                .onChange(of: phase, initial: true) { wrist(); if phase == .active { nav.seen(); Bell.agenda(on: prefs.notifyAgenda); Shares.shared.resume(library) } else if phase == .background { Spot.shared.flush() } }
                .onReceive(NotificationCenter.default.publisher(for: .EKEventStoreChanged)) { _ in Bell.agenda(on: prefs.notifyAgenda) }
        }
    }

    /// 애플워치에서 온 녹음은 앱이 앞에 있을 때 보드로 만든다
    private func wrist() {
        guard phase != .background else { Wrist.shared.came = nil; return }
        Wrist.shared.came = wrist
        Task { let n = await work.wrist(); if n > 0 { stage.say(n == 1 ? "워치에서 녹음한 소리를 받아쓰고 있어요" : "워치에서 녹음한 소리 \(n)개를 받아쓰고 있어요") } }
    }

    /// 수업과 일정의 알림을 누르면 그 이름으로 녹음을 시작하고, 끝난 일의 알림을 누르면 그 기록을 연다.
    private func tapped(_ id: String) {
        if Recorder.live != nil, id.hasPrefix("lesson-") || id.hasPrefix("event-") || id.hasPrefix(Quick.head) || id.hasPrefix(Spot.head) { stage.say("지금 녹음하고 있어요") }
        else if let m = Quick.maker(id) { Start(stage: stage, nav: nav, library: library, prefs: prefs, work: work)(m) }
        else if id.hasPrefix("event-") { stage.cover { RecordScreen(name: Agenda.title(id)) } }
        else if id.hasPrefix("lesson-"), let l = library.lessons.first(where: { id.hasPrefix("lesson-\($0.id)-") }) { stage.cover { RecordScreen(name: l.name, folder: library.folders.contains(l.name) ? l.name : nil) } }
        else if let r = library.alive.first(where: { id.hasSuffix($0.id) }), nav.path.last != r.route { nav.go(r.route) }
    }

    /// 다른 앱에서 보낸 파일: 소리글 기록이면 가져오고, PDF 면 열고, 소리나 영상이면 파일 받아쓰기에서 고른 것처럼 한다.
    private func open(_ url: URL) {
        Task {
            guard let file = await SorigulApp.fetch(url) else { stage.say("이 파일을 가져오지 못했어요"); return }
            switch file.pathExtension.lowercased() {
            case "json":
                if let data = try? Data(contentsOf: file), let r = library.importFile(data) { nav.go(.record(r)); stage.say("기록을 가져왔어요") } else { stage.say("소리글 기록 파일이 아니에요") }
            case "pdf":
                if let r = try? work.add(pdf: file) { nav.go(.record(r)) } else { stage.say("이 PDF 파일을 열지 못했어요") }
            default:
                if case .upload(let u) = nav.path.last { if !u.add([file]) { stage.say("한 번에 \(Upload.most)개까지 넣을 수 있어요") } } else { nav.go(.upload(Upload([file]))) }
            }
        }
    }

    /// 내보내거나 받아쓰면서 임시 자리에 만들어 둔 것 가운데 하루가 지난 것을 치운다.
    private static func sweep() {
        let fm = FileManager.default, old = Date().addingTimeInterval(-86400)
        for u in (try? fm.contentsOfDirectory(at: .temporaryDirectory, includingPropertiesForKeys: [.contentModificationDateKey])) ?? [] {
            if let t = try? u.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate, t < old { try? fm.removeItem(at: u) }
        }
    }

    /// 보낸 파일을 앱 안에 복사한다. 아이클라우드에만 있던 파일이면 다 받아질 때까지 기다린다.
    nonisolated private static func fetch(_ url: URL) async -> URL? {
        let held = url.startAccessingSecurityScopedResource(), fm = FileManager.default
        defer { if held { url.stopAccessingSecurityScopedResource() }; if url.path.contains("/Documents/Inbox/") { try? fm.removeItem(at: url) } }
        let to = URL.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory).appending(path: url.lastPathComponent)
        try? fm.createDirectory(at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
        var got = false
        NSFileCoordinator().coordinate(readingItemAt: url, options: .withoutChanges, error: nil) { got = (try? fm.copyItem(at: $0, to: to)) != nil }
        return got ? to : nil
    }
}

/// 알림을 눌렀을 때. 앱이 꺼져 있었으면 화면이 뜬 뒤에 이어서 한다.
@MainActor final class Tap: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Tap()
    private var waiting: String?
    var go: ((String) -> Void)? { didSet { if let w = waiting, let go { waiting = nil; go(w) } } }
    /// 앱이 아직 다 켜지지 않았으면 켜진 뒤에 한다
    func press(_ id: String) { if let go { go(id) } else { waiting = id } }
    // 둘 다 async 로 적지 않는다. 그러면 다 했다는 답(done)이 메인이 아닌 곳에서 나가, 알림을 누르는 순간 iOS 가 앱을 끈다.
    nonisolated func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        let id = r.notification.request.identifier
        DispatchQueue.main.async { MainActor.assumeIsolated { self.press(id) }; done() }
    }
    nonisolated func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        DispatchQueue.main.async { done([.banner, .list]) }
    }
}
