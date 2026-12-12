// 소리글 웹 시험판 — lib.js 시험
// 쓰는 법: node web/test/lib.test.js
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("../lib.js");

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 300)));
};
const SR = 16000;

// 결정적인 잡음 (같은 값이 매번 나오게)
function noise(n, amp, seed) {
  const out = new Float32Array(n);
  let s = seed || 12345;
  for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; out[i] = ((s / 0x7fffffff) * 2 - 1) * amp; }
  return out;
}
function covers(ws, total) {
  if (!ws.length) return total === 0;
  if (ws[0].start !== 0 || ws[ws.length - 1].end !== total) return false;
  for (let i = 1; i < ws.length; i++) if (ws[i].start !== ws[i - 1].end) return false;
  return ws.every(w => w.end > w.start);
}

// ---------------------------------------------------------------- 조각 나누기
{
  // 70초 말소리(잡음) 가운데 24.0~24.6초, 51.0~51.5초가 조용함
  const sig = noise(70 * SR, 0.3, 7);
  for (let i = 24 * SR; i < 24.6 * SR; i++) sig[i] = 0;
  for (let i = 51 * SR; i < 51.5 * SR; i++) sig[i] = 0.0005;
  const ws = L.planWindows(sig);
  check("windows never longer than 30 s", ws.every(w => w.end - w.start <= 30 * SR), ws.map(w => (w.end - w.start) / SR));
  check("windows cover whole signal, no overlap or gap", covers(ws, sig.length), ws.map(w => [w.start, w.end]));
  check("first cut lands in quiet gap 24.0-24.6 s", ws[0].endSec >= 24.0 && ws[0].endSec <= 24.6, ws[0].endSec);
  check("second cut lands in quiet gap 51.0-51.5 s", ws[1].endSec >= 51.0 && ws[1].endSec <= 51.5, ws[1] && ws[1].endSec);
  check("three windows for 70 s", ws.length === 3, ws.length);
  check("startSec/endSec match samples", ws.every(w => Math.abs(w.startSec - w.start / SR) < 1e-9 && Math.abs(w.endSec - w.end / SR) < 1e-9));
  check("loud windows not silent", ws.every(w => !w.silent));
}
{
  // 10초 말 + 50초 조용함 + 10초 말
  const sig = new Float32Array(70 * SR);
  sig.set(noise(10 * SR, 0.2, 3), 0);
  for (let i = 0; i < 50 * SR; i++) sig[10 * SR + i] = ((i % 7) - 3) * 0.0002; // 아주 작은 바닥 잡음
  sig.set(noise(10 * SR, 0.2, 5), 60 * SR);
  const ws = L.planWindows(sig);
  check("silent region windows covered", covers(ws, sig.length), ws.map(w => [w.startSec, w.endSec, w.silent]));
  check("at least one silent window is flagged", ws.some(w => w.silent), ws.map(w => w.silent));
  check("windows holding speech are not silent", ws.filter(w => w.startSec < 10 || w.endSec > 60).every(w => !w.silent), ws.map(w => [w.startSec, w.endSec, w.silent]));
  const todo = ws.filter(w => !w.silent);
  check("skipping silent windows keeps speech parts", todo.length >= 2 && todo.length < ws.length, todo.length);
  check("no window over 30 s here either", ws.every(w => w.end - w.start <= 30 * SR));
}
{
  const short = noise(12 * SR, 0.1, 9);
  const ws = L.planWindows(short);
  check("short signal is one window", ws.length === 1 && ws[0].start === 0 && ws[0].end === short.length);
  check("empty signal gives no windows", L.planWindows(new Float32Array(0)).length === 0);
  const exact = noise(30 * SR, 0.1, 2);
  check("exactly 30 s is one window", L.planWindows(exact).length === 1);
  const long = noise(95 * 60 * SR / 60, 0.1, 4); // 95초
  const lw = L.planWindows(long);
  check("95 s uniform noise: covered and <=30 s each", covers(lw, long.length) && lw.every(w => w.end - w.start <= 30 * SR) && lw.slice(0, -1).every(w => w.end - w.start >= 20 * SR), lw.map(w => (w.end - w.start) / SR));
  check("all-zero signal is one silent window per chunk", L.planWindows(new Float32Array(40 * SR)).every(w => w.silent));
}
{
  const a = new Float32Array([1, 0, -1]), b = new Float32Array([0, 1, 1]);
  const m = L.mixDown([a, b]);
  check("mixDown averages channels", m.length === 3 && m[0] === 0.5 && m[1] === 0.5 && m[2] === 0);
  const one = L.mixDown([a]);
  check("mixDown mono makes a copy", one !== a && one[2] === -1 && one.buffer !== a.buffer);
}

