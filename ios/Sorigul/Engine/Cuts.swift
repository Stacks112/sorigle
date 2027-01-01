/// 받아쓴 조각을 문단으로 나누는 자리를 정한다.
enum Cuts {
    /// 새 문단이 시작되는 조각에 표시한다. 다음 문장까지 넣으면 1분을 넘길 때 그 문장부터 새 문단이다. 말이 잠깐 쉬었다고 문장 가운데서 나누지 않는다.
    static func cut(_ segs: [Segment], most: Double = 60) -> [Segment] {
        var out = segs, from = 0.0, i = 0
        while i < out.count {
            var e = i      // 이 문장의 마지막 조각
            while e + 1 < out.count, out[e + 1].spk == out[i].spk, !(out[e].text.last.map { ".?!。？！".contains($0) } ?? false) { e += 1 }
            // 문장 하나가 1분을 넘으면(부호 없이 적힌 말) 쉰 자리에서라도 나눈다
            for (a, b) in out[e].end - out[i].start > most ? (i...e).map({ ($0, $0) }) : [(i, e)] where a == 0 || out[a - 1].spk != out[a].spk || out[b].end - from > most {
                out[a].p = true; from = out[a].start
            }
            i = e + 1
        }
        return out
    }
}
