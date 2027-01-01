import SwiftUI
import UIKit

/// 메모 칸과 그 위의 도구 줄. 글은 꾸밈 없는 글자로 두어서 다른 기기의 소리글에서도 그대로 보인다.
struct MemoPad: View {
    @Binding var text: String
    var hint = "필요한 내용을 메모해 보세요"
    var side: CGFloat = 16
    /// 화면을 오가도 되돌리기가 남게 하려면 밖에서 들고 있는다.
    var kept: Pad?
    @State private var own = Pad()
    private var pad: Pad { kept ?? own }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 2) {
                tool("undo", "실행 취소", pad.canUndo) { pad.back(true) }
                tool("redo", "다시 실행", pad.canRedo) { pad.back(false) }
                bar
                tool("dots", "글머리 목록", true, lit: pad.kind == .dot) { pad.toggle(.dot) }
                tool("numbers", "번호 목록", true, lit: pad.kind == .number) { pad.toggle(.number) }
                bar
                tool("outdent", "내어쓰기", pad.canOut) { pad.shift(-1) }
                tool("indent", "들여쓰기", pad.canIn) { pad.shift(1) }
                Spacer()
            }
            .padding(.horizontal, side - 4).frame(height: 41)
            .overlay(alignment: .bottom) { Rectangle().fill(Look.line).frame(height: 1) }
            ZStack(alignment: .topLeading) {
                PadView(text: $text, pad: pad, side: side)
                if text.isEmpty { Text(hint).face(15, .regular, Look.faint).padding(.horizontal, side + 8).padding(.top, 24).allowsHitTesting(false) }
            }
        }
    }
    private var bar: some View { Rectangle().fill(Look.line).frame(width: 1, height: 16).padding(.horizontal, 6) }
    private func tool(_ icon: String, _ name: String, _ on: Bool, lit: Bool = false, _ go: @escaping () -> Void) -> some View {
        Button(action: go) { Pic(icon).face(14, .regular, on ? Look.ink : Look.faint).frame(width: 24, height: 24).background(lit ? Look.note : .clear, in: .rect(cornerRadius: 4)).contentShape(.rect) }
            .buttonStyle(.plain).disabled(!on).accessibilityLabel(name).accessibilityAddTraits(lit ? .isSelected : [])
    }
}

/// 메모의 한 줄. 네 칸 띄어쓰기가 한 단계이고, 단계마다 표시가 다르다(● ○ ■ / 1. A. a.).
struct MemoLine: Equatable {
    enum Kind { case text, dot, number }
    var level = 0, kind = Kind.text, mark = "", body = ""
    static let step = "    "
    private static let dots = ["●", "○", "■"], old = "•◦▪"

    init(_ raw: String) {
        let spaces = raw.prefix { $0 == " " }.count
        level = spaces / 4
        let rest = String(raw.dropFirst(level * 4))
        body = rest
        if let c = rest.first, MemoLine.dots.contains(String(c)) || MemoLine.old.contains(c), rest.dropFirst().first == " " { kind = .dot; mark = String(rest.prefix(2)) }
        else if let dot = rest.firstIndex(of: "."), rest[dot...].hasPrefix(". ") {
            let head = rest[..<dot]
            let digits = (1...3).contains(head.count) && head.allSatisfy { $0.isASCII && $0.isNumber }
            let letters = (1...2).contains(head.count) && head.allSatisfy { $0.isASCII && (level % 3 == 1 ? $0.isUppercase : level % 3 == 2 && $0.isLowercase) }
            if digits || letters { kind = .number; mark = head + ". " }
        }
        body = String(rest.dropFirst(mark.count))
    }
    var isList: Bool { kind != .text }
    var lead: String { String(repeating: MemoLine.step, count: level) + mark }
    var raw: String { lead + body }
    /// 표시에 적힌 차례. A 는 1, AA 는 27.
    var count: Int {
        let head = mark.dropLast(2)
        return Int(head) ?? head.uppercased().unicodeScalars.reduce(0) { $0 * 26 + Int($1.value) - 64 }
    }
    static func mark(_ kind: Kind, _ level: Int, _ n: Int) -> String {
        switch kind {
        case .text: return ""
        case .dot: return dots[level % 3] + " "
        case .number:
            if level % 3 == 0 { return "\(n). " }
            var n = max(1, n), out = ""
            while n > 0 { out = String(UnicodeScalar(UInt8(65 + (n - 1) % 26))) + out; n = (n - 1) / 26 }
            return (level % 3 == 1 ? out : out.lowercased()) + ". "
        }
    }
    static func all(_ text: String) -> [MemoLine] { text.components(separatedBy: "\n").map(MemoLine.init) }

