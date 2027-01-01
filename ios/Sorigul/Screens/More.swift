import NanoKit
import SwiftUI
import UserNotifications

struct MoreTab: View {
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Prefs.self) private var prefs
    @Environment(Library.self) private var library
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Button { nav.go(.space) } label: {
                    HStack(spacing: 14) {
                        VStack(alignment: .leading, spacing: 0) {
                            HStack(spacing: 8) { Text(prefs.space).face(20, .semibold).lineLimit(1); Text(AI.place == .none ? "AI 키 없음" : AI.name).font(Look.font(11, .medium)).foregroundStyle(Color(hex: 0x1B6B43)).padding(.horizontal, 7).frame(height: 20).background(Color(hex: 0xD9F2E4), in: .capsule) }.frame(height: 28)
                            Text("보드 \(library.boards.count)개 · 폴더 \(library.folders.count + 1)개").face(14).frame(height: 20).padding(.top, 4)
                            HStack(spacing: 4) { Pic("iphone.gen3").font(.system(size: 11)).frame(width: 16); Text("기록은 이 기기 안에만 있어요") }.face(13, .regular, Look.sub).frame(height: 18).padding(.top, 8)
                        }
                        Spacer(); Pic("chevron.right").face(14, .regular, Look.faint).frame(width: 24)
                    }
                    .padding(16).background(Look.card, in: .rect(cornerRadius: 20)).contentShape(.rect)
                }
                .buttonStyle(Pressed())
                Group20(title: "AI") {
                    LinkRow(icon: "spark", title: "AI 키와 모델", value: AI.place == .none ? "넣지 않음" : AI.name) { nav.go(.ai) }
                    if Ours.sums { LinkRow(icon: "sparkles", title: "요금제", value: Ours.left.plus ? "구독" : "무료") { nav.go(.plans) } }
                    LinkRow(icon: "gift", title: "앱 알려 주기", last: true) { nav.go(.spread) }
                }
                Group20(title: "스페이스") { LinkRow(icon: "gearshape", title: "일반", last: true) { nav.go(.space) } }
                Group20(title: "앱 설정") {
                    LinkRow(icon: "half", title: "테마", value: prefs.theme.name) { stage.sheet { ThemeSheet() } }
                    LinkRow(icon: "bell", title: "알림") { nav.go(.noticeSetup) }
                    LinkRow(icon: "globe", title: "언어", value: "한국어") { stage.dialog { AskBox(title: "서비스 언어 설정", message: "앱의 언어는 기기 설정을 따라요", yes: "기기 설정") { UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) } } }
                    if Keen.able { LinkRow(icon: "waveform", title: "받아쓰기 정확도", value: prefs.keen || prefs.crowd ? "더 정확하게" : "기본") { nav.go(.sharp) } }
                    LinkRow(icon: "square.grid.2x2", title: "기능") { nav.go(.features) }
                    LinkRow(icon: "share", title: "연결", last: true) { nav.go(.links) }
                }
                Group20(title: "데이터 및 정보") {
                    LinkRow(icon: "shield.lock", title: "개인 정보 보호") { nav.go(.privacy) }
                    LinkRow(icon: "bars", title: "모바일 네트워크", value: prefs.cellular ? "켬" : "끔") { nav.go(.network) }
                    LinkRow(icon: "drive", title: "저장 공간", last: true) { nav.go(.storage) }
                }
                Group20(title: "도움") {
                    LinkRow(icon: "megaphone", title: "공지사항") { nav.go(.notices) }
                    LinkRow(icon: "book", title: "사용 가이드") { nav.go(.guide) }
                    LinkRow(icon: "questionmark.bubble", title: "의견 보내기") { UIApplication.shared.open(URL(string: "https://github.com/Stacks112/sorigle/issues")!) }
                    LinkRow(icon: "info.circle", title: "서비스 정보", last: true) { nav.go(.about) }
                }
            }
            .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 150)
        }
        .topBar(.leading) { Text("더보기").face(24, .bold).padding(.horizontal, 16).frame(maxWidth: .infinity, alignment: .leading).containerCornerOffset(.leading, sizeToFit: true).frame(height: 56) }
        .scrollEdgeEffectStyle(.soft, for: .top)
        .background(Look.ground.ignoresSafeArea())
    }
}

private struct ThemeSheet: View {
    @Environment(Prefs.self) private var prefs
    @Environment(Stage.self) private var stage
    var body: some View {
        VStack(spacing: 0) { ForEach(Prefs.Theme.allCases, id: \.self) { t in SheetRow(icon: t.icon, title: t.name, mark: t == prefs.theme ? "checkmark" : nil) { stage.close { prefs.theme = t } } } }.padding(.top, 8).padding(.bottom, 24)
    }
}

/// 설정 안쪽 화면의 틀: 묶음 바탕에 카드들
struct Settings<Content: View>: View {
    let title: String
    var left = false
    @ViewBuilder var content: Content
    var body: some View {
        VStack(spacing: 0) {
            Header(title, center: !left)
            ScrollView { VStack(alignment: .leading, spacing: 24) { content }.padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 60) }.scrollDismissesKeyboard(.interactively)
        }
        .background(Look.ground.ignoresSafeArea())
    }
}

private struct CardSwitch: View {
    var icon: String?
    let title: String
    var detail: String?
    var last = true
    @Binding var on: Bool
    var body: some View {
        SwitchRow(icon: icon, title: title, detail: detail, height: detail == nil ? 56 : 74, side: 16, size: 16, on: $on).padding(.bottom, last ? 0 : 1).overlay(alignment: .bottom) { if !last { Divide(side: 16) } }
    }
}

