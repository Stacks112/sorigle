import UserNotifications
import EventKit
import PhotosUI
import SwiftUI
import Vision

// MARK: 시간표
private let days = ["월", "화", "수", "목", "금", "토", "일"]
/// 수업 색 열네 가지. 어두운 화면에서는 가라앉은 색, 밝은 화면에서는 엷은 색이다.
private let colors: [(dark: UInt32, light: UInt32)] = [
    (0x59221F, 0xFFD9D6), (0x5F2E20, 0xFFDFD3), (0x5B371D, 0xFFE5CC), (0x4B3F05, 0xFBEFB0), (0x1C4620, 0xD3F2D6), (0x163820, 0xCDEBD8), (0x113D58, 0xCDEBFB),
    (0x0A2C5A, 0xD2E3FF), (0x263061, 0xDDE1FD), (0x39205A, 0xE9DCFB), (0x5A1F4B, 0xFBD9F0), (0x4E3928, 0xF1E3D6), (0x353446, 0xE5E4EE), (0x253849, 0xDCE7F0),
]
private func paint(_ i: Int) -> Color { let c = colors[((i % colors.count) + colors.count) % colors.count]; return Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: c.dark) : UIColor(hex: c.light) }) }
private func hour(_ m: Int) -> String { "\(m < 720 ? "오전" : "오후") \((m / 60 + 11) % 12 + 1):" + String(format: "%02d", m % 60) }

struct Lessons: View {
    @Environment(Nav.self) private var nav
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    @Environment(\.scenePhase) private var phase
    @State private var quiet = false
    var body: some View {
        VStack(spacing: 0) {
            Header(title: "시간표", center: false) {
                if !library.lessons.isEmpty {
                    IconButton("calendar.badge.plus", "수업 추가", action: add)
                    IconButton("more", "더보기") { stage.sheet { SheetRow(icon: "trash", title: "수업 전체 삭제", tint: Look.red) { stage.close { stage.dialog { DropLessons(ids: library.lessons.map(\.id)) } } }.padding(.top, 8).padding(.bottom, 24) } }
                }
            }
            if library.lessons.isEmpty {
                VStack(spacing: 0) {
                    Pic("alarm.fill").font(.system(size: 29)).foregroundStyle(Color(hex: 0xE5554C)).frame(height: 36)
                    Text("시간표를 추가해 볼까요?").face(16, .medium).frame(height: 24).padding(.top, 16)
                    Notes(lines: ["수업을 넣으면 같은 이름의 폴더가 생겨요", "수업 시작 1분 전에 녹음 알림을 보내 드려요", "알림을 누르면 수업 이름과 폴더로 바로 녹음해요"], fill: Look.well, gap: 4, pad: 16, round: 16).padding(.top, 16)
                    PillButton(title: "시간표 추가하기", tone: .line, height: 44, wide: false, action: add).padding(.top, 24)
                }
                .padding(.horizontal, 16).frame(maxWidth: .infinity, maxHeight: .infinity).padding(.bottom, 56)
            } else {
                if quiet {
                    Button { UIApplication.shared.open(URL(string: UIApplication.openNotificationSettingsURLString)!) } label: {
                        HStack(spacing: 12) {
                            Pic("bell.slash").face(17).frame(width: 36, height: 36).background(Look.note, in: .circle)
                            Text("기기 알림이 꺼져 있어요.\n켜 두면 수업 전에 알려 드려요.").face(13).lineSpacing(4).multilineTextAlignment(.leading)
                            Spacer()
                            Pic("chevron.right").face(13, .medium, Look.faint)
                        }
                        .padding(.leading, 16).padding(.trailing, 22).frame(height: 64).background(Look.well, in: .rect(cornerRadius: 14)).contentShape(.rect)
                    }
                    .buttonStyle(Pressed()).padding(.horizontal, 18).padding(.top, 4).padding(.bottom, 8)
                }
                table
            }
        }
        .background(Look.page.ignoresSafeArea())
        .task(id: phase) { quiet = await !Bell.allowed() }
    }
    private func add() { stage.sheet { AddLesson() } }

