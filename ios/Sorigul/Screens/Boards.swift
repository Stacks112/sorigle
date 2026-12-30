import SwiftUI

struct WorkTab: View {
    @Environment(Nav.self) private var nav
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
        Text("내 작업").face(24, .bold).padding(.horizontal, 16).frame(maxWidth: .infinity, alignment: .leading).containerCornerOffset(.leading, sizeToFit: true).frame(height: 56)
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                row("pdf", "PDF 분석") { nav.go(.pdfs) }
                row("quiz", "AI 퀴즈") { nav.go(.quizzes) }
                row("slides", "AI 슬라이드") { nav.go(.decks) }
                row("trans", "AI 문서 번역") { nav.go(.translations) }
                Text("받아쓰기").face(12, .regular, Look.faint).frame(height: 16).padding(.horizontal, 20).padding(.top, 27).padding(.bottom, 13)
                row("board", "전체 보드") { nav.go(.boards(.all)) }
                row("star", "중요 보드") { nav.go(.boards(.star)) }
                HStack(spacing: 0) {
                    row(open ? "chevron.down" : "chevron.right", "폴더", 44) { withAnimation(.easeInOut(duration: 0.2)) { open.toggle() } }.accessibilityValue(open ? "펼침" : "접힘")
                    small("plus", "폴더 추가") { stage.dialog { FolderBox() } }
                }
                .padding(.vertical, 2)
                if open {
                    ForEach([""] + library.folders, id: \.self) { f in
                        HStack(spacing: 0) {
                            Button { nav.go(.boards(.folder(f))) } label: { Text(f.isEmpty ? Library.base : f).face(15).frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 56).frame(height: 44).contentShape(.rect) }.buttonStyle(RowPressed())
                            small("ellipsis", "폴더 더보기") { stage.sheet { FolderMenu(name: f) } }
                        }
                        .padding(.vertical, 2)
                    }
                }
                row("trash", "휴지통") { nav.go(.boards(.trash)) }
            }
            .padding(.top, 10).padding(.bottom, 150)
        }
        .askAware(.work)
        }
        .background(Look.page.ignoresSafeArea())
    }

    private func small(_ icon: String, _ name: String, _ go: @escaping () -> Void) -> some View {
        Button(action: go) { Pic(icon).face(15, .regular, Look.faint).frame(width: 32, height: 32).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel(name).padding(.trailing, 16)
    }
    private func row(_ icon: String, _ name: String, _ high: CGFloat = 48, _ go: @escaping () -> Void) -> some View {
        Button(action: go) {
            HStack(spacing: 12) { Pic(icon).face(icon.hasPrefix("chevron") ? 14 : 18).frame(width: 24); Text(name).face(15, .medium); Spacer() }
                .padding(.horizontal, 20).frame(height: high).contentShape(.rect)
        }
        .buttonStyle(RowPressed())
    }
}

struct FolderBox: View {
    var done: (String) -> Void = { _ in }
    @Environment(Library.self) private var library
    @Environment(Stage.self) private var stage
    var body: some View {
        NameBox(title: "폴더 추가", hint: "새로운 폴더", limit: 48, start: "") { name in
            if library.folders.contains(where: { $0.lowercased() == name.lowercased() }) || name == Library.base { stage.say("같은 이름의 폴더가 이미 있어요") }
            else if library.folders.count >= Library.maxFolders { stage.say("폴더는 30개까지 만들 수 있어요") }
            else { library.folders.append(name); stage.say("폴더가 생성되었어요"); done(name) }
        }
    }
}

struct FolderMenu: View {
    let name: String
    @Environment(Library.self) private var library
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 4) { Pic("folder.solid").face(12, .regular, Look.haze); Text(name.isEmpty ? Library.base : name).face(12, .regular, Look.faint) }.frame(height: 18).padding(.horizontal, 24).padding(.bottom, 12)
            SheetRow(icon: "pencil", title: "이름 변경") {
                stage.close { stage.dialog { NameBox(title: "이름 변경", hint: "폴더 이름", limit: 48, start: name.isEmpty ? Library.base : name) { new in
                    if library.folders.contains(new) { stage.say("같은 이름의 폴더가 이미 있어요") } else { library.renameFolder(name, new); if nav.path.last == .boards(.folder(name)) { nav.replace(.boards(.folder(new))) } }
                } } }
            }
            if !name.isEmpty { SheetRow(icon: "trash", title: "삭제", tint: Look.red) {
                stage.close { if nav.path.last == .boards(.folder(name)) { nav.back() }; library.dropFolder(name); stage.say(TrashBox.said) }
            } }
        }
        .padding(.top, 8).padding(.bottom, 24)
    }
}

