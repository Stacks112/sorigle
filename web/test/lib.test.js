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

// ---------------------------------------------------------------- 녹음하는 동안 맡아 두기: 번호, 적어 둘 것, 화면에 줄 것
{
  check("take ids", ["mabc1230one", "a".repeat(40)].every(L.takeOk) && ["", null, "short", "A".repeat(12), "a".repeat(41), "../../../../x", "mabc1230one\n", "mabc1230 one"].every(x => !L.takeOk(x)));
  check("take numbers", L.takeSeq("1") === 1 && L.takeSeq("999999") === 999999 && ["", null, "0", "01", "-1", "1.5", "1e3", "1000000"].every(x => L.takeSeq(x) === 0));
  const q = o => k => (k in o ? o[k] : null), one = L.takeNote("mabc1230one", q({ title: "봄\n화분", memo: "가\n나", marks: "1,2.5", sec: "12", started: "100" }), null, 500);
  check("take note: the first", one.title === "봄 화분" && one.memo === "가\n나" && one.marks.join() === "1,2.5" && one.sec === 12 && one.started === 100 && one.updated === 500 && one.parts === 0 && one.bytes === 0 && one.event === "", one);
  const odd = L.takeNote("mabc1230one", q({ title: "가".repeat(300), marks: "1,x", sec: "nan" }), Object.assign(one, { parts: 3, bytes: 9 }), 600);
  check("take note: odd values never stop it, the count stays", odd.title.length === 200 && odd.marks.length === 0 && odd.sec === 0 && odd.started === 100 && odd.parts === 3 && odd.bytes === 9, odd);
  const v = L.takesView([Object.assign({}, one, { updated: 971, started: 1 }), Object.assign({}, one, { id: "b", updated: 969, started: 5 }), Object.assign({}, one, { id: "c", parts: 0 })], 1000);
  check("take list: newest first, busy for half a minute, empty ones left out", v.map(x => x.id + x.busy).join() === "bfalse,mabc1230onetrue", v);
  const later = L.takeNote("mabc1230one", q({ title: "봄", lock: "b1" }), Object.assign({}, one, { sent: true }), 700);      // 받아쓰기를 시작했다는 표시는 뒤에 온 조각이 지우지 않는다. 잠금은 보낸 그대로
  check("take note: started before stays, the lock is what was sent", later.sent === true && later.lock === "b1" && !("sent" in one) && one.lock === "" && L.takesView([Object.assign(later, { parts: 1 })], 1000)[0].sent === true && v.every(x => x.sent === false), later);
}

