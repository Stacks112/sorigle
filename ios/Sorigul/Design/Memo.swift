import SwiftUI
import UIKit

/// 메모 칸과 그 위의 도구 줄. 글은 꾸밈 없는 글자로 두어서 다른 기기의 소리글에서도 그대로 보인다.
struct MemoPad: View {
    @Binding var text: String
    var hint = "필요한 내용을 메모해 보세요"
    var side: CGFloat = 16
    @State private var pad = Pad()

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 2) {
                tool("arrow.uturn.backward", "실행 취소", pad.canUndo) { pad.view?.undoManager?.undo(); pad.look() }
                tool("arrow.uturn.forward", "다시 실행", pad.canRedo) { pad.view?.undoManager?.redo(); pad.look() }
                bar
                tool("list.bullet", "글머리 목록", true) { pad.lines { $0.hasPrefix("• ") ? String($0.dropFirst(2)) : "• " + Pad.bare($0) } }
                tool("list.number", "번호 목록", true) { pad.number() }
                bar
                tool("decrease.indent", "내어쓰기", pad.indented) { pad.lines { $0.hasPrefix("    ") ? String($0.dropFirst(4)) : $0 } }
                tool("increase.indent", "들여쓰기", !text.isEmpty) { pad.lines { "    " + $0 } }
                Spacer()
            }
            .padding(.horizontal, side - 4).frame(height: 41)
            .overlay(alignment: .bottom) { Rectangle().fill(Look.line).frame(height: 0.7) }
            ZStack(alignment: .topLeading) {
                PadView(text: $text, pad: pad, side: side)
                if text.isEmpty { Text(hint).face(15, .regular, Look.faint).padding(.horizontal, side + 8).padding(.top, 24).allowsHitTesting(false) }
            }
        }
    }
    private var bar: some View { Rectangle().fill(Look.line).frame(width: 1, height: 16).padding(.horizontal, 6) }
    private func tool(_ icon: String, _ name: String, _ on: Bool, _ go: @escaping () -> Void) -> some View {
        Button(action: go) { Image(systemName: icon).face(15, .regular, on ? Look.ink : Look.faint).frame(width: 24, height: 24).contentShape(.rect) }.buttonStyle(.plain).disabled(!on).accessibilityLabel(name)
    }
}

@MainActor @Observable final class Pad {
    var canUndo = false
    var canRedo = false
    var indented = false
    @ObservationIgnored weak var view: UITextView?

    func look() {
        guard let v = view else { return }
        canUndo = v.undoManager?.canUndo ?? false; canRedo = v.undoManager?.canRedo ?? false
        let t = v.text as NSString
        indented = t.length > 0 && t.substring(with: t.lineRange(for: v.selectedRange)).hasPrefix("    ")
    }
    static func bare(_ s: String) -> String { s.replacing(/^(\s*)(?:• |\d+\. )/) { String($0.output.1) } }

    /// 고른 줄들을 바꾼다. 되돌리기로 한 번에 돌아간다.
    func lines(_ change: (String) -> String) {
        guard let v = view else { return }
        let all = v.text as NSString
        let r = all.lineRange(for: v.selectedRange)
        var part = all.substring(with: r)
        let tail = part.hasSuffix("\n"); if tail { part.removeLast() }
        let new = part.components(separatedBy: "\n").map(change).joined(separator: "\n") + (tail ? "\n" : "")
        guard let a = v.position(from: v.beginningOfDocument, offset: r.location), let b = v.position(from: a, offset: r.length), let range = v.textRange(from: a, to: b) else { return }
        v.replace(range, withText: new)
        v.selectedRange = NSRange(location: r.location + (new as NSString).length - (tail ? 1 : 0), length: 0)
        if !v.isFirstResponder { v.becomeFirstResponder() }
        look()
    }
    func number() {
        var n = 0
        lines { s in n += 1; return s.range(of: "^\\s*\\d+\\. ", options: .regularExpression) != nil ? Pad.bare(s) : "\(n). " + Pad.bare(s) }
    }
}

private struct PadView: UIViewRepresentable {
    @Binding var text: String
    let pad: Pad
    let side: CGFloat

    func makeCoordinator() -> C { C(self) }
    func makeUIView(context: Context) -> UITextView {
        let v = UITextView()
        v.delegate = context.coordinator
        v.backgroundColor = .clear; v.alwaysBounceVertical = true; v.keyboardDismissMode = .interactive
        v.textContainerInset = UIEdgeInsets(top: 24, left: side + 3, bottom: 120, right: side + 3)
        let p = NSMutableParagraphStyle(); p.lineSpacing = 5
        v.typingAttributes = [.font: UIFont.systemFont(ofSize: 15), .foregroundColor: UIColor(Look.ink), .paragraphStyle: p]
        v.attributedText = NSAttributedString(string: text, attributes: v.typingAttributes)
        v.accessibilityLabel = "메모"
        pad.view = v
        return v
    }
    func updateUIView(_ v: UITextView, context: Context) {
        context.coordinator.host = self
        if v.text != text, v.markedTextRange == nil { v.attributedText = NSAttributedString(string: text, attributes: v.typingAttributes) }
    }

    final class C: NSObject, UITextViewDelegate {
        var host: PadView
        init(_ h: PadView) { host = h }
        func textViewDidChange(_ v: UITextView) { host.text = v.text; host.pad.look() }
        func textViewDidChangeSelection(_ v: UITextView) { host.pad.look() }
        /// 목록에서 줄을 바꾸면 다음 줄에도 표시가 이어지고, 빈 줄에서 바꾸면 목록이 끝난다.
        func textView(_ v: UITextView, shouldChangeTextIn r: NSRange, replacementText t: String) -> Bool {
            guard t == "\n" else { return (v.text as NSString).length - r.length + (t as NSString).length <= 20000 }
            let all = v.text as NSString
            let line = all.substring(with: all.lineRange(for: NSRange(location: r.location, length: 0))).trimmingCharacters(in: .newlines)
            guard let m = line.firstMatch(of: /^(\s*)(• |(\d+)\. )(.*)$/) else { return true }
            let lr = all.lineRange(for: NSRange(location: r.location, length: 0))
            if m.4.isEmpty {
                guard let a = v.position(from: v.beginningOfDocument, offset: lr.location), let b = v.position(from: a, offset: (line as NSString).length), let range = v.textRange(from: a, to: b) else { return true }
                v.replace(range, withText: ""); return false
            }
            v.insertText("\n" + m.1 + (m.3.flatMap { Int($0) }.map { "\($0 + 1). " } ?? "• "))
            return false
        }
    }
}