    private var table: some View {
        let slots = library.lessons.flatMap { l in l.slots.map { (l, $0) } }
        let from = min(9, slots.map { $0.1.start / 60 }.min() ?? 9), to = max(19, slots.map { ($0.1.end + 59) / 60 }.max() ?? 19)
        let last = max(4, slots.map(\.1.day).max() ?? 4), high: CGFloat = 48, line = Rectangle().fill(Look.line.opacity(0.7))
        return ScrollView {
            HStack(alignment: .top, spacing: 0) {
                VStack(spacing: 0) {
                    Color.clear.frame(height: 20)
                    ForEach(from..<to, id: \.self) { h in Text("\((h + 11) % 12 + 1)").face(11).padding(.top, 5).frame(width: 20, height: high, alignment: .top).overlay(alignment: .top) { line.frame(height: 1) } }
                }
                .frame(width: 20).background(Look.well)
                ForEach(0...last, id: \.self) { d in
                    VStack(spacing: 0) {
                        Text(days[d]).face(11).frame(maxWidth: .infinity).frame(height: 20).background(Look.well)
                        ZStack(alignment: .top) {
                            VStack(spacing: 0) { ForEach(from..<to, id: \.self) { _ in Color.clear.frame(height: high).overlay(alignment: .top) { line.frame(height: 1) } } }
                            ForEach(Array(slots.enumerated()).filter { $0.element.1.day == d }, id: \.offset) { _, x in
                                let (l, s) = x
                                Button { stage.sheet { LessonMenu(lesson: l) } } label: {
                                    VStack(alignment: .leading, spacing: 2) { Text(l.name).face(11, .medium).lineLimit(2); if !l.room.isEmpty { Text(l.room).face(10, .regular, Look.sub).lineLimit(1) } }
                                        .padding(.horizontal, 5).padding(.top, 5).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).background(paint(l.color))
                                        .overlay(alignment: .bottomTrailing) { if l.remind { Pic("alarm").face(9).frame(width: 15, height: 15).background(Look.page, in: .circle).padding(4) } }
                                        .contentShape(.rect)
                                }
                                .buttonStyle(Pressed()).accessibilityLabel(l.name).frame(height: max(20, CGFloat(s.end - s.start) / 60 * high)).offset(y: CGFloat(s.start - from * 60) / 60 * high)
                            }
                        }
                    }
                    .overlay(alignment: .leading) { line.frame(width: 1) }
                }
            }
            .clipShape(.rect(cornerRadius: 8)).overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Look.line.opacity(0.7), lineWidth: 1))
            .padding(.horizontal, 18).padding(.top, 4).padding(.bottom, 60)
        }
    }
}

/// 수업을 지울지 묻는 창
private struct DropLessons: View {
    let ids: [String]
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    var body: some View {
        AskBox(title: ids.count == 1 ? "수업을 삭제할까요?" : "수업을 모두 삭제할까요?", message: "수업을 삭제해도 수업 폴더는 삭제되지 않아요", yes: "삭제", tone: .red) {
            library.lessons.removeAll { ids.contains($0.id) }
            Bell.lessons(library.lessons, on: prefs.notifyLesson)
            stage.say("수업을 삭제했어요")
        }
    }
}