enum Sort: String, CaseIterable {
    case name = "이름순", made = "생성일순", changed = "최근 수정일순", dropped = "삭제일순"
    typealias Keys = (name: String, made: Double, changed: Double, gone: Double)
    @MainActor func of(_ base: [Record], _ up: Bool) -> [Record] { of(base, up) { ($0.title, $0.created, $0.updated, $0.trashed ?? 0) } }
    @MainActor func of<T>(_ base: [T], _ up: Bool, _ keys: (T) -> Keys) -> [T] {
        let s = base.map { ($0, keys($0)) }.sorted { x, y in
            let a = x.1, b = y.1
            return switch self { case .name: a.name.localizedStandardCompare(b.name) == .orderedDescending; case .made: a.made > b.made; case .changed: a.changed > b.changed; case .dropped: a.gone > b.gone }
        }.map(\.0)
        return up ? s.reversed() : s
    }
}

struct Boards: View {
    let list: BoardList
    @Environment(Nav.self) private var nav
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    @State private var sort: Sort
    @State private var up = false
    @State private var picked: Set<String> = []
    init(list: BoardList) { self.list = list; _sort = State(initialValue: list == .trash ? .dropped : .made) }

    private var items: [Record] {
        let base: [Record] = switch list {
        case .all: library.boards
        case .star: library.boards.filter(\.star)
        case .folder(let f): library.boards.filter { $0.folder == f || (f.isEmpty && !library.folders.contains($0.folder)) }
        case .trash: library.trash
        }
        return sort.of(base, up)
    }
    private var gone: [Gone] {
        sort.of(library.gone.map(Gone.folder) + library.trash.map(Gone.board), up) {
            switch $0 { case .folder(let g): (g.name, g.made, g.gone, g.gone); case .board(let r): (r.title, r.created, r.updated, r.trashed ?? 0) }
        }
    }
    private var bare: Bool { list == .trash ? gone.isEmpty : items.isEmpty }

    var body: some View {
        VStack(spacing: 0) {
            if nav.picking {
                Header(title: "\(picked.count)개 선택", closeMark: true, onBack: { stop() }) { if list != .trash { IconButton("trash", "삭제") { askTrash(chosen) } } }
            } else {
                Header(title: list.name, center: false, onTitle: { stage.sheet { BoardPicker(now: list) } }) {
                    switch list {
                    case .trash:
                        Button { stage.dialog { AskBox(title: "휴지통을 비우시겠어요?", message: "삭제한 항목은 복구할 수 없어요", yes: "비우기", tone: .red) { library.emptyTrash() } } } label: {
                            Text("비우기").face(15, .regular, bare ? Look.faint : Look.ink).padding(.horizontal, 20).frame(height: 48).contentShape(.rect)
                        }
                        .buttonStyle(.plain).disabled(bare)
                    default:
                        IconButton("magnifyingglass", "검색") { stage.swap { Search() } }
                        if case .folder(let f) = list { IconButton("more", "더보기") { stage.sheet { FolderMenu(name: f) } } }
                    }
                }
            }
            if bare {
                if !nav.picking, list != .trash { SortButton(sort: $sort, up: $up).padding(.trailing, 16) }
                switch list {
                case .star: Empty(icon: "star.fill", title: "중요 보드가 비어있어요")
                case .trash: Empty(icon: "trash", title: "휴지통이 비어있어요")
                default: Empty(icon: "rectangle.stack", title: "보드가 비어있어요", detail: "녹음하거나 파일을 올리면\n여기에 보드가 생겨요", button: "녹음 받아쓰기", plus: true) { stage.cover { RecordScreen() } }
                }
            } else {
                ScrollView {
                    VStack(spacing: 0) {
                    if !nav.picking { SortButton(sort: $sort, up: $up, trash: list == .trash).padding(.trailing, 16) }
                    LazyVStack(alignment: .leading, spacing: 0) {
                        if list == .trash {
                            Color.clear.frame(height: 7)
                            ForEach(gone) { TrashCard(item: $0).padding(.bottom, 12) }
                        } else { ForEach(Array(groups.enumerated()), id: \.element.0) { i, g in
                            if !g.0.isEmpty { Text(g.0).face(12, .regular, Look.sub).frame(height: 18).frame(height: 24, alignment: .top).padding(.top, i == 0 ? 0 : 6) }
                            ForEach(g.1) { r in card(r).padding(.bottom, 12) }
                        } }
                    }
                    .padding(.horizontal, 18).padding(.bottom, 150)
                    }
                }
                .askAware()
            }
            if nav.picking { bottom }
        }
        .background(Look.ground.ignoresSafeArea())
        .onDisappear { if nav.picking { stop() } }
    }

