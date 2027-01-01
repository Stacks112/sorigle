import SwiftUI

/// 애플워치에서 녹음한다. 끝내면 소리를 아이폰의 소리글로 보내고, 받아쓰기는 아이폰이 한다.
@main
struct WatchApp: App {
    @State private var rec = Recorder()
    var body: some Scene { WindowGroup { Home().environment(rec) } }
}

private struct Home: View {
    @Environment(Recorder.self) private var rec
    static let red = Color(red: 0.94, green: 0.31, blue: 0.26)

    var body: some View {
        GeometryReader { g in
            let k = g.size.width / 198
            ZStack {
                if rec.state == .idle { idle(k) } else { live(k) }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .ignoresSafeArea()
        .background(.black)
        .alert(rec.trouble ?? "", isPresented: Binding { rec.trouble != nil } set: { if !$0 { rec.trouble = nil } }) { Button("확인") {} }
    }

    private func idle(_ k: CGFloat) -> some View {
        VStack(spacing: 0) {
            Spacer().frame(height: 65 * k)
            Button { rec.start() } label: {
                ZStack { Circle().strokeBorder(Home.red, lineWidth: 6 * k); Circle().fill(Home.red).frame(width: 58 * k, height: 58 * k) }.frame(width: 83 * k, height: 83 * k).contentShape(.circle)
            }
            .buttonStyle(Press()).accessibilityLabel("녹음 시작")
            Text("눌러서 녹음하기").font(.system(size: 17 * k)).padding(.top, 38 * k)
            if rec.left > 0 { Text("아이폰으로 보내는 중 \(rec.left)개").font(.system(size: 12 * k)).foregroundStyle(.secondary).padding(.top, 4 * k) }
            Spacer(minLength: 0)
        }
    }

    private func live(_ k: CGFloat) -> some View {
        VStack(spacing: 0) {
            Spacer().frame(height: 56 * k)
            // 손목을 내려 화면이 어두워지면 워치가 알아서 드문드문 고친다
            TimelineView(.periodic(from: .now, by: 0.5)) { _ in
                let t = Int(rec.seconds)
                Text(String(format: "%02d:%02d:%02d", t / 3600, t / 60 % 60, t % 60)).font(.system(size: 35 * k, design: .monospaced)).minimumScaleFactor(0.6).lineLimit(1)
                    .accessibilityLabel("녹음 시간 \(t / 60)분 \(t % 60)초")
            }
            .frame(height: 44 * k)
            Spacer().frame(height: 49 * k)
            HStack(spacing: 22 * k) {
                Button { rec.state == .on ? rec.pause() : rec.resume() } label: {
                    ZStack {
                        Circle().fill(Color(white: 0.16))
                        if rec.state == .on { Image(systemName: "pause.fill").font(.system(size: 26 * k)) } else { Circle().fill(Home.red).frame(width: 25 * k, height: 25 * k) }
                    }
                    .frame(width: 62 * k, height: 62 * k)
                }
                .accessibilityLabel(rec.state == .on ? "일시정지" : "이어서 녹음")
                Button { rec.stop() } label: {
                    ZStack { Circle().fill(.white); RoundedRectangle(cornerRadius: 5 * k).fill(.black).frame(width: 22 * k, height: 22 * k) }.frame(width: 62 * k, height: 62 * k)
                }
                .accessibilityLabel("녹음 끝내기")
            }
            .buttonStyle(Press())
            Spacer(minLength: 0)
        }
    }
}

private struct Press: ButtonStyle {
    func makeBody(configuration c: Configuration) -> some View { c.label.opacity(c.isPressed ? 0.6 : 1).scaleEffect(c.isPressed ? 0.96 : 1).animation(.easeOut(duration: 0.12), value: c.isPressed) }
}
