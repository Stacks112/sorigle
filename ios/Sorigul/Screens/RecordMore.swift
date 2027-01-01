import PDFKit
import SwiftUI
import UniformTypeIdentifiers

/// 기록의 ⋮ 화면
struct RecordMore: View {
    let record: Record
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    var body: some View {
        VStack(spacing: 0) {
            Header("더보기")
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    HStack(spacing: 4) { Pic("folder.solid").face(15, .regular, Look.haze); Text(record.folder.isEmpty ? Library.base : record.folder).face(13, .regular, Look.faint).padding(.top, 1) }.frame(height: 18)
                    Text(record.title).face(18, .semibold).padding(.top, 13)
                    Text(dayText(record.created)).face(13, .regular, Look.faint).padding(.top, 9)
                }
                .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.top, 9).padding(.bottom, 15)
                Divide(side: 16)
                VStack(spacing: 0) {
                    row("pencil", "이름 변경") { stage.dialog { RenameBox(record: record) } }
                    row(record.star ? "star.slash" : "star", record.star ? "중요 보드 해제" : "중요 보드 등록") { record.star.toggle(); library.save(record); stage.say(record.star ? "중요 보드에 등록되었어요" : "중요 보드에서 해제되었어요") }
                    row("folder", "폴더 이동") { stage.sheet { MoveSheet(records: [record]) } }
                    if let u = library.audio(record) { row("audio", "음성 다운로드") { sound(u) } }
                    if !record.segments.isEmpty { row("doc.text", record.isDoc ? "본문 다운로드" : "스크립트 다운로드") { nav.go(.download(record)) } }
                    row("trash", "삭제", Look.red) { nav.back(2); library.toTrash([record]); stage.say(TrashBox.said) }
                }
                if record.isBoard {
                    HStack(spacing: 6) {
                        Pic("info.circle.fill").face(16, .regular, Look.blueText).frame(width: 18)
                        Text("다른 언어로 받아쓰기 할까요?").face(14)
                        Spacer()
                        PillButton(title: "다시 받아쓰기", tone: .line, height: 32, wide: false) { stage.sheet { AgainSheet(record: record) } }
                    }
                    .padding(.horizontal, 16).padding(.top, 8)
                }
            }
        }
        .background(Look.page.ignoresSafeArea())
    }
    /// 녹음을 기록 이름으로 베껴 공유 판을 연다.
    private func sound(_ from: URL) {
        let ext = from.pathExtension, name = Library.safe(record.title)
        let to = URL.temporaryDirectory.appending(path: name.lowercased().hasSuffix("." + ext.lowercased()) ? name : name + "." + ext)
        do { try? FileManager.default.removeItem(at: to); try FileManager.default.copyItem(at: from, to: to); FilePicker.share([to]) } catch { stage.say("파일을 만들지 못했어요") }
    }
    private func row(_ icon: String, _ title: String, _ tint: Color = Look.ink, _ go: @escaping () -> Void) -> some View {
        Button(action: go) { HStack(spacing: 8) { Pic(icon).face(18, .regular, tint).frame(width: 24); Text(title).face(16, .regular, tint); Spacer() }.padding(.horizontal, 16).frame(height: 56).contentShape(.rect) }.buttonStyle(RowPressed())
    }
}

struct AgainSheet: View {
    let record: Record
    @Environment(Stage.self) private var stage
    @Environment(Work.self) private var work
    @Environment(Prefs.self) private var prefs
    @State private var setup = Work.Setup()
    var body: some View {
        VStack(spacing: 0) {
            SetupRows(setup: $setup, height: 48, side: 24, keep: false)
            PillButton(title: "받아쓰기") {
                let s = setup
                stage.close {
                    let go = { if s.folder != record.folder { record.folder = s.folder }; work.hear(record, s) }
                    if record.segments.isEmpty { go() } else { stage.dialog { AskBox(title: "다시 받아쓸까요?", message: "지금 스크립트와 고친 글이\n새로 받아쓴 글로 바뀌어요.", yes: "받아쓰기", onYes: go) } }
                }
            }
            .padding(.horizontal, 24).padding(.top, 24)
        }
        .padding(.bottom, 24)
        .onAppear { setup = .init(lang: record.lang.isEmpty ? prefs.lang : record.lang, folder: record.folder, people: prefs.showPeople, words: prefs.useWords) }
    }
}

/// 언어, 요약, 저장 폴더, 참석자 표시, 단어장
struct SetupRows: View {
    @Binding var setup: Work.Setup
    var height: CGFloat = 56
    var side: CGFloat = 16
    /// 고른 언어와 요약 틀을 다음에도 쓰는가. 한 기록만 다시 받아쓸 때는 두지 않는다
    var keep = true
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    var body: some View {
        VStack(spacing: 0) {
            row("언어", Lang.name(setup.lang)) { stage.sheet { PickSheet(items: Lang.hear, now: setup.lang) { setup.lang = $0; if keep { prefs.lang = $0 } } } }
            row("요약", prefs.form(setup.form)?.name ?? "맞춤 요약") { stage.sheet { PickSheet(items: [("", "맞춤 요약")] + (prefs.forms + Prompts.forms).map { ($0.id, $0.name) }, now: setup.form) { setup.form = $0; if keep { prefs.lastForm = $0 } } } }
            row("저장 폴더", setup.folder.isEmpty ? Library.base : setup.folder) { stage.sheet { PickSheet(items: ([""] + library.folders).map { ($0, $0.isEmpty ? Library.base : $0) }, now: setup.folder) { setup.folder = $0 } } }
            SwitchRow(title: "참석자 표시", note: "대화에 참여한 사람을 목소리로 나눠서 보여 줘요. 목소리가 비슷하거나 겹치면 틀릴 수 있어요.", height: height, side: side, on: Binding { setup.people } set: { setup.people = $0; prefs.showPeople = $0 })
            SwitchRow(title: "단어장", note: "단어장에 넣은 말을 더 정확하게 알아들어요", height: height, side: side, on: Binding { setup.words } set: { setup.words = $0; prefs.useWords = $0 })
        }
    }
    private func row(_ t: String, _ v: String, _ go: @escaping () -> Void) -> some View {
        Button(action: go) { HStack(spacing: 4) { Text(t).face(16); Spacer(); Text(v).face(14, .regular, Look.sub).lineLimit(1); Pic("chevron.right").face(14, .regular, Look.faint).frame(width: 24) }.padding(.horizontal, side).frame(height: height).contentShape(.rect) }.buttonStyle(RowPressed())
    }
}