// ---------------------------------------------------------------- 시각 더하기, 고치기
{
  const segs = L.offsetSegments([
    { timestamp: [0, 4.5], text: " 안녕하세요." },
    { timestamp: [4.5, null], text: " 회의를 시작합니다." },
    { timestamp: [9, 12], text: " 다음" },
  ], 60, 20);
  check("offset added to start/end", segs[0].start === 60 && segs[0].end === 64.5, segs[0]);
  check("null end becomes next start", segs[1].end === 69, segs[1]);
  const last = L.offsetSegments([{ timestamp: [3, null], text: "끝" }], 100, 7.25);
  check("null end on last becomes window end", last[0].start === 103 && last[0].end === 107.25, last[0]);
  const bad = L.offsetSegments([{ timestamp: [5, 2], text: "a" }, { timestamp: [40, 50], text: "b" }, { timestamp: [-3, 1], text: "c" }, { text: "d" }], 10, 30);
  check("end < start repaired to start", bad[0].start === 15 && bad[0].end === 15, bad[0]);
  check("beyond window clamped to window end", bad[1].start === 40 && bad[1].end === 40, bad[1]);
  check("negative start clamped and never before previous start", bad[2].start >= 40, bad[2]);
  check("missing timestamp uses previous end", bad[3].start >= 40 && bad[3].end <= 40, bad[3]);
  check("text kept", bad.map(s => s.text).join("") === "abcd");
}

// ---------------------------------------------------------------- 헛소리 거르기
{
  const mk = (t, s) => ({ start: s || 0, end: (s || 0) + 1, text: t });
  const out = L.guardSegments([], [mk("좋아요"), mk("좋아요"), mk("좋아요"), mk("좋아요"), mk("다음 안건")]);
  check("third identical segment dropped", out.map(s => s.text).join("|") === "좋아요|좋아요|다음 안건", out.map(s => s.text));
  const out2 = L.guardSegments([mk("시청해 주셔서 감사합니다"), mk("시청해 주셔서 감사합니다")], [mk(" 시청해 주셔서 감사합니다 ")]);
  check("repeat across windows dropped (uses kept list)", out2.length === 0, out2);
  const out3 = L.guardSegments([], [mk("..."), mk("  "), mk("♪ ♪"), mk("?!"), mk("네.")]);
  check("punctuation-only segments dropped", out3.length === 1 && out3[0].text === "네.", out3);
  check("loop collapsed (spaced)", L.collapseLoops("감사합니다 감사합니다 감사합니다 감사합니다 감사합니다") === "감사합니다", L.collapseLoops("감사합니다 감사합니다 감사합니다 감사합니다 감사합니다"));
  check("loop collapsed inside sentence", L.guardSegments([], [mk("그래서 네 알겠습니다, 네 알겠습니다, 네 알겠습니다, 네 알겠습니다. 끝")])[0].text === "그래서 네 알겠습니다. 끝",
    L.guardSegments([], [mk("그래서 네 알겠습니다, 네 알겠습니다, 네 알겠습니다, 네 알겠습니다. 끝")])[0].text);
  check("three repeats are kept", L.collapseLoops("좋아 좋아 좋아") === "좋아 좋아 좋아");
  check("numbers not collapsed", L.collapseLoops("10101010 원") === "10101010 원");
  check("normal sentence untouched", L.collapseLoops("오늘 회의는 예산과 일정을 다룹니다.") === "오늘 회의는 예산과 일정을 다룹니다.");
  check("start/end kept by guard", out[0].start === 0 && out[0].end === 1);
}