// MARK: 알림
@MainActor enum Bell {
    static func allowed() async -> Bool { await UNUserNotificationCenter.current().notificationSettings().authorizationStatus == .authorized }
    static func ask(_ stage: Stage) async -> Bool {
        let c = UNUserNotificationCenter.current()
        if (try? await c.requestAuthorization(options: [.alert, .sound, .badge])) == true { return true }
        stage.dialog { AskBox(title: "알림이 꺼져 있어요", message: "기기 설정에서 소리글의 알림을 켜 주세요.", yes: "기기 설정") { UIApplication.shared.open(URL(string: UIApplication.openNotificationSettingsURLString)!) } }
        return false
    }
    /// 녹음이 저절로 멈추거나 이어진 것을 알린다. 소리는 녹음에 섞이므로 내지 않는다.
    static func recording(_ title: String, _ body: String) {
        guard UIApplication.shared.applicationState != .active else { return }
        let n = UNMutableNotificationContent(); n.title = title; n.body = body; n.interruptionLevel = .active
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "recording", content: n, trigger: nil))
    }
    /// 받아쓰기나 만들기가 끝났거나 안 된 것을 알린다. 한 기록의 알림은 하나만 두어, 다시 해서 된 뒤에 "끊겼어요"가 남지 않게 한다.
    static func done(_ title: String, _ body: String, _ id: String) {
        let n = UNMutableNotificationContent(); n.title = title; n.body = body
        UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "done/" + (id.isEmpty ? UUID().uuidString : id), content: n, trigger: nil))
    }
    static func clear(_ id: String) { UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ["done/" + id]) }
    static func hush() { UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: ["recording"]) }
    /// 연결한 캘린더의 두 주 안 일정이 시작되기 1분 전에 알린다. 일정은 바뀌므로 앱을 열 때와 캘린더가 바뀔 때마다 다시 건다.
    static func agenda(on: Bool) {
        let soon = on ? Agenda.events().filter { !$0.isAllDay && $0.status != .canceled && $0.startDate.timeIntervalSinceNow > 75 }.prefix(30) : []
        let list = soon.map { (id: "event-\(Int($0.startDate.timeIntervalSince1970))-" + ($0.eventIdentifier ?? ""), title: $0.title ?? "일정", place: $0.location ?? "", wait: $0.startDate.timeIntervalSinceNow - 60) }
        agendas = Task { [before = agendas] in
            await before?.value
            let c = UNUserNotificationCenter.current()
            c.removePendingNotificationRequests(withIdentifiers: await c.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix("event-") })
            for e in list {
                let n = UNMutableNotificationContent(); n.title = e.title; n.body = "1분 뒤에 일정이 시작돼요. 눌러서 바로 녹음하세요" + (e.place.isEmpty ? "" : " · " + e.place.split(separator: "\n")[0]); n.sound = .default
                try? await c.add(UNNotificationRequest(identifier: e.id, content: n, trigger: UNTimeIntervalNotificationTrigger(timeInterval: max(1, e.wait), repeats: false)))
            }
        }
    }
    private static var agendas: Task<Void, Never>?
    /// 수업 시작 1분 전에 해마다가 아니라 주마다 울리게 다시 건다.
    static func lessons(_ list: [Lesson], on: Bool) {
        let c = UNUserNotificationCenter.current()
        Task {
            let old = await c.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix("lesson-") }
            c.removePendingNotificationRequests(withIdentifiers: old)
            guard on else { return }
            for l in list where l.remind {
                for (i, s) in l.slots.enumerated() {
                    let m = (s.day * 1440 + s.start - 1 + 10080) % 10080
                    var d = DateComponents(); d.weekday = (m / 1440 + 1) % 7 + 1; d.hour = m % 1440 / 60; d.minute = m % 60
                    let n = UNMutableNotificationContent(); n.title = l.name; n.body = "1분 뒤에 수업이 시작돼요" + (l.room.isEmpty ? "" : " · " + l.room); n.sound = .default
                    try? await c.add(UNNotificationRequest(identifier: "lesson-\(l.id)-\(i)", content: n, trigger: UNCalendarNotificationTrigger(dateMatching: d, repeats: true)))
                }
            }
        }
    }
}

