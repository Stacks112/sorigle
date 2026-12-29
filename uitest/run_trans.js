// 번역본(원문 / 번역본 바꿔 보기) 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama).
// 받아쓰기를 하지 않고 기록 파일을 직접 만들어서 연다. 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_trans.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-trans)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, openPart } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-trans";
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

const RID = "20261221-130000-abcdef", RID2 = "20261221-130001-abcdee";
const SUMMARY = "## 한눈에 보기\n- 화분 받침 견적을 금요일까지 다시 받기로 함 [00:30]\n- ★ 창고 정리 날짜를 정함 [01:00]\n\n## 다음에 할 일\n- 참석자 1: 화분 가게에 전화하기 [01:30]";
const TASKS = "참석자 1 | 화분 가게에 전화하기 | 금요일 | [01:30]\n참석자 2 | 창고 열쇠 찾기 | - | [02:00]";
function makeRecord(rid, title, script, extra) {
  return Object.assign({ id: rid, title: title, filename: "화분.m4a", created: Date.now() / 1000, date: "2026-12-21", people: "",
    duration: 1200, script: script, segments: [{ start: 0, end: 1, text: "가", spk: 1 }, { start: 1, end: 2, text: "나", spk: 2 }], docs: {} }, extra || {});
}

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  fs.mkdirSync(WORK + "/Sorigul/기록", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  const paras = [];
  for (let i = 0; i < 30; i++) {
    const t = i * 30;
    paras.push("[" + String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0") + "] 참석자 " + (i % 2 + 1) + ": " +
      "화분 받침 이야기를 다시 했습니다. 창고 정리도 같이 이야기했습니다. " + i + "번째 문단이었습니다.");
  }
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID + ".json", JSON.stringify(makeRecord(RID, "화분 회의", paras.join("\n\n"),
    { docs: { summary: { text: SUMMARY, made: 1, model: "gemma3:4b" }, tasks: { text: TASKS, made: 1, model: "gemma3:4b" } } })));
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID2 + ".json", JSON.stringify(makeRecord(RID2, "짧은 회의", "[00:00] 참석자 1: 짧은 이야기입니다.")));

  const PORT = await freePort(), OPORT = await freePort(), base = "http://127.0.0.1:" + PORT;
  const env = Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:" + OPORT });
  const stub = spawn(PY, [ROOT + "/stub/fake_ollama.py", String(OPORT), "gemma3:4b"], { stdio: "ignore" });
  procs.push(stub);
  const srv = spawn(PY, [WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT)],
    { env, stdio: ["ignore", fs.openSync(WORK + "/server.out", "w"), fs.openSync(WORK + "/server.err", "w")] });
  procs.push(srv);
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { try { up = (await fetch(base + "/api/ping")).ok; } catch (e) {} if (!up) await sleep(250); }
  if (!up) { console.log("FAIL server did not start"); process.exit(1); }
  const server = async p => (await fetch(base + p)).json();

  const errors = [], started = [], printed = [], saved = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e.stack || e)));
  vc.on("error", e => errors.push(String(e)));
  let confirmAnswer = true, lastBlob = null;
  const html = await (await fetch(base + "/")).text();
  const dom = new JSDOM(html, {
    url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.fetch = (u, o = {}) => {
        const opts = { method: o.method || "GET", headers: o.headers };
        if (typeof o.body === "string") opts.body = o.body;
        if (/kinds=translate/.test(String(u))) started.push(String(u));
        return fetch(new URL(u, base), opts);
      };
      answerSure(w, () => confirmAnswer);
      w.URL.createObjectURL = b => { lastBlob = b; return "blob:x"; }; w.URL.revokeObjectURL = () => {};
      w.HTMLAnchorElement.prototype.click = function () { if (this.download) saved.push({ name: this.download, blob: lastBlob }); };
      Object.defineProperty(w.navigator, "clipboard", { value: { writeText: t => { w.__clip = t; return Promise.resolve(); } } });
      w.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
      w.HTMLMediaElement.prototype.pause = function () {};
      w.print = () => printed.push(w.document.getElementById("print-view").cloneNode(true));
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
  const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(100); } return false; };
  const blobText = b => new Promise(res => { const r = new w.FileReader(); r.onload = () => res(String(r.result)); r.readAsText(b); });
  const pressed = id => $(id).getAttribute("aria-pressed") === "true";

  await until(() => w.sorigul, 3000);
  await w.sorigul.openRecord(RID);
  await until(() => vis("view-rec"), 4000);
  check("AI ready", await until(() => vis("ai-ready"), 15000));

  // 처음: 번역 단추만 있고 바꿔 보기는 없다
  const tools = () => openPart(d, "btn-script-more"), more = () => openPart(d, "btn-doc-more");
  more(); check("summary tab: language select and make button in the ⋯ menu, nothing above the text yet", vis("trans-doc-make") && vis("trans-doc-lang") && vis("btn-trans-doc") && !vis("trans-doc") && !vis("btn-trans-doc-clear") && !vis("trans-doc-off"));
  const langs = Array.from($("trans-doc-lang").options).map(o => o.value + "=" + o.textContent).join(",");
  check("four target languages with Korean names", langs === "en=영어,ja=일본어,zh=중국어,ko=한국어", langs);
  tools(); check("script pane: the same in its ⋯ menu", vis("trans-script-make") && vis("btn-trans-script") && !vis("trans-script") && !vis("btn-trans-script-clear") && $("btn-trans-script").textContent === "번역본 만들기");
  check("make buttons on once AI is ready", await until(() => !$("btn-trans-doc").disabled && !$("btn-trans-script").disabled, 4000));

  // 요약을 영어로
  $("trans-doc-lang").value = "en";
  $("btn-trans-doc").click();
  check("request: translate, summary, English, chosen model", await until(() => started.length === 1, 3000) && /of=summary/.test(started[0]) && /to=en/.test(started[0]) && /model=gemma3/.test(started[0]), started);
  check("translation done: switch appears with the copy shown", await until(() => vis("trans-doc-switch") && pressed("trans-doc-copy"), 20000));
  more(); check("switch labels, clearing is in the menu", $("trans-doc-orig").textContent === "원문" && $("trans-doc-copy").textContent === "번역본(영어)" && vis("btn-trans-doc-clear"));
  check("done toast", /번역본\(영어\)을 만들었어요/.test($("toast-text").textContent), $("toast-text").textContent);
  const h4 = $("doc-view").querySelector("h4");
  check("translated view: headings and bullets kept, sentences translated", h4 && h4.textContent === "[EN] 한눈에 보기" && /\[EN\] 화분 받침 견적/.test($("doc-view").textContent), $("doc-view").textContent.slice(0, 200));
  check("time marks stay buttons in the translated view", $("doc-view").querySelectorAll(".stamp").length === 3 && !/9:59:59/.test($("doc-view").textContent));
  check("star mark and speaker name kept", /★ \[EN\] 창고/.test($("doc-view").textContent) && /참석자 1: \[EN\] 화분 가게/.test($("doc-view").textContent));
  $("btn-doc-copy").click(); await sleep(50);
  check("copy uses the translated text", /^## \[EN\] 한눈에 보기/.test(w.__clip || ""), w.__clip);
  $("btn-doc-save").click(); await sleep(50);
  check(".txt uses the translated text and says the language", saved.length === 1 && saved[0].name === "화분 회의_요약_영어.txt" && /\[EN\] 한눈에 보기/.test(await blobText(saved[0].blob)), saved.map(x => x.name));
  $("btn-export").click(); $("btn-pdf-summary").click();
  check("PDF uses the translated text", await until(() => printed.length === 1, 3000) && printed[0].querySelector(".p-kind").textContent === "요약 (영어 번역본)" && /\[EN\] 화분 받침/.test(printed[0].textContent));
  w.dispatchEvent(new w.Event("afterprint"));
  // 원문으로
  $("trans-doc-orig").click();
  check("original back with one click", pressed("trans-doc-orig") && $("doc-view").querySelector("h4").textContent === "한눈에 보기" && !/\[EN\]/.test($("doc-view").textContent));
  $("btn-doc-copy").click(); await sleep(50);
  check("copy uses the original again", /^## 한눈에 보기/.test(w.__clip || ""));
  $("trans-doc-copy").click();
  check("and the copy again", /\[EN\]/.test($("doc-view").textContent));
  // 고치기는 원문을 고친다
  $("btn-doc-edit").click();
  check("editing while the copy shows edits the original", vis("doc") && $("doc").value === SUMMARY && pressed("trans-doc-orig") && $("trans-doc-copy").disabled);
  $("btn-doc-edit").click();

  // 할 일을 일본어로: 카드 모양은 그대로, 담당자 이름은 그대로
  $("tab-tasks").click();
  more(); check("tasks tab: can be translated, no copy yet", vis("trans-doc-make") && !vis("trans-doc") && !vis("trans-doc-switch"));
  $("trans-doc-lang").value = "ja";
  $("btn-trans-doc").click();
  check("tasks copy made", await until(() => vis("trans-doc-switch") && pressed("trans-doc-copy") && $("trans-doc-copy").textContent === "번역본(일본어)", 20000));
  const cards = Array.from(d.querySelectorAll("#people .person h4 span")).map(x => x.textContent);
  check("task cards keep owners, items translated", cards.join("|") === "참석자 1 (1)|참석자 2 (1)" && /\[JA\] 화분 가게에 전화하기/.test($("people").textContent) && /\[JA\] 금요일/.test($("people").textContent), [cards, $("people").textContent.slice(0, 200)]);
  $("tab-summary").click();
  check("summary tab still has its English copy (original shown after editing)", pressed("trans-doc-orig") && $("trans-doc-copy").textContent === "번역본(영어)");

  // 스크립트를 중국어로
  $("trans-script-lang").value = "zh";
  $("btn-trans-script").click();
  check("run box names the copy being made with steps", await until(() => vis("ai-run") && /^스크립트 번역본\(중국어\)을 만드는 중… \(\d\/[2-9]\)$/.test($("ai-status").textContent), 8000), $("ai-status").textContent);
  check("make buttons off while translating", $("btn-trans-doc").disabled && $("btn-trans-script").disabled && !vis("ai-ready"));
  check("script progress note in its own bar", await until(() => /^번역하는 중…/.test($("trans-script-note").textContent), 8000), $("trans-script-note").textContent);
  check("script copy made", await until(() => vis("trans-script-switch") && pressed("trans-script-copy"), 30000));
  const trows = d.querySelectorAll("#trans-rows .srow");
  check("translated script shows instead of the original, line for line", vis("trans-rows") && !vis("script-rows") && trows.length === 30, trows.length);
  check("rows keep time and speaker", trows[1].querySelector(".stamp").getAttribute("data-t") === "30" && trows[1].querySelector(".tspk").textContent === "참석자 2" && /^\[ZH\] 화분 받침/.test(trows[1].querySelector(".stext").textContent), trows[1].textContent);
  check("search and bookmarks are off on the copy", $("script-q").disabled && $("script-marks").disabled);
  $("btn-copy").click(); await sleep(50);
  check("script copy button copies the translation", /^\[00:00\] 참석자 1: \[ZH\] /.test(w.__clip || ""), (w.__clip || "").slice(0, 80));
  $("btn-export").click(); d.getElementById("btn-save").click(); await sleep(50);
  check("script .txt is the translation", saved.length === 2 && saved[1].name === "화분 회의_스크립트_중국어.txt" && /\[ZH\]/.test(await blobText(saved[1].blob)), saved.map(x => x.name));
  exp("btn-pdf-script").click();
  check("script PDF is the translation", await until(() => printed.length === 2, 3000) && printed[1].querySelector(".p-kind").textContent === "스크립트 (중국어 번역본)" && /\[ZH\]/.test(printed[1].textContent) && printed[1].querySelectorAll(".p-row").length === 30);
  w.dispatchEvent(new w.Event("afterprint"));
  $("trans-script-orig").click();
  check("script original back", vis("script-rows") && !vis("trans-rows") && !$("script-q").disabled && !/\[ZH\]/.test($("script-rows").textContent));

  // 스크립트를 고치면 '원문이 바뀌었어요'
  $("trans-script-copy").click();
  $("btn-edit-script").click();
  check("editing the script shows the original text", vis("text") && !vis("trans-rows") && !/\[ZH\]/.test($("text").value));
  $("text").value = $("text").value.replace("0번째 문단이었습니다.", "0번째 문단을 고쳤습니다.");
  $("text").dispatchEvent(new w.Event("input", { bubbles: true }));
  check("stale note right away", $("trans-script-note").textContent === "원문이 바뀌었어요. 번역본을 다시 만들어 주세요." && $("trans-script-note").classList.contains("warn"));
  $("btn-edit-script").click();
  check("stale on the server after saving", await until(async () => (await server("/api/record?id=" + RID)).trans.script.stale === true, 4000));
  check("summary copy is not stale", $("trans-doc-note").textContent === "");

  // 지우기
  confirmAnswer = false;
  $("btn-trans-script-clear").click(); await sleep(300);
  check("clear asks first; no keeps the copy", vis("trans-script-switch") && !!(await server("/api/record?id=" + RID)).trans.script);
  confirmAnswer = true;
  $("btn-trans-script").click();      // 이미 번역본이 있으면 바꿀지 묻는다 (예)
  check("remaking asks first and starts", await until(() => vis("ai-run"), 5000));
  await sleep(300);
  $("btn-ai-cancel").click();
  check("stop: back to ready, old copy kept", await until(() => vis("ai-ready") && !vis("ai-run"), 10000) && vis("trans-script-switch") && /번역을 멈췄어요/.test($("toast-text").textContent), $("toast-text").textContent);
  $("btn-trans-script-clear").click();
  check("clear removes the copy", await until(() => !vis("trans-script-switch") && vis("script-rows"), 3000) && !("script" in (await server("/api/record?id=" + RID)).trans));

  // 요약을 다시 만들면 요약 번역본은 사라진다
  $("btn-make").click();
  check("remade summary drops its copy", await until(() => !vis("ai-run") && vis("ai-ready") && !vis("trans-doc-switch"), 20000) && !("summary" in (await server("/api/record?id=" + RID)).trans));
  $("tab-tasks").click();
  check("tasks copy stays", vis("trans-doc-switch") && $("trans-doc-copy").textContent === "번역본(일본어)");

  // 문서가 없는 탭에서는 번역 줄을 숨기고, 메모·책갈피 탭에도 없다
  await w.sorigul.openRecord(RID2);
  await until(() => vis("view-rec"), 3000);
  more(); check("no summary: nothing to translate on that tab", vis("btn-doc-edit") && !vis("trans-doc") && !vis("trans-doc-make"));
  tools(); check("the script can be translated", vis("trans-script-make") && !vis("trans-script"));
  $("tab-marks").click();
  check("bookmarks tab has no translate bar and no document menu", !vis("trans-doc") && !vis("doc-acts"));
  $("tab-summary").click();

  // 휴대폰 너비: 줄이 넘치면 다음 줄로
  check("phone width rules for the translate bar", /\.transbar \{ display: flex; flex-wrap: wrap;/.test(html) && /@media \(max-width: 560px\) \{ \.transbar \.note/.test(html) && /\.poptrans \{ display: flex; flex-wrap: wrap;/.test(html));

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
