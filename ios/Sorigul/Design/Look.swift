import SwiftUI

/// 앱의 색과 글자 크기. 어두운 값과 밝은 값을 한곳에 둔다.
enum Look {
    static let page = pair(0x1C1D1F, 0xFFFFFF)       // 홈, 기록, 판의 바탕
    static let ground = pair(0x121315, 0xF3F4F7)     // 묶음 목록의 바탕
    static let card = pair(0x1C1D1F, 0xFFFFFF)       // 묶음 목록의 카드
    static let well = pair(0x121315, 0xF3F4F7)       // page 위에 놓이는 칸
    static let note = pair(0x2C2D31, 0xE9EAEF)       // 안내 상자, 보조 단추, 눌린 줄
    static let wipe = pair(0x494A4C, 0xC4C7CC)       // 입력 칸의 지우기 그림
    static let line = pair(0x3A3B3E, 0xEAEBEF)
    static let edge = pair(0x3A3B3E, 0xEAEBEF)       // 알약과 카드의 테두리
    static let haze = pair(0x3A3B3E, 0xD6D8DD)       // 카드의 갈래 앞 옅은 그림
    static let rim = pair(0x2C2D31, 0xF3F4F7)        // 홈 목록의 옅은 테두리
    static let ink = pair(0xD6D8DC, 0x1D1F23)
    static let pick = pair(0xE7E9EE, 0x141519)       // 고른 탭
    static let head = pair(0xFFFFFF, 0x000000)       // 요약의 큰 제목
    static let tick = pair(0xEFF0F2, 0x1D1F23)       // 고른 탭의 밑줄
    static let sub = pair(0x96989D, 0x575B63)
    static let dim = pair(0x82848A, 0x73777F)        // 홈 목록의 날짜
    static let faint = pair(0x64666B, 0x999DA3)
    static let pale = pair(0x3F4044, 0xC9CCD1)       // 빈 목록 한가운데의 그림
    static let off = pair(0x3A3B3F, 0xE4E5EA)        // 꺼진 단추
    static let main = pair(0xFFFFFF, 0x1C1D1F)       // 주 단추 (글자는 mainInk)
    static let mainInk = pair(0x17181A, 0xFFFFFF)
    static let blue = Color(hex: 0x216CF8)
    static let blueText = pair(0x4F90FC, 0x216CF8)
    static let red = Color(hex: 0xF16056)          // 글자
    static let danger = Color(hex: 0xEF4B3F)       // 단추 바탕
    static let green = Color(hex: 0x26C66B)
    static let dot = Color(hex: 0xEE4074)          // 새 소식 점
    static let grip = pair(0x3B3C3F, 0xD8D9DE)
    static let write = pair(0x112955, 0xE3EDFF)      // 고치고 있는 문단
    static let mark = pair(0x1E2F55, 0xE3EDFF)       // 고른 문단
    static let playing = pair(0x112A53, 0xE3EDFF)    // 지금 나오는 대목
    static let kept = pair(0x003D38, 0xD6F4F1)       // 북마크한 문단
    static let keep = Color(hex: 0x00C2B4)           // 북마크 표시
    static let star = Color(hex: 0xF5A300)           // 중요한 요점의 별

    /// 묻기 단추와 묻는 칸의 무지개 테두리
    static let rainbow = LinearGradient(stops: [.init(color: Color(hex: 0xA1DBFB), location: 0.2), .init(color: Color(hex: 0x99D5FB), location: 0.26), .init(color: Color(hex: 0x6CB8F9), location: 0.32), .init(color: Color(hex: 0x529EF8), location: 0.385), .init(color: Color(hex: 0x377BF6), location: 0.48), .init(color: Color(hex: 0x4476F2), location: 0.51), .init(color: Color(hex: 0x786EEB), location: 0.57), .init(color: Color(hex: 0xBC67E5), location: 0.64), .init(color: Color(hex: 0xD982BE), location: 0.695), .init(color: Color(hex: 0xF09C9C), location: 0.755)], startPoint: .leading, endPoint: .trailing)

    /// 앱의 글꼴. 프리텐다드(OFL)를 앱에 담아 쓴다.
    static func font(_ size: CGFloat, _ weight: Font.Weight = .regular) -> Font { .custom(fontName(weight), fixedSize: size) }
    static func fontName(_ weight: Font.Weight) -> String {
        switch weight { case .medium: "Pretendard-Medium"; case .semibold: "Pretendard-SemiBold"; case .bold, .heavy, .black: "Pretendard-Bold"; default: "Pretendard-Regular" }
    }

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
        font(Look.font(size, weight)).foregroundStyle(color)
    }

    /// 글자 크기 `size` 인 글의 한 줄 높이를 `high` 로 맞춘다 (첫 줄과 끝 줄도)
    func rows(_ size: CGFloat, _ high: CGFloat) -> some View {
        let more = max(0, high - size * 1.1934)     // 프리텐다드의 제 줄 높이는 크기의 1.1934배
        return lineSpacing(more).padding(.vertical, more / 2)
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
    let s = Int(min(max(0, seconds), 1e9))
    return s >= 3600 ? String(format: "%02d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String(format: "%02d:%02d", s / 60, s % 60)
}

/// 아이폰은 한글을 낱말째 다음 줄로 넘겨 오른쪽 끝이 들쭉날쭉하다. 길게 이어지는 말은 글자째 넘겨 끝까지 채운다.
/// 줄을 넘겨도 되는 자리에 폭 없는 빈칸을 끼우므로 화면에 그릴 때만 쓴다(복사하거나 저장하는 글에는 쓰지 않는다).
extension AttributedString {
    var filled: AttributedString {
        var out = AttributedString(), last: Character?
        for r in runs {
            var t = ""
            for c in self[r.range].characters { if let l = last, Look.splits(l, c) { t.append("\u{200B}") }; t.append(c); last = c }
            out += AttributedString(t, attributes: r.attributes)
        }
        return out
    }
}
extension Look {
    /// 두 글자 사이에서 줄을 넘겨도 되는가. 하나는 한글이고, 부호가 줄 앞에 오지 않아야 한다
    static func splits(_ a: Character, _ b: Character) -> Bool {
        func hangul(_ c: Character) -> Bool { c.unicodeScalars.first.map { (0xAC00...0xD7A3).contains($0.value) } ?? false }
        return hangul(a) && (hangul(b) || b.isLetter || b.isNumber || b == "(") || hangul(b) && (a.isLetter || a.isNumber || a == ")")
    }
}
extension Text {
    /// 글자째 넘기는 글. 읽어 주기에는 원래 글을 준다
    static func filled(_ s: String) -> some View { Text(AttributedString(s).filled).accessibilityLabel(s) }
}
