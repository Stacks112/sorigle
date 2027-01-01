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
        rows[22] = "[22:00] 참석자 1: 종은 삼 초 정도 울리고 멈추는 걸로 하죠."; rows[27] = "[27:00] 참석자 2: 북 치는 분은 두 분 모시고요."
        let rec = RecordText(title: "봄 축제 준비", text: rows.joined(separator: "\n\n"))
        func top(_ q: String, _ r: RecordText? = nil, _ before: String = "") -> String { Seek.parts(q, [r ?? rec], room: 2400, before: before).map(\.1).joined() }
        for (q, want) in [("천막은 몇 개까지 빌릴 수 있어?", "네 개까지"), ("언제까지 끝내기로 했어?", "24일까지"), ("아직 정하지 못한 것은 뭐야?", "못 정했어요"), ("포스터는 어떻게 하기로 했어?", "24일까지"), ("종은 몇 초 울려?", "삼 초"), ("북은 누가 쳐?", "북 치는")] {
            let got = top(q); eq(got.contains(want), true, "찾기 \(q)"); eq(got.count <= 1400, true, "읽을 양 \(got.count)")
        }
        eq(top("그건 언제까지야?", nil, "포스터는 누가 붙여?").contains("24일까지"), true, "앞말을 이어 묻기")
        eq(top("우주선 발사").isEmpty, false, "없는 말이면 고루")
        // 요약이 있으면 소제목마다 한 덩이
        var done = rec; done.summary = "# 봄 축제\n## 핵심 요약\n- 부스와 음식을 정함\n\n## 천막\n- 네 개까지 빌림 [41:00]\n\n## 할 일\n1. 포스터 붙이기 (기한: 3월 24일)"
        eq(top("세 줄로 요약해 줘", done).contains("부스와 음식을 정함") && top("세 줄로 요약해 줘", done).contains("(요약) 천막"), true, "전체를 물으면 요약"); eq(top("할 일이 뭐야?", done).contains("포스터 붙이기"), true, "할 일을 물으면 할 일")
        eq(Seek.isWhole("세 줄로 정리해 줘"), true, "전체 물음"); eq(Seek.isWhole("천막은 몇 개야?"), false, "한 대목 물음")
        for t in ["지난주 회의에서 정한 것은 뭐야?", "오늘 뭘 결정했어?", "12월 3일 회의에서 결정된 사항은?"] { eq(Seek.isWhole(t), true, t) }
        for t in ["천막에 대해 정한 것은 뭐야?", "포스터는 언제 붙이기로 정했어?"] { eq(Seek.isWhole(t), false, t) }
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
        // 답을 못 찾았을 때 보여 줄 자리
        eq(Seek.near("천막은 무슨 색이야?", [rec]), ["[41:00]"], "비슷한 자리"); eq(Seek.near("천막은 무슨 색이야?", [other, rec]), ["[기록 2 41:00]"], "여러 기록의 비슷한 자리"); eq(Seek.near("우주선은 언제 떠?", [rec]), [], "나온 적 없는 말"); eq(Seek.near("북은 무슨 색이야?", [rec]), ["[27:00]"], "한 글자 낱말의 자리")
        eq(Seek.near("날개는 언제 떠?", [rec]), [], "토씨만 같은 말"); eq(Seek.fits("천막은 네 개까지예요", "행사는 몇 분까지야?"), false, "물은 단위와 다른 답"); eq(Seek.fits("세 가지예요", "부스는 몇 개야?") && Seek.fits("두 사람이에요", "북은 몇 명이 쳐?") && Seek.fits("그날 정해요", "언제 정해?"), true, "같은 뜻의 단위")
        eq(Seek.stems("음성 메시지 다운로드에는 몇 초가 걸려?"), ["음성", "메시", "다운", "걸려"], "물음의 낱말")
        for t in ["녹음에서 이 내용은 찾지 못했어요.", "녹음에서 이 내용은 찾지 못했습니다.", "서버 비용은 기록에 없습니다.", "녹음에서는 어떻게 하기로 했는지 명확하게 나와 있지 않습니다.", "기록에 언급된 시간에 대한 정보는 없습니다."] { eq(Digest.blank(t), true, "없다는 답: \(t)") }
        for t in ["천막은 네 개까지예요.", "의자는 빌리지 않습니다.", "비 오면 하는 행사는 없어요.", "음식 값은 아직 정하지 못했어요.", "잃어버린 우산은 아직 찾지 못했어요."] { eq(Digest.blank(t), false, "없다는 답이 아님: \(t)") }
        eq(Seek.fits("한 동아리에 네 개까지예요", "모임은 언제야?"), false, "때를 물었는데 개수"); eq(Seek.fits("종이 울리면 시작해요", "행사는 언제 시작해?"), true, "때를 말한 답")
        eq(Seek.strange("입장료는 얼마야?", rec.text), "입장료", "글에 없는 낱말"); eq(Seek.strange("천막은 몇 개까지 빌릴 수 있어?", rec.text), nil, "글에 있는 낱말"); eq(Seek.strange("언제 끝나?", rec.text), nil, "이름말이 없는 물음")
        eq(Digest.tidy("[기록: 봄 축제, 2026-12-30] 강당 뒷문은 강당 뒷문은 닫아 둬요"), "강당 뒷문은 닫아 둬요", "머리와 되풀이 떼기"); eq(Digest.tidy("하나씩 하나씩 옮겨요. 3월 3일이에요"), "하나씩 하나씩 옮겨요. 3월 3일이에요", "짧은 되풀이는 둔다")
        eq(Digest.tidy("[참석자 1]: 천막을 빌려요\n참석자 2: 의자도요"), "천막을 빌려요\n의자도요", "말한 사람 떼기"); let long = "[05:00] 참석자 1: 무대는 운동장 남쪽에 세우고 전기는 체육관에서 끌어오는 걸로 하고요. 비가 오면 강당으로 옮기는데 그때는 의자를 먼저 나르고 조명은 나중에 달기로 해요."
        eq(Digest.copied(Digest.tidy(long), long), true, "베낀 답"); eq(Digest.copied("천막은 네 개까지 빌려요", rec.text), false, "제 말로 쓴 답")
        eq(Seek.fits("14일부터 시작해요", "대관 비용은 얼마야?"), false, "값을 물었는데 날짜"); eq(Seek.fits("한 사람에 3만 원이에요", "회비는 얼마야?") && Seek.fits("두 시간쯤 걸려요", "얼마나 걸려?"), true, "값을 말한 답")
        eq(Seek.near("의자는 어떻게 해?", [rec]), [], "말끝만 같은 물음")
        eq(Seek.core("[52:00] 참석자 1: 아 네 그건요. 화면 좀 볼게요. 포스터는 문 옆에 붙이죠. 24일까지 다 붙여요. 다음으로 넘어가죠.", "포스터는 어디에 붙여?"), "포스터는 문 옆에 붙이죠. 24일까지 다 붙여요.", "베낀 말에서 두 문장")
        // 근거가 답이 될 만한가
        let said = "천막은 한 동아리에 네 개까지 빌릴 수 있다고 학생회에서 정해 줬어요"
        eq(Seek.proves(said, "천막은 몇 개까지 빌릴 수 있어?", rec.text), true, "근거가 됨"); eq(Seek.proves(said, "천막은 몇 초 만에 펴져?", rec.text), false, "물은 단위가 없음"); eq(Seek.proves(said, "의자는 몇 개야?", rec.text), false, "다른 것을 물음")
        eq(Seek.proves("천막은 모두 열두 개를 빌리기로 회장님이 말씀하셨어요", "천막은 몇 개까지 빌릴 수 있어?", rec.text), false, "글에 없는 근거"); eq(Seek.proves("포스터는 3월 24일까지 다 붙이는 걸로 할게요", "포스터는 언제까지 붙여?", rec.text), true, "날짜 근거"); eq(Seek.proves(said, "천막은 왜 빌려?", rec.text), false, "수나 날짜를 묻지 않음")
        // 없는 수
        eq(Digest.honest("천막은 4개까지 빌려요\n의자는 14개를 빌려요\n24일까지 붙여요", rec.text), "천막은 4개까지 빌려요\n24일까지 붙여요", "지어낸 수"); eq(Digest.honest("의자는 14개예요", rec.text), "", "모두 빠지면 빈 글"); eq(Digest.honest("한 번 더 모이기로 했어요", "다시 모이죠"), "한 번 더 모이기로 했어요", "한 번은 수로 따지지 않는다"); eq(Digest.honest("의자는 다섯 개예요", "의자를 놓자"), "", "글자로 적은 지어낸 수"); eq(Digest.honest("3초 뒤에 사라져요", "삼 초 정도 나오고"), "3초 뒤에 사라져요", "삼 초와 3초"); eq(Digest.honest("1. 천막을 빌려요\n2. 의자를 놓아요", "글"), "1. 천막을 빌려요\n2. 의자를 놓아요", "줄 번호는 수가 아니다"); eq(Digest.honest("모두 1,200명이에요", "1200명 정도"), "모두 1,200명이에요", "천 단위 쉼표")
        // 누가 한 말인지: "제가"를 그 말을 한 사람의 이름으로
        let trip = RecordText(title: "소풍", text: "[00:01] 참석자 1: 소풍은 4월 12일에 가기로 해요.\n\n[00:40] 참석자 2: 버스는 제가 이번 주까지 알아볼게요.\n\n[00:52] 하늘: 도시락은 제가 맡을게요.\n\n[01:03] 서준: 저는 돗자리를 챙길게요.", summary: "")
        eq(Digest.marked("버스는 제가 이번 주까지 알아봐요.", [(trip, "")]), "버스는 참석자 2가 이번 주까지 알아봐요. [00:40]", "말한 사람 이름"); eq(Digest.marked("도시락은 제가 맡아요.", [(trip, "")]), "도시락은 하늘이 맡아요. [00:52]", "받침 있는 이름")
        eq(Digest.marked("저는 돗자리를 챙겨요.", [(trip, "")]), "서준은 돗자리를 챙겨요. [01:03]", "저는"); eq(Digest.marked("소풍은 4월 12일에 가요.", [(trip, "")]), "소풍은 4월 12일에 가요. [00:01]", "이름이 필요 없는 답")
        // 같은 말을 되풀이한 문장
        eq(Digest.lean("버스는 제가 알아봐요. 저는 버스를 알아봐요. 이번 주까지 알아봐요."), "버스는 제가 알아봐요. 이번 주까지 알아봐요.", "되풀이한 문장"); eq(Digest.lean("천막은 네 개예요.\n천막은 네 개예요.\n의자는 열 개예요."), "천막은 네 개예요.\n의자는 열 개예요.", "되풀이한 줄")
        eq(Digest.lean("돌아가기는 하지 않아요. 다만 새로 나오면 바뀌어요."), "돌아가기는 하지 않아요. 다만 새로 나오면 바뀌어요.", "다른 말은 그대로")
        // 이어서 물어볼 질문
        eq(Digest.follow(["천막은 몇 개까지 빌리나요?", "포스터를 붙임", "음식은 무엇을 파나요?", "음식은 무엇을 팔까요?"], "천막은 몇 개까지 빌려?", "네 개까지 빌려요", [(done, "")]), ["음식은 무엇을 파나요?"], "질문 고르기")
        done.summary += "\n## 음식 판매\n- 떡볶이를 팖"; eq(Digest.follow([], "천막은?", "네 개", [(done, "")]).last, "‘음식 판매’에서는 무슨 이야기를 했나요?", "모자라면 다른 주제로")
        eq(Digest.follow([], "소풍은 언제 가?", "소풍은 4월 12일에 가요", [(done, "천막은 네 개까지 빌림"), (RecordText(title: "소풍", text: "글", summary: "# 소풍\n## 버스\n- 두 대를 빌림"), "소풍은 4월 12일에 가기로 해요")]), ["‘버스’에서는 무슨 이야기를 했나요?"], "답이 나온 기록의 주제로")
        print(bad == 0 ? "모두 통과" : "\(bad)개 틀림"); exit(bad == 0 ? 0 : 1)
    }
}
