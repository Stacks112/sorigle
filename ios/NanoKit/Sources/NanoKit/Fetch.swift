// 소리글이 더한 파일. 무게 파일을 조금씩 나누어 받는다. 끊겨도 받은 데부터 이어 받고, 다 받은 파일은 확인값이 맞아야만 쓴다.
import CryptoKit
import Foundation

public enum NanoHalt: Error, Equatable { case offline, wifi, server(Int), broken }

public struct NanoFetch: Sendable {
    static let step = 4 << 20                       // 한 번에 받는 크기
    struct Piece: Sendable { let part, at, count: Int }

    let root: URL, parts: [NanoShelf.Part], pieces: [Piece], session: URLSession
    /// 받은 조각의 표. 조각마다 한 바이트
    static func sheet(_ root: URL) -> URL { root.appending(path: "got") }
    static func cut(_ parts: [NanoShelf.Part]) -> [Piece] { parts.enumerated().flatMap { i, p in stride(from: 0, to: p.size, by: step).map { Piece(part: i, at: $0, count: min(step, p.size - $0)) } } }
    static func marks(_ root: URL, _ count: Int) -> Data {
        guard let d = try? Data(contentsOf: sheet(root)), d.count == count else { return Data(count: count) }
        return Data(d)
    }
    /// 지금까지 받은 크기
    public static func got(_ root: URL, _ parts: [NanoShelf.Part] = NanoShelf.parts) -> Int { let all = cut(parts); return zip(marks(root, all.count), all).reduce(0) { $0 + ($1.0 == 1 ? $1.1.count : 0) } }

    public init(root: URL, parts: [NanoShelf.Part] = NanoShelf.parts) {
        self.root = root; self.parts = parts; pieces = Self.cut(parts)
        let c = URLSessionConfiguration.ephemeral
        c.allowsExpensiveNetworkAccess = false       // 큰 파일이라 와이파이에서만 받는다
        c.timeoutIntervalForRequest = 60; c.urlCache = nil; c.httpMaximumConnectionsPerHost = 4
        session = URLSession(configuration: c)
    }

    /// 다 받을 때까지 돌아오지 않는다. tell 에 받은 크기를 알려 준다.
    public func run(_ tell: @escaping @Sendable (Int) async -> Void) async throws {
        defer { session.invalidateAndCancel() }
        for p in parts { try FileManager.default.createDirectory(at: root.appending(path: p.path).deletingLastPathComponent(), withIntermediateDirectories: true) }
        for again in 0..<2 {
            let bin = try Bin(root, parts, pieces)
            try await fill(bin, tell)
            try await bin.close()
            var bad = false
            for (i, p) in parts.enumerated() where try await Self.sum(root.appending(path: p.path)) != p.sha { try Bin.forget(root, pieces, i); bad = true }
            if !bad { return }
            if again == 1 { throw NanoHalt.broken }
        }
    }

    private func fill(_ bin: Bin, _ tell: @escaping @Sendable (Int) async -> Void) async throws {
        let left = await bin.left
        await tell(await bin.bytes)
        try await withThrowingTaskGroup(of: Void.self) { group in
            var next = left.makeIterator()
            func add() { if let i = next.next() { group.addTask { try await bin.put(i, try await self.piece(self.pieces[i])); await tell(await bin.bytes) } } }
            for _ in 0..<4 { add() }
            while try await group.next() != nil { add() }
        }
    }

    private func piece(_ p: Piece) async throws -> Data {
        let from = parts[p.part].offset + p.at
        var r = URLRequest(url: parts[p.part].source); r.setValue("bytes=\(from)-\(from + p.count - 1)", forHTTPHeaderField: "Range")
        var wait = 1.0
        for turn in 0... {
            do {
                let (d, a) = try await session.data(for: r); let code = (a as? HTTPURLResponse)?.statusCode ?? 0
                if code == 206, d.count == p.count { return d }
                if turn == 4 || (400..<500).contains(code) && code != 408 && code != 429 { throw NanoHalt.server(code) }
            } catch let e as URLError {
                if e.code == .cancelled { throw CancellationError() }
                if e.networkUnavailableReason == .expensive || e.networkUnavailableReason == .cellular { throw NanoHalt.wifi }
                if turn == 4 { throw NanoHalt.offline }
            }
            try await Task.sleep(for: .seconds(wait)); wait *= 2
        }
        throw NanoHalt.offline
    }

    @concurrent static func sum(_ url: URL) async throws -> String {
        let f = try FileHandle(forReadingFrom: url); defer { try? f.close() }
        var h = SHA256()
        while let d = try autoreleasepool(invoking: { try f.read(upToCount: step) }), !d.isEmpty { try Task.checkCancellation(); h.update(data: d) }
        return h.finalize().map { String(format: "%02x", $0) }.joined()
    }
}

/// 받은 조각을 제자리에 쓰고 표를 고친다.
private actor Bin {
    private var files: [FileHandle] = [], marks: Data
    private let pieces: [NanoFetch.Piece]
    private let sheet: FileHandle
    var left: [Int] { marks.indices.filter { marks[$0] == 0 } }
    var bytes: Int { zip(marks, pieces).reduce(0) { $0 + ($1.0 == 1 ? $1.1.count : 0) } }

    init(_ root: URL, _ parts: [NanoShelf.Part], _ pieces: [NanoFetch.Piece]) throws {
        let fm = FileManager.default
        var m = NanoFetch.marks(root, pieces.count)
        self.pieces = pieces
        for (i, p) in parts.enumerated() {
            let url = root.appending(path: p.path)
            if (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) != p.size {   // 파일이 없으면 표도 믿지 않는다
                fm.createFile(atPath: url.path, contents: nil)
                for (k, x) in pieces.enumerated() where x.part == i { m[k] = 0 }
            }
            let f = try FileHandle(forUpdating: url); try f.truncate(atOffset: UInt64(p.size)); files.append(f)
        }
        marks = m
        try m.write(to: NanoFetch.sheet(root)); sheet = try FileHandle(forUpdating: NanoFetch.sheet(root))
    }
    func put(_ i: Int, _ d: Data) throws {
        let p = pieces[i]
        try files[p.part].seek(toOffset: UInt64(p.at)); try files[p.part].write(contentsOf: d)
        marks[i] = 1
        try sheet.seek(toOffset: UInt64(i)); try sheet.write(contentsOf: Data([1]))
    }
    func close() throws { for f in files { try f.synchronize(); try f.close() }; try sheet.synchronize(); try sheet.close() }
    /// 확인값이 다른 파일은 처음부터 다시 받게 한다.
    static func forget(_ root: URL, _ pieces: [NanoFetch.Piece], _ part: Int) throws {
        var m = NanoFetch.marks(root, pieces.count)
        for (k, x) in pieces.enumerated() where x.part == part { m[k] = 0 }
        try m.write(to: NanoFetch.sheet(root))
    }
}