struct PickSheet: View {
    var title: String?
    let items: [(String, String)]
    let now: String
    var big: CGFloat?
    let pick: (String) -> Void
    @Environment(Stage.self) private var stage
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if let title, let big { Text(title).face(big, .semibold).frame(height: big > 16 ? 28 : 24).padding(.horizontal, 24).padding(.top, 16).padding(.bottom, 12) }
            else if let title { Text(title).face(13, .regular, Look.sub).frame(height: 18).padding(.horizontal, 22).padding(.vertical, 12) }
            ScrollView { VStack(spacing: 0) { ForEach(items, id: \.0) { k, name in SheetRow(title: name, mark: k == now ? "checkmark" : nil) { pick(k); stage.close() } } } }
                .frame(maxHeight: big != nil && items.count > 11 ? .infinity : CGFloat(min(11, items.count)) * 48).scrollBounceBehavior(.basedOnSize)
        }
        .padding(.top, title == nil ? 8 : 0).padding(.bottom, big != nil && items.count > 11 ? 0 : 24)
    }
}

// MARK: 내보내기
enum Export {
    static let types = ["txt", "hwpx", "docx", "smi", "vtt", "srt", "xml", "sorigul"]
    static func name(_ t: String) -> String { t == "sorigul" ? "소리글 기록 (.sorigul.json)" : t }

    @MainActor static func file(_ r: Record, _ type: String, people: Bool, stamps: Bool, _ library: Library) throws -> URL {
        if type == "sorigul" { return try library.exportFile(r) }
        let u = URL.temporaryDirectory.appending(path: Library.safe(r.title) + "." + type)
        if type == "docx" || type == "hwpx" {
            let rows = [(r.title, Docx.Style.title), (dayText(r.created), .plain)] + r.paragraphs.map { p in ((stamps && p.page == nil ? "[\(clock(p.start))] " : "") + (people && p.spk != nil ? r.name(p.spk) + ": " : "") + p.text, Docx.Style.plain) }
            try (type == "docx" ? Docx.write(rows) : Hwpx.write(r.title, rows)).write(to: u, options: .atomic)
            return u
        }
        let esc = Docx.clean
        func time(_ t: Double, _ dot: String) -> String { let ms = Int((t * 1000).rounded()); return String(format: "%02d:%02d:%02d%@%03d", ms / 3600000, ms / 60000 % 60, ms / 1000 % 60, dot, ms % 1000) }
        let rows = r.segments.filter { !$0.text.trimmingCharacters(in: .whitespaces).isEmpty && $0.page == nil }
        let said = { (s: Segment) in (people && s.spk != nil ? r.name(s.spk) + ": " : "") + s.text }
        let text: String = switch type {
        case "srt": rows.enumerated().map { "\($0.offset + 1)\n\(time($0.element.start, ",")) --> \(time($0.element.end, ","))\n\(said($0.element))\n" }.joined(separator: "\n")
        case "vtt": "WEBVTT\n\n" + rows.map { "\(time($0.start, ".")) --> \(time($0.end, "."))\n\(esc(said($0)))\n" }.joined(separator: "\n")
        case "smi": "<SAMI><HEAD><TITLE>\(esc(r.title))</TITLE><STYLE TYPE=\"text/css\"><!-- .KRCC {Name:Korean; lang:ko-KR; SAMIType:CC;} --></STYLE></HEAD><BODY>\n" + rows.map { "<SYNC Start=\(Int($0.start * 1000))><P Class=KRCC>\(esc(said($0)))\n<SYNC Start=\(Int($0.end * 1000))><P Class=KRCC>&nbsp;" }.joined(separator: "\n") + "\n</BODY></SAMI>"
        case "xml": "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<script title=\"\(esc(r.title).replacingOccurrences(of: "\"", with: "&quot;"))\">\n" + rows.map { "  <line start=\"\($0.start)\" end=\"\($0.end)\"\(people && $0.spk != nil ? " speaker=\"\(esc(r.name($0.spk)).replacingOccurrences(of: "\"", with: "&quot;"))\"" : "")>\(esc($0.text))</line>" }.joined(separator: "\n") + "\n</script>\n"
        default: r.title + "\n" + dayText(r.created) + "\n\n" + r.text(stamps: stamps, people: people) + "\n"
        }
        try Data(text.utf8).write(to: u, options: .atomic)
        return u
    }
}

