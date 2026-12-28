// 보낼 글(요약·회의록 아래) 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama).
// 받아쓰기를 하지 않고 기록 파일을 직접 만들어서 연다. 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_rewrite.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-rewrite)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, openPart } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-rewrite";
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

const RID = "20261222-140000-abcdef", RID2 = "20261222-140001-abcdee", DOC = "20261222-140002-abcded";
const SUMMARY = "## 한눈에 보기\n견적 이야기 [00:00]\n\n## 결정된 것\n- 금요일까지 발송 [00:03]";
function makeRecord(rid, title, extra) {
  return Object.assign({ id: rid, title: title, filename: "가.m4a", created: Date.now() / 1000, date: "2026-12-22", people: "김민지", duration: 60,
    script: "[00:00] 견적 이야기를 했습니다.", segments: [{ start: 0, end: 1, text: "가" }], docs: {} }, extra || {});
}

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  fs.mkdirSync(WORK + "/Sorigul/기록", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  const put = r => fs.writeFileSync(WORK + "/Sorigul/기록/" + r.id + ".json", JSON.stringify(r));
  put(makeRecord(RID, "견적 회의", { docs: { summary: { text: SUMMARY }, minutes: { text: "# 회의록\n- 참석자: 김민지" }, tasks: { text: "김민지 | 견적서 | 금요일 | -" } } }));
  put(makeRecord(RID2, "만든 글 없음"));
  put(makeRecord(DOC, "문서", { source: "doc", pages: 1, duration: 0, script: "[p.1] 달빛 문서입니다.", segments: [{ page: 1, text: "달빛 문서입니다." }], docs: { summary: { text: "- 요점 [p.1]" } } }));

  const PORT = await freePort(), OPORT = await freePort(), base = "http://127.0.0.1:" + PORT;
  const env = Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:" + OPORT });
  const stub = spawn(PY, [ROOT + "/stub/fake_ollama.py", String(OPORT), "gemma3:4b", "--slow"], { stdio: "ignore" });
  procs.push(stub);
  const srv = spawn(PY, [WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT)],
    { env, stdio: ["ignore", fs.openSync(WORK + "/server.out", "w"), fs.openSync(WORK + "/server.err", "w")] });
  procs.push(srv);
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { try { up = (await fetch(base + "/api/ping")).ok; } catch (e) {} if (!up) await sleep(250); }
  if (!up) { console.log("FAIL server did not start"); process.exit(1); }
  const server = async p => (await fetch(base + p)).json();

  const errors = [], started = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e.stack || e)));
  vc.on("error", e => errors.push(String(e)));
  let confirmAnswer = true, confirms = 0;
  const html = await (await fetch(base + "/")).text();
  const dom = new JSDOM(html, {
    url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.fetch = (u, o = {}) => {
        const opts = { method: o.method || "GET", headers: o.headers };
        if (typeof o.body === "string") opts.body = o.body;
        if (/kinds=rewrite/.test(String(u))) started.push(String(u));
        return fetch(new URL(u, base), opts);
      };
      answerSure(w, () => { confirms++; return confirmAnswer; });
      w.URL.createObjectURL = () => "blob:x"; w.URL.revokeObjectURL = () => {};
      Object.defineProperty(w.navigator, "clipboard", { value: { writeText: t => { w.__clip = t; return Promise.resolve(); } } });
      w.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
      w.HTMLMediaElement.prototype.pause = function () {};
    }
  });
  const w = dom.window, d = w.document, $ = id => d.getElementById(id);
  const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(100); } return false; };
  const card = to => d.querySelector('#rewrite-list .rewritecard[data-to="' + to + '"]');

  await until(() => w.sorigul, 3000);
  await w.sorigul.openRecord(RID);
  await until(() => vis("view-rec"), 4000);
  check("AI ready", await until(() => vis("ai-ready") && !$("btn-rewrite").disabled, 15000));
  check("button in the menu of the summary, no panel yet", openPart(d, "btn-doc-more").contains($("btn-rewrite")) && vis("btn-rewrite") && $("btn-rewrite").textContent === "보낼 글 만들기" && !vis("rewrite-box"));
  $("btn-rewrite").click();
  check("menu with two choices", $("btn-rewrite-messenger").textContent === "메신저용 짧은 글" && $("btn-rewrite-mail").textContent === "메일로 보낼 글" && $("btn-rewrite").getAttribute("aria-expanded") === "true");

  // 고친 요약을 바로 이어서 만들어도 고친 글로 쓴다
  $("btn-doc-edit").click();
  check("editing: button off", $("btn-rewrite").disabled);
  $("doc").value = SUMMARY + "\n- 덧붙인 줄"; $("doc").dispatchEvent(new w.Event("input", { bubbles: true }));
  $("btn-doc-edit").click();
  $("btn-rewrite").click(); $("btn-rewrite-messenger").click();
  check("request: of, to, model", await until(() => started.length === 1, 3000) && /kinds=rewrite&of=summary&to=messenger&model=gemma3/.test(started[0]), started);
  check("progress line and stop button", await until(() => vis("ai-run") && $("ai-status").textContent === "메신저용 짧은 글을 쓰는 중…" && vis("btn-ai-cancel"), 8000), $("ai-status").textContent);
  check("the text appears while it is written", await until(() => card("messenger") && card("messenger").classList.contains("live") && /견적서/.test(card("messenger").textContent), 8000) && !card("messenger").querySelector("button") && $("btn-rewrite").disabled);
  check("done: card under the summary", await until(() => card("messenger") && !card("messenger").classList.contains("live"), 20000) && vis("rewrite-box") && !!($("doc-view").compareDocumentPosition($("rewrite-box")) & w.Node.DOCUMENT_POSITION_FOLLOWING));
  check("done toast", $("toast-text").textContent === "메신저용 짧은 글을 만들었어요.", $("toast-text").textContent);
  const saved = (await server("/api/record?id=" + RID)).rewrites.messenger, text = () => card("messenger").querySelector(".rwtext").textContent;
  check("saved text shown: at most five plain lines, not stale", text() === saved.text && text().split("\n").length === 5 && !/\*\*|^#|\[\d/m.test(text()) && !saved.stale && !card("messenger").querySelector(".notice"), saved);
  check("note says it is an AI draft and nothing is sent", /AI가 요약을 보고 쓴 초안/.test($("rewrite-note").textContent) && /대신 보내지는 않아요/.test($("rewrite-note").textContent));
  card("messenger").querySelector(".js-rewrite-copy").click(); await sleep(50);
  check("copy gives exactly that text", w.__clip === saved.text);

  // 회의록 탭: 메일
  $("tab-minutes").click();
  check("minutes tab: button, but not the summary's text", openPart(d, "btn-doc-more") && vis("btn-rewrite") && !vis("rewrite-box"));
  $("btn-rewrite").click(); $("btn-rewrite-mail").click();
  check("mail made from the minutes", await until(() => started.length === 2 && card("mail") && !card("mail").classList.contains("live"), 30000) && /of=minutes&to=mail/.test(started[1]) && /^제목: .+\n\n안녕하세요\./.test(card("mail").querySelector(".rwtext").textContent) && /회의록을 보고/.test($("rewrite-note").textContent));
  $("tab-tasks").click();
  check("tasks tab: no button, no panel", openPart(d, "btn-doc-more") && vis("btn-doc-edit") && !vis("btn-rewrite") && !vis("rewrite-box"));
  $("tab-marks").click();
  check("bookmarks tab: no panel", !vis("rewrite-box"));
  $("tab-summary").click();
  check("back on the summary: its own text", vis("rewrite-box") && !!card("messenger") && !card("mail"));

  // 다시 만들기: 묻고, 그만하면 예전 글이 남는다
  confirmAnswer = false; confirms = 0;
  card("messenger").querySelector(".js-rewrite-again").click(); await sleep(200);
  check("again asks first", confirms === 1 && started.length === 2);
  confirmAnswer = true;
  card("messenger").querySelector(".js-rewrite-again").click();
  await until(() => card("messenger") && card("messenger").classList.contains("live") && /견적서/.test(card("messenger").textContent), 8000);
  $("btn-ai-cancel").click();
  check("stop keeps the old text", await until(() => vis("ai-ready") && card("messenger") && !card("messenger").classList.contains("live"), 10000) && text() === saved.text && /멈췄어요/.test($("toast-text").textContent), $("toast-text").textContent);

  // 요약을 고치면 알린다
  $("btn-doc-edit").click(); check("editing hides the panel", !vis("rewrite-box"));
  $("doc").value = SUMMARY + "\n- 또 고침"; $("doc").dispatchEvent(new w.Event("input", { bubbles: true }));
  $("btn-doc-edit").click(); await sleep(300);
  await w.sorigul.openRecord(RID);
  check("changed summary: a note to make it again", await until(() => card("messenger") && /요약이 바뀌었어요/.test(card("messenger").textContent), 4000));

  // 지우기
  confirmAnswer = false; card("messenger").querySelector(".js-rewrite-clear").click(); await sleep(150);
  check("clear asks first", !!card("messenger"));
  confirmAnswer = true; card("messenger").querySelector(".js-rewrite-clear").click();
  check("clear removes only that one", await until(() => !vis("rewrite-box"), 3000) && Object.keys((await server("/api/record?id=" + RID)).rewrites).join() === "mail");

  // 만든 글이 없는 기록, 문서 기록
  await w.sorigul.openRecord(RID2);
  check("no summary yet: no button, and it is off", await until(() => $("rec-title").value === "만든 글 없음", 4000) && openPart(d, "btn-doc-more") && vis("btn-doc-edit") && !vis("btn-rewrite") && $("btn-rewrite").disabled && !vis("rewrite-box"));
  await w.sorigul.openRecord(DOC);
  check("a document's summary can be used too", await until(() => $("rec-title").value === "문서" && !$("btn-rewrite").disabled, 8000));

  stub.kill();
  check("AI off: button off", await until(() => $("btn-rewrite").disabled, 20000));
  check("phone width: rows wrap and long words break", /\.rewritecard \.row \{[^}]*flex-wrap: wrap/.test(html) && /\.rwtext \{[^}]*overflow-wrap: anywhere/.test(html) && /\.doc-bar \{[^}]*flex-wrap: wrap/.test(html));

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