struct Notices: View {
    @Environment(\.scenePhase) private var phase
    @Environment(Nav.self) private var nav
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    @State private var allowed = true
    var body: some View {
        let done = library.notices
        VStack(spacing: 0) {
            Header(title: "알림") { IconButton("gearshape", "알림 설정") { nav.go(.noticeSetup) } }
            ScrollView {
                VStack(spacing: 0) {
                    if !allowed {
                        Button { Task { allowed = await Bell.ask(stage) } } label: {
                            HStack(spacing: 12) {
                                Pic("bell.slash").face(15).frame(width: 36, height: 36).background(Look.note, in: .circle)
                                Text("기기 알림이 꺼져 있어요.\n켜 두면 일이 끝났을 때 알려 드려요.").face(14).multilineTextAlignment(.leading).rows(14, 20)
                                Spacer()
                                Pic("chevron.right").face(14, .regular, Look.faint).frame(width: 24)
                            }
                            .padding(.horizontal, 16).frame(height: 64).background(Look.well, in: .rect(cornerRadius: 12)).contentShape(.rect)
                        }
                        .buttonStyle(Pressed()).padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 16)
                    }
                    if done.isEmpty { Text("아직 알림이 없어요").face(14, .regular, Look.sub).padding(.top, 120) }
                    VStack(spacing: 4) { ForEach(done) { row($0) } }
                }
                .padding(.bottom, 40)
            }
        }
        .background(Look.page.ignoresSafeArea()).task(id: phase) { allowed = await Bell.allowed() }
        .onAppear { prefs.looked = Date.now.timeIntervalSince1970 }
    }
    private func row(_ r: Record) -> some View {
        let fresh = prefs.fresh(r)
        let t = ["quiz": "퀴즈가 준비됐어요", "slides": "슬라이드가 준비됐어요", "trans": "번역이 끝났어요", "pdf": "PDF를 읽었어요"][r.kind.rawValue] ?? "받아쓰기가 끝났어요"
        return Button { if fresh { prefs.read.append(r.id) }; nav.go(r.route) } label: {
            HStack(alignment: .top, spacing: 14) {
                Pic("checkmark.circle.fill").face(17, .regular, Look.green).frame(width: 20, height: 20).padding(.top, 2)
                VStack(alignment: .leading, spacing: 0) {
                    Text(t).face(15, .medium).frame(height: 22)
                    Text("‘\(r.title)’의 내용을 볼 수 있어요.").face(12).lineLimit(1).frame(height: 18).padding(.top, 1)
                    Text(dayText(r.ended)).face(11, .regular, Look.faint).frame(height: 16).padding(.top, 8)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .overlay(alignment: .topTrailing) { if fresh { Circle().fill(Look.dot).frame(width: 6, height: 6) } }
            .padding(.leading, 18).padding(.trailing, 16).padding(.vertical, 16).frame(height: 97).contentShape(.rect)
        }
        .buttonStyle(RowPressed()).accessibilityValue(fresh ? "읽지 않음" : "읽음")
    }
}

struct NoticeSetup: View {
    @Environment(\.scenePhase) private var phase
    @Environment(Stage.self) private var stage
    @Environment(Prefs.self) private var prefs
    @Environment(Library.self) private var library
    @State private var allowed = true
    var body: some View {
        @Bindable var prefs = prefs
        Settings(title: "알림") {
            if !allowed {
                VStack(spacing: 16) {
                    HStack(spacing: 16) {
                        Pic("bell.slash").face(18, .regular, Look.faint).frame(width: 50, height: 50).background(Look.well, in: .circle)
                        Text("기기 알림이 꺼져 있어요.\n알림을 켜면 끝난 일을 바로 알려 드려요.").face(15).lineSpacing(4)
                        Spacer(minLength: 0)
                    }
                    PillButton(title: "기기 알림 켜기", height: 44) { Task { allowed = await Bell.ask(stage) } }
                }
                .padding(.horizontal, 16).padding(.top, 16).padding(.bottom, 20).background(Look.card, in: .rect(cornerRadius: 20))
            }
            Group20(title: "기능 알림") { CardSwitch(title: "앱 푸시", on: bind(\.notify)) }
            Group20(title: "캘린더 알림") { CardSwitch(title: "앱 푸시", on: Binding { prefs.notifyAgenda } set: { on in turn(on, \.notifyAgenda) { Bell.agenda(on: $0) } }) }
            Group20(title: "시간표 알림") { CardSwitch(title: "앱 푸시", on: Binding { prefs.notifyLesson } set: { on in turn(on, \.notifyLesson) { Bell.lessons(library.lessons, on: $0) } }) }
        }
        .task(id: phase) { allowed = await Bell.allowed() }       // 기기 설정에서 켜고 돌아왔을 때도
    }
    private func bind(_ k: ReferenceWritableKeyPath<Prefs, Bool>) -> Binding<Bool> { Binding { prefs[keyPath: k] } set: { turn($0, k) { _ in } } }
    private func turn(_ on: Bool, _ k: ReferenceWritableKeyPath<Prefs, Bool>, _ then: @escaping (Bool) -> Void) {
        prefs[keyPath: k] = on
        // 허용을 받기 전에 건 알림은 사라지므로 받은 뒤에 건다
        if on { Task { allowed = await Bell.ask(stage); if !allowed { prefs[keyPath: k] = false }; then(allowed) } } else { then(false) }
    }
}

// MARK: 기능
struct Features: View {
    @Environment(Nav.self) private var nav
    var body: some View {
        Settings(title: "기능") {
            Group20(title: "일정 관리") { LinkRow(icon: "alarm", title: "시간표") { nav.go(.lessons) }; LinkRow(icon: "calendar", title: "캘린더", last: true) { nav.go(.calendar) } }
            Group20(title: "이용 설정") { LinkRow(icon: "character.book.closed", title: "단어장") { nav.go(.words) }; LinkRow(icon: "naming", title: "보드 이름 자동 생성") { nav.go(.autoName) }; LinkRow(icon: "person.2", title: "참석자 관리", last: true) { nav.go(.persons) } }
        }
    }
}

struct Words: View {
    @Environment(Library.self) private var library
    @Environment(Stage.self) private var stage
    @State private var text = ""
    @FocusState private var typing: Bool
    var body: some View {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        VStack(spacing: 0) {
            Header("단어장")
            ScrollView { VStack(spacing: 0) {
                VStack(alignment: .leading, spacing: 0) {
                    Text("단어 등록").face(15, .medium).frame(height: 22)
                    Text("사람 이름, 회사 이름, 전문 용어를 넣으면 더 정확하게 알아들어요").face(12, .regular, Look.faint).frame(height: 18).padding(.top, 4)
                    HStack(alignment: .top, spacing: 16) {
                        TextField("", text: $text, prompt: Text("단어를 입력해 주세요").foregroundStyle(Look.faint)).face(17).focused($typing).submitLabel(.done).onSubmit { add(clean) }.frame(height: 36).overlay(alignment: .bottom) { Rectangle().fill(typing ? Look.blue : Look.faint).frame(height: 1) }
                            .onChange(of: text) { let t = text.split(separator: ",", omittingEmptySubsequences: false).map { $0.prefix(30) }.joined(separator: ","); if t != text { text = t } }
                        PillButton(title: "등록", height: 44, wide: false, on: !clean.isEmpty) { add(clean) }
                    }
                    .padding(.top, 16)
                    Notes(lines: ["한 단어는 30자까지, 모두 1,000개까지 넣을 수 있어요.", "쉼표로 나눠 여러 개를 한 번에 넣을 수 있어요.", "받아쓰기 설정에서 ‘단어장’을 켜야 쓰여요.", "이미 받아쓴 글은 바뀌지 않아요."], size: 12, fill: Look.well, pad: 12, round: 12, near: true).padding(.top, 16)
                }
                .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 24)
                Rectangle().fill(Look.ground).frame(height: 10)
                HStack { (Text("등록된 단어 (") + Text(library.words.count.formatted()).foregroundStyle(Look.blueText) + Text("/1,000)")).face(15, .medium); Spacer() }.frame(height: 22).padding(.horizontal, 16).padding(.top, 24).padding(.bottom, 16)
                if library.words.isEmpty { VStack(spacing: 4) { Text("등록된 단어가 없어요").face(16, .medium).frame(height: 24); Text("자주 쓰는 낱말을 넣어 두고\n더 정확하게 받아써 보세요").face(14, .regular, Look.sub).multilineTextAlignment(.center).rows(14, 20) }.padding(.top, 122) }
                LazyVStack(spacing: 0) { ForEach(library.words, id: \.self) { w in HStack { Text(w).face(15); Spacer(); IconButton("xmark", "\(w) 지우기", size: 13, color: Look.sub) { library.words.removeAll { $0 == w } } }.padding(.leading, 16).frame(height: 48) } }
            } }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(Look.page.ignoresSafeArea())
    }
    private func add(_ raw: String) {
        var all = library.words, known = Set(all), full = false
        for w in raw.split(separator: ",").map({ $0.trimmingCharacters(in: .whitespaces) }) where !w.isEmpty && !known.contains(w) {
            guard all.count < Library.maxWords else { full = true; break }
            all.insert(w, at: 0); known.insert(w)
        }
        if full { stage.say("단어는 1,000개까지 넣을 수 있어요") } else if all.count == library.words.count, !raw.isEmpty { stage.say("이미 등록된 단어예요") }
        if all.count != library.words.count { library.words = all }
        text = ""
    }
}

struct AutoName: View {
    @Environment(Prefs.self) private var prefs
    var body: some View {
        @Bindable var prefs = prefs
        Settings(title: "보드 이름 자동 생성") {
            Notes(lines: ["받아쓰기가 끝나면 내용에 맞는 이름을 지어 줘요.", "시간표와 일정에서 시작한 녹음은 [수업 이름] 뒤에 붙여 줘요.", "직접 지은 이름은 바꾸지 않아요.", "켜기 전에 만든 보드에는 쓰이지 않아요.", "AI 키를 넣었거나 이 기기의 AI를 쓸 수 있을 때 돼요."]).padding(.bottom, -12)
            Group20 { CardSwitch(icon: "naming", title: "보드 이름 자동 생성", last: false, on: $prefs.autoTitle); CardSwitch(icon: "sparkles", title: "받아쓴 뒤 자동으로 요약", on: $prefs.autoSummary) }
        }
    }
}

struct Persons: View {
    @Environment(Library.self) private var library
    @Environment(Nav.self) private var nav
    @State private var find = false
    @State private var text = ""
    @FocusState private var typing: Bool
    var body: some View {
        let list = library.people.filter { text.isEmpty || ($0.name + $0.org).localizedCaseInsensitiveContains(text) }.sorted { ($0.me ? 0 : 1, $0.name) < ($1.me ? 0 : 1, $1.name) }
        VStack(spacing: 0) {
            Header(title: "참석자 관리") { IconButton("plus", "참석자 추가") { nav.go(.person(nil)) } }
            if find { HStack(spacing: 10) { Pic("magnifyingglass").face(16, .regular, Look.sub); TextField("", text: $text, prompt: Text("이름으로 찾기").foregroundStyle(Look.faint)).face(15).focused($typing); Button("취소") { find = false; text = "" }.font(Look.font(14)).foregroundStyle(Look.sub) }.padding(.horizontal, 16).frame(height: 48).background(Look.card, in: .rect(cornerRadius: 12)).padding(.horizontal, 16).padding(.bottom, 8) }
            if library.people.isEmpty { Empty(icon: "person.2.fill", title: "등록된 참석자가 없어요", detail: "자주 만나는 사람을 넣어 두면\n이름을 빨리 바꿀 수 있어요", button: "참석자 추가", plus: true) { nav.go(.person(nil)) } }
            else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(spacing: 4) {
                            Text("참석자 \(library.people.count)명").face(14, .regular, Look.sub); Spacer()
                            Pic("waveform").face(12, .regular, Look.sub); Text("목소리 기억 \(Text("\(library.people.count { $0.match })").foregroundStyle(Look.blueText))명").face(14, .regular, Look.sub)
                        }
                        .frame(height: 20).padding(.horizontal, 16).accessibilityElement(children: .combine)
                        ForEach(list) { p in
                            Button { nav.go(.person(p)) } label: {
                                HStack(spacing: 12) { Pic("waveform").face(12, .regular, p.match ? Look.blueText : Look.sub).frame(width: 24, height: 24).background(Look.ground, in: .circle); Text(p.name).face(16); if p.me { Text("나").face(10, .regular, Look.sub).frame(width: 25, height: 22).background(Look.ground, in: .capsule) }; if !p.org.isEmpty { Text(p.org).face(13, .regular, Look.sub).lineLimit(1) }; Spacer(); Pic("chevron.right").face(14, .regular, Look.faint).frame(width: 24) }
                                    .padding(.horizontal, 16).frame(height: 72).background(Look.card, in: .rect(cornerRadius: 20)).contentShape(.rect)
                            }
                            .buttonStyle(Pressed())
                        }
                    }
                    .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 100)
                }
            }
        }
        .overlay(alignment: .bottomTrailing) { if !library.people.isEmpty, !find { Button { find = true; typing = true } label: { Pic("magnifyingglass").face(20).frame(width: 56, height: 56).background(Look.card, in: .circle).hairline(.circle) }.buttonStyle(Pressed()).padding(.trailing, 16).padding(.bottom, 16).accessibilityLabel("찾기") } }
        .background(Look.ground.ignoresSafeArea())
    }
}

