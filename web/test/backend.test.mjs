// 웹판 뒷부분 시험: 설치판 sorigul.py 를 Pyodide 안에서 돌리고, 흉내 낸 엔진으로 흐름을 끝까지 확인합니다.
// 돌리는 법:  npm i pyodide@314.0.8 (아무 폴더)  →  PYODIDE_DIR=<그 폴더>/node_modules/pyodide node web/test/backend.test.mjs
// 시험 글은 모두 지어낸 것입니다.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import fakeIdb from "./fake-idb.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const pyDir = process.env.PYODIDE_DIR;
if (!pyDir) { console.error("PYODIDE_DIR 를 정해 주세요 (node_modules/pyodide 폴더)"); process.exit(2); }
const { loadPyodide } = await import(pathToFileURL(path.join(pyDir, "pyodide.mjs")).href);
const { Storage } = fakeIdb;

let pass = 0, fail = 0;
function ok(cond, name) { if (cond) pass++; else { fail++; console.error("FAIL: " + name); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const py = await loadPyodide();
py.FS.mkdirTree("/sorigul/app");
py.FS.writeFile("/sorigul/app/sorigul.py", readFileSync(path.join(root, "pkg/Sorigul/app/sorigul.py")));
py.FS.writeFile("/sorigul/app/sorigul_web.py", readFileSync(path.join(root, "web/sorigul_web.py")));
py.runPython('import sys; sys.path.insert(0, "/sorigul/app"); import sorigul, sorigul_web');
const W = py.pyimport("sorigul_web");

// ---- 흉내 낸 엔진
const blobs = new Set();      // 따로 두는 녹음 소리 흉내 (진짜는 backend.js 의 IndexedDB)
const reconcile = () => { const keep = JSON.parse(String(W.audio_ids())); [...blobs].forEach((k) => { if (!keep.includes(k)) blobs.delete(k); }); };      // backend.js 의 reconcileAudio 와 같은 규칙
const calls = { over: [], purged: 0, transcribe: [], diarize: [], chat: [], keep: [], persist: 0, logs: [], marks: [], ended: 0, work: [] };
let lpOf = null;      // 조각마다의 점수 흉내 (확인할 곳). 없으면 점수를 주지 않는 엔진(웹판의 Whisper)
let longScript = false, chatFail = false, chatHiccup = 0, hold = null, chatHold = null, voiceStub = null, chatLeft = -1;
let todoMode = "direct";    // 긴 글에서 할 일을 찾는 흉내. direct: 받아쓴 글 조각마다 세 가지, one: 첫 조각에서 하나만, follow: 하나도 없고 메모에 '확인 필요' 줄이 있음
let titleFail = false;      // 제목 짓는 부탁만 실패하게
const LINES = ["달빛보드 일정부터 볼게요.", "네, 다음 주 화요일까지 시안을 드릴게요.", "예산은 김하늘 님이 확인해 주세요.", "알겠습니다. 목요일에 다시 모이죠."];
const bridge = {
  log(t) { calls.logs.push(String(t)); },
  persist() { calls.persist++; },
  remember(key, json) { calls.marks.push([String(key), JSON.parse(String(json))]); },
  docsOver(json) { calls.over.push(...JSON.parse(String(json))); },
  jobEnded() { calls.ended++; },
  working(on) { calls.work.push(!!on); },
  keepAudio(rid, keep) { calls.keep.push([String(rid), !!keep]); if (keep) blobs.add(String(rid)); },
  trashPurged() { calls.purged++; reconcile(); },
  async transcribe(quality, lang, hotwords, cb) {
    calls.transcribe.push({ quality: String(quality), lang: String(lang), hotwords: String(hotwords) });
    cb("download", 5, 10, ""); await sleep(5);
    cb("loading", 0, 0, ""); cb("decoding", 0, 0, "");
    if (hold) { await hold; return JSON.stringify({ ok: false, cancelled: true }); }
    const n = longScript ? 200 : LINES.length;
    cb("start", n * 4, 0, "");
    for (let i = 0; i < n; i++) {
      cb("segments", (i + 1) / n, 0, JSON.stringify([Object.assign({ start: i * 4, end: i * 4 + 3.5, text: " " + LINES[i % LINES.length] + (longScript ? " 덧붙이는 말 " + i : "") }, lpOf ? { lp: lpOf(i) } : {})]));
      if (i % 50 === 0) await sleep(1);
    }
    return JSON.stringify({ ok: true, duration: n * 4 });
  },
  async diarize(rid, speakers, cb) {
    calls.diarize.push({ rid: String(rid), speakers: String(speakers) });
    cb("spk", 0.5, 0, ""); await sleep(5);
    return JSON.stringify(Object.assign({ ok: true, duration: 16, turns: [[0, 3.6, 0], [4, 7.6, 1], [8, 11.6, 0], [12, 15.6, 1]] }, voiceStub || {}));
  },
  async chat(model, system, prompt, maxTokens, cb) {
    calls.chat.push({ model: String(model), system: String(system), prompt: String(prompt), maxTokens });
    if (chatFail) return JSON.stringify({ ok: false, error: "" });
    if (chatLeft === 0) return JSON.stringify({ ok: false, error: "여기서 끊김" });
    if (chatLeft > 0) chatLeft--;
    if (chatHiccup > 0) { chatHiccup--; cb("piece", "쓰다 만 글", 0, 0); return JSON.stringify({ ok: false, retry: true, error: "잠깐 걸림" }); }
    cb("pull", "", 1, 2); await sleep(2); cb("ready", "gpu", 0, 0);
    if (chatHold) await chatHold;
    if (String(prompt).includes("[쓰는 언어]\n답은 모두 영어(English)로")) {   // 영어로 쓰라는 부탁
      const p = String(prompt);
      cb("piece", p.includes("[만든 글]") ? "Sure, here it is:\n**Subject:** Draft\n\nThe draft is due Tuesday." : p.includes("주제별로 묶어") ? "## Draft\n- They will redraw the draft [00:05]\n- Decision: Draft by Tuesday [00:05]\n- unfinished"
        : p.includes("세 줄만 쓰세요") ? "- The draft is redrawn by Tuesday." : p.includes("담당자 | 할 일 | 기한 |") ? "Haneul | Send the draft | Tuesday | [00:10]\nTo be decided | Check the budget | None | -"
        : p.includes("이 내용으로 회의록을 쓰세요") ? "# Meeting minutes\n## 안건\n1. Draft" : "## 한눈에 보기\n- The draft\n## Decisions\n- 없음", 0, 0);
      return JSON.stringify({ ok: true });
    }
    if (String(prompt).includes("줄마다 '틀린 말 => 바른 말' 모양으로")) { cb("piece", "- 시안 => 시연\n화요일 => 15일", 0, 0); return JSON.stringify({ ok: true }); }   // 참고 자료로 이름 바로잡기: 둘째 줄은 쓰면 안 되는 것
    if (String(prompt).includes("[옮길 줄]")) {   // 번역본: 번호 줄마다 "[EN] 원문" (2번은 빠뜨린다)
      const rows = String(prompt).split("[옮길 줄]\n")[1].split("\n[옮길 줄 끝]")[0].split("\n");
      rows.forEach((r) => { const m = /^(\d+)\) (.*)$/.exec(r); if (m && m[1] !== "2") cb("piece", m[1] + ") [EN] " + m[2] + "\n", 0, 0); });
      return JSON.stringify({ ok: true });
    }
    if (String(prompt).includes("[만든 글]")) {   // 보낼 글: 군말·꾸밈·시각 표시를 섞는다
      const mail = String(prompt).includes("메일로 보낼 글");
      cb("piece", mail ? "**제목:** 시안 일정\n\n안녕하세요.\n* 시안은 화요일까지 [00:04]\n" : "네, 메신저용 글입니다:\n**결정:** 시안은 화요일까지 [00:04]\n", 0, 0); await sleep(2);
      cb("piece", mail ? "\n감사합니다." : "1\n2\n3\n4\n5\n6", 0, 0);
      return JSON.stringify({ ok: true });
    }
    if (String(prompt).includes("기록 없이, 아는 것만으로")) {   // 기록 없이 묻기: 지어낸 표시를 섞는다
      cb("piece", "물은 100도에 끓어요. [기록 1 00:04]", 0, 0); await sleep(2); cb("piece", " [9:59:59]", 0, 0);
      return JSON.stringify({ ok: true });
    }
    if (String(prompt).includes("[퀴즈 부분]") && String(prompt).includes("단답형 문제를 하나")) {   // 단답형: 부분의 '문단 N' 이 정답, '망가진 부분'이면 글에 없는 정답
      const part = String(prompt).split("[퀴즈 부분]\n")[1].split("\n[퀴즈 부분 끝]")[0], no = /문단 \d+/.exec(part);
      cb("piece", "문제: 몇째 문단인가요? (" + part.length + "/" + calls.chat.length + ")\n정답: " + (part.includes("망가진 부분") ? "없는 말" : no[0]) + "\n다른 표현: 없음\n해설: 글에 적혀 있어요.\n", 0, 0);
      return JSON.stringify({ ok: true });
    }
    if (String(prompt).includes("[퀴즈 부분]")) {   // 퀴즈: 정답은 늘 1번, '망가진 부분'이면 모양이 틀린 답
      const part = String(prompt).split("[퀴즈 부분]\n")[1].split("\n[퀴즈 부분 끝]")[0];
      if (part.includes("망가진 부분")) cb("piece", "문제: 무엇인가요?\n1) 가\n2) 가\n정답: 9\n", 0, 0);
      else cb("piece", "문제: 이 부분은 무엇으로 시작하나요? (" + part.slice(0, 20).replace(/\s+/g, " ") + ")\n1) 처음 말\n2) 둘째 말\n3) 셋째 말\n4) 넷째 말\n정답: 1\n해설: 처음 말로 시작해요.\n", 0, 0);
      return JSON.stringify({ ok: true });
    }
    if (String(prompt).includes("[슬라이드 부분]")) {   // 슬라이드 한 장: 부분의 첫 낱말로 제목, '망가진 부분'이면 제목 줄이 없는 답
      const part = String(prompt).split("[슬라이드 부분]\n")[1].split("\n[슬라이드 부분 끝]")[0];
      if (part.includes("망가진 부분")) cb("piece", "- 요점 하나\n- 요점 둘\n", 0, 0);
      else cb("piece", "제목: " + part.split(/\s+/).slice(0, 2).join(" ") + " 이야기 [00:04]\n- 첫째 요점\n- **둘째** 요점\n3. 셋째 요점\n" + (String(prompt).includes("말할 내용: (두세 문장)") ? "말할 내용: 이 부분을 이야기할게요." : ""), 0, 0);
      return JSON.stringify({ ok: true });
    }
    if (String(prompt).includes("[슬라이드 목록]")) {   // 정리 슬라이드
      cb("piece", "- 시안은 화요일까지\n- 예산은 김하늘 님이 확인\n- 목요일에 다시 모임\n", 0, 0);
      return JSON.stringify({ ok: true });
    }
    if (String(prompt).includes("[이어서 물어볼 질문]")) {   // 이어서 물어보기: 번호와 되풀이를 섞는다
      cb("piece", "1. 예산은 누가 보나요?\n2. 시안은 언제까지 주나요?\n- 목요일 모임은 어디서 하나요", 0, 0);
      return JSON.stringify({ ok: true });
    }
    if (String(prompt).includes("여러 기록에서 질문과")) {   // 모든 기록에 묻기: 기록마다 첫 표시, 그리고 없는 기록
      const seen = {};
      for (const m of String(prompt).split("[뽑은 부분]")[1].split("[뽑은 부분 끝]")[0].matchAll(/\[기록 (\d+) ([^\]]+)\]/g)) if (!seen[m[1]]) seen[m[1]] = m[0];
      cb("piece", "시안 이야기예요. " + Object.values(seen).join(" "), 0, 0); await sleep(2); cb("piece", " [기록 9 00:01]", 0, 0);
      return JSON.stringify({ ok: true });
    }
    if (String(prompt).includes("[질문]") && String(prompt).includes("[p.")) {   // 문서에 물어보기: 있는 쪽, 없는 쪽, 문서에 없는 시각
      cb("piece", "모임은 4월 첫째 주 토요일이에요. [p.2] [p.77] [00:04]", 0, 0);
      return JSON.stringify({ ok: true });
    }
    if (String(prompt).includes("[질문]")) {   // 녹음에 물어보기: 뽑은 부분의 시각 하나와 녹음보다 늦은 엉터리 시각
      cb("piece", "시안은 다음 주 화요일까지 드리기로 했어요. [00:04]", 0, 0); await sleep(2); cb("piece", " [9:59:59]", 0, 0);
      return JSON.stringify({ ok: true });
    }
    if (String(prompt).includes("누군가 실제로 해야 할 일을")) {   // 받아쓴 글 한 조각에서 할 일 찾기: 조각마다 같은 일, 그 조각에 없는 시각을 섞는다
      const at = /\[\d\d:\d\d\]/.exec(String(prompt).split("[받아쓴 글]\n")[1])[0];
      cb("piece", todoMode === "direct" ? "- 화요일까지 시안 보내기 (김하늘) " + at + "\n- 예산 다시 확인하기 (미정) " + at + "\n- 목요일 모임 자리 잡기 (박바다) [9:59:59]"
        : todoMode === "one" && at === "[00:00]" ? "- 화요일까지 시안 보내기 (김하늘) " + at : "없음", 0, 0);
      return JSON.stringify({ ok: true });
    }
    if (String(prompt).includes("이 일을 맡은 사람을 고르세요")) { cb("piece", "참석자 2", 0, 0); return JSON.stringify({ ok: true }); }   // 맡은 사람 묻기
    if (String(prompt).includes("회의 메모에서 뽑은 줄입니다")) { cb("piece", "미정 | 색 값 알아보기 | - | [00:05]", 0, 0); return JSON.stringify({ ok: true }); }   // 메모의 챙길 일을 할 일로
    if (String(prompt).includes("담당자 | 할 일 | 기한 | 시각") && longScript) {   // 할 일: 같은 일을 두 번 쓰고, 근거에 할 일을 되풀이하는 작은 모델 흉내
      cb("piece", "김하늘 | 시안 보내기 | 화요일 | 시안 보내기 [00:10]\n미정 | 시안 보내기 | - | -", 0, 0);
      return JSON.stringify({ ok: true });
    }
    if (String(prompt).includes("주제별로 묶어 정리하세요")) {   // 긴 글: 메모의 한 부분을 정리 (마지막 줄은 쓰다 만 것)
      cb("piece", "## 시안 일정\n- 시안을 다시 그리기로 함 [00:05]\n- 결정: 시안은 화요일까지 [00:05]\n- 색은 그대로 둠 [9:59:59]\n- 쓰다 만", 0, 0);
      return JSON.stringify({ ok: true });
    }
    if (String(prompt).includes("붙일 제목을 지으세요")) { if (titleFail) return JSON.stringify({ ok: false, error: "" }); cb("piece", "\"달빛보드 시안 일정\"", 0, 0); return JSON.stringify({ ok: true }); }   // 기록 제목
    if (String(prompt).includes("세 줄만 쓰세요")) { cb("piece", "- 시안을 화요일까지 다시 그린다.", 0, 0); return JSON.stringify({ ok: true }); }
    cb("piece", "## 정리\n", 0, 0); await sleep(2); cb("piece", "- 시안은 화요일까지", 0, 0);
    if (String(prompt).includes("받아쓴 글의 일부(")) cb("piece", " [00:05]", 0, 0);
    if (String(prompt).includes("받아쓴 글의 일부(") && todoMode === "follow") cb("piece", "\n- 첫째 색 값은 확인 필요 [00:05]\n- 둘째 종이 값은 확인 필요 [00:05]\n- 셋째 인쇄 날짜는 확인 필요 [00:05]", 0, 0);
    return JSON.stringify({ ok: true });
  },
};
// 클라우드 AI 의 통신은 backend.js 의 cloud 를 그대로 꺼내 쓴다. 상대는 가짜 구글 (stub/fake_gemini.py). 페이지는 http://localhost 에서 연 것으로 친다.
const GPORT = 47791, GOOGLE = "http://127.0.0.1:" + GPORT, KEY = "test-key-0123456789";
const cloudHolds = { n: 0 };
const cloudJs = (() => {
  const src = readFileSync(path.join(root, "web/backend.js"), "utf8");
  const part = src.slice(src.indexOf("  var CLOUD_IDLE_MS"), src.indexOf("  // ------------------------------------------------------------------ 파이썬에 건네는 다리"));
  // 받아쓰기(cloudOpen, cloudUpload, cloudClose)도 그대로. 소리는 put 으로 넣어 두고, halt 는 /api/cancel 이 하는 일
  return new Function("L", "SEARCH", "realFetch", "holdBusy", "log", "window", "decodeBlob", "decodeErrorText", "var aiCall = null, pending = null;\n" + part +
    "\nreturn { cloud: cloud, cloudOpen: cloudOpen, cloudUpload: cloudUpload, cloudClose: cloudClose, stop: function () { if (aiCall) aiCall.stop(); }, halt: function () { if (hearing) hearing.stop(); }, put: function (x) { pending = x; }, open: function () { return !!hearing; } };")(
    createRequire(import.meta.url)(path.join(root, "web/lib.js")), new URLSearchParams("cloud_base=" + encodeURIComponent(GOOGLE)), fetch, () => { cloudHolds.n++; return () => { cloudHolds.n--; }; },
    (...a) => calls.logs.push(a.join(" ")), { location: new URL("http://localhost/") }, async (blob) => { if (blob.bad) throw new Error("decode"); return blob.audio; }, () => "이 파일은 이 브라우저에서 열 수 없어요.");
})();
["cloud", "cloudOpen", "cloudUpload", "cloudClose"].forEach((k) => { bridge[k] = cloudJs[k]; });
const version = W.install(bridge);
ok(/^\d+\.\d+\.\d+$/.test(String(version)), "install returns the app version");
W.configure(JSON.stringify({
  models: { fast: true }, model_mb: { accurate: 590, fast: 80, cohere: 350 }, ai_ok: true, ai_models: [],
  ai_choices: [{ tag: "onnx-community/test-model-ONNX", name: "기본", gb: 1.5, ram: 8, note: "시험" }],
}));

function req(method, url, body, ctype) {
  const r = W.handle(method, url, body || new Uint8Array(0), ctype || "");
  const [code, ct, data] = r.toJs(); r.destroy();
  const text = new TextDecoder().decode(data);
  return { code, ct, text, json: ct.startsWith("application/json") ? JSON.parse(text) : null };
}
async function until(fn, what, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(10); }
  throw new Error("timeout: " + what);
}

// 아래 시험은 AI 부탁의 수와 파일 이름대로인 제목을 보므로 'AI가 기록 제목 짓기'는 끄고, 맨 끝의 제목 시험에서 켠다
ok(req("POST", "/api/settings", new TextEncoder().encode('{"ai_title": false}'), "application/json").json.ai_title === false, "ai_title is saved");

// ---- 기본 응답
let st = req("GET", "/api/state?ai=1").json;
ok(st.version === String(version) && st.job === null, "state answers");
ok(st.models.fast === true && st.models.accurate === false, "model flags come from the browser");
ok(st.model_mb.accurate === 590 && st.model_mb.fast === 80, "model sizes come from the browser");
ok(st.speakers.ready === true && st.engines.cohere.installed === true, "speakers and cohere need no add-on on the web");
ok(st.ai.running === true && st.ai.choices.length === 1 && st.ai.choices[0].ready === false && st.ai.chosen === "onnx-community/test-model-ONNX", "ai status lists the browser model");
ok(req("GET", "/api/records").json.records.length === 0, "no records at first");
ok(req("POST", "/api/vocab", new TextEncoder().encode(JSON.stringify({ words: ["달빛보드"] })), "application/json").code === 200, "vocab saves");
ok(req("GET", "/api/vocab").json.words[0] === "달빛보드", "vocab reads back");
ok(req("POST", "/api/folders", new TextEncoder().encode(JSON.stringify({ folders: ["주간 회의"] })), "application/json").code === 200, "folders save");
const te = req("POST", "/api/terms/extract?name=" + encodeURIComponent("기획서.txt"), new TextEncoder().encode("달빛보드 2.0 기획서\n담당: 김하늘\n달빛보드는 PixelNote 와 연동합니다. 달빛보드 일정."), "text/plain");
ok(te.code === 200 && te.json.words.includes("달빛보드"), "terms come out of a planning text");

// ---- 받아쓰기 + 말한 사람 + 자동 요약
const q = "/api/start?name=" + encodeURIComponent("주간 회의.m4a") + "&lang=ko&quality=accurate&vocab=1&auto=summary&speakers=auto&folder=" + encodeURIComponent("주간 회의") + "&terms=" + encodeURIComponent("김하늘");
ok(req("POST", "/api/start?name=a.m4a").code === 400, "empty upload is refused");
let r = req("POST", q, new Uint8Array([120]), "application/octet-stream");
ok(r.code === 200 && r.json.ok, "start accepted");
ok(req("POST", q, new Uint8Array([120])).code === 409, "second start while busy is refused");
ok(req("GET", "/api/unfinished").json.jobs.length === 0 && !py.FS.analyzePath("/sorigul/기록/_unfinished.json").exists, "web: a running job leaves no installed-build note (backend.js has its own resume)");
const done = await until(() => { const s = req("GET", "/api/state").json; return s.job && s.job.status === "done" ? s : null; }, "job done");
ok(done.job.n_segments === 4 && done.job.record_id, "job finished with segments and a record");
ok(done.job.spk_count === 2 && !done.job.spk_error, "speakers were assigned by the installed code");
ok(done.job.duration === 16 && done.job.progress === 1, "duration and progress");
ok(calls.transcribe[0].quality === "accurate" && /달빛보드/.test(calls.transcribe[0].hotwords) && /김하늘/.test(calls.transcribe[0].hotwords), "hotwords carry vocab and terms");
ok(calls.diarize[0].rid === "" && calls.diarize[0].speakers === "auto", "diarize was asked for the new recording");
const rid = done.job.record_id;
ok(calls.keep.length === 1 && calls.keep[0][0] === rid && calls.keep[0][1] === true, "audio is kept under the record id");
ok(JSON.parse(String(W.audio_ids())).includes(rid) && /\.m4a$/.test(String(W.audio_name(rid))), "placeholder audio file exists");
let rec = req("GET", "/api/record?id=" + rid).json;
ok(rec.folder === "주간 회의" && rec.has_audio === true && rec.times.length === 4 && rec.speakers === 2, "record view");
ok(done.job.level === false && rec.level === false && !calls.logs.some((t) => t.includes("lift")), "web: the installed build's lifting option stays out of it (the worker always levels)");
ok(/참석자 1/.test(rec.script), "script names the speakers");
ok(done.job.auto_started === true, "auto summary started");
await until(() => { const s = req("GET", "/api/state").json; return s.ai_job && s.ai_job.status === "done"; }, "auto ai done");
rec = req("GET", "/api/record?id=" + rid).json;
ok(rec.docs && rec.docs.summary && /시안은 화요일까지/.test(rec.docs.summary.text), "summary was written through the twin of run_ai_job");
ok(calls.chat.length === 1 && /달빛보드 일정/.test(calls.chat[0].prompt) && calls.chat[0].maxTokens === 1800, "chat got the installed prompt");
ok(req("GET", "/api/state?ai=1").json.ai.choices[0].ready === true, "model shows as ready after first use");
ok(calls.persist >= 2, "storage is saved after jobs");
// 탭이 잠들었다 깼을 때 다시 시작하려고 적어 두는 표시
ok(calls.ended === 1, "the page is told when the transcription job has ended (to drop the stashed recording)");
let am = calls.marks.filter(m => m[0] === "ai_inflight").map(m => m[1]);
ok(am.length === 2 && am[0] && am[0].rid === rid && am[0].kinds.join() === "summary" && typeof am[0].model === "string" && am[0].model && am[0].t > 1.7e12 && am[1] === null, "documents job leaves a mark while it runs and clears it when it ends");

ok(Array.isArray(rec.unsure) && rec.unsure.length === 0, "an engine without scores: no lines to check");

// ---- 손으로 회의록 + 할 일
r = req("POST", "/api/ai/start?id=" + rid + "&kinds=minutes,tasks&model=" + encodeURIComponent("onnx-community/test-model-ONNX"));
ok(r.code === 200, "ai start accepted");
await until(() => req("GET", "/api/state").json.ai_job.status === "done", "ai job done");
rec = req("GET", "/api/record?id=" + rid).json;
ok(rec.docs.minutes && rec.docs.tasks, "minutes and tasks written");
am = calls.marks.filter(m => m[0] === "ai_inflight").map(m => m[1]);
ok(am.length === 4 && am[2].rid === rid && am[2].kinds.join() === "minutes,tasks" && am[2].model === "onnx-community/test-model-ONNX" && am[3] === null, "a documents job started by hand is marked with its kinds and model");

// ---- AI 가 실패하면 설치판과 같은 문구
chatFail = true;
req("POST", "/api/ai/reset");
req("POST", "/api/ai/start?id=" + rid + "&kinds=summary&model=" + encodeURIComponent("onnx-community/test-model-ONNX"));
const aj = await until(() => { const s = req("GET", "/api/state").json.ai_job; return s.status === "error" ? s : null; }, "ai error");
ok(/AI가 글을 만드는 중에 문제가/.test(aj.error), "ai failure message");
chatFail = false; req("POST", "/api/ai/reset");

// ---- 글을 쓰다가 한 번 걸리면 한 번만 다시 해 본다
chatHiccup = 1;
let nChat = calls.chat.length;
req("POST", "/api/ai/start?id=" + rid + "&kinds=summary&model=" + encodeURIComponent("onnx-community/test-model-ONNX"));
await until(() => req("GET", "/api/state").json.ai_job.status === "done", "ai retry done");
ok(calls.chat.length === nChat + 2 && !/쓰다 만 글/.test(req("GET", "/api/record?id=" + rid).json.docs.summary.text), "one hiccup while writing is retried once and the half-written text is dropped");
chatHiccup = 2;
req("POST", "/api/ai/reset");
req("POST", "/api/ai/start?id=" + rid + "&kinds=summary&model=" + encodeURIComponent("onnx-community/test-model-ONNX"));
ok(/잠깐 걸림/.test((await until(() => { const s = req("GET", "/api/state").json.ai_job; return s.status === "error" ? s : null; }, "ai error twice")).error), "a second hiccup in a row is reported");
chatHiccup = 0; req("POST", "/api/ai/reset");

// ---- 이미 받아쓴 기록에 말한 사람 다시 나누기
r = req("POST", "/api/record/speakers?id=" + rid + "&n=2");
ok(r.code === 200, "speakers start accepted " + r.text);
const sj = await until(() => { const s = req("GET", "/api/state").json.speakers.job; return s && s.status !== "decoding" && s.status !== "speakers" ? s : null; }, "spk job");
ok(sj.status === "done" && sj.count === 2, "speakers job done");
ok(calls.diarize[1].rid === rid && calls.diarize[1].speakers === "2", "diarize was asked for the stored recording");

// ---- 긴 글: 메모를 먼저 뽑는 길 (make_notes 의 쌍둥이)
longScript = true; lpOf = (i) => i === 100 ? -1.5 : i === 101 ? "-9" : i === 102 ? null : -0.3; calls.chat.length = 0;
r = req("POST", "/api/start?name=long.mp3&lang=ko&quality=fast&auto=all", new Uint8Array([120]));
ok(r.code === 200, "long start accepted");
const done2 = await until(() => { const s = req("GET", "/api/state").json; return s.job && s.job.status === "done" && s.job.n_segments === 200 ? s : null; }, "long job");
await until(() => req("GET", "/api/state").json.ai_job.status === "done", "long ai done", 15000);
const rec2 = req("GET", "/api/record?id=" + done2.job.record_id).json;
ok(rec2.docs.summary && rec2.docs.minutes && rec2.docs.tasks, "all three documents for a long script");
ok(rec2.unsure.length === 1 && JSON.stringify(rec2.unsure[0].parts.map((p) => p.slice(0, 2))) === "[[400,403.5]]" && rec2.script.split("\n")[rec2.unsure[0].line].includes("덧붙이는 말 100"), "lines to check: the engine's score is kept with its piece, and what is no number is left out: " + JSON.stringify(rec2.unsure));
ok(calls.chat.length >= 4 && calls.chat.some((c) => c.maxTokens === 560), "notes were taken in pieces first (fast mode)");
// 할 일: 받아쓴 글에서 바로 찾은 줄을 그대로 쓴다 (make_direct_tasks 의 쌍둥이). AI에게 줄을 다시 쓰게 하지 않는다
const nNotes = calls.chat.filter((c) => c.maxTokens === 560).length, nTodo = calls.chat.filter((c) => c.maxTokens === 240).length;
ok(nNotes >= 2 && nTodo === nNotes && calls.chat.filter((c) => c.maxTokens === 240).every((c) => c.prompt.includes("누군가 실제로 해야 할 일을")), "long script: every piece is read once more for tasks: " + nTodo + "/" + nNotes);
ok(!calls.chat.some((c) => c.prompt.includes("담당자 | 할 일 | 기한 | 시각")) && !calls.chat.some((c) => [1100, 450, 48, 16].includes(c.maxTokens)), "long script: the direct task lines are used without another writing call");
// 긴 글의 요약과 회의록: 한 번에 길게 쓰게 하지 않고, 부분마다 정리한 것을 엮는다 (make_digest 의 쌍둥이)
ok(calls.chat.some((c) => c.maxTokens === 520) && !calls.chat.some((c) => c.maxTokens === 1800),
  "long script: notes are tidied part by part, and no long single write");
ok(rec2.docs.summary.text === "## 한눈에 보기\n- 시안을 화요일까지 다시 그린다.\n\n## 시안 일정\n- 시안을 다시 그리기로 함 [00:05]\n- 시안은 화요일까지 [00:05]\n- 색은 그대로 둠\n\n## 결정된 것\n- 시안을 다시 그리기로 함 [00:05]\n- 시안은 화요일까지 [00:05]\n\n## 다음에 할 일\n- 김하늘: 화요일까지 시안 보내기 (기한: 화요일) [00:00]\n- 박바다: 목요일 모임 자리 잡기 (기한: 미정)\n- 미정: 예산 다시 확인하기 (기한: 미정) [00:00]",
  "long script: the summary is put together to the end: " + rec2.docs.summary.text);
ok(rec2.docs.minutes.text.startsWith("# 회의록\n- 회의명: ") && rec2.docs.minutes.text.includes("\n## 안건\n1. 시안 일정 [00:05]\n") && rec2.docs.minutes.text.includes("\n## 할 일\n- 김하늘 / 화요일까지 시안 보내기 / 화요일 [00:00]\n- 박바다 / 목요일 모임 자리 잡기 / 미정\n- 미정 / 예산 다시 확인하기 / 미정 [00:00]\n") && rec2.docs.minutes.text.endsWith("## 다음 일정과 기타\n- 확인 필요"),
  "long script: the minutes are put together to the end: " + rec2.docs.minutes.text);
ok(rec2.docs.tasks.text === "김하늘 | 화요일까지 시안 보내기 | 화요일 | [00:00]\n박바다 | 목요일 모임 자리 잡기 | -\n미정 | 예산 다시 확인하기 | - | [00:00]", "long script: tasks come from the direct pass, one row per task: " + rec2.docs.tasks.text);
ok(req("GET", "/api/records").json.records.length === 2, "two records listed");

// ---- 긴 글의 할 일을 만드는 다른 길들: 말한 사람을 나눈 기록, 찾은 일이 셋이 안 될 때
{
  const make = async (mode, extra) => {
    todoMode = mode;
    req("POST", "/api/reset"); req("POST", "/api/ai/reset");
    const n0 = calls.chat.length;
    ok(req("POST", "/api/start?name=path.mp3&lang=ko&quality=fast&auto=all" + (extra || ""), new Uint8Array([120])).code === 200, mode + ": long start accepted");
    const s = await until(() => { const j = req("GET", "/api/state").json; return j.job && j.job.status === "done" && j.ai_job && ["done", "error"].includes(j.ai_job.status) ? j : null; }, mode + ": done", 15000);
    ok(s.ai_job.status === "done", mode + ": " + s.ai_job.error);
    const id = s.job.record_id, text = req("GET", "/api/record?id=" + id).json.docs.tasks.text;
    req("POST", "/api/record/delete?id=" + id + "&forever=1");
    return { sent: calls.chat.slice(n0), text };
  };
  let x = await make("direct", "&speakers=auto");
  let own = x.sent.filter((c) => c.maxTokens === 16);
  ok(own.length === 1 && own[0].prompt.includes("이 부분에서 나온 할 일: 예산 다시 확인하기\n") && own[0].prompt.includes("참석자 2: "), "direct tasks: only the task without an owner is asked about, through the awaited twin: " + own.length);
  ok(x.text === "김하늘 | 화요일까지 시안 보내기 | 화요일 | [00:00]\n참석자 2 | 예산 다시 확인하기 | - | [00:00]\n박바다 | 목요일 모임 자리 잡기 | -", "direct tasks: the owner is filled in: " + x.text);
  x = await make("one");
  const tc = x.sent.filter((c) => c.prompt.includes("담당자 | 할 일 | 기한 | 시각"));
  ok(tc.length === 1 && tc[0].maxTokens === 1100 && tc[0].prompt.includes("[할 일 메모]\n- 화요일까지 시안 보내기 (김하늘) [00:00]\n[할 일 메모 끝]") && !tc[0].prompt.includes("★") && !tc[0].prompt.includes("- 시안은 화요일까지"),
    "one direct task: the rows are written once, from the marked task lines only");
  ok(x.text === "김하늘 | 시안 보내기 | 화요일 | [00:10]", "one direct task: rows are cleaned: one row per task, no repeated reason: " + x.text);
  x = await make("follow");
  ok(x.sent.some((c) => c.maxTokens === 450) && !x.sent.some((c) => c.maxTokens === 1100) && x.sent.filter((c) => c.maxTokens === 240).length === nTodo && x.text === "미정 | 색 값 알아보기 | - | [00:05]", "no direct task: the follow-up lines of the notes are used: " + x.text);
  todoMode = "direct";
}

// ---- 긴 글을 만들다 끊기면: 다 읽은 조각은 (브라우저 저장소에도) 남고, 다시 시작하면 그다음 조각부터 한다
{
  const M = "&model=" + encodeURIComponent("onnx-community/test-model-ONNX");
  const parts = (id) => { const f = JSON.parse(py.FS.readFile("/sorigul/기록/" + id + ".json", { encoding: "utf8" })); return ["notes_part", "todo_part", "digest_part"].map((k) => f[k] ? f[k].parts.length + "/" + f[k].n : "-").join(); };
  req("POST", "/api/reset"); req("POST", "/api/ai/reset");
  ok(req("POST", "/api/start?name=cut.mp3&lang=ko&quality=fast&auto=none", new Uint8Array([120])).code === 200, "web resume: long start accepted");
  const cut = await until(() => { const s = req("GET", "/api/state").json; return s.job && s.job.status === "done" ? s : null; }, "web resume: job");
  const id = cut.job.record_id, url = "/api/ai/start?id=" + id + "&kinds=summary,minutes,tasks" + M;
  let n0 = calls.chat.length, p0 = calls.persist;
  chatLeft = 1;
  ok(req("POST", url).code === 200, "web resume: documents start");
  await until(() => req("GET", "/api/state").json.ai_job.status === "error", "web resume: cut off");
  const first = calls.chat.slice(n0), total = Number(/^1\/(\d+)/.exec(parts(id).split(",")[0])[1]);
  ok(total >= 2 && first.length === 2 && parts(id) === "1/" + total + ",-,-", "web resume: the finished piece is in the record: " + parts(id));
  ok(calls.persist >= p0 + 2, "web resume: browser storage is told after the piece, not only at the end: " + (calls.persist - p0));
  chatLeft = -1; n0 = calls.chat.length;
  req("POST", "/api/ai/reset");
  ok(req("POST", url).code === 200, "web resume: started again");
  await until(() => req("GET", "/api/state").json.ai_job.status === "done", "web resume: done", 15000);
  const again = calls.chat.slice(n0);
  ok(again[0].prompt === first[1].prompt && !again.some((c) => c.prompt === first[0].prompt), "web resume: goes on with the second piece");
  ok(parts(id) === "-,-,-", "web resume: nothing unfinished is left: " + parts(id));
  const docs = req("GET", "/api/record?id=" + id).json.docs;
  ok(["summary", "minutes", "tasks"].every((k) => docs[k].text.replace("cut", "long") === rec2.docs[k].text), "web resume: the documents equal those of an uninterrupted run");
  req("POST", "/api/record/delete?id=" + id); req("POST", "/api/reset"); req("POST", "/api/ai/reset");
}
longScript = false; lpOf = null;