    private var groups: [(String, [Record])] {
        if sort == .name || sort == .dropped { return [("", items)] }
        var out: [(String, [Record])] = []
        let cal = Calendar.current, now = Date()
        for r in items {
            let d = Date(timeIntervalSince1970: sort == .changed ? r.updated : r.created)
            let days = cal.dateComponents([.day], from: cal.startOfDay(for: d), to: cal.startOfDay(for: now)).day ?? 0
            let c = cal.dateComponents([.year, .month], from: d)
            let g = days <= 0 ? "오늘" : days == 1 ? "어제" : days <= 7 ? "지난 7일" : days <= 30 ? "지난 30일" : c.year == cal.component(.year, from: now) ? "\(c.month!)월" : "\(c.year!)년 \(c.month!)월"
            if out.last?.0 == g { out[out.count - 1].1.append(r) } else { out.append((g, [r])) }
        }
        return out
    }

    private func card(_ r: Record) -> some View {
        BoardCard(record: r, pick: nav.picking ? picked.contains(r.id) : nil) { stage.sheet { BoardMenu(record: r) { begin(r) } } }
            .onTapGesture { if Finger.spent { return }; if nav.picking { if picked.remove(r.id) == nil { picked.insert(r.id) } } else { nav.go(r.route) } }
            .onLongPress { if !nav.picking { begin(r) } }
            .accessibilityElement(children: .contain)
    }

    private func begin(_ r: Record) { picked = [r.id]; nav.picking = true }
    private func stop() { nav.picking = false; picked = [] }
    private var chosen: [Record] { items.filter { picked.contains($0.id) } }

    private var bottom: some View {
        HStack(spacing: 8) {
            PillButton(title: "폴더 이동", tone: .gray, height: 44, on: !picked.isEmpty) { let l = chosen; stage.sheet { MoveSheet(records: l, picking: true) { stop() } } }
            PillButton(title: "내보내기", height: 44, on: !picked.isEmpty) { let l = chosen; stage.sheet { ExportSheet(records: l) } }
        }
        .padding(.horizontal, 24).padding(.top, 16).padding(.bottom, 14).background(Look.page.ignoresSafeArea(edges: .bottom))
    }
    private func askTrash(_ l: [Record]) {
        guard !l.isEmpty else { return }
        stage.dialog { TrashBox(records: l) { stop() } }
    }
}

struct BoardCard: View {
    let record: Record
    var pick: Bool?
    var chosen = false, menu = true
    let more: () -> Void
    @State private var words: [String] = []

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 4) { Pic(record.kindIcon).face(12, .regular, Look.haze); Text(record.kindName).face(12, .regular, Look.faint) }.frame(height: 18)
                HStack(spacing: 6) {
                    if record.star { Pic("star.fill").font(.system(size: 12)).foregroundStyle(Color(hex: 0xF5BE2E)) }
                    Text(record.title).face(16, .semibold).lineLimit(1)
                }
                .frame(height: 22).padding(.vertical, 2)
                Group {
                    if record.progress != nil { Text(record.stage).face(12, .regular, Look.blueText) }
                    else if let f = record.failure { Text(f).face(12, .regular, Look.red).lineLimit(1) }
                    else { Text(dayText(record.created)).face(12, .regular, Look.sub) }
                }
                .frame(height: 18)
                if !words.isEmpty {
                    // 좁은 화면에서는 들어가는 만큼만 보인다
                    ViewThatFits(in: .horizontal) {
                        ForEach((1...words.count).reversed(), id: \.self) { n in
                            HStack(spacing: 4) { ForEach(words.prefix(n), id: \.self) { w in Text(w).face(11, .regular, Look.sub).lineLimit(1).fixedSize().padding(.horizontal, 8).frame(height: 22).background(Look.well, in: .capsule) } }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.top, 8)
                }
            }
            Spacer(minLength: 8)
            if let pick {
                Pic(pick ? "checkmark.square.fill" : "square").face(18, .regular, pick ? Look.blue : Look.sub).frame(width: 48, height: 48).padding(.top, 7).accessibilityLabel(pick ? "선택함" : "선택 안 함")
            } else if menu {
                Button(action: more) { Pic("more").face(18.6, .regular, Look.faint).frame(width: 48, height: 48).contentShape(.rect) }.buttonStyle(.plain).padding(.top, 7).accessibilityLabel("더보기")
            }
        }
        .padding(.leading, 16).padding(.vertical, 16)
        .background(Look.card, in: .rect(cornerRadius: 12))
        .overlay { if pick == true || chosen { RoundedRectangle(cornerRadius: 12).strokeBorder(Look.blue, lineWidth: 2) } }
        .contentShape(.rect(cornerRadius: 12))
        .task(id: record.segments.count) { let t = record.segments.prefix(4000).map(\.text).joined(separator: " "); words = await Task.detached { Prompts.often(t) }.value }
    }
}