struct PersonEdit: View {
    let old: Person?
    @Environment(Library.self) private var library
    @Environment(Nav.self) private var nav
    @Environment(Stage.self) private var stage
    @State private var p = Person()
    @FocusState private var naming: Bool
    var body: some View {
        let ready = !p.name.trimmingCharacters(in: .whitespaces).isEmpty
        VStack(spacing: 0) {
            Header(title: old == nil ? "참석자 추가" : "참석자 정보") { if let old { IconButton("trash", "삭제") { stage.dialog { AskBox(title: "참석자를 삭제할까요?", message: "이미 받아쓴 글의 이름은 그대로 남아요.", yes: "삭제", tone: .red) { Ears.shared.forget(old.id); library.people.removeAll { $0.id == old.id }; nav.back() } } } } }
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    Group20 { field("이름", "이름을 입력해 주세요", $p.name, 60).focused($naming) }
                    Group20(title: "선택 정보") { field("소속", "소속을 입력해 주세요", $p.org, 60); Divide(side: 16); field("직급", "직급을 입력해 주세요", $p.rank, 30); Divide(side: 16); field("직무", "직무를 입력해 주세요", $p.job, 60); Divide(side: 16); field("이메일", "이메일을 입력해 주세요", $p.email, 100, .emailAddress); Divide(side: 16); field("연락처", "연락처를 입력해 주세요", $p.phone, 30, .phonePad) }
                    Group20 { CardSwitch(title: "나로 표시", detail: "소리챗에서 ‘내가 한 말’을 찾을 때 써요", on: $p.me) }
                    VStack(alignment: .leading, spacing: 8) {
                        Group20 { CardSwitch(icon: "waveform", title: "목소리 기억", detail: "다음 받아쓰기부터 이 사람의 이름을 저절로 붙여요", on: $p.match) }
                        Notes(lines: [heard, "목소리 정보는 이 기기 안에만 두고, 끄거나 참석자를 지우면 바로 지워요.", "다른 사람의 목소리는 그 사람에게 먼저 물어보고 켜 주세요."], size: 12)
                    }
                }
                .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 40)
            }
            .scrollDismissesKeyboard(.interactively)
            PillButton(title: old == nil ? "추가하기" : "저장하기", on: ready && p != old) {
                p.name = p.name.trimmingCharacters(in: .whitespaces)
                if p.me { for i in library.people.indices { library.people[i].me = false } }
                if let i = library.people.firstIndex(where: { $0.id == p.id }) { library.people[i] = p } else { library.people.append(p) }
                if !p.match { Ears.shared.forget(p.id) } else if old?.match != true || old?.name != p.name { Task { [p, library] in await Ears.shared.learn(p, library) } }
                nav.back(); stage.say(old == nil ? "참석자를 추가했어요" : "저장했어요")
            }
            .foot()
        }
        .background(Look.ground.ignoresSafeArea()).onAppear { if let old { p = old } else { naming = true } }
    }
    private var heard: String {
        let n = Ears.shared.count(p.id)
        return n == 0 ? "켠 뒤에 스크립트에서 이 이름을 골라 주면 그 목소리를 기억해요. 여러 녹음에서 고를수록 더 잘 알아봐요." : "녹음 \(n)개에서 이 목소리를 기억했어요. 여러 녹음에서 고를수록 더 잘 알아봐요."
    }
    private func field(_ t: String, _ hint: String, _ v: Binding<String>, _ limit: Int, _ kind: UIKeyboardType = .default) -> some View {
        HStack(spacing: 4) { Text(t).face(16, .regular, Look.sub); TextField("", text: Binding { v.wrappedValue } set: { v.wrappedValue = String($0.prefix(limit)) }, prompt: Text(hint).foregroundStyle(Look.faint)).face(16).multilineTextAlignment(.trailing).keyboardType(kind).textInputAutocapitalization(.never).accessibilityLabel(t) }.padding(.horizontal, 20).frame(height: 48)
    }
}

