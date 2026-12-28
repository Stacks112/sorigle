// 끝내지 못한 글(요약·회의록·할 일)을 이어서 만들지 묻는 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama + 가짜 구글):
// 글을 만드는 중에 서버를 강제로 껐다 켜서, 홈과 그 기록의 탭에 물음이 나오는지, 두 단추, 해 둔 단계, 클라우드 AI로 만들던 것의 글귀. 시험에 쓰는 글과 키는 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_resume_offer.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-resume-offer)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-resume-offer", RECS = WORK + "/Sorigul/기록", NOTE = RECS + "/_unfinished_docs.json";
const PY = process.env.PY || ROOT + "/venv/bin/python";
const KEY = "test-key-0123456789", LONG = "20261226-140000-abcdef", SHORT = "20261226-130000-abcdef", OTHER = "20261226-120000-abcdef", PLAIN = "20261226-110000-abcdef";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(40); } return false; };
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 400)));
};
const procs = {};
process.on("exit", () => Object.values(procs).forEach(p => { try { process.kill(p.pid, "SIGKILL"); } catch (e) {} }));
const stop = name => new Promise(res => { const p = procs[name]; delete procs[name]; if (!p || p.exitCode !== null || p.signalCode) return res(); p.once("exit", res); p.kill("SIGKILL"); });      // 갑자기 꺼진 것처럼

