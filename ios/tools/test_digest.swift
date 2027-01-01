import Foundation
// 이 기기의 AI로 하는 요약에서 셈으로 하는 부분(조각내기, 고르기, 겹침 빼기, 말끝, 시각, 할 일의 기한, 묶기)의 시험. 글은 모두 지어낸 것이다.
// 맥에서: swiftc -parse-as-library -enable-bare-slash-regex ios/Sorigul/Engine/Digest.swift ios/Sorigul/Engine/Flow.swift ios/tools/test_digest.swift -o /tmp/test_digest && /tmp/test_digest
// 뒤에 받아쓴 글 파일(문단마다 "[12:40] 참석자 1: …", 사이는 빈 줄)을 주면 이 맥의 Apple Intelligence 로 앱과 똑같이 요약해 찍는다. 글은 밖으로 나가지 않는다.

// 앱에서 쓰는 것 가운데 이 시험에 드는 만큼만
struct Trouble: Error { let text: String; init(_ t: String) { text = t } }
struct Form { let id: String, what: String, how: String, heads: [String] }
enum AI { static let system = "당신은 회의나 통화 녹음을 받아쓴 글을 정리하는 한국어 비서입니다. 받아쓴 글에 있는 내용만 쓰고, 없는 내용은 지어내지 않습니다." }
enum Prompts {
    static func trans(_ rows: [String], from: String, to: String) -> String { rows.joined(separator: "\n") }
    static func readRows(_ s: String, _ n: Int) -> [Int: String] { [:] }
}

