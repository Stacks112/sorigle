// 줄 하나 고치기(고친 말이 자막 파일에 들어가는지), 일정 알림(시작 10분 전·시작할 때), 글을 쓰는 언어 고르기 화면 시험
// (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 AI). 화면의 날짜는 2026년 12월 12일로 고정하고 시각만 시험에서 옮긴다.
// 마이크·녹음·시스템 알림은 흉내 낸 것이다. 시험에 쓰는 글과 일정은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_inline.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-inline)
process.env.TZ = "Asia/Seoul";
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, openPart } = require("./kit.js");
const fs = require("fs"), net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-inline";
const PY = process.env.PY || ROOT + "/venv/bin/python";
const at = (h, m, s) => new Date(2026, 11, 12, h, m, s || 0).getTime();
let NOW = at(15, 0);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 500)));
};
const procs = [];
process.on("exit", () => procs.forEach(p => { try { process.kill(p.pid); } catch (e) {} }));
const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(40); } return false; };

const RID = "20261212-100000-abcdef", DOC = "20261212-100001-abcdee", MADE = "20261212-100002-abcded";
const SCRIPT = "[00:00] 하늘: 초록 받침으로 정했어요. 창가에 둘게요.\n\n[00:30] 참석자 2: 물은 월요일에 줍니다.\n\n[00:40] 하늘: 온실은 비워 둬요.\n";
const rec = (id, o) => Object.assign({ id, title: "화분 회의", filename: "가.m4a", created: at(9, 0) / 1000, date: "2026-12-12", people: "", duration: 60, docs: {}, title_by: "user" }, o);
const RECS = [
  rec(RID, { script: SCRIPT, audio: RID + ".m4a", spk_names: { 1: "하늘" }, marks: [30],
    segments: [{ start: 0, end: 4, text: "초록 받침으로 정했어요.", spk: 1 }, { start: 4, end: 8, text: "창가에 둘게요.", spk: 1 }, { start: 30, end: 33, text: "물은 월요일에 줍니다.", spk: 2 }, { start: 40, end: 44, text: "온실은 비워 둬요.", spk: 1 }] }),
  rec(DOC, { title: "화단 안내서", filename: "화단.pdf", duration: 0, source: "doc", pages: 2, script: "[p.1] 첫 문단입니다.\n\n둘째 문단입니다.\n\n[p.2] 둘째 쪽입니다.\n",
    segments: [{ page: 1, text: "첫 문단입니다.\n\n둘째 문단입니다." }, { page: 2, text: "둘째 쪽입니다." }] }),
  rec(MADE, { script: "[00:00] 받침을 새로 사기로 했습니다. 금요일까지 합니다.\n", segments: [{ start: 0, end: 5, text: "받침을 새로 사기로 했습니다. 금요일까지 합니다." }],
    docs: { tasks: { text: "TBD | Water the plants | None | -\nMinji | Buy pots | Friday | [00:00]\nOwner | Task | Due", lang: "en" } } }),
];
const ics = evs => "BEGIN:VCALENDAR\r\nVERSION:2.0\r\n" + evs.map(e => "BEGIN:VEVENT\r\n" + e.join("\r\n") + "\r\nEND:VEVENT\r\n").join("") + "END:VCALENDAR\r\n";
const ev = (id, hm, title) => ["UID:" + id + "@test", "DTSTART;TZID=Asia/Seoul:20261212T" + hm + "00", "DTEND;TZID=Asia/Seoul:20261212T235900", "SUMMARY:" + title];
const EVENTS = ics([ev("pots", "1600", "화분 고르기"), ev("soil", "1700", "흙 고르기"), ev("late", "1800", "씨앗 나눔"), ["UID:all@test", "DTSTART;VALUE=DATE:20261212", "SUMMARY:온실 생일"],
  ["UID:next@test", "DTSTART;TZID=Asia/Seoul:20261213T160000", "SUMMARY:내일 일정"]]);

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true }); fs.mkdirSync(WORK + "/Sorigul/기록", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  RECS.forEach(r => fs.writeFileSync(WORK + "/Sorigul/기록/" + r.id + ".json", JSON.stringify(r)));
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID + ".m4a", "not a real sound");
  const PORT = await freePort(), OPORT = await freePort(), base = "http://127.0.0.1:" + PORT, ol = "http://127.0.0.1:" + OPORT;
  procs.push(spawn(PY, [ROOT + "/stub/fake_ollama.py", String(OPORT), "gemma3:4b"], { stdio: "ignore" }));
  procs.push(spawn(PY, [WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT)],
    { env: Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: ol }), stdio: ["ignore", fs.openSync(WORK + "/server.out", "w"), fs.openSync(WORK + "/server.err", "w")] }));
  if (!await until(async () => (await (await fetch(base + "/api/state?ai=1")).json()).ai.running, 20000)) { console.log("FAIL server did not start"); process.exit(1); }
  const server = async p => (await fetch(base + p)).json(), text = async p => (await fetch(base + p)).text();
  const post = (p, body) => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body || {}) });
  await post("/api/settings", { ai_title: false });
  const html = await text("/");

  const errors = [], SOUND = new Uint8Array(fs.readFileSync(ROOT + "/t/short.mp3"));
  // perm: 알림 허용 상태("default"|"granted"|"denied"|null=알림이 없는 창), answer: 허용을 물었을 때의 답, keep: 이어 쓸 저장소
  async function open(o) {
    const vc = new VirtualConsole(), st = Object.assign({ perm: "default", answer: "granted", asked: 0, notes: [], calls: [], saves: [], beacons: [] }, o || {});
    vc.on("jsdomError", e => errors.push(String(e.stack || e))); vc.on("error", e => errors.push(String(e)));
    const dom = new JSDOM(html, { url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
      beforeParse(w) {
        const RealDate = w.Date;
        w.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(NOW); } static now() { return NOW; } };
        if (o && o.keep) { for (const k of ["localStorage", "sessionStorage"]) Object.keys(o.keep[k]).forEach(n => w[k].setItem(n, o.keep[k][n])); }
        const bytes = b => new Promise(res => { const r = new w.FileReader(); r.onload = () => res(Buffer.from(new Uint8Array(r.result))); r.readAsArrayBuffer(b); });
        w.fetch = async (u, p = {}) => {
          const opts = { method: p.method || "GET", headers: p.headers };
          if (typeof p.body === "string") opts.body = p.body; else if (p.body instanceof w.Blob) opts.body = await bytes(p.body);
          st.calls.push(opts.method + " " + u);
          if (u.startsWith("/api/record/save")) st.saves.push(JSON.parse(opts.body));
          return fetch(new URL(u, base), opts);
        };
        w.HTMLMediaElement.prototype.play = function () { this._p = false; return Promise.resolve(); }; w.HTMLMediaElement.prototype.pause = function () { this._p = true; };
        Object.defineProperty(w.HTMLMediaElement.prototype, "paused", { configurable: true, get() { return this._p !== false; } });
        Object.defineProperty(w.HTMLMediaElement.prototype, "currentTime", { configurable: true, get() { return this._t || 0; }, set(v) { this._t = v; } });
        answerSure(w, () => true);
        w.navigator.sendBeacon = (u, b) => { st.beacons.push([u, b]); return true; };
        if (st.perm) {
          w.Notification = class { constructor(t, n) { st.notes.push([t, n.body]); } static get permission() { return st.perm; } static requestPermission() { st.asked++; st.perm = st.answer; return Promise.resolve(st.perm); } };
        }
        const track = { stop() {}, addEventListener() {}, kind: "audio" };
        Object.defineProperty(w.navigator, "mediaDevices", { configurable: true, value: { getUserMedia: () => Promise.resolve({ getTracks: () => [track], getAudioTracks: () => [track] }) } });
        w.MediaRecorder = class {
          constructor() { this.state = "inactive"; }
          static isTypeSupported() { return true; }
          start() { this.state = "recording"; }
          stop() { this.state = "inactive"; setTimeout(() => { this.ondataavailable({ data: new w.Blob([SOUND]) }); this.onstop(); }, 20); }
        };
      } });
    await until(() => dom.window.sorigul, 3000);
    return { w: dom.window, d: dom.window.document, st, close() { const keep = { localStorage: { ...dom.window.localStorage }, sessionStorage: { ...dom.window.sessionStorage } }; dom.window.close(); return keep; } };
  }
  let P = await open(), w = P.w, d = P.d, st = P.st;
  const $ = id => d.getElementById(id);
  const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  const rows = () => Array.from(d.querySelectorAll("#script-rows .srow"));
  const pen = i => rows()[i].querySelector("button.line-btn"), field = () => d.querySelector("#script-rows textarea");
  const key = (e, k, o) => e.dispatchEvent(new w.KeyboardEvent("keydown", Object.assign({ key: k, bubbles: true, cancelable: true }, o || {})));
  const toast = () => $("toast").classList.contains("show") ? $("toast-text").textContent : "";
  const saved = async n => await until(() => st.saves.length === n, 3000) && await until(() => $("save-state").textContent === "저장됨", 3000);

  // ================================================================ 줄 하나 고치기
  await w.sorigul.openRecord(RID, { tab: "summary" });
  check("every line has a pencil with a name", rows().length === 3 && rows().every(r => r.querySelectorAll("button.line-btn").length === 1) && pen(0).getAttribute("aria-label") === "00:00 줄 고치기");
  const srt0 = await text("/api/record/srt?id=" + RID);
  pen(1).click();
  check("field holds only that line's words; time, speaker and bookmark stay", field() && field().value === "물은 월요일에 줍니다." && d.activeElement === field() && rows()[1].querySelector(".stamp").textContent === "00:30" &&
    rows()[1].querySelector(".spk").textContent === "참석자 2" && vis(rows()[1].querySelector(".mark-btn")) && !vis(rows()[1].querySelector(".stext")), field() && field().value);
  field().value = "물은 화요일에 줍니다."; key(field(), "Escape");
  check("Esc: nothing changes, nothing is saved", !field() && rows()[1].querySelector(".stext").textContent === "물은 월요일에 줍니다." && d.activeElement === pen(1) && st.saves.length === 0 && vis("view-rec"));
  pen(1).click(); key(field(), "Enter");
  check("Enter without a change saves nothing", !field() && st.saves.length === 0);

  // 재생 중: 강조가 옮겨 가도 고치는 줄과 포커스를 건드리지 않는다
  pen(1).click();
  const f = field(); f.value = "물은 화요일 아침에 줍니다.";
  $("audio").play(); $("audio").currentTime = 31; $("audio").dispatchEvent(new w.Event("timeupdate"));
  const nowRow = rows().findIndex(r => r.classList.contains("now"));
  $("audio").currentTime = 41; $("audio").dispatchEvent(new w.Event("timeupdate"));
  check("playback moves the highlight but leaves the field and focus alone", nowRow === 1 && rows()[2].classList.contains("now") && field() === f && d.activeElement === f && f.value === "물은 화요일 아침에 줍니다.");
  await sleep(1300);      // 상태 확인이 한 번 지나가도
  check("a state poll leaves it alone too", field() === f && d.activeElement === f);
  key(f, "Enter", { isComposing: true });
  check("Enter that finishes a Korean syllable does not save", field() === f && st.saves.length === 0);
  key(f, "Enter");
  $("audio").pause();
  check("Enter saves", !field() && await saved(1), st.saves);
  check("the line shows the new words, focus back on the pencil", rows()[1].querySelector(".stext").textContent === "물은 화요일 아침에 줍니다." && d.activeElement === pen(1));
  check("only that line of the script differs", st.saves[0].script === SCRIPT.replace("월요일에", "화요일 아침에") && Object.keys(st.saves[0]).join() === "script,known", st.saves[0]);
  let r = await server("/api/record?id=" + RID), srt = await text("/api/record/srt?id=" + RID);
  check("srt carries the new words, the rest is the same", srt === srt0.replace("월요일에", "화요일 아침에") && srt !== srt0, srt);
  check("not loose; bookmark kept", r.script_edited_loose === false && r.marks.join() === "30", [r.script_edited_loose, r.marks]);
  check("sentences are drawn again", await until(() => rows()[1].querySelector(".sent"), 2000));

  // 조각이 둘인 줄, 붙여 넣은 줄바꿈, 벗어나면 저장
  pen(0).click(); field().value = "초록 받침으로 정했어요.\n창가 말고 문 옆에 둘게요."; pen(2).click();
  check("moving to another line saves the first one", field() && field().value === "온실은 비워 둬요." && await saved(2), st.saves.length);
  key(field(), "Escape");
  srt = await text("/api/record/srt?id=" + RID); r = await server("/api/record?id=" + RID);
  check("a line made of two pieces: words go to their own piece, times stay", /00:00:00,000 --> 00:00:04,000\s+하늘: 초록 받침으로 정했어요\./.test(srt.replace(/\r/g, "")) && /00:00:04,000 --> 00:00:08,000\s+하늘: 창가 말고 문 옆에 둘게요\./.test(srt.replace(/\r/g, "")) && r.script_edited_loose === false, srt);
  check("a pasted line break becomes a space", r.script.startsWith("[00:00] 하늘: 초록 받침으로 정했어요. 창가 말고 문 옆에 둘게요.\n\n[00:30]"), r.script);
  pen(2).click(); field().value = "온실은 잠가 둬요."; field().blur();
  check("leaving the field saves", !field() && await saved(3) && (await server("/api/record?id=" + RID)).script.includes("[00:40] 하늘: 온실은 잠가 둬요."));

  // 빈 글은 받지 않는다
  pen(2).click(); field().value = "  "; key(field(), "Enter");
  check("empty text: refused, field stays, points to the whole editor", !!field() && toast().includes("고치기") && st.saves.length === 3, toast());
  Array.from(d.querySelectorAll(".lineedit button")).find(b => b.textContent === "취소").click();
  check("취소 puts the old words back", !field() && rows()[2].querySelector(".stext").textContent === "온실은 잠가 둬요.");
  pen(2).click(); field().value = ""; field().blur(); await sleep(50);
  check("empty and leaving: old words stay", !field() && rows()[2].querySelector(".stext").textContent === "온실은 잠가 둬요." && st.saves.length === 3);
  pen(2).click(); field().value = "하늘: [00:10] 온실"; key(field(), "Enter"); await saved(4);
  r = await server("/api/record?id=" + RID);
  check("words that look like marks do not change time or speaker", r.script.includes("[00:40] 하늘: 하늘: [00:10] 온실") && r.script_edited_loose === false && r.marks.join() === "30", r.script);

  // 찾기, 전체 고치기와 함께
  $("script-q").value = "문 옆"; $("script-q").dispatchEvent(new w.Event("input"));
  pen(0).click(); field().value = "초록 받침으로 정했어요. 문 옆, 문 옆에 둘게요."; key(field(), "Enter"); await saved(5);
  check("search marks follow the edit", await until(() => rows()[0].querySelectorAll("mark").length === 2, 2000) && $("script-count").textContent === "1 / 2", $("script-count").textContent);
  $("script-q").value = ""; $("script-q").dispatchEvent(new w.Event("input"));
  pen(1).click(); field().value = "물은 수요일에 줍니다."; $("btn-edit-script").click();
  check("opening the whole editor keeps the line being edited", !$("text").classList.contains("hidden") && $("text").value.includes("[00:30] 참석자 2: 물은 수요일에 줍니다."), $("text").value);
  $("btn-edit-script").click(); await saved(6);
  check("whole editor still works, lines redrawn", rows().length === 3 && rows()[1].querySelector(".stext").textContent === "물은 수요일에 줍니다.");
  pen(1).click(); field().value = "물은 목요일에 줍니다."; w.dispatchEvent(new w.Event("pagehide"));
  check("closing the window sends the line", st.beacons.some(b => b[0].startsWith("/api/record/save") && JSON.parse(b[1]).script.includes("물은 목요일에 줍니다.")), st.beacons);
  check("a window that was not closed after all saves it itself", await until(async () => (await server("/api/record?id=" + RID)).script.includes("물은 목요일에 줍니다."), 6000));

  // 문서: 문단 하나씩
  await w.sorigul.openRecord(DOC, { tab: "summary" });
  check("document: a pencil on every paragraph", rows().length === 3 && pen(0).getAttribute("aria-label") === "1쪽 문단 고치기" && !d.querySelector("#script-rows .mark-btn"));
  let n = st.saves.length;
  pen(1).click(); field().value = "[p.9] 고친 문단입니다."; key(field(), "Enter"); await saved(n + 1);
  r = await server("/api/record?id=" + DOC);
  let disk = JSON.parse(fs.readFileSync(WORK + "/Sorigul/기록/" + DOC + ".json", "utf8"));
  check("document: the page's text follows, other pages stay", r.script === "[p.1] 첫 문단입니다.\n\n[ p.9] 고친 문단입니다.\n\n[p.2] 둘째 쪽입니다.\n" && disk.segments[0].text === "첫 문단입니다.\n\n[ p.9] 고친 문단입니다." &&
    disk.segments[1].text === "둘째 쪽입니다." && !r.script_edited_loose, disk.segments);
  pen(0).click(); field().value = "새 첫 문단입니다."; key(field(), "Enter"); await saved(n + 2);
  check("document: the page mark stays in front", (await server("/api/record?id=" + DOC)).script.startsWith("[p.1] 새 첫 문단입니다.\n") && d.querySelectorAll("#script-rows .pagehead").length === 2);

  // ================================================================ 요약 언어
  await w.sorigul.openRecord(MADE, { tab: "summary" });
  await until(() => vis("ai-ready"), 5000);
  check("language: default Korean, next to the form", openPart(d, "btn-doc-opts").contains($("lang-row")) && vis("lang-row") && $("doc-lang").value === "ko" && $("doc-lang-label").textContent === "요약 언어" && Array.from($("doc-lang").options).map(o => o.textContent).join() === "한국어,English,日本語,中文" && $("doc-lang-note").textContent === "");
  w.sorigul.setDocTab("tasks");
  const people = () => Array.from(d.querySelectorAll("#people .person")).map(p => [p.querySelector("h4 span").textContent, p.querySelector("li").textContent]);
  check("to-dos in English are read as a table, 'TBD' last", JSON.stringify(people()) === JSON.stringify([["Minji (1)", "Buy pots · Friday00:00"], ["TBD (1)", "Water the plants"]]), people());
  check("label: written in English", $("doc-note").textContent === "English로 씀" && $("doc-lang-label").textContent === "할 일 언어", $("doc-note").textContent);
  w.sorigul.setDocTab("quiz");
  check("no language row on tabs that do not use it", !vis("lang-row"));
  w.sorigul.setDocTab("summary");
  $("doc-lang").value = "ja"; $("doc-lang").dispatchEvent(new w.Event("change"));
  check("choice: warns that a small model may be clumsy", $("doc-lang-note").textContent.includes("서투를 수 있어요"));
  $("btn-make").click();
  check("the choice is saved before the job starts and the document is in that language", await until(() => $("doc-view").textContent.includes("ひと目でわかる要点") && $("doc-note").textContent.includes("日本語로 씀"), 15000), [$("doc-view").textContent, $("doc-note").textContent]);
  r = await server("/api/record?id=" + MADE);
  check("record remembers it, tasks keep theirs", r.doc_lang === "ja" && r.docs.summary.lang === "ja" && r.docs.tasks.lang === "en" && (await server("/api/settings")).doc_lang === "ja", [r.doc_lang, r.docs]);
  $("trans-doc-lang").value = "ja"; $("btn-trans-doc").click();
  check("translating into the same language: says so", await until(() => vis("ai-error") && $("ai-error").textContent.includes("이미 일본어로 쓰여"), 4000), $("ai-error").textContent);
  w.sorigul.home(); $("card-file").click(); $("new-adv-btn").click();      // 글의 언어는 ‘자세한 설정’ 안에 있다
  $("auto").value = "none"; $("auto").dispatchEvent(new w.Event("change"));
  check("new dialog: no language without automatic documents", !vis("auto-lang-field"));
  $("auto").value = "summary"; $("auto").dispatchEvent(new w.Event("change"));
  check("new dialog: last choice is the default", vis("auto-lang-field") && $("auto-lang").value === "ja");
  $("auto-lang").value = "en";
  Object.defineProperty($("file"), "files", { configurable: true, value: [new w.File([SOUND], "가나다.mp3")] }); $("file").dispatchEvent(new w.Event("change"));
  $("btn-start").click();
  check("automatic summary in the chosen language", await until(() => vis("view-rec") && $("doc-view").textContent.includes("At a glance"), 20000) && st.calls.some(c => c.startsWith("POST /api/start") && c.includes("&doc_lang=en")), $("doc-view").textContent);
  check("English note", $("doc-note").textContent.endsWith("English로 씀") && $("doc-lang").value === "en", $("doc-note").textContent);

  // ================================================================ 일정 알림
  await post("/api/events/import", EVENTS);
  P.close();
  const swap = p => { P = p; w = p.w; d = p.d; st = p.st; };
  const cards = () => Array.from($("event-notice").children).map(c => [c.querySelector("b").textContent, c.querySelector(".note").textContent]);
  const press = t => Array.from($("event-notice").querySelectorAll("button")).find(b => b.textContent === t).click();
  // 시각을 옮기고, 상태 확인(poll)이 그 시각에 한 번 살펴볼 때까지 기다린다
  const go = async (h, m, s) => { NOW = at(h, m, s); const n0 = st.calls.filter(c => c.startsWith("GET /api/state")).length; w.sorigul.home(); await until(() => st.calls.filter(c => c.startsWith("GET /api/state")).length > n0, 6000); await sleep(150); };
  NOW = at(15, 30);
  swap(await open());
  await until(() => vis("home-events"), 3000); await go(15, 40);
  check("20 minutes before: nothing", cards().length === 0, cards());
  await go(15, 49, 59);
  check("just over 10 minutes before: nothing", cards().length === 0, cards());
  await go(15, 50, 30);
  check("within 10 minutes: banner with title and time", JSON.stringify(cards()) === JSON.stringify([["화분 고르기", "16:00 · 10분 뒤에 시작해요."]]) && $("event-notice").getAttribute("role") === "status", cards());
  check("two buttons", Array.from($("event-notice").querySelectorAll("button")).map(b => b.textContent).join() === "녹음 시작,닫기");
  check("no permission prompt, no system notice by itself", st.asked === 0 && st.notes.length === 0);
  await go(15, 52);
  check("not repeated while it stands", cards().length === 1 && cards()[0][1].includes("10분 뒤"));
  press("닫기");
  check("닫기 closes it", cards().length === 0);
  await go(15, 55);
  check("not again before the start", cards().length === 0);
  let keep = P.close();
  swap(await open({ keep })); await until(() => vis("home-events"), 3000); await go(15, 56);
  check("not again after a reload either", cards().length === 0, cards());
  await go(16, 0, 5);
  check("at the start: once more", JSON.stringify(cards()) === JSON.stringify([["화분 고르기", "16:00 · 일정이 시작할 시간이에요."]]), cards());
  press("닫기"); await go(16, 2);
  check("never a third time", cards().length === 0);
  await go(16, 40);
  check("all-day, tomorrow's and later events stay quiet", cards().length === 0, cards());

  // 설정: 허용을 묻는 창은 켤 때만
  w.sorigul.openSettings(); $("settab-notify").click();
  const toggle = on => { $("set-event-notify").checked = on; $("set-event-notify").dispatchEvent(new w.Event("change")); };
  check("setting: off at first, nothing asked", !$("set-event-notify").checked && st.asked === 0);
  st.answer = "denied"; toggle(true);
  check("denied: switch goes back, says so, banner stays", await until(() => vis("event-notify-note") && $("event-notify-note").textContent.includes("막혀 있어서"), 2000) && !$("set-event-notify").checked && st.asked === 1, $("event-notify-note").textContent);
  toggle(true);
  check("denied before: not asked again", st.asked === 1 && !$("set-event-notify").checked);
  st.perm = "default"; st.answer = "granted"; toggle(true);
  check("allowed: on and remembered", await until(() => JSON.parse(w.localStorage.getItem("sorigul.newOptions")).eventNotify === true, 2000) && $("set-event-notify").checked && st.asked === 2 && !vis("event-notify-note"));
  $("set-done").click();
  await go(16, 51);
  check("system notice with the same text, once", st.notes.length === 1 && st.notes[0].join() === "흙 고르기,17:00 · 9분 뒤에 시작해요." && cards()[0].join() === st.notes[0].join(), [st.notes, cards()]);

  // 배너의 ‘녹음 시작’: ‘이 일정으로 녹음’과 같다. 녹음하는 동안에는 아무것도 알리지 않는다
  w.sorigul.openSettings(); press("녹음 시작");
  check("녹음 시작: recorder filled from the event, dialogs closed", vis("view-recorder") && !vis("dlg-settings") && $("recorder-title").value === "흙 고르기" && $("recorder-memo").value.includes("일정 이름: 흙 고르기") && cards().length === 0, $("recorder-title").value);
  $("btn-rec-start").click(); await until(() => !$("btn-rec-stop").disabled, 2000);
  NOW = at(17, 0, 10); await sleep(4500);
  check("recording: silent at the start time", cards().length === 0 && st.notes.length === 1);
  NOW = at(17, 55); await sleep(4500);
  check("recording: other events are silent too", cards().length === 0 && st.notes.length === 1, st.notes);
  $("btn-rec-stop").click();
  check("recorded: the record is linked to the event", await until(() => vis("view-rec") && $("rec-title").value === "흙 고르기", 15000), $("rec-title").value);
  NOW = at(17, 1); await sleep(300); await go(17, 2);
  check("an event that was recorded is not told again", !cards().some(c => c[0] === "흙 고르기"), cards());
  await go(17, 57);
  check("after the recording the next event is told", cards().length === 1 && cards()[0][0] === "씨앗 나눔" && st.notes.length === 2, [cards(), st.notes]);
  await go(18, 0, 30);
  check("start time replaces the earlier banner", cards().length === 1 && cards()[0][1] === "18:00 · 일정이 시작할 시간이에요." && st.notes.length === 3, cards());
  await go(18, 31);
  check("an old banner goes away", cards().length === 0, cards());
  P.close();

  // 알림이 없는 창
  swap(await open({ perm: null }));
  w.sorigul.openSettings(); $("settab-notify").click(); toggle(true);
  check("no notifications in this window: says so", !$("set-event-notify").checked && $("event-notify-note").textContent.includes("보낼 수 없어요"));
  P.close();

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed " + (e.stack || e)); process.exit(1); });
