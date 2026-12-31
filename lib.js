/*
 * 소리글 웹 시험판 — 화면과 시험이 같이 쓰는 순수 함수 모음.
 * 브라우저에서는 <script src="lib.js"> 로 읽어서 window.SorigulLib 로 쓰고,
 * Node 에서는 require("./lib.js") 로 씁니다. DOM 이나 네트워크를 건드리지 않습니다.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SorigulLib = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // 받아쓰기 도구와 모델 (2026-12 에 공식 자료로 확인한 값. README 참고)
  // ---------------------------------------------------------------------------
  var TJS_VERSION = "4.3.2";
  var TJS_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@" + TJS_VERSION;
  var SAMPLE_RATE = 16000;

  // 크기는 Hugging Face 모델 페이지의 onnx/ 폴더에 보이는 파일 크기를 더한 대략값입니다.
  var LEVELS = {
    fast: {
      key: "fast", label: "빠르게", model: "onnx-community/whisper-base",
      desc: "가장 가볍고 빨라요. 말이 또렷한 녹음에 알맞아요.",
      gpu: { device: "webgpu", dtype: { encoder_model: "fp32", decoder_model_merged: "q4" }, sizeMB: 210 },
      cpu: { device: "wasm", dtype: "q8", sizeMB: 80 }
    },
    normal: {
      key: "normal", label: "보통", model: "onnx-community/whisper-small",
      desc: "속도와 정확도의 중간이에요. 짧고 또렷한 녹음에 알맞아요.",
      gpu: { device: "webgpu", dtype: { encoder_model: "fp32", decoder_model_merged: "q4" }, sizeMB: 590 },
      cpu: { device: "wasm", dtype: "q8", sizeMB: 250 }
    },
    accurate: {
      key: "accurate", label: "정확하게", model: "onnx-community/whisper-large-v3-turbo",
      desc: "가장 정확해요. 회의 녹음에 권해요. 무겁고, 그래픽 가속이 있어야 해요.",
      gpu: { device: "webgpu", dtype: { encoder_model: "fp16", decoder_model_merged: "q4" }, sizeMB: 1600, needsF16: true },
      cpu: null
    },
    // Whisper 가 아닌 다른 공개 모델 (Cohere Transcribe 2 Nano 를 브라우저용으로 바꿔 둔 공개 버전, Apache 2.0).
    // 그래픽 가속이 있는 기기에서는 새 받아쓰기의 기본 엔진입니다 (아래 defaultQuality).
    // 받아쓰기 도구 4.3.2 는 이 모델 종류를 몰라서, 일꾼이 그래프 두 개를 직접 돌립니다 (아래 COHERE, worker.js).
    // cpuFirst: tryGpu 를 주지 않으면 그래픽 가속이 있어도 CPU(wasm) 로 돌립니다. 화면(backend.js)은 tryGpu 를 줘서 그래픽 가속을 먼저 씁니다.
    // 낱말 시각이 없어서 문장 시각은 조각(30초 이하) 안에서 글자 수대로 나눈 어림값입니다.
    cohere: {
      key: "cohere", label: "Cohere", model: "kaptionai/cohere-transcribe-2-nano-web", engine: "cohere",
      desc: "회의 녹음에 권해요. 문장 시각은 어림값이에요.",
      gpu: { device: "webgpu", dtype: "q4", sizeMB: 350 },
      cpu: { device: "wasm", dtype: "q4", sizeMB: 350 },
      cpuFirst: true,
      wasmDtype: "q4"
    }
  };
  var LEVEL_KEYS = ["fast", "normal", "accurate", "cohere"];

  /**
   * 새 받아쓰기 창에서 처음 골라 둘 엔진 (화면의 quality 값: "accurate" | "fast" | "cohere").
   * 그래픽 가속이 있으면 Cohere, 없으면 예전처럼 "accurate" 입니다 (Cohere 는 CPU 로는 녹음 길이만큼 걸립니다).
   */
  var QUALITY_SET = 2;
  function defaultQuality(gpu) { return gpu && gpu.ok ? "cohere" : "accurate"; }
  /**
   * 기억해 둔 선택(opts = {quality, qset})과 기기를 보고 고를 엔진.
   * 기본이 Cohere 로 바뀌기 전에 저장된 선택(qset 이 없음)은 그래픽 가속이 있는 기기에서 한 번 새 기본으로 바꿉니다.
   * 그 뒤에 직접 고른 값(qset 이 QUALITY_SET)은 그대로 따릅니다.
   * 클라우드 AI(녹음의 소리를 구글로 보냄)는 직접 고른 것을 기억해 둔 때이고 지금 키가 있을 때(cloud)만입니다. 기본이 되는 일은 없습니다.
   */
  function pickQuality(opts, gpu, cloud) {
    if (cloud === true && opts && opts.quality === "cloud") return "cloud";
    var q = opts && opts.quality, known = q === "fast" || q === "accurate" || q === "cohere";
    if (known && (opts.qset === QUALITY_SET || !(gpu && gpu.ok))) return q;
    return defaultQuality(gpu);
  }

  /**
   * 이 PC 에서 그 정확도를 어떻게 돌릴지. gpu = {ok, f16}, opts = {tryGpu}
   * 돌려주는 값: { level, model, engine("whisper"|"cohere"), device, dtype, sizeMB, wasmDtype } 또는 쓸 수 없으면 null.
   * wasmDtype 은 그래픽 가속이 실패해서 CPU 로 바꿀 때 쓰는 형식입니다.
   */
  function levelPlan(levelKey, gpu, opts) {
    var lv = Object.prototype.hasOwnProperty.call(LEVELS, levelKey) ? LEVELS[levelKey] : null;
    if (!lv) return null;
    var hasGpu = !!(gpu && gpu.ok), f16 = hasGpu && !!gpu.f16;
    var pick = null;
    // cpuFirst 인 것은 opts.tryGpu 를 줄 때만 그래픽 가속으로 돌립니다.
    if (lv.cpuFirst && !(opts && opts.tryGpu)) pick = lv.cpu;
    else if (hasGpu && (!lv.gpu.needsF16 || f16)) pick = lv.gpu;
    else if (hasGpu && lv.gpuNoF16) pick = lv.gpuNoF16;
    else pick = lv.cpu;
    if (!pick) return null;
    return { level: lv.key, model: lv.model, engine: lv.engine || "whisper", device: pick.device, dtype: pick.dtype, sizeMB: pick.sizeMB, wasmDtype: lv.wasmDtype || "q8" };
  }

  function sizeText(mb) {
    if (mb >= 1000) return "약 " + (Math.round(mb / 100) / 10) + "GB";
    return "약 " + Math.round(mb) + "MB";
  }

  // ---------------------------------------------------------------------------
  // 소리 다루기
  // ---------------------------------------------------------------------------
  /** 여러 채널(Float32Array 배열)을 한 채널로 섞어 새 Float32Array 로 돌려줍니다. */
  function mixDown(channels) {
    if (!channels || !channels.length) return new Float32Array(0);
    var n = channels[0].length, k = channels.length;
    var out = new Float32Array(n);
    if (k === 1) { out.set(channels[0]); return out; }
    for (var c = 0; c < k; c++) {
      var ch = channels[c];
      for (var i = 0; i < n; i++) out[i] += ch[i];
    }
    var inv = 1 / k;
    for (var j = 0; j < n; j++) out[j] *= inv;
    return out;
  }

  // 멀리서 작게 말한 소리 키우기. 한 조각 안에 큰 목소리와 작은 목소리가 섞이면 받아쓰기 모델이 작은 쪽을 흘려버립니다.
  // 그래서 조각마다, 말소리가 있는데 작은 곳만 큰 목소리 크기에 가깝게 키웁니다. 바닥 잡음뿐인 곳은 그대로 둡니다.
  var LEVEL = {
    hopSec: 0.05,    // 소리 크기를 재는 칸
    reachSec: 0.5,   // 크기를 이만큼 앞뒤로 넓혀 봄 (낱말 사이에서 출렁이지 않게)
    maxGain: 8,      // 가장 많이 키워도 8배
    floorPct: 0.1,   // 조각에서 가장 조용한 10% 칸을 바닥 잡음으로 봄
    targetPct: 0.9,  // 조각에서 큰 쪽 90% 자리의 크기를 큰 목소리 크기로 봄
    liftFrom: 2,     // 바닥 잡음의 2배부터 키우기 시작해서
    liftFull: 4,     // 4배부터는 다 키움
    minSpeechSec: 2  // 조각에 또렷한 말소리가 이만큼은 있어야 키움 (말이 없는 조각의 잡음을 키우면 받아쓰기가 헛돌아서)
  };

  /** 작은 말소리를 키운 새 소리를 돌려줍니다 (길이는 그대로, 원래 소리는 건드리지 않음). */
  function evenLoudness(samples, sampleRate) {
    var x = samples || new Float32Array(0), sr = sampleRate || SAMPLE_RATE;
    var hop = Math.max(1, Math.round(LEVEL.hopSec * sr)), n = Math.ceil(x.length / hop);
    var y = new Float32Array(x.length);
    if (n < 4) { y.set(x); return y; }
    var i, j, level = new Float32Array(n);
    for (i = 0; i < n; i++) {
      var a = i * hop, b = Math.min(x.length, a + hop), sum = 0;
      for (j = a; j < b; j++) sum += x[j] * x[j];
      level[i] = Math.sqrt(sum / Math.max(1, b - a));
    }
    var R = Math.max(1, Math.round(LEVEL.reachSec / LEVEL.hopSec)), peak = new Float32Array(n), env = new Float32Array(n);
    for (i = 0; i < n; i++) { var m = 0; for (j = Math.max(0, i - R); j <= Math.min(n - 1, i + R); j++) if (level[j] > m) m = level[j]; peak[i] = m; }
    for (i = 0; i < n; i++) { var s = 0, c = 0; for (j = Math.max(0, i - R); j <= Math.min(n - 1, i + R); j++) { s += peak[j]; c++; } env[i] = s / c; }
    var byLevel = Float32Array.from(level).sort(), byEnv = Float32Array.from(env).sort();
    var floor = Math.max(1e-5, byLevel[Math.floor(n * LEVEL.floorPct)]), target = byEnv[Math.min(n - 1, Math.floor(n * LEVEL.targetPct))];
    var gain = new Float32Array(n);
    for (i = 0; i < n; i++) {
      var want = Math.min(LEVEL.maxGain, Math.max(1, target / Math.max(env[i], 1e-6)));
      var k = Math.min(1, Math.max(0, (env[i] / floor - LEVEL.liftFrom) / (LEVEL.liftFull - LEVEL.liftFrom)));
      gain[i] = 1 + (want - 1) * k;
    }
    for (j = 0; j < x.length; j++) {
      var p = j / hop - 0.5, i0 = Math.max(0, Math.min(n - 1, Math.floor(p))), i1 = Math.min(n - 1, i0 + 1), f = Math.max(0, Math.min(1, p - i0));
      var v = x[j] * (gain[i0] * (1 - f) + gain[i1] * f);
      y[j] = v > 1 ? 1 : v < -1 ? -1 : v;
    }
    return y;
  }

  // 조각 전체가 작게 녹음된 경우(마이크에서 먼 사람만 말한 조각): 말소리 찾기가 말을 못 알아봐 통째로 건너뛰는 일이 있습니다.
  // 그런 조각은 소리를 통째로 키운 뒤 말소리를 다시 찾아보고, 그때 말이 넉넉히 잡히면 키운 소리로 받아씁니다.
  var RESCUE = {
    target: 0.08,     // 조각에서 큰 쪽 90% 자리의 크기를 이만큼으로 맞춤
    maxGain: 30,      // 30배로도 모자랄 만큼 조용한 조각은 말이 아니라 바닥 잡음으로 보고 그대로 둠
    minGain: 1.5,     // 이보다 덜 키워도 되는 조각은 이미 충분히 큰 것이라 그대로 둠
    minSpeechSec: 3   // 키운 소리에서 말소리가 이만큼은 잡혀야 받아씀 (잡음만 있는 조각을 받아쓰지 않게)
  };
  /** 조각을 통째로 키운 새 소리와 키운 배수를 돌려줍니다. 키울 필요가 없으면 null. */
  function liftQuiet(samples, sampleRate) {
    var x = samples || new Float32Array(0), sr = sampleRate || SAMPLE_RATE;
    var hop = Math.max(1, Math.round(LEVEL.hopSec * sr)), n = Math.floor(x.length / hop);
    if (n < 4) return null;
    var level = new Float32Array(n), i, j;
    for (i = 0; i < n; i++) {
      var sum = 0;
      for (j = i * hop; j < (i + 1) * hop; j++) sum += x[j] * x[j];
      level[i] = Math.sqrt(sum / hop);
    }
    level.sort();
    var ref = level[Math.min(n - 1, Math.floor(n * LEVEL.targetPct))];
    if (!(ref > 1e-5)) return null;
    var gain = RESCUE.target / ref;
    if (gain < RESCUE.minGain || gain > RESCUE.maxGain) return null;
    var y = new Float32Array(x.length);
    for (j = 0; j < x.length; j++) { var v = x[j] * gain; y[j] = v > 1 ? 1 : v < -1 ? -1 : v; }
    return { samples: y, gain: Math.round(gain * 100) / 100, ref: ref };
  }

  function rms(samples, from, to) {
    from = Math.max(0, from | 0); to = Math.min(samples.length, to | 0);
    if (to <= from) return 0;
    var s = 0;
    for (var i = from; i < to; i++) { var v = samples[i]; s += v * v; }
    return Math.sqrt(s / (to - from));
  }

  /**
   * 긴 소리를 30초 이하 조각으로 나눕니다.
   * 20~30초 사이에서 가장 조용한 0.2초 자리(소리 세기 RMS 가 가장 낮은 곳)의 가운데를 자릅니다.
   * 조각 안에 0.2초 단위로 재서 한 번도 silenceRms 를 넘지 않으면 silent=true (받아쓰지 않음).
   * 돌려주는 값: [{start, end, startSec, endSec, silent}] (start/end 는 표본 번호, end 는 포함하지 않음)
   */
  function planWindows(samples, opts) {
    opts = opts || {};
    var sr = opts.sampleRate || SAMPLE_RATE;
    var maxS = Math.round((opts.maxSec || 30) * sr);
    var minS = Math.round((opts.minSec || 20) * sr);
    var frame = Math.max(1, Math.round((opts.frameSec || 0.2) * sr));
    var hop = Math.max(1, Math.round(frame / 2));
    var silence = opts.silenceRms == null ? 0.003 : opts.silenceRms;
    var total = samples.length;
    var out = [];
    var pos = 0;
    while (pos < total) {
      var end;
      if (total - pos <= maxS) {
        end = total;
      } else {
        var best = -1, bestE = Infinity;
        for (var f = pos + minS; f + frame <= pos + maxS; f += hop) {
          var e = rms(samples, f, f + frame);
          if (e < bestE) { bestE = e; best = f; }
        }
        end = best < 0 ? pos + maxS : best + Math.floor(frame / 2);
        if (end > pos + maxS) end = pos + maxS;
        if (end <= pos) end = Math.min(total, pos + maxS);
      }
      var loud = 0;
      for (var g = pos; g < end; g += frame) {
        var r = rms(samples, g, Math.min(end, g + frame));
        if (r > loud) loud = r;
        if (loud >= silence) break;
      }
      out.push({ start: pos, end: end, startSec: pos / sr, endSec: end / sr, silent: loud < silence });
      pos = end;
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // 시각 고치기, 헛소리 거르기
  // ---------------------------------------------------------------------------
  function num(v) { return typeof v === "number" && isFinite(v) ? v : (v != null && v !== "" && isFinite(Number(v)) ? Number(v) : NaN); }
  function r2(v) { return Math.round(v * 100) / 100; }
  /** 새로 만든 조각(to)에 원래 조각(from)의 점수를 옮깁니다. 점수는 모델이 고른 말들의 로그 확률 평균(0 이하)이고, 없는 엔진도 있습니다. */
  function withLp(to, from) { if (from && typeof from.lp === "number" && isFinite(from.lp)) to.lp = from.lp; return to; }

  /**
   * 모델이 준 조각 [{timestamp:[s,e], text}] 의 시각을 조각 안(0~winDur)으로 바로잡고,
   * 조각 시작 시각(offsetSec)을 더해 [{start, end, text}] 로 돌려줍니다.
   * 끝 시각이 없으면 다음 조각 시작(없으면 조각 끝), 끝이 시작보다 앞이면 시작과 같게 둡니다.
   * 조각에 점수(lp)가 있으면 그대로 옮깁니다 (withLp).
   */
  function offsetSegments(chunks, offsetSec, winDurSec) {
    var out = [];
    var dur = Math.max(0, num(winDurSec) || 0);
    var prevStart = 0, prevEnd = 0;
    (chunks || []).forEach(function (c, i) {
      if (!c) return;
      var ts = Array.isArray(c.timestamp) ? c.timestamp : [];
      var s = num(ts[0]);
      if (isNaN(s)) s = prevEnd;
      s = Math.min(Math.max(s, 0, prevStart), dur);
      var e = num(ts[1]);
      if (isNaN(e)) {
        var nx = chunks[i + 1] && Array.isArray(chunks[i + 1].timestamp) ? num(chunks[i + 1].timestamp[0]) : NaN;
        e = !isNaN(nx) && nx >= s ? nx : dur;
      }
      e = Math.min(Math.max(e, 0), dur);
      if (e < s) e = s;
      prevStart = s; prevEnd = e;
      out.push(withLp({ start: r2(offsetSec + s), end: r2(offsetSec + e), text: String(c.text == null ? "" : c.text) }, c));
    });
    return out;
  }

  // ---------------------------------------------------------------------------
  // 낱말 시각 → 문장 조각 (Cohere 시험용 모델처럼 낱말마다 시각을 주는 모델에 씀)
  // ---------------------------------------------------------------------------
  var WORD_GAP_SEC = 1.2;      // 다음 낱말까지 이보다 오래 비면 조각을 끊음
  var CHUNK_MAX_SEC = 15;      // 조각이 이보다 길어지면 끊음
  // 문장 끝 (닫는 따옴표·괄호가 뒤에 붙어도 됨). 전각 마침표·물음표·느낌표도.
  var SENT_END = /[.?!…。？！．｡][\s"'”’)\]」』）]*$/;
  var SENT_SPLIT = /[^.?!…。？！．｡]+(?:[.?!…。？！．｡]+[\s"'”’)\]」』）]*)?|[.?!…。？！．｡]+[\s"'”’)\]」』）]*/g;

  /** 글을 문장으로 나눕니다 (빈 문장 없음, 앞뒤 빈칸 없음). */
  function splitSentences(text) {
    return (String(text || "").match(SENT_SPLIT) || [])
      .map(function (x) { return x.trim(); })
      .filter(function (x) { return x; });
  }

  /**
   * 모델이 준 낱말들 [{text, timestamp:[s,e]}] 을 문장 조각 [{text, timestamp:[s,e]}] 로 묶습니다 (시각은 넘겨준 소리 안의 초).
   * - 낱말이 . ? ! … (전각 포함) 로 끝나거나, 다음 낱말까지 1.2초 넘게 비거나, 조각이 15초를 넘게 되면 끊습니다.
   * - 조각 글은 낱말을 빈칸 하나로 잇습니다. 낱말 앞뒤에 빈칸이 없고 전체 글(text)에도 빈칸이 없으면(일본어·중국어 같은 글) 그냥 붙입니다.
   * - 시각은 조각 안에서 시각이 있는 첫 낱말과 끝 낱말에서 가져오고, 앞으로만 가게 하며 [0, durSec] 안으로 맞춥니다.
   *   시각이 null 이거나 없는 낱말도 글은 그대로 씁니다.
   * - 쓸 만한 시각이 하나도 없으면 text(없으면 낱말을 이은 글)를 문장으로 나눠 글자 수에 비례해 [0, durSec] 에 나눠 놓습니다.
   */
  function wordsToChunks(text, words, durSec) {
    var dur = num(durSec);
    var hasDur = !isNaN(dur) && dur >= 0;
    function clamp(v) { v = Math.max(0, v); return hasDur ? Math.min(v, dur) : v; }
    var list = [];
    (Array.isArray(words) ? words : []).forEach(function (w) {
      if (!w) return;
      var raw = String(w.text == null ? "" : w.text);
      if (!raw.trim()) return;
      var ts = Array.isArray(w.timestamp) ? w.timestamp : [];
      var s = num(ts[0]), e = num(ts[1]);
      if (!isNaN(s) && !isNaN(e) && e < s) e = s;
      list.push({ raw: raw, t: raw.trim(), s: s, e: e });
    });
    var full = String(text == null ? "" : text);
    var glue = list.length && full.trim() && !/\s/.test(full.trim()) && list.every(function (w) { return w.raw === w.t; }) ? "" : " ";
    var anyTime = list.some(function (w) { return !isNaN(w.s) || !isNaN(w.e); });

    if (!anyTime) {
      var src = full.trim() ? full : list.map(function (w) { return w.t; }).join(glue);
      var sents = splitSentences(src);
      if (!sents.length) return [];
      if (!hasDur) return sents.map(function (t) { return { text: t, timestamp: [0, null] }; });
      var lens = sents.map(function (t) { return Math.max(1, t.replace(/\s+/g, "").length); });
      var total = lens.reduce(function (a, b) { return a + b; }, 0), acc = 0;
      return sents.map(function (t, i) {
        var a = dur * acc / total; acc += lens[i];
        var b = i === sents.length - 1 ? dur : dur * acc / total;
        return { text: t, timestamp: [r2(a), r2(b)] };
      });
    }

    // 낱말 하나의 처음/끝 (없으면 다른 쪽으로 채움)
    function ws(w) { return !isNaN(w.s) ? w.s : w.e; }
    function we(w) { return !isNaN(w.e) ? w.e : w.s; }
    var groups = [], cur = [];
    function firstTime(g) { for (var i = 0; i < g.length; i++) if (!isNaN(ws(g[i]))) return ws(g[i]); return NaN; }
    function lastTime(g) { for (var i = g.length - 1; i >= 0; i--) if (!isNaN(we(g[i]))) return we(g[i]); return NaN; }
    list.forEach(function (w, i) {
      if (cur.length) {
        var cs = firstTime(cur), wEnd = we(w);
        if (!isNaN(cs) && !isNaN(wEnd) && wEnd - cs > CHUNK_MAX_SEC) { groups.push(cur); cur = []; }
      }
      cur.push(w);
      var next = list[i + 1];
      var close = SENT_END.test(w.t);
      if (!close && next) {
        var end = lastTime(cur), ns = ws(next);
        if (!isNaN(end) && !isNaN(ns) && ns - end > WORD_GAP_SEC) close = true;
      }
      if (close) { groups.push(cur); cur = []; }
    });
    if (cur.length) groups.push(cur);

    var out = groups.map(function (g) {
      return { text: g.map(function (w) { return w.t; }).join(glue), s: firstTime(g), e: lastTime(g) };
    });
    // 시각이 없는 조각은 앞 조각의 끝과 다음 조각의 처음 사이에 둡니다. 앞으로만 가게 하고 [0, dur] 안으로.
    var prevEnd = 0;
    return out.map(function (c, i) {
      var s = c.s;
      if (isNaN(s)) s = prevEnd;
      s = clamp(Math.max(s, prevEnd));
      var e = c.e;
      if (isNaN(e)) {
        var nx = NaN;
        for (var j = i + 1; j < out.length && isNaN(nx); j++) nx = out[j].s;
        e = !isNaN(nx) ? nx : (hasDur ? dur : s);
      }
      e = clamp(Math.max(e, s));
      prevEnd = e;
      return { text: c.text, timestamp: [r2(s), r2(e)] };
    });
  }

  var ONLY_PUNCT = /^[\s　.,!?;:'"`~\-–—…·()[\]{}<>«»“”‘’。、！？「」『』♪♫*#_/\\|]*$/;

  /** 한 조각 안에서 같은 짧은 말(2~20자)이 4번 넘게 이어지면 한 번만 남깁니다. */
  function collapseLoops(text) {
    var t = String(text || "");
    var prev;
    do {
      prev = t;
      t = t.replace(/(\S[\s\S]{1,19}?)(?:[\s,.!?…~]*\1){3,}/g, function (all, phrase) {
        if (/^\d+$/.test(phrase)) return all;
        return phrase;
      });
    } while (t !== prev);
    return t;
  }

  function normText(t) { return String(t || "").replace(/\s+/g, " ").trim(); }
  function cleanText(t) { return normText(collapseLoops(normText(t))); }

  // 아무도 하지 않은 말인데 모델이 조용한 곳이나 잡음에서 지어내는 줄들 (영상 자막에서 배운 끝인사·자막 표시).
  // 이 중 하나라도 들어 있는 조각은 늘 버립니다. 새로 보이면 여기에 한 줄씩 더하면 됩니다.
  var HALLUCINATIONS = [
    /자막\s*by/i,
    /한글\s*자막/,
    /자막\s*제공/,
    /자막\s*제작/,
    /시청\s*해\s*주셔서\s*감사/,
    /구독\s*과\s*좋아요/,
    /다음\s*영상에서\s*만나/,
    /[A-Z]{2,5}\s*뉴스\s*[가-힣]{2,4}\s*입니다/,   // 방송 뉴스의 끝맺음 ("XYZ 뉴스 홍길동입니다")
    /thanks?\s+(you\s+)?for\s+watching/i,
    /subtitles?\s+by/i
  ];
  function isHallucination(text) {
    var t = String(text || "");
    return HALLUCINATIONS.some(function (re) { return re.test(t); });
  }

  var PUNCT_ALL = /[\s　.,!?;:'"`~\-–—…·()[\]{}<>«»“”‘’。、！？「」『』♪♫*#_/\\|]+/g;
  function bareText(text) { return String(text || "").replace(PUNCT_ALL, ""); }

  /** "아 아", "음...", "어 어 어" 처럼 뜻 없는 소리(아·어·음·으·에·오·흠)만 있는 조각. "네", "응" 같은 대답은 아님. */
  function isFillerOnly(text) {
    var b = bareText(text);
    return !!b && /^[아어음으에오흠]+$/.test(b);
  }

  // 인사말만 있는 조각: 조용한 곳에서 모델이 지어내는 흔한 말들.
  var STOCK_ONLY = /^(?:안녕하세요|안녕하십니까|감사합니다|감사드립니다|고맙습니다|수고하셨습니다|수고많으셨습니다|수고하세요)+$/;
  function isStockOnly(text) {
    var b = bareText(text);
    return !!b && STOCK_ONLY.test(b);
  }

  function nonSpaceLen(text) { return String(text || "").replace(/\s+/g, "").length; }

  /**
   * 한 조각(창)에서 나온 [{start,end,text}] 를 거릅니다 (다른 창과 상관없는 규칙만).
   * - 지어낸 끝인사·자막 표시, 뜻 없는 소리만 있는 줄은 버림
   * - 남은 것이 모두 인사말뿐이고, 창 길이에 비해 글이 아주 적으면(문장부호·빈칸 빼고 1초에 1자 미만) 창 전체를 버림
   * 남긴 조각은 text 를 다듬어 돌려줍니다.
   */
  var STOCK_SPARSE_CPS = 1;
  function dropWindowNoise(segs, winDurSec) {
    var out = [];
    (segs || []).forEach(function (s) {
      var text = cleanText(s && s.text);
      if (!text || ONLY_PUNCT.test(text) || isHallucination(text) || isFillerOnly(text)) return;
      out.push(withLp({ start: s.start, end: s.end, text: text }, s));
    });
    if (out.length) {
      var all = out.map(function (s) { return s.text; }).join(" ");
      var dur = Math.max(1, num(winDurSec) || 0);
      if (isStockOnly(all) && bareText(all).length < dur * STOCK_SPARSE_CPS) return [];
    }
    return out;
  }

  /**
   * 헛소리 거르기. kept 는 지금까지 남긴 조각들(바꾸지 않음), incoming 은 새 조각들.
   * 남길 새 조각들만 돌려줍니다 (text 는 다듬어진 상태).
   */
  function guardSegments(kept, incoming) {
    var last = (kept || []).slice(-2).map(function (s) { return normText(s.text); });
    var out = [];
    (incoming || []).forEach(function (seg) {
      var text = cleanText(seg.text);
      if (!text || ONLY_PUNCT.test(text) || isHallucination(text) || isFillerOnly(text)) return;
      if (last.length === 2 && last[0] === text && last[1] === text) return;
      out.push(withLp({ start: seg.start, end: seg.end, text: text }, seg));
      last.push(text); if (last.length > 2) last.shift();
    });
    return out;
  }

  // ---------------------------------------------------------------------------
  // 말소리 찾기 (일꾼에서 씀). 일꾼은 import "./lib.js" 로 이 파일을 읽어 self.SorigulLib 로 씁니다.
  // ---------------------------------------------------------------------------
  var VAD = {
    model: "onnx-community/silero-vad",
    frame: 512,            // 16kHz 에서 한 번에 보는 표본 수
    frameSec: 0.032,       // 512 / 16000
    stateSize: 2 * 1 * 128,
    threshold: 0.35,       // 이 값 이상이면 말소리로 봄
    minSpeechSec: 0.4,     // 말소리가 이보다 적은 창은 받아쓰지 않음
    retrySpeechSec: 8,     // 말소리가 이만큼 넘는데
    retryCps: 1,           // 남은 글이 말소리 1초에 1자 미만이면 반으로 나눠 다시 받아씀
    padSec: 0.3,           // 말소리 앞뒤로 이만큼은 남기고
    trimMinSec: 1,         // 말소리 없는 앞뒤가 이보다 길면 잘라 내고 받아씀 (시각이 실제 말과 맞도록)
    gapMinSec: 3,          // 받아쓴 조각 사이가 이만큼 넘게 비었는데
    gapSpeechSec: 1.2,     // 그 안에 말소리가 이만큼 넘게 들리면 그 자리만 따로 한 번 더 받아씀
    gapMax: 3,             // 한 창에서 따로 받아쓰는 빈 곳은 많아야 이만큼 (말소리가 많은 곳부터)
    gapMaxCps: 12,         // 따로 받아쓴 글이 1초에 이 글자 수를 넘으면 같은 말을 되풀이해 지어낸 것으로 보고 버림
    gapSoftThreshold: 0.1, // 멀리서 작게 말한 소리는 확률이 낮게 나와서, 빈 곳에서는 이 값 이상인 칸도 따로 셈
    gapSoftSec: 1.5        // 그런 칸이 이만큼 넘게 있으면 그 빈 곳도 따로 한 번 더 받아씀
  };

  /** 말소리 확률들 → 말소리 초 (문턱 이상인 칸 수 × 칸 길이) */
  function speechSecFromProbs(probs, threshold, frameSec) {
    var thr = threshold == null ? VAD.threshold : threshold;
    var fs = frameSec == null ? VAD.frameSec : frameSec;
    var n = 0;
    for (var i = 0; i < (probs ? probs.length : 0); i++) if (probs[i] >= thr) n++;
    return r2(n * fs);
  }

  /** 칸마다의 말소리 확률 → { speechSec, firstSec, lastSec } (말소리가 처음 시작되는 때와 마지막으로 끝나는 때, 없으면 null) */
  function speechSpanFromProbs(probs, threshold, frameSec) {
    var thr = threshold == null ? VAD.threshold : threshold;
    var fs = frameSec == null ? VAD.frameSec : frameSec;
    var n = 0, first = -1, last = -1;
    for (var i = 0; i < (probs ? probs.length : 0); i++) if (probs[i] >= thr) { n++; if (first < 0) first = i; last = i; }
    return { speechSec: r2(n * fs), firstSec: first < 0 ? null : r2(first * fs), lastSec: last < 0 ? null : r2((last + 1) * fs) };
  }

  /**
   * 말소리 찾기 모델이 한 칸에 돌려준 결과를 검사합니다.
   * 알맞으면 {prob, state} (state 는 다음 칸에 넣을 stateN), 모양이나 값이 이상하면 null.
   */
  function readVadStep(out) {
    if (!out || typeof out !== "object") return null;
    var o = out.output, st = out.stateN;
    if (!o || !o.data || !(o.data.length >= 1)) return null;
    var p = Number(o.data[0]);
    if (!isFinite(p) || p < -1e-3 || p > 1 + 1e-3) return null;
    if (!st || !st.data || st.data.length !== VAD.stateSize) return null;
    if (Array.isArray(st.dims) && st.dims.join(",") !== "2,1,128") return null;
    for (var i = 0; i < st.data.length; i++) if (!isFinite(st.data[i])) return null;
    return { prob: Math.min(1, Math.max(0, p)), state: st };
  }

  /** 말소리 찾기가 꺼졌을 때 쓰는 대신값: 0.2초 칸 가운데 소리 세기가 문턱을 넘는 칸들의 시간 */
  function loudSec(samples, opts) {
    opts = opts || {};
    var sr = opts.sampleRate || SAMPLE_RATE;
    var frame = Math.max(1, Math.round((opts.frameSec || 0.2) * sr));
    var thr = opts.silenceRms == null ? 0.003 : opts.silenceRms;
    var n = 0, total = samples ? samples.length : 0;
    for (var i = 0; i < total; i += frame) if (rms(samples, i, Math.min(total, i + frame)) >= thr) n++;
    return r2(n * frame / sr);
  }

  /** 창을 반으로 나눌 자리: 가운데 1/3 안에서 가장 조용한 칸(512 표본)의 가운데. 표본 번호. */
  function quietestCut(samples, frame) {
    var n = samples ? samples.length : 0;
    frame = Math.max(1, frame || VAD.frame);
    var lo = Math.floor(n / 3), hi = Math.floor(2 * n / 3);
    var best = -1, bestE = Infinity;
    for (var f = lo; f + frame <= hi; f += frame) {
      var e = rms(samples, f, f + frame);
      if (e < bestE) { bestE = e; best = f; }
    }
    var cut = best < 0 ? Math.floor(n / 2) : best + Math.floor(frame / 2);
    return Math.min(Math.max(cut, 1), Math.max(1, n - 1));
  }

  /** 모델 조각들(창 안 시각) → 거른 뒤 남는 글자 수 (빈칸 빼고) */
  function windowTextChars(chunks, winDurSec) {
    return dropWindowNoise(offsetSegments(chunks, 0, winDurSec), winDurSec)
      .reduce(function (a, s) { return a + nonSpaceLen(s.text); }, 0);
  }

  /**
   * 받아쓴 조각들 사이의 빈 곳 가운데 말소리가 들리는 곳을 찾습니다. 여럿이 겹쳐 말하거나 말이 빠른 곳에서
   * 모델이 한 토막을 통째로 건너뛰는 일이 있어서, 그런 곳만 따로 한 번 더 받아쓰려는 것입니다.
   * chunks: [{timestamp:[s,e], text}] (창 안 시각), probs: 칸마다의 말소리 확률, durSec: 창 길이.
   * 돌려주는 값: [{from, to, speechSec}] (창 안 초, 말소리 앞뒤로 padSec 만큼 남김). 말소리가 많은 곳부터 gapMax 개까지.
   */
  function gapHoles(chunks, durSec) {
    var dur = Math.max(0, num(durSec) || 0);
    var spans = offsetSegments(chunks || [], 0, dur).filter(function (x) { return nonSpaceLen(x.text) > 0; })
      .sort(function (a, b) { return a.start - b.start; });
    var holes = [], prev = 0;
    spans.forEach(function (x) { if (x.start - prev >= VAD.gapMinSec) holes.push([prev, x.start]); if (x.end > prev) prev = x.end; });
    if (dur - prev >= VAD.gapMinSec) holes.push([prev, dur]);
    return holes;
  }

  function speechGaps(chunks, probs, durSec) {
    var n = probs ? probs.length : 0, fs = VAD.frameSec, dur = Math.max(0, num(durSec) || 0);
    if (!n || !dur) return [];
    var out = [];
    gapHoles(chunks, dur).forEach(function (h) {
      var a = Math.max(0, Math.ceil(h[0] / fs)), b = Math.min(n, Math.floor(h[1] / fs));
      var cnt = 0, first = -1, last = -1, soft = 0, sFirst = -1, sLast = -1;
      for (var i = a; i < b; i++) {
        if (probs[i] >= VAD.threshold) { cnt++; if (first < 0) first = i; last = i; }
        if (probs[i] >= VAD.gapSoftThreshold) { soft++; if (sFirst < 0) sFirst = i; sLast = i; }
      }
      var loud = cnt * fs >= VAD.gapSpeechSec, quiet = soft * fs >= VAD.gapSoftSec;
      if (!loud && !quiet) return;
      // 작게 말한 소리로 걸린 곳은 그 소리가 들리는 처음부터 끝까지를 받아씁니다.
      if (quiet) { first = sFirst; last = sLast; }
      out.push({ from: r2(Math.max(h[0], first * fs - VAD.padSec)), to: r2(Math.min(h[1], (last + 1) * fs + VAD.padSec)),
        speechSec: r2(cnt * fs), softSec: r2(soft * fs) });
    });
    out.sort(function (x, y) { return (y.speechSec - x.speechSec) || (y.softSec - x.softSec); });
    return out.slice(0, VAD.gapMax).sort(function (x, y) { return x.from - y.from; });
  }

  /** 진단용: 빈 곳마다 [시작, 끝, 확률 0.35/0.2/0.1/0.05 이상인 초] */
  function holeStats(chunks, probs, durSec) {
    var n = probs ? probs.length : 0, fs = VAD.frameSec, dur = Math.max(0, num(durSec) || 0);
    if (!n || !dur) return [];
    return gapHoles(chunks, dur).map(function (h) {
      var a = Math.max(0, Math.ceil(h[0] / fs)), b = Math.min(n, Math.floor(h[1] / fs)), c = [0, 0, 0, 0];
      for (var i = a; i < b; i++) { var p = probs[i]; if (p >= 0.35) c[0]++; if (p >= 0.2) c[1]++; if (p >= 0.1) c[2]++; if (p >= 0.05) c[3]++; }
      return [r2(h[0]), r2(h[1]), r2(c[0] * fs), r2(c[1] * fs), r2(c[2] * fs), r2(c[3] * fs)];
    });
  }

  /** 새로 받아쓴 글이 이미 있는 글을 되풀이한 것인지: 글자 둘씩 묶음의 70% 이상이 이미 있는 글에 있으면 되풀이로 봅니다. */
  function isEchoOf(text, existing) {
    var a = bareText(text), b = bareText(existing);
    if (a.length < 2) return true;
    if (!b) return false;
    if (b.indexOf(a) >= 0) return true;
    var hit = 0, total = a.length - 1;
    for (var i = 0; i < total; i++) if (b.indexOf(a.substr(i, 2)) >= 0) hit++;
    return hit / total >= 0.7;
  }

  function needsRetry(speechSec, chars) {
    return speechSec >= VAD.retrySpeechSec && chars < speechSec * VAD.retryCps;
  }

  /**
   * 창 하나를 받아쓰는 순서 (일꾼이 씀, 시험은 가짜로).
   * samples: 이 창의 소리. deps = {
   *   sampleRate,
   *   detectSpeech(samples) → Promise<말소리 초 | {speechSec, firstSec, lastSec} | null>   (null 이면 말소리 찾기가 꺼진 것)
   *   transcribe(samples)   → Promise<[{text, timestamp:[s,e]}]>  (시각은 넘겨준 소리 안의 초)
   * }
   * 돌려주는 값: Promise<{ chunks, speechSec, vad, noSpeech, retried, retryUsed }>
   *  - 말소리 찾기가 켜져 있고 말소리가 0.4초 미만이면 받아쓰지 않고 noSpeech
   *  - 말소리가 8초 이상인데 글이 아주 적으면 가장 조용한 자리에서 반으로 나눠 한 번 더 받아쓰고, 글이 더 많은 쪽을 씀
   *  - 말소리 찾기가 꺼져 있으면 말소리 초 대신 loudSec 을 씀 (건너뛰기는 하지 않음)
   *  - detectSpeech 가 칸마다의 확률(probs)도 주면, 받아쓴 조각 사이 빈 곳에 말소리가 들릴 때 그 자리만 따로 받아써 끼워 넣음
   *    (gaps = 그런 빈 곳 수, gapFilled = 끼워 넣은 조각 수)
   */
  function transcribeWindow(samples, deps) {
    var sr = deps.sampleRate || SAMPLE_RATE;
    var res = { chunks: [], speechSec: null, vad: false, noSpeech: false, retried: false, retryUsed: false, trimSec: 0, gaps: 0, gapFilled: 0, holes: [], levelled: false };
    function shift(chunks, by) {
      if (!by) return chunks || [];
      return (chunks || []).map(function (c) {
        var ts = Array.isArray(c.timestamp) ? c.timestamp : [];
        var s = num(ts[0]), e = num(ts[1]);
        return withLp({ text: c.text, timestamp: [r2((isNaN(s) ? 0 : s) + by), isNaN(e) ? null : r2(e + by)] }, c);
      });
    }
    return Promise.resolve().then(function () { return deps.detectSpeech ? deps.detectSpeech(samples) : null; })
      .then(function (sp) {
        // 말소리가 거의 안 잡힌 조각: 통째로 작게 녹음된 것일 수 있으니 키워서 한 번 더 찾아봅니다.
        var rawSec = sp && typeof sp === "object" ? sp.speechSec : sp;
        if (!deps.rescue || !deps.detectSpeech || typeof rawSec !== "number" || !isFinite(rawSec) || rawSec >= LEVEL.minSpeechSec) return sp;
        var lifted = deps.rescue(samples);
        if (!lifted || !lifted.samples) return sp;
        return Promise.resolve(deps.detectSpeech(lifted.samples)).then(function (sp2) {
          var sec2 = sp2 && typeof sp2 === "object" ? sp2.speechSec : sp2;
          res.rescue = { gain: lifted.gain, before: r2(rawSec), after: typeof sec2 === "number" && isFinite(sec2) ? r2(sec2) : null };
          if (typeof sec2 !== "number" || !isFinite(sec2) || sec2 < RESCUE.minSpeechSec) return sp;
          samples = lifted.samples; res.rescued = true;
          return sp2;
        });
      })
      .then(function (sp) {
        // 또렷한 말소리가 넉넉한 조각만 작은 소리를 키우고, 키운 소리로 말소리를 다시 찾습니다.
        var rawSec = sp && typeof sp === "object" ? sp.speechSec : sp;
        if (!deps.level || !deps.detectSpeech || typeof rawSec !== "number" || !isFinite(rawSec) || rawSec < LEVEL.minSpeechSec) return sp;
        var lifted = deps.level(samples);
        return Promise.resolve(deps.detectSpeech(lifted)).then(function (sp2) {
          var sec2 = sp2 && typeof sp2 === "object" ? sp2.speechSec : sp2;
          if (typeof sec2 !== "number" || !isFinite(sec2)) return sp;
          samples = lifted; res.levelled = true;
          return sp2;
        });
      })
      .then(function (sp) {
        var span = sp && typeof sp === "object" ? sp : null;
        var spSec = span ? span.speechSec : sp;
        res.vad = typeof spSec === "number" && isFinite(spSec);
        res.speechSec = res.vad ? r2(spSec) : loudSec(samples, { sampleRate: sr });
        if (res.vad && res.speechSec < VAD.minSpeechSec) { res.noSpeech = true; return res; }
        // 말소리 없는 앞뒤가 길면 잘라 내고 받아씁니다. 그래야 문장의 시각이 실제 말과 맞습니다.
        var from = 0, to = samples.length;
        if (res.vad && span && typeof span.firstSec === "number" && typeof span.lastSec === "number") {
          var f = Math.floor((span.firstSec - VAD.padSec) * sr);
          var t = Math.ceil((span.lastSec + VAD.padSec) * sr);
          if (f >= VAD.trimMinSec * sr) from = f;
          if (samples.length - t >= VAD.trimMinSec * sr && t > from) to = t;
        }
        var base = from > 0 || to < samples.length ? samples.subarray(from, to) : samples;
        var baseSec = from / sr, dur = base.length / sr;
        res.trimSec = r2(baseSec);
        return deps.transcribe(base).then(function (chunks) {
          res.chunks = shift(chunks, baseSec);
          var chars = windowTextChars(chunks || [], dur);
          if (!needsRetry(res.speechSec, chars) || base.length < 2) return res;
          res.retried = true;
          var cut = quietestCut(base, Math.round(VAD.frameSec * sr));
          var cutSec = cut / sr;
          return deps.transcribe(base.subarray(0, cut)).then(function (a) {
            return deps.transcribe(base.subarray(cut)).then(function (b) {
              var merged = (a || []).concat(shift(b, cutSec));
              if (windowTextChars(merged, dur) > chars) { res.chunks = shift(merged, baseSec); res.retryUsed = true; }
              return res;
            });
          });
        }).then(function () {
          // 받아쓴 조각 사이가 비었는데 말소리가 들리는 곳은 그 자리만 따로 한 번 더 받아씁니다.
          var probs = res.vad && span && span.probs && span.probs.length ? span.probs : null;
          if (!probs) return res;
          var winDur = samples.length / sr, gaps = speechGaps(res.chunks, probs, winDur), k = 0;
          res.holes = holeStats(res.chunks, probs, winDur);
          function next() {
            if (k >= gaps.length) return res;
            var g = gaps[k++], a = Math.max(0, Math.floor(g.from * sr)), b = Math.min(samples.length, Math.ceil(g.to * sr));
            if (b - a < sr) return next();
            return deps.transcribe(samples.subarray(a, b)).then(function (extra) {
              var have = res.chunks.map(function (c) { return c.text; }).join(" ");
              var pieceSec = (b - a) / sr;
              var raw = (extra || []).reduce(function (n, c) { return n + nonSpaceLen(c && c.text); }, 0);
              var add = raw > pieceSec * VAD.gapMaxCps ? [] : dropWindowNoise(offsetSegments(extra || [], a / sr, pieceSec), pieceSec)
                .filter(function (x) { return !isStockOnly(x.text) && !isEchoOf(x.text, have); })
                .map(function (x) { return withLp({ text: x.text, timestamp: [r2(x.start), r2(x.end)] }, x); });
              if (add.length) {
                res.gapFilled += add.length;
                res.chunks = res.chunks.concat(add).sort(function (x, y) {
                  return (num(x.timestamp && x.timestamp[0]) || 0) - (num(y.timestamp && y.timestamp[0]) || 0);
                });
              }
              return next();
            });
          }
          res.gaps = gaps.length;
          return next();
        });
      });
  }

  // ---------------------------------------------------------------------------
  // 문단 안의 문장 조각 (들으면서 지금 문장 칠하기)
  // ---------------------------------------------------------------------------
  /**
   * 문단마다 그 문단을 이루는 조각들: [[{start, end, from, to}], ...]
   * from/to 는 문단 글 안의 글자 자리. 조각 글을 " " 로 이으면 문단 글과 같아야 하고,
   * 맞지 않거나(예전 기록에 조각이 없을 때) 하면 문단 전체를 한 조각(whole)으로 둡니다.
   */
  function paragraphPieces(paragraphs, segments) {
    var segs = (segments || []).filter(function (s) { return s && String(s.text || "").trim(); });
    var k = 0;
    return (paragraphs || []).map(function (p) {
      var text = String(p.text || "");
      var whole = [{ start: p.start, end: p.end, from: 0, to: text.length, whole: true }];
      var j = k;
      while (j < segs.length && segs[j].start !== p.start) j++;
      if (j >= segs.length) j = k;
      var pieces = [], pos = 0;
      while (j < segs.length && pos < text.length) {
        var t = String(segs[j].text).trim();
        if (text.substr(pos, t.length) !== t) break;
        pieces.push({ start: num(segs[j].start), end: num(segs[j].end), from: pos, to: pos + t.length });
        pos += t.length; j++;
        if (pos < text.length) { if (text.charAt(pos) !== " ") break; pos++; }
      }
      if (!pieces.length || pieces[pieces.length - 1].to !== text.length || pieces.some(function (x) { return isNaN(x.start) || isNaN(x.end); })) return whole;
      k = j;
      return pieces;
    });
  }

  /**
   * 문단 글을 조각과 찾은 글자로 나눈 토막들: { runs: [{text, piece, hit}], hits }
   * piece 는 조각 번호(조각 사이 빈칸은 -1), hit 은 찾은 글자 번호(아니면 -1).
   * 찾기는 문단 전체에서 하므로 조각 경계를 넘는 찾은 글자도 하나로 셉니다.
   */
  function pieceRuns(text, pieces, q) {
    text = String(text || "");
    var hits = [], pos = 0;
    splitMatches(text, q).forEach(function (part) {
      if (part.hit) hits.push([pos, pos + part.text.length]);
      pos += part.text.length;
    });
    var cuts = [0, text.length];
    (pieces || []).forEach(function (p) { cuts.push(p.from, p.to); });
    hits.forEach(function (h) { cuts.push(h[0], h[1]); });
    cuts = cuts.filter(function (c) { return c >= 0 && c <= text.length; }).sort(function (a, b) { return a - b; });
    var runs = [];
    for (var i = 0; i + 1 < cuts.length; i++) {
      var a = cuts[i], b = cuts[i + 1];
      if (b <= a) continue;
      var pi = -1, hi = -1;
      for (var x = 0; x < (pieces || []).length; x++) if (pieces[x].from <= a && b <= pieces[x].to) { pi = x; break; }
      for (var y = 0; y < hits.length; y++) if (hits[y][0] <= a && b <= hits[y][1]) { hi = y; break; }
      var last = runs[runs.length - 1];
      if (last && last.piece === pi && last.hit === hi) last.text += text.slice(a, b);
      else runs.push({ text: text.slice(a, b), piece: pi, hit: hi });
    }
    return { runs: runs, hits: hits.length };
  }

  /** 오름차순 starts 에서 start <= t 인 마지막 번호 (없으면 -1). 사이 빈 시간에는 앞 조각이 남습니다. */
  function pieceAt(starts, t) {
    t = num(t);
    if (isNaN(t) || !starts || !starts.length || t < starts[0]) return -1;
    var lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      var mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= t) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  // ---------------------------------------------------------------------------
  // 문단 (설치판 sorigul.py 의 build_paragraphs 와 같은 규칙)
  // ---------------------------------------------------------------------------
  function buildParagraphs(segments, opts) {
    opts = opts || {};
    var gap = opts.gap == null ? 2.0 : opts.gap;
    var soft = opts.softLen == null ? 300 : opts.softLen;
    var hard = opts.hardLen == null ? 600 : opts.hardLen;
    var paras = [], cur = null;
    (segments || []).forEach(function (s) {
      var text = String(s.text || "").trim();
      if (!text) return;
      if (!cur) { cur = { start: s.start, end: s.end, texts: [text] }; return; }
      var length = cur.texts.reduce(function (a, t) { return a + t.length; }, 0);
      var lastT = cur.texts[cur.texts.length - 1];
      var endsSentence = ".?!。？！…".indexOf(lastT.slice(-1)) >= 0;
      if ((s.start - cur.end >= gap) || (length >= soft && endsSentence) || length >= hard) {
        paras.push(cur);
        cur = { start: s.start, end: s.end, texts: [text] };
      } else {
        cur.texts.push(text);
        cur.end = s.end;
      }
    });
    if (cur) paras.push(cur);
    return paras.map(function (p) { return { start: p.start, end: p.end, text: p.texts.join(" ") }; });
  }

  // ---------------------------------------------------------------------------
  // 시각, 길이, 속도 글
  // ---------------------------------------------------------------------------
  function pad2(n) { return (n < 10 ? "0" : "") + n; }

  /** 한 시간 전까지는 mm:ss, 그 뒤로는 h:mm:ss (설치판 fmt_stamp 과 같음) */
  function fmtStamp(t) {
    t = Math.max(0, Math.floor(num(t) || 0));
    if (t >= 3600) return Math.floor(t / 3600) + ":" + pad2(Math.floor((t % 3600) / 60)) + ":" + pad2(t % 60);
    return pad2(Math.floor(t / 60)) + ":" + pad2(t % 60);
  }

  /** 흐른 시간 표시: 3:05, 1:02:03 */
  function fmtClock(t) {
    t = Math.max(0, Math.floor(num(t) || 0));
    var h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return h ? h + ":" + pad2(m) + ":" + pad2(s) : m + ":" + pad2(s);
  }

  /** 길이를 쉬운 말로: 45초, 3분 20초, 18분, 1시간 30분, 2시간 */
  function fmtDurationKo(sec) {
    sec = Math.max(0, Math.round(num(sec) || 0));
    if (sec < 60) return Math.max(1, sec) + "초";
    if (sec < 600) {
      var m = Math.floor(sec / 60), s = sec % 60;
      return m + "분" + (s ? " " + s + "초" : "");
    }
    var mins = Math.round(sec / 60);
    if (mins < 60) return mins + "분";
    var h = Math.floor(mins / 60), mm = mins % 60;
    return h + "시간" + (mm ? " " + mm + "분" : "");
  }

  /** 마지막 글자에 받침이 있으면 "을", 없으면 "를" */
  function objParticle(word) {
    var ch = String(word || "").slice(-1);
    var code = ch.charCodeAt(0);
    if (code >= 0xAC00 && code <= 0xD7A3) return (code - 0xAC00) % 28 ? "을" : "를";
    if (/[0-9]/.test(ch)) return "013678".indexOf(ch) >= 0 ? "을" : "를";
    return "을";
  }

  /**
   * "녹음 1시간 30분을 18분 만에 받아썼어요"
   * doneSec 가 있고 audioSec 보다 짧으면(중간에 멈춤) "녹음 1시간 30분 중 앞 25분을 7분 만에 받아썼어요"
   */
  function speedSentence(audioSec, workSec, doneSec) {
    var work = fmtDurationKo(workSec);
    if (doneSec != null && doneSec < audioSec - 0.5) {
      var part = fmtDurationKo(doneSec);
      return "녹음 " + fmtDurationKo(audioSec) + " 중 앞 " + part + objParticle(part) + " " + work + " 만에 받아썼어요";
    }
    var whole = fmtDurationKo(audioSec);
    return "녹음 " + whole + objParticle(whole) + " " + work + " 만에 받아썼어요";
  }

  /** 남은 시간 어림. 5% 전에는 null. */
  function remainingText(elapsedSec, fraction) {
    if (!(fraction >= 0.05) || !(elapsedSec > 0)) return null;
    if (fraction >= 1) return null;
    var rem = elapsedSec * (1 - fraction) / fraction;
    var mins = Math.max(1, Math.ceil(rem / 60));
    if (mins < 60) return "약 " + mins + "분 남음";
    var h = Math.floor(mins / 60), m = mins % 60;
    return "약 " + h + "시간" + (m ? " " + m + "분" : "") + " 남음";
  }

  function fmtMB(bytes) {
    var mb = (num(bytes) || 0) / 1e6;
    return mb >= 100 ? String(Math.round(mb)) : String(Math.round(mb * 10) / 10);
  }

  function fmtDate(ms) {
    var d = new Date(ms);
    return d.getFullYear() + "." + pad2(d.getMonth() + 1) + "." + pad2(d.getDate()) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  var WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

  /** 홈 화면 날짜: "2026년 12월 12일 토요일" */
  function fmtLongDate(ms) {
    var d = new Date(ms);
    return d.getFullYear() + "년 " + (d.getMonth() + 1) + "월 " + d.getDate() + "일 " + WEEKDAYS[d.getDay()] + "요일";
  }

  /** 기록 목록의 때: "2026년 12월 2일 오후 5:32" */
  function fmtWhen(ms) {
    var d = new Date(ms), h = d.getHours();
    return d.getFullYear() + "년 " + (d.getMonth() + 1) + "월 " + d.getDate() + "일 " +
      (h < 12 ? "오전 " : "오후 ") + (h % 12 || 12) + ":" + pad2(d.getMinutes());
  }

  /** MediaRecorder 가 만든 소리의 형식에 맞는 확장자 */
  function recordingExt(mime) {
    var m = String(mime || "").toLowerCase();
    if (m.indexOf("ogg") >= 0) return ".ogg";
    if (m.indexOf("mp4") >= 0 || m.indexOf("aac") >= 0) return ".m4a";
    return ".webm";
  }

  /** 녹음한 소리의 이름: "녹음 2026-12-12 15-46.webm" */
  function recordingName(ms, mime) {
    var d = new Date(ms);
    return "녹음 " + d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " +
      pad2(d.getHours()) + "-" + pad2(d.getMinutes()) + recordingExt(mime);
  }

  /** 기록의 종류. 예전 기록(kind 없음)은 "file" */
  function recordKind(rec) { return rec && rec.kind === "record" ? "record" : "file"; }
  function kindLabel(rec) { return recordKind(rec) === "record" ? "녹음" : "파일"; }

  // ---------------------------------------------------------------------------
  // 파일 이름, 내보내기, 찾기
  // ---------------------------------------------------------------------------
  function baseName(name) {
    var n = String(name || "").split(/[\\/]/).pop();
    var i = n.lastIndexOf(".");
    var stem = i > 0 ? n.slice(0, i) : n;
    return stem.trim() || "녹음";
  }

  function safeFileName(stem) {
    var s = String(stem || "").replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/^[\s.]+|[\s.]+$/g, "");
    return (s.slice(0, 80) || "녹음");
  }

  /** .txt 내용: UTF-8 BOM 으로 시작, 줄바꿈 CRLF, 문단 사이 빈 줄. 시각 표시는 선택. */
  function toTxt(paragraphs, withStamps) {
    var parts = (paragraphs || []).map(function (p) {
      var body = String(p.text || "").replace(/\r?\n/g, "\r\n");
      return withStamps ? "[" + fmtStamp(p.start) + "] " + body : body;
    });
    return "﻿" + parts.join("\r\n\r\n") + (parts.length ? "\r\n" : "");
  }

  /** 찾기 글자(대소문자 무시)로 글을 나눕니다: [{text, hit}] */
  function splitMatches(text, q) {
    text = String(text || "");
    q = String(q || "").trim();
    if (!q) return [{ text: text, hit: false }];
    var lower = text.toLowerCase(), lq = q.toLowerCase();
    if (lower.length !== text.length) return [{ text: text, hit: false }];
    var out = [], i = 0, pos;
    while ((pos = lower.indexOf(lq, i)) >= 0) {
      if (pos > i) out.push({ text: text.slice(i, pos), hit: false });
      out.push({ text: text.slice(pos, pos + lq.length), hit: true });
      i = pos + lq.length;
    }
    if (i < text.length || !out.length) out.push({ text: text.slice(i), hit: false });
    return out;
  }

  /** 소리 풀기 실패를 두 갈래로: "memory"(너무 길어 메모리가 모자람) / "unsupported" */
  function classifyDecodeError(err) {
    var name = err && err.name || "", msg = String(err && err.message || err || "");
    if (name === "RangeError" || /memory|allocation|too large|out of/i.test(msg) || name === "QuotaExceededError") return "memory";
    return "unsupported";
  }

  /** 받아쓰기 도구가 그 모델 종류를 모른다는 오류인지 (예: "Unsupported model type: cohere_asr_v2") */
  function isUnsupportedModelError(detail) {
    var m = String(detail || "");
    return /unsupported model|model type .*not supported|not supported.*model type|unknown model|unrecognized model|cohere_asr/i.test(m);
  }

  // ---------------------------------------------------------------------------
  // 시험용 Cohere 모델을 직접 돌리기 위한 계산
  // 받아쓰기 도구(Transformers.js 4.3.2)는 이 모델 종류를 몰라서, 브라우저용으로 따로 바꿔 둔 공개 모델의
  // 그래프 두 개(encoder, decoder)를 일꾼이 직접 부릅니다. 여기에는 그때 쓰는 순수한 계산만 둡니다:
  // 소리 → 로그 멜 특징, 처음에 넣는 토큰, 다음 토큰 고르기, 토큰 → 글.
  // 숫자들은 그 모델 저장소의 cohere.json / processor_config.json 에서 옮긴 것이고, revision 으로 고정합니다.
  // ---------------------------------------------------------------------------
  var COHERE = {
    repo: "kaptionai/cohere-transcribe-2-nano-web",
    revision: "263517a604acb1ff7f080f421204b6143504fbe6",
    subfolder: "q4",
    files: [
      { name: "encoder", path: "q4/encoder.onnx", bytes: 232731045 },
      { name: "decoder", path: "q4/decoder.onnx", bytes: 114457441 }
    ],
    tokenizerFile: "tokenizer.json",
    sampleRate: 16000, nFft: 512, winLength: 400, hop: 160, mels: 128,
    preemphasis: 0.97, dither: 1e-5, maxClipSec: 35, minClipSec: 0.3,
    layers: 4, pastHeads: 4, headDim: 128,
    startToken: 13764, eos: 3, maxLength: 512,
    prefix: [7, 4, 5],                 // <|startofcontext|>, <|startoftranscript|>, <|pnc|>
    modes: { verbatim: 221, clean: 222 },
    languages: { ar: 28, de: 76, el: 77, en: 62, es: 169, fr: 69, it: 97, ja: 98, ko: 110, nl: 60, pl: 148, pt: 149, vi: 194, zh: 50 },
    unknownLanguage: 21
  };

  /** 그래픽 메모리에 그대로 둘 출력 이름들 (인코더: 디코더에 넘기는 값, 디코더: 다음 글자로 넘기는 값). 글자 점수(logits)는 넣지 않습니다. */
  function cohereGpuOutputs(name) {
    var keys = name === "encoder" ? ["cross_key.", "cross_value."] : name === "decoder" ? ["present_key.", "present_value."] : [], out = {};
    for (var i = 0; i < COHERE.layers; i++) for (var k = 0; k < keys.length; k++) out[keys[k] + i] = "gpu-buffer";
    return out;
  }

  // ---------------------------------------------------------------- 탭이 잠들어 끊긴 일을 다시 시작하기
  var RESUME = { maxAgeMs: 6 * 3600 * 1000, maxRecent: 3, recentMs: 3600 * 1000 };
  // 기본 요약 틀의 id 들 (sorigul.py 의 SUMMARY_FORM_NAMES 와 같습니다). 사용자가 만든 틀은 custom(예전의 '내 틀')이거나 t 와 여덟 글자입니다.
  var SUMMARY_FORMS = ["meeting", "lecture", "interview", "call", "weekly", "one_on_one", "client", "talk", "class",
    "brainstorm", "project", "phone", "seminar", "training"];
  function knownForm(id) { return typeof id === "string" && (SUMMARY_FORMS.indexOf(id) >= 0 || /^(?:custom|t[0-9a-f]{8})$/.test(id)); }
  /** 받아쓰기 시작 요청의 주소(또는 물음표 뒤의 글)에서 다시 받아쓸 기록의 id. 새 녹음이면 "". */
  function againOf(q) {
    q = String(q || "");
    var m = /(?:^|&)again=([^&]*)/.exec(q.indexOf("?") >= 0 ? q.slice(q.indexOf("?") + 1) : q), id = "";
    try { id = m ? decodeURIComponent(m[1]) : ""; } catch (e) { return ""; }
    return /^[A-Za-z0-9-]{1,80}$/.test(id) ? id : "";
  }
  /**
   * 브라우저가 메모리를 아끼려고 탭을 재웠다가 다시 열었을 때, 하던 일을 어디서부터 다시 할지 정합니다.
   * job: 받아쓰기를 시작할 때 적어 둔 표시 { q, name, t }, ai: 글 만들기를 시작할 때 적어 둔 표시 { rid, kinds, model, form, lang, t },
   * slept: 이번에 열린 것이 잠들었다 깬 것인지, resumes: 요즘 알아서 다시 시작한 시각들.
   * 돌려주는 값: null(아무것도 안 함) | { do: "docs", rid, kinds, model, form, lang } | { do: "transcribe", q, name }
   */
  /** 받아쓰기를 시작할 때의 물음(name=…&folder=…)에 적힌 폴더 이름. 없으면 "". */
  function folderIn(q) {
    var m = /(?:^|&)folder=([^&]*)/.exec(String(q || ""));
    try { return m ? decodeURIComponent(m[1].replace(/\+/g, " ")).trim() : ""; } catch (e) { return ""; }
  }
  /** 그 물음의 폴더를 name 으로 바꾼 것 ("" 면 폴더 없이). 다른 칸은 글자 그대로 둔다. */
  function withFolder(q, name) {
    var rest = String(q || "").split("&").filter(function (x) { return x && x.indexOf("folder=") !== 0; });
    return rest.concat(name ? ["folder=" + encodeURIComponent(name)] : []).join("&");
  }
  /** 받아쓰기를 시작할 때의 물음이 클라우드 AI로 받아쓰라는 것인지 (소리가 구글로 나갑니다). */
  function byCloud(q) { return /(?:^|&)quality=cloud(?:&|$)/.test(String(q || "")); }
  /** 그 물음을 기기 안의 방식(quality)으로 바꾼 것. 다른 칸은 글자 그대로 둔다. */
  function onDevice(q, quality) { return String(q || "").replace(/(^|&)quality=cloud(?=&|$)/, "$1quality=" + quality); }
  function resumePlan(o) {
    o = o || {};
    if (!o.slept) return null;
    var now = Number(o.now) || 0;
    var recent = (Array.isArray(o.resumes) ? o.resumes : []).filter(function (t) { return Number(t) > 0 && now - Number(t) < RESUME.recentMs; });
    if (recent.length >= RESUME.maxRecent) return null;     // 다시 시작한 일이 또 끊기기를 되풀이하지 않게
    var fresh = function (m) { return !!m && typeof m === "object" && Number(m.t) > 0 && now - Number(m.t) >= 0 && now - Number(m.t) < RESUME.maxAgeMs; };
    var ai = o.ai, job = o.job;
    if (fresh(ai) && typeof ai.rid === "string" && /^[A-Za-z0-9-]{1,80}$/.test(ai.rid) && Array.isArray(ai.kinds)) {
      var kinds = ai.kinds.filter(function (k) { return k === "summary" || k === "minutes" || k === "tasks"; });
      var form = knownForm(ai.form) ? ai.form : "meeting";     // 요약 틀: 끊긴 요약을 같은 틀로 다시 쓴다
      if (kinds.length) return { do: "docs", rid: ai.rid, kinds: kinds, model: typeof ai.model === "string" ? ai.model : "", form: form,
        lang: ["en", "ja", "zh"].indexOf(ai.lang) >= 0 ? ai.lang : "ko", since: Number(ai.t) };      // 쓰는 언어: 끊긴 글을 같은 언어로 다시 쓴다
    }
    if (fresh(job) && typeof job.q === "string" && job.q) return { do: "transcribe", q: job.q, name: typeof job.name === "string" ? job.name : "" };
    return null;
  }
  // ---------------------------------------------------------------- 끝내지 못한 글 만들기를 이어서 할지 물어도 되는지
  // 탭마다 뒷부분(파이썬)이 따로 돌므로, 다른 탭이 지금 만들고 있는 글도 이 탭에서는 끊긴 일처럼 보인다.
  // 만드는 탭은 그 기록의 이름으로 잠금(Web Lock)을 쥐고, everyMs 마다 살아 있다는 표시도 남긴다 (잠금이 없는 브라우저는 이것으로만 가린다).
  var DOCS_JOB = { lock: "sorigul-web-docs:", everyMs: 30000, quietMs: 150000 };
  /** 잠금 목록(navigator.locks.query 의 답)에서 지금 글을 만들고 있는 기록 id 들. 잠금을 모르면 null. */
  function docsHeldIn(state) {
    if (!state || !Array.isArray(state.held)) return null;
    return state.held.map(function (l) { return String(l && l.name || ""); })
      .filter(function (n) { return n.indexOf(DOCS_JOB.lock) === 0; }).map(function (n) { return n.slice(DOCS_JOB.lock.length); });
  }
  /**
   * note: 적어 둔 일 { id, rid, created(초) }, over: 끝나거나 그만둔 일의 id 들, held: 다른 탭이 만들고 있는 기록 id 들 (잠금을 모르면 null),
   * beat: 그 기록을 만들던 탭이 마지막으로 살아 있던 때(ms, 모르면 0), now: 지금(ms).
   * 돌려주는 값: "ask"(물어본다) | "elsewhere"(다른 탭이 아직 만들고 있다) | "over"(다른 탭에서 이미 끝났다)
   */
  function docsOffer(o) {
    o = o || {};
    var note = o.note || {};
    if (Array.isArray(o.over) && o.over.indexOf(note.id) >= 0) return "over";
    if (Array.isArray(o.held)) return o.held.indexOf(note.rid) >= 0 ? "elsewhere" : "ask";
    var last = Math.max(Number(o.beat) || 0, (Number(note.created) || 0) * 1000);
    return Math.abs((Number(o.now) || 0) - last) < DOCS_JOB.quietMs ? "elsewhere" : "ask";
  }
  // ---------------------------------------------------------------- 탭마다 따로 두는 표시 (하던 일, 맡아 둔 녹음)
  // 하던 일의 표시(job_inflight, ai_inflight)와 맡아 둔 녹음은 탭마다 제 칸에 둔다: 다른 탭을 열거나 거기서 일을 해도 지워지지 않는다.
  var SLOT_LOCK = "sorigul-web-tab:";      // 받아쓰는 탭이 쥐는 잠금의 이름 (뒤에 탭의 번호)
  function lockHeld(state, name) { return !!state && Array.isArray(state.held) && state.held.some(function (l) { return !!l && l.name === name; }); }
  /** 저장해 둔 이름이 다른 탭의 칸이면 그 탭의 번호, 아니면 "". 예: slotOf("job_inflight:ab12", "job_inflight") → "ab12". */
  function slotOf(key, base) {
    key = String(key || "");
    return key.indexOf(base + ":") === 0 ? key.slice(base.length + 1) : "";
  }
  /** 주인이 없는 칸을 치워도 되는지. 재워진 탭이 돌아와 이어서 할 수 있는 동안(RESUME.maxAgeMs)에는 둔다. held: 그 칸의 탭이 지금 일하고 있는지. */
  function slotOver(at, now, held) {
    var age = (Number(now) || 0) - (Number(at) || 0);
    return !held && !(Number(at) > 0 && age >= 0 && age < RESUME.maxAgeMs);
  }

  // ---------------------------------------------------------------- 기록 파일을 브라우저 저장소와 맞추기 (탭이 여럿이어도)
  // 탭마다 파이썬의 파일이 따로 메모리에 있고, 저장소(IndexedDB)는 함께 쓴다. 파일마다 판 번호(rev)와 고친 때(t)를 적어 두고,
  // 이 탭이 마지막으로 맞춘 판(base)과 견줘 파일마다 어느 쪽이 바뀌었는지 가린다. 규칙은 두 가지다:
  //   1) 이 탭에서 바뀌지 않은 파일은 절대로 쓰지 않는다. 다른 탭이 바꿨으면 읽어 온다 (낡은 사본이 새 글을 덮지 않게).
  //   2) 지운 것은 지웠다는 표시(gone)를 남긴다. 한 번 지운 기록은 그것을 모르던 탭이 되살리지 못한다.
  var RECORD_FILE = /^\d{8}-\d{6}-[0-9a-f]{6}\./, RECORD_ONLY = /^\d{8}-\d{6}-[0-9a-f]{6}\.json$/;
  /** 기록 하나에 딸린 파일(기록, 휴지통의 기록, 녹음의 자리표시)인지. 폴더 목록이나 설정 같은 파일은 아니다. */
  function isRecordFile(name) { return RECORD_FILE.test(String(name || "")); }
  function sameMark(a, b) { return !!a && !!b && a.ino === b.ino && a.t === b.t && a.size === b.size; }
  /**
   * 파일 하나를 어떻게 할지. base: 이 탭이 마지막으로 맞춘 판 { rev, gone, mark } (없으면 처음 보는 파일), store: 저장소에 있는 것 { rev, t, gone },
   * local: 지금 이 탭의 파일 { ino, t, size } (없으면 지워졌거나 없던 것).
   * base.old 는 자리가 모자라 아직 옮기지 못한 예전 저장소의 사본 { rev: 0, t, mark, old: true }: 고치지 않았으면 그대로 두고(옮기는 일은 따로 한다),
   * 고치면 쓰고, 지우면 지웠다고 적는다 (다음에 옮길 때 되살아나지 않게). 그사이 다른 탭이 옮긴 같은 사본(store.old)은 새 글이 아니다.
   * 돌려주는 값: "" 그대로 | "put" 저장소에 쓰기 | "tomb" 지웠다고 적기 | "load" 저장소에서 읽어 오기 | "drop" 이 탭에서도 지우기 | "note" 판 번호만 맞추기 |
   * "forget" 양쪽에 다 없으니 잊기 (filePlan 에는 "undo" 도 있다)
   */
  function fileStep(name, base, store, local) {
    var mine = base ? (base.gone ? !!local : !sameMark(local, base.mark)) : !!local;
    if (!store && base && base.old) return !mine ? "" : local ? "put" : "tomb";
    if (!store) return local ? "put" : base ? "forget" : "";      // 저장소에 표시조차 없다: 지운 것이 아니라 잃은 것이므로 이 탭에 있으면 다시 쓴다
    var theirs = !base || (base.rev !== store.rev && !(base.old && store.old && base.t === store.t));
    if (!mine) return !theirs ? "" : store.gone ? (local ? "drop" : "note") : "load";
    if (!theirs) return local ? "put" : "tomb";
    // 두 탭이 서로 모르고 바꿨다: 나중에 고친 쪽이 남는다. 다만 지운 기록은 되살리지 않고, 못 본 새 글은 지우지 않는다
    if (!local) return store.gone ? "note" : "load";
    if (store.gone && isRecordFile(name)) return "drop";
    return local.t > store.t ? "put" : store.gone ? "drop" : "load";
  }
  /**
   * 모든 파일의 할 일 [{ name, step }]. base, store, local 은 이름 → 위의 모양. 쓰다 만 임시 파일(.tmp)은 다루지 않는다.
   * 기록 하나는 파일 여럿이라, 기록을 지운 것이 물려지면(다른 탭이 그사이 고쳐서 "load") 딸린 것도 함께 물린다: 녹음의 자리표시는 되돌리고,
   * 휴지통에 막 만든 사본은 "undo"(이 탭에서만 없애기). 산 기록과 휴지통의 사본이 함께 있으면 휴지통을 비울 때 산 기록까지 지워진다.
   */
  function filePlan(base, store, local) {
    var names = {}, out = [];
    [base, store, local].forEach(function (o) { Object.keys(o || {}).forEach(function (n) { names[n] = 1; }); });
    Object.keys(names).sort().forEach(function (n) {
      if (/\.tmp$/.test(n)) return;
      var step = fileStep(n, (base || {})[n], (store || {})[n], (local || {})[n]);
      if (step) out.push({ name: n, step: step });
    });
    var back = out.filter(function (x) { return x.step === "load" && RECORD_ONLY.test(x.name) && !(local || {})[x.name] && (base || {})[x.name] && !base[x.name].gone; })
      .map(function (x) { return x.name.slice(0, -4); });
    out.forEach(function (x) {
      if (!back.some(function (id) { return x.name.indexOf(id) === 0; })) return;
      if (x.step === "tomb") x.step = "load";
      else if (x.step === "put" && /\.trash\.json$/.test(x.name)) x.step = "undo";
    });
    return out;
  }
  /** 이 탭에서 바뀌어 저장할 것이 있는지 (저장소를 보지 않고 어림: 쓰기로 열지 읽기로 열지 정할 때). */
  function filesDirty(base, local) {
    return Object.keys(local).some(function (n) { return !/\.tmp$/.test(n) && !(base[n] && !base[n].gone && sameMark(base[n].mark, local[n])); }) ||
      Object.keys(base).some(function (n) { return !base[n].gone && !local[n]; });
  }
  /** 한꺼번에 저장하지 못했을 때 따로 저장하는 단위: 기록 하나(딸린 파일까지. 지우기는 여러 파일을 함께 바꾸므로), 그 밖에는 파일 하나. */
  function unitOf(name) { name = String(name || ""); return isRecordFile(name) ? name.split(".")[0] : name; }
  /** 저장할 것이 있는 단위들의 차례: 지우기만 하는 것부터(자리가 생긴다), 그다음은 방금 고친 것부터(작은 고침이 큰 파일에 막히지 않게). */
  function dirtyUnits(base, local) {
    var at = {};
    function note(n, t) { var u = unitOf(n); at[u] = Math.max(at[u] === undefined ? -1 : at[u], t); }
    Object.keys(local).forEach(function (n) { if (!/\.tmp$/.test(n) && !(base[n] && !base[n].gone && sameMark(base[n].mark, local[n]))) note(n, local[n].t); });
    Object.keys(base).forEach(function (n) { if (!base[n].gone && !local[n]) note(n, -1); });
    return Object.keys(at).sort(function (a, b) { return (at[a] < 0 ? 0 : 1) - (at[b] < 0 ? 0 : 1) || at[b] - at[a] || (a < b ? -1 : 1); });
  }
  // ---- 예전 저장소(IDBFS)에서 옮기기. 한 번만, 한쪽으로만 옮긴다: 다 옮겼다는 표시(저장소 "#" 의 moved)가 있으면 예전 저장소에서는 아무것도 가져오지 않는다.
  /**
   * 아직 다 옮기지 못했을 때, 예전 저장소에 남아 있는 파일 하나를 어떻게 할지. store: 새 저장소에 있는 것 (없으면 undefined), t·size: 예전 것을 고친 때와 크기.
   * "take" 옮긴다 | "done" 그대로 둔다. 새 저장소에 이미 있으면 새것이 이긴다. 옮기다 끊긴 사본(store.old: 그 뒤로 아무도 고치지 않은 것)만
   * 예전 것이 그사이 달라졌을 때 다시 가져온다.
   */
  function legacyStep(name, store, t, size) {
    if (!store) return "take";
    return !store.gone && store.old && (store.t !== t || store.size !== size) ? "take" : "done";
  }
  /** 옮긴 것이 예전 것과 같은지 보는 값 (FNV-1a, 32비트). 크기와 함께 견준다. */
  function quickHash(bytes) {
    var h = 0x811c9dc5;
    for (var i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
    return h >>> 0;
  }
  /** 예전 저장소의 지문 { n: 파일 수, t: 가장 늦게 고친 때 } 를 한 줄로. 옮긴 때의 것과 다르면 예전 판의 페이지가 그 뒤에 무언가 바꾼 것이다. */
  function oldMark(m) { return m ? (Number(m.n) || 0) + ":" + (Number(m.t) || 0) : ""; }
  /** 예전 녹음을 새 저장소로 하나 더 옮겨도 글을 저장할 자리가 남는지. est: navigator.storage.estimate() 의 답 (모르면 해 본다). */
  var SOUND_SPARE = 100 * 1048576;
  function roomFor(est, size) {
    if (!est || !(Number(est.quota) > 0)) return true;
    return Number(est.quota) - (Number(est.usage) || 0) - (Number(size) || 0) >= SOUND_SPARE;
  }
  /** 저장하지 못한 까닭: "room" 자리가 모자람, "other" 그 밖. */
  function saveWhy(e) { return /quota/i.test(String(e && (e.name || "") + " " + (e.message || "")) || "") ? "room" : "other"; }
  /**
   * 저장하지 못한 것이 있는 동안 띄우는 알림의 글. o: { why: "room" | "other", files: 저장하지 못한 것이 있는지, old: 예전 기록을 새 자리로 옮기지 못했는지,
   * sound: 녹음 소리를 보관하지 못했는지 }. 알릴 것이 없으면 "".
   */
  function troubleText(o) {
    o = o || {};
    if (!o.files && !o.old && !o.sound) return "";
    var lead = o.why === "other" ? "브라우저 저장소가 받아 주지 않아서 " : "저장 공간이 모자라서 ";
    var how = o.why === "other" ? "브라우저를 껐다 켜기 전에, 남겨 둘 기록은 ‘내보내기’로 내려받아 두세요. 받아 주면 저절로 다시 저장해요."
      : "휴지통을 비우고, 필요 없는 기록(녹음도 함께 지워져요)이나 이 기기의 다른 파일을 지워서 자리를 만들어 주세요. 남겨 둘 기록은 ‘내보내기’로 내려받아 두세요.";
    if (o.files) return lead + "방금 바꾼 것 가운데 일부를 저장하지 못했어요. 이 탭을 닫으면 그만큼 사라져요. " + how + (o.why === "other" ? "" : " 자리가 생기면 저절로 다시 저장해요.");
    if (o.sound) return lead + "녹음 소리를 보관하지 못했어요. 받아쓴 글은 그대로 있어요. " + how;
    return lead + "예전 기록을 새 자리에 저장하지 못했어요. 기록은 예전 자리에 그대로 있고 지금처럼 쓸 수 있어요. " + how + " 다음에 열 때 다시 옮겨요.";
  }
  var OLD_PAGE = "예전 소리글 페이지가 열려 있었어요. 업데이트한 뒤에 그 페이지에서 만들거나 바꾼 것은 여기로 옮겨지지 않아요. 열어 둔 예전 탭을 모두 닫고 이 페이지를 새로 고쳐 주세요.";
  var NEW_BUILD = "소리글이 새로 바뀌었어요. 이 탭은 바뀌기 전에 연 것이라, 다른 탭과 함께 쓰면 고친 것이 어긋날 수 있어요. 하던 일을 마치면 새로 고쳐 주세요.";
  var NEW_BUILD_BUSY = "아직 하던 일이 있어서 새로 고치지 않았어요. 녹음이나 받아쓰기, 글 만들기가 끝나고 고친 것이 저장된 뒤에 다시 눌러 주세요.";
  var OLD_TAB = "바뀌기 전에 연 소리글 탭이 아직 열려 있어요. 그 탭에서 고치거나 녹음하면 어긋날 수 있으니, 그 탭을 새로 고치거나 닫아 주세요.";
  // ---- 받아쓰지 못한 녹음: 마이크로 녹음한 것(/api/start 의 live=1)은 받아쓰기가 안 되거나 멈춰도 맡아 둔 채로 다시 받아쓰거나 저장하게 한다
  function liveOf(q) { return /(^|[?&])live=1(&|$)/.test(String(q || "")); }
  /**
   * 화면에 보일 받아쓰지 못한 녹음들, 새것부터. marks: [{ id: 칸(탭의 번호), mark: { q, name, t, failed: 까닭 } }], state: 지금 쥐어진 잠금들(모르면 null), mine: 이 탭의 번호.
   * 까닭이 적힌 것과, 받아쓰다가 탭이 닫힌 것. 어느 탭이 아직 받아쓰고 있는 것은 뺀다 (잠금을 모르면 까닭이 적힌 것만).
   */
  function keptList(marks, state, mine) {
    return marks.filter(function (x) {
      if (!x.mark || !liveOf(x.mark.q) || lockHeld(state, SLOT_LOCK + x.id)) return false;
      return typeof x.mark.failed === "string" || (!!state && x.id !== mine);
    }).sort(function (a, b) { return (Number(b.mark.t) || 0) - (Number(a.mark.t) || 0); });
  }

  // 녹음하는 동안 맡아 두는 소리 (/api/rec/*): 번호의 모양, 적어 둘 것, 화면에 줄 것. 설치판의 take_dir·note_take·takes_view 와 같은 규칙입니다.
  var TAKE_BUSY = 30, TAKE_TEXTS = { title: 200, memo: 5000, attend: 2000, people: 500, event: 64, source: 10, mime: 100, lock: 64 };
  function takeOk(id) { return /^[a-z0-9]{10,40}$/.test(String(id || "")); }
  function takeSeq(s) { return /^[1-9][0-9]{0,5}$/.test(String(s || "")) ? Number(s) : 0; }
  function takeNum(v, top) { v = v === "" || v == null ? 0 : Number(v); return v >= 0 && v <= top ? v : 0; }
  // q: 물음의 칸 하나를 주는 함수, was: 지금까지 적어 둔 것(없으면 처음), now: 초. sent: 받아쓰기를 시작했던 녹음 (backend.js 의 handTake)
  function takeNote(id, q, was, now) {
    var marks = String(q("marks") || "").split(",").filter(function (x) { return x.trim(); }).map(Number), out = { id: id };
    Object.keys(TAKE_TEXTS).forEach(function (k) { out[k] = (k === "memo" ? String(q(k) || "") : String(q(k) || "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")).slice(0, TAKE_TEXTS[k]); });
    out.marks = marks.length <= 500 && marks.every(function (t) { return t >= 0 && t <= 360000; }) ? marks : [];
    out.sec = takeNum(q("sec"), 1e7); out.started = takeNum(q("started"), 1e11) || (was && was.started) || now; out.updated = now;
    out.parts = was ? was.parts : 0; out.bytes = was ? was.bytes : 0; if (was && was.sent) out.sent = true;
    return out;
  }
  function takesView(notes, now) {
    return notes.filter(function (x) { return x && x.parts > 0; }).map(function (x) { return Object.assign({}, x, { busy: Math.abs(now - x.updated) < TAKE_BUSY, sent: !!x.sent }); })
      .sort(function (a, b) { return b.started - a.started; });
  }
  /**
   * 녹음 소리(id 는 기록의 id)를 지워도 되는지. files: 이름 → { gone } (이 탭이 저장소와 맞춘 것), now: 지금(ms).
   * 그 기록의 자리표시 파일이 남아 있으면 둔다. 지웠다는 표시가 있으면 지운다. 아무 표시도 없으면 다른 탭이 막 만드는 기록일 수 있으므로
   * 하루가 지난 것만 지운다 (id 의 앞부분이 만든 때).
   */
  function soundOver(id, files, now) {
    id = String(id || "");
    if (!isRecordFile(id + ".")) return false;
    var seen = Object.keys(files || {}).filter(function (n) { return n.indexOf(id + ".") === 0 && !/\.json$/.test(n); });
    if (seen.some(function (n) { return !files[n].gone; })) return false;
    if (seen.length) return true;
    var p = /^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)/.exec(id);
    return (Number(now) || 0) - new Date(+p[1], +p[2] - 1, +p[3], +p[4], +p[5], +p[6]).getTime() > 86400000;
  }

  // ---------------------------------------------------------------- 오래 걸리는 일을 하는 동안의 안내
  var WORK = { showAfterMs: 3000, endAfterMs: 5000, notifyMinMs: 20000 };
  /**
   * 일하는 동안 화면 아래에 띄우는 안내. permission 은 브라우저 알림 허용 상태("default" | "granted" | "denied" | 없음).
   * 돌려주는 값: { text, button } (button 이 있으면 '끝나면 알림 받기' 단추를 함께 보여 줌)
   */
  function workHint(permission) {
    var text = "끝날 때까지 이 탭을 화면에 열어 두세요. 다른 탭으로 옮기면 브라우저가 이 탭을 쉬게 해서 끊길 수 있어요.";
    if (permission === "granted") return { text: text + " 끝나면 알림으로 알려 드려요.", button: "" };
    if (permission === "default") return { text: text, button: "끝나면 알림 받기" };
    return { text: text, button: "" };
  }
  /** 일이 끝났을 때 알림을 보낼지: 알림을 허용했고, 탭이 보이지 않고, 일이 20초 넘게 걸렸을 때만. */
  function shouldNotifyDone(o) {
    o = o || {};
    return o.permission === "granted" && o.hidden === true && Number(o.ms) >= WORK.notifyMinMs;
  }

  /** 기록에서 아직 비어 있는 글 종류만 고릅니다. form 을 주면 다른 틀로 쓴 요약도 아직 없는 것으로 칩니다
   *  (다른 틀로 다시 만들다 끊겼을 때 예전 요약이 남아 있으므로). 틀이 적혀 있지 않은 예전 요약은 회의 틀입니다.
   *  lang 을 주면 다른 언어로 쓴 글도 아직 없는 것으로 칩니다 (언어가 적혀 있지 않은 예전 글은 한국어).
   *  since(ms) 를 주면 그보다 먼저 쓴 글도 아직 없는 것으로 칩니다 (같은 틀로 다시 만들다 끊겼을 때 남아 있는 옛 글). */
  function missingDocs(record, kinds, form, lang, since) {
    var docs = (record && record.docs) || {};
    var from = Number(since) > 0 ? Number(since) : 0;     // 끊긴 일을 시작한 때(ms). 그보다 먼저 쓴 글은 다시 쓰려던 옛 글이다
    return (kinds || []).filter(function (k) {
      if (!(docs[k] && String(docs[k].text || "").trim())) return true;
      if (from && Number(docs[k].made) > 0 && Number(docs[k].made) * 1000 < from) return true;
      if (lang && (docs[k].lang || "ko") !== lang) return true;
      return k === "summary" && !!form && (docs[k].form || "meeting") !== form;
    });
  }

  /** 처음에 넣는 토큰들. 언어를 모르거나 비우면 모델이 스스로 알아내는 토큰을 넣습니다. */
  function coherePrompt(language, mode) {
    var lang = Object.prototype.hasOwnProperty.call(COHERE.languages, String(language || "")) ? COHERE.languages[language] : COHERE.unknownLanguage;
    var m = Object.prototype.hasOwnProperty.call(COHERE.modes, String(mode || "")) ? COHERE.modes[mode] : COHERE.modes.verbatim;
    return [COHERE.startToken].concat(COHERE.prefix, [m, lang]);
  }

  // 512 칸 FFT (제자리 계산, 2의 거듭제곱 길이)
  var fftCache = {};
  function fftTables(n) {
    if (fftCache[n]) return fftCache[n];
    var rev = new Uint16Array(n), bits = Math.round(Math.log(n) / Math.LN2);
    for (var i = 0; i < n; i++) {
      var r = 0;
      for (var b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      rev[i] = r;
    }
    var cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
    for (var k = 0; k < n / 2; k++) { cos[k] = Math.cos(2 * Math.PI * k / n); sin[k] = Math.sin(2 * Math.PI * k / n); }
    return (fftCache[n] = { rev: rev, cos: cos, sin: sin });
  }
  function fftInPlace(re, im) {
    var n = re.length, t = fftTables(n), rev = t.rev, cos = t.cos, sin = t.sin;
    for (var i = 0; i < n; i++) {
      var j = rev[i];
      if (j > i) { var a = re[i]; re[i] = re[j]; re[j] = a; a = im[i]; im[i] = im[j]; im[j] = a; }
    }
    for (var size = 2; size <= n; size <<= 1) {
      var half = size >> 1, step = n / size;
      for (var s = 0; s < n; s += size) {
        for (var k = 0; k < half; k++) {
          var wr = cos[k * step], wi = -sin[k * step];
          var p = s + k, q = p + half;
          var xr = re[q] * wr - im[q] * wi, xi = re[q] * wi + im[q] * wr;
          re[q] = re[p] - xr; im[q] = im[p] - xi;
          re[p] += xr; im[p] += xi;
        }
      }
    }
  }

  // Slaney 멜 눈금 (librosa 와 같은 식)
  var MEL_LOGSTEP = 27 / Math.log(6.4);
  function hzToMel(f) { return f >= 1000 ? 15 + Math.log(f / 1000) * MEL_LOGSTEP : 3 * f / 200; }
  function melToHz(m) { return m >= 15 ? 1000 * Math.exp((m - 15) / MEL_LOGSTEP) : 200 * m / 3; }

  /**
   * 멜 필터 묶음 (세모 필터, 넓이 정규화). 필터마다 0이 아닌 구간만 담습니다.
   * 돌려주는 값: [{ start, weights: Float32Array }] (길이 mels)
   */
  var melCache = null;
  function cohereMelFilters() {
    if (melCache) return melCache;
    var bins = COHERE.nFft / 2 + 1, M = COHERE.mels, nyq = COHERE.sampleRate / 2;
    var melMax = hzToMel(nyq), pts = new Float64Array(M + 2);
    for (var i = 0; i < M + 2; i++) pts[i] = melToHz(melMax * i / (M + 1));
    var out = [];
    for (var m = 0; m < M; m++) {
      var lo = pts[m], mid = pts[m + 1], hi = pts[m + 2], norm = 2 / (hi - lo);
      var start = -1, w = [];
      for (var b = 0; b < bins; b++) {
        var f = nyq * b / (bins - 1);
        var v = Math.max(0, Math.min((f - lo) / (mid - lo), (hi - f) / (hi - mid)));
        if (v > 0) { if (start < 0) start = b; w[b - start] = Math.fround(v) * norm; }
      }
      var arr = new Float32Array(w.length);
      for (var j = 0; j < w.length; j++) arr[j] = w[j] || 0;
      out.push({ start: Math.max(0, start), weights: arr });
    }
    return (melCache = out);
  }

  // 아주 작은 잡음(디더)에 쓰는 난수. 같은 길이의 소리에는 늘 같은 잡음이 나옵니다.
  function seededGauss(seed) {
    var a = (seed >>> 0) || 1, spare = null;
    function uni() {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    return function () {
      if (spare != null) { var s = spare; spare = null; return s; }
      var u = 0, v = 0;
      while (u < 1e-12) u = uni();
      v = uni();
      var r = Math.sqrt(-2 * Math.log(u));
      spare = r * Math.sin(2 * Math.PI * v);
      return r * Math.cos(2 * Math.PI * v);
    };
  }

  /**
   * 16kHz 한 채널 소리를 Cohere 모델이 받는 로그 멜 특징으로 바꿉니다 (모델의 공식 전처리와 같은 순서):
   * 작은 잡음 더하기 → 높은 소리 강조(0.97) → 512칸 FFT(400칸 Hann 창, 160칸씩 이동, 가운데 맞춤)
   * → 세기 → 멜 128칸 → log → 멜 칸마다 평균 0, 표준편차 1.
   * 돌려주는 값: { data: Float32Array(frames*128), frames }. 너무 짧으면 frames=0.
   */
  function cohereFeatures(samples, opts) {
    opts = opts || {};
    var C = COHERE, n = samples ? samples.length : 0, hop = C.hop, N = C.nFft, W = C.winLength, M = C.mels;
    var frames = Math.floor(n / hop);
    if (frames < 2) return { data: new Float32Array(0), frames: 0 };
    var dither = opts.dither == null ? C.dither : opts.dither;
    var x = new Float64Array(n), i;
    if (dither > 0) {
      var g = seededGauss(n);
      for (i = 0; i < n; i++) x[i] = samples[i] + dither * g();
    } else {
      for (i = 0; i < n; i++) x[i] = samples[i];
    }
    for (i = n - 1; i >= 1; i--) x[i] = x[i] - C.preemphasis * x[i - 1];
    var win = new Float64Array(W);
    for (i = 0; i < W; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (W - 1));
    var filters = cohereMelFilters();
    var re = new Float64Array(N), im = new Float64Array(N), bins = N / 2 + 1, power = new Float64Array(bins);
    var data = new Float32Array(frames * M);
    var guard = Math.pow(2, -24), left = (N - W) / 2, half = N / 2;
    for (var t = 0; t < frames; t++) {
      re.fill(0); im.fill(0);
      var base = t * hop - half + left;
      for (var j = 0; j < W; j++) {
        var idx = base + j;
        if (idx >= 0 && idx < n) re[left + j] = x[idx] * win[j];
      }
      fftInPlace(re, im);
      for (var b = 0; b < bins; b++) power[b] = re[b] * re[b] + im[b] * im[b];
      var row = t * M;
      for (var m = 0; m < M; m++) {
        var f = filters[m], w = f.weights, s = 0;
        for (var k = 0; k < w.length; k++) s += w[k] * power[f.start + k];
        data[row + m] = Math.log(s + guard);
      }
    }
    for (var mm = 0; mm < M; mm++) {
      var sum = 0;
      for (t = 0; t < frames; t++) sum += data[t * M + mm];
      var mean = sum / frames, sq = 0;
      for (t = 0; t < frames; t++) { var d = data[t * M + mm] - mean; sq += d * d; }
      var std = Math.sqrt(sq / (frames - 1));
      for (t = 0; t < frames; t++) data[t * M + mm] = (data[t * M + mm] - mean) / (std + 1e-5);
    }
    return { data: data, frames: frames };
  }

  /** 가장 큰 값의 자리 */
  function argmax(arr, from, to) {
    from = from || 0; to = to == null ? arr.length : to;
    var best = from, bv = -Infinity;
    for (var i = from; i < to; i++) { var v = arr[i]; if (v > bv) { bv = v; best = i; } }
    return best - from;
  }

  /**
   * 가장 큰 값의 자리(id)와, 그것을 고른 로그 확률(lp: 전체에 log-softmax 를 했을 때의 그 자리의 값).
   * argmax 와 똑같이 한 번만 훑으면서 함께 셉니다: 지금까지의 가장 큰 값 bv 를 기준으로 exp(v - bv) 를 더해 두고,
   * 더 큰 값이 나오면 그 기준으로 고칩니다. 그래서 아주 크거나 작은 점수에서도 넘치지 않습니다. 셀 수 없으면 lp 는 NaN.
   */
  function pickToken(arr) {
    var best = 0, bv = -Infinity, sum = 0;
    for (var i = 0, n = arr.length; i < n; i++) {
      var v = arr[i];
      if (v > bv) { sum = sum ? sum * Math.exp(bv - v) + 1 : 1; bv = v; best = i; }
      else { var d = v - bv; if (d > -40) sum += Math.exp(d); }      // 이보다 작으면 더해도 달라지지 않는다 (NaN 도 여기서 빠진다)
    }
    return { id: best, lp: sum > 1 ? -Math.log(sum) : sum ? 0 : NaN };
  }

  /** 토큰 끝이 같은 묶음의 되풀이인지. 되풀이면 그 묶음 길이, 아니면 0. */
  function tokenLoop(ids) {
    for (var p = 1; p <= 8; p++) {
      var reps = Math.max(4, Math.ceil(16 / p)), need = p * reps;
      if (ids.length < need) continue;
      var ok = true;
      for (var i = ids.length - need; i < ids.length - p; i++) {
        if (ids[i] !== ids[i + p]) { ok = false; break; }
      }
      if (ok) return p;
    }
    return 0;
  }

  /**
   * 다음 토큰을 하나씩 골라 끝 토큰이 나올 때까지 이어 갑니다 (가장 그럴듯한 것만 고름).
   * step(ids, past) 는 { logits: 마지막 자리의 점수(Float32Array), past } 를 돌려주는 함수입니다 (일꾼이 넣어 줍니다).
   * 같은 토큰 묶음이 계속 되풀이되면 한 번만 남기고 멈춥니다.
   * 돌려주는 값: { ids, lps: 토큰마다 그것을 고른 로그 확률, steps, stopped: "eos"|"max"|"loop" }
   */
  async function cohereGreedy(prompt, step, opts) {
    opts = opts || {};
    var eos = opts.eos == null ? COHERE.eos : opts.eos;
    var maxNew = Math.max(1, Math.min(opts.maxNew || Infinity, COHERE.maxLength - prompt.length));
    var out = [], lps = [], steps = 0, stopped = "max";
    var res = await step(prompt, null);
    for (;;) {
      steps++;
      var pick = pickToken(res.logits), next = pick.id;
      if (next === eos) { stopped = "eos"; break; }
      out.push(next); lps.push(pick.lp);
      var p = tokenLoop(out);
      if (p) {
        var reps = Math.max(4, Math.ceil(16 / p));
        out.length = lps.length = out.length - p * (reps - 1);
        stopped = "loop";
        break;
      }
      if (out.length >= maxNew) break;
      res = await step([next], res.past);
    }
    return { ids: out, lps: lps, steps: steps, stopped: stopped };
  }

  /**
   * tokenizer.json 에서 토큰 번호 → 글 조각 표를 만듭니다.
   * 낱말 표가 [조각, 점수] 목록이든 {조각: 번호} 든 받아들이고, 덧붙인 특수 토큰은 따로 표시합니다.
   * 돌려주는 값: { pieces: [문자열], special: Uint8Array, size, kind, decoder }
   */
  function cohereTokenTable(tokJson) {
    var model = (tokJson && tokJson.model) || {}, vocab = model.vocab, pieces = [];
    if (Array.isArray(vocab)) {
      for (var i = 0; i < vocab.length; i++) pieces[i] = String(Array.isArray(vocab[i]) ? vocab[i][0] : vocab[i]);
    } else if (vocab && typeof vocab === "object") {
      Object.keys(vocab).forEach(function (k) { var id = vocab[k]; if (typeof id === "number" && id >= 0) pieces[id] = k; });
    }
    var added = Array.isArray(tokJson && tokJson.added_tokens) ? tokJson.added_tokens : [];
    var specials = [];
    added.forEach(function (a) {
      if (!a || typeof a.id !== "number" || a.id < 0) return;
      pieces[a.id] = String(a.content == null ? "" : a.content);
      if (a.special) specials.push(a.id);
    });
    var special = new Uint8Array(pieces.length);
    specials.forEach(function (id) { special[id] = 1; });
    for (var j = 0; j < pieces.length; j++) if (pieces[j] == null) pieces[j] = "";
    return {
      pieces: pieces, special: special, size: pieces.length,
      kind: String(model.type || (Array.isArray(vocab) ? "list" : "map")),
      decoder: String((tokJson && tokJson.decoder && tokJson.decoder.type) || "")
    };
  }

  /** 토큰 번호들을 글로 바꿉니다. 특수 토큰은 빼고, ▁ 는 띄어쓰기, <0xHH> 는 글자의 바이트로 읽습니다. */
  function cohereDecode(table, ids) {
    var bytes = [], enc = new TextEncoder();
    (ids || []).forEach(function (id) {
      if (!(id >= 0 && id < table.size) || table.special[id]) return;
      var p = table.pieces[id];
      var hex = /^<0x([0-9A-Fa-f]{2})>$/.exec(p);
      if (hex) { bytes.push(parseInt(hex[1], 16)); return; }
      var b = enc.encode(p.replace(/▁/g, " "));
      for (var i = 0; i < b.length; i++) bytes.push(b[i]);
    });
    return new TextDecoder("utf-8").decode(new Uint8Array(bytes)).replace(/\s+/g, " ").trim();
  }

  /**
   * 문장마다의 점수: 그 문장을 이루는 토큰들의 로그 확률 평균. texts 는 cohereDecode 로 만든 글을 차례대로 나눈 문장들.
   * 토큰이 어느 문장의 것인지는 빈칸을 뺀 글자를 처음부터 세어 압니다 (한 글자를 여러 바이트 토큰으로 나눠 낸 것은 첫 바이트에서 셉니다).
   * 셀 토큰이 없는 문장은 null.
   */
  function sentenceLps(table, ids, lps, texts) {
    var ends = [], n = 0, at = 0, k = 0, sum = [], cnt = [];
    (texts || []).forEach(function (t) { n += nonSpaceLen(t); ends.push(n); sum.push(0); cnt.push(0); });
    if (!ends.length) return [];
    (ids || []).forEach(function (id, i) {
      if (!(id >= 0 && id < table.size) || table.special[id]) return;
      var p = table.pieces[id], hex = /^<0x([0-9A-Fa-f]{2})>$/.exec(p), b = hex ? parseInt(hex[1], 16) : 0;
      var len = !hex ? nonSpaceLen(p.replace(/▁/g, " ")) : b <= 32 || (b & 0xc0) === 0x80 ? 0 : b >= 0xf0 ? 2 : 1;
      while (len && k < ends.length - 1 && at >= ends[k]) k++;      // 이 토큰이 새 글자를 시작하면 그 글자가 든 문장으로
      if (len || at) { if (isFinite(lps[i])) { sum[k] += lps[i]; cnt[k]++; } }
      at += len;
    });
    return ends.map(function (_, i) { return cnt[i] ? Math.round(sum[i] / cnt[i] * 1000) / 1000 : null; });
  }

  // ---------------------------------------------------------------------------
  // 자주 나온 낱말 (설치판 index.html 의 topWords 와 같은 동작)
  // ---------------------------------------------------------------------------
  var KW_TAILS = ["입니다", "습니다", "이라는", "에서는", "으로는", "에서", "에게", "한테", "으로", "이랑", "이라", "라는", "처럼", "보다",
    "까지", "부터", "이나", "이고", "인데", "은", "는", "이", "가", "을", "를", "의", "에", "로", "와", "과", "도", "만", "랑", "나"];
  var KW_ENDS = ["는데", "지만", "니까", "어서", "아서", "해서", "하는", "되는", "있는", "없는", "하고", "되고", "한다", "된다", "했던", "하게", "되게", "면서",
    "다", "요", "죠", "고", "서", "면", "며", "게", "지", "할", "될", "한", "된", "인", "하", "되", "있", "없", "했", "됐", "겠", "았", "었"];
  var KW_STOP = ("그래서 그리고 그런데 근데 그러면 그러니까 그래도 그러나 하지만 이제 일단 지금 아까 약간 그냥 조금 좀더 이런 저런 그런 이렇게 저렇게 그렇게 " +
    "여기 거기 저기 이거 그거 저거 이것 그것 저것 저희 우리 제가 내가 네가 경우 같은 같이 때문 정도 부분 하나 다른 어떤 무슨 이게 그게 저게 뭔가 사실 혹시 " +
    "아니 그럼 네네 예예 오늘 내일 어제 씨가 씨는 씨도 씨를 씨랑 씨한테 아마 진짜 정말 너무 많이 다시 계속 바로 먼저 이번 다음 모두 전부 다들 모든 각각 어디 언제 누가 무엇 뭐가 어떻게 왜냐 " +
    "the and that this with for you are was not but have from they will what there about just like okay yeah").split(" ");
  function topWords(text, limit) {
    var counts = {}, order = [];
    String(text || "").split(/[^가-힣A-Za-z0-9\u00c0-\u00d6\u00d8-\u00f6\u00f8-\u024f\u1e00-\u1eff]+/).forEach(function (tok) {
      if (!tok || /^\d+$/.test(tok)) return;
      var word = tok;
      if (/[가-힣]/.test(tok)) {
        // "식으로", "쪽으로", "앞으로" 같은 말은 낱말이 아니라 이음말이라 뺍니다.
        if (tok.length === 3 && tok.slice(-2) === "으로") return;
        for (var i = 0; i < KW_TAILS.length; i++) {
          var t = KW_TAILS[i];
          if (word.length - t.length >= 2 && word.slice(-t.length) === t) { word = word.slice(0, -t.length); break; }
        }
        if (word.length >= 3 && word.slice(-1) === "들") word = word.slice(0, -1);
        if (KW_ENDS.some(function (e) { return word.slice(-e.length) === e; })) return;
      }
      var key = word.toLowerCase();
      if (word.length < 2 || KW_STOP.indexOf(key) >= 0) return;
      if (!counts[key]) { counts[key] = { word: word, count: 0, first: order.length }; order.push(key); }
      counts[key].count++;
    });
    return order.map(function (k) { return counts[k]; })
      .filter(function (c) { return c.count >= 3; })
      .sort(function (a, b) { return b.count - a.count || a.first - b.first; })
      .slice(0, limit || 10)
      .map(function (c) { return { word: c.word, count: c.count }; });
  }

  // ------------------------------------------------------------------ 클라우드 AI (사용자가 고른 때에만)
  var CLOUD_HOST = "https://generativelanguage.googleapis.com";
  function isLoopback(host) { return host === "localhost" || host === "127.0.0.1"; }
  // 키와 받아쓴 글을 보내는 곳은 구글로 정해져 있습니다. 시험용 주소(?cloud_base=)는 이 페이지가 http://localhost 나 http://127.0.0.1 에서
  // 열렸고, 그 주소도 같은 기기 안(localhost, 127.0.0.1)일 때만 받습니다. 누가 만든 링크로도 키가 다른 곳으로 갈 수 없게 하려는 것입니다.
  // (휴대폰 앱의 페이지는 https://localhost 라서 여기에 들지 않습니다.)
  function cloudBase(page, wanted) {
    if (!wanted || !page || page.protocol !== "http:" || !isLoopback(page.hostname)) return CLOUD_HOST;
    try {
      var u = new URL(String(wanted));
      if (u.protocol === "http:" && isLoopback(u.hostname) && !u.username && !u.password) return u.origin;
    } catch (e) { /* 주소가 아니면 무시 */ }
    return CLOUD_HOST;
  }
  // 부르는 주소는 이것들뿐입니다: 모델 목록, 글 만들기, 받아쓰기(부탁하고 다시 묻기), 올린 소리(상태 보기와 지우기). 소리를 올리는 주소는 cloudUploadOk
  var CLOUD_PATHS = [
    ["GET", /^\/v1beta\/models\?pageSize=1000$/], ["POST", /^\/v1beta\/models\/gemini-[a-z0-9.\-]{1,80}:streamGenerateContent\?alt=sse$/],
    ["POST", /^\/v1beta\/interactions$/], ["GET", /^\/v1beta\/interactions\/[A-Za-z0-9_\-]{1,200}$/],
    ["GET", /^\/v1beta\/files\/[A-Za-z0-9_\-]{1,100}$/], ["DELETE", /^\/v1beta\/files\/[A-Za-z0-9_\-]{1,100}$/]
  ];
  function cloudPathOk(path, method) {
    return CLOUD_PATHS.some(function (x) { return (method === undefined || x[0] === method) && x[1].test(String(path)); });
  }
  // 구글이 알려 준 올릴 주소가 정말 구글의 올리는 곳인지. 아니면 소리도 키도 보내지 않습니다 (설치판의 cloud_upload_ok 와 같은 규칙)
  function cloudUploadOk(url, base) {
    return typeof url === "string" && url.indexOf(base + "/upload/") === 0 && /^[\x21-\x7e]{1,4000}$/.test(url);
  }
  // 클라우드 AI로 받아쓸 소리: 0.1초마다의 크기(자를 자리를 파이썬이 고름), 16비트로 바꾸기, 한 조각을 WAV 파일로
  function soundLevels(audio, sampleRate) {
    var hop = Math.round(sampleRate / 10), n = Math.floor(audio.length / hop), out = new Array(n);
    for (var i = 0; i < n; i++) {
      var sum = 0;
      for (var j = i * hop, end = j + hop; j < end; j++) sum += audio[j] * audio[j];
      out[i] = Math.round(Math.sqrt(sum / hop) * 1e5) / 1e5;
    }
    return out;
  }
  function toPcm16(audio) {
    var out = new Int16Array(audio.length);
    for (var i = 0; i < out.length; i++) { var v = audio[i]; out[i] = v >= 1 ? 32767 : v <= -1 ? -32767 : v * 32767; }
    return out;
  }
  function wavPiece(pcm, from, to, sampleRate) {
    from = Math.max(0, Math.min(from, pcm.length)); to = Math.max(from, Math.min(to, pcm.length));
    var size = (to - from) * 2, out = new Uint8Array(44 + size), d = new DataView(out.buffer);
    [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]].forEach(function (x) { for (var i = 0; i < x[1].length; i++) out[x[0] + i] = x[1].charCodeAt(i); });
    d.setUint32(4, 36 + size, true); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
    d.setUint32(24, sampleRate, true); d.setUint32(28, sampleRate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); d.setUint32(40, size, true);
    new Int16Array(out.buffer, 44).set(pcm.subarray(from, to));
    return out;
  }
  // 흘러오는 글을 줄로 나눕니다. 한 줄이 두 덩어리로 잘려 와도 다 온 뒤에 넘깁니다.
  function lineFeed(onLine) {
    var rest = "";
    return {
      push: function (text) {
        var parts = (rest + text).split("\n");
        rest = parts.pop();
        parts.forEach(function (l) { l = l.replace(/\r$/, ""); if (l) onLine(l); });
      },
      end: function () { var l = rest.replace(/\r$/, ""); rest = ""; if (l) onLine(l); }
    };
  }

  return {
    CLOUD_HOST: CLOUD_HOST, cloudBase: cloudBase, cloudPathOk: cloudPathOk, cloudUploadOk: cloudUploadOk, lineFeed: lineFeed,
    soundLevels: soundLevels, toPcm16: toPcm16, wavPiece: wavPiece,
    TJS_VERSION: TJS_VERSION, TJS_URL: TJS_URL, SAMPLE_RATE: SAMPLE_RATE, LEVELS: LEVELS, LEVEL_KEYS: LEVEL_KEYS,
    levelPlan: levelPlan, sizeText: sizeText, QUALITY_SET: QUALITY_SET, defaultQuality: defaultQuality, pickQuality: pickQuality,
    wordsToChunks: wordsToChunks, splitSentences: splitSentences, isUnsupportedModelError: isUnsupportedModelError,
    mixDown: mixDown, LEVEL: LEVEL, evenLoudness: evenLoudness, rms: rms, planWindows: planWindows,
    offsetSegments: offsetSegments, collapseLoops: collapseLoops, guardSegments: guardSegments,
    HALLUCINATIONS: HALLUCINATIONS, isHallucination: isHallucination, isFillerOnly: isFillerOnly, isStockOnly: isStockOnly,
    dropWindowNoise: dropWindowNoise,
    VAD: VAD, speechSecFromProbs: speechSecFromProbs, speechSpanFromProbs: speechSpanFromProbs, readVadStep: readVadStep, loudSec: loudSec, quietestCut: quietestCut,
    windowTextChars: windowTextChars, needsRetry: needsRetry, transcribeWindow: transcribeWindow,
    speechGaps: speechGaps, holeStats: holeStats, isEchoOf: isEchoOf,
    paragraphPieces: paragraphPieces, pieceRuns: pieceRuns, pieceAt: pieceAt,
    buildParagraphs: buildParagraphs,
    fmtStamp: fmtStamp, fmtClock: fmtClock, fmtDurationKo: fmtDurationKo, objParticle: objParticle,
    speedSentence: speedSentence, remainingText: remainingText, fmtMB: fmtMB, fmtDate: fmtDate,
    fmtLongDate: fmtLongDate, fmtWhen: fmtWhen, recordingExt: recordingExt, recordingName: recordingName,
    recordKind: recordKind, kindLabel: kindLabel,
    baseName: baseName, safeFileName: safeFileName, toTxt: toTxt, splitMatches: splitMatches,
    classifyDecodeError: classifyDecodeError, topWords: topWords,
    COHERE: COHERE, coherePrompt: coherePrompt, cohereMelFilters: cohereMelFilters, cohereFeatures: cohereFeatures,
    fftInPlace: fftInPlace, argmax: argmax, pickToken: pickToken, sentenceLps: sentenceLps, withLp: withLp, tokenLoop: tokenLoop, cohereGreedy: cohereGreedy,
    cohereTokenTable: cohereTokenTable, cohereDecode: cohereDecode, cohereGpuOutputs: cohereGpuOutputs,
    RESCUE: RESCUE, liftQuiet: liftQuiet,
    RESUME: RESUME, SUMMARY_FORMS: SUMMARY_FORMS, knownForm: knownForm, againOf: againOf, folderIn: folderIn, withFolder: withFolder, byCloud: byCloud, onDevice: onDevice, resumePlan: resumePlan, missingDocs: missingDocs,
    DOCS_JOB: DOCS_JOB, docsHeldIn: docsHeldIn, docsOffer: docsOffer,
    SLOT_LOCK: SLOT_LOCK, lockHeld: lockHeld, slotOf: slotOf, slotOver: slotOver, isRecordFile: isRecordFile, sameMark: sameMark, fileStep: fileStep, filePlan: filePlan, filesDirty: filesDirty,
    legacyStep: legacyStep, soundOver: soundOver, unitOf: unitOf, dirtyUnits: dirtyUnits, quickHash: quickHash, oldMark: oldMark, roomFor: roomFor, SOUND_SPARE: SOUND_SPARE,
    saveWhy: saveWhy, troubleText: troubleText, OLD_PAGE: OLD_PAGE, NEW_BUILD: NEW_BUILD, NEW_BUILD_BUSY: NEW_BUILD_BUSY, OLD_TAB: OLD_TAB, liveOf: liveOf, keptList: keptList,
    takeOk: takeOk, takeSeq: takeSeq, takeNote: takeNote, takesView: takesView,
    WORK: WORK, workHint: workHint, shouldNotifyDone: shouldNotifyDone
  };
});