// MARK: 연결, 개인 정보, 저장
struct Links: View {
    @Environment(Nav.self) private var nav
    @Environment(Prefs.self) private var prefs
    @State private var calendar = Agenda.allowed
    var body: some View {
        Settings(title: "연결") {
            Group20 {
                row("sparkles", "구글 AI", prefs.hasKey, false) { nav.go(.ai) }
                row("calendar", "기기 캘린더", calendar, true) { nav.go(.calendar) }
            }
            Notes(lines: [Ours.ready ? "연결한 것은 이 기기에서 바로 써요." : "소리글에는 서버가 없어요. 연결한 것만 이 기기에서 바로 써요.", "다른 앱으로 보낼 때는 기록의 ‘공유하기’와 ‘내보내기’를 써 주세요."])
        }
        .onAppear { calendar = Agenda.allowed }
    }
    private func row(_ icon: String, _ t: String, _ on: Bool, _ last: Bool, _ go: @escaping () -> Void) -> some View {
        HStack(spacing: 8) { Pic(icon).face(18).frame(width: 24); Text(t).face(16); Spacer(); PillButton(title: on ? "연결됨" : "연결", tone: on ? .line : .main, height: 32, wide: false, action: go) }.padding(.horizontal, 16).frame(height: 64).padding(.bottom, last ? 0 : 1).overlay(alignment: .bottom) { if !last { Divide(side: 16) } }
    }
}

struct Privacy: View {
    @Environment(Prefs.self) private var prefs
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    var body: some View {
        Settings(title: "개인 정보 보호") {
            Group20 { CardSwitch(title: "클라우드 AI로 받아쓰기", detail: "켜면 녹음을 내 키로 구글에 보내 받아써요. 끄면 이 기기 안에서만 받아써요.", on: Binding { prefs.cloudHear } set: { on in
                if !on { prefs.cloudHear = false } else if !prefs.hasKey { nav.go(.ai) } else { stage.dialog { AskBox(title: "녹음을 구글로 보낼까요?", message: "앞으로 받아쓰는 녹음이 구글로 나가요.\n단어장을 켜면 낱말도 함께 나가요.\n함께 이야기한 사람에게도 알려 주세요.", yes: "켜기") { prefs.cloudHear = true } } }
            }) }
            Group20(title: "소리글이 지키는 것") {
                VStack(alignment: .leading, spacing: 12) {
                    ForEach([Shares.ready ? "녹음과 받아쓴 글은 이 기기에 저장해요. 위 설정을 켜거나 ‘링크로 공유’를 켜지 않으면 녹음은 밖으로 나가지 않아요." : "녹음과 받아쓴 글은 이 기기에만 저장해요. 위 설정을 켜지 않으면 녹음은 밖으로 나가지 않아요.", "구글 키는 이 기기의 키체인에만 두고 소리글 만든 사람도 볼 수 없어요.", "참석자의 목소리는 ‘목소리 기억’을 켠 사람의 것만 이 기기 안에 두고, 끄면 바로 지워요.", "요약과 질문은 AI 기능을 쓸 때만, 그때 필요한 글만 보내요."] + (Ours.sums ? ["소리글 서버는 요약하거나 답할 때 받은 글을 저장하지 않고 구글 AI에 전하기만 해요."] : []) + (Shares.ready ? ["‘링크로 공유’를 켠 기록의 글과 녹음만 소리글 서버에 두고, 끄거나 기록을 버리면 지워요."] : []) + ["구글의 무료 키로 보낸 글은 구글이 제품을 고치는 데 쓸 수 있어요."], id: \.self) { t in HStack(alignment: .firstTextBaseline, spacing: 10) { Pic("checkmark").face(12, .bold, Look.green); Text(t).face(14).lineSpacing(3) } }
                }
                .padding(16).frame(maxWidth: .infinity, alignment: .leading)
            }
            let open = library.alive.filter { $0.shared != nil }
            if !open.isEmpty { Group20(title: "공유 중인 링크") { ForEach(open) { r in LinkRow(title: r.title, last: r === open.last) { stage.sheet { ShareSheet(record: r) } } } } }
            Group20 { LinkRow(title: "개인정보 안내", last: true) { nav.go(.terms) } }
        }
    }
}

/// 모델을 내려받아 더 정확하게 받아쓰고 참석자를 나눌지 고르는 화면. 녹음이 밖으로 나가는 일은 아니어서 개인 정보 보호와 따로 둔다
struct Sharp: View {
    var body: some View { Settings(title: "받아쓰기 정확도") { KeenCard(crowd: false); KeenCard(crowd: true) } }
}

/// 더 정확한 받아쓰기와 참석자 구분: 켜고 끄기, 내려받는 모습
private struct KeenCard: View {
    let crowd: Bool
    @Environment(Prefs.self) private var prefs
    @Environment(Stage.self) private var stage
    private var keen: Keen { crowd ? .crowd : .shared }
    private var on: Bool { crowd ? prefs.crowd : prefs.keen }
    private func turn(_ on: Bool) { if crowd { prefs.crowd = on } else { prefs.keen = on } }
    private var detail: String {
        switch keen.state {
        case .none: "\(keen.size)를 한 번 내려받아 이 기기 안에서 \(crowd ? "참석자를 나눠요" : "받아써요"). 녹음은 밖으로 나가지 않아요."
        case .getting: "내려받는 중이에요. 앱을 열어 두세요."
        case .fitting: "이 기기에 맞게 준비하는 중이에요. 몇 분 걸려요."
        case .ready where keen.cramped: "다시 준비할 빈 공간이 모자라 지금은 기본 방식으로 \(crowd ? "나눠요" : "받아써요"). \(keen.again) 넘게 비우면 다시 써요."
        case .ready: "이 기기 안에서 \(crowd ? "참석자를 나눠요" : "받아써요"). 녹음은 밖으로 나가지 않아요."
        case .halted(let why): why.isEmpty ? "다 받지 못했어요. 받은 데부터 이어 받을 수 있어요." : why
        }
    }
    var body: some View {
        Group20 {
            CardSwitch(title: crowd ? "더 정확한 참석자 구분" : "더 정확한 받아쓰기", detail: detail, last: !on || keen.state == .ready, on: Binding { on } set: { on in
                if !on || keen.state == .ready { turn(on) } else {
                    stage.dialog { AskBox(title: "\(crowd ? "참석자 구분" : "받아쓰기") 모델을 내려받을까요?", message: "\(keen.size)를 와이파이로 한 번 내려받아요.\n빈 공간이 \(keen.room) 넘게 있어야 해요.\n다 받을 때까지 앱을 열어 두세요.", yes: "내려받기") { turn(true); keen.get() } }
                }
            })
            if on {
                switch keen.state {
                case .getting: HStack(spacing: 12) { ProgressView(value: keen.part).tint(Look.blue); Text("\(Int(keen.part * 100))%").face(13, .regular, Look.sub).monospacedDigit() }.padding(.horizontal, 16).frame(height: 48)
                case .fitting: ProgressView().tint(Look.sub).frame(maxWidth: .infinity).frame(height: 48)
                case .none, .halted: LinkRow(title: keen.got > 0 ? "이어 받기" : "내려받기", tint: Look.blue, arrow: false, last: true) { keen.get() }
                case .ready: EmptyView()
                }
            }
        }
    }
}