/// 시간표를 손으로 넣을지, 사진에서 읽을지 고르는 판
private struct AddLesson: View {
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    var body: some View {
        VStack(spacing: 0) {
            SheetRow(icon: "plus.circle", title: "직접 추가") { stage.close { nav.go(.newLesson(nil)) } }
            SheetRow(icon: "photo.badge.plus", title: "이미지로 추가") {
                stage.close {
                    guard AI.place != .none else { stage.dialog { AskBox(title: "AI가 필요해요", message: "시간표 사진을 읽으려면 AI가 필요해요.\n구글의 무료 키를 넣어 주세요.", yes: "키 넣기") { nav.go(.ai) } }; return }
                    let go = { PhotoPicker.shared.open { image in read(image) } }
                    if [.google, .ours].contains(AI.place), prefs.first("photo") { stage.dialog { AskBox(title: "사진을 구글에 보내요", message: "고른 시간표 사진 한 장이\n\(AI.place == .ours ? "소리글 서버를 거쳐 구글 AI로 가요" : "내가 넣은 키로 구글에 보내져요").\n사진에 이름이나 학번이 있으면 가리고 넣어 주세요.", yes: "사진 고르기") { prefs.done("photo"); go() } } } else { go() }
                }
            }
        }
        .padding(.top, 8).padding(.bottom, 24)
    }
    private func read(_ image: UIImage) {
        stage.say("시간표를 읽고 있어요", stay: true)
        Task {
            do {
                let found = try await Lesson.read(image)
                library.lessons += found.enumerated().map { i, l in var l = l; l.color = (library.lessons.count + i) % colors.count; return l }
                found.forEach { library.folder(for: $0) }
                prefs.notifyLesson = await Bell.ask(stage); Bell.lessons(library.lessons, on: prefs.notifyLesson)
                stage.say("수업 \(found.count)개를 넣었어요")
            } catch { stage.say((error as? Trouble)?.text ?? "사진에서 시간표를 읽지 못했어요") }
        }
    }
}

/// 애플의 사진 고르는 창. 고른 사진 한 장만 앱에 들어온다.
@MainActor final class PhotoPicker: NSObject, PHPickerViewControllerDelegate {
    static let shared = PhotoPicker()
    private var done: ((UIImage) -> Void)?
    func open(done: @escaping (UIImage) -> Void) {
        self.done = done
        var c = PHPickerConfiguration(); c.filter = .images; c.selectionLimit = 1
        let v = PHPickerViewController(configuration: c); v.delegate = self
        FilePicker.top?.present(v, animated: true)
    }
    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let p = results.first?.itemProvider, p.canLoadObject(ofClass: UIImage.self) else { return }
        p.loadObject(ofClass: UIImage.self) { image, _ in
            guard let image = image as? UIImage else { return }
            Task { @MainActor in self.done?(image); self.done = nil }
        }
    }
}

extension Lesson {
    /// 시간표 사진을 읽는다. 구글 키가 있으면 사진을 보내고, 없으면 기기 안에서 글자만 뽑아 기기의 AI에 묻는다.
    static func read(_ image: UIImage) async throws -> [Lesson] {
        let side = max(image.size.width, image.size.height), k = min(1, 1600 / max(1, side)), size = CGSize(width: image.size.width * k, height: image.size.height * k)
        let form = UIGraphicsImageRendererFormat(); form.scale = 1
        let small = UIGraphicsImageRenderer(size: size, format: form).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        let rule = "수업마다 한 줄씩 이렇게만 쓰세요. 같은 수업이 여러 요일이면 줄을 나누세요. 없는 것은 지어내지 마세요.\n수업: 이름 | 요일(월~일 한 글자) | 시작(24시간 HH:MM) | 끝(HH:MM) | 강의실(없으면 없음)"
        let answer: String
        if [.google, .ours].contains(AI.place) { answer = try await AI.shared.ask("이 시간표 사진에 적힌 수업을 모두 옮겨 적으세요.\n" + rule, system: "당신은 시간표 사진을 읽어 옮겨 적는 사람입니다.", image: small.jpegData(compressionQuality: 0.8)) }
        else {
            guard let cg = small.cgImage else { throw Trouble("이 사진을 열지 못했어요") }
            let ask = VNRecognizeTextRequest(); ask.recognitionLanguages = ["ko-KR", "en-US"]; ask.recognitionLevel = .accurate
            try VNImageRequestHandler(cgImage: cg).perform([ask])
            let words = (ask.results ?? []).compactMap { o in o.topCandidates(1).first.map { "(가로 \(Int(o.boundingBox.midX * 100)), 세로 \(Int((1 - o.boundingBox.midY) * 100))) \($0.string)" } }
            guard !words.isEmpty else { throw Trouble("사진에서 글자를 찾지 못했어요") }
            answer = try await AI.shared.ask("시간표 사진에서 읽은 글자와 그 자리입니다. 위에 적힌 요일과 왼쪽에 적힌 시각에 맞춰 수업을 옮겨 적으세요.\n" + rule + "\n\n" + words.joined(separator: "\n"), system: "당신은 시간표를 옮겨 적는 사람입니다.")
        }
        let list = parse(answer)
        guard !list.isEmpty else { throw Trouble("사진에서 시간표를 읽지 못했어요") }
        return list
    }