const script = n => Array.from({ length: n }, (_, i) => "[" + String(Math.floor(i / 3)).padStart(2, "0") + ":" + String(i % 3 * 20).padStart(2, "0") + "] 참석자 " + (i % 2 + 1) + ": 화단 " + i + "번 자리에 꽃씨를 심고 물을 주는 순서를 다시 정하기로 했습니다.").join("\n\n");
function fill() {
  [[LONG, "<b>긴</b> 화단 회의", 160], [SHORT, "짧은 화단 회의", 8], [OTHER, "다른 회의", 8], [PLAIN, "또 다른 회의", 8]].forEach(([id, title, n]) => fs.writeFileSync(RECS + "/" + id + ".json", JSON.stringify({
    id, title, filename: "가.m4a", created: Date.now() / 1000 - 60, date: "2026-12-26", people: "", duration: n * 20, segments: [{ start: 0, end: 1, text: "가" }], docs: {}, script: script(n) })));
}

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  fs.mkdirSync(RECS, { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  fill();
  const OPORT = await freePort(), GPORT = await freePort(), google = "http://127.0.0.1:" + GPORT, ollama = "http://127.0.0.1:" + OPORT;
  let base = "";
  async function aiUp(slow) {
    await stop("ollama");
    procs.ollama = spawn(PY, [ROOT + "/stub/fake_ollama.py", String(OPORT), "gemma3:4b"].concat(slow ? ["--slow"] : []), { stdio: "ignore" });
    await until(async () => (await fetch(ollama + "/api/version")).ok, 10000);
  }
  async function up() {
    const port = await freePort();
    base = "http://127.0.0.1:" + port;
    procs.server = spawn(PY, ["-B", WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(port)],
      { env: Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: ollama, SORIGUL_CLOUD_URL: google, SORIGUL_CLOUD_WAIT: "0.03", PATH: "/nonexistent" }), stdio: "ignore" });
    if (!await until(async () => (await fetch(base + "/api/ping")).ok, 20000)) { console.log("FAIL server did not start"); process.exit(1); }
  }
  const get = async p => (await fetch(base + p)).json();
  const post = (p, body) => fetch(base + p, { method: "POST", body: body ? JSON.stringify(body) : undefined });
  const knobs = o => fetch(google + "/_set", { method: "POST", body: JSON.stringify(o || {}) });
  const sent = async () => (await (await fetch(google + "/_log")).json()).log.filter(x => x.method === "POST").length;
  const chats = async () => (await (await fetch(ollama + "/__log")).json()).filter(x => x.chat).length;
  const disk = id => JSON.parse(fs.readFileSync(RECS + "/" + id + ".json", "utf8"));
  const errors = [], dialogs = [];

  async function open() {
    const vc = new VirtualConsole(), posts = [];
    vc.on("jsdomError", e => errors.push(String(e.stack || e))); vc.on("error", e => errors.push(String(e)));
    const dom = new JSDOM(await (await fetch(base + "/")).text(), { url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
      beforeParse(w) {
        w.fetch = (u, o = {}) => { if (o.method === "POST") posts.push(String(u)); return fetch(new URL(u, base), { method: o.method || "GET", headers: o.headers, body: typeof o.body === "string" ? o.body : undefined }); };
        answerSure(w, t => { dialogs.push(t); return true; });
        w.alert = t => { dialogs.push(t); };
        w.HTMLMediaElement.prototype.play = () => Promise.resolve();
        w.HTMLMediaElement.prototype.pause = () => {};
      } });
    const w = dom.window, d = w.document, $ = id => d.getElementById(id);
    const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
    await until(() => w.sorigul, 3000);
    await sleep(400);
    return { w, d, $, vis, posts, starts: () => posts.filter(u => u.startsWith("/api/ai/start")).map(u => new URLSearchParams(u.split("?")[1])),
      home: () => $("unfinished-docs-list"), here: () => $("doc-offer"),
      btn: (box, name) => Array.from(box.querySelectorAll("button")).find(b => b.textContent === name),
      tab: name => d.querySelector('[data-tab="' + name + '"]').click(), close: () => w.close() };
  }
  // 글을 쓰는 중에 창과 서버가 꺼졌다가 다시 켜진다
  async function cut(P, id, press, ready, cloud) {
    if (cloud) await knobs({ slow: 20 }); else await aiUp(true);
    await P.w.sorigul.openRecord(id);
    await until(() => P.vis("ai-ready") && !P.$("btn-make").disabled, 15000);
    if (cloud) { P.$("ai-model").value = "cloud"; P.$("ai-model").dispatchEvent(new P.w.Event("change", { bubbles: true })); }
    P.$(press).click();
    if (!await until(ready, 30000)) throw new Error("the job did not get going");
    P.close(); await stop("server");
    await knobs(); await aiUp(false); await up();
  }
  procs.gemini = spawn(PY, [ROOT + "/stub/fake_gemini.py", String(GPORT)], { stdio: "ignore" });
  await until(async () => (await fetch(google + "/_log")).ok, 10000);
  await aiUp(false); await up();

  // ================================================================ 홈에서 이어서 만들기
  let P = await open();
  check("nothing cut off: no card, no offer in the record", !P.vis("unfinished-docs") && (await P.w.sorigul.openRecord(LONG), await sleep(300), !P.vis("doc-offer")));
  await cut(P, LONG, "btn-make-all", () => ((disk(LONG).notes_part || {}).parts || []).length >= 1);
  const part = disk(LONG).notes_part, saved = part.parts.length, total = part.n * 2;
  P = await open();
  check("home: the card is there after the app was cut off", await until(() => P.vis("unfinished-docs"), 5000) && P.vis("view-home") && P.$("unfinished-docs-title").textContent === "지난번에 끝내지 못한 글이 있어요.");
  check("home: which record and which documents", P.home().querySelector(".unf-ask").textContent === "‘<b>긴</b> 화단 회의’의 요약·회의록·할 일을 만들다가 끊겼어요. 이어서 만들까요?" && !P.home().querySelector("b"), P.home().textContent);
  check("home: how far it had come", P.home().textContent.includes(total + "단계 가운데 " + saved + "단계까지 해 둔 데서 이어 가요."), [P.home().textContent, saved, total]);
  check("home: two buttons, named", Array.from(P.home().querySelectorAll("button")).map(b => b.textContent).join() === "이어서 만들기,그만두기" &&
    P.btn(P.home(), "이어서 만들기").getAttribute("aria-label").includes("화단 회의") && P.btn(P.home(), "이어서 만들기").classList.contains("primary"));
  check("home: a device AI job says nothing about the cloud", !/구글|클라우드/.test(P.home().textContent));
  await sleep(1500);
  check("nothing starts by itself", (await get("/api/state")).ai_job === null && P.starts().length === 0 && await chats() === 0);

  // ================================================================ 기록 안에서도 같은 물음
  await P.w.sorigul.openRecord(OTHER); await sleep(300);
  check("another record: no offer", !P.vis("doc-offer"));
  await P.w.sorigul.openRecord(LONG);
  check("the record: the same offer at the top of the summary tab", await until(() => P.vis("doc-offer"), 5000) && P.$("doc-panel").firstElementChild === P.here() &&
    P.here().querySelector(".unf-row").textContent === P.home().querySelector(".unf-row").textContent && Array.from(P.here().querySelectorAll("button")).map(b => b.textContent).join() === "이어서 만들기,그만두기", P.here().textContent);
  const seen = {};
  for (const t of ["minutes", "tasks", "marks", "quiz", "slides", "memo", "summary"]) { P.tab(t); seen[t] = P.vis("doc-offer"); }
  check("the record: on the summary, minutes and tasks tabs only", seen.minutes && seen.tasks && seen.summary && !seen.marks && !seen.quiz && !seen.slides && !seen.memo, seen);
  P.$("nav-home").click(); await until(() => P.vis("unfinished-docs"), 3000);

  await aiUp(true);
  P.btn(P.home(), "이어서 만들기").click();
  check("continue: the record opens with the progress card", await until(() => P.vis("view-rec") && P.vis("ai-run") && /글을 나눠 읽는 중/.test(P.$("ai-status").textContent), 10000) && P.$("rec-title").value === "<b>긴</b> 화단 회의");
  check("continue: the count goes on from the saved step", P.$("ai-status").textContent.includes("(" + (saved + 1) + "/" + total + ")"), P.$("ai-status").textContent);
  let s = P.starts();
  check("continue: one ordinary request with the remembered choices", s.length === 1 && s[0].get("id") === LONG && s[0].get("kinds") === "summary,minutes,tasks" && s[0].get("model") === "gemma3:4b" && s[0].get("form") === "meeting" && s[0].get("doc_lang") === "ko", s.map(String));
  check("continue: no offer while it runs", !P.vis("doc-offer") && P.$("doc-offer").children.length === 0 && P.home().children.length === 0);
  // 또 끊긴다: 이번에는 기록 안에서 이어 간다
  await until(() => disk(LONG).notes_part.parts.length > saved, 30000);
  P.close(); await stop("server"); await aiUp(false); await up();
  P = await open();
  await P.w.sorigul.openRecord(LONG);
  await until(() => P.vis("doc-offer"), 5000);
  P.tab("minutes");
  P.btn(P.here(), "이어서 만들기").click();
  check("continue inside the record: finished", await until(() => ["summary", "minutes", "tasks"].every(k => (disk(LONG).docs[k] || {}).text), 30000) && P.vis("view-rec") && P.$("tab-minutes").getAttribute("aria-selected") === "true");
  check("finished: the text is on the page, no offer, no note", await until(() => /회의록/.test(P.$("doc-view").textContent), 5000) && !P.vis("doc-offer") && !fs.existsSync(NOTE), P.$("doc-view").textContent);
  P.$("nav-home").click(); await sleep(500);
  check("finished: no card on the home screen", !P.vis("unfinished-docs"));

  // ================================================================ 그만두기
  await cut(P, SHORT, "btn-make", async () => fs.existsSync(NOTE) && await chats() >= 1);
  P = await open();
  await until(() => P.vis("unfinished-docs"), 5000);
  check("a short recording: says it starts over", P.home().textContent.includes("‘짧은 화단 회의’의 요약을 만들다가 끊겼어요.") && P.home().textContent.includes("처음부터 다시 만들어요."), P.home().textContent);
  // 다른 기록의 글을 만드는 동안에는 숨고, 끝나면 다시 나온다
  await P.w.sorigul.openRecord(PLAIN);
  await until(() => P.vis("ai-ready") && !P.$("btn-make").disabled, 10000);
  await aiUp(true); P.$("btn-make").click();
  await until(() => P.vis("ai-run"), 5000); P.$("nav-home").click(); await sleep(600);
  const hid = !P.vis("unfinished-docs");
  check("another record is being written: hidden meanwhile, back when that is done", hid && await until(() => P.vis("unfinished-docs"), 30000) && !!disk(PLAIN).docs.summary && P.home().textContent.includes("짧은 화단 회의"), hid);
  // 기기 안의 AI가 꺼져 있으면 시작하지 않고, 적어 둔 것도 그대로 둔다
  await stop("ollama");
  await until(async () => (await get("/api/state?ai=1")).ai.running === false, 10000); await sleep(4500);
  P.btn(P.home(), "이어서 만들기").click();
  check("AI switched off: told so, nothing is lost", await until(() => /AI가 꺼져 있어요/.test(P.home().textContent), 3000) && P.starts().length === 1 && fs.existsSync(NOTE) && !P.btn(P.home(), "이어서 만들기").disabled, P.home().textContent);
  await aiUp(false);
  P.btn(P.home(), "그만두기").click();
  check("give up: the card and the note are gone, without a question", await until(() => !P.vis("unfinished-docs") && !fs.existsSync(NOTE), 5000) && P.starts().length === 1);
  await P.w.sorigul.openRecord(SHORT); await sleep(400);
  check("give up: not offered in the record either, which stays as it was", !P.vis("doc-offer") && !disk(SHORT).docs.summary);

  // ================================================================ 클라우드 AI로 만들던 것
  await post("/api/cloud/key", { key: KEY });
  await until(async () => (await get("/api/state?ai=1")).ai.running, 10000);
  await cut(P, SHORT, "btn-make", async () => await sent() >= 1, true);
  P = await open();
  await until(() => P.vis("unfinished-docs"), 5000);
  const AWAY = "이어서 만들면 이 기록의 받아쓴 글이 다시 구글 서버로 나가요.";
  check("cloud: says that the text goes to Google again", P.home().textContent.includes(AWAY) && P.home().querySelector(".away").textContent === AWAY, P.home().textContent);
  await P.w.sorigul.openRecord(SHORT);
  check("cloud: the same line in the record", await until(() => P.vis("doc-offer"), 5000) && P.here().textContent.includes(AWAY));
  check("cloud: nothing is sent before the button", await sent() === 0 && P.starts().length === 0);
  P.btn(P.here(), "이어서 만들기").click();
  check("cloud: continued with the cloud, said so in the request", await until(() => /^cloud:/.test((disk(SHORT).docs.summary || {}).model || ""), 15000) && await sent() === 1 && P.starts().length === 1 && P.starts()[0].get("model") === "cloud", P.starts().map(String));
  await until(async () => (await get("/api/state")).ai_job === null, 8000);

  // 그사이 키를 지웠으면 기기 안의 AI로 이어 간다고 알린다
  await cut(P, OTHER, "btn-make", async () => await sent() >= 1, true);
  P = await open();
  await until(() => P.vis("unfinished-docs"), 5000);
  check("cloud again: offered with the Google line", P.home().textContent.includes(AWAY));
  await post("/api/cloud/key", { key: "" });
  P.btn(P.home(), "이어서 만들기").click();
  check("key removed after the offer was shown: nothing starts, the offer is shown anew", await until(() => P.home().textContent.includes("이 기기 안의 AI로 만들어요."), 5000) && !P.home().textContent.includes("구글") && P.starts().length === 0, P.home().textContent);
  await until(async () => (await get("/api/state?ai=1")).ai.running, 10000); await sleep(200);
  P.btn(P.home(), "이어서 만들기").click();
  check("key removed: continued with the device AI", await until(() => (disk(OTHER).docs.summary || {}).model === "gemma3:4b", 15000) && P.starts().length === 1 && P.starts()[0].get("model") === "gemma3:4b" && await sent() === 0, P.starts().map(String));

  check("no confirm or alert at any time", dialogs.length === 0, dialogs);
  check("no script errors", errors.length === 0, errors);
  P.close();
  console.log("\nRESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); process.exit(1); });