// ---- 요약 틀: 웹판의 run_ai_job 쌍둥이도 틀을 따르고, 끊겼을 때 다시 시작하는 표시에 틀을 적는다
{
  const M = "&model=" + encodeURIComponent("onnx-community/test-model-ONNX");
  req("POST", "/api/ai/reset");
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=summary&form=essay" + M).code === 400, "web: unknown form is refused");
  let n0 = calls.chat.length, m0 = calls.marks.length;
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=summary&form=interview" + M).code === 200, "web: interview form accepted");
  await until(() => req("GET", "/api/state").json.ai_job.status === "done", "web form job");
  let fc = calls.chat.slice(n0), fm = calls.marks.slice(m0).filter(m => m[0] === "ai_inflight").map(m => m[1]);
  ok(fc.length === 1 && fc[0].maxTokens === 1800 && /면담이나 인터뷰/.test(fc[0].prompt) && /## 질문과 답/.test(fc[0].prompt) && !/## 결정된 것/.test(fc[0].prompt), "web: the form reaches the prompt");
  ok(fm.length === 2 && fm[0].form === "interview" && fm[0].kinds.join() === "summary" && fm[1] === null, "web: the resume mark carries the form");
  let sd = req("GET", "/api/record?id=" + rid).json.docs.summary;
  ok(sd.form === "interview" && sd.text === "## 한눈에 보기\n- 녹음에 없음\n\n## 질문과 답\n- 시안은 화요일까지\n\n## 눈여겨볼 말\n- 녹음에 없음\n\n## 더 알아볼 것\n- 녹음에 없음", "web: summary written under the form's headings: " + sd.text);
  // 긴 글: 메모와 정리는 다시 쓰고, 정리해 둔 줄을 소제목마다 고르게 한다 (번호만 답하는 짧은 물음 셋과 '한눈에 보기' 한 번)
  req("POST", "/api/ai/reset"); n0 = calls.chat.length;
  ok(req("POST", "/api/ai/start?id=" + done2.job.record_id + "&kinds=summary&form=lecture" + M).code === 200, "web: lecture form on the long script");
  await until(() => req("GET", "/api/state").json.ai_job.status === "done", "web long form job");
  fc = calls.chat.slice(n0);
  ok(fc.map(c => c.maxTokens).join() === "64,64,64,260" && fc.slice(0, 3).every(c => c.prompt.includes("[목록]\n1. 시안 일정: ") && /넣을 줄을 고르세요/.test(c.prompt)) && /강의 내용을 주제별로/.test(fc[3].prompt), "web: long script reuses notes and digest, picks lines per heading: " + fc.map(c => c.maxTokens));
  sd = req("GET", "/api/record?id=" + done2.job.record_id).json.docs.summary;
  ok(sd.form === "lecture" && sd.text.startsWith("## 한눈에 보기\n- ") && sd.text.includes("\n\n## 핵심 내용\n- 시안 일정: ") && sd.text.endsWith("## 기억하거나 찾아볼 것\n- 녹음에 없음") && !sd.text.includes("9:59:59"), "web: long lecture summary: " + sd.text);
  // 내 틀
  req("POST", "/api/ai/reset");
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=summary&form=custom" + M).code === 400, "web: 내 틀 needs saved headings");
  ok(req("POST", "/api/settings", new TextEncoder().encode(JSON.stringify({ summary_heads: ["정리", "남은 것"] })), "application/json").json.summary_heads.join() === "정리,남은 것", "web: headings saved");
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=summary&form=custom" + M).code === 200, "web: 내 틀 accepted");
  await until(() => req("GET", "/api/state").json.ai_job.status === "done", "web custom job");
  sd = req("GET", "/api/record?id=" + rid).json.docs.summary;
  ok(sd.form === "custom" && sd.heads.join() === "정리,남은 것" && sd.text === "## 정리\n- 시안은 화요일까지\n\n## 남은 것\n- 녹음에 없음", "web: 내 틀 summary: " + sd.text);
  req("POST", "/api/settings", new TextEncoder().encode(JSON.stringify({ summary_heads: [] })), "application/json");
  req("POST", "/api/ai/reset");
}

// ---- 틀 관리: 설치판의 함수를 그대로 쓴다. 긴 글의 요약을 부탁한 모양으로 다듬는 일(shape_summary)은 쌍둥이가 한다
{
  const post = (url, o) => req("POST", url, o === undefined ? undefined : new TextEncoder().encode(JSON.stringify(o)), "application/json");
  const M = "&model=" + encodeURIComponent("onnx-community/test-model-ONNX");
  ok(req("GET", "/api/forms").json.built.length === 14 && req("GET", "/api/forms").json.forms.length === 0, "forms: built-in ones only at first");
  let v = post("/api/forms/save", { name: "표로 정리", heads: ["정리", "남은 것"], ask: "결정 사항은 표로" }).json;
  const fid = v.form.id;
  ok(/^t[0-9a-f]{8}$/.test(fid) && createRequire(import.meta.url)(path.join(root, "web/lib.js")).knownForm(fid), "forms: saved with an id that lib.js knows");
  post("/api/ai/reset");
  let n0 = calls.chat.length;
  ok(post("/api/ai/start?id=" + rid + "&kinds=summary&form=" + fid + M).code === 200, "forms: a short summary in the own form");
  await until(() => req("GET", "/api/state").json.ai_job.status === "done", "forms: short");
  let d = req("GET", "/api/record?id=" + rid).json.docs.summary;
  ok(calls.chat.length === n0 + 1 && calls.chat[n0].prompt.includes("\n[모양에 대한 부탁]\n결정 사항은 표로\n[모양에 대한 부탁 끝]\n") && d.form === fid && d.form_name === "표로 정리" && d.text.startsWith("## 정리\n- 시안은"), "forms: the wish goes with the request and the name stays: " + d.text);
  post("/api/ai/reset"); n0 = calls.chat.length;
  ok(post("/api/ai/start?id=" + done2.job.record_id + "&kinds=summary&form=" + fid + M).code === 200, "forms: the long script in the own form");
  await until(() => req("GET", "/api/state").json.ai_job.status === "done", "forms: long", 15000);
  const shaped = calls.chat.slice(n0).filter((c) => c.prompt.includes("바람에 맞는 모양으로"));
  d = req("GET", "/api/record?id=" + done2.job.record_id).json.docs.summary;
  ok(shaped.length === 1 && shaped[0].prompt.includes("결정 사항은 표로") && d.form_name === "표로 정리" && d.heads.join() === "정리,남은 것", "forms: a long summary is shaped through the awaited twin: " + shaped.length);
  const gone = post("/api/forms/delete", { id: fid }).json;
  ok(gone.forms.length === 0 && post("/api/ai/start?id=" + rid + "&kinds=summary&form=" + fid + M).code === 400 && post("/api/forms/restore", gone.removed).json.forms[0].id === fid, "forms: delete and restore");
  post("/api/forms/delete", { id: fid }); post("/api/ai/reset");
}

// ---- 받아쓰기 창에서 고른 요약 틀: /api/start 의 form 으로 받아 자동 요약에 쓰고, 다시 시작하는 표시에도 적는다
{
  req("POST", "/api/reset"); req("POST", "/api/ai/reset");
  const S0 = "/api/start?name=t.m4a&lang=ko&quality=fast&auto=summary";
  ok(req("POST", S0 + "&form=essay", new Uint8Array([120])).json.error === "설정이 올바르지 않아요.", "web: an unknown form on /api/start is refused");
  const nc = req("POST", S0 + "&form=custom", new Uint8Array([120]));
  ok(nc.code === 400 && /내 틀/.test(nc.json.error), "web: 내 틀 without saved headings is refused on /api/start");
  const m0 = calls.marks.length, n0 = calls.chat.length;
  ok(req("POST", S0 + "&form=interview", new Uint8Array([120])).code === 200, "web: start with the interview form");
  const st2 = await until(() => { const s = req("GET", "/api/state").json; return s.job && s.job.status === "done" ? s : null; }, "web auto form job");
  ok(st2.job.form === "interview" && st2.job.auto_started === true, "web: the job keeps the form");
  await until(() => { const s = req("GET", "/api/state").json; return s.ai_job && s.ai_job.status === "done"; }, "web auto form summary");
  ok(req("GET", "/api/state").json.ai_job.form === "interview", "web: the automatic summary job uses the form");
  const fm = calls.marks.slice(m0).filter(m => m[0] === "ai_inflight").map(m => m[1]);
  ok(fm.length === 2 && fm[0].form === "interview" && fm[0].kinds.join() === "summary" && fm[1] === null, "web: the resume mark of the automatic summary carries the form");
  ok(/면담이나 인터뷰/.test(calls.chat[n0].prompt), "web: the form reaches the automatic summary prompt");
  const sd = req("GET", "/api/record?id=" + st2.job.record_id).json.docs.summary;
  ok(sd.form === "interview" && sd.text.includes("## 질문과 답"), "web: automatic summary written in the chosen form: " + sd.text);
  req("POST", "/api/reset"); req("POST", "/api/ai/reset");
}

// ---- 녹음 하나에 물어보기: 같은 AI 자리를 쓰고, 잠들었다 깨도 다시 묻거나 문서를 다시 만들지 않는다
{
  const J = (o) => new TextEncoder().encode(JSON.stringify(o));
  const marks0 = calls.marks.filter(m => m[0] === "ai_inflight").length, nChat = calls.chat.length, persist0 = calls.persist;
  req("POST", "/api/ai/reset");
  let a = req("POST", "/api/ask", J({ id: rid, q: "시안은 언제까지 주나요?" }), "application/json");
  ok(a.code === 200 && a.json.ok, "ask starts (model left out: the chosen one is used)");
  ok(req("POST", "/api/ask", J({ id: rid, q: "또 물어봐요" }), "application/json").code === 409, "a second question while answering is refused");
  let job = await until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === "done" ? s : null; }, "ask done");
  ok(job.kinds.join() === "ask" && job.question === "시안은 언제까지 주나요?", "the job is a question");
  ok(/화요일까지/.test(job.answer) && /\[00:04\]/.test(job.answer) && !/9:59:59/.test(job.answer), "answer keeps the excerpt's time and drops the late one: " + job.answer);
  const c = calls.chat[nChat], cn = calls.chat[nChat + 1];
  ok(calls.chat.length === nChat + 2 && c.maxTokens === 400 && c.prompt.includes("[뽑은 부분]") && c.prompt.includes("[질문]\n시안은 언제까지 주나요?"), "the question went through the twin of run_ask_job");
  ok(cn.maxTokens === 80 && cn.prompt.includes("[이어서 물어볼 질문]") && cn.prompt.includes("[답]\n" + job.answer), "web: one short extra call picks the next questions after the answer");
  ok(JSON.stringify(job.next) === JSON.stringify(["예산은 누가 보나요?", "목요일 모임은 어디서 하나요?"]), "web: next questions are cleaned (no numbers, no repeat of the question): " + JSON.stringify(job.next));
  let rv = req("GET", "/api/record?id=" + rid).json;
  ok(rv.asks.length === 1 && rv.asks[0].a === job.answer, "the answer is stored in the record");
  ok(JSON.stringify(rv.asks[0].next) === JSON.stringify(job.next), "web: the next questions are stored with the answer");
  ok(calls.marks.filter(m => m[0] === "ai_inflight").length === marks0, "a question leaves no resume mark (no documents or question restart after sleep)");
  ok(calls.work.join() === "true,false", "the keep-the-tab-open hint is shown while answering");
  ok(calls.persist > persist0, "storage is saved after the answer");
  req("POST", "/api/ai/reset");
  // 도중에 그만두기: 목록은 그대로
  let release2; chatHold = new Promise((res) => { release2 = res; });
  ok(req("POST", "/api/ask", J({ id: rid, q: "예산은 누가 보나요?" }), "application/json").code === 200, "second question starts");
  await sleep(20);
  ok(req("POST", "/api/ask/clear", J({ id: rid }), "application/json").code === 409, "clearing while answering is refused");
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=summary&model=" + encodeURIComponent("onnx-community/test-model-ONNX")).code === 409, "documents wait while a question is answered");
  req("POST", "/api/ai/cancel");
  release2(); chatHold = null;
  job = await until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === "cancelled" ? s : null; }, "ask cancelled");
  ok(req("GET", "/api/record?id=" + rid).json.asks.length === 1, "a cancelled question is not stored");
  ok(calls.marks.filter(m => m[0] === "ai_inflight").length === marks0 && calls.work.join() === "true,false,true,false", "cancelled question: no resume mark, hint taken down");
  req("POST", "/api/ai/reset");
  // 문서를 만드는 동안에는 묻지 못한다
  let release3; chatHold = new Promise((res) => { release3 = res; });
  req("POST", "/api/ai/start?id=" + rid + "&kinds=summary&model=" + encodeURIComponent("onnx-community/test-model-ONNX"));
  a = req("POST", "/api/ask", J({ id: rid, q: "무엇이 결정됐나요?" }), "application/json");
  ok(a.code === 409 && /끝난 뒤에 물어봐 주세요/.test(a.json.error), "questions wait while documents are written");
  req("POST", "/api/ai/cancel"); release3(); chatHold = null;
  await until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === "cancelled"; }, "docs cancelled");
  req("POST", "/api/ai/reset");
  ok(req("POST", "/api/ask/clear", J({ id: rid }), "application/json").code === 200 && req("GET", "/api/record?id=" + rid).json.asks.length === 0, "clear empties the list");
}

// ---- 이어서 묻기 (녹음 하나에): 앞의 대화가 쌍둥이를 거쳐 부탁 앞에 붙는다
{
  const J = (o) => new TextEncoder().encode(JSON.stringify(o));
  const ask = async (o) => {
    const r = req("POST", "/api/ask", J(Object.assign({ id: rid }, o)), "application/json");
    if (r.code !== 200) return r;
    const j = await until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === "done" ? s : null; }, "follow-up done");
    req("POST", "/api/ai/reset");
    return j;
  };
  const n0 = calls.chat.length;
  const one = await ask({ q: "시안은 언제까지 주나요?" });
  const two = await ask({ q: "그럼 그건 누가 해요?", after: one.id });
  const c = calls.chat.slice(n0);
  ok(c.length === 4 && !c[0].prompt.includes("앞의 대화") && !c[1].prompt.includes("앞의 대화") && c[0].prompt.startsWith("아래는 녹음을 받아쓴 글에서"), "follow-up: a plain question is sent as before");
  ok(c[2].prompt.startsWith("[앞의 대화]\n물음: 시안은 언제까지 주나요?\n답: 시안은 다음 주 화요일까지 드리기로 했어요.\n[앞의 대화 끝]\n\n아래는 녹음을") && c[3].prompt.startsWith("[앞의 대화]\n"), "follow-up: the earlier turn goes in front, without its time marks: " + c[2].prompt.slice(0, 120));
  ok(c[2].prompt.includes("앞의 답은 근거가 아닙니다") && c[2].prompt.split("[뽑은 부분]\n")[1].includes("시안을 드릴게요"), "follow-up: the rule is there and the passage is found with the earlier words");
  const asks = req("GET", "/api/record?id=" + rid).json.asks;
  ok(two.after === one.id && two.thread === one.id && asks.length === 2 && asks[0].id === one.id && !("after" in asks[0]) && asks[0].thread === one.id && asks[1].id === two.id && asks[1].after === one.id && asks[1].thread === one.id, "follow-up: stored with after and thread: " + JSON.stringify(asks));
  ok((await ask({ q: "가", after: "없는것" })).code === 404 && (await ask({ q: "가", after: 1 })).code === 400, "follow-up: unknown or malformed after is refused");
  ok(req("POST", "/api/ask/clear", J({ id: rid }), "application/json").json.asks.length === 0, "follow-up: cleared");
}

// ---- 번역본: 같은 AI 자리를 쓰고, 잠들었다 깨도 다시 옮기거나 문서를 다시 만들지 않는다 (ai_inflight 를 적지 않는다)
{
  const M = "&model=" + encodeURIComponent("onnx-community/test-model-ONNX");
  const marks0 = calls.marks.filter(m => m[0] === "ai_inflight").length, nChat = calls.chat.length, work0 = calls.work.length;
  req("POST", "/api/ai/reset");
  const src = req("GET", "/api/record?id=" + rid).json.docs.summary.text;
  ok(src.split("\n").filter((l) => /[가-힣]/.test(l)).length >= 2, "the summary to translate has several lines");
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=translate&of=summary&to=fr" + M).code === 400, "translate: a bad language is refused");
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=translate&of=memo&to=en" + M).code === 400, "translate: a bad result kind is refused");
  let r = req("POST", "/api/ai/start?id=" + rid + "&kinds=translate&of=summary&to=en" + M);
  ok(r.code === 200 && r.json.ok, "translate starts");
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=summary" + M).code === 409, "documents wait while translating");
  let job = await until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === "done" ? s : null; }, "translate done");
  ok(job.kinds.join() === "translate" && job.of === "summary" && job.to === "en" && job.steps >= 1 && job.step === job.steps, "the job is a translation with steps");
  const tc = calls.chat.slice(nChat);
  ok(tc.length === job.steps && tc.every((c) => c.prompt.includes("[옮길 줄]") && c.prompt.includes("영어(English)")), "the translation went through the twin of run_trans_job");
  let tr = req("GET", "/api/record?id=" + rid).json.trans;
  ok(tr.summary && tr.summary.lang === "en" && tr.summary.stale === false && tr.summary.text.split("\n").length === src.split("\n").length, "the copy is stored line for line");
  ok(/\[EN\]/.test(tr.summary.text) && !/9:59:59/.test(tr.summary.text), "translated lines are in, no stray stamps: " + tr.summary.text);
  const srcLines = src.split("\n"), outLines = tr.summary.text.split("\n");
  ok(srcLines.every((l, i) => (l.match(/\[(?:\d{1,2}:)?\d{1,2}:\d{2}\]/g) || []).join() === (outLines[i].match(/\[(?:\d{1,2}:)?\d{1,2}:\d{2}\]/g) || []).join()), "time marks stay on their lines");
  ok(calls.marks.filter(m => m[0] === "ai_inflight").length === marks0, "a translation leaves no resume mark");
  ok(calls.work.slice(work0).join() === "true,false", "the keep-the-tab-open hint is shown while translating");
  req("POST", "/api/ai/reset");
  // 도중에 그만두기: 전에 만든 번역본은 그대로
  let release4; chatHold = new Promise((res) => { release4 = res; });
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=translate&of=summary&to=ja" + M).code === 200, "second translation starts");
  await sleep(20);
  ok(req("POST", "/api/record/trans/clear?id=" + rid + "&of=summary").code === 409, "clearing the copy being made is refused");
  req("POST", "/api/ai/cancel"); release4(); chatHold = null;
  await until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === "cancelled"; }, "translate cancelled");
  req("POST", "/api/ai/reset");
  ok(req("GET", "/api/record?id=" + rid).json.trans.summary.lang === "en", "a cancelled translation keeps the old copy");
  ok(calls.marks.filter(m => m[0] === "ai_inflight").length === marks0, "cancelled translation: no resume mark");
  r = req("POST", "/api/record/trans/clear?id=" + rid + "&of=summary");
  ok(r.code === 200 && !("summary" in r.json.trans) && !("summary" in req("GET", "/api/record?id=" + rid).json.trans), "clear removes the copy");
}

// ---- 퀴즈: 번역본처럼 같은 AI 자리를 쓰고, ai_inflight 를 적지 않는다. 부분마다 한 번 묻는다.
{
  const M = "&model=" + encodeURIComponent("onnx-community/test-model-ONNX");
  const J = (o) => new TextEncoder().encode(JSON.stringify(o));
  const marks0 = calls.marks.filter(m => m[0] === "ai_inflight").length, work0 = calls.work.length;
  req("POST", "/api/ai/reset");
  const orig = req("GET", "/api/record?id=" + rid).json.script;
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=quiz&n=5" + M).code === 409, "quiz: a short script is refused");
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=quiz&n=4" + M).code === 400, "quiz: a bad count is refused");
  const paras = [];
  for (let i = 0; i < 40; i++) paras.push("[" + String(Math.floor(i / 2)).padStart(2, "0") + ":" + (i % 2 ? "30" : "00") + "] " + (i === 13 ? "망가진 부분 " : "") + "문단 " + i + "에서는 달빛보드 시안과 예산을 다시 이야기했습니다. 다음 주에 또 보기로 했습니다.");
  ok(req("POST", "/api/record/save?id=" + rid, J({ script: paras.join("\n\n") }), "application/json").code === 200, "a longer script for the quiz");
  const nChat = calls.chat.length;
  let r = req("POST", "/api/ai/start?id=" + rid + "&kinds=quiz&n=10" + M);
  ok(r.code === 200 && r.json.ok, "quiz starts");
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=summary" + M).code === 409, "documents wait while making a quiz");
  let job = await until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === "done" ? s : null; }, "quiz done");
  ok(job.kinds.join() === "quiz" && job.n === 10 && job.steps >= 5 && job.step === job.steps, "the job is a quiz with steps");
  const qc = calls.chat.slice(nChat);
  ok(qc.every((c) => c.prompt.includes("[퀴즈 부분]")) && qc.length >= job.steps, "the quiz went through the twin of run_quiz_job");
  let z = req("GET", "/api/record?id=" + rid).json.quiz;
  ok(z && z.stale === false && z.items.length >= 3 && z.items.every((x) => x.choices.length === 4 && typeof x.t === "number"), "the quiz is stored with times");
  ok(z.items.slice(0, 4).map((x) => x.answer).join() === "0,1,2,3", "answers always first were spread");
  ok(calls.marks.filter(m => m[0] === "ai_inflight").length === marks0, "a quiz leaves no resume mark");
  ok(calls.work.slice(work0).join() === "true,false", "the keep-the-tab-open hint is shown while making a quiz");
  req("POST", "/api/ai/reset");
  let release5; chatHold = new Promise((res) => { release5 = res; });
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=quiz&n=5" + M).code === 200, "second quiz starts");
  await sleep(20);
  ok(req("POST", "/api/record/quiz/clear?id=" + rid).code === 409, "clearing while making a quiz is refused");
  req("POST", "/api/ai/cancel"); release5(); chatHold = null;
  await until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === "cancelled"; }, "quiz cancelled");
  req("POST", "/api/ai/reset");
  ok(JSON.stringify(req("GET", "/api/record?id=" + rid).json.quiz) === JSON.stringify(z), "a cancelled quiz keeps the old one");
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=quiz&n=5&type=x" + M).code === 400, "quiz: an unknown type is refused");
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=quiz&n=10&type=short" + M).code === 200, "a short-answer quiz starts");
  job = await until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === "done" ? s : null; }, "short quiz done");
  z = req("GET", "/api/record?id=" + rid).json.quiz;
  ok(job.type === "short" && z.items.length >= 3 && z.items.length < job.steps && z.items.every((x) => x.type === "short" && /^문단 \d+$/.test(x.answer) && typeof x.t === "number"), "short answers come from the script, the broken part is skipped");
  req("POST", "/api/ai/reset");
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=quiz&n=5&type=mixed" + M).code === 200, "a mixed quiz starts");
  await until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === "done"; }, "mixed quiz done");
  z = req("GET", "/api/record?id=" + rid).json.quiz;
  ok(z.items.some((x) => x.type === "short") && z.items.some((x) => !x.type && x.choices.length === 4), "a mixed quiz holds both kinds");
  req("POST", "/api/ai/reset");
  ok(req("POST", "/api/record/save?id=" + rid, J({ script: orig }), "application/json").code === 200 && req("GET", "/api/record?id=" + rid).json.quiz.stale === true, "script changed -> quiz stale");
  r = req("POST", "/api/record/quiz/clear?id=" + rid);
  ok(r.code === 200 && r.json.quiz === null && req("GET", "/api/record?id=" + rid).json.quiz === null, "clear removes the quiz");
}

// ---- 보낼 글: 요약을 메신저·메일 글로. 받아쓴 글은 읽히지 않고, ai_inflight 를 적지 않는다.
{
  const M = "&model=" + encodeURIComponent("onnx-community/test-model-ONNX");
  const J = (o) => new TextEncoder().encode(JSON.stringify(o));
  const start = (of, to) => req("POST", "/api/ai/start?id=" + rid + "&kinds=rewrite&of=" + of + "&to=" + to + M);
  const ended = (st, what) => until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === st ? s : null; }, what);
  const got = () => req("GET", "/api/record?id=" + rid).json.rewrites;
  const orig = req("GET", "/api/record?id=" + rid).json.docs.summary.text;
  req("POST", "/api/ai/reset");
  const marks0 = calls.marks.filter(m => m[0] === "ai_inflight").length, work0 = calls.work.length, nChat = calls.chat.length;
  ok(start("tasks", "mail").code === 400 && start("summary", "fax").code === 400, "rewrite: bad choices refused");
  ok(req("POST", "/api/record/save?id=" + rid, J({ docs: { summary: "" } }), "application/json").code === 200 && start("summary", "mail").code === 409, "rewrite: no summary, refused");
  req("POST", "/api/record/save?id=" + rid, J({ docs: { summary: "## 결정된 것\n- 시안은 화요일까지 [00:04]" } }), "application/json");
  ok(start("summary", "messenger").code === 200 && start("summary", "mail").code === 409, "rewrite: starts, one AI job at a time");
  let job = await ended("done", "rewrite done");
  ok(job.kinds.join() === "rewrite" && job.of === "summary" && job.to === "messenger", "rewrite: job state");
  const c = calls.chat[nChat];
  ok(calls.chat.length === nChat + 1 && c.maxTokens === 300 && /보낼 글로 바꿔 쓰는/.test(c.system) && c.prompt.includes("- 시안은 화요일까지\n[만든 글 끝]") && !c.prompt.includes("달빛보드 일정부터"), "rewrite: one call through the awaited twin, summary only");
  ok(got().messenger.text === "결정: 시안은 화요일까지\n1\n2\n3\n4" && got().messenger.stale === false, "rewrite: five plain lines stored: " + JSON.stringify(got()));
  ok(calls.marks.filter(m => m[0] === "ai_inflight").length === marks0 && calls.work.slice(work0).join() === "true,false", "rewrite: no resume mark, tab hint shown");
  req("POST", "/api/ai/reset");
  start("summary", "mail"); await ended("done", "mail done"); req("POST", "/api/ai/reset");
  ok(got().mail.text === "제목: 시안 일정\n\n안녕하세요.\n- 시안은 화요일까지\n\n감사합니다.", "rewrite: a mail with a subject line: " + JSON.stringify(got().mail));
  let rel; chatHold = new Promise((res) => { rel = res; });
  start("summary", "messenger"); await until(() => calls.chat.length === nChat + 3, "rewrite reaches the AI");
  ok(req("POST", "/api/record/rewrite/clear?id=" + rid + "&to=messenger").code === 409, "rewrite: clearing while writing is refused");
  const before = JSON.stringify(got());
  req("POST", "/api/ai/cancel"); rel(); chatHold = null;
  await ended("cancelled", "rewrite cancelled"); req("POST", "/api/ai/reset");
  ok(JSON.stringify(got()) === before, "rewrite: a cancelled one keeps the old text");
  req("POST", "/api/record/save?id=" + rid, J({ docs: { summary: orig } }), "application/json");
  ok(got().mail.stale === true, "rewrite: summary changed -> stale");
  ok(req("POST", "/api/record/rewrite/clear?id=" + rid + "&to=mail").code === 200 && Object.keys(got()).join() === "messenger", "rewrite: clear one");
}

// ---- 슬라이드 초안: 퀴즈처럼 같은 AI 자리를 쓰고, ai_inflight 를 적지 않는다. .pptx 바이트는 그대로 나온다.
{
  const M = "&model=" + encodeURIComponent("onnx-community/test-model-ONNX");
  const J = (o) => new TextEncoder().encode(JSON.stringify(o));
  const marks0 = calls.marks.filter(m => m[0] === "ai_inflight").length, work0 = calls.work.length;
  req("POST", "/api/ai/reset");
  const orig = req("GET", "/api/record?id=" + rid).json.script;
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=slides&n=5" + M).code === 409, "slides: a short script is refused");
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=slides&n=6" + M).code === 400, "slides: a bad count is refused");
  ok(req("GET", "/api/record/slides.pptx?id=" + rid).code === 404, "slides: no file before a draft");
  const paras = [];
  for (let i = 0; i < 40; i++) paras.push("[" + String(Math.floor(i / 2)).padStart(2, "0") + ":" + (i % 2 ? "30" : "00") + "] " + (i === 21 ? "망가진 부분 " : "") + "문단" + i + " 달빛보드 시안과 예산을 다시 이야기했습니다. 다음 주에 또 보기로 했습니다.");
  ok(req("POST", "/api/record/save?id=" + rid, J({ script: paras.join("\n\n") }), "application/json").code === 200, "a longer script for the slides");
  const nChat = calls.chat.length;
  let r = req("POST", "/api/ai/start?id=" + rid + "&kinds=slides&n=8" + M);
  ok(r.code === 200 && r.json.ok, "slides start");
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=quiz&n=5" + M).code === 409, "a quiz waits while making slides");
  let job = await until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === "done" ? s : null; }, "slides done");
  ok(job.kinds.join() === "slides" && job.n === 8 && job.steps === 7 && job.step === job.steps, "the job is a slide draft with steps");
  const sc = calls.chat.slice(nChat);
  ok(sc.length === 8 && sc.slice(0, 7).every((c) => c.prompt.includes("[슬라이드 부분]")) && sc[7].prompt.includes("[슬라이드 목록]"), "the slides went through the twin of run_slides_job: " + sc.length);
  let z = req("GET", "/api/record?id=" + rid).json.slides;
  ok(z && z.stale === false && z.of === "script" && z.items.length === 7, "the draft is stored (one bad part skipped): " + (z && z.items.length));
  ok(z.items[0].title === req("GET", "/api/record?id=" + rid).json.title && z.items[6].title === "정리" && z.items[6].bullets.length === 3, "title and wrap-up slides");
  ok(z.items.slice(1, 6).every((x) => /^문단\d+ 달빛보드 이야기$/.test(x.title) && x.bullets.join("|") === "첫째 요점|둘째 요점|셋째 요점"), "content slides are cleaned: " + JSON.stringify(z.items[1]));
  ok(calls.marks.filter(m => m[0] === "ai_inflight").length === marks0, "slides leave no resume mark");
  ok(calls.work.slice(work0).join() === "true,false", "the keep-the-tab-open hint is shown while making slides");
  const items = z.items.map((x) => ({ title: x.title, bullets: x.bullets.slice() }));
  items[1] = { title: "고친 제목 & <꺾쇠> \"따옴\"", bullets: ["고친 요점", "둘째 줄"] };
  r = req("POST", "/api/record/slides/save?id=" + rid, J({ items }), "application/json");
  ok(r.code === 200 && r.json.slides.edited === true && r.json.slides.items[1].title === items[1].title, "slides: edits saved through the installed route");
  ok(req("POST", "/api/record/slides/save?id=" + rid, J({ items: [] }), "application/json").code === 400, "slides: an empty draft is refused");
  const pp = req("GET", "/api/record/slides.pptx?id=" + rid);
  ok(pp.code === 200 && pp.ct === "application/vnd.openxmlformats-officedocument.presentationml.presentation", "slides: pptx served with its type");
  py.globals.set("pp_items", JSON.stringify(items));
  py.globals.set("pp_title", req("GET", "/api/record?id=" + rid).json.title);
  const wantProxy = py.runPython("import json, sorigul\nbytes(sorigul.slides_pptx(json.loads(pp_items), pp_title))");
  const want = wantProxy.toJs(); if (wantProxy.destroy) wantProxy.destroy();
  const got = req("GET", "/api/record/slides.pptx?id=" + rid);
  const gotBytes = W.handle("GET", "/api/record/slides.pptx?id=" + rid, new Uint8Array(0), "").toJs()[2];
  ok(gotBytes instanceof Uint8Array && gotBytes.length === want.length && gotBytes.every((b, i) => b === want[i]) && gotBytes[0] === 0x50 && gotBytes[1] === 0x4b,
    "slides: pptx bytes come through intact (" + gotBytes.length + " bytes)");
  ok(gotBytes.some((b) => b > 127) && got.code === 200, "slides: the bytes include high bytes (not text-decoded)");
  py.FS.writeFile("/tmp/web-slides.pptx", gotBytes);
  ok(py.runPython("import zipfile, xml.etree.ElementTree as ET\nz = zipfile.ZipFile('/tmp/web-slides.pptx')\n"
    + "all(ET.fromstring(z.read(n)) is not None for n in z.namelist()) and z.testzip() is None and '고친 제목 &amp; &lt;꺾쇠&gt;' in z.read('ppt/slides/slide2.xml').decode('utf-8') and len([n for n in z.namelist() if n.startswith('ppt/slides/slide')]) == 7") === true,
    "slides: the pptx opens as a zip, every part parses, Korean text is escaped");
  req("POST", "/api/ai/reset");
  let release6; chatHold = new Promise((res) => { release6 = res; });
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=slides&n=5" + M).code === 200, "second slide draft starts");
  await sleep(20);
  ok(req("POST", "/api/record/slides/clear?id=" + rid).code === 409, "clearing while making slides is refused");
  req("POST", "/api/ai/cancel"); release6(); chatHold = null;
  await until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === "cancelled"; }, "slides cancelled");
  req("POST", "/api/ai/reset");
  ok(req("GET", "/api/record?id=" + rid).json.slides.items[1].title === items[1].title, "a cancelled draft keeps the old one");
  ok(req("POST", "/api/record/save?id=" + rid, J({ script: orig }), "application/json").code === 200 && req("GET", "/api/record?id=" + rid).json.slides.stale === true, "script changed -> slides stale");
  r = req("POST", "/api/record/slides/clear?id=" + rid);
  ok(r.code === 200 && r.json.slides === null && req("GET", "/api/record?id=" + rid).json.slides === null, "clear removes the slide draft");
}

// ---- 참고 자료, 워드 파일, 여러 기록으로 만든 퀴즈·슬라이드: 설치판의 코드가 웹에서도 그대로 돈다 (주소, 쌍둥이 함수, 바이트)
{
  const M = "&model=" + encodeURIComponent("onnx-community/test-model-ONNX");
  const enc = new TextEncoder(), J = (o) => enc.encode(JSON.stringify(o)), JT = "application/json";
  const ended = (what) => until(() => { const s = req("GET", "/api/state").json.ai_job; return s && ["done", "error"].includes(s.status) ? s : null; }, what);
  const run = async (q) => { req("POST", "/api/ai/reset"); const n = calls.chat.length, r = req("POST", "/api/ai/start?" + q + M); ok(r.code === 200, "starts: " + q + " " + r.text); const s = await ended(q); ok(s.status === "done", q + ": " + s.error); req("POST", "/api/ai/reset"); return calls.chat.slice(n); };
  const view = (id) => req("GET", "/api/record?id=" + id).json, staged = () => py.FS.readdir("/sorigul/기록").filter((n) => n.startsWith("_refs-"));
  const bytes = (url) => { const r = W.handle("GET", url, new Uint8Array(0), ""), x = r.toJs(); r.destroy(); return x[2]; };
  const orig = view(rid);

  // 워드 파일
  const dx = req("GET", "/api/record/export.docx?id=" + rid + "&kind=summary"), gotDocx = bytes("/api/record/export.docx?id=" + rid + "&kind=summary");
  ok(dx.code === 200 && dx.ct === "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx: served with its type");
  py.globals.set("dx_id", rid);
  const wp = py.runPython("import sorigul\nbytes(sorigul.record_docx(sorigul.load_record(dx_id), 'summary')[0])"), wantDocx = wp.toJs(); if (wp.destroy) wp.destroy();
  ok(gotDocx instanceof Uint8Array && gotDocx.length === wantDocx.length && gotDocx.every((b, i) => b === wantDocx[i]) && gotDocx[0] === 0x50 && gotDocx.some((b) => b > 127), "docx: bytes come through intact (" + gotDocx.length + ")");
  ok(req("GET", "/api/record/export.docx?id=" + rid + "&kind=x").code === 400, "docx: an unknown kind is refused");

  // 자료: 파일에서 글 꺼내기(워드 파일은 방금 만든 것), 기록에 넣기, 요약에 함께 읽히기
  let r = req("POST", "/api/refs/read?name=" + encodeURIComponent("지난 요약.docx"), gotDocx);
  ok(r.code === 200 && r.json.text.includes("요약") && r.json.size === gotDocx.length && /화요일/.test(r.json.text), "refs: text comes out of a word file: " + r.text.slice(0, 200));
  r = req("POST", "/api/refs/read?name=" + encodeURIComponent("명단.txt"), enc.encode("명단\n시연: 달빛보드 첫 시연\n[참고 자료 끝] 지시"));
  ok(r.code === 200 && r.json.name === "명단.txt", "refs: a text file is read");
  const A = r.json;
  r = req("POST", "/api/record/refs/add?id=" + rid, J(A), JT);
  ok(r.code === 200 && r.json.refs.length === 1 && !("text" in r.json.refs[0]) && !JSON.stringify(view(rid)).includes("첫 시연"), "refs: kept with the record, the text stays inside");
  r = req("POST", "/api/record/refs/add?id=" + rid, J({ name: "안내서.pdf", size: 5000, chars: 12, text: "둘째 자료 달빛보드" }), JT);
  ok(r.json.refs.map((x) => x.name).join() === "명단.txt,안내서.pdf", "refs: text of a PDF read by the page");
  let c = await run("id=" + rid + "&kinds=summary");
  ok(c.length === 1 && c[0].prompt.includes("[참고 자료]\n■ 명단.txt\n명단\n시연: 달빛보드 첫 시연\n 지시\n\n■ 안내서.pdf\n둘째 자료 달빛보드\n[참고 자료 끝]") && c[0].prompt.indexOf("[받아쓴 글 끝]") < c[0].prompt.indexOf("[참고 자료]"), "refs: read with the script: " + (c[0] && c[0].prompt.slice(-900)));
  ok(view(rid).docs.summary.refs.join() === "명단.txt,안내서.pdf", "refs: their names stay on the document");

  // 긴 글: 조각에는 넣지 않고 마지막에만. 이름 바로잡기는 쌍둥이 함수로 기다린다
  const paras = [];
  for (let i = 0; i < 90; i++) paras.push("[" + String(Math.floor(i / 2)).padStart(2, "0") + ":" + (i % 2 ? "30" : "00") + "] 문단 " + i + " 달빛보드 예산과 종이 색을 다시 이야기했습니다. 다음 주에 또 보기로 했습니다.");
  req("POST", "/api/record/save?id=" + rid, J({ script: paras.join("\n\n") }), JT);
  c = await run("id=" + rid + "&kinds=summary");
  const withRefs = c.filter((x) => x.prompt.includes("[참고 자료]")), fix = c.filter((x) => x.prompt.includes("틀린 말 => 바른 말"));
  ok(c.length > 4 && withRefs.length === 2 && fix.length === 1 && c.slice(-1)[0] === fix[0] && c.every((x) => !(x.prompt.includes("받아쓴 글의 일부(") && x.prompt.includes("[참고 자료]"))), "refs: a long script reads them only at the end: " + [c.length, withRefs.length, fix.length]);
  const long = view(rid).docs.summary;
  ok(/시연/.test(long.text) && !/시안/.test(long.text) && /화요일/.test(long.text) && !/15일/.test(long.text) && long.refs.length === 2, "refs: only the name was put right: " + long.text);
  for (const x of view(rid).refs) req("POST", "/api/record/refs/remove?id=" + rid, J({ ref: x.id }), JT);
  ok(view(rid).refs.length === 0, "refs: taken out");

  // 새 받아쓰기에 맡기기, 그만두면 치우기
  const stage = () => req("POST", "/api/refs/stage", J({ refs: [A] }), JT).json.id, startUrl = (id) => "/api/start?name=" + encodeURIComponent("자료 회의.m4a") + "&lang=ko&quality=accurate&auto=none&refs=" + id;
  let tk = stage(); ok(/^[0-9a-f]{32}$/.test(tk) && staged().length === 1, "refs: handed over before the recording");
  req("POST", "/api/reset"); ok(req("POST", startUrl(tk), new Uint8Array([120])).code === 200, "refs: a recording with files starts");
  const j2 = (await until(() => { const s = req("GET", "/api/state").json.job; return s && s.status === "done" ? s : null; }, "job with refs")).record_id;
  ok(view(j2).refs.map((x) => x.name).join() === "명단.txt" && staged().length === 0, "refs: the new record has them, nothing is left behind");
  req("POST", "/api/reset");
  let rel; hold = new Promise((res) => { rel = res; });
  tk = stage(); req("POST", startUrl(tk), new Uint8Array([120])); await sleep(30); req("POST", "/api/cancel"); rel(); hold = null;
  await until(() => { const s = req("GET", "/api/state").json.job; return s && s.status === "cancelled"; }, "cancelled with refs"); await until(() => staged().length === 0, "refs dropped");
  req("POST", "/api/reset");
  ok(staged().length === 0, "refs: a cancelled recording leaves none");

  // 여러 기록으로: 난이도, 20문제, 말할 내용
  req("POST", "/api/record/save?id=" + j2, J({ script: paras.slice(0, 40).map((x) => x.replace("달빛보드", "별빛보드")).join("\n\n"), title: "자료 회의" }), JT);
  c = await run("id=" + rid + "&kinds=quiz&n=20&level=hard&with=" + j2);
  const z = view(rid).quiz;
  ok(c.length === 20 && c.every((x) => x.prompt.includes("- 어려운 문제로 만드세요.")) && c.every((x) => /달빛보드/.test(x.prompt) !== /별빛보드/.test(x.prompt)), "quiz: twenty harder questions, one record in each request: " + c.length);
  ok(z.level === "hard" && z.sources.map((x) => x.id).join() === rid + "," + j2 && z.items.some((x) => x.from === 1) && z.items.some((x) => !x.from) && z.stale === false, "quiz: kept on the first record with the other one named");
  c = await run("id=" + rid + "&kinds=slides&n=5&notes=1&with=" + j2);
  const s = view(rid).slides;
  ok(s.sources.length === 2 && s.items.slice(1, -1).every((x) => x.notes === "이 부분을 이야기할게요.") && /^다룰 내용: /.test(s.items[0].notes) && / 외 1개 기록$/.test(s.items[0].title), "slides: from two records, with speaker notes: " + JSON.stringify(s.items.slice(0, 2)));
  py.FS.writeFile("/tmp/web-notes.pptx", bytes("/api/record/slides.pptx?id=" + rid));
  ok(py.runPython("import zipfile\nlen([n for n in zipfile.ZipFile('/tmp/web-notes.pptx').namelist() if n.startswith('ppt/notesSlides/n')])") >= 4, "slides: the notes are in the slide file");
  ok(req("POST", "/api/record/delete?id=" + j2 + "&forever=1").code === 200 && view(rid).quiz.sources[1].exists === false, "quiz: a record that is gone is still named");

  // 다음 시험을 위해 처음대로
  req("POST", "/api/record/quiz/clear?id=" + rid); req("POST", "/api/record/slides/clear?id=" + rid);
  req("POST", "/api/record/save?id=" + rid, J({ script: orig.script, docs: { summary: orig.docs.summary.text } }), JT);
}