/// 가장 단순한 워드 문서. 압축하지 않은 zip 하나에 세 파일을 담는다.
enum Docx {
    enum Style { case title, head, plain }
    /// XML 안에 넣을 수 있게 다듬는다.
/// XML 에 넣을 글. 특수 문자를 바꾸고, XML 에 쓸 수 없는 글자는 뺀다.
    static func clean(_ s: String) -> String {
        var out = String.UnicodeScalarView()
        for c in s.unicodeScalars {
            switch c.value {
            case 38: out.append(contentsOf: "&amp;".unicodeScalars)
            case 60: out.append(contentsOf: "&lt;".unicodeScalars)
            case 62: out.append(contentsOf: "&gt;".unicodeScalars)
            case 9, 10, 32..<0xFFFE, 0x10000...: out.append(c)
            default: break
            }
        }
        return String(out)
    }
    static func write(_ rows: [(String, Style)]) -> Data {
        let font = "<w:rFonts w:ascii=\"Arial\" w:hAnsi=\"Arial\" w:eastAsia=\"Malgun Gothic\" w:cs=\"Arial\"/>"
        let page = "<w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/><w:pgMar w:top=\"1440\" w:right=\"1300\" w:bottom=\"1440\" w:left=\"1300\" w:header=\"720\" w:footer=\"720\" w:gutter=\"0\"/></w:sectPr>"   // A4
        let body = rows.flatMap { r in r.0.components(separatedBy: "\n").map { ($0, r.1) } }.map { t, s in
            let size = s == .title ? 36 : s == .head ? 28 : 21
            return "<w:p><w:pPr><w:spacing w:after=\"\(s == .plain ? 120 : 200)\" w:line=\"312\" w:lineRule=\"auto\"/></w:pPr><w:r><w:rPr>\(font)\(s == .plain ? "" : "<w:b/>")<w:sz w:val=\"\(size)\"/></w:rPr><w:t xml:space=\"preserve\">\(clean(t))</w:t></w:r></w:p>"
        }.joined()
        let head = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
        return zip([
            ("[Content_Types].xml", head + "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>"),
            ("_rels/.rels", head + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>"),
            ("word/document.xml", head + "<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>\(body)\(page)</w:body></w:document>"),
        ])
    }
    private static let table: [UInt32] = (0..<256).map { i in (0..<8).reduce(UInt32(i)) { c, _ in c & 1 == 1 ? 0xEDB88320 ^ (c >> 1) : c >> 1 } }
    static func crc(_ d: Data) -> Int { Int(~d.reduce(UInt32.max) { table[Int(($0 ^ UInt32($1)) & 255)] ^ ($0 >> 8) }) }
    static func zip(_ files: [(String, String)]) -> Data {
        var out = Data(), index = Data()
        func n(_ v: Int, _ size: Int) -> Data { Data((0..<size).map { UInt8(truncatingIfNeeded: v >> ($0 * 8)) }) }
        for (name, text) in files {
            let d = Data(text.utf8), crc = Docx.crc(d), at = out.count
            let info = n(20, 2) + n(0x800, 2) + n(0, 2) + n(0, 2) + n(0x21, 2) + n(crc, 4) + n(d.count, 4) + n(d.count, 4) + n(name.utf8.count, 2) + n(0, 2)
            out += n(0x04034b50, 4) + info + Data(name.utf8) + d
            index += n(0x02014b50, 4) + n(20, 2) + info + n(0, 2) + n(0, 2) + n(0, 2) + n(0, 4) + n(at, 4) + Data(name.utf8)
        }
        let at = out.count
        return out + index + n(0x06054b50, 4) + n(0, 4) + n(files.count, 2) + n(files.count, 2) + n(index.count, 4) + n(at, 4) + n(0, 2)
    }
}

private struct ExportRows: View {
    @Binding var type: String
    @Binding var people: Bool
    @Binding var stamps: Bool
    var height: CGFloat = 48
    let sheet: Bool
    @Environment(Stage.self) private var stage
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("파일 형식").face(14, .regular, sheet ? Look.sub : Look.ink).frame(height: 20).padding(.horizontal, sheet ? 16 : 18).padding(.bottom, sheet ? 8 : 10)
            Button { stage.sheet { PickSheet(title: "파일 형식", items: Export.types.map { ($0, Export.name($0)) }, now: type) { type = $0 } } } label: {
                HStack { Text(Export.name(type)).face(15); Spacer(); Pic("chevron.down").face(13, .medium, Look.sub) }.padding(.horizontal, 20).frame(height: 56).background(Look.well, in: .rect(cornerRadius: 16))
            }
            .buttonStyle(Pressed()).padding(.horizontal, sheet ? 16 : 18)
            Divide(side: sheet ? 16 : 18).padding(.top, 20).padding(.bottom, sheet ? 20 : 8)
            if type != "sorigul" {
                SwitchRow(title: "참석자 표시", note: "말한 사람의 이름을 함께 적어요", height: height, side: sheet ? 24 : 16, size: 16, on: $people)
                if ["txt", "docx"].contains(type) { SwitchRow(title: "타임스탬프", height: height, side: sheet ? 24 : 16, size: 16, on: $stamps) }
            }
        }
    }
}

struct Download: View {
    let records: [Record]
    @Environment(Library.self) private var library
    @Environment(Stage.self) private var stage
    @State private var type = "txt"
    @State private var people = true
    @State private var stamps = true
    var body: some View {
        VStack(spacing: 0) {
            Header(records.first?.isDoc == true ? "본문 다운로드" : "스크립트 다운로드")
            ExportRows(type: $type, people: $people, stamps: $stamps, height: 56, sheet: false).padding(.top, 8)
            Spacer()
            PillButton(title: "확인") { Send.go(records, type, people, stamps, library, stage) }.padding(.horizontal, 24).padding(.bottom, 24)
        }
        .background(Look.page.ignoresSafeArea())
    }
}

struct ExportSheet: View {
    let records: [Record]
    @Environment(Library.self) private var library
    @Environment(Stage.self) private var stage
    @State private var type = "txt"
    @State private var people = false
    @State private var stamps = false
    var body: some View {
        VStack(spacing: 0) {
            Text("스크립트 내보내기").face(18, .semibold).frame(height: 28).padding(.top, 14).padding(.bottom, 12)
            ExportRows(type: $type, people: $people, stamps: $stamps, sheet: true)
            PillButton(title: "내보내기") { stage.close { Send.go(records, type, people, stamps, library, stage) } }.padding(.horizontal, 24).padding(.top, 24)
        }
        .padding(.bottom, 24)
    }
}

@MainActor enum Send {
    static func go(_ rs: [Record], _ type: String, _ people: Bool, _ stamps: Bool, _ l: Library, _ s: Stage) {
        let ready = rs.filter { !$0.segments.isEmpty || type == "sorigul" }
        guard !ready.isEmpty else { s.say("받아쓴 글이 있는 보드가 없어요"); return }
        do { FilePicker.share(try ready.map { try Export.file($0, type, people: people, stamps: stamps, l) }) } catch { s.say("파일을 만들지 못했어요. 저장 공간을 확인해 주세요") }
    }
}

