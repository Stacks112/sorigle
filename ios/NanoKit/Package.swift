// swift-tools-version: 6.0
import PackageDescription

// 기기 안에서 도는 받아쓰기 모델(Cohere Transcribe 2 nano, Whisper Notes 의 Core ML 판)을 돌리는 코드.
// Sources/NanoKit 의 Shelf.swift 와 Fetch.swift 만 우리가 썼고 나머지는 원본이다. 원본에서 고친 것은 Legal/CHANGES-sorigul 에 적는다(고친 줄에도 Sorigul 이라고 적음). Shell/ 은 모델의 뼈대(무게 파일은 앱이 받는다).
// Legal/ 의 라이선스와 표시는 앱의 ‘오픈소스 라이선스’ 화면에 나온다. 빼지 말 것.
let package = Package(name: "NanoKit", platforms: [.iOS(.v18), .macOS(.v15)],
    products: [.library(name: "NanoKit", targets: ["NanoKit"])],
    targets: [.target(name: "NanoKit", resources: [.copy("Shell"), .copy("Legal")], swiftSettings: [.swiftLanguageMode(.v5)])])
