// 여러 기록에 묻기의 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama). 내 기록의 표 위에 있던 칸이 하던 일을 이제 묻기 판이 한다:
// 내 기록에서 고른 폴더를 따라가고, 표시와 출처로 기록에 가고, 앞의 답에 이어 묻고, 답 하나나 전부를 지운다.
// 요청들의 답이 뒤바뀌어 오거나 오지 않아도, 다른 창이 끝난 것을 먼저 보고 치웠어도 답이 나오는지도 본다.
// 받아쓰기를 하지 않고 기록 파일을 직접 만들어서 연다. 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_askall.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-askall)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, tipText } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-askall";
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

const R1 = "20261219-120000-abcdef", R2 = "20261218-120000-abcdee", R3 = "20261217-120000-abcded", OLD = "20260101-120000-abcdec";
function makeRecord(rid, title, script, duration, extra) {
  return Object.assign({ id: rid, title: title, filename: "가.m4a", created: Date.now() / 1000, date: rid.slice(0, 4) + "-" + rid.slice(4, 6) + "-" + rid.slice(6, 8), people: "",
    duration: duration, script: script, segments: [{ start: 0, end: 1, text: "가" }], docs: {}, audio: rid + ".m4a" }, extra || {});
}

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  const REC = WORK + "/Sorigul/기록/";
  fs.mkdirSync(REC, { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  const put = (r) => { fs.writeFileSync(REC + r.id + ".json", JSON.stringify(r)); if (r.audio) fs.writeFileSync(REC + r.audio, "x"); };
  put(makeRecord(R1, "주간 회의", "[00:00] 인사를 나눴습니다. " + "날씨가 맑았습니다. ".repeat(40) + "\n\n[02:30] 견적서는 금요일까지 다시 보내기로 했습니다.", 300));
  put(makeRecord(R2, "바깥 회의", "[00:20] 견적서를 한빛물산에 보여 주기로 했습니다.", 60, { folder: "바깥일" }));
  put(makeRecord(R3, "견적 안내문", "[p.1] 달빛 문서입니다.\n\n[p.2] 견적서 쓰는 법을 적었습니다.", 0, { source: "doc", pages: 2, audio: "", segments: [{ page: 1, text: "달빛 문서입니다." }, { page: 2, text: "견적서 쓰는 법을 적었습니다." }] }));
  fs.writeFileSync(REC + "_folders.json", JSON.stringify({ folders: ["바깥일"] }));
  fs.writeFileSync(REC + "_askall.json", JSON.stringify({ items: [{ id: "old1", q: "예전 질문", a: "예전 답이에요. [기록 1 00:10]", made: 1, model: "m", scope: { kind: "all", count: 1 },
    sources: [{ n: 1, rid: OLD, title: "없어진 회의", date: "2026-01-01", spans: [[0, 20]] }] }] }));

  const PORT = await freePort(), OPORT = await freePort(), base = "http://127.0.0.1:" + PORT;
  const env = Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:" + OPORT });
  const srv = spawn(PY, [WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT)],
    { env, stdio: ["ignore", fs.openSync(WORK + "/server.out", "w"), fs.openSync(WORK + "/server.err", "w")] });
  procs.push(srv);
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { try { up = (await fetch(base + "/api/ping")).ok; } catch (e) {} if (!up) await sleep(250); }
  if (!up) { console.log("FAIL server did not start"); process.exit(1); }
  const server = async p => (await fetch(base + p)).json();

  const errors = [], asked = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e.stack || e)));
  vc.on("error", e => errors.push(String(e)));
  let confirmAnswer = true;
  const html = await (await fetch(base + "/")).text();
  const dom = new JSDOM(html, {
    url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.fetch = (u, o = {}) => {
        const opts = { method: o.method || "GET", headers: o.headers };
        if (typeof o.body === "string") opts.body = o.body;
        if (/^\/api\/ask(\/all)?$/.test(String(u)) && o.method === "POST") asked.push([String(u), JSON.parse(o.body)]);
        return fetch(new URL(u, base), opts);
      };
      answerSure(w, () => confirmAnswer);
      w.URL.createObjectURL = () => "blob:x"; w.URL.revokeObjectURL = () => {};
      w.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
      w.HTMLMediaElement.prototype.pause = function () {};
    }
  });
  const w = dom.window, d = w.document, $ = id => d.getElementById(id);
  const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(100); } return false; };

  await until(() => w.sorigul, 3000);
  const items = () => Array.from(d.querySelectorAll("#askp-items .askitem")), qOf = x => x.querySelector(".askq > span").textContent, asks = () => items().map(qOf);
  const chip = () => $("askp-scope-text").textContent, note = () => $("askp-note").textContent, running = () => vis("askp-run"), rows = () => Array.from(d.querySelectorAll("#askp-list .chatrow"));
  const submit = q => { if (q !== undefined) $("askp-q").value = q; $("askp-form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); }, last = () => asked[asked.length - 1];
  const idle = () => until(() => !running() && !$("btn-askp").disabled, 40000), done = n => until(() => items().length === n && !d.querySelector("#askp-items .live") && !running(), 40000);
  const pick = async q => { if (!vis("askp-list")) $("askp-chats").click(); await until(() => rows().some(r => r.querySelector(".nm").textContent === q), 3000); rows().filter(r => r.querySelector(".nm").textContent === q)[0].querySelector(".pick").click(); await until(() => items().length, 3000); };
  const folder = name => Array.from(d.querySelectorAll("#folder-list .pick")).filter(b => b.textContent.indexOf(name) >= 0)[0].click();
  w.sorigul.records();
  check("no bar above the list any more: the table, and 묻기 on the left", await until(() => vis("rec-table") && d.querySelectorAll("#rec-rows tr").length === 3, 4000) && !$("askall-box") && vis("nav-ask"));
  $("nav-ask").click();
  check("the panel beside the list asks all records", vis("ask-panel") && vis("rec-table") && chip() === "모든 기록", chip());
  $("askp-scope").click();
  check("scope: this record, chosen ones, a folder, all, then no record at all", ["scope-record", "scope-ids", "scope-folder", "scope-person", "scope-all", "scope-none"].map(id => $(id) ? $(id).textContent : "").join("|") === "이 기록|고른 기록들|폴더|사람|모든 기록|기록 없이 그냥 묻기" && $("scope-all").getAttribute("aria-current") === "true",
    Array.from(d.querySelectorAll("#menu .mitem")).map(b => b.outerHTML.slice(0, 120)));
  $("scope-all").click();
  check("nothing asked in this conversation yet, no older answer pushed in between", items().length === 0 && $("askp-title").textContent === "새 대화");
  $("askp-chats").click();
  check("earlier answers wait behind one button", await until(() => rows().length === 1, 3000) && rows()[0].querySelector(".nm").textContent === "예전 질문" && $("askp-chats").getAttribute("aria-expanded") === "true");
  await pick("예전 질문");
  check("a deleted record: greyed source and a dead cite", items().length === 1 && /없어진 회의 · 2026-01-01 · 지워진 기록/.test(items()[0].querySelector(".askall-src .gone").textContent) &&
    items()[0].querySelector(".js-askall-cite").disabled && !items()[0].querySelector(".js-askall-src"));
  $("askp-new").click();
  check("AI missing: the same setup guide as the document tabs", await until(() => vis("askp-ai-install"), 9000) && !vis("askp-ai-wait") && !vis("askp-ai-off") &&
    $("askp-ai-install").querySelector("h3").textContent === $("ai-install").querySelector("h3").textContent && !!$("askp-ai-install").querySelector(".js-ai-install"));
  check("no id appears twice", (() => { const ids = Array.from(d.querySelectorAll("[id]")).map(e => e.id); return new Set(ids).size === ids.length; })());
  submit("견적서는 언제 보내나요?"); await sleep(200);
  check("asking without AI sends nothing and keeps the question", asked.length === 0 && $("askp-q").value === "견적서는 언제 보내나요?");

  procs.push(spawn(PY, [ROOT + "/stub/fake_ollama.py", String(OPORT), "gemma3:4b", "--slow"], { stdio: "ignore" }));
  check("guide goes away once AI runs", await until(() => !vis("askp-ai-install") && !vis("askp-ai-off") && !vis("askp-ai-wait"), 20000) && await idle());
  submit("   "); await sleep(150);
  check("an empty question does nothing", asked.length === 0);

  // 모든 기록에 묻기
  submit(" 견적서는  언제 보내나요? ");
  check("request: question, model and a new conversation, no folder", await until(() => asked.length === 1, 3000) && asked[0][0] === "/api/ask/all" && JSON.stringify(asked[0][1]) === JSON.stringify({ q: "견적서는 언제 보내나요?", model: "gemma3:4b", chat: "new", pin: false }), asked);
  check("progress with a stop button", await until(() => running() && vis("btn-askp-cancel"), 5000) && $("askp-q").value === "" && $("btn-askp").disabled);
  let live = false, status = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 40000 && (items().length < 1 || running())) {
    const l = d.querySelector("#askp-items .aska.live");
    if (l && /견적서/.test(l.textContent) && !l.querySelector("button")) live = true;
    if ($("askp-status").textContent.indexOf("답을 쓰는 중…") === 0) status = true;
    await sleep(60);
  }
  check("the answer streams in as plain text", live && status);
  check("answered in this conversation, the older one stays apart", await done(1) && asks()[0] === "견적서는 언제 보내나요?" && (await server("/api/ask/chats")).chats.length === 2, asks());
  await until(() => items()[0].querySelectorAll(".js-askall-src").length > 0, 5000);
  const cites = () => Array.from(items()[0].querySelectorAll(".js-askall-cite"));
  const stored = (await server("/api/ask/all")).items[0], nOf = id => stored.sources.filter(s => s.rid === id)[0].n;
  const cite = id => cites().filter(b => b.textContent.indexOf("기록 " + nOf(id) + " ·") === 0)[0];
  check("one cite button for each record, bad ones gone", cites().length === 3 && cite(R3).textContent.endsWith("· 2쪽") && !/기록 9|9:59:59|\[/.test(items()[0].querySelector(".docview").textContent), items()[0].textContent);
  check("source line lists title and date", items()[0].querySelectorAll(".js-askall-src").length === 3 && /주간 회의 · 2026-12-19/.test(items()[0].querySelector(".askall-src").textContent));

  // 표시를 누르면 그 기록의 그 자리
  const c1 = stored.a.match(new RegExp("\\[기록 " + nOf(R2) + " ([0-9:]+)\\]"))[1];
  cite(R2).click();
  check("a time cite opens that record at that time", await until(() => vis("view-rec") && $("rec-title").value === "바깥 회의" && $("audio").currentTime === 20, 5000), [c1, $("rec-title").value, $("audio").currentTime]);
  w.sorigul.records(); await until(() => vis("view-records") && items().length === 1, 3000);
  cite(R3).click();
  check("a page cite opens the document at that page", await until(() => vis("view-rec") && $("rec-title").value === "견적 안내문" && !!d.querySelector('#script-rows .flash[data-page="2"], #script-rows .flash'), 5000));
  w.sorigul.records(); await until(() => vis("view-records") && items().length === 1, 3000);
  Array.from(items()[0].querySelectorAll(".js-askall-src")).filter(b => /주간 회의/.test(b.textContent))[0].click();
  check("a source opens its record", await until(() => vis("view-rec") && $("rec-title").value === "주간 회의", 5000) && chip() === "모든 기록");

  // 폴더: 범위를 직접 고르지 않은 새 대화는 목록에서 고른 폴더를 따라간다
  w.sorigul.records(); await until(() => vis("view-records"), 3000); await sleep(300);
  folder("바깥일"); check("a conversation that has begun does not follow the folder", chip() === "모든 기록" && items().length === 1);
  $("askp-new").click(); $("askp-scope").click(); $("scope-all").click(); Array.from(d.querySelectorAll("#fixed-filters .pick"))[0].click(); folder("바깥일");
  check("neither does a scope chosen by hand", chip() === "모든 기록" && items().length === 0, chip());
  w.sorigul.home(); $("askp-close").click(); await w.sorigul.openRecord(R1); $("ask-fab").click(); $("askp-close").click();      // 범위를 고르지 않은 상태로
  w.sorigul.records(); await until(() => vis("view-records"), 3000);
  Array.from(d.querySelectorAll("#fixed-filters .pick"))[0].click(); $("nav-ask").click();
  check("opened again on the list: all records, not the record seen before", chip() === "모든 기록" && items().length === 0, chip());
  folder("바깥일");
  check("scope follows the folder of the list", chip() === "‘바깥일’ 폴더", chip());
  await idle(); submit("견적서");
  check("request carries the folder", await until(() => asked.length === 2, 3000) && asked[1][1].folder === "바깥일" && asked[1][1].chat === "new" && asked[1][1].pin === false, asked[1]);
  check("folder answer cites only that folder", await done(1) && await until(() => items()[0].querySelectorAll(".js-askall-src").length === 1, 5000) && /바깥 회의/.test(items()[0].querySelector(".askall-src").textContent) && chip() === "‘바깥일’ 폴더", items()[0].textContent);
  const pid = items()[0].getAttribute("data-id");
  Array.from(d.querySelectorAll("#fixed-filters .pick"))[0].click();
  check("back to all records in the list: a conversation that has begun keeps its folder", chip() === "‘바깥일’ 폴더" && items().length === 1);
  $("askp-new").click(); folder("바깥일"); Array.from(d.querySelectorAll("#fixed-filters .pick"))[0].click();
  check("a new one follows again: all records", chip() === "모든 기록", chip());

  // 그만하기
  await idle(); submit("견적서");
  await until(() => running() && $("askp-status").textContent.indexOf("답을 쓰는 중…") === 0, 8000);
  $("btn-askp-cancel").click();
  check("stop keeps the answers as they were", await until(() => !running() && items().length === 0 && !$("btn-askp").disabled, 8000) && (await server("/api/ask/all")).items.length === 3, items().length);

  // 닫아 둔 동안 끝나면 알린다
  submit("견적서"); await sleep(300);
  $("askp-close").click(); w.sorigul.home();
  check("done while the panel is closed: a toast with a way back", await until(() => /질문에 답했어요/.test($("toast-text").textContent) && vis("toast-btn"), 40000));
  $("toast-btn").click();
  check("the way back shows the answer", await until(() => vis("ask-panel") && items().length === 1 && asks()[0] === "견적서" && chip() === "모든 기록", 4000), [asks(), chip()]);

  // 기록 없이 묻기
  $("askp-new").click(); $("askp-scope").click(); $("scope-none").click();
  check("no-record scope explains itself", /기록을 읽지 않고/.test(tipText(d, "askp-tip")) && chip() === "기록 없이" && $("askp-empty-note").textContent === "무엇이든 물어보세요." && !vis("askp-starts"), $("askp-tip").textContent);
  await idle(); submit("물은 몇 도에서 끓나요?");
  check("request carries the scope, no folder", await until(() => last()[1].q === "물은 몇 도에서 끓나요?", 3000) && JSON.stringify(last()[1]) === JSON.stringify({ q: "물은 몇 도에서 끓나요?", model: "gemma3:4b", chat: "new", pin: true, scope: "none" }), last());
  check("while answering: no talk of searching records", await until(() => running() && d.querySelector("#askp-items .aska.live"), 8000) && !/기록에서|관련된 곳/.test($("askp-status").textContent + items()[0].querySelector(".aska").textContent) && chip() === "기록 없이");
  check("answered with a caution, no cites or sources", await done(1) && await idle() && /틀릴 수 있어요/.test(tipText(d, "askp-tip")) && !items()[0].querySelector(".js-askall-cite, .js-askall-src, .stamp") && !/\[|기록 \d/.test(items()[0].textContent), items()[0].textContent);
  check("the scope stays for the next question", chip() === "기록 없이");
  $("askp-scope").click(); $("scope-all").click(); await idle(); submit("견적서는요?");
  check("where the scope changes inside a conversation, it says so", await done(2) && await idle() && !!items()[1].querySelector(".askp-where") && items()[1].querySelector(".askp-where").textContent === "모든 기록에서", items().map(x => x.textContent));
  $("askp-more").click(); $("chat-delete").click(); await until(() => items().length === 0, 3000);

  // 이어서 묻기
  const chats = (await server("/api/ask/chats")).chats, fchat = chats.filter(c => c.scope.kind === "folder")[0];
  check("answers asked apart stand apart", chats.length === 4 && chats.every(c => c.count === 1), chats);
  $("askp-chats").click(); await until(() => rows().length === 4, 3000);
  rows().filter(r => r.getAttribute("data-id") === fchat.id)[0].querySelector(".pick").click(); await until(() => items().length === 1, 3000);
  check("an earlier conversation comes back with its scope", chip() === "‘바깥일’ 폴더" && items()[0].getAttribute("data-id") === pid, chip());
  await idle(); submit("그럼 그건 누가 하기로 했어?");
  check("follow-up request carries after", await until(() => last()[1].after, 3000) && JSON.stringify(last()[1]) === JSON.stringify({ q: "그럼 그건 누가 하기로 했어?", model: "gemma3:4b", chat: fchat.id, pin: false, after: pid, folder: "바깥일" }), last()[1]);
  check("it is answered below the first question", await until(() => items().length === 2 && items()[0].getAttribute("data-id") === pid && !!items()[1].querySelector(".aska.live"), 8000));
  check("done: first question first", await done(2) && await idle() && asks().join("|") === "견적서|그럼 그건 누가 하기로 했어?", asks());
  const fid = items()[1].getAttribute("data-id"), fsaved = (await server("/api/ask/all")).items.filter(x => x.id === fid)[0];
  check("the source of the earlier answer was read again", fsaved.after === pid && fsaved.thread === pid && fsaved.sources.length === 1 && fsaved.sources[0].rid === R2, fsaved);
  const log = (await (await fetch("http://127.0.0.1:" + OPORT + "/__log")).json()).filter(x => x.follow).pop();
  check("the earlier turn reached the model without its cites", !!log && log.turns.length === 2 && log.turns[0] === "견적서" && !/\[기록/.test(log.turns[1]), log);
  items()[0].querySelector(".js-ask-more").click();
  check("이어서 묻기 on the first answer: says so", vis("askp-after") && $("askp-after").firstChild.textContent === "앞의 답에 이어서 묻는 중 · “견적서”" && d.activeElement === $("askp-q"));
  items()[0].querySelector(".js-askp-del").click();
  check("deleting the first question leaves the follow-up standing, and ends that state", await until(() => items().length === 1 && items()[0].getAttribute("data-id") === fid && !vis("askp-after"), 3000) && !items()[0].querySelector(".askp-from"), asks());

  // 지우기
  const before = (await server("/api/ask/all")).items.length;
  items()[0].querySelector(".js-askp-del").click();
  check("× removes one answer", await until(() => items().length === 0, 3000) && (await server("/api/ask/all")).items.length === before - 1);
  confirmAnswer = false; $("askp-more").click(); $("ask-clear-all").click(); await sleep(250);
  check("clear asks first", (await server("/api/ask/all")).items.length === before - 1);
  confirmAnswer = true; $("askp-more").click(); $("ask-clear-all").click();
  check("clear empties it all", await until(async () => (await server("/api/ask/all")).items.length === 0, 3000) && await until(() => $("askp-more").disabled, 3000) && items().length === 0);
  $("askp-chats").click();
  check("and says that there is no conversation", await until(() => /아직 나눈 대화가 없어요/.test($("askp-list").textContent), 3000));

  // ================================================================ 답들이 뒤바뀌어 온다
  // hold: 주소 → 그 답을 언제 보일지(Promise). codes: /api/ask/chat 이 돌려준 것들
  const net_ = w.fetch, hold = {}, codes = [], gate = p => { let open; hold[p] = new Promise(r => { open = r; }); return () => { delete hold[p]; open(); }; }, post = p => fetch(base + p, { method: "POST", body: "" });
  const jobOver = () => until(async () => { const j = (await server("/api/state?ai=1")).ai_job; return !j || ["done", "error", "cancelled"].includes(j.status); }, 40000), took = q => until(() => last()[1].q === q && $("askp-q").value === "", 5000);
  w.fetch = async (u, o) => { const p = String(u).split("?")[0], r = await net_(u, o); if (hold[p]) await hold[p]; if (p === "/api/ask/chat") codes.push(r.status); return p === "/api/ask/chat" && w.broken ? new Response("{}", { status: 500 }) : r; };
  $("askp-close").click(); w.sorigul.records(); await until(() => vis("view-records"), 3000); await idle(); await sleep(300);
  // 판을 열자마자 묻는다: 열 때 물은 대화 목록이 묻고 난 뒤에 오고, 상태 확인은 그보다도 늦다
  let list = gate("/api/ask/chats"), state = gate("/api/state"); $("nav-ask").click(); submit("견적서는 어디로 가나요?"); await took("견적서는 어디로 가나요?"); codes.length = 0; list();
  await until(() => codes.length > 0, 3000); await sleep(100); check("(the new conversation is looked up before there is an answer in it)", codes.join() === "404", codes); state();
  check("a conversation that waits for its first answer is not taken for a deleted one", await until(running, 8000) && await done(1) && asks()[0] === "견적서는 어디로 가나요?" && await until(() => $("askp-title").textContent === "견적서는 어디로 가나요?", 3000), [asks(), $("askp-title").textContent]);
  // 대화를 읽지 못했다고 지워진 것으로 치지 않는다
  await idle(); w.broken = true; codes.length = 0; submit("견적서는 누가 쓰나요?"); check("the conversation cannot be read right after: the answers stay", await done(2) && await until(() => codes.length > 0, 3000) && await sleep(200) === undefined && asks().join("|") === "견적서는 어디로 가나요?|견적서는 누가 쓰나요?", [asks(), codes]); w.broken = false;
  // 답이 적히기 전에 읽은 대화가 답이 나온 뒤에 온다
  await idle(); submit("견적서는 몇 쪽인가요?"); await until(running, 8000); const chat = gate("/api/ask/chat"); $("askp-chats").click(); await sleep(400); $("askp-chats").click(); const older = hold["/api/ask/chat"]; delete hold["/api/ask/chat"];
  check("(answered)", await done(3) && !!older, asks()); await sleep(300); chat(); await sleep(200); check("an older look at the conversation that comes late does not take the answer away", asks().length === 3, asks());
  // 다른 창이 끝난 것을 먼저 보고 치웠다: 이 창의 상태 확인에는 그 일이 나오지 않는다
  await idle(); await sleep(300); state = gate("/api/state"); submit("견적서는 언제 쓰나요?"); await took("견적서는 언제 쓰나요?"); await jobOver(); await post("/api/ai/reset"); state();
  check("finished and cleared away by another window: the answer is shown all the same", await done(4) && asks()[3] === "견적서는 언제 쓰나요?" && !vis("askp-error"), [asks(), $("askp-error").textContent]);
  await idle(); await sleep(300); state = gate("/api/state"); submit("견적서는 왜 쓰나요?"); await took("견적서는 왜 쓰나요?"); await post("/api/ai/cancel"); await jobOver(); await post("/api/ai/reset"); state();
  check("stopped there: said, and one can ask again", await until(() => vis("askp-error") && $("askp-error").textContent === "답을 받지 못했어요. 다시 물어봐 주세요.", 5000) && asks().length === 4 && !running() && await idle(), $("askp-error").textContent);
  w.fetch = net_;

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
