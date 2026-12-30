import SwiftUI
import UserNotifications

@main
struct SorigulApp: App {
    @State private var stage = Stage()
    @State private var nav = Nav()
    @State private var library: Library
    @State private var prefs: Prefs
    @State private var work: Work

    init() {
        let l = Library(), p = Prefs()
        _library = State(initialValue: l); _prefs = State(initialValue: p); _work = State(initialValue: Work(library: l, prefs: p))
        UNUserNotificationCenter.current().delegate = Tap.shared
    }

    var body: some Scene {
        WindowGroup {
            Root().environment(stage).environment(nav).environment(library).environment(prefs).environment(work)
                .onOpenURL { url in open(url) }
                .onAppear { Tap.shared.go = tapped; Ears.shared.tidy(library.people); Shop.shared.open(); if Keen.able { if prefs.keen { Keen.shared.get() }; if prefs.crowd { Keen.crowd.get() } } }
        }
    }

    /// 수업 알림을 누르면 그 수업 이름과 폴더로 녹음을 시작하고, 끝난 일의 알림을 누르면 그 기록을 연다.
    private func tapped(_ id: String) {
        if id.hasPrefix("lesson-"), let l = library.lessons.first(where: { id.hasPrefix("lesson-\($0.id)-") }) { stage.cover { RecordScreen(name: l.name, folder: library.folders.contains(l.name) ? l.name : nil) } }
        else if let r = library.alive.first(where: { id.hasSuffix($0.id) }) { nav.go(r.route) }
    }

    /// 다른 앱에서 연 파일: 소리글 기록이면 가져오고, 소리나 영상이면 받아쓴다.
    private func open(_ url: URL) {
        let held = url.startAccessingSecurityScopedResource()
        defer { if held { url.stopAccessingSecurityScopedResource() } }
        if url.pathExtension.lowercased() == "json" {
            if let data = try? Data(contentsOf: url), let r = library.importFile(data) { nav.go(.record(r)); stage.say("기록을 가져왔어요") } else { stage.say("소리글 기록 파일이 아니에요") }
        } else if url.pathExtension.lowercased() == "pdf" {
            if let r = try? work.add(pdf: url) { nav.go(.record(r)) } else { stage.say("이 PDF 파일을 열지 못했어요") }
        } else if (try? work.add(sound: url, title: url.lastPathComponent, kind: .file, setup: .init(lang: prefs.lang, people: prefs.showPeople, words: prefs.useWords), move: false)) != nil { stage.say(Work.begun) } else { stage.say("이 파일을 가져오지 못했어요") }
    }
}

/// 알림을 눌렀을 때. 앱이 꺼져 있었으면 화면이 뜬 뒤에 이어서 한다.
@MainActor final class Tap: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Tap()
    private var waiting: String?
    var go: ((String) -> Void)? { didSet { if let w = waiting, let go { waiting = nil; go(w) } } }
    nonisolated func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse) async {
        let id = r.notification.request.identifier
        await MainActor.run { if let go { go(id) } else { waiting = id } }
    }
    nonisolated func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification) async -> UNNotificationPresentationOptions { [.banner, .list] }
}
