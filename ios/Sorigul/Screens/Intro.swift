import SwiftUI

/// 처음 한 번 보는 안내. 그림은 모두 여기서 그린다.
struct Intro: View {
    enum Kind { case quiz, slides }
    let kind: Kind
    let done: () -> Void
    @Environment(Stage.self) private var stage

    private var lead: String { kind == .quiz ? "AI 퀴즈" : "AI 슬라이드" }
    private var rest: String { kind == .quiz ? "는 이런\n순서로 만들어요" : "는 이런\n순서로 만들어요" }
    private var steps: [(String, String, Drawing.Kind)] {
        kind == .quiz
            ? [("내 자료 추가", "받아쓴 보드나 파일처럼\n문제로 만들 자료를 넣어요", .sources), ("퀴즈 옵션 선택", "문제의 유형과 어려운 정도를\n마음대로 골라요", .options)]
            : [("AI 슬라이드 만들기", "주제를 적거나\n받아쓴 보드를 골라 넣어요", .typing), ("AI로 자동 생성", "차례와 내용을 정리해\n한 장씩 채워 줘요", .pages)]
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack { Spacer(); IconButton("xmark", "닫기") { stage.close(then: done) } }.padding(.horizontal, 4).frame(height: 56)
            ScrollView {
                VStack(spacing: 0) {
                    (Text(lead).foregroundStyle(Look.blueText) + Text(rest)).font(.system(size: 28, weight: .bold)).foregroundStyle(Look.ink).multilineTextAlignment(.center).lineSpacing(2.6).frame(minHeight: 72).padding(.top, 12)
                    Drawing(kind: kind == .quiz ? .question : .deck).padding(.top, 24)
                    Divide(side: 0).padding(.top, 32)
                    ForEach(Array(steps.enumerated()), id: \.offset) { i, s in
                        if kind == .quiz { Text("STEP \(i + 1)").font(.system(size: 13, weight: .bold)).foregroundStyle(Look.mainInk).padding(.horizontal, 11).frame(height: 26).background(Look.main, in: .capsule).padding(.top, i == 0 ? 32 : 40).padding(.bottom, 12) }
                        else { Color.clear.frame(height: i == 0 ? 32 : 40) }
                        Text(s.0).face(20, .semibold).frame(height: 28)
                        Text(s.1).face(16).multilineTextAlignment(.center).lineSpacing(4.9).frame(minHeight: 48).padding(.top, 8)
                        Drawing(kind: s.2).padding(.top, 24)
                    }
                }
                .padding(.horizontal, 24).padding(.bottom, 40).frame(maxWidth: .infinity)
            }
            PillButton(title: lead + " 만들기", tone: .main) { stage.close(then: done) }.padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 24)
        }
        .background(Look.page.ignoresSafeArea())
    }
}

/// 안내에 쓰는 작은 그림 (312x200)
struct Drawing: View {
    enum Kind { case question, sources, options, deck, typing, pages, papers }
    let kind: Kind
    private static let leaf = Color(hex: 0x2F9E63), clay = Color(hex: 0xC9704A), ink = Color(hex: 0x2B2D33), pale = Color(hex: 0xE6E9EE)

