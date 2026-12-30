// 클라우드 AI 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 구글 + 가짜 Ollama): 설정의 키 칸, 모델 고르기에 나오고 사라지는지,
// 붙여 넣으면 저장하고 확인까지 하는지, 고르지 않으면 보내지 않는지, 고른 것을 기본으로 기억하지 않는지, 기기 안의 AI가 없는 PC. 받아쓰는 방식으로 고르기: 키가 있을 때만 나오는지, 고를 수 있는 곳마다
// 소리가 구글로 나간다고 알리는지, 키를 지우면 어디서도 사라지는지. 시험에 쓰는 글과 키는 모두 지어낸 것이고, 소리는 시험이 만든 것이다.
// 쓰는 법: node uitest/run_cloud.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-cloud*)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, wav, openPart, recMenu, tipText } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const PY = process.env.PY || ROOT + "/venv/bin/python";
const KEY = "test-key-0123456789", RID = "20261226-140000-abcdef", RID2 = "20261226-130000-abcdef";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(60); } return false; };

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 300)));
};
const procs = [];
process.on("exit", () => procs.forEach(p => { try { process.kill(p.pid); } catch (e) {} }));

async function open(name, ollama, keep) {
  const WORK = ROOT + "/tmp-ui/" + name;
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  fs.mkdirSync(WORK + "/Sorigul/기록", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  [RID, RID2].forEach((id, i) => fs.writeFileSync(WORK + "/Sorigul/기록/" + id + ".json", JSON.stringify({ id, title: "지어낸 시안 회의", filename: "가.m4a",
    created: Date.now() / 1000 - 60 - i, date: "2026-12-26", people: "", duration: 1200, segments: [{ start: 0, end: 1, text: "가" }], docs: {},
    script: "[00:00] 달빛보드 시안 이야기를 했습니다.\n\n[00:30] 화요일까지 보내기로 했습니다." })));
  const PORT = await freePort(), OPORT = await freePort(), GPORT = await freePort(), base = "http://127.0.0.1:" + PORT, google = "http://127.0.0.1:" + GPORT;
  const env = Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:" + OPORT, SORIGUL_CLOUD_URL: google, SORIGUL_CLOUD_WAIT: "0.03" });
  if (!ollama) env.PATH = "/nonexistent";
  procs.push(spawn(PY, [ROOT + "/stub/fake_gemini.py", String(GPORT)], { stdio: "ignore" }));
  if (ollama) procs.push(spawn(PY, [ROOT + "/stub/fake_ollama.py", String(OPORT), "gemma3:4b"], { stdio: "ignore" }));
  procs.push(spawn(PY, [WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT)],
    { env, stdio: ["ignore", fs.openSync(WORK + "/server.out", "w"), fs.openSync(WORK + "/server.err", "w")] }));
  if (!await until(async () => (await fetch(base + "/api/ping")).ok && (await fetch(google + "/_log")).ok, 15000)) throw new Error("server did not start");
  const errors = [], vc = new VirtualConsole(), dialogs = [], posts = [];
  vc.on("jsdomError", e => errors.push(String(e.stack || e)));
  vc.on("error", e => errors.push(String(e)));
  const dom = new JSDOM(await (await fetch(base + "/")).text(), {
    url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      Object.keys(keep || {}).forEach(n => w.localStorage.setItem(n, keep[n]));
      // 고른 파일(jsdom 의 File)은 진짜 fetch 로 보내지 못하므로, 받아쓰기를 시작할 때는 만든 소리를 대신 보낸다
      w.fetch = (u, o = {}) => { if (o.method === "POST") posts.push(String(u) + " " + (o.body || "")); return fetch(new URL(u, base), { method: o.method || "GET", headers: o.headers, body: typeof o.body === "string" ? o.body : o.body && /^\/api\/start/.test(u) ? wav(5) : undefined }); };
      w.TextDecoder = TextDecoder;
      answerSure(w, m => { dialogs.push(m); return true; });
      w.alert = m => { dialogs.push(m); };
      w.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
      w.HTMLMediaElement.prototype.pause = function () {};
    }
  });
  const w = dom.window, d = w.document, $ = id => d.getElementById(id);
  const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  await until(() => w.sorigul, 3000);
  return { w, d, $, vis, errors, dialogs, posts, base, google,
    type: (id, v) => { $(id).value = v; $(id).dispatchEvent(new w.Event("input", { bubbles: true })); },
    pick: (id, v) => { $(id).value = v; $(id).dispatchEvent(new w.Event("change", { bubbles: true })); },
    tags: () => Array.from($("ai-model").options).map(o => o.value),
    server: async p => (await fetch(base + p)).json(),
    knobs: o => fetch(google + "/_set", { method: "POST", body: JSON.stringify(o || {}) }),
    writes: async () => (await (await fetch(google + "/_log")).json()).log.filter(x => x.method === "POST") };
}

