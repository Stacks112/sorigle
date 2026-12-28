// 메모 안내와 AI 제목 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama): 설정 스위치, 첫 요약 뒤에 바뀐 제목과 '원래 제목으로',
// 직접 고친 제목, ⋯ 메뉴의 'AI로 제목 짓기'. 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_title.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-title)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, openPart, tipText } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-title";
const PY = process.env.PY || ROOT + "/venv/bin/python";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 300)));
};
const procs = [];
process.on("exit", () => procs.forEach(p => { try { process.kill(p.pid); } catch (e) {} }));

const RID = "20261222-140000-abcdef", RID2 = "20261222-130000-abcdef", RID3 = "20261222-120000-abcdef";
const AI_TITLE = "견적서 발송과 회의실 예약";      // stub/fake_ollama.py 가 짓는 제목

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  fs.mkdirSync(WORK + "/Sorigul/기록", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  const put = (id, o) => fs.writeFileSync(WORK + "/Sorigul/기록/" + id + ".json", JSON.stringify(Object.assign({ id, title: "화분 회의", filename: "화분 회의.m4a",
    created: Date.now() / 1000 - 60, date: "2026-12-22", people: "", duration: 1200, segments: [{ start: 0, end: 1, text: "가" }], docs: {},
    script: "[00:00] 화분 받침 이야기를 했습니다.\n\n[00:30] 창고 정리도 이야기했습니다." }, o)));
  put(RID, {});
  put(RID2, { title: "내가 적은 제목", created: Date.now() / 1000 - 600, docs: { minutes: { text: "# 회의록\n## 안건\n1. 화분 받침 사기 [00:00]", made: 1 } } });
  put(RID3, { title: "봄 안내", filename: "봄 안내.pdf", created: Date.now() / 1000 - 6000, source: "doc", pages: 1, duration: 0,
    segments: [{ page: 1, text: "봄에 씨앗을 뿌립니다." }], script: "[p.1] 봄에 씨앗을 뿌립니다. 물은 아침에 한 번 줍니다." });

  const PORT = await freePort(), OPORT = await freePort(), base = "http://127.0.0.1:" + PORT;
  const env = Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:" + OPORT });
  procs.push(spawn(PY, [ROOT + "/stub/fake_ollama.py", String(OPORT), "gemma3:4b"], { stdio: "ignore" }));
  procs.push(spawn(PY, [WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT)],
    { env, stdio: ["ignore", fs.openSync(WORK + "/server.out", "w"), fs.openSync(WORK + "/server.err", "w")] }));
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { try { up = (await fetch(base + "/api/ping")).ok; } catch (e) {} if (!up) await sleep(250); }
  if (!up) { console.log("FAIL server did not start"); process.exit(1); }
  const server = async p => (await fetch(base + p)).json();

  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e.stack || e)));
  vc.on("error", e => errors.push(String(e)));
  let lateTitle = null;      // 기록을 다시 받는 요청이 오면 한 번 부를 것
  const dom = new JSDOM(await (await fetch(base + "/")).text(), {
    url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.fetch = async (u, o = {}) => {
        const opts = { method: o.method || "GET", headers: o.headers };
        if (typeof o.body === "string") opts.body = o.body;
        if (lateTitle && /\/api\/record\?/.test(String(u)) && opts.method === "GET") { const f = lateTitle; lateTitle = null; const r = await fetch(new URL(u, base), opts); f(); return r; }
        return fetch(new URL(u, base), opts);
      };
      w.TextDecoder = TextDecoder;
      answerSure(w, () => true);
      w.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
      w.HTMLMediaElement.prototype.pause = function () {};
    }
  });
  const w = dom.window, d = w.document, $ = id => d.getElementById(id);
  const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(60); } return false; };
  const input = (id, v) => { $(id).value = v; $(id).dispatchEvent(new w.Event("input", { bubbles: true })); };
  const statuses = [];
  new w.MutationObserver(() => { const t = $("ai-status").textContent; if (t && statuses[statuses.length - 1] !== t) statuses.push(t); })
    .observe($("ai-status"), { childList: true, characterData: true, subtree: true });
  await until(() => w.sorigul, 3000);

  // 새 받아쓰기 창과 설정
  w.sorigul.openNew(null); $("new-adv-btn").click();      // 메모는 ‘자세한 설정’ 안에 있다
  check("new dialog: a line says the memo is used", /요약, 회의록, 할 일을 만들 때 반영돼요/.test(tipText(d, "new-memo-hint")) && $("new-memo").getAttribute("aria-describedby") === "new-memo-hint");
  d.querySelector("#dlg-new .dlg-head button").click();
  w.sorigul.openSettings(); $("settab-ai").click();
  await sleep(300);
  check("settings: switch on by default with one line", vis("set-ai-title") && $("set-ai-title").checked && /직접 적은 제목은 바꾸지 않아요/.test($("dlg-settings").textContent));
  $("set-ai-title").click();
  check("settings: off is saved", await until(async () => (await server("/api/settings")).ai_title === false, 3000));
  await until(() => !$("set-ai-title").checked, 1000);
  $("set-ai-title").click();
  check("settings: on again", await until(async () => (await server("/api/settings")).ai_title === true, 3000));
  $("set-done").click();

  // 첫 요약
  await w.sorigul.openRecord(RID);
  check("AI ready", await until(() => vis("ai-ready"), 15000));
  const info = () => openPart(d, "btn-rec-info"), dot = () => $("btn-rec-info").classList.contains("on");
  info(); check("before a summary: no note, no dot on the details button", $("rec-title").value === "화분 회의" && vis("rec-date") && !vis("title-note") && !dot());
  $("btn-rec-more").click();
  check("menu item is there but disabled without a summary", vis("menu") && $("btn-ai-title") && $("btn-ai-title").disabled && $("btn-ai-title").textContent === "AI로 제목 짓기");
  $("btn-rec-more").click();
  $("tab-memo").click();
  check("memo panel: a line says it is used and how to refresh", /적는 대로 자동으로 저장돼요.*요약, 회의록, 할 일을 만들 때 반영돼요. 메모를 고친 뒤 다시 만들면/.test(tipText(d, "memo-hint")));
  input("memo", "이서연 이름 확인");
  $("tab-summary").click();
  $("btn-make").click();       // 저장을 기다리지 않고 바로 누른다
  check("title changes after the first summary", await until(() => $("rec-title").value === AI_TITLE, 15000), $("rec-title").value);
  check("a dot on the details button", dot() && /살펴볼 것/.test($("btn-rec-info").getAttribute("aria-label")));
  info(); check("note with the way back", vis("title-note") && /AI가 지은 제목이에요/.test($("title-note").textContent) && $("btn-title-undo").textContent === "원래 제목으로" && $("btn-title-undo").title === "화분 회의");
  check("summary shown, window title follows", /견적/.test($("doc-view").textContent) && d.title === AI_TITLE + " · 소리글");
  check("no odd status text while naming", statuses.length > 0 && !statuses.some(t => /undefined|\/1\)/.test(t)), statuses);
  const chats = (await (await fetch("http://127.0.0.1:" + OPORT + "/__log")).json()).filter(x => x.chat);
  check("the memo typed just before pressing was sent", chats[0].memo === "이서연 이름 확인", chats.map(x => x.memo));
  $("btn-title-undo").click();
  check("undo: the old title is back, note gone", await until(() => $("rec-title").value === "화분 회의", 3000) && !vis("title-note") && !dot() && d.title === "화분 회의 · 소리글");
  check("undo: saved on the server", (await server("/api/record?id=" + RID)).title === "화분 회의");

  // 메뉴에서 직접 짓기
  $("btn-rec-more").click();
  check("menu item enabled with a summary", !$("btn-ai-title").disabled);
  $("btn-ai-title").click();
  check("named again by hand", await until(() => $("rec-title").value === AI_TITLE && dot() && info() && vis("title-note"), 10000));
  check("toast says so", await until(() => /제목을 새로 지었어요/.test($("toast").textContent), 2000), $("toast").textContent);
  input("rec-title", "내가 고친 제목");
  check("typing in the title hides the note at once", !vis("title-note"));
  check("typed title saved", await until(async () => { const r = await server("/api/record?id=" + RID); return r.title === "내가 고친 제목" && r.title_ai === false; }, 4000));

  // 일이 끝나 기록을 다시 받는 사이에 제목을 고치면 고친 것이 남는다
  await until(() => vis("ai-ready"), 5000);
  $("btn-make").click();
  lateTitle = () => input("rec-title", "그사이 고침");
  await until(() => $("rec-title").value === "그사이 고침", 10000);
  await sleep(1500);
  check("a title typed meanwhile is kept", $("rec-title").value === "그사이 고침" && (await server("/api/record?id=" + RID)).title === "그사이 고침");

  // 내 기록 목록의 메뉴
  await until(() => vis("ai-ready"), 8000);
  w.sorigul.records();
  const row = id => d.querySelector('#rec-rows tr[data-id="' + id + '"]');
  await until(() => row(RID2) && row(RID3), 3000);
  const menu = id => row(id).querySelector("td:last-child button").click();
  menu(RID3);
  check("list menu: disabled for a record without a summary", $("btn-ai-title").disabled);
  menu(RID3);
  menu(RID2);
  check("list menu: enabled with minutes", !$("btn-ai-title").disabled);
  $("btn-ai-title").click();
  check("list: the row gets the new title", await until(() => row(RID2).querySelector(".ttl b").textContent === AI_TITLE, 10000));
  check("list: hand-made title can be brought back", (await server("/api/record?id=" + RID2)).title_auto_from === "내가 적은 제목");

  // 문서 기록
  await w.sorigul.openRecord(RID3);
  $("tab-memo").click();
  check("document: the memo line speaks of the summary only", /메모는 요약을 만들 때 반영돼요/.test($("memo-hint").textContent) && !/회의록/.test($("memo-hint").textContent));
  $("tab-summary").click();
  await until(() => vis("ai-ready"), 8000);
  $("btn-make").click();
  check("document: named after its first summary", await until(() => $("rec-title").value === AI_TITLE && dot() && info() && vis("title-note"), 15000));

  check("no page errors", errors.length === 0, errors);
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); process.exit(1); });
