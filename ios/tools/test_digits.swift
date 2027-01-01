import Foundation
// 소리대로 적힌 수를 숫자로 바꾸는 셈의 시험. 글은 모두 지어낸 것이다.
// 맥에서: swiftc -parse-as-library ios/Sorigul/Engine/Digits.swift ios/tools/test_digits.swift -o /tmp/test_digits && /tmp/test_digits
struct Word { var text: String, start = 0.0, end = 0.0 }

@main enum Test {
    static func main() {
        var bad = 0
        for (a, b) in [
            ("십사일부터 이십사일까지 합니다.", "14일부터 24일까지 합니다."), ("십일월 삼십일에 만나요", "11월 30일에 만나요"), ("십일일이에요", "11일이에요"), ("백오십 명이 왔고", "150 명이 왔고"),
            ("이십 퍼센트 줄고", "20 퍼센트 줄고"), ("십오분쯤 걸려요", "15분쯤 걸려요"), ("이십일 세기의 이십일 층", "21 세기의 21 층"), ("백퍼센트 확실해요", "100퍼센트 확실해요"), ("삼십이 개, 이백오 번", "32 개, 이백오 번"),
            // 그대로 두는 것
            ("만일 십분 활용하면", "만일 십분 활용하면"), ("십이지장과 십일조", "십이지장과 십일조"), ("백일 잔치와 사십구재", "백일 잔치와 사십구재"), ("세 줄, 네 개", "세 줄, 네 개"), ("오십견이 와서", "오십견이 와서"), ("이백 살", "200 살"),
            ("수십 명과 몇십 개", "수십 명과 몇십 개"), ("사십일은 없는 날", "사십일은 없는 날"), ("십이월생 백화점", "십이월생 백화점"),
        ] {
            let got = Digits.write(a.split(separator: " ").map { Word(text: " " + $0) }).map(\.text).joined().trimmingCharacters(in: .whitespaces)
            if got != b { bad += 1; print("✗ \(a) → \(got) (바라는 것: \(b))") }
        }
        print(bad == 0 ? "모두 통과" : "\(bad)개 틀림")
    }
}
