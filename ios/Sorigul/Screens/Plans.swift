import StoreKit
import SwiftUI

/// 구독을 사고 되살린다. 값과 기간은 App Store 에서 읽는다.
@MainActor @Observable final class Shop {
    static let shared = Shop()
    private(set) var item: Product?
    private(set) var plus = Ours.left.plus
    private(set) var looked = false
    @ObservationIgnored private var watch: Task<Void, Never>?

    /// 앱을 켤 때 한 번: 갱신·환불·승인된 거래를 받아 마무리한다.
    func open() {
        guard Ours.ready, watch == nil else { return }
        Task { await Ours.shared.hello() }
        watch = Task { [weak self] in for await one in Transaction.updates { if case .verified(let t) = one { await t.finish() }; await self?.check() } }
        // 달이나 결제 기간이 바뀌었을 수 있으니, 한 번이라도 쓴 기기는 남은 것을 다시 묻는다
        Task { await check(); if UserDefaults.standard.string(forKey: "oursKey") != nil { _ = try? await Ours.shared.look() } }
    }
    func load() async { if item == nil { item = try? await Product.products(for: Ours.plans).first }; await check(); looked = true }
    func check() async {
        let now = await Ours.receipt() != nil
        if now != plus || now != Ours.left.plus { plus = now; _ = try? await Ours.shared.look() }
    }
    /// 샀으면 참. 그만두었거나 승인을 기다리면 거짓.
    func buy(_ purchase: PurchaseAction) async throws -> (done: Bool, wait: Bool) {
        guard let item else { return (false, false) }
        switch try await purchase(item) {
        case .success(.verified(let t)): await t.finish(); await check(); return (true, false)
        case .success(.unverified): throw Trouble("App Store 에서 산 것인지 확인하지 못했어요. 잠시 뒤에 ‘구매 복원’을 눌러 주세요.")
        case .pending: return (false, true)
        default: return (false, false)
        }
    }
}

/// 요금제: 무료와 구독 가운데 고른다.
struct Plans: View {
    @Environment(Stage.self) private var stage
    @Environment(Nav.self) private var nav
    @Environment(\.purchase) private var purchase
    @State private var pick = 1
    @State private var busy = false
    @State private var manage = false
    @State private var left = Ours.left
    private var shop: Shop { .shared }

    var body: some View {
        VStack(spacing: 0) {
            Settings(title: "요금제") {
                Group20(title: "지금 쓰는 요금제") { LinkRow(icon: "spark", title: shop.plus ? "구독" : "무료", value: "요약 \(Ours.Left.time(left.sum))" + (shop.plus ? ", 질문 \(left.ask)번" : "") + " 남음", arrow: false, last: true) {}.disabled(true) }
                VStack(spacing: 12) {
                    card(0, "무료", "0원", nil, ["기기 안에서 받아쓰기, 사람 나누기, 문서 번역을 마음껏", "AI 요약 한 달에 1시간"])
                    card(1, "구독", shop.item?.displayPrice, "한 달", ["무료에 있는 것 모두", "AI 요약 한 달에 30시간", "질문, 퀴즈, 슬라이드 한 달에 60번"])
                }
                Notes(lines: ["구독료는 애플 계정으로 결제되고, 해지하지 않으면 한 달마다 저절로 이어져요.", "이번 기간이 끝나기 하루 전까지 기기 설정의 ‘구독’에서 해지할 수 있어요. 해지해도 남은 기간에는 그대로 써요.", "‘AI 키와 모델’에 내 구글 키를 넣으면 구독하지 않아도 모든 AI 기능을 쓸 수 있어요."])
                HStack(spacing: 20) {
                    link("구매 복원") { busy = true; Task { defer { busy = false }; try? await AppStore.sync(); await shop.check(); left = Ours.left; stage.say(shop.plus ? "구독을 되살렸어요" : "되살릴 구독이 없어요") } }
                    link("이용약관") { UIApplication.shared.open(URL(string: "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/")!) }
                    link("개인정보 안내") { nav.go(.terms) }
                }
                .frame(maxWidth: .infinity)
            }
            Group {
                if shop.plus { PillButton(title: "구독 관리", tone: .main) { manage = true } }
                else if shop.looked, shop.item == nil { PillButton(title: "지금은 구독할 수 없어요", on: false) {} }
                else { PillButton(title: busy ? "잠시만요…" : "구독하기", on: pick == 1 && !busy && shop.item != nil, action: buy) }
            }
            .foot()
        }
        .background(Look.ground.ignoresSafeArea())
        .manageSubscriptionsSheet(isPresented: $manage)
        .task { await shop.load(); if let l = try? await Ours.shared.look() { left = l } }
    }

    private func buy() {
        busy = true
        Task {
            defer { busy = false }
            do {
                let r = try await shop.buy(purchase); left = Ours.left
                if r.done { stage.say("구독을 시작했어요") } else if r.wait { stage.say("승인을 기다리고 있어요. 승인되면 바로 쓸 수 있어요") }
            } catch { stage.dialog { AskBox(title: "구독하지 못했어요", message: (error as? Trouble)?.text ?? "결제되지 않았어요. 잠시 뒤에 다시 해 주세요.", no: "닫기", yes: "확인") {} } }
        }
    }
    private func link(_ t: String, _ go: @escaping () -> Void) -> some View { Button(action: go) { Text(t).face(14, .regular, Look.sub).underline().frame(height: 44) }.buttonStyle(Pressed()).disabled(busy) }
    private func card(_ i: Int, _ name: String, _ price: String?, _ span: String?, _ lines: [String]) -> some View {
        Button { withAnimation(.easeInOut(duration: 0.15)) { pick = i } } label: {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .firstTextBaseline, spacing: 4) { Text(name).face(16, .semibold); Spacer(); if let price { Text(price).face(20, .bold); if let span { Text("/ " + span).face(14, .regular, Look.sub) } } }
                VStack(alignment: .leading, spacing: 8) { ForEach(lines, id: \.self) { t in HStack(alignment: .firstTextBaseline, spacing: 8) { Pic("checkmark").face(12, .bold, Look.blue); Text(t).face(14).multilineTextAlignment(.leading).lineSpacing(3) } } }
            }
            .padding(16).frame(maxWidth: .infinity, alignment: .leading).background(Look.card, in: .rect(cornerRadius: 20))
            .overlay { RoundedRectangle(cornerRadius: 20).strokeBorder(pick == i ? Look.blue : Look.edge, lineWidth: pick == i ? 2 : 1) }.contentShape(.rect(cornerRadius: 20))
        }
        .buttonStyle(Pressed()).disabled(shop.plus).accessibilityAddTraits(pick == i ? .isSelected : [])
    }
}
