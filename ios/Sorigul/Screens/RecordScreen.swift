import SwiftUI

/// 녹음 화면. 열리면 바로 녹음을 시작한다.
struct RecordScreen: View {
    var name: String?
    var folder: String?
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    @Environment(Work.self) private var work
    @State private var rec = Recorder()
    @State private var title = ""
    @State private var memo = ""
    @State private var setup = Work.Setup()
    @State private var refs = RefBox()
    @FocusState private var naming: Bool

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                IconButton("xmark", "녹음 취소") { ask() }
                Spacer()
                IconButton("doc.badge.plus", "자료 첨부") { naming = false; stage.sheet { RefSheet(box: refs) } }
                    .overlay(alignment: .topTrailing) { if !refs.list.isEmpty { Text("\(refs.list.count)").font(.system(size: 10, weight: .bold)).foregroundStyle(.white).frame(minWidth: 16, minHeight: 16).background(Look.blue, in: .circle).offset(x: -6, y: 8).allowsHitTesting(false) } }
                IconButton("slider.horizontal.3", "받아쓰기 설정") { stage.sheet { SetupRows(setup: $setup, height: 48, side: 24).padding(.top, 8).padding(.bottom, 24) } }
            }
            .padding(.horizontal, 4).frame(height: 56)
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 10) {
                    Circle().fill(rec.state == .on ? Look.red : Look.faint).frame(width: 8, height: 8)
                    Text(rec.state == .on ? "녹음 중" : rec.state == .paused ? "일시정지" : "준비 중").face(13, .regular, rec.state == .on ? Look.red : Look.faint)
                    if let n = rec.note { Text(n).face(13, .regular, Look.sub) }
                }
                .frame(height: 18).padding(.horizontal, 16)
                TextField("녹음 제목", text: $title).face(20, .bold).focused($naming).submitLabel(.done).frame(height: 26).padding(.horizontal, 16).padding(.top, 4).padding(.bottom, 19)
                    .onChange(of: title) { if title.count > 164 { title = String(title.prefix(164)) } }
                MemoPad(text: $memo, side: 16)
            }
            .frame(maxWidth: 760).padding(.top, 10)
            bottom
        }
        .background(Look.page.ignoresSafeArea())
        .task {
            let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"
            title = name.map { $0 + " " + f.string(from: .now) } ?? f.string(from: .now) + " 녹음"
            setup = .init(lang: prefs.lang, people: prefs.showPeople, words: prefs.useWords); setup.folder = folder ?? ""
            do { try await rec.start(); UIApplication.shared.isIdleTimerDisabled = true } catch {
                stage.close { stage.dialog { AskBox(title: "녹음을 시작하지 못했어요", message: (error as? Trouble)?.text ?? "잠시 뒤에 다시 해 주세요.", no: "닫기", yes: "설정 열기") { UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) } } }
                return
            }
            if prefs.first("rec") { prefs.done("rec"); stage.sheet { RecordTip() } }
        }
        .onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
    }

    private var bottom: some View {
        HStack(spacing: 0) {
            HStack(spacing: 2.5) { ForEach(rec.levels.indices, id: \.self) { i in Capsule().fill(rec.state == .on ? Look.red : Look.faint).frame(width: 2.5, height: 3 + 17 * rec.levels[i]) } }.frame(width: 28, height: 24).animation(.linear(duration: 0.1), value: rec.levels)
            Text(clock(rec.seconds)).face(16, .medium).monospacedDigit().frame(minWidth: 44, alignment: .leading).padding(.leading, 8).padding(.trailing, 6).accessibilityLabel("녹음 시간").accessibilityValue(clock(rec.seconds))
            IconButton("bookmark", "북마크 추가", color: rec.state == .on ? Look.ink : Look.faint) { rec.marks.append(rec.seconds); UIImpactFeedbackGenerator(style: .light).impactOccurred(); stage.say("\(clock(rec.seconds))에 북마크를 추가했어요") }.disabled(rec.state != .on)
            Spacer()
            if rec.state == .paused {
                Button { rec.resume() } label: { Text("재개").face(15, .medium, Look.red).frame(width: 66, height: 48).hairline(.capsule, Look.red) }.buttonStyle(Pressed())
            } else {
                Button { rec.pause() } label: { Image(systemName: "pause.fill").face(17).frame(width: 48, height: 48).background(Look.note, in: .circle) }.buttonStyle(Pressed()).accessibilityLabel("녹음 일시정지").disabled(rec.state != .on)
            }
            Button { finish() } label: { Text("종료").face(15, .medium, Look.mainInk).frame(width: 66, height: 48).background(Look.main, in: .capsule) }.buttonStyle(Pressed()).accessibilityLabel("녹음 종료").padding(.leading, 8).disabled(rec.state == .idle)
        }
        .frame(height: 48).padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 10).overlay(alignment: .top) { Rectangle().fill(Look.line).frame(height: 0.7) }
    }

    private func ask() {
        guard rec.state != .idle else { stage.close(); return }
        stage.dialog { AskBox(title: "녹음을 취소할까요?", message: "녹음 파일과 적은 메모가 남지 않아요", no: "이어서 녹음", yes: "녹음 취소", tone: .red) { rec.cancel(); stage.close() } }
    }

    private func finish() {
        let marks = rec.marks
        guard rec.seconds >= 1 else { rec.cancel(); stage.close { stage.say("녹음이 너무 짧아서 저장하지 않았어요") }; return }
        guard let url = rec.stop() else { return }
        do {
            let name = title.trimmingCharacters(in: .whitespaces)
            let r = try work.add(sound: url, title: name.isEmpty ? "녹음" : name, kind: .record, memo: memo, marks: marks, setup: setup, move: true)
            if !name.hasSuffix(" 녹음") { r.raw["title_by"] = "user" }
            if !refs.list.isEmpty { r.raw["refs"] = refs.list; library.save(r) }
            nav.go(.record(r)); stage.close()
        } catch { stage.dialog { AskBox(title: "저장하지 못했어요", message: "기기의 저장 공간을 확인해 주세요.\n녹음 파일을 다른 곳에 보내 둘 수 있어요.", no: "닫기", yes: "파일 보내기") { FilePicker.share([url]) } } }
    }
}

