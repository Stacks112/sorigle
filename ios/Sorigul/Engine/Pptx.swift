import Foundation

/// 슬라이드를 파워포인트 파일로 만든다. 그림이 아니라 글상자와 도형으로 놓아서 받은 사람이 고칠 수 있다.
/// 애플의 미리 보기(파일 앱, 메일)는 둥근 도형과 비치는 도형을 그림으로 바꾸면서 앞 장의 것과 섞는다. 그래서 표지 말고는 네모와 단색만 쓴다.
/// 자리는 화면의 SlidePage 와 같은 단위(폭의 100분의 1)로 셈하고, 말할 내용은 그 장의 노트로 넣는다.
enum Pptx {
    private static let deep = "1C4A38", green = "2A9560", pale = "EDF6F1", ink = "17181A", soft = "5D6168", rule = "DFE5E1", mist = "B5D8C6", white = "FFFFFF"
    private static let font = "Malgun Gothic", tall = 56.25
    private static let head = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
    private static let names = "xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\" xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\""
    private static let rels = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", kinds = "application/vnd.openxmlformats-officedocument."
    private static let group = "<p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr>"

    private static func clean(_ s: String) -> String { Docx.clean(s).replacingOccurrences(of: "\"", with: "&quot;") }
    private static func emu(_ v: Double) -> Int { Int((v * 121_920).rounded()) }