/// 공유하기: 링크로 여는 페이지를 켜고 끄고, 켜 있으면 주소를 복사하거나 보낸다. 서버가 없는 판에서는 글로만 나눈다.
struct ShareSheet: View {
    let record: Record
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    @Environment(Prefs.self) private var prefs
    @State private var busy = false
    var body: some View {
        if !Shares.ready { ShareText(record: record) } else {
            VStack(alignment: .leading, spacing: 0) {
                Text("공유하기").face(17, .semibold).padding(.horizontal, 24).padding(.vertical, 12)
                SwitchRow(title: "링크로 공유", detail: record.shared == nil ? "켜면 요약, 스크립트, 녹음을 소리글 서버에 올려 링크로 보고 들을 수 있게 해요. 메모는 올리지 않아요." : "링크를 아는 사람은 누구나 볼 수 있어요. 고친 것도 페이지에 이어서 반영돼요.", height: 64, on: Binding { record.shared != nil } set: { $0 ? ask() : off() })
                    .disabled(busy || !record.made).opacity(record.made ? 1 : 0.4)
                if let l = record.shared {
                    Text(Shares.url(l)).face(14, .regular, Look.sub).lineLimit(1).truncationMode(.middle).padding(.horizontal, 16).frame(maxWidth: .infinity, minHeight: 48, alignment: .leading).background(Look.well, in: .rect(cornerRadius: 12)).padding(.horizontal, 24).padding(.top, 12)
                    HStack(spacing: 8) {
                        PillButton(title: "보내기", tone: .gray) { let u = Shares.url(l); stage.close { FilePicker.share([URL(string: u) ?? u]) } }
                        PillButton(title: "링크 복사") { UIPasteboard.general.string = Shares.url(l); stage.close { stage.say("링크를 복사했어요") } }
                    }
                    .padding(.horizontal, 24).padding(.top, 12)
                    if let t = Shares.shared.tunes[record.id] {
                        HStack(spacing: 8) { if case .going = t { ProgressView() }; Text(ShareSheet.line(t)).face(14, .regular, Look.sub).monospacedDigit() }.frame(maxWidth: .infinity, minHeight: 44).padding(.horizontal, 24).padding(.top, 4)
                    }
                } else if busy { HStack(spacing: 8) { ProgressView(); Text("링크를 만들고 있어요").face(14, .regular, Look.sub) }.frame(maxWidth: .infinity, minHeight: 48) }
                LinkRow(title: "글로 보내기", last: true) { stage.close { stage.sheet { ShareText(record: record) } } }.padding(.horizontal, 8).padding(.top, 12)
            }
            .padding(.bottom, 24)
        }
    }
    private static func line(_ t: Shares.Tune) -> String {
        switch t {
        case .going(let p): "녹음을 올리고 있어요" + (p > 0 ? " \(Int(p * 100))%" : "")
        case .wifi: "녹음은 와이파이에 연결한 뒤 앱을 열면 올려요"
        case .later: "녹음은 인터넷에 연결된 뒤 앱을 열면 마저 올려요"
        case .big: "녹음이 커서 글만 공유했어요"
        }
    }
    /// 처음 한 번은 무엇이 나가는지 묻는다
    private func ask() {
        guard prefs.first("shareSound") else { on(); return }
        stage.dialog { AskBox(title: "링크로 공유할까요?", message: "이 기록의 요약, 스크립트, 참석자 이름과\n녹음이 소리글 서버에 올라가요.\n링크를 아는 사람은 누구나 보고 들을 수 있어요.\n공유를 끄면 서버에서 바로 지워요.", yes: "공유하기") { prefs.done("shareSound"); on() } }
    }
    private func on() {
        busy = true
        Task { defer { busy = false }
            do { try await Shares.shared.open(record, library) } catch let e as Trouble { stage.say(e.text) } catch { stage.say("링크를 만들지 못했어요. 잠시 뒤에 다시 해 주세요.") } }
    }
    private func off() {
        busy = true
        Task { let done = await Shares.shared.close(record, library); busy = false; stage.say(done ? "링크를 껐어요" : "아직 링크를 끄지 못했어요.\n인터넷에 연결된 뒤 앱을 열면 마저 끌게요.") }
    }
}

/// 링크 없이 글로 나눈다
struct ShareText: View {
    let record: Record
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    @State private var withSummary = true
    @State private var withScript = true
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("글로 보내기").face(17, .semibold).padding(.horizontal, 24).padding(.vertical, 12)
            SwitchRow(title: "요약 넣기", on: $withSummary).disabled(record.docs["summary"] == nil).opacity(record.docs["summary"] == nil ? 0.4 : 1)
            SwitchRow(title: "스크립트 넣기", on: $withScript)
            HStack(spacing: 8) {
                PillButton(title: "글 복사", tone: .gray) { UIPasteboard.general.string = text; stage.close { stage.say("글을 복사했어요") } }
                PillButton(title: "보내기") { let t = text; stage.close { FilePicker.share([t]) } }
            }
            .padding(.horizontal, 24).padding(.top, 16)
        }
        .padding(.bottom, 24)
    }
    private var text: String {
        var out = record.title + "\n" + dayText(record.created)
        if withSummary, let d = record.docs["summary"] { out += "\n\n" + Markdown.plain(d.text) }
        if withScript { out += "\n\n" + record.script }
        return out
    }
}

// MARK: 참석자 이름과 글 고치기
struct Rename: View {
    let record: Record
    let para: Int
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @Environment(Stage.self) private var stage
    @State private var all = false
    @State private var text = ""
    @State private var picked: String?
    @FocusState private var typing: Bool
    private var ready: Bool { picked != nil || !clean.isEmpty }

