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
    }
  };

  /** 이 PC 에서 그 정확도를 어떻게 돌릴지. gpu = {ok, f16} */
  function levelPlan(levelKey, gpu) {
    var lv = LEVELS[levelKey];
    if (!lv) return null;
    var gpuOk = !!(gpu && gpu.ok) && (!lv.gpu.needsF16 || !!gpu.f16);
    if (gpuOk) return { level: lv.key, model: lv.model, device: lv.gpu.device, dtype: lv.gpu.dtype, sizeMB: lv.gpu.sizeMB, wasmDtype: "q8" };
    if (!lv.cpu) return null;
    return { level: lv.key, model: lv.model, device: lv.cpu.device, dtype: lv.cpu.dtype, sizeMB: lv.cpu.sizeMB, wasmDtype: "q8" };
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

  /**
   * 모델이 준 조각 [{timestamp:[s,e], text}] 의 시각을 조각 안(0~winDur)으로 바로잡고,
   * 조각 시작 시각(offsetSec)을 더해 [{start, end, text}] 로 돌려줍니다.
   * 끝 시각이 없으면 다음 조각 시작(없으면 조각 끝), 끝이 시작보다 앞이면 시작과 같게 둡니다.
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
      out.push({ start: r2(offsetSec + s), end: r2(offsetSec + e), text: String(c.text == null ? "" : c.text) });
    });
    return out;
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

  /**
   * 헛소리 거르기. kept 는 지금까지 남긴 조각들(바꾸지 않음), incoming 은 새 조각들.
   * 남길 새 조각들만 돌려줍니다 (text 는 다듬어진 상태).
   */
  function guardSegments(kept, incoming) {
    var last = (kept || []).slice(-2).map(function (s) { return normText(s.text); });
    var out = [];
    (incoming || []).forEach(function (seg) {
      var text = normText(collapseLoops(normText(seg.text)));
      if (!text || ONLY_PUNCT.test(text)) return;
      if (last.length === 2 && last[0] === text && last[1] === text) return;
      out.push({ start: seg.start, end: seg.end, text: text });
      last.push(text); if (last.length > 2) last.shift();
    });
    return out;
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
    String(text || "").split(/[^가-힣A-Za-z0-9]+/).forEach(function (tok) {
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

  return {
    TJS_VERSION: TJS_VERSION, TJS_URL: TJS_URL, SAMPLE_RATE: SAMPLE_RATE, LEVELS: LEVELS,
    levelPlan: levelPlan, sizeText: sizeText,
    mixDown: mixDown, rms: rms, planWindows: planWindows,
    offsetSegments: offsetSegments, collapseLoops: collapseLoops, guardSegments: guardSegments,
    buildParagraphs: buildParagraphs,
    fmtStamp: fmtStamp, fmtClock: fmtClock, fmtDurationKo: fmtDurationKo, objParticle: objParticle,
    speedSentence: speedSentence, remainingText: remainingText, fmtMB: fmtMB, fmtDate: fmtDate,
    fmtLongDate: fmtLongDate, fmtWhen: fmtWhen, recordingExt: recordingExt, recordingName: recordingName,
    recordKind: recordKind, kindLabel: kindLabel,
    baseName: baseName, safeFileName: safeFileName, toTxt: toTxt, splitMatches: splitMatches,
    classifyDecodeError: classifyDecodeError, topWords: topWords
  };
});
