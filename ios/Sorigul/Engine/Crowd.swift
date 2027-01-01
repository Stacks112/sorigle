import Accelerate
import CoreML
import NanoKit

/// 여덟 사람까지 한꺼번에 듣고 누가 언제 말하는지 알려 주는 모델 (NVIDIA Nemotron 3 Diarization, OpenMDW-1.1).
/// 10.24초씩 듣는다. 지금까지 들은 소리 가운데 사람마다 또렷한 것을 기억해 두었다가, 다음 대목을 들을 때 함께 넣어 같은 사람을 알아본다.
/// 셈의 차례는 NeMo 와 FluidAudio(둘 다 Apache 2.0)를 따랐다. 소리는 밖으로 나가지 않는다.
final class Crowd {
    static let seats = 8
    /// 한 칸은 80ms. 한 번에 듣는 칸, 그 뒤로 미리 듣는 칸, 줄 선 칸, 기억하는 칸, 모델에 넣는 칸을 모두 더한 것
    private static let core = 128, ahead = 4, queue = 40, store = 264, all = 436
    private static let wide = 512, bins = Mel128.bins

    private let model: MLModel, turn: [Float], hush: [Float], ear = Mel128()
    private var kept: [Float] = [], keptOdds: [Float] = [], pressed = false, line: [Float] = []

    /// 받을 파일: 애플 기기에서 도는 형식으로 바꾸고 100MB 로 줄인 것 (FluidInference)
    static let parts: [NanoShelf.Part] = [
        part("split/Nemotron3Diarizer_c128_split_w8a8.mlmodelc/analytics/coremldata.bin", "Crowd.mlmodelc/analytics/coremldata.bin", 243, "9522ac23edf90deb9bc4d3ef97ca435a90df499d346c4806351784b5a8decb60"),
        part("split/Nemotron3Diarizer_c128_split_w8a8.mlmodelc/coremldata.bin", "Crowd.mlmodelc/coremldata.bin", 605, "777c6c6240baef5973b99b6984e9bb3a1f6a4812de28d3c65317be8911491421"),
        part("split/Nemotron3Diarizer_c128_split_w8a8.mlmodelc/model.mil", "Crowd.mlmodelc/model.mil", 759_134, "fdc429dae043fd0e10c9c91408a6002df6b90c71ef5c30877c56f7796abb6c53"),
        part("split/Nemotron3Diarizer_c128_split_w8a8.mlmodelc/weights/weight.bin", "Crowd.mlmodelc/weights/weight.bin", 99_249_792, "9a4c5de6ba011560713206b76c357d99ee596d1f1a58c66368b82834f9e12f95"),
        part("pre_encode_proj_t.bin", "pre_encode_proj_t.bin", 2_097_152, "eb15b89e7af9813331a7d8db02e83e30bf97463d272c748e72086bafd4e81c60"),
        part("learnable_sil_emb.bin", "learnable_sil_emb.bin", 2048, "d4417b3c0eabdf7c47032fac2b5b5a7ee83d819a6ddda8fd8eaf74e2b5cc4ac7"),
    ]
    private static func part(_ from: String, _ to: String, _ size: Int, _ sha: String) -> NanoShelf.Part {
        NanoShelf.Part(path: to, source: URL(string: "https://huggingface.co/FluidInference/nemotron-3-diarization-coreml/resolve/25a90f97f254428d4b30374b76af9c74fdee8327/" + from)!, size: size, sha: sha)
    }

    /// 앱이 뒤로 가 있을 때는 그래픽 칩을 쓸 수 없으니 뉴럴 엔진과 CPU 만 쓴다.
    init(_ folder: URL, units: MLComputeUnits = .cpuAndNeuralEngine) throws {
        let c = MLModelConfiguration(); c.computeUnits = units
        model = try MLModel(contentsOf: folder.appending(path: "Crowd.mlmodelc"), configuration: c)
        func floats(_ name: String, _ count: Int) throws -> [Float] {
            let d = try Data(contentsOf: folder.appending(path: name))
            guard d.count == count * 4 else { throw Trouble("말한 사람을 나누는 파일이 올바르지 않아요.") }
            return d.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
        }
        turn = try floats("pre_encode_proj_t.bin", 1024 * Self.wide)
        hush = try floats("learnable_sil_emb.bin", Self.wide)
    }

