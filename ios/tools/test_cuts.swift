import Foundation
// 문단을 나누는 자리의 시험. 글은 모두 지어낸 것이다.
// 맥에서: swiftc -parse-as-library ios/Sorigul/Engine/Cuts.swift ios/tools/test_cuts.swift -o /tmp/test_cuts && /tmp/test_cuts
struct Segment { var start: Double, end: Double, text: String, spk: Int?, p = false }

@main enum Test {
    static func main() {
        var bad = 0
        /// 조각은 (시작, 끝, 글, 사람). 문단이 시작하는 조각의 번호가 바라는 것과 같은지 본다
        func check(_ name: String, _ list: [(Double, Double, String, Int)], _ want: [Int]) {
            let got = Cuts.cut(list.map { Segment(start: $0.0, end: $0.1, text: $0.2, spk: $0.3) }).enumerated().filter(\.element.p).map(\.offset)
            if got != want { bad += 1; print("틀림", name, got, "바란 것", want) }
        }
        check("빈 글", [], [])
        check("사람이 바뀌면 나눈다", [(0, 4, "책장을 옮길까요?", 1), (4, 6, "좋아요.", 2), (6, 9, "그럼 월요일에", 2), (9, 11, "합시다.", 2), (11, 13, "네.", 1)], [0, 1, 4])
        check("1분 안쪽은 오래 쉬어도 한 문단", [(0, 10, "첫째 일입니다.", 1), (25, 40, "둘째 일입니다.", 1), (45, 59, "셋째 일입니다.", 1)], [0])
        check("다음 문장까지 넣어 1분을 넘으면 그 문장 앞에서", [(0, 30, "첫째 일입니다.", 1), (30, 50, "둘째 일입니다.", 1), (50, 58, "셋째 일은", 1), (58, 66, "창문입니다.", 1), (66, 70, "끝입니다.", 1)], [0, 2])
        check("나눈 자리부터 다시 1분을 센다", (0..<8).map { (Double($0) * 25, Double($0) * 25 + 25, "문장입니다.", 1) }, [0, 2, 4, 6])
        check("부호 없이 1분을 넘는 말은 조각에서라도", (0..<6).map { (Double($0) * 20, Double($0) * 20 + 20, "이어지는 말", 1) }, [0, 3])
        check("사람이 바뀌면 1분도 다시 센다", [(0, 50, "긴 말입니다.", 1), (50, 55, "네.", 2), (55, 100, "또 긴 말입니다.", 1), (100, 112, "덧붙입니다.", 1)], [0, 1, 2])
        print(bad == 0 ? "모두 통과" : "\(bad)개 틀림"); exit(bad == 0 ? 0 : 1)
    }
}