// ---------------------------------------------------------------- 클라우드 AI: 보내는 곳은 구글로 정해져 있음
{
  const G = "https://generativelanguage.googleapis.com", T = "http://127.0.0.1:5000", page = (u) => new URL(u);
  check("cloud: the host is Google's", L.CLOUD_HOST === G && L.cloudBase(page("https://stacks112.github.io/sorigle/"), "") === G);
  check("cloud: a test address works only on a local http page", L.cloudBase(page("http://localhost:8080/"), T) === T && L.cloudBase(page("http://127.0.0.1/"), "http://localhost:81/v1?x=1#y") === "http://localhost:81");
  const others = ["https://stacks112.github.io/sorigle/", "https://localhost/", "capacitor://localhost/", "http://localhost.evil.example/", "http://127.0.0.1.evil.example/", "http://192.168.0.2/", "http://[::1]/", "file:///index.html"];
  check("cloud: a crafted link on any other page is ignored", others.every((u) => L.cloudBase(page(u), T) === G && L.cloudBase(page(u), "https://evil.example") === G), others.filter((u) => L.cloudBase(page(u), T) !== G));
  const bad = ["https://evil.example", "http://evil.example", "http://localhost.evil.example", "http://user:pw@127.0.0.1:5000", "http://127.0.0.1@evil.example", "//evil.example", "javascript:alert(1)", "http://localhost:80\\@evil.example", "localhost", "https://127.0.0.1", null, undefined];
  check("cloud: even a local page sends only to this machine or Google", bad.every((u) => [G, "http://localhost"].includes(L.cloudBase(page("http://localhost/"), u))), bad.map((u) => L.cloudBase(page("http://localhost/"), u)));
  check("cloud: no page, no test address", L.cloudBase(null, T) === G);
  check("cloud: only the known calls are allowed", L.cloudPathOk("/v1beta/models?pageSize=1000") && L.cloudPathOk("/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse") &&
    ["/v1beta/models?key=abc", "@evil.example/v1beta/models?pageSize=1000", ".evil.example/", "/v1beta/models/../files:streamGenerateContent?alt=sse", "/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse&key=abc",
      "/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse\n", "/v1beta/models/other:streamGenerateContent?alt=sse",
      "/v1beta/interactions?key=abc", "/v1beta/interactions/a/b", "/v1beta/interactions/../files", "/v1beta/files", "/v1beta/files/", "/v1beta/files/a?key=b", "/v1beta/files/a.b", "/upload/v1beta/files"].every((p) => !L.cloudPathOk(p)));
  check("cloud sound: each call only with its own method", L.cloudPathOk("/v1beta/interactions", "POST") && L.cloudPathOk("/v1beta/interactions/a-1_B", "GET") && L.cloudPathOk("/v1beta/files/a-1", "GET") && L.cloudPathOk("/v1beta/files/a-1", "DELETE") &&
    !L.cloudPathOk("/v1beta/interactions", "GET") && !L.cloudPathOk("/v1beta/files/a-1", "POST") && !L.cloudPathOk("/v1beta/interactions/a", "DELETE") && !L.cloudPathOk("/v1beta/models?pageSize=1000", "POST") && !L.cloudPathOk("/v1beta/models?pageSize=1000", "DELETE"));
  const up = G + "/upload/v1beta/files?upload_id=abc&upload_protocol=resumable";
  check("cloud sound: the bytes go only to Google's upload place", L.cloudUploadOk(up, G) && L.cloudUploadOk(T + "/upload/x", T) &&
    [null, undefined, 3, "", "http" + up.slice(5), up.replace("googleapis.com", "googleapis.com.evil.example"), up.replace("https://", "https://a@"), up.replace("/upload/", "/v1beta/"), up.replace(".com/", ".com:444/"),
      "https://evil.example/upload/v1beta/files", "//evil.example/upload/", "/upload/v1beta/files", up + " x", up + "\n", T + "/upload/x"].every((u) => !L.cloudUploadOk(u, G)));
  check("cloud sound: a remembered choice counts only with a key, and is never the default", L.pickQuality({ quality: "cloud" }, { ok: true }, true) === "cloud" && L.pickQuality({ quality: "cloud", qset: L.QUALITY_SET }, { ok: true }, false) === "cohere" &&
    L.pickQuality({ quality: "cloud", qset: L.QUALITY_SET }, { ok: false }) === "accurate" && L.pickQuality({}, { ok: true }, true) === "cohere" && L.pickQuality({ quality: "fast", qset: L.QUALITY_SET }, { ok: true }, true) === "fast");
  const q = "name=quality%3Dcloud&lang=ko&quality=cloud&live=1";
  check("cloud sound: a kept question can be turned to the device", L.byCloud(q) && L.byCloud("quality=cloud") && !L.byCloud("quality=clouds") && !L.byCloud("name=quality%3Dcloud") && !L.byCloud("") && L.onDevice(q, "cohere") === "name=quality%3Dcloud&lang=ko&quality=cohere&live=1" && L.onDevice("quality=fast", "cohere") === "quality=fast");
  const x = Float32Array.from({ length: 16000 * 2 + 700 }, (_, i) => i < 16000 ? 0 : 0.5 * Math.sin(i / 5)); x[0] = 3; x[1] = -3;
  const pcm = L.toPcm16(x), lev = L.soundLevels(x, 16000), wav = L.wavPiece(pcm, 16000, 32000, 16000), d = new DataView(wav.buffer);
  check("cloud sound: 16-bit samples, clipped", pcm[0] === 32767 && pcm[1] === -32767 && pcm[2] === 0 && Math.abs(pcm[16100] - x[16100] * 32767) < 1);
  check("cloud sound: loudness every 0.1 s", lev.length === 20 && lev[5] === 0 && Math.abs(lev[15] - 0.3536) < 0.01 && Math.abs(lev[0] - Math.sqrt(18 / 1600)) < 0.001, lev);
  check("cloud sound: a WAV of the piece", wav.length === 44 + 32000 && String.fromCharCode(...wav.slice(0, 4), ...wav.slice(8, 16), ...wav.slice(36, 40)) === "RIFFWAVEfmt data" && d.getUint32(4, true) === 36 + 32000 && d.getUint16(20, true) === 1 && d.getUint16(22, true) === 1 &&
    d.getUint32(24, true) === 16000 && d.getUint32(28, true) === 32000 && d.getUint16(32, true) === 2 && d.getUint16(34, true) === 16 && d.getUint32(40, true) === 32000 && d.getInt16(44 + 200, true) === pcm[16100]);
  check("cloud sound: a piece past the end is shorter", L.wavPiece(pcm, 32000, 99999, 16000).length === 44 + 700 * 2 && L.wavPiece(pcm, 99999, 5, 16000).length === 44);
  const got = [], feed = L.lineFeed((l) => got.push(l));
  ["da", "ta: {\"a\":", "1}\r", "\n\r\nda", "ta: 둘\n\n: 숨\ndata: 끝"].forEach((x) => feed.push(x));
  check("cloud: lines cut anywhere come out whole", got.join("|") === 'data: {"a":1}|data: 둘|: 숨', got);
  feed.end(); feed.end();
  check("cloud: the last line without a line break is kept once", got.length === 4 && got[3] === "data: 끝", got);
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
  // 작은 말소리 키우기: 큰 소리 2초, 잡음 2초, 작은 소리 2초, 잡음 2초
  {
    const sr = 16000, tone = (amp, sec) => Float32Array.from({ length: sr * sec }, (_, i) => amp * Math.sin(i * 0.3));
    const noise = sec => Float32Array.from({ length: sr * sec }, (_, i) => 0.001 * Math.sin(i * 1.7));
    const parts = [tone(0.5, 2), noise(2), tone(0.02, 2), noise(2)], x = new Float32Array(sr * 8);
    parts.reduce((off, p) => { x.set(p, off); return off + p.length; }, 0);
    const before = Float32Array.from(x), y = L.evenLoudness(x, sr), r = (v, a, b) => { const part = v.subarray(a * sr, b * sr); let sum = 0; for (let i = 0; i < part.length; i++) sum += part[i] * part[i]; return Math.sqrt(sum / part.length); };
    check("evenLoudness: same length, input untouched, nothing past full scale", y.length === x.length && x.every((v, i) => v === before[i]) && y.every(v => v >= -1 && v <= 1));
    check("evenLoudness: loud speech stays as it is", Math.abs(r(y, 0.5, 1.5) / r(x, 0.5, 1.5) - 1) < 0.05, r(y, 0.5, 1.5) / r(x, 0.5, 1.5));
    check("evenLoudness: quiet speech is lifted, at most eight times", r(y, 4.6, 5.4) / r(x, 4.6, 5.4) > 4 && r(y, 4.6, 5.4) / r(x, 4.6, 5.4) <= 8.01, r(y, 4.6, 5.4) / r(x, 4.6, 5.4));
    check("evenLoudness: background noise far from speech is not lifted", r(y, 7.2, 7.9) / r(x, 7.2, 7.9) < 1.05, r(y, 7.2, 7.9) / r(x, 7.2, 7.9));
    const flat = noise(4), fy = L.evenLoudness(flat, sr);
    check("evenLoudness: a piece with only noise, silence or almost nothing is returned unchanged", fy.every((v, i) => Math.abs(v - flat[i]) < 1e-9) && L.evenLoudness(new Float32Array(sr), sr).every(v => v === 0) && L.evenLoudness(new Float32Array(10), sr).length === 10 && L.evenLoudness(null, sr).length === 0);
  }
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

// ---------------------------------------------------------------- 시험용 Cohere: 정확도 계획과 낱말 시각 → 문장 조각
{
  const c0 = L.levelPlan("cohere", { ok: false }), c1 = L.levelPlan("cohere", { ok: true, f16: false }), c2 = L.levelPlan("cohere", { ok: true, f16: true });
  check("cohere: usable without WebGPU (wasm q4)", c0 && c0.device === "wasm" && c0.dtype === "q4" && c0.engine === "cohere" && c0.model === "kaptionai/cohere-transcribe-2-nano-web" && c0.model === L.COHERE.repo, c0);
  check("cohere: CPU even when WebGPU is there (only the CPU path was checked in a real browser)", c1 && c1.device === "wasm" && c2 && c2.device === "wasm" && c2.dtype === "q4" && c2.sizeMB === c0.sizeMB, [c1, c2]);
  const c3 = L.levelPlan("cohere", { ok: true, f16: true }, { tryGpu: true }), c4 = L.levelPlan("cohere", { ok: false }, { tryGpu: true });
  check("cohere: tryGpu switches to WebGPU only when there is one", c3 && c3.device === "webgpu" && c3.dtype === "q4" && c3.wasmDtype === "q4" && c4 && c4.device === "wasm", [c3, c4]);
  check("tryGpu changes nothing for Whisper levels", JSON.stringify(L.levelPlan("normal", { ok: false }, { tryGpu: true })) === JSON.stringify(L.levelPlan("normal", { ok: false })) && JSON.stringify(L.levelPlan("accurate", { ok: true, f16: true }, { tryGpu: true })) === JSON.stringify(L.levelPlan("accurate", { ok: true, f16: true })));
  check("whisper plans carry engine whisper and q8 fallback", L.levelPlan("normal", { ok: false }).engine === "whisper" && L.levelPlan("accurate", { ok: true, f16: true }).wasmDtype === "q8");
  check("unknown level names give no plan", L.levelPlan("toString", { ok: true }) === null && L.levelPlan("", { ok: true }) === null);
  check("level order ends with Cohere", L.LEVEL_KEYS.join(",") === "fast,normal,accurate,cohere" && L.LEVELS.cohere.label === "Cohere" && L.LEVELS.cohere.trial === undefined);
  const G = { ok: true, f16: true }, N = { ok: false };
  check("default engine: Cohere with WebGPU, accurate without", L.defaultQuality(G) === "cohere" && L.defaultQuality(N) === "accurate" && L.defaultQuality(null) === "accurate");
  check("pick: nothing remembered → the default", L.pickQuality({}, G) === "cohere" && L.pickQuality(null, G) === "cohere" && L.pickQuality({}, N) === "accurate" && L.pickQuality(undefined, null) === "accurate");
  check("pick: a choice saved before the default changed moves to Cohere once (WebGPU only)", L.pickQuality({ quality: "accurate" }, G) === "cohere" && L.pickQuality({ quality: "fast" }, G) === "cohere" && L.pickQuality({ quality: "fast" }, N) === "fast" && L.pickQuality({ quality: "cohere" }, N) === "cohere");
  check("pick: a choice made after the change is kept", L.pickQuality({ quality: "accurate", qset: L.QUALITY_SET }, G) === "accurate" && L.pickQuality({ quality: "fast", qset: L.QUALITY_SET }, G) === "fast" && L.pickQuality({ quality: "cohere", qset: L.QUALITY_SET }, N) === "cohere");
  check("pick: unknown values fall back to the default", L.pickQuality({ quality: "toString", qset: L.QUALITY_SET }, G) === "cohere" && L.pickQuality({ quality: 3, qset: L.QUALITY_SET }, N) === "accurate" && L.pickQuality({ quality: "accurate", qset: 1 }, G) === "cohere");

  const W = (text, s, e) => ({ text, timestamp: [s, e] });
  const a = L.wordsToChunks("오늘 회의를 시작할게요. 예산부터 볼까요? 네", [W("오늘", 0.2, 0.6), W("회의를", 0.6, 1.1), W("시작할게요.", 1.1, 2.0), W("예산부터", 2.3, 2.9), W("볼까요?", 2.9, 3.4), W("네", 3.6, 3.8)], 5);
  check("words: split at sentence ends, joined with spaces", a.map(x => x.text).join("|") === "오늘 회의를 시작할게요.|예산부터 볼까요?|네", a);
  check("words: times from first and last word", a[0].timestamp[0] === 0.2 && a[0].timestamp[1] === 2 && a[1].timestamp[0] === 2.3 && a[2].timestamp[1] === 3.8, a.map(x => x.timestamp));
  const g = L.wordsToChunks("", [W("하나", 0, 0.5), W("둘", 0.6, 1), W("셋", 2.5, 3)], 10);
  check("words: a gap over 1.2s starts a new piece", g.length === 2 && g[0].text === "하나 둘" && g[1].text === "셋" && g[1].timestamp[0] === 2.5, g);
  const long = []; for (let i = 0; i < 40; i++) long.push(W("말" + i, i, i + 0.9));
  const lg = L.wordsToChunks("", long, 40);
  check("words: no piece longer than 15s", lg.length >= 3 && lg.every(x => x.timestamp[1] - x.timestamp[0] <= 15.01) && lg.map(x => x.text).join(" ") === long.map(x => x.text).join(" "), lg.map(x => x.timestamp));
  const m = L.wordsToChunks("", [W("가.", 3, 4), W("나.", 2, 2.5), W("다.", 9, 99), W("라.", -1, 0.5)], 10);
  check("words: times only move forward and stay inside the clip", m.every((x, i) => x.timestamp[0] <= x.timestamp[1] && x.timestamp[1] <= 10 && x.timestamp[0] >= 0 && (i === 0 || x.timestamp[0] >= m[i - 1].timestamp[1])), m.map(x => x.timestamp));
  const n = L.wordsToChunks("", [W("앞.", 1, 2), { text: "가운데." }, W("뒤.", 5, 6)], 8);
  check("words: a word without times keeps its text and sits between its neighbours", n.length === 3 && n[1].text === "가운데." && n[1].timestamp[0] === 2 && n[1].timestamp[1] === 5, n);
  const z = L.wordsToChunks("첫 문장이에요. 둘째 문장은 조금 더 길어요! 끝", [], 12);
  check("no times: sentences spread over the clip by length", z.length === 3 && z[0].timestamp[0] === 0 && z[2].timestamp[1] === 12 && z[0].timestamp[1] === z[1].timestamp[0] && z[1].timestamp[1] - z[1].timestamp[0] > z[0].timestamp[1] - z[0].timestamp[0], z);
  const z2 = L.wordsToChunks("", [{ text: "낱말만", timestamp: [null, null] }, { text: "있어요." }], 4);
  check("no times and no text: words are joined", z2.length === 1 && z2[0].text === "낱말만 있어요." && z2[0].timestamp[1] === 4, z2);
  const j = L.wordsToChunks("今日は会議です。", [W("今日", 0, 0.4), W("は", 0.4, 0.5), W("会議", 0.5, 1), W("です。", 1, 1.4)], 2);
  check("text without spaces is joined without spaces", j.length === 1 && j[0].text === "今日は会議です。", j);
  check("empty input gives no pieces", L.wordsToChunks("", [], 5).length === 0 && L.wordsToChunks(null, null, 5).length === 0 && L.wordsToChunks("  ", [{ text: " " }], 5).length === 0);
  check("full-width sentence marks split too", L.splitSentences("好的。真的吗？是！").length === 3 && L.splitSentences("그래요... \"정말?\" 네").length === 3, L.splitSentences("그래요... \"정말?\" 네"));
  check("unsupported-model errors are recognised", L.isUnsupportedModelError("Error: Unsupported model type: cohere_asr_v2") && !L.isUnsupportedModelError("TypeError: Failed to fetch") && !L.isUnsupportedModelError(""));
  const workerSrc = fs.readFileSync(path.join(__dirname, "..", "worker.js"), "utf8");
  check("worker: the trial model is run directly, not through the pipeline", /model_file_name: name/.test(workerSrc) && /L\.cohereGreedy\(/.test(workerSrc) && !/return_timestamps: "word"/.test(workerSrc));
}

// ---------------------------------------------------------------- 시험용 Cohere 직접 돌리기: 특징, 처음 토큰, 토큰 고르기, 글로 바꾸기
{
  const C = L.COHERE;
  check("cohere config: pinned revision, two graphs with sizes", /^[0-9a-f]{40}$/.test(C.revision) && C.files.length === 2 && C.files[0].path === "q4/encoder.onnx" && C.files[1].path === "q4/decoder.onnx" && C.files.every(f => f.bytes > 1e8) && Math.abs(C.files[0].bytes + C.files[1].bytes - L.LEVELS.cohere.cpu.sizeMB * 1e6) < 1e7);
  check("prompt: start, context, transcript, punctuation, verbatim, language", L.coherePrompt("ko").join() === "13764,7,4,5,221,110" && L.coherePrompt("en").join() === "13764,7,4,5,221,62" && L.coherePrompt("ja", "clean").join() === "13764,7,4,5,222,98");
  check("prompt: no or unknown language → the model's own detection token", L.coherePrompt(null).join() === "13764,7,4,5,221,21" && L.coherePrompt("xx").join() === L.coherePrompt("").join() && L.coherePrompt("toString").join() === L.coherePrompt(null).join());

  // FFT 를 느린 정의식과 견줌
  const re = new Float64Array(16), im = new Float64Array(16), src = [];
  for (let i = 0; i < 16; i++) { src.push(Math.sin(i * 1.3) + 0.3 * Math.cos(i * 0.4) + (i % 3) * 0.1); re[i] = src[i]; }
  L.fftInPlace(re, im);
  let fftErr = 0;
  for (let k = 0; k < 16; k++) {
    let a = 0, b = 0;
    for (let n = 0; n < 16; n++) { a += src[n] * Math.cos(2 * Math.PI * k * n / 16); b -= src[n] * Math.sin(2 * Math.PI * k * n / 16); }
    fftErr = Math.max(fftErr, Math.abs(a - re[k]), Math.abs(b - im[k]));
  }
  check("fft matches the definition", fftErr < 1e-9, fftErr);

  const filt = L.cohereMelFilters();
  check("mel filters: 128 triangles inside 257 bins, rising centre", filt.length === 128 && filt.every(f => f.weights.length >= 1 && f.start >= 0 && f.start + f.weights.length <= 257) && filt[0].start === 1 && filt[127].start + filt[127].weights.length === 256 && filt.every((f, i) => i === 0 || f.start >= filt[i - 1].start), [filt[0].start, filt[127].start, filt[127].weights.length]);

  // 정해 둔 소리로 낸 값을 모델의 공식 전처리(파이썬)를 그대로 옮겨 계산한 값과 견줌 (잡음 더하기는 끔)
  function sig(n) { const a = new Float32Array(n); let s = 12345; for (let i = 0; i < n; i++) { s = (Math.imul(s, 1103515245) + 12345) >>> 0; const r = (s / 4294967296 - 0.5) * 0.02; a[i] = 0.3 * Math.sin(2 * Math.PI * 440 * i / 16000) + 0.2 * Math.sin(2 * Math.PI * 1900 * i / 16000 + 1) + 0.1 * Math.sin(2 * Math.PI * 5200 * i / 16000) * Math.sin(2 * Math.PI * 3 * i / 16000) + r; } return a; }
  const wave = sig(16000 + 77);
  const f0 = L.cohereFeatures(wave, { dither: 0 });
  const golden = [[0, 0, 6.7108], [0, 127, 0.3402], [3, 10, -1.6895], [50, 37, -0.3541], [50, 90, -0.2871], [99, 5, 0.3569], [99, 64, 0.3993], [99, 127, -0.6075]];
  check("features: one row of 128 per 10 ms, last partial hop dropped", f0.frames === 100 && f0.data.length === 100 * 128 && f0.data instanceof Float32Array);
  check("features: values match the reference preprocessing", golden.every(g => Math.abs(f0.data[g[0] * 128 + g[1]] - g[2]) < 2e-3), golden.map(g => f0.data[g[0] * 128 + g[1]]));
  let worst = 0;
  for (let m = 0; m < 128; m++) { let sum = 0, sq = 0; for (let t = 0; t < 100; t++) sum += f0.data[t * 128 + m]; const mean = sum / 100; for (let t = 0; t < 100; t++) sq += Math.pow(f0.data[t * 128 + m] - mean, 2); worst = Math.max(worst, Math.abs(mean), Math.abs(Math.sqrt(sq / 99) - 1)); }
  check("features: every mel band has mean 0 and deviation 1", worst < 1e-3, worst);
  const f1 = L.cohereFeatures(wave), f2 = L.cohereFeatures(wave);
  let same = true, diff = 0;
  for (let i = 0; i < f1.data.length; i++) { if (f1.data[i] !== f2.data[i]) same = false; diff = Math.max(diff, Math.abs(f1.data[i] - f0.data[i])); }
  check("features: the tiny added noise is the same every time and barely changes real sound", same && diff > 0 && diff < 0.05, diff);
  const quiet = L.cohereFeatures(new Float32Array(16000));
  check("features: digital silence gives finite numbers", quiet.frames === 100 && quiet.data.every(v => isFinite(v)));
  check("features: too short → nothing", L.cohereFeatures(new Float32Array(300)).frames === 0 && L.cohereFeatures(new Float32Array(0)).frames === 0 && L.cohereFeatures(null).frames === 0);

  check("argmax over a slice", L.argmax(Float32Array.from([0, 3, 9, 2])) === 2 && L.argmax(Float32Array.from([5, 1, 7, 9, 2, 1]), 3, 6) === 0 && L.argmax(Float32Array.from([-5, -1, -7])) === 1);
  const tm = L.cohereTokenTable({ model: { type: "BPE", vocab: { "<unk>": 0, "\u2581회의": 5, "를": 6, "\u2581시작": 7 } }, added_tokens: [{ id: 0, content: "<unk>", special: true }, { id: 8, content: "<|x|>", special: true }, { id: 9, content: "!", special: false }] });
  check("token table from a piece→id map, added tokens marked", tm.size === 10 && tm.kind === "BPE" && tm.pieces[5] === "\u2581회의" && tm.special[0] === 1 && tm.special[8] === 1 && tm.special[9] === 0 && tm.pieces[3] === "");
  check("decode: specials and out-of-range ids skipped, ▁ becomes a space, edges trimmed", L.cohereDecode(tm, [0, 5, 6, 8, 7, 9, 99, -1]) === "회의를 시작!" && L.cohereDecode(tm, []) === "" && L.cohereDecode(L.cohereTokenTable(null), [1, 2]) === "");

  // ---- 그래픽 메모리에 둘 출력 이름
  const go = L.cohereGpuOutputs("encoder"), gd = L.cohereGpuOutputs("decoder");
  check("gpu outputs: encoder keeps cross_*, decoder keeps present_*, one per layer, never logits",
    Object.keys(go).length === 2 * L.COHERE.layers && go["cross_key.0"] === "gpu-buffer" && go["cross_value." + (L.COHERE.layers - 1)] === "gpu-buffer" &&
    Object.keys(gd).length === 2 * L.COHERE.layers && gd["present_key.0"] === "gpu-buffer" && gd["present_value." + (L.COHERE.layers - 1)] === "gpu-buffer" &&
    !("logits" in gd) && Object.keys(L.cohereGpuOutputs("other")).length === 0, [go, gd]);

  // ---- 탭이 잠들어 끊긴 일을 어디서부터 다시 할지
  const NOW = 1e12, H = 3600 * 1000;
  const mj = { q: "name=a&quality=cohere", name: "a", t: NOW - 10 * 60 * 1000 }, ma = { rid: "20261218-183759-67a109", kinds: ["summary", "minutes", "tasks"], model: "m1", t: NOW - 5 * 60 * 1000 };
  const rp = o => L.resumePlan(Object.assign({ now: NOW, slept: true, resumes: [] }, o));
  check("resume: nothing unless the tab really slept", L.resumePlan({ job: mj, ai: ma, now: NOW, slept: false, resumes: [] }) === null && L.resumePlan() === null && rp({}) === null);
  const pj = rp({ job: mj });
  check("resume: an interrupted transcription restarts with the same settings", pj && pj.do === "transcribe" && pj.q === mj.q && pj.name === "a", pj);
  const pa = rp({ ai: ma, job: mj });
  check("resume: interrupted documents come first and keep record, kinds and model", pa && pa.do === "docs" && pa.rid === ma.rid && pa.kinds.join() === "summary,minutes,tasks" && pa.model === "m1", pa);
  check("resume: unknown kinds dropped, no known kind → not a documents plan", rp({ ai: Object.assign({}, ma, { kinds: ["tasks", "x"] }) }).kinds.join() === "tasks" && rp({ ai: Object.assign({}, ma, { kinds: ["x"] }) }) === null);
  check("resume: a translation mark (never written, but if it were) never restarts documents", rp({ ai: Object.assign({}, ma, { kinds: ["translate"] }) }) === null);
  check("resume: a record id with odd characters is refused", rp({ ai: Object.assign({}, ma, { rid: "a/b?c" }) }) === null && rp({ ai: Object.assign({}, ma, { rid: 5 }) }) === null && rp({ ai: Object.assign({}, ma, { rid: "../x" }), job: mj }).do === "transcribe");
  check("resume: marks older than six hours or from the future are ignored", rp({ job: Object.assign({}, mj, { t: NOW - 7 * H }) }) === null && rp({ ai: Object.assign({}, ma, { t: NOW + 1000 }) }) === null && rp({ job: { q: "", t: NOW - 1 } }) === null && rp({ job: { q: "x", t: 0 } }) === null);
  check("resume: stops after three automatic restarts within an hour", rp({ job: mj, resumes: [NOW - 50 * 60 * 1000, NOW - 30 * 60 * 1000, NOW - 60 * 1000] }) === null && rp({ job: mj, resumes: [NOW - 3 * H, NOW - 30 * 60 * 1000, NOW - 60 * 1000] }).do === "transcribe" && rp({ job: mj, resumes: [NOW - 30 * 60 * 1000, NOW - 60 * 1000] }).do === "transcribe" && rp({ job: mj, resumes: "x" }).do === "transcribe");
  const mjf = Object.assign({}, mj, { q: "name=a&quality=fast&auto=all&form=call" }), pjf = rp({ job: mjf });
  check("resume: a cut-off transcription restarts with the summary form chosen in the dialog (the whole query is kept)", pjf && pjf.do === "transcribe" && pjf.q === mjf.q && /&form=call$/.test(pjf.q), pjf);
  const mjm = Object.assign({}, mj, { q: "name=a&quality=fast&auto=&marks=1.5,60,3601" }), pjm = rp({ job: mjm });
  check("resume: bookmarks made while recording come back with a cut-off transcription (marks stay in the query)", pjm && pjm.do === "transcribe" && pjm.q === mjm.q && /&marks=1\.5,60,3601$/.test(pjm.q), pjm);
  const pf = rp({ ai: Object.assign({}, ma, { kinds: ["summary"], form: "lecture" }) });
  check("resume: an interrupted summary keeps its form; odd or missing forms fall back to meeting", pf && pf.form === "lecture" && pa.form === "meeting" &&
    rp({ ai: Object.assign({}, ma, { form: "x<y" }) }).form === "meeting" && rp({ ai: Object.assign({}, ma, { form: "custom" }) }).form === "custom", [pf, pa]);
  const pfo = rp({ ai: Object.assign({}, ma, { form: "t0a1b2c3d" }) }), py = require("fs").readFileSync(require("path").join(__dirname, "../../pkg/Sorigul/app/sorigul.py"), "utf8");
  const ids = Array.from(/SUMMARY_FORM_NAMES = \{([\s\S]*?)\n\}/.exec(py)[1].matchAll(/"(\w+)": "/g)).map(m => m[1]);
  check("resume: own forms and the newer built-in ones are kept too", pfo.form === "t0a1b2c3d" && rp({ ai: Object.assign({}, ma, { form: "one_on_one" }) }).form === "one_on_one", pfo);
  check("forms: the built-in ids are the installed app's", ids.length === 14 && L.SUMMARY_FORMS.join() === ids.join(), [ids, L.SUMMARY_FORMS]);
  check("forms: which ids can be a form", ids.concat("custom", "t00000000").every(L.knownForm) && !["", "essay", "t0A1B2C3D", "t0a1b2c3d4", "../x", null, 3, "constructor"].some(L.knownForm));
  check("again: the record id is read from a start request", L.againOf("/api/start?name=a&again=20261226-101010-abcdef&lang=ko") === "20261226-101010-abcdef" && L.againOf("again=20261226-101010-abcdef") === "20261226-101010-abcdef" &&
    L.againOf("name=a&lang=ko") === "" && L.againOf("name=again%3D1&x=1") === "" && L.againOf("/api/start?notagain=1") === "" && L.againOf("again=..%2Fx") === "" && L.againOf("again=%E0%A4%A") === "" && L.againOf(null) === "");
  const pag = rp({ job: { q: "again=20261226-101010-abcdef&lang=de&quality=fast", t: NOW - 1000 } });
  check("resume: a cut-off re-transcription keeps its record id", pag && pag.do === "transcribe" && L.againOf(pag.q) === "20261226-101010-abcdef", pag);
  const rf = { docs: { summary: { text: "가", form: "lecture" }, minutes: { text: "나" } } }, rold = { docs: { summary: { text: "가" } } };
  check("missing docs: a summary in another form counts as missing (re-make cut off), same form or no form given does not",
    L.missingDocs(rf, ["summary", "minutes"], "interview").join() === "summary" && L.missingDocs(rf, ["summary", "minutes"], "lecture").join() === "" &&
    L.missingDocs(rf, ["summary"]).join() === "" && L.missingDocs(rold, ["summary"], "meeting").join() === "" && L.missingDocs(rold, ["summary"], "call").join() === "summary" &&
    L.missingDocs(rf, ["minutes"], "call").join() === "");
  const pl = rp({ ai: Object.assign({}, ma, { lang: "ja" }) }), rl = { docs: { summary: { text: "가", lang: "ja" }, minutes: { text: "나" } } };
  check("resume: documents keep the language they were being written in; odd or missing ones are Korean", pl.lang === "ja" && pa.lang === "ko" && rp({ ai: Object.assign({}, ma, { lang: "x<y" }) }).lang === "ko", [pl, pa]);
  check("missing docs: a document in another language counts as missing, one without a language is Korean", L.missingDocs(rl, ["summary", "minutes"], "", "ja").join() === "minutes" &&
    L.missingDocs(rl, ["summary", "minutes"], "", "ko").join() === "summary" && L.missingDocs(rl, ["summary", "minutes"]).join() === "");
  check("missing docs: only kinds with no text yet", L.missingDocs({ docs: { summary: { text: "가" }, minutes: { text: "  " } } }, ["summary", "minutes", "tasks"]).join() === "minutes,tasks" && L.missingDocs(null, ["summary"]).join() === "summary" && L.missingDocs({ docs: {} }, null).length === 0);
  const rs = { docs: { summary: { text: "가", made: (NOW - 20 * 60 * 1000) / 1000 }, minutes: { text: "나", made: (NOW - 2 * 60 * 1000) / 1000 }, tasks: { text: "다" } } };
  check("resume: a documents plan carries when the cut-off job began", pa.since === ma.t, pa);
  check("missing docs: a document written before the cut-off job began counts as missing (re-make cut off); one written during it, or with no time, does not",
    L.missingDocs(rs, ["summary", "minutes", "tasks"], "", "", ma.t).join() === "summary" && L.missingDocs(rs, ["summary", "minutes", "tasks"]).join() === "" &&
    L.missingDocs(rs, ["summary", "minutes"], "", "", 0).join() === "" && L.missingDocs(rs, ["summary"], "", "", "x").join() === "");

  // ---- 끝내지 못한 글 만들기를 이어서 할지 물어도 되는지 (탭이 둘일 때)
  {
    const note = { id: "a1", rid: "20261226-101010-cccccc", created: (NOW - 10 * 60000) / 1000 }, lock = L.DOCS_JOB.lock;
    const ask = o => L.docsOffer(Object.assign({ note, over: [], held: [], beat: 0, now: NOW }, o));
    check("docs offer: names of the locks are read, others are skipped", JSON.stringify(L.docsHeldIn({ held: [{ name: lock + "r1" }, { name: "sorigul-web-busy" }, null, { name: lock + "r2" }], pending: [{ name: lock + "r3" }] })) === '["r1","r2"]' &&
      L.docsHeldIn(null) === null && L.docsHeldIn({}) === null && JSON.stringify(L.docsHeldIn({ held: [] })) === "[]");
    check("docs offer: asked when no tab holds the record", ask() === "ask" && ask({ held: ["20261226-999999-cccccc"] }) === "ask");
    check("docs offer: not while a tab holds the lock, however old the sign of life", ask({ held: [note.rid] }) === "elsewhere" && ask({ held: [note.rid], beat: 1 }) === "elsewhere");
    check("docs offer: with locks a fresh sign of life does not matter (that tab has crashed)", ask({ beat: NOW - 1000 }) === "ask");
    check("docs offer: ended in another tab", ask({ over: ["x", "a1"] }) === "over" && ask({ over: ["a1"], held: [note.rid] }) === "over" && ask({ over: "a1" }) === "ask");
    check("docs offer without locks: only when the sign of life is older than a couple of minutes", ask({ held: null, beat: NOW - 60000 }) === "elsewhere" && ask({ held: null, beat: NOW - L.DOCS_JOB.quietMs }) === "ask" &&
      L.DOCS_JOB.quietMs >= 120000 && L.DOCS_JOB.quietMs > 2 * 60000 && L.DOCS_JOB.everyMs <= 60000);
    check("docs offer without locks: no sign of life, then the start of the job counts", ask({ held: null }) === "ask" && ask({ held: null, note: Object.assign({}, note, { created: NOW / 1000 - 30 }) }) === "elsewhere");
    check("docs offer without locks: a clock set back far does not hide it for good", ask({ held: null, beat: NOW + 3600000 }) === "ask" && ask({ held: undefined, beat: NOW + 5000 }) === "elsewhere");
  }
  // ---- 일하는 동안의 안내와 끝났다는 알림
  const wh = L.workHint("default"), wg = L.workHint("granted");
  check("work hint: asks to keep the tab on screen; offers the notify button only while permission is undecided", /이 탭을 화면에 열어 두세요/.test(wh.text) && wh.button === "끝나면 알림 받기" && wg.button === "" && /알림으로 알려 드려요/.test(wg.text) && L.workHint("denied").button === "" && L.workHint("").button === "" && !/알림/.test(L.workHint(undefined).text));
  check("done notice: only when allowed, the tab is hidden and the work took a while", L.shouldNotifyDone({ permission: "granted", hidden: true, ms: 60000 }) === true && !L.shouldNotifyDone({ permission: "granted", hidden: false, ms: 60000 }) && !L.shouldNotifyDone({ permission: "default", hidden: true, ms: 60000 }) && !L.shouldNotifyDone({ permission: "granted", hidden: true, ms: 5000 }) && !L.shouldNotifyDone());
  check("tokenLoop: repeats of one token or a short group", L.tokenLoop(Array(16).fill(7)) === 1 && L.tokenLoop(Array(15).fill(7)) === 0 && L.tokenLoop([1, 2, 3].concat(Array(8).fill([4, 5]).flat())) === 2 && L.tokenLoop([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]) === 0 && L.tokenLoop([]) === 0);
}

// ---------------------------------------------------------------- 탭이 여럿일 때: 파일마다 할 일, 예전 저장 모양, 탭마다의 칸, 소리 치우기
{
  const R = "20261226-101010-abcdef", rec = R + ".json", bin = R + ".trash.json", snd = R + ".m4a", list = "_folders.json";
  const m = (ino, t, size = 10) => ({ ino, t, size }), seen = (rev, mark) => ({ rev, mark }), cut = rev => ({ rev, gone: true }), at = (rev, t) => ({ rev, t, size: 10 }), dead = (rev, t) => ({ rev, t, gone: true });
  const step = (name, base, store, local) => L.fileStep(name, base, store, local);
  // [이름, 이 탭이 마지막으로 맞춘 판, 저장소, 지금 이 탭의 파일, 할 일, 설명]
  const same = m(1, 100), edit = m(2, 200);
  const table = [
    [rec, seen(1, same), at(1, 100), same, "", "nothing changed"],
    [rec, undefined, undefined, same, "put", "a new file of this tab"],
    [rec, seen(1, same), at(1, 100), edit, "put", "changed here only"],
    [rec, seen(1, same), at(2, 300), same, "load", "changed elsewhere only: never written, read instead"],
    [rec, seen(1, same), at(2, 50), same, "load", "changed elsewhere only, even with an older time (a restored copy)"],
    [rec, undefined, at(1, 100), undefined, "load", "a new file of another tab"],
    [rec, seen(1, same), at(1, 100), undefined, "tomb", "deleted here"],
    [rec, seen(1, same), dead(2, 300), same, "drop", "deleted elsewhere"],
    [rec, seen(1, same), dead(2, 300), undefined, "note", "deleted on both sides"],
    [rec, undefined, dead(2, 300), undefined, "note", "deleted before this tab ever saw it"],
    [rec, cut(2), dead(2, 300), undefined, "", "stays deleted"],
    [rec, seen(1, same), at(2, 150), edit, "put", "both changed: this one is later"],
    [rec, seen(1, same), at(2, 250), edit, "load", "both changed: the other one is later"],
    [rec, seen(1, same), at(2, 200), edit, "load", "both changed at the same moment: what is stored stays"],
    [rec, seen(1, same), dead(2, 150), edit, "drop", "a deleted record does not come back, though the edit is later"],
    [bin, undefined, dead(2, 150), edit, "drop", "nor does a trashed one"],
    [list, seen(1, same), dead(2, 150), edit, "put", "a list that was emptied and written again does"],
    [list, seen(1, same), dead(2, 250), edit, "drop", "unless it was emptied later"],
    [rec, seen(1, same), at(2, 300), undefined, "load", "deleted here without having seen a newer text: the text stays"],
    [rec, cut(2), dead(2, 300), edit, "put", "written again after a delete this tab knew of"],
    [rec, seen(3, same), undefined, same, "put", "the store has lost it: written again"],
    [rec, seen(3, same), undefined, undefined, "forget", "gone from both"],
    [rec, undefined, undefined, undefined, "", "never there"],
  ];
  table.forEach(([n, b, s, l, want, say]) => check("files: " + say, step(n, b, s, l) === want, [step(n, b, s, l), want]));
  // 약속 둘을 모든 경우에: 바뀌지 않은 사본은 쓰지 않는다, 지운 기록은 되살리지 않는다
  let bad = 0, cases = 0;
  for (const b of [undefined, cut(1), cut(2), seen(1, same), seen(2, same)]) for (const s of [undefined, at(1, 100), at(2, 50), at(2, 300), dead(2, 50), dead(2, 300)]) for (const l of [undefined, same, edit]) {
    const x = step(rec, b, s, l); cases++;
    if (x === "put" && s && b && b.mark && L.sameMark(l, b.mark)) bad++;                            // 낡은 사본으로 덮기
    if (x === "put" && s && s.gone && (!b || b.rev !== s.rev)) bad++;                                 // 지운 줄 모르고 되살리기
    if (x === "tomb" && (!b || b.rev !== s.rev)) bad++;                                               // 못 본 새 글을 지우기
  }
  check("files: in every combination no older copy is written, nothing deleted comes back, no unseen text is deleted", bad === 0 && cases === 90, [bad, cases]);

  const plan = (b, s, l) => L.filePlan(b, s, l).map(x => x.name.replace(R, "R") + " " + x.step).join(", ");
  check("files: a plan covers every name once and skips half-written files", plan({ [rec]: seen(1, same) }, { [rec]: at(1, 100), [list]: at(1, 5) }, { [rec]: edit, "a.json.tmp": same }) === "R.json put, _folders.json load");
  const was = { [rec]: seen(1, same), [snd]: seen(1, same) }, news = { [rec]: at(2, 300), [snd]: at(1, 100) };
  check("files: a delete that is taken back takes its sound and its copy in the trash with it", plan(was, news, { [bin]: edit }) === "R.json load, R.m4a load, R.trash.json undo" && plan(was, news, {}) === "R.json load, R.m4a load", plan(was, news, { [bin]: edit }));
  check("files: an ordinary delete does not", plan(was, { [rec]: at(1, 100), [snd]: at(1, 100) }, { [bin]: edit, [snd]: same }) === "R.json tomb, R.trash.json put");
  check("files: whether there is anything to write", !L.filesDirty({}, {}) && !L.filesDirty({ [rec]: seen(1, same) }, { [rec]: same, "x.tmp": same }) && L.filesDirty({ [rec]: seen(1, same) }, { [rec]: edit }) &&
    L.filesDirty({}, { [rec]: same }) && L.filesDirty({ [rec]: seen(1, same) }, {}) && !L.filesDirty({ [rec]: cut(1) }, {}) && L.filesDirty({ [rec]: cut(1) }, { [rec]: same }));
  check("files: which names belong to a record", L.isRecordFile(rec) && L.isRecordFile(bin) && L.isRecordFile(snd) && !L.isRecordFile(list) && !L.isRecordFile("") && !L.isRecordFile("20261226-101010-abcdeg.json"));

  // ---- 예전 저장소에서 한 번만 옮기기. (다 옮겼다는 표시가 있으면 legacyStep 을 부르지도 않는다: backend.test.mjs)
  const copy = (rev, t, size = 10) => ({ rev, t, size, old: true });
  check("old layout: taken when the new store has nothing", L.legacyStep(rec, undefined, 100, 10) === "take" && L.legacyStep("_vocab.json", undefined, 100, 10) === "take");
  check("old layout: over when the new store has the same or newer", L.legacyStep(rec, at(1, 100), 100, 10) === "done" && L.legacyStep(rec, at(1, 200), 100, 10) === "done" && L.legacyStep(rec, copy(1, 100), 100, 10) === "done");
  check("old layout: what the new build has written is never replaced, however new the old file is", L.legacyStep(rec, at(1, 100), 200, 10) === "done" && L.legacyStep("_vocab.json", at(1, 100), 200, 99) === "done" && L.legacyStep("_settings.json", at(3, 100), 9e15, 5) === "done");
  check("old layout: an untouched copy of an unfinished move follows the old file", L.legacyStep(rec, copy(1, 100), 200, 10) === "take" && L.legacyStep(rec, copy(1, 100), 100, 11) === "take" && L.legacyStep(list, copy(1, 200), 100, 10) === "take");
  check("old layout: nothing deleted here is taken again, neither records nor lists", L.legacyStep(rec, dead(1, 100), 200, 10) === "done" && L.legacyStep(bin, dead(1, 100), 200, 10) === "done" && L.legacyStep(list, dead(1, 100), 200, 10) === "done");
  // 옮기지 못해 예전 저장소의 사본으로 도는 동안 (base.old)
  const left = m => ({ rev: 0, t: 100, mark: m, old: true });
  check("old copy in use: left alone, written when edited, marked when deleted", step(rec, left(same), undefined, same) === "" && step(rec, left(same), undefined, edit) === "put" && step(rec, left(same), undefined, undefined) === "tomb");
  check("old copy in use: the same copy moved by another tab is no news", step(rec, left(same), copy(1, 100), same) === "" && step(rec, left(same), copy(1, 100), edit) === "put" && step(rec, left(same), copy(1, 100), undefined) === "tomb");
  check("old copy in use: a newer text of another tab is", step(rec, left(same), at(2, 300), same) === "load" && step(rec, left(same), at(2, 300), undefined) === "load" && step(rec, left(same), dead(2, 300), same) === "drop");
  check("old copy in use: is not something to save", !L.filesDirty({ [rec]: left(same) }, { [rec]: same }) && L.filesDirty({ [rec]: left(same) }, { [rec]: edit }) && L.dirtyUnits({ [rec]: left(same) }, { [rec]: same }).length === 0);

  // ---- 자리가 모자랄 때 하나씩
  const R2 = "20261226-090000-aaaaaa";
  check("one by one: a record goes with all its files, a list by itself", [rec, bin, snd].every(n => L.unitOf(n) === R) && L.unitOf(list) === list && L.unitOf("") === "");
  check("one by one: deletes first, then the newest edit", L.dirtyUnits({ [list]: seen(1, same), [R2 + ".json"]: seen(1, same), "gone.json": seen(1, same) }, { [rec]: m(3, 500), [list]: m(4, 900), [R2 + ".json"]: m(5, 700), "x.tmp": same }).join() === ["gone.json", list, R2, R].join(),
    L.dirtyUnits({ [list]: seen(1, same), [R2 + ".json"]: seen(1, same), "gone.json": seen(1, same) }, { [rec]: m(3, 500), [list]: m(4, 900), [R2 + ".json"]: m(5, 700) }));
  check("one by one: a record moved to the trash is one thing", L.dirtyUnits({ [rec]: seen(1, same) }, { [bin]: edit }).join() === R && L.dirtyUnits({ [rec]: seen(1, same) }, { [rec]: same }).length === 0 && L.dirtyUnits({ [rec]: cut(1) }, {}).length === 0);
  check("copy check: the same bytes give the same value, one changed byte another", L.quickHash(new Uint8Array([1, 2, 3])) === L.quickHash(new Uint8Array([1, 2, 3])) && L.quickHash(new Uint8Array([1, 2, 3])) !== L.quickHash(new Uint8Array([1, 2, 4])) && L.quickHash(new Uint8Array([0])) !== L.quickHash(new Uint8Array([0, 0])) && L.quickHash(new TextEncoder().encode("a")) === 0xe40c292c);
  check("old store's mark", L.oldMark({ n: 3, t: 5 }) === "3:5" && L.oldMark({ n: 3, t: 6 }) !== L.oldMark({ n: 3, t: 5 }) && L.oldMark(null) === "");
  check("room for old sounds: some is left for texts", L.roomFor({ quota: 1e9, usage: 5e8 }, 1e8) && !L.roomFor({ quota: 1e9, usage: 9e8 }, 5e6) && L.roomFor(null, 1e12) && L.roomFor({}, 1e12));
  check("why a save failed", L.saveWhy({ name: "QuotaExceededError" }) === "room" && L.saveWhy(new Error("Quota exceeded")) === "room" && L.saveWhy({ name: "UnknownError" }) === "other" && L.saveWhy(null) === "other");
  const tt = L.troubleText;
  check("notice: nothing to say, nothing said", tt() === "" && tt({ why: "room" }) === "");
  check("notice: what is not saved, what closing does, what to do", /^저장 공간이 모자라서 .*저장하지 못했어요/.test(tt({ why: "room", files: true })) && /이 탭을 닫으면/.test(tt({ why: "room", files: true })) && ["휴지통", "지워서 자리를", "내보내기"].every(x => tt({ why: "room", files: true }).includes(x)));
  check("notice: old records not moved, a sound not kept, another reason", /예전 기록을 새 자리에 저장하지 못했어요. 기록은 예전 자리에 그대로 있고/.test(tt({ why: "room", old: true })) && /녹음 소리를 보관하지 못했어요. 받아쓴 글은 그대로/.test(tt({ why: "room", sound: true })) && !/공간/.test(tt({ why: "other", files: true })));
  // ---- 받아쓰지 못한 녹음
  const K = (id, t, more, q) => ({ id, mark: Object.assign({ q: q === undefined ? "name=x&live=1&lang=ko" : q, t }, more) }), ids = (l, st, me) => L.keptList(l, st, me).map(x => x.id).join();
  check("kept recordings: only what came from the microphone", L.liveOf("a=1&live=1") && L.liveOf("live=1") && L.liveOf("/x?live=1&b") && !L.liveOf("live=10") && !L.liveOf("alive=1") && !L.liveOf() && ids([K("a", 5, { failed: "x" }, "name=f")], null, "me") === "");
  check("kept recordings: failed ones, and those whose tab is gone, newest first", ids([K("a", 5, { failed: "" }), K("b", 9), K("c", 7)], { held: [] }, "me") === "b,c,a");
  check("kept recordings: not one that is being transcribed, nor this tab's own running one", ids([K("a", 5), K("b", 9), K("me", 8)], { held: [{ name: L.SLOT_LOCK + "a" }] }, "me") === "b" && ids([K("a", 5, { failed: "x" })], { held: [{ name: L.SLOT_LOCK + "a" }] }, "me") === "");
  check("kept recordings: without locks only those that say why", ids([K("a", 5), K("b", 9, { failed: "x" }), { id: "z", mark: null }], null, "me") === "b");

  const now = new Date(2026, 11, 26, 12, 0, 0).getTime();
  check("sounds: kept while the record has its placeholder", !L.soundOver(R, { [snd]: at(1, 1) }, now) && !L.soundOver(R, { [snd]: at(1, 1), [rec]: dead(2, 1) }, now));
  check("sounds: cleared once the record is destroyed", L.soundOver(R, { [snd]: dead(2, 1), [rec]: dead(2, 1) }, now));
  check("sounds: without a trace, only after a day", !L.soundOver(R, {}, now) && !L.soundOver(R, { [rec]: at(1, 1) }, now) && L.soundOver("20261225-101010-abcdef", {}, now) && !L.soundOver("20270101-000000-abcdef", {}, now));
  check("sounds: a recording kept for resuming is not a record's", !L.soundOver("__inflight__", {}, now) && !L.soundOver("__inflight__:ab", {}, now) && !L.soundOver("", {}, now));

  check("slots: one per tab", L.slotOf("job_inflight:ab12", "job_inflight") === "ab12" && L.slotOf("job_inflight", "job_inflight") === "" && L.slotOf("job_inflight2:a", "job_inflight") === "" && L.slotOf(null, "x") === "");
  check("slots: cleared only when nobody can come back for them", !L.slotOver(now - 3600000, now, false) && L.slotOver(now - L.RESUME.maxAgeMs - 1, now, false) && !L.slotOver(now - L.RESUME.maxAgeMs - 1, now, true) && L.slotOver(undefined, now, false) && L.slotOver(now + 1000, now, false));
  check("slots: whose tab is at work", L.lockHeld({ held: [{ name: L.SLOT_LOCK + "ab" }] }, L.SLOT_LOCK + "ab") && !L.lockHeld({ held: [{ name: L.SLOT_LOCK + "ab" }] }, L.SLOT_LOCK + "cd") && !L.lockHeld(null, "x") && !L.lockHeld({}, "x"));

  const q = "name=" + encodeURIComponent("가 & 나.m4a") + "&folder=" + encodeURIComponent("주간 회의") + "&lang=ko";
  check("start query: folder read, changed and dropped, the rest untouched", L.folderIn(q) === "주간 회의" && L.folderIn("folder=a+b") === "a b" && L.folderIn("name=folder") === "" && L.folderIn("folder=%E0%A4%A") === "" && L.folderIn() === "" &&
    L.withFolder(q, "") === "name=" + encodeURIComponent("가 & 나.m4a") + "&lang=ko" && L.folderIn(L.withFolder(q, "큰 & 회의")) === "큰 & 회의" && L.withFolder(q, "큰").startsWith("name=" + encodeURIComponent("가 & 나.m4a") + "&lang=ko"), L.withFolder(q, "큰"));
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

// ---------------------------------------------------------------- 지어낸 말 거르기 (자막 표시, 뜻 없는 소리, 인사말만 있는 창)
{
  const mk = (t, s, e) => ({ start: s || 0, end: e == null ? (s || 0) + 1 : e, text: t });
  const halluc = ["한글자막 by 홍길동", "자막 by 홍길동", "한글 자막 제공: 홍길동", "자막 제작 홍길동", "시청해주셔서 감사합니다.", "시청해 주셔서 감사합니다!",
    "구독과 좋아요 부탁드려요", "다음 영상에서 만나요", "XYZ 뉴스 홍길동입니다.", "QRS뉴스 홍길동 입니다", "Thanks for watching!", "Thank you for watching.", "Subtitles by 홍길동"];
  check("hallucination list catches credit/outro lines", halluc.every(L.isHallucination), halluc.filter(x => !L.isHallucination(x)));
  const real = ["오늘 회의 자막 작업 일정 정해요", "감사합니다", "뉴스 기사 보셨어요?", "구독료가 올랐어요", "다음 회의에서 만나요", "영상 편집은 홍길동 님이 맡아요"];
  check("hallucination list leaves real sentences", real.every(x => !L.isHallucination(x)), real.filter(L.isHallucination));
  check("hallucination patterns kept in one exported array", Array.isArray(L.HALLUCINATIONS) && L.HALLUCINATIONS.length >= 10 && L.HALLUCINATIONS.every(r => r instanceof RegExp));
  const fillers = ["아", "아 아", "아아", "음...", "어 어 어", "으음", "에", "오!", "흠, 흠", "  아 . 아  "];
  check("filler-only lines detected", fillers.every(L.isFillerOnly), fillers.filter(x => !L.isFillerOnly(x)));
  const answers = ["네", "예", "응", "아니요", "맞아요", "네 네", "아 그래요", "음 좋아요", "어 그거요", "...", ""];
  check("short real answers are not fillers", answers.every(x => !L.isFillerOnly(x)), answers.filter(L.isFillerOnly));
  check("stock-only detection", L.isStockOnly("안녕하세요. 감사합니다. 감사합니다.") && L.isStockOnly("수고하셨습니다!") && L.isStockOnly("고맙습니다 고맙습니다") &&
    !L.isStockOnly("안녕하세요 오늘 안건은 예산이에요") && !L.isStockOnly("네 감사합니다") && !L.isStockOnly(""));

  const g = L.guardSegments([], [mk("한글자막 by 홍길동"), mk("아 아"), mk("네"), mk("음..."), mk("예산을 봐요"), mk("시청해 주셔서 감사합니다")]);
  check("guard always drops credit lines and fillers, keeps 네", g.map(x => x.text).join("|") === "네|예산을 봐요", g.map(x => x.text));

  // 창 하나가 인사말뿐이고 글이 적음 → 통째로 버림
  const w1 = L.dropWindowNoise([mk("안녕하세요.", 3, 5), mk("감사합니다. 감사합니다.", 20, 24)], 30);
  check("stock-only sparse window dropped", w1.length === 0, w1);
  const w1b = L.dropWindowNoise([mk("안녕하세요.", 3, 5), mk("아 아", 8, 9), mk("감사합니다.", 20, 24), mk("한글자막 by 홍길동", 26, 29)], 30);
  check("stock-only after removing fillers/credits also dropped", w1b.length === 0, w1b);
  // 인사말이 다른 말과 함께 있으면 남음
  const w2 = L.dropWindowNoise([mk("안녕하세요.", 0, 2), mk("오늘은 예산과 일정을 이야기할게요.", 2, 6)], 30);
  check("greeting next to real speech kept", w2.length === 2 && w2[0].text === "안녕하세요.", w2);
  // 인사말뿐이어도 창이 짧아서 촘촘하면 남음 (진짜로 한 인사)
  const w3 = L.dropWindowNoise([mk("안녕하세요. 감사합니다.", 0, 3)], 4);
  check("stock-only but dense (short window) kept", w3.length === 1, w3);
  check("rate threshold ~1 letter/s (punctuation not counted): 15 letters in 14 s kept, in 16 s dropped",
    L.dropWindowNoise([mk("안녕하세요. 감사합니다. 감사합니다.")], 14).length === 1 && L.dropWindowNoise([mk("안녕하세요. 감사합니다. 감사합니다.")], 16).length === 0);
  const w4 = L.dropWindowNoise([mk("  감사합니다 감사합니다 감사합니다 감사합니다 감사합니다  ", 0, 25)], 25);
  check("looped stock phrase collapsed then dropped as sparse", w4.length === 0, w4);
  const w5 = L.dropWindowNoise([mk(" 오늘   회의 ", 1, 2)], 30);
  check("dropWindowNoise tidies text and keeps times", w5.length === 1 && w5[0].text === "오늘 회의" && w5[0].start === 1 && w5[0].end === 2, w5);
}

// ---------------------------------------------------------------- 말소리 찾기 도우미
{
  check("VAD constants", L.VAD.model === "onnx-community/silero-vad" && L.VAD.frame === 512 && L.VAD.frameSec === 0.032 && L.VAD.stateSize === 256 && L.VAD.threshold === 0.35 && L.VAD.minSpeechSec === 0.4 && L.VAD.retrySpeechSec === 8);
  const probs = new Array(100); for (let i = 0; i < 100; i++) probs[i] = i < 25 ? 0.9 : (i === 30 ? 0.35 : 0.1);
  check("speechSec = frames >= 0.35 × 0.032", L.speechSecFromProbs(probs) === 0.83, L.speechSecFromProbs(probs));
  check("speechSec empty", L.speechSecFromProbs(new Float32Array(0)) === 0 && L.speechSecFromProbs(null) === 0);
  const okState = { data: new Float32Array(256), dims: [2, 1, 128] };
  const good = L.readVadStep({ output: { data: new Float32Array([0.7]), dims: [1, 1] }, stateN: okState });
  check("readVadStep accepts a proper result", good && Math.abs(good.prob - 0.7) < 1e-6 && good.state === okState);
  const bads = [null, {}, { output: { data: [] }, stateN: okState }, { output: { data: [NaN] }, stateN: okState }, { output: { data: [3] }, stateN: okState },
    { output: { data: [0.5] } }, { output: { data: [0.5] }, stateN: { data: new Float32Array(128) } }, { output: { data: [0.5] }, stateN: { data: new Float32Array(256), dims: [1, 2, 128] } },
    { output: { data: [0.5] }, stateN: { data: Object.assign(new Float32Array(256), { 5: Infinity }) } }];
  check("readVadStep rejects wrong shapes and non-finite values", bads.every(b => L.readVadStep(b) === null), bads.map(b => !!L.readVadStep(b)));
  const sig = new Float32Array(10 * SR); sig.set(noise(3 * SR, 0.1, 2), 2 * SR);
  check("loudSec counts 0.2 s frames above 0.003", L.loudSec(sig) === 3, L.loudSec(sig));
  check("loudSec of silence is 0", L.loudSec(new Float32Array(SR)) === 0);
  const s2 = noise(30 * SR, 0.2, 8); for (let i = 13 * SR; i < 13 * SR + 600; i++) s2[i] = 0;
  const cut = L.quietestCut(s2, 512);
  check("quietestCut lands in the quiet spot of the middle third", cut >= 13 * SR && cut <= 13 * SR + 600, cut / SR);
  const s3 = noise(30 * SR, 0.2, 8); for (let i = 3 * SR; i < 4 * SR; i++) s3[i] = 0; // 조용한 곳이 가운데 1/3 밖
  const c3 = L.quietestCut(s3, 512);
  check("quietestCut stays inside the middle third", c3 >= 10 * SR && c3 <= 20 * SR, c3 / SR);
  check("needsRetry rule", L.needsRetry(20, 4) && !L.needsRetry(20, 25) && !L.needsRetry(7.9, 0) && L.needsRetry(8, 7));
  check("windowTextChars counts kept text only", L.windowTextChars([{ text: " 아 아", timestamp: [0, 2] }, { text: " 예산 회의", timestamp: [2, 4] }], 20) === 4);
}

// ---------------------------------------------------------------- 창 하나 받아쓰기 순서 (가짜 말소리 찾기, 가짜 받아쓰기)
(async () => {
  const sr = SR;
  const win = noise(20 * sr, 0.2, 11); for (let i = 9 * sr; i < 9 * sr + 2000; i++) win[i] = 0;
  const fake = (speech, answers) => {
    const calls = [];
    return { calls, deps: { sampleRate: sr, detectSpeech: () => Promise.resolve(speech), transcribe: s => { calls.push(s.length); return Promise.resolve(answers[calls.length - 1] || []); } } };
  };
  let f = fake(0.2, []);
  let r = await L.transcribeWindow(win, f.deps);
  check("window: < 0.4 s speech → not transcribed, noSpeech", r.noSpeech && r.chunks.length === 0 && f.calls.length === 0 && r.vad && r.speechSec === 0.2, r);
  f = fake(12, [[{ text: " 오늘 회의는 예산 이야기부터 할게요. 그리고 일정을 정해요.", timestamp: [0, 6] }]]);
  r = await L.transcribeWindow(win, f.deps);
  check("window: enough text → one pass, no retry", !r.noSpeech && !r.retried && f.calls.length === 1 && f.calls[0] === win.length && r.chunks.length === 1, r);
  f = fake(18, [[{ text: " 아 아", timestamp: [0, 20] }], [{ text: " 예산은 다음 주에 다시 볼게요.", timestamp: [0, 4] }, { text: " 일정이 빠듯해요.", timestamp: [5, null] }], [{ text: " 저도 그렇게 생각해요. 자료는 제가 보낼게요.", timestamp: [1, 6] }]]);
  r = await L.transcribeWindow(win, f.deps);
  const cutS = f.calls[1];
  check("window: speech-rich but empty → retried as two halves", r.retried && r.retryUsed && f.calls.length === 3 && f.calls[1] + f.calls[2] === win.length && cutS >= 9 * sr && cutS <= 9 * sr + 2000, [f.calls, r.retried]);
  check("window: halves merged, second half shifted by the cut", r.chunks.length === 3 && r.chunks[2].timestamp[0] === Math.round((1 + cutS / sr) * 100) / 100 && r.chunks[1].timestamp[1] === null, r.chunks);
  f = fake(18, [[{ text: " 예산 이야기", timestamp: [0, 2] }], [{ text: " 아", timestamp: [0, 1] }], [{ text: " 음", timestamp: [0, 1] }]]);
  r = await L.transcribeWindow(win, f.deps);
  check("window: retry kept only when it gives more text", r.retried && !r.retryUsed && r.chunks.length === 1 && r.chunks[0].text === " 예산 이야기", r);
  // 말소리 찾기가 꺼짐(null): 건너뛰지 않고, 소리 세기로 다시 받아쓰기를 정함
  f = fake(null, [[{ text: " 아 아", timestamp: [0, 20] }], [{ text: " 첫 절반에서 나온 긴 문장이에요 정말로요.", timestamp: [0, 5] }], []]);
  r = await L.transcribeWindow(win, f.deps);
  check("window: detector off → loud time stands in, retry still works", !r.vad && !r.noSpeech && r.speechSec >= 19 && r.retried && r.retryUsed && f.calls.length === 3, r);
  f = fake(null, [[]]);
  r = await L.transcribeWindow(new Float32Array(20 * sr), f.deps);
  check("window: detector off never skips (old behaviour)", !r.noSpeech && f.calls.length === 1 && r.speechSec === 0, r);
  // 받아쓴 조각 사이 빈 곳에 말소리가 들리면 그 자리만 따로 한 번 더 받아씀 (지어낸 글로 시험)
  const frames = Math.floor(20 / 0.032);
  const probsFor = spans => { const p = new Float32Array(frames); spans.forEach(([a, b]) => { for (let i = Math.floor(a / 0.032); i < Math.min(frames, Math.ceil(b / 0.032)); i++) p[i] = 0.9; }); return p; };
  const span = spans => { const p = probsFor(spans); const sp = L.speechSpanFromProbs(p); sp.probs = p; return sp; };
  const g1 = L.speechGaps([{ text: " 처음 말", timestamp: [0, 4] }, { text: " 끝 말", timestamp: [15, 19] }], probsFor([[0, 4], [7, 11], [15, 19]]), 20);
  check("gaps: a hole with speech between two pieces is found (padded)", g1.length === 1 && g1[0].from >= 6.6 && g1[0].from <= 7 && g1[0].to >= 11 && g1[0].to <= 11.4 && g1[0].speechSec >= 3.9, g1);
  check("gaps: quiet holes and short holes are left alone", L.speechGaps([{ text: " 처음 말", timestamp: [0, 4] }, { text: " 끝 말", timestamp: [15, 19] }], probsFor([[0, 4], [15, 19]]), 20).length === 0 &&
    L.speechGaps([{ text: " 처음 말", timestamp: [0, 9] }, { text: " 끝 말", timestamp: [11, 19] }], probsFor([[0, 20]]), 20).length === 0 && L.speechGaps([], null, 20).length === 0);
  // 작게 말한 소리 (확률이 낮게 나오는 곳)도 넉넉히 길면 빈 곳으로 잡힘
  const softProbs = (loud, soft) => { const p = probsFor(loud); soft.forEach(([a, b]) => { for (let i = Math.floor(a / 0.032); i < Math.min(frames, Math.ceil(b / 0.032)); i++) p[i] = 0.15; }); return p; };
  const two = [{ text: " 처음 말", timestamp: [0, 4] }, { text: " 끝 말", timestamp: [15, 19] }];
  const gq = L.speechGaps(two, softProbs([[0, 4], [15, 19]], [[7, 11]]), 20);
  check("gaps: a hole with quiet speech is found from its first to its last quiet frame", gq.length === 1 && gq[0].from >= 6.6 && gq[0].from <= 7 && gq[0].to >= 11 && gq[0].to <= 11.4 && gq[0].speechSec === 0 && gq[0].softSec >= 3.9, gq);
  check("gaps: a hole with only a moment of quiet sound is left alone", L.speechGaps(two, softProbs([[0, 4], [15, 19]], [[7, 8]]), 20).length === 0);
  const hs = L.holeStats(two, softProbs([[0, 4], [15, 19]], [[7, 11]]), 20);
  check("gaps: hole stats count the seconds at each level", hs.length === 1 && hs[0][0] === 4 && hs[0][1] === 15 && hs[0][2] === 0 && hs[0][3] === 0 && hs[0][4] >= 3.9 && hs[0][5] >= 3.9 && L.holeStats(two, null, 20).length === 0, hs);
  check("gaps: at most three per window, in time order", (() => { const g = L.speechGaps([{ text: " 가", timestamp: [0, 0.5] }, { text: " 나", timestamp: [4, 4.5] }, { text: " 다", timestamp: [8, 8.5] }, { text: " 라", timestamp: [12, 12.5] }, { text: " 마", timestamp: [16, 16.5] }], probsFor([[0, 20]]), 20); return g.length === 3 && g[0].from < g[1].from && g[1].from < g[2].from; })());
  check("echo: repeated text is recognised, new text is not", L.isEchoOf("예산은 다음 주에 봐요", "오늘은 예산은 다음 주에 봐요 그리고 끝") && L.isEchoOf("예산은 다음주에 봐요!", "예산은 다음 주에 봐요") && !L.isEchoOf("자료는 제가 보낼게요", "예산은 다음 주에 봐요") && L.isEchoOf("네", "아무 글"));
  // 작은 소리 키우기는 또렷한 말소리가 넉넉한 조각에서만
  {
    const seen = [], heard = [];
    const mk = (rawSec, liftedSec) => ({ sampleRate: sr, level: x => { seen.push("level"); const y = new Float32Array(x.length); y.fill(0.5); return y; },
      detectSpeech: x => { seen.push(x[0] === 0.5 ? "vad-lifted" : "vad-raw"); return Promise.resolve(x[0] === 0.5 ? liftedSec : rawSec); },
      transcribe: x => { heard.push(x[0]); return Promise.resolve([{ text: " 충분히 긴 글을 받아쓴 조각입니다 정말로요", timestamp: [0, 5] }]); } });
    let lr = await L.transcribeWindow(new Float32Array(sr * 6), mk(0.1, 9));
    check("level: a window without speech is skipped and never lifted", lr.noSpeech === true && lr.levelled === false && seen.join() === "vad-raw" && heard.length === 0, seen);
    seen.length = 0;
    lr = await L.transcribeWindow(new Float32Array(sr * 6), mk(1.5, 9));
    check("level: a window with only a little clear speech is transcribed as it is", lr.levelled === false && seen.join() === "vad-raw" && heard.length >= 1 && heard[0] === 0, [seen, heard]);
    seen.length = 0; heard.length = 0;
    lr = await L.transcribeWindow(new Float32Array(sr * 6), mk(4, 5));
    check("level: a window with clear speech is lifted, checked for speech again and then transcribed", lr.levelled === true && seen.join() === "vad-raw,level,vad-lifted" && heard[0] === 0.5 && lr.speechSec === 5, [seen, heard, lr.speechSec]);
    seen.length = 0; heard.length = 0;
    const noLevel = mk(4, 5); delete noLevel.level;
    lr = await L.transcribeWindow(new Float32Array(sr * 6), noLevel);
    check("level: without a lifting step nothing changes", lr.levelled === false && seen.join() === "vad-raw" && heard[0] === 0);
  }
  // 통째로 작게 녹음된 조각: 키워서 말소리를 다시 찾아봄
  {
    const tone = (amp, sec) => { const x = new Float32Array(sr * sec); for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin(i * 0.3); return x; };
    const q = L.liftQuiet(tone(0.01, 6), sr);
    check("rescue: a wholly quiet piece is scaled up to the target level", q && q.gain > 10 && q.gain < 12 && q.samples.length === sr * 6 && Math.abs(L.rms(q.samples, 0, sr) - 0.08) < 0.01, q && q.gain);
    check("rescue: loud enough, far too quiet or too short pieces are left alone", L.liftQuiet(tone(0.2, 6), sr) === null && L.liftQuiet(tone(0.0005, 6), sr) === null && L.liftQuiet(new Float32Array(sr * 6), sr) === null && L.liftQuiet(tone(0.01, 0.1), sr) === null);
    const big = L.liftQuiet(Float32Array.from(tone(0.02, 6), (v, i) => i === 5 ? 0.9 : v), sr);
    check("rescue: scaled samples never leave the -1..1 range", big && big.samples[5] === 1 && big.samples.every(v => v >= -1 && v <= 1));
    const seen = [], heard = [];
    const mk = (rawSec, rescuedSec, liftedSec) => ({ sampleRate: sr,
      rescue: x => { seen.push("rescue"); const y = new Float32Array(x.length); y.fill(0.25); return { samples: y, gain: 5 }; },
      level: x => { seen.push("level"); const y = new Float32Array(x.length); y.fill(0.5); return y; },
      detectSpeech: x => { const k = x[0] === 0.5 ? "vad-lifted" : x[0] === 0.25 ? "vad-rescued" : "vad-raw"; seen.push(k); return Promise.resolve(k === "vad-lifted" ? liftedSec : k === "vad-rescued" ? rescuedSec : rawSec); },
      transcribe: x => { heard.push(x[0]); return Promise.resolve([{ text: " 충분히 긴 글을 받아쓴 조각입니다 정말로요", timestamp: [0, 5] }]); } });
    let rr = await L.transcribeWindow(new Float32Array(sr * 6), mk(0.2, 5, 5.5));
    check("rescue: speech found only after scaling up → that piece is transcribed from the louder sound", rr.rescued === true && rr.noSpeech === false && seen.join() === "vad-raw,rescue,vad-rescued,level,vad-lifted" && heard[0] === 0.5 && rr.rescue.gain === 5 && rr.rescue.before === 0.2 && rr.rescue.after === 5 && rr.speechSec === 5.5, [seen, heard, rr.rescue]);
    seen.length = 0; heard.length = 0;
    rr = await L.transcribeWindow(new Float32Array(sr * 6), mk(0.2, 2.5, 9));
    check("rescue: too little speech even after scaling → skipped as before", !rr.rescued && rr.noSpeech === true && seen.join() === "vad-raw,rescue,vad-rescued" && heard.length === 0, seen);
    seen.length = 0; heard.length = 0;
    rr = await L.transcribeWindow(new Float32Array(sr * 6), mk(1.5, 2.9, 9));
    check("rescue: a piece with a little speech that scaling does not improve is transcribed as it was", !rr.rescued && rr.noSpeech === false && heard[0] === 0 && rr.speechSec === 1.5, [seen, heard]);
    seen.length = 0; heard.length = 0;
    rr = await L.transcribeWindow(new Float32Array(sr * 6), mk(4, 9, 5));
    check("rescue: a piece with clear speech is never scaled", !rr.rescued && seen.join() === "vad-raw,level,vad-lifted" && heard[0] === 0.5, seen);
    seen.length = 0; heard.length = 0;
    const none = mk(0.2, 5, 5.5); none.rescue = () => null;
    rr = await L.transcribeWindow(new Float32Array(sr * 6), none);
    check("rescue: nothing to scale → skipped as before", !rr.rescued && rr.noSpeech === true && seen.join() === "vad-raw" && heard.length === 0, seen);
  }
  const gapFake = (sp, answers) => { const calls = []; return { calls, deps: { sampleRate: sr, detectSpeech: () => Promise.resolve(sp), transcribe: x => { calls.push(x.length); return Promise.resolve(answers[calls.length - 1] || []); } } }; };
  const firstPass = [{ text: " 오늘 회의는 예산 이야기부터 할게요.", timestamp: [0, 4] }, { text: " 일정은 다음 주에 정해요.", timestamp: [15, 19] }];
  f = gapFake(span([[0, 4], [7, 11], [15, 19]]), [firstPass, [{ text: " 자료는 제가 내일 보낼게요.", timestamp: [0.5, 3.5] }]]);
  r = await L.transcribeWindow(win, f.deps);
  check("gap fill: the skipped stretch is transcribed alone and put in time order", r.gaps === 1 && r.gapFilled === 1 && f.calls.length === 2 && f.calls[1] < 6 * sr && r.chunks.length === 3 && /자료는/.test(r.chunks[1].text) && r.chunks[1].timestamp[0] >= 7 && r.chunks[1].timestamp[1] <= 11.5, [f.calls, r.chunks]);
  f = gapFake(span([[0, 4], [7, 11], [15, 19]]), [firstPass, [{ text: " 오늘 회의는 예산 이야기부터 할게요", timestamp: [0, 3] }]]);
  r = await L.transcribeWindow(win, f.deps);
  check("gap fill: text that only repeats what is there is not added", r.gaps === 1 && r.gapFilled === 0 && r.chunks.length === 2, r.chunks);
  f = gapFake(span([[0, 4], [7, 11], [15, 19]]), [firstPass, [{ text: " " + "같은 말이 계속 되풀이돼요 ".repeat(12), timestamp: [0, 4] }]]);
  r = await L.transcribeWindow(win, f.deps);
  check("gap fill: runaway repeated text (far too many letters per second) is dropped", r.gapFilled === 0 && r.chunks.length === 2, r.chunks);
  f = gapFake(span([[0, 4], [7, 11], [15, 19]]), [firstPass, [{ text: " 감사합니다.", timestamp: [0, 2] }]]);
  r = await L.transcribeWindow(win, f.deps);
  check("gap fill: a lone stock greeting is not added", r.gapFilled === 0 && r.chunks.length === 2, r.chunks);
  f = gapFake(12, [firstPass]);
  r = await L.transcribeWindow(win, f.deps);
  check("gap fill: without per-frame speech values nothing extra is run", r.gaps === 0 && f.calls.length === 1 && r.chunks.length === 2);
  f = fake(NaN, [[{ text: " 네", timestamp: [0, 1] }]]);
  r = await L.transcribeWindow(win, f.deps);
  check("window: non-finite speech value treated as detector off", !r.vad && !r.noSpeech && f.calls.length >= 1 && f.calls[0] === win.length, r);
  let failed = null;
  await L.transcribeWindow(win, { sampleRate: sr, detectSpeech: () => Promise.resolve(5), transcribe: () => Promise.reject(new Error("boom")) }).catch(e => { failed = e; });
  check("window: transcribe error propagates (worker handles it)", failed && failed.message === "boom");
  // 말소리 없는 앞뒤 잘라 내기: 시각이 실제 말과 맞아야 함
  const sp = L.speechSpanFromProbs(Float32Array.from([0, 0, 0.9, 0.1, 0.8, 0]));
  check("span: first/last speech frame", sp.speechSec === 0.06 && sp.firstSec === 0.06 && sp.lastSec === 0.16, sp);
  const none = L.speechSpanFromProbs(new Float32Array(4));
  check("span: no speech → nulls", none.speechSec === 0 && none.firstSec === null && none.lastSec === null, none);
  f = fake({ speechSec: 6, firstSec: 11, lastSec: 17.5 }, [[{ text: " 오늘 회의는 예산 이야기부터 할게요.", timestamp: [0, 3] }, { text: " 일정도 정해요.", timestamp: [3.5, null] }]]);
  r = await L.transcribeWindow(win, f.deps);
  check("trim: long lead-in and tail cut before transcribing", f.calls.length === 1 && f.calls[0] === Math.ceil(17.8 * sr) - Math.floor(10.7 * sr), f.calls);
  check("trim: times shifted back to window time", r.chunks[0].timestamp[0] === 10.7 && r.chunks[0].timestamp[1] === 13.7 && r.chunks[1].timestamp[0] === 14.2 && r.chunks[1].timestamp[1] === null && r.trimSec === 10.7, r);
  f = fake({ speechSec: 15, firstSec: 0.5, lastSec: 19.6 }, [[{ text: " 오늘 회의는 예산 이야기부터 할게요. 그리고 일정을 정해요.", timestamp: [0, 6] }]]);
  r = await L.transcribeWindow(win, f.deps);
  check("trim: short lead-in and tail left alone", f.calls[0] === win.length && r.chunks[0].timestamp[0] === 0 && r.trimSec === 0, r);
  f = fake({ speechSec: 0.2, firstSec: 3, lastSec: 3.2 }, []);
  r = await L.transcribeWindow(win, f.deps);
  check("trim: span object with too little speech → noSpeech", r.noSpeech && f.calls.length === 0);
})().then(() => workerTests()).then(() => {
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
}, e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });

// ---------------------------------------------------------------- 문단 안의 문장 조각, 찾기 토막, 지금 조각 찾기
{
  const segs = [
    { start: 0, end: 2, text: "첫 문장입니다." }, { start: 2.5, end: 4, text: "이어지는 말." },
    { start: 6.1, end: 8, text: "2초 넘게 쉬고 새 문단." }, { start: 9.5, end: 10, text: "붙는 말" },
  ];
  const paras = L.buildParagraphs(segs);
  const pcs = L.paragraphPieces(paras, segs);
  check("pieces: one per segment, char ranges join back to paragraph", pcs.length === 2 && pcs[0].length === 2 && pcs[1].length === 2 &&
    pcs.every((list, i) => list.map(p => paras[i].text.slice(p.from, p.to)).join(" ") === paras[i].text), pcs);
  check("pieces carry segment times", pcs[0][1].start === 2.5 && pcs[0][1].end === 4 && pcs[1][0].start === 6.1 && !pcs[0][0].whole);
  const old = L.paragraphPieces(paras, []);
  check("old record without segments: whole paragraph is one piece", old.every((l, i) => l.length === 1 && l[0].whole && l[0].start === paras[i].start && l[0].end === paras[i].end && l[0].to === paras[i].text.length));
  const odd = L.paragraphPieces([{ start: 0, end: 4, text: "다른 글" }, paras[1]], segs);
  check("mismatching paragraph falls back, later paragraph still matched", odd[0][0].whole && odd[1].length === 2 && !odd[1][0].whole, odd);
  check("pieces with no paragraphs", L.paragraphPieces([], segs).length === 0);

  const text = paras[0].text; // "첫 문장입니다. 이어지는 말."
  let pr = L.pieceRuns(text, pcs[0], "");
  check("runs without search: span, gap, span; text identical", pr.hits === 0 && pr.runs.map(r => r.piece).join(",") === "0,-1,1" && pr.runs.map(r => r.text).join("") === text, pr.runs);
  pr = L.pieceRuns(text, pcs[0], "문장");
  check("runs with a hit inside a piece", pr.hits === 1 && pr.runs.filter(r => r.hit >= 0).map(r => r.text + "@" + r.piece).join() === "문장@0" && pr.runs.map(r => r.text).join("") === text, pr.runs);
  pr = L.pieceRuns(text, pcs[0], "다. 이어");
  check("hit across a piece boundary counts once, split into parts", pr.hits === 1 && pr.runs.filter(r => r.hit === 0).map(r => r.piece).join() === "0,-1,1" && pr.runs.map(r => r.text).join("") === text, pr.runs);
  pr = L.pieceRuns("예산예산", [{ from: 0, to: 4 }], "예산");
  check("adjacent hits stay separate", pr.hits === 2 && pr.runs.length === 2 && pr.runs[0].hit === 0 && pr.runs[1].hit === 1);

  const starts = [0, 2.5, 6.1, 9.5];
  check("pieceAt inside, at start, in gap, before first, after last", L.pieceAt(starts, 1) === 0 && L.pieceAt(starts, 2.5) === 1 && L.pieceAt(starts, 5) === 1 && L.pieceAt([1, 2], 0.5) === -1 && L.pieceAt(starts, 999) === 3 && L.pieceAt([], 3) === -1 && L.pieceAt(starts, NaN) === -1);
  const big = []; for (let i = 0; i < 1500; i++) big.push(i * 3.6);
  check("pieceAt on 1,500 pieces", L.pieceAt(big, 3600) === 1000 && L.pieceAt(big, 3601) === 1000 && L.pieceAt(big, 5396.5) === 1499 && L.pieceAt(big, 3.59) === 0);
}

// ---------------------------------------------------------------- 확인할 곳: 고른 토큰의 로그 확률, 문장마다의 점수, 점수가 조각을 따라가는 길
{
  // 견줄 셈: 차례대로 log-softmax 를 그대로 한다 (가장 큰 값을 먼저 찾고 그다음에 다시 훑는다)
  const slow = a => {
    let m = -Infinity, at = 0; a.forEach((v, i) => { if (v > m) { m = v; at = i; } });
    let sum = 0; a.forEach(v => { const e = Math.exp(v - m); if (e === e) sum += e; });
    return { id: at, lp: -Math.log(sum) };
  };
  const rnd = (() => { let s = 12345; return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648; })();
  const kinds = { "small": () => rnd() * 4 - 2, "like a real model": () => rnd() * 30 - 25, "very large": () => 1e4 + rnd() * 20, "very negative": () => -1e4 - rnd() * 20, "both at once": () => (rnd() < 0.5 ? -1 : 1) * rnd() * 1e6, "all but equal": () => 7 + rnd() * 1e-3 };
  Object.keys(kinds).forEach(name => {
    let worst = 0, same = true;
    for (let n = 0; n < 40; n++) {
      const a = Float32Array.from({ length: n % 2 ? 16384 : 1 + Math.floor(rnd() * 50) }, kinds[name]), p = L.pickToken(a), q = slow(a);
      same = same && p.id === q.id && p.id === L.argmax(a); worst = Math.max(worst, Math.abs(p.lp - q.lp));
    }
    check("token score: same pick as argmax, same value as a plain log-softmax (" + name + ")", same && worst < 1e-9, [same, worst]);
  });
  const up = Float32Array.from({ length: 5000 }, (_, i) => i / 100), down = up.slice().reverse();
  check("token score: the order of the scores does not matter", Math.abs(L.pickToken(up).lp - L.pickToken(down).lp) < 1e-9 && L.pickToken(up).id === 4999 && L.pickToken(down).id === 0);
  const lp = (...a) => L.pickToken(Float32Array.from(a)).lp;
  check("token score: equal scores share, the first one is taken", Math.abs(lp(3, 3) + Math.log(2)) < 1e-9 && L.pickToken(Float32Array.from([1, 3, 3])).id === 1 && lp(3) === 0 && !Object.is(lp(3), -0));
  check("token score: -Infinity counts for nothing", Math.abs(lp(-Infinity, 1, -Infinity, 1) + Math.log(2)) < 1e-9 && lp(-Infinity, 4) === 0 && lp(9, -Infinity) === 0);
  check("token score: NaN is passed over, +Infinity is certain, nothing to pick from is NaN", Math.abs(lp(NaN, 2, NaN, 2) + Math.log(2)) < 1e-9 && lp(1, Infinity, 5) === 0 && Number.isNaN(lp()) && Number.isNaN(lp(NaN, NaN)) && Number.isNaN(lp(-Infinity)));
  check("token score: never above 0", Array.from({ length: 200 }, () => L.pickToken(Float32Array.from({ length: 9 }, () => rnd() * 60 - 30)).lp).every(v => v <= 0));

  const tb = L.cohereTokenTable({ model: { type: "BPE", vocab: { "<unk>": 0, "\u2581회의": 1, "를": 2, ".": 3, "\u2581네": 4, "<0xEC>": 5, "<0x95>": 6, "<0x88>": 7, "\u2581": 8, "요.": 9, "<0xF0>": 10, "<0x9F>": 11, "<0x8C>": 12, "<0xB1>": 13 } }, added_tokens: [{ id: 0, content: "<unk>", special: true }] });
  const by = (ids, lps) => { const text = L.cohereDecode(tb, ids); return [text, L.sentenceLps(tb, ids, lps, L.wordsToChunks(text, [], 10).map(c => c.text))]; };
  check("sentence scores: each sentence gets the mean of its own tokens", JSON.stringify(by([1, 2, 3, 4, 3, 1, 9], [-1, -2, -3, -0.5, -0.1, -4, -6])) === JSON.stringify(["회의를. 네. 회의요.", [-2, -0.3, -5]]), by([1, 2, 3, 4, 3, 1, 9], [-1, -2, -3, -0.5, -0.1, -4, -6]));
  check("sentence scores: a letter made of byte tokens belongs to one sentence", JSON.stringify(by([4, 3, 8, 5, 6, 7, 9, 10, 11, 12, 13], [-1, -1, -1, -3, -3, -3, -3, -5, -5, -5, -5])) === JSON.stringify(["네. 안요.\u{1F331}", [-1, -3, -5]]), by([4, 3, 8, 5, 6, 7, 9, 10, 11, 12, 13], [-1, -1, -1, -3, -3, -3, -3, -5, -5, -5, -5]));
  check("sentence scores: special tokens, NaN and unknown ids are left out", JSON.stringify(by([0, 1, 99, -1, 2, 3], [-50, -1, -50, -50, NaN, -3])) === JSON.stringify(["회의를.", [-2]]), by([0, 1, 99, -1, 2, 3], [-50, -1, -50, -50, NaN, -3]));
  check("sentence scores: nothing to go by is null, and no sentences are no scores", JSON.stringify(L.sentenceLps(tb, [1], [NaN], ["회의"])) === "[null]" && JSON.stringify(L.sentenceLps(tb, undefined, undefined, ["회의"])) === "[null]" && L.sentenceLps(tb, [1], [-1], []).length === 0);
  let whole = true;      // 글자 수를 세는 법이 글을 만드는 법과 맞는지: 문장마다 쓴 토큰을 다 더하면 모든 토큰이다
  for (let n = 0; n < 200; n++) {
    const ids = Array.from({ length: 1 + Math.floor(rnd() * 40) }, () => 1 + Math.floor(rnd() * 4)), lps = ids.map(() => -rnd()), text = L.cohereDecode(tb, ids), ts = L.wordsToChunks(text, [], 10).map(c => c.text), got = L.sentenceLps(tb, ids, lps, ts);
    let k = 0, i = 0; const want = [];      // 마침표 토큰(3)이 이어진 끝에서 문장이 끝난다
    while (i < ids.length) { let s = 0, c = 0; while (i < ids.length) { s += lps[i]; c++; const end = ids[i] === 3 && ids[i + 1] !== 3; i++; if (end) break; } want[k++] = Math.round(s / c * 1000) / 1000; }
    if (JSON.stringify(got) !== JSON.stringify(want)) { whole = [text, got, want]; break; }
  }
  check("sentence scores: two hundred made-up token rows, counted another way", whole === true, whole);

  const C = (a, b, text, lp) => Object.assign({ timestamp: [a, b], text }, lp === undefined ? {} : { lp });
  const segs = L.offsetSegments([C(0, 2, " 화분을 옮겨요.", -0.5), C(2, null, "물을 줘요."), C(3, 4, "흙", NaN)], 10, 5);
  check("a score goes with its piece; a piece without one gets no field", segs[0].lp === -0.5 && !("lp" in segs[1]) && !("lp" in segs[2]) && segs[0].start === 10, segs);
  check("and through both noise filters", L.dropWindowNoise(segs, 5)[0].lp === -0.5 && !("lp" in L.dropWindowNoise(segs, 5)[1]) && L.guardSegments([], segs)[0].lp === -0.5 && JSON.stringify(L.guardSegments([], [{ start: 0, end: 1, text: "가나다" }])) === '[{"start":0,"end":1,"text":"가나다"}]');
}

// ---------------------------------------------------------------- 일꾼(worker.js)을 가짜 도구로 돌려 보기
// worker.js 를 vm 에서 읽습니다. import "./lib.js" 는 빼고 self.SorigulLib 에 이 lib 을 넣고,
// 도구 불러오기(import(TJS_URL))는 가짜 도구로 바꿉니다. 진짜 모델은 여기서 돌릴 수 없습니다.
async function workerTests() {
  const vm = require("vm");
  {
    // 토큰 고르기: 끝 토큰에서 멈춤, 한도에서 멈춤, 되풀이에서 멈춤. step 에는 처음엔 처음 토큰 전부, 그 뒤로는 하나씩.
    const calls = [];
    const mk = seq => (ids, past) => { calls.push({ ids: ids.slice(), past }); const lg = new Float32Array(50); const n = (past || 0) + 1; lg[n <= seq.length ? seq[n - 1] : 3] = 1; return Promise.resolve({ logits: lg, past: n }); };
    let r = await L.cohereGreedy([10, 11, 12], mk([20, 21, 22]));
    const e = Math.E, flat = -Math.log(1 + 49 / e);      // 고른 것만 1, 나머지 49개는 0
    check("greedy: the score of every token taken, not of the end token", r.lps.length === 3 && r.lps.every(v => Math.abs(v - flat) < 1e-9), r.lps);
    check("greedy: stops at the end token, prompt first then one token at a time", r.ids.join() === "20,21,22" && r.stopped === "eos" && r.steps === 4 && calls[0].ids.join() === "10,11,12" && calls[0].past === null && calls[1].ids.join() === "20" && calls[1].past === 1 && calls.length === 4, r);
    r = await L.cohereGreedy([10], mk([20, 21, 22, 23, 24, 25]), { maxNew: 4 });
    check("greedy: stops at the limit", r.ids.join() === "20,21,22,23" && r.stopped === "max", r);
    r = await L.cohereGreedy([10], mk([20, 21].concat(Array(40).fill(30))));
    check("greedy: a repeating token is kept once and stops the run", r.ids.join() === "20,21,30" && r.stopped === "loop", r);
    check("greedy: and its scores with it", r.lps.length === 3, r.lps);
    r = await L.cohereGreedy(Array(510).fill(1), mk(Array(30).fill(0).map((_, i) => 5 + i)));
    check("greedy: never longer than the model's limit", r.ids.length === 2 && r.stopped === "max", r.ids.length);
  }
  const src = fs.readFileSync(path.join(__dirname, "..", "worker.js"), "utf8");
  const pageSrc = fs.readFileSync(path.join(__dirname, "..", "backend.js"), "utf8");
  const spkSrc = fs.readFileSync(path.join(__dirname, "..", "spk-worker.js"), "utf8");
  const vs = [(/var V = "([0-9a-z]+)";/.exec(pageSrc) || [])[1], (/import "\.\/speakers\.js\?v=([0-9a-z]+)"/.exec(spkSrc) || [])[1], (/import "\.\/lib\.js\?v=([0-9a-z]+)"/.exec(src) || [])[1]];
  check("page and workers ask for the same file version", !!vs[0] && vs[0] === vs[1] && vs[1] === vs[2] && /"worker\.js\?v=" \+ V/.test(pageSrc), vs);
  check("worker loads lib.js from its own folder", /^import "\.\/lib\.js\?v=[0-9a-z]+";$/m.test(src) && /const L = self\.SorigulLib;/.test(src));
  const patched = src.replace(/^import "\.\/lib\.js\?v=[0-9a-z]+";$/m, "").replace("await import(TJS_URL)", "await __fakeImport(TJS_URL)");
  check("worker source patchable for test", patched !== src && !/\bimport\s*\(/.test(patched) && !/^import /m.test(patched));

  // 가짜 도구: Tensor, AutoModel(말소리 찾기), pipeline(받아쓰기)
  function makeLib(opts) {
    const log = { vadCalls: [], asr: [], states: [] };
    class Tensor { constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; } }
    const vadModel = function (inputs) {
      log.vadCalls.push(inputs);
      if (opts.vadBadAt != null && log.vadCalls.length >= opts.vadBadAt) return Promise.resolve({ output: { data: [NaN] }, stateN: new Tensor("float32", new Float32Array(256), [2, 1, 128]) });
      log.states.push(inputs.state);
      const x = inputs.input.data; let e = 0; for (let i = 0; i < x.length; i++) e += x[i] * x[i];
      const loud = Math.sqrt(e / x.length) > 0.01;
      const st = new Float32Array(256); st[0] = inputs.state.data[0] + 1; // 상태가 이어지는지 보려고 하나씩 셈
      return Promise.resolve({ output: new Tensor("float32", new Float32Array([loud ? 0.9 : 0.05]), [1, 1]), stateN: new Tensor("float32", st, [2, 1, 128]) });
    };
    // 가짜 Cohere 그래프: encoder 는 cross_* 를, decoder 는 정해 둔 토큰을 차례로 가장 높은 점수로 돌려줍니다.
    log.graphs = []; log.enc = []; log.dec = []; log.made = 0; log.disposed = 0; log.twice = 0; log.usedGone = 0;
    function cohereGraph(id, o) {
      log.graphs.push({ id, o });
      if (opts.cohereGpuFail && o.device === "webgpu") return Promise.reject(new Error("no webgpu here"));
      // 그래픽 메모리에 두라고 한 출력은 location 이 "gpu-buffer" 이고 dispose 로 치워야 하는 값으로 흉내 냅니다.
      const loc = o.session_options && o.session_options.preferredOutputLocation;
      if (opts.gpuStateFail && loc) return Promise.reject(new Error("no gpu state here"));
      const place = (out) => {
        for (const k in out) if (loc && loc[k] === "gpu-buffer") { const t = out[k]; t.location = "gpu-buffer"; log.made++; t.dispose = () => { if (t.gone) log.twice++; t.gone = true; log.disposed++; }; }
        return out;
      };
      const stale = (feeds) => { for (const k in feeds) if (feeds[k] && feeds[k].gone) log.usedGone++; };
      if (o.progress_callback) { o.progress_callback({ status: "progress", file: "q4/" + o.model_file_name + ".onnx", loaded: 1000, total: 0 }); o.progress_callback({ status: "done", file: "q4/" + o.model_file_name + ".onnx" }); }
      if (o.model_file_name === "encoder") return Promise.resolve(function (feeds) {
        log.enc.push(feeds);
        if (opts.gpuEncFail && loc) return Promise.reject(new Error("gpu state run failed"));
        if (opts.cohereGpuRunFail && o.device === "webgpu" && !loc) return Promise.reject(new Error("plain gpu run failed"));
        const pos = Math.ceil(feeds.input_features.dims[1] / 8), out = {};
        for (let i = 0; i < 4; i++) { out["cross_key." + i] = new Tensor("float32", new Float32Array(8 * pos * 128), [1, 8, pos, 128]); out["cross_value." + i] = new Tensor("float32", new Float32Array(8 * pos * 128), [1, 8, pos, 128]); }
        return Promise.resolve(place(out));
      });
      return Promise.resolve(function (feeds) {
        log.dec.push(feeds); stale(feeds);
        if (opts.gpuDecFailAt && loc && log.dec.length === opts.gpuDecFailAt) return Promise.reject(new Error("gpu state decode failed"));
        const T = feeds.input_ids.dims[1], past = feeds["past_key.0"].dims[2], V = 1000;
        const script = opts.cohereScript || [255, 256, 257, 258, 259, 257, 3];
        const made = past + T - 6;           // 지금까지 나온 토큰 수 (처음 토큰 6개 뒤)
        const logits = new Float32Array(T * V);
        logits[(T - 1) * V + (made < script.length ? script[made] : 3)] = (opts.cohereTop || [])[made] || 5;      // 높을수록 자신 있다
        const out = { logits: new Tensor("float32", logits, [1, T, V]) };
        for (let i = 0; i < 4; i++) { out["present_key." + i] = new Tensor("float32", new Float32Array(4 * (past + T) * 128), [1, 4, past + T, 128]); out["present_value." + i] = new Tensor("float32", new Float32Array(4 * (past + T) * 128), [1, 4, past + T, 128]); }
        return Promise.resolve(place(out));
      });
    }
    const lib = {
      env: { version: "4.3.2" }, Tensor,
      AutoModel: { from_pretrained: (id, o) => {
        if (o && o.model_file_name) return cohereGraph(id, o);
        log.vadLoad = { id, o }; return opts.vadLoadFail ? Promise.reject(new Error("no vad")) : Promise.resolve(vadModel);
      } },
      pipeline: (task, model, o) => {
        log.pipeline = { task, model, o };
        const p = (audio, o2) => { log.asr.push({ len: audio.length, o: o2 }); const ans = (opts.asr || [])[log.asr.length - 1]; return Promise.resolve(ans || { text: " 보기 문장이에요 말이 충분히 길어요 정말로", chunks: [{ text: " 보기 문장이에요 말이 충분히 길어요 정말로 길게 이어져요", timestamp: [0, 3] }] }); };
        return Promise.resolve(p);
      },
    };
    return { lib, log };
  }
  // 가짜 토큰 표: 0~254 는 특수 토큰, 그 뒤로 글 조각 몇 개 (한 글자를 바이트로 나눈 것도 넣음)
  const vocabList = [];
  for (let i = 0; i < 1000; i++) vocabList.push(["x" + i, 0]);
  ["\u2581Hello", "\u2581world", ".", "\u2581안녕", "하세요", "<0xEC>", "<0x95>", "<0x88>"].forEach((p, i) => { vocabList[255 + i] = [p, 0]; });
  const tokJson = { model: { type: "Unigram", vocab: vocabList }, decoder: { type: "Metaspace" }, added_tokens: [] };
  for (let i = 0; i < 255; i++) tokJson.added_tokens.push({ id: i, content: "<|t" + i + "|>", special: true });
  async function runWorker(opts, audio, windows, job) {
    const { lib, log } = makeLib(opts);
    const msgs = [];
    const self = { postMessage: m => msgs.push(m), SorigulLib: L };
    log.fetched = [];
    const fetch = url => { log.fetched.push(url); return Promise.resolve(opts.tokFail ? { ok: false, status: 404 } : { ok: true, status: 200, clone() { return this; }, json: () => Promise.resolve(tokJson) }); };
    const ctx = vm.createContext({ self, __fakeImport: () => Promise.resolve(lib), performance: { now: () => 0 }, console, fetch, BigInt64Array, Float32Array, BigInt });
    vm.runInContext(patched, ctx);
    self.onmessage({ data: Object.assign({ type: "start", audio, sampleRate: SR, windows, model: "m", device: "wasm", dtype: "q8", language: "ko" }, job || {}) });
    for (let i = 0; i < 400 && !msgs.some(m => m.type === "done" || m.type === "error"); i++) await new Promise(r => setImmediate(r));
    return { msgs, log };
  }
  // 소리: 0~10 s 조용함(아주 작은 잡음), 10~30 s 말(큰 잡음)
  const audio = new Float32Array(30 * SR);
  for (let i = 0; i < 10 * SR; i++) audio[i] = ((i % 5) - 2) * 0.001;
  audio.set(noise(20 * SR, 0.2, 3), 10 * SR);
  const windows = [{ start: 0, end: 10 * SR }, { start: 10 * SR, end: 30 * SR }];

  let { msgs, log } = await runWorker({}, audio, windows);
  const ready = msgs.find(m => m.type === "ready");
  const wins = msgs.filter(m => m.type === "window");
  check("worker: detector loaded as asked", log.vadLoad && log.vadLoad.id === "onnx-community/silero-vad" && log.vadLoad.o.config.model_type === "custom" && log.vadLoad.o.dtype === "fp32" && log.vadLoad.o.device === "wasm" && !log.vadLoad.o.progress_callback);
  check("worker: vad ok message, ready says vad on", msgs.some(m => m.type === "vad" && m.ok) && ready && ready.vad === true && msgs.indexOf(ready) > msgs.findIndex(m => m.type === "vad"));
  const c0 = log.vadCalls[1];
  check("worker: detector inputs shaped [1,512], sr int64 scalar, state [2,1,128]", c0.input.type === "float32" && c0.input.dims.join() === "1,512" && c0.input.data.length === 512 &&
    c0.sr.type === "int64" && c0.sr.dims.length === 0 && c0.sr.data[0] === 16000n && c0.state.type === "float32" && c0.state.dims.join() === "2,1,128" && c0.state.data.length === 256);
  // 상태: 창마다 0 에서 시작하고, 칸마다 앞 칸의 stateN 이 들어감 (가짜는 state[0] 을 하나씩 늘림)
  const perWin = Math.ceil(10 * SR / 512);
  check("worker: state threaded frame to frame and reset per window", log.states[1].data[0] === 0 && log.states[2].data[0] === 1 && log.states[perWin].data[0] === perWin - 1 && log.states[1 + perWin].data[0] === 0, [log.states[1].data[0], log.states[2].data[0], log.states[1 + perWin].data[0]]);
  check("worker: quiet window skipped as noSpeech, not transcribed", wins[0].noSpeech === true && wins[0].chunks.length === 0 && wins[0].speechSec === 0 && wins[0].vad === true && log.asr.length === 2 && log.asr[0].len === 20 * SR && log.asr[1].len < 20 * SR);
  check("worker: speech after the last piece gets one more pass, repeated text is not added twice", wins[1].gaps === 1 && wins[1].gapFilled === 0, wins[1]);
  check("worker: speech window transcribed with speechSec", !wins[1].noSpeech && wins[1].chunks.length === 1 && wins[1].speechSec >= 19.9 && wins[1].retried === false && wins[1].startSec === 10 && wins[1].durSec === 20, wins[1]);
  check("worker: the pipeline gives no scores, so none are made up", wins.every(m => m.chunks.every(c => !("lp" in c))), wins[1].chunks);
  check("worker: transcribe options unchanged", log.asr[0].o.task === "transcribe" && log.asr[0].o.return_timestamps === true && log.asr[0].o.language === "ko");
  check("worker: finishes with done", msgs[msgs.length - 1].type === "done");

  // 말소리가 많은데 "아 아" 만 나옴 → 반으로 나눠 다시
  ({ msgs, log } = await runWorker({ asr: [{ text: " 아 아", chunks: [{ text: " 아 아", timestamp: [0, 20] }] }] }, audio, windows));
  let w1 = msgs.filter(m => m.type === "window")[1];
  check("worker: retry for dropped speech (two halves, more text used)", w1.retried && w1.retryUsed && log.asr.length >= 3 && log.asr[1].len + log.asr[2].len === 20 * SR && w1.chunks.length === 2, w1);

  // 모양이 틀린 결과 → 말소리 찾기를 끄고 예전처럼 계속
  ({ msgs, log } = await runWorker({ vadBadAt: 3 }, audio, windows));
  const off = msgs.filter(m => m.type === "vad");
  let ws = msgs.filter(m => m.type === "window");
  check("worker: bad detector output switches it off once, job continues", off.length === 2 && off[0].ok && !off[1].ok && /unexpected/.test(off[1].detail) && msgs[msgs.length - 1].type === "done" && !msgs.some(m => m.type === "error"), off);
  check("worker: after switch-off no window is skipped (both transcribed, vad false)", ws.length === 2 && ws.every(w => !w.noSpeech && w.vad === false) && log.asr.length === 2 && log.vadCalls.length === 3, [ws.map(w => [w.noSpeech, w.vad]), log.asr.length, log.vadCalls.length]);

  // 불러오기 실패 → 꺼짐, ready 는 vad false, 받아쓰기는 그대로
  ({ msgs, log } = await runWorker({ vadLoadFail: true }, audio, windows));
  ws = msgs.filter(m => m.type === "window");
  check("worker: detector load failure → off, everything transcribed", msgs.some(m => m.type === "vad" && !m.ok && /no vad/.test(m.detail)) && msgs.find(m => m.type === "ready").vad === false && ws.length === 2 && log.asr.length === 2 && msgs[msgs.length - 1].type === "done");

  // 통째로 작게 녹음된 조각: 일꾼이 키워서 말소리를 다시 찾아보고 받아씀 (rescue: false 면 예전처럼 건너뜀)
  {
    const quiet = noise(12 * SR, 0.008, 5), qw = [{ start: 0, end: 12 * SR }];
    let q = await runWorker({}, quiet, qw);
    let qm = q.msgs.find(m => m.type === "window");
    check("worker: a wholly quiet piece with speech in it is scaled up and transcribed", qm && qm.rescued === true && !qm.noSpeech && q.log.asr.length >= 1 && qm.chunks.length >= 1 && q.msgs[q.msgs.length - 1].type === "done", qm && [qm.rescued, qm.noSpeech, qm.speechSec]);
    q = await runWorker({}, quiet, qw, { rescue: false });
    qm = q.msgs.find(m => m.type === "window");
    check("worker: with rescue switched off the same piece is skipped as before", qm && qm.rescued === false && qm.noSpeech === true && q.log.asr.length === 0, qm && [qm.rescued, qm.noSpeech]);
  }

  // ---- 시험용 Cohere: 그래프 두 개를 직접 불러와 돌림
  // 말소리가 6초뿐인 소리로 (8초가 넘으면 글이 적을 때 반으로 나눠 다시 받아쓰는 규칙이 끼어듦)
  const C = L.COHERE, cjob = { engine: "cohere", model: C.repo, device: "wasm", dtype: "q4", wasmDtype: "q4", language: "ko" };
  const caudio = audio.slice(0, 16 * SR), cwindows = [{ start: 0, end: 10 * SR }, { start: 10 * SR, end: 16 * SR }];
  ({ msgs, log } = await runWorker({}, caudio, cwindows, cjob));
  const g = log.graphs;
  check("cohere worker: both graphs loaded from the pinned repo as custom models", g.length === 2 && g[0].o.model_file_name === "encoder" && g[1].o.model_file_name === "decoder" &&
    g.every(x => x.id === C.repo && x.o.revision === C.revision && x.o.subfolder === "q4" && x.o.dtype === "fp32" && x.o.device === "wasm" && x.o.config.model_type === "custom" && typeof x.o.progress_callback === "function"), g.map(x => [x.id, x.o.model_file_name, x.o.device]));
  check("cohere worker: token table fetched once from the pinned revision", log.fetched.length === 1 && log.fetched[0] === "https://huggingface.co/" + C.repo + "/resolve/" + C.revision + "/tokenizer.json", log.fetched);
  check("cohere worker: the pipeline is not used", !log.pipeline && log.asr.length === 0);
  const dl = msgs.filter(m => m.type === "download");
  check("cohere worker: download progress counts both files from the start", dl.length >= 1 && dl.every(m => m.total === C.files[0].bytes + C.files[1].bytes) && dl[dl.length - 1].loaded === dl[dl.length - 1].total, dl);
  const cready = msgs.find(m => m.type === "ready");
  check("cohere worker: ready names the device, variant and token table", cready && cready.device === "wasm" && cready.dtype === "q4" && /tokens=1000 kind=Unigram decoder=Metaspace/.test(cready.info) && cready.vad === true, cready);
  let cw = msgs.filter(m => m.type === "window");
  check("cohere worker: quiet window skipped, speech window sent to the encoder once", cw.length === 2 && cw[0].noSpeech === true && log.enc.length === 1 && log.enc[0].input_features.type === "float32" && log.enc[0].input_features.dims.join() === "1,600,128" && log.enc[0].input_features.data.length === 600 * 128, log.enc.map(e => e.input_features.dims));
  const d0 = log.dec[0], d1 = log.dec[1];
  check("cohere worker: first decoder call has the Korean prompt and empty past", d0.input_ids.type === "int64" && d0.input_ids.dims.join() === "1,6" && Array.from(d0.input_ids.data).join() === "13764,7,4,5,221,110" && d0["past_key.3"].dims.join() === "1,4,0,128" && d0["past_value.0"].data.length === 0 && d0["cross_key.0"].dims.join() === "1,8,75,128" && d0["cross_value.3"].dims.join() === "1,8,75,128", [d0.input_ids.dims, d0["past_key.3"].dims]);
  check("cohere worker: later calls feed one token and the returned state", d1.input_ids.dims.join() === "1,1" && d1.input_ids.data[0] === 255n && d1["past_key.0"].dims.join() === "1,4,6,128" && log.dec[2]["past_value.2"].dims.join() === "1,4,7,128" && log.dec.length === 7, [Number(d1.input_ids.data[0]), d1["past_key.0"].dims, log.dec.length]);
  check("cohere worker: text split into sentences over the window, no word times", cw[1].chunks.map(c => c.text).join("|") === "Hello world.|안녕하세요." && cw[1].chunks[0].timestamp[0] === 0 && cw[1].chunks[1].timestamp[1] === 6 && cw[1].retried === false && cw[1].wordTimes === false && cw[1].cohere.tokens === 6 && cw[1].cohere.stopped === "eos", cw[1]);
  check("cohere worker: finishes with done", msgs[msgs.length - 1].type === "done" && !msgs.some(m => m.type === "error" || m.type === "fallback"));

  // 문장마다의 점수 (확인할 곳): 둘째 문장이 흐릿하다. 토큰은 셋씩이고 끝 토큰의 점수는 들지 않는다
  ({ msgs, log } = await runWorker({ cohereTop: [20, 20, 20, 7, 6, 7, 1] }, caudio, cwindows, cjob));
  cw = msgs.filter(m => m.type === "window");
  const lpAt = h => h - Math.log(Math.exp(h) + 999), near = (a, b) => Math.abs(a - b) <= 0.0006;
  check("cohere worker: every sentence carries the mean log-probability of its tokens", cw[1].chunks.length === 2 && near(cw[1].chunks[0].lp, lpAt(20)) && near(cw[1].chunks[1].lp, (2 * lpAt(7) + lpAt(6)) / 3) && cw[1].chunks[1].lp < -0.5, cw[1].chunks);
  check("cohere worker: the notes for the log hold no tokens", !("ids" in cw[1].cohere) && !("lps" in cw[1].cohere) && cw[1].cohere.tokens === 6, cw[1].cohere);

  // 언어를 비우면 모델이 스스로 알아내는 토큰, 글자를 바이트로 나눈 토큰도 한 글자로
  ({ msgs, log } = await runWorker({ cohereScript: [258, 260, 261, 262, 3] }, caudio, cwindows, Object.assign({}, cjob, { language: null })));
  cw = msgs.filter(m => m.type === "window");
  check("cohere worker: no language → detection token; byte tokens joined into one letter", Array.from(log.dec[0].input_ids.data).join() === "13764,7,4,5,221,21" && cw[1].chunks.length === 1 && cw[1].chunks[0].text === "안녕안", cw[1].chunks);

  // 끝 토큰이 안 나오고 같은 토큰만 되풀이 → 한 번만 남기고 멈춤
  ({ msgs, log } = await runWorker({ cohereScript: [255, 256].concat(Array(600).fill(259)) }, caudio, cwindows, cjob));
  cw = msgs.filter(m => m.type === "window");
  check("cohere worker: a repeating token stops the loop early", cw[1].cohere.stopped === "loop" && log.dec.length < 40 && msgs[msgs.length - 1].type === "done", [cw[1].cohere, log.dec.length]);

  check("cohere worker: on CPU nothing is asked to stay in graphics memory", g.every(x => !x.o.session_options) && cw[1].cohere.gpuState === false && cw[1].cohere.freed === 0 && log.made === 0, cw[1].cohere);

  // 그래픽 가속: 그래프끼리 주고받는 상태 값을 그래픽 메모리에 두고, 다 쓴 값은 모두 한 번씩 치움
  const gjob = Object.assign({}, cjob, { device: "webgpu" });
  ({ msgs, log } = await runWorker({}, caudio, cwindows, gjob));
  cw = msgs.filter(m => m.type === "window");
  const want = n => JSON.stringify(L.cohereGpuOutputs(n));
  check("cohere worker: on WebGPU both graphs keep their state outputs in graphics memory", log.graphs.length === 2 && log.graphs.every(x => x.o.device === "webgpu" && x.o.session_options && JSON.stringify(x.o.session_options.preferredOutputLocation) === want(x.o.model_file_name)) && / state=gpu$/.test(msgs.find(m => m.type === "ready").info), log.graphs.map(x => x.o.session_options));
  check("cohere worker: every graphics-memory value is released exactly once and never reused after", log.made === 8 + 7 * 8 && log.disposed === log.made && log.twice === 0 && log.usedGone === 0 && cw[1].cohere.gpuState === true && cw[1].cohere.freed === log.made, [log.made, log.disposed, log.twice, log.usedGone, cw[1].cohere]);
  check("cohere worker: same text with state kept in graphics memory", cw[1].chunks.map(c => c.text).join("|") === "Hello world.|안녕하세요." && msgs[msgs.length - 1].type === "done" && !msgs.some(m => m.type === "error" || m.type === "fallback" || m.type === "note"), cw[1].chunks);

  // 끄는 스위치 (job.gpuState === false): 예전 방식의 그래픽 가속
  ({ msgs, log } = await runWorker({}, caudio, cwindows, Object.assign({}, gjob, { gpuState: false })));
  cw = msgs.filter(m => m.type === "window");
  check("cohere worker: gpuState false loads plain WebGPU graphs", log.graphs.length === 2 && log.graphs.every(x => x.o.device === "webgpu" && !x.o.session_options) && !/state=gpu/.test(msgs.find(m => m.type === "ready").info) && cw[1].cohere.gpuState === false && log.made === 0 && msgs[msgs.length - 1].type === "done", log.graphs.map(x => x.o.session_options));

  // 그 방식으로 불러오지 못하면 예전 방식의 그래픽 가속으로 한 단계만 내려감 (CPU 로 가지 않음)
  ({ msgs, log } = await runWorker({ gpuStateFail: true }, caudio, cwindows, gjob));
  cw = msgs.filter(m => m.type === "window");
  check("cohere worker: state-in-graphics-memory load failure steps down to plain WebGPU", msgs.some(m => m.type === "note" && /gpu state off: .*no gpu state/.test(m.detail)) && !msgs.some(m => m.type === "fallback") &&
    log.graphs.map(x => x.o.device + (x.o.session_options ? "+" : "")).join() === "webgpu+,webgpu,webgpu" && msgs.find(m => m.type === "ready").device === "webgpu" && !/state=gpu/.test(msgs.find(m => m.type === "ready").info) &&
    cw[1].chunks.map(c => c.text).join("|") === "Hello world.|안녕하세요." && msgs[msgs.length - 1].type === "done", log.graphs.map(x => x.o.device + (x.o.session_options ? "+" : "")));

  // 받아쓰는 도중에 실패해도 그 조각부터 예전 방식으로 다시 (치우지 않은 값이 남지 않음)
  ({ msgs, log } = await runWorker({ gpuDecFailAt: 3 }, caudio, cwindows, gjob));
  cw = msgs.filter(m => m.type === "window");
  check("cohere worker: a failure while decoding steps down and redoes that piece", msgs.some(m => m.type === "note" && /gpu state decode failed/.test(m.detail)) && !msgs.some(m => m.type === "fallback" || m.type === "error") &&
    msgs.filter(m => m.type === "ready").length === 2 && log.disposed === log.made && log.made === 8 + 2 * 8 && log.twice === 0 && log.usedGone === 0 &&
    cw.length === 2 && cw[1].chunks.map(c => c.text).join("|") === "Hello world.|안녕하세요." && cw[1].cohere.gpuState === false && msgs[msgs.length - 1].type === "done", [log.made, log.disposed, msgs.filter(m => m.type === "ready").length, cw.length]);

  // 그래픽 가속으로 아예 불러오지 못하면 두 방식을 다 해 본 뒤 CPU 로 바꿔 계속
  ({ msgs, log } = await runWorker({ cohereGpuFail: true }, caudio, cwindows, gjob));
  check("cohere worker: WebGPU load failure falls back to CPU and finishes", msgs.some(m => m.type === "fallback" && /no webgpu/.test(m.detail)) && msgs.some(m => m.type === "note") && log.graphs.map(x => x.o.device + (x.o.session_options ? "+" : "")).join() === "webgpu+,webgpu,wasm,wasm" && msgs.find(m => m.type === "ready").device === "wasm" && msgs[msgs.length - 1].type === "done", log.graphs.map(x => x.o.device));

  // 예전 방식의 그래픽 가속으로 받아쓰다 실패하면 CPU 로
  ({ msgs, log } = await runWorker({ gpuStateFail: true, cohereGpuRunFail: true }, caudio, cwindows, gjob));
  check("cohere worker: plain WebGPU failing while transcribing falls back to CPU", msgs.some(m => m.type === "fallback" && /plain gpu run failed/.test(m.detail)) && msgs.filter(m => m.type === "ready").map(m => m.device).join() === "webgpu,wasm" && msgs[msgs.length - 1].type === "done" && !msgs.some(m => m.type === "error"), msgs.filter(m => m.type === "ready").map(m => m.device));

  // 토큰 표를 못 받으면 내려받기 단계의 오류로 끝남
  ({ msgs, log } = await runWorker({ tokFail: true }, caudio, cwindows, cjob));
  const cerr = msgs.find(m => m.type === "error");
  check("cohere worker: token table failure is a download-stage error", cerr && cerr.stage === "download" && cerr.engine === "cohere" && /tokenizer download failed: HTTP 404/.test(cerr.detail) && log.graphs.length === 0, cerr);
}