    var body: some View {
        VStack(spacing: 0) {
            Header(title: "", closeMark: true) { IconButton("pencil", "참석자 관리") { nav.go(.persons) } }
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(names, id: \.self) { n in
                        let now = n == record.name(spk)
                        Button { picked = n; text = ""; typing = false } label: {
                            HStack(spacing: 8) {
                                Text(String(n.prefix(1))).face(12, now ? .medium : .regular, now ? Look.page : Look.sub).frame(width: 24, height: 24).background(now ? Look.blue : Look.edge, in: .circle)
                                Text(n).face(15, .regular, now ? Look.blueText : Look.ink).lineLimit(1)
                                if library.people.contains(where: { $0.me && $0.name == n }) { Text("나").face(10, .regular, Look.sub).frame(width: 24, height: 22).background(Look.well, in: .capsule) }
                                Spacer(minLength: 0)
                                if now { Text("선택됨").face(12, .regular, Look.blueText) }
                            }
                            .padding(.horizontal, 16).frame(height: 52).background(picked == n ? Look.note : .clear, in: .rect(cornerRadius: 8)).contentShape(.rect)
                        }
                        .buttonStyle(.plain).disabled(now).accessibilityAddTraits(now || picked == n ? .isSelected : []).padding(.horizontal, 8)
                    }
                    if names.isEmpty { Text(clean.isEmpty ? "아래 칸에 이름을 적어 넣어 주세요" : "'\(clean)'에 대한 검색 결과가 없어요").face(16, .regular, Look.faint).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.top, 4) }
                    if clean.isEmpty, record.names[String(spk)] != nil { SheetRow(icon: "arrow.uturn.backward", title: "‘참석자 \(spk)’(으)로 되돌리기", tint: Look.sub) { library.rename(spk, "", in: record); nav.back() } }
                }
                .padding(.top, 12)
            }
            .scrollBounceBehavior(.basedOnSize).scrollDismissesKeyboard(.interactively)
            Divide(side: 0)
            HStack(spacing: 0) { choice(false, "이 구간만"); choice(true, "전체 구간") }.padding(.horizontal, 12).frame(height: 56)
            HStack(spacing: 8) {
                Pic("magnifyingglass").face(14, .regular, Look.faint).frame(width: 20)
                TextField("", text: $text, prompt: Text("참석자를 검색 또는 새로 추가").foregroundStyle(Look.faint)).face(15).focused($typing).submitLabel(.done).onSubmit { use(text) }.onChange(of: text) { if !text.isEmpty { picked = nil } }
                if !text.isEmpty { Button { text = "" } label: { Pic("xmark.circle.fill").face(15, .regular, Look.faint).frame(width: 28, height: 32).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("입력 내용 지우기") }
                Button { use(picked ?? text) } label: { Text(picked == nil ? "추가" : "변경").face(14, .medium, picked != nil ? .white : clean.isEmpty ? Look.faint : Look.mainInk).frame(width: 57, height: 32).background(picked != nil ? Look.blue : clean.isEmpty ? Look.off : Look.main, in: .capsule) }.buttonStyle(Pressed()).disabled(!ready)
            }
            .padding(.horizontal, 16).frame(height: 56)
        }
        .background(Look.page.ignoresSafeArea())
    }

    private func choice(_ v: Bool, _ name: String) -> some View {
        Button { all = v } label: {
            HStack(spacing: 14) {
                Circle().strokeBorder(all == v ? Look.blue : Look.edge, lineWidth: all == v ? 6 : 1.4).frame(width: 20, height: 20)
                Text(name).face(15)
                Spacer(minLength: 0)
            }
            .padding(.leading, 18).frame(maxWidth: .infinity).frame(height: 48).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityAddTraits(all == v ? .isSelected : [])
    }

    private var spk: Int { record.paragraphs.first { $0.id == para }?.spk ?? 1 }
    private var clean: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
    /// 넣어 둔 참석자(나부터)와 이 기록에서 이미 쓴 이름
    private var names: [String] {
        var seen = Set<String>()
        let mine = library.people.sorted { ($0.me ? 0 : 1, $0.name) < ($1.me ? 0 : 1, $1.name) }.map(\.name)
        return (mine + record.speakers.compactMap { record.names[String($0)] }).filter { !$0.isEmpty && seen.insert($0).inserted && (clean.isEmpty || $0.localizedCaseInsensitiveContains(clean)) }
    }
    private func use(_ raw: String) {
        let name = String(raw.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60)), spk = spk
        guard !name.isEmpty else { return }
        if all {
            library.rename(spk, name, in: record)
        } else if let p = record.paragraphs.first(where: { $0.id == para }) {
            let to = record.speakers.first { record.name($0) == name } ?? ((record.speakers.max() ?? 0) + 1)
            guard to <= 99 else { return }
            record.give(p.id...p.last, to: to)
            if record.name(to) != name { record.names[String(to)] = name }
        }
        if !library.people.contains(where: { $0.name == name }), !record.speakers.contains(where: { name == "참석자 \($0)" }) { var p = Person(); p.name = name; library.people.append(p) }
        library.save(record)
        if let p = library.people.first(where: { $0.name == name && $0.match }) { Task { [record, library, stage] in if await Ears.shared.learn(p, from: record, library) { stage.say("\(p.name) 님의 목소리를 기억했어요\n여러 녹음에서 골라 줄수록 더 잘 알아봐요") } } }
        typing = false; stage.say("참석자 이름이 변경되었어요"); nav.back()
    }
}

/// 한 문단을 고치는 칸. 스크립트처럼 글자째 줄을 넘기려고 UITextView 를 쓴다(SwiftUI 의 칸은 한글을 낱말째 넘긴다).
private struct FillField: UIViewRepresentable {
    @Binding var text: String
    let on: Bool
    let turn: (Bool) -> Void

    func makeCoordinator() -> C { C(self) }
    func makeUIView(context: Context) -> UITextView {
        let v = UITextView(), p = NSMutableParagraphStyle()
        p.minimumLineHeight = 20; p.maximumLineHeight = 20; p.lineBreakStrategy = []
        v.typingAttributes = [.font: UIFont(name: Look.fontName(.regular), size: 15) ?? .systemFont(ofSize: 15), .foregroundColor: UIColor(Look.ink), .paragraphStyle: p]
        v.attributedText = NSAttributedString(string: text, attributes: v.typingAttributes)
        v.isScrollEnabled = false; v.backgroundColor = .clear; v.textContainerInset = .zero; v.textContainer.lineFragmentPadding = 0
        v.returnKeyType = .done; v.delegate = context.coordinator
        context.coordinator.look = v.typingAttributes
        return v
    }
    func updateUIView(_ v: UITextView, context: Context) {
        let c = context.coordinator; c.host = self
        if v.text != text, v.markedTextRange == nil { v.attributedText = NSAttributedString(string: text, attributes: c.look); v.typingAttributes = c.look; v.invalidateIntrinsicContentSize() }
        guard on != v.isFirstResponder else { return }
        Task { @MainActor in if c.host.on { v.becomeFirstResponder() } else if v.isFirstResponder { v.resignFirstResponder() } }
    }
    func sizeThatFits(_ size: ProposedViewSize, uiView v: UITextView, context: Context) -> CGSize? {
        guard let w = size.width, w > 0, w < .infinity else { return nil }
        return CGSize(width: w, height: v.sizeThatFits(CGSize(width: w, height: .greatestFiniteMagnitude)).height)
    }

    final class C: NSObject, UITextViewDelegate {
        var host: FillField
        var look: [NSAttributedString.Key: Any] = [:]
        init(_ h: FillField) { host = h }
        func textViewDidChange(_ v: UITextView) { host.text = v.text }
        func textViewDidBeginEditing(_ v: UITextView) { if !host.on { host.turn(true) } }
        func textViewDidEndEditing(_ v: UITextView) { if host.on { host.turn(false) } }
        /// 자판의 완료는 칸을 닫고, 붙여 넣은 글의 줄바꿈은 빈칸으로 바꾼다(한 문단은 한 줄로 이어진 글이다).
        func textView(_ v: UITextView, shouldChangeTextIn r: NSRange, replacementText t: String) -> Bool {
            if t == "\n" { v.resignFirstResponder(); return false }
            guard t.contains(where: \.isNewline) else { return true }
            let one = t.split(whereSeparator: \.isNewline).joined(separator: " ")
            if let a = v.position(from: v.beginningOfDocument, offset: r.location), let b = v.position(from: a, offset: r.length), let span = v.textRange(from: a, to: b) { v.replace(span, withText: one); host.text = v.text }
            return false
        }
    }
}

