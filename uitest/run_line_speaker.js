// 한 줄의 말한 사람만 바꾸는 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1): 표시를 누르면 나오는 메뉴, 이 줄만 있는 사람·새 사람으로, 되돌리기,
// 이 사람의 모든 줄(이름 바꾸기)은 예전 그대로인지, 책갈피와 고친 글이 남는지. 이름과 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_line_speaker.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-line-speaker)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-line-speaker", RECS = WORK + "/Sorigul/기록/", RID = "20261226-100000-aaaaaa";
const PY = process.env.PY || ROOT + "/venv/bin/python";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(40); } return false; };
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 400)));
};
let server = null;
process.on("exit", () => { try { process.kill(server.pid); } catch (e) {} });

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true }); fs.mkdirSync(RECS, { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  const segs = [[0, 6, "꽃집 앞 화분 자리를 정해요.", 1], [8, 12, "문 옆이 좋겠어요.", 2], [14, 18, "그럼 문 옆으로 할게요.", 1], [20, 24, "이하늘: 이라고 적은 이름표도 만들어요.", 2]].map(x => ({ start: x[0], end: x[1], text: x[2], spk: x[3] }));
  const vecs = { model: "fake/v1", vecs: { 1: [1, 0], 2: [0, 1] } };
  fs.writeFileSync(RECS + RID + ".json", JSON.stringify({ id: RID, title: "화분 자리", filename: "a.m4a", created: Date.now() / 1000, date: "2026-12-26", people: "정노을", duration: 24, segments: segs, docs: {},
    spk_names: { 1: "이하늘" }, spk_voices: vecs, marks: [14], script: "[00:00] 이하늘: 꽃집 앞 화분 자리를 정해요.\n\n[00:08] 참석자 2: 문 옆이 좋겠어요.\n\n[00:14] 이하늘: 그럼 문 옆으로 할게요.\n\n[00:20] 참석자 2: 이하늘: 이라고 적은 이름표도 만들어요.\n" }));
  const port = await freePort(), base = "http://127.0.0.1:" + port;
  server = spawn(PY, ["-B", WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(port)], { env: Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:9" }), stdio: "ignore" });
  if (!await until(async () => (await fetch(base + "/api/ping")).ok, 20000)) { console.log("FAIL server did not start"); process.exit(1); }
  const errors = [], posts = [], vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e.stack || e))); vc.on("error", e => errors.push(String(e)));
  const w = new JSDOM(await (await fetch(base + "/")).text(), { url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc, beforeParse(w) {
    w.fetch = (u, o = {}) => { if (o.method === "POST") posts.push([String(u), o.body]); return fetch(new URL(u, base), { method: o.method || "GET", headers: o.headers, body: typeof o.body === "string" ? o.body : undefined }); };
    answerSure(w, () => true);
    w.HTMLMediaElement.prototype.play = () => Promise.resolve(); w.HTMLMediaElement.prototype.pause = () => {}; w.HTMLMediaElement.prototype.load = () => {};
  } }).window, d = w.document, $ = id => d.getElementById(id);
  const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  await until(() => w.sorigul, 3000); await sleep(300);
  await w.sorigul.openRecord(RID);
  const tags = () => Array.from(d.querySelectorAll("#script-rows .srow")).map(r => { const b = r.querySelector("button.spk"); return b ? b.textContent : ""; });
  const press = i => d.querySelectorAll("#script-rows .srow")[i].querySelector("button.spk").click();
  const menu = () => Array.from($("menu").children).map(e => e.textContent), item = t => Array.from(d.querySelectorAll("#menu button")).find(b => b.textContent === t);
  const rec = () => fetch(base + "/api/record?id=" + RID).then(r => r.json()), srt = () => fetch(base + "/api/record/srt?id=" + RID).then(r => r.text());
  const toast = () => $("toast-text").textContent;
  const was = await rec(), wasSrt = await srt();

  check("labels as before", tags().join() === "이하늘,참석자 2,이하늘,참석자 2", tags());
  press(1);
  check("pressing a label opens a small menu, both ways named", vis("menu") && !vis("dlg-name") && menu().join("|") === "이 줄만 다른 사람으로|이하늘|새 사람…||이 사람의 모든 줄|이름 바꾸기", menu());
  const b = d.querySelectorAll("#script-rows button.spk")[1];
  check("the label is announced as a menu button", b.getAttribute("aria-haspopup") === "menu" && b.getAttribute("aria-expanded") === "true" && b.getAttribute("aria-label") === "참석자 2 · 말한 사람 바꾸기");
  d.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  check("Escape closes it, nothing sent", !vis("menu") && !posts.some(p => /speaker/.test(p[0])));

  // 이 줄만 있는 사람으로
  press(1); item("이하늘").click();
  check("only this line changes", await until(() => tags().join() === "이하늘,이하늘,이하늘,참석자 2", 3000), tags());
  const sent = posts.find(p => p[0] === "/api/record/line-speaker");
  check("what is sent: the line and the person", sent && sent[1] === JSON.stringify({ id: RID, line: 2, text: "[00:08] 참석자 2: 문 옆이 좋겠어요.", n: 1 }), sent);
  let r = await rec();
  check("saved, in the text box and the subtitles too", r.script === was.script.replace("참석자 2: 문", "이하늘: 문") && $("text").value === r.script && (await srt()) === wasSrt.replace("참석자 2: 문", "이하늘: 문"));
  check("words, bookmark and paragraphs stay", d.querySelectorAll("#script-rows .srow").length === 4 && d.querySelectorAll("#script-rows .srow.marked").length === 1 && JSON.stringify(r.marks) === "[14]");
  check("names and voices of the people stay", JSON.stringify(r.speaker_names) === JSON.stringify(was.speaker_names) && JSON.stringify(r.speaker_voices) === "[1,2]");
  check("toast offers to undo, focus stays on the line", toast() === "이 줄을 ‘이하늘’의 말로 바꿨어요." && vis("toast-btn") && $("toast-btn").textContent === "되돌리기" && d.activeElement === d.querySelectorAll("#script-rows button.spk")[1], toast());
  $("toast-btn").click();
  check("undo", await until(() => tags().join() === "이하늘,참석자 2,이하늘,참석자 2" && /되돌렸어요/.test(toast()), 3000) && (await rec()).script === was.script && (await srt()) === wasSrt, toast());

  // 새 사람
  press(3); $("spk-line-new").click();
  check("new person: asks for a name, offers the attendees", vis("dlg-name") && $("name-title").textContent === "이 줄을 새 사람의 말로" && $("name-input").value === "참석자 3" && $("name-people").textContent === "" && /이 줄만 바꾸고/.test($("name-hint").textContent) && !vis("name-voice-row") && !vis("name-voice-none"),
    [$("name-input").value, $("name-people").textContent]);
  $("name-input").value = "정:노을"; $("name-ok").click();
  check("new person: a bad name is refused in the dialog", await until(() => vis("name-error") && /쌍점/.test($("name-error").textContent), 3000) && vis("dlg-name"));
  const nSent = posts.length;
  $("name-input").value = "참석자 2"; $("name-ok").click();
  check("new person: the name the line already has is not sent, says so", await until(() => /이미 ‘참석자 2’의 말로/.test($("name-error").textContent), 3000) && vis("dlg-name") && posts.length === nSent, $("name-error").textContent);
  $("name-input").value = "정노을"; $("name-ok").click();
  check("new person: only that line, in a new colour", await until(() => !vis("dlg-name") && tags().join() === "이하늘,참석자 2,이하늘,정노을", 3000) && new Set(Array.from(d.querySelectorAll("#script-rows button.spk")).map(x => x.style.getPropertyValue("--spk"))).size === 3, tags());
  check("new person: a name inside the words is not touched", d.querySelectorAll("#script-rows .stext")[3].textContent === "이하늘: 이라고 적은 이름표도 만들어요.");
  r = await rec();
  check("new person: no voice is remembered for them", JSON.stringify(r.speaker_names[2]) === '{"n":3,"name":"정노을"}' && JSON.stringify(r.speaker_voices) === "[1,2]");
  press(0);
  check("the menu now offers them", menu().join("|") === "이 줄만 다른 사람으로|참석자 2|정노을|새 사람…||이 사람의 모든 줄|이름 바꾸기", menu());
  d.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

  // 이 사람의 모든 줄
  press(2); $("spk-rename").click();
  check("all lines: the rename dialog as before", vis("dlg-name") && $("name-title").textContent === "참석자 이름 바꾸기" && $("name-input").value === "이하늘" && vis("name-voice-row"));
  $("name-input").value = "한구름"; $("name-ok").click();
  check("all lines: every line of that person", await until(() => tags().join() === "한구름,참석자 2,한구름,정노을", 3000), tags());
  // 되돌리기 전에 글이 바뀌었으면 되돌리지 않고 알린다
  press(1); item("한구름").click();
  await until(() => tags()[1] === "한구름" && vis("toast-btn"), 3000);
  await fetch(base + "/api/record/speaker-name?id=" + RID + "&n=3&name=" + encodeURIComponent("최바람"), { method: "POST" });
  $("toast-btn").click();
  check("undo after another change: says so, changes nothing", await until(() => /그사이 글이 바뀌어서/.test(toast()), 3000) && (await rec()).script.includes("[00:08] 한구름: "), toast());
  // 다른 창에서 글이 바뀐 줄
  press(3); item("참석자 2") ? item("참석자 2").click() : item("한구름").click();
  check("a line that changed elsewhere: refused with a reason", await until(() => /그 줄을 찾지 못했어요/.test(toast()), 3000), toast());

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed " + (e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