private struct RecordTip: View {
    @Environment(Stage.self) private var stage
    @State private var page = 0
    private let pages = [("녹음하면서 메모나 자료를 남겨 보세요", "적어 둔 메모와 넣은 파일은\n요약을 만들 때 함께 참고해요"), ("중요한 순간에는 북마크를 눌러 보세요", "책갈피를 눌러 둔 자리로\n나중에 바로 갈 수 있어요")]
    var body: some View {
        VStack(spacing: 0) {
            Mini(page: page).frame(width: 312, height: 215).id(page).transition(.opacity)
            HStack(spacing: 6) { ForEach(0..<2, id: \.self) { i in Capsule().fill(i == page ? Look.ink : Look.off).frame(width: i == page ? 20 : 6, height: 6) } }.padding(.top, 16)
            Text(pages[page].0).face(18, .semibold).frame(height: 28).padding(.top, 22)
            Text(pages[page].1).face(16, .regular, Look.sub).multilineTextAlignment(.center).lineSpacing(5).frame(minHeight: 48).padding(.top, 4)
            PillButton(title: page == 0 ? "다음" : "시작하기", tone: .main) { if page == 0 { withAnimation(.easeInOut(duration: 0.25)) { page = 1 } } else { stage.close() } }.padding(.top, 40)
        }
        .frame(maxWidth: .infinity).padding(.horizontal, 24).padding(.top, 13).padding(.bottom, 24)
    }