    static func parse(_ text: String) -> [Lesson] {
        func minutes(_ s: String) -> Int? { let p = s.split(separator: ":").compactMap { Int($0.trimmingCharacters(in: .whitespaces)) }; return p.count == 2 && (0..<24).contains(p[0]) && (0..<60).contains(p[1]) ? p[0] * 60 + p[1] : nil }
        var out: [Lesson] = []
        for line in text.split(separator: "\n") {
            guard let at = line.range(of: "수업:") else { continue }
            let p = line[at.upperBound...].split(separator: "|", omittingEmptySubsequences: false).map { $0.trimmingCharacters(in: .whitespaces) }
            guard p.count >= 4, !p[0].isEmpty, let day = days.firstIndex(of: String(p[1].prefix(1))), let a = minutes(p[2]), let b = minutes(p[3]), b > a else { continue }
            let slot = Slot(day: day, start: a, end: b), room = p.count > 4 && p[4] != "없음" ? p[4] : ""
            if let i = out.firstIndex(where: { $0.name == p[0] }) { if !out[i].slots.contains(slot) { out[i].slots.append(slot) } }
            else { out.append(Lesson(name: String(p[0].prefix(40)), slots: [slot], room: room)) }
        }
        return out
    }
}

private struct LessonMenu: View {
    let lesson: Lesson
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 4) { Text(lesson.name).face(16, .semibold).frame(minHeight: 24); ForEach(lesson.slots, id: \.self) { s in Text("\(days[s.day])요일 \(hour(s.start)) ~ \(hour(s.end))").face(14, .regular, Look.sub).frame(height: 20) } }.padding(.horizontal, 24).padding(.top, 8).padding(.bottom, 16)
            Divide()
            SheetRow(icon: lesson.remind ? "bell.slash" : "bell", title: lesson.remind ? "알림 끄기" : "알림 켜기") {
                if let i = library.lessons.firstIndex(where: { $0.id == lesson.id }) { library.lessons[i].remind.toggle() }
                Bell.lessons(library.lessons, on: prefs.notifyLesson); stage.close(); stage.say(lesson.remind ? "수업 알림을 껐어요" : "수업 알림을 켰어요")
            }
            .padding(.top, 12)
            SheetRow(icon: "folder", title: "폴더로 이동") { library.folder(for: lesson); stage.close { nav.go(.boards(.folder(lesson.name))) } }
            SheetRow(icon: "pencil", title: "수업 정보 수정") { stage.close { nav.go(.newLesson(lesson)) } }
            SheetRow(icon: "trash", title: "삭제", tint: Look.red) { stage.close { stage.dialog { DropLessons(ids: [lesson.id]) } } }
        }
        .padding(.bottom, 24)
    }
}