struct Network: View {
    @Environment(Prefs.self) private var prefs
    var body: some View {
        @Bindable var prefs = prefs
        Settings(title: "모바일 네트워크") { Group20 { CardSwitch(title: "모바일 데이터로 녹음 보내기", detail: "끄면 클라우드 AI로 받아쓰거나 링크로 공유하는 녹음을 와이파이에서만 보내요", on: $prefs.cellular) } }
    }
}

struct Storage: View {
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    @Environment(Stage.self) private var stage
    @State private var bytes = 0
    var body: some View {
        Settings(title: "저장 공간") {
            Group20(title: "저장된 데이터") {
                LinkRow(title: "기기에 저장된 녹음", value: ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file), arrow: false) {}.disabled(true)
                LinkRow(title: "받아쓴 보드", value: "\(library.boards.count)개", arrow: false, last: Keen.shared.got + Keen.crowd.got == 0) {}.disabled(true)
                if Keen.shared.got > 0 { LinkRow(title: "받아쓰기 모델", value: ByteCountFormatter.string(fromByteCount: Int64(Keen.shared.got), countStyle: .file), arrow: false, last: Keen.crowd.got == 0) {}.disabled(true) }
                if Keen.crowd.got > 0 { LinkRow(title: "참석자 구분 모델", value: ByteCountFormatter.string(fromByteCount: Int64(Keen.crowd.got), countStyle: .file), arrow: false, last: true) {}.disabled(true) }
            }
            Notes(lines: ["녹음을 지워도 받아쓴 글과 요약, 메모는 남아요.", "지운 녹음은 되돌릴 수 없고 다시 들을 수도 없어요.", "휴지통으로 옮긴 보드는 30일 뒤에 완전히 지워져요."], gap: 4.4, pad: 16).padding(.top, -16)
            PillButton(title: "녹음 모두 삭제", tone: .redLine, height: 44, on: bytes > 0) { stage.dialog { AskBox(title: "녹음을 모두 삭제할까요?", message: "받아쓴 글은 남지만\n녹음은 되돌릴 수 없어요.", yes: "삭제", tone: .red) { library.dropSounds(); bytes = library.soundBytes; stage.say("녹음을 모두 지웠어요") } } }
            if Keen.shared.got > 0 { PillButton(title: "받아쓰기 모델 삭제", tone: .redLine, height: 44) { stage.dialog { AskBox(title: "받아쓰기 모델을 삭제할까요?", message: "‘더 정확한 받아쓰기’가 꺼져요.\n다시 켜면 또 내려받아야 해요.\n빈 공간은 조금 늦게 늘어날 수 있어요.", yes: "삭제", tone: .red) { prefs.keen = false; Task { await Keen.shared.drop(); stage.say("모델을 지웠어요") } } } } }
            if Keen.crowd.got > 0 { PillButton(title: "참석자 구분 모델 삭제", tone: .redLine, height: 44) { stage.dialog { AskBox(title: "참석자 구분 모델을 삭제할까요?", message: "‘더 정확한 참석자 구분’이 꺼져요.\n다시 켜면 또 내려받아야 해요.\n빈 공간은 조금 늦게 늘어날 수 있어요.", yes: "삭제", tone: .red) { prefs.crowd = false; Task { await Keen.crowd.drop(); stage.say("모델을 지웠어요") } } } } }
        }
        .onAppear { bytes = library.soundBytes }
    }
}

struct SpaceSetup: View {
    @Environment(Prefs.self) private var prefs
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    var body: some View {
        Settings(title: "일반") {
            Group20(title: "스페이스 정보") { LinkRow(title: "이름", value: prefs.space, last: true) { stage.dialog { NameBox(title: "스페이스 이름", hint: "스페이스 이름", limit: 30, start: prefs.space) { prefs.space = $0 } } } }
            Group20(title: "받아쓰기") { LinkRow(title: "기본 언어", value: Lang.name(prefs.lang)) { stage.sheet { PickSheet(items: Lang.hear, now: prefs.lang) { prefs.lang = $0 } } }; LinkRow(title: "저장 공간", last: true) { nav.go(.storage) } }
        }
    }
}