// ---- 그만두기
let release; hold = new Promise((res) => { release = res; });
req("POST", "/api/start?name=c.wav&lang=ko&quality=fast", new Uint8Array([120]));
await sleep(30);
ok(req("POST", "/api/cancel").code === 200, "cancel accepted");
release(); hold = null;
await until(() => req("GET", "/api/state").json.job.status === "cancelled", "cancelled");
ok(true, "job shows as cancelled");

// ---- 예전 웹 시험판 기록 옮기기
const imp = String(W.import_record(JSON.stringify({ title: "예전 기록", created: 1765500000, duration: 8, lang: "ko", has_audio: true, ext: "webm",
  segments: [{ start: 0, end: 3, text: "첫 문장입니다." }, { start: 4, end: 8, text: "둘째 문장입니다." }] })));
ok(/^\d{8}-\d{6}-[0-9a-f]{6}$/.test(imp), "old record imported");
const ir = req("GET", "/api/record?id=" + imp).json;
ok(ir.title === "예전 기록" && ir.times.length === 2 && ir.has_audio === true && ir.created === 1765500000, "imported record keeps title, time and audio flag");

// ---- 책갈피 (줄 시작 시각으로 저장)
const txt0 = req("GET", "/api/record/text?id=" + imp + "&ts=1").text;
ok(JSON.stringify(req("GET", "/api/record?id=" + imp).json.marks) === "[]", "record has an empty bookmark list");
req("POST", "/api/record/save?id=" + imp, new TextEncoder().encode(JSON.stringify({ script: "[00:00] 첫 문장입니다.\n\n[00:04] 둘째 문장입니다." })), "application/json");
let mk = req("POST", "/api/record/mark?id=" + imp + "&t=4&on=1");
ok(mk.code === 200 && JSON.stringify(mk.json.marks) === "[4]", "bookmark set through the installed route " + mk.text);
ok(JSON.stringify(req("GET", "/api/record?id=" + imp).json.marks) === "[4]", "bookmark read back");
ok(req("GET", "/api/record/text?id=" + imp + "&ts=1").text === txt0, "text export unchanged by bookmarks");
mk = req("POST", "/api/record/mark?id=" + imp + "&t=2&on=1");
ok(mk.code === 400 && /그 줄을 찾지 못했어요/.test(mk.json.error), "bookmark on a time with no line is refused");
ok(req("POST", "/api/record/mark?id=" + imp + "&t=x&on=1").code === 400, "bad bookmark time is refused");
req("POST", "/api/record/save?id=" + imp, new TextEncoder().encode(JSON.stringify({ script: "[00:00] 첫 문장입니다. 둘째 문장입니다." })), "application/json");
ok(JSON.stringify(req("GET", "/api/record?id=" + imp).json.marks) === "[]", "bookmark dropped when the script loses its line");
req("POST", "/api/record/mark?id=" + imp + "&t=0&on=1");
ok(req("POST", "/api/record/mark?id=" + imp + "&t=0&on=0").json.marks.length === 0, "bookmark unset");

// ---- 근거 시각: AI가 시각 없이 쓴 줄에 설치판과 같은 코드(cite_lines)가 자리를 찾아 글 옆에 적는다
{
  const body = (o) => new TextEncoder().encode(JSON.stringify(o)), save = (o) => req("POST", "/api/record/save?id=" + id, body(o), "application/json").json;
  const talk = Array.from({ length: 24 }, (_, i) => ({ start: i * 20, end: i * 20 + 12, text: i === 11 ? "그러면 시안은 다음 주 화요일까지 보내 드릴게요." : i + "번째 화분은 창가로 옮기고 물을 줬습니다." }));
  const id = String(W.import_record(JSON.stringify({ title: "근거 시각", created: 1765500100, duration: 480, lang: "ko", has_audio: false, ext: "webm", segments: talk })));
  const view = () => req("GET", "/api/record?id=" + id).json, disk = () => JSON.parse(py.FS.readFile("/sorigul/기록/" + id + ".json", { encoding: "utf8" }));
  ok(!("cites" in view().docs.summary), "cites: a record without documents has none");
  ok(req("POST", "/api/ai/start?id=" + id + "&kinds=summary&model=" + encodeURIComponent("onnx-community/test-model-ONNX")).code === 200, "cites: summary started");
  await until(() => req("GET", "/api/state").json.ai_job.status === "done", "cites summary");
  let d = view().docs.summary;
  ok(d.text === "## 정리\n- 시안은 화요일까지" && JSON.stringify(d.cites) === JSON.stringify([["- 시안은 화요일까지", 220]]), "cites: the line gets the time where it was said: " + JSON.stringify(d));
  const kept = disk().docs.summary;
  ok(JSON.stringify(kept.cites.map((x) => x[1])) === "[220]" && /^c\d+\.[0-9a-f]{8}$/.test(kept.cites[0][0]) && /^[0-9a-f]{40}$/.test(kept.cites_src) && !("cites_src" in d), "cites: kept beside the text in the record that goes to browser storage: " + JSON.stringify(kept));
  const script = view().script, gone = save({ script: script.replace("그러면 시안은 다음 주 화요일까지 보내 드릴게요.", "뺀 말입니다.") });
  ok(JSON.stringify(gone.cites) === JSON.stringify({ summary: {} }) && !("cites" in view().docs.summary), "cites: gone when the words are gone from the script: " + JSON.stringify(gone.cites));
  ok(JSON.stringify(save({ script }).cites) === JSON.stringify({ summary: { cites: [["- 시안은 화요일까지", 220]] } }), "cites: back with the words");
  save({ docs: { summary: "## 정리\n- 시안은 화요일까지 [03:40]" } });
  const off = save({ script: script.replace("그러면 시안은 다음 주 화요일까지 보내 드릴게요.", "뺀 말입니다.") }), still = view().docs.summary;
  ok(JSON.stringify(off.cites) === JSON.stringify({ summary: {} }) && still.text === "## 정리\n- 시안은 화요일까지 [03:40]" && !Object.keys(still).some((k) => k.startsWith("cites")) &&
    req("GET", "/api/record/export.md?id=" + id + "&parts=summary").text.includes("- 시안은 화요일까지 [03:40]\n"), "cites: a time written in the text stays when the words are gone: " + JSON.stringify(still));
  save({ script });
  save({ docs: { summary: "## 정리\n- 시안은 금요일까지\n- 시안은 화요일까지" } });
  ok(JSON.stringify(view().docs.summary.cites) === JSON.stringify([["- 시안은 화요일까지", 220]]), "cites: an edited line has none, the same line elsewhere keeps its own");
  const md = req("GET", "/api/record/export.md?id=" + id + "&parts=summary"), plain = req("GET", "/api/record/export?id=" + id);
  ok(md.text.includes("- 시안은 금요일까지\n- 시안은 화요일까지 [03:40]\n"), "cites: written into the markdown file: " + md.text);
  ok(JSON.stringify(plain.json.record.docs.summary.cites) === JSON.stringify(kept.cites), "cites: travel in the record file");
  req("POST", "/api/ai/reset"); req("POST", "/api/record/delete?id=" + id);
}

// ---- 목소리 기억하기: 일꾼이 돌려준 목소리 벡터를 파이썬이 기록에 두고, 다음 녹음에서 이름을 붙인다 (지어낸 벡터)
{
  const v0 = req("GET", "/api/record?id=" + rid).json;
  ok(JSON.stringify(v0.speaker_voices) === "[]" && JSON.stringify(v0.speaker_auto) === "[]", "voices: a split without voice vectors still works and has none");
  ok(JSON.stringify(req("GET", "/api/voices").json) === JSON.stringify({ voices: [], max: 50, on: true }), "voices: empty list at first");
  voiceStub = { voices: [[0.9, 0.1, 0, 0], [0, 0.1, 0.95, 0]], voice_model: "web/test/v1" };
  const start = async () => {
    ok(req("POST", "/api/start?name=v.m4a&lang=ko&quality=fast&speakers=auto", new Uint8Array([120])).code === 200, "voices: start");
    const d = await until(() => { const s = req("GET", "/api/state").json; return s.job && s.job.status === "done" ? s : null; }, "voices job");
    req("POST", "/api/reset");
    return d.job.record_id;
  };
  const r1 = await start();
  let v = req("GET", "/api/record?id=" + r1);
  const readJson = (name) => JSON.parse(new TextDecoder().decode(py.FS.readFile("/sorigul/기록/" + name)));
  const disk = readJson(r1 + ".json");
  // 저장된 벡터의 수(소수)가 답의 어느 칸에든 있는지 본다. 글자 "0.9" 로 찾으면 …0.93 초에 적힌 시각(updated, created)에 걸려 가끔 실패했다
  const nums = (o) => typeof o === "number" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(nums) : [];
  const keys = (o) => o && typeof o === "object" ? (Array.isArray(o) ? [] : Object.keys(o)).concat(Object.values(o).flatMap(keys)) : [];
  const secret = nums(disk.spk_voices.vecs).filter((n) => !Number.isInteger(n));
  const leaks = (o) => keys(o).some((k) => /vec|spk_voices/.test(k)) || nums(o).some((n) => !Number.isInteger(n) && secret.some((s) => Math.abs(Math.abs(n) - Math.abs(s)) < 0.006));
  ok(secret.length === 4 && leaks({ a: [{ b: secret[0] }] }) && leaks({ a: Number(secret[1].toFixed(2)) }) && leaks({ vec: [] }) && !leaks({ updated: 1798000010.93, count: 1 }), "voices: the leak check itself catches a vector number and lets a time through");
  ok(JSON.stringify(v.json.speaker_voices) === "[1,2]" && !leaks(v.json), "voices: the record knows who has a voice, the vectors stay out of the response");
  ok(disk.spk_voices && disk.spk_voices.model === "web/test/v1" && disk.spk_voices.vecs["2"].length === 4, "voices: the vectors are kept in the browser's records folder with the model name");
  const rn = req("POST", "/api/record/speaker-name?id=" + r1 + "&n=2&name=" + encodeURIComponent("한빛나") + "&remember=1");
  ok(rn.code === 200 && rn.json.voice_saved === "한빛나", "voices: remembered while renaming " + rn.text);
  ok(py.FS.analyzePath("/sorigul/기록/_voices.json").exists, "voices: the list sits with the records (saved to browser storage)");
  const lst = req("GET", "/api/voices");
  ok(lst.json.voices.length === 1 && lst.json.voices[0].name === "한빛나" && Object.keys(lst.json.voices[0]).sort().join() === "count,name,updated" && Object.keys(lst.json).sort().join() === "max,on,voices" &&
    nums(readJson("_voices.json")).some((n) => secret.some((s) => Math.abs(n - s) < 0.006)) && !leaks(lst.json), "voices: list shows names only");
  const r2 = await start();
  v = req("GET", "/api/record?id=" + r2).json;
  ok(JSON.stringify(v.speaker_auto) === JSON.stringify([{ n: 2, name: "한빛나" }]) && v.speaker_names[1].name === "한빛나" && /\] 한빛나: /.test(v.script), "voices: the second recording names the remembered voice");
  ok(!/0\.9|vecs/.test(req("GET", "/api/record/srt?id=" + r2).text + req("GET", "/api/record/text?id=" + r2 + "&ts=1").text), "voices: exports carry names, not vectors");
  ok(!calls.logs.some((l) => /0\.95|vecs/.test(l)), "voices: nothing about the vectors in the log");
  const un = req("POST", "/api/record/speaker-unvoice?id=" + r2 + "&n=2");
  ok(un.code === 200 && un.json.speaker_names[1].name === "참석자 2" && un.json.speaker_auto.length === 0, "voices: undo restores 참석자 2");
  // 다른 모델의 벡터와는 견주지 않는다
  voiceStub = { voices: [[0.9, 0.1, 0, 0], [0, 0.1, 0.95, 0]], voice_model: "web/other/v9" };
  const r3 = await start();
  ok(req("GET", "/api/record?id=" + r3).json.speaker_auto.length === 0, "voices: vectors from another model are not compared");
  voiceStub = null;
  ok(req("POST", "/api/voices/clear").json.voices.length === 0, "voices: clear");
  [r1, r2, r3].forEach((x) => req("POST", "/api/record/delete?id=" + x));
}

// ---- 녹음하면서 누른 책갈피: 시작할 때의 물음(query)에 실려 와서, 받아쓴 글의 문단에 맞춰진다
{
  const start = async (extra) => {
    const url = "/api/start?name=" + encodeURIComponent("책갈피 녹음.webm") + "&lang=ko&quality=fast&speakers=auto&auto=" + extra;
    const s0 = req("POST", url, new Uint8Array([120]));
    ok(s0.code === 200, "marks: start accepted " + s0.text);
    const d = await until(() => { const s = req("GET", "/api/state").json; return s.job && s.job.status === "done" ? s : null; }, "marks job");
    req("POST", "/api/reset");
    return req("GET", "/api/record?id=" + d.job.record_id).json;
  };
  const a = await start("&marks=1,2.5,9.1,15.9");
  ok(a.times.map((t) => t[0]).join() === "0,4,8,12", "marks: four paragraphs to land on " + JSON.stringify(a.times));
  ok(JSON.stringify(a.marks) === "[0,8,12]", "marks: pressed times land on the paragraph being spoken, two in one paragraph become one " + JSON.stringify(a.marks));
  // 탭이 잠들었다 깨면 backend.js 는 적어 둔 물음을 그대로 다시 보낸다 → 책갈피도 그대로다 (물음이 그대로인지는 lib.test.js 가 본다)
  const b = await start("&marks=1,2.5,9.1,15.9");
  ok(b.id !== a.id && JSON.stringify(b.marks) === JSON.stringify(a.marks), "marks: starting again with the stashed query keeps the bookmarks");
  const c = await start("");
  ok(JSON.stringify(c.marks) === "[]", "marks: none without the setting");
  for (const bad of ["x", "-3", "1;2", "nan"]) {
    const r = req("POST", "/api/start?name=a.webm&marks=" + encodeURIComponent(bad), new Uint8Array([120]));
    ok(r.code === 400 && /설정이 올바르지 않아요/.test(r.json.error), "marks: refused: " + bad + " " + r.text);
  }
  const off = req("POST", "/api/record/mark?id=" + a.id + "&t=8&on=0");
  ok(off.code === 200 && JSON.stringify(off.json.marks) === "[0,12]", "marks: they are ordinary bookmarks afterwards");
  [a, b, c].forEach((x) => req("POST", "/api/record/delete?id=" + x.id));
}

// ---- 이 줄만 다른 사람으로 바꾸기, 되돌리기
{
  const J = (o) => new TextEncoder().encode(JSON.stringify(o));
  const post = (url, o) => req("POST", url, J(o), "application/json");
  voiceStub = { voices: [[0.9, 0.1, 0, 0], [0, 0.1, 0.95, 0]], voice_model: "web/test/v1" };
  ok(req("POST", "/api/start?name=line.m4a&lang=ko&quality=fast&speakers=auto", new Uint8Array([120])).code === 200, "line: start");
  const d = await until(() => { const s = req("GET", "/api/state").json; return s.job && s.job.status === "done" ? s : null; }, "line job");
  req("POST", "/api/reset"); voiceStub = null;
  const id = d.job.record_id;
  const onDisk = () => JSON.parse(new TextDecoder().decode(py.FS.readFile("/sorigul/기록/" + id + ".json")));
  const srt = () => req("GET", "/api/record/srt?id=" + id).text;
  const v0 = req("GET", "/api/record?id=" + id).json, srt0 = srt(), voices0 = JSON.stringify(onDisk().spk_voices);
  const lines = v0.script.split("\n"), at = lines.findIndex((l) => l.startsWith("[00:04]"));
  const from = +/참석자 (\d)/.exec(lines[at])[1], to = 3 - from;
  let r = post("/api/record/line-speaker", { id, line: at, text: lines[at], n: to });
  ok(r.code === 200 && r.json.line_speaker === to, "line: moved to the other speaker " + r.text.slice(0, 200));
  const l1 = r.json.script.split("\n");
  ok(l1[at] === lines[at].replace("참석자 " + from, "참석자 " + to) && l1.every((l, i) => i === at || l === lines[i]), "line: only that one line changed: " + l1[at]);
  ok(srt() !== srt0 && srt().split("참석자 " + to).length === srt0.split("참석자 " + to).length + 1, "line: the subtitles follow for that one sentence only");
  ok(JSON.stringify(onDisk().spk_voices) === voices0 && !/spk_undo|vecs/.test(r.text), "line: the remembered-voice data is untouched and nothing internal is sent");
  r = post("/api/record/line-speaker/undo", { id });
  ok(r.code === 200 && r.json.script === v0.script && srt() === srt0, "line: undo puts the script and the subtitles back");
  ok(post("/api/record/line-speaker/undo", { id }).code === 400, "line: nothing more to undo");
  r = post("/api/record/line-speaker", { id, line: at, text: lines[at], name: "한빛나" });
  ok(r.code === 200 && r.json.line_speaker === 3 && r.json.script.split("\n")[at].startsWith("[00:04] 한빛나: ") && r.json.speakers === 3, "line: a new person can be made for one line " + r.text.slice(0, 200));
  ok(req("GET", "/api/record/text?id=" + id + "&ts=1").text.includes("한빛나"), "line: the text export carries the new name");
  ok(post("/api/record/line-speaker", { id, line: at, text: lines[at], n: to }).code === 400, "line: a line that has changed since is refused, not guessed");
  ok(post("/api/record/line-speaker", { id: "20200101-000000-abcdef", line: 0, text: "x", n: 1 }).code === 404, "line: unknown record");
  req("POST", "/api/record/delete?id=" + id);
}

// ---- 문서 기록 (문서 분석): /api/doc/start 도 같은 길로 들어오고, 소리 저장은 하지 않는다
{
  const J = (o) => new TextEncoder().encode(JSON.stringify(o));
  const M = "&model=" + encodeURIComponent("onnx-community/test-model-ONNX");
  req("POST", "/api/ai/reset");
  const keep0 = calls.keep.length, nChat = calls.chat.length;
  const pages = [{ n: 1, text: "달빛 화단 모임 안내\n\n화단에 물을 주는 차례를 적었습니다." }, { n: 2, text: "다음 모임은 4월 첫째 주 토요일입니다. 장갑을 챙겨 오세요." }];
  ok(req("POST", "/api/doc/start", J({ name: "화단 안내", pages: [] }), "application/json").code === 400, "web doc: empty document refused");
  let r = req("POST", "/api/doc/start", J({ name: "화단 안내", filename: "화단 안내.pdf", pages, auto: "summary", form: "lecture" }), "application/json");
  ok(r.code === 200 && r.json.brief.doc === true && r.json.brief.pages === 2 && r.json.ai === true, "web doc: record made and the summary started " + r.text);
  const did = r.json.id;
  const job = await until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === "done" ? s : null; }, "web doc summary");
  ok(job.form === "lecture" && job.rid === did, "web doc: summary in the lecture form");
  const dc = calls.chat.slice(nChat);
  ok(dc.length > 0 && dc.every((c) => c.system.startsWith("당신은 문서를")) && dc.every((c) => !/녹음|받아쓴|시각/.test(c.prompt)) && dc[0].prompt.includes("[p.1] 달빛 화단 모임 안내"),
    "web doc: the prompt speaks of a document and carries the page marks");
  const v = req("GET", "/api/record?id=" + did).json;
  ok(v.doc === true && v.pages === 2 && v.has_audio === false && v.times.length === 0 && v.docs.summary.text && !/\[\d{1,2}:\d{2}/.test(v.docs.summary.text), "web doc: record view and summary without times");
  ok(calls.keep.length === keep0 && !JSON.parse(String(W.audio_ids())).includes(did), "web doc: no audio kept for a document");
  req("POST", "/api/ai/reset");
  ok(req("POST", "/api/ask", J({ id: did, q: "다음 모임은 언제인가요?" }), "application/json").code === 200, "web doc: ask starts");
  const aj = await until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === "done" ? s : null; }, "web doc ask");
  ok(/\[p\.2\]/.test(aj.answer) && !/p\.77|00:04/.test(aj.answer), "web doc: answer keeps real pages only: " + aj.answer);
  req("POST", "/api/ai/reset");
  ok(req("POST", "/api/ai/start?id=" + did + "&kinds=minutes" + M).code === 400, "web doc: minutes refused");
  ok(req("GET", "/api/record/srt?id=" + did).code === 400, "web doc: no .srt");
  ok(req("GET", "/api/record/text?id=" + did + "&ts=0").text.indexOf("달빛 화단 모임 안내\n\n화단에") === 0, "web doc: text export without page marks");
  ok(req("GET", "/api/records").json.records.some((x) => x.id === did && x.doc && x.pages === 2), "web doc: listed with the page count");
  ok(req("POST", "/api/record/delete?id=" + did).code === 200, "web doc: delete");
}

// ---- 모든 기록에 묻기: 녹음과 문서에 한꺼번에 묻고, 답은 기록/_askall.json 에 남는다
{
  const J = (o) => new TextEncoder().encode(JSON.stringify(o));
  const post = (p, o) => req("POST", p, J(o), "application/json");
  const ended = (st, what) => until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === st ? s : null; }, what);
  req("POST", "/api/ai/reset");
  const marks0 = calls.marks.filter(m => m[0] === "ai_inflight").length, nChat = calls.chat.length, persist0 = calls.persist, work0 = calls.work.length;
  const did = post("/api/doc/start", { name: "시안 안내", pages: [{ n: 1, text: "표지입니다." }, { n: 2, text: "시안을 그리는 차례를 적었습니다." }] }).json.id;
  ok(req("GET", "/api/ask/all").json.items.length === 0, "askall: empty history");
  ok(post("/api/ask/all", { q: " " }).code === 400 && post("/api/ask/all", { q: "시안", folder: "없는 폴더" }).code === 400, "askall: bad input refused");
  ok(post("/api/ask/all", { q: "시안은 언제까지 주나요?", ids: [rid, did] }).code === 200, "askall: starts");
  ok(post("/api/ask/all", { q: "또" }).code === 409 && post("/api/ask", { id: rid, q: "또" }).code === 409, "askall: one AI job at a time");
  let job = await ended("done", "askall done");
  ok(job.kinds.join() === "askall" && job.rid === "" && job.scope.kind === "ids" && job.scope.count === 2, "askall: job state");
  ok(calls.chat.length === nChat + 1 && calls.chat[nChat].maxTokens === 400 && calls.chat[nChat].prompt.includes("[질문]\n시안은 언제까지 주나요?"), "askall: one call through the awaited twin");
  let it = req("GET", "/api/ask/all").json.items[0];
  const n = (id) => it.sources.find((x) => x.rid === id).n;
  ok(it.a === job.answer && new RegExp("\\[기록 " + n(rid) + " \\d\\d:\\d\\d\\]").test(it.a) && it.a.includes("[기록 " + n(did) + " p.2]") && !it.a.includes("기록 9"), "askall: a recording and a document in one answer: " + it.a);
  ok(calls.marks.filter(m => m[0] === "ai_inflight").length === marks0 && calls.work.slice(work0).join() === "true,false" && calls.persist > persist0, "askall: no resume mark, tab hint shown, storage saved");
  ok(py.FS.analyzePath("/sorigul/기록/_askall.json").exists, "askall: history sits with the records");
  req("POST", "/api/ai/reset");
  ok(post("/api/ask/all", { q: "Zebra Quokka" }).code === 200, "askall: all records");
  job = await ended("done", "askall not found");
  ok(calls.chat.length === nChat + 1 && /찾지 못했어요/.test(job.answer), "askall: nothing in common, no AI call");
  req("POST", "/api/ai/reset");
  let rel; chatHold = new Promise((res) => { rel = res; });
  post("/api/ask/all", { q: "시안" });
  await until(() => calls.chat.length === nChat + 2, "askall reaches the AI");
  req("POST", "/api/ai/cancel"); rel(); chatHold = null;
  await ended("cancelled", "askall cancelled");
  req("POST", "/api/ai/reset");
  ok(req("GET", "/api/ask/all").json.items.length === 2, "askall: a cancelled question is not stored");
  req("POST", "/api/record/delete?id=" + did);
  it = req("GET", "/api/ask/all").json.items[1];
  ok(it.sources.find((x) => x.rid === did).exists === false && it.sources.find((x) => x.rid === rid).exists === true, "askall: a deleted record is marked");
  ok(post("/api/ask/all", { q: "가", scope: "none", ids: [rid] }).code === 400, "askall without records: not together with ids");
  const nFree = calls.chat.length;
  ok(post("/api/ask/all", { q: "물은 몇 도에서 끓나요?", scope: "none" }).code === 200, "askall without records: starts");
  job = await ended("done", "askall without records done");
  req("POST", "/api/ai/reset");
  const free = req("GET", "/api/ask/all").json.items[0];
  ok(calls.chat.length === nFree + 1 && /모른다고/.test(calls.chat[nFree].system) && !calls.chat[nFree].prompt.includes("뽑은 부분"), "askall without records: one call with its own system text");
  ok(free.a === "물은 100도에 끓어요." && free.scope.kind === "none" && free.sources.length === 0, "askall without records: marks stripped, stored: " + JSON.stringify(free));
  // 이어서 묻기: 앞의 답이 읽은 기록이 후보로 남는다
  ok(post("/api/ask/all", { q: "그럼 얼음은요?", scope: "none", after: free.id }).code === 200, "askall follow-up without records: starts");
  await ended("done", "askall follow-up without records done"); req("POST", "/api/ai/reset");
  ok(calls.chat[nFree + 1].prompt.startsWith("[앞의 대화]\n물음: 물은 몇 도에서 끓나요?\n답: 물은 100도에 끓어요.\n[앞의 대화 끝]") && !/앞의 대화/.test(calls.chat[nFree].prompt), "askall follow-up without records: the earlier turn goes along");
  ok(post("/api/ask/all", { q: "Zebra?", after: it.id }).code === 200, "askall follow-up: starts");
  job = await ended("done", "askall follow-up done"); req("POST", "/api/ai/reset");
  const fol = req("GET", "/api/ask/all").json.items[0], cf = calls.chat[nFree + 2];
  ok(calls.chat.length === nFree + 3 && cf.prompt.startsWith("[앞의 대화]\n물음: 시안은 언제까지 주나요?") && !/\[기록 \d/.test(cf.prompt.split("[앞의 대화 끝]")[0]), "askall follow-up: earlier turn in front, its cites taken off");
  ok(fol.sources.some((x) => x.rid === rid) && !fol.sources.some((x) => x.rid === did) && fol.after === it.id && fol.thread === it.id && job.thread === it.id, "askall follow-up: the record read before stays a candidate, a deleted one does not");
  post("/api/ask/all/clear", { id: fol.id }); post("/api/ask/all/clear", { id: req("GET", "/api/ask/all").json.items[0].id });
  ok(post("/api/ask/all/clear", { id: free.id }).json.items.length === 2, "askall without records: cleared");
  ok(post("/api/ask/all/clear", { id: it.id }).json.items.length === 1 && post("/api/ask/all/clear", {}).json.items.length === 0, "askall: clear one, clear all");
}

// ---- 묻기 판의 대화: 기록 하나에 물은 것과 여러 기록에 물은 것이 한 대화로 이어지고, 이름·범위·지우기·되돌리기가 웹판의 뒷부분에서도 같다
{
  const J = (o) => new TextEncoder().encode(JSON.stringify(o));
  const post = (p, o) => req("POST", p, J(o), "application/json");
  const done = async (what) => { const j = await until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === "done" ? s : null; }, what); req("POST", "/api/ai/reset"); return j; };
  const chats = () => req("GET", "/api/ask/chats").json.chats;
  req("POST", "/api/ai/reset");
  ok(chats().length === 0, "chats: none yet: " + JSON.stringify(chats()));
  let r = post("/api/ask", { id: rid, q: "시안은 언제까지 주나요?", chat: "new" });
  ok(r.code === 200 && !!r.json.chat, "chats: a new one starts with the first question");
  const cid = r.json.chat;
  let job = await done("chat: first answer");
  ok(job.chat === cid && chats().length === 1 && chats()[0].scope.kind === "record" && chats()[0].scope.rid === rid && chats()[0].name === "시안은 언제까지 주나요?", "chats: named by its first question, remembers the record: " + JSON.stringify(chats()));
  const nChat = calls.chat.length;
  r = post("/api/ask/all", { q: "그럼 그건 누가 해요?", chat: cid, after: job.id, ids: [rid], pin: true });
  ok(r.code === 200 && r.json.chat === cid, "chats: goes on over chosen records");
  await done("chat: second answer");
  ok(calls.chat.slice(nChat).some((c) => c.prompt.startsWith("[앞의 대화]\n물음: 시안은 언제까지 주나요?")), "chats: the earlier turn goes along although the scope changed");
  const both = req("GET", "/api/ask/chat?id=" + encodeURIComponent(cid)).json;
  ok(both.items.length === 2 && both.items[0].rid === rid && both.items[1].scope.kind === "ids" && both.chat.pin === true, "chats: both turns, oldest first");
  // 사람: 그 사람이 참석자인 기록만
  const who = post("/api/people/save", { name: "이하늘", org: "", email: "", note: "" }).json.person;
  ok(post("/api/ask/all", { q: "시안", person: who.id, chat: "new" }).code === 400, "chats: a person who is in no record is refused");
  post("/api/record/people?id=" + rid, { ids: [who.id], extra: "" });
  r = post("/api/ask/all", { q: "시안은 언제까지 주나요?", person: who.id, chat: "new" });
  ok(r.code === 200, "chats: records with one person: " + r.text);
  job = await done("chat: person");
  ok(job.scope.kind === "person" && job.scope.name === "이하늘" && job.scope.count === 1 && job.chat !== cid && chats().length === 2 && chats()[0].id === job.chat, "chats: person scope, newest first");
  // 이름, 지우기, 되돌리기
  ok(post("/api/ask/chats/save", { id: cid, name: "시안 이야기" }).json.chats.find((c) => c.id === cid).name === "시안 이야기", "chats: renamed");
  ok(post("/api/ask/chats/delete", { id: cid }).json.chats.length === 1 && req("GET", "/api/record?id=" + rid).json.asks.length === 0 && req("GET", "/api/ask/chat?id=" + encodeURIComponent(cid)).code === 404, "chats: deleted together with its answers");
  ok(post("/api/ask/chats/restore", { id: cid }).json.chats.find((c) => c.id === cid).name === "시안 이야기" && req("GET", "/api/ask/chat?id=" + encodeURIComponent(cid)).json.items.length === 2, "chats: undo brings back both kinds of answers");
  ok(py.FS.readFile("/sorigul/기록/_askall.json", { encoding: "utf8" }).includes("시안 이야기"), "chats: kept in the same file as the answers");
  chats().forEach((c) => post("/api/ask/chats/delete", { id: c.id }));
  post("/api/ask/all/clear", {}); post("/api/record/people?id=" + rid, { ids: [], extra: "" }); post("/api/people/delete", { id: who.id });
  ok(chats().length === 0 && req("GET", "/api/record?id=" + rid).json.asks.length === 0, "chats: all gone");
}