struct NewLesson: View {
    let old: Lesson?
    @Environment(Nav.self) private var nav
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    @State private var l = Lesson(slots: [.init(start: -1, end: -1)])
    @FocusState private var naming: Bool
    private var ready: Bool {
        !l.name.trimmingCharacters(in: .whitespaces).isEmpty && l.slots.allSatisfy { $0.start >= 0 && $0.end > $0.start }
            && !l.slots.indices.contains { i in l.slots[..<i].contains { $0.day == l.slots[i].day && $0.start < l.slots[i].end && l.slots[i].start < $0.end } }
    }
    var body: some View {
        VStack(spacing: 0) {
            Header(old == nil ? "수업 추가" : "수업 정보 수정")
            ScrollView {
                VStack(spacing: 0) {
                    line(56, 0) { Button { naming = false; stage.sheet { ColorSheet(color: $l.color) } } label: { Circle().fill(paint(l.color)).frame(width: 20, height: 20).frame(width: 48, height: 48).contentShape(.rect) }.buttonStyle(Pressed()).accessibilityLabel("수업 색상") } content: {
                        TextField("", text: $l.name, prompt: Text("수업 이름을 입력해 주세요").foregroundStyle(Look.faint)).face(16).focused($naming)
                        if naming, !l.name.isEmpty { Button { l.name = "" } label: { Pic("xmark.circle.fill").face(16, .regular, Look.faint) }.buttonStyle(.plain).padding(.trailing, 4).accessibilityLabel("텍스트 지우기") }
                    }
                    line { mark("alarm") } content: { Text("수업 1분 전 알림").face(16); Spacer(); Switch("수업 1분 전 알림", on: $l.remind, tint: Look.blue).padding(.trailing, -1) }
                    ForEach(l.slots.indices, id: \.self) { i in
                        line {
                            if l.slots.count > 1 { Button { l.slots.remove(at: i) } label: { Pic("minus.circle.fill").font(.system(size: 19)).symbolRenderingMode(.palette).foregroundStyle(Look.page, Look.red).frame(width: 48, height: 48).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("삭제") }
                            else { mark("calendar") }
                        } content: {
                            Button { naming = false; stage.sheet(grip: false) { DayWheel(day: $l.slots[i].day) } } label: { HStack(spacing: 7) { Text(days[l.slots[i].day] + "요일").face(16); Pic("chevron.down").face(12, .light, Look.faint) }.frame(height: 40).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("요일").accessibilityValue(days[l.slots[i].day] + "요일")
                            Spacer()
                            HStack(spacing: 0) { time(i, true); Rectangle().fill(Look.off).frame(width: 9.5, height: 1).offset(y: -1).frame(width: 12); time(i, false) }.padding(.trailing, -8)
                        }
                    }
                    line { mark("") } content: { Button { l.slots.append(.init(day: l.slots.last?.day ?? 0, start: -1, end: -1)) } label: { Text("시간 추가").face(16, .regular, Look.faint).frame(maxWidth: .infinity, minHeight: 40, alignment: .leading).contentShape(.rect) }.buttonStyle(.plain) }
                    line { mark("pin") } content: { TextField("", text: $l.room, prompt: Text("강의실을 입력해 주세요").foregroundStyle(Look.faint)).face(16) }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            PillButton(title: "완료", on: ready) {
                l.name = l.name.trimmingCharacters(in: .whitespaces)
                if let i = library.lessons.firstIndex(where: { $0.id == l.id }) { library.lessons[i] = l } else { library.lessons.append(l) }
                library.folder(for: l)
                nav.back(); stage.say(old == nil ? "수업을 추가했어요" : "수업을 고쳤어요")
                if l.remind { Task { prefs.notifyLesson = await Bell.ask(stage); Bell.lessons(library.lessons, on: prefs.notifyLesson) } } else { Bell.lessons(library.lessons, on: prefs.notifyLesson) }
            }
            .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 24)
        }
        .background(Look.page.ignoresSafeArea()).onAppear { if let old { l = old } else if l.color == 0 { l.color = 9 } }
    }
    @ViewBuilder private func mark(_ n: String) -> some View { if n.isEmpty { Color.clear.frame(width: 48, height: 48) } else { Pic(n).face(18).frame(width: 48, height: 48) } }
    /// 칸 높이 48, 아래 선. 칸과 칸 사이는 12
    private func line(_ x: CGFloat = 64, _ top: CGFloat = 12, @ViewBuilder icon: () -> some View, @ViewBuilder content: () -> some View) -> some View {
        HStack(spacing: 0) { icon(); HStack(spacing: 8) { content() }.frame(maxWidth: .infinity, minHeight: 48, alignment: .leading).overlay(alignment: .bottom) { Rectangle().fill(Look.line).frame(height: 1) }.padding(.leading, x - 56) }.padding(.leading, 8).padding(.trailing, 16).padding(.top, top)
    }
    private func time(_ i: Int, _ first: Bool) -> some View {
        let s = l.slots[i], v = first ? s.start : s.end, shown = v >= 0 ? v : first ? 540 : s.start >= 0 ? min(1435, s.start + 60) : 600
        return Button { naming = false; stage.sheet(grip: false) { TimeWheel(title: first ? "시작 시간을 입력해 주세요" : "종료 시간을 입력해 주세요", at: shown) { m in if first { l.slots[i].start = m } else { l.slots[i].end = m } } } } label: { Text(hour(shown)).face(16, .regular, v < 0 ? Look.faint : first || s.start < 0 || v > s.start ? Look.ink : Look.red).frame(width: 87, height: 40).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel(first ? "시작 시간" : "종료 시간").accessibilityValue(hour(shown))
    }
}

/// 요일을 돌려 고르는 판
private struct DayWheel: View {
    @Binding var day: Int
    @State private var mine = 0
    @Environment(Stage.self) private var stage
    var body: some View {
        VStack(spacing: 24) {
            Picker("요일", selection: $mine) { ForEach(0..<7, id: \.self) { Text(days[$0] + "요일").font(Look.font(23)) } }.pickerStyle(.wheel).frame(height: 216)
            PillButton(title: "확인") { day = mine; stage.close() }
        }
        .padding(.horizontal, 24).padding(.bottom, 24).onAppear { mine = day }
    }
}

/// 시각을 5분 단위로 돌려 고르는 판
private struct TimeWheel: View {
    let title: String
    @State var at: Int
    let done: (Int) -> Void
    @Environment(Stage.self) private var stage
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).face(18, .semibold).frame(height: 28).padding(.top, 12).padding(.bottom, 12)
            Clock(at: $at).frame(maxWidth: .infinity).frame(height: 216)
            PillButton(title: "확인") { done(at); stage.close() }.padding(.top, 24)
        }
        .padding(.horizontal, 24).padding(.bottom, 24)
    }
    private struct Clock: UIViewRepresentable {
        @Binding var at: Int
        func makeCoordinator() -> Hand { Hand(self) }
        func makeUIView(context: Context) -> UIDatePicker {
            let v = UIDatePicker()
            v.datePickerMode = .time; v.preferredDatePickerStyle = .wheels; v.minuteInterval = 5; v.locale = Locale(identifier: "ko_KR")
            v.date = Calendar.current.date(bySettingHour: at / 60, minute: at % 60 / 5 * 5, second: 0, of: .now) ?? .now
            v.addTarget(context.coordinator, action: #selector(Hand.turn), for: .valueChanged)
            return v
        }
        func updateUIView(_ v: UIDatePicker, context: Context) { context.coordinator.clock = self }
        func sizeThatFits(_ p: ProposedViewSize, uiView: UIDatePicker, context: Context) -> CGSize? { p.replacingUnspecifiedDimensions(by: CGSize(width: 320, height: 216)) }
        @MainActor final class Hand: NSObject {
            var clock: Clock
            init(_ c: Clock) { clock = c }
            @objc func turn(_ v: UIDatePicker) { let c = Calendar.current.dateComponents([.hour, .minute], from: v.date); clock.at = c.hour! * 60 + c.minute! }
        }
    }
}

private struct ColorSheet: View {
    @Binding var color: Int
    @State private var mine = 0
    @Environment(Stage.self) private var stage
    var body: some View {
        VStack(spacing: 0) {
            LazyVGrid(columns: Array(repeating: GridItem(.fixed(44), spacing: 2), count: 7), spacing: 2) {
                ForEach(colors.indices, id: \.self) { i in
                    Button { mine = i } label: { Circle().fill(paint(i)).frame(width: 30, height: 30).overlay { if mine == i { Pic("checkmark").face(12, .medium) } }.frame(width: 44, height: 44).contentShape(.rect) }.buttonStyle(Pressed()).accessibilityLabel("색상 \(i + 1)").accessibilityAddTraits(mine == i ? .isSelected : [])
                }
            }
            PillButton(title: "확인") { color = mine; stage.close() }.padding(.top, 24)
        }
        .padding(.horizontal, 24).padding(.top, 8).padding(.bottom, 24).onAppear { mine = color }
    }
}

// MARK: 캘린더
@MainActor enum Agenda {
    static let store = EKEventStore()
    /// 일정 알림을 눌렀을 때 그 일정의 이름. 알림 이름표는 event-시작한 때-일정 번호
    static func title(_ id: String) -> String { store.event(withIdentifier: String(id.dropFirst(6).drop { $0 != "-" }.dropFirst()))?.title ?? "일정" }
    static var allowed: Bool { EKEventStore.authorizationStatus(for: .event) == .fullAccess }
    static func events() -> [EKEvent] {
        guard allowed else { return [] }
        let start = Calendar.current.startOfDay(for: .now)
        return store.events(matching: store.predicateForEvents(withStart: start, end: start + 14 * 86400, calendars: nil)).sorted { $0.startDate < $1.startDate }
    }
}

struct CalendarView: View {
    @Environment(Nav.self) private var nav
    @Environment(Stage.self) private var stage
    @Environment(Prefs.self) private var prefs
    @State private var on = Agenda.allowed
    @State private var events: [EKEvent] = []
    var body: some View {
        VStack(spacing: 0) {
            Header(title: "캘린더") { IconButton("gearshape", "알림 설정") { nav.go(.noticeSetup) } }
            if !on { Empty(icon: "calendar.page", title: "캘린더 연결", detail: "일정이 시작되기 전에 알려 드리고\n그 이름으로 바로 녹음해요", button: "캘린더 연결하기", low: 56) { Task { if (try? await Agenda.store.requestFullAccessToEvents()) == true { on = true; events = Agenda.events(); prefs.notifyAgenda = (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) == true; Bell.agenda(on: prefs.notifyAgenda) } else { stage.dialog { AskBox(title: "캘린더를 볼 수 없어요", message: "기기 설정에서 소리글의 캘린더를 허용해 주세요.", yes: "기기 설정") { UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) } } } } } }
            else if events.isEmpty { Empty(icon: "calendar", title: "앞으로 두 주 동안 일정이 없어요", low: 56) }
            else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 8) {
                        ForEach(Array(events.enumerated()), id: \.offset) { i, e in
                            if i == 0 || !Calendar.current.isDate(events[i - 1].startDate, inSameDayAs: e.startDate) { Text(e.startDate.formatted(.dateTime.month().day().weekday(.wide).locale(Locale(identifier: "ko_KR")))).face(14, .regular, Look.sub).padding(.top, i == 0 ? 4 : 18) }
                            HStack(spacing: 12) {
                                Capsule().fill(Color(cgColor: e.calendar.cgColor)).frame(width: 4, height: 36)
                                VStack(alignment: .leading, spacing: 5) { Text(e.title ?? "일정").face(15, .medium).lineLimit(1); Text(e.isAllDay ? "하루 종일" : e.startDate.formatted(.dateTime.hour().minute().locale(Locale(identifier: "ko_KR"))) + " - " + e.endDate.formatted(.dateTime.hour().minute().locale(Locale(identifier: "ko_KR")))).face(13, .regular, Look.sub) }
                                Spacer()
                                PillButton(title: "녹음", icon: "mic", tone: .line, height: 32, wide: false) { let t = e.title ?? "일정"; stage.cover { RecordScreen(name: t) } }
                            }
                            .padding(.horizontal, 14).frame(height: 68).background(Look.card, in: .rect(cornerRadius: 16))
                        }
                    }
                    .padding(16).padding(.bottom, 40)
                }
            }
        }
        .background(Look.page.ignoresSafeArea()).onAppear { on = Agenda.allowed; events = Agenda.events() }
    }
}