struct BoardMenu: View {
    let record: Record
    var pick: (() -> Void)?
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 4) { Pic("folder.solid").face(12, .regular, Look.haze); Text(record.folder.isEmpty ? Library.base : record.folder).face(12, .regular, Look.faint) }.frame(height: 18)
                Text(record.title).face(16, .semibold).lineLimit(2).frame(minHeight: 24)
                Text(dayText(record.created)).face(14, .regular, Look.faint).frame(height: 20)
            }
            .padding(.horizontal, 24).padding(.top, 8).padding(.bottom, 16)
            Divide()
            VStack(spacing: 0) {
                SheetRow(icon: "pencil", title: "이름 변경") { stage.close { stage.dialog { RenameBox(record: record) } } }
                SheetRow(icon: record.star ? "star.slash" : "star", title: record.star ? "중요 보드 해제" : "중요 보드 등록") { record.star.toggle(); library.save(record); let on = record.star; stage.close { stage.say(on ? "중요 보드에 등록되었어요" : "중요 보드에서 해제되었어요") } }
                if let pick { SheetRow(icon: "checkmark.circle", title: "선택") { stage.close(then: pick) } }
                SheetRow(icon: "folder", title: "폴더 이동") { stage.close { stage.sheet { MoveSheet(records: [record]) } } }
                SheetRow(icon: "trash", title: "삭제", tint: Look.red) { stage.close { library.toTrash([record]); stage.say(TrashBox.said) } }
            }
            .padding(.top, 12)
        }
        .padding(.bottom, 24)
    }
}

struct RenameBox: View {
    let record: Record
    @Environment(Library.self) private var library
    var body: some View {
        NameBox(title: "이름 변경", hint: "보드 이름", limit: 164, start: record.title) { record.title = $0; record.raw["title_by"] = "user"; library.save(record) }
    }
}

/// 여러 개를 지울 때만 묻는다. 하나는 바로 옮기고, 휴지통에서 되돌릴 수 있다.
struct TrashBox: View {
    static let said = "휴지통으로 이동되었어요"
    let records: [Record]
    var done: () -> Void = {}
    @Environment(Library.self) private var library
    @Environment(Stage.self) private var stage
    private var title: String { switch records.first?.kind { case .quiz: "퀴즈를 삭제할까요?"; case .slides: "슬라이드를 삭제할까요?"; case .trans: "번역을 삭제할까요?"; default: "선택한 보드를 삭제할까요?" } }
    var body: some View {
        AskBox(title: title, message: "휴지통으로 옮겨지고\n30일 뒤에 완전히 지워져요.", yes: "삭제", tone: .red) { library.toTrash(records); stage.say(TrashBox.said); done() }
    }
}

enum Gone: Identifiable {
    case folder(GoneFolder), board(Record)
    var id: String { switch self { case .folder(let g): g.id; case .board(let r): r.id } }
    var title: String { switch self { case .folder(let g): g.name; case .board(let r): r.title } }
    var made: Double { switch self { case .folder(let g): g.made; case .board(let r): r.created } }
    var isFolder: Bool { if case .folder = self { true } else { false } }
    @MainActor func back(_ library: Library, _ stage: Stage) {
        switch self { case .folder(let g): library.restore(g); case .board(let r): library.restore([r]) }
        stage.say("복원이 완료되었어요")
    }
    @MainActor func erase(_ library: Library) { switch self { case .folder(let g): library.erase(g); case .board(let r): library.erase(r) } }
}

/// 휴지통의 카드에는 이름과 날짜만 있다. 폴더에는 폴더라고 적는다.
private struct TrashCard: View {
    let item: Gone
    @Environment(Library.self) private var library
    @Environment(Stage.self) private var stage
    var body: some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 4) {
                if item.isFolder { HStack(spacing: 6) { Pic("folder.fill").font(.system(size: 11)); Text("폴더") }.face(12, .regular, Look.faint).frame(height: 18).padding(.bottom, -4) }
                Text(item.title).face(16, .semibold).lineLimit(1).frame(height: 22)
                Text(dayText(item.made)).face(12, .regular, Look.sub).frame(height: 18)
            }
            Spacer(minLength: 0)
            Button(action: more) { Pic("more").face(18.6, .regular, Look.faint).frame(width: 48, height: 48).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("더보기")
        }
        .padding(.leading, 16).frame(height: item.isFolder ? 100 : 86).background(Look.card, in: .rect(cornerRadius: 12)).contentShape(.rect(cornerRadius: 12)).accessibilityElement(children: .contain)
        .onTapGesture { let what = item.isFolder ? "폴더" : "보드"; stage.dialog { AskBox(title: "\(what)를 열 수 없어요", message: "\(what) 복원 후 확인해 주세요", yes: "복원") { item.back(library, stage) } } }
        .onLongPress(more)
    }
    private func more() { stage.sheet { TrashMenu(item: item) } }
}

