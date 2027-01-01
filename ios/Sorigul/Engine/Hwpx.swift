import Foundation

/// 가장 단순한 한글 문서(.hwpx, 공개 표준 OWPML). 압축하지 않은 zip 하나에 여덟 파일을 담는다.
/// 줄을 나눈 자리(linesegarray)는 적지 않는다. 한글이 열 때 스스로 다시 잡는다.
enum Hwpx {
    static func write(_ title: String, _ rows: [(String, Docx.Style)]) -> Data {
        let lines = rows.flatMap { r in r.0.components(separatedBy: "\n").map { ($0, r.1) } }
        let body = (lines.isEmpty ? [("", Docx.Style.plain)] : lines).enumerated().map { i, line in
            let look = line.1 == .title ? 1 : line.1 == .head ? 2 : 0
            return "<hp:p id=\"\(i + 1)\" paraPrIDRef=\"0\" styleIDRef=\"0\" pageBreak=\"0\" columnBreak=\"0\" merged=\"0\">\(i == 0 ? "<hp:run charPrIDRef=\"0\">\(page)</hp:run>" : "")<hp:run charPrIDRef=\"\(look)\"><hp:t>\(Docx.clean(line.0.replacingOccurrences(of: "\t", with: "    ")))</hp:t></hp:run></hp:p>"
        }.joined()
        return Docx.zip([
            ("mimetype", "application/hwp+zip"),
            ("version.xml", top + "<hv:HCFVersion xmlns:hv=\"\(han)2011/version\" tagetApplication=\"WORDPROCESSOR\" major=\"5\" minor=\"0\" micro=\"5\" buildNumber=\"0\" xmlVersion=\"1.4\" application=\"Sorigul\" appVersion=\"1\"/>"),   // tagetApplication 은 표준이 그렇게 적는다
            ("META-INF/manifest.xml", top + "<odf:manifest xmlns:odf=\"urn:oasis:names:tc:opendocument:xmlns:manifest:1.0\"/>"),
            ("META-INF/container.xml", top + "<ocf:container xmlns:ocf=\"urn:oasis:names:tc:opendocument:xmlns:container\" xmlns:hpf=\"http://www.hancom.co.kr/schema/2011/hpf\"><ocf:rootfiles><ocf:rootfile full-path=\"Contents/content.hpf\" media-type=\"application/hwpml-package+xml\"/></ocf:rootfiles></ocf:container>"),
            ("Contents/content.hpf", top + "<opf:package \(spaces) version=\"\" unique-identifier=\"\" id=\"\"><opf:metadata><opf:title>\(Docx.clean(title))</opf:title><opf:language>ko</opf:language></opf:metadata><opf:manifest>" + [("header", "Contents/header.xml"), ("section0", "Contents/section0.xml"), ("settings", "settings.xml")].map { "<opf:item id=\"\($0)\" href=\"\($1)\" media-type=\"application/xml\"/>" }.joined() + "</opf:manifest><opf:spine><opf:itemref idref=\"header\"/><opf:itemref idref=\"section0\"/></opf:spine></opf:package>"),
            ("Contents/header.xml", top + head),
            ("Contents/section0.xml", top + "<hs:sec \(spaces)>\(body)</hs:sec>"),
            ("settings.xml", top + "<ha:HWPApplicationSetting xmlns:ha=\"\(han)2011/app\"><ha:CaretPosition listIDRef=\"0\" paraIDRef=\"0\" pos=\"0\"/></ha:HWPApplicationSetting>"),
        ])
    }

    private static let top = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\" ?>", han = "http://www.hancom.co.kr/hwpml/"
    private static let spaces = [("ha", "app"), ("hp", "paragraph"), ("hs", "section"), ("hc", "core"), ("hh", "head")].map { "xmlns:\($0)=\"\(han)2011/\($1)\"" }.joined(separator: " ") + " xmlns:opf=\"http://www.idpf.org/2007/opf/\""

    /// 글자와 문단의 모양. 글자 모양 0 은 본문(10pt), 1 은 제목(18pt), 2 는 작은 제목(14pt).
    private static let head: String = {
        func all(_ v: Int) -> String { ["hangul", "latin", "hanja", "japanese", "other", "symbol", "user"].map { "\($0)=\"\(v)\"" }.joined(separator: " ") }
        func list(_ name: String, _ items: [String]) -> String { "<hh:\(name) itemCnt=\"\(items.count)\">\(items.joined())</hh:\(name)>" }
        let kinds = ["HANGUL", "LATIN", "HANJA", "JAPANESE", "OTHER", "SYMBOL", "USER"]
        let fonts = kinds.map { "<hh:fontface lang=\"\($0)\" fontCnt=\"1\"><hh:font id=\"0\" face=\"함초롬바탕\" type=\"TTF\" isEmbedded=\"0\"><hh:typeInfo familyType=\"FCAT_GOTHIC\" weight=\"8\" proportion=\"4\" contrast=\"0\" strokeVariation=\"1\" armStyle=\"1\" letterform=\"1\" midline=\"1\" xHeight=\"1\"/></hh:font></hh:fontface>" }
        let borders = (1...2).map { id in
            "<hh:borderFill id=\"\(id)\" threeD=\"0\" shadow=\"0\" centerLine=\"NONE\" breakCellSeparateLine=\"0\"><hh:slash type=\"NONE\" Crooked=\"0\" isCounter=\"0\"/><hh:backSlash type=\"NONE\" Crooked=\"0\" isCounter=\"0\"/>"
                + ["left", "right", "top", "bottom"].map { "<hh:\($0)Border type=\"NONE\" width=\"0.1 mm\" color=\"#000000\"/>" }.joined() + "<hh:diagonal type=\"SOLID\" width=\"0.1 mm\" color=\"#000000\"/>"
                + (id == 2 ? "<hc:fillBrush><hc:winBrush faceColor=\"none\" hatchColor=\"#FF000000\" alpha=\"0\"/></hc:fillBrush>" : "") + "</hh:borderFill>"
        }
        let letters = [(1000, false), (1800, true), (1400, true)].enumerated().map { id, l in
            "<hh:charPr id=\"\(id)\" height=\"\(l.0)\" textColor=\"#000000\" shadeColor=\"none\" useFontSpace=\"0\" useKerning=\"0\" symMark=\"NONE\" borderFillIDRef=\"2\"><hh:fontRef \(all(0))/><hh:ratio \(all(100))/><hh:spacing \(all(0))/><hh:relSz \(all(100))/><hh:offset \(all(0))/>\(l.1 ? "<hh:bold/>" : "")<hh:underline type=\"NONE\" shape=\"SOLID\" color=\"#000000\"/><hh:strikeout shape=\"NONE\" color=\"#000000\"/><hh:outline type=\"NONE\"/><hh:shadow type=\"NONE\" color=\"#B2B2B2\" offsetX=\"10\" offsetY=\"10\"/></hh:charPr>"
        }
        let heads = ["^1.", "^2.", "^3)", "^4)", "(^5)", "(^6)", "^7"].enumerated().map { i, t in
            "<hh:paraHead start=\"1\" level=\"\(i + 1)\" align=\"LEFT\" useInstWidth=\"1\" autoIndent=\"1\" widthAdjust=\"0\" textOffsetType=\"PERCENT\" textOffset=\"50\" numFormat=\"\(i == 6 ? "CIRCLED_DIGIT" : i % 2 == 0 ? "DIGIT" : "HANGUL_SYLLABLE")\" charPrIDRef=\"4294967295\" checkable=\"\(i == 6 ? 1 : 0)\">\(t)</hh:paraHead>"
        }.joined()
        let gap = "<hh:margin>" + [("intent", 0), ("left", 0), ("right", 0), ("prev", 0), ("next", 600)].map { "<hc:\($0) value=\"\($1)\" unit=\"HWPUNIT\"/>" }.joined() + "</hh:margin><hh:lineSpacing type=\"PERCENT\" value=\"160\" unit=\"HWPUNIT\"/>"
        let para = "<hh:paraPr id=\"0\" tabPrIDRef=\"0\" condense=\"0\" fontLineHeight=\"0\" snapToGrid=\"1\" suppressLineNumbers=\"0\" checked=\"0\"><hh:align horizontal=\"JUSTIFY\" vertical=\"BASELINE\"/><hh:heading type=\"NONE\" idRef=\"0\" level=\"0\"/><hh:breakSetting breakLatinWord=\"KEEP_WORD\" breakNonLatinWord=\"BREAK_WORD\" widowOrphan=\"0\" keepWithNext=\"0\" keepLines=\"0\" pageBreakBefore=\"0\" lineWrap=\"BREAK\"/><hp:switch><hp:case hp:required-namespace=\"\(han)2016/HwpUnitChar\">\(gap)</hp:case><hp:default>\(gap)</hp:default></hp:switch><hh:autoSpacing eAsianEng=\"0\" eAsianNum=\"0\"/><hh:border borderFillIDRef=\"2\" offsetLeft=\"0\" offsetRight=\"0\" offsetTop=\"0\" offsetBottom=\"0\" connect=\"0\" ignoreMargin=\"0\"/></hh:paraPr>"
        return "<hh:head \(spaces) version=\"1.4\" secCnt=\"1\"><hh:beginNum page=\"1\" footnote=\"1\" endnote=\"1\" pic=\"1\" tbl=\"1\" equation=\"1\"/><hh:refList>"
            + list("fontfaces", fonts) + list("borderFills", borders) + list("charProperties", letters) + list("tabProperties", ["<hh:tabPr id=\"0\" autoTabLeft=\"0\" autoTabRight=\"0\"/>"])
            + list("numberings", ["<hh:numbering id=\"1\" start=\"0\">\(heads)</hh:numbering>"]) + list("paraProperties", [para])
            + list("styles", ["<hh:style id=\"0\" type=\"PARA\" name=\"바탕글\" engName=\"Normal\" paraPrIDRef=\"0\" charPrIDRef=\"0\" nextStyleIDRef=\"0\" langID=\"1042\" lockForm=\"0\"/>"])
            + "</hh:refList><hh:compatibleDocument targetProgram=\"HWP201X\"><hh:layoutCompatibility/></hh:compatibleDocument><hh:docOption><hh:linkinfo path=\"\" pageInherit=\"0\" footnoteInherit=\"0\"/></hh:docOption><hh:trackchageConfig flags=\"56\"/></hh:head>"
    }()

    /// 종이(A4)와 여백, 각주, 쪽 테두리. 첫 문단에 한 번 적는다.
    private static let page: String = {
        func note(_ name: String, _ length: Int, _ between: Int, _ place: String) -> String {
            "<hp:\(name)><hp:autoNumFormat type=\"DIGIT\" userChar=\"\" prefixChar=\"\" suffixChar=\")\" supscript=\"0\"/><hp:noteLine length=\"\(length)\" type=\"SOLID\" width=\"0.12 mm\" color=\"#000000\"/><hp:noteSpacing betweenNotes=\"\(between)\" belowLine=\"567\" aboveLine=\"850\"/><hp:numbering type=\"CONTINUOUS\" newNum=\"1\"/><hp:placement place=\"\(place)\" beneathText=\"0\"/></hp:\(name)>"
        }
        return "<hp:secPr id=\"\" textDirection=\"HORIZONTAL\" spaceColumns=\"1134\" tabStop=\"8000\" tabStopVal=\"4000\" tabStopUnit=\"HWPUNIT\" outlineShapeIDRef=\"1\" memoShapeIDRef=\"0\" textVerticalWidthHead=\"0\" masterPageCnt=\"0\"><hp:grid lineGrid=\"0\" charGrid=\"0\" wonggojiFormat=\"0\"/><hp:startNum pageStartsOn=\"BOTH\" page=\"0\" pic=\"0\" tbl=\"0\" equation=\"0\"/><hp:visibility hideFirstHeader=\"0\" hideFirstFooter=\"0\" hideFirstMasterPage=\"0\" border=\"SHOW_ALL\" fill=\"SHOW_ALL\" hideFirstPageNum=\"0\" hideFirstEmptyLine=\"0\" showLineNumber=\"0\"/><hp:lineNumberShape restartType=\"0\" countBy=\"0\" distance=\"0\" startNumber=\"0\"/>"
            + "<hp:pagePr landscape=\"WIDELY\" width=\"59528\" height=\"84188\" gutterType=\"LEFT_ONLY\"><hp:margin header=\"4252\" footer=\"4252\" gutter=\"0\" left=\"8504\" right=\"8504\" top=\"5668\" bottom=\"4252\"/></hp:pagePr>"
            + note("footNotePr", -1, 283, "EACH_COLUMN") + note("endNotePr", 14_692_344, 0, "END_OF_DOCUMENT")
            + ["BOTH", "EVEN", "ODD"].map { "<hp:pageBorderFill type=\"\($0)\" borderFillIDRef=\"1\" textBorder=\"PAPER\" headerInside=\"0\" footerInside=\"0\" fillArea=\"PAPER\"><hp:offset left=\"1417\" right=\"1417\" top=\"1417\" bottom=\"1417\"/></hp:pageBorderFill>" }.joined()
            + "</hp:secPr><hp:ctrl><hp:colPr id=\"\" type=\"NEWSPAPER\" layout=\"LEFT\" colCount=\"1\" sameSz=\"1\" sameGap=\"0\"/></hp:ctrl>"
    }()
}
