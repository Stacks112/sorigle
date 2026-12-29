import SwiftUI

/// 앱의 색과 글자 크기. 어두운 값과 밝은 값을 한곳에 둔다.
enum Look {
    static let page = pair(0x1C1D1F, 0xFFFFFF)       // 홈, 기록, 판의 바탕
    static let ground = pair(0x131416, 0xF3F4F8)     // 묶음 목록의 바탕
    static let card = pair(0x1C1D1F, 0xFFFFFF)       // 묶음 목록의 카드
    static let well = pair(0x131416, 0xF3F4F8)       // page 위에 놓이는 칸
    static let note = pair(0x2C2D31, 0xE9EAEF)       // 안내 상자, 보조 단추, 눌린 줄
    static let line = pair(0x37383C, 0xEBECF0)
    static let edge = pair(0x37383C, 0xEBECF0)       // 알약과 카드의 테두리
    static let ink = pair(0xDEDFE3, 0x17181A)
    static let sub = pair(0x9A9CA3, 0x72747B)
    static let faint = pair(0x65676D, 0xA9ABB2)
    static let off = pair(0x3A3B3F, 0xE4E5EA)        // 꺼진 단추
    static let main = pair(0xFFFFFF, 0x1C1D1F)       // 주 단추 (글자는 mainInk)
    static let mainInk = pair(0x17181A, 0xFFFFFF)
    static let blue = Color(hex: 0x1F6BFF)
    static let blueText = pair(0x4C8BFF, 0x1F6BFF)
    static let red = Color(hex: 0xF55E53)          // 글자
    static let danger = Color(hex: 0xEF4B3F)       // 단추 바탕
    static let green = Color(hex: 0x1FAF6B)
    static let grip = pair(0x3B3C3F, 0xD8D9DE)
    static let write = pair(0x112955, 0xE3EDFF)      // 고치고 있는 문단
    static let mark = pair(0x1E2F55, 0xE3EDFF)       // 고른 문단
    static let playing = pair(0x112A53, 0xE3EDFF)    // 지금 나오는 대목
    static let kept = pair(0x003D38, 0xD6F4F1)       // 북마크한 문단
    static let keep = Color(hex: 0x00C2B4)           // 북마크 표시

    /// 묻기 단추와 묻는 칸의 무지개 테두리
    static let rainbow = LinearGradient(colors: [Color(hex: 0x8FCBE6), Color(hex: 0x3E6FD0), Color(hex: 0x8F6FC4), Color(hex: 0xD98C95)], startPoint: .leading, endPoint: .trailing)

    static func pair(_ dark: UInt32, _ light: UInt32) -> Color {
        Color(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(hex: dark) : UIColor(hex: light) })
    }
}

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1)
    }
}

extension Color {
    init(hex: UInt32) { self.init(uiColor: UIColor(hex: hex)) }
}

/// 움직임. 견줄 화면을 초당 30장으로 재서 맞춘 값이다.
enum Move {
    static let sheet = Animation.easeInOut(duration: 0.3)
    static let dialog = Animation.smooth(duration: 0.31)
    static let banner = Animation.easeInOut(duration: 0.33)
}

extension View {
    func face(_ size: CGFloat, _ weight: Font.Weight = .regular, _ color: Color = Look.ink) -> some View {
        font(.system(size: size, weight: weight)).foregroundStyle(color)
    }

    func hairline(_ shape: some InsettableShape, _ color: Color = Look.edge, _ width: CGFloat = 1) -> some View {
        overlay(shape.strokeBorder(color, lineWidth: width))
    }
}

func dayText(_ at: Double) -> String {
    let f = DateFormatter(); f.locale = Locale(identifier: "ko_KR"); f.dateFormat = "yyyy년 M월 d일 a h:mm"
    return f.string(from: Date(timeIntervalSince1970: at))
}

func clock(_ seconds: Double) -> String {
    let s = Int(max(0, seconds))
    return s >= 3600 ? String(format: "%02d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%02d:%02d", s / 60, s % 60)
}
