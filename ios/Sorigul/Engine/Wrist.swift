import WatchConnectivity

/// 애플워치에서 녹음한 소리를 받는다. 받은 소리는 끝내지 못한 녹음과 같은 자리(Take)에 두었다가, 앱이 앞에 있을 때 보드로 만들고 받아쓴다.
/// 앱이 꺼져 있어도 아이폰이 앱을 잠깐 깨워 받게 하므로, 화면이 아니라 앱이 켜질 때 바로 준비한다.
final class Wrist: NSObject, WCSessionDelegate, @unchecked Sendable {
    static let shared = Wrist()
    /// 앱이 열려 있는 동안 새 소리가 왔을 때 할 일
    @MainActor var came: (() -> Void)?

    func open() {
        guard WCSession.isSupported() else { return }          // 아이패드에는 워치가 없다
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    /// 이 함수가 끝나면 받은 파일이 지워지므로 그 전에 옮긴다
    func session(_ s: WCSession, didReceive file: WCSessionFile) {
        let name = file.fileURL.deletingPathExtension().lastPathComponent
        guard let new = Self.take(file.fileURL, name) else { return }
        s.transferUserInfo(["got": name])                     // 이 답을 받아야 워치가 제 것을 지운다
        if new { Task { @MainActor in came?() } }
    }

    /// 받은 소리를 앱 안에 둔다. 새로 받았으면 true, 전에 받은 것이면 false, 두지 못했으면 nil 이다. name 은 녹음을 시작한 때(초)다.
    static func take(_ from: URL, _ name: String) -> Bool? {
        let d = UserDefaults.standard, fm = FileManager.default, had = d.stringArray(forKey: "wrist") ?? []
        if had.contains(name) { return false }
        let began = Double(name) ?? Date().timeIntervalSince1970
        // 다 갖춘 뒤에 이름을 바꿔 넣는다. 반쯤 만든 것을 앱이 빈 녹음으로 알고 지우지 않게
        let t = Take(at: URL.applicationSupportDirectory.appending(path: "wrist-" + name, directoryHint: .isDirectory))
        t.drop()
        do {
            try fm.createDirectory(at: t.at, withIntermediateDirectories: true); try fm.createDirectory(at: Take.home, withIntermediateDirectories: true)
            try fm.moveItem(at: from, to: t.next(from.pathExtension.lowercased()))
        } catch { t.drop(); return nil }
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"
        t.note = ["title": f.string(from: Date(timeIntervalSince1970: began)) + " 녹음", "began": began, "watch": true]
        do { try fm.moveItem(at: t.at, to: Take.home.appending(path: Record.newID(), directoryHint: .isDirectory)) } catch { t.drop(); return nil }
        d.set(Array((had + [name]).suffix(200)), forKey: "wrist")
        return true
    }

    func session(_ s: WCSession, activationDidCompleteWith st: WCSessionActivationState, error: Error?) {}
    func sessionDidBecomeInactive(_ s: WCSession) {}
    func sessionDidDeactivate(_ s: WCSession) { s.activate() }   // 다른 워치로 바꿔 찼을 때
}
