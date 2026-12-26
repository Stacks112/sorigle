// 마크다운 파일(.md), 다른 모양으로 복사, 고친 글이 자막 파일에 들어가는지 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1).
// 받아쓰기를 하지 않고 기록 파일을 직접 만들어서 연다. 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_export.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-export)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-export";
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

const RID = "20261222-160000-abcdef", RID2 = "20261222-160001-abcdee";
const SUMMARY = "## 한눈에 보기\n* ★ 초록 받침 [00:00], [00:30]\n  - **창가** 화분만 <b>먼저</b>\n\n마무리 문장 (근거 [00:30])\n둘째 줄\n\n새 문단 ([00:30])\n### 값\n1) 천 원\n2) 이천 원";
const MINUTES = "# 회의록\n## 정한 것\n- 초록 받침 [00:00]";
const TASKS = "담당자 | 할 일 | 기한 | 시각\n미정 | 창고 치우기 | - | -\n하늘 | 받침 사기 | 금요일 | [00:30]";

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  fs.mkdirSync(WORK + "/Sorigul/기록", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  const base0 = { people: "", date: "2026-12-22", created: Date.now() / 1000 - 60 };
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID + ".json", JSON.stringify(Object.assign({ id: RID, title: "화분: 회의", filename: "화분.m4a", duration: 60,
    script: "[00:00] 하늘: 초록 받침으로 정했어요.\n\n[00:30] 참석자 2: 물은 월요일에 줍니다.\n", audio: RID + ".m4a", spk_names: { 1: "하늘" }, marks: [30],
    segments: [{ start: 0, end: 4, text: "초록 받침으로 정했어요.", spk: 1 }, { start: 30, end: 33, text: "물은 월요일에 줍니다.", spk: 2 }],
    docs: { summary: { text: SUMMARY, made: 1, model: "m" }, minutes: { text: MINUTES }, tasks: { text: TASKS } } }, base0)));
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID + ".m4a", "not a real sound");
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID2 + ".json", JSON.stringify(Object.assign({ id: RID2, title: "화단 안내서", filename: "화단.pdf", duration: 0, source: "doc", pages: 1,
    script: "[p.1] 화단에는 초록 받침을 씁니다.\n", segments: [{ page: 1, text: "화단에는 초록 받침을 씁니다." }], docs: { summary: { text: "## 화단\n- 초록 받침 [p.1]" } } }, base0)));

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
  let lastBlob = null, copied = null, confirms = [], confirmAnswer = true;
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
        if (/\/api\/record\/(srt|text|export|save)/.test(String(u))) calls.push({ m: opts.method, url: String(u), body: opts.body });
        return fetch(new URL(u, base), opts);
      };
      const blobBytes = b => new Promise(res => { const r = new w.FileReader(); r.onload = () => res(new Uint8Array(r.result)); r.readAsArrayBuffer(b); });
      w.URL.createObjectURL = b => { lastBlob = b; return "blob:x"; }; w.URL.revokeObjectURL = () => {};
      w.HTMLAnchorElement.prototype.click = function () { if (this.download) saved.push({ name: this.download, blob: lastBlob }); };
      w.navigator.clipboard = { writeText: t => { copied = t; return Promise.resolve(); } };
      answerSure(w, m => { confirms.push(m); return confirmAnswer; });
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
  const copyAs = async id => { copied = null; $("btn-doc-copy-more").click(); $(id).click(); await until(() => copied !== null, 1000); return copied; };
  const type = v => { $("text").value = v; $("text").dispatchEvent(new w.Event("input")); };

  await until(() => w.sorigul, 3000);
  await w.sorigul.openRecord(RID);
  await until(() => vis("view-rec"), 4000);

  // 마크다운 파일
  $("btn-export").click();
  check("menu has the markdown item", exp("btn-export-md") && $("btn-export-md").textContent === "마크다운 파일 (.md)" && !$("btn-export-md").disabled);
  $("btn-export-md").click();
  check("markdown file saved", await until(() => saved.length === 1, 4000) && saved[0].name === "화분_ 회의.md" && /^text\/markdown/.test(saved[0].blob.type), saved);
  const md = await blobText(saved[0].blob);
  check("it is the server's file", md === await (await fetch(base + "/api/record/export.md?id=" + RID)).text() && md.indexOf("# 화분: 회의\n") === 0 && md.indexOf("**하늘** [00:00] 초록 받침으로 정했어요.") > 0);
  check("toast says what it is for", /노트·위키 도구/.test($("toast-text").textContent), $("toast-text").textContent);

  // 복사
  $("btn-doc-copy").click();
  check("one click still copies the text as it is", await until(() => copied === SUMMARY, 1000), copied);
  $("btn-doc-copy-more").click();
  check("copy menu: plain first", vis("menu") && $("btn-doc-copy-more").getAttribute("aria-expanded") === "true" &&
    Array.from(d.querySelectorAll("#menu .mitem")).map(x => x.textContent).join() === "그대로 복사,마크다운으로 복사,메신저용으로 복사" && d.activeElement === $("btn-copy-plain"));
  check("copy menu: says what each is for", /노트·위키 도구에 붙여 넣기 좋아요/.test($("menu").textContent) && /메신저에 붙여 넣기 좋아요/.test($("menu").textContent));
  $("btn-doc-copy-more").click();
  check("pressing again closes it", !vis("menu"));
  check("plain item", await copyAs("btn-copy-plain") === SUMMARY, copied);
  check("summary as markdown", await copyAs("btn-copy-md") === "## 한눈에 보기\n\n- ★ 초록 받침 [00:00], [00:30]\n    - **창가** 화분만 \\<b>먼저\\</b>\n\n마무리 문장 (근거 [00:30])\n\n둘째 줄\n\n새 문단 ([00:30])\n\n### 값\n\n1. 천 원\n2. 이천 원", copied);
  check("usual toast", $("toast-text").textContent === "복사했어요. 원하는 곳에 붙여 넣으세요.");
  check("summary for a messenger", await copyAs("btn-copy-chat") === "*한눈에 보기*\n• ★ 초록 받침\n  • *창가* 화분만 <b>먼저</b>\n\n마무리 문장 (근거)\n둘째 줄\n\n새 문단\n\n*값*\n1. 천 원\n2. 이천 원", copied);
  w.sorigul.setDocTab("minutes");
  check("minutes as markdown keep their headings", await copyAs("btn-copy-md") === "# 회의록\n\n## 정한 것\n\n- 초록 받침 [00:00]", copied);
  check("minutes for a messenger", await copyAs("btn-copy-chat") === "*회의록*\n\n*정한 것*\n• 초록 받침", copied);
  w.sorigul.setDocTab("tasks");
  check("to-dos plain", await copyAs("btn-copy-plain") === TASKS, copied);
  check("to-dos as a task list", await copyAs("btn-copy-md") === "- [ ] 하늘: 받침 사기 (금요일) [00:30]\n- [ ] 미정: 창고 치우기", copied);
  check("the file has the same to-dos", md.indexOf("## 할 일\n\n" + copied + "\n\n") > 0);
  check("to-dos for a messenger", await copyAs("btn-copy-chat") === "• 하늘: 받침 사기 (금요일)\n• 미정: 창고 치우기", copied);
  const f = w.sorigul;
  check("to-dos that are not a table stay as written", f.mdFromDoc("* 물 주기\n* 흙 사기", "tasks") === "- 물 주기\n- 흙 사기" && f.chatFromDoc("- [ ] 물 주기 [1:02:03]", "tasks") === "• 물 주기");
  check("nothing in, nothing out", f.mdFromDoc("", "summary") === "" && f.chatFromDoc("\n\n", "tasks") === "");
  check("tables and fences", f.mdFromDoc("```\n| 가 | 나 |\n|---|---|\n| 1 | 2 |\n```", "summary") === "| 가 | 나 |\n|---|---|\n| 1 | 2 |" && f.chatFromDoc("| 가 | 나 |\n|---|---|\n| 1 | 2 |", "summary") === "| 가 | 나 |\n| 1 | 2 |");

  // 고친 글이 자막 파일에
  const S0 = $("text").value;
  $("btn-edit-script").click();
  type(S0.replace("월요일", "화요일"));
  calls.length = 0;
  exp("btn-srt").click();
  check("srt saved after the edit is saved", await until(() => saved.length === 2, 4000) && calls.map(c => c.m + c.url.split("?")[0]).join() === "POST/api/record/save,GET/api/record/srt", calls);
  check("srt has the edited words at their time", /00:00:30,000 --> 00:00:33,000\r\n참석자 2: 물은 화요일에 줍니다\./.test(await blobText(saved[1].blob)));
  check("no notice when every line matched", $("toast-text").textContent === "다운로드 폴더에 저장했어요.", $("toast-text").textContent);
  type("[00:00] 하늘: 초록 받침으로 정했어요.\n");
  exp("btn-srt").click();
  await until(() => saved.length === 3, 4000);
  check("a removed line: one-line notice", /시각과 맞지 않는 곳은 처음 받아쓴 글로 넣었어요/.test($("toast-text").textContent), $("toast-text").textContent);
  await w.sorigul.openRecord(RID);
  exp("btn-srt").click();
  await until(() => saved.length === 4, 4000);
  check("the notice is still there after opening it again", /처음 받아쓴 글로 넣었어요/.test($("toast-text").textContent));

  // 시간 표시를 꺼도 고친 글이 남는다
  $("btn-edit-script").click();
  type(S0.replace("월요일", "수요일"));
  $("btn-edit-script").click();
  confirmAnswer = false; $("ts").click(); await sleep(150);
  check("time stamps switch asks first; no keeps the text", confirms.length === 1 && $("ts").checked && $("text").value === S0.replace("월요일", "수요일"), confirms);
  confirmAnswer = true; $("ts").click();
  check("the edit survives the switch", await until(() => $("text").value === "하늘: 초록 받침으로 정했어요.\n\n참석자 2: 물은 수요일에 줍니다.\n", 3000), $("text").value);

  // 문서 기록
  await w.sorigul.openRecord(RID2);
  $("btn-export").click();
  check("document record: markdown item, no srt", !exp("btn-srt") && exp("btn-export-md"));
  $("btn-export-md").click();
  await until(() => saved.length === 5, 4000);
  check("document file has page headings", (await blobText(saved[4].blob)).endsWith("## 요약\n\n### 화단\n\n- 초록 받침 [p.1]\n\n## 본문\n\n### 1쪽\n\n화단에는 초록 받침을 씁니다.\n"));
  check("page cites leave the messenger copy", await copyAs("btn-copy-chat") === "*화단*\n• 초록 받침", copied);

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
