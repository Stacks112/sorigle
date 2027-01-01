import XCTest

/// 연결된 아이패드·아이폰의 앱을 맥에서 한 단계씩 눌러 보는 도구.
/// `TEST_RUNNER_STEPS='activate|press 녹음|peek a|dump'`, 앱은 `TEST_RUNNER_APP=<번들 id>` (없으면 소리글).
/// `listen <초>` 는 켜 둔 채 Documents/steps.txt 의 새 줄을 받아 한다 (첫 줄 번호, 둘째 줄 단계들).
/// 좌표로 누르기는 홈 화면(스프링보드)을 거쳐서, 앱이 답하지 않거나 시스템 알림창이 떠 있어도 눌린다.
final class DriverTests: XCTestCase {
    private let env = ProcessInfo.processInfo.environment
    private lazy var bundle = env["APP"] ?? "io.github.stacks112.sorigul"
    private var app: XCUIApplication { XCUIApplication(bundleIdentifier: bundle) }
    private let board = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    /// 누를 것을 못 찾았다. 뒤의 단계는 엉뚱한 화면에서 돌게 되므로 하지 않는다.
    private var lost = false

    func testSteps() throws {
        let steps = (env["STEPS"] ?? "").split(separator: "|").map(String.init)
        try XCTSkipIf(steps.isEmpty, "TEST_RUNNER_STEPS 에 단계를 적습니다")
        continueAfterFailure = true
        setvbuf(stdout, nil, _IOLBF, 0)
        skipIdleWaits()
        run(steps)
    }

    /// 움직이는 화면에서 XCTest 가 멈추기를 기다리지 않게 한다. 기다림은 단계에 적는다.
    private func skipIdleWaits() {
        guard let process = NSClassFromString("XCUIApplicationProcess") else { return }
        let still: @convention(block) (AnyObject) -> Bool = { _ in true }
        for name in ["waitForQuiescenceIncludingAnimationsIdle:isPreEvent:", "waitForQuiescenceIncludingAnimationsIdle:usingActivity:isPreEvent:"] {
            guard let method = class_getInstanceMethod(process, NSSelectorFromString(name)) else { continue }
            method_setImplementation(method, imp_implementationWithBlock(still))
        }
    }

    private func listen(_ seconds: Double) {
        let file = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Documents/steps.txt")
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        func read() -> [String] { ((try? String(contentsOf: file, encoding: .utf8)) ?? "").split(separator: "\n", maxSplits: 1).map(String.init) }
        var last = read().first ?? ""
        let end = Date().addingTimeInterval(seconds)
        print("DRV-LISTEN")
        while Date() < end {
            let lines = read()
            guard lines.count == 2, lines[0] != last else { usleep(200_000); continue }
            last = lines[0]
            let steps = lines[1].trimmingCharacters(in: .whitespacesAndNewlines)
            if steps == "stop" { break }
            autoreleasepool { run(steps.split(separator: "|").map(String.init)) } // 화면 사진이 쌓이지 않게 바로 비운다
            print("DRV-DONE \(last)")
        }
    }

