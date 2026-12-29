import AVFoundation
import SwiftUI

/// 받아쓰려고 고른 소리·영상 파일들
@MainActor @Observable final class Upload: Hashable {
    struct Item: Identifiable { let id = UUID(); let url: URL; let size: Int; var length: Double? }
    static let most = 5
    private(set) var items: [Item] = []

    init(_ urls: [URL]) { add(urls) }
    nonisolated static func == (a: Upload, b: Upload) -> Bool { a === b }
    nonisolated func hash(into h: inout Hasher) { h.combine(ObjectIdentifier(self)) }

    /// 다섯 개가 넘으면 넘는 만큼은 넣지 않고 false 를 돌려준다.
    @discardableResult func add(_ urls: [URL]) -> Bool {
        let room = max(0, Upload.most - items.count)
        for u in urls.prefix(room) {
            let item = Item(url: u, size: (try? u.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
            items.append(item)
            Task {
                let t = (try? await AVURLAsset(url: u).load(.duration).seconds) ?? 0
                if let i = items.firstIndex(where: { $0.id == item.id }) { items[i].length = t.isFinite ? t : 0 }
            }
        }
        return urls.count <= room
    }
    func remove(_ item: Item) { items.removeAll { $0.id == item.id } }
}

struct UploadView: View {
    let upload: Upload
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    @Environment(Work.self) private var work
    @State private var setup: Work.Setup?

    var body: some View {
        VStack(spacing: 0) {
            Header(title: "파일 업로드") { IconButton("info.circle", "업로드할 수 있는 파일") { stage.sheet { Kinds() } } }
            ScrollView {
                VStack(spacing: 0) {
                    VStack(spacing: 8) {
                        ForEach(upload.items) { card($0) }
                        if upload.items.count < Upload.most {
                            PillButton(title: "파일 추가", tone: .line, height: 44) { Start(stage: stage, nav: nav, library: library, prefs: prefs, work: work).pickSound(into: upload) }
                        }
                    }
                    .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 24)
                    Rectangle().fill(Look.ground).frame(height: 10)
                    SetupRows(setup: Binding { setup ?? fresh } set: { setup = $0 }).padding(.top, 16)
                }
            }
            PillButton(title: "받아쓰기", on: !upload.items.isEmpty, action: go).foot()
        }
        .background(Look.page.ignoresSafeArea())
    }

    private var fresh: Work.Setup { .init(lang: prefs.lang, people: prefs.showPeople, words: prefs.useWords) }

    private func card(_ item: Upload.Item) -> some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 4) {
                Text(item.url.lastPathComponent).face(15, .medium).lineLimit(1)
                HStack(spacing: 6) {
                    if let t = item.length, t > 0 { Text(t < 60 ? "\(max(1, Int(t.rounded())))초" : t < 3600 ? "\(Int(t / 60))분" : "\(Int(t / 3600))시간 \(Int(t / 60) % 60)분"); Rectangle().fill(Look.line).frame(width: 1, height: 10) }
                    Text(Upload.weight(item.size))
                }
                .face(13, .regular, Look.sub)
            }
            .padding(.leading, 16)
            Spacer(minLength: 8)
            Button { withAnimation(.easeInOut(duration: 0.2)) { upload.remove(item) } } label: { Pic("xmark").face(15).frame(width: 44, height: 44).contentShape(.rect) }.buttonStyle(.plain).padding(.trailing, 4).accessibilityLabel("\(item.url.lastPathComponent) 빼기")
        }
        .frame(height: 64).background(Look.well, in: .rect(cornerRadius: 12))
    }

    /// 있던 화면으로 돌아가고, 받아쓰기는 뒤에서 이어진다.
    private func go() {
        for item in upload.items {
            do { _ = try work.add(sound: item.url, title: item.url.lastPathComponent, kind: .file, setup: setup ?? fresh, move: true) }
            catch { stage.say("파일을 가져오지 못했어요. 저장 공간을 확인해 주세요"); return }
            upload.remove(item)
        }
        nav.back(); stage.say(Work.begun)
    }

    private struct Kinds: View {
        var body: some View {
            VStack(alignment: .leading, spacing: 0) {
                Text("업로드할 수 있는 파일").face(18, .semibold).frame(maxWidth: .infinity).frame(height: 28).padding(.top, 16).padding(.bottom, 16)
                Notes(lines: ["한 번에 \(Upload.most)개까지 넣을 수 있어요", "고른 파일은 앱 안에 따로 담아요. 저장 공간을 확인해 주세요"], size: 14, fill: .clear, tint: Look.ink, pad: 0).padding(.horizontal, 8).padding(.bottom, 16)
                kind("speaker.wave.2", "오디오", "m4a, mp3, wav, aac, aiff, caf, flac")
                kind("video", "비디오", "mp4, mov, m4v").padding(.top, 8)
            }
            .padding(.bottom, 24)
        }
        private func kind(_ icon: String, _ name: String, _ list: String) -> some View {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) { Pic(icon).face(15).frame(width: 22); Text(name).face(15, .semibold) }
                Text(list).face(14, .regular, Look.sub)
            }
            .padding(16).frame(maxWidth: .infinity, alignment: .leading).background(Look.well, in: .rect(cornerRadius: 12)).padding(.horizontal, 24)
        }
    }
}

extension Upload {
    static func weight(_ bytes: Int) -> String { bytes < 1 << 20 ? String(format: "%.1fKB", Double(bytes) / 1024) : String(format: "%.1fMB", Double(bytes) / 1048576) }
}