    /// 녹음 화면을 작게 그린 그림
    private struct Mini: View {
        let page: Int
        private let ink = Color(hex: 0x23262B), pale = Color(hex: 0xB9BEC7), leaf = Color(hex: 0x2F9E63)
        var body: some View {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 18) {
                    Image(systemName: "xmark").font(.system(size: 14)); Spacer()
                    Image(systemName: "doc.badge.plus").font(.system(size: 15)).overlay(alignment: .topTrailing) { if page == 0 { Text("1").font(.system(size: 9, weight: .bold)).foregroundStyle(.white).frame(width: 14, height: 14).background(leaf, in: .circle).offset(x: 8, y: -7) } }
                    Image(systemName: "slider.horizontal.3").font(.system(size: 15))
                }
                HStack(spacing: 6) { Circle().fill(Look.red).frame(width: 7, height: 7); Text("녹음 중").font(.system(size: 13)).foregroundStyle(Look.red) }.padding(.top, 20)
                Text("동아리 회의").font(.system(size: 18, weight: .semibold)).padding(.top, 6)
                if page == 0 {
                    HStack(spacing: 14) { ForEach(["arrow.uturn.backward", "arrow.uturn.forward", "list.bullet", "list.number"], id: \.self) { Image(systemName: $0).font(.system(size: 13)) } }.foregroundStyle(pale).padding(.top, 22)
                    Rectangle().fill(Color(hex: 0xE4E6EB)).frame(height: 1).padding(.top, 8)
                    Text("간식은 누가 살지 정하기").font(.system(size: 14)).padding(.top, 14)
                } else {
                    Spacer()
                    HStack(spacing: 8) {
                        HStack(spacing: 2.5) { ForEach([6, 14, 9, 17, 11], id: \.self) { h in Capsule().fill(Look.red).frame(width: 2.5, height: h) } }
                        Text("12:34").font(.system(size: 15, weight: .medium)).monospacedDigit()
                        Image(systemName: "bookmark.fill").font(.system(size: 17)).foregroundStyle(leaf).frame(width: 38, height: 38).background(leaf.opacity(0.16), in: .circle)
                        Spacer()
                        Text("종료").font(.system(size: 13, weight: .medium)).foregroundStyle(.white).frame(width: 52, height: 36).background(ink, in: .capsule)
                    }
                    .padding(.bottom, 4)
                }
                Spacer(minLength: 0)
            }
            .foregroundStyle(ink).padding(.horizontal, 22).padding(.top, 24).padding(.bottom, 12).frame(width: 292, height: 204, alignment: .top)
            .background(.white, in: UnevenRoundedRectangle(topLeadingRadius: 12, topTrailingRadius: 12)).frame(width: 312, height: 215, alignment: .bottom)
            .background(Color(hex: 0xDDF1E4)).clipShape(.rect(cornerRadius: 12)).environment(\.colorScheme, .light).accessibilityHidden(true)
        }
    }
}

/// 소리 파일을 고른 뒤의 설정 판
struct SoundSetup: View {
    let url: URL
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Prefs.self) private var prefs
    @Environment(Work.self) private var work
    @State private var setup = Work.Setup()
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 12) { ToolMark(tool: "file", size: 22); Text(url.lastPathComponent).face(15, .medium).lineLimit(2); Spacer() }.padding(16).background(Look.well, in: .rect(cornerRadius: 16)).padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 10)
            SetupRows(setup: $setup, height: 48, side: 24)
            PillButton(title: "받아쓰기") {
                do { let r = try work.add(sound: url, title: url.deletingPathExtension().lastPathComponent, kind: .file, setup: setup, move: false); stage.close { nav.go(.record(r)) } } catch { stage.say("파일을 가져오지 못했어요. 저장 공간을 확인해 주세요") }
            }
            .padding(.horizontal, 16).padding(.top, 16)
        }
        .padding(.bottom, 24).onAppear { setup = .init(lang: prefs.lang, people: prefs.showPeople, words: prefs.useWords) }
    }
}