private struct TrashMenu: View {
    let item: Gone
    @State private var looking = false
    @Environment(Library.self) private var library
    @Environment(Stage.self) private var stage
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if looking, case .folder(let g) = item { boards(library.inside(g)) } else {
                if item.isFolder { SheetRow(icon: "board", title: "보드 보기") { looking = true } }
                SheetRow(icon: "arrow.counterclockwise", title: "복원하기") { stage.close { item.back(library, stage) } }
                SheetRow(icon: "trash", title: "영구 삭제", tint: Look.red) { stage.close { stage.dialog { AskBox(title: "영구 삭제하시겠어요?", message: "삭제한 항목은 복구할 수 없어요", yes: "영구 삭제", tone: .red) { item.erase(library) } } } }
            }
        }
        .padding(.bottom, 24)
    }
    @ViewBuilder private func boards(_ list: [Record]) -> some View {
        ZStack(alignment: .leading) {
            Text("보드 보기").face(16, .semibold).frame(maxWidth: .infinity)
            Button { looking = false } label: { Pic("arrow.left").face(18).frame(width: 48, height: 48).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("뒤로").padding(.leading, 8)
        }
        .frame(height: 48).padding(.bottom, 4)
        if list.isEmpty { Text("보드가 비어있어요").face(14, .regular, Look.sub).frame(maxWidth: .infinity).frame(height: 62) }
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                ForEach(list) { r in
                    VStack(alignment: .leading, spacing: 0) {
                        Text(r.title).face(15, .medium).lineLimit(1).frame(height: 22)
                        Text(dayText(r.created)).face(11, .regular, Look.sub).frame(height: 16)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 22).frame(height: 62)
                }
            }
        }
        .frame(height: CGFloat(min(list.count, 8)) * 62)
    }
}

/// 오른쪽 위의 정렬 단추
struct SortButton: View {
    @Binding var sort: Sort
    @Binding var up: Bool
    var trash = false
    @Environment(Stage.self) private var stage
    var body: some View {
        Button { stage.sheet { SortSheet(sort: $sort, up: $up, trash: trash) } } label: {
            HStack(spacing: 6) { Text(sort.rawValue).face(14); Pic("chevron.down").face(13, .regular, Look.faint) }.padding(.trailing, 2.7).frame(height: 24).contentShape(.rect)
        }
        .buttonStyle(.plain).frame(maxWidth: .infinity, alignment: .trailing).padding(.top, 8).accessibilityLabel("정렬").accessibilityValue(sort.rawValue)
    }
}

struct SortSheet: View {
    @Binding var sort: Sort
    @Binding var up: Bool
    var trash = false
    @Environment(Stage.self) private var stage
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("정렬").face(14, .regular, Look.faint).frame(height: 20).padding(.horizontal, 24).padding(.vertical, 12)
            ForEach(Sort.allCases.filter { trash || $0 != .dropped }, id: \.self) { s in
                SheetRow(title: s.rawValue, mark: s == sort ? (up ? "arrow.up" : "arrow.down") : nil) { if s == sort { up.toggle() } else { sort = s; up = false }; stage.close() }
            }
        }
        .padding(.bottom, 24)
    }
}

private struct BoardPicker: View {
    let now: BoardList
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    var body: some View {
        VStack(spacing: 0) {
            row(.all, "board"); row(.star, "star")
            Divide().padding(.vertical, 8)
            ScrollView { VStack(spacing: 0) { ForEach([""] + library.folders, id: \.self) { row(.folder($0), "folder") } } }.frame(maxHeight: CGFloat(min(8, library.folders.count + 1)) * 48)
            Divide().padding(.vertical, 8)
            row(.trash, "trash")
        }
        .padding(.top, 8).padding(.bottom, 24)
    }
    private func row(_ b: BoardList, _ icon: String) -> some View {
        SheetRow(icon: icon, title: b.name, mark: b == now ? "checkmark" : nil) { stage.close { if b != now { nav.replace(.boards(b)) } } }
    }
}

struct MoveSheet: View {
    let records: [Record]
    var picking = false
    var done: () -> Void = {}
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    @State private var to: String?
    var body: some View {
        let now = !picking && records.count == 1 ? records[0].folder : nil
        VStack(alignment: .leading, spacing: 0) {
            if let now { HStack(spacing: 6) {
                Pic("folder.fill").font(.system(size: 13)).frame(width: 18)
                Text(now.isEmpty ? Library.base : now)
            }
            .face(13, .regular, Look.sub).frame(height: 18).padding(.leading, 12).padding(.top, 12).padding(.bottom, 12) }
            ScrollView { VStack(spacing: 0) { ForEach(([""] + library.folders).filter { $0 != now }, id: \.self) { f in SheetRow(title: f.isEmpty ? Library.base : f, mark: to == f ? "checkmark" : nil) { to = f } } } }
                .frame(height: CGFloat(min(8, library.folders.count + (now == nil ? 1 : 0))) * 48)
            PillButton(title: "이동", on: to != nil) { let f = to!; library.move(records, to: f); stage.close { done(); stage.say("보드가 이동되었어요") } }.padding(.horizontal, 22).padding(.top, 24)
        }
        .padding(.bottom, 24)
    }
}