    /// 고친 자리가 든 목록의 단계와 차례를 바로잡는다. 다른 목록은 건드리지 않는다.
    static func tidy(_ new: [MemoLine], was old: [MemoLine]) -> [MemoLine] {
        var out = new
        var head = 0; while head < min(new.count, old.count), new[head] == old[head] { head += 1 }
        var tail = 0; while tail < min(new.count, old.count) - head, new[new.count - 1 - tail] == old[old.count - 1 - tail] { tail += 1 }
        var lo = max(0, min(head, new.count - 1) - 1), hi = min(new.count - 1, new.count - tail)
        while lo > 0, new[lo].isList, new[lo - 1].isList { lo -= 1 }
        while hi < new.count - 1, new[hi].isList, new[hi + 1].isList { hi += 1 }
        var seen: [(kind: Kind, n: Int)] = []
        for i in lo...hi {
            guard new[i].isList else { seen = []; continue }
            let level = min(new[i].level, seen.count), kind = new[i].kind
            seen = Array(seen.prefix(level + 1))
            if seen.count > level, seen[level].kind == kind { seen[level].n += 1 }
            else {
                var n = kind == .number ? new[i].count : 1
                if kind == .number, i >= new.count - tail {                    // 앞줄이 지워져 첫 줄이 된 것은 지워진 목록의 첫 차례를 잇는다
                    var j = i - new.count + old.count - 1
                    while j >= 0, old[j].isList, old[j].level > new[i].level || (old[j].level == new[i].level && old[j].kind == kind) { if old[j].level == new[i].level { n = old[j].count }; j -= 1 }
                }
                seen = Array(seen.prefix(level)) + [(kind, n)]
            }
            out[i].level = level
            out[i].mark = mark(kind, level, seen[level].n)
        }
        return out
    }
}

@MainActor @Observable final class Pad {
    var canUndo = false
    var canRedo = false
    var canIn = false
    var canOut = false
    var kind = MemoLine.Kind.text
    @ObservationIgnored var view: UITextView?
    @ObservationIgnored fileprivate var known: [MemoLine] = []
    @ObservationIgnored private var busy = false
    @ObservationIgnored private var last = 0

    /// 글자 자리가 몇째 줄의 몇째 글자인지
    private func place(_ at: Int) -> (line: Int, col: Int) {
        var left = at
        for (i, l) in known.enumerated() { let n = (l.raw as NSString).length; if left <= n { return (i, left) }; left -= n + 1 }
        return (max(0, known.count - 1), 0)
    }
    private func start(_ line: Int) -> Int { known.prefix(line).reduce(0) { $0 + ($1.raw as NSString).length + 1 } }
    private func lead(_ line: Int) -> Int { (known[line].lead as NSString).length }

    func look() {
        guard let v = view, !known.isEmpty else { return }
        canUndo = v.undoManager?.canUndo ?? false; canRedo = v.undoManager?.canRedo ?? false
        let i = place(v.selectedRange.location).line, l = known[i]
        kind = l.kind
        canOut = l.level > 0
        canIn = l.isList ? i > 0 && known[i - 1].isList && known[i - 1].level >= l.level : l.level < 6 && !v.text.isEmpty
        v.typingAttributes = Pad.look(l)
    }

    /// 표시 앞이나 가운데에는 글을 쓸 수 없다. 왼쪽으로 넘어가면 앞줄 끝으로 간다.
    func moved() {
        guard let v = view, !busy, v.markedTextRange == nil, start(known.count) - 1 == v.textStorage.length else { return }   // 글이 바뀌는 중이면 settle 이 한다
        let r = v.selectedRange
        if r.length == 0, !known.isEmpty {
            let p = place(r.location), first = start(p.line) + lead(p.line)
            if r.location < first { v.selectedRange = NSRange(location: last == first && r.location == first - 1 && p.line > 0 ? start(p.line) - 1 : first, length: 0) }
        }
        last = v.selectedRange.location
        look()
    }