struct EditScript: View {
    let record: Record
    var start: Int?
    @Environment(Nav.self) private var nav
    @Environment(Library.self) private var library
    @Environment(Stage.self) private var stage
    @State private var texts: [Int: String] = [:]
    @State private var old: [Int: String] = [:]
    @State private var past: [[Int: String]] = []
    @State private var next: [[Int: String]] = []
    @State private var last = Date.distantPast
    @State private var at: Int?

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                IconButton("xmark", "닫기") { at = nil; if changed { stage.dialog { AskBox(title: "저장하지 않고 나갈까요?", message: "고친 내용이 사라져요.", no: "이어서 편집", yes: "나가기", tone: .red) { nav.back() } } } else { nav.back() } }
                Spacer()
                Button("저장") { save() }.font(Look.font(15)).foregroundStyle(changed ? Look.blueText : Look.faint).disabled(!changed).padding(.trailing, 24)
            }
            .padding(.leading, 4).frame(height: 56)
            ScrollViewReader { scroll in
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(record.paragraphs) { p in
                            VStack(alignment: .leading, spacing: 3) {
                                HStack(spacing: 0) { Face(spk: p.spk ?? 1).padding(.trailing, 12); if p.spk != nil { Text(record.name(p.spk)).face(15, .bold).padding(.trailing, 8) }; Text(clock(p.start)).face(13, .regular, Look.sub) }.frame(height: 24)
                                FillField(text: Binding { texts[p.id] ?? p.text } set: { put(p.id, $0, p.text) }, on: at == p.id) { if $0 { at = p.id } else if at == p.id { at = nil } }.padding(.leading, 36)
                            }
                            .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 15).background(at == p.id ? Look.write : .clear).contentShape(.rect).onTapGesture { at = p.id }.id(p.id)
                        }
                    }
                    .padding(.bottom, 80)
                }
                .onAppear {
                    old = Dictionary(uniqueKeysWithValues: record.paragraphs.map { ($0.id, $0.text) })
                    if let start { Task { try? await Task.sleep(for: .milliseconds(350)); scroll.scrollTo(start, anchor: .top); at = start } }
                }
            }
            if at != nil {
                Divide(side: 0)
                HStack(spacing: 0) {
                    tool("arrow.counterclockwise", "되돌리기", !past.isEmpty) { next.append(texts); texts = past.removeLast(); last = .distantPast }
                    tool("arrow.clockwise", "다시", !next.isEmpty) { past.append(texts); texts = next.removeLast(); last = .distantPast }
                    Spacer()
                    tool("keyboard.chevron.compact.down", "자판 닫기", true) { at = nil }
                }
                .padding(.horizontal, 10).frame(height: 52)
            }
        }
        .background(Look.page.ignoresSafeArea())
    }
    private func tool(_ icon: String, _ name: String, _ on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { Pic(icon).face(16, .regular, on ? Look.ink : Look.faint).frame(width: 48, height: 48).contentShape(.rect) }.buttonStyle(.plain).disabled(!on).accessibilityLabel(name)
    }
    /// 잇달아 적는 동안은 한 번으로 묶어 되돌린다.
    private func put(_ id: Int, _ new: String, _ was: String) {
        guard new != (texts[id] ?? was) else { return }
        if Date.now.timeIntervalSince(last) > 0.8 { past.append(texts); if past.count > 100 { past.removeFirst() } }
        last = .now; next = []; texts[id] = new
    }
    private var changed: Bool { texts.contains { $0.value != old[$0.key] } }

    /// 고친 글을 조각들에 나눠 담는다. 고친 곳의 시각은 조금 어긋날 수 있어도 문단의 자리와 순서는 그대로다.
    private func save() {
        var segs = record.segments
        for p in record.paragraphs { segs[p.id].p = true }
        for p in record.paragraphs {
            guard let new = texts[p.id], new != old[p.id] else { continue }
            var words = new.split(whereSeparator: \.isWhitespace).map(String.init), a = p.id, b = p.last
            // 앞뒤로 그대로인 조각은 건드리지 않고, 바뀐 사이만 다시 나눈다
            let old = segs.map { $0.text.split(whereSeparator: \.isWhitespace).map(String.init) }
            while a < b, words.starts(with: old[a]) { words.removeFirst(old[a].count); a += 1 }
            while b > a, words.suffix(old[b].count).elementsEqual(old[b]) { words.removeLast(old[b].count); b -= 1 }
            let total = max(1, segs[a...b].reduce(0) { $0 + $1.text.count }), size = words.reduce(0) { $0 + $1.count + 1 }
            for i in a...b {
                if i == b { segs[i].text = words.joined(separator: " "); break }
                let want = Int((Double(segs[i].text.count) / Double(total) * Double(size)).rounded())
                var part: [String] = [], n = 0
                while !words.isEmpty, n < want { let w = words.removeFirst(); part.append(w); n += w.count + 1 }
                segs[i].text = part.joined(separator: " ")
            }
        }
        record.segments = segs
        library.save(record); nav.back()
    }
}

// MARK: 요약 틀과 참고 자료
struct FormPicker: View {
    let record: Record
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(Work.self) private var work
    @Environment(Prefs.self) private var prefs
    @State private var group = FormPicker.mine
    @State private var picked: Form?
    @State private var lang = "ko"
    @State private var tops: [String: CGFloat] = [:]
    @State private var ended = false
    @State private var held = false          // 분류를 눌러 움직이는 동안에는 자리를 따라가지 않는다
    static let mine = "내 템플릿"
    static let auto = Form(id: "", name: "맞춤 요약", about: "내용을 읽고 가장 어울리는 모양으로 정리해요", group: "일반", what: "", how: "", heads: [])
    private var groups: [String] { [Self.mine] + Prompts.groups }

