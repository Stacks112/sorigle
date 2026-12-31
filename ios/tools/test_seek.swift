// 질문에 맞는 대목 찾기와, 답에 시각을 붙이고 없는 수를 거르는 셈의 시험. 글은 모두 지어낸 것이다.
// swiftc -parse-as-library -enable-bare-slash-regex ios/Sorigul/Engine/{Digest,Flow,Drill,Seek}.swift ios/tools/test_seek.swift -o /tmp/seek && /tmp/seek
import Foundation

struct Trouble: Error { let text: String; init(_ t: String) { text = t } }
struct Form { let id: String, what: String, how: String, heads: [String] }
enum AI { static let system = ""; struct Turn { var q: String, a: String } }
enum Lang { static func name(_ c: String) -> String { c } }
enum Prompts {
    static let notFound = "녹음에서 이 내용은 찾지 못했어요."
    static func trans(_ rows: [String], from: String, to: String) -> String { rows.joined(separator: "\n") }
    static func readRows(_ s: String, _ n: Int) -> [Int: String] { [:] }
}
struct QuizItem: Equatable {
    var q: String, choices: [String] = [], answer = 0, word = "", accept: [String] = [], why = ""
    var short: Bool { choices.isEmpty }
    init(q: String, choices: [String], answer: Int, why: String) { self.q = q; self.choices = choices; self.answer = answer; self.why = why }
    init(q: String, word: String, accept: [String], why: String) { self.q = q; self.word = word; self.accept = accept; self.why = why }
}
struct Slide { var title: String, bullets: [String], notes = "", look = "" }
struct RecordText { var id = ""; var title: String; var date = ""; var text: String; var summary = ""; var made = 0.0 }

