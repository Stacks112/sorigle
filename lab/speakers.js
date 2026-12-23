// 소리글 웹판 — 말한 사람 나누기의 계산 부분 (순수 함수, self.SorigulSpk)
// 모델 두 개를 씁니다. 불러오고 돌리는 일은 spk-worker.js 가 하고, 여기는 그 앞뒤 계산만 합니다.
//  1) 말소리 조각 모델 (pyannote segmentation 3.0, MIT): 10초 창마다 '그 창 안의 사람 1·2·3' 이 언제 말하는지 알려 줍니다.
//  2) 목소리 지문 모델 (WeSpeaker ResNet34-LM, CC-BY-4.0): 한 사람이 말한 소리에서 256칸짜리 지문을 뽑습니다.
// 설치판(sherpa-onnx)과 같은 두 모델이지만, 브라우저는 느리므로 창을 덜 겹치고 지문을 덜 뽑습니다.
// 흐름: 창마다 사람 찾기 → 사람마다 지문 → 지문을 묶어 '전체에서 몇 번 사람'인지 정하기 → 시간 줄에 다시 펼치기.
(function (root) {
  "use strict";

  var SR = 16000;
  var WIN = 160000;          // 10초
  var HOP = 270;             // 조각 모델의 한 칸 (약 17ms)
  var RF = 991;              // 한 칸이 보는 소리 길이
  // 7가지 답: 아무도 없음, 1, 2, 3, 1+2, 1+3, 2+3
  var POWERSET = [[], [0], [1], [2], [0, 1], [0, 2], [1, 2]];

  // ------------------------------------------------------------------ FFT (2의 거듭제곱 길이)
  function makeFft(n) {
    var bits = Math.round(Math.log(n) / Math.LN2), rev = new Uint32Array(n), cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
    for (var i = 0; i < n; i++) { var r = 0; for (var b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); rev[i] = r; }
    for (var k = 0; k < n / 2; k++) { cos[k] = Math.cos(2 * Math.PI * k / n); sin[k] = Math.sin(2 * Math.PI * k / n); }
    return function (re, im) {
      for (var i = 0; i < n; i++) { var j = rev[i]; if (j > i) { var t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
      for (var size = 2; size <= n; size <<= 1) {
        var half = size >> 1, step = n / size;
        for (var s = 0; s < n; s += size) {
          for (var p = 0, q = 0; p < half; p++, q += step) {
            var a = s + p, c = a + half;
            var xr = re[c] * cos[q] + im[c] * sin[q], xi = im[c] * cos[q] - re[c] * sin[q];
            re[c] = re[a] - xr; im[c] = im[a] - xi; re[a] += xr; im[a] += xi;
          }
        }
      }
    };
  }

  // ------------------------------------------------------------------ 소리 → 특징 (Kaldi 방식 fbank 80칸, 평균 빼기)
  var FB = null;
  function fbankTables() {
    if (FB) return FB;
    var nfft = 512, flen = 400, bins = 80, low = 20, high = SR / 2;
    var mel = function (f) { return 1127 * Math.log(1 + f / 700); };
    var mlo = mel(low), delta = (mel(high) - mlo) / (bins + 1);
    var filters = [];
    for (var b = 0; b < bins; b++) {
      var left = mlo + b * delta, center = left + delta, right = center + delta, first = -1, w = [];
      for (var k = 0; k < nfft / 2; k++) {
        var m = mel(k * SR / nfft);
        if (m > left && m < right) { if (first < 0) first = k; w.push(m <= center ? (m - left) / (center - left) : (right - m) / (right - center)); }
      }
      filters.push({ first: Math.max(first, 0), w: Float64Array.from(w) });
    }
    var win = new Float64Array(flen);
    for (var i = 0; i < flen; i++) win[i] = 0.54 - 0.46 * Math.cos(2 * Math.PI * i / (flen - 1));
    FB = { nfft: nfft, flen: flen, shift: 160, bins: bins, filters: filters, win: win, fft: makeFft(nfft) };
    return FB;
  }

  /** samples: Float32Array (-1..1). 돌려주는 값: { data: Float32Array(frames*80), frames } — 평균을 뺀 값. */
  function fbank(samples) {
    var T = fbankTables(), n = samples.length;
    var frames = n < T.flen ? 0 : 1 + Math.floor((n - T.flen) / T.shift);
    var out = new Float32Array(frames * T.bins);
    var re = new Float64Array(T.nfft), im = new Float64Array(T.nfft), mean = new Float64Array(T.bins);
    for (var f = 0; f < frames; f++) {
      var off = f * T.shift, dc = 0, i;
      for (i = 0; i < T.flen; i++) dc += samples[off + i];
      dc = dc / T.flen * 32768;
      for (i = T.flen - 1; i > 0; i--) re[i] = (samples[off + i] * 32768 - dc) - 0.97 * (samples[off + i - 1] * 32768 - dc);
      re[0] = (samples[off] * 32768 - dc) * (1 - 0.97);
      for (i = 0; i < T.flen; i++) { re[i] *= T.win[i]; im[i] = 0; }
      for (i = T.flen; i < T.nfft; i++) { re[i] = 0; im[i] = 0; }
      T.fft(re, im);
      for (i = 0; i < T.nfft / 2; i++) re[i] = re[i] * re[i] + im[i] * im[i];
      for (var b = 0; b < T.bins; b++) {
        var flt = T.filters[b], e = 0;
        for (var k = 0; k < flt.w.length; k++) e += flt.w[k] * re[flt.first + k];
        var v = Math.log(e < 1.1920929e-7 ? 1.1920929e-7 : e);
        out[f * T.bins + b] = v; mean[b] += v;
      }
    }
    if (frames) for (var b2 = 0; b2 < T.bins; b2++) { var m = mean[b2] / frames; for (var f2 = 0; f2 < frames; f2++) out[f2 * T.bins + b2] -= m; }
    return { data: out, frames: frames, mels: T.bins };
  }

  // ------------------------------------------------------------------ 창 하나의 답 읽기
  /** logits: Float32Array(frames*7). 돌려주는 값: 사람 3명 각각의 { active: Uint8Array, solo: Uint8Array } */
  function readWindow(logits, frames) {
    var sp = [0, 1, 2].map(function () { return { active: new Uint8Array(frames), solo: new Uint8Array(frames), nActive: 0, nSolo: 0 }; });
    for (var f = 0; f < frames; f++) {
      var best = 0, bv = -Infinity;
      for (var c = 0; c < 7; c++) { var v = logits[f * 7 + c]; if (v > bv) { bv = v; best = c; } }
      var who = POWERSET[best];
      for (var j = 0; j < who.length; j++) {
        sp[who[j]].active[f] = 1; sp[who[j]].nActive++;
        if (who.length === 1) { sp[who[j]].solo[f] = 1; sp[who[j]].nSolo++; }
      }
    }
    return sp;
  }

  /** 표시된 칸(mask)의 소리만 이어 붙입니다. 길이는 maxSamples 까지. 가장 긴 덩어리부터 씁니다. */
  function gather(win, mask, frames, maxSamples) {
    var runs = [], f = 0;
    while (f < frames) {
      if (!mask[f]) { f++; continue; }
      var s = f; while (f < frames && mask[f]) f++;
      runs.push([s, f]);
    }
    runs.sort(function (a, b) { return (b[1] - b[0]) - (a[1] - a[0]); });
    var picked = [], total = 0;
    for (var i = 0; i < runs.length && total < maxSamples; i++) {
      var a = Math.min(win.length, runs[i][0] * HOP), b = Math.min(win.length, runs[i][1] * HOP + (RF - HOP));
      if (b - a > maxSamples - total) b = a + (maxSamples - total);
      if (b > a) { picked.push([a, b]); total += b - a; }
    }
    picked.sort(function (x, y) { return x[0] - y[0]; });
    var out = new Float32Array(total), o = 0;
    for (var k = 0; k < picked.length; k++) { out.set(win.subarray(picked[k][0], picked[k][1]), o); o += picked[k][1] - picked[k][0]; }
    return out;
  }

  function normalize(v) {
    var s = 0, i; for (i = 0; i < v.length; i++) s += v[i] * v[i];
    s = Math.sqrt(s) || 1;
    var o = new Float32Array(v.length); for (i = 0; i < v.length; i++) o[i] = v[i] / s;
    return o;
  }
  function dot(a, b) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

  // ------------------------------------------------------------------ 지문 묶기 (평균 연결, 코사인 거리)
  /**
   * embs: 길이를 1로 맞춘 지문들, weights: 각 지문의 무게(말한 길이).
   * opts: { count } 면 그 수로, 아니면 { threshold } (거리 = 1 - 코사인) 를 넘지 않는 동안 합칩니다.
   * opts.adapt 가 있으면({ ratio, cap, minMembers }) 그 뒤에 한 번 더 봅니다: 울림이 많은 녹음은 한 사람의 지문끼리도
   * 멀리 흩어져서 한 사람이 둘로 갈리기 쉽습니다. 그래서 두 묶음이 저마다 넉넉히 크고, 둘 사이 거리가
   * "더 촘촘한 쪽 묶음 안의 흩어짐 × ratio" 와 cap 을 모두 넘지 않으면 같은 사람으로 보고 합칩니다.
   * 깨끗한 녹음은 묶음 안이 촘촘해서 이 단계에서 달라지는 것이 없습니다.
   * 돌려주는 값: 지문마다 묶음 번호(0부터).
   */
  function cluster(embs, weights, opts) {
    var n = embs.length, i, j;
    if (!n) return [];
    var want = opts && opts.count > 0 ? Math.min(opts.count, n) : 0, thr = opts && opts.threshold != null ? opts.threshold : 0.5;
    var D = new Float32Array(n * n), size = new Float64Array(n), alive = new Uint8Array(n), parent = new Int32Array(n);
    for (i = 0; i < n; i++) { size[i] = Math.max(1e-3, weights ? weights[i] : 1); alive[i] = 1; parent[i] = i; }
    for (i = 0; i < n; i++) for (j = i + 1; j < n; j++) { var d = 1 - dot(embs[i], embs[j]); D[i * n + j] = d; D[j * n + i] = d; }
    // 묶음 안의 흩어짐: 묶음 안 지문 둘씩의 거리를 무게로 고르게 낸 값 (inS / inP)
    var inS = new Float64Array(n), inP = new Float64Array(n), members = new Int32Array(n);
    for (i = 0; i < n; i++) members[i] = 1;
    function join(bi, bj) {
      var si = size[bi], sj = size[bj], d = D[bi * n + bj];
      for (var k = 0; k < n; k++) {
        if (!alive[k] || k === bi || k === bj) continue;
        var nd = (D[bi * n + k] * si + D[bj * n + k] * sj) / (si + sj);
        D[bi * n + k] = nd; D[k * n + bi] = nd;
      }
      inS[bi] += inS[bj] + si * sj * d; inP[bi] += inP[bj] + si * sj; members[bi] += members[bj];
      size[bi] = si + sj; alive[bj] = 0; parent[bj] = bi;
    }
    var left = n;
    while (left > Math.max(1, want)) {
      var bi = -1, bj = -1, bd = Infinity;
      for (i = 0; i < n; i++) {
        if (!alive[i]) continue;
        for (j = i + 1; j < n; j++) if (alive[j] && D[i * n + j] < bd) { bd = D[i * n + j]; bi = i; bj = j; }
      }
      if (bi < 0 || (!want && bd > thr)) break;
      join(bi, bj); left--;
    }
    var ad = !want && opts && opts.adapt;
    if (ad) {
      var ratio = ad.ratio || 1.6, cap = ad.cap || 0.72, minM = ad.minMembers || 5;
      while (left > 1) {
        var ai = -1, aj = -1, adist = Infinity;
        for (i = 0; i < n; i++) {
          if (!alive[i] || members[i] < minM) continue;
          for (j = i + 1; j < n; j++) {
            if (!alive[j] || members[j] < minM) continue;
            var dd = D[i * n + j];
            if (dd >= adist || dd > cap) continue;
            var tight = Math.min(inS[i] / inP[i], inS[j] / inP[j]);
            if (dd <= tight * ratio) { adist = dd; ai = i; aj = j; }
          }
        }
        if (ai < 0) break;
        join(ai, aj); left--;
      }
    }
    var ids = {}, next = 0, out = new Array(n);
    for (i = 0; i < n; i++) { var r = i; while (parent[r] !== r) r = parent[r]; if (!(r in ids)) ids[r] = next++; out[i] = ids[r]; }
    return out;
  }

  // 한 사람이 둘로 갈린 묶음을 다시 합칠 때의 기준 (cluster 의 설명을 보세요)
  var ADAPT = { ratio: 1.6, cap: 0.72, minMembers: 5 };

  function centroids(embs, weights, labels, k) {
    var dim = embs[0].length, sums = [], i;
    for (i = 0; i < k; i++) sums.push(new Float32Array(dim));
    for (i = 0; i < embs.length; i++) { var s = sums[labels[i]], w = weights[i]; for (var d = 0; d < dim; d++) s[d] += embs[i][d] * w; }
    return sums.map(normalize);
  }

  /**
   * 말한 사람 나누기.
   * models: { segment(Float32Array(160000)) → Promise<{data, frames}>, embed(Float32Array feats, frames) → Promise<Float32Array> }
   * opts: { speakers(0 = 스스로), step(창을 옮기는 길이, 표본), maxEmbSec, threshold, onProgress(0..1), cancelled() }
   * 돌려주는 값: { turns: [[시작초, 끝초, 사람번호]], speakers: 사람 수 }
   */
  async function diarize(models, audio, opts) {
    opts = opts || {};
    var step = opts.step || 80000, maxEmb = Math.round((opts.maxEmbSec || 6) * SR), minSolo = Math.round(0.8 * SR / HOP), minAny = Math.round(1.6 * SR / HOP);
    var total = audio.length, nWin = Math.max(1, Math.ceil(Math.max(0, total - WIN) / step) + 1);
    var gFrames = Math.ceil(total / HOP) + 1;
    var items = [];          // { win, local, emb, dur, active(Uint8Array), frames }
    for (var w = 0; w < nWin; w++) {
      if (opts.cancelled && opts.cancelled()) return null;
      var start = w * step, buf = new Float32Array(WIN);
      buf.set(audio.subarray(start, Math.min(total, start + WIN)));
      var seg = await models.segment(buf);
      var frames = seg.frames, validFrames = Math.min(frames, Math.ceil((Math.min(total, start + WIN) - start) / HOP));
      var sp = readWindow(seg.data, frames);
      for (var l = 0; l < 3; l++) {
        var one = sp[l];
        if (validFrames < frames) for (var z = validFrames; z < frames; z++) { if (one.active[z]) { one.active[z] = 0; one.nActive--; } if (one.solo[z]) { one.solo[z] = 0; one.nSolo--; } }
        if (one.nActive <= 0) continue;
        var item = { win: w, local: l, start: start, active: one.active, frames: frames, dur: one.nActive * HOP / SR, emb: null, label: -1 };
        var mask = one.nSolo >= minSolo ? one.solo : (one.nActive >= minAny ? one.active : null);
        if (mask) {
          var samples = gather(buf, mask, frames, maxEmb), fb = fbank(samples);
          if (fb.frames >= 40) {
            if (opts.cancelled && opts.cancelled()) return null;
            item.emb = normalize(await models.embed(fb.data, fb.frames));
            item.weight = Math.min(samples.length / SR, 6);
          }
        }
        items.push(item);
      }
      if (opts.onProgress) opts.onProgress((w + 1) / nWin * 0.97);
    }
    var strong = items.filter(function (it) { return it.emb; });
    if (!strong.length) return { turns: [], speakers: 0, voices: [] };
    // 묶을 지문이 너무 많으면 긴 것부터 고르고, 나머지는 가까운 묶음에 붙입니다.
    var CAP = 700, core = strong;
    if (strong.length > CAP) core = strong.slice().sort(function (a, b) { return b.weight - a.weight; }).slice(0, CAP);
    var want = opts.speakers > 0 ? opts.speakers : 0;
    var labels = cluster(core.map(function (it) { return it.emb; }), core.map(function (it) { return it.weight; }),
      want ? { count: want } : { threshold: opts.threshold != null ? opts.threshold : 0.55, adapt: opts.adapt === false ? null : (opts.adapt || ADAPT) });
    var k = 0; labels.forEach(function (x) { if (x + 1 > k) k = x + 1; });
    var cents = centroids(core.map(function (it) { return it.emb; }), core.map(function (it) { return it.weight; }), labels, k);
    if (!want && k > 1) {
      // 아주 조금만 말한 묶음은 따로 한 사람으로 치지 않고 가장 가까운 묶음에 붙입니다.
      var sum = new Float64Array(k), all = 0;
      core.forEach(function (it, i) { sum[labels[i]] += it.weight; all += it.weight; });
      var keep = []; for (var c = 0; c < k; c++) if (sum[c] >= Math.max(Math.min(4, all * 0.1), all * 0.015)) keep.push(c);
      if (keep.length && keep.length < k) { cents = keep.map(function (c) { return cents[c]; }); k = keep.length; }
    }
    strong.forEach(function (it) {
      var best = 0, bv = -Infinity;
      for (var c = 0; c < k; c++) { var v = dot(it.emb, cents[c]); if (v > bv) { bv = v; best = c; } }
      it.label = best;
    });
    // 시간 줄에 펼치기: 칸마다 가장 많은 표를 받은 사람
    var votes = []; for (var c2 = 0; c2 < k; c2++) votes.push(new Uint16Array(gFrames));
    strong.forEach(function (it) {
      var base = Math.round(it.start / HOP), v = votes[it.label];
      for (var f = 0; f < it.frames; f++) if (it.active[f] && base + f < gFrames) v[base + f]++;
    });
    var line = new Int16Array(gFrames), prev = -1;
    for (var g = 0; g < gFrames; g++) {
      var bestC = -1, bestV = 0;
      for (var c3 = 0; c3 < k; c3++) { var vv = votes[c3][g]; if (vv > bestV || (vv === bestV && vv > 0 && c3 === prev)) { bestV = vv; bestC = c3; } }
      line[g] = bestC; if (bestC >= 0) prev = bestC;
    }
    var turns = smooth(line, total);
    // 사람 번호는 처음 말한 차례대로
    var order = {}, nSpk = 0;
    turns.forEach(function (t) { if (!(t[2] in order)) order[t[2]] = nSpk++; t[2] = order[t[2]]; });
    // 목소리 기억하기: 사람마다의 목소리 중심(길이 1)을 사람 번호 자리에 둡니다
    var voices = [];
    for (var c4 in order) voices[order[c4]] = Array.from(cents[c4]);
    if (opts.onProgress) opts.onProgress(1);
    return { turns: turns, speakers: nSpk, voices: voices };
  }

  /** 칸마다의 사람 번호(-1 = 말 없음) → [[시작, 끝, 사람]]. 0.3초보다 짧은 조각은 버리고, 같은 사람의 0.5초 안쪽 틈은 잇습니다. */
  function smooth(line, totalSamples) {
    var runs = [], n = line.length, g = 0, sec = HOP / SR, off = (RF - HOP) / 2 / SR, dur = totalSamples / SR;
    while (g < n) {
      if (line[g] < 0) { g++; continue; }
      var s = g, c = line[g]; while (g < n && line[g] === c) g++;
      runs.push([s * sec + off, g * sec + off, c]);
    }
    runs = runs.filter(function (r) { return r[1] - r[0] >= 0.3; });
    var out = [];
    runs.forEach(function (r) {
      var last = out[out.length - 1];
      if (last && last[2] === r[2] && r[0] - last[1] <= 0.5) last[1] = r[1];
      else out.push(r.slice());
    });
    return out.map(function (r) { return [Math.round(Math.max(0, r[0]) * 100) / 100, Math.round(Math.min(dur, r[1]) * 100) / 100, r[2]]; })
      .filter(function (r) { return r[1] > r[0]; });
  }

  root.SorigulSpk = {
    SR: SR, WIN: WIN, HOP: HOP, POWERSET: POWERSET,
    SEG_MODEL: "onnx-community/pyannote-segmentation-3.0",
    EMB_REPO: "Wespeaker/wespeaker-voxceleb-resnet34-LM", EMB_FILE: "voxceleb_resnet34_LM", EMB_MB: 27, SEG_MB: 6,
    // 목소리 벡터를 만든 방식의 이름. 다른 이름의 벡터와는 견주지 않습니다 (설치판과도 따로). 만드는 방식을 바꾸면 v 를 올립니다.
    VOICE_MODEL: "web/wespeaker-voxceleb-resnet34-LM/window-centroid/v1",
    fbank: fbank, readWindow: readWindow, gather: gather, normalize: normalize, cluster: cluster, smooth: smooth, diarize: diarize
  };
})(typeof self !== "undefined" ? self : globalThis);