// MARK: 찾기
struct Search: View {
    @Environment(Stage.self) private var stage
    @Environment(Prefs.self) private var prefs
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @State private var text = ""
    @State private var asked = ""
    @State private var from: Date?
    @State private var to: Date?
    @State private var folders: Set<String> = []
    @State private var kinds: Set<Record.Kind> = []
    @FocusState private var typing: Bool

    private var active: Bool { !asked.isEmpty || from != nil || !folders.isEmpty || !kinds.isEmpty }
    private var found: [Record] {
        guard active else { return [] }
        let q = asked.lowercased()
        return library.boards.filter { r in
            let d = Date(timeIntervalSince1970: r.created)
            return (q.isEmpty || r.title.lowercased().contains(q) || r.memo.lowercased().contains(q) || r.segments.contains { $0.text.lowercased().contains(q) } || (r.docs["summary"]?.text.lowercased().contains(q) ?? false))
                && (from == nil || (d >= from! && d < Calendar.current.date(byAdding: .day, value: 1, to: to ?? from!)!))
                && (folders.isEmpty || folders.contains(r.folder)) && (kinds.isEmpty || kinds.contains(r.kind))
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            VStack(spacing: 8) {
                HStack(spacing: 10) {
                    Pic("magnifyingglass").face(20, .regular, Look.sub).frame(width: 24)
                    TextField("", text: $text, prompt: Text("검색어를 입력해 주세요").foregroundStyle(Look.faint)).face(18).focused($typing).submitLabel(.search).autocorrectionDisabled()
                        .onSubmit { seek(text) }
                    if !text.isEmpty { Button { text = ""; asked = "" } label: { Pic("xmark.circle.fill").face(17, .regular, Look.faint) }.buttonStyle(.plain).accessibilityLabel("텍스트 지우기") }
                    Button { stage.close() } label: { Text("취소").face(14).frame(width: 56, height: 32).contentShape(.rect) }.buttonStyle(.plain)
                }
                .padding(.leading, 20).padding(.trailing, 8).frame(height: 48)
                HStack(spacing: 8) {
                    chip(from == nil ? "날짜" : dates, from != nil, { from = nil; to = nil }) { stage.sheet(grip: false) { DaySheet(from: $from, to: $to) } }
                    chip(folders.isEmpty ? "폴더" : folders.count == 1 ? (folders.first!.isEmpty ? Library.base : folders.first!) : "폴더 \(folders.count)", !folders.isEmpty, { folders = [] }) { stage.sheet { CheckSheet(title: "폴더", items: ([""] + library.folders).map { ($0, $0.isEmpty ? Library.base : $0) }, picked: $folders) } }
                    chip(kinds.isEmpty ? "파일 유형" : kinds.count == 1 ? ["record": "녹음", "youtube": "YouTube"][kinds.first!.rawValue] ?? "파일" : "파일 유형 \(kinds.count)", !kinds.isEmpty, { kinds = [] }) { stage.sheet { CheckSheet(title: "파일 유형", items: [(Record.Kind.record, "녹음"), (.youtube, "YouTube"), (.file, "파일")], picked: $kinds) } }
                    Spacer()
                }
                .padding(.horizontal, 18)
            }
            .padding(.bottom, 11).background(Look.page.ignoresSafeArea(edges: .top))
            if active, found.isEmpty {
                VStack(spacing: 4) { Text("검색 결과가 없어요").face(16, .medium).frame(height: 24); Text("다른 검색어를 입력해 보세요").face(14, .regular, Look.sub).frame(height: 20) }.frame(maxWidth: .infinity, maxHeight: .infinity).padding(.bottom, 56)
            } else if !active {
                if !prefs.searches.isEmpty {
                    HStack { Text("최근 검색어").face(14, .medium); Spacer(); Button { prefs.searches = [] } label: { Text("전체 삭제").face(13).padding(.horizontal, 16).frame(height: 32).contentShape(.rect) }.buttonStyle(.plain) }.padding(.leading, 18).padding(.trailing, 10).padding(.top, 12)
                    ScrollView {
                        VStack(spacing: 0) {
                            ForEach(prefs.searches, id: \.self) { q in
                                HStack(spacing: 0) {
                                    Button { text = q; typing = false; seek(q) } label: { Text(q).face(15).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading).padding(.leading, 18).frame(height: 48).contentShape(.rect) }.buttonStyle(RowPressed())
                                    IconButton("xmark", "삭제", size: 13) { prefs.searches.removeAll { $0 == q } }
                                }
                                .padding(.trailing, 6)
                            }
                        }
                        .padding(.top, 2)
                    }
                    .scrollDismissesKeyboard(.immediately)
                } else { Spacer() }
            } else {
                ScrollView {
                    LazyVStack(spacing: 12) {
                        ForEach(found) { r in BoardCard(record: r) { stage.sheet { BoardMenu(record: r) } }.onTapGesture { stage.close(); nav.go(r.route) } }
                    }
                    .padding(.horizontal, 16).padding(.vertical, 24)
                }
                .scrollDismissesKeyboard(.immediately)
            }
        }
        .contentShape(.rect).onTapGesture { typing = false }
        .onAppear { typing = true }
    }
    private func seek(_ q: String) {
        asked = q.trimmingCharacters(in: .whitespaces)
        if !asked.isEmpty { prefs.searches = Array(([asked] + prefs.searches.filter { $0 != asked }).prefix(20)) }
    }
    private var dates: String { let f = DateFormatter(); f.dateFormat = "M.d"; return f.string(from: from!) + (to == nil || to == from ? "" : "–" + f.string(from: to!)) }
    private func chip(_ t: String, _ on: Bool, _ clear: @escaping () -> Void, _ go: @escaping () -> Void) -> some View {
        Button { typing = false; go() } label: { HStack(spacing: 4) { Text(t).face(14, .regular, on ? Look.blueText : Look.ink).lineLimit(1); Pic(on ? "xmark" : "chevron.down").face(12) }.padding(.leading, 12).padding(.trailing, 10).frame(height: 36).background(on ? Look.mark : .clear, in: .capsule).hairline(.capsule, on ? Look.blue : Look.edge) }.buttonStyle(Pressed())
            .overlay(alignment: .trailing) { if on { Button(action: clear) { Color.clear.frame(width: 30, height: 36).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("필터 해제") } }
    }
}