@main struct Test {
    static func main() async {
        var bad = 0
        func eq<T: Equatable>(_ a: T, _ b: T, _ n: String) { if a != b { bad += 1; print("✗", n, a, "≠", b) } }
        func L(_ t: String, _ k: String, _ p: Int) -> Digest.Line { .init(text: t, kind: k, part: p) }
        for (x, y) in [("의자가 추가됩니다.", "의자가 추가됨"), ("확인이 필요합니다", "확인이 필요함"), ("이미 있습니다.", "이미 있음"), ("정했습니다", "정했음"), ("기준임", "기준임"), ("보여준다.", "보여줌"), ("작업한다", "작업함"), ("않는다", "않음"), ("난로가 있어요", "난로가 있음"), ("확인해야 해요.", "확인해야 함"), ("다르다", "다름"), ("보고 싶다", "보고 싶음"), ("추가될 것", "추가될 것"), ("The team agreed.", "The team agreed"), ("쓸 것이다", "쓸 것임"), ("다음 주까지", "다음 주까지"), ("이미지를 확인해 주세요.", "이미지를 확인 필요"), ("두 번째 후보를 정해야 합니다. 운동장은 전기가 없습니다.", "두 번째 후보를 정해야 함. 운동장은 전기가 없음"), ("다음 주, 다음 주, 다음 주 중에 나옴", "다음 주 중에 나옴"), ("사과, 배, 사과나무를 심음", "사과, 배, 사과나무를 심음"), ("3월, 3월 4일까지 함", "3월, 3월 4일까지 함"), ("버전 1.2 를 냅니다", "버전 1.2 를 냄"), ("", "")] { eq(Digest.short(x), y, x) }
        // 조각내기: 빠지는 글이 없고, 방보다 크지 않다
        let para = (0..<40).map { "[\($0 / 60):\(String(format: "%02d", $0 % 60))] " + String(repeating: "문장\($0)입니다. ", count: 30) }
        let long = para.joined(separator: "\n\n"), cuts = Digest.cut(long)
        eq(cuts.joined(separator: "\n\n"), long, "조각 이어 붙이기"); eq(cuts.allSatisfy { $0.count <= Digest.room + 500 }, true, "조각 크기")
        let one = "[p.3] " + String(repeating: "아주 긴 한 쪽짜리 글입니다. ", count: 500), pages = Digest.cut(one)
        eq(pages.allSatisfy { $0.split(separator: "\n\n").allSatisfy { $0.hasPrefix("[p.3] ") } }, true, "긴 쪽의 표시"); eq(pages.map(Digest.bare).joined().filter { $0 != "\n" }.count, one.count - 6, "긴 쪽의 글자 수")
        eq(Digest.noon("발표 시간을 오후 두 시로 정함", "시간은 두 시입니다."), "발표 시간을 두 시로 정함", "글에 없는 ‘오후’"); eq(Digest.noon("발표는 오후 2시임", "시간은 14시입니다."), "발표는 오후 2시임", "24시간으로 말한 때"); eq(Digest.noon("오후 7시에 만남", "저녁 일곱 시에 봐요."), "오후 7시에 만남", "저녁이라고 말한 때"); eq(Digest.noon("오전 회의와 오후 3시 발표", "세 시에 발표해요."), "오전 회의와 3시 발표", "시각에 붙은 것만")
        eq(Digest.cut("[00:01] 짧은 글"), ["[00:01] 짧은 글"], "짧은 글"); eq(Digest.cut(""), [], "빈 글"); eq(Digest.cut(String(repeating: "가", count: 9000)).map(\.count).reduce(0, +), 9000, "끊을 곳 없는 글")
        // 고르기와 겹침 빼기
        eq(Digest.once([L("출시를 3월로 미룸", "결정", 0), L("출시를 3월로 미룸.", "설명", 1), L("예산은 따로 정함", "결정", 1)]).count, 2, "겹침")
        let many = (0..<4).flatMap { p in (0..<6).map { L("내용 \(p)", $0 == 5 ? "결정" : "설명", p) } }, b = Digest.best(many, 8)
        eq(b.count, 8, "고른 수"); eq(Dictionary(grouping: b, by: \.part).mapValues(\.count), [0: 2, 1: 2, 2: 2, 3: 2], "조각마다 고루"); eq(b.filter { $0.kind == "결정" }.count, 4, "정한 것 먼저")
        // 핵심 요약의 첫 줄: 낱말을 이어 문장을 짠다
        eq(Digest.covered("봄 축제 준비", ["부스 자리", "부스 자리 ", "봄 축제 준비", "전기", "음식 판매"]), "부스 자리, 전기, 음식 판매 등 봄 축제 준비를 다룸", "겹친 낱말"); eq(Digest.covered("이사 계획", ["짐", "날짜", "용달차"]), nil, "한 글자 낱말"); eq(Digest.covered("매장 개선안", ["진열대", "조명", "계산대"]), "진열대, 조명, 계산대 등 매장 개선안을 다룸", "받침")
        // 시간순 요약: 차례 그대로, 빠짐없이, 둘에서 다섯씩, 이야기가 바뀌는 자리에서
        let talk = (0..<12).map { "[\(String(format: "%02d", $0)):00] " + String(repeating: ["출시 일정 이야기 ", "예산 배정 문제 ", "채용 면접 후보 "][$0 / 4], count: 6) }
        eq(Digest.chapters(Array(0..<12), talk), [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11]], "큰 대목")
        for n in [1, 2, 5, 6, 7, 9, 26, 61] { let c = Digest.chapters(Array(0..<n), (0..<n).map { "[00:01] 글 \($0 * 7919 % 31)" }); eq(c.flatMap { $0 }, Array(0..<n), "큰 대목 \(n)"); eq(c.allSatisfy { $0.count <= 5 && ($0.count > 1 || n == 1) }, true, "큰 대목의 크기 \(n)") }
        eq(Digest.chapters([], []), [], "빈 대목")
        // 시간순 요약의 글을 화면이 읽는 모양으로
        let f = Flow("# 제목\n\n## 1. 부스\n### 1-1. **자리** [00:21]\n- 정문 옆으로 신청함\n- ★ 추첨은 3월 4일임 [00:30]\n### 1-2. 빈 대목 [00:40]\n\n## 7) 음식\n- 올해는 팔지 않음 [1:02:03, 1:02:09]\n말없이 적은 줄")
        eq(f.chapters.map(\.name), ["부스", "음식"], "큰 대목 이름"); eq(f.chapters[0].parts, [.init(name: "자리", at: 21, points: [.init(text: "정문 옆으로 신청함"), .init(text: "추첨은 3월 4일임", star: true)])], "작은 대목"); eq(f.chapters[1].parts, [.init(name: "", at: 3723, points: [.init(text: "올해는 팔지 않음")])], "작은 대목이 없을 때")
        eq(f.plain, "1. 부스\n1-1. 자리\n- 정문 옆으로 신청함\n- 추첨은 3월 4일임\n\n2. 음식\n- 올해는 팔지 않음", "복사할 글"); eq(Flow("### 1-1. 3월 계획 [p.3]\n- 가나다").chapters.first?.parts.first, .init(name: "3월 계획", at: nil, points: [.init(text: "가나다")]), "쪽 번호"); eq(Flow("받아쓴 글이 없습니다.").chapters.count, 0, "모양이 아닌 글")
        // 할 일로 보이는 것이 다섯이 넘으면 설명은 뺀다
        let todo = ["새 포스터를 정문에 붙일지 확인", "화분을 옮길 사람을 정리", "천막 두 개를 새로 주문", "안내판 글씨를 크게 수정", "간식 가게에 값을 문의"].map { Digest.Job(task: $0, due: "") }, tale = Digest.Job(task: "단추를 눌러 불을 켜는 기능 제공", due: "")
        eq(Digest.pick(todo + [tale]).map(\.task), todo.map(\.task), "설명 빼기"); eq(Digest.pick(Array(todo.prefix(2)) + [tale]).count, 3, "적으면 그대로")
        // 날짜로 보는 말과 아닌 말
        for t in ["6월", "28일까지", "3월 2일", "다음 주", "14 일부터"] where !Digest.hasDate(t) { eq(t, "날짜", "날짜 알아보기") }
        for t in ["98일", "13월", "100일", "10일 동안", "3일간", "3개월", "0일"] where Digest.hasDate(t) { eq(t, "날짜 아님", "날짜 알아보기") }
        // 할 일과 기한
        let p = Digest.sift(.init(topic: "\"출시 일정\"", lines: [L("농담을 주고받음", "잡담", 0), L("출시일을 다음 주 화요일에 정합니다.", "결정", 0), L("언제 정할까요?", "미정", 0), L("우주선을 달로 쏘아 올림", "설명", 0)], jobs: [.init(task: "출시일 후보를 정리한다", due: "다음 주 화요일까지"), .init(task: "디자인 시안을 다시 만들기", due: "3월 5일"), .init(task: "정리", due: "미정")]), "[00:10] 안녕하세요\n\n[01:20] 출시일은 다음 주 화요일까지 후보를 정리해서 정합시다. 디자인 시안도 다시 만들어 주세요.", 0)
        eq(p.lines.map { $0.text + $0.mark }, ["출시일을 다음 주 화요일에 정함 [01:20]"], "거르기"); eq(p.jobs.map(\.due), ["다음 주 화요일", ""], "지어낸 기한"); eq(p.topic, "출시 일정", "주제")
        eq(Digest.sift(.init(topic: "", lines: [], jobs: ["천막을 준비합니다.", "가격 정보를 확인해 주세요", "화분을 모두 옮겨야 한다.", "안내판 만들기", "자리를 추첨으로 정함"].map { .init(task: $0, due: "") }), "[00:10] 글", 0).jobs.map(\.task), ["천막 준비", "가격 정보 확인", "화분을 모두 옮겨야 함", "안내판 만들기", "자리를 추첨으로 정함"], "할 일의 말끝")
        eq(Digest.sift(.init(topic: "", lines: [.init(text: "새 방은 좁아 책장이 들어가지 않는다.", kind: "설명", from: 2), .init(text: "없는 문단에서 나왔다고 한 말", kind: "설명", from: 9)], jobs: []), "[00:10] Hi.\n\n[00:20] The room is narrow.", 0, foreign: true).lines.map { $0.text + $0.mark }, ["새 방은 좁아 책장이 들어가지 않음 [00:20]"], "외국어 글의 시각")
        eq(Digest.sift(.init(topic: "", lines: [], jobs: ["24일부터 진행", "다음 주까지 마무리", "3월 2일까지 화분 옮기기"].map { Digest.Job(task: $0, due: "미정") }), "[00:01] 3월 2일까지 화분을 옮겨요.", 0).jobs.map(\.task), ["3월 2일까지 화분 옮기기"], "날짜뿐인 할 일")
        for (t, bad) in [("늦어도 98일까지 고침", true), ("45일부터 시작함", true), ("28일까지 마침", false), ("3월 2일에 옮김", false), ("60일 동안 씀", false), ("100일까지 셈", false)] { eq(Digest.badDate(t), bad, "없는 날짜 \(t)") }
        // 할 일을 맡은 쪽: 글로 확인되는 이름만
        let desk = "[00:10] 참석자 1: 화분은 총무팀에서 옮겨 주기로 했어요. 정원사이드 쪽은 나중에 봐요.\n\n[00:30] 참석자 2: 안내판 글씨는 제가 고쳐 볼게요.\n\n[00:40] 참석자 3: 천막 값이 많이 올랐네요.\n\n[00:50] 참석자 1: 하늘 님한테 포스터를 부탁했습니다."
        for (who, task, want) in [("총무팀", "화분 옮기기", "총무팀"), ("참석자 2", "안내판 글씨 고치기", "참석자 2"), ("참석자 3", "천막 값 확인", ""), ("정원사", "정원 손질", ""), ("하늘님", "포스터 부탁", "하늘"), ("미정", "천막 주문", ""),
                                  ("담당자", "천막 주문", ""), ("천막", "천막 주문", ""), ("영업팀", "화분 옮기기", ""), ("참석자 2", "화분 옮기기", ""), ("총무팀, 하늘", "화분과 포스터", "총무팀, 하늘")] { eq(Digest.person(who, task, desk), want, "맡은 쪽 \(who)") }
        eq([("", ""), ("총무팀", ""), ("", "다음 주"), ("총무팀", "다음 주")].map { Digest.tail(.init(task: "화분 옮기기", due: $0.1, who: $0.0)) }, ["미정", "총무팀", "기한: 다음 주", "총무팀, 기한: 다음 주"], "할 일의 끝")
        let cornell = Form(id: "cornell", what: "", how: "", heads: ["핵심 질문", "필기", "세 줄 요약"]), minutes = Form(id: "minutes", what: "", how: "", heads: ["안건", "논의 내용", "할 일"])
        eq(Digest.labels(cornell), nil, "고를 소제목이 하나뿐인 틀"); eq(Digest.labels(minutes), ["안건", "논의 내용"], "회의록 틀"); eq(Digest.labels(nil), nil, "틀 없음")
        // 요점을 주제로 묶기: 한 조각 안에서 이야기가 바뀌어도 나뉘고, 차례와 수가 그대로다
        let tales = ["출시 날짜와 홍보 순서를 이야기함 ", "예산 배정 금액이 모자란 문제 ", "채용 면접 후보자의 경력 "]
        let paras = (0..<24).map { "[\(String(format: "%02d", $0)):00] 참석자 1: " + String(repeating: tales[$0 / 8], count: 14) }, chunks = Digest.cut(paras.joined(separator: "\n\n"))
        let points = (0..<24).map { i in Digest.Line(text: "\(i)번 요점", kind: "설명", mark: " [\(String(format: "%02d", i)):00]", part: chunks.firstIndex { $0.contains("[\(String(format: "%02d", i)):00]") }!) }
        let g = Digest.topics(points, chunks)
        eq(g.flatMap { $0 }.map { $0.text }, points.map { $0.text }, "묶어도 빠짐없이 차례대로"); eq((3...12).contains(g.count), true, "셋에서 열둘까지 \(g.count)")
        // 묶음마다 가장 많은 이야기에 든 요점을 센다. 나눈 자리가 문단 하나쯤 어긋나는 것은 봐준다
        let pure = g.reduce(0) { n, l in n + (Dictionary(grouping: l) { Int($0.text.prefix { $0.isNumber })! / 8 }.values.map(\.count).max() ?? 0) }
        eq(pure >= 22, true, "다른 이야기는 섞이지 않음 \(pure)/24")
        eq(Digest.fits("화분 옮기는 날", [.init(text: "화분을 옮기는 날은 토요일임", kind: "결정")], []), true, "쓸 만한 제목")
        for (h, used) in [("기능 개선 방안", []), ("천막 값", []), ("화분, 토요일", []), ("화분 옮기는 날", ["화분 옮기는 날"])] as [(String, [String])] { eq(Digest.fits(h, [.init(text: "화분을 옮기는 날은 토요일임", kind: "결정")], used), false, "못 쓸 제목 \(h)") }
        // 해야 한다고 말한 것, 하겠다고 한 것은 AI가 빠뜨려도 챙긴다
        func duty(_ t: String, _ have: [String] = []) -> [String] { Digest.duties("[00:00] 참석자 1: " + t, beside: have.map { .init(task: $0, due: "") }, 0).map { $0.task } }
        eq(duty("강릉 가는 기차표 끊어야 되고 그리고 펜션도 예약해야 되거든."), ["강릉 가는 기차표 끊기", "펜션 예약"], "해야 할 일 둘")
        eq(duty("강릉 가는 기차표 끊어야 되고 그리고 펜션도 예약해야 되거든.", ["기차표 예매"]), ["펜션 예약"], "이미 적은 것은 빼기")
        eq(duty("카메라도 사야 돼. 내 거 작은 걸로 바로 사야 돼."), ["카메라 구매"], "되풀이한 말")
        for t in ["이거 꼭 사야 하나?", "그 방은 쓰지 말아야 돼.", "오늘 해야 될 게 뭐냐면", "의자를 사야 할지 모르겠어.", "그럼 시작할게요.", "짧게 이야기할게요."] { eq(duty(t), [], "할 일이 아닌 말: " + t) }
        eq(duty("저는 마이크 빌려 올게요."), ["마이크 빌려 오기"], "하겠다고 한 것"); eq(duty("의자는 제가 주문할게요."), ["의자 주문"], "하겠다고 한 것 둘")
        eq(Digest.duties("[00:00] 참석자 2: 제가 마이크 빌려 올게요.", beside: [], 0).first?.who, "참석자 2", "하겠다고 한 사람")
        let hands = "[00:00] 참석자 1: 화분도 옮기고 물뿌리개도 사야 해요. 안내판은 누가 만들죠?\n\n[00:09] 참석자 2: 그건 제가 할게요. 물뿌리개는 민지 님이 사 주세요.\n\n[00:20] 참석자 3: 천막은 제가 알아볼게요. 저는 수레를 빌려 올게요.\n\n[00:30] 참석자 1: 좋아요. 의자는 제가 못 옮길 것 같아요."
        for (t, w) in [("안내판 만들기", "참석자 2"), ("화분 옮기기", ""), ("천막 알아보기", "참석자 3"), ("수레 빌리기", "참석자 3"), ("의자 옮기기", ""), ("물뿌리개 구매", ""), ("수레 고치기", "")] { eq(Digest.taker(t, hands), w, "맡겠다고 한 사람: " + t) }
        for (x, y) in [("제작자가 정되지 않았음", "제작자가 정해지지 않았음"), ("날짜가 정됨", "날짜가 정해짐"), ("날짜가 결정되지 않음", "날짜가 결정되지 않음"), ("표가 수정됨", "표가 수정됨")] { eq(Digest.spell(x), y, "틀린 말: " + x) }
        for (t, who, w) in [("포스터 제작자가 정해지지 않았음", "민지", true), ("포스터 제작자가 정해지지 않았음", "", false), ("포스터 제작 비용이 정해지지 않았음", "민지", false), ("포스터를 누가 붙일지 정하지 못함", "민지", false)] { eq(Digest.settled(.init(text: t, kind: "미정"), [.init(task: "포스터 제작", due: "", who: who)]), w, "묻고 바로 정한 것: " + t + who) }
        for (x, y) in [("강릉으로 여행을 감 하고 펜션을 예약해야 함", "강릉으로 여행을 가고 펜션을 예약해야 함"), ("접수를 마감 하고 발표함", "접수를 마감 하고 발표함"), ("장소를 정했음 하고 시간도 정함", "장소를 정했고 시간도 정함")] { eq(Digest.spell(x), y, "가운데 낀 말끝: " + x) }
        for (x, y) in [("기차표 끊음", "기차표 끊기"), ("자료 보냄", "자료 보내기"), ("포스터 제작", "포스터 제작"), ("사진 모음", "사진 모음"), ("날짜 정함", "날짜 정함")] { eq(Digest.doing(x), y, "할 일의 끝: " + x) }
        for (x, said, y) in [("4월에 여행을 다녀옴", "4월에 다녀오는 거", "4월에 여행을 다녀올 예정임"), ("4월에 여행을 다녀옴", "4월에 다녀왔는데 또 다녀오는 거", "4월에 여행을 다녀옴"), ("강릉으로 여행을 감", "강릉 가는 표", "강릉으로 여행을 갈 예정임")] { eq(Digest.ahead(x, said), y, "앞으로 갈 일: " + x) }
        for (t, said, w) in [("결제 절차 진행 여부 미정", "작은 걸로 바로 사야 되니까 결제하면 돼.", true), ("장소가 정해지지 않았음", "장소는 아직 못 정했어요.", false), ("장소가 정해지지 않았음", "장소는 어디로 할까요?", false), ("장소가 정해지지 않았음", "", false), ("장소를 정했음", "장소는 강당입니다.", false)] { eq(Digest.groundless(.init(text: t, kind: "미정"), said), w, "지어낸 미정: " + t + said) }
        for (x, said, y) in [("펜션 예약에 대한 결정이 필요함", "펜션도 예약해야 돼.", "펜션 예약이 필요함"), ("카메라 구매에 대한 계획이 필요함", "카메라도 사야 돼.", "카메라 구매가 필요함"), ("펜션 예약에 대한 결정이 필요함", "펜션은 내일 정하자.", "펜션 예약에 대한 결정이 필요함")] { eq(Digest.ahead(x, said), y, "필요한 것: " + x) }
        let shed: [Digest.Line] = ["온실 난방 배관을 교체함", "온실 유리를 금요일까지 주문함", "화분을 창고로 옮김", "온실 공사 업체를 정함", "화분의 이름표를 새로 붙임", "물 주는 때를 정함"].map { .init(text: $0, kind: "사실") }
        eq(Digest.often(shed), ["온실"], "자주 나온 말")
        for (t, w) in [("온실 공사와 화분 옮기기", true), ("회의나 통화 녹음 관리 포인트", false), ("회의 정리", false), ("온실 배관 교체", true), ("온실: 배관, 유리, 화분, 공사", false)] { eq(Digest.about(t, ["온실 공사", "화분 옮기기"], shed), w, "내용에 있는 제목인가: " + t) }
        eq(Digest.covered("", ["난방 배관", "유리 주문", "화분 이름표"]), "난방 배관, 유리 주문, 화분 이름표 등을 다룸", "전체 이름이 없을 때")
        for (x, y) in [("펜션과 기차표를 예약함", "펜션과 기차표를 예약해야 함"), ("카메라를 구매했음", "카메라를 구매해야 함"), ("흙을 주문함", "흙을 주문함"), ("화분을 옮김", "화분을 옮김")] { eq(Digest.ahead(x, "펜션도 예약해야 되고 카메라도 사야 돼. 흙은 주문했고 비료도 주문해야 돼."), y, "아직 안 한 일의 끝: " + x) }
        for (x, y) in [("마이크를 빌려 올 거예요", "마이크를 빌려 올 예정임"), ("의자는 총무팀이 옮길 겁니다.", "의자는 총무팀이 옮길 예정임"), ("제가 할게요", "제가 할 예정임"), ("그것은 거의 다 된 것입니다", "그것은 거의 다 된 것임")] { eq(Digest.short(x), y, "앞으로 할 일의 끝: " + x) }
        eq(Digest.pick([.init(task: "카메라 구매하기", due: ""), .init(task: "카메라 결제 진행하기", due: ""), .init(task: "잔금 결제하기", due: "")]).map(\.task), ["카메라 구매하기", "잔금 결제하기"], "산 것의 결제")
        eq(["내 카메라는 작은 것으로 구매함", "제 3회 모임을 엶", "기간 내 마침"].map { Digest.named($0, "참석자 1") }, ["참석자 1의 카메라는 작은 것으로 구매함", "제 3회 모임을 엶", "기간 내 마침"], "‘내’를 말한 사람으로")
        eq(Digest.sift(.init(topic: "", lines: [], jobs: [.init(task: "펜션 예약", due: "4월 2일부터 5일까지")]), "[00:00] 4월 2일부터 5일까지 펜션 예약", 0, little: true).jobs.map { $0.task + "|" + $0.due }, ["펜션 예약|"], "짧은 할 일과 기간")
        eq(Digest.sift(.init(topic: "", lines: [], jobs: ["강릉 여행을 다녀옴", "기차표를 샀음", "카메라 챙기기"].map { .init(task: $0, due: "") }), "[00:00] 강릉 여행을 다녀왔고 기차표를 샀어요. 카메라를 챙겨요.", 0, little: true).jobs.map(\.task), ["카메라 챙기기"], "지난 일은 할 일이 아니다")
        eq(Digest.once(["이번 주에 화분을 옮길 날을 정함", "이번 주에 화분을 옮길 날을 정하고 책장도 주문해야 함", "4월 5일에 새 교실로 감"]), ["이번 주에 화분을 옮길 날을 정하고 책장도 주문해야 함", "4월 5일에 새 교실로 감"], "핵심 요약의 되풀이")
        for (x, y) in [("교실으로 옮깁니다.", "교실로 옮김"), ("책상을 창가으로 옮겼습니다", "책상을 창가로 옮겼음"), ("집으로 보냄", "집으로 보냄"), ("모양이 자연스럽습니다.", "모양이 자연스러움"), ("길이 좁습니다", "길이 좁음"), ("줄이 줄어듭니다.", "줄이 줄어듦"), ("시간이 없습니다", "시간이 없음")] { eq(Digest.short(x), y, "토씨와 말끝") }
        let moving = "[00:00] 참석자 1: 3월 2일 됐으니까 화분을 옮겨야 돼. 책장은 5일까지 옮겨야 돼.\n\n[00:09] 참석자 2: 물뿌리개는 내가 살게. 흙 버리는 것도 전화해야 하잖아."
        eq(Digest.sift(.init(topic: "", lines: [.init(text: "물뿌리개는 내가 사기로 했습니다.", kind: "결정", from: 0)], jobs: [.init(task: "화분 옮기기", due: "3월 2일"), .init(task: "책장 옮기기", due: "5일")]), moving, 0, little: true).jobs.map(\.due), ["", "5일"], "까닭으로 말한 날짜는 기한이 아니다")
        for (x, y) in [("3월 2일에 화분 옮기기", "화분 옮기기"), ("3월 2일이 되어 화분을 옮겨야 함", "3월 2일이 되어 화분을 옮겨야 함"), ("5일까지 책장 옮김", "5일까지 책장 옮김")] { eq(Digest.undated(x, moving), y, "본문에서도 까닭으로 말한 날짜 빼기") }
        eq(Digest.sift(.init(topic: "", lines: [.init(text: "물뿌리개는 내가 사기로 했습니다.", kind: "결정", from: 0)], jobs: []), moving, 0, little: true).lines.map(\.text), ["물뿌리개는 참석자 2가 사기로 했음"], "요약의 ‘내가’를 말한 사람으로")
        eq(Digest.duties(moving, beside: [.init(task: "화분 옮기기", due: ""), .init(task: "책장 옮기기", due: ""), .init(task: "물뿌리개 구매", due: ""), .init(task: "흙 버리기는 전화로 문의하기", due: "")], 0).map(\.task), [], "‘것’으로 말한 일이 이미 있으면 다시 적지 않는다")
        eq(Digest.topics([], []).count, 0, "빈 묶음"); eq(Digest.tongue("[00:01] We agreed to ship the new version next week and test it."), "en", "영어"); eq(Digest.tongue("[00:01] 다음 주에 새 판을 냅니다"), "ko", "한국어")
        print(bad == 0 ? "모두 통과" : "\(bad)개 틀림")
        if CommandLine.arguments.count > 1, let text = try? String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8) {
            let t0 = Date()
            do { let r = try await Digest.make(text, doc: false, form: nil, out: "ko"); print(r.text, "\n\n----\n\n" + r.flow, "\n\n\(text.count)자, 빠진 조각 \(r.missed), \(Int(Date().timeIntervalSince(t0)))초") } catch { bad += 1; print("요약 실패", error) }
        }
        exit(bad == 0 ? 0 : 1)
    }
}
