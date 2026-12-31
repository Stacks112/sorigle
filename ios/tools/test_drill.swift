// 이 기기의 AI로 만드는 퀴즈와 슬라이드에서 셈으로 하는 부분의 시험.
// swiftc -parse-as-library -enable-bare-slash-regex ios/Sorigul/Engine/{Digest,Flow,Drill}.swift ios/tools/test_drill.swift -o /tmp/drill && /tmp/drill
import Foundation

struct Trouble: Error { let text: String; init(_ t: String) { text = t } }
struct Form { let id: String, what: String, how: String, heads: [String] }
enum AI { static let system = "" }
enum Prompts {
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

@main struct Test {
    static func main() {
        var bad = 0
        func eq<T: Equatable>(_ a: T, _ b: T, _ n: String) { if a != b { bad += 1; print("✗", n, a, "≠", b) } }
        // 쓸 만한 문제인가
        let fact = "화분은 정문 옆에 다섯 개를 두기로 함", wrong = ["뒷문 앞", "주차장 안", "옥상 위"]
        let ok = Digest.sound("화분은 어디에 두기로 했나요", " \"정문 옆\" ", wrong, fact)
        eq(ok?.choices, ["정문 옆"] + wrong, "객관식"); eq(ok?.q, "화분은 어디에 두기로 했나요?", "물음표"); eq(ok?.why, fact, "해설은 사실 그대로")
        for (q, a, w, n) in [("화분은 정문 옆에 두나요?", "정문 옆", wrong, "물음에 답이 있음"), ("화분은 어디에 두기로 했나요?", "정문 옆", ["뒷문 앞", "뒷문  앞", "옥상 위"], "겹친 보기"), ("화분은 어디에 두기로 했나요?", "창고 구석", wrong, "사실에 없는 답"),
                             ("화분은 어디에 두기로 했나요?", "정문 옆", ["다섯 개", "주차장 안", "옥상 위"], "틀린 보기가 사실에 있음"), ("화분은 어디에 두기로 했나요?", "정문 옆", ["정문 앞", "정문 위", "옥상 위"], "말만 바꾼 보기"), ("어디?", "정문 옆", wrong, "너무 짧은 물음"), ("화분을 새로 두기로 했나요?", "정문 옆", wrong, "묻는 말이 없음"),
                             ("화분은 어떻게 하기로 했나요?", "정문 옆에 다섯 개를 두기", ["정문 옆에 다섯 개 두기", "옥상에 두기", "버리기"], "거의 같은 보기")] {
            eq(Digest.sound(q, a, w, fact), nil, n)
        }
        eq(Digest.sound("화분은 어떻게 하기로 했나요?", "정문 옆에 다섯 개를 두기", ["정문 옆에 여섯 개를 두기", "옥상에 두기", "버리기"], fact) == nil, false, "수만 다른 보기는 정당하다")
        eq(Digest.sound("화분은 몇 개를 두기로 했나요?", "다섯 개", [], fact)?.word, "다섯 개", "단답형"); eq(Digest.sound("화분은 몇 개를 두기로 했나요?", "여섯 개", [], fact), nil, "사실에 없는 단답"); eq(Digest.sound("부스 자리는 어떻게 하기로 했나요?", "논의", [], "부스 자리는 다음에 논의함"), nil, "뻔한 단답")
        // 고르기와 섞기: 조각마다 고루, 차례대로, 맞는 답의 자리는 고루
        let got = (0..<6).map { i in (0..<4).map { k in QuizItem(q: "\(["사과", "바다", "연필", "구름", "기차", "모자"][i])의 \(["값은 얼마", "빛깔은 무엇", "주인은 누구", "무게는 몇 킬로"][k])인가요?", choices: ["맞음", "가", "나", "다"], answer: 0, why: "\(i)\(k)") } }
        let mix = Digest.mixed(got, 12)
        eq(mix.map(\.why), (0..<6).flatMap { ["\($0)0", "\($0)1"] }, "고루 고르고 차례대로"); eq(mix.allSatisfy { $0.choices[$0.answer] == "맞음" && Set($0.choices).count == 4 }, true, "섞은 뒤에도 맞는 답")
        eq(Dictionary(grouping: mix, by: \.answer).mapValues(\.count), [0: 3, 1: 3, 2: 3, 3: 3], "답의 자리"); eq(Digest.mixed([got[0], got[0]], 9).count, 4, "같은 물음은 하나만"); eq(Digest.mixed([], 5).count, 0, "빈 목록")
        // 요약을 소제목과 줄로
        let o = Digest.outline("# 봄 축제\n## 핵심 요약\n- 부스와 음식을 다룸\n\n## 부스\n- 정문 옆으로 **신청함** [00:21]\n- ★ 추첨은 3월 4일임 [1:00:30]\n## 빈 것\n- 없음\n## 할 일\n1. 천막 주문 (미정)\n2. - 글\n3. [ ] 화분 옮기기 (총무팀, 기한: 다음 주)")
        eq(o.0.map(\.0), ["부스"], "주제"); eq(o.0.flatMap(\.1), ["정문 옆으로 신청함", "추첨은 3월 4일임"], "요점"); eq(o.1, ["부스와 음식을 다룸"], "핵심"); eq(o.2.first, "천막 주문", "할 일"); eq(o.2.last, "화분 옮기기 (총무팀, 기한: 다음 주)", "맡은 쪽이 있는 할 일")
        eq(Digest.outline("소제목 없는 글\n- 줄").0.count, 0, "소제목 없음")
        // 슬라이드의 줄
        let from = ["천막은 12개를 빌리고 값은 30만 원임", "추첨은 3월 4일임"]
        eq(Digest.rowed([("천막", "모두 12개를 빌립니다."), ("천막:", "모두 12개를 빌립니다"), ("값", "모두 45만 원입니다"), ("", "이름 없는 줄입니다")], from), ["천막: 모두 12개를 빌림", "추첨은 3월 4일임"], "겹친 줄과 지어낸 숫자를 빼고 자료의 줄로 채우기")
        let hall = ["기존 의자보다 조금 더 많은 자리를 놓을 것", "의자 간격이 넓어야 한다는 점을 고려할 것", "10번호 단추를 줄여 3개 반이 보이면 좋겠음", "상자는 최대 4개까지 놓을 수 있음", "의자는 50개를 넘지 않음"]
        eq(Digest.rowed([("간격", "최적화 완료"), ("자리", "기존 의자보다 많은 자리")], hall), ["자리: 기존 의자보다 많은 자리", "의자 간격이 넓어야 한다는 점을 고려할 것"], "자료에 없는 말로 된 줄")
        eq(Digest.rowed([("건강 관리", "의자 간격이 넓어야 함"), ("상자", "최대 4개까지 놓음")], hall), ["의자 간격이 넓어야 함", "상자: 최대 4개까지 놓음"], "자료에 없는 머리말")
        let rule = "한 사람이 빌릴 수 있는 책은 50권까지임", club = "가입한 동아리의 소식은 먼저 보이고, 다른 동아리 소식은 보이지 않고 숨김"
        eq(Digest.sound("한 사람이 빌릴 수 있는 책은 몇 권인가요?", "50권", ["50권 이상", "50권 미만", "50권 이하"], rule)?.choices ?? [], ["50권", "40권", "60권", "70권"], "수를 묻는 문제의 보기")
        eq(Digest.numbers("3개", ["3개 이상", "5개", "7개"], "단추는 3개이고 상자는 4개임"), ["2개", "5개", "1개"], "사실에 있는 다른 수는 빼기"); eq(Digest.numbers("3개", ["2개", "5개", "7개"], ""), ["2개", "5개", "7개"], "멀쩡한 보기는 그대로")
        eq(Digest.sound("가입한 동아리의 소식은 어떻게 보이나요?", "먼저 보임", ["모든 소식이 섞임", "다른 동아리 소식은 보이지 않음", "날마다 바뀜"], club), nil, "틀린 보기가 맞는 말일 때")
        eq(Digest.sound("가입한 동아리의 소식은 화면에서 어떻게 보이나요?", "먼저 보임", ["가입한 동아리의 소식은 화면에서 늦게 나옴", "가입한 동아리의 소식은 화면에서 사라짐", "날마다 바뀜"], club), nil, "틀린 보기가 물음을 되풀이할 때")
        eq(Digest.numbers("오후 2시", ["오전 2시", "저녁 2시", "밤 2시"], "발표가 오후 2시임"), ["오후 1시", "오후 3시", "오후 4시"], "시각의 보기"); eq(Digest.numbers("12시", ["밤 12시", "11시", "1시"], ""), ["10시", "14시", "16시"], "큰 시각"); eq(Digest.numbers("오전 두 시", ["오후 두 시", "밤 두 시", "세 시"], "오전 두 시임"), ["오전 세 시", "오전 한 시", "오전 네 시"], "말로 적은 시각")
        eq(Digest.sound("화분을 무엇인가요?", "다섯 개", ["여섯 개", "일곱 개", "두 개"], fact), nil, "말이 안 되는 물음"); eq(Digest.sound("어디로 소풍을 감했나요?", "바닷가", ["산", "공원", "강가"], "바닷가로 소풍을 감"), nil, "없는 말로 묻는 물음"); eq(Digest.sound("숙소를 어디에 잡기로 했나요?", "펜션", ["호텔", "숙소", "민박"], "펜션을 예약함"), nil, "물음에 나온 말이 보기일 때")
        let trip = "3월 11일부터 14일까지 떠나는 숙소를 예약함"
        eq(Digest.sound("어떤 날 숙소를 예약하는가?", "3월 11일부터 14일", ["3월 1일부터 4일", "3월 15일부터 18일", "3월 20일부터 23일"], trip)?.q, "어떤 날 숙소를 예약하나요?", "날짜만 다른 보기와 말투"); eq(Digest.sound("떠나는 때는 언제인가?", "3월 11일", ["3월 1일", "4월 2일", "5월 3일"], trip)?.q, "떠나는 때는 언제인가요?", "‘인가?’의 말투")
        eq(Digest.sound("쉰 개가 넘으면 쪽지는 어떻게 되는가요?", "제거", ["삭제됨", "그대로 둠", "옮김"], "쉰 개가 넘으면 쪽지를 제거함"), nil, "뜻이 같은 보기"); eq(Digest.sound("축제는 언제 하나요?", "14일부터 28일까지", ["10일부터 15일까지", "30일부터 35일까지", "1일부터 5일까지"], "축제는 14일부터 28일까지임"), nil, "없는 날짜")
        eq(Digest.sound("쪽지는 어떻게 변하는가요?", "사라짐", ["그대로임", "옮겨짐", "커짐"], "쪽지가 사라짐")?.q, "쪽지는 어떻게 변하나요?", "‘는가요?’의 말투")
        eq(Digest.sound("자료는 어디에 적나요?", "모임 공책", ["모임 공책 뒷면", "칠판", "달력"], "자료는 모임 공책에 적음"), nil, "맞는 답을 품은 보기")
        eq(Digest.chore("포스터 제작 (민지, 기한: 금요일)"), "포스터 제작: 맡은 사람은 민지, 기한은 금요일", "할 일을 물을 만한 사실로"); eq(Digest.chore("마이크 빌리기 (참석자 1)"), nil, "이름을 모르는 담당"); eq(Digest.chore("표 예매 (미정)"), nil, "정해지지 않은 할 일")
        let twin = [QuizItem(q: "발표 시간은 몇 시인가요?", choices: ["2시", "1시", "3시", "4시"], answer: 0, why: "가"), QuizItem(q: "발표 시간이 몇 시인가요?", choices: ["두 시", "한 시", "세 시", "네 시"], answer: 0, why: "나")]
        eq(Digest.mixed([twin], 5).count, 1, "조사만 다른 물음은 하나만")
        eq(Digest.unsaid(["물 온도: 천천히 식힘", "필터: 미리 적심", "원두: 굵게 갊"], ["물 온도: 적절한 온도로 준비함", "컵: 데워 둠"]), ["필터: 미리 적심", "원두: 굵게 갊"], "앞 장에서 한 말")
        eq(Digest.unsaid(["물 온도: 천천히 식힘", "컵: 데움"], ["물 온도: 적절함", "컵: 데워 둠"]), ["물 온도: 천천히 식힘", "컵: 데움"], "다 되풀이여도 두 줄은 남기기")
        eq(Digest.figured([("50", "의자의 최대 개수"), ("4", "상자의 최대 개수"), ("10", "단추의 크기"), ("3", "최소한 반이 보이는 개수")], hall), ["50개: 의자의 최대 개수", "4개: 상자의 최대 개수"], "숫자에 단위 붙이기")
        eq(Digest.figured([("12개", "빌리는 천막의 수"), ("30만 원", "천막을 빌리는 값"), ("99개", "지어낸 숫자의 뜻"), ("3월 4일", "추첨하는 날짜임"), ("12개", "되풀이한 숫자임")], from), ["12개: 빌리는 천막의 수", "30만 원: 천막을 빌리는 값"], "숫자 장"); eq(Digest.figured([("12개", "빌리는 천막의 수")], from), [], "하나뿐인 숫자")
        eq(Digest.said("부스 자리 정하기", "부스 자리 정하기"), "", "제목뿐인 말"); eq(Digest.said("부스는 정문 옆에 두기로 했습니다. 추첨은 3월 4일에 합니다.", "부스 자리"), "부스는 정문 옆에 두기로 했습니다. 추첨은 3월 4일에 합니다.", "말할 내용")
        print(bad == 0 ? "모두 통과" : "\(bad)개 틀림"); exit(bad == 0 ? 0 : 1)
    }
}
enum Lang { static func name(_ c: String) -> String { c } }
