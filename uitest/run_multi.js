// 여러 파일 차례로 받아쓰기(대기 목록) 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama).
// 파일 이름에 '깨진'이 있으면 t/bad.m4a 를, '짧은'이 있으면 t/short.mp3 를, 나머지는 t/녹음_테스트.m4a 를 보낸다.
// 쓰는 법: node uitest/run_multi.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-multi)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-multi";
const PY = process.env.PY || ROOT + "/venv/bin/python";
const AUDIO = fs.readFileSync(ROOT + "/t/녹음_테스트.m4a"), SHORT = fs.readFileSync(ROOT + "/t/short.mp3"), BAD = fs.readFileSync(ROOT + "/t/bad.m4a");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(40); } return false; };
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 400)));
};
const procs = [];
process.on("exit", () => procs.forEach(p => { try { process.kill(p.pid); } catch (e) {} }));

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  fs.mkdirSync(WORK + "/Sorigul/기록", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  fs.writeFileSync(WORK + "/Sorigul/기록/_folders.json", JSON.stringify({ folders: ["회사"] }));
  const PORT = await freePort(), OPORT = await freePort(), base = "http://127.0.0.1:" + PORT;
  procs.push(spawn(PY, [ROOT + "/stub/fake_ollama.py", String(OPORT), "gemma3:4b"], { stdio: "ignore" }));
  procs.push(spawn(PY, [WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT)], {
    env: Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:" + OPORT, SORIGUL_FAKE_SPEAKERS: "ready" }),
    stdio: ["ignore", fs.openSync(WORK + "/server.out", "w"), fs.openSync(WORK + "/server.err", "w")] }));
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { try { up = (await fetch(base + "/api/ping")).ok; } catch (e) {} if (!up) await sleep(250); }
  if (!up) { console.log("FAIL server did not start"); process.exit(1); }
  const server = async p => (await fetch(base + p)).json();
  // 이 시험은 기록을 파일 이름으로 찾으므로 'AI가 기록 제목 짓기'는 끈다 (그 기능은 run_title.js 에서 본다)
  await fetch(base + "/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ai_title: false }) });

  const errors = [], starts = [];      // starts: { q, status } 보낸 차례대로
  let offline = false, breakName = "";
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e.stack || e)));
  vc.on("error", e => errors.push(String(e)));
  const dom = new JSDOM(await (await fetch(base + "/")).text(), {
    url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.fetch = async (u, o = {}) => {
        if (offline) throw new TypeError("offline");
        const opts = { method: o.method || "GET", headers: o.headers }, url = new URL(u, base);
        if (typeof o.body === "string") opts.body = o.body;
        if (url.pathname !== "/api/start") return fetch(url, opts);
        const name = url.searchParams.get("name");
        if (name === breakName) throw new TypeError("file changed on disk");
        opts.body = /깨진/.test(name) ? BAD : /짧은/.test(name) ? SHORT : AUDIO;
        const s = { name, q: url.searchParams, isFile: o.body instanceof w.File, status: 0 };
        starts.push(s);
        const r = await fetch(url, opts); s.status = r.status; return r;
      };
      answerSure(w, () => true);
      w.HTMLMediaElement.prototype.play = () => Promise.resolve();
      w.HTMLMediaElement.prototype.pause = () => {};
    }
  });
  const w = dom.window, d = w.document, $ = id => d.getElementById(id);
  const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  const F = (name, n) => new w.File([new Uint8Array(n || 2048)], name);
  const pick = names => { Object.defineProperty($("file"), "files", { value: names.map(n => F(n)), configurable: true }); $("file").dispatchEvent(new w.Event("change", { bubbles: true })); };
  const dropFiles = names => { const ev = new w.Event("drop", { bubbles: true }); ev.dataTransfer = { files: names.map(n => F(n)) }; w.dispatchEvent(ev); };
  const names = id => Array.from(d.querySelectorAll("#" + id + " .nm")).map(x => x.textContent);
  const Q = () => w.sorigul.queueState();
  const idle = () => { const s = Q(); return !s.running && !s.waiting.length; };
  const titles = async () => (await server("/api/records")).records.sort((a, b) => a.created - b.created).map(r => r.title);
  const setAuto = v => { $("auto").value = v; $("auto").dispatchEvent(new w.Event("change")); };
  await sleep(500);

  // ================================================================ 하나만 고를 때는 예전 그대로
  $("card-file").click();
  check("input takes several files", $("file").multiple === true);
  pick(["짧은 하나.mp3"]);
  check("one file: name shown, no list", $("file-name").textContent === "짧은 하나.mp3" && !vis("files-box") && !$("btn-start").disabled);
  setAuto("none"); $("btn-start").click();
  check("one file: progress view, no queue panel", vis("view-run") && !vis("queue"));
  let sawHome = false, sawPanel = false;
  check("one file: its record opens when done", await until(() => { sawHome = sawHome || vis("view-home"); sawPanel = sawPanel || vis("queue"); return vis("view-rec"); }, 20000) &&
    $("rec-title").value === "짧은 하나" && $("saved-note").textContent.includes("다 받아썼어요"));
  check("one file: never went home or showed the panel on the way", !sawHome && !sawPanel);
  check("one file: a second one also works alone", await (async () => {
    await until(idle, 5000); $("nav-new").click(); pick(["짧은 둘.mp3"]); $("btn-start").click();
    return until(() => vis("view-rec") && $("rec-title").value === "짧은 둘", 20000);
  })() && !vis("queue"));
  await until(idle, 5000);

  // ================================================================ 여러 개 고르기
  $("nav-home").click(); $("card-file").click();
  pick(["가 회의.m4a", "나 회의.m4a", "다 회의.m4a", "라 회의.m4a"]);
  check("four files: list with names, sizes, count", vis("files-box") && names("file-list").join() === "가 회의.m4a,나 회의.m4a,다 회의.m4a,라 회의.m4a" &&
    $("file-name").textContent.includes("4개") && d.querySelector("#file-list .sz").textContent === "2KB" && $("file-size").textContent.includes("8KB"), $("drop-file").textContent);
  d.querySelectorAll("#file-list button")[2].click();
  check("remove one from the list", names("file-list").join() === "가 회의.m4a,나 회의.m4a,라 회의.m4a" && $("file-name").textContent.includes("3개") && vis("dlg-new"));
  check("focus stays in the list after removing", d.activeElement === d.querySelectorAll("#file-list button")[2]);
  d.querySelectorAll("#file-list button")[0].click(); d.querySelectorAll("#file-list button")[0].click();
  check("down to one: shown like a single file", !vis("files-box") && $("file-name").textContent === "라 회의.m4a");
  dropFiles(["안내.txt", "가 회의.m4a", "나 회의.m4a", "다 회의.m4a"]);
  check("drop: several recordings, the document left out with a note", vis("dlg-new") && names("file-list").length === 3 && $("toast-text").textContent.includes("문서 파일은 빼고"));

  // 차례로 받아쓰기: 말한 사람 나누기와 자동 요약까지 끝난 뒤에 다음 파일
  await until(() => !$("use-spk").disabled, 5000);
  await until(async () => (await server("/api/state?ai=1")).ai.running, 5000);
  setAuto("summary"); $("auto-form").value = "lecture"; $("new-folder").value = "회사"; $("new-memo").value = "같은 메모";
  $("use-spk").checked = true; $("use-spk").dispatchEvent(new w.Event("change"));
  const n0 = starts.length;
  $("btn-start").click();
  check("batch: progress view with the panel in it", vis("view-run") && vis("queue") && $("queue").closest("#view-run") && !vis("dlg-new"));
  check("batch: first runs, two wait", await until(() => Q().running === "가 회의.m4a" && Q().waiting.join() === "나 회의.m4a,다 회의.m4a", 5000) &&
    $("queue-title").textContent.includes("1 / 3") && $("queue-now").textContent.includes("가 회의.m4a") && names("queue-list").length === 2, [Q(), $("queue-title").textContent]);
  check("batch: says the list is gone after a reload", vis("queue-note") && $("queue-note").textContent.includes("새로 고치면"));
  const warn = new w.Event("beforeunload", { cancelable: true }); w.dispatchEvent(warn);
  check("batch: closing the window asks first", warn.defaultPrevented);
  $("nav-home").click();
  check("batch: panel follows to home", vis("queue") && $("queue").closest("#view-home") && vis("nav-run"));
  // 받아쓰는 중에 새로 넣으면 끝에 붙는다. 창을 연 채로 앞 파일이 끝나도 고른 파일과 창은 그대로다
  $("card-file").click(); pick(["깨진 회의.m4a", "짧은 끝.mp3"]);
  check("start of the next file leaves the open dialog alone", await until(() => Q().running === "나 회의.m4a", 40000) &&
    vis("dlg-new") && names("file-list").length === 2 && vis("view-home"), [Q(), names("file-list")]);
  setAuto("none"); $("use-spk").checked = false; $("use-spk").dispatchEvent(new w.Event("change"));
  $("btn-start").click();
  check("added files go to the end", Q().waiting.join() === "다 회의.m4a,깨진 회의.m4a,짧은 끝.mp3" && !vis("dlg-new") && !vis("new-error") && $("toast-text").textContent.includes("대기 목록 끝에"), Q());
  $("nav-run").click();
  check("batch: progress view stays between files", await until(() => Q().running === "다 회의.m4a" && Q().phase === "run", 40000) && vis("view-run"), Q());
  check("batch: everything ends", await until(idle, 60000), Q());
  const mine = starts.slice(n0);
  check("started in order, each accepted once", mine.map(s => s.name).join() === "가 회의.m4a,나 회의.m4a,다 회의.m4a,깨진 회의.m4a,짧은 끝.mp3" && mine.every(s => s.status === 200), mine.map(s => [s.name, s.status]));
  check("the File itself is sent", mine.every(s => s.isFile));
  check("same options for the whole batch", mine.slice(0, 3).every(s => s.q.get("auto") === "summary" && s.q.get("form") === "lecture" && s.q.get("speakers") === "auto" && s.q.get("folder") === "회사" && s.q.get("memo") === "같은 메모") &&
    mine.slice(3).every(s => s.q.get("auto") === "none" && !s.q.has("speakers")));
  check("one record per file with the right titles", (await titles()).join() === "짧은 하나,짧은 둘,가 회의,나 회의,다 회의,짧은 끝", await titles());
  const recs = (await server("/api/records")).records.filter(r => /^[가나다] 회의$/.test(r.title));
  const full = await Promise.all(recs.map(r => server("/api/record?id=" + r.id)));
  check("every file of the batch got its own summary", full.length === 3 && full.every(r => r.docs.summary && r.docs.summary.text.length > 20 && r.memo === "같은 메모" && r.folder === "회사"));
  check("speakers were split in each", full.every(r => /참석자 1/.test(r.script)));
  check("failed file marked with its reason, the next one still ran", Q().failed.length === 1 && Q().failed[0].name === "깨진 회의.m4a" && Q().done === 4 &&
    vis("queue-fails") && /깨진 회의\.m4a.*소리를 읽지 못했어요/.test($("queue-fails").textContent), Q());
  check("end: home with the result", vis("view-home") && vis("queue") && $("queue-title").textContent === "파일 5개 중 4개를 받아썼어요" && !vis("queue-acts") && !vis("queue-note"), $("queue-title").textContent);
  $("queue-close").click();
  check("result can be closed", !vis("queue"));

  // ================================================================ 멈추기, 이어서, 비우기
  const start = async list => { $("nav-home").click(); $("card-file").click(); pick(list); setAuto("none"); $("btn-start").click(); };
  await start(["멈출 것.m4a", "짧은 이어.mp3", "뺄 것.m4a", "짧은 나중.mp3"]);
  await until(() => Q().phase === "run" && /받아쓰는 중… \d/.test($("run-status").textContent), 10000);
  Array.from(d.querySelectorAll("#queue-list li")).find(l => l.textContent.includes("뺄 것")).querySelector("button").click();
  check("remove a waiting file", Q().waiting.join() === "짧은 이어.mp3,짧은 나중.mp3" && names("queue-list").length === 2);
  $("btn-cancel").click();
  check("cancel stops the running file and pauses the list", await until(() => Q().stopped === 1 && !Q().running, 10000) && Q().paused && vis("view-home"), Q());
  const n1 = starts.length; await sleep(3000);
  check("nothing starts by itself while paused", starts.length === n1 && Q().waiting.length === 2 && (await server("/api/state")).job === null);
  check("paused panel: resume and empty", vis("queue-resume") && vis("queue-empty") && !vis("queue-clear") && $("queue-resume").textContent === "이어서 받아쓰기" && $("queue-empty").textContent === "대기 목록 비우기");
  $("card-file").click(); pick(["짧은 덧붙임.mp3"]); $("btn-start").click(); await sleep(1500);
  check("adding while paused: goes to the end, still paused", Q().paused && Q().waiting.join() === "짧은 이어.mp3,짧은 나중.mp3,짧은 덧붙임.mp3" && starts.length === n1, Q());
  $("queue-resume").click();
  check("resume runs the rest in order", await until(idle, 40000) && starts.slice(n1).map(s => s.name).join() === "짧은 이어.mp3,짧은 나중.mp3,짧은 덧붙임.mp3" && Q().done === 3 && Q().stopped === 1, [Q(), starts.slice(n1).map(s => s.name)]);
  check("cancelled file made no record", !(await titles()).includes("멈출 것") && (await titles()).slice(-3).join() === "짧은 이어,짧은 나중,짧은 덧붙임");

  await start(["멈출 둘.m4a", "안 할 것.m4a"]);
  await until(() => Q().phase === "run", 10000);
  $("btn-cancel").click(); await until(() => Q().paused && !Q().running, 10000);
  const n2 = starts.length;
  $("queue-empty").click(); await sleep(1500);
  check("emptying the paused list ends it", idle() && !Q().paused && !vis("queue") && starts.length === n2);

  await start(["짧은 혼자.mp3", "취소 하나.m4a", "취소 둘.m4a"]);
  await until(() => Q().phase === "run", 10000);
  $("queue-clear").click();
  check("cancel all waiting: running file goes on and opens as usual", !vis("queue") && Q().running === "짧은 혼자.mp3" &&
    await until(() => vis("view-rec") && $("rec-title").value === "짧은 혼자", 20000) && starts.length === n2 + 1);
  await until(idle, 5000);

  // 파일 하나를 받아쓰는 중에 새로 넣기
  $("nav-home").click(); $("card-file").click(); pick(["먼저.m4a"]); $("btn-start").click();
  await until(() => Q().phase === "run", 10000);
  $("nav-new").click(); pick(["짧은 뒤.mp3"]); $("btn-start").click();
  check("a second single start waits instead of failing", Q().running === "먼저.m4a" && Q().waiting.join() === "짧은 뒤.mp3" && vis("queue") && !vis("dlg-new"), Q());
  check("both finish", await until(idle, 40000) && (await titles()).slice(-2).join() === "먼저,짧은 뒤" && Q().done === 2);

  // 자동 요약을 멈춰도 다음 파일이 말없이 시작되지 않는다
  $("nav-home").click(); $("card-file").click(); pick(["요약 멈춤.m4a", "짧은 기다림.mp3"]); await until(() => $("auto-note").textContent === "", 3000); setAuto("all"); $("btn-start").click();
  check("cancel during the automatic summary pauses too", await until(() => Q().phase === "after", 30000) && (() => { $("btn-cancel").click(); return true; })() &&
    await until(() => !Q().running, 10000) && Q().paused && Q().done === 1 && Q().waiting.length === 1 && vis("view-home"), Q());
  $("queue-empty").click();

  // 서버가 거절하거나 파일을 못 읽거나 소리글이 꺼졌을 때
  await start(["사라진 파일.m4a", "짧은 다음.mp3"]); breakName = "사라진 파일.m4a";
  check("a file that cannot be read is skipped", await until(idle, 30000) && Q().failed.length === 1 && Q().failed[0].name === "사라진 파일.m4a" && Q().done === 1, Q());
  breakName = "";
  await start(["짧은 끊김.mp3", "짧은 남음.mp3"]); await until(() => Q().phase === "run", 10000);
  offline = true; await sleep(4000);
  check("program gone: nothing is thrown away or marked failed", Q().waiting.length === 1 && Q().failed.length === 0, Q());
  offline = false;
  check("program back: the list goes on", await until(idle, 40000) && Q().done === 2 && Q().failed.length === 0, Q());

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed " + (e.stack || e)); process.exit(1); });