// ---------------------------------------------------------------- 문단
{
  const segs = [
    { start: 0, end: 2, text: "첫 문장입니다." },
    { start: 2.5, end: 4, text: "이어지는 말." },
    { start: 6.1, end: 8, text: "2초 넘게 쉬고 새 문단." },
    { start: 8.2, end: 9, text: "  " },
    { start: 9.5, end: 10, text: "붙는 말" },
  ];
  const p = L.buildParagraphs(segs);
  check("pause >= 2 s starts new paragraph", p.length === 2 && p[0].text === "첫 문장입니다. 이어지는 말." && p[1].start === 6.1, p);
  check("paragraph keeps first segment start and last end", p[1].start === 6.1 && p[1].end === 10 && p[1].text === "2초 넘게 쉬고 새 문단. 붙는 말", p[1]);
  const exact2 = L.buildParagraphs([{ start: 0, end: 1, text: "a" }, { start: 3, end: 4, text: "b" }]);
  check("exactly 2 s pause splits (>=)", exact2.length === 2);
  const softSegs = [];
  for (let i = 0; i < 8; i++) softSegs.push({ start: i, end: i + 0.9, text: "가".repeat(49) + (i === 6 ? "." : "") });
  const sp = L.buildParagraphs(softSegs);
  // 길이 300 을 넘은 뒤 문장 끝(.)에서 끊음: 0..6 (7*49+1=344) 다음 7 은 새 문단
  check("soft length splits at sentence end", sp.length === 2 && sp[1].start === 7, sp.map(x => [x.start, x.text.length]));
  const hardSegs = [];
  for (let i = 0; i < 20; i++) hardSegs.push({ start: i, end: i + 0.9, text: "나".repeat(100) });
  const hp = L.buildParagraphs(hardSegs);
  check("hard length caps paragraph (no sentence end)", hp.length === 4 && hp.every(x => x.text.replace(/ /g, "").length <= 600), hp.map(x => x.text.length));
  check("empty input gives no paragraphs", L.buildParagraphs([]).length === 0);
}

// ---------------------------------------------------------------- 시각 표시, 길이, 속도
{
  check("stamp mm:ss", L.fmtStamp(0) === "00:00" && L.fmtStamp(65.9) === "01:05" && L.fmtStamp(3599) === "59:59");
  check("stamp h:mm:ss", L.fmtStamp(3600) === "1:00:00" && L.fmtStamp(5025) === "1:23:45", L.fmtStamp(5025));
  check("clock", L.fmtClock(185) === "3:05" && L.fmtClock(3723) === "1:02:03");
  check("duration seconds", L.fmtDurationKo(45) === "45초" && L.fmtDurationKo(0.2) === "1초");
  check("duration minutes+seconds under 10 min", L.fmtDurationKo(200) === "3분 20초" && L.fmtDurationKo(180) === "3분");
  check("duration minutes", L.fmtDurationKo(18 * 60 + 10) === "18분");
  check("duration hours", L.fmtDurationKo(5400) === "1시간 30분" && L.fmtDurationKo(7200) === "2시간", L.fmtDurationKo(5400));
  check("speed sentence hours/minutes", L.speedSentence(5400, 18 * 60) === "녹음 1시간 30분을 18분 만에 받아썼어요", L.speedSentence(5400, 18 * 60));
  check("speed sentence particle 를", L.speedSentence(45, 30) === "녹음 45초를 30초 만에 받아썼어요", L.speedSentence(45, 30));
  check("speed sentence 2시간을", L.speedSentence(7200, 3700) === "녹음 2시간을 1시간 2분 만에 받아썼어요", L.speedSentence(7200, 3700));
  check("speed sentence stopped", L.speedSentence(5400, 420, 1500) === "녹음 1시간 30분 중 앞 25분을 7분 만에 받아썼어요", L.speedSentence(5400, 420, 1500));
  check("remaining hidden before 5%", L.remainingText(100, 0.04) === null && L.remainingText(100, 0) === null);
  check("remaining minutes", L.remainingText(60, 0.1) === "약 9분 남음", L.remainingText(60, 0.1));
  check("remaining hours", L.remainingText(600, 0.1) === "약 1시간 30분 남음", L.remainingText(600, 0.1));
  check("MB format", L.fmtMB(12345678) === "12.3" && L.fmtMB(586000000) === "586");
}