    var body: some View {
        VStack(spacing: 0) {
            Header("템플릿 요약")
            ScrollViewReader { scroll in
                ScrollViewReader { pills in
                    ScrollView(.horizontal) {
                        HStack(spacing: 10) {
                            ForEach(groups, id: \.self) { g in
                                Button { hold(); group = g; withAnimation(.easeInOut(duration: 0.3)) { scroll.scrollTo("s-" + g, anchor: .top) } } label: { Text(g).face(14, .regular, group == g ? Look.mainInk : Look.ink).padding(.horizontal, 12).frame(height: 36).background(group == g ? Look.main : .clear, in: .capsule).hairline(.capsule, group == g ? .clear : Look.edge).contentShape(.capsule) }.buttonStyle(Pressed()).accessibilityAddTraits(group == g ? .isSelected : []).id(g)
                            }
                        }
                        .padding(.horizontal, 16)
                    }
                    .scrollIndicators(.hidden).padding(.vertical, 8)
                    .onChange(of: group) { withAnimation(.easeInOut(duration: 0.25)) { pills.scrollTo(group) } }
                }
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(groups, id: \.self) { g in section(g).id("s-" + g).onGeometryChange(for: CGFloat.self) { $0.frame(in: .named("forms")).minY } action: { tops[g] = $0; follow() } }
                    }
                    .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 12)
                }
                .coordinateSpace(.named("forms"))
                .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.containerSize.height >= $0.contentSize.height - 2 } action: { _, now in ended = now; follow() }
            }
            Rectangle().fill(Look.line).frame(height: 0.7)
            VStack(spacing: 0) {
                row("참고 자료", "\(record.raw.list("refs").count)개") { stage.sheet { RefSheet(record: record) } }
                row("요약 언어", Lang.name(lang)) { stage.sheet { PickSheet(items: [("ko", "한국어"), ("en", "영어"), ("ja", "일본어")], now: lang) { lang = $0 } } }
                PillButton(title: "요약하기", on: picked != nil && !record.segments.isEmpty) {
                    guard AI.place != .none else { nav.go(.ai); return }
                    askSummary(stage, prefs) { work.summarize(record, form: picked.flatMap { $0.id.isEmpty ? nil : $0 }, refs: RefSheet.text(record), lang: lang); nav.back() }
                }
                .padding(.horizontal, 24).padding(.top, 16).padding(.bottom, 24)
            }
            .padding(.top, 8)
        }
        .background(Look.page.ignoresSafeArea())
    }

    @ViewBuilder private func section(_ g: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            if g == Self.mine {
                HStack { Text(g).face(15, .medium); Spacer(); Button { edit(nil) } label: { Text("만들기").face(14, .medium, Look.blueText).frame(height: 32).contentShape(.rect) }.buttonStyle(.plain).padding(.trailing, 8) }.frame(height: 22).padding(.top, 4)
                if prefs.forms.isEmpty { Text("자주 쓰는 요약 모양을 직접 만들어 둘 수 있어요").face(14, .regular, Look.faint).frame(height: 20).padding(.top, 6).padding(.bottom, 14) }
                ForEach(prefs.forms) { f in card(f, "square.and.pencil").onLongPress { menu(f) } }
            } else {
                let items = (g == "일반" ? [Self.auto] : []) + Prompts.forms.filter { $0.group == g }
                HStack(spacing: 2) { Text(g).face(15, .medium); Text("\(items.count)").face(15, .regular, Look.sub) }.frame(height: 22)
                ForEach(items) { f in card(f, Self.icons[f.id] ?? "doc.text") }
            }
        }
        .padding(.bottom, 24)
    }

    private func card(_ f: Form, _ icon: String) -> some View {
        Button { if !Finger.spent { picked = f } } label: {
            HStack(alignment: .top, spacing: 10) {
                Pic(icon).face(16, .regular, Look.ink).frame(width: 24, height: 22)
                VStack(alignment: .leading, spacing: 0) { Text(f.name).face(14, .semibold).frame(minHeight: 22); Text(f.about).face(12, .regular, Look.faint).multilineTextAlignment(.leading).frame(minHeight: 18) }
                Spacer(minLength: 0)
                if f.group == Self.mine { Button { menu(f) } label: { Pic("more").face(18.6, .regular, Look.sub).frame(width: 32, height: 40).contentShape(.rect) }.buttonStyle(.plain).accessibilityLabel("더보기") }
            }
            .padding(14).frame(minHeight: 68).hairline(.rect(cornerRadius: 12), picked == f ? Look.blue : Look.edge, picked == f ? 2 : 1).contentShape(.rect)
        }
        .buttonStyle(Pressed()).accessibilityAddTraits(picked == f ? .isSelected : [])
    }
    static let icons = ["": "template", "simple": "list.bullet.rectangle", "phone": "phone", "minutes": "person.2.wave.2", "board": "building.columns", "townhall": "person.3", "weekly": "calendar", "one_on_one": "person.2", "brainstorm": "lightbulb", "project": "flag", "kickoff": "paperplane", "standup": "timer", "retro": "arrow.counterclockwise", "class": "graduationcap", "cornell": "note.text", "exam": "checklist", "seminar": "chart.bar.doc.horizontal", "training": "book", "sermon": "book.closed", "talk": "mic", "interview": "person.text.rectangle", "user": "bubble.left.and.text.bubble.right", "call": "headphones", "advice": "scalemass", "mind": "heart", "student": "backpack", "clinic": "stethoscope", "invest": "banknote", "earnings": "chart.line.uptrend.xyaxis", "video": "play.rectangle", "client": "briefcase", "discover": "magnifyingglass", "deal": "signature"]

    private func hold() { held = true; Task { try? await Task.sleep(for: .milliseconds(450)); held = false } }
    private func follow() {
        guard !held, !tops.isEmpty else { return }
        let now = ended ? groups.last! : groups.last { (tops[$0] ?? .infinity) <= 14 } ?? groups[0]
        if now != group { group = now }
    }
    private func menu(_ f: Form) {
        stage.sheet {
            VStack(spacing: 0) {
                SheetRow(icon: "pencil", title: "고치기") { stage.close { edit(f) } }
                SheetRow(icon: "trash", title: "삭제", tint: Look.red) { stage.close { stage.dialog { AskBox(title: "템플릿을 삭제할까요?", message: "이 템플릿으로 만든 요약은 그대로 남아요", yes: "삭제", tone: .red) { prefs.forms.removeAll { $0.id == f.id }; if picked?.id == f.id { picked = nil } } } } }
            }
            .padding(.top, 8).padding(.bottom, 24)
        }
    }
    private func edit(_ f: Form?) {
        stage.sheet(tall: true) { FormEditor(form: f) { new in if let i = prefs.forms.firstIndex(where: { $0.id == new.id }) { prefs.forms[i] = new } else { prefs.forms.append(new) }; picked = new } }
    }
    private func row(_ t: String, _ v: String, _ go: @escaping () -> Void) -> some View {
        Button(action: go) { HStack(spacing: 4) { Text(t).face(16); Spacer(); Text(v).face(14, .regular, Look.sub); Pic("chevron.right").face(14, .regular, Look.faint).frame(width: 24) }.padding(.horizontal, 16).frame(height: 56).contentShape(.rect) }.buttonStyle(RowPressed())
    }
}

