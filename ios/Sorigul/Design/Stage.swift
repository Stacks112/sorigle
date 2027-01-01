import SwiftUI
import UIKit.UIGestureRecognizerSubclass

/// 길게 눌러 판이 열리면 그 손가락의 일은 거기서 끝난다. 떼는 순간 밑의 단추도 눌리는데, 그것은 듣지 않는다.
@MainActor enum Finger {
    static var spent = false

    static func watch(_ w: UIWindow) {
        if w.gestureRecognizers?.contains(where: { $0 is Watch }) != true { w.addGestureRecognizer(Watch(target: nil, action: nil)) }
    }

    /// 손가락이 닿고 떨어지는 것을 보기만 한다
    private final class Watch: UIGestureRecognizer {
        override init(target: Any?, action: Selector?) {
            super.init(target: target, action: action)
            cancelsTouchesInView = false; delaysTouchesEnded = false
        }
        override func canPrevent(_ other: UIGestureRecognizer) -> Bool { false }
        override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }
        override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) { if event.allTouches?.count == touches.count { Finger.spent = false } }
        override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { lifted(event) }
        override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { lifted(event) }
        private func lifted(_ event: UIEvent) {
            guard event.allTouches?.allSatisfy({ $0.phase == .ended || $0.phase == .cancelled }) != false else { return }
            state = .failed
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { Finger.spent = false }
        }
    }
}

/// 화면 위에 얹는 것들: 아래에서 올라오는 판, 가운데 창, 화면 전체, 짧은 알림.
/// 탭 막대까지 덮어야 하므로 앱의 맨 위에서 한 번에 그린다.
@MainActor @Observable final class Stage {
    enum Kind { case sheet, dialog, cover, instant, pop }
    /// 떠 있는 것을 닫고 요금제 화면으로 간다. 뿌리 화면이 채운다.
    @ObservationIgnored var plans: () -> Void = {}

    @Observable final class Layer: Identifiable {
        let id = UUID()
        let kind: Kind, grip: Bool, tall: Bool, outside: Bool, view: AnyView
        var shown = false
        var anchor = CGRect.zero
        var above = false
        var width: CGFloat = 312
        var fill = Look.page
        init(kind: Kind, grip: Bool, tall: Bool, outside: Bool, view: AnyView) {
            self.kind = kind; self.grip = grip; self.tall = tall; self.outside = outside; self.view = view
        }
    }

    var layers: [Layer] = []
    var toast: String?
    @ObservationIgnored private var toastTask: Task<Void, Never>?

    /// 아래에서 올라오는 판. tall 이면 거의 전체 높이.
    func sheet(grip: Bool = true, tall: Bool = false, @ViewBuilder _ content: () -> some View) {
        add(.init(kind: .sheet, grip: grip, tall: tall, outside: true, view: AnyView(content())))
    }

    /// 가운데 창. 바깥을 눌러도 닫히지 않는다.
    func dialog(width: CGFloat = 312, fill: Color = Look.page, @ViewBuilder _ content: () -> some View) {
        let layer = Layer(kind: .dialog, grip: false, tall: false, outside: false, view: AnyView(content()))
        layer.width = width; layer.fill = fill
        add(layer)
    }

    func cover(@ViewBuilder _ content: () -> some View) {
        add(.init(kind: .cover, grip: false, tall: true, outside: false, view: AnyView(content())))
    }

    /// 움직임 없이 바로 바뀌는 화면 (찾기)
    func swap(@ViewBuilder _ content: () -> some View) {
        let layer = Layer(kind: .instant, grip: false, tall: true, outside: false, view: AnyView(content()))
        layer.shown = true
        layers.append(layer)
    }

    /// 누른 단추 곁에 뜨는 작은 상자
    func pop(_ anchor: CGRect, above: Bool = false, @ViewBuilder _ content: () -> some View) {
        if Finger.spent { return }
        let layer = Layer(kind: .pop, grip: false, tall: false, outside: true, view: AnyView(content()))
        layer.anchor = anchor; layer.above = above
        layers.append(layer)
    }

    private func add(_ layer: Layer) {
        if Finger.spent { return }
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        layers.append(layer)
    }

    /// 맨 위의 것을 닫고, 다 닫힌 뒤에 then 을 한다.
    func close(then: (@MainActor () -> Void)? = nil) {
        guard let layer = layers.last(where: { $0.shown }) else { then?(); return }
        close(layer, then: then)
    }

    func close(_ layer: Layer, then: (@MainActor () -> Void)? = nil) {
        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        if layer.kind == .instant { layers.removeAll { $0.id == layer.id }; then?(); return }
        withAnimation(layer.motion) { layer.shown = false }
        Task {
            try? await Task.sleep(for: .milliseconds(layer.kind == .pop ? 160 : layer.kind == .dialog ? 330 : 310))
            layers.removeAll { $0.id == layer.id }
            then?()
        }
    }