    // MARK: 도구
    func back(_ undo: Bool) {
        guard let v = view else { return }
        if undo { v.undoManager?.undo() } else { v.undoManager?.redo() }
        v.selectedRange = NSRange(location: v.selectedRange.location + v.selectedRange.length, length: 0)
        moved()
    }
    private var rows: ClosedRange<Int> {
        guard let r = view?.selectedRange else { return 0...0 }
        return place(r.location).line...place(r.location + r.length).line
    }
    func toggle(_ k: MemoLine.Kind) {
        let r = rows, off = known[r].allSatisfy { $0.kind == k }
        change(r) { l in l.kind = off ? .text : k; l.mark = off ? "" : MemoLine.mark(k, 0, 1); if off || !l.isList { l.level = 0 } }
    }
    func shift(_ by: Int) {
        var r = rows
        let top = known[r.lowerBound]
        if top.isList { while r.upperBound + 1 < known.count, known[r.upperBound + 1].isList, known[r.upperBound + 1].level > top.level { r = r.lowerBound...(r.upperBound + 1) } }
        let parent = by < 0 && top.isList ? known[..<r.lowerBound].last { $0.level < top.level }?.kind : nil
        change(r) { l in
            let same = l.level == top.level
            l.level = max(0, l.isList ? l.level + by : min(6, l.level + by))
            if l.isList { if same, let parent { l.kind = parent }; l.mark = MemoLine.mark(l.kind, 0, 1) }
        }
    }
    private func change(_ r: ClosedRange<Int>, _ edit: (inout MemoLine) -> Void) {
        guard let v = view, !known.isEmpty else { return }
        let p = place(v.selectedRange.location), into = max(0, p.col - lead(p.line)), a = start(r.lowerBound), was = known[r].map(\.raw).joined(separator: "\n")
        let new = known[r].map { l in var l = l; edit(&l); return l }
        busy = true
        put(NSRange(location: a, length: (was as NSString).length), new.map(\.raw).joined(separator: "\n"))
        busy = false
        settle(at: (p.line, into))
        if !v.isFirstResponder { v.becomeFirstResponder() }
    }
    private func put(_ r: NSRange, _ text: String) {
        guard let v = view, let a = v.position(from: v.beginningOfDocument, offset: r.location), let b = v.position(from: a, offset: r.length), let range = v.textRange(from: a, to: b) else { return }
        v.replace(range, withText: text)
    }

    // MARK: 글이 바뀐 뒤
    /// 표시와 차례를 바로잡고 줄 모양을 입힌다. 바로잡은 것도 되돌리기로 함께 돌아간다.
    func settle(at: (line: Int, into: Int)? = nil) {
        guard let v = view, !busy, v.markedTextRange == nil else { return }
        let new = MemoLine.all(v.text)
        let shape = new.count != known.count || zip(new, known).contains { $0.lead != $1.lead }
        if !shape { known = new; look(); return }
        let undoing = v.undoManager?.isUndoing == true || v.undoManager?.isRedoing == true
        let right = undoing ? new : MemoLine.tidy(new, was: known)
        known = new
        let p = place(v.selectedRange.location), spot = at ?? (p.line, max(0, p.col - lead(p.line)))
        busy = true
        for i in new.indices.reversed() where new[i].lead != right[i].lead { put(NSRange(location: start(i), length: (new[i].lead as NSString).length), right[i].lead) }
        known = right
        dress()
        if !undoing { v.selectedRange = NSRange(location: start(spot.line) + lead(spot.line) + spot.into, length: 0) }
        last = v.selectedRange.location
        busy = false
        look()
    }
    func fresh() { guard let v = view else { return }; known = MemoLine.all(v.text); dress(); look() }