    private func at(_ x: Double, _ y: Double) -> XCUICoordinate {
        board.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y))
    }

    private func run(_ steps: [String]) {
        lost = false
        for step in steps {
            if lost, !step.hasPrefix("peek") { continue }
            let parts = step.split(separator: " ", maxSplits: 1).map(String.init)
            let argument = parts.count > 1 ? parts[1] : ""
            let n = argument.split(separator: " ").compactMap { Double($0) }
            print("DRV-STEP \(Date().timeIntervalSince1970) \(step)")
            switch parts[0] {
            case "listen": listen(Double(argument) ?? 3600)
            case "activate": app.activate()
            case "launch": app.launch()
            case "fresh": let a = app; a.launchArguments = ["-seen", "()"]; a.launch() // 처음 보는 안내들이 다시 나오게
            case "terminate": app.terminate()
            case "front": bundle = argument; app.activate()
            case "home": XCUIDevice.shared.press(.home)
            case "open": app.open(URL(string: argument)!)
            case "press": press(app, NSPredicate(format: "label == %@", argument), argument)
            case "contains": press(app, NSPredicate(format: "label CONTAINS %@", argument), argument)
            case "id": press(app, NSPredicate(format: "identifier == %@", argument), argument)
            // 시스템 알림창(마이크, 붙여넣기, 알림 허용 …)의 단추
            case "alert": press(board, NSPredicate(format: "label == %@", argument), argument)
            case "alerts": print("DRV-ALERTS " + board.alerts.allElementsBoundByIndex.map { "\($0.label): " + $0.buttons.allElementsBoundByIndex.map(\.label).joined(separator: " / ") }.joined(separator: " ; "))
            case "pressAt": at(n[0], n[1]).tap()
            case "doubleAt": at(n[0], n[1]).doubleTap()
            case "hold": at(n[0], n[1]).press(forDuration: n.count > 2 ? n[2] : 0.9)
            case "drag": at(n[0], n[1]).press(forDuration: 0.05, thenDragTo: at(n[2], n[3]))
            case "flick": at(n[0], n[1]).press(forDuration: 0.01, thenDragTo: at(n[2], n[3]), withVelocity: .fast, thenHoldForDuration: 0)
            case "slow": at(n[0], n[1]).press(forDuration: 0.05, thenDragTo: at(n[2], n[3]), withVelocity: XCUIGestureVelocity(rawValue: n.count > 4 ? n[4] : 200), thenHoldForDuration: n.count > 5 ? n[5] : 0)
            case "type":
                guard app.keyboards.firstMatch.waitForExistence(timeout: 3) else { print("DRV-MISS keyboard"); continue }
                app.typeText(argument.replacingOccurrences(of: "⏎", with: "\n"))
            case "wait": usleep(UInt32((Double(argument) ?? 1) * 1_000_000))
            case "mwait": usleep(UInt32((Double(argument) ?? 500) * 1000))
            case "settle": settle(Double(argument) ?? 2.5)
            #if !targetEnvironment(simulator)
            case "volumedown": for _ in 0..<(Int(argument) ?? 1) { XCUIDevice.shared.press(.volumeDown); usleep(120_000) }
            #endif
            case "landscape": XCUIDevice.shared.orientation = .landscapeLeft
            case "portrait": XCUIDevice.shared.orientation = .portrait
            case "dark": XCUIDevice.shared.appearance = .dark
            case "light": XCUIDevice.shared.appearance = .light
            case "peek":
                let image = XCUIScreen.main.screenshot().image
                let small = UIGraphicsImageRenderer(size: CGSize(width: image.size.width / 2, height: image.size.height / 2)).jpegData(withCompressionQuality: 0.7) { _ in
                    image.draw(in: CGRect(x: 0, y: 0, width: image.size.width / 2, height: image.size.height / 2))
                }
                print("DRV-PEEK \(argument) \(small.base64EncodedString())")
                if lost { return }
            case "full":
                // 줄이지 않은 사진: Documents/<이름>.png
                let file = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Documents/\(argument).png")
                try? XCUIScreen.main.screenshot().pngRepresentation.write(to: file)
            case "dump":
                print("DRV-DUMP-BEGIN"); print(app.debugDescription); print("DRV-DUMP-END")
            case "dumpboard":
                print("DRV-DUMP-BEGIN"); print(board.debugDescription); print("DRV-DUMP-END")
            default: print("DRV-MISS unknown step \(step)")
            }
        }
    }

    /// 화면이 멈출 때까지만 기다린다. 늘 움직이는 화면이면 `most` 초에서 그만둔다.
    private func settle(_ most: Double) {
        let end = Date().addingTimeInterval(most)
        usleep(150_000)
        var before = still(), same = 0
        while Date() < end {
            usleep(80_000)
            let now = still()
            same = now == before ? same + 1 : 0
            if same >= 2 { return }
            before = now
        }
        print("DRV-MOVING")
    }

    /// 견주기 쉽게 아주 작게 줄인 화면. 위의 시계 줄은 뺀다.
    private func still() -> Data {
        let image = XCUIScreen.main.screenshot().image
        let size = CGSize(width: 118, height: 82)
        var bytes = [UInt8](repeating: 0, count: Int(size.width * size.height))
        guard let context = CGContext(data: &bytes, width: Int(size.width), height: Int(size.height), bitsPerComponent: 8, bytesPerRow: Int(size.width), space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return Data() }
        UIGraphicsPushContext(context)
        image.draw(in: CGRect(origin: .zero, size: size))
        UIGraphicsPopContext()
        // 그림이 뒤집혀 그려지므로 위아래 세 줄을 모두 뺀다
        return Data(bytes[(Int(size.width) * 3)..<(bytes.count - Int(size.width) * 3)].map { $0 / 4 })
    }

    private func press(_ owner: XCUIApplication, _ predicate: NSPredicate, _ name: String) {
        let found = owner.descendants(matching: .any).matching(predicate)
        _ = found.firstMatch.waitForExistence(timeout: 2.5)
        guard let target = found.allElementsBoundByIndex.last(where: { $0.isHittable }) else { print("DRV-MISS \(name)"); lost = true; return }
        target.tap()
    }
}