(async () => {
  let t = await open("run-cloud", true), { $, vis, w } = t;
  const privacy = () => t.d.querySelector("footer .js-privacy").textContent;

  // 키가 없을 때
  await w.sorigul.openRecord(RID);
  check("AI ready", await until(() => vis("ai-ready"), 15000));
  check("no key: not in the list, no reminder, old privacy line", !t.tags().includes("cloud") && !vis("cloud-remind") && /요약과 회의록은 이 컴퓨터 밖으로 나가지 않아요/.test(privacy()), t.tags());
  w.sorigul.openSettings(); $("settab-cloud").click();
  await until(() => /아직 넣은 키가 없어요/.test($("cloud-state").textContent), 3000);
  const care = $("set-cloud").textContent;
  check("settings: the four cautions are always there", ["키를 넣어 두면 할 일을 만들 때 받아쓴 글이 구글 서버로 나가요", "클라우드 AI를 고른 때에만 나가요", "다 받아쓰면 올린 소리는 바로 지워요", "글과 소리는", "사람이 읽거나 들을 수도 있어요", "회사 기밀이나 개인 정보", "키는 이 PC에만 저장돼요"].every(x => care.includes(x)) && vis(t.d.querySelector(".cloud-care")));
  check("settings: link and hidden input", $("cloud-link").href === "https://aistudio.google.com/apikey" && $("cloud-link").rel === "noopener" && $("cloud-link").target === "_blank" && $("cloud-key").type === "password");
  check("settings: nothing to press without a key", ["btn-cloud-save", "btn-cloud-clear", "btn-cloud-test", "cloud-model", "set-cloud-default", "set-cloud-tasks"].every(id => $(id).disabled));

  const steps = Array.from(t.d.querySelectorAll("#cloud-steps > li")), after = (a, b) => !!(a.compareDocumentPosition(b) & 4);
  check("settings: three steps above the field, the link in the first", steps.length === 3 && steps[0].contains($("cloud-link")) && /로그인/.test(steps[0].textContent) && /키를 복사해요/.test(steps[1].textContent) && /붙여 넣어요/.test(steps[2].textContent)
    && after($("cloud-steps"), $("cloud-key")) && steps.every(x => /요\.$/.test(x.textContent)), steps.map(x => x.textContent));
  check("settings: says once that it is free, without a card, one time per device", /무료이고 카드도 필요 없어요\..*한 번만/.test(tipText(t.d, $("cloud-label").parentNode.querySelector(".tip"))) && care.split("카드").length === 2);
  check("settings: the state is right under the field", $("cloud-key").parentNode.nextElementSibling === $("cloud-state"));

  // 넣기
  t.type("cloud-key", "두 줄 이상한 키");
  $("btn-cloud-save").click();
  check("settings: an odd key is refused", await until(() => /모양이 올바르지 않아요/.test($("cloud-state").textContent), 3000));
  t.type("cloud-key", KEY);
  $("btn-cloud-save").click();
  check("settings: saved, then the connection is checked", await until(() => /연결됐어요\. gemini-3\.10-flash/.test($("cloud-state").textContent), 5000), $("cloud-state").textContent);
  check("settings: the key does not come back to the page", $("cloud-key").value === "" && $("cloud-key").placeholder === "저장돼 있어요" && !t.d.documentElement.outerHTML.includes(KEY));
  check("settings: models to choose from", Array.from($("cloud-model").options).map(o => o.textContent).join("|") === "자동 (gemini-3.10-flash)|gemini-3.10-flash|gemini-3.8-flash|gemini-3.5-flash|gemini-3.8-flash-lite|gemini-3.8-pro");
  t.pick("cloud-model", "gemini-3.8-flash");
  check("settings: a model can be fixed", await until(async () => (await t.server("/api/settings")).cloud.model === "gemini-3.8-flash", 3000));
  $("set-done").click();

  // 고르기 전에는 보내지 않는다
  check("list: shown with a key, not chosen", await until(() => t.tags().includes("cloud"), 6000) && $("ai-model").value === "gemma3:4b" && !vis("cloud-remind"), t.tags());
  check("privacy line changes with a key", /할 일을 만들 때와 클라우드 AI를 골라 쓸 때에는 받아쓴 글이 구글 서버로/.test(privacy()), privacy());
  // 할 일만은 키가 있으면 클라우드 AI가 만든다. 설정에서 끌 수 있다
  check("settings: tasks switch is on with a key", $("set-cloud-tasks").checked && !$("set-cloud-tasks").disabled);
  $("set-cloud-tasks").click();
  check("settings: tasks switch can be turned off", await until(async () => (await t.server("/api/settings")).cloud.tasks_on === false, 3000));
  check("privacy line without the tasks switch", await until(() => /클라우드 AI로 받아쓰거나 글을 만들 때에만 구글 서버로/.test(privacy()), 4000), privacy());
  $("set-cloud-tasks").click();
  check("settings: tasks switch back on", await until(async () => (await t.server("/api/settings")).cloud.tasks_on === true, 3000));
  $("tab-tasks").click();
  check("tasks tab: says the cloud AI makes the to-dos", await until(() => vis("cloud-remind") && /^할 일은 클라우드 AI가 만들어요\. 이 기록의 받아쓴 글이 구글 서버로 나가요\.$/.test($("cloud-remind").textContent), 4000), $("cloud-remind").textContent);
  $("tab-summary").click();
  check("summary tab: no reminder with the device AI", await until(() => !vis("cloud-remind"), 4000));
  await t.knobs();
  $("btn-make").click();
  check("device AI writes the summary", await until(async () => !!((await t.server("/api/record?id=" + RID)).docs.summary), 15000) && (await t.writes()).length === 0);
  await until(() => !$("btn-make").disabled, 8000);

  // 고르면 한 줄 알림이 나오고 구글로 간다
  t.pick("ai-model", "cloud");
  check("picked: reminder next to the button", vis("cloud-remind") && $("cloud-remind").textContent === "이 기록의 받아쓴 글이 구글 서버로 나가요." && !/메모리는/.test($("ai-hint").textContent), $("ai-hint").textContent);
  openPart(t.d, "btn-doc-opts"); check("picked: what is said about it beside the choice is not folded away", vis("ai-hint") && /구글/.test($("ai-hint").textContent), $("ai-hint").textContent); $("btn-doc-opts").click();
  check("picked: the reminder stays when the settings are folded", !vis("doc-opts") && vis("cloud-remind"));
  await t.knobs({ rate: 1, delay: "60s" });
  const said = new Set(), notes = new Set(), watch = setInterval(() => { said.add($("ai-status").textContent); notes.add($("ai-run-note").textContent); }, 40);
  $("btn-make").click();
  check("cloud writes the summary", await until(async () => /^cloud:/.test((await t.server("/api/record?id=" + RID)).docs.summary.model), 15000) && (await t.writes()).length === 2);
  check("page: tells which AI made it", await until(() => /클라우드 AI\(gemini-3\.8-flash\)로 만듦/.test($("doc-note").textContent), 5000), $("doc-note").textContent);
  clearInterval(watch);
  check("page: says why it waits", said.has("구글의 무료 한도 때문에 잠깐 기다리는 중이에요."), Array.from(said));
  check("page: says where the text goes while writing", Array.from(notes).some(x => /구글 서버로 나가요/.test(x)), Array.from(notes));

  // 다른 AI 일은 기기 안의 AI로
  await t.knobs();
  $("btn-rec-quiz").click();
  check("quiz tab: cloud is not offered", await until(() => !t.tags().includes("cloud"), 3000) && $("ai-model").value === "gemma3:4b" && !vis("cloud-remind"), t.tags());
  $("ask-fab").click(); check("ask panel of the record: no AI to choose, no word of the cloud", vis("ask-panel") && !t.d.querySelector("#ask-panel select") && !/구글|클라우드/.test($("ask-panel").textContent), $("ask-panel").textContent);
  t.type("askp-q", "언제까지 보내나요?");
  $("askp-form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  check("ask: stays on the device", await until(async () => ((await t.server("/api/record?id=" + RID)).asks || []).length === 1, 15000) && (await t.writes()).length === 0);
  await until(async () => !(await t.server("/api/state")).ai_job, 8000);
  // 묻기 판: 고를 곳이 없고, 요약에 클라우드를 골라 두었어도 기기 안의 AI로 묻는다
  const askPanel = async q => { const n = t.d.querySelectorAll("#askp-items .askitem").length; t.type("askp-q", q); $("askp-form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
    return await until(() => t.d.querySelectorAll("#askp-items .askitem").length === n + 1 && !t.d.querySelector("#askp-items .live"), 15000) && await until(async () => !(await t.server("/api/state")).ai_job, 8000); };
  await until(() => t.d.querySelectorAll("#askp-items .askitem").length === 1 && !t.d.querySelector("#askp-items .live"), 8000); $("askp-close").click(); $("nav-ask").click();
  check("ask panel: no AI to choose, no word of the cloud", vis("ask-panel") && !t.d.querySelector("#ask-panel select") && !/구글|클라우드/.test($("ask-panel").textContent), $("ask-panel").textContent);
  check("ask panel: stays on the device, whatever the scope", await askPanel("언제까지 보내나요?") && ($("askp-scope").click(), $("scope-all").click(), await askPanel("누가 보내나요?")) && (await t.writes()).length === 0);
  $("askp-close").click();
  t.d.querySelector('[data-tab="summary"]').click();
  check("back on the summary: the pick is still there, with the reminder", await until(() => $("ai-model").value === "cloud" && vis("cloud-remind"), 3000), $("ai-model").value);
  $("btn-trans-doc").click();
  check("translation: stays on the device even while cloud is picked", await until(async () => !!((await t.server("/api/record?id=" + RID)).trans || {}).summary, 15000) && (await t.writes()).length === 0);
  await until(async () => !(await t.server("/api/state")).ai_job, 8000);
  await w.sorigul.openRecord(RID2);
  check("another record: back to the device AI", await until(() => vis("ai-ready") && $("ai-model").value === "gemma3:4b" && !vis("cloud-remind"), 6000), $("ai-model").value);

  // 기본으로 쓰기
  w.sorigul.openSettings();
  await until(() => !$("set-cloud-default").disabled, 3000);
  $("set-cloud-default").click();
  check("default on: saved and chosen", await until(async () => (await t.server("/api/state?ai=1")).ai.chosen === "cloud", 3000) && await until(() => $("ai-model").value === "cloud", 6000));
  $("set-done").click();
  $("btn-rec-quiz").click();
  check("default on: offered on the quiz tab with the reminder", await until(() => $("ai-model").value === "cloud" && vis("cloud-remind"), 6000));
  $("nav-ask").click();
  check("default on: the ask panel says where the question goes, before it is asked", await until(() => /질문과 찾은 부분이 구글 서버로 나가요/.test($("askp-note").textContent), 3000), $("askp-note").textContent);
  $("askp-close").click();
  w.sorigul.openSettings();
  await until(() => $("set-cloud-default").checked, 3000);
  $("set-cloud-default").click();
  check("default off again: the device AI comes back", await until(() => !t.tags().includes("cloud") && $("ai-model").value === "gemma3:4b", 8000), $("ai-model").value);

  // 지우기
  await until(() => !$("btn-cloud-clear").disabled, 3000);
  $("btn-cloud-clear").click();
  check("key removed", await until(async () => !(await t.server("/api/settings")).cloud.has_key && $("btn-cloud-test").disabled, 4000) && /키를 지웠어요/.test($("cloud-state").textContent), $("cloud-state").textContent);
  $("set-done").click();
  t.d.querySelector('[data-tab="summary"]').click();
  check("key removed: gone from the list", await until(() => !t.tags().includes("cloud") && /요약과 회의록은 이 컴퓨터/.test(privacy()), 6000));
  check("no alert or confirm about the cloud", !t.dialogs.some(x => /구글|클라우드|키/.test(x)), t.dialogs);
  check("the key was posted once, only to the key address", t.posts.filter(x => x.includes(KEY)).length === 1 && t.posts.find(x => x.includes(KEY)).startsWith("/api/cloud/key "));
  check("no page errors", t.errors.length === 0, t.errors);
  w.close();

  // 기기 안의 AI가 없는 PC
  t = await open("run-cloud2", false); ({ $, vis, w } = t);
  await w.sorigul.openRecord(RID);
  check("no device AI, no key: the install guide", await until(() => vis("ai-install"), 15000));
  await fetch(t.base + "/api/cloud/key", { method: "POST", body: JSON.stringify({ key: KEY }) });
  check("with a key: can be picked, but is not picked by itself", await until(() => vis("ai-ready"), 8000) && $("ai-model").value === "" && $("btn-make").disabled && !vis("cloud-remind") && /위에서 골라 주세요/.test($("ai-hint").textContent), [$("ai-model").value, $("ai-hint").textContent]);
  t.d.querySelector('[data-tab="quiz"]').click();
  check("other AI work still asks for the device AI", await until(() => vis("ai-install"), 4000));
  t.d.querySelector('[data-tab="summary"]').click();
  await until(() => vis("ai-ready"), 4000);
  t.pick("ai-model", "cloud");
  check("picked: can press", !$("btn-make").disabled && vis("cloud-remind"));
  $("btn-make").click();
  check("cloud summary without the device AI", await until(async () => /^cloud:/.test(((await t.server("/api/record?id=" + RID)).docs.summary || {}).model), 15000));
  check("no page errors (no device AI)", t.errors.length === 0, t.errors);
  w.close();

  // ================================================================ 받아쓰는 방식으로 고르기 (녹음의 소리가 나간다)
  t = await open("run-cloud3", true, { "sorigul.newOptions": JSON.stringify({ quality: "cloud", auto: "none" }) }); ({ $, vis, w } = t);      // 예전에 골라 둔 적이 있는데 지금은 키가 없다
  const radio = v => t.d.querySelector('input[name="quality"][value="' + v + '"]'), now = () => t.d.querySelector('input[name="quality"]:checked').value;
  const choose = v => { radio(v).checked = true; radio(v).dispatchEvent(new w.Event("change", { bubbles: true })); };
  const has = id => Array.from($(id).options).some(o => o.value === "cloud"), opts = () => JSON.parse(w.localStorage.getItem("sorigul.newOptions") || "{}");
  const file = n => { Object.defineProperty($("file"), "files", { value: [new w.File([new Uint8Array(64)], n)], configurable: true }); $("file").dispatchEvent(new w.Event("change", { bubbles: true })); };
  const starts = () => t.posts.filter(x => x.startsWith("/api/start")), OUT = /녹음의 소리가 구글 서버로 나가요/;
  const key = v => fetch(t.base + "/api/cloud/key", { method: "POST", body: JSON.stringify({ key: v }) });
  await until(() => $("ver").textContent, 5000); await sleep(500);
  w.sorigul.openNew(null);
  check("sound, no key: not to be seen, a remembered choice goes back to the device", !vis("quality-cloud") && radio("cloud").disabled && now() === "accurate" && !has("ro-quality") && !has("again-quality") && !OUT.test($("model-hint").textContent), [now(), $("model-hint").textContent]);
  file("키 없이.wav"); $("btn-start").click();
  check("sound, no key: starts on the device, with no error", await until(() => starts().length === 1, 3000) && /quality=accurate/.test(starts()[0]) && await until(() => vis("view-rec"), 20000), starts());
  check("sound, no key: that is what is remembered from now on", opts().quality === "accurate");

  // 키를 넣으면 고를 수 있지만 골라져 있지는 않다
  await t.knobs(); await key(KEY);
  check("sound, key: offered everywhere", await until(() => !radio("cloud").disabled && has("ro-quality") && has("again-quality"), 8000));
  w.sorigul.openNew(null);
  check("sound, key: shown, not chosen", !$("quality-cloud").classList.contains("hidden") && now() === "accurate" && /구글 서버로 나가요/.test($("quality-cloud").textContent) && !OUT.test($("model-hint").textContent));
  choose("cloud");
  check("sound: said plainly as soon as it is picked, also with the settings folded", OUT.test($("model-hint").textContent) && vis("model-hint") && !vis("new-adv") && /클라우드 AI \(구글\)/.test($("new-adv-sum").textContent) && /낱말을 쓰지 못해요/.test($("terms-note").textContent), [$("model-hint").textContent, $("new-adv-sum").textContent]);
  $("lang").value = "th"; $("lang").dispatchEvent(new w.Event("change", { bubbles: true }));
  check("sound: any language can stay", now() === "cloud" && !vis("lang-note"));
  $("lang").value = "ko"; $("lang").dispatchEvent(new w.Event("change", { bubbles: true }));
  await t.knobs({ stt_hold: 2 });
  file("지어낸 회의.wav"); $("btn-start").click();
  check("sound: the choice is sent", await until(() => starts().length === 2, 3000) && /quality=cloud/.test(starts()[1]) && !/vocab=1/.test(starts()[1]), starts());
  check("sound: the progress screen says what Google is doing", await until(() => vis("run-note") && /구글의 AI가 받아쓰는 중이에요/.test($("run-note").textContent) && /받아쓰는 중…$/.test($("run-status").textContent), 8000), [$("run-note").textContent, $("run-status").textContent]);
  check("sound: the record says who transcribed it", await until(() => vis("view-rec") && /받아쓰기 엔진: 클라우드 AI\(구글\)/.test($("rec-sub").textContent), 15000) && /달빛보드/.test($("text").value) && !/spk_/.test($("text").value + $("script-body").textContent), [$("rec-sub").textContent, $("text").value]);
  check("sound: went to Google once", (await t.writes()).filter(x => x.path === "/v1beta/interactions").length === 1);

  // 다시 받아쓰기: 구글로 받아쓴 기록이어도 창을 열 때 골라 두지 않는다
  recMenu(t.d, "btn-again").click();
  check("again: offered, but the device is picked", vis("dlg-again") && has("again-quality") && $("again-quality").value === "accurate" && !OUT.test($("again-quality-note").textContent), $("again-quality").value);
  t.pick("again-quality", "cloud");
  check("again: said plainly when picked", OUT.test($("again-quality-note").textContent) && vis("again-quality-note"));
  await t.knobs({ day: true });
  $("again-go").click();
  check("again: the free limit is explained and the record stays", await until(() => vis("view-rec") && /무료 한도를 다 쓴/.test(t.d.body.textContent) && /받아쓰기 엔진: 클라우드/.test($("rec-sub").textContent), 15000));
  await until(async () => !(await t.server("/api/state")).job, 5000);

  // 새 받아쓰기 창은 고른 것을 기억하고, 열 때마다 알린다. 녹음도 그것을 따라가되 녹음 화면에 적는다
  await t.knobs(); w.sorigul.openNew(null);
  check("sound: remembered with the notice", now() === "cloud" && OUT.test($("model-hint").textContent));
  $("new-close").click(); w.sorigul.openRecorder();
  check("recorder: says where the sound will go before it starts", await until(() => vis("rec-set-note") && /구글 서버로 나가요/.test($("rec-set-note").textContent) && /클라우드 AI \(구글\)/.test($("rec-set-text").textContent), 4000), [$("rec-set-note").textContent, $("rec-set-text").textContent]);
  $("btn-rec-opts").click();
  check("recorder settings: the same choice and notice", $("ro-quality").value === "cloud" && OUT.test($("ro-quality-note").textContent) && vis("ro-quality-note"), $("ro-quality-note").textContent);
  t.pick("ro-quality", "fast"); t.pick("ro-quality", "cloud");      // 녹음에만 따로 기억하게 한다
  $("ro-done").click();

  // 마이크로 녹음한 것이 구글에서 안 됐을 때: 같은 방식으로만 되풀이하지 않게 기기 안에서 받아쓸 수 있다
  await t.knobs({ day: true });
  await fetch(t.base + "/api/start?name=" + encodeURIComponent("녹음 1.wav") + "&lang=ko&quality=cloud&auto=none&live=1", { method: "POST", body: wav(5) });
  await until(async () => (await t.server("/api/unfinished")).recs.length === 1, 10000);
  w.sorigul.home();
  const row = () => t.d.querySelector("#kept-rec .unf-row");
  check("kept: tells the reason and that trying again sends the sound again", await until(() => row() && /무료 한도를 다 쓴/.test(row().textContent) && /또 구글 서버로 나가요/.test(row().textContent), 8000), row() && row().textContent);
  await until(async () => !(await t.server("/api/state")).job, 5000); await t.knobs();
  row().querySelector(".js-kept-device").click();
  check("kept: transcribed on the device instead", await until(() => vis("view-rec") && /받아쓰기 엔진: 기본\(정확하게\)/.test($("rec-sub").textContent), 20000) && (await t.writes()).length === 0, $("rec-sub").textContent);

  // 키 지우기: 고른 것도, 기억한 것도 사라진다
  w.sorigul.openNew(null);
  check("before removing: still picked", now() === "cloud");
  w.sorigul.openSettings();
  await until(() => !$("btn-cloud-clear").disabled, 3000); $("btn-cloud-clear").click();
  check("key removed: the choice is gone from every place at once", await until(() => !vis("quality-cloud") && radio("cloud").disabled && !has("ro-quality") && !has("again-quality"), 4000) && now() === "accurate" && !OUT.test($("model-hint").textContent), now());
  check("key removed: forgotten, so that a new key does not bring it back by itself", opts().quality !== "cloud" && !/"quality":"cloud"/.test(w.localStorage.getItem("sorigul.recorder") || JSON.stringify(Object.assign({}, w.localStorage))));
  $("set-done").click();
  file("키 지운 뒤.wav"); $("btn-start").click();
  const n = starts().length;
  check("key removed: the next one is transcribed on the device", await until(() => starts().length > n - 1 && /quality=accurate/.test(starts()[starts().length - 1]), 3000) && await until(() => vis("view-rec") && /기본\(정확하게\)/.test($("rec-sub").textContent), 20000) && (await t.writes()).length === 0, starts().slice(-1));
  await key(KEY); await until(() => !radio("cloud").disabled, 8000); w.sorigul.openNew(null);
  check("a new key: offered again, not picked", now() === "accurate" && !$("quality-cloud").classList.contains("hidden"));

  // 여러 파일: 기다리는 사이에 키를 지우면 남은 것은 기기 안에서
  choose("cloud"); await t.knobs({ stt_hold: 1.5 });
  Object.defineProperty($("file"), "files", { value: ["하나.wav", "둘.wav"].map(x => new w.File([new Uint8Array(64)], x)), configurable: true }); $("file").dispatchEvent(new w.Event("change", { bubbles: true }));
  const m = starts().length; $("btn-start").click();
  check("batch: the first one goes to Google", await until(async () => starts().length === m + 1 && /quality=cloud/.test(starts()[m]) && (await t.writes()).some(x => x.path === "/v1beta/interactions"), 8000), starts().slice(m));
  await key(""); await until(() => radio("cloud").disabled, 8000);
  check("batch: with the key gone the next one stays on the device, and it is said", await until(() => starts().length === m + 2, 20000) && /quality=accurate/.test(starts()[m + 1]) && await until(() => /클라우드 AI의 키를 지워서/.test($("queue-fails").textContent), 8000), [starts().slice(m), $("queue-fails").textContent]);
  check("sound: no alert, no confirm, no page errors", t.dialogs.length === 0 && t.errors.length === 0, [t.dialogs, t.errors]);
  w.close();

  // 붙여 넣으면 저장과 연결 확인까지
  t = await open("run-cloud4", true); ({ $, vis, w } = t);
  await until(() => vis("view-home"), 5000);
  w.sorigul.openSettings(); $("settab-cloud").click();
  await until(() => /아직 넣은 키가 없어요/.test($("cloud-state").textContent), 3000);
  const states = []; new w.MutationObserver(() => states.push($("cloud-state").textContent)).observe($("cloud-state"), { childList: true });
  const input = (v, o) => { $("cloud-key").value = v; $("cloud-key").dispatchEvent(new w.InputEvent("input", Object.assign({ bubbles: true, inputType: "insertFromPaste" }, o))); };
  const sentCloud = () => t.posts.filter(x => x.startsWith("/api/cloud/")).map(x => x.split(" ")[0].split("/").pop()).join(), start = () => { t.posts.length = states.length = 0; };
  const settle = async re => { const ok = await until(() => re.test($("cloud-state").textContent), 6000); await sleep(300); return ok; }, hidden = key => !t.d.documentElement.outerHTML.includes(key) && $("cloud-key").value === "";
  for (let i = 1; i <= KEY.length; i++) input(KEY.slice(0, i), { inputType: "insertText", data: KEY[i - 1] });
  t.type("cloud-key", KEY); await sleep(200);        // 브라우저가 암호 칸을 스스로 채운 것도 이렇게 온다
  check("typed by hand: nothing goes until the button is pressed", sentCloud() === "" && $("cloud-key").value === KEY && !$("btn-cloud-save").disabled, t.posts);
  input("두 줄 이상한 키"); await sleep(200);
  check("pasted, but not a key: says so, sends nothing", sentCloud() === "" && /모양이 올바르지 않아요/.test($("cloud-state").textContent), t.posts);
  $("btn-cloud-clear").click();
  check("and it can be cleared", $("cloud-key").value === "" && /아직 넣은 키가 없어요/.test($("cloud-state").textContent), $("cloud-state").textContent);

  start(); input(" " + KEY + " ");
  check("pasted: the field is empty at once, busy", $("cloud-key").value === "" && /저장하는 중/.test($("cloud-state").textContent) && $("btn-cloud-test").disabled);
  check("pasted: saved and checked without a button", await settle(/^연결됐어요\. gemini-3\.10-flash .*‘클라우드 AI’를 고를 수 있어요\.$/), $("cloud-state").textContent);
  check("pasted: one save, one check", sentCloud() === "key,test" && JSON.parse(t.posts.find(x => x.startsWith("/api/cloud/key ")).slice(15)).key === KEY, t.posts);
  check("pasted: the words on the way", states.join("|").startsWith("저장하는 중…|키를 저장했어요.|구글에 연결해 보는 중…|연결됐어요."), states);
  check("pasted: the key is nowhere on the page", hidden(KEY) && $("cloud-key").placeholder === "저장돼 있어요");

  const BAD = "test-key-refused-0001"; start(); input(BAD);
  check("a refused key: a clear message", await settle(/구글이 이 키를 받아 주지 않았어요\. .*키를 다시 넣어 주세요/), $("cloud-state").textContent);
  check("a refused key: one save, one check, not shown again", sentCloud() === "key,test" && hidden(BAD), t.posts);
  check("a refused key: can be removed or replaced", !$("btn-cloud-clear").disabled && !$("btn-cloud-test").disabled && !$("cloud-key").disabled);
  start(); input(KEY, { inputType: "insertText", data: KEY });        // 휴대폰 자판의 붙여넣기 단추
  check("then the right one, from a phone keyboard's paste button", await settle(/^연결됐어요/) && sentCloud() === "key,test", [$("cloud-state").textContent, t.posts]);
  start(); await t.knobs({ list_fail: 500 }); input(KEY);
  check("google is busy: says so, the key stays", await settle(/지금 구글의 AI가 붐벼서/) && (await t.server("/api/settings")).cloud.has_key && sentCloud() === "key,test", $("cloud-state").textContent);
  $("btn-cloud-clear").click();
  check("a key put in by pasting can be removed", await settle(/키를 지웠어요/) && !(await t.server("/api/settings")).cloud.has_key);
  // 웹판에서 브라우저 저장소가 거절하면 그 말을 남겨 둔다
  start(); await t.knobs(); w.SORIGUL_WEB = { stored: () => Promise.resolve(false) }; input(KEY);
  check("web, not stored: the warning is not covered by the check", await settle(/^이 브라우저에 저장하지 못했어요/) && sentCloud() === "key", [$("cloud-state").textContent, t.posts]);
  delete w.SORIGUL_WEB;
  check("no page errors (pasting)", t.errors.length === 0, t.errors);
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); process.exit(1); });