// ---------------------------------------------------------------- 내보내기, 찾기, 이름
{
  const paras = [{ start: 0, text: "첫 문단" }, { start: 3725, text: "둘째 문단" }];
  const t1 = L.toTxt(paras, true);
  check("txt starts with BOM", t1.charCodeAt(0) === 0xFEFF);
  check("txt with stamps, CRLF", t1 === "\uFEFF[00:00] 첫 문단\r\n\r\n[1:02:05] 둘째 문단\r\n", JSON.stringify(t1));
  const t2 = L.toTxt(paras, false);
  check("txt without stamps", t2 === "\uFEFF첫 문단\r\n\r\n둘째 문단\r\n", JSON.stringify(t2));
  check("txt has no bare LF", !/[^\r]\n/.test(t1) && !/[^\r]\n/.test(t2));
  check("txt utf-8 BOM bytes", Buffer.from(t1, "utf8").slice(0, 3).equals(Buffer.from([0xEF, 0xBB, 0xBF])));
  check("txt empty", L.toTxt([], true) === "\uFEFF");
  const sm = L.splitMatches("Wwise 연동과 wwise 설정", "WWISE");
  check("splitMatches case-insensitive", sm.filter(x => x.hit).length === 2 && sm.map(x => x.text).join("") === "Wwise 연동과 wwise 설정", sm);
  check("splitMatches no query", L.splitMatches("abc", " ").length === 1);
  check("baseName strips extension", L.baseName("C:\\녹음\\회의 3월.m4a") === "회의 3월" && L.baseName("a.b.mp3") === "a.b" && L.baseName(".m4a") === ".m4a");
  check("safeFileName", L.safeFileName('a/b:c*?"<>|') === "a_b_c______" && L.safeFileName("  ") === "녹음");
  check("decode error: memory", L.classifyDecodeError(new RangeError("Array buffer allocation failed")) === "memory");
  check("decode error: unsupported", L.classifyDecodeError({ name: "EncodingError", message: "Unable to decode audio data" }) === "unsupported");
}

// ---------------------------------------------------------------- 정확도 계획
{
  check("accurate needs WebGPU with f16", L.levelPlan("accurate", { ok: false }) === null && L.levelPlan("accurate", { ok: true, f16: false }) === null && L.levelPlan("accurate", { ok: true, f16: true }).device === "webgpu");
  check("fast/normal fall back to wasm q8", L.levelPlan("normal", { ok: false }).device === "wasm" && L.levelPlan("normal", { ok: false }).dtype === "q8");
  check("model ids", L.LEVELS.fast.model === "onnx-community/whisper-base" && L.LEVELS.normal.model === "onnx-community/whisper-small" && L.LEVELS.accurate.model === "onnx-community/whisper-large-v3-turbo");
  const workerSrc = fs.readFileSync(path.join(__dirname, "..", "worker.js"), "utf8");
  check("worker pins the same library version as lib.js", workerSrc.includes('const TJS_VERSION = "' + L.TJS_VERSION + '"') && L.TJS_URL === "https://cdn.jsdelivr.net/npm/@huggingface/transformers@" + L.TJS_VERSION);
}

