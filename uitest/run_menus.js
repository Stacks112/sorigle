// 메뉴와 창을 간단하게 묶은 것의 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama):
//   메뉴의 '새 작업' 판과 기록 고르기, 받아쓰기 창과 녹음 설정의 '자세한 설정'(접기, 다른 점 한 줄, 기억하기), 묶은 내보내기 메뉴, 묶은 설정, 받아쓰는 화면.
//   예전에 있던 것이 하나도 빠지지 않았는지도 id 로 센다. 마이크는 흉내, 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_menus.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-menus)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-menus";
const PY = process.env.PY || ROOT + "/venv/bin/python";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(60); } return false; };
// 가짜 Whisper 로 sec / 20 초쯤 걸리는 소리 (조용한 소리)
function wav(sec) { const n = sec * 8000, b = Buffer.alloc(44 + n, 128); b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40); return b; }

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 400)));
};
const procs = [];
process.on("exit", () => procs.forEach(p => { try { process.kill(p.pid); } catch (e) {} }));

const R1 = "20261219-120000-abcdef", R2 = "20261218-120000-abcdee", DOC = "20261217-120000-abcded";
const SCRIPT = "[00:00] 화분 가게에 전화했습니다. 초록 받침 여섯 개를 주문하기로 했습니다.\n\n[00:30] 창고는 토요일에 함께 치우기로 했습니다. 물은 월요일에 줍니다.";
function makeRecord(rid, title, extra) {
  return Object.assign({ id: rid, title, filename: "가.m4a", created: Date.now() / 1000, date: rid.slice(0, 4) + "-" + rid.slice(4, 6) + "-" + rid.slice(6, 8), people: "",
    duration: 60, script: SCRIPT, segments: [{ start: 0, end: 5, text: "화분 가게에 전화했습니다." }, { start: 30, end: 35, text: "창고는 토요일에 함께 치우기로 했습니다." }], docs: {} }, extra || {});
}
const QUIZ = { items: [{ q: "무엇을 주문하나요?", choices: ["초록 받침", "빨간 받침", "흙", "물"], answer: 0, why: "", t: 0 }], made: 1, model: "m", src: "옛글" };

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  const REC = WORK + "/Sorigul/기록/";
  fs.mkdirSync(REC, { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  const put = r => fs.writeFileSync(REC + r.id + ".json", JSON.stringify(r));
  put(makeRecord(R1, "화분 회의", { docs: { summary: { text: "## 한눈에 보기\n- 초록 받침 주문 [00:00]" } } }));
  put(makeRecord(R2, "창고 회의", { quiz: QUIZ }));
  put(makeRecord(DOC, "화단 안내문", { source: "doc", pages: 1, duration: 0, script: "[p.1] 화단에는 초록 받침을 씁니다.", segments: [{ page: 1, text: "화단에는 초록 받침을 씁니다." }] }));
  fs.writeFileSync(REC + "_folders.json", JSON.stringify({ folders: ["회사"] }));

  const PORT = await freePort(), OPORT = await freePort(), base = "http://127.0.0.1:" + PORT;
  procs.push(spawn(PY, [ROOT + "/stub/fake_ollama.py", String(OPORT), "gemma3:4b"], { stdio: "ignore" }));
  procs.push(spawn(PY, [WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT)],
    { env: Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:" + OPORT, SORIGUL_FAKE_SPEAKERS: "ready" }), stdio: ["ignore", fs.openSync(WORK + "/server.out", "w"), fs.openSync(WORK + "/server.err", "w")] }));
  if (!await until(async () => (await fetch(base + "/api/ping")).ok, 15000)) { console.log("FAIL server did not start"); process.exit(1); }
  const server = async p => (await fetch(base + p)).json();
  await fetch(base + "/api/vocab", { method: "POST", body: JSON.stringify({ words: ["초록받침"] }) });
  const send = async (p, o) => (await fetch(base + p, { method: "POST", body: JSON.stringify(o) })).json();
  await send("/api/forms/save", { name: "없어질 틀", ask: "짧게", heads: ["정한 것"] });
  const goneForm = (await server("/api/forms")).forms.slice(-1)[0].id;
  const html = await (await fetch(base + "/")).text(), errors = [];

  async function open(o) {
    o = o || {};
    const vc = new VirtualConsole(), posts = [], confirms = [];
    vc.on("jsdomError", e => errors.push(String(e.stack || e))); vc.on("error", e => errors.push(String(e)));
    const w = new JSDOM(html, { url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc, beforeParse(w) {
      Object.keys(o.keep || {}).forEach(k => w.localStorage.setItem(k, o.keep[k]));
      w.matchMedia = q => ({ matches: !!o.phone && q === "(max-width: 640px)", addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
      w.fetch = (u, p = {}) => {
        const url = new URL(u, base), opts = { method: p.method || "GET", headers: p.headers };
        if (typeof p.body === "string") opts.body = p.body; else if (url.pathname === "/api/start") opts.body = wav(200);
        if (opts.method === "POST") posts.push(url);
        if (o.empty && url.pathname === "/api/records") return Promise.resolve(new Response(JSON.stringify({ records: [] })));
        return fetch(url, opts);
      };
      answerSure(w, m => { confirms.push(m); return true; });
      w.URL.createObjectURL = () => "blob:x"; w.URL.revokeObjectURL = () => {};
      w.print = () => {};
      w.HTMLMediaElement.prototype.play = () => Promise.resolve(); w.HTMLMediaElement.prototype.pause = () => {}; w.HTMLMediaElement.prototype.load = () => {};
      Object.defineProperty(w.navigator, "mediaDevices", { configurable: true, value: { getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop() {} }], getAudioTracks: () => [{ stop() {} }], getVideoTracks: () => [] }),
        enumerateDevices: () => Promise.resolve([]), addEventListener() {} } });
      w.MediaRecorder = class { constructor(s) { this.stream = s; this.state = "inactive"; } static isTypeSupported() { return true; } start() { this.state = "recording"; } stop() { this.state = "inactive"; } pause() {} resume() {} };
    } }).window;
    const d = w.document, $ = id => d.getElementById(id), all = (sel, root) => Array.from((root || d).querySelectorAll(sel));
    const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
    await until(() => w.sorigul && (o.empty || all("#recent .rrow").length >= 3), 5000);
    return { w, d, $, vis, all, posts, confirms, keep: () => Object.assign({}, w.localStorage),
      key: (k, on) => (on || d.activeElement || d.body).dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })),
      set: (id, v) => { const e = $(id); if (e.type === "checkbox") e.checked = v; else e.value = v; e.dispatchEvent(new w.Event("change", { bubbles: true })); },
      quality: v => { const r = d.querySelector('input[name="quality"][value="' + v + '"]'); r.checked = true; r.dispatchEvent(new w.Event("change", { bubbles: true })); } };
  }

  // ================================================================ 새 작업
  let P = await open({ empty: true });
  P.$("nav-make").click();
  check("no records yet: what needs one is off, starting something new is not", ["make-file", "make-rec", "make-doc", "make-ask", "btn-import-rec"].every(id => !P.$(id).disabled) && ["make-quiz", "make-slides", "make-trans"].every(id => P.$(id).disabled));
  P.w.close();
  P = await open();
  let { w, d, $, vis, all, posts, confirms, key, set, quality } = P;
  const started = kind => posts.filter(u => u.pathname === "/api/ai/start" && u.searchParams.get("kinds") === kind);
  const idle = () => until(async () => { const s = await server("/api/state"); return !s.ai_job && !vis("ai-run"); }, 30000);
  const row = id => $("pick-rows").querySelector('li[data-id="' + id + '"]');
  const TILES = ["make-rec", "make-file", "make-doc", "make-trans", "make-quiz", "make-slides", "make-ask", "btn-import-rec"];
  check("home: two cards and the pills; the button for a new job is in the menu", ["nav-make", "card-file", "card-rec", "card-doc"].every(id => vis(id)) && !$("btn-make-new") && $("nav-make").getAttribute("aria-haspopup") === "dialog");
  $("nav-make").focus(); $("nav-make").click();
  check("the panel lists every job", vis("make-panel") && all("#make-panel .tile").map(b => b.textContent).join("|") === "녹음 받아쓰기|파일 받아쓰기|문서 분석|문서 번역|퀴즈 만들기|슬라이드 만들기|AI에 묻기|기록 가져오기" && all("#make-panel .tile").map(b => b.id).join() === TILES.join() && $("nav-make").getAttribute("aria-expanded") === "true" && d.activeElement === $("make-rec"),
    all("#make-panel .tile").map(b => b.textContent));
  key("ArrowRight"); check("arrow keys move in it", d.activeElement === $("make-file")); key("ArrowDown"); check("and down a row", d.activeElement === $("make-slides")); key("ArrowUp"); key("ArrowLeft");
  key("Escape"); check("Escape closes it and goes back to the button", !vis("make-panel") && d.activeElement === $("nav-make") && $("nav-make").getAttribute("aria-expanded") === "false" && vis("view-home"));
  const make = id => { w.sorigul.home(); $("nav-make").click(); $(id).click(); };
  make("make-file"); check("녹음 파일 받아쓰기: the usual dialog", vis("dlg-new")); $("new-close").click();
  make("make-doc"); check("문서 올리기: the usual dialog", vis("dlg-doc")); $("doc-cancel").click();
  make("make-rec"); check("지금 녹음하기: the recorder, recording", await until(() => vis("view-recorder") && !$("btn-rec-stop").disabled, 4000));
  w.sorigul.home(); await sleep(100); confirms.length = 0;

  // 퀴즈: 기록을 고르고 선택지까지 정해서 (여러 개를 고르는 길은 run_multi_made.js)
  await until(async () => (await server("/api/state?ai=1")).ai.running, 10000); await until(() => !$("home-ai-ok").classList.contains("hidden"), 8000);      // 화면도 AI가 준비된 것을 알 때까지
  make("make-quiz");
  check("퀴즈: choose records, with the same options as the quiz tab", vis("dlg-pick") && $("pick-title").textContent === "퀴즈 만들기" && all("#pick-rows input").every(x => x.type === "checkbox") && all("#pick-rows li").length === 3 && $("pick-ok").disabled &&
    ["quiz-n", "quiz-type", "quiz-level"].every(id => $("pick-" + id).innerHTML === $(id).innerHTML));
  row(R1).querySelector("input").click(); $("pick-quiz-n").value = "10"; $("pick-quiz-type").value = "short";
  $("pick-ok").click();
  check("퀴즈: the record opens on its quiz tab and it starts", await until(() => started("quiz").length === 1, 4000) && vis("view-rec") && $("rec-title").value === "화분 회의" && $("tab-quiz").getAttribute("aria-selected") === "true" &&
    ["id", "n", "type"].map(k => started("quiz")[0].searchParams.get(k)).join() === R1 + ",10,short", started("quiz").map(String));
  await idle();
  make("make-quiz"); row(R2).querySelector("input").click(); $("pick-ok").click();
  check("퀴즈: one that is already there is shown, not replaced", await until(() => vis("view-rec") && $("rec-title").value === "창고 회의" && /이미 만든 퀴즈가 있어요/.test($("toast-text").textContent), 4000) && started("quiz").length === 1 && confirms.length === 0);
  // 슬라이드
  make("make-slides"); row(R2).querySelector("input").click(); $("pick-slides-n").value = "8"; $("pick-ok").click();
  check("슬라이드: starts on its tab with the chosen number", await until(() => started("slides").length === 1, 4000) && started("slides")[0].searchParams.get("id") === R2 && started("slides")[0].searchParams.get("n") === "8" && $("tab-slides").getAttribute("aria-selected") === "true", started("slides").map(String));
  await idle();
  // 번역
  make("make-trans"); row(R2).querySelector("input").click();
  check("번역: only what the chosen record has", all("#pick-of option").map(x => x.value + (x.disabled ? "-" : "")).join() === "script,summary-,minutes-,tasks-" && $("pick-of").value === "script", all("#pick-of option").map(x => x.value + x.disabled));
  row(R1).querySelector("input").click();
  check("번역: a record with a summary offers it first", !$("pick-of").options[1].disabled && $("pick-of").value === "summary" && $("pick-trans-doc-lang").innerHTML === $("trans-doc-lang").innerHTML);
  $("pick-trans-doc-lang").value = "ja"; $("pick-ok").click();
  check("번역: starts for that text and language", await until(() => started("translate").length === 1, 4000) && ["id", "of", "to"].map(k => started("translate")[0].searchParams.get(k)).join() === R1 + ",summary,ja" && $("tab-summary").getAttribute("aria-selected") === "true", started("translate").map(String));
  await idle();
  // 여러 기록에 묻기
  make("make-ask");
  check("AI에 묻기: the ask panel, over all records", vis("ask-panel") && !vis("make-panel") && $("askp-scope-text").textContent === "모든 기록" && vis("view-home"), $("askp-scope-text").textContent);
  $("askp-scope").click(); $("scope-ids").click();
  check("여러 기록에 묻기: any number of records", vis("dlg-pick") && all("#pick-rows input").every(x => x.type === "checkbox"));
  [R1, DOC].forEach(id => row(id).querySelector("input").click()); $("pick-ok").click();
  check("여러 기록에 묻기: the panel is about them", vis("ask-panel") && $("askp-scope-text").textContent === "고른 기록 2개" && vis("view-home"), $("askp-scope-text").textContent);
  $("askp-close").click();
  make("make-quiz"); key("Escape"); check("Escape closes the chooser", !vis("dlg-pick"));

  // ================================================================ 새 받아쓰기 창: 자세한 설정
  const OLD_NEW = ["new-close", "btn-new-doc", "file", "new-title", "lang", "auto", "auto-form", "auto-lang", "new-folder", "use-vocab", "btn-go-vocab", "use-level", "btn-terms", "btn-new-style", "use-spk", "spk-count", "new-attend", "new-memo", "new-cancel", "btn-start"];
  w.sorigul.home(); $("card-file").click();
  check("dialog: only file, language, what to make, folder, speakers and word list", ["drop", "lang", "use-spk", "new-folder", "auto", "use-vocab", "new-adv-btn"].every(vis) && ["quality", "auto-form", "auto-lang", "use-level", "btn-terms", "btn-new-style", "new-attend", "new-memo"].every(id => !vis(id)));
  check("dialog: nothing that was there is gone", OLD_NEW.every(id => $("dlg-new").contains($(id))) && all('#dlg-new input[name="quality"]').length === 4 && all('#dlg-new input[name="quality"]:not([value="cloud"])').length === 3, OLD_NEW.filter(id => !$("dlg-new").contains($(id))));
  check("dialog: 'all as usual' next to the button", $("new-adv-btn").textContent === "자세한 설정" && $("new-adv-btn").getAttribute("aria-expanded") === "false" && $("new-adv-btn").getAttribute("aria-controls") === "new-adv" && $("new-adv-sum").textContent === "모두 기본 설정이에요.", $("new-adv-sum").textContent);
  $("new-adv-btn").click();
  check("dialog: one press unfolds the rest", $("new-adv-btn").getAttribute("aria-expanded") === "true" && ["quality", "use-vocab", "use-level", "btn-terms", "btn-new-style", "new-attend", "new-memo"].every(vis));
  quality("fast"); set("use-vocab", true); set("use-level", true); set("auto", "summary"); set("auto-form", "lecture"); set("auto-lang", "en"); $("new-memo").value = "화분 이야기"; $("new-memo").dispatchEvent(new w.Event("input", { bubbles: true }));
  const sum = $("new-adv-sum").textContent;
  check("dialog: the line says what differs, in a few words", sum === "기본과 다른 설정: 정확도 빠르게 · 요약 틀 강의·세미나 · 글의 언어 English · 작은 소리 키우기 · 메모 있음", sum);
  $("new-adv-btn").click(); check("dialog: folded again, the line stays", !vis("new-memo") && $("new-adv-sum").textContent === sum);
  set("auto", "none"); check("dialog: what is not made is not mentioned", $("new-adv-sum").textContent === "기본과 다른 설정: 정확도 빠르게 · 작은 소리 키우기 · 메모 있음", $("new-adv-sum").textContent);
  $("new-adv-btn").click(); $("new-close").click(); $("card-file").click();
  check("dialog: remembers that it was open", vis("new-memo") && $("new-adv-btn").getAttribute("aria-expanded") === "true");
  // 접힌 칸은 Tab 으로도 가지 않는다
  $("new-adv-btn").click();
  Object.defineProperty($("file"), "files", { value: [new w.File([new Uint8Array(64)], "긴 회의.wav")], configurable: true }); $("file").dispatchEvent(new w.Event("change", { bubbles: true }));
  $("btn-start").focus(); key("Tab"); check("dialog: Tab goes round inside", d.activeElement === $("new-close"));
  // 고칠 것이 접힌 곳에 있으면 펴서 보인다
  quality("cohere"); $("btn-start").click();
  check("dialog: a refusal about a folded choice unfolds it", vis("new-error") && vis("quality"), $("new-error").textContent);
  quality("accurate"); set("use-vocab", false); set("use-level", false); set("auto", "summary"); set("auto-form", goneForm); $("new-adv-btn").click();
  // 예전에는 소제목을 적지 않은 ‘내 틀’(custom)을 화면이 막고 그 칸을 폈다. 틀 관리가 생긴 뒤로 목록에는 있는 틀만 나오므로, 없는 틀은 그사이 다른 창에서 지운 때뿐이다: 서버가 거절하고 창을 다시 열어 까닭을 보인다
  await send("/api/forms/delete", { id: goneForm }); $("btn-start").click();
  check("dialog: so does a missing form", await until(() => vis("dlg-new") && vis("new-error"), 5000) && /요약 틀을 찾지 못했어요/.test($("new-error").textContent) && $("drop").classList.contains("has"), $("new-error").textContent);
  set("auto-form", "meeting"); set("auto", "none");

  // ================================================================ 받아쓰는 화면
  posts.length = 0; $("btn-start").click();
  check("waiting screen opens", await until(() => vis("view-run"), 6000));
  check("one calm line about what can be done meanwhile", $("run-stay").textContent === "받아쓰는 동안 다른 기록을 보거나 창을 내려 두어도 계속해요. 끝나면 글이 자동으로 저장돼요.", $("run-note").textContent);
  await until(async () => (await server("/api/state")).job, 4000);
  $("btn-run-records").click();
  check("내 기록 보기: the list, and it goes on", vis("view-records") && !!(await server("/api/state")).job && confirms.length === 0 && await until(() => vis("nav-run"), 3000));
  await w.sorigul.openRecord(R1); check("a record can be read meanwhile", vis("view-rec") && $("rec-title").value === "화분 회의");
  $("nav-run").click(); check("the menu leads back to the waiting screen", vis("view-run"));
  w.sorigul.home();
  check("it finishes", await until(async () => (await server("/api/records")).records.length === 4, 60000));
  await until(async () => !(await server("/api/state")).job, 5000); await sleep(1200);

  // ================================================================ 녹음 설정: 같은 방식
  w.sorigul.home(); $("btn-home-rec-opts").click();
  check("recording settings: folded the same way", vis("dlg-rec-opts") && ["ro-lang", "ro-auto", "ro-folder", "ro-spk", "ro-vocab", "ro-adv-btn"].every(vis) && ["ro-quality", "ro-level"].every(id => !vis(id)) && $("ro-adv-btn").getAttribute("aria-expanded") === "false");
  check("recording settings: nothing is gone", ["ro-close", "ro-mic", "ro-lang", "ro-quality", "ro-spk", "ro-spk-count", "ro-folder", "ro-auto", "ro-form", "ro-doc-lang", "ro-vocab", "ro-level", "ro-follow", "ro-done"].every(id => $("dlg-rec-opts").contains($(id))));
  $("ro-adv-btn").click(); check("recording settings: unfolds", ["ro-quality", "ro-vocab", "ro-level"].every(vis));
  set("ro-quality", "fast"); check("recording settings: the same line", $("ro-adv-sum").textContent === "기본과 다른 설정: 정확도 빠르게", $("ro-adv-sum").textContent);
  set("ro-quality", "accurate"); check("recording settings: back to usual", $("ro-adv-sum").textContent === "모두 기본 설정이에요.", $("ro-adv-sum").textContent);
  $("ro-close").click();

  // ================================================================ 내보내기: 자주 쓰는 셋과 네 묶음
  await w.sorigul.openRecord(R1); await until(() => vis("view-rec"), 3000);
  const OLD_EXPORT = ["btn-save", "btn-export-md", "btn-srt", "btn-share-html", "btn-export-rec", "btn-save-quiz", "btn-save-slides", "btn-pptx-slides", "btn-pdf-script", "btn-pdf-summary", "btn-pdf-minutes", "btn-pdf-tasks", "btn-pdf-quiz", "btn-pdf-slides", "btn-folder",
    "btn-docx-script", "btn-docx-summary", "btn-docx-minutes", "btn-docx-tasks"];      // 워드 파일은 뒤에 더했다
  const list = () => all("#menu .mitem"), subs = () => all("#menu .mitem.sub");
  $("btn-export").focus(); $("btn-export").click();
  check("export: three things at once, the rest in four groups", list().map(b => b.textContent).join("|") === "스크립트 글 파일 (.txt)|요약을 PDF로 저장|공유용 파일 (.html)|글 받기|문서로 받기|자막·기타|공유", list().map(b => b.textContent));
  const found = {}; list().forEach(b => { if (b.id) found[b.id] = "first"; });
  for (let i = 0; i < 4; i++) {
    const name = subs()[i].textContent; subs()[i].click();
    check("export: " + name + " opens one level down, with a way back", vis("menu") && list()[0].classList.contains("up") && list()[0].textContent === name && d.activeElement !== list()[0]);
    check("export: " + name + ": no id twice", (() => { const ids = all("[id]").map(e => e.id); return new Set(ids).size === ids.length; })());
    list().forEach(b => { if (b.id && !found[b.id]) found[b.id] = name; });
    list()[0].click(); check("export: back from " + name, subs().length === 4 && d.activeElement === subs()[i]);
  }
  check("export: every export there was can still be reached", OLD_EXPORT.every(id => found[id]) && Object.keys(found).length === OLD_EXPORT.length, OLD_EXPORT.filter(id => !found[id]));
  subs()[2].focus(); key("ArrowRight"); check("export: → goes in", !!$("btn-srt")); key("ArrowLeft"); check("export: ← comes out", subs().length === 4);
  key("Escape"); check("export: Escape closes all of it, focus on the button", !vis("menu") && d.activeElement === $("btn-export"));
  await w.sorigul.openRecord(DOC); $("btn-export").click(); subs()[2].click();
  check("export: a document has no captions", !$("btn-srt") && !!$("btn-folder")); key("Escape");

  // ================================================================ 설정: 여덟 묶음
  const GROUPS = { tools: "기능", stt: "받아쓰기", ai: "AI", cloud: "클라우드 AI (선택)", people: "말한 사람", notify: "알림", data: "자료 관리", about: "화면·정보" };
  const WHERE = { "nav-vocab": "tools", "nav-people": "tools", "speed-fast": "ai", "speed-full": "ai", "set-ai-title": "ai", "set-style": "ai", "btn-style-file": "ai", "style-file": "ai", "btn-style-clear": "ai", "btn-style-save": "ai", "cloud-link": "cloud", "cloud-key": "cloud", "btn-cloud-save": "cloud", "btn-cloud-clear": "cloud",
    "btn-cloud-test": "cloud", "cloud-model": "cloud", "set-cloud-default": "cloud", "set-voice-match": "people", "btn-voices-clear": "people", "set-event-notify": "notify", "set-done-notify": "notify", "btn-open-folder": "data", "theme-light": "about", "theme-dark": "about", "ver": "about", "set-keep-audio": "" };
  $("nav-settings").focus(); $("nav-settings").click();
  check("settings: a list of sections", all("#setnav button").map(b => b.textContent).join("|") === Object.values(GROUPS).join("|") && $("setnav").getAttribute("role") === "tablist" && $("settab-tools").getAttribute("aria-selected") === "true" && vis("setgrp-tools"));
  check("settings: every control is still there, in one section", Object.keys(WHERE).every(id => { const g = $(id).closest(".setgrp-body"); return $("dlg-settings").contains($(id)) && g && (!WHERE[id] || g.id === "setgrp-" + WHERE[id]); }), Object.keys(WHERE).map(id => id + ":" + ($(id).closest(".setgrp-body") || {}).id));
  for (const k of Object.keys(GROUPS)) { $("settab-" + k).click(); check("settings: " + GROUPS[k] + " shows alone", all(".setgrp-body").filter(vis).map(e => e.id).join() === "setgrp-" + k && $("settab-" + k).getAttribute("aria-selected") === "true" && all("#setgrp-" + k + " input, #setgrp-" + k + " button, #setgrp-" + k + " p").length > 0); }
  check("settings: the version is under 화면·정보", vis("ver") && /1\.7\.0/.test($("ver").textContent), $("ver").textContent);
  $("settab-about").focus(); key("ArrowDown"); check("settings: arrow keys go round the sections", d.activeElement === $("settab-tools") && vis("setgrp-tools")); key("ArrowUp"); check("settings: and back", d.activeElement === $("settab-about"));
  key("Escape"); check("settings: Escape closes, focus on the menu", !vis("dlg-settings") && d.activeElement === $("nav-settings"));
  $("nav-settings").click(); check("settings: opens on the first section", vis("setgrp-tools")); $("set-done").click();
  const kept = P.keep(); w.close();

  // ================================================================ 다시 열었을 때, 휴대폰
  P = await open({ keep: Object.assign(kept, { "sorigul.folds": JSON.stringify({ "new-adv": true }) }), phone: true }); ({ w, d, $, vis, all, posts, confirms, key, set, quality } = P);
  $("nav-make").focus(); $("nav-make").click();
  check("phone: + in the bar opens the same panel", vis("make-panel") && all("#make-panel .tile").length === 8 && $("nav-make").getAttribute("aria-expanded") === "true" && $("nav-make").textContent.trim() === "새 작업");
  $("make-file").click(); check("the fold is remembered in a new window, each dialog its own", vis("dlg-new") && vis("new-memo")); $("new-close").click();
  $("btn-home-rec-opts").click(); check("the other dialog stays folded", !vis("ro-quality")); $("ro-close").click();
  $("nav-settings").click();
  check("phone: settings start as a list of folded names", all(".setgrp-body").every(e => !vis(e)) && all(".setgrp-head").map(b => b.textContent).join("|") === Object.values(GROUPS).join("|"));
  $("sethead-cloud").click(); check("phone: a press unfolds one", vis("setgrp-cloud") && $("sethead-cloud").getAttribute("aria-expanded") === "true" && vis("cloud-key"));
  $("sethead-ai").click(); check("phone: another one folds the first", vis("setgrp-ai") && !vis("setgrp-cloud") && $("sethead-cloud").getAttribute("aria-expanded") === "false");
  $("sethead-ai").click(); check("phone: pressing it again folds it", !vis("setgrp-ai"));

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
