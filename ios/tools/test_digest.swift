import Foundation
// 이 기기의 AI로 하는 요약에서 셈으로 하는 부분(조각내기, 고르기, 겹침 빼기, 말끝, 시각, 할 일의 기한, 묶기)의 시험. 글은 모두 지어낸 것이다.
// 맥에서: swiftc -parse-as-library -enable-bare-slash-regex ios/Sorigul/Engine/Digest.swift ios/tools/test_digest.swift -o /tmp/test_digest && /tmp/test_digest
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
        eq(Digest.cut("[00:01] 짧은 글"), ["[00:01] 짧은 글"], "짧은 글"); eq(Digest.cut(""), [], "빈 글"); eq(Digest.cut(String(repeating: "가", count: 9000)).map(\.count).reduce(0, +), 9000, "끊을 곳 없는 글")
        // 고르기와 겹침 빼기
        eq(Digest.once([L("출시를 3월로 미룸", "결정", 0), L("출시를 3월로 미룸.", "설명", 1), L("예산은 따로 정함", "결정", 1)]).count, 2, "겹침")
        let many = (0..<4).flatMap { p in (0..<6).map { L("내용 \(p)", $0 == 5 ? "결정" : "설명", p) } }, b = Digest.best(many, 8)
        eq(b.count, 8, "고른 수"); eq(Dictionary(grouping: b, by: \.part).mapValues(\.count), [0: 2, 1: 2, 2: 2, 3: 2], "조각마다 고루"); eq(b.filter { $0.kind == "결정" }.count, 4, "정한 것 먼저")
        // 할 일과 기한
        let p = Digest.sift(.init(topic: "\"출시 일정\"", lines: [L("농담을 주고받음", "잡담", 0), L("출시일을 다음 주 화요일에 정합니다.", "결정", 0), L("언제 정할까요?", "미정", 0), L("우주선을 달로 쏘아 올림", "설명", 0)], jobs: [.init(task: "출시일 후보를 정리한다", due: "다음 주 화요일까지"), .init(task: "디자인 시안을 다시 만들기", due: "3월 5일"), .init(task: "정리", due: "미정")]), "[00:10] 안녕하세요\n\n[01:20] 출시일은 다음 주 화요일까지 후보를 정리해서 정합시다. 디자인 시안도 다시 만들어 주세요.", 0)
        eq(p.lines.map { $0.text + $0.mark }, ["출시일을 다음 주 화요일에 정함 [01:20]"], "거르기"); eq(p.jobs.map(\.due), ["다음 주 화요일", ""], "지어낸 기한"); eq(p.topic, "출시 일정", "주제")
        eq(Digest.sift(.init(topic: "", lines: [], jobs: ["천막을 준비합니다.", "가격 정보를 확인해 주세요", "화분을 모두 옮겨야 한다.", "안내판 만들기", "자리를 추첨으로 정함"].map { .init(task: $0, due: "") }), "[00:10] 글", 0).jobs.map(\.task), ["천막을 준비", "가격 정보를 확인", "화분을 모두 옮겨야 함", "안내판 만들기", "자리를 추첨으로 정함"], "할 일의 말끝")
        eq(Digest.sift(.init(topic: "", lines: [.init(text: "새 방은 좁아 책장이 들어가지 않는다.", kind: "설명", from: 2), .init(text: "없는 문단에서 나왔다고 한 말", kind: "설명", from: 9)], jobs: []), "[00:10] Hi.\n\n[00:20] The room is narrow.", 0, foreign: true).lines.map { $0.text + $0.mark }, ["새 방은 좁아 책장이 들어가지 않음 [00:20]"], "외국어 글의 시각")
        let cornell = Form(id: "cornell", what: "", how: "", heads: ["핵심 질문", "필기", "세 줄 요약"]), minutes = Form(id: "minutes", what: "", how: "", heads: ["안건", "논의 내용", "할 일"])
        eq(Digest.labels(cornell), nil, "고를 소제목이 하나뿐인 틀"); eq(Digest.labels(minutes), ["안건", "논의 내용"], "회의록 틀"); eq(Digest.labels(nil), nil, "틀 없음")
        let ids = Array(0..<30), g = Digest.groups(ids, ids.map { "[00:0\($0 % 10)] " + String(repeating: ["출시 일정 이야기 ", "예산 배정 문제 ", "채용 면접 후보 "][$0 / 10], count: 5) })
        eq(g.flatMap { $0 }.sorted(), ids, "묶어도 빠짐없이"); eq(g.count <= 8, true, "여덟 묶음까지 \(g.count)")
        eq(Digest.groups([], []).count, 0, "빈 묶음"); eq(Digest.tongue("[00:01] We agreed to ship the new version next week and test it."), "en", "영어"); eq(Digest.tongue("[00:01] 다음 주에 새 판을 냅니다"), "ko", "한국어")
        print(bad == 0 ? "모두 통과" : "\(bad)개 틀림")
        if CommandLine.arguments.count > 1, let text = try? String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8) {
            let t0 = Date()
            do { let r = try await Digest.make(text, doc: false, form: nil, out: "ko"); print(r.text, "\n\n\(text.count)자, 빠진 조각 \(r.missed), \(Int(Date().timeIntervalSince(t0)))초") } catch { bad += 1; print("요약 실패", error) }
        }
        exit(bad == 0 ? 0 : 1)
    }
}