// ---------------------------------------------------------------- 자주 나온 낱말 (uitest/run3.js 와 같은 경우)
{
  const tw = (t, n) => L.topWords(t, n || 10);
  const twWords = (t, n) => tw(t, n).map(x => x.word);
  let twr = tw("도감이 좋아요. 도감을 봤어요. 도감은 새것. 도감. 지도가 있고 지도를 펴고 지도에서 찾고");
  check("topWords strips particles + orders by count", JSON.stringify(twr) === '[{"word":"도감","count":4},{"word":"지도","count":3}]', twr);
  check("topWords drops fillers", twWords("그래서 이제 그래서 이제 그래서 이제 그래서 이제 회의 회의 회의").join() === "회의");
  check("topWords drops verb forms", twWords("됩니다 됩니다 됩니다 하고요 하고요 하고요 했는데 했는데 했는데 예산 예산 예산").join() === "예산");
  check("topWords needs 3 times", twWords("예산이 예산을 일정이 일정을 일정은").join() === "일정");
  const many = ["사과", "포도", "수박", "참외", "딸기", "자두", "앵두", "살구", "매실", "유자", "모과", "대추"].map((x, i) => Array(3 + (i % 2)).fill(x).join(" ")).join(" ");
  twr = twWords(many);
  check("topWords at most 10, ties by first appearance", twr.length === 10 && twr[0] === "포도" && twr[5] === "대추" && twr[6] === "사과" && twr[9] === "앵두", twr);
  check("topWords ignores stamps and numbers", twWords("[12:40] 서버 [12:40] 서버 [12:40] 서버 2026 2026 2026 40 40 40").join() === "서버");
  check("topWords Latin case-insensitive, first form shown", JSON.stringify(tw("Wwise 연동, wwise 설정, WWISE 버전")) === '[{"word":"Wwise","count":3}]');
  // 설치판 함수와 글자 그대로 같은지 (낱말 목록과 함수 몸통)
  const app = fs.readFileSync(path.join(__dirname, "..", "..", "pkg", "Sorigul", "app", "index.html"), "utf8");
  const libSrc = fs.readFileSync(path.join(__dirname, "..", "lib.js"), "utf8");
  const grab = (src) => { const i = src.indexOf("var KW_TAILS"); const j = src.indexOf(".map(function (c) { return { word: c.word, count: c.count }; });", i); return i < 0 || j < 0 ? null : src.slice(i, j).replace(/\s+/g, " "); };
  check("topWords source identical to installed app", grab(app) !== null && grab(app) === grab(libSrc));
}

// ---------------------------------------------------------------- 날짜, 녹음 이름, 기록 종류
{
  const t1 = new Date(2026, 11, 12, 15, 46, 7).getTime();
  check("fmtLongDate", L.fmtLongDate(t1) === "2026년 12월 12일 토요일", L.fmtLongDate(t1));
  check("fmtWhen afternoon", L.fmtWhen(new Date(2026, 11, 2, 17, 32).getTime()) === "2026년 12월 2일 오후 5:32", L.fmtWhen(new Date(2026, 11, 2, 17, 32).getTime()));
  check("fmtWhen midnight = 오전 12", L.fmtWhen(new Date(2026, 0, 5, 0, 5).getTime()) === "2026년 1월 5일 오전 12:05");
  check("fmtWhen noon = 오후 12", L.fmtWhen(new Date(2026, 0, 5, 12, 0).getTime()) === "2026년 1월 5일 오후 12:00");
  check("recordingName webm", L.recordingName(t1, "audio/webm;codecs=opus") === "녹음 2026-12-12 15-46.webm", L.recordingName(t1, "audio/webm;codecs=opus"));
  check("recordingExt", L.recordingExt("audio/ogg") === ".ogg" && L.recordingExt("audio/mp4") === ".m4a" && L.recordingExt("") === ".webm");
  check("recordKind: old record without kind is file", L.recordKind({}) === "file" && L.recordKind({ kind: "record" }) === "record" && L.kindLabel({}) === "파일" && L.kindLabel({ kind: "record" }) === "녹음");
}

console.log("RESULT: " + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