    /// 10ms 마다 여덟 자리가 말하고 있을 가망(0~1). 자리는 처음 말한 차례다.
    func hear(_ sound: [Float], step tell: (Double) async -> Void = { _ in }) async throws -> [Float] {
        kept = []; keptOdds = []; pressed = false; line = []
        let frames = Mel128.count(sound.count)
        var out: [Float] = []; out.reserveCapacity((frames + 8) * Self.seats)
        for at in stride(from: 0, to: frames, by: Self.core * 8) {
            try Task.checkCancellation()
            let end = min(at + Self.core * 8, frames), far = min(end + Self.ahead * 8, frames)
            try autoreleasepool { out += try look(ear.run(sound, at..<far), (end - at + 7) / 8, (far - at + 7) / 8) }
            await tell(Double(end) / Double(frames))
        }
        return Array(out.prefix(frames * Self.seats))
    }

    /// 한 대목을 듣는다. mine: 이번에 답할 칸, heard: 미리 들은 것까지 더한 칸
    private func look(_ feats: [Float], _ mine: Int, _ heard: Int) throws -> [Float] {
        let w = Self.wide, s = Self.seats, a = kept.count / w, b = line.count / w
        // 10ms 여덟 칸(128 x 8)을 이어 80ms 한 칸으로 줄인다
        var now = [Float](repeating: 0, count: heard * w)
        let wideIn = feats + [Float](repeating: 0, count: heard * 1024 - feats.count)
        vDSP_mmul(wideIn, 1, turn, 1, &now, 1, vDSP_Length(heard), vDSP_Length(w), 1024)
        let used = a + b + heard, spare = Self.all - used
        let ask = try MLDictionaryFeatureProvider(dictionary: [
            "packed": MLMultiArray(MLShapedArray<Float>(scalars: kept + line + now + [Float](repeating: 0, count: spare * w), shape: [1, Self.all, w])),
            "attn_bias": MLMultiArray(MLShapedArray<Float>(scalars: [Float](repeating: 0, count: used) + [Float](repeating: -30000, count: spare), shape: [1, 1, 1, Self.all])),
            "output_mask": MLMultiArray(MLShapedArray<Float>(scalars: [Float](repeating: 1, count: used) + [Float](repeating: 0, count: spare), shape: [1, Self.all, 1])),
        ])
        let got = try model.prediction(from: ask)
        guard let slow = got.featureValue(for: "speaker_preds")?.multiArrayValue, let fast = got.featureValue(for: "speaker_preds_10ms")?.multiArrayValue else { throw Trouble("말한 사람을 나누지 못했어요.") }
        let odds = MLShapedArray<Float>(converting: slow).scalars, fine = MLShapedArray<Float>(converting: fast).scalars
        // 줄 선 칸과 이번 칸을 잇고, 마흔 칸만 남기고 앞의 것은 기억으로 보낸다
        let total = b + mine, pop = total > Self.queue ? max(Self.queue, total - Self.queue) : 0
        let joined = line + now[..<(mine * w)], old = Array(odds[..<(a * s)]), new = odds[(a * s)..<((a + pop) * s)]
        line = Array(joined[(pop * w)...])
        kept += joined[..<(pop * w)]
        if a + pop > Self.store { press((pressed ? keptOdds : old) + new) } else { keptOdds += new }
        return Array(fine[((a + b) * 8 * s)..<((a + b + mine) * 8 * s)])
    }

    /// 넘친 기억에서 사람마다 가장 또렷한 칸만 남긴다.
    private func press(_ odds: [Float]) {
        let s = Self.seats, w = Self.wide, n = kept.count / w, each = Self.store / s - 1, none = -Float.infinity
        var score = [Float](repeating: 0, count: n * s)
        for f in 0..<n {
            var sum = log(Float(2))
            for k in 0..<s { sum += log(max(1 - odds[f * s + k], 0.25)) }
            for k in 0..<s { let p = odds[f * s + k]; score[f * s + k] = log(max(p, 0.25)) - log(max(1 - p, 0.25)) + sum }
        }
        for k in 0..<s {
            let good = (0..<n).count { odds[$0 * s + k] > 0.5 && score[$0 * s + k] > 0 }
            for i in stride(from: k, to: n * s, by: s) where odds[i] <= 0.5 || score[i] <= 0 && good >= each / 2 { score[i] = none }
            for f in Self.store..<n where score[f * s + k] != none { score[f * s + k] += 0.05 }      // 새로 들은 것을 조금 더 친다
            for (most, more) in [(each * 3 / 4, 2 * log(Float(2))), (each * 3 / 2, log(Float(2)))] {
                let top = (0..<n).filter { score[$0 * s + k] != none }.sorted { (score[$0 * s + k], -$0) > (score[$1 * s + k], -$1) }.prefix(most)
                for f in top { score[f * s + k] += more }
            }
        }
        // 사람마다 말 없는 칸 하나를 끼운다. 자리의 차례, 그 안에서는 시간 차례로 놓는다
        var pick = (0..<s).map { (Float.infinity, $0 * (n + 1) + n) }
        for k in 0..<s { for f in 0..<n where score[f * s + k] != none { pick.append((score[f * s + k], k * (n + 1) + f)) } }
        let best = pick.sorted { ($0.0, -$0.1) > ($1.0, -$1.1) }.prefix(Self.store).map(\.1).sorted()
        var embs: [Float] = [], keep: [Float] = []; embs.reserveCapacity(Self.store * w); keep.reserveCapacity(Self.store * s)
        for i in 0..<Self.store {
            let f = i < best.count ? best[i] % (n + 1) : n
            if f < n { embs += kept[(f * w)..<((f + 1) * w)]; keep += odds[(f * s)..<((f + 1) * s)] } else { embs += hush; keep += [Float](repeating: 0, count: s) }
        }
        kept = embs; keptOdds = keep; pressed = true
    }
}

