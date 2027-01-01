import SwiftUI
import Security

/// 앱의 설정. 구글 키만 키체인에 두고 나머지는 이 기기의 설정에 둔다.
@MainActor @Observable final class Prefs {
    enum Theme: String, CaseIterable {
        case auto, light, dark
        var name: String { switch self { case .auto: "자동 (기기 설정)"; case .light: "라이트"; case .dark: "다크" } }
        var icon: String { switch self { case .auto: "half"; case .light: "sun.max"; case .dark: "moon" } }
        var style: UIUserInterfaceStyle { switch self { case .auto: .unspecified; case .light: .light; case .dark: .dark } }
    }
    static let homeTools = ["record", "file", "youtube", "pdf", "slides", "quiz", "trans", "chat"]

    var theme: Theme { didSet { keep("theme", theme.rawValue) } }
    var hidden: [String] { didSet { keep("hidden", hidden) } }
    var lang: String { didSet { keep("lang", lang) } }
    var lastForm: String { didSet { keep("form", lastForm) } }
    var showPeople: Bool { didSet { keep("showPeople", showPeople) } }
    var useWords: Bool { didSet { keep("useWords", useWords) } }
    var autoTitle: Bool { didSet { keep("autoTitle", autoTitle) } }
    var autoSummary: Bool { didSet { keep("autoSummary", autoSummary) } }
    var split: Bool { didSet { keep("split", split) } }
    var notify: Bool { didSet { keep("notify", notify) } }
    var notifyLesson: Bool { didSet { keep("notifyLesson", notifyLesson) } }
    var notifyAgenda: Bool { didSet { keep("notifyAgenda", notifyAgenda) } }
    var cellular: Bool { didSet { keep("cellular", cellular) } }
    /// 받아쓰는 길: 둘 다 끄면 기기의 받아쓰기. 하나를 켜면 다른 하나는 꺼진다
    var cloudHear: Bool { didSet { keep("cloudHear", cloudHear); if cloudHear, keen { keen = false } } }
    var crowd: Bool { didSet { keep("crowd", crowd); if !crowd { Keen.crowd.stop() } } }
    var keen: Bool { didSet { keep("keen", keen); if keen { if cloudHear { cloudHear = false } } else { Keen.shared.stop() } } }
    var model: String { didSet { keep("model", model) } }
    var seen: [String] { didSet { keep("seen", seen) } }
    /// 눌러 본 알림, 알림을 세기 시작한 때, 알림 화면을 마지막으로 연 때
    var read: [String] { didSet { keep("read", read) } }
    let since: Double
    var looked: Double { didSet { keep("looked", looked) } }
    func fresh(_ r: Record) -> Bool { r.ended > since && !read.contains(r.id) }
    var searches: [String] { didSet { keep("searches", searches) } }
    /// 사용자가 직접 만든 요약 틀
    var forms: [Form] { didSet { keep("forms", (try? JSONEncoder().encode(forms)) ?? Data()) } }
    func form(_ id: String) -> Form? { (forms + Prompts.forms).first { $0.id == id } }
    /// 새로 받아쓸 때의 옵션: 지난번에 고른 언어·요약 틀·참석자·단어장
    var setup: Work.Setup { .init(lang: lang, form: form(lastForm) == nil ? "" : lastForm, people: showPeople, words: useWords) }
    var space: String { didSet { keep("space", space) } }
    private(set) var hasKey: Bool

    init() {
        let d = UserDefaults.standard
        let yes = { (k: String) in d.object(forKey: k) as? Bool ?? true }
        theme = Theme(rawValue: d.string(forKey: "theme") ?? "") ?? .auto
        hidden = d.stringArray(forKey: "hidden") ?? []
        read = d.stringArray(forKey: "read") ?? []
        if d.object(forKey: "since") == nil { d.set(Date.now.timeIntervalSince1970, forKey: "since") }
        since = d.double(forKey: "since"); looked = max(d.double(forKey: "looked"), d.double(forKey: "since"))
        lang = d.string(forKey: "lang") ?? "ko"; lastForm = d.string(forKey: "form") ?? ""
        showPeople = yes("showPeople"); useWords = d.bool(forKey: "useWords"); autoTitle = yes("autoTitle"); autoSummary = yes("autoSummary")
        split = d.object(forKey: "split") as? Bool ?? (UIDevice.current.userInterfaceIdiom == .pad)
        notify = d.bool(forKey: "notify"); notifyLesson = d.bool(forKey: "notifyLesson"); notifyAgenda = d.bool(forKey: "notifyAgenda"); cellular = d.bool(forKey: "cellular"); cloudHear = d.bool(forKey: "cloudHear"); keen = d.bool(forKey: "keen"); crowd = d.bool(forKey: "crowd")
        model = d.string(forKey: "model") ?? "auto"
        seen = d.stringArray(forKey: "seen") ?? []
        searches = d.stringArray(forKey: "searches") ?? []
        forms = d.data(forKey: "forms").flatMap { try? JSONDecoder().decode([Form].self, from: $0) } ?? []
        space = d.string(forKey: "space") ?? "내 스페이스"
        hasKey = Key.read() != nil
    }