// MARK: AI 키
struct AISetup: View {
    @Environment(Prefs.self) private var prefs
    @Environment(Stage.self) private var stage
    @State private var key = ""
    @State private var busy = false
    @State private var brains: [Brain] = []
    @State private var left = Ours.left
    @State private var byHand = false
    @FocusState private var typing: Bool
    /// 키 없이 이 기기의 AI를 쓰는 중
    private var alone: Bool { AI.spot(nil, .sum) == .device && !prefs.hasKey }
    var body: some View {
        @Bindable var prefs = prefs
        Settings(title: "AI 키와 모델") {
            Group20(title: "지금 쓰는 AI") { LinkRow(icon: "sparkles", title: AI.place == .none ? "아직 없어요" : AI.name(.sum), value: AI.place == .google ? "내 구글 키" : AI.spot(nil, .sum) == .ours ? left.line : AI.hasDevice ? "이 기기 안에서" : nil, arrow: false, last: true) {}.disabled(true) }
            if prefs.hasKey || AI.spot(nil, .sum) == .ours {
                Group20 { CardSwitch(title: "요약하기 전에 물어보기", detail: "켜 두면 받아쓴 뒤 저절로 요약하지 않아요", last: false, on: $prefs.asksSummary); CardSwitch(title: "받아쓴 뒤 자동으로 요약", last: false, on: $prefs.autoSummary); CardSwitch(title: "보드 이름 자동 생성", on: $prefs.autoTitle) }
            }
            if prefs.hasKey {
                Group20(title: "모델") { LinkRow(title: "기본 모델", value: Brain.of(prefs.model).name, last: true) { stage.sheet { BrainSheet(now: prefs.model) { prefs.model = $0.id } } } }
                PillButton(title: "키 지우기", tone: .redLine, height: 44) { stage.dialog { AskBox(title: "키를 지울까요?", message: "이 기기에서 구글 키가 지워져요.\n받아쓴 글과 요약은 그대로 남아요.", yes: "지우기", tone: .red) { _ = prefs.setKey(nil); Task { await AI.shared.forget() }; stage.say("키를 지웠어요") } } }
            } else {
                VStack(alignment: .leading, spacing: 14) {
                    Text(alone ? "구글 AI도 쓰기" : Ours.sums ? "내 구글 키 넣기" : "구글의 무료 키 넣기").face(16, .semibold)
                    step(1, "구글에서 키를 복사해요") { PillButton(title: "구글 열기", tone: .line, height: 36, wide: false) { UIApplication.shared.open(URL(string: "https://aistudio.google.com/apikey")!) } }
                    step(2, "돌아와서 붙여 넣으면 끝나요") {
                        if busy { ProgressView().tint(Look.sub).frame(width: 60, height: 36) } else {
                            PasteButton(payloadType: String.self) { all in Task { @MainActor in key = all.first ?? ""; save() } }.labelStyle(.titleOnly).buttonBorderShape(.capsule).tint(Look.blue)
                        }
                    }
                    if byHand {
                        SecureField("", text: $key, prompt: Text("키를 입력해 주세요").foregroundStyle(Look.faint)).face(15).focused($typing).textContentType(.none).autocorrectionDisabled().textInputAutocapitalization(.never).submitLabel(.done).padding(.horizontal, 16).frame(height: 52).background(Look.well, in: .rect(cornerRadius: 12))
                        PillButton(title: busy ? "확인하는 중…" : "확인하고 저장", height: 44, on: !busy && !clean.isEmpty, action: save)
                    } else {
                        Button { byHand = true; typing = true } label: { Text("직접 입력하기").face(14, .medium, Look.blueText) }.buttonStyle(Pressed())
                    }
                }
                .padding(16).background(Look.card, in: .rect(cornerRadius: 20))
            }
            Notes(lines: (AI.spot(nil, .sum) == .ours ? ["요약할 때 받아쓴 글이 소리글 서버를 거쳐 구글 AI로 가요. 서버는 글을 저장하지 않아요.", "내 구글 키를 넣으면 글이 소리글 서버를 거치지 않고, 시간도 세지 않아요."] : alone ? ["지금은 키 없이 이 기기 안에서 요약하고 답해요.", "키를 넣으면 요약, 질문, 퀴즈, 슬라이드, 번역에 필요한 글이 구글로 나가요."] : ["요약, 질문, 퀴즈, 슬라이드, 번역을 쓸 때 필요한 글이 구글로 나가요."]) + ["키는 이 기기의 키체인에만 저장돼요.", "YouTube 받아쓰기는 구글 키가 있어야 돼요."])
                .task(id: prefs.hasKey) { if AI.spot(nil, .sum) == .ours, let l = try? await Ours.shared.look() { left = l } }
        }
    }
    private func step<V: View>(_ n: Int, _ t: String, @ViewBuilder _ go: () -> V) -> some View {
        HStack(spacing: 10) { Text("\(n)").face(13, .semibold, Look.sub).frame(width: 24, height: 24).background(Look.well, in: .circle); Text(t).face(15); Spacer(minLength: 8); go() }.frame(minHeight: 40)
    }
    private var clean: String { key.trimmingCharacters(in: .whitespacesAndNewlines) }
    private func save() {
        typing = false; let k = clean
        // 키가 아닌 것을 복사해 두었을 때 그 글을 구글로 보내지 않는다
        guard k.wholeMatch(of: /[A-Za-z0-9_.\-]{30,300}/) != nil else {
            key = ""; stage.dialog { AskBox(title: "키가 아닌 것 같아요", message: "구글에서 키 옆의 복사 단추를 누른 뒤\n다시 붙여 넣어 주세요.", no: "닫기", yes: "확인") {} }
            return
        }
        busy = true
        Task {
            defer { busy = false }
            do { _ = try await AI.shared.check(k); if prefs.setKey(k) { key = ""; stage.say("키를 저장했어요") } else { stage.say("키를 저장하지 못했어요") } } catch { stage.dialog { AskBox(title: "키를 확인하지 못했어요", message: (error as? Trouble)?.text ?? "잠시 뒤에 다시 해 주세요.", no: "닫기", yes: "확인") {} } }
        }
    }
}

// MARK: 도움
struct About: View {
    @Environment(Nav.self) private var nav
    var body: some View {
        Settings(title: "서비스 정보") { Group20 {
            LinkRow(title: "개인정보 안내") { nav.go(.terms) }
            LinkRow(title: "오픈소스 라이선스") { nav.go(.credits) }
            LinkRow(title: "소스 코드") { UIApplication.shared.open(URL(string: "https://github.com/Stacks112/sorigle")!) }
            LinkRow(title: "버전정보", value: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "", arrow: false, last: true) {}.disabled(true)
        } }
    }
}

private struct Reading: View {
    let title: String, rows: [(String, String)]
    var body: some View {
        VStack(spacing: 0) {
            Header(title)
            ScrollView { VStack(alignment: .leading, spacing: 26) { ForEach(rows, id: \.0) { h, t in VStack(alignment: .leading, spacing: 8) { Text(h).face(17, .semibold); Text(t).face(15).lineSpacing(5) } } }.padding(20).padding(.bottom, 40).frame(maxWidth: .infinity, alignment: .leading) }
        }
        .background(Look.page.ignoresSafeArea())
    }
}

struct Terms: View { var body: some View { Reading(title: "개인정보 안내", rows: [
    ("모으지 않아요", Ours.ready ? "계정도, 광고도, 사용 기록 모으기도 없어요. 소리글 서버에는 진짜 소리글 앱인지 확인하는 열쇠\(Ours.sums ? "와 남은 시간을 세는 숫자" : ""), 그리고 내가 ‘링크로 공유’를 켠 기록의 글과 녹음만 남아요. 이름이나 메일 주소는 받지 않아요." : "소리글은 서버가 없고, 만든 사람에게 아무것도 보내지 않아요. 계정도, 광고도, 사용 기록 모으기도 없어요."),
    ("이 기기에 두는 것", "녹음, 받아쓴 글, 요약, 메모, 단어장, 참석자 이름, 시간표, 채팅은 모두 이 기기의 소리글 폴더에 있어요. 앱을 지우면 함께 지워져요."),
    ("참석자의 목소리", "참석자마다 ‘목소리 기억’을 켠 때에만 목소리의 특징을 숫자로 바꾸어 이 기기의 앱 안쪽에 두고, 이름을 저절로 붙이는 데에만 써요. 끄거나 참석자를 지우면 바로 지워져요."),
    ("밖으로 나가는 때", (Ours.sums ? "요약 같은 AI 기능을 쓸 때 필요한 글이 소리글 서버를 거쳐 구글 AI로 가요. 서버는 글과 답을 저장하지 않아요. 내 구글 키를 넣으면 서버를 거치지 않고 바로 구글로 나가요. " : "내가 구글 키를 넣고 AI 기능을 쓸 때 필요한 글이 구글로 나가요. ") + "‘클라우드 AI로 받아쓰기’를 켜면 녹음도 나가고, 단어장을 켜 두었으면 그 낱말도 함께 나가요. YouTube 화면은 유튜브에서 바로 불러와요. ‘더 정확한 받아쓰기’를 켜면 모델 파일을 허깅페이스(huggingface.co)에서 내려받는데, 이때 녹음이나 글은 보내지 않아요."),
    ("링크로 공유", Shares.ready ? "공유를 켠 기록의 제목, 요약, 스크립트, 참석자 이름, 북마크, 녹음이 소리글 서버에 올라가고, 링크를 아는 사람은 누구나 보고 들을 수 있어요. 함께 이야기한 사람에게도 먼저 알려 주세요. 메모와 소리챗은 올리지 않아요. 공유를 끄거나 기록을 버리면 서버에서 지우고, 이 기기에서 녹음만 지우면 페이지에서도 녹음이 사라져요. 앱을 지우면 링크를 끌 수 없으니, 지우기 전에 먼저 꺼 주세요." : "이 판에서는 링크로 공유하지 않아요. 글이나 파일로만 보낼 수 있어요."),
    ("구글 키", "키는 이 기기의 키체인에만 두어요. 언제든 ‘AI 키와 모델’에서 지울 수 있어요."),
    ("녹음할 때", "함께 이야기하는 사람에게 녹음한다고 먼저 알려 주세요."),
]) } }