/// 소리를 10ms 마다 128칸의 높낮이로 바꾼다 (NeMo 방식: 앞 소리 빼기 0.97, 창 25ms, Slaney 멜, log).
final class Mel128 {
    static let bins = 128
    private static let size = 512, length = 400, shift = 160
    private let window: [Float], bank: [Float], fft = vDSP_create_fftsetup(9, FFTRadix(kFFTRadix2))!
    deinit { vDSP_destroy_fftsetup(fft) }

    init() {
        window = (0..<Self.length).map { Float(0.5 - 0.5 * cos(2 * Double.pi * Double($0) / Double(Self.length - 1))) }
        func hertz(_ m: Double) -> Double { m < 15 ? m * 200 / 3 : 1000 * exp((m - 15) * log(6.4) / 27) }
        let top = 15 + log(8.0) * 27 / log(6.4), at = (0..<(Self.bins + 2)).map { hertz(top * Double($0) / Double(Self.bins + 1)) }
        var b = [Float](repeating: 0, count: 257 * Self.bins)
        for i in 0..<Self.bins {
            for k in 0..<257 {
                let f = Double(k) * 16000 / 512, v = min((f - at[i]) / (at[i + 1] - at[i]), (at[i + 2] - f) / (at[i + 2] - at[i + 1]))
                if v > 0 { b[k * Self.bins + i] = Float(v * 2 / (at[i + 2] - at[i])) }
            }
        }
        bank = b
    }
    /// 소리 길이에서 나오는 칸 수
    static func count(_ samples: Int) -> Int { samples > 0 ? 1 + (samples + size - length) / shift : 0 }

    func run(_ x: [Float], _ frames: Range<Int>) -> [Float] {
        let n = frames.count, half = Self.length / 2
        var power = [Float](repeating: 0, count: n * 257), re = [Float](repeating: 0, count: 256), im = re, part = [Float](repeating: 0, count: Self.size)
        for (row, f) in frames.enumerated() {
            let from = f * Self.shift - half
            for i in 0..<Self.length {
                let p = from + i
                part[i] = p < 0 || p >= x.count ? 0 : (x[p] - (p > 0 ? 0.97 * x[p - 1] : 0)) * window[i]
            }
            re.withUnsafeMutableBufferPointer { r in im.withUnsafeMutableBufferPointer { m in
                var z = DSPSplitComplex(realp: r.baseAddress!, imagp: m.baseAddress!)
                part.withUnsafeBytes { vDSP_ctoz($0.bindMemory(to: DSPComplex.self).baseAddress!, 2, &z, 1, 256) }
                vDSP_fft_zrip(fft, &z, 1, 9, FFTDirection(FFT_FORWARD))
                let a = r[0], b = m[0]; m[0] = 0
                power.withUnsafeMutableBufferPointer { vDSP_zvmags(&z, 1, $0.baseAddress! + row * 257, 1, 256); $0[row * 257] = a * a; $0[row * 257 + 256] = b * b }
            } }
        }
        power = vDSP.divide(power, 4)       // vDSP 는 두 배로 돌려준다
        var out = [Float](repeating: 0, count: n * Self.bins)
        vDSP_mmul(power, 1, bank, 1, &out, 1, vDSP_Length(n), vDSP_Length(Self.bins), 257)
        return vForce.log(vDSP.add(powf(2, -24), out))
    }
}