    var body: some View {
        ZStack { back; draw }.frame(width: 312, height: kind == .papers ? 189 : 200).clipShape(.rect(cornerRadius: 16)).environment(\.colorScheme, .light).accessibilityHidden(true)
    }
    private var back: Color {
        switch kind { case .question, .deck: Color(hex: 0x9ED3B4); case .sources, .typing: Color(hex: 0xEAF5EE); case .options, .pages: Color(hex: 0xFBEFE6); case .papers: Color(hex: 0xCDE9D8) }
    }
    private func bar(_ w: CGFloat, _ h: CGFloat = 7, _ c: Color = pale) -> some View { Capsule().fill(c).frame(width: w, height: h) }
    private func card(_ w: CGFloat, _ h: CGFloat, @ViewBuilder _ v: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 9, content: v).padding(12).frame(width: w, height: h, alignment: .topLeading).background(.white, in: .rect(cornerRadius: 10)).shadow(color: .black.opacity(0.08), radius: 6, y: 3)
    }

    @ViewBuilder private var draw: some View {
        switch kind {
        case .question:
            VStack(spacing: 0) {
                HStack(spacing: 8) { ZStack(alignment: .leading) { bar(120, 6, .white.opacity(0.4)); bar(36, 6, .white) }; Text("3/10").font(.system(size: 8, weight: .bold)).foregroundStyle(.white) }.frame(height: 38)
                VStack(alignment: .leading, spacing: 10) {
                    Text("다음 가운데 맞는 것을 고르세요").font(.system(size: 11, weight: .bold)).foregroundStyle(Self.ink)
                    ForEach(0..<4, id: \.self) { i in RoundedRectangle(cornerRadius: 7).strokeBorder(i == 1 ? Self.leaf : Self.pale, lineWidth: 1.5).background(i == 1 ? Self.leaf.opacity(0.14) : .clear, in: .rect(cornerRadius: 7)).frame(height: 27).overlay(alignment: .leading) { bar([90, 116, 74, 100][i], 5, i == 1 ? Self.leaf : Self.pale).padding(.leading, 10) } }
                }
                .padding(14).frame(width: 184, height: 190, alignment: .top).background(.white, in: .rect(cornerRadius: 14))
            }
            .background(Self.leaf).clipShape(.rect(cornerRadius: 16)).padding(.top, 60)
        case .sources:
            HStack(spacing: 10) {
                ForEach(Array([("mic.fill", 0x2F9E63), ("doc.fill", 0x4C8BFF), ("play.rectangle.fill", 0xE5484D), ("folder.fill", 0xF5BE2E)].enumerated()), id: \.offset) { i, v in
                    VStack(spacing: 8) { Image(systemName: v.0).font(.system(size: 22)).foregroundStyle(Color(hex: UInt32(v.1))); bar(30, 5) }.frame(width: 58, height: 74).background(.white, in: .rect(cornerRadius: 12)).shadow(color: .black.opacity(0.07), radius: 5, y: 3).offset(y: i % 2 == 0 ? -8 : 8)
                }
            }
        case .options:
            card(200, 150) {
                ForEach(0..<3, id: \.self) { i in HStack { bar([60, 84, 72][i], 7, i == 1 ? Self.clay : Self.pale); Spacer(); Circle().strokeBorder(i == 1 ? Self.clay : Self.pale, lineWidth: i == 1 ? 4 : 1.5).frame(width: 13, height: 13) }.padding(.horizontal, 10).frame(height: 30).overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(i == 1 ? Self.clay : Self.pale, lineWidth: 1.2)) }
            }
        case .deck, .pages:
            let main = kind == .deck ? Self.leaf : Self.clay
            ZStack {
                card(168, 96) { bar(70); bar(110); bar(90) }.rotationEffect(.degrees(-9)).offset(x: -46, y: 14).opacity(0.75)
                card(168, 96) { bar(70); bar(110); bar(90) }.rotationEffect(.degrees(8)).offset(x: 46, y: 12).opacity(0.85)
                card(182, 106) { bar(84, 9, Self.ink); HStack(alignment: .bottom, spacing: 7) { ForEach([22, 38, 30, 50], id: \.self) { h in RoundedRectangle(cornerRadius: 3).fill(main.opacity(h == 50 ? 1 : 0.4)).frame(width: 15, height: CGFloat(h)) }; Spacer(); VStack(alignment: .leading, spacing: 7) { bar(54); bar(42); bar(50) } } }
            }
        case .typing:
            VStack(spacing: 12) {
                card(220, 84) { HStack(spacing: 2) { Text("신제품 소개를 10장으로").font(.system(size: 12, weight: .medium)).foregroundStyle(Self.ink); Rectangle().fill(Self.leaf).frame(width: 1.5, height: 14) }; bar(150, 6) }
                Text("새 슬라이드").font(.system(size: 11, weight: .bold)).foregroundStyle(.white).frame(width: 220, height: 30).background(Self.leaf, in: .capsule)
            }
        case .papers:
            ZStack {
                card(116, 130) { bar(60, 9, Self.clay); bar(92); bar(80); bar(88); bar(56) }.offset(x: 44, y: -8)
                card(116, 130) { bar(70, 9, Self.leaf); bar(88); bar(92); bar(64); bar(80) }.offset(x: -44, y: 10)
                HStack(spacing: 5) { Text("가"); Image(systemName: "arrow.right").font(.system(size: 10, weight: .bold)); Text("A") }.font(.system(size: 13, weight: .bold)).foregroundStyle(.white).padding(.horizontal, 13).frame(height: 30).background(Self.ink, in: .capsule).offset(y: 62)
            }
        }
    }
}