/// 앱에 함께 넣은 모델의 출처. 모델 모두 이 표시가 있어야 쓸 수 있으니 빼지 않는다.
struct Credits: View { var body: some View { Reading(title: "오픈소스 라이선스", rows: [
    ("글꼴", "Pretendard\nhttps://github.com/orioncactus/pretendard"),
    ("말소리 나누기 모델", "pyannote segmentation 3.0\nhttps://huggingface.co/pyannote/segmentation-3.0\n애플 기기에서 돌게 형식을 바꿔 넣었어요."),
    ("목소리 구별 모델", "WeSpeaker ResNet34-LM\nhttps://github.com/wenet-e2e/wespeaker\nCreative Commons Attribution 4.0 International (CC BY 4.0)\nhttps://creativecommons.org/licenses/by/4.0/\n애플 기기에서 돌게 형식을 바꾸고 크기를 줄여 넣었어요."),
    ("더 정확한 받아쓰기 모델", "Cohere Transcribe 2 nano (Cohere, Cohere Labs)\nhttps://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano\n애플 기기에서 도는 형식과 돌리는 코드: Whisper Notes\nhttps://huggingface.co/whispernotes/cohere-transcribe-2-nano-coreml\nApache License 2.0\n켠 사람의 기기에만 내려받아요."),
    ("더 정확한 참석자 구분 모델", "Nemotron 3 Diarization (NVIDIA)\nhttps://huggingface.co/nvidia/Nemotron-3-Diarization\n애플 기기에서 도는 형식: FluidInference\nhttps://huggingface.co/FluidInference/nemotron-3-diarization-coreml\nOpenMDW License Agreement 1.1\n돌리는 차례는 NVIDIA NeMo 와 FluidAudio(둘 다 Apache License 2.0)를 따라 새로 썼어요."),
    ("MIT License (pyannote segmentation 3.0)", """
    Copyright (c) 2022 CNRS

    Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
    """),
    ("Cohere Transcribe 2 nano · Whisper Notes 의 표시", ["NOTICE", "NOTICE-model", "CHANGES-sorigul"].map(NanoShelf.legal).joined(separator: "\n")),
    ("Apache License 2.0 (Cohere Transcribe 2 nano, Whisper Notes)", NanoShelf.legal("LICENSE")),
    ("OpenMDW License Agreement 1.1 (Nemotron 3 Diarization)", Bundle.main.url(forResource: "OpenMDW-1.1", withExtension: "txt").flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? ""),
    ("SIL Open Font License 1.1 (Pretendard)", Bundle.main.url(forResource: "Pretendard-LICENSE", withExtension: "txt").flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? ""),
]) } }

struct Guide: View { var body: some View { Reading(title: "사용 가이드", rows: [
    ("녹음해서 받아쓰기", "아래의 + 를 누르고 ‘녹음’을 고르면 바로 녹음이 시작돼요. 녹음하면서 메모를 적고 책갈피를 남길 수 있어요. 종료하면 글로 바꾸고, 말한 사람도 나눠요."),
    ("파일 받아쓰기", "녹음 파일이나 동영상을 골라 글로 바꿔요. 다른 앱에서 ‘소리글로 열기’를 해도 돼요."),
    ("다시 듣기", "글에서 문단을 누르면 그 자리부터 들려요. 길게 누르면 이름 바꾸기, 고치기, 책갈피, 복사가 나와요."),
    ("요약과 질문", (Ours.sums ? "요약은 한 달에 1시간까지 무료예요. 더 쓰거나 질문하려면 ‘요금제’에서 구독하거나 ‘AI 키와 모델’에 내 구글 키를 넣어 주세요. " : "‘AI 키와 모델’에 구글의 무료 키를 넣으면 쓸 수 있어요. ") + "답에 붙은 시각을 누르면 그 자리로 가요."),
    ("공유하기", Shares.ready ? "기록 위의 공유 단추에서 ‘링크로 공유’를 켜면 요약과 스크립트를 보고 녹음을 들을 수 있는 링크가 생겨요. 기록을 고치면 페이지도 함께 바뀌고, 끄면 바로 사라져요. 켜 둔 링크는 더보기의 ‘개인 정보 보호’에 모여 있어요." : "기록 위의 공유 단추에서 요약과 스크립트를 골라 글로 보낼 수 있어요."),
    ("다른 기기의 기록", "윈도우와 안드로이드 소리글에서 내보낸 기록 파일(.sorigul.json)을 ‘파일 받아쓰기’에서 고르면 그대로 열려요. 여기서 내보낸 것도 저쪽에서 열려요."),
]) } }

struct Spread: View {
    var body: some View {
        VStack(spacing: 0) {
            Header("앱 알려 주기")
            ScrollView {
                VStack(spacing: 0) {
                    Pic("gift.fill").font(.system(size: 54)).foregroundStyle(Color(hex: 0x2F9E63).gradient).frame(height: 60).padding(.top, 36)
                    (Text("소리글").foregroundStyle(Look.blueText) + Text("을\n친구에게 알려 주세요")).font(Look.font(28, .bold)).foregroundStyle(Look.ink).multilineTextAlignment(.center).lineSpacing(6).padding(.top, 20)
                    VStack(alignment: .leading, spacing: 20) {
                        ForEach(Array(["무료이고 광고가 없어요", "녹음은 내 기기 안에만 있어요", "누구나 소스 코드를 볼 수 있어요"].enumerated()), id: \.offset) { i, t in HStack(spacing: 14) { Text("\(i + 1)").font(Look.font(13, .bold)).foregroundStyle(.white).frame(width: 24, height: 24).background(Look.blue, in: .circle); Text(t).face(15) } }
                    }
                    .padding(.top, 44)
                }
                .frame(maxWidth: .infinity)
            }
            PillButton(title: "소리글 알려 주기") { FilePicker.share([URL(string: "https://github.com/Stacks112/sorigle")!]) }.padding(16)
        }
        .background(Look.page.ignoresSafeArea())
    }
}
