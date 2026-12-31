import AppIntents
import UIKit

/// 앱 밖에서 바로 시작하기: 단축어 앱과 시리와 Spotlight, 아이폰의 동작 버튼, 홈 화면에서 앱 그림을 길게 눌러 나오는 메뉴.
/// 모두 `Tap` 에 이름을 건네고, 앱이 다 켜지면 `SorigulApp.tapped` 가 그 일을 한다.
enum Quick {
    static let head = "quick-"
    static func maker(_ id: String) -> Maker? { id.hasPrefix(head) ? Maker(rawValue: String(id.dropFirst(head.count))) : nil }
}

struct RecordNow: AppIntent {
    static let title: LocalizedStringResource = "녹음 시작"
    static let description = IntentDescription("소리글을 열고 바로 녹음을 시작해요.")
    static let supportedModes: IntentModes = .foreground(.immediate)
    @MainActor func perform() async throws -> some IntentResult { Tap.shared.press(Quick.head + Maker.record.rawValue); return .result() }
}

struct SoundFile: AppIntent {
    static let title: LocalizedStringResource = "파일 받아쓰기"
    static let description = IntentDescription("소리글을 열고 받아쓸 소리나 영상 파일을 골라요.")
    static let supportedModes: IntentModes = .foreground(.immediate)
    @MainActor func perform() async throws -> some IntentResult { Tap.shared.press(Quick.head + Maker.file.rawValue); return .result() }
}

struct AskRecords: AppIntent {
    static let title: LocalizedStringResource = "AI 채팅"
    static let description = IntentDescription("소리글을 열고 기록에 물어봐요.")
    static let supportedModes: IntentModes = .foreground(.immediate)
    @MainActor func perform() async throws -> some IntentResult { Tap.shared.press(Quick.head + Maker.chat.rawValue); return .result() }
}

struct Phrases: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: RecordNow(), phrases: ["\(.applicationName) 녹음 시작", "\(.applicationName) 녹음", "\(.applicationName)로 녹음해 줘", "\(.applicationName)에서 녹음 시작해 줘"], shortTitle: "녹음 시작", systemImageName: "mic.fill")
        AppShortcut(intent: SoundFile(), phrases: ["\(.applicationName) 파일 받아쓰기", "\(.applicationName)로 파일 받아써 줘"], shortTitle: "파일 받아쓰기", systemImageName: "folder.fill")
        AppShortcut(intent: AskRecords(), phrases: ["\(.applicationName) 채팅", "\(.applicationName)에 물어보기"], shortTitle: "AI 채팅", systemImageName: "bubble.left.fill")
    }
}

/// 홈 화면에서 앱 그림을 길게 눌러 고른 것을 받는다. 앱이 꺼져 있었으면 켜질 때, 켜져 있었으면 `Door` 로 온다.
final class Porch: NSObject, UIApplicationDelegate {
    func application(_ app: UIApplication, configurationForConnecting s: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        if let i = options.shortcutItem { Tap.shared.press(i.type) }
        let c = UISceneConfiguration(name: nil, sessionRole: s.role); c.delegateClass = Door.self
        return c
    }
}
final class Door: NSObject, UIWindowSceneDelegate {
    func windowScene(_ w: UIWindowScene, performActionFor i: UIApplicationShortcutItem, completionHandler done: @escaping (Bool) -> Void) { Tap.shared.press(i.type); done(true) }
}