    private static let font = UIFont(name: Look.fontName(.regular), size: 15) ?? .systemFont(ofSize: 15)
    private static func wide(_ s: String) -> CGFloat { (s as NSString).size(withAttributes: [.font: font]).width }
    private static func look(_ l: MemoLine) -> [NSAttributedString.Key: Any] {
        let p = NSMutableParagraphStyle(), edge = 24 * CGFloat(l.isList ? l.level + 1 : l.level)
        p.minimumLineHeight = 22; p.maximumLineHeight = 22
        p.headIndent = edge; p.firstLineHeadIndent = max(0, edge - (l.kind == .dot ? 14 + dot(l).wide / 2 : wide(l.mark))); p.paragraphSpacing = l.isList ? 0 : 8
        return [.font: font, .foregroundColor: UIColor(Look.ink), .paragraphStyle: p]
    }
    /// 점의 글꼴과 폭, 높이. 셋 다 지름이 6 안팎이고 글보다 14 앞에 온다.
    private static func dot(_ l: MemoLine) -> (font: UIFont, wide: CGFloat, up: CGFloat) {
        let f = UIFont(name: l.mark.hasPrefix("○") ? "Menlo-Bold" : "Menlo-Regular", size: "•◦▪".contains(l.mark.prefix(1)) ? 18 : 10) ?? font
        return (f, (String(l.mark.prefix(1)) as NSString).size(withAttributes: [.font: f]).width, f.pointSize > 10 ? 0 : 2)
    }
    /// 단계를 나타내는 띄어쓰기는 폭을 없애고, 줄 들여쓰기로 자리를 맞춘다.
    private func dress() {
        guard let v = view else { return }
        let t = v.textStorage; var at = 0
        t.beginEditing()
        for l in known {
            let n = (l.raw as NSString).length
            t.setAttributes(Pad.look(l), range: NSRange(location: at, length: min(n + 1, t.length - at)))
            if l.level > 0 { t.addAttribute(.kern, value: -Pad.wide(" "), range: NSRange(location: at, length: l.level * 4)) }
            if l.kind == .dot { let d = Pad.dot(l); t.addAttributes([.font: d.font, .baselineOffset: d.up, .kern: 14 - d.wide / 2 - Pad.wide(" ")], range: NSRange(location: at + l.level * 4, length: 1)) }
            at += n + 1
        }
        t.endEditing()
    }

    // MARK: 자판
    /// 엔터와 지우기, 저절로 목록이 되는 글자를 다룬다. 여기서 다 했으면 false.
    func typed(_ r: NSRange, _ t: String) -> Bool {
        guard let v = view, !busy, r.length <= 1, !known.isEmpty else { return true }
        let p = place(r.location), l = known[p.line], base = start(p.line), into = p.col - lead(p.line)
        if t == "\n", r.length == 0 {
            if l.isList, l.body.isEmpty { if l.level > 0 { shift(-1) } else { change(p.line...p.line) { $0.kind = .text; $0.mark = "" } }; return false }
            guard l.level > 0 || l.isList else { return true }
            v.insertText("\n" + String(repeating: MemoLine.step, count: l.level) + (l.isList ? MemoLine.mark(l.kind, l.kind == .dot ? l.level : 0, 1) : ""))
            return false
        }
        if t.isEmpty, r.length == 1, into == -1 {                              // 줄 맨 앞에서 지우기
            if l.isList, p.line > 0, known[p.line - 1].isList { put(NSRange(location: base - 1, length: 1 + lead(p.line)), "") }
            else if l.isList { change(p.line...p.line) { $0.kind = .text; $0.mark = ""; $0.level = 0 } }
            else { shift(-1) }
            return false
        }
        if t == " ", r.length == 0, !l.isList, l.level == 0 {
            let head = (l.body as NSString).substring(to: max(0, into))
            if ["-", "*", "+"].contains(head) { put(NSRange(location: base, length: 1), "● "); return false }
        }
        return true
    }
}

private struct PadView: UIViewRepresentable {
    @Binding var text: String
    let pad: Pad
    let side: CGFloat

    func makeCoordinator() -> C { C(self) }
    func makeUIView(context: Context) -> UITextView {
        if let v = pad.view { v.delegate = context.coordinator; return v }
        let v = UITextView()
        v.delegate = context.coordinator
        v.backgroundColor = .clear; v.alwaysBounceVertical = true; v.keyboardDismissMode = .interactive
        v.textContainerInset = UIEdgeInsets(top: 22, left: side + 3, bottom: 120, right: side + 3)
        v.text = text
        v.accessibilityLabel = "메모"
        pad.view = v
        pad.fresh()
        return v
    }
    func updateUIView(_ v: UITextView, context: Context) {
        context.coordinator.host = self
        if v.text != text, v.markedTextRange == nil { v.text = text; pad.fresh() }
    }

    final class C: NSObject, UITextViewDelegate {
        var host: PadView
        init(_ h: PadView) { host = h }
        func textViewDidChange(_ v: UITextView) { host.pad.settle(); host.text = v.text }
        func textViewDidChangeSelection(_ v: UITextView) { host.pad.moved() }
        func textView(_ v: UITextView, shouldChangeTextIn r: NSRange, replacementText t: String) -> Bool {
            guard (v.text as NSString).length - r.length + (t as NSString).length <= 20000 else { return false }
            return host.pad.typed(r, t)
        }
    }
}