private struct CheckSheet<T: Hashable>: View {
    let title: String, items: [(T, String)]
    @Binding var picked: Set<T>
    @State private var mine: Set<T> = []
    @Environment(Stage.self) private var stage
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack { Text(title).face(16, .bold); Spacer(); ResetButton(high: 32) { mine = [] } }.padding(.leading, 24).padding(.trailing, 12).frame(height: 56)
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(items, id: \.0) { k, name in
                        Button { if mine.remove(k) == nil { mine.insert(k) } } label: {
                            HStack(spacing: 12) { Text(name).face(16).lineLimit(1); Spacer(); CheckMark(on: mine.contains(k)) }.padding(.leading, 24).padding(.trailing, 26).frame(height: 48).contentShape(.rect)
                        }
                        .buttonStyle(RowPressed())
                    }
                }
            }
            .frame(height: CGFloat(min(8, items.count)) * 48)
            PillButton(title: "검색") { picked = mine; stage.close() }.padding(.horizontal, 24).padding(.top, 24)
        }
        .padding(.bottom, 24).onAppear { mine = picked }
    }
}

/// 네모 체크
struct CheckMark: View {
    let on: Bool
    var body: some View {
        RoundedRectangle(cornerRadius: 5.5).fill(on ? Look.blueText : .clear).overlay { if on { Pic("checkmark").font(.system(size: 10, weight: .semibold)).foregroundStyle(Look.page) } else { RoundedRectangle(cornerRadius: 5.5).strokeBorder(Look.faint, lineWidth: 1) } }.frame(width: 20, height: 20)
    }
}

struct ResetButton: View {
    var high: CGFloat = 30
    let go: () -> Void
    var body: some View { Button(action: go) { HStack(spacing: 4) { Text("초기화").face(14); Pic("refresh").face(12) }.foregroundStyle(Look.ink).padding(.leading, 16).padding(.trailing, 12).frame(height: high).contentShape(.rect) }.buttonStyle(.plain) }
}

/// 모서리가 둥근 아래쪽 세모
private struct Down: View {
    var body: some View {
        let p = Path { p in p.move(to: .init(x: 1.6, y: 1.6)); p.addLine(to: .init(x: 8.6, y: 1.6)); p.addLine(to: .init(x: 5.1, y: 5.8)); p.closeSubpath() }
        ZStack { p.fill(Look.ink); p.stroke(Look.ink, style: .init(lineWidth: 3, lineJoin: .round)) }.frame(width: 10.2, height: 8).accessibilityHidden(true)
    }
}

private struct DaySheet: View {
    @Binding var from: Date?
    @Binding var to: Date?
    @State private var a: Date?
    @State private var b: Date?
    @State private var picking = false
    @State private var year = Calendar.current.component(.year, from: .now)
    @State private var chosen = 0
    @State private var month = Calendar.current.dateInterval(of: .month, for: .now)!.start
    @Environment(Stage.self) private var stage
    private let cal: Calendar = { var c = Calendar.current; c.firstWeekday = 1; return c }()
    private var today: Date { cal.startOfDay(for: .now) }

    var body: some View { if picking { months } else { calendar } }

