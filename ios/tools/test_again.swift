import Foundation
// 빠르기를 바꿔 여러 번 받아쓴 글을 합치는 셈의 시험. 글은 모두 지어낸 것이다.
// 맥에서: swiftc -parse-as-library ios/Sorigul/Engine/Again.swift ios/tools/test_again.swift -o /tmp/test_again && /tmp/test_again

// 앱에서 쓰는 것 가운데 이 시험에 드는 만큼만
struct Word: Equatable, Sendable { var start, end: Double, text: String; var sure = 1.0 }

@main struct Test {
    static func main() {
        var bad = 0
        func eq<T: Equatable>(_ a: T, _ b: T, _ n: String) { if a != b { bad += 1; print("✗", n, a, "≠", b) } }
        // "낱말@시각:확신"
        func W(_ s: String) -> [Word] { s.split(separator: " ").map { let p = $0.split(separator: "@"), q = p[1].split(separator: ":"); return Word(start: Double(q[0])!, end: Double(q[0])! + 0.3, text: " " + p[0], sure: q.count > 1 ? Double(q[1])! : 0.9) } }
        func T(_ w: [Word]) -> String { w.map(\.text).joined().trimmingCharacters(in: .whitespaces) }

        // 한쪽이 빠뜨린 대목은 다른 쪽에서 채운다. 어느 쪽을 먼저 두어도 같다
        let whole = W("내일@0 아침@0.4 아홉@1 시에@1.4 정문에서@2 만나요.@2.6"), holes = W("내일@0 아침@0.4 정문에서@2 만나요.@2.6")
        eq(T(Again.join(holes, whole)), "내일 아침 아홉 시에 정문에서 만나요.", "빠진 말 채우기"); eq(T(Again.join(whole, holes)), T(whole), "있는 말 지키기")
        // 처음과 끝에서 빠진 말
        eq(T(Again.join(W("정문에서@2"), whole)), T(whole), "처음과 끝"); eq(T(Again.join([], whole)), T(whole), "빈 글에 채우기"); eq(T(Again.join(whole, [])), T(whole), "빈 글과 합치기"); eq(Again.join([], []), [], "둘 다 빈 글")
        // 서로 다르게 들은 대목은 더 자신 있는 쪽, 같으면 먼저 들은 쪽
        eq(T(Again.join(W("의자@0 세계@0.5:0.4 샀어요@1"), W("의자@0 세@0.5:0.9 개@0.7:0.9 샀어요@1"))), "의자 세 개 샀어요", "더 자신 있는 쪽"); eq(T(Again.join(W("의자@0 세계@0.5 샀어요@1"), W("의자@0 네개@0.5 샀어요@1"))), "의자 세계 샀어요", "같으면 먼저")
        // 자신 없는 말이 새로 끼지 않는다
        eq(T(Again.join(W("네@0 좋아요@3"), W("네@0 웅@1:0.1 웅@2:0.1 좋아요@3"))), "네 좋아요", "자신 없는 말")
        // 부호는 먼저 들은 쪽의 것을 두고, 부호가 달라도 같은 낱말로 본다
        eq(T(Again.join(W("그래요.@0 네@1"), W("그래요?@0 네,@1"))), "그래요. 네", "부호")
        // 같은 말이 멀리 떨어져 나오면 다른 말이다
        eq(T(Again.join(W("네@0"), W("네@10"))), "네 네", "먼 같은 말"); eq(T(Again.join(W("안녕@0 여러분@0.4 잘@20 가요@20.4"), W("그럼@10 다음에@10.4"))), "안녕 여러분 그럼 다음에 잘 가요", "멀리 떨어진 대목은 겨루지 않는다"); eq(T(Again.join(W("네@0 네@0.5 네@1"), W("네@0.1 네@0.6 네@1.1"))), "네 네 네", "되풀이한 말")
        // 두 번 들은 낱말은 더 믿는다
        eq(Again.join(W("네@0:0.4"), W("네@0:0.6"))[0].sure, 0.8, "두 번 들은 낱말")
        for (x, y) in [("자전.거", "자전거"), ("했어요.그래서", "했어요. 그래서"), ("3.5", "3.5"), ("끝났습니다.", "끝났습니다."), ("a.b", "a.b"), (".", ".")] { eq(Again.dotted(x), y, "낱말 가운데의 점") }
        // 시각은 늘 차례대로
        let mixed = Again.join(W("가@0 나@1 다@2 라@3"), W("가@0.2 마@0.1 바@1.9 라@2.4")); eq(zip(mixed, mixed.dropFirst()).allSatisfy { $0.start <= $1.start }, true, "시각의 차례"); eq(mixed.allSatisfy { $0.end >= $0.start }, true, "끝이 처음보다 뒤")
        // 다듬기: 띄어쓰기, 부호뿐인 낱말, 바꿔 들은 시각
        let p = Again.plain([Word(start: 10, end: 20, text: "안녕"), Word(start: 20, end: 21, text: "."), Word(start: 30, end: 40, text: " 하세요 ")], rate: 0.5)
        eq(p.map(\.text), [" 안녕.", " 하세요"], "다듬은 글"); eq(p.map(\.start), [5, 15], "제자리로 돌린 시각"); eq(Again.plain([Word(start: 0, end: 1, text: "…")]), [], "부호뿐")
        // 아주 긴 글도 금방 끝난다
        let many = (0..<30_000).map { Word(start: Double($0) * 0.4, end: Double($0) * 0.4 + 0.3, text: " 말\($0 % 37)", sure: 0.8) }, some = many.enumerated().filter { $0.offset % 7 != 0 }.map(\.element), t0 = Date()
        eq(Again.join(some, many).count, 30_000, "긴 글 채우기"); eq(Date().timeIntervalSince(t0) < 10, true, "걸린 시간")
        print(bad == 0 ? "모두 통과" : "실패 \(bad)")
        if bad > 0 { exit(1) }
    }
}