/// 내 템플릿 만들기: 이름, 어떻게 정리할지, 소제목들
private struct FormEditor: View {
    let form: Form?
    let save: (Form) -> Void
    @Environment(Stage.self) private var stage
    @State private var name = ""
    @State private var how = ""
    @State private var heads = ["", ""]
    var body: some View {
        let clean = heads.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }, title = name.trimmingCharacters(in: .whitespaces)
        VStack(spacing: 0) {
            Text(form == nil ? "내 템플릿 만들기" : "내 템플릿 고치기").face(18, .semibold).frame(height: 28).padding(.top, 8).padding(.bottom, 16)
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    label("이름"); field("예: 동아리 회의", $name, 30)
                    label("어떻게 정리할까요?").padding(.top, 24); field("예: 결정한 것을 먼저, 짧게", $how, 200)
                    label("소제목").padding(.top, 24)
                    ForEach(heads.indices, id: \.self) { i in
                        HStack(spacing: 4) { field("예: \(["정한 것", "할 일", "다음 일정"][i % 3])", Binding { heads.indices.contains(i) ? heads[i] : "" } set: { if heads.indices.contains(i) { heads[i] = $0 } }, 40); if heads.count > 1 { IconButton("xmark", "빼기", size: 13, color: Look.sub) { heads.remove(at: i) } } }.padding(.bottom, 8)
                    }
                    if heads.count < 10 { PillButton(title: "소제목 추가", icon: "plus", tone: .line, height: 40, wide: false) { heads.append("") }.padding(.top, 4) }
                }
                .padding(.horizontal, 24).padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.interactively)
            PillButton(title: "저장", on: !title.isEmpty && !clean.isEmpty) {
                let how = how.trimmingCharacters(in: .whitespacesAndNewlines)
                save(.init(id: form?.id ?? "my-" + UUID().uuidString, name: title, about: how.isEmpty ? clean.joined(separator: ", ") : how, group: FormPicker.mine, what: "녹음", how: how.isEmpty ? "읽기 쉽게" : how + " —", heads: clean)); stage.close()
            }
            .padding(.horizontal, 24).padding(.top, 12).padding(.bottom, 24)
        }
        .onAppear { if let form { name = form.name; how = form.how == "읽기 쉽게" ? "" : form.about; heads = form.heads } }
    }
    private func label(_ t: String) -> some View { Text(t).face(14, .regular, Look.sub).frame(height: 20).padding(.bottom, 4) }
    private func field(_ hint: String, _ v: Binding<String>, _ limit: Int) -> some View {
        TextField("", text: v, prompt: Text(hint).foregroundStyle(Look.faint)).face(16).frame(height: 44).overlay(alignment: .bottom) { Rectangle().fill(Look.line).frame(height: 1) }.accessibilityLabel(hint)
            .onChange(of: v.wrappedValue) { if v.wrappedValue.count > limit { v.wrappedValue = String(v.wrappedValue.prefix(limit)) } }
    }
}

/// 요약할 때 함께 읽을 자료. 글만 꺼내 기록에 담는다.
/// 아직 기록이 없을 때(녹음하는 동안) 첨부 자료를 들고 있는 상자
@MainActor @Observable final class RefBox { var list: [[String: Any]] = [] }

struct RefSheet: View {
    var record: Record?
    var box: RefBox?
    @Environment(Stage.self) private var stage
    @Environment(Library.self) private var library
    @Environment(Nav.self) private var nav
    @State private var refs: [[String: Any]] = []
    static func text(_ r: Record) -> String { r.raw.list("refs").map { "(\($0.str("name")))\n" + $0.str("text").prefix(20000) }.joined(separator: "\n\n") }
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("첨부 자료").face(18, .semibold).frame(height: 28)
            Text(record == nil ? "요약을 만들 때 함께 참고할 자료를 넣어요" : "자료를 넣거나 빼도 이미 만든 요약은 그대로예요").face(14, .regular, Look.sub).frame(height: 20)
            HStack { Text("첨부한 파일").face(14, .medium); Spacer(); Text("\(refs.count) / 5").face(13, .regular, Look.sub).accessibilityLabel("5개 중 \(refs.count)개") }.frame(height: 20).padding(.horizontal, 4).padding(.top, 16).padding(.bottom, 8)
            VStack(spacing: 0) {
                if refs.isEmpty { Text("넣은 파일이 없어요").face(14, .regular, Look.faint).frame(height: 64) }
                ForEach(refs.indices, id: \.self) { i in
                    HStack(spacing: 8) { Pic("doc.text").face(16, .regular, Look.sub); Text(refs[i].str("name")).face(14).lineLimit(1); Spacer(); IconButton("xmark", "빼기", size: 13, color: Look.sub) { refs.remove(at: i); keep() } }.padding(.leading, 16).frame(height: 48)
                }
            }
            .frame(maxWidth: .infinity).background(Look.well, in: .rect(cornerRadius: 16))
            VStack(alignment: .leading, spacing: 2) { ForEach(["TXT, MD, PDF, DOCX, HWPX, PPTX, XLSX", "파일당 30MB 이하 · 최대 5개"], id: \.self) { t in HStack(spacing: 6) { Circle().fill(Look.faint).frame(width: 3, height: 3); Text(t).face(13, .regular, Look.faint) }.frame(height: 18) } }.padding(.leading, 7).padding(.top, 14)
            PillButton(title: "자료 추가", tone: .main, on: refs.count < 5) { FilePicker.shared.open(Reader.types) { add($0) } }.padding(.top, 24)
            if let record { PillButton(title: "템플릿 선택", tone: .blueLine) { stage.close { nav.go(.forms(record)) } }.padding(.top, 8) }
        }
        .padding(.horizontal, 24).padding(.top, 8).padding(.bottom, 24).onAppear { refs = record?.raw.list("refs") ?? box?.list ?? [] }
    }
    private func add(_ u: URL) {
        stage.read(u) { refs.append(["name": u.lastPathComponent, "text": String($0.prefix(50000))]); keep() }
    }
    private func keep() { box?.list = refs; if let record { record.raw["refs"] = refs; library.save(record) } }
}
