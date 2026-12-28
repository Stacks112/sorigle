// 묻기 판 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama): 어느 화면에서나 열리고 화면을 옮겨도 남아 있는지, 물어볼 범위, 여러 대화,
// 표시를 눌러 기록의 그 자리로 가기, 키보드, 휴대폰 너비와 안드로이드의 뒤로 단추(mobile/native.js).
// 받아쓰기를 하지 않고 기록 파일을 직접 만들어서 연다. 시험에 쓰는 글과 이름은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_askpanel.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-askpanel)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, tipText } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-askpanel";
const PY = process.env.PY || ROOT + "/venv/bin/python";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(60); } return false; };

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 400)));
};
const procs = [];
process.on("exit", () => procs.forEach(p => { try { process.kill(p.pid); } catch (e) {} }));

const R1 = "20261219-120000-abcdef", R2 = "20261218-120000-abcdee", R3 = "20261217-120000-abcded", R4 = "20261216-120000-abcdec";
const now = Date.now() / 1000;
function makeRecord(rid, title, script, duration, extra) {
  return Object.assign({ id: rid, title, filename: "가.m4a", created: now, date: rid.slice(0, 4) + "-" + rid.slice(4, 6) + "-" + rid.slice(6, 8), people: "",
    duration, script, segments: [{ start: 0, end: 1, text: "가" }], docs: {}, audio: rid + ".m4a" }, extra || {});
}

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  const REC = WORK + "/Sorigul/기록/";
  fs.mkdirSync(REC, { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  const put = (r) => { fs.writeFileSync(REC + r.id + ".json", JSON.stringify(r)); if (r.audio) fs.writeFileSync(REC + r.audio, "x"); };
  put(makeRecord(R1, "주간 회의", "[00:00] 인사를 나눴습니다.\n\n[02:30] 견적서는 금요일까지 다시 보내기로 했습니다.", 300, {
    asks: [{ id: "one1", q: "예전에 이 기록에 물은 것", a: "예전 답이에요. [02:30]", at: now - 5000, next: [] }] }));
  put(makeRecord(R2, "바깥 회의", "[00:20] 견적서를 한빛물산에 보여 주기로 했습니다.", 60, { folder: "바깥일", people: "이하늘", people_ids: ["p-sky"] }));
  put(makeRecord(R3, "견적 안내문", "[p.1] 달빛 문서입니다.\n\n[p.2] 견적서 쓰는 법을 적었습니다.", 0, { source: "doc", pages: 2, audio: "", segments: [{ page: 1, text: "달빛 문서입니다." }, { page: 2, text: "견적서 쓰는 법을 적었습니다." }] }));
  put(makeRecord(R4, "산책 이야기", "[00:05] 강가를 걸었습니다.", 30));
  fs.writeFileSync(REC + "_folders.json", JSON.stringify({ folders: ["바깥일"] }));
  fs.writeFileSync(REC + "_people.json", JSON.stringify({ people: [{ id: "p-sky", name: "이하늘", org: "초록 화분 가게", email: "", note: "", made: 1, used: 0 }, { id: "p-nol", name: "박노을", org: "", email: "", note: "", made: 1, used: 0 }] }));
  fs.writeFileSync(REC + "_askall.json", JSON.stringify({ items: [{ id: "old1", q: "예전에 모두에게 물은 것", a: "예전 답이에요. [기록 1 02:30]", made: now - 9000, model: "m", scope: { kind: "all", count: 4 },
    sources: [{ n: 1, rid: R1, title: "주간 회의", date: "2026-12-19", spans: [[150, 300]] }] }] }));

  const PORT = await freePort(), OPORT = await freePort(), base = "http://127.0.0.1:" + PORT;
  procs.push(spawn(PY, [WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT)],
    { env: Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:" + OPORT }), stdio: ["ignore", fs.openSync(WORK + "/server.out", "w"), fs.openSync(WORK + "/server.err", "w")] }));
  if (!await until(async () => (await fetch(base + "/api/ping")).ok, 15000)) { console.log("FAIL server did not start"); process.exit(1); }
  const server = async p => (await fetch(base + p)).json();
  const html = await (await fetch(base + "/")).text(), errors = [];

  // phone: 휴대폰 너비로 여는가 (화면 크기는 matchMedia 로만 흉내 낸다)
  async function open(phone) {
    const vc = new VirtualConsole(), asked = [], saved = [], confirms = [];
    vc.on("jsdomError", e => errors.push(String(e.stack || e))); vc.on("error", e => errors.push(String(e)));
    const w = new JSDOM(html, { url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc, beforeParse(w) {
      w.matchMedia = q => ({ matches: phone && q === "(max-width: 640px)", addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
      w.fetch = (u, o = {}) => {
        const opts = { method: o.method || "GET", headers: o.headers };
        if (typeof o.body === "string") opts.body = o.body;
        if (o.method === "POST" && /^\/api\/ask(\/all)?$/.test(String(u))) asked.push([String(u), JSON.parse(o.body)]);
        if (o.method === "POST" && /^\/api\/ask\/chats\//.test(String(u))) saved.push([String(u), JSON.parse(o.body)]);
        return fetch(new URL(u, base), opts);
      };
      answerSure(w, m => { confirms.push(m); return true; });
      w.HTMLMediaElement.prototype.play = () => Promise.resolve(); w.HTMLMediaElement.prototype.pause = () => {}; w.HTMLMediaElement.prototype.load = () => {};
    } }).window;
    const d = w.document, $ = id => d.getElementById(id);
    const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
    const all = (sel, root) => Array.from((root || d).querySelectorAll(sel));
    await until(() => w.sorigul && all("#recent .rrow").length === 4, 5000);
    return { w, d, $, vis, all, asked, saved, confirms,
      key: (k, on) => (on || d.activeElement || d.body).dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })),
      chip: () => $("askp-scope-text").textContent, items: () => all("#askp-items .askitem"), rows: () => all("#askp-list .chatrow"),
      ask: q => { $("askp-q").value = q; $("askp-form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); },
      idle: () => until(() => !vis("askp-run") && !$("btn-askp").disabled, 40000),
      menu: id => { if (!vis("menu")) $("askp-scope").click(); $(id).click(); } };
  }
  let P = await open(false);
  let { w, d, $, vis, all, asked, saved, confirms, key, chip, items, rows, ask, idle, menu } = P;

  // ================================================================ 어느 화면에서나
  check("a button in the menu that every screen shows", vis("nav-ask") && $("nav-ask").textContent.trim() === "묻기" && $("nav-ask").getAttribute("aria-expanded") === "false" && $("nav-ask").getAttribute("aria-controls") === "ask-panel" && !vis("ask-panel"));
  $("nav-ask").focus(); $("nav-ask").click();
  check("home: opens, says so, focus on the question", vis("ask-panel") && $("nav-ask").getAttribute("aria-expanded") === "true" && d.activeElement === $("askp-q") && !!$("ask-panel").getAttribute("aria-label"));
  check("home: asks all records", chip() === "모든 기록" && /물어볼 기록: 모든 기록/.test($("askp-scope").getAttribute("aria-label")), chip());
  check("AI missing: the usual setup guide", await until(() => vis("askp-ai-install"), 9000) && $("askp-ai-install").querySelector("h3").textContent === $("ai-install").querySelector("h3").textContent && !!$("askp-ai-install").querySelector(".js-ai-install"));
  check("no id appears twice", (() => { const ids = all("[id]").map(e => e.id); return new Set(ids).size === ids.length; })());
  ask("견적서는 언제 보내나요?"); await sleep(200);
  check("asking without AI sends nothing and keeps the question", asked.length === 0 && $("askp-q").value === "견적서는 언제 보내나요?");
  procs.push(spawn(PY, [ROOT + "/stub/fake_ollama.py", String(OPORT), "gemma3:4b", "--slow"], { stdio: "ignore" }));
  check("the guide goes away once AI runs", await until(() => !vis("askp-ai-install") && !vis("askp-ai-off") && !vis("askp-ai-wait") && vis("askp-empty"), 20000));
  $("askp-q").value = "";
  key("Escape");
  check("Escape closes it, focus goes back to the button", !vis("ask-panel") && d.activeElement === $("nav-ask") && $("nav-ask").getAttribute("aria-expanded") === "false" && !d.querySelector(".app").classList.contains("asking"));
  for (const [name, go, view] of [["records list", () => w.sorigul.records(), "view-records"], ["calendar", () => { w.sorigul.records(); $("vw-cal").click(); }, "cal"], ["a record", () => w.sorigul.openRecord(R4), "view-rec"], ["word list", () => w.sorigul.vocab(), "view-vocab"]]) {
    await go(); await until(() => vis(view), 4000);
    $("nav-ask").click();
    check(name + ": opens there too", vis("ask-panel") && vis(view));
    $("askp-close").click();
    check(name + ": the close button closes it", !vis("ask-panel") && d.activeElement === $("nav-ask"));
  }
  w.sorigul.records(); $("vw-list").click();
  $("nav-ask").click(); const dlg = $("dlg-people");
  $("nav-people").click(); await sleep(50);
  key("Escape");
  check("Escape closes a dialog before the panel", !vis(dlg) && vis("ask-panel"));
  $("rec-q").focus(); key("Escape"); check("Escape in another field is left to that field", vis("ask-panel"));
  $("nav-records").focus(); key("Escape"); check("Escape from a button outside closes it, focus stays there", !vis("ask-panel") && d.activeElement === $("nav-records"));
  $("nav-ask").click();

  // ================================================================ 화면을 옮겨도 남아 있고, 연 기록을 따라간다
  w.sorigul.home(); check("home: stays open", vis("ask-panel") && vis("view-home"));
  w.sorigul.records(); await until(() => all("#rec-rows tr").length === 4, 4000);
  check("records: stays open; the box above the list steps aside", vis("ask-panel") && d.querySelector(".app").classList.contains("asking") && w.getComputedStyle($("askall-box")).display === "none");
  $("vw-cal").click(); check("calendar: stays open", vis("ask-panel") && vis("cal")); $("vw-list").click();
  await w.sorigul.openRecord(R2);
  check("a record: stays open and the scope follows it", vis("ask-panel") && vis("view-rec") && chip() === "이 기록 · 바깥 회의", chip());
  check("nothing asked about it yet: an empty new conversation", $("askp-title").textContent === "새 대화" && items().length === 0 && vis("askp-empty"));
  await w.sorigul.openRecord(R1);
  check("the next record: the scope moves on, with what was asked about it before", chip() === "이 기록 · 주간 회의" && await until(() => items().length === 1 && /예전 답이에요/.test(items()[0].textContent), 4000), [chip(), $("askp-title").textContent]);
  check("its name is the first question", $("askp-title").textContent === "예전에 이 기록에 물은 것", $("askp-title").textContent);
  w.sorigul.home();
  check("leaving the record: the chip still says which one", chip() === "기록 · 주간 회의", chip());
  $("askp-scope").click();
  check("scope menu: five places and no record at all, the current one marked", vis("menu") && $("askp-scope").getAttribute("aria-expanded") === "true" && ["scope-record", "scope-ids", "scope-folder", "scope-person", "scope-all", "scope-none"].every(id => !!$(id)) && $("scope-record").disabled);
  key("Escape");
  check("Escape closes the menu only", !vis("menu") && vis("ask-panel") && d.activeElement === $("askp-scope"));
  await w.sorigul.openRecord(R1); await until(() => items().length === 1, 3000);

  // 지난 대화: 예전에 물은 것이 모두 대화로 나온다
  $("askp-chats").click();
  check("conversations: everything asked before is there, newest first", vis("askp-list") && $("askp-chats").getAttribute("aria-expanded") === "true" && await until(() => rows().length === 2, 3000) &&
    rows().map(r => r.querySelector(".nm").textContent).join("|") === "예전에 이 기록에 물은 것|예전에 모두에게 물은 것", rows().map(r => r.textContent));
  check("each one says where it was asked", /이 기록 · 주간 회의/.test(rows()[0].textContent) && /모든 기록/.test(rows()[1].textContent) && rows()[0].querySelector(".pick").getAttribute("aria-current") === "true");
  key("Escape", rows()[0].querySelector(".pick"));
  check("Escape folds the list first", !vis("askp-list") && vis("ask-panel") && d.activeElement === $("askp-chats"));

  // ================================================================ 이 기록에 묻고 이어서 묻기
  await until(() => !$("btn-askp").disabled, 8000);
  ask(" 견적서는  언제 보내나요? ");
  check("one record: the same request as the ask tab, plus the conversation", await until(() => asked.length === 1, 2000) && asked[0][0] === "/api/ask" && asked[0][1].id === R1 && asked[0][1].q === "견적서는 언제 보내나요?" && asked[0][1].model === "gemma3:4b" &&
    asked[0][1].chat === "one1" && asked[0][1].after === "one1" && asked[0][1].pin === false, asked);
  check("progress with a stop button", await until(() => vis("askp-run") && vis("btn-askp-cancel") && $("askp-q").value === "", 5000));
  check("answered below the earlier one", await until(() => items().length === 2 && !d.querySelector("#askp-items .live"), 40000) && await idle() && /견적서는 금요일까지/.test(items()[1].textContent), items().map(x => x.textContent));
  check("the ask tab of the record has it too", (await server("/api/record?id=" + R1)).asks.length === 2 && ($("tab-ask").click(), await until(() => all("#ask-list .askitem, #ask-list .askq").length > 0 && /견적서는 언제 보내나요/.test($("ask-list").textContent), 4000)));
  $("audio").currentTime = 0;
  const cite = items()[0].querySelector(".js-askall-cite");
  check("times in the answers are buttons", !!cite && cite.textContent === "02:30" && !!items()[1].querySelector(".js-askall-cite") && items().every(x => !/\[/.test(x.querySelector(".docview").textContent)), items().map(x => x.innerHTML).join().slice(0, 300));
  cite.click();
  check("pressing it moves the recording, the panel stays", await until(() => $("audio").currentTime === 150, 3000) && vis("ask-panel"));

  // ================================================================ 범위를 직접 고르면 따라가지 않는다
  menu("scope-all");
  check("chosen: all records, remembered with the conversation", chip() === "모든 기록" && await until(() => saved.length === 1 && saved[0][0] === "/api/ask/chats/save" && saved[0][1].pin === true && saved[0][1].scope.kind === "all", 3000), saved);
  await w.sorigul.openRecord(R2);
  check("another record opens: the chosen scope stays, and so does the conversation", chip() === "모든 기록" && items().length === 2 && /바깥 회의/.test($("rec-title").value), chip());
  menu("scope-record");
  check("이 기록: follows again", chip() === "이 기록 · 바깥 회의");
  await w.sorigul.openRecord(R4);
  check("and moves with the next record", chip() === "이 기록 · 산책 이야기" && items().length === 0, chip());

  // ================================================================ 고른 기록들
  $("askp-new").click();
  menu("scope-ids");
  check("chosen records: a list to tick, the open record ticked already", vis("dlg-pick") && all("#pick-rows li").length === 4 && all("#pick-rows input:checked").length === 1 && all("#pick-rows input").every(x => x.type === "checkbox") && $("pick-ok").textContent === "이 기록들에 묻기");
  all("#pick-rows input:checked")[0].click();
  check("nothing chosen: cannot go on", $("pick-ok").disabled);
  const find = v => { $("pick-q").value = v; $("pick-q").dispatchEvent(new w.Event("input", { bubbles: true })); };
  find("회의");
  check("it can be searched by name", all("#pick-rows li").map(li => li.querySelector(".nm").textContent).join("|") === "주간 회의|바깥 회의", all("#pick-rows li").map(li => li.textContent));
  find("바깥일"); check("and by folder", all("#pick-rows li").length === 1 && all("#pick-rows li")[0].getAttribute("data-id") === R2);
  all("#pick-rows input")[0].click();
  find("없는 이름"); check("nothing found: says so, what was ticked stays", vis("pick-none") && $("pick-count").textContent === "1개를 골랐어요");
  find("안내문"); all("#pick-rows input")[0].click(); find("");
  check("both are ticked in the full list", all("#pick-rows input:checked").length === 2 && $("pick-count").textContent === "2개를 골랐어요");
  $("pick-ok").click();
  check("the chip says how many", !vis("dlg-pick") && chip() === "고른 기록 2개" && d.activeElement === $("askp-q"), chip());
  await idle(); ask("견적서");
  check("request: those records, a new conversation", await until(() => asked.length === 2, 2000) && asked[1][0] === "/api/ask/all" && JSON.stringify(asked[1][1].ids.slice().sort()) === JSON.stringify([R3, R2].sort()) && asked[1][1].chat === "new" && !("after" in asked[1][1]) && asked[1][1].pin === true, asked[1]);
  check("the answer comes in as plain text first", await until(() => { const l = d.querySelector("#askp-items .aska.live"); return l && /견적서/.test(l.textContent) && !l.querySelector("button"); }, 20000));
  check("answered from those two only", await until(() => items().length === 1 && !d.querySelector("#askp-items .live") && all(".js-askall-src", items()[0]).length > 0, 40000) && await idle() && all(".js-askall-src", items()[0]).map(b => b.textContent.split(" · ")[1]).sort().join("|") === "견적 안내문|바깥 회의", items()[0].textContent);
  const stored = (await server("/api/ask/all")).items[0], nOf = id => stored.sources.filter(s => s.rid === id)[0].n;
  const citeOf = id => all(".js-askall-cite", items()[0]).filter(b => b.textContent.indexOf("기록 " + nOf(id) + " ·") === 0)[0];
  w.sorigul.home();
  citeOf(R2).click();
  check("a cite opens that record at that time, the panel and its scope stay", await until(() => vis("view-rec") && $("rec-title").value === "바깥 회의" && $("audio").currentTime === 20, 5000) && vis("ask-panel") && chip() === "고른 기록 2개" && items().length === 1, [$("rec-title").value, $("audio").currentTime, chip()]);
  citeOf(R3).click();
  check("a page cite opens the document at that page", await until(() => vis("view-rec") && $("rec-title").value === "견적 안내문" && !!d.querySelector("#script-rows .flash"), 5000) && vis("ask-panel"));
  ask("그럼 그건 누가 하기로 했어?");
  check("the next question goes on from the last answer", await until(() => asked.length === 3, 2000) && asked[2][1].after === stored.id && asked[2][1].chat === stored.chat, [asked[2], stored.chat]);
  check("the earlier turn reached the model", await until(() => items().length === 2 && !d.querySelector("#askp-items .live"), 40000) && await idle() &&
    (await (await fetch("http://127.0.0.1:" + OPORT + "/__log")).json()).some(x => x.follow && x.turns && x.turns[0] === "견적서"));

  // ================================================================ 폴더, 사람, 기록 없이
  $("askp-new").click();
  check("새 대화: empty, in the same place", items().length === 0 && $("askp-title").textContent === "새 대화" && chip() === "고른 기록 2개" && $("askp-new").disabled);
  $("askp-scope").click(); $("scope-folder").click();
  const back = d.querySelector("#menu .mitem.up"), folder = all("#menu .mitem").filter(b => b.textContent === "바깥일")[0];
  check("folders are one step down, with a way back", !!back && !!folder && vis("menu") && d.activeElement === folder);
  key("ArrowLeft"); check("← goes back up", !!$("scope-all") && d.activeElement === $("scope-folder"));
  key("ArrowRight"); all("#menu .mitem").filter(b => b.textContent === "바깥일")[0].click();
  check("folder scope", chip() === "‘바깥일’ 폴더", chip());
  menu("scope-person");
  check("people: one of the people list", vis("dlg-pick") && all("#pick-rows li").length === 2 && all("#pick-rows input").every(x => x.type === "radio") && /이하늘/.test($("pick-rows").textContent));
  all("#pick-rows li").filter(li => li.getAttribute("data-id") === "p-sky")[0].querySelector("input").click(); $("pick-ok").click();
  check("person scope", chip() === "‘이하늘’ 님이 나온 기록", chip());
  ask("견적서");
  check("request: that person", await until(() => asked.length === 4, 2000) && asked[3][1].person === "p-sky" && !asked[3][1].ids && !asked[3][1].folder, asked[3]);
  check("answered from the records with that person", await until(() => items().length === 1 && !d.querySelector("#askp-items .live") && all(".js-askall-src", items()[0]).length > 0, 40000) && await idle() && all(".js-askall-src", items()[0]).length === 1 && /바깥 회의/.test(items()[0].textContent));
  menu("scope-none");
  check("no record at all: says what it means", chip() === "기록 없이" && /기록을 읽지 않고/.test(tipText(d, "askp-tip")), $("askp-tip").textContent);

  // ================================================================ 여러 대화
  $("askp-chats").click(); await until(() => rows().length === 4, 3000);
  check("conversations so far", rows().length === 4 && rows()[0].classList.contains("on"), rows().map(r => r.textContent));
  const names = () => rows().map(r => r.querySelector(".nm").textContent);
  rows()[0].querySelector(".icon-btn").click();
  check("each has its own menu", vis("menu") && !!$("chat-rename") && !!$("chat-delete"));
  $("chat-rename").click();
  check("rename asks for the name", vis("dlg-name") && $("name-input").value === names()[0]);
  $("name-input").value = "하늘 님과의 일"; $("name-ok").click();
  check("renamed everywhere", await until(() => names()[0] === "하늘 님과의 일" && $("askp-title").textContent === "하늘 님과의 일", 3000) && (await server("/api/ask/chats")).chats[0].name === "하늘 님과의 일", names());
  rows().filter(r => /견적서/.test(r.textContent))[0].querySelector(".pick").click();
  check("another conversation: its turns and its scope come back", await until(() => items().length === 2 && chip() === "고른 기록 2개", 3000) && !vis("askp-list"), [items().length, chip()]);
  await w.sorigul.openRecord(R1);
  check("and it stays when a record opens (its scope was chosen)", chip() === "고른 기록 2개" && items().length === 2);
  const gone = (await server("/api/ask/chats")).chats.filter(c => c.count === 2 && c.scope.kind === "ids")[0].id;
  $("askp-more").click(); $("chat-delete").click();
  check("delete: at once, with a way back", await until(() => /대화를 지웠어요/.test($("toast-text").textContent) && vis("toast-btn"), 3000) && items().length === 0 && $("askp-title").textContent === "새 대화" && confirms.length === 0 && (await server("/api/ask/chats")).chats.length === 3);
  $("toast-btn").click();
  check("되돌리기 brings all of it back", await until(async () => (await server("/api/ask/chats")).chats.some(c => c.id === gone && c.count === 2), 3000) && await until(() => items().length === 2, 3000), items().length);

  // 멈추기, 다른 화면에 있는 동안 끝나기
  $("askp-new").click(); menu("scope-all"); await idle(); ask("견적서");
  await until(() => vis("askp-run") && $("askp-status").textContent.indexOf("답을 쓰는 중") === 0, 20000);
  $("btn-askp-cancel").click();
  check("그만하기: nothing is kept, the question can be asked again", await until(() => !vis("askp-run") && items().length === 0, 8000) && (await server("/api/ask/chats")).chats.length === 4);
  await idle(); ask("견적서"); await until(() => vis("askp-run"), 5000);
  $("askp-close").click();
  check("closed while it answers: a toast with a way back", await until(() => /질문에 답했어요/.test($("toast-text").textContent) && vis("toast-btn"), 40000));
  $("toast-btn").click();
  check("the way back opens that conversation", await until(() => vis("ask-panel") && items().length === 1 && !vis("askp-run"), 4000), items().length);
  check("no confirm() anywhere here", confirms.length === 0, confirms);
  const leftOpen = $("askp-title").textContent;
  w.close();

  // ================================================================ 휴대폰 너비: 위로 올라온 판, 옮겨 가면 이름 줄만
  P = await open(true); ({ w, d, $, vis, all, asked, saved, confirms, key, chip, items, rows, ask, idle, menu } = P);
  const main = d.querySelector(".main"), mini = () => $("ask-panel").classList.contains("mini");
  $("nav-ask").focus(); $("nav-ask").click();
  check("phone: opens over the screen, which cannot be pressed behind it; no keyboard pops up", vis("ask-panel") && !mini() && main.inert === true && d.activeElement === $("ask-panel"));
  $("askp-chats").click(); await until(() => rows().length === 5, 3000);
  check("phone: the same conversations after opening the app again", rows().some(r => r.querySelector(".nm").textContent === leftOpen), rows().map(r => r.textContent));
  rows().filter(r => /모두에게 물은/.test(r.textContent))[0].querySelector(".pick").click();
  await until(() => items().length === 1, 3000);
  items()[0].querySelector(".js-askall-cite").click();
  check("phone: a cite opens the record and the panel shrinks to its name bar", await until(() => vis("view-rec") && $("rec-title").value === "주간 회의" && $("audio").currentTime === 150, 5000) && vis("ask-panel") && mini() && main.inert === false && $("nav-ask").getAttribute("aria-expanded") === "false");
  $("askp-mini").click();
  check("phone: one press unfolds it again", !mini() && main.inert === true && items().length === 1 && $("askp-mini").getAttribute("aria-expanded") === "true");
  $("nav-records").click();
  check("phone: the bar below still works and shows its screen", vis("view-records") && mini() && vis("ask-panel"));
  $("nav-ask").click(); check("phone: the button in the bar unfolds it", !mini()); $("nav-ask").click(); check("phone: and closes it", !vis("ask-panel") && main.inert === false);

  // 안드로이드의 뒤로 단추 (진짜 앱 틀 대신 부른 것만 적는 흉내)
  const sent = [];
  w.Capacitor = { isNativePlatform: () => true, nativePromise: (a, b) => { sent.push(a + "." + b); return Promise.resolve({}); }, nativeCallback: () => {} };
  w.eval(fs.readFileSync(ROOT + "/mobile/native.js", "utf-8"));
  const backKey = () => w.sorigulNative.back();
  await w.sorigul.openRecord(R1);
  $("nav-ask").click(); $("askp-scope").click();
  backKey(); check("back: the menu first", !vis("menu") && vis("ask-panel"));
  $("askp-scope").click(); $("scope-ids").click(); await sleep(30);
  backKey(); check("back: then the dialog", !vis("dlg-pick") && vis("ask-panel"));
  backKey(); check("back: then the panel, the record stays", !vis("ask-panel") && vis("view-rec"));
  backKey(); check("back: then the list", vis("view-records"));
  backKey(); check("back: then home", vis("view-home"));
  $("nav-make").click(); backKey(); check("back: closes the make menu", !vis("menu") && vis("view-home") && sent.length === 0, sent);
  backKey(); check("back on home: the app goes to the background", sent.join() === "App.minimizeApp", sent);

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