@main struct Test {
    static func main() {
        var bad = 0
        func eq<T: Equatable>(_ a: T, _ b: T, _ n: String) { if a != b { bad += 1; print("✗", n, a, "≠", b) } }
        // 긴 회의: 60문단 가운데 답은 한 문단에만 있다
        let fill = ["오늘 날씨가 참 좋네요 다들 잘 지내셨나요", "그 부분은 저도 그렇게 봤어요 괜찮은 것 같아요", "네 알겠습니다 그러면 다음으로 넘어가 볼까요", "화면을 조금만 더 크게 띄워 주시면 좋겠어요"]
        var rows = (0..<60).map { "[\(String(format: "%02d", $0)):00] 참석자 \($0 % 3 + 1): " + String(repeating: fill[$0 % 4] + ". ", count: 5) }
        rows[41] = "[41:00] 참석자 2: 천막은 한 동아리에 네 개까지 빌릴 수 있다고 학생회에서 정해 줬어요."
        rows[52] = "[52:00] 참석자 1: 포스터는 3월 24일까지 다 붙이는 걸로 할게요."
        rows[33] = "[33:00] 참석자 3: 음식 값은 아직 못 정했어요 다시 얘기해요."
        let rec = RecordText(title: "봄 축제 준비", text: rows.joined(separator: "\n\n"))
        func top(_ q: String, _ r: RecordText? = nil, _ before: String = "") -> String { Seek.parts(q, [r ?? rec], room: 2400, before: before).map(\.1).joined() }
        for (q, want) in [("천막은 몇 개까지 빌릴 수 있어?", "네 개까지"), ("언제까지 끝내기로 했어?", "24일까지"), ("아직 정하지 못한 것은 뭐야?", "못 정했어요"), ("포스터는 어떻게 하기로 했어?", "24일까지")] {
            let got = top(q); eq(got.contains(want), true, "찾기 \(q)"); eq(got.count <= 1400, true, "읽을 양 \(got.count)")
        }
        eq(top("그건 언제까지야?", nil, "포스터는 누가 붙여?").contains("24일까지"), true, "앞말을 이어 묻기")
        eq(top("우주선 발사").isEmpty, false, "없는 말이면 고루")
        // 요약이 있으면 소제목마다 한 덩이
        var done = rec; done.summary = "# 봄 축제\n## 핵심 요약\n- 부스와 음식을 정함\n\n## 천막\n- 네 개까지 빌림 [41:00]\n\n## 할 일\n1. 포스터 붙이기 (기한: 3월 24일)"
        eq(top("세 줄로 요약해 줘", done).contains("부스와 음식을 정함") && top("세 줄로 요약해 줘", done).contains("(요약) 천막"), true, "전체를 물으면 요약"); eq(top("할 일이 뭐야?", done).contains("포스터 붙이기"), true, "할 일을 물으면 할 일")
        eq(Seek.isWhole("세 줄로 정리해 줘"), true, "전체 물음"); eq(Seek.isWhole("천막은 몇 개야?"), false, "한 대목 물음")
        // 여러 기록: 짧으면 전부, 길면 맞는 기록에서
        let other = RecordText(title: "독서 모임", text: rows.prefix(30).joined(separator: "\n\n"))
        eq(Seek.parts("천막은 몇 개까지 빌려?", [other, rec], room: 2400).map(\.0.title), ["봄 축제 준비"], "맞는 기록"); eq(Seek.parts("뭐든", [.init(title: "가", text: "[00:01] 짧은 글"), .init(title: "나", text: "")], room: 2400).count, 1, "짧으면 전부")
        // 언제의 기록인지 말했으면 그때의 기록만. 2027년 1월 1일은 금요일이고 한 주는 월요일부터다
        let f = DateFormatter(); f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd HH:mm"
        let now = f.date(from: "2027-01-01 09:00")!, days = ["2026-12-31", "2026-12-28", "2026-12-23", "2026-12-23", "2026-11-03", "2027-01-01"], many = days.enumerated().map { RecordText(title: "\($0.offset)", date: $0.element, text: "글", made: Double($0.offset)) }
        func which(_ q: String) -> String { Seek.dated(q, many, now).map(\.title).joined() }
        for (q, want) in [("어제 회의에서 뭐 정했어?", "0"), ("이번 주에 무슨 이야기를 했어?", "015"), ("지난주 회의 요약해 줘", "23"), ("지난달 녹음에서 할 일만", "0123"), ("지난 달 회의", "0123"), ("11월 3일 회의 내용", "4"), ("12월 23일에 한 회의", "23"), ("오늘 녹음 정리해 줘", "5"), ("가장 최근 기록 요약", "5"), ("마지막 회의에서 누가 말했어?", "5"),
                          ("그저께 회의", "012345"), ("24일까지 해야 하는 일이 뭐야?", "012345"), ("오늘까지 끝내야 하는 게 뭐야?", "012345"), ("천막은 몇 개야?", "012345"), ("12월 23일까지 할 일", "012345")] { eq(which(q), want, "언제의 기록: \(q)") }
        // 시각 붙이기
        let p = [(rec, "")]
        eq(Digest.marked("천막은 한 동아리에 네 개까지 빌릴 수 있어요. 포스터는 3월 24일까지 다 붙여요. [12:40]", p), "천막은 한 동아리에 네 개까지 빌릴 수 있어요. [41:00] 포스터는 3월 24일까지 다 붙여요. [52:00]", "문장마다 시각"); eq(Digest.marked("우주선이 화성에 닿았습니다.", p), "우주선이 화성에 닿았습니다.", "없는 말에는 붙이지 않음")
        eq(Digest.marked("[참석자 1]: 포스터는 3월 24일까지 다 붙여요", p), "포스터는 3월 24일까지 다 붙여요 [52:00]", "말한 사람 꼬리표 떼기")
        eq(Digest.marked("포스터는 3월 24일까지 다 붙여요", [(other, ""), (rec, "")]), "포스터는 3월 24일까지 다 붙여요 [기록 2 52:00]", "여러 기록의 시각")
        // 없는 수
        eq(Digest.honest("천막은 4개까지 빌려요\n의자는 14개를 빌려요\n24일까지 붙여요", rec.text), "천막은 4개까지 빌려요\n24일까지 붙여요", "지어낸 수"); eq(Digest.honest("의자는 14개예요", rec.text), "의자는 14개예요", "모두 빠지면 그대로")
        // 이어서 물어볼 질문
        eq(Digest.follow(["천막은 몇 개까지 빌리나요?", "포스터를 붙임", "음식은 무엇을 파나요?", "음식은 무엇을 팔까요?"], "천막은 몇 개까지 빌려?", "네 개까지 빌려요", [(done, "")]), ["음식은 무엇을 파나요?"], "질문 고르기")
        done.summary += "\n## 음식 판매\n- 떡볶이를 팖"; eq(Digest.follow([], "천막은?", "네 개", [(done, "")]).last, "‘음식 판매’에서는 무슨 이야기를 했나요?", "모자라면 다른 주제로")
        eq(Digest.follow([], "소풍은 언제 가?", "소풍은 4월 12일에 가요", [(done, "천막은 네 개까지 빌림"), (RecordText(title: "소풍", text: "글", summary: "# 소풍\n## 버스\n- 두 대를 빌림"), "소풍은 4월 12일에 가기로 해요")]), ["‘버스’에서는 무슨 이야기를 했나요?"], "답이 나온 기록의 주제로")
        print(bad == 0 ? "모두 통과" : "\(bad)개 틀림"); exit(bad == 0 ? 0 : 1)
    }
}