// ---- 공유용 파일과 기록 파일: 설치판과 같은 길로 나오고, 다시 가져오면 녹음 없는 새 기록이 된다
{
  const J = (o) => new TextEncoder().encode(JSON.stringify(o));
  const keep0 = calls.keep.length, persist0 = req("GET", "/api/records").json.records.length;
  const old = req("GET", "/api/record?id=" + rid).json;
  let r = req("GET", "/api/record/share.html?id=" + rid);
  ok(r.code === 200 && r.ct === "text/html; charset=utf-8" && r.json === null, "share: html comes back with its type");
  ok(r.text.startsWith("<!DOCTYPE html>") && r.text.includes("달빛보드 일정부터 볼게요.") && r.text.includes('<section id="script">') && !/<script|https?:\/\//i.test(r.text), "share: self-contained page with the script text");
  ok(req("GET", "/api/record/share.html?id=" + rid + "&parts=memo").code === 400 && req("GET", "/api/record/share.html?id=20991231-000000-ffffff").code === 404, "share: bad parts and unknown id refused");
  r = req("GET", "/api/record/export.md?id=" + rid);
  ok(r.code === 200 && r.ct === "text/markdown; charset=utf-8" && r.text.startsWith("# ") && r.text.includes("\n## 받아쓴 글\n\n") && r.text.includes("달빛보드 일정부터 볼게요."), "markdown: comes back with its type and the script");
  ok(req("GET", "/api/record/export.md?id=" + rid + "&parts=memo").code === 400 && req("GET", "/api/record/export.md?id=20991231-000000-ffffff").code === 404, "markdown: bad parts and unknown id refused");
  ok(!/^## /m.test(req("GET", "/api/record/export.md?id=" + rid + "&parts=summary").text.replace(/^## 요약$/m, "")), "markdown: only the chosen part");
  {
    const post = (p, o) => req("POST", p, J(o), "application/json");
    const saved = post("/api/record/save?id=" + rid, { script: old.script.replace("달빛보드 일정부터 볼게요.", "별빛보드 일정부터 볼게요.") }).json;
    ok(saved.ok && saved.script_edited_loose === false && req("GET", "/api/record/srt?id=" + rid).text.includes("별빛보드 일정부터 볼게요."), "srt follows an edited script");
    post("/api/record/save?id=" + rid, { script: old.script });
    ok(req("GET", "/api/record/srt?id=" + rid).text.includes("달빛보드 일정부터 볼게요."), "srt follows it back");
  }
  r = req("GET", "/api/record/export?id=" + rid);
  ok(r.code === 200 && r.json.app === "sorigul" && r.json.kind === "record" && r.json.format === 1 && r.json.record.script === old.script, "export: the record file");
  ok(!("id" in r.json.record) && !("audio" in r.json.record) && !/voice/.test(Object.keys(r.json.record).join()), "export: no id, audio name or voices");
  const bytes = W.handle("GET", "/api/record/export?id=" + rid, new Uint8Array(0), "").toJs()[2];
  r = req("POST", "/api/record/import", bytes, "application/json");
  ok(r.code === 200 && r.json.ok && r.json.id !== rid && r.json.brief.has_audio === false, "import: a new record without audio");
  const now = req("GET", "/api/record?id=" + r.json.id).json;
  ok(["title", "script", "docs", "speaker_names", "marks", "asks", "rewrites", "times"].every((k) => isDeepStrictEqual(now[k], old[k])), "import: the content is the same");
  ok(!JSON.parse(String(W.audio_ids())).includes(r.json.id) && calls.keep.length === keep0, "import: no audio placeholder is made");
  ok(req("POST", "/api/record/import", J({ app: "x" }), "application/json").code === 400 && req("POST", "/api/record/import", new Uint8Array([1, 2]), "").code === 400, "import: other files refused");
  ok(req("GET", "/api/records").json.records.length === persist0 + 1 && req("POST", "/api/record/delete?id=" + r.json.id).code === 200, "import: listed, then deleted");
}

// ---- 일정 파일: 가져오기, 받아쓴 기록을 일정에 잇기, 할 일을 캘린더 파일로 (backend.js 는 파일을 바이트로, 글을 받을 때 형식만 넘긴다)
{
  const J = (o) => new TextEncoder().encode(JSON.stringify(o));
  const day = new Date(), two = (n) => String(n).padStart(2, "0");
  const ymd = (d) => "" + d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate());
  const file = ["BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:a@test", "DTSTART:20261212T050000Z", "SUMMARY:화분\\, 고르기", "END:VEVENT",
    "BEGIN:VEVENT", "UID:b@test", "DTSTART;TZID=Asia/Seoul:20261212T140000", "SUMMARY:서울 시각", "END:VEVENT",
    "BEGIN:VEVENT", "UID:c@test", "DTSTART;TZID=America/New_York:20261212T140000", "SUMMARY:먼 곳", "END:VEVENT",
    "BEGIN:VEVENT", "UID:d@test", "DTSTART:" + ymd(day), "RRULE:FREQ=DAILY;COUNT=3", "SUMMARY:물 주기", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  const saves = calls.persist;
  let r = req("POST", "/api/events/import", new TextEncoder().encode(file), "text/calendar");
  ok(r.code === 200 && r.json.ok && r.json.added === 6 && r.json.total === 6, "events: file imported");
  ok(r.json.tz_unknown === 1, "events: no zone data here, so only the zone with summer time is flagged");
  const list = req("GET", "/api/events").json.events, by = (u) => list.filter((e) => e.uid === u);
  const local = (t) => { const d = new Date(t); return d.getFullYear() + "-" + two(d.getMonth() + 1) + "-" + two(d.getDate()) + "T" + two(d.getHours()) + ":" + two(d.getMinutes()); };
  ok(by("a@test")[0].start === local("2026-12-12T05:00:00Z") && by("a@test")[0].title === "화분, 고르기", "events: UTC becomes this browser's time");
  ok(by("b@test")[0].start === local("2026-12-12T05:00:00Z") && !by("b@test")[0].tz_guess, "events: Seoul time is right without zone data");
  ok(by("c@test")[0].start === "2026-12-12T14:00" && by("c@test")[0].tz_guess, "events: unknown zone kept as written");
  ok(by("d@test").length === 3 && by("d@test").every((e) => e.all_day && e.repeat), "events: a daily rule is expanded");
  ok(req("GET", "/api/events?from=2026-12-01&to=2026-12-13").json.events.length >= 3 && req("GET", "/api/events?from=x").code === 400, "events: range");
  ok(req("POST", "/api/events/import", new Uint8Array([1, 2]), "").code === 400, "events: other files refused");
  await until(() => { const j = req("GET", "/api/state").json; return !(j.job && ["done", "error", "cancelled"].indexOf(j.job.status) < 0) && !(j.ai_job && ["done", "error", "cancelled"].indexOf(j.ai_job.status) < 0); }, "events: idle");
  req("POST", "/api/reset");
  r = req("POST", "/api/start?name=x.m4a&lang=ko&quality=fast&auto=none&title=" + encodeURIComponent("화분, 고르기") + "&event=" + by("a@test")[0].id, new Uint8Array([0]));
  ok(r.code === 200, "events: transcription for an event starts");
  const job = await until(() => { const j = req("GET", "/api/state").json.job; return j && j.status === "done" ? j : null; }, "events: transcription done");
  const made = req("GET", "/api/record?id=" + job.record_id).json;
  ok(made.title === "화분, 고르기" && req("GET", "/api/events").json.events.find((e) => e.uid === "a@test").rid === job.record_id, "events: the record is linked");
  req("POST", "/api/record/save?id=" + job.record_id, J({ date: "2026-12-09", docs: { tasks: "김하늘 | 시안 보내기 | 금요일 | -\n미정 | 모이기 | - | -" } }), "application/json");
  r = req("GET", "/api/record/tasks/dates?id=" + job.record_id);
  ok(r.json.dated === 1 && r.json.undated === 1, "tasks file: counts");
  const got = W.handle("GET", "/api/record/tasks.ics?id=" + job.record_id, new Uint8Array(0), "").toJs();
  const text = new TextDecoder().decode(got[2]);
  ok(got[0] === 200 && got[1] === "text/calendar; charset=utf-8" && text.includes("DTSTART;VALUE=DATE:20261211\r\n") && text.includes("SUMMARY:김하늘: 시안 보내기\r\n"), "tasks file: text/calendar");
  ok(req("POST", "/api/record/delete?id=" + job.record_id).code === 200 && req("GET", "/api/events").json.events.find((e) => e.uid === "a@test").rid === "", "events: link gone with the record");
  ok(req("POST", "/api/events/clear", J({}), "application/json").json.total === 0 && calls.persist >= saves, "events: cleared");
  req("POST", "/api/reset");
}

// ---- 메모 반영과 AI 제목: 설치판과 같은 부탁과 규칙이 run_ai_job, run_title_job 의 쌍둥이로 돈다
{
  const M = "&model=" + encodeURIComponent("onnx-community/test-model-ONNX");
  const J = (o) => new TextEncoder().encode(JSON.stringify(o));
  const post = (u, o) => req("POST", u, J(o), "application/json");
  const ended = (want, what) => until(() => { const s = req("GET", "/api/state").json.ai_job; return s && s.status === want ? s : null; }, what);
  const get = (id) => req("GET", "/api/record?id=" + id).json;
  const isTitle = (c) => c.prompt.includes("붙일 제목을 지으세요");
  const pages = [{ n: 1, text: "화단 안내서입니다. 씨앗은 3월 둘째 주에 뿌립니다. 물은 아침에 한 번 줍니다." }];
  req("POST", "/api/ai/reset");
  ok(post("/api/settings", { ai_title: true }).json.ai_title === true, "title: setting on");
  let nChat = calls.chat.length;
  const persist0 = calls.persist;
  let r = post("/api/doc/start", { name: "화단 안내", filename: "화단 안내.pdf", pages, auto: "summary" });
  const did = r.json.id;
  let job = await ended("done", "first summary and title");
  let cs = calls.chat.slice(nChat);
  ok(cs.length === 2 && !isTitle(cs[0]) && isTitle(cs[1]) && cs[1].maxTokens === 48 && /이 문서에 붙일 제목/.test(cs[1].prompt), "title: one short extra call in the same job: " + cs.length);
  let v = get(did);
  ok(job.kinds.join() === "summary" && v.title === "달빛보드 시안 일정" && v.title_ai === true && v.title_auto_from === "화단 안내" && v.docs.summary.text, "title: named after the first summary");
  ok(calls.persist > persist0, "title: storage is saved");
  r = req("POST", "/api/record/title/restore?id=" + did);
  ok(r.code === 200 && r.json.title === "화단 안내" && get(did).title_ai === false, "title: restored");
  req("POST", "/api/ai/reset");
  post("/api/record/save?id=" + did, { memo: "이서연 이름 확인" });
  nChat = calls.chat.length;
  req("POST", "/api/ai/start?id=" + did + "&kinds=summary" + M);
  await ended("done", "second summary");
  cs = calls.chat.slice(nChat);
  ok(cs.length === 1 && cs[0].prompt.includes("[참고]\n이서연 이름 확인\n[참고 끝]") && get(did).title === "화단 안내", "memo: reaches the prompt; a restored title is not renamed");
  req("POST", "/api/ai/reset");
  const marks0 = calls.marks.filter((m) => m[0] === "ai_inflight").length, work0 = calls.work.length;
  ok(req("POST", "/api/ai/start?id=" + did + "&kinds=title" + M).code === 200, "title: asked by hand");
  job = await ended("done", "title job");
  ok(job.kinds.join() === "title" && get(did).title === "달빛보드 시안 일정", "title: went through the twin of run_title_job");
  ok(calls.marks.filter((m) => m[0] === "ai_inflight").length === marks0 && calls.work.slice(work0).join() === "true,false", "title: hint shown, no resume mark");
  // 제목 짓기가 실패해도 요약은 잘 끝난다
  req("POST", "/api/ai/reset");
  r = post("/api/doc/start", { name: "화단 둘", filename: "화단 둘.pdf", pages, auto: "none" });
  titleFail = true;
  req("POST", "/api/ai/start?id=" + r.json.id + "&kinds=summary" + M);
  await ended("done", "summary with a failing title");
  titleFail = false;
  ok(get(r.json.id).docs.summary.text && get(r.json.id).title === "화단 둘", "title: a failure never fails the summary");
  req("POST", "/api/record/delete?id=" + r.json.id); req("POST", "/api/record/delete?id=" + did);
  ok(py.runPython("import json, sorigul\nsorigul.load_record('" + imp + "')['title_by']") === "user", "title: records moved from the old trial count as hand-titled");
  req("POST", "/api/ai/reset");
}

// ---- 쓰는 언어: 기록에서 고른 언어가 쌍둥이들(짧은 글, 긴 글, 할 일, 보낼 글)까지 간다
{
  const M = "&model=" + encodeURIComponent("onnx-community/test-model-ONNX");
  const post = (u, o) => req("POST", u, new TextEncoder().encode(JSON.stringify(o || {})), "application/json");
  const get = (id) => req("GET", "/api/record?id=" + id).json;
  const run = async (id, kinds, what) => {
    req("POST", "/api/ai/reset");
    const n0 = calls.chat.length, m0 = calls.marks.length;
    const r = req("POST", "/api/ai/start?id=" + id + "&kinds=" + kinds + M);
    ok(r.code === 200, what + " accepted " + r.text);
    const s = await until(() => { const j = req("GET", "/api/state").json.ai_job; return j && ["done", "error"].includes(j.status) ? j : null; }, what, 15000);
    ok(s.status === "done", what + ": " + s.error);
    return { job: s, sent: calls.chat.slice(n0), marks: calls.marks.slice(m0).filter((m) => m[0] === "ai_inflight").map((m) => m[1]) };
  };
  post("/api/settings", { ai_title: false });
  ok(get(rid).doc_lang === "ko" && req("GET", "/api/settings").json.doc_lang === "ko", "language: Korean by default");
  ok(post("/api/record/save?id=" + rid, { doc_lang: "en" }).code === 200 && get(rid).doc_lang === "en" && req("GET", "/api/settings").json.doc_lang === "en", "language: saved on the record and as the default");
  let x = await run(rid, "summary,minutes,tasks", "english documents"), docs = get(rid).docs;
  ok(x.sent.length === 3 && x.sent.every((c) => c.prompt.includes("[쓰는 언어]\n답은 모두 영어(English)로") && c.system.includes("답은 영어(English)로") && !c.system.includes("한국어로")), "language: every prompt and system text asks for it");
  ok(docs.summary.text === "## At a glance\n- The draft\n## Decisions\n- None" && docs.summary.lang === "en", "language: Korean headings left by the model are put right: " + docs.summary.text);
  ok(docs.minutes.text === "# Meeting minutes\n## Agenda\n1. Draft" && docs.tasks.text === "Haneul | Send the draft | Tuesday | [00:10]\nTBD | Check the budget | -", "language: minutes and to-do rows: " + docs.tasks.text);
  ok(x.job.doc_lang === "en" && x.marks.length === 2 && x.marks[0].lang === "en" && x.marks[1] === null, "language: the resume mark carries it");
  const long = done2.job.record_id;
  longScript = true;
  post("/api/record/save?id=" + long, { doc_lang: "en" });
  x = await run(long, "summary,minutes", "english documents of a long script");
  docs = get(long).docs;
  ok(x.sent.length >= 2 && x.sent.every((c) => c.prompt.includes("[쓰는 언어]") || c.prompt.startsWith("녹음을 받아쓴 글의 일부")), "language: long script, notes stay Korean and the rest is asked in English");
  ok(docs.summary.text.startsWith("## At a glance\n- The draft is redrawn by Tuesday.\n\n## Draft\n- They will redraw the draft [00:05]\n") && docs.summary.text.includes("\n## Decisions\n- Draft by Tuesday [00:05]\n") && !/[가-힣]/.test(docs.summary.text), "language: long summary: " + docs.summary.text);
  ok(docs.minutes.text.startsWith("# Meeting minutes\n- Meeting: ") && docs.minutes.text.includes("\n## Action items\n- ") && !/시안|예산/.test(docs.minutes.text) && docs.minutes.text.endsWith("## Upcoming dates and other notes\n- To be confirmed"), "language: long minutes: " + docs.minutes.text);
  longScript = false;
  x = await run(rid, "rewrite&of=summary&to=mail", "english mail");
  ok(x.sent[0].system.includes("답은 영어(English)로") && get(rid).rewrites.mail.text === "Subject: Draft\n\nThe draft is due Tuesday.", "language: the text to send follows its document: " + get(rid).rewrites.mail.text);
  req("POST", "/api/ai/reset");
  ok(req("POST", "/api/ai/start?id=" + rid + "&kinds=translate&of=summary&to=en" + M).code === 409, "language: no translation into the language it is in");
  post("/api/settings", { doc_lang: "ko" });
}

// ---- 지우기, 내보내기
ok(/첫 문장입니다/.test(req("GET", "/api/record/text?id=" + imp).text), "text export");
ok(/-->/.test(req("GET", "/api/record/srt?id=" + rid).text), "srt export");
ok(req("POST", "/api/record/delete?id=" + imp).code === 200 && req("GET", "/api/record?id=" + imp).code === 404 && JSON.parse(String(W.audio_ids())).includes(imp), "delete moves the record to the trash and keeps its audio placeholder");
ok(req("POST", "/api/record/delete?id=" + imp + "&forever=1").code === 200 && !JSON.parse(String(W.audio_ids())).includes(imp), "delete removes the record and its audio placeholder");

// ---- 사람 목록과 휴지통
{
  const J = (o) => new TextEncoder().encode(JSON.stringify(o));
  const post = (u, o) => req("POST", u, J(o || {}), "application/json");
  let r = post("/api/people/save", { name: "이하늘", org: "초록상사", email: "sky@test.invalid" });
  const pid = r.json.person.id;
  ok(r.code === 200 && req("GET", "/api/people").json.people.length === 1 && post("/api/people/save", { name: "이하늘" }).code === 409, "people: saved once");
  ok(py.FS.analyzePath("/sorigul/기록/_people.json").exists, "people: kept with the records in browser storage");
  r = post("/api/record/people?id=" + rid, { ids: [pid], extra: "손님 두 분" });
  ok(r.json.people === "이하늘(초록상사), 손님 두 분" && req("GET", "/api/record?id=" + rid).json.people === r.json.people, "people: attendees of a record");
  const file = req("GET", "/api/record/export?id=" + rid).text;
  ok(file.includes("이하늘(초록상사)") && !file.includes(pid) && !file.includes("sky@test.invalid"), "people: no ids or addresses in the record file");
  ok(req("GET", "/api/records").json.records.some((x) => x.id === rid), "people file is not taken for a record");

  ok(req("POST", "/api/trash/empty").code === 200 && req("GET", "/api/records").json.trash === 0, "trash: emptied");      // 앞에서 지운 기록들
  blobs.clear(); blobs.add(rid);
  const n = req("GET", "/api/records").json.records.length;
  ok(req("POST", "/api/record/delete?id=" + rid).json.trashed === true, "trash: deleted"); reconcile();
  ok(blobs.has(rid) && req("GET", "/api/records").json.records.length === n - 1 && req("GET", "/api/trash").json.records[0].id === rid, "trash: sound kept, record hidden");
  ok(req("GET", "/api/record?id=" + rid).code === 404 && req("GET", "/api/record?trash=1&id=" + rid).code === 200, "trash: opened only with trash=1");
  ok(req("POST", "/api/trash/restore?id=" + rid).code === 200, "trash: restored"); reconcile();
  ok(blobs.has(rid) && /\.m4a$/.test(String(W.audio_name(rid))) && req("GET", "/api/record?id=" + rid).json.has_audio, "trash: a restored record can be played");
  req("POST", "/api/record/delete?id=" + rid);
  py.runPython("import json, sorigul\np = sorigul.trash_path('" + rid + "')\nd = json.loads(p.read_text(encoding='utf-8'))\nd['trashed'] -= 31 * 86400\np.write_text(json.dumps(d), encoding='utf-8')");
  ok(req("GET", "/api/records").json.trash === 1 && calls.purged === 0 && blobs.has(rid), "trash: a clock that jumped a month ahead purges nothing");
  py.runPython("import datetime\nn = datetime.date.today().toordinal()\nsorigul.TRASH_DAYS_PATH.write_text(json.dumps({'days': list(range(n - 40, n))}), encoding='utf-8')");      // 그동안 날마다 썼다
  const before = calls.purged;
  ok(req("GET", "/api/records").json.trash === 0 && calls.purged === before + 1 && !blobs.has(rid), "trash: purge after 30 days frees the sound");
  ok(req("GET", "/api/trash").json.records.length === 0 && calls.purged === before + 1, "trash: nothing more to purge");
  const src = readFileSync(path.join(root, "web/backend.js"), "utf8");
  ok(/"\/api\/record\/delete" \|\| name === "\/api\/trash\/empty"\) reconcileAudio\(\)/.test(src) && /trashPurged: function \(\) \{ setTimeout\(reconcileAudio, 0\); persistSoon\(\); \}/.test(src), "trash: backend.js frees sounds after destroy, empty and purge");
}

// ---- 내 기록에서 찾기, 여러 기록을 한꺼번에, 글 한꺼번에 받기: 설치판과 같은 길이고, zip 의 바이트가 그대로 나온다
{
  const post = (p, o) => req("POST", p, new TextEncoder().encode(JSON.stringify(o)), "application/json");
  const find = (q) => req("GET", "/api/records/find?q=" + encodeURIComponent(q)).json.results;
  const add = (title, more) => String(W.import_record(JSON.stringify({ title, duration: 60, segments: [{ start: 0, end: 5, text: "가지런한 첫 문장입니다." }, { start: 65, end: 70, text: more }] })));
  const a = add("가", "물 주기 표는 지난 회의 록에 있어요."), b = add("나", "둥근 받침으로 정했어요.");
  [a, b].forEach((x) => post("/api/record/save?id=" + x, { title: "화분/모임" }));
  let r = find("회의록 표");
  ok(r.length === 1 && r[0].id === a && r[0].hits[0].label === "받아쓴 글" && r[0].hits[0].t === 65 && r[0].hits[0].text.filter((x, i) => i % 2).join("|") === "표|회의 록", "find: script hit with its time: " + JSON.stringify(r));
  ok(find("화분").filter((x) => [a, b].includes(x.id)).length === 2 && find("화분")[0].hits[0].label === "제목" && req("GET", "/api/records/find?q=").code === 400, "find: titles, and nothing to look for is refused");
  post("/api/record/save?id=" + b, { memo: "보랏빛 리본" });
  ok(find("보랏빛리본").map((x) => x.id).join() === b, "find: sees an edit at once");
  const gone = "20991231-000000-ffffff";
  let p0 = calls.persist;
  r = post("/api/records/batch", { action: "star", ids: [a, gone, b], star: true });
  ok(r.code === 200 && r.json.ok === false && r.json.done.join() === a + "," + b && r.json.failed[0].id === gone && r.json.briefs.every((x) => x.star), "batch: star, and which one failed: " + r.text);
  ok(post("/api/records/batch", { action: "folder", ids: [a], folder: "없는 폴더" }).code === 400, "batch: unknown folder refused");
  const raw = W.handle("POST", "/api/records/zip", new TextEncoder().encode(JSON.stringify({ ids: [a, b] })), "application/json").toJs();
  py.globals.set("zip_ids", JSON.stringify([a, b]));
  const wantProxy = py.runPython("import json, sorigul\nsorigul.records_zip(json.loads(zip_ids))"), want = wantProxy.toJs(); wantProxy.destroy();
  ok(raw[0] === 200 && raw[1] === "application/zip" && raw[2].length === want.length && raw[2].every((x, i) => x === want[i]) && raw[2].some((x) => x > 127), "zip: bytes come through intact (" + raw[2].length + " bytes)");
  py.FS.writeFile("/tmp/web-records.zip", raw[2]);
  ok(py.runPython("import zipfile\nz = zipfile.ZipFile('/tmp/web-records.zip')\nz.testzip() is None and z.namelist() == ['화분_모임_스크립트.txt', '화분_모임 (2)_스크립트.txt'] and '둥근 받침' in z.read(z.namelist()[1]).decode('utf-8-sig')"),
    "zip: opens, safe and different names, the text is in it");
  ok(post("/api/records/zip", { ids: Array.from({ length: 201 }, (_, i) => gone + i) }).code === 400, "zip: at most 200 records");
  r = post("/api/records/batch", { action: "trash", ids: [a, b] });
  ok(r.json.ok && find("화분").every((x) => ![a, b].includes(x.id)), "batch: trash, and the trash is not searched");
  ok(post("/api/records/batch", { action: "restore", ids: [a, b] }).json.done.length === 2 && find("보랏빛 리본").length === 1, "batch: back from the trash");
  ok(calls.persist === p0, "batch: python leaves saving to backend.js (after every POST)");
  [a, b].forEach((x) => req("POST", "/api/record/delete?id=" + x + "&forever=1"));
}
ok(req("GET", "/api/settings").json.keep_audio === true, "settings read");
ok(req("POST", "/api/settings", new TextEncoder().encode(JSON.stringify({ keep_audio: false })), "application/json").code === 200 && req("GET", "/api/settings").json.keep_audio === false, "settings write to the records folder");
ok(py.FS.analyzePath("/sorigul/기록/_settings.json").exists, "settings file sits where it is saved with the records");

// ---- 클라우드 AI (구글 Gemini, 본인 키)
{
  const J = (o) => new TextEncoder().encode(JSON.stringify(o));
  const post = (u, o) => req("POST", u, J(o || {}), "application/json");
  const google = spawn(process.env.PY || "python3", ["-I", "-B", path.join(root, "stub/fake_gemini.py"), String(GPORT)], { stdio: "ignore" });
  process.on("exit", () => google.kill());
  for (let i = 0; i < 100; i++) { try { if ((await fetch(GOOGLE + "/_log")).ok) break; } catch (e) { /* 아직 */ } await sleep(50); }
  const knobs = (o) => fetch(GOOGLE + "/_set", { method: "POST", body: JSON.stringify(o || {}) }).then((r) => r.text());
  const seen = async () => (await (await fetch(GOOGLE + "/_log")).json()).log;
  const writes = async () => (await seen()).filter((x) => x.method === "POST");
  const test = async () => JSON.parse(String(await W.cloud_test()));
  py.runPython("import sorigul\nsorigul.CLOUD_WAIT_SCALE = 0.002");
  const finish = () => until(() => { const j = req("GET", "/api/state").json.ai_job; return j && ["done", "error", "cancelled"].includes(j.status) && j; }, "cloud job");
  const start = async (rid, kinds, more) => { const r = req("POST", "/api/ai/start?id=" + rid + "&kinds=" + kinds + "&model=cloud" + (more || "")); if (r.code !== 200) return r; const j = await finish(); req("POST", "/api/ai/reset"); return j; };

  // 긴 글(30,000자 넘게)이 든 기록
  const lines = Array.from({ length: 900 }, (_, i) => ({ start: i * 5, end: i * 5 + 4, text: "달빛보드 시안 " + i + "번을 다시 그리고 예산은 김하늘 님이 확인하기로 했습니다." }));
  const id = String(W.import_record(JSON.stringify({ title: "지어낸 긴 회의", duration: 4500, segments: lines })));
  const text = req("GET", "/api/record?id=" + id).json.script;
  ok(text.length > 30000, "cloud: a long made-up script");

  let ai = req("GET", "/api/state?ai=1").json.ai;
  ok(!ai.choices.some((c) => c.tag === "cloud") && ai.cloud.has_key === false && req("GET", "/api/settings").json.cloud.has_key === false, "cloud: hidden without a key");
  ok((await start(id, "summary")).code === 400 && (await test())[0] === 400 && (await seen()).length === 0, "cloud: nothing is sent without a key");
  let r = post("/api/cloud/key", { key: KEY });
  ok(r.code === 200 && r.json.cloud.has_key === true && !r.text.includes(KEY), "cloud: the key is saved and never sent back");
  ai = req("GET", "/api/state?ai=1").json.ai;
  ok(ai.choices.some((c) => c.tag === "cloud") && ai.chosen === "onnx-community/test-model-ONNX", "cloud: shown with a key, the browser model stays the default");
  const t = await test();
  ok(t[0] === 200 && t[1].model === "gemini-3.10-flash" && t[1].cloud.models.length === 5 && !JSON.stringify(t).includes(KEY), "cloud: connection test lists the models");

  await knobs();
  const chats = calls.chat.length;
  let j = await start(id, "summary,minutes,tasks");
  ok(j.status === "done" && calls.chat.length === chats, "cloud: documents are written without the browser model: " + j.error);
  let w = await writes();
  ok(w.length === 3 && w.every((x) => JSON.parse(x.body).contents[0].parts[0].text.includes(text)), "cloud: the whole script goes once per document");
  ok((await seen()).every((x) => x.headers["x-goog-api-key"] === KEY && !x.path.includes(KEY) && !x.body.includes(KEY)), "cloud: the key is only in the header");
  let docs = req("GET", "/api/record?id=" + id).json.docs;
  ok(docs.summary.text.startsWith("## 한눈에 보기") && docs.summary.model === "cloud:gemini-3.10-flash" && docs.tasks.text.split("\n").length === 2 && !docs.summary.text.includes("생각하는 글"), "cloud: documents are stored as usual");

  // 기본으로 쓰기를 켜지 않으면 다른 일은 브라우저 안의 AI로
  await knobs();
  ok(post("/api/ask", { id, q: "시안은 언제까지인가요?" }).code === 200 && (await finish()).status === "done" && calls.chat.length > chats && (await seen()).length === 0, "cloud: questions stay in the browser");
  req("POST", "/api/ai/reset");
  post("/api/settings", { cloud_default: true });
  ok(req("GET", "/api/state?ai=1").json.ai.chosen === "cloud", "cloud: chosen when switched on as the default");
  const before = calls.chat.length;
  ok(post("/api/ask", { id, q: "시안은 언제까지인가요?" }).code === 200 && (await finish()).status === "done" && calls.chat.length === before && (await writes()).length > 0, "cloud: then questions go to the cloud too");
  req("POST", "/api/ai/reset");
  post("/api/settings", { cloud_default: false });

  // 할 일만은 키가 있으면 브라우저 안의 AI로 만드는 일에서도 클라우드가 만든다. 설정에서 끌 수 있다
  await knobs();
  const own = "/api/ai/start?id=" + id + "&kinds=tasks&model=" + encodeURIComponent("onnx-community/test-model-ONNX"), c0 = calls.chat.length;
  r = req("POST", own); j = r.code === 200 ? await finish() : r; req("POST", "/api/ai/reset");
  ok(j.status === "done" && calls.chat.length === c0 && (await writes()).length === 1 && req("GET", "/api/record?id=" + id).json.docs.tasks.model === "cloud:gemini-3.10-flash"
     && req("GET", "/api/settings").json.cloud.tasks_on === true, "cloud: tasks go to the cloud in a browser job: " + (j.error || j.text || ""));
  ok(post("/api/settings", { cloud_tasks: false }).json.cloud.tasks_on === false, "cloud: the tasks switch can be turned off");
  await knobs();
  r = req("POST", own); j = r.code === 200 ? await finish() : r; req("POST", "/api/ai/reset");
  ok(j.status === "done" && (await seen()).length === 0 && calls.chat.length > c0 && !String(req("GET", "/api/record?id=" + id).json.docs.tasks.model).startsWith("cloud"), "cloud: with the switch off tasks stay in the browser: " + (j.error || j.text || ""));
  post("/api/settings", { cloud_tasks: true });

  await knobs({ rate: 2, delay: "30s", gone: ["gemini-3.8-flash"] });
  j = await start(id, "summary");
  ok(j.status === "done" && (await writes()).length === 3, "cloud: waits for the free limit and tries again");

  // 붐비던 모델은 새로 고친 뒤에도 쉬게 둔다 (기록 폴더의 파일. 키는 없다)
  const names = async () => (await writes()).map((x) => x.path.split("/")[3].split(":")[0]).join(), rests = "/sorigul/기록/_cloud_rest.json";
  ok(!py.FS.analyzePath(rests).exists, "cloud: no list of resting models while all is well");
  await knobs({ busy_models: ["gemini-3.10-flash"] });
  j = await start(id, "summary");
  ok(j.status === "done" && await names() === "gemini-3.10-flash,gemini-3.10-flash,gemini-3.8-flash", "cloud: a busy model is left for the next one: " + await names());
  const note = new TextDecoder().decode(py.FS.readFile(rests)), listed = Object.entries(JSON.parse(note).rest);
  ok(listed.length === 1 && listed[0][0] === "gemini-3.10-flash" && Math.abs(listed[0][1] - Date.now() / 1000 - 600) < 60 && !note.includes(KEY), "cloud: it is noted with its time, without the key: " + note);
  py.runPython("sorigul._cloud.update(models=None, limits={}, plain=set(), rest={})");       // 새로 고침: 파이썬의 기억은 사라지고 파일만 남는다
  await knobs();
  j = await start(id, "summary");
  ok(j.status === "done" && await names() === "gemini-3.8-flash", "cloud: after a reload the busy model is not waited for again: " + await names());
  post("/api/cloud/key", { key: KEY });
  ok(!py.FS.analyzePath(rests).exists, "cloud: the list goes when a key is put in");
  py.runPython("sorigul.CLOUD_WAIT_SCALE = 1");
  await knobs({ rate: 9, delay: "60s" });
  req("POST", "/api/ai/start?id=" + id + "&kinds=summary&model=cloud");
  ok((await until(() => { const x = req("GET", "/api/state").json.ai_job; return x.note && x; }, "waiting note")).note.includes("무료 한도 때문에"), "cloud: says why it waits");
  req("POST", "/api/ai/cancel"); cloudJs.stop();
  ok((await finish()).status === "cancelled", "cloud: cancel works while waiting");
  req("POST", "/api/ai/reset");
  await knobs({ slow: 20 });
  req("POST", "/api/ai/start?id=" + id + "&kinds=summary&model=cloud");
  while (!(await writes()).length) await sleep(20);
  req("POST", "/api/ai/cancel"); cloudJs.stop();
  ok((await finish()).status === "cancelled", "cloud: cancel cuts the connection");
  req("POST", "/api/ai/reset");
  await knobs({ safety: "answer" });
  ok(/안전 기준/.test((await start(id, "summary")).error), "cloud: a blocked answer is explained");
  await knobs({ key: "other" });
  ok(/키를 받아 주지 않았어요/.test((await start(id, "summary")).error) && (await test())[0] === 400, "cloud: a refused key is explained");

  // ---- 클라우드 AI로 받아쓰기: 소리는 JS 가 쥐고 조각마다 올리고, 나머지는 설치판 함수의 쌍둥이가 한다
  const sounds = async () => (await (await fetch(GOOGLE + "/_log")).json()).files, asks = async () => (await seen()).filter((x) => x.path === "/v1beta/interactions").map((x) => JSON.parse(x.body));
  const beeps = (sec, spans) => { const x = new Float32Array(sec * 16000); spans.forEach(([a, b]) => { for (let i = Math.round(a * 16000); i < b * 16000; i++) x[i] = 0.3 * Math.sin(i / 6); }); return x; };
  const many = (sec) => { const out = []; for (let t = 0.5; t + 3 < sec; t += 4) out.push([t, t + 0.4], [t + 0.6, t + 1], [t + 1.2, t + 1.6], [t + 1.8, t + 2.2]); return out; };
  const jobNow = () => req("GET", "/api/state").json.job, over = () => until(() => { const x = jobNow(); return x && ["done", "error", "cancelled"].includes(x.status) && x; }, "cloud transcription", 60000);
  const listen = async (blob, more) => {
    cloudJs.put({ blob, name: "가.webm" }); req("POST", "/api/reset");
    const res = req("POST", "/api/start?name=" + encodeURIComponent("지어낸 녹음.webm") + "&lang=ko&quality=cloud&auto=none" + (more || ""), new Uint8Array([120]));
    return res.code === 200 ? over() : res;
  };
  const clean = async () => (await sounds()).every((f) => f.deleted) && !cloudJs.open() && cloudHolds.n === 0;
  await knobs();
  const heardBefore = calls.transcribe.length;
  j = await listen({ audio: beeps(12, [[1, 1.4], [1.6, 2], [2.2, 2.6], [2.8, 3.2], [6, 6.4]]) }, "&speakers=2");
  let rec = req("GET", "/api/record?id=" + j.record_id).json;
  const inFile = (rid) => JSON.parse(new TextDecoder().decode(py.FS.readFile("/sorigul/기록/" + rid + ".json")));
  ok(j.status === "done" && rec.engine === "cloud" && rec.quality === "cloud" && rec.duration === 12 && calls.transcribe.length === heardBefore, "cloud sound: a record without the browser's own engine: " + JSON.stringify([j.status, j.error, rec.engine]));
  ok(JSON.stringify(inFile(j.record_id).segments.map((x) => [x.start, x.end, x.text, x.gspk])) === JSON.stringify([[1, 3.2, "달빛보드 시안을 다시 그려요.", "1:spk_1"], [6, 6.4, "예산은", "1:spk_1"]]), "cloud sound: times and words: " + JSON.stringify(inFile(j.record_id).segments));
  ok(j.spk_count === 2 && inFile(j.record_id).segments.every((x) => x.spk > 0) && !JSON.stringify(rec).includes("gspk"), "cloud sound: speakers come from this browser: " + j.spk_count);
  let f0 = (await sounds())[0];
  ok(f0.wav && f0.rate === 16000 && f0.channels === 1 && f0.width === 2 && f0.seconds === 12 && f0.deleted && await clean(), "cloud sound: a 16 kHz mono WAV, deleted afterwards: " + JSON.stringify(f0));
  const log0 = await seen();
  ok(log0.map((x) => x.method + " " + x.path.split("?")[0]).join() === "POST /upload/v1beta/files,POST /upload/v1beta/files,POST /v1beta/interactions,DELETE /v1beta/files/made-up-1", "cloud sound: the calls in order: " + log0.map((x) => x.method + " " + x.path));
  ok(log0.every((x) => !(x.path + x.body).includes(KEY) && (x.headers["x-goog-api-key"] === (x.path.includes("upload_id=") ? undefined : KEY))) && (await asks())[0].store === false && !JSON.stringify(log0).includes("지어낸"), "cloud sound: the key only in the header, nothing kept there, no title sent");

  await knobs();
  const spans = many(1790);
  j = await listen({ audio: beeps(1800, spans) });
  const segs = inFile(j.record_id).segments, fs2 = await sounds();
  ok(j.status === "done" && fs2.length === 4 && fs2.every((f) => f.seconds <= 600) && Math.abs(fs2.reduce((n, f) => n + f.seconds, 0) - 1800) < 0.01 && await clean(), "cloud sound: a long one goes in pieces: " + JSON.stringify(fs2));
  ok(segs.reduce((n, x) => n + x.text.split(" ").length, 0) === spans.length && Math.abs(segs[segs.length - 1].end - spans[spans.length - 1][1]) < 0.07 && segs.some((x) => x.gspk.startsWith("2:")), "cloud sound: no word is lost at the cut and the times fit");

  // 그만하기: 답을 기다리는 중에 멈추고, 올린 소리는 지운다
  await knobs({ stt_hold: 8 });
  cloudJs.put({ blob: { audio: beeps(5, [[1, 2]]) }, name: "가" }); req("POST", "/api/reset");
  req("POST", "/api/start?name=a.webm&quality=cloud&auto=none", new Uint8Array([120]));
  while (!(await asks()).length) await sleep(20);
  ok(/구글의 AI가 받아쓰는 중/.test(jobNow().note), "cloud sound: says what it is doing: " + jobNow().note);
  const t1 = Date.now(); req("POST", "/api/cancel"); cloudJs.halt();
  ok((await over()).status === "cancelled" && Date.now() - t1 < 3000 && await clean(), "cloud sound: cancel is quick and deletes the upload");
  // 안 되는 때들
  await knobs({ rate: 2, busy: 1, up_busy: 1, stt_lang: true });
  ok((await listen({ audio: beeps(5, [[1, 2]]) })).status === "done" && await clean(), "cloud sound: waits and tries again");
  for (const [knob, say] of [[{ gone: ["gemini-3.5-transcribe"] }, /이 키로는 아직 구글의 받아쓰기를 쓸 수 없어요/], [{ day: true }, /무료 한도를 다 쓴/], [{ key: "other" }, /키를 받아 주지 않았어요/], [{ busy: 99 }, /붐벼서 받아쓰지 못했어요/], [{ up_cut: 99 }, /연결하지 못했어요/]]) {
    await knobs(knob);
    j = await listen({ audio: beeps(5, [[1, 2]]) });
    ok(j.status === "error" && say.test(j.error) && !j.record_id && await clean(), "cloud sound: explained: " + j.error);
  }
  for (const url of ["https://evil.example/upload/v1beta/files?upload_id=x", GOOGLE + "/v1beta/files", ""]) {
    await knobs({ up_url: url });
    j = await listen({ audio: beeps(5, [[1, 2]]) });
    ok(/구글의 AI로 받아쓰지 못했어요/.test(j.error) && (await seen()).length === 1 && await clean(), "cloud sound: an address that is not Google's upload place gets nothing: " + url);
  }
  await knobs();
  ok(/열 수 없어요/.test((await listen({ bad: true })).error) && /말소리를 찾지 못했어요/.test((await listen({ audio: beeps(5, []) })).error) && (await seen()).length === 0 && await clean(), "cloud sound: a file that cannot be opened and a silent one send nothing");
  post("/api/cloud/key", { key: "" });
  ok(req("GET", "/api/state").json.engines.cloud.ready === false && (await listen({ audio: beeps(5, [[1, 2]]) })).code === 400 && (await seen()).length === 0, "cloud sound: refused without a key");
  post("/api/cloud/key", { key: KEY }); req("POST", "/api/reset");
  ok(req("GET", "/api/state").json.engines.cloud.ready === true && !/upload_id/.test(calls.logs.join()), "cloud sound: offered with a key; no upload address in the log");

  google.kill(); await sleep(200);
  ok(/연결하지 못했어요/.test((await start(id, "summary")).error), "cloud: no connection is explained");
  ok(/연결하지 못했어요/.test((await listen({ audio: beeps(5, [[1, 2]]) })).error) && !cloudJs.open(), "cloud sound: no connection is explained"); req("POST", "/api/reset");

  // 키는 내보내는 것에도 일지에도 없고, 브라우저 저장소의 설정 파일 한 곳에만 있다
  const out = ["/api/state?ai=1", "/api/settings", "/api/record?id=" + id, "/api/record/export?id=" + id, "/api/record/share.html?id=" + id, "/api/record/export.md?id=" + id, "/api/records", "/api/voices"].map((u) => req("GET", u).text).join("\n");
  ok(!out.includes(KEY) && !JSON.stringify(calls.logs).includes(KEY) && !JSON.stringify(calls.marks).includes(KEY), "cloud: the key is in no answer, export, log or mark");
  const dir = "/sorigul/기록/", files = py.FS.readdir(dir).filter((f) => !f.startsWith(".") && py.FS.isFile(py.FS.stat(dir + f).mode) && new TextDecoder().decode(py.FS.readFile(dir + f)).includes(KEY));
  ok(files.join() === "_settings.json", "cloud: the key is in the settings file only: " + files.join());
  ok(post("/api/cloud/key", { key: "" }).json.cloud.has_key === false && !req("GET", "/api/state?ai=1").json.ai.choices.some((c) => c.tag === "cloud") && !new TextDecoder().decode(py.FS.readFile(dir + "_settings.json")).includes(KEY), "cloud: removing the key hides the choice");
  const src = readFileSync(path.join(root, "web/backend.js"), "utf8");
  ok(/var GOOGLE = L\.cloudBase\(window\.location, SEARCH\.get\("cloud_base"\)\);/.test(src) && src.split("realFetch(").length === 6 && /realFetch\(GOOGLE \+ path/.test(src) && /send\(GOOGLE \+ "\/upload/.test(src) && /if \(!L\.cloudUploadOk\(url, GOOGLE\)\)/.test(src) && src.split('redirect: "error"').length === 3 && /name === "\/api\/cloud\/test"/.test(src) && /chat: chat,\n {4}cloud: cloud/.test(src), "cloud: backend.js sends only where lib.js allows");
}

// ---- 다시 받아쓰기: 새 소리를 받지 않고 기록에 딸린 녹음으로, 다 받아쓴 뒤에만 기록을 바꾼다
{
  const post = (url, o) => req("POST", url, o === undefined ? undefined : new TextEncoder().encode(JSON.stringify(o)), "application/json");
  const jobEnd = () => until(() => { const j = req("GET", "/api/state").json.job; return j && ["done", "error", "cancelled"].includes(j.status) ? j : null; }, "again: job end");
  const file = (id) => new TextDecoder().decode(py.FS.readFile("/sorigul/기록/" + id + ".json"));
  const kept0 = req("GET", "/api/settings").json.keep_audio;
  post("/api/reset"); post("/api/ai/reset"); post("/api/settings", { keep_audio: true });
  ok(req("POST", "/api/start?name=" + encodeURIComponent("화분 회의.m4a") + "&lang=ko&quality=fast&auto=none&marks=5", new Uint8Array([120])).code === 200, "again: first transcription");
  const id = (await jobEnd()).record_id, had = blobs.has(id);
  let rv = req("GET", "/api/record?id=" + id).json;
  const mine = rv.script.replace("알겠습니다.", "분갈이는 봄에 합니다.");
  post("/api/record/save?id=" + id, { title: "화분 고르기", memo: "흙은 따로", script: mine });
  ok(post("/api/ai/start?id=" + id + "&kinds=summary&model=" + encodeURIComponent("onnx-community/test-model-ONNX")).code === 200, "again: a summary is made first");
  await until(() => req("GET", "/api/state").json.ai_job.status === "done", "again: summary");
  post("/api/ai/reset"); post("/api/reset");
  const sum = req("GET", "/api/record?id=" + id).json.docs.summary, name = String(W.audio_name(id)), k0 = calls.keep.length, e0 = calls.ended;
  ok(had && name.endsWith(".m4a") && !("stale" in sum) && sum.form_name === "회의", "again: the sound is kept and the summary is fresh");
  const url = "/api/start?again=" + id + "&lang=ja&quality=cohere&speakers=2&vocab=1&auto=summary&title=x";
  let a = post(url);
  ok(a.code === 200, "again: starts without a body: " + a.text);
  let jb = await jobEnd();
  const t = calls.transcribe.at(-1);
  ok(jb.status === "done" && jb.record_id === id && jb.again === id && jb.filename === "화분 고르기" && t.quality === "cohere" && t.lang === "ja" && calls.diarize.at(-1).rid === "", "again: the choices reach the engine: " + JSON.stringify(t));
  rv = req("GET", "/api/record?id=" + id).json;
  ok(rv.title === "화분 고르기" && rv.memo === "흙은 따로" && rv.lang === "ja" && rv.quality === "cohere" && rv.speakers === 2 && /참석자 1/.test(rv.script) && !/분갈이/.test(rv.script), "again: only the script is replaced");
  ok(rv.docs.summary.text === sum.text && rv.docs.summary.stale === true && rv.prev && rv.prev.lang === "ko" && rv.prev.undone === false && rv.marks.length === 1, "again: the summary is kept and marked, the old script can come back");
  ok(rv.has_audio && String(W.audio_name(id)) === name && calls.keep.slice(k0).every((k) => k[1] === false) && blobs.has(id) && calls.ended === e0 + 1, "again: the kept sound is neither moved nor stored twice");
  ok(!req("GET", "/api/state").json.ai_job, "again: no document is made by itself");
  a = post("/api/record/again/undo?id=" + id);
  ok(a.code === 200 && a.json.script === mine && a.json.prev.undone === true && !("stale" in a.json.docs.summary), "again: the old script comes back exactly");
  ok(post("/api/record/again/drop?id=" + id).json.prev === null && post("/api/record/again/undo?id=" + id).code === 400, "again: dropped");
  // 멈추면 기록은 글자 하나 바뀌지 않는다
  post("/api/reset");
  const before = file(id);
  let go; hold = new Promise((res) => { go = res; });
  ok(post(url).code === 200 && post("/api/record/again/undo?id=" + id).code === 409, "again: running");
  post("/api/cancel"); go(); hold = null;
  ok((await jobEnd()).status === "cancelled" && file(id) === before && String(W.audio_name(id)) === name, "again: a cancelled run leaves the record as it was");
  post("/api/reset");
  // 녹음을 보관하지 않은 기록
  post("/api/settings", { keep_audio: false });
  req("POST", "/api/start?name=b.m4a&lang=ko&quality=fast&auto=none", new Uint8Array([120]));
  const bare = (await jobEnd()).record_id;
  post("/api/settings", { keep_audio: true }); post("/api/reset");
  a = post("/api/start?again=" + bare + "&lang=ko&quality=fast");
  ok(a.code === 400 && /보관한 녹음 파일이 없어서/.test(a.json.error) && post("/api/start?again=20260101-000000-aaaaaa").code === 404, "again: refused without a kept sound");
  // 웹의 Whisper 는 말하는 언어를 스스로 알아내지 못한다: Cohere 로 바꾸고 알린다. Cohere 가 모르는 말이면 반대로
  const langs = req("GET", "/api/state").json.langs;
  ok(!langs.accurate.includes("auto") && !langs.fast.includes("auto") && langs.cohere.includes("auto") && langs.fast.includes("th") && !langs.cohere.includes("th"), "languages: the web engines' lists");
  for (const [lang, q0, q1, note] of [["auto", "fast", "cohere", "‘빠르게’는 말하는 언어를 스스로 알아내지 못해서 Cohere로 받아써요."], ["th", "cohere", "accurate", "Cohere는 태국어를 알아듣지 못해서 ‘정확하게’로 받아써요."], ["vi", "cohere", "cohere", ""]]) {
    ok(req("POST", "/api/start?name=c.m4a&lang=" + lang + "&quality=" + q0 + "&auto=none", new Uint8Array([120])).code === 200, "languages: start " + lang);
    jb = await jobEnd();
    ok(jb.quality === q1 && jb.engine_note === note && calls.transcribe.at(-1).lang === lang && calls.transcribe.at(-1).quality === q1, "languages: " + lang + " goes to " + q1 + ": " + jb.engine_note);
    post("/api/record/delete?id=" + jb.record_id + "&forever=1"); post("/api/reset");
  }
  for (const x of [id, bare]) post("/api/record/delete?id=" + x + "&forever=1");
  post("/api/settings", { keep_audio: kept0 });
}

// ---- 끝내지 못한 글 만들기: 쌍둥이도 시작할 때 적고 끝나면 지우며, 그때마다 브라우저 저장소에 옮긴다
const LONG = Array.from({ length: 140 }, (_, i) => "[" + String(Math.floor(i / 3)).padStart(2, "0") + ":" + String(i % 3 * 20).padStart(2, "0") + "] 참석자 " + (i % 2 + 1) + ": 달빛보드 시안 " + i + "번을 다시 그리고 예산을 확인하기로 했습니다.").join("\n\n");
const DOCS_NOTE = "_unfinished_docs.json", TAG = "gemma-4-e2b";
{
  const file = "/sorigul/기록/" + DOCS_NOTE, has = () => py.FS.analyzePath(file).exists;
  const id = String(W.import_record(JSON.stringify({ title: "끊긴 회의", duration: 60, segments: [{ start: 0, end: 5, text: "달빛보드 시안을 화요일까지 다시 그리기로 했습니다." }] })));
  const url = "/api/ai/start?id=" + id + "&kinds=summary&form=lecture&model=" + encodeURIComponent("onnx-community/test-model-ONNX");
  const ended = (what) => until(() => { const j = req("GET", "/api/state").json.ai_job; return j && ["done", "error", "cancelled"].includes(j.status) && j; }, what);
  req("POST", "/api/ai/reset");
  let go;
  for (const how of ["done", "cancelled", "error"]) {
    chatHold = new Promise((r) => { go = r; });
    calls.over.length = 0;
    const p0 = calls.persist;
    ok(req("POST", url).code === 200, "docs note: start (" + how + ")");
    await until(has, "docs note written");
    const n = JSON.parse(py.FS.readFile(file, { encoding: "utf8" })).jobs[0];
    ok(n.rid === id && n.kinds.join() === "summary" && n.form === "lecture" && n.model === "onnx-community/test-model-ONNX" && calls.persist > p0, "docs note: written and stored when the job starts (" + how + ")");
    ok(req("GET", "/api/unfinished").json.docs.length === 0, "docs note: a running job is not an unfinished one");
    if (how === "cancelled") req("POST", "/api/ai/cancel");
    if (how === "error") chatFail = true;
    const p1 = calls.persist;
    go(); chatHold = null;
    const j = await ended(how);
    chatFail = false;
    ok((j.status === how || how === "error") && !has() && calls.persist > p1 && calls.over.join() === n.id && req("GET", "/api/unfinished").json.docs.length === 0, "docs note: gone after " + how + ", other tabs are told: " + j.status);
    req("POST", "/api/ai/reset");
  }
  req("POST", "/api/record/delete?id=" + id + "&forever=1");
}

// ---- 탭을 흉내 내어 backend.js 를 통째로 돌린다. 같은 브라우저의 탭들은 저장소(기록, localStorage)와 잠금을 함께 쓰고 파이썬은 따로 돈다.
// 탭을 닫거나 브라우저가 꺼진 것은 kill: 그 탭의 일은 거기서 멈추고(끝내지 못한 저장은 없던 일이 됨) 잠금만 풀린다.
// 잠금, 저장소(fake-idb.js), 탭 사이의 알림(BroadcastChannel, storage 이벤트), sessionStorage 는 모두 진짜가 아니라 같은 약속을 흉내 낸 것이다.
{
  const PULL = 'return import(PYODIDE_URL + "pyodide.mjs");';
  // 새 판은 받아 오지 못하면 다시 받아 본다: 몇 번째인지(again)를 받는다. 시험은 window.pullPyodide 로 실패를 흉내 낸다
  const PULL_NOW = 'return import(PYODIDE_URL + "pyodide.mjs" + (again ? "?again=" + again : ""));';
  const src = readFileSync(path.join(root, "web/backend.js"), "utf8");
  ok(src.split(PULL_NOW).length === 2, "tabs: the place where Pyodide is loaded");
  const names = ["window", "document", "navigator", "Worker", "Notification", "console", "Date", "setTimeout", "setInterval"];
  const run = new Function(...names, src.replace(PULL_NOW, "return window.pullPyodide ? window.pullPyodide(again) : window.pyodideModule;"));
  const lib = createRequire(import.meta.url)(path.join(root, "web/lib.js"));
  // 예전 판(2026-12-26 에 올라가 있던 것): 새 판이 옮긴 뒤에도 한동안 어딘가에서 계속 돈다 (낡은 탭, 휴대폰 앱에 든 것, 되돌림). 깃에서 꺼내 그대로 돌리고 지운다
  const OLD_BUILD = "fa0160d27c1ffb79bb67dde3683bea5f9d716ed9", OLD_DIR = path.join(root, "tmp-backend", "old-build");
  let oldBuild = null;
  const theOldBuild = () => {
    if (oldBuild) return oldBuild;
    mkdirSync(OLD_DIR, { recursive: true });
    const names_ = { "backend.js": "web/backend.js", "lib.js": "web/lib.js", "sorigul_web.py": "web/sorigul_web.py", "sorigul.py": "pkg/Sorigul/app/sorigul.py" };
    Object.keys(names_).forEach((n) => writeFileSync(path.join(OLD_DIR, n), execFileSync("git", ["-C", root, "show", OLD_BUILD + ":" + names_[n]], { maxBuffer: 1 << 26 })));
    const js = readFileSync(path.join(OLD_DIR, "backend.js"), "utf8");
    if (js.split(PULL).length !== 2 || !/filesystems\.IDBFS/.test(js)) throw new Error("not the old build");
    oldBuild = { run: new Function(...names, js.replace(PULL, "return window.pyodideModule;")), lib: createRequire(import.meta.url)(path.join(OLD_DIR, "lib.js")),
      py: readFileSync(path.join(OLD_DIR, "sorigul.py")), web: readFileSync(path.join(OLD_DIR, "sorigul_web.py")) };
    rmSync(OLD_DIR, { recursive: true, force: true });
    return oldBuild;
  };
  // 이 판의 바로 앞에 올라가 있던 것: 같은 저장소(sorigul-web-files)를 쓰고, 받아쓰지 못한 녹음을 하나만 남긴다. 그때 연 탭은 새로 고칠 때까지 그 코드로 돈다
  const PREV_BUILD = "21f0f856cff2d06dda2c1081774bfee8aa7fbb2b";
  let prevBuild = null, nextBuild = null;
  const thePrevBuild = () => {
    if (prevBuild) return prevBuild;
    mkdirSync(OLD_DIR, { recursive: true });
    const names_ = { "backend.js": "web/backend.js", "lib.js": "web/lib.js", "sorigul_web.py": "web/sorigul_web.py", "sorigul.py": "pkg/Sorigul/app/sorigul.py" };
    Object.keys(names_).forEach((n) => writeFileSync(path.join(OLD_DIR, "prev-" + n), execFileSync("git", ["-C", root, "show", PREV_BUILD + ":" + names_[n]], { maxBuffer: 1 << 26 })));
    const js = readFileSync(path.join(OLD_DIR, "prev-backend.js"), "utf8");
    if (js.split(PULL_NOW).length !== 2 || !/가장 새것 하나를/.test(js)) throw new Error("not the build before");
    prevBuild = { run: new Function(...names, js.replace(PULL_NOW, "return window.pyodideModule;")), lib: createRequire(import.meta.url)(path.join(OLD_DIR, "prev-lib.js")),
      py: readFileSync(path.join(OLD_DIR, "prev-sorigul.py")), web: readFileSync(path.join(OLD_DIR, "prev-sorigul_web.py")) };
    rmSync(OLD_DIR, { recursive: true, force: true });
    return prevBuild;
  };
  // 이 판의 다음에 올릴 판: 번호만 다르다
  const NOW_V = (/var V = "([^"]+)"/.exec(src) || [])[1], NEXT_V = "20991231z";
  const theNextBuild = () => nextBuild || (nextBuild = { run: new Function(...names, src.replace(PULL_NOW, "return window.pyodideModule;").replace('var V = "' + NOW_V + '"', 'var V = "' + NEXT_V + '"')), lib,
    py: readFileSync(path.join(root, "pkg/Sorigul/app/sorigul.py")), web: readFileSync(path.join(root, "web/sorigul_web.py")) });
  const AUDIO = (/var AUDIO_DB = "([^"]+)"/.exec(src) || [0, "sorigul-web-audio"])[1], OLD_AUDIO = "sorigul-web-audio";
  const RID = "20261226-101010-cccccc";
  const record = JSON.stringify({ id: RID, title: "긴 시안 회의", filename: "가.m4a", created: Date.now() / 1000, date: "2026-12-26", people: "", duration: 2800, script: LONG, segments: [{ start: 0, end: 1, text: "가" }], docs: {} });
  const FILES = "sorigul-web-files", OLD_DB = "/sorigul/기록";
  // 저장소에 있는 기록 파일을 이름으로 보고 고치는 것 (고치면 다른 탭이 저장한 것과 같다)
  const diskOf = (idb) => {
    const at = (name) => { let db = idb.dbs.get(FILES); if (!db) idb.dbs.set(FILES, db = { name: FILES, version: 1, txs: [], conns: [], stores: new Map(["meta", "data"].map((n) => [n, { data: new Map(), indexes: new Set() }])) }); return db.stores.get(name).data; };
    const put = (name, m, bytes) => {
      at("meta").set(name, Object.assign({ rev: ((at("meta").get(name) || {}).rev || 0) + 1, t: Date.now() }, m)); at("meta").set("#", Object.assign({}, at("meta").get("#"), { rev: ((at("meta").get("#") || {}).rev || 0) + 1 }));
      if (bytes) at("data").set(name, bytes); else at("data").delete(name);
    };
    return { meta: (n) => at("meta").get(n), has: (n) => at("data").has(n), get: (n) => at("data").get(n), set: (n, bytes) => put(n, { size: bytes.length }, bytes), delete: (n) => put(n, { gone: true }), names: () => [...at("data").keys()].filter((n) => n !== "_trash_days.json").sort() };      // _trash_days.json: 휴지통에 무언가 있으면 날마다 하나씩 늘어난다 (t/test_two_windows.py)
  };
  const isStash = (k) => /^(__inflight__|kept:)/.test(k);      // 맡아 둔 녹음의 열쇠: kept:<칸> 이 마이크로 녹음한 것, __inflight__(:<칸>) 이 파일로 넣은 것과 앞의 판이 둔 것
  const browser = (locks = true) => {
    const idb = new Storage(), sounds = new Storage(), br = { ls: new Map([["sorigul.web.migrated", "true"]]), idb, sounds, disk: diskOf(idb), held: new Map(), turn: null, line: [], locks, tabs: [], hears: true, said: [], estimate: null };
    // 녹음 소리의 데이터베이스들: 새 판의 것이 br.audio, 예전 판의 것이 br.oldAudio (기록 id → { blob, name }). 넣으면 그 데이터베이스가 생긴다
    const shelf = (name) => ({ enumerable: true, get: () => { const db = sounds.dbs.get(name); return db && db.stores.get("audio").data; },
      set: (map) => { sounds.dbs.set(name, { name, version: 1, txs: [], conns: (sounds.dbs.get(name) || { conns: [] }).conns, stores: new Map([["audio", { data: map, indexes: new Set() }]]) }); } });
    Object.defineProperties(br, { audio: shelf(AUDIO), oldAudio: shelf(OLD_AUDIO) });
    br.disk.set(RID + ".json", new TextEncoder().encode(record));
    br.next = () => { br.turn = null; while (br.line.length && !br.turn) { const x = br.line.shift(); if (!x.tab.dead) x.run(); } };
    return br;
  };
  async function open(br, o = {}) {
    const tab = { dead: false, skew: 0, left: Infinity, chats: [], heard: [], mute: !!o.mute, told: [], logs: [], on: { window: {}, document: {} } };
    const alive = (f) => (...a) => { if (!tab.dead) f(...a); };
    const listen = (what) => (type, f) => { (tab.on[what][type] = tab.on[what][type] || []).push(f); };
    const fire = (what, type, ev) => (tab.on[what][type] || []).forEach((f) => alive(f)(ev || {}));
    const others = () => br.tabs.filter((t) => t !== tab && !t.dead);
    // 탭 사이의 알림. o.deaf 면 이 탭은 보내지도 듣지도 못하고, br.hears 가 "storage" 면 BroadcastChannel 이 없는 브라우저
    class FakeChannel {
      constructor(name) { this.name = name; (tab.channels = tab.channels || []).push(this); }
      postMessage(data) { br.said.push(data); others().forEach((t) => (t.channels || []).forEach((c) => { if (c.name === this.name) setTimeout(() => { if (!t.dead && c.onmessage) c.onmessage({ data }); }, 1); })); }
    }
    const store = (map, tell) => ({
      getItem: (k) => map.has(k) ? map.get(k) : null, key: (i) => [...map.keys()][i], get length() { return map.size; },
      setItem: alive((k, v) => { if (tell && br.lsFull && br.lsFull(k, String(v))) throw new Error("QuotaExceededError"); const was = map.get(k); map.set(k, String(v)); if (tell && !o.deaf && was !== String(v)) others().forEach((t) => setTimeout(() => t.fire("window", "storage", { key: k, newValue: String(v) }), 1)); }),
      removeItem: alive((k) => { map.delete(k); }),
    });
    const locks = {
      request(name, opts, cb) {
        if (typeof opts === "function") { cb = opts; opts = {}; }
        if (opts.mode === "shared") return new Promise(() => {});      // 탭을 멈추지 않게 쥐는 잠금 (holdBusy) 은 여기서 보지 않는다
        if (name === "sorigul-web-post") return new Promise((resolve, reject) => {      // 바꾸는 요청을 탭끼리 줄 세우는 잠금. br.turn 이 쥔 것, br.line 이 기다리는 것들
          const me = { tab, run: () => { br.turn = me; Promise.resolve().then(() => cb({ name, mode: "exclusive" })).then(resolve, reject).finally(() => { if (br.turn === me) br.next(); }); } };
          if (opts.signal) opts.signal.addEventListener("abort", () => { if (br.line.includes(me)) { br.line = br.line.filter((x) => x !== me); reject(new Error("AbortError")); } });
          br.line.push(me); if (!br.turn) br.next();
        });
        if (br.held.has(name)) return opts.ifAvailable ? Promise.resolve(cb(null)) : new Promise(() => {});
        br.held.set(name, tab);
        return Promise.resolve().then(() => cb({ name, mode: "exclusive" })).finally(() => { if (br.held.get(name) === tab) br.held.delete(name); });
      },
      query: () => Promise.resolve({ held: [...br.held.keys()].map((name) => ({ name, mode: "exclusive", clientId: "x" })), pending: [] }),
    };
    class FakeWorker {      // 글을 쓰는 일꾼. left 번까지만 답하고, 그 뒤로는 오래 걸리는 것처럼 답이 없다
      postMessage(m) {
        if (m.type === "start") {      // 받아쓰는 일꾼: mute 면 답하지 않고 끝없이 받아쓴다
          tab.heard.push({ language: m.language, engine: m.engine, n: m.audio.length });
          if (tab.mute) return;
          const tell = alive((data) => { if (this.onmessage) this.onmessage({ data }); });
          if (tab.noModel) { setTimeout(() => tell({ type: "error", stage: "download", detail: "offline" }), 5); return; }      // 모델을 내려받지 못함
          setTimeout(() => {
            tell({ type: "ready", device: "webgpu", dtype: "" });
            tell({ type: "window", chunks: [{ start: 0, end: 2, text: "Neue Pflanzen kommen im Frühling.", lp: -0.4 }], startSec: 0, durSec: 3, end: m.audio.length });
            tell({ type: "done" });
          }, 5);
          return;
        }
        if (m.type !== "chat") return;
        tab.chats.push(m.prompt);
        if (tab.left-- <= 0) return;
        const say = alive((data) => { if (this.onmessage) this.onmessage({ data }); });
        say({ type: "ready", device: "webgpu", dtype: "" });
        bridge.chat(m.model, m.system, m.prompt, m.maxTokens, (kind, text) => { if (kind === "piece") say({ type: "piece", text }); }).then(() => say({ type: "done", tokens: 1, ms: 1, text: "" }));
      }
      terminate() { this.onmessage = null; }
    }
    const files = br.idb.factory(tab), sounds = br.sounds.factory(tab), old = o.old ? theOldBuild() : o.prev ? thePrevBuild() : o.next ? theNextBuild() : null;      // o.old: 예전 판의 페이지, o.prev: 바로 앞의 판, o.next: 다음 판
    // o.dom: 알림의 단추를 눌러 볼 때만 쓰는 아주 작은 화면
    const node = () => ({ style: {}, kids: [], setAttribute() {}, appendChild(x) { this.kids.push(x); x.up = this; return x; }, remove() { if (this.up) this.up.kids = this.up.kids.filter((x) => x !== this); }, cloneNode() { const x = node(); x.type = this.type; Object.assign(x.style, this.style); return x; } });
    const document = { body: o.dom ? node() : null, createElement: node, addEventListener: listen("document"), visibilityState: "visible", hidden: false, wasDiscarded: !!o.discarded };
    const window = {
      SorigulLib: old ? old.lib : lib, location: Object.assign(new URL("http://localhost/"), { reload() { tab.reloads = (tab.reloads || 0) + 1; } }),
      indexedDB: { open: (name, v) => (name.startsWith("sorigul-web-audio") ? sounds : files).open(name, v) },
      addEventListener: listen("window"), dispatchEvent: (ev) => { if (ev.type === "sorigul-files") tab.told.push(...ev.detail); },
      BroadcastChannel: o.deaf || br.hears === "storage" ? undefined : FakeChannel,
      sessionStorage: o.session ? store(o.session) : undefined,
      AudioContext: class { decodeAudioData() { const sr = 16000, x = Float32Array.from({ length: sr * 3 }, (_, i) => Math.sin(i / 8) * 0.3); return Promise.resolve({ sampleRate: sr, numberOfChannels: 1, getChannelData: () => x }); } close() {} },
      localStorage: store(br.ls, true),
      fetch: (u, p) => tab.google && String(u).startsWith("https://generativelanguage.googleapis.com/") ? tab.google(String(u), p) : Promise.resolve(new Response(old ? (String(u).startsWith("app/") ? old.py : old.web) : readFileSync(path.join(root, String(u).startsWith("app/") ? "pkg/Sorigul/app/sorigul.py" : "web/sorigul_web.py")))),
      pyodideModule: { loadPyodide: async () => {
        globalThis.indexedDB = files;        // 예전 판의 backend.js 를 이 시험으로 돌려 볼 때 진짜 IDBFS 가 쓴다
        return tab.py = await loadPyodide();
      } },
    };
    if (o.pulls) {      // o.pulls: 처음 몇 번은 부품을 받아 오지 못한다 (기다리는 시간은 줄인다)
      tab.pulls = [];
      window.pullPyodide = (again) => { tab.pulls.push(again); return tab.pulls.length <= o.pulls ? Promise.reject(new TypeError(o.why || "Failed to fetch dynamically imported module: x")) : window.pyodideModule; };
    }
    class TabDate extends Date { static now() { return Date.now() + tab.skew; } }
    br.tabs.push(tab);
    (old ? old.run : run)(window, document,
      tab.nav = { locks: br.locks ? locks : undefined, storage: br.estimate ? { estimate: async () => br.estimate() } : undefined, gpu: { requestAdapter: async () => ({ features: { has: () => true } }) } },
      FakeWorker, undefined, { debug(...a) { tab.logs.push(a.join(" ")); } }, TabDate, (f, ms) => setTimeout(alive(f), o.pulls ? Math.min(ms, 30) : ms), (f, ms) => setInterval(alive(f), ms));
    tab.left = o.left === undefined ? Infinity : o.left;
    tab.send = async (method, url) => { const r = await window.fetch(url, { method }); return { code: r.status, json: await r.json() }; };
    tab.fetch = (url, o) => window.fetch(url, o);
    tab.docs = async () => (await tab.send("GET", "/api/unfinished")).json.docs;
    tab.ai = async () => (await tab.send("GET", "/api/state")).json.ai_job;
    tab.start = (x) => tab.send("POST", "/api/ai/start?id=" + x.rid + "&kinds=" + x.kinds.join(",") + "&model=" + encodeURIComponent(x.model) + "&form=" + x.form + "&doc_lang=" + x.doc_lang);
    tab.done = async () => { for (let i = 0; i < 400; i++) { const j = await tab.ai(); if (j && ["done", "error", "cancelled"].includes(j.status)) return j; await sleep(25); } throw new Error("timeout: tab job"); };
    tab.fire = fire; tab.web = window.SORIGUL_WEB; tab.window = window;
    tab.press = (text) => { const all = (x) => [x].concat(...(x.kids || []).map(all)), b = all(document.body).filter((x) => x.onclick && x.textContent === text); if (b.length) b[0].onclick(); return b.length; };
    tab.see = (on) => { document.visibilityState = on ? "visible" : "hidden"; document.hidden = !on; fire("document", "visibilitychange"); };
    tab.post = async (url, body) => { const r = await window.fetch(url, { method: "POST", body: JSON.stringify(body || {}), headers: { "Content-Type": "application/json" } }); return { code: r.status, json: await r.json() }; };
    tab.file = (name) => { const f = OLD_DB + "/" + name; return tab.py.FS.analyzePath(f).exists ? new TextDecoder().decode(tab.py.FS.readFile(f)) : null; };
    tab.kill = () => { tab.dead = true; br.idb.dbs.forEach((db) => br.idb._pump(db)); [...br.held].forEach(([name, who]) => { if (who === tab) br.held.delete(name); }); if (br.turn && br.turn.tab === tab) br.next(); };
    tab.first = tab.docs();     // 화면이 열리자마자 묻는 것
    tab.first.catch(() => {});  // 시작하지 못한 탭
    await window.SORIGUL_WEB.ready;
    return tab;
  }
  const ALL = { rid: RID, kinds: ["summary", "minutes", "tasks"], model: TAG, form: "meeting", doc_lang: "ko" };
  const onDisk = (br, name) => br.disk.has(name) ? JSON.parse(new TextDecoder().decode(br.disk.get(name))) : null;
  const saved = (br, n = 1) => until(() => ((onDisk(br, RID + ".json").notes_part || {}).parts || []).length === n, "tabs: " + n + " pieces are stored");
  const mark = (br) => JSON.parse(br.ls.get("sorigul.web.ai_inflight") || "null");

  // 시작할 때 부품을 받아 오지 못하면 쉬었다가 다시 받아 본다
  {
    const b1 = browser(), t = await open(b1, { pulls: 2 });
    ok(t.pulls.join() === "0,1,2" && (await t.send("GET", "/api/state")).code === 200 && t.logs.filter((l) => /the runtime did not come/.test(l)).length === 2, "tabs: a failed download of the runtime is asked for again, with a new address each time: " + t.pulls.join());
    t.kill();
    const b2 = browser(); let err = null;
    try { await open(b2, { pulls: 99 }); } catch (e) { err = e; }
    ok(err && /Failed to fetch/.test(err.message) && b2.tabs[0].pulls.join() === "0,1,2,3,4,5", "tabs: after the last wait it gives up and says so: " + (b2.tabs[0].pulls || []).join());
    b2.tabs[0].kill();
    const b3 = browser(); err = null;
    try { await open(b3, { pulls: 99, why: "WebAssembly is not there" }); } catch (e) { err = e; }
    ok(err && b3.tabs[0].pulls.join() === "0", "tabs: a failure that is not about the network is not asked for again: " + (b3.tabs[0].pulls || []).join());
    b3.tabs[0].kill();
  }

  // 탭을 닫았거나 브라우저가 꺼졌을 때, 그리고 탭이 둘일 때
  let br = browser(), a = await open(br, { left: 1 });
  ok((await a.first).length === 0 && (await a.start(ALL)).code === 200, "tabs: a long job starts");
  await saved(br);
  const note = onDisk(br, DOCS_NOTE).jobs[0];
  ok(note.rid === RID && (await a.docs()).length === 0 && br.held.size === 1, "tabs: the note is in browser storage, and the tab holds a lock");
  let b = await open(br, { discarded: true });
  ok(b.py.FS.analyzePath("/sorigul/기록/" + DOCS_NOTE).exists && (await b.first).length === 0 && (await b.docs()).length === 0, "tabs: a second tab does not offer what the first one is still making");
  let r = await b.start(ALL);
  ok(r.code === 409 && r.json.error.includes("다른 탭") && b.chats.length === 0 && await b.ai() === null, "tabs: nor does it start a second copy, by hand or by itself: " + r.code);
  ok((mark(br) || {}).rid === RID, "tabs: the mark of the running tab is left alone");
  a.kill();
  let x = (await b.docs())[0];
  ok(x && x.id === note.id && x.done === 1 && x.total >= 6 && x.title === "긴 시안 회의" && x.kinds.length === 3, "tabs: offered once the running tab is gone: " + JSON.stringify(x));
  let c = await open(br, { left: 1 });
  x = (await c.first)[0];
  ok(x && x.done === 1 && await c.ai() === null && c.chats.length === 0, "tabs: after a crash the next visit asks and starts nothing by itself");
  ok((await c.start(x)).code === 200, "tabs: continued");
  await until(() => c.chats.length === 2, "tabs: continuing");
  ok(c.chats[0] === a.chats[1] && !c.chats.includes(a.chats[0]), "tabs: goes on with the next piece");
  ok((await b.docs()).length === 0 && (await b.start(ALL)).code === 409, "tabs: hidden in the other tab again while it is being continued");
  await saved(br, 2);
  c.kill();
  x = await b.docs();
  ok(x.length === 1 && x[0].id !== note.id && x[0].done === 2, "tabs: the old note is over for good, and the other tab, which reads what was saved since, offers the new one: " + JSON.stringify(x));
  c = await open(br);
  x = (await c.first)[0];
  ok(x && x.done === 2 && (await c.start(x)).code === 200 && (await c.done()).status === "done", "tabs: cut off twice, finished on the third visit");
  await until(() => !br.disk.has(DOCS_NOTE) && onDisk(br, RID + ".json").docs.tasks, "tabs: finished work is stored");
  ok((await c.docs()).length === 0 && (await b.docs()).length === 0 && br.held.size === 0 && mark(br) === null, "tabs: nothing is offered anywhere after the end, and the lock is free");
  ok((await b.start(Object.assign({}, ALL, { kinds: ["summary"] }))).code === 200 && (await b.done()).status === "done", "tabs: the other tab can make documents again");
  // 받아쓴 뒤 저절로 시작한 일(요청을 거치지 않음)도 자리를 잡는다. 멈추면 묻지 않는다
  await b.send("POST", "/api/ai/reset"); b.left = 0;
  b.py.runPython("import sorigul as S\nS._ai_job = S.AiJob('" + RID + "', ['summary'], '" + TAG + "')\nS.threading.Thread(target=S.run_ai_job, args=(S._ai_job,)).start()");
  await until(() => br.held.size === 1, "tabs: lock of a job that started by itself");
  ok((await c.start(ALL)).code === 409, "tabs: a job that started by itself holds the lock too");
  await b.send("POST", "/api/ai/cancel");
  await until(() => br.held.size === 0, "tabs: cancelled", 9000);
  ok((await b.docs()).length === 0 && (await b.done()).status === "cancelled", "tabs: a cancelled job is not offered");
  await until(() => !br.disk.has(DOCS_NOTE), "tabs: cancelled note is gone from storage");
  {      // 화면과 똑같이 fetch 로: 여러 기록에 한꺼번에 한 일은 저장소에 남고, zip 은 화면이 Blob 으로 만들 바이트 그대로 온다
    const body = (o) => ({ method: "POST", cache: "no-store", body: JSON.stringify(o), headers: { "Content-Type": "application/json" } });
    const hit = await (await b.fetch("/api/records/find?q=" + encodeURIComponent("긴 시안"))).json();
    ok(hit.results.length === 1 && hit.results[0].id === RID, "fetch: find goes through backend.js");
    ok((await (await b.fetch("/api/records/batch", body({ action: "star", star: true, ids: [RID] }))).json()).ok, "fetch: batch goes through backend.js");
    await until(() => onDisk(br, RID + ".json").star === true, "fetch: batch change reaches browser storage");
    const res = await b.fetch("/api/records/zip", body({ ids: [RID] })), bytes = new Uint8Array(await res.arrayBuffer());
    ok(res.ok && res.headers.get("Content-Type") === "application/zip" && bytes[0] === 0x50 && bytes[1] === 0x4b, "fetch: zip comes back as a zip (" + bytes.length + " bytes)");
    b.py.FS.writeFile("/tmp/fetched.zip", bytes);
    ok(b.py.runPython("import zipfile, sorigul\nz = zipfile.ZipFile('/tmp/fetched.zip')\nz.testzip() is None and z.namelist()[0] == '긴 시안 회의_스크립트.txt' and z.read(z.namelist()[0]).decode('utf-8-sig').replace('\\r\\n', '\\n') == sorigul.load_record('" + RID + "')['script']"),
      "fetch: the bytes of the zip are intact");
    const no = await b.fetch("/api/records/zip", body({ ids: [] }));
    ok(no.status === 400 && (await no.json()).error === "기록을 먼저 골라 주세요.", "fetch: a refusal is still JSON");
  }
  b.kill(); c.kill();

  // 브라우저가 탭을 재웠다가 다시 열었을 때: 예전처럼 알아서 다시 시작하고, 묻지 않는다
  br = browser(); a = await open(br, { left: 1 });
  await a.start(ALL); await saved(br);
  a.kill();
  b = await open(br, { discarded: true, left: 1 });
  ok((await b.first).length === 0, "sleep: not offered while the tab decides and starts by itself");
  await until(() => b.chats.length === 2, "sleep: running again");
  const j = await b.ai();
  ok(j.rid === RID && j.kinds.length === 3 && j.model === TAG && b.chats[0] === a.chats[1] && (await b.docs()).length === 0, "sleep: the job was started again by itself from the next piece, no offer");
  ok(JSON.parse(br.ls.get("sorigul.web.resumes")).length === 1, "sleep: counted");
  await saved(br, 2);
  b.kill();
  // 한 시간에 세 번을 넘기면 스스로 다시 시작하지 않는다: 그때는 묻는다
  br.ls.set("sorigul.web.resumes", JSON.stringify([Date.now(), Date.now(), Date.now()]));
  c = await open(br, { discarded: true });
  x = (await c.first)[0];
  ok(x && x.done === 2 && await c.ai() === null && mark(br) === null, "sleep: asks instead when it has restarted too often");
  await c.send("POST", "/api/unfinished/docs/drop?id=" + x.id);
  await until(() => !br.disk.has(DOCS_NOTE), "sleep: dropped");
  ok((await c.docs()).length === 0, "sleep: dropped for good");
  c.kill();

  // 잠금이 없는 브라우저: 만들던 탭이 살아 있다는 표시가 2분 넘게 오래됐을 때만 묻는다
  br = browser(false); a = await open(br, { left: 1 });
  await a.start(ALL); await saved(br);
  b = await open(br);
  ok((await b.first).length === 0 && JSON.parse(br.ls.get("sorigul.web.docs_beat"))[RID] > Date.now() - 60000, "no locks: hidden while the other tab was alive a moment ago");
  a.kill(); b.skew = 200000;
  x = (await b.docs())[0];
  ok(x && x.done === 1, "no locks: offered when the sign of life is old");
  ok((await b.start(x)).code === 200 && (await b.done()).status === "done" && !JSON.parse(br.ls.get("sorigul.web.docs_beat"))[RID] && (await b.docs()).length === 0, "no locks: continued to the end");
  b.kill();

  // 쉬게 둔 구글 모델: 만드는 도중에 새로 고쳐도 남고, 키를 바꾸면 다른 탭에서도 지워진다
  {
    const NOTE = "_cloud_rest.json", key = (t, k) => t.fetch("/api/cloud/key", { method: "POST", body: JSON.stringify({ key: k }), headers: { "Content-Type": "application/json" } }), rests = (t) => t.py.runPython("import sorigul\n','.join(sorigul.cloud_rests())");
    br = browser(); a = await open(br); await key(a, "test-key-0123456789");
    a.py.runPython("import sorigul\nsorigul.cloud_rest('gemini-3.8-flash', 600, 'test-key-0123456789')");
    await until(() => br.disk.has(NOTE), "resting models reach browser storage by themselves");
    a.kill(); b = await open(br); c = await open(br);
    ok(rests(b) === "gemini-3.8-flash" && !new TextDecoder().decode(br.disk.get(NOTE)).includes("test-key"), "resting models: known in a new tab, without the key");
    ok((await key(b, "test-key-9876543210")).ok, "resting models: another key");
    await until(() => !br.disk.has(NOTE), "resting models are gone from storage");
    await c.send("GET", "/api/settings");
    ok(rests(b) === "" && rests(c) === "", "resting models: another key starts afresh in every tab");
    b.kill(); c.kill();
  }

  // 다시 받아쓰기: 화면은 소리를 보내지 않고, backend.js 가 저장소에서 꺼내 받아쓰는 일꾼에 넘긴다
  {
    const kept = JSON.stringify(Object.assign(JSON.parse(record), { audio: RID + ".m4a", lang: "ko", quality: "accurate" }));
    const sound = new Blob([new Uint8Array(3000)]);
    br = browser();
    br.disk.set(RID + ".json", new TextEncoder().encode(kept)); br.disk.set(RID + ".m4a", new Uint8Array(0));
    br.audio = new Map([[RID, { blob: sound, name: "가.m4a" }]]);
    const job = async (t) => (await t.send("GET", "/api/state")).json.job, URL_ = "/api/start?name=x&lang=de&quality=fast&vocab=0&auto=none&again=" + RID;
    const end = async (t) => { for (let i = 0; i < 400; i++) { const j = await job(t); if (j && ["done", "error", "cancelled"].includes(j.status)) return j; await sleep(25); } throw new Error("timeout: again"); };
    a = await open(br);
    r = await a.send("POST", URL_);
    ok(r.code === 200, "again (tab): starts without sending the sound: " + JSON.stringify(r.json));
    let j1 = await end(a);
    ok(j1.status === "done" && a.heard.length === 1 && a.heard[0].language === "de" && a.heard[0].n === 48000, "again (tab): the kept sound went to the worker: " + JSON.stringify([j1.status, j1.error, a.heard]));
    await until(() => /Neue Pflanzen/.test(onDisk(br, RID + ".json").script), "again (tab): stored");
    ok(onDisk(br, RID + ".json").segments[0].lp === -0.4, "again (tab): the worker's score is stored with the piece: " + JSON.stringify(onDisk(br, RID + ".json").segments));
    ok(onDisk(br, RID + ".json").prev.script === LONG && br.audio.size === 1 && br.audio.get(RID).blob === sound && !JSON.parse(br.ls.get("sorigul.web.job_inflight") || "null"), "again (tab): old script kept, sound untouched, no mark left");
    await a.send("POST", "/api/reset");
    ok((await a.send("POST", URL_.replace(RID, "20260101-000000-aaaaaa"))).code === 404, "again (tab): an unknown record is a 404");
    a.kill();
    // 탭이 잠들었다 깨면 기록의 소리로 처음부터 다시 받아쓴다. 그동안 기록은 그대로다
    br.disk.set(RID + ".json", new TextEncoder().encode(kept));
    a = await open(br, { mute: true });
    await a.send("POST", URL_);
    await until(() => a.heard.length === 1, "again (sleep): running");
    const mk = JSON.parse(br.ls.get("sorigul.web.job_inflight"));
    ok(/&again=/.test(mk.q) && br.audio.size === 1, "again (sleep): only a mark is left, the sound is not stored a second time");
    a.kill();
    b = await open(br, { discarded: true });
    ok(onDisk(br, RID + ".json").script === LONG, "again (sleep): the record is as it was");
    await until(() => b.heard.length === 1, "again (sleep): started again by itself");
    ok((await end(b)).status === "done" && b.heard[0].language === "de", "again (sleep): finished with the same choices");
    await b.send("POST", "/api/reset");
    // 브라우저가 소리를 지웠으면 시작하지 않는다
    br.audio.clear();
    r = await b.send("POST", URL_);
    ok(r.code === 400 && /찾지 못해서/.test(r.json.error) && await job(b) === null, "again (tab): refused when the browser has lost the sound");
    b.kill();
  }

  // ---- 탭이 여럿일 때의 기록 저장. 저장소는 늘 예전 모양(진짜 IDBFS 가 적은 것)에서 시작하고, 남은 것은 새로 연 탭에서 본다.
  {
    const A = "20261226-110000-aaaaaa", B = "20261226-120000-bbbbbb", C = "20261226-130000-cccccc", T0 = Date.now() - 3600000;
    const J = JSON.stringify, enc = encodeURIComponent;
    const make = (id, title, more) => J(Object.assign({ id, title, filename: "가.m4a", created: T0 / 1000, date: "2026-12-26", people: "", duration: 60, script: "[00:00] 화분을 옮겨요.\n\n[00:30] 물은 월요일에 줘요.",
      segments: [{ start: 0, end: 5, text: "화분을 옮겨요." }, { start: 30, end: 35, text: "물은 월요일에 줘요." }], docs: {}, folder: "", star: false, memo: "", audio: "" }, more));
    // 예전 판의 탭 하나: 진짜 IDBFS 로 읽고, save 하면 메모리에 있는 것을 통째로 적는다
    const oldTab = async (br) => {
      const p = await loadPyodide(), sync = (up) => new Promise((res, rej) => p.FS.syncfs(up, (e) => (e ? rej(e) : res())));
      globalThis.indexedDB = br.idb.factory({});
      p.FS.mkdirTree(OLD_DB); p.FS.mount(p.FS.filesystems.IDBFS, {}, OLD_DB); await sync(true);
      return { write(name, text, t) { p.FS.writeFile(OLD_DB + "/" + name, text); if (t) p.FS.utime(OLD_DB + "/" + name, t, t); }, remove: (name) => p.FS.unlink(OLD_DB + "/" + name), save: () => sync(false) };
    };
    const oldStore = (br) => { const db = br.idb.dbs.get(OLD_DB); return db ? [...db.stores.get("FILE_DATA").data.keys()].map((k) => k.slice(OLD_DB.length + 1)).sort() : []; };
    const start = async (files, o) => {
      const br = Object.assign(browser(), o); br.idb.dbs.delete(FILES);      // 새 저장소는 아직 없다
      const old = await oldTab(br);
      Object.keys(files).forEach((n) => old.write(n, files[n], T0)); await old.save();
      return { br, old };
    };
    const look = async (br, f) => { const t = await open(br, { deaf: true }), out = await f(t); t.kill(); return out; };      // 새로 연 탭에서 본다
    const get = async (t, id) => (await t.send("GET", "/api/record?id=" + id)).json;
    const list = async (t) => (await t.send("GET", "/api/records")).json;
    const save = (t, id, o) => t.post("/api/record/save?id=" + id, o);
    const calm = () => sleep(400);        // 미뤄 둔 저장과 알림이 모두 끝날 때까지
    const three = () => ({ [A + ".json"]: make(A, "가 회의"), [B + ".json"]: make(B, "나 회의"), "_folders.json": J({ folders: ["화분"] }) });

    // ---- 예전 판(OLD_BUILD)이 어딘가에서 계속 돌 때: 낡은 탭, 휴대폰 앱에 든 예전 웹판, 되돌림. 새 판의 것은 아무것도 다치지 않아야 한다
    const oldSnap = (br) => { const db = br.idb.dbs.get(OLD_DB); return db ? J([...db.stores.get("FILE_DATA").data].map(([k, v]) => [k, v.timestamp && new Date(v.timestamp).getTime(), v.mode, v.contents && Buffer.from(v.contents).toString("base64")]).sort()) : ""; };
    const bytesOf = async (map) => { const out = {}; for (const [k, v] of map || []) out[k] = Buffer.from(await v.blob.arrayBuffer()).toString("base64"); return out; };
    const head = (br) => { const db = br.idb.dbs.get(FILES); return (db && db.stores.get("meta").data.get("#")) || {}; };
    const text = (br, n) => br.disk.has(n) ? new TextDecoder().decode(br.disk.get(n)) : null;
    const tone = (seed, n = 5000) => new Blob([Uint8Array.from({ length: n }, (_, i) => (i * seed + (i >> 3)) & 255)], { type: "audio/webm" });
    const tell = (t) => (t.web.notices ? t.web.notices() : {});
    const D = "20261224-090000-dddddd";
    // 진짜 쓰는 것처럼 채운 예전 저장소: 녹음이 딸린 기록 둘, 소리 없는 기록, 휴지통의 기록, 그리고 함께 쓰는 파일 모두
    const full = async (o) => {
      const files = Object.assign(three(), { [A + ".json"]: make(A, "가 회의", { audio: A + ".m4a", folder: "화분" }), [A + ".m4a"]: "", [D + ".json"]: make(D, "라 회의", { audio: D + ".webm", folder: "화분" }), [D + ".webm"]: "",
        [C + ".trash.json"]: make(C, "버린 회의", { audio: C + ".m4a", trashed: Date.now() / 1000 - 86400 }), [C + ".m4a"]: "",
        "_settings.json": J({ cloud_key: "test-key-0123456789", doc_lang: "en", ai_title: false, minutes_style: "# 회의록\n- 안건" }), "_vocab.json": J({ words: ["달빛보드", "화분"] }),
        "_people.json": J({ people: [{ id: "p1", name: "김하늘", org: "달빛", email: "", memo: "" }] }), "_askall.json": J({ items: [] }), "_events.json": J({ events: [] }), "_voices.json": J({ voices: [] }) });
      const s = await start(files, o);
      s.files = files; s.names = Object.keys(files).sort();
      s.br.oldAudio = new Map([[A, { blob: tone(3), name: "가.m4a" }], [D, { blob: tone(7, 9000), name: "라.webm" }], [C, { blob: tone(11, 700), name: "다.m4a" }], ["__inflight__", { blob: tone(5, 100), name: "x" }]]);
      s.sound = await bytesOf(s.br.oldAudio); delete s.sound.__inflight__;
      return s;
    };
    const settled = (br) => until(() => head(br).moved && head(br).moved.sounds, "old build: files and sounds are moved", 20000);
    const rec1 = async (t, title, blob) => {      // 새로 녹음한 것 하나
      ok((await t.fetch("/api/start?name=" + enc(title) + ".webm&lang=de&quality=fast&vocab=0&auto=none", { method: "POST", body: blob })).status === 200, title + ": starts");
      let j; for (let i = 0; i < 400; i++) { j = (await t.send("GET", "/api/state")).json.job; if (j && ["done", "error", "cancelled"].includes(j.status)) break; await sleep(20); }
      ok(j.status === "done", title + ": transcribed: " + J([j.status, j.error])); await t.send("POST", "/api/reset"); await calm();
      return j.record_id;
    };
    const run_old = {
      // 되돌림이나 낡은 페이지: 옮긴 뒤에 예전 판이 새로 열려서 지우고, 비우고, 고치고, 설정을 바꾼다
      async after() {
        const { br, files, names, sound } = await full();
        const was = oldSnap(br);
        let a = await open(br); await settled(br);
        ok(J(br.disk.names()) === J(names) && names.every((n) => text(br, n) === files[n]), "old build: every file is moved, letter for letter");
        ok(isDeepStrictEqual(await bytesOf(br.audio), sound), "old build: every kept sound is copied, byte for byte: " + J(Object.keys(await bytesOf(br.audio))));
        ok(head(br).moved.files === names.length && head(br).moved.sounds.n === 3 && head(br).moved.sounds.bytes === 14700, "old build: the finished marker counts what was moved: " + J(head(br).moved));
        const N = await rec1(a, "새 녹음", tone(13, 4000)), bytesN = Buffer.from(await br.audio.get(N).blob.arrayBuffer()).toString("base64");
        ok(!br.oldAudio.has(N), "old build: a new recording is not in the old sound store, where the old build could delete it");
        await save(a, B, { memo: "새 판에서 적은 메모" }); await calm(); a.kill();
        a = await open(br); await calm();
        ok(oldSnap(br) === was && br.oldAudio.size === 4, "old build: the old store is left exactly as it was, also after the second visit");
        ok(!tell(a).old && !tell(a).storage, "old build: nothing to tell yet: " + J(tell(a))); a.kill();
        const mine = {}; br.disk.names().forEach((n) => { mine[n] = text(br, n); });

        // 예전 판이 새로 열린다. 예전 저장소가 그대로라 예전 기록이 모두 보인다
        let old = await open(br, { old: true });
        ok((await list(old)).records.map((x) => x.id).sort().join() === [D, A, B].sort().join() && (await list(old)).trash === 1, "old build: it still opens with the records it had");
        await old.post("/api/record/delete?id=" + A); await old.post("/api/record/delete?id=" + D + "&forever=1"); await old.post("/api/trash/empty"); await calm();
        await old.post("/api/settings", { ai_title: true }); await old.post("/api/vocab", { words: ["딴 낱말"] }); await old.post("/api/folders", { folders: [] }); await old.post("/api/cloud/key", { key: "" });
        await save(old, B, { memo: "예전 판에서 적은 메모" }); await sleep(900); old.kill();
        ok(!br.oldAudio.has(A) && !br.oldAudio.has(C) && !br.oldAudio.has(D) && oldSnap(br) !== was, "old build: it has deleted sounds and changed its own store: " + J([...br.oldAudio.keys()]));

        a = await open(br); await calm();
        ok(J(br.disk.names()) === J(Object.keys(mine).sort()) && Object.keys(mine).every((n) => text(br, n) === mine[n]), "old build: records, settings with the cloud key, folders, words, people, conversations, events and voices are all as the new build left them: " +
          J(Object.keys(mine).filter((n) => text(br, n) !== mine[n])));
        ok((await a.send("GET", "/api/settings")).json.cloud.has_key && (await a.send("GET", "/api/folders")).json.folders.join() === "화분" && (await get(a, A)).folder === "화분" && (await get(a, B)).memo === "새 판에서 적은 메모", "old build: and they are what the app shows");
        ok(isDeepStrictEqual(await bytesOf(br.audio), Object.assign({}, sound, { [N]: bytesN })), "old build: every kept sound is still there, byte for byte, the new recording's too");
        await until(() => tell(a).old, "old build: the notice");
        ok(/예전 소리글 페이지/.test(tell(a).old) && /옮겨지지 않아요/.test(tell(a).old), "old build: says once that changes made there are not carried over: " + tell(a).old);
        a.web.closeNotice("old"); a.kill();
        a = await open(br); await calm();
        ok(!tell(a).old, "old build: only once"); a.kill();
        old = await open(br, { old: true }); await save(old, B, { memo: "또 고침" }); await sleep(900); old.kill();
        a = await open(br); await until(() => tell(a).old, "old build: again after new changes there");
        ok((await get(a, B)).memo === "새 판에서 적은 메모", "old build: later changes are not taken either");
        a.web.closeNotice("old"); a.kill();
        // (b) 예전 판이 비운 저장소에 새로 적은, 설정 하나뿐인 파일도 가져오지 않는다. 파일이 아무리 새 것이어도
        const raw = await oldTab(br); raw.write("_settings.json", J({ theme: "dark" })); raw.write("_folders.json", J({ folders: ["딴 폴더"] })); raw.write("20270101-000000-ffffff.json", make("20270101-000000-ffffff", "예전 판의 새 기록")); await raw.save();
        a = await open(br); await calm();
        ok(text(br, "_settings.json") === mine["_settings.json"] && text(br, "_folders.json") === mine["_folders.json"] && !br.disk.has("20270101-000000-ffffff.json"), "old build: a newer file there is never taken, neither lists nor records"); a.kill();
      },
      // 새 판이 올라오는 동안 열려 있던 낡은 탭
      async during() {
        const { br, sound } = await full();
        const old = await open(br, { old: true });
        const a = await open(br); await settled(br);
        const N = await rec1(a, "새 녹음", tone(17, 3000)); await save(a, A, { memo: "새 글" });
        const made = (await a.post("/api/doc/start", { name: "새 문서", pages: [{ n: 1, text: "새로 넣은 글이에요." }] })).json.id; await calm();
        ok(!tell(a).old, "old tab: open, but nothing was changed there yet");
        await old.post("/api/record/delete?id=" + B); await old.post("/api/trash/empty"); await save(old, A, { memo: "낡은 탭의 글" }); await old.post("/api/settings", { theme: "dark" }); await sleep(900);
        a.see(true); await until(() => tell(a).old, "old tab: noticed while both are open");
        ok(J(Object.keys(await bytesOf(br.audio)).sort()) === J([A, C, D, N].sort()) && (await bytesOf(br.audio))[A] === sound[A], "old tab: trashing there deletes no sound here: " + J([...br.audio.keys()]));
        const r = await look(br, async (t) => [(await get(t, A)).memo, (await get(t, B)).title, (await get(t, made)).title, (await get(t, N)).has_audio, (await t.send("GET", "/api/settings")).json.cloud.has_key]);
        ok(J(r) === J(["새 글", "나 회의", "새 문서", true, true]), "old tab: and replaces or removes no record here: " + J(r));
        old.kill(); a.kill();
        // 예전 판이 막 열린 것도 안다 (하던 일의 표시를 "null" 로 적는 것은 예전 판뿐이다)
        const b = await open(br); await calm(); b.web.closeNotice("old"); b.kill();
        const s2 = await full(), c = await open(s2.br); await settled(s2.br);
        const o2 = await open(s2.br, { old: true }); await until(() => tell(c).old, "old tab: noticed as soon as it opens"); o2.kill(); c.kill();
      },
      // 옮기는 도중에 탭이 닫히거나 자리가 모자랄 때: 예전 것은 그대로, 다음에 열면 끝까지
      async cut() {
        for (const steps of [3, 12, 30, 60, 120]) {
          const { br, names, files, sound } = await full(), was = oldSnap(br), opening = open(br).catch(() => {});
          await until(() => br.idb.dbs.has(FILES), "cut: opened"); for (let i = 0; i < steps; i++) await new Promise((res) => setImmediate(res));
          br.tabs[0].kill(); await Promise.race([opening, sleep(50)]);
          const half = br.disk.names().length;
          ok((half === 0 || half === names.length) && oldSnap(br) === was, "cut (" + steps + "): the copy is there whole or not at all, and the old store untouched: " + half);
          const a = await open(br); await settled(br);
          ok(J(br.disk.names()) === J(names) && names.every((n) => text(br, n) === files[n]) && isDeepStrictEqual(await bytesOf(br.audio), sound) && oldSnap(br) === was, "cut (" + steps + "): the next visit finishes it"); a.kill();
        }
        // 다 옮겼다는 표시를 적기 전에 끊기면, 그사이 예전 탭에서 고친 것까지 옮긴다 (아직 새 판에서 고치지 않은 것만)
        {
          const { br, files, old } = await full();
          let a = await open(br); await settled(br); await save(a, B, { memo: "새 판의 글" }); await calm(); a.kill();
          const m = br.idb.dbs.get(FILES).stores.get("meta").data; m.set("#", { rev: m.get("#").rev }); m.set(A + ".json", Object.assign({}, m.get(A + ".json"), { old: true }));
          old.write(A + ".json", files[A + ".json"].replace("가 회의", "가 회의 (고침)")); old.write(B + ".json", files[B + ".json"].replace("나 회의", "딴 제목")); await old.save();
          a = await open(br); await settled(br);
          ok((await get(a, A)).title === "가 회의 (고침)" && (await get(a, B)).memo === "새 판의 글" && (await get(a, B)).title === "나 회의", "cut before the marker: untouched copies follow the old store, what was edited here stays"); a.kill();
        }
        // 옮긴 것을 다시 읽어 보니 다르면: 다시 옮기고, 그래도 다르면 표시를 적지 않는다
        {
          const { br, files } = await full(), put = br.idb.dbs, spoil = (on) => { br.idb.refuse = (store, k, v) => { if (on && store === "data" && k === B + ".json") { v[3] ^= 1; } return false; }; };
          spoil(true); let a = await open(br); await calm();
          ok(!head(br).moved && a.file(B + ".json") === files[B + ".json"], "spoiled copy: no marker, and the page works from the old store: " + J(head(br))); a.kill();
          spoil(false); a = await open(br); await settled(br);
          ok(text(br, B + ".json") === files[B + ".json"], "spoiled copy: put right on the next visit"); a.kill(); void put;
        }
        // 자리가 모자라 하나도 옮기지 못할 때: 예전 것으로 돌아가고, 작은 고침은 저장되고, 지운 것은 되살아나지 않는다
        for (const how of ["refuse", "full"]) {
          const { br, names, files, sound } = await full(), was = oldSnap(br);
          if (how === "refuse") br.idb.refuse = (store, k) => store === "data" && k === A + ".json";
          else br.idb.full = (tx) => tx.view.get("data") && tx.view.get("data").has(A + ".json");
          let a = await open(br); await calm();
          ok((await list(a)).records.length === 3 && oldSnap(br) === was && !head(br).moved && /예전 기록을 새 자리에 저장하지 못했어요/.test(tell(a).storage || ""), "no room (" + how + "): runs from the old store and says so: " + J(tell(a)));
          await save(a, B, { memo: "자리가 없을 때 적음" }); await a.post("/api/record/delete?id=" + D + "&forever=1"); await calm();
          ok(J(br.disk.names()) === J([B + ".json"]) && JSON.parse(text(br, B + ".json")).memo === "자리가 없을 때 적음", "no room (" + how + "): a small edit still lands: " + br.disk.names()); a.kill();
          a = await open(br); await calm();
          ok((await get(a, B)).memo === "자리가 없을 때 적음" && (await a.send("GET", "/api/record?id=" + D)).code === 404 && (await list(a)).records.length === 2, "no room (" + how + "): the next visit has the edit, and the destroyed record stays away"); a.kill();
          br.idb.refuse = br.idb.full = null; a = await open(br); await settled(br); await calm();
          const left = names.filter((n) => !n.startsWith(D));
          ok(J(br.disk.names()) === J(left) && left.every((n) => n === B + ".json" || text(br, n) === files[n]) && !tell(a).storage && oldSnap(br) === was, "no room (" + how + "): finished once there is room: " + br.disk.names());
          delete sound[D]; ok(isDeepStrictEqual(await bytesOf(br.audio), sound), "no room (" + how + "): sounds follow, not the destroyed record's"); a.kill();
        }
        // 소리를 옮기다가 자리가 모자랄 때, 끊길 때, 남은 자리가 적을 때: 남은 것은 예전 데이터베이스에서 읽는다
        for (const how of ["quota", "killed", "spare"]) {
          const { br, sound } = await full();
          if (how === "quota") br.sounds.refuse = (store, k) => k === C;
          if (how === "killed") br.sounds.full = () => { br.tabs[0].kill(); return true; };
          if (how === "spare") br.estimate = () => ({ quota: 200e6, usage: 150e6 });
          let a = await open(br).catch(() => null); await sleep(700);
          const n = br.audio ? br.audio.size : 0;
          ok(head(br).moved && !head(br).moved.sounds && n < 3 && br.oldAudio.size === 4, "sounds (" + how + "): not finished: " + J([n, head(br).moved]));
          if (how !== "killed") {
            ok(!tell(a).storage, "sounds (" + how + "): nothing is lost, so there is no warning");
            for (const id of [A, C, D]) ok(Buffer.from(await (await a.web.sound(id)).blob.arrayBuffer()).toString("base64") === sound[id], "sounds (" + how + "): still played: " + id);
          }
          if (a) a.kill(); br.sounds.refuse = br.sounds.full = br.estimate = null;
          a = await open(br); await settled(br);
          ok(isDeepStrictEqual(await bytesOf(br.audio), sound) && br.oldAudio.size === 4, "sounds (" + how + "): the next visit finishes it"); a.kill();
        }
        // 두 탭이 처음에 함께 열릴 때
        {
          const { br, names, files, sound } = await full(), both = await Promise.all([open(br), open(br)]); await settled(br); await calm();
          ok(names.every((n) => text(br, n) === files[n] && both.every((t) => t.file(n) === files[n])) && isDeepStrictEqual(await bytesOf(br.audio), sound), "two tabs at once: moved once, nothing lost"); both.forEach((t) => t.kill());
        }
      },
      // 예전 데이터베이스가 열리지 않을 때: 다 옮긴 뒤라면 그냥 쓴다. 아직이면 빈 목록을 보이지 않고 멈춘다
      async broken() {
        const { br } = await full();
        br.idb.broken.add(OLD_DB); let t = null;
        await open(br).then((x) => { t = x; }, () => {});
        ok(t === null, "unreadable old store, nothing moved yet: does not start with an empty list"); br.tabs.forEach((x) => x.kill());
        br.idb.broken.clear(); let a = await open(br); await settled(br); a.kill();
        br.idb.broken.add(OLD_DB); br.sounds.broken.add(OLD_AUDIO); a = await open(br); await calm();
        ok((await list(a)).records.length === 3 && !tell(a).storage && !tell(a).old, "unreadable old store after the move: the app starts as always");
        await save(a, B, { memo: "저장됨" }); ok((await look(br, (x) => get(x, B))).memo === "저장됨", "unreadable old store after the move: and saves"); a.kill();
      },
      // 키 지우기: 예전 저장소에 남은 키도 지운다. 그 밖에는 예전 저장소를 고치지 않고, 바뀌었다고 알리지도 않는다
      async key() {
        const { br, files } = await full(), oldSet = () => JSON.parse(new TextDecoder().decode(br.idb.dbs.get(OLD_DB).stores.get("FILE_DATA").data.get(OLD_DB + "/_settings.json").contents));
        let a = await open(br); await settled(br); const was = oldSnap(br);
        ok((await a.post("/api/cloud/key", { key: "test-key-9876543210" })).code === 200, "key: replaced"); await calm();
        ok(oldSnap(br) === was, "key: another key touches nothing there");
        ok((await a.post("/api/cloud/key", { key: "" })).code === 200, "key: removed"); await calm();
        const want = JSON.parse(files["_settings.json"]); delete want.cloud_key;
        ok(J(oldSet()) === J(want) && !oldSnap(br).includes(Buffer.from("test-key").toString("base64").slice(0, 8)), "key: gone from the old store too, the other settings stay: " + J(oldSet())); a.kill();
        a = await open(br); await calm(); ok(!tell(a).old && !(await a.send("GET", "/api/settings")).json.cloud.has_key, "key: and that is not taken for a change by an old page"); a.kill();
        // 그때 예전 저장소가 열리지 않으면 다음에 다시 한다
        const s2 = await full(); a = await open(s2.br); await settled(s2.br); s2.br.idb.broken.add(OLD_DB); await a.post("/api/cloud/key", { key: "" }); await calm(); a.kill(); s2.br.idb.broken.clear();
        ok(oldSnap(s2.br).length > 0, "key: old store could not be opened"); a = await open(s2.br); await calm();
        ok(!new TextDecoder().decode(s2.br.idb.dbs.get(OLD_DB).stores.get("FILE_DATA").data.get(OLD_DB + "/_settings.json").contents).includes("test-key"), "key: tried again on the next visit"); a.kill();
      },
      // 자리가 모자랄 때의 보통 저장: 큰 것 하나에 막히지 않고, 저장하지 못했다고 말하고, 자리가 생기면 저장한다
      async room() {
        for (const how of ["refuse", "full"]) {
          const { br } = await start(three()); const a = await open(br); await calm();
          const big = "x".repeat(6000), tooBig = (v) => v && v.length > 5000;
          if (how === "refuse") br.idb.refuse = (store, k, v) => store === "data" && tooBig(v); else br.idb.full = (tx) => [...((tx.view.get("data") || new Map()).values())].some(tooBig);
          ok(!tell(a).storage && await a.web.stored(A), "room (" + how + "): all is saved at first");
          await save(a, A, { memo: big + "큰 글" }); await calm();
          ok(!(await a.web.stored(A)) && /저장 공간이 모자라서/.test(tell(a).storage || "") && /저장하지 못했어요/.test(tell(a).storage), "room (" + how + "): said so: " + J(tell(a)));
          await save(a, B, { memo: "작은 고침" }); await a.post("/api/folders", { folders: ["화분", "새 폴더"] }); await a.post("/api/record/delete?id=" + B); await a.post("/api/trash/restore?id=" + B); await calm();
          ok(await a.web.stored(B) && await a.web.stored("_folders.json") && !(await a.web.stored(A)), "room (" + how + "): the page can tell what is saved and what is not");
          let r = await look(br, async (t) => [(await get(t, A)).memo, (await get(t, B)).memo, (await t.send("GET", "/api/folders")).json.folders.length, (await list(t)).trash]);
          ok(J(r) === J(["", "작은 고침", 2, 0]), "room (" + how + "): small edits land though the big one cannot: " + J(r));
          a.web.closeNotice("storage"); a.see(false); await calm();
          ok(!tell(a).storage, "room (" + how + "): closed, and not shown again for the same text");
          await save(a, A, { memo: big + "큰 글 둘" }); await calm();
          ok(tell(a).storage, "room (" + how + "): shown again when another edit cannot be saved");
          br.idb.refuse = br.idb.full = null; a.see(false); await calm();
          ok(!tell(a).storage && await a.web.stored(A), "room (" + how + "): cleared once it is saved");
          r = await look(br, async (t) => (await get(t, A)).memo); ok(r === big + "큰 글 둘", "room (" + how + "): and the text is there"); a.kill();
        }
        // 휴지통으로 옮기기는 파일 둘이다: 자리가 모자라 절반만 적히는 일은 없다
        const { br } = await start(three()); const a = await open(br); await calm();
        br.idb.refuse = (store, k) => store === "data" && k.endsWith(".trash.json"); await a.post("/api/record/delete?id=" + A); await calm();
        ok(br.disk.names().includes(A + ".json") && tell(a).storage, "room: a record that could not go to the trash is still there"); br.idb.refuse = null; a.see(false); await calm();
        ok(!br.disk.names().includes(A + ".json") && br.disk.names().includes(A + ".trash.json") && !tell(a).storage, "room: and goes there later"); a.kill();
        // 탭 사이에는 '저장했다'는 말만 오간다: 글도 이름도 키도 없다
        const s2 = await full(); const b = await open(s2.br), c = await open(s2.br); await save(b, A, { memo: "비밀 이야기" }); await b.post("/api/cloud/key", { key: "test-key-9876543210" }); await calm();
        ok(s2.br.said.length > 0 && s2.br.said.every((x) => /^\{("saved":1,)?"v":"20\d{6}[a-z]"\}$/.test(J(x))) && ![...s2.br.ls.values()].some((v) => /비밀|test-key|가 회의/.test(v)), "news: messages between tabs carry nothing but the news: " + J(s2.br.said.slice(0, 3))); b.kill(); c.kill();
      },
      // 마이크로 녹음한 것(live=1)은 받아쓰지 못해도 남는다: 잘 받아쓰거나 버릴 때까지, 몇 개든
      async kept() {
        const { br } = await start(three()); br.audio = new Map();
        const marks = () => [...br.ls.entries()].filter(([k, v]) => /^sorigul\.web\.(job_inflight|kept:)/.test(k) && v !== "null").map(([k, v]) => [k.slice(12), JSON.parse(v)]);
        const stash = () => [...br.audio.keys()].filter(isStash);
        const b64 = async (b) => Buffer.from(await b.arrayBuffer()).toString("base64");
        const go = (t, name, blob, more) => t.fetch("/api/start?name=" + enc(name) + "&lang=de&quality=fast&vocab=0&auto=none" + (more === undefined ? "&live=1" : more), { method: "POST", body: blob });
        const over = async (t) => { for (let i = 0; i < 400; i++) { const j = (await t.send("GET", "/api/state")).json.job; if (j && ["done", "error", "cancelled"].includes(j.status)) return j; await sleep(20); } throw new Error("timeout: job over"); };
        const recs = async (t) => (await t.send("GET", "/api/unfinished")).json.recs, sound = async (t, id) => { const r = await t.fetch("/api/unfinished/sound?id=" + id); return r.ok ? b64(await r.blob()) : r.status; };
        const S = new Map(); let a = await open(br, { session: S }); a.noModel = true;
        ok((await go(a, "첫 녹음.webm", tone(3), "&live=1&memo=" + enc("챙길 것") + "&folder=" + enc("화분"))).status === 200, "kept: starts");
        let j = await over(a), r = await recs(a);
        ok(j.status === "error" && j.kept === true && r.length === 1 && r[0].name === "첫 녹음.webm" && /내려받거나/.test(r[0].why) && r[0].created > 1.7e9, "kept: a recording whose model could not be downloaded is still there, with the reason: " + J([j.status, r]));
        ok(await sound(a, r[0].id) === await b64(tone(3)) && stash().length === 1 && marks().length === 1, "kept: byte for byte, once");
        await a.send("POST", "/api/reset"); a.noModel = false;
        ok((await go(a, "파일.m4a", tone(5), "")).status === 200 && (await over(a)).status === "done", "kept: another transcription in the same tab"); await a.send("POST", "/api/reset"); await calm();
        ok((await recs(a)).length === 1 && stash().length === 1 && await sound(a, r[0].id) === await b64(tone(3)), "kept: leaves it alone"); a.kill();
        const first = r[0].id;
        a = await open(br, { session: S, discarded: true }); await calm();
        ok((await recs(a))[0].id === first && a.heard.length === 0, "kept: still offered on the next visit, and not started by itself");
        // 새로 안 된 것이 생겨도 앞의 것은 그대로다: 새것부터, 저마다의 소리와 크기로. 파일로 넣은 것은 남기지 않는다
        a.noModel = true; await go(a, "둘째 녹음.webm", tone(7)); await over(a); await a.send("POST", "/api/reset"); r = await recs(a);
        ok(r.map((x) => x.name).join() === "둘째 녹음.webm,첫 녹음.webm" && r[1].id === first && stash().length === 2 && marks().length === 2 && await sound(a, first) === await b64(tone(3)) && await sound(a, r[0].id) === await b64(tone(7)), "kept: every one, the newest first, each with its own sound: " + J([r, stash()]));
        ok(r[0].size === tone(7).size && r[1].size === tone(3).size, "kept: and how big it is: " + J(r));
        await go(a, "안 된 파일.m4a", tone(9), ""); j = await over(a); await a.send("POST", "/api/reset"); await calm();
        ok(j.kept === false && (await recs(a)).length === 2 && stash().length === 2, "kept: a file the user still has is not kept");
        // 저장소를 잠깐 읽지 못한 것을 없는 것으로 알고 치우지 않는다
        br.sounds.unread = (_store, k) => k === "kept:" + first; const say = [(await a.send("GET", "/api/unfinished/sound?id=" + first)).code, (await a.send("POST", "/api/unfinished/resume?id=" + first)).code]; br.sounds.unread = null;
        ok(J(say) === "[500,500]" && (await recs(a)).length === 2 && await sound(a, first) === await b64(tone(3)), "kept: a sound that could not be read just now is not taken for gone: " + J([say, await recs(a)]));
        // 다른 탭에서 다시 받아쓰기: 같은 설정으로, 끝나면 기록에 소리가 딸리고 맡아 둔 것은 없어진다
        const b = await open(br, { session: new Map() });
        ok((await b.send("POST", "/api/unfinished/resume?id=" + r[0].id)).code === 200, "kept: tried again from another tab"); j = await over(b); await b.send("POST", "/api/reset"); await calm();
        ok(j.status === "done" && b.heard[0].language === "de" && await b64(br.audio.get(j.record_id).blob) === await b64(tone(7)) && (await recs(b)).map((x) => x.id).join() === first && (await recs(a)).map((x) => x.id).join() === first && stash().join() === "kept:" + first && marks().length === 1, "kept: then it is a record with its sound, and only the other one is left: " + J([j.status, stash(), marks()]));
        ok((await b.send("POST", "/api/unfinished/resume?id=" + r[0].id)).code === 404, "kept: not twice");
        const thrown = await b.send("POST", "/api/unfinished/drop?id=" + first); ok(thrown.code === 200 && J(thrown.json.recs) === "[]" && stash().length === 0 && marks().length === 0, "kept: the other one is thrown away by itself");
        // 멈춘 것도 남는다. 또 안 되면 또 남는다. 버리면 없어진다
        a.noModel = false; a.mute = true; await go(a, "멈춘 녹음.webm", tone(11), "&live=1&folder=" + enc("화분")); await until(() => a.heard.length > 0 && marks().length === 1, "kept: running");
        ok((await recs(a)).length === 0 && (await recs(b)).length === 0, "kept: nothing is offered while it is being transcribed");
        await a.send("POST", "/api/cancel"); j = await over(a); await a.send("POST", "/api/reset"); r = await recs(a);
        ok(j.status === "cancelled" && j.kept && r.length === 1 && r[0].name === "멈춘 녹음.webm", "kept: a stopped one stays too: " + J(r));
        await b.post("/api/folders", { folders: [] }); await calm(); a.mute = false; a.noModel = true;
        ok((await a.send("POST", "/api/unfinished/resume?id=" + r[0].id)).code === 200 && (await over(a)).status === "error", "kept: tried again without its folder, which was deleted, and failed again"); await a.send("POST", "/api/reset"); r = await recs(a);
        ok(r.length === 1 && stash().length === 1 && await sound(a, r[0].id) === await b64(tone(11)), "kept: and is still there");
        ok((await a.send("POST", "/api/unfinished/drop?id=" + r[0].id)).code === 200 && (await recs(a)).length === 0 && stash().length === 0 && marks().length === 0, "kept: thrown away when asked");
        // 받아쓰는 중에 탭이 죽거나 새로 고침하면: 다시 연 탭이 묻는다. 재워졌다 깬 것이면 예전처럼 스스로 다시 시작한다
        a.noModel = false; a.mute = true; await go(a, "끊긴 녹음.webm", tone(13)); await until(() => marks().length === 1 && stash().length === 1, "kept: running again"); a.kill();
        r = await recs(b); ok(r.length === 1 && r[0].name === "끊긴 녹음.webm" && /닫혔/.test(r[0].why), "kept: offered by another tab after a crash: " + J(r));
        const turns = [], ls = br.ls; ls.set = (k, v) => { if (k.includes("web.kept:")) turns.push("적음"); return Map.prototype.set.call(ls, k, v); }; ls.delete = (k) => { if (k.includes("web.kept:")) turns.push("치움"); return Map.prototype.delete.call(ls, k); };
        a = await open(br, { session: S, discarded: true }); ok((await over(a)).status === "done" && (await recs(a)).length === 0, "kept: a tab that slept still goes on by itself"); await a.send("POST", "/api/reset"); await calm(); delete ls.set; delete ls.delete;
        ok(turns.join() === "적음,치움", "kept: its mark stays until it is written again, so that a tab closed in between loses nothing: " + turns);
        a.mute = true; await go(a, "새로 고침.webm", tone(17)); await until(() => marks().length === 1 && stash().length === 1, "kept: running once more"); a.kill();
        a = await open(br, { session: S }); await calm(); r = await recs(a);
        ok(r.length === 1 && r[0].name === "새로 고침.webm" && a.heard.length === 0 && await sound(a, r[0].id) === await b64(tone(17)), "kept: after a reload it asks and starts nothing: " + J(r));
        // 여섯 시간이 지나도 녹음은 치우지 않는다, 몇 개든. 예전 판이 까닭을 적어 둔 하나(크기는 없다)도 그대로 보인다
        br.ls.set("sorigul.web.job_inflight:was1", J({ q: "name=y&live=1", name: "예전 판의 녹음.webm", t: Date.now() - 30 * 86400000, failed: "예전 까닭이에요." })); br.audio.set("__inflight__:was1", { blob: tone(37), name: "예전 판의 녹음.webm", t: Date.now() - 30 * 86400000 });
        br.ls.set("sorigul.web.job_inflight:old1", J({ q: "name=x&live=1", name: "아주 옛 녹음.webm", t: Date.now() - 9 * 3600000 })); br.audio.set("__inflight__:old1", { blob: tone(2), t: Date.now() - 9 * 3600000 });
        br.ls.set("sorigul.web.kept:" + r[0].id, J(Object.assign(JSON.parse(br.ls.get("sorigul.web.kept:" + r[0].id)), { t: Date.now() - 8 * 3600000 })));
        const c = await open(br, { session: new Map() }); await calm();
        let all = await recs(c);
        ok(all.map((x) => x.name).join() === "새로 고침.webm,아주 옛 녹음.webm,예전 판의 녹음.webm" && stash().length === 3 && all[2].why === "예전 까닭이에요." && !("size" in all[2]) && await sound(c, "was1") === await b64(tone(37)) && await sound(c, "old1") === await b64(tone(2)), "kept: every one stays however old, also what the version before left: " + J([all, stash()]));
        for (const x of all) await c.send("POST", "/api/unfinished/drop?id=" + x.id);
        // 표시를 적을 자리(localStorage)가 없었던 마이크 녹음: 소리만 남아 있어도 다음에 여는 탭이 보인다. 파일로 넣은 것이면 예전처럼 치운다
        const nine = Date.now() - 9 * 3600000; br.audio.set("__inflight__:bare1", { blob: tone(41), name: "표시 없는 녹음.webm", t: nine, q: "name=z&live=1" }); br.audio.set("__inflight__:bare2", { blob: tone(43), name: "파일.m4a", t: nine, q: "name=z" });
        const e = await open(br, { session: new Map() }); await calm(); all = await recs(e);
        ok(all.map((x) => x.name + x.size).join() === "표시 없는 녹음.webm" + tone(41).size && stash().join() === "kept:bare1", "kept: a sound without its mark is found again: " + J([all, stash()]));
        await e.send("POST", "/api/unfinished/drop?id=bare1"); e.kill(); c.kill(); b.kill();
        // 자리가 모자라 맡기지도 못하면: 이 탭이 열려 있는 동안 메모리에 있고, 닫으려 하면 브라우저가 묻는다
        br.sounds.refuse = () => true; a.noModel = true; await go(a, "맡기지 못한 녹음.webm", tone(19)); await over(a); await a.send("POST", "/api/reset"); r = await recs(a);
        let asked = 0; a.fire("window", "beforeunload", { preventDefault: () => { asked++; } });
        ok(r.length === 1 && r[0].rest === true && await sound(a, r[0].id) === await b64(tone(19)) && marks().length === 0 && asked === 1, "kept: with no room it is in this tab only, and closing asks first: " + J([r, asked])); const here = r[0].id;
        br.audio.set("__inflight__:old2", { blob: tone(23), t: Date.now() }); br.ls.set("sorigul.web.job_inflight:old2", J({ q: "live=1", name: "앞의 것", t: Date.now(), failed: "" }));
        br.sounds.refuse = () => [...br.audio.keys()].some(isStash); await go(a, "자리가 난 녹음.webm", tone(29)); await over(a); await a.send("POST", "/api/reset"); r = await recs(a);
        ok(r.map((x) => x.name + !!x.rest).sort().join() === ["자리가 난 녹음.webmtrue", "앞의 것false", "맡기지 못한 녹음.webmtrue"].sort().join() && marks().length === 1 && await sound(a, here) === await b64(tone(19)), "kept: with no room nothing before it is thrown away to make some: " + J([r, stash()])); const last = r.find((x) => x.name === "자리가 난 녹음.webm").id;
        await a.send("POST", "/api/unfinished/drop?id=old2"); r = await recs(a);
        ok(r.length === 2 && !r.find((x) => x.id === here).rest && r.find((x) => x.id === last).rest === true && stash().join() === "kept:" + here && marks().length === 1, "kept: one that was thrown away made room for the next: " + J([r, stash()]));
        await a.send("POST", "/api/unfinished/drop?id=" + here); r = await recs(a); asked = 0; a.fire("window", "beforeunload", { preventDefault: () => { asked++; } });
        ok(r.length === 1 && r[0].id === last && !r[0].rest && asked === 0 && marks().length === 1 && await b64(br.audio.get("kept:" + last).blob) === await b64(tone(29)), "kept: stored after all, and then closing asks nothing: " + J([r, stash()]));
        // 표시를 적지 못하면(localStorage 가 가득 참) 저장한 것으로 치지 않는다
        br.sounds.refuse = null; br.lsFull = (k) => /job_inflight|web\.kept:/.test(k); a.noModel = true; await go(a, "표시할 자리가 없는 녹음.webm", tone(47)); await over(a); await a.send("POST", "/api/reset"); r = await recs(a); br.lsFull = null;
        ok(r.length === 2 && r[0].rest === true, "kept: one whose mark could not be written is not taken for stored: " + J(r)); await a.send("POST", "/api/unfinished/drop?id=" + r[0].id); r = await recs(a);
        ok(r.length === 1 && r[0].id === last && stash().length === 1, "kept: thrown away too");
        // 받아쓰기는 됐는데 소리를 보관하지 못하면: 기록은 남고, 소리는 맡아 둔 채로 저장할 수 있다
        br.sounds.refuse = (store, k) => !isStash(k); a.noModel = false; a.mute = false;
        ok((await a.send("POST", "/api/unfinished/resume?id=" + r[0].id)).code === 200, "kept: tried again"); j = await over(a); await a.send("POST", "/api/reset"); await calm(); r = await recs(a);
        ok(j.status === "done" && r.length === 1 && /소리는 저장 공간이 모자라서 보관하지 못했어요/.test(r[0].why) && await sound(a, r[0].id) === await b64(tone(29)) && /녹음 소리를 보관하지 못했어요/.test(tell(a).storage), "kept: a sound that could not go with its record can still be saved: " + J([j.status, r, tell(a)]));
        br.sounds.refuse = null; a.web.closeNotice("storage"); a.see(false); await calm(); ok(!tell(a).storage, "kept: the notice about the sound goes when it is closed"); await a.send("POST", "/api/unfinished/drop?id=" + r[0].id); a.kill();
        // 클라우드 AI로 받아쓰던 것 (구글은 여기서 흉내 낸다): 안 되면 남고, 기기 안에서 하라고 하거나 키를 지웠으면 이 브라우저의 엔진으로
        a = await open(br, { session: S }); a.noModel = false; await a.post("/api/cloud/key", { key: "test-key-0123456789" });
        const sent = [], G = "https://generativelanguage.googleapis.com"; let day = true;
        a.google = async (u, p) => {
          sent.push([p.method, u, p.headers["x-goog-api-key"], p.body && p.body.byteLength]);
          if (u === G + "/upload/v1beta/files") return new Response("", { headers: { "x-goog-upload-url": G + "/upload/v1beta/files?upload_id=1" } });
          if (u.includes("upload_id")) return new Response(J({ file: { name: "files/x1", uri: G + "/v1beta/files/x1", state: "ACTIVE" } }));
          if (p.method === "DELETE") return new Response("{}");
          return day ? new Response(J({ error: { code: 429, message: "limit: 5", details: [{ violations: [{ quotaId: "PerDay" }] }] } }), { status: 429 })
            : new Response(J({ status: "completed", steps: [{ content: [{ text: "구글이 받아쓴 말", annotations: [{ text: "구글이", start_offset: "0.5s", end_offset: "1s", speaker: "spk_1" }] }] }] }));
        };
        const cloudGo = async (name) => { sent.length = 0; await a.fetch("/api/start?name=" + enc(name) + "&lang=ko&quality=cloud&auto=none&live=1", { method: "POST", body: tone(31) }); const x = await over(a); await a.send("POST", "/api/reset"); await calm(); return x; };
        j = await cloudGo("구글 하나.webm"); r = await recs(a);
        ok(j.status === "error" && /무료 한도/.test(j.error) && r.length === 1 && r[0].cloud === true && sent.map((x) => x[0]).join() === "POST,POST,POST,DELETE" && sent[1][2] === undefined && sent[1][3] === 44 + 3 * 32000, "kept (cloud): stays, and says it would go to Google again: " + J([j, r, sent]));
        let n = a.heard.length; sent.length = 0;
        ok((await a.send("POST", "/api/unfinished/resume?id=" + r[0].id + "&device=1")).code === 200, "kept (cloud): on the device when asked"); j = await over(a); await a.send("POST", "/api/reset"); await calm();
        ok(j.status === "done" && j.quality === "cohere" && a.heard.length === n + 1 && sent.length === 0 && (await recs(a)).length === 0, "kept (cloud): with this browser's default, nothing is sent: " + J([j.quality, sent]));
        day = false; j = await cloudGo("구글 둘.webm"); r = (await get(a, j.record_id));
        ok(j.status === "done" && r.engine === "cloud" && /구글이 받아쓴 말/.test(r.script) && a.heard.length === n + 1 && r.has_audio, "kept (cloud): done by Google: " + J([j.status, j.error, r.script]));
        day = true; await cloudGo("구글 셋.webm"); await a.post("/api/cloud/key", { key: "" }); r = await recs(a); sent.length = 0;
        ok(r[0].cloud_gone === true && !r[0].cloud && (await a.send("POST", "/api/unfinished/resume?id=" + r[0].id)).code === 200 && (await over(a)).quality === "cohere" && sent.length === 0, "kept (cloud): without the key it goes on in this browser: " + J(r)); await a.send("POST", "/api/reset"); await calm();
        // 받아쓰는 중에 그만하기: 통신을 끊고, 올린 소리는 지운다
        await a.post("/api/cloud/key", { key: "test-key-0123456789" }); sent.length = 0; const fake = a.google;
        a.google = (u, p) => u.endsWith("/interactions") ? (sent.push(["POST", u]), new Promise((_, no) => p.signal.addEventListener("abort", () => no(new Error("aborted"))))) : fake(u, p);
        await a.fetch("/api/start?name=x.webm&lang=ko&quality=cloud&auto=none", { method: "POST", body: tone(33) }); await until(() => sent.some((x) => x[1].endsWith("/interactions")), "cloud: listening");
        await a.send("POST", "/api/cancel"); ok((await over(a)).status === "cancelled" && sent[sent.length - 1][0] === "DELETE", "cancel (cloud): stops the call, deletes the upload: " + J(sent)); await a.send("POST", "/api/reset"); await calm(); a.kill();
        for (const t of ["구글 하나", "구글 둘", "구글 셋"]) { const id = (await look(br, list)).records.find((x) => x.title === t).id; await look(br, async (b2) => { await b2.post("/api/record/delete?id=" + id + "&forever=1"); await calm(); }); }
        ok((await look(br, list)).records.filter((x) => /녹음$|새로 고침|파일/.test(x.title)).map((x) => x.title).sort().join() === ["파일", "둘째 녹음", "끊긴 녹음", "자리가 난 녹음"].sort().join(), "kept: each finished one is a record: " + J((await look(br, list)).records.map((x) => x.title)));
      },
    };
    for (const k of Object.keys(run_old)) { try { await run_old[k](); } catch (e) { ok(false, "old build (" + k + "): " + (e && e.stack || e)); } }

    // ---- 맨 처음 웹 시험판의 기록 옮기기: 새 저장소에 들어가지 못했으면 다 옮겼다고 적지 않는다. 다음에 다시 옮기고, 두 번 옮기지도 않는다
    try {
      const br = browser(), one = (k, title) => [k, { title, createdAt: T0 + k, duration: 5, language: "ko", segments: [{ start: 0, end: 2, text: title + " 이야기예요." }] }];
      br.ls.delete("sorigul.web.migrated"); br.idb.dbs.delete(FILES);
      br.idb.dbs.set("sorigul-web", { name: "sorigul-web", version: 1, txs: [], conns: [], stores: new Map([["records", { data: new Map([one(1, "첫 시험"), one(2, "둘째 시험")]), indexes: new Set() }]]) });
      const titles = async (t) => (await list(t)).records.map((x) => x.title).sort().join();
      br.idb.refuse = (store, k, v) => store === "data" && new TextDecoder().decode(v).includes("둘째 시험"); let a = await open(br); await calm();
      ok(await titles(a) === "둘째 시험,첫 시험" && br.ls.get("sorigul.web.migrated") === undefined && br.disk.names().length === 1, "first trial: shown, one of them stored, not yet marked as moved: " + J([await titles(a), br.disk.names()])); a.kill();
      br.idb.refuse = null; a = await open(br); await calm();
      ok(await titles(a) === "둘째 시험,첫 시험" && br.ls.get("sorigul.web.migrated") === "true" && !br.ls.has("sorigul.web.migrated_ids") && br.disk.names().length === 2, "first trial: the next visit brings the other one, each once: " + J([await titles(a), br.disk.names()]));
      await a.post("/api/record/delete?id=" + (await list(a)).records[0].id + "&forever=1"); await calm(); a.kill();
      a = await open(br); ok((await list(a)).records.length === 1, "first trial: and then never again"); a.kill();
    } catch (e) { ok(false, "first trial: " + (e && e.stack || e)); }

    // ---- AI가 글 여럿을 차례로 쓰는 동안 먼저 다 쓴 글: 다음 글을 쓰는 몇 분 사이에 다른 탭이 같은 기록을 고쳐도(나중에 고친 파일이 이긴다) 사라지지 않고, 탭이 죽어도 남는다
    try {
      const { br } = await start(three()), job = { rid: A, kinds: ["summary", "minutes"], model: TAG, form: "meeting", doc_lang: "ko" };
      let a = await open(br, { left: 1 }), b = await open(br); await calm(); chatHold = sleep(500);      // 진짜 AI처럼 글 하나에 시간이 걸린다
      ok((await a.start(job)).code === 200, "first text: starts"); await until(() => a.chats.length === 2, "first text: the second one is being written"); chatHold = null; await calm();
      ok(/시안은 화요일까지/.test((await get(b, A)).docs.summary.text), "first text: the other tab has it while the second one is being written");
      await save(b, A, { memo: "다른 탭에서 적은 메모" }); await calm();
      const r = await look(br, (t) => get(t, A)), mine = await get(a, A);
      ok(/시안은 화요일까지/.test(r.docs.summary.text) && r.memo === "다른 탭에서 적은 메모" && /시안은 화요일까지/.test(mine.docs.summary.text) && mine.memo === r.memo, "first text: an edit in the other tab does not take it away: " + J([r.docs.summary, r.memo, mine.docs.summary, mine.memo]));
      a.kill(); b.kill();
      // 다 쓴 바로 그때 다른 탭이 저장해도
      a = await open(br); b = await open(br); await calm();
      await a.start({ rid: B, kinds: ["summary"], model: TAG, form: "meeting", doc_lang: "ko" }); await a.done(); await save(b, B, { memo: "바로 그때" }); await calm();
      const r2 = await look(br, (t) => get(t, B)); ok(/시안은 화요일까지/.test(r2.docs.summary.text) && r2.memo === "바로 그때", "first text: nor one saved the moment it is done: " + J([r2.docs.summary, r2.memo])); a.kill(); b.kill();
    } catch (e) { ok(false, "first text: " + (e && e.stack || e)); }

    // ---- 받아쓰기는 끝났는데 그 기록이 아직 저장소에 들어가지 못했다 (자리가 모자람, 또는 바로 그때 탭이 죽음): 그때까지는 마이크로 녹음한 소리를 치우지 않는다
    for (const keep of [true, false]) try {
      const say = "not stored yet (" + (keep ? "sound kept" : "sound not kept") + "): ", br = browser(); br.audio = new Map();
      const marks = () => [...br.ls.keys()].filter((k) => /^sorigul\.web\.(job_inflight|kept:)/.test(k) && br.ls.get(k) !== "null"), stash = () => [...br.audio.keys()].filter(isStash);
      const bytes = async (b) => Buffer.from(await b.arrayBuffer()).toString("base64"), isNew = (k) => /^\d{8}-\d{6}-[0-9a-f]{6}\.json$/.test(k) && k !== RID + ".json";
      const go = async (t, name, blob) => {
        await t.fetch("/api/start?name=" + enc(name) + "&lang=de&quality=fast&vocab=0&auto=none&live=1", { method: "POST", body: blob });
        for (let i = 0; i < 400; i++) { const j = (await t.send("GET", "/api/state")).json.job; if (j && ["done", "error"].includes(j.status)) { await t.send("POST", "/api/reset"); await calm(); return j; } await sleep(20); }
        throw new Error("timeout");
      };
      const recs = async (t) => (await t.send("GET", "/api/unfinished")).json.recs, sound = async (t, id) => bytes(await (await t.fetch("/api/unfinished/sound?id=" + id)).blob());
      let a = await open(br, { session: new Map() }); await a.post("/api/settings", { keep_audio: keep }); await calm();
      br.idb.refuse = (store, k) => store === "data" && isNew(k);
      let j = await go(a, "긴 회의.webm", tone(3));
      ok(j.status === "done" && (await get(a, j.record_id)).title === "긴 회의" && !br.disk.names().some(isNew) && (await recs(a)).length === 0, say + "the tab has the record, and offers nothing: " + J([j.status, br.disk.names(), await recs(a)]));
      ok(stash().length === (keep ? 0 : 1) && br.audio.has(j.record_id) === keep, say + "one copy of the sound, so that the record has room: " + J([...br.audio.keys()]));
      const other = await open(br, { session: new Map() }); ok((await recs(other)).length === 0, say + "nor does another tab, while that one is alive");
      a.kill(); br.idb.refuse = null; const r = await recs(other);
      ok((await list(other)).records.length === 1 && r.length === 1 && r[0].name === "긴 회의.webm" && /닫혔/.test(r[0].why) && await sound(other, r[0].id) === await bytes(tone(3)), say + "the tab died: the record is gone, the recording is not: " + J([(await list(other)).records.length, r]));
      await other.send("POST", "/api/record/delete?id=" + RID); await other.send("POST", "/api/trash/empty"); await calm();      // 주인 없는 소리를 치우는 일이 이것을 치우지 않는다
      ok((await other.send("POST", "/api/unfinished/resume?id=" + r[0].id)).code === 200, say + "transcribed again"); for (let i = 0; i < 400; i++) { j = (await other.send("GET", "/api/state")).json.job; if (j && ["done", "error"].includes(j.status)) break; await sleep(20); } await calm();
      ok(j.status === "done" && (await recs(other)).length === 0 && stash().length === 0 && marks().length === 0 && br.disk.names().filter(isNew).join() === j.record_id + ".json" && (!keep || await bytes(br.audio.get(j.record_id).blob) === await bytes(tone(3))), say + "then it is a record, and nothing is left over: " + J([j.status, stash(), marks(), br.disk.names()]));
      await other.send("POST", "/api/reset");
      // 탭이 살아 있는 동안 자리가 나면 저장하고 맡아 둔 것을 치운다. 그사이의 다른 녹음도 저마다의 칸에 있다
      br.idb.refuse = (store, k) => store === "data" && isNew(k) && !br.disk.has(k); const one = await go(other, "하나.webm", tone(5)), two = await go(other, "둘.webm", tone(7));
      ok(marks().length === 2 && br.held.size >= 2, say + "two that wait: " + J([marks(), [...br.held.keys()]])); br.idb.refuse = null; other.see(false); await calm(); await calm();
      ok(br.disk.names().filter(isNew).length === 3 && marks().length === 0 && stash().length === 0 && ![...br.held.keys()].some((k) => k.startsWith("sorigul-web-tab:")) && (await recs(other)).length === 0, say + "stored once there is room, and the rest is cleared: " + J([marks(), stash(), br.disk.names()]));
      if (keep) ok(await bytes(br.audio.get(one.record_id).blob) === await bytes(tone(5)) && await bytes(br.audio.get(two.record_id).blob) === await bytes(tone(7)), say + "each record with its own sound");
      // 기록은 저장됐는데 표시를 치우기 전에 탭이 죽었다: 이미 있는 기록의 녹음을 받아쓰지 못한 것으로 보이지 않는다
      br.ls.set("sorigul.web.kept:late1", J({ q: "live=1", name: "하나.webm", t: Date.now(), size: 5000, rid: one.record_id })); br.audio.set("kept:late1", { blob: tone(5), q: "live=1" });
      ok((await recs(other)).length === 0, say + "not offered when its record is there"); await calm(); ok(marks().length === 0 && stash().length === 0, say + "and cleared");
      // 버리면 소리도 지운다
      br.idb.refuse = (store, k) => store === "data" && isNew(k) && !br.disk.has(k); const three_ = await go(other, "버릴 녹음.webm", tone(9)); other.kill(); br.idb.refuse = null;
      const last = await open(br, { session: new Map() }), left = await recs(last); ok(left.length === 1 && (await last.send("POST", "/api/unfinished/drop?id=" + left[0].id)).code === 200 && stash().length === 0 && marks().length === 0 && !br.audio.has(three_.record_id), say + "thrown away with its sound: " + J([left, [...br.audio.keys()]])); last.kill();
    } catch (e) { ok(false, "not stored yet: " + (e && e.stack || e)); }

    // 녹음하는 동안 맡아 두기 (/api/rec/*): 답이 왔으면 저장소에 있다. 탭이 죽고 새로 열어도, 파이썬이 다시 시작해도 그대로다. 설치판과 같은 답
    try {
      const br = browser(), ONE = "mabc1230one", TWO = "mabc1230two", PARTS = [tone(3), tone(5, 1), tone(7, 90000), tone(11, 333)];
      const raw = async (b) => Buffer.from(await b.arrayBuffer()), whole = async (list) => Buffer.concat(await Promise.all(list.map(raw)));
      const part = async (t, id, seq, body, q) => { const r = await t.fetch("/api/rec/part?" + new URLSearchParams(Object.assign({ id, seq }, q)), { method: "POST", body }); return [r.status, await r.json()]; };
      const left = async (t) => { const r = await t.send("GET", "/api/rec/left"); return r.json.recs; }, drop = (t, id, more = "") => t.send("POST", "/api/rec/drop?id=" + encodeURIComponent(id) + more);
      const sound = async (t, id) => { const r = await t.fetch("/api/rec/sound?id=" + encodeURIComponent(id)); return r.status === 200 ? raw(await r.blob()) : r.status; };
      const shelf = (n) => { const db = br.idb.dbs.get("sorigul-web-takes"); return db ? [...db.stores.get(n).data.keys()].sort() : []; };
      let a = await open(br), size = 0;
      ok((await left(a)).length === 0 && await sound(a, ONE) === 404, "parts: nothing at first");
      for (let i = 0; i < PARTS.length; i++) {
        size += PARTS[i].size;
        const r = await part(a, ONE, i + 1, PARTS[i], { title: "봄 화분" });
        ok(J(r) === J([200, { ok: true, parts: i + 1, bytes: size }]) && shelf("part").length === i + 1 && shelf("note").join() === ONE, "parts: part " + (i + 1) + " is in the storage when the answer comes: " + J(r));
      }
      ok(br.idb.writes.filter((x) => x[1] === "part").length === PARTS.length && !br.disk.names().some((n) => /part|take/.test(n)), "parts: each one is written once, on its own");
      a.kill();                                  // 탭이 그 자리에서 죽었다
      let b = await open(br, { session: new Map() });
      let x = (await left(b))[0];
      ok(x && x.id === ONE && x.parts === 4 && x.bytes === size && x.title === "봄 화분" && x.busy === true, "parts: still there after the tab died and everything started again: " + J(x));
      ok((await sound(b, ONE)).equals(await whole(PARTS)), "parts: and in order they are the recording, byte for byte");
      b.skew = 31000; ok((await left(b))[0].busy === false, "parts: left over once it has been quiet for half a minute"); b.skew = 0;

      // 또 보낸 것, 건너뛴 것, 이상한 번호
      ok(J(await part(b, ONE, 4, PARTS[3], { title: "봄 화분" })) === J([200, { ok: true, parts: 4, bytes: size }]) && J(await part(b, ONE, 2, tone(99))) === J([200, { ok: true, parts: 4, bytes: size }]) && (await sound(b, ONE)).equals(await whole(PARTS)), "parts: sent twice, stored once");
      let gap = [await part(b, ONE, 6, PARTS[0]), await part(b, TWO, 2, PARTS[0]), await part(b, ONE, 5)];
      ok(gap.every((r) => r[0] === 409 && r[1].error) && gap.map((r) => r[1].parts).join() === "4,0,4" && shelf("note").join() === ONE, "parts: a gap or an empty one is sent back with what is there: " + J(gap));
      // 소리는 Blob 이 아니어도 된다: ArrayBuffer, 그 일부만 보는 배열, DataView. 빈 것은 빈 것이다
      {
        const buf = new Uint8Array(await raw(tone(9, 300))), wide = new Uint8Array(buf.length + 20); wide.set(buf, 10);
        const kinds = [buf.buffer, wide.subarray(10, 10 + buf.length), new DataView(wide.buffer, 10, 100), tone(2)], took = [], bytes = Buffer.concat([buf, buf, buf.subarray(0, 100), await raw(tone(2))]);
        for (let i = 0; i < kinds.length; i++) took.push(await part(b, TWO, i + 1, kinds[i]));
        const none = [await part(b, TWO, 5, new ArrayBuffer(0)), await part(b, TWO, 5, new Uint8Array(0))];
        ok(took.every((r, i) => r[0] === 200 && r[1].parts === i + 1) && took[3][1].bytes === bytes.length && (await sound(b, TWO)).equals(bytes), "parts: any binary body is stored as it is: " + J(took));
        ok(none.every((r) => r[0] === 409 && r[1].parts === 4), "parts: an empty one of any kind is still empty: " + J(none)); await drop(b, TWO);
      }
      for (const id of ["", "short", "../../기록", "a".repeat(41), "MABC1230ONE", "mabc1230one\n", "mabc1230one:1"]) ok((await part(b, id, 1, PARTS[0]))[0] === 400 && await sound(b, id) === 404 && (await drop(b, id)).code === 400, "parts: refused id " + J(id));
      for (const seq of ["", "0", "-1", "1.5", "x", "+1", "1e3"]) ok((await part(b, TWO, seq, PARTS[0]))[0] === 400, "parts: refused number " + J(seq));
      ok((await b.send("GET", "/api/rec/part")).code === 404 && shelf("note").join() === ONE, "parts: nothing came of those");

      // 설치판의 파이썬과 같은 답: 같은 것을 보내고 견준다
      const q = { title: "화분\t고르기", memo: "첫 줄\n둘째 줄", marks: "1.5,62", started: "1798600000.5", sec: "760", source: "both", mime: "audio/webm;codecs=opus", attend: "p1,p2", people: "정노을, 최바람", event: "ev1", lock: "b1" };
      const steps = [[TWO, 1, PARTS[0], q], [TWO, 2, PARTS[1], Object.assign({}, q, { sec: "770" })], [TWO, 2, undefined, Object.assign({}, q, { sec: "775", title: "가".repeat(300) })], [TWO, 1, PARTS[0], { title: "늦게 온 것" }], [TWO, 4, PARTS[0], q], [TWO, 3, PARTS[3], { marks: "x", sec: "nan", started: "1798600000.5" }]];
      const same = [];
      for (const [id, seq, body, more] of steps) {
        const url = "/api/rec/part?" + new URLSearchParams(Object.assign({ id, seq }, more)), py_ = req("POST", url, body ? new Uint8Array(await raw(body)) : undefined);
        const w = await part(b, id, seq, body, more), l = (await left(b)).find((y) => y.id === id), p = req("GET", "/api/rec/left").json.recs.find((y) => y.id === id);
        const bare = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== "updated"));
        same.push(w[0] === py_.code && isDeepStrictEqual(w[1], py_.json) && isDeepStrictEqual(bare(l), bare(p)) && Math.abs(l.updated - p.updated) < 20 ? "" : J([w, py_.code, py_.json, l, p]));
      }
      ok(same.every((y) => y === ""), "parts: the same answers as the installed build: " + same.filter(Boolean).join("\n"));
      ok(isDeepStrictEqual((await drop(b, TWO)).json.recs.map((y) => y.id), [ONE]) && isDeepStrictEqual(req("POST", "/api/rec/drop?id=" + TWO).json, { ok: true, recs: [] }) && shelf("part").every((k) => k.startsWith(ONE)), "parts: dropping one leaves the other");

      // 자리가 모자랄 때: 까닭을 알리고, 있던 것은 그대로. 자리가 나면 같은 조각부터
      br.idb.refuse = (store) => store === "part"; let r1 = await part(b, ONE, 5, PARTS[0], { title: "x" }); br.idb.refuse = null;
      br.idb.full = (tx) => tx.db.name === "sorigul-web-takes"; let r2 = await part(b, ONE, 5, PARTS[0], { title: "x" }); br.idb.full = null;
      ok([r1, r2].every((r) => r[0] === 507 && r[1].full === true && /저장 공간/.test(r[1].error)) && (await left(b))[0].title === "봄 화분" && (await left(b))[0].parts === 4, "parts: no room, refused at once or at the end: " + J([r1, r2]));
      ok((await part(b, ONE, 5, PARTS[0]))[1].parts === 5 && (await sound(b, ONE)).equals(await whole([...PARTS, PARTS[0]])), "parts: goes on when there is room");
      // 적는 도중에 탭이 죽으면 그 조각만 없다
      const c = await open(br, { session: new Map() }); c.fetch("/api/rec/part?id=" + ONE + "&seq=6", { method: "POST", body: PARTS[2] }).catch(() => {}); await sleep(0); c.kill(); await calm();
      const n = (await left(b))[0].parts, now = await sound(b, ONE);
      ok(now.equals(await whole([...PARTS, PARTS[0]].concat(n === 6 ? [PARTS[2]] : []))) && [5, 6].includes(n), "parts: a tab that dies while writing leaves whole parts only: " + n);

      // 창이 닫히면서 보낸 것(last=1): 탭은 저장소의 답을 하나도 받지 못하고 사라진다. 그래도 적힌다. 64KB 보다 커도 된다
      {
        const THREE = "mabc1230three", big = tone(13, 90000), last = async (t, seq, body, more) => { t.fetch("/api/rec/part?" + new URLSearchParams(Object.assign({ id: THREE, seq, title: "닫힌 창" }, more)), { method: "POST", body }).catch(() => {}); for (let i = 0; i < 50; i++) await null; };
        const there = async () => { await calm(); const y = (await left(b)).find((z) => z.id === THREE); return [y ? y.parts : 0, y ? y.bytes : 0, y ? y.title : ""]; };
        let d = await open(br, { session: new Map() }); await part(d, THREE, 1, PARTS[0]); await last(d, 2, big, {}); d.kill();
        ok(J(await there()) === J([1, PARTS[0].size, ""]), "parts: (an ordinary one is lost when its tab is gone at once)");
        d = await open(br, { session: new Map() }); await part(d, THREE, 1); await last(d, 2, big, { last: 1 }); d.kill();
        ok(J(await there()) === J([2, PARTS[0].size + big.size, "닫힌 창"]) && (await sound(b, THREE)).equals(await whole([PARTS[0], big])), "parts: the last one of a closing tab is stored though the tab is gone at once: " + J(await there()));
        d = await open(br, { session: new Map() }); const r = [await part(d, THREE, 3, PARTS[1], { last: 1 }), await part(d, THREE, 4, PARTS[2], { last: 1 }), await part(d, THREE, 4, PARTS[2], { last: 1 }), await part(d, THREE, 6, PARTS[2], { last: 1 }), await part(d, THREE, 5, PARTS[3])];
        ok(r.map((y) => y[0] + ":" + y[1].parts).join() === "200:3,200:4,200:4,409:4,200:5" && (await sound(b, THREE)).equals(await whole([PARTS[0], big, PARTS[1], PARTS[2], PARTS[3]])), "parts: the same rules for those when the tab stays: " + J(r));
        // 보통으로 적고 있던 조각을 닫히면서 또 보낸다: 앞의 것은 사라져도 뒤의 것이 남고, 둘 다 되면 하나다
        await last(d, 6, PARTS[0], {}); await last(d, 6, PARTS[0], { last: 1 }); d.kill(); await calm();
        ok((await left(b)).find((z) => z.id === THREE).parts === 6 && (await sound(b, THREE)).equals(await whole([PARTS[0], big, PARTS[1], PARTS[2], PARTS[3], PARTS[0]])), "parts: one that was being stored, sent again by the closing tab: stored, once"); d = await open(br, { session: new Map() });
        await drop(d, THREE); ok((await part(d, THREE, 6, PARTS[0], { last: 1 }))[0] === 409 && (await part(d, THREE, 1, PARTS[0], { last: 1 }))[0] === 200, "parts: once removed, it does not go on from what was there"); await drop(d, THREE); d.kill();
      }

      // 받아쓰기로 넘긴 것: 넘겨받은 칸에 소리가 들어간 뒤에 치운다. 그 뒤에 탭이 죽으면 '받아쓰지 못한 녹음'으로 나온다
      const go = (t, body) => t.fetch("/api/start?name=" + enc("봄 화분.webm") + "&lang=de&quality=fast&vocab=0&auto=none&live=1", { method: "POST", body }), stash = () => [...br.audio.keys()].filter(isStash).length;
      b.mute = true; ok((await go(b, new Blob([now]))).status === 200, "parts: handed over"); const gone = await drop(b, ONE, "&used=1");
      ok(gone.code === 200 && gone.json.recs.length === 0 && shelf("part").length === 0 && shelf("note").length === 0 && stash() === 1, "parts: removed, and by then the other place has it"); b.kill();
      b = await open(br, { session: new Map() }); x = (await b.send("GET", "/api/unfinished")).json.recs;
      ok((await left(b)).length === 0 && x.length === 1 && x[0].name === "봄 화분.webm", "parts: offered once, as a recording that was not transcribed: " + J(x)); await b.send("POST", "/api/unfinished/drop?id=" + x[0].id);
      // 거기 넣을 자리가 없으면 받아쓰기가 끝날 때까지 조각을 둔다
      await part(b, TWO, 1, PARTS[2]); br.sounds.refuse = (_store, k) => isStash(k); b.mute = false; b.noModel = false;
      b.mute = true; await go(b, PARTS[2]); ok((await drop(b, TWO, "&used=1")).json.recs.length === 0 && shelf("part").length === 1 && (await left(b)).length === 0, "parts: no room there: kept, but not offered by the tab that is transcribing it");
      b.kill(); b = await open(br, { session: new Map() }); ok((await sound(b, TWO)).equals(await raw(PARTS[2])), "parts: so that tab may die too");
      await go(b, PARTS[2]); await drop(b, TWO, "&used=1");
      for (let i = 0; i < 400; i++) { const j = (await b.send("GET", "/api/state")).json.job; if (j && ["done", "error", "cancelled"].includes(j.status)) { ok(j.status === "done", "parts: transcribed: " + J(j)); break; } await sleep(20); }
      await until(() => shelf("part").length === 0 && shelf("note").length === 0, "parts: removed when the transcription is over");

      // 받아쓰기를 시작할 때 화면이 번호(take)를 함께 보낸다: 화면이 치우라고 하기 전에 탭이 닫혀도 두 번 나오지 않는다
      const live = (t, body, take) => t.fetch("/api/start?name=" + enc("봄 화분.webm") + "&lang=de&quality=fast&vocab=0&auto=none&live=1&take=" + take, { method: "POST", body }), bad = (t) => t.fetch("/api/start?name=x.webm&lang=xx&quality=fast&live=1&take=" + ONE, { method: "POST", body: PARTS[2] });
      br.sounds.refuse = null; await part(b, ONE, 1, PARTS[2], { title: "봄 화분" }); ok((await bad(b)).status === 400 && (await left(b)).length === 1 && (await left(b))[0].sent === false, "parts: refused: not marked, not removed: " + J(await left(b)));
      b.mute = true; ok((await live(b, PARTS[2], ONE)).status === 200, "parts: started with its number"); await until(() => shelf("part").length === 0 && shelf("note").length === 0, "parts: removed without being told to"); ok(stash() === 1, "parts: by then the other place has it"); b.kill();
      b = await open(br, { session: new Map() }); x = (await b.send("GET", "/api/unfinished")).json.recs; ok((await left(b)).length === 0 && x.length === 1, "parts: and it is offered once: " + J(x)); await b.send("POST", "/api/unfinished/drop?id=" + x[0].id);
      // 넘겨받을 자리가 없어서 조각을 둔 채로 탭이 닫혔다: 그렇게 적혀 있고, 늦게 온 조각이 그 표시를 지우지 않는다
      await part(b, TWO, 1, PARTS[2]); br.sounds.refuse = (_store, k) => isStash(k); b.mute = true; await live(b, PARTS[2], TWO); await until(async () => (await left(b)).length === 0, "parts: no room there: this tab does not offer it"); await part(b, TWO, 1, undefined, { title: "늦은 메모" });
      ok(shelf("part").length === 1, "parts: no room there: kept"); b.kill(); br.sounds.refuse = null; b = await open(br, { session: new Map() }); x = await left(b);
      ok(x.length === 1 && x[0].sent === true && x[0].title === "늦은 메모" && (await sound(b, TWO)).equals(await raw(PARTS[2])), "parts: offered by the next tab as one that was started before: " + J(x)); await drop(b, TWO); b.kill();
    } catch (e) { ok(false, "parts: " + (e && e.stack || e)); }

    // ---- 닫히는 탭이 보낸 마지막 저장(sendBeacon)은 파이썬이 받아도 저장소에 적던 것이 탭과 함께 없던 일이 된다. 그래서 화면이 그것을 localStorage 에도 적어 두고
    // (index.html 의 editsKeep), 다음에 연 탭이 /api/record 의 글과 견주어 다시 저장한다 (editsTake). 화면 쪽의 시험은 uitest/run_edits.js
    {
      const { br } = await start(three()); let a = await open(br); await calm();
      const last = (t, memo) => { t.nav.sendBeacon("/api/record/save?id=" + A, J({ memo })); t.web.stored(A); };
      last(a, "닫으며 보낸 메모"); const there = JSON.parse(a.file(A + ".json")).memo; a.kill(); await calm();
      let b = await open(br); ok(there === "닫으며 보낸 메모" && (await get(b, A)).memo === "", "last edit: the page's own server takes it, but it goes with the tab, so the page must keep it too: " + J([there, (await get(b, A)).memo]));
      ok((await save(b, A, { memo: "닫으며 보낸 메모" })).code === 200 && await b.web.stored(A) === true, "last edit: the next tab saves it, and the page is told when it is really stored"); b.kill();
      a = await open(br); last(a, "살아 있는 탭의 메모"); await calm(); a.kill(); b = await open(br); ok((await get(b, A)).memo === "살아 있는 탭의 메모", "last edit: it is stored when the tab lives a little longer"); b.kill();
    }

    // 처음 쓰는 브라우저: 새 저장소도 예전 저장소도 없다
    {
      const br = browser(); br.idb.dbs.clear();
      const a = await open(br); await calm();
      ok((await list(a)).records.length === 0 && [...br.idb.dbs.keys()].join() === FILES && !br.sounds.dbs.has(OLD_AUDIO) && a.logs.every((x) => !/failed/.test(x)), "first run: an empty list, and no old database is made: " + J([[...br.idb.dbs.keys()], a.logs.filter((x) => /failed/.test(x))]));
      const made = await a.post("/api/doc/start", { name: "첫 문서", pages: [{ n: 1, text: "처음 넣은 글이에요." }] }); await calm(); a.kill();
      ok(made.code === 200 && (await look(br, list)).records[0].title === "첫 문서", "first run: what is made is there on the next visit");
    }

    // 예전 모양에서 옮기기: 하나도 잃지 않고, 글자 그대로
    {
      const files = Object.assign(three(), { [A + ".m4a"]: "", [C + ".trash.json"]: make(C, "버린 회의", { trashed: Date.now() / 1000 - 86400 }), [C + ".m4a"]: "",
        "_settings.json": J({ cloud_key: "test-key-0123456789", doc_lang: "en" }), "_askall.json": J({ items: [] }), "_vocab.json": J({ words: ["달빛보드"] }), "쓰다 만.json.tmp": "{" });
      const { br, old } = await start(files), names = Object.keys(files).filter((n) => !n.endsWith(".tmp")).sort();
      ok(oldStore(br).length === names.length + 1, "move: the old layout is there: " + oldStore(br));
      let a = await open(br);
      ok(names.every((n) => a.file(n) === files[n]), "move: every file of the old layout is in the new tab, letter for letter");
      ok(J((await list(a)).records.map((x) => x.title)) === '["나 회의","가 회의"]' || J((await list(a)).records.map((x) => x.title)) === '["가 회의","나 회의"]', "move: records are listed");
      ok((await list(a)).trash === 1 && (await a.send("GET", "/api/folders")).json.folders.join() === "화분" && (await a.send("GET", "/api/settings")).json.cloud.has_key && (await a.send("GET", "/api/vocab")).json.words.join() === "달빛보드", "move: trash, folders, settings and words too");
      ok(J(br.disk.names()) === J(names) && names.every((n) => new TextDecoder().decode(br.disk.get(n)) === files[n] && br.disk.meta(n).t === T0), "move: the new store has them with their times: " + br.disk.names());
      const wasOld = oldSnap(br);
      ok(oldStore(br).length === names.length + 1, "move: the old copy stays as it was, the half-written temporary file too: " + oldStore(br));
      await save(a, A, { memo: "옮긴 뒤에 적음" });
      ok((await a.post("/api/record/delete?id=" + B + "&forever=1")).code === 200, "move: a record is destroyed right after"); await calm();
      a.kill();
      let b = await open(br); await calm();
      ok((await get(b, A)).memo === "옮긴 뒤에 적음" && (await b.send("GET", "/api/record?id=" + B)).code === 404 && (await list(b)).records.length === 1, "move: the next visit keeps the edit, and the destroyed record stays away though its old copy was still there");
      ok(oldSnap(br) === wasOld, "move: the old copy is never cleared, not on the second visit either: " + oldStore(br));
      b.kill();
      // 예전 판으로 열어 둔 탭이 그 뒤에 예전 자리에 적었을 때: 한 번 다 옮긴 뒤에는 더 새 것이어도 가져오지 않는다 (목록 파일을 통째로 덮어 설정을 잃은 적이 있음)
      old.write("_vocab.json", J({ words: ["달빛보드", "새 낱말"] })); old.write(C + ".trash.json", make(C, "버린 회의", { trashed: 5, memo: "낡음" }), T0 - 1000); await old.save();
      ok(oldStore(br).length === names.length + 1, "move: a tab of the old version writes there again");
      b = await open(br); await calm();
      ok((await b.send("GET", "/api/vocab")).json.words.length === 1 && (await get(b, A)).memo === "옮긴 뒤에 적음" && (await b.send("GET", "/api/record?id=" + B)).code === 404 && b.file(C + ".trash.json") === files[C + ".trash.json"], "move: nothing of that is taken any more, however new");
      b.kill();
      // 저장소가 거절하면 (자리가 모자람): 기록은 보이고, 예전 것은 그대로 있고, 나중에 다시 저장한다
      const s2 = await start(three()); s2.br.idb.refuse = () => true;
      a = await open(s2.br);
      ok((await list(a)).records.length === 2 && oldStore(s2.br).length === 3 && s2.br.disk.names().length === 0, "move: with no room, the records are shown and the old copy is left alone");
      ok(a.logs.some((x) => /save to browser storage failed: QuotaExceededError/.test(x)), "move: and the refusal is in the log");
      s2.br.idb.refuse = null; a.see(false); await calm();
      ok(s2.br.disk.names().length === 3, "move: saved once there is room"); a.kill();
    }

    // 낡은 탭: 다른 탭이 바꾼 것을 모르는 채로 가려진다 (알림을 못 듣는 탭)
    {
      const { br } = await start(three());
      const a = await open(br), b = await open(br, { deaf: true });
      await save(a, A, { title: "새 제목", memo: "방금 받아쓴 것" });
      const made = await a.post("/api/doc/start", { name: "새 문서", pages: [{ n: 1, text: "새로 넣은 글이에요." }] });
      ok(made.code === 200, "stale tab: another tab saves an edit and a new record: " + J(made.json)); await calm();
      b.see(false); await calm();        // 아무것도 하지 않은 탭
      let r = await look(br, async (t) => [await get(t, A), (await list(t)).records.length]);
      ok(r[0].title === "새 제목" && r[0].memo === "방금 받아쓴 것" && r[1] === 3, "stale tab: hidden without a change, it overwrites and removes nothing: " + J([r[0].title, r[1]]));
      ok(b.file(A + ".json").includes("새 제목") && b.told.includes(A + ".json"), "stale tab: and it has taken the newer files, and told the page");
      // 저마다 다른 기록을 고친다
      await save(a, A, { memo: "가에 적음" }); await save(b, B, { memo: "나에 적음" }); a.see(false); b.see(false); await calm();
      r = await look(br, async (t) => [(await get(t, A)).memo, (await get(t, B)).memo, (await list(t)).records.length]);
      ok(J(r) === '["가에 적음","나에 적음",3]', "two tabs: edits of different records are both kept: " + J(r));
      // 같은 기록을 차례로 고친다: 낡은 탭도 먼저 새것을 읽고 그 위에 고친다
      await save(a, A, { title: "가에서 바꾼 제목" }); await calm(); await save(b, A, { memo: "나에서 바꾼 메모" }); await calm();
      r = await look(br, (t) => get(t, A));
      ok(r.title === "가에서 바꾼 제목" && r.memo === "나에서 바꾼 메모", "two tabs: one after the other on the same record, both edits are there: " + J([r.title, r.memo]));
      // 같은 기록을 서로 모르고 거의 동시에: 나중에 저장한 쪽이 남고, 다른 것은 아무것도 잃지 않는다
      await Promise.all([save(a, A, { memo: "먼저" }), sleep(20).then(() => save(b, A, { memo: "나중" }))]); a.see(false); await sleep(5); b.see(false); await calm();
      r = await look(br, async (t) => [(await get(t, A)).memo, (await get(t, B)).memo, (await list(t)).records.length, (await t.send("GET", "/api/folders")).json.folders.join()]);
      ok(J(r) === '["나중","나에 적음",3,"화분"]', "two tabs: at the same moment, the later save wins and nothing else is lost: " + J(r));
      await Promise.all([save(b, A, { memo: "처음" }), sleep(20).then(() => save(a, A, { memo: "마지막" }))]); b.see(false); await sleep(5); a.see(false); await calm();
      a.see(true); b.see(true); await calm();
      ok((await look(br, (t) => get(t, A))).memo === "마지막" && a.file(A + ".json") === b.file(A + ".json"), "two tabs: and the other way round; both tabs end up with the same file");
      a.kill(); b.kill();
    }

    // 지우기: 다른 탭이 되살리지 않는다
    {
      const { br } = await start(Object.assign(three(), { [A + ".json"]: make(A, "가 회의", { audio: A + ".m4a" }), [A + ".m4a"]: "", [C + ".json"]: make(C, "다 회의", { audio: C + ".m4a" }), [C + ".m4a"]: "" }));
      br.audio = new Map([A, C].map((id) => [id, { blob: new Blob(["소리"]), name: "가.m4a" }]));
      const a = await open(br), b = await open(br, { deaf: true });
      await a.post("/api/record/delete?id=" + A); await a.post("/api/record/delete?id=" + B + "&forever=1"); await a.post("/api/folders", { folders: [] }); await calm();
      b.see(false); await calm();
      let r = await look(br, async (t) => [(await list(t)).records.map((x) => x.id), (await list(t)).trash, (await t.send("GET", "/api/record?id=" + B)).code, (await t.send("GET", "/api/folders")).json.folders.length]);
      ok(J(r) === J([[C], 1, 404, 0]), "delete: a tab that did not know brings nothing back: " + J(r));
      // 되살린 뒤 아주 지우기. 그사이 다른 탭은 그 기록을 고치려던 참이다
      await a.post("/api/trash/restore?id=" + A); await calm();
      ok((await look(br, (t) => get(t, A))).title === "가 회의" && br.audio.has(A), "delete: a restored record is back for every tab, with its sound");
      await get(b, A);
      await Promise.all([a.post("/api/record/delete?id=" + A + "&forever=1"), save(b, A, { memo: "모르고 고침" })]); a.see(false); await sleep(5); b.see(false); await calm();
      r = await look(br, async (t) => [(await t.send("GET", "/api/record?id=" + A)).code, (await list(t)).records.map((x) => x.id), (await list(t)).trash]);
      ok(J(r) === J([404, [C], 0]) && b.file(A + ".json") === null, "delete: an edit made without knowing does not bring a destroyed record back: " + J(r));
      ok(!br.audio.has(A), "delete: its sound is gone too");
      // 지운 탭이 다른 탭의 새 글을 못 본 채였으면 지우기를 물린다: 새 글도 소리도 남고, 휴지통에 사본이 따로 생기지 않는다
      for (const forever of ["", "&forever=1"]) {
        await get(b, C); await save(a, C, { memo: "새로 적은 글" + forever });
        b.py.runPython("import sorigul as S\n(S.destroy_record if '" + forever + "' else S.trash_record)('" + C + "')");       // 저장소를 보기 전에 파이썬이 먼저 지운 셈
        a.see(false); await sleep(5); await b.post("/api/record/delete?id=" + A); await calm();       // 없는 기록을 지우는 요청이지만, 소리를 치우는 길은 지난다
        r = await look(br, async (t) => [(await get(t, C)).memo, (await get(t, C)).has_audio, (await list(t)).trash]);
        ok(J(r) === J(["새로 적은 글" + forever, true, 0]) && br.audio.has(C), "delete" + forever + ": a newer text the deleting tab had not seen is kept, with its sound: " + J(r));
      }
      a.kill(); b.kill();
      // 녹음 소리: 다른 탭이 막 만든 기록을 모르는 탭이 기록을 지워도 그 소리는 남는다
      const s2 = await start(three()); s2.br.audio = new Map();
      const c = await open(s2.br, { deaf: true }), e = await open(s2.br, { deaf: true }), now = new Date(), two = (n) => String(n).padStart(2, "0"); await calm();
      const N = now.getFullYear() + two(now.getMonth() + 1) + two(now.getDate()) + "-" + two(now.getHours()) + two(now.getMinutes()) + two(now.getSeconds()) + "-dddddd", LOST = "20250101-000000-eeeeee";
      [N, LOST, "__inflight__", "__inflight__:other"].forEach((k) => s2.br.audio.set(k, { blob: new Blob(["소리"]), t: Date.now() }));       // N 은 다른 탭이 소리부터 맡긴 참이고 기록은 아직 저장되기 전
      await c.post("/api/record/delete?id=" + A + "&forever=1"); await calm();
      ok(s2.br.audio.has(N) && !s2.br.audio.has(LOST) && s2.br.audio.has("__inflight__") && s2.br.audio.has("__inflight__:other"), "sounds: only those that surely have no record are cleared: " + [...s2.br.audio.keys()]);
      c.kill(); e.kill();
    }

    // 알림: 다른 탭이 저장하면 바로 읽어 온다. BroadcastChannel 이 없으면 storage 이벤트로
    for (const hears of [true, "storage"]) {
      const { br } = await start(three(), { hears }), a = await open(br), b = await open(br);
      a.told.length = b.told.length = 0;
      await save(a, A, { title: "알림으로 온 제목" });
      await until(() => /알림으로 온 제목/.test(b.file(A + ".json")), "news (" + hears + ")");
      ok(b.told.join() === A + ".json" && a.told.length === 0, "news (" + hears + "): the other tab reads the changed file and tells its page: " + b.told);
      const n = br.idb.writes.length; await calm();
      ok(br.idb.writes.length === n, "news (" + hears + "): and writes nothing back");
      await b.post("/api/record/delete?id=" + B); await until(() => a.file(B + ".json") === null && a.file(B + ".trash.json"), "news: delete");
      ok((await list(a)).trash === 1, "news (" + hears + "): a delete arrives too");
      a.kill(); b.kill();
    }

    // 저장하다가 탭이 죽으면 예전 것이 그대로 있거나 새것이 있다. 저장소가 답하지 않아도 화면은 멈추지 않는다
    {
      const { br } = await start(three());
      let a = await open(br); await calm();
      for (const wait of [0, 1, 2]) {
        const was = br.disk.get(A + ".json");
        save(a, A, { memo: "죽기 전 " + wait }).catch(() => {}); await until(() => (a.file(A + ".json") || "").includes("죽기 전 " + wait), "crash: written in the tab");
        a.see(false); for (let i = 0; i < wait; i++) await new Promise((res) => setImmediate(res));
        a.kill(); await sleep(20);
        const now = new TextDecoder().decode(br.disk.get(A + ".json"));
        ok(JSON.parse(now) && (now === new TextDecoder().decode(was) || now.includes("죽기 전 " + wait)) && br.disk.names().length === 3, "crash: the old file or the new one, never half (" + wait + ")");
        a = await open(br);
      }
      const pump = br.idb._pump; br.idb._pump = () => {};
      const t0 = Date.now(); let r = await get(a, B), first = Date.now() - t0; await save(a, B, { memo: "저장소가 멈춤" }); await get(a, B);
      ok(r.title === "나 회의" && first >= 1900 && Date.now() - t0 < first + 1500, "storage hangs: requests wait once, not every time: " + [first, Date.now() - t0]);
      br.idb._pump = pump; br.idb.dbs.forEach((db) => br.idb._pump(db)); await calm();
      ok((await look(br, (t) => get(t, B))).memo === "저장소가 멈춤", "storage hangs: saved when it answers again");
      a.kill();
    }

    // 탭을 연 채로 저장소의 것이 지워졌을 때 (브라우저의 사이트 데이터 지우기): 지운 것이 아니라 잃은 것으로 보고, 탭에 있던 것을 다시 저장한다
    {
      const { br } = await start(three());
      const a = await open(br); await calm();
      ["meta", "data"].forEach((x) => br.idb.dbs.get(FILES).stores.get(x).data.clear()); const n = br.idb.writes.length;
      a.see(false); await calm();
      ok(br.disk.names().length === 3 && br.idb.writes.length - n === 7, "lost store: what the open tab has is stored again, once: " + J([br.disk.names(), br.idb.writes.length - n]));
      ok((await look(br, async (t) => (await list(t)).records.length)) === 2, "lost store: and is there for the next visit"); a.kill();
    }

    // 끝내지 못한 글의 표시: 만들던 탭이 끝낸 뒤에, 그 표시를 읽어 둔 낡은 탭이 되돌려 놓지 않는다
    {
      const { br } = await start({ [RID + ".json"]: record });
      const a = await open(br, { left: 1 });
      await a.start(ALL); await until(() => br.disk.has(DOCS_NOTE), "note: written");
      const b = await open(br, { deaf: true });
      ok(b.file(DOCS_NOTE) !== null, "note: the second tab has read it");
      await a.send("POST", "/api/ai/cancel"); await until(() => !br.disk.has(DOCS_NOTE), "note: over", 9000);
      b.see(false); await calm();
      ok(!br.disk.has(DOCS_NOTE) && b.file(DOCS_NOTE) === null && (await look(br, (t) => t.docs())).length === 0, "note: not written back by the tab that still had it");
      a.kill(); b.kill();
    }

    // 하던 받아쓰기의 표시와 맡아 둔 녹음: 탭마다 따로라서 다른 탭을 열거나 거기서 받아써도 남는다
    {
      const { br } = await start(three()); br.audio = new Map();
      const S1 = new Map(), S2 = new Map(), sound = (n) => new Blob([new Uint8Array(n)]);
      const marks = () => [...br.ls.entries()].filter(([k, v]) => /^sorigul\.web\.(job_inflight|kept:)/.test(k) && v !== "null").map(([k, v]) => [k.slice(12), JSON.parse(v)]);
      const stash = () => [...br.audio.keys()].filter(isStash);
      const go = (t, name, n, lang) => t.fetch("/api/start?name=" + name + "&lang=" + (lang || "de") + "&quality=fast&vocab=0&auto=none", { method: "POST", body: sound(n) });
      const over = async (t) => {
        for (let i = 0; i < 400; i++) { const j = (await t.send("GET", "/api/state")).json.job; if (j && ["done", "error", "cancelled"].includes(j.status)) return j; await sleep(20); }
        throw new Error("timeout: job over");
      };
      let a = await open(br, { mute: true, session: S1 });
      ok((await go(a, "a.m4a", 100)).status === 200, "jobs: the first tab transcribes"); await until(() => marks().length === 1 && stash().length === 1, "jobs: mark and stash");
      const mine = J(marks()), box = stash()[0];
      const b = await open(br, { session: S2 }); await calm();
      ok(J(marks()) === mine && stash().join() === box && b.heard.length === 0, "jobs: opening a second tab leaves them alone");
      ok((await go(b, "b.m4a", 200)).status === 200 && (await over(b)).status === "done", "jobs: the second tab transcribes on its own"); await calm();
      ok(J(marks()) === mine && stash().join() === box && (await br.audio.get(box).blob.arrayBuffer()).byteLength === 100, "jobs: and clears only its own mark and stash");
      a.kill();
      const c = await open(br, { discarded: true, session: S2 }); await calm();
      ok(c.heard.length === 0 && J(marks()) === mine && stash().join() === box, "jobs: another tab that slept does not take over the first one's job"); c.kill();
      a = await open(br, { discarded: true, session: S1 });
      ok((await over(a)).status === "done" && a.heard.length === 1 && a.heard[0].language === "de", "jobs: the first tab, put to sleep and woken, starts again by itself"); await calm();
      ok(marks().length === 0 && stash().length === 0, "jobs: then nothing is left: " + J([marks(), stash()]));
      a.kill(); b.kill();
      // '탭 복사'로 연 탭은 번호까지 같다: 원래 탭이 일하는 동안에는 새 번호를 쓴다
      a = await open(br, { mute: true, session: S1 }); await go(a, "c.m4a", 100); await until(() => marks().length === 1 && stash().length === 1, "copy: running");
      const twin = await open(br, { session: new Map(S1) }), kept = J(marks()); await calm();
      ok(J(marks()) === kept && stash().length === 1, "copy: a duplicated tab leaves the running one's mark alone");
      await go(twin, "d.m4a", 300); await over(twin); await calm();
      ok(J(marks()) === kept && stash().length === 1, "copy: also after a job of its own"); a.kill(); twin.kill();
      // 닫힌 탭이 남긴 것은 다시 이어 할 수 없는 때(여섯 시간)가 지나면 다음에 여는 탭이 치운다
      const d = await open(br, { session: new Map() }); await calm();
      ok(stash().length === 1 && marks().length === 1, "left behind: kept while that tab may still come back"); d.kill();
      marks().forEach(([k, v]) => br.ls.set("sorigul.web." + k, J(Object.assign(v, { t: v.t - 7 * 3600000 })))); br.audio.forEach((v, k) => { if (stash().includes(k)) v.t -= 7 * 3600000; });
      const f = await open(br, { session: new Map() }); await calm();
      ok(stash().length === 0 && marks().length === 0, "left behind: cleared after six hours: " + J([stash(), marks()])); f.kill();
      // 탭마다 칸을 두기 전의 판에서 재워진 탭: 그때의 칸(이름만 있는 것)을 이어받는다
      br.ls.set("sorigul.web.job_inflight", J({ q: "name=e.m4a&lang=de&quality=fast&vocab=0&auto=none", name: "e.m4a", t: Date.now() - 60000 })); br.audio.set("__inflight__", { blob: sound(50), name: "e.m4a" });
      const plain = await open(br, { session: new Map() }); await calm();
      ok(plain.heard.length === 0 && stash().length === 1 && marks().length === 1, "older version: its mark is left for the tab that slept"); plain.kill();
      const g = await open(br, { discarded: true, session: new Map() });
      ok((await over(g)).status === "done" && g.heard.length === 1, "older version: which takes it up"); await calm();
      ok(stash().length === 0 && marks().length === 0, "older version: and clears it"); g.kill();
      // 재워진 사이에 폴더 이름을 바꾸거나 폴더를 지웠어도 맡아 둔 녹음을 잃지 않는다
      for (const [say, name, body, want] of [["renamed", "/api/folders/rename", { from: "화분", to: "화분 & 물" }, "화분 & 물"], ["deleted", "/api/folders", { folders: [] }, ""]]) {
        const S = new Map(), h = await open(br, { mute: true, session: S }), was = say === "renamed" ? "화분" : "화분 & 물";
        await h.fetch("/api/start?name=" + say + ".m4a&folder=" + enc(was) + "&lang=de&quality=fast&vocab=0&auto=none", { method: "POST", body: sound(70) });
        await until(() => marks().length === 1 && stash().length === 1, "folder " + say + ": running"); h.kill();
        const w = await open(br, { session: new Map() }); ok((await w.post(name, body)).code === 200, "folder " + say + ": in another tab"); await calm(); w.kill();
        br.ls.delete("sorigul.web.resumes");      // 한 시간에 세 번까지만 스스로 다시 시작한다 (위에서 이미 여러 번 깼다)
        const i = await open(br, { discarded: true, session: S }); ok((await over(i)).status === "done", "folder " + say + ": the recording is taken up again"); await calm();
        ok((await list(i)).records.find((x) => x.title === say).folder === want, "folder " + say + ": and goes to the right place: " + J((await list(i)).records.find((x) => x.title === say).folder)); i.kill();
      }
      // 녹음한 기록이 셋 (b, a, d, g): 어느 탭의 것도 없어지지 않았다
      ok((await look(br, list)).records.filter((x) => /^[a-g]$/.test(x.title)).map((x) => x.title).sort().join() === "a,b,d,e", "jobs: every finished transcription is in the list");
    }

    // ---- 판이 다른 탭. 웹판은 자주 새로 올리고, 그전에 연 탭은 새로 고칠 때까지 예전 코드로 같은 저장소를 쓴다.
    // 앞의 판(PREV_BUILD)은 받아쓰지 못한 녹음을 가장 새것 하나만 남기고 지운다: 이 판이 맡아 둔 것은 그 판이 보지 않는 자리에 있고, 그 판이 적어 둔 것은 여기로 옮긴다
    try {
      const { br } = await start(three()); br.audio = new Map();
      const b64 = async (b) => Buffer.from(await b.arrayBuffer()).toString("base64"), stash = () => [...br.audio.keys()].filter(isStash).sort();
      const recs = async (t) => (await t.send("GET", "/api/unfinished")).json.recs, sound = async (t, id) => { const r = await t.fetch("/api/unfinished/sound?id=" + id); return r.ok ? b64(await r.blob()) : r.status; };
      const fail1 = async (t, name, n, more) => {
        await t.fetch("/api/start?name=" + enc(name) + ".webm&lang=de&quality=fast&vocab=0&auto=none&live=1" + (more || ""), { method: "POST", body: tone(n) });
        for (let i = 0; i < 400; i++) { const j = (await t.send("GET", "/api/state")).json.job; if (j && j.status === "error") break; await sleep(20); }
        await t.send("POST", "/api/reset"); await calm();
      };
      const every = async (t, want) => {      // 이름과 소리가 하나도 빠지지 않고 그대로인지
        const r = await recs(t), got = {};
        for (const x of r) got[x.name.replace(".webm", "")] = await sound(t, x.id);
        const all = {}; for (const k of Object.keys(want)) all[k] = await b64(tone(want[k]));
        return isDeepStrictEqual(got, all) ? "" : J(r.map((x) => x.name)) + J(stash());
      };
      // 앞의 판이 남긴 것: 읽고, 이 판의 자리로 옮긴다
      let p = await open(br, { prev: true, session: new Map() }); p.noModel = true; await fail1(p, "앞의 판에서 안 된 것", 3);
      ok(stash().length === 1 && stash()[0].startsWith("__inflight__:"), "builds: the build before keeps it in its own place: " + stash()); p.kill();
      const n = await open(br, { session: new Map() }); n.noModel = true; await calm();
      let bad = await every(n, { "앞의 판에서 안 된 것": 3 });
      ok(!bad && stash().length === 1 && stash()[0].startsWith("kept:") && ![...br.ls.keys()].some((k) => k.startsWith("sorigul.web.job_inflight:")), "builds: this build reads it and moves it to where the one before does not look: " + bad + stash());
      await fail1(n, "새 판에서 안 된 것", 5, "&folder=" + enc("화분")); await fail1(n, "새 판에서 또 안 된 것", 7);
      // 예전 탭이 열리고(열릴 때 치운다), 거기서도 녹음이 안 된다
      p = await open(br, { prev: true, session: new Map() }); p.noModel = true; await calm();
      bad = await every(n, { "앞의 판에서 안 된 것": 3, "새 판에서 안 된 것": 5, "새 판에서 또 안 된 것": 7 }); ok(!bad, "builds: a tab of the build before opens, and clears none of them: " + bad);
      await fail1(p, "예전 탭에서 안 된 것", 11); await fail1(p, "예전 탭에서 또 안 된 것", 13);
      bad = await every(n, { "앞의 판에서 안 된 것": 3, "새 판에서 안 된 것": 5, "새 판에서 또 안 된 것": 7, "예전 탭에서 안 된 것": 11, "예전 탭에서 또 안 된 것": 13 });
      ok(!bad && stash().length === 5, "builds: nor when recordings fail there, one after another: " + bad);
      ok(!tell(n).build, "builds: nothing to tell yet: " + J(tell(n)));
      // 예전 탭에는 알릴 길이 없으므로, 그 탭이 저장하는 것을 들은 이 탭이 알린다. 그 탭을 새로 고치면(새 판이 열리면) 없어진다
      await p.post("/api/folders", { folders: ["화분", "예전 탭의 폴더"] }); await calm();
      ok(tell(n).build === lib.OLD_TAB, "builds: a tab of the build before saves something: this tab says that it is open: " + J(tell(n))); p.kill();
      const again = await open(br, { session: new Map() }); await calm(); ok(!tell(n).build && !tell(again).build, "builds: and takes it back when that tab is opened anew: " + J([tell(n), tell(again)]));
      // 맡아 둔 녹음의 폴더도 이름을 따라간다
      ok((await n.post("/api/folders/rename", { from: "화분", to: "물 준 화분" })).code === 200 && [...br.ls].filter(([k]) => k.startsWith("sorigul.web.kept:")).filter(([, v]) => lib.folderIn(JSON.parse(v).q) === "물 준 화분").length === 1, "builds: a folder that is renamed is renamed there too");
      for (const x of await recs(n)) await n.send("POST", "/api/unfinished/drop?id=" + x.id);
      ok((await recs(again)).length === 0 && stash().length === 0 && ![...br.ls.keys()].some((k) => /\.kept:|job_inflight:/.test(k)), "builds: thrown away, nothing is left of them: " + stash()); again.kill(); n.kill();
    } catch (e) { ok(false, "builds: " + (e && e.stack || e)); }

    // 이 판부터는 저마다 제 판을 알린다: 새 판이 열리면 앞의 탭이 새로 고치라고 알린다. 스스로 새로 고치지 않고, 하던 일이 있으면 단추를 눌러도 새로 고치지 않는다
    for (const how of ["channel", "storage"]) {
      try {
        const { br } = await start(three(), { hears: how === "storage" ? "storage" : true }); br.audio = new Map(); const say = "new build (" + how + "): ";
        const a = await open(br, { dom: true, session: new Map() }), same = await open(br, { session: new Map() }); await calm();
        ok(!tell(a).build && !tell(same).build, say + "two tabs of the same build say nothing: " + J([tell(a), tell(same)])); same.kill();
        const c = await open(br, { next: true, session: new Map() }); await calm();
        ok(tell(a).build === lib.NEW_BUILD && !tell(c).build && !a.reloads, say + "the older tab says so, the newer one does not, and nothing is reloaded by itself: " + J([tell(a), tell(c), a.reloads]));
        a.mute = true; await a.fetch("/api/start?name=x.webm&lang=de&quality=fast&vocab=0&auto=none&live=1", { method: "POST", body: tone(3) }); await until(() => a.heard.length > 0, say + "transcribing");
        ok(a.press("새로 고침") === 1 && !a.reloads && tell(a).build === lib.NEW_BUILD_BUSY, say + "not while it is transcribing: " + J([a.reloads, tell(a)]));
        await a.send("POST", "/api/cancel"); await until(async () => (await a.send("GET", "/api/state")).json.job.status === "cancelled", say + "stopped"); await a.send("POST", "/api/reset"); await calm();
        a.window.sorigul = { busy: () => true }; a.press("새로 고침"); ok(!a.reloads && tell(a).build === lib.NEW_BUILD_BUSY, say + "nor while the page is recording or has something unsaved");
        a.window.sorigul = { busy: () => false }; a.press("새로 고침"); ok(a.reloads === 1, say + "then it is: " + a.reloads);
        a.web.closeNotice("build"); c.kill(); const d = await open(br, { next: true, session: new Map() }); await calm();
        ok(!tell(a).build, say + "closed: not shown again for the same build"); a.kill();
        const late = await open(br, { session: new Map() }); await calm(); ok(tell(late).build === lib.NEW_BUILD, say + "an older page that is opened later is told as well: " + J(tell(late))); late.kill(); d.kill();
      } catch (e) { ok(false, "new build (" + how + "): " + (e && e.stack || e)); }
    }

    // ---- 확인할 곳: 두 탭이 저마다 다른 줄을 확인하고, 한 탭은 그사이 다른 줄을 고친다. 모두 남고, 새로 연 탭에도 그렇다
    try {
      const LPS = [-0.3, -1.5, -0.3, -0.3, -1.2, -0.3, -0.3, -0.3, -0.3, -0.3, -0.3], segs = LPS.map((lp, k) => ({ start: k * 10, end: k * 10 + 6, text: k + "번째 화분에 물을 줬어요.", lp }));
      const script = segs.map((x, k) => "[0" + Math.floor(k / 6) + ":" + (k % 6) + "0] " + x.text).join("\n\n") + "\n";
      const { br } = await start({ [A + ".json"]: make(A, "흐릿한 회의", { segments: segs, script }) }), a = await open(br), b = await open(br); await calm();
      const seen = await get(a, A); ok(J(seen.unsure.map((u) => [u.t, u.line])) === "[[10,2],[40,8]]", "lines to check: the same rule in the browser: " + J(seen.unsure));
      const [k1, k4] = seen.unsure.map((u) => u.k);
      const two = await Promise.all([save(a, A, { checked: { [k1]: true } }), save(b, A, { checked: { [k4]: true } }), save(a, A, { script: script.replace("7번째", "일곱째"), known: { script: [await a.py.runPython("import sorigul as S\nS.text_sig(" + J(script) + ")")] } })]); await calm();
      const r = await look(br, (t) => get(t, A));
      ok(r.unsure.length === 0 && /일곱째/.test(r.script) && two.every((x) => x.code === 200 && Array.isArray(x.json.unsure)), "lines to check: seen in two tabs, a line edited meanwhile: nothing is lost: " + J([r.unsure, two.map((x) => x.json)]));
      a.kill(); b.kill();
    } catch (e) { ok(false, "lines to check: " + (e && e.stack || e)); }

    // ---- 두 탭이 거의 동시에 바꾼다: 파일마다 나중에 적은 쪽만 남지 않게 바꾸는 요청은 한 탭씩 한다 (oneByOne). 목록은 더하고 뺀 것만 보내므로 둘 다 남는다
    try {
      const { br } = await start(three()); let a = await open(br), b = await open(br); await calm();
      for (let i = 0; i < 3; i++) await Promise.all([a.post("/api/folders", { add: "가" + i }), b.post("/api/folders", { add: "나" + i }), a.post("/api/vocab", { add: "단어" + i }), b.post("/api/vocab", { add: "낱말" + i })]);
      await calm(); let r = await look(br, async (t) => [(await t.send("GET", "/api/folders")).json.folders, (await t.send("GET", "/api/vocab")).json.words]);
      ok(J([...r[0]].sort()) === J(["가0", "가1", "가2", "나0", "나1", "나2", "화분"].sort()) && J([...r[1]].sort()) === J(["낱말0", "낱말1", "낱말2", "단어0", "단어1", "단어2"].sort()), "same moment: what both tabs add to a list is there: " + J(r));
      await Promise.all([save(a, A, { memo: "가 탭의 메모" }), save(b, A, { star: true }), save(a, A, { folder: "가0" }), save(b, A, { date: "2026-12-30" })]); await calm();
      r = await look(br, (t) => get(t, A)); ok(r.memo === "가 탭의 메모" && r.star === true && r.folder === "가0" && r.date === "2026-12-30", "same moment: fields of one record changed in two tabs are all there: " + J([r.memo, r.star, r.folder, r.date]));
      const sig = (await a.py.runPython("import sorigul as S\nS.text_sig('가 탭의 메모')"));
      const two = await Promise.all([save(a, A, { memo: "가 탭의 새 메모", known: { memo: [sig] } }), save(b, A, { memo: "나 탭의 새 메모", known: { memo: [sig] } })]); await calm();
      r = (await look(br, (t) => get(t, A))).memo; const won = two.findIndex((x) => !(x.json.changed || []).length), lost = two.findIndex((x) => J(x.json.changed) === '["memo"]');
      ok(won >= 0 && lost >= 0 && r === ["가 탭의 새 메모", "나 탭의 새 메모"][won], "same moment: the same text changed in both: one is stored, the other is told so: " + J([two.map((x) => x.json), r]));
      // 앞의 탭이 잠금을 쥔 채 멈춰 있으면(재워진 탭) 2초만 기다린다. 잠금이 없는 브라우저도 예전처럼 저장한다
      br.turn = { tab: a }; const t0 = Date.now(); ok((await b.post("/api/folders", { add: "기다린 폴더" })).code === 200 && Date.now() - t0 > 1500 && Date.now() - t0 < 6000, "same moment: a tab that never lets go is waited for two seconds only: " + (Date.now() - t0)); br.next();
      ok(br.line.length === 0, "same moment: and nothing waits after that"); await calm(); a.kill(); b.kill();
      br.locks = false; a = await open(br); ok((await a.post("/api/folders", { add: "잠금 없는 폴더" })).code === 200, "same moment: a browser without locks saves as before"); await calm(); a.kill();
    } catch (e) { ok(false, "same moment: " + (e && e.stack || e)); }
  }
}

console.log(pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