    private var calendar: some View {
        VStack(spacing: 0) {
            HStack { Text("조회기간").face(16, .bold); Spacer(); ResetButton { a = nil; b = nil } }.frame(height: 30).padding(.leading, 2).padding(.trailing, -10).padding(.bottom, 12)
            HStack(spacing: 8) {
                ForEach([7, 30, 90], id: \.self) { n in
                    let start = cal.date(byAdding: .day, value: -n, to: today)!
                    let on = a == start && b == today
                    Button { a = start; b = today; month = cal.dateInterval(of: .month, for: today)!.start } label: { Text("\(n)일 전").face(14, .regular, on ? Look.blueText : Look.ink).frame(maxWidth: .infinity).frame(height: 36).hairline(.capsule, on ? Look.blue : Look.edge) }.buttonStyle(Pressed())
                }
            }
            .padding(.horizontal, 2)
            HStack(spacing: 18) {
                IconButton("chevron.left", "이전 달", size: 16) { month = cal.date(byAdding: .month, value: -1, to: month)! }
                Button { let c = cal.dateComponents([.year, .month], from: month); year = c.year!; chosen = c.month!; picking = true } label: {
                    HStack(spacing: 13) { Text(month.formatted(.verbatim("\(year: .defaultDigits). \(month: .defaultDigits).", timeZone: .current, calendar: cal))).face(24, .bold); Down() }.frame(minWidth: 134.5, minHeight: 44, alignment: .leading).contentShape(.rect)
                }
                .buttonStyle(.plain).accessibilityLabel("월 선택")
                let last = month >= cal.dateInterval(of: .month, for: today)!.start
                IconButton("chevron.left", "다음 달", size: 16, color: last ? Look.faint : Look.ink) { month = cal.date(byAdding: .month, value: 1, to: month)! }.scaleEffect(x: -1).disabled(last)
            }
            .frame(height: 44).padding(.top, 24).padding(.bottom, 12)
            HStack(spacing: 0) { ForEach(["일", "월", "화", "수", "목", "금", "토"], id: \.self) { Text($0).face(13, .regular, Look.sub).frame(maxWidth: .infinity).frame(height: 28) } }.padding(.bottom, 9.8)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 7), spacing: 9.25) {
                ForEach(days, id: \.self) { d in
                    let off = d > today || !cal.isDate(d, equalTo: month, toGranularity: .month)
                    let end = d == a || d == b, mid = a != nil && b != nil && d > a! && d < b!
                    Button { pick(d) } label: {
                        Text("\(cal.component(.day, from: d))").face(16, .regular, end ? .white : off ? Look.faint : Look.ink).frame(width: 44, height: 44)
                            .background(end ? Look.blue : d == today ? Look.well : .clear, in: .circle).frame(maxWidth: .infinity).background(mid ? Look.mark : .clear)
                    }
                    .buttonStyle(.plain).disabled(d > today)
                }
            }
            PillButton(title: "검색", height: 52) { from = a; to = b ?? a; stage.close() }.padding(.top, 37)
        }
        .padding(.horizontal, 22).padding(.top, 12).padding(.bottom, 24).onAppear { a = from; b = to }
    }
    private var months: some View {
        let now = cal.dateComponents([.year, .month], from: today)
        return VStack(spacing: 0) {
            ZStack { Text("월 선택").face(16, .medium); HStack { IconButton("arrow.left", "뒤로", size: 17) { picking = false }; Spacer() }.padding(.leading, -14) }.frame(height: 48).padding(.bottom, 4)
            HStack(spacing: 18) {
                IconButton("chevron.left", "이전 해", size: 16) { year -= 1 }
                Text(String(year)).face(24, .bold).fixedSize().frame(width: 62)
                IconButton("chevron.left", "다음 해", size: 16, color: year >= now.year! ? Look.faint : Look.ink) { year += 1; if year == now.year! { chosen = min(chosen, now.month!) } }.scaleEffect(x: -1).disabled(year >= now.year!)
            }
            .frame(height: 44).padding(.bottom, 4)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 4), spacing: 12) {
                ForEach(1...12, id: \.self) { m in
                    let off = year == now.year! && m > now.month!, on = m == chosen
                    Button { chosen = m } label: { Text("\(m)월").face(16, on ? .semibold : .regular, on ? Look.page : off ? Look.faint : Look.ink).frame(width: 56, height: 56).background(on ? Look.blueText : .clear, in: .circle).frame(maxWidth: .infinity).contentShape(.rect) }.buttonStyle(.plain).disabled(off).accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            PillButton(title: "확인", height: 52) { month = cal.date(from: DateComponents(year: year, month: chosen, day: 1))!; picking = false }.padding(.top, 28)
        }
        .padding(.horizontal, 22).padding(.top, 4).padding(.bottom, 24)
    }
    private var days: [Date] {
        let lead = cal.component(.weekday, from: month) - 1, count = cal.range(of: .day, in: .month, for: month)!.count
        return (0..<((lead + count + 6) / 7 * 7)).map { cal.date(byAdding: .day, value: $0 - lead, to: month)! }
    }
    private func pick(_ d: Date) { if a == nil || b != nil { a = d; b = nil } else if d < a! { b = a; a = d } else { b = d } }
}