    /// stay 이면 다음 안내가 올 때까지 남는다
    func say(_ text: String, stay: Bool = false) {
        toastTask?.cancel()
        withAnimation(.easeInOut(duration: 0.2)) { toast = text }
        if stay { return }
        toastTask = Task {
            try? await Task.sleep(for: .seconds(2.2))
            guard !Task.isCancelled else { return }
            withAnimation(.easeInOut(duration: 0.2)) { toast = nil }
        }
    }
}

private extension Stage.Layer {
    var motion: Animation { kind == .dialog ? Move.dialog : kind == .pop ? .easeOut(duration: 0.15) : Move.sheet }
}

struct StageView: View {
    @Environment(Stage.self) private var stage

    var body: some View {
        ZStack {
            ForEach(stage.layers) { LayerView(layer: $0) }
            if let toast = stage.toast {
                VStack {
                    Spacer()
                    Text(toast).face(14, .regular, Look.mainInk).multilineTextAlignment(.center).lineSpacing(3)
                        .padding(.horizontal, 20).padding(.vertical, 12)
                        .background(Look.main, in: .rect(cornerRadius: 10))
                        .padding(.horizontal, 24).padding(.bottom, 28)
                }
                .transition(.opacity).allowsHitTesting(false)
            }
        }
    }
}

private struct LayerView: View {
    let layer: Stage.Layer
    @Environment(Stage.self) private var stage
    @State private var pull: CGFloat = 0

    var body: some View {
        ZStack(alignment: layer.kind == .sheet ? .bottom : .center) {
            if layer.kind == .sheet || layer.kind == .dialog {
                Color.black.opacity(layer.shown ? 0.7 : 0).ignoresSafeArea()
                    .contentShape(.rect)
                    .onTapGesture {
                        if layer.outside { stage.close(layer) }
                        else { UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil) }
                    }
                    .accessibilityHidden(true)
            }
            if layer.kind == .pop { Color.clear.ignoresSafeArea().contentShape(.rect).onTapGesture { stage.close(layer) }.accessibilityHidden(true) }
            if layer.shown { content }
        }
        .onAppear { if !layer.shown { withAnimation(layer.motion) { layer.shown = true } } }
        // 단추가 하나뿐인 판에서 읽어 주기의 테두리가 화면만큼 커지지 않게 묶음으로 둔다
        .accessibilityElement(children: .contain).accessibilityAddTraits(.isModal)
    }

    @ViewBuilder private var content: some View {
        switch layer.kind {
        case .dialog:
            layer.view.fixedSize(horizontal: false, vertical: true).frame(maxWidth: layer.width).background(layer.fill, in: .rect(cornerRadius: 16)).padding(24).frame(maxWidth: .infinity, maxHeight: .infinity).ignoresSafeArea(.container).transition(.opacity)
        case .pop:
            GeometryReader { g in
                let origin = g.frame(in: .global).origin
                let a = layer.anchor.offsetBy(dx: -origin.x, dy: -origin.y)
                let right = a.midX > g.size.width / 2
                layer.view.fixedSize().background(Look.page, in: .rect(cornerRadius: layer.above ? 16 : 24)).hairline(.rect(cornerRadius: layer.above ? 16 : 24)).clipShape(.rect(cornerRadius: layer.above ? 16 : 24))
                    .shadow(color: .black.opacity(layer.above ? 0.3 : 0.12), radius: 16, y: 4)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .init(horizontal: right ? .trailing : .leading, vertical: layer.above ? .bottom : .top))
                    .padding(right ? .trailing : .leading, max(8, right ? g.size.width - a.maxX : a.minX))
                    .padding(layer.above ? .bottom : .top, layer.above ? g.size.height - a.minY + 8 : a.maxY + 4)
            }
            .transition(.opacity)
        case .cover:
            layer.view.frame(maxWidth: .infinity, maxHeight: .infinity).background(Look.page.ignoresSafeArea()).transition(.move(edge: .bottom))
        case .instant:
            layer.view.frame(maxWidth: .infinity, maxHeight: .infinity).background(Look.ground.ignoresSafeArea())
        case .sheet:
            VStack(spacing: 0) {
                if layer.grip {
                    Capsule().fill(Look.grip).frame(width: 32, height: 4).padding(.top, 8).padding(.bottom, 8)
                        .frame(maxWidth: .infinity).contentShape(.rect)
                } else { Color.clear.frame(height: 20) }
                layer.view
            }
            .frame(maxWidth: .infinity, maxHeight: layer.tall ? .infinity : nil, alignment: .top)
            .background(alignment: .top) {
                UnevenRoundedRectangle(topLeadingRadius: 24, topTrailingRadius: 24).fill(Look.page).padding(.bottom, -60).ignoresSafeArea(edges: .bottom)
            }
            .padding(.top, layer.tall ? 0 : 40)
            .offset(y: pull)
            .gesture(DragGesture(minimumDistance: 8, coordinateSpace: .global)
                .onChanged { pull = max(0, $0.translation.height) }
                .onEnded { end in
                    if end.translation.height > 100 || end.predictedEndTranslation.height > 260 { stage.close(layer) }
                    else { withAnimation(Move.sheet) { pull = 0 } }
                })
            .transition(.move(edge: .bottom))
        }
    }
}
