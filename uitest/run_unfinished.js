// 설치판에 새로 들어간 세 가지의 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1):
// 작은 소리 키우기(시험) 선택지, 끝내지 못한 받아쓰기 카드(서버를 강제로 껐다 켬), 끝나면 알림 받기(알림과 시각은 흉내).
// 쓰는 법: node uitest/run_unfinished.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-unfinished)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-unfinished", RECS = WORK + "/Sorigul/기록", KEPT = WORK + "/Sorigul/runtime/work";
const PY = process.env.PY || ROOT + "/venv/bin/python";
const SHORT = fs.readFileSync(ROOT + "/t/short.mp3");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(40); } return false; };
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
// 가짜 Whisper 로 sec / 20 초쯤 걸리는 소리: 앞의 반은 크게, 뒤의 반은 작게 켜졌다 꺼졌다 한다
function wav(sec) {
  const n = sec * 8000, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const t = i / 8000, amp = t % 0.8 < 0.6 ? (t % 20 < 10 ? 9000 : 700) : 0;
    b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 220 * t) * amp + ((i * 7919) % 21) - 10), 44 + i * 2);
  }
  return b;
}
const LONG = wav(160);

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 400)));
};
let server = null;
process.on("exit", () => { try { process.kill(server.pid, "SIGKILL"); } catch (e) {} });

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  fs.mkdirSync(RECS, { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  fs.writeFileSync(RECS + "/_folders.json", JSON.stringify({ folders: ["회사"] }));
  let base = "";
  async function up() {
    const port = await freePort();
    base = "http://127.0.0.1:" + port;
    server = spawn(PY, ["-B", WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(port)],
      { env: Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:9" }), stdio: "ignore" });
    if (!await until(async () => (await fetch(base + "/api/ping")).ok, 20000)) { console.log("FAIL server did not start"); process.exit(1); }
  }
  const down = () => new Promise(res => { server.once("exit", res); server.kill("SIGKILL"); });      // 갑자기 꺼진 것처럼
  const get = async p => (await fetch(base + p)).json();
  const errors = [];

  async function open(o) {
    const vc = new VirtualConsole(), st = Object.assign({ perm: "default", answer: "granted", asked: 0, notes: [], starts: [], posts: [], skew: 0, hidden: false, focus: true, yes: true, confirms: [] }, o || {});
    vc.on("jsdomError", e => errors.push(String(e.stack || e))); vc.on("error", e => errors.push(String(e)));
    const dom = new JSDOM(await (await fetch(base + "/")).text(), { url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
      beforeParse(w) {
        const real = w.Date.now.bind(w.Date);
        w.Date.now = () => real() + st.skew;
        if (st.keep) Object.keys(st.keep).forEach(n => w.localStorage.setItem(n, st.keep[n]));
        w.fetch = async (u, p = {}) => {
          const url = new URL(u, base), opts = { method: p.method || "GET", headers: p.headers };
          if (typeof p.body === "string") opts.body = p.body;
          if (opts.method === "POST") st.posts.push(url.pathname);
          if (url.pathname === "/api/start") { st.starts.push(url.searchParams); opts.body = /짧은/.test(url.searchParams.get("name")) ? SHORT : LONG; }
          return fetch(url, opts);
        };
        Object.defineProperty(w.document, "hidden", { configurable: true, get: () => st.hidden });
        w.document.hasFocus = () => st.focus;
        if (st.perm) w.Notification = class { constructor(t, n) { st.notes.push([t, n.body]); } close() {} static get permission() { return st.perm; } static requestPermission() { st.asked++; st.perm = st.answer; return Promise.resolve(st.perm); } };
        answerSure(w, t => { st.confirms.push(t); return st.yes; });
        w.HTMLMediaElement.prototype.play = () => Promise.resolve();
        w.HTMLMediaElement.prototype.pause = () => {};
      } });
    await until(() => dom.window.sorigul, 3000);
    await sleep(400);
    const w = dom.window, d = w.document, $ = id => d.getElementById(id);
    const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
    return { w, d, $, vis, st,
      pick(name) { Object.defineProperty($("file"), "files", { value: [new w.File([new Uint8Array(64)], name)], configurable: true }); $("file").dispatchEvent(new w.Event("change", { bubbles: true })); },
      flip(id, on) { $(id).checked = on; $(id).dispatchEvent(new w.Event("change")); },
      opts: () => JSON.parse(w.localStorage.getItem("sorigul.newOptions") || "{}"),
      btns: () => Array.from(d.querySelectorAll("#unfinished-list button")),
      close() { const keep = Object.assign({}, w.localStorage); w.close(); return keep; } };
  }
  await up();

  // ================================================================ 작은 소리 키우기 (시험)
  let P = await open();
  P.$("card-file").click(); P.$("new-adv-btn").click();      // ‘자세한 설정’ 안에 있다
  check("lifting: a switch in the dialog, off by default, says it is a trial", P.vis("use-level") && !P.$("use-level").checked &&
    P.d.querySelector('label[for="use-level"]').textContent === "작은 소리 키우기 (시험)" && P.$("level-note").textContent === "멀리서 작게 말한 대목을 키워서 받아써요. 잡음이 많은 녹음에서는 끄는 편이 나아요.");
  P.pick("짧은 하나.mp3"); P.$("auto").value = "none"; P.$("btn-start").click();
  check("lifting off: nothing is asked of the server", await until(() => P.vis("view-rec"), 20000) && P.st.starts.length === 1 && !P.st.starts[0].has("level"));
  check("lifting off: the record does not mention it", !P.$("rec-sub").textContent.includes("작은 소리"), P.$("rec-sub").textContent);
  P.$("nav-home").click(); P.$("card-file").click();
  P.flip("use-level", true); P.pick("먼 자리.wav"); P.$("btn-start").click();
  check("lifting on: travels to the job", await until(async () => (await get("/api/state")).job.level === true, 8000) && P.st.starts[1].get("level") === "1");
  check("lifting on: the record's small line says so", await until(() => P.vis("view-rec"), 30000) && P.$("rec-sub").textContent.endsWith("받아쓰기 엔진: 기본(정확하게) · 작은 소리 키우기(시험)"), P.$("rec-sub").textContent);
  P.$("nav-home").click(); P.$("card-file").click();
  check("lifting: remembered in the dialog", P.$("use-level").checked);
  const keep = P.close();
  P = await open({ keep });
  P.$("card-file").click();
  check("lifting: remembered after opening the app again", P.$("use-level").checked);
  P.flip("use-level", false); P.pick("짧은 둘.mp3"); P.$("btn-start").click();
  await until(() => P.vis("view-rec"), 20000);
  P.$("nav-home").click(); P.$("card-file").click();
  check("lifting: turning it off is remembered too", !P.$("use-level").checked && !P.st.starts[0].has("level"));
  P.flip("use-level", true); P.pick("짧은 셋.mp3"); P.$("btn-start").click();
  check("lifting on with nothing to lift: said so", await until(() => P.vis("view-rec") && P.$("rec-title").value === "짧은 셋", 20000) &&
    /작은 소리 키우기\(시험\)(: 키울 곳이 없었어요)?$/.test(P.$("rec-sub").textContent), P.$("rec-sub").textContent);

  // ================================================================ 끝내지 못한 받아쓰기
  P.$("nav-home").click(); await sleep(300);
  check("no card when nothing was cut off", !P.vis("unfinished"));
  P.$("card-file").click(); P.pick("끊긴 회의.wav"); P.$("new-folder").value = "회사"; P.$("new-memo").value = "챙길 것"; P.$("btn-start").click();
  await until(async () => (await get("/api/state")).job.status === "transcribing", 8000);
  P.$("nav-home").click(); await sleep(400);
  check("no card for the job that is running now", !P.vis("unfinished") && (await get("/api/unfinished")).jobs.length === 0);
  const keep2 = P.close();
  await down(); await up();
  P = await open({ keep: keep2 });
  check("card on the home screen after the app was cut off", await until(() => P.vis("unfinished"), 5000) && P.vis("view-home") &&
    P.$("unfinished-title").textContent === "지난번에 끝내지 못한 받아쓰기가 있어요." && P.$("unfinished-list").textContent.includes("끊긴 회의.wav"));
  check("two buttons, named", P.btns().map(b => b.textContent).join() === "이어서 받아쓰기,그만두기" && P.btns()[0].getAttribute("aria-label").includes("끊긴 회의.wav"));
  await sleep(1500);
  check("nothing starts by itself", (await get("/api/state")).job === null && P.st.starts.length === 0);
  P.btns()[0].click();
  check("resume: progress screen, without choosing the file again", await until(async () => P.vis("view-run") && (await get("/api/state")).job.status === "transcribing", 8000) &&
    P.st.starts.length === 0 && P.$("run-sub").textContent.includes("끊긴 회의.wav"), P.$("run-sub").textContent);
  const j = (await get("/api/state")).job;
  check("resume: the same options", j.folder === "회사" && j.level === true && j.quality === "accurate" && j.filename === "끊긴 회의.wav", j);
  check("resume: its record opens at the end", await until(() => P.vis("view-rec"), 30000) && P.$("rec-title").value === "끊긴 회의" && P.$("memo").value === "챙길 것" && P.$("saved-note").textContent.includes("다 받아썼어요"));
  P.$("nav-home").click(); await sleep(400);
  check("resume: no card and no note afterwards", !P.vis("unfinished") && !fs.existsSync(RECS + "/_unfinished.json") && fs.readdirSync(KEPT).length === 0);

  P.$("card-file").click(); P.pick("또 끊긴.wav"); P.$("btn-start").click();
  await until(async () => (await get("/api/state")).job.status === "transcribing", 8000);
  const keep3 = P.close();
  await down(); await up();
  P = await open({ keep: keep3, yes: false });
  await until(() => P.vis("unfinished"), 5000);
  P.btns()[1].click(); await sleep(300);
  check("give up: asks first, and no means no", P.st.confirms.length === 1 && P.st.confirms[0].includes("또 끊긴.wav") && P.vis("unfinished") && fs.readdirSync(KEPT).length === 1);
  // 다른 파일을 받아쓰는 동안에는 이어서 할 수 없다
  P.$("card-file").click(); P.pick("다른 것.wav"); P.$("btn-start").click();
  await until(async () => (await get("/api/state")).job.status === "transcribing", 8000);
  P.$("nav-home").click(); await sleep(400);
  P.btns()[0].click(); await sleep(200);
  check("resume while another file runs: told to wait, the card stays", P.vis("unfinished-error") && P.$("unfinished-error").textContent.includes("끝난 뒤에") && !P.btns()[0].disabled && !P.st.posts.includes("/api/unfinished/resume"));
  P.$("nav-run").click(); P.$("btn-cancel").click();
  check("cancelling the other one leaves only the old card", await until(async () => P.vis("view-home") && (await get("/api/state")).job === null, 8000) && P.btns().length === 2 && fs.readdirSync(KEPT).length === 1);
  P.st.yes = true; P.btns()[1].click();
  check("give up: the card, the note and the kept sound are gone", await until(() => !P.vis("unfinished"), 5000) && !fs.existsSync(RECS + "/_unfinished.json") && fs.readdirSync(KEPT).length === 0);

  // ================================================================ 끝나면 알림 받기
  const run = async (name, slow) => {
    P.$("nav-home").click(); P.$("card-file").click(); P.flip("use-level", false); P.pick(name); P.$("btn-start").click();
    await until(async () => (await get("/api/state")).job.status === "transcribing", 8000); await sleep(1100);
    if (slow) P.st.skew += 25000;
    P.$("nav-home").click();
    await until(async () => (await get("/api/state")).job === null && !P.w.sorigul.queueState().running, 30000);
    await sleep(200); P.st.skew += 6000; await sleep(4600);
  };
  P.w.sorigul.openSettings(); P.$("settab-notify").click();
  check("notice: a setting, off by default", P.vis("set-done-notify") && !P.$("set-done-notify").checked && P.d.querySelector('label[for="set-done-notify"]').textContent === "끝나면 알림 받기" && P.st.asked === 0);
  P.$("set-done").click();
  P.st.perm = "granted"; P.st.hidden = true;
  await run("긴 넷.wav", true);
  check("notice off: nothing is sent", P.st.notes.length === 0, P.st.notes);
  P.st.perm = "default";
  P.w.sorigul.openSettings(); P.flip("set-done-notify", true); await sleep(50);
  check("notice: switching it on asks for permission once", P.st.asked === 1 && P.$("set-done-notify").checked && P.opts().doneNotify === true && P.opts().eventNotify !== true && !P.$("set-event-notify").checked);
  P.$("set-done").click();
  await run("긴 다섯.wav", true);
  check("notice on, window hidden, long job: exactly one", P.st.notes.length === 1 && P.st.notes[0][0] === "소리글" && P.st.notes[0][1].includes("하던 일이 끝났어요"), P.st.notes);
  await run("짧은 여섯.mp3", false);
  check("short job: none", P.st.notes.length === 1, P.st.notes);
  P.st.hidden = false;
  await run("긴 일곱.wav", true);
  check("looking at the window: none", P.st.notes.length === 1, P.st.notes);
  P.st.focus = false;
  await run("긴 여덟.wav", true);
  check("window open but another one in front: sent", P.st.notes.length === 2, P.st.notes);
  const denied = await open({ answer: "denied" });
  denied.w.sorigul.openSettings(); denied.$("settab-notify").click(); denied.flip("set-done-notify", true); await sleep(50);
  check("permission refused: stays off and says why", !denied.$("set-done-notify").checked && denied.vis("done-notify-note") && denied.$("done-notify-note").textContent.includes("막혀 있어서") && !denied.vis("event-notify-note"));
  denied.close();
  check("no script errors", errors.length === 0, errors);

  P.close();
  console.log("\nRESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})();
