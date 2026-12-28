// 공유용 파일(.html)과 기록 파일(.sorigul.json) 내보내기·가져오기 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1).
// 받아쓰기를 하지 않고 기록 파일을 직접 만들어서 연다. 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_share.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-share)
const { JSDOM, VirtualConsole } = require("jsdom");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-share";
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

const RID = "20261222-150000-abcdef", RID2 = "20261222-150001-abcdee";

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  fs.mkdirSync(WORK + "/Sorigul/기록", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  const base0 = { people: "", date: "2026-12-22", created: Date.now() / 1000 - 60 };
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID + ".json", JSON.stringify(Object.assign({ id: RID, title: "화분: 회의", filename: "화분.m4a", duration: 60,
    script: "[00:00] 하늘: 초록 받침으로 정했어요.\n\n[00:30] 참석자 2: 물은 월요일에 줍니다.\n", audio: RID + ".m4a", spk_names: { 1: "하늘" }, marks: [30],
    segments: [{ start: 0, end: 4, text: "초록 받침으로 정했어요.", spk: 1 }, { start: 30, end: 33, text: "물은 월요일에 줍니다.", spk: 2 }],
    docs: { summary: { text: "- 초록 받침", made: 1, model: "m" } } }, base0)));
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID + ".m4a", "not a real sound");
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID2 + ".json", JSON.stringify(Object.assign({ id: RID2, title: "화단 안내서", filename: "화단.pdf", duration: 0, source: "doc", pages: 1,
    script: "[p.1] 화단에는 초록 받침을 씁니다.\n", segments: [{ page: 1, text: "화단에는 초록 받침을 씁니다." }], docs: {} }, base0)));

  const PORT = await freePort(), base = "http://127.0.0.1:" + PORT;
  const srv = spawn(PY, [WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT)],
    { env: Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:9" }),
      stdio: ["ignore", fs.openSync(WORK + "/server.out", "w"), fs.openSync(WORK + "/server.err", "w")] });
  procs.push(srv);
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { try { up = (await fetch(base + "/api/ping")).ok; } catch (e) {} if (!up) await sleep(250); }
  if (!up) { console.log("FAIL server did not start"); process.exit(1); }
  const server = async p => (await fetch(base + p)).json();

  const errors = [], calls = [], saved = [];
  let lastBlob = null;
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e.stack || e)));
  vc.on("error", e => errors.push(String(e)));
  const html = await (await fetch(base + "/")).text();
  const dom = new JSDOM(html, {
    url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.fetch = async (u, o = {}) => {
        const opts = { method: o.method || "GET", headers: o.headers };
        if (typeof o.body === "string") opts.body = o.body;
        else if (o.body instanceof w.Blob) opts.body = Buffer.from(await blobBytes(o.body));
        if (/\/api\/record\/(share|export|import|save)/.test(String(u))) calls.push({ m: opts.method, url: String(u), body: opts.body });
        return fetch(new URL(u, base), opts);
      };
      const blobBytes = b => new Promise(res => { const r = new w.FileReader(); r.onload = () => res(new Uint8Array(r.result)); r.readAsArrayBuffer(b); });
      w.URL.createObjectURL = b => { lastBlob = b; return "blob:x"; }; w.URL.revokeObjectURL = () => {};
      w.HTMLAnchorElement.prototype.click = function () { if (this.download) saved.push({ name: this.download, blob: lastBlob }); };
      w.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
      w.HTMLMediaElement.prototype.pause = function () {};
    }
  });
  const w = dom.window, d = w.document, $ = id => d.getElementById(id);
  const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  // 내보내기 메뉴의 항목: 첫 화면에 없으면 묶음(글 받기·문서로 받기·자막·기타·공유)을 하나씩 열어 찾는다. 없으면 null
  const exp = id => {
    if (!vis("menu")) $("btn-export").click();
    const up = () => { const b = d.querySelector("#menu .mitem.up"); if (b) b.click(); }, subs = () => d.querySelectorAll("#menu .mitem.sub");
    up();
    for (let i = 0; !$(id) && i < subs().length; i++) { subs()[i].click(); if (!$(id)) up(); }
    return $(id);
  };
  const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(50); } return false; };
  const blobText = b => new Promise(res => { const r = new w.FileReader(); r.onload = () => res(String(r.result)); r.readAsText(b); });
  const pick = (text, name) => {        // 파일 고르기 창에서 고른 것처럼
    Object.defineProperty($("import-file"), "files", { configurable: true, value: [new w.File([text], name, { type: "application/json" })] });
    $("import-file").dispatchEvent(new w.Event("change"));
  };

  await until(() => w.sorigul, 3000);
  await w.sorigul.openRecord(RID);
  await until(() => vis("view-rec"), 4000);
  check("the record with audio shows the player", vis("player"));

  // 내보내기 메뉴
  $("btn-export").click();
  check("menu has both entries", exp("btn-export-rec") && $("btn-share-html") && !$("btn-share-html").disabled && !$("btn-export-rec").disabled &&
    $("btn-share-html").textContent === "공유용 파일 (.html)" && $("btn-export-rec").textContent === "기록 파일 (.sorigul.json)");
  $("btn-share-html").click();
  check("share file saved", await until(() => saved.length === 1, 4000) && saved[0].name === "화분_ 회의.html" && /^text\/html/.test(saved[0].blob.type), saved);
  check("share request", calls.length === 1 && calls[0].m === "GET" && calls[0].url === "/api/record/share.html?id=" + RID, calls);
  const page = await blobText(saved[0].blob);
  check("share file is the server's page", page === await (await fetch(base + "/api/record/share.html?id=" + RID)).text() && page.indexOf("초록 받침으로 정했어요.") > 0 && page.indexOf("<script") < 0);
  check("toast tells who can open it", /프로그램 없이/.test($("toast-text").textContent), $("toast-text").textContent);
  const pdom = new JSDOM(page), pd = pdom.window.document;
  check("the page parses: title, sections, links to them", pd.title === "화분: 회의" && Array.from(pd.querySelectorAll("section")).map(x => x.id).join() === "summary,script" &&
    Array.from(pd.querySelectorAll("nav a")).every(a => pd.querySelector(a.getAttribute("href"))) && pd.querySelectorAll("#script p").length === 2);

  // 고치던 글이 먼저 저장된다
  calls.length = 0;
  $("rec-title").value = "고친 회의"; $("rec-title").dispatchEvent(new w.Event("input"));
  exp("btn-export-rec").click();
  check("record file saved", await until(() => saved.length === 2, 4000) && saved[1].name === "고친 회의.sorigul.json" && /^application\/json/.test(saved[1].blob.type), saved.map(x => x.name));
  check("pending edits are saved first", calls.map(c => c.m + c.url.split("?")[0]).join() === "POST/api/record/save,GET/api/record/export" && calls[1].url === "/api/record/export?id=" + RID, calls);
  const file = await blobText(saved[1].blob);
  check("record file holds the edited record", JSON.parse(file).record.title === "고친 회의" && JSON.parse(file).kind === "record");

  // 가져오기
  $("nav-records").click();
  await until(() => d.querySelectorAll("#rec-rows tr").length === 2, 4000);
  $("nav-make").click();
  check("import tile in the 새 작업 panel", vis("make-panel") && $("make-panel").contains($("btn-import-rec")) && vis("btn-import-rec") && $("btn-import-rec").textContent === "기록 가져오기" && /\.json/.test($("import-file").accept));
  let opened = 0; $("import-file").click = () => opened++;
  $("btn-import-rec").click();
  check("the tile opens the file picker", opened === 1 && !vis("make-panel"));
  calls.length = 0;
  pick(file, "고친 회의.sorigul.json");
  check("the imported record opens", await until(() => vis("view-rec") && $("rec-title").value === "고친 회의" && /가져온 기록/.test($("saved-note").textContent), 5000), $("saved-note").textContent);
  check("the file was posted as it is", calls[0].m === "POST" && calls[0].url === "/api/record/import" && String(calls[0].body) === file);
  check("toast after import", await until(() => $("toast-text").textContent === "기록을 가져왔어요.", 2000), $("toast-text").textContent);
  check("no audio: player hidden, script shown with names", !vis("player") && d.querySelectorAll("#script-rows .srow").length === 2 && d.querySelector("#script-rows .spk").textContent === "하늘" && !$("script-rows").classList.contains("playable"));
  check("clicking a time stamp without audio is harmless", (d.querySelector("#script-rows .stamp").click(), errors.length === 0));
  let recs = (await server("/api/records")).records;
  check("a new record beside the old one", recs.length === 3 && new Set(recs.map(r => r.id)).size === 3 && recs.filter(r => r.title === "고친 회의").map(r => r.has_audio).sort().join() === "false,true");
  check("button usable again", !$("btn-import-rec").disabled);

  // 틀린 파일
  $("nav-records").click();
  await until(() => vis("view-records"), 2000);
  pick("{}", "다른 파일.json");
  check("a wrong file: Korean message, stays on the list", await until(() => /소리글 기록 파일이 아니에요/.test($("toast-text").textContent), 3000) && vis("view-records") && !$("btn-import-rec").disabled, $("toast-text").textContent);
  calls.length = 0;
  Object.defineProperty($("import-file"), "files", { configurable: true, value: [{ size: 21 * 1048576, name: "큰.json" }] });
  $("import-file").dispatchEvent(new w.Event("change"));
  check("too big: refused before sending", /너무 커요/.test($("toast-text").textContent) && calls.length === 0);
  check("still three records", (await server("/api/records")).records.length === 3);

  // 문서 기록
  await w.sorigul.openRecord(RID2);
  $("btn-export").click();
  check("document record: both entries stay", exp("btn-export-rec") && $("btn-share-html"));
  $("btn-export-rec").click();
  await until(() => saved.length === 3, 4000);
  const docFile = await blobText(saved[2].blob);
  $("nav-records").click();
  await until(() => vis("view-records"), 2000);
  pick(docFile, "화단.json");
  check("document record imported and opened", await until(() => vis("view-rec") && $("saved-note").textContent === "가져온 기록이에요." && d.querySelector("#script-rows .pagehead"), 5000));

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