    // MARK: 글자와 도형
    private struct Run { let text: String, size: Double; var bold = false; var color = ink }
    private static func paint(_ c: String, _ alpha: Int = 100) -> String { "<a:solidFill><a:srgbClr val=\"\(c)\">\(alpha < 100 ? "<a:alpha val=\"\(alpha * 1000)\"/>" : "")</a:srgbClr></a:solidFill>" }
    private static func para(_ runs: [Run], align: String = "l", dot: String? = nil, gap: Double = 0) -> String {
        let size = runs.first?.size ?? 2, hang = Int(Double(emu(size)) * 0.85)
        return "<a:p><a:pPr\(dot == nil ? "" : " marL=\"\(hang)\" indent=\"-\(hang)\"") algn=\"\(align)\"><a:lnSpc><a:spcPct val=\"110000\"/></a:lnSpc><a:spcBef><a:spcPts val=\"\(Int(gap * 960))\"/></a:spcBef>"
            + (dot.map { "<a:buClr><a:srgbClr val=\"\($0)\"/></a:buClr><a:buFont typeface=\"Arial\"/><a:buChar char=\"•\"/>" } ?? "<a:buNone/>") + "</a:pPr>"
            + runs.map { "<a:r><a:rPr lang=\"ko-KR\" altLang=\"en-US\" sz=\"\(Int($0.size * 96) * 10)\" b=\"\($0.bold ? 1 : 0)\" dirty=\"0\">\(paint($0.color))<a:latin typeface=\"\(font)\"/><a:ea typeface=\"\(font)\"/></a:rPr><a:t>\(clean($0.text))</a:t></a:r>" }.joined() + "</a:p>"
    }

    /// 도형 번호를 매기며 한 장을 쌓는다.
    private struct Page {
        var id = 1, out = ""
        mutating func box(_ x: Double, _ y: Double, _ w: Double, _ h: Double, _ paras: [String] = [], fill: String? = nil, alpha: Int = 100, line: (String, Double, Int)? = nil, geom: String = "rect", round: Double = 0, anchor: String = "t", pad: Double = 0, title: Bool = false) {
            id += 1
            let text = !paras.isEmpty
            out += "<p:sp><p:nvSpPr><p:cNvPr id=\"\(id)\" name=\"\(title ? "Title" : text ? "Text" : "Shape") \(id)\"/><p:cNvSpPr\(title ? "><a:spLocks noGrp=\"1\"/></p:cNvSpPr>" : text && fill == nil ? " txBox=\"1\"/>" : "/>")<p:nvPr>\(title ? "<p:ph type=\"title\"/>" : "")</p:nvPr></p:nvSpPr>"
                + "<p:spPr><a:xfrm><a:off x=\"\(emu(x))\" y=\"\(emu(y))\"/><a:ext cx=\"\(emu(w))\" cy=\"\(emu(h))\"/></a:xfrm><a:prstGeom prst=\"\(geom)\"><a:avLst>\(geom == "roundRect" ? "<a:gd name=\"adj\" fmla=\"val \(Int(min(0.5, round / min(w, h)) * 100_000))\"/>" : "")</a:avLst></a:prstGeom>"
                + (fill.map { paint($0, alpha) } ?? "<a:noFill/>") + (line.map { "<a:ln w=\"\(emu($0.1))\">\(paint($0.0, $0.2))</a:ln>" } ?? "<a:ln><a:noFill/></a:ln>") + "</p:spPr>"
                + "<p:txBody><a:bodyPr wrap=\"square\" lIns=\"\(emu(pad))\" tIns=\"\(emu(pad))\" rIns=\"\(emu(pad))\" bIns=\"\(emu(pad))\" anchor=\"\(anchor)\"><a:normAutofit/></a:bodyPr><a:lstStyle/>\(text ? paras.joined() : "<a:p><a:endParaRPr lang=\"ko-KR\"/></a:p>")</p:txBody></p:sp>"
        }
        mutating func bar(_ x: Double, _ y: Double, _ w: Double, _ color: String) { box(x, y, w, 0.55, fill: color) }
    }

    /// 글이 폭 w 에서 몇 줄이 되는지 어림한다. 한글은 한 칸, 영문과 숫자는 반 칸으로 센다.
    private static func rows(_ s: String, _ size: Double, _ w: Double) -> Double {
        let long = s.unicodeScalars.reduce(0.0) { $0 + ($1.value > 0x2E80 ? 0.95 : $1 == " " ? 0.3 : 0.56) } * size
        return max(1, (long / max(1, w - size * 0.6)).rounded(.up))
    }
    /// 높이 h 안에 들어갈 때까지 줄인 글자 크기 (처음 크기의 3분의 1까지)
    private static func fit(_ s: [String], _ size: Double, _ w: Double, _ h: Double, gap: Double = 0) -> Double {
        var v = size
        while v > size / 3, s.reduce(0, { $0 + rows($1, v, w) * v * 1.32 }) + gap * Double(max(0, s.count - 1)) > h { v *= 0.95 }
        return v
    }

    // MARK: 한 장
    private static func page(_ s: Slide, _ n: Int) -> String {
        let look = s.shape(cover: n == 1), parts = s.parts, lines = s.lines
        var p = Page(), back = paint(white)
        let wave = "<a:gradFill><a:gsLst><a:gs pos=\"0\"><a:srgbClr val=\"\(deep)\"/></a:gs><a:gs pos=\"100000\"><a:srgbClr val=\"\(green)\"/></a:gs></a:gsLst><a:lin ang=\"1800000\" scaled=\"0\"/></a:gradFill>"
        func full(_ x: Slide.Part, _ size: Double, _ color: String, _ dot: String?, _ gap: Double) -> String {
            para((x.head.isEmpty ? [] : [Run(text: x.head + "  ", size: size, bold: true, color: color)]) + [Run(text: x.text, size: size, color: color)], dot: dot, gap: gap)
        }
        switch look {
        case "표지":
            back = wave
            p.box(70, 3, 26, 26, fill: white, alpha: 6, geom: "ellipse"); p.box(78, 24, 19, 19, line: (white, 0.35, 14), geom: "ellipse")
            let big = fit([s.title], 5.8, 72, 24), high = min(26, rows(s.title, big, 72) * big * 1.32), sub = lines.first, tag = lines.count > 1 ? lines[1] : nil
            var y = max(4, (tall - (3.6 + high + (sub == nil ? 0 : 6) + (tag == nil ? 0 : 8.4))) / 2)
            p.bar(8, y, 7, white); y += 3.6
            p.box(8, y, 74, high + 0.6, [para([Run(text: s.title, size: big, bold: true, color: white)])], title: true); y += high + 2
            if let sub { p.box(8, y, 74, 4.4, [para([Run(text: sub, size: fit([sub], 2.5, 74, 3.6), color: white)])]); y += 6.6 }
            if let tag { p.box(8, y, min(60, Double(tag.count) * 1.95 + 5), 4.4, [para([Run(text: tag, size: 1.9, bold: true, color: white)], align: "ctr")], line: (white, 0.16, 75), geom: "roundRect", round: 2.2, anchor: "ctr") }
        case "목차":
            p.box(0, 0, 28, tall, fill: deep); p.bar(5, 5, 5, white)
            p.box(5, 7, 19, 20, [para([Run(text: s.title, size: fit([s.title], 4.2, 19, 19), bold: true, color: white)])], title: true)
            let list = Array(lines.prefix(12)), two = list.count > 6, half = two ? (list.count + 1) / 2 : list.count, wide = two ? 29.0 : 62.0, step = min(8, 48 / Double(half)), top = (tall - step * Double(half)) / 2
            for (i, t) in list.enumerated() {
                let x = i < half ? 33.0 : 66.0, y = top + Double(i % half) * step
                p.box(x, y, 4.5, step, [para([Run(text: String(format: "%02d", i + 1), size: 2.2, bold: true, color: green)])], anchor: "ctr")
                p.box(x + 4.7, y, wide - 4.7, step, [para([Run(text: t, size: fit([t], two ? 1.9 : 2.3, wide - 4.7, step - 0.8))])], anchor: "ctr")
                p.box(x, y + step - 0.12, wide, 0.12, fill: rule)
            }
        case "한마디":
            back = paint(pale)
            let word = lines.first ?? s.title
            p.box(12, 15, 76, 4, [para([Run(text: lines.isEmpty ? "" : s.title, size: 2.1, bold: true, color: green)], align: "ctr")], anchor: "b", title: !lines.isEmpty)
            p.box(12, 20.5, 76, 18, [para([Run(text: word, size: fit([word], 4, 76, 17), bold: true)], align: "ctr")], anchor: "ctr", title: lines.isEmpty)
            p.bar(46.5, 41, 7, green)
        case "정리":
            back = wave
            p.box(8, 6, 76, 7.4, [para([Run(text: s.title, size: fit([s.title], 4.2, 76, 7), bold: true, color: white)])], title: true)
            let list = Array(parts.prefix(6)), size = fit(list.map { $0.head + "  " + $0.text }, 2.5, 72, 34, gap: 2.2)
            p.box(8, 15.6, 76, 35, list.enumerated().map { full($1, size, white, white, $0 == 0 ? 0 : 2.2) })
        default:
            p.bar(6, 5, 5, green)
            let big = fit([s.title], 3.7, 88, 10.4), high = min(14, rows(s.title, big, 88) * big * 1.32)
            p.box(6, 6.8, 88, high + 0.6, [para([Run(text: s.title, size: big, bold: true)])], title: true)
            let top = 6.8 + high + 3, room = tall - top - 5.5
            switch look {
            case "카드":
                let k = parts.count, wide = k == 4 ? 2 : k, down = k == 4 ? 2 : 1, w = (88 - 2 * Double(wide - 1)) / Double(wide), h = (room - 2 * Double(down - 1)) / Double(down), mark = k == 4 ? 0.0 : 5.4, inner = w - 4.8
                let a = parts.map { fit([$0.head], 2.6, inner, 7) }.min()!, b = parts.map { fit([$0.text], 2.1, inner, h - mark - 10) }.min()!
                for (i, x) in parts.enumerated() {
                    let l = 6 + Double(i % wide) * (w + 2), t = top + Double(i / wide) * (h + 2)
                    p.box(l, t, w, h, fill: pale)
                    if mark > 0 { p.box(l + 2.4, t + 2.4, 3.6, 3.6, [para([Run(text: "\(i + 1)", size: 1.8, bold: true, color: white)], align: "ctr")], fill: green, anchor: "ctr") }
                    p.box(l + 2.4, t + 2.4 + mark, inner, h - mark - 4, [para([Run(text: x.head, size: a, bold: true)]), para([Run(text: x.text, size: b, color: soft)], gap: 0.8)])
                }
            case "비교":
                let w = (88 - 2 * Double(parts.count - 1)) / Double(parts.count), items = parts.map { Array($0.text.components(separatedBy: " / ").prefix(6)) }, size = items.map { fit($0, 2.15, w - 6, room - 10, gap: 1.2) }.min()!
                for (i, x) in parts.enumerated() {
                    let l = 6 + Double(i) * (w + 2)
                    p.box(l, top, w, room, fill: pale)
                    p.box(l, top, w, 5.6, [para([Run(text: x.head, size: fit([x.head], 2.3, w - 4.4, 3.6), bold: true, color: white)])], fill: i == 0 ? deep : i == 1 ? green : soft, anchor: "ctr", pad: 1.2)
                    p.box(l + 2.2, top + 7.4, w - 4.4, room - 9, items[i].enumerated().map { para([Run(text: $1, size: size)], dot: green, gap: $0 == 0 ? 0 : 1.2) })
                }
            case "순서":
                let w = 88 / Double(parts.count), y = top + 4, a = parts.map { fit([$0.head], 2.5, w - 2, 6.8) }.min()!, b = parts.map { fit([$0.text], 2.05, w - 2, room - 20) }.min()!
                for (i, x) in parts.enumerated() {
                    let l = 6 + Double(i) * w
                    if i < parts.count - 1 { p.box(l + 5, y + 2.3, w - 5, 0.35, fill: mist) }
                    p.box(l, y, 5, 5, [para([Run(text: "\(i + 1)", size: 2.2, bold: true, color: white)], align: "ctr")], fill: green, anchor: "ctr")
                    p.box(l, y + 6.8, w - 2, room - 11, [para([Run(text: x.head, size: a, bold: true)]), para([Run(text: x.text, size: b, color: soft)], gap: 0.8)])
                }
            case "숫자":
                let k = Double(parts.count), w = (88 - 3 * (k - 1)) / k, y = top + 5, a = parts.map { fit([$0.head], k > 3 ? 4.6 : 6, w, 8) }.min()!, b = parts.map { fit([$0.text], 2.3, w, room - 18) }.min()!
                for (i, x) in parts.enumerated() {
                    let l = 6 + Double(i) * (w + 3)
                    p.box(l, y, w, 9, [para([Run(text: x.head, size: a, bold: true, color: green)])], anchor: "b")
                    p.box(l, y + 9.8, w, 0.2, fill: rule)
                    p.box(l, y + 11.4, w, room - 17, [para([Run(text: x.text, size: b, color: soft)])])
                }
            default:
                let list = Array(parts.prefix(7)), size = fit(list.map { $0.head + "  " + $0.text }, list.count > 5 ? 2.1 : 2.5, 84, room, gap: 1.8)
                if !list.isEmpty { p.box(6, top, 88, room, list.enumerated().map { full($1, size, ink, green, $0 == 0 ? 0 : 1.8) }) }
            }
        }
        if n > 1 { p.box(90, tall - 4.4, 7.8, 2.6, [para([Run(text: "\(n)", size: 1.4, color: look == "정리" ? white : soft)], align: "r")]) }
        return head + "<p:sld \(names)><p:cSld><p:bg><p:bgPr>\(back)<a:effectLst/></p:bgPr></p:bg><p:spTree>\(group)\(p.out)</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"
    }

    // MARK: 파일의 나머지
    private static let empty = "<a:p><a:endParaRPr lang=\"ko-KR\"/></a:p>"
    private static let colors = "bg1=\"lt1\" tx1=\"dk1\" bg2=\"lt2\" tx2=\"dk2\" accent1=\"accent1\" accent2=\"accent2\" accent3=\"accent3\" accent4=\"accent4\" accent5=\"accent5\" accent6=\"accent6\" hlink=\"hlink\" folHlink=\"folHlink\""
    private static func holder(_ id: Int, _ name: String, _ ph: String, _ y: Double, _ h: Double) -> String {
        "<p:sp><p:nvSpPr><p:cNvPr id=\"\(id)\" name=\"\(name)\"/><p:cNvSpPr><a:spLocks noGrp=\"1\"/></p:cNvSpPr><p:nvPr><p:ph \(ph)/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x=\"\(emu(6))\" y=\"\(emu(y))\"/><a:ext cx=\"\(emu(88))\" cy=\"\(emu(h))\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/>\(empty)</p:txBody></p:sp>"
    }
    private static var theme: String {
        let tone = [("dk1", "000000"), ("lt1", white), ("dk2", ink), ("lt2", pale), ("accent1", green), ("accent2", deep), ("accent3", soft), ("accent4", "4A6FA5"), ("accent5", "B5653A"), ("accent6", "C9A227"), ("hlink", "2F5597"), ("folHlink", "7030A0")].map { "<a:\($0)><a:srgbClr val=\"\($1)\"/></a:\($0)>" }.joined()
        let face = "<a:latin typeface=\"\(font)\"/><a:ea typeface=\"\(font)\"/><a:cs typeface=\"\"/>", fill = "<a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill>"
        return head + "<a:theme xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" name=\"Sorigul\"><a:themeElements><a:clrScheme name=\"Sorigul\">\(tone)</a:clrScheme><a:fontScheme name=\"Sorigul\"><a:majorFont>\(face)</a:majorFont><a:minorFont>\(face)</a:minorFont></a:fontScheme><a:fmtScheme name=\"Sorigul\"><a:fillStyleLst>\(fill)\(fill)\(fill)</a:fillStyleLst><a:lnStyleLst>"
            + [6350, 12700, 19050].map { "<a:ln w=\"\($0)\">\(fill)</a:ln>" }.joined() + "</a:lnStyleLst><a:effectStyleLst>" + String(repeating: "<a:effectStyle><a:effectLst/></a:effectStyle>", count: 3) + "</a:effectStyleLst><a:bgFillStyleLst>\(fill)\(fill)\(fill)</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>"
    }
    /// 노트 한 장: 위는 슬라이드 그림, 아래는 말할 내용. text 가 없으면 노트의 바탕
    private static func note(_ text: String?) -> String {
        func at(_ y: Int, _ h: Int) -> String { text == nil ? "<p:spPr><a:xfrm><a:off x=\"685800\" y=\"\(y)\"/><a:ext cx=\"5486400\" cy=\"\(h)\"/></a:xfrm><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr>" : "<p:spPr/>" }
        let paras = (text ?? "").components(separatedBy: "\n").map { $0.isEmpty ? empty : "<a:p><a:r><a:rPr lang=\"ko-KR\" altLang=\"en-US\" dirty=\"0\"/><a:t>\(clean($0))</a:t></a:r></a:p>" }.joined()
        return group + "<p:sp><p:nvSpPr><p:cNvPr id=\"2\" name=\"Slide Image 1\"/><p:cNvSpPr><a:spLocks noGrp=\"1\" noRot=\"1\" noChangeAspect=\"1\"/></p:cNvSpPr><p:nvPr><p:ph type=\"sldImg\"/></p:nvPr></p:nvSpPr>\(at(1_143_000, 3_086_100))</p:sp><p:sp><p:nvSpPr><p:cNvPr id=\"3\" name=\"Notes 2\"/><p:cNvSpPr><a:spLocks noGrp=\"1\"/></p:cNvSpPr><p:nvPr><p:ph type=\"body\" idx=\"1\"/></p:nvPr></p:nvSpPr>\(at(4_400_550, 3_600_450))<p:txBody><a:bodyPr/><a:lstStyle/>\(paras)</p:txBody></p:sp>"
    }

    static func write(_ title: String, _ slides: [Slide]) -> Data {
        let count = slides.count, noted = slides.indices.filter { !slides[$0].notes.isEmpty }.map { $0 + 1 }
        func links(_ list: [(String, String)]) -> String { head + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">" + list.enumerated().map { "<Relationship Id=\"rId\($0 + 1)\" Type=\"\($1.0.hasPrefix("http") ? $1.0 : rels + "/" + $1.0)\" Target=\"\($1.1)\"/>" }.joined() + "</Relationships>" }
        func kind(_ part: String, _ type: String) -> String { "<Override PartName=\"/\(part)\" ContentType=\"\(type)\"/>" }
        let pages = Array(1...max(1, count)).prefix(count), show = kinds + "presentationml."
        var files: [(String, String)] = [
            ("[Content_Types].xml", head + "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/>"
                + kind("ppt/presentation.xml", show + "presentation.main+xml") + kind("ppt/slideMasters/slideMaster1.xml", show + "slideMaster+xml") + kind("ppt/slideLayouts/slideLayout1.xml", show + "slideLayout+xml") + kind("ppt/theme/theme1.xml", kinds + "theme+xml")
                + kind("docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml") + kind("docProps/app.xml", kinds + "extended-properties+xml")
                + pages.map { kind("ppt/slides/slide\($0).xml", show + "slide+xml") }.joined()
                + (noted.isEmpty ? "" : kind("ppt/notesMasters/notesMaster1.xml", show + "notesMaster+xml") + kind("ppt/theme/theme2.xml", kinds + "theme+xml")) + noted.map { kind("ppt/notesSlides/notesSlide\($0).xml", show + "notesSlide+xml") }.joined() + "</Types>"),
            ("_rels/.rels", links([("officeDocument", "ppt/presentation.xml"), ("http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"), ("extended-properties", "docProps/app.xml")])),
            ("docProps/core.xml", head + "<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\"><dc:title>\(clean(title))</dc:title><dc:creator>소리글</dc:creator></cp:coreProperties>"),
            ("docProps/app.xml", head + "<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/extended-properties\"><Application>Sorigul</Application><Slides>\(count)</Slides></Properties>"),
            ("ppt/presentation.xml", head + "<p:presentation \(names) saveSubsetFonts=\"1\"><p:sldMasterIdLst><p:sldMasterId id=\"2147483648\" r:id=\"rId1\"/></p:sldMasterIdLst>" + (noted.isEmpty ? "" : "<p:notesMasterIdLst><p:notesMasterId r:id=\"rId\(count + 3)\"/></p:notesMasterIdLst>")
                + "<p:sldIdLst>" + pages.map { "<p:sldId id=\"\(255 + $0)\" r:id=\"rId\($0 + 1)\"/>" }.joined() + "</p:sldIdLst><p:sldSz cx=\"12192000\" cy=\"6858000\"/><p:notesSz cx=\"6858000\" cy=\"9144000\"/></p:presentation>"),
            ("ppt/_rels/presentation.xml.rels", links([("slideMaster", "slideMasters/slideMaster1.xml")] + pages.map { ("slide", "slides/slide\($0).xml") } + [("theme", "theme/theme1.xml")] + (noted.isEmpty ? [] : [("notesMaster", "notesMasters/notesMaster1.xml")]))),
            ("ppt/slideMasters/slideMaster1.xml", head + "<p:sldMaster \(names)><p:cSld><p:bg><p:bgRef idx=\"1001\"><a:schemeClr val=\"bg1\"/></p:bgRef></p:bg><p:spTree>\(group)\(holder(2, "Title 1", "type=\"title\"", 6.8, 7))\(holder(3, "Text 2", "type=\"body\" idx=\"1\"", 16, 34))</p:spTree></p:cSld><p:clrMap \(colors)/><p:sldLayoutIdLst><p:sldLayoutId id=\"2147483649\" r:id=\"rId1\"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz=\"3600\" b=\"1\"><a:solidFill><a:schemeClr val=\"tx1\"/></a:solidFill><a:latin typeface=\"+mj-lt\"/><a:ea typeface=\"+mj-ea\"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz=\"2400\"><a:solidFill><a:schemeClr val=\"tx1\"/></a:solidFill><a:latin typeface=\"+mn-lt\"/><a:ea typeface=\"+mn-ea\"/></a:defRPr></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz=\"1800\"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>"),
            ("ppt/slideMasters/_rels/slideMaster1.xml.rels", links([("slideLayout", "../slideLayouts/slideLayout1.xml"), ("theme", "../theme/theme1.xml")])),
            ("ppt/slideLayouts/slideLayout1.xml", head + "<p:sldLayout \(names) type=\"titleOnly\" preserve=\"1\"><p:cSld name=\"Title Only\"><p:spTree>\(group)\(holder(2, "Title 1", "type=\"title\"", 6.8, 7))</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"),
            ("ppt/slideLayouts/_rels/slideLayout1.xml.rels", links([("slideMaster", "../slideMasters/slideMaster1.xml")])),
            ("ppt/theme/theme1.xml", theme),
        ]
        for i in pages {
            files.append(("ppt/slides/slide\(i).xml", page(slides[i - 1], i)))
            files.append(("ppt/slides/_rels/slide\(i).xml.rels", links([("slideLayout", "../slideLayouts/slideLayout1.xml")] + (noted.contains(i) ? [("notesSlide", "../notesSlides/notesSlide\(i).xml")] : []))))
        }
        if !noted.isEmpty {
            files += [("ppt/notesMasters/notesMaster1.xml", head + "<p:notesMaster \(names)><p:cSld><p:bg><p:bgRef idx=\"1001\"><a:schemeClr val=\"bg1\"/></p:bgRef></p:bg><p:spTree>\(note(nil))</p:spTree></p:cSld><p:clrMap \(colors)/></p:notesMaster>"),
                      ("ppt/notesMasters/_rels/notesMaster1.xml.rels", links([("theme", "../theme/theme2.xml")])), ("ppt/theme/theme2.xml", theme)]
        }
        for i in noted {
            files += [("ppt/notesSlides/notesSlide\(i).xml", head + "<p:notes \(names)><p:cSld><p:spTree>\(note(slides[i - 1].notes))</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>"),
                      ("ppt/notesSlides/_rels/notesSlide\(i).xml.rels", links([("notesMaster", "../notesMasters/notesMaster1.xml"), ("slide", "../slides/slide\(i).xml")]))]
        }
        return Docx.zip(files)
    }
}
