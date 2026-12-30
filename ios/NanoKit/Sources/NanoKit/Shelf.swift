// 소리글이 더한 파일. 모델의 뼈대(Shell, 약 6MB)는 앱에 들어 있고, 큰 무게 파일 다섯 개는 받는다.
// 원본 묶음은 압축 없이 담긴 zip 이라, 필요한 자리만 골라 받아 바로 제자리에 쓴다(풀 자리가 따로 들지 않는다).
import Foundation

public enum NanoShelf {
    /// 받을 파일 하나: 놓을 자리, 받을 곳, 그 안에서의 자리와 크기, 확인값
    public struct Part: Sendable {
        public let path: String, source: URL, offset, size: Int, sha: String
        public init(path: String, source: URL = NanoShelf.source, offset: Int = 0, size: Int, sha: String) { self.path = path; self.source = source; self.offset = offset; self.size = size; self.sha = sha }
    }
    public static let source = URL(string: "https://huggingface.co/whispernotes/cohere-transcribe-2-nano-coreml/resolve/f58c211559062c00539c1c8adc8e5be878581969/cohere-transcribe-2-nano-coreml.zip")!
    public static let parts: [Part] = [
        Part(path: "data/model/NanoBoundary.mlmodelc/weights/weight.bin", offset: 399_896_183, size: 7_763_904, sha: "11125af9dea59044410270dc5f4d874b2ef096fe5ad3e14414b1512560d8d6c9"),
        Part(path: "data/model/NanoCrossKV.mlmodelc/weights/weight.bin", offset: 430_684_217, size: 9_210_624, sha: "8e49142dc4a06dd12d33ea3d9a46464e09a85af5204994a7d4a270801980593d"),
        Part(path: "data/model/NanoCTC.bf16", offset: 407_660_888, size: 23_016_170, sha: "cf6395a0c550f167a494b1115bd679887a3a52208d453ea59c35abdce28fb20b"),
        Part(path: "data/model/NanoDecoderStep.mlmodelc/weights/weight.bin", offset: 440_511_857, size: 76_200_512, sha: "3117ac87ef64128f80d73f519bd2e2f0238086989f8740f491d21bfa76a5bbed"),
        Part(path: "data/model/CohereEncoder.mlmodelc/weights/weight.bin", offset: 670_238, size: 399_195_136, sha: "b8240e7ef59fd48ecc8aaabca461d33fb1e88f2b8ab156e77e3ab212c5d84f35"),
    ]
    public static var bytes: Int { parts.reduce(0) { $0 + $1.size } }
    /// 받아쓸 수 있는 언어
    public static let langs: Set<String> = ["ar", "de", "el", "en", "es", "fr", "it", "ja", "ko", "nl", "pl", "pt", "vi", "zh"]

    /// 함께 넣어야 하는 라이선스와 표시
    public static func legal(_ name: String) -> String { Bundle.module.url(forResource: "Legal/" + name, withExtension: nil).flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? "" }

    /// 뼈대를 root 에 놓는다. 이미 받은 것은 건드리지 않는다.
    public static func lay(_ root: URL) throws {
        let fm = FileManager.default
        guard let shell = Bundle.module.url(forResource: "Shell", withExtension: nil), let all = fm.enumerator(atPath: shell.path) else { throw CocoaError(.fileNoSuchFile) }
        for case let path as String in all {
            let from = shell.appending(path: path), to = root.appending(path: path)
            if (try from.resourceValues(forKeys: [.isDirectoryKey])).isDirectory == true { try fm.createDirectory(at: to, withIntermediateDirectories: true); continue }
            try Data(contentsOf: from).write(to: to, options: .atomic)
        }
    }
    /// 두 모델이 똑같은 무게 파일을 쓰므로 한 벌만 두고 잇는다.
    public static func join(_ root: URL) throws {
        let fm = FileManager.default, to = root.appending(path: "compare/twin/search/inputs/Frontier.mlmodelc/weights/weight.bin")
        try? fm.removeItem(at: to)
        try fm.createDirectory(at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
        try fm.linkItem(at: root.appending(path: "data/model/NanoDecoderStep.mlmodelc/weights/weight.bin"), to: to)
    }
}