    private func keep(_ k: String, _ v: Any) { UserDefaults.standard.set(v, forKey: k) }

    /// 처음 한 번만 보여 주는 안내인가
    func first(_ what: String) -> Bool { !seen.contains(what) }
    func done(_ what: String) { if first(what) { seen.append(what) } }

    /// 요약하려고 글을 구글로 보내기 전에 물어보는가. 처음에는 묻는다.
    var asksSummary: Bool { get { first("sum") } set { if newValue { seen.removeAll { $0 == "sum" } } else { done("sum") } } }

    func setKey(_ key: String?) -> Bool {
        let ok = Key.write(key)
        hasKey = Key.read() != nil
        if !hasKey { cloudHear = false; model = "auto" }
        seen.removeAll { ["ai", "sum", "photo"].contains($0) }   // 글이 가는 곳이 바뀌었으니 다시 묻는다
        return ok
    }
}

enum Key {
    private static let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "io.github.stacks112.sorigul", kSecAttrAccount: "gemini"]

    static func read() -> String? {
        var out: CFTypeRef?
        let q = query.merging([kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne]) { $1 }
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }
    static func write(_ key: String?) -> Bool {
        SecItemDelete(query as CFDictionary)
        guard let key else { return true }
        guard key.range(of: "^[A-Za-z0-9._\\-]{8,300}$", options: .regularExpression) != nil else { return false }
        let q = query.merging([kSecValueData: Data(key.utf8), kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 }
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }
}

enum Lang {
    /// auto 는 설치판에서 "여러 언어"를 뜻하는 부호다. 기록을 옮겨도 그대로 읽힌다
    static let hear: [(String, String)] = [("ko", "한국어"), ("en", "영어"), ("auto", "한국어 + 영어"), ("ja", "일본어"), ("zh", "중국어(간체)"), ("yue", "중국어(광둥어)"), ("es", "스페인어"), ("fr", "프랑스어"), ("de", "독일어"), ("it", "이탈리아어"), ("pt", "포르투갈어"), ("ru", "러시아어"), ("vi", "베트남어"), ("th", "태국어"), ("id", "인도네시아어"), ("ar", "아랍어"), ("hi", "힌디어")]
    static let trans: [(String, String)] = [("ko", "한국어"), ("en", "영어"), ("zh", "중국어(간체)"), ("ja", "일본어"), ("es", "스페인어"), ("de", "독일어"), ("fr", "프랑스어"), ("it", "이탈리아어"), ("ru", "러시아어"), ("vi", "베트남어"), ("nl", "네덜란드어"), ("hi", "힌디어(인도)"), ("th", "태국어"), ("id", "인도네시아어"), ("sv", "스웨덴어")]
    static func name(_ code: String) -> String { (hear + trans).first { $0.0 == code }?.1 ?? code }
    private static let tags = ["ko": "ko-KR", "en": "en-US", "ja": "ja-JP", "zh": "zh-CN", "yue": "yue-CN", "es": "es-ES", "fr": "fr-FR", "de": "de-DE", "it": "it-IT", "pt": "pt-BR", "ru": "ru-RU", "vi": "vi-VN", "th": "th-TH", "id": "id-ID", "ar": "ar-SA", "hi": "hi-IN"]
    static func locale(_ code: String) -> Locale { Locale(identifier: tags[code] ?? code) }
    /// 구글의 받아쓰기가 받는 언어 이름 (ai.google.dev/gemini-api/docs/transcribe 의 표)
    static func google(_ code: String) -> String { ["zh": "cmn-Hans-CN", "yue": "yue-Hant-HK", "es": "es-419", "ar": "ar-EG"][code] ?? tags[code] ?? code }
    /// 낱말 사이를 띄어 쓰지 않는 언어
    static func solid(_ code: String) -> Bool { ["ja", "zh", "yue", "th"].contains(code) }
}
