// 기록 하나에 물어보기의 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama). 예전의 질문 탭이 하던 일을 이제 묻기 판이 한다:
// 기록 화면 오른쪽 아래의 둥근 단추로 이 기록이 골라진 채 열리고, 이어서 묻기, 추천 질문, 그만두기, 답 지우기가 모두 거기서 된다.
// 받아쓰기를 하지 않고 기록 파일을 직접 만들어서 연다. 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_ask.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-ask)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, openPart, tipText } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-ask";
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

const RID = "20261219-120000-abcdef", RID2 = "20261219-120001-abcdee";
function makeRecord(rid, title, script, duration, extra) {
  return Object.assign({ id: rid, title: title, filename: "회의.m4a", created: Date.now() / 1000, date: "2026-12-19", people: "",
    duration: duration, script: script, segments: [{ start: 0, end: 1, text: "가", spk: 1 }], docs: {} }, extra || {});
}

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  fs.mkdirSync(WORK + "/Sorigul/기록", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  const paras = [];
  for (let i = 0; i < 40; i++) {
    const body = i === 12 ? "견적서는 금요일까지 다시 보내기로 결정했습니다." : i === 25 ? "회의실 예약은 제가 맡아서 하겠습니다." :
      "오늘은 날씨 이야기와 지난 주말 이야기를 잠깐 나눴습니다. 커피를 새로 내려 왔습니다. " + i + "번째 이야기였습니다.";
    const t = i * 30;
    paras.push("[" + String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0") + "] 참석자 " + (i % 2 + 1) + ": " + body);
  }
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID + ".json", JSON.stringify(makeRecord(RID, "주간 회의", paras.join("\n\n"), 1200)));
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID2 + ".json", JSON.stringify(makeRecord(RID2, "다른 회의", "[00:00] 참석자 1: 다른 회의의 짧은 이야기입니다.", 30,
    { asks: [{ q: "예전 질문", a: "예전 답 [00:00]", at: 1 }],
      docs: { summary: { text: "## 한눈에 보기\n- 짧은 이야기 [00:00]" }, tasks: { text: "김민지 | 견적서 보내기 | 금요일 | [00:00]" } } })));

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
        if (String(u) === "/api/ask" && o.method === "POST") asked.push([String(u), o.body]);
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
  await w.sorigul.openRecord(RID);
  await until(() => vis("view-rec"), 4000);
  const items = () => Array.from(d.querySelectorAll("#askp-items .askitem")), qOf = x => x.querySelector(".askq > span").textContent, asks = () => items().map(qOf), nexts = () => Array.from(d.querySelectorAll("#askp-items .js-askp-next"));
  const status = () => $("askp-status").textContent, running = () => vis("askp-run"), bar = () => vis("askp-after") ? $("askp-after").firstChild.textContent : "", chip = () => $("askp-scope-text").textContent;
  const typed = q => { $("askp-q").value = q; $("askp-form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); }, lastBody = () => JSON.parse(asked[asked.length - 1][1]);
  const idle = ms => until(() => !running() && !$("btn-askp").disabled, ms || 40000), CHOOSING = "이어서 물어볼 만한 질문을 고르는 중…", starters = () => Array.from(d.querySelectorAll("#askp-starts button"));
  const stopPicking = async () => { await until(() => status().indexOf(CHOOSING) === 0, 30000); $("btn-askp-cancel").click(); return idle(10000); };
  check("no question tab any more; a round button at the bottom right of the record instead", Array.from(d.querySelectorAll("#tabs .tab")).filter(vis).map(b => b.textContent.trim()).join(",") === "요약,회의록,할 일,메모,책갈피" && !$("tab-ask") && !$("ask-box") && vis("ask-fab") && $("ask-fab").getAttribute("aria-label") === "이 기록에 묻기" && !!$("ask-fab").querySelector("svg"));
  $("ask-fab").focus(); $("ask-fab").click();
  check("it opens the ask panel with this record chosen, and steps aside", vis("ask-panel") && chip() === "이 기록 · 주간 회의" && !vis("ask-fab") && d.activeElement === $("askp-q"), chip());
  check("the documents beside it stay as they are", vis("doc-panel") && vis("doc-acts") && $("tab-summary").getAttribute("aria-selected") === "true");
  check("same setup prompt as the document tabs when AI is missing", await until(() => vis("askp-ai-install") && vis("ai-install"), 9000) && !vis("ai-ready"));
  typed("무엇이 결정됐나요?"); await sleep(200);
  check("asking without AI sends nothing and keeps the question", asked.length === 0 && $("askp-q").value === "무엇이 결정됐나요?"); $("askp-q").value = "";
  check("nothing asked yet: nothing to clear", $("askp-more").disabled);

  const stub = spawn(PY, [ROOT + "/stub/fake_ollama.py", String(OPORT), "gemma3:4b", "--slow"], { stdio: "ignore" });
  procs.push(stub);
  check("ready once AI runs: the documents get their buttons back", await until(() => vis("ai-ready"), 15000) && vis("btn-make") && vis("btn-make-all") && !vis("ai-model") && openPart(d, "btn-doc-opts").contains($("ai-model")) && vis("ai-model"));
  check("three starter questions while the list is empty", await until(() => vis("askp-empty"), 5000) && starters().map(b => b.textContent).join("|") === "무엇이 결정됐나요?|누가 무엇을 맡았나요?|다음 일정은 언제인가요?" && /이 녹음에 궁금한 것을/.test($("askp-empty-note").textContent) && /견적서/.test($("askp-q").placeholder), starters().map(b => b.textContent));
  check("send and starters on once AI is ready", await until(() => !$("btn-askp").disabled, 3000) && starters().every(b => !b.disabled));

  // 시작 질문을 누르면 바로 묻는다
  starters()[0].click();
  check("asking shows what it does, with a stop button", await until(() => running() && vis("btn-askp-cancel") && status().indexOf("답을 쓰는 중…") === 0, 8000), status());
  check("request carries the question, the record and the model", asked.length === 1 && lastBody().q === "무엇이 결정됐나요?" && lastBody().model === "gemma3:4b" && lastBody().id === RID && lastBody().chat === "new" && lastBody().pin === false, asked);
  let sawLive = false, sawEmptyHidden = false, sawChoosing = false, sawNextOnServer = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 40000 && running()) {
    const live = d.querySelector("#askp-items .aska.live");
    if (live && /견적서/.test(live.textContent)) sawLive = true;
    if (!vis("askp-empty") && d.querySelector("#askp-items .askq")) sawEmptyHidden = true;
    const it = items();
    if (!sawChoosing && status().indexOf(CHOOSING) === 0 && it.length === 1 && !it[0].querySelector(".aska.live") && /견적서는 금요일까지/.test(it[0].querySelector(".aska").textContent)) {
      sawChoosing = true;
      sawNextOnServer = (await server("/api/record?id=" + RID)).asks;
    }
    await sleep(80);
  }
  check("the question shows at once and the answer streams in", sawLive && sawEmptyHidden);
  check("the finished answer shows (not dashed) while the next questions are picked", sawChoosing);
  check("the answer is already stored while the next questions are picked", !!sawNextOnServer && sawNextOnServer.length === 1 && sawNextOnServer[0].next.length === 0, sawNextOnServer);
  check("answer in the list when done", await until(() => items().length === 1 && !d.querySelector("#askp-items .aska.live"), 5000) && await until(() => nexts().length === 3, 5000));
  const ans = d.querySelector("#askp-items .aska");
  check("answer text kept, late time mark dropped", /견적서는 금요일까지/.test(ans.textContent) && !/9:59:59/.test(ans.textContent), ans.textContent);
  const st = ans.querySelector(".stamp");
  check("time marks in the answer are buttons", !!st);
  if (st) {
    const t = st.textContent.split(":").reduce((a, x) => a * 60 + Number(x), 0);
    st.click();
    check("clicking a time mark jumps to it", await until(() => $("audio").currentTime === t || !!d.querySelector("#script-rows .srow.flash"), 3000) && vis("ask-panel"), [t, $("audio").currentTime]);
  }
  check("starters hide once there is a list", !vis("askp-empty"));
  const stored1 = (await server("/api/record?id=" + RID)).asks;
  check("stored on the server", stored1.length === 1);
  const NEXT1 = ["회의실 예약은 누가 하나요?", "다음 회의는 언제인가요?", "견적서는 누구에게 보내나요?"];
  check("three next questions as buttons under the answer (cleaned, no repeat of the question)", nexts().map(b => b.textContent).join("|") === NEXT1.join("|"), nexts().map(b => b.textContent));
  check("next buttons sit under the answer and are on while nothing runs", await idle(5000) && nexts().length === 3 && nexts().every(b => b.closest(".askitem") === items()[0] && !b.disabled && b.type === "button"));
  check("next questions are stored with the entry", JSON.stringify(stored1[0].next) === JSON.stringify(NEXT1), stored1[0]);

  // 입력해서 묻고, 도중에 그만두기
  typed("회의실 예약은 누가 하나요?");
  check("typed question starts, going on from the last answer", await until(() => running() && $("askp-q").value === "", 5000) && lastBody().after === stored1[0].id && lastBody().chat === (stored1[0].chat || stored1[0].id), lastBody());
  check("send off while answering", $("btn-askp").disabled);
  check("document tabs see the same busy box", await until(() => vis("ai-run"), 3000) && ["답을 쓰는 중…", "AI를 준비하는 중…"].indexOf($("ai-status").textContent) >= 0, $("ai-status").textContent);
  await sleep(300);
  $("btn-askp-cancel").click();
  check("stop returns to ready and keeps the old list", await until(() => vis("ai-ready") && !vis("ai-run") && !running(), 8000) && await until(() => items().length === 1, 3000), items().length);
  check("next buttons come back on after the stop", await until(() => nexts().length === 3 && !nexts()[0].disabled, 3000));

  // 이어서 물어보기 단추를 누르면 바로 묻는다. 질문을 고르는 동안 그만두면 답은 남고 질문은 보이지 않는다
  const nAsked = asked.length;
  nexts()[1].click();
  check("pressing a next question asks it at once", await until(() => asked.length === nAsked + 1, 3000) && JSON.parse(asked[nAsked][1]).q === "다음 회의는 언제인가요?" && JSON.parse(asked[nAsked][1]).id === RID, asked.slice(nAsked));
  check("all question buttons are off while it answers", await until(running, 5000) && nexts().every(b => b.disabled) && $("btn-askp").disabled);
  check("it reaches the picking step", await until(() => status().indexOf(CHOOSING) === 0, 30000), status());
  $("btn-askp-cancel").click();
  check("stopping while picking keeps the answer", await until(() => vis("ai-ready") && !running() && items().length === 2, 10000), asks());
  const it2 = items()[1];
  check("the kept answer has no next questions and is not dashed", qOf(it2) === "다음 회의는 언제인가요?" && !!it2.querySelector(".aska").textContent.trim() && !it2.querySelector(".aska.live") && !it2.querySelector(".asknext"), it2.textContent);
  const stored2 = (await server("/api/record?id=" + RID)).asks;
  check("the stopped one is stored with no next questions", stored2.length === 2 && stored2[1].q === "다음 회의는 언제인가요?" && stored2[1].next.length === 0 && stored2[0].next.length === 3, stored2);

  // 이어서 묻기
  const Q1 = "무엇이 결정됐나요?", Q2 = "다음 회의는 언제인가요?", Q3 = "커피는 어땠나요?", Q4 = "그럼 그건 누가 하기로 했어?";
  check("the first question carries no after", !("after" in JSON.parse(asked[0][1])), asked[0]);
  check("a suggested question continues its conversation", JSON.parse(asked[nAsked][1]).after === stored2[0].id && stored2[1].after === stored2[0].id && stored2[1].thread === stored2[0].id, stored2);
  check("the follow-up is below its first question", JSON.stringify(asks()) === JSON.stringify([Q1, Q2]) && !d.querySelector("#askp-items .askp-from"), asks());
  check("earlier answers have a continue button; the last one goes on by itself", d.querySelectorAll("#askp-items .js-ask-more").length === 1 && !!items()[0].querySelector(".js-ask-more") && !bar());
  $("askp-new").click();
  check("새 대화 leaves it", items().length === 0 && d.activeElement === $("askp-q") && chip() === "이 기록 · 주간 회의");
  typed(Q3);
  check("a question typed afterwards starts anew", await until(() => lastBody().q === Q3, 3000) && !("after" in lastBody()) && lastBody().chat === "new", lastBody());
  await stopPicking();
  $("askp-chats").click(); await until(() => d.querySelectorAll("#askp-list .chatrow").length === 3, 3000);
  check("two conversations about this record, the newer one first (the other record's below)", Array.from(d.querySelectorAll("#askp-list .nm")).map(x => x.textContent).join("|") === [Q3, Q1, "예전 질문"].join("|"), Array.from(d.querySelectorAll("#askp-list .nm")).map(x => x.textContent));
  d.querySelectorAll("#askp-list .pick")[1].click(); await until(() => items().length === 2, 3000);
  items()[0].querySelector(".js-ask-more").click();
  check("이어서 묻기 picks that answer and moves to the box", bar() === "앞의 답에 이어서 묻는 중 · “" + Q1 + "”" && d.activeElement === $("askp-q"), bar());
  $("btn-askp-fresh").click(); check("취소: back to going on from the last answer", !bar() && d.activeElement === $("askp-q"));
  items()[0].querySelector(".js-ask-more").click(); typed(Q4);
  check("the typed follow-up carries after", await until(() => lastBody().q === Q4, 3000) && lastBody().after === stored2[0].id, lastBody());
  check("while it is answered it shows at the bottom and says what it goes on from", await until(() => JSON.stringify(asks()) === JSON.stringify([Q1, Q2, Q4]) && !!items()[2].querySelector(".aska.live"), 8000) && items()[2].querySelector(".askp-from").textContent === "“" + Q1 + "”에 이어서" && !bar(), asks());
  await until(() => status().indexOf(CHOOSING) === 0, 30000);
  const chatLog = (await (await fetch("http://127.0.0.1:" + OPORT + "/__log")).json()).filter(x => x.chat);
  const last = chatLog.filter(x => x.follow).pop();
  check("the earlier turn reached the model", !!last && last.turns.length === 2 && last.turns[0] === Q1 && /견적서는 금요일까지/.test(last.turns[1]) && !/\[\d/.test(last.turns[1]), last);
  $("btn-askp-cancel").click(); await idle(10000);
  check("done: it stays there, still saying where it goes on from", await until(() => items().length === 3 && !!items()[2].querySelector(".askp-from"), 4000) && qOf(items()[2]) === Q4);
  check("the long bar and questions stay inside a phone-width box", /\.askafter > span \{[^}]*max-width: 100%;[^}]*text-overflow: ellipsis;/.test(html) && /\.askitem \{[^}]*min-width: 0;/.test(html));

  // 답 하나 지우기: 그 뒤에 이어 물은 것은 남는다
  items()[1].querySelector(".js-askp-del").click();
  check("× removes one answer from the record", await until(() => JSON.stringify(asks()) === JSON.stringify([Q1, Q4]), 4000) && (await server("/api/record?id=" + RID)).asks.map(a => a.q).sort().join("|") === [Q1, Q3, Q4].sort().join("|"), asks());
  const nBefore = asked.length;
  await fetch(base + "/api/ask/clear", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: RID }) });      // 다른 창에서 지운 것처럼
  typed("이것도요?");
  check("an answer deleted elsewhere: told so, back to a fresh question", await until(() => vis("askp-error") && /새로 물어봐 주세요/.test($("askp-error").textContent) && items().length === 0, 5000) && asked.length === nBefore + 1, $("askp-error").textContent);

  // 다른 기록에는 그 기록의 질문만
  await w.sorigul.openRecord(RID2);
  await until(() => $("rec-title") && vis("view-rec"), 3000);
  check("another record shows its own list", await until(() => items().length === 1 && /예전 답/.test($("askp-items").textContent), 4000) && chip() === "이 기록 · 다른 회의", $("askp-items").textContent);
  check("an old entry without next questions shows no next buttons", !d.querySelector("#askp-items .asknext"));
  await idle(8000); const oldId = (await server("/api/record?id=" + RID2)).asks[0].id;
  typed("커피는요?");
  check("an old entry can be continued too", await until(() => lastBody().q === "커피는요?", 3000) && lastBody().after === oldId, lastBody());
  $("btn-askp-cancel").click(); await idle(10000);

  // 문서 탭은 그대로: 글과 그 위의 단추, ⋯ 메뉴 안의 만들기
  $("tab-summary").click();
  check("summary tab: doc view, its buttons and the menu with make", vis("doc-view") && vis("doc-acts") && vis("btn-doc-copy") && openPart(d, "btn-doc-more").contains($("btn-make")) && vis("btn-make") && $("doc-view").querySelector("h4").textContent === "한눈에 보기");
  check("make label still names the document", $("btn-make-label").textContent === "요약 다시 만들기");
  $("tab-tasks").click();
  check("tasks tab still shows cards", vis("people") && d.querySelectorAll("#people .person").length === 1 && vis("ask-panel"));
  $("tab-memo").click();
  check("memo tab hides the doc panel, the questions stay", vis("memo-panel") && !vis("doc-panel") && vis("ask-panel"));

  // 지우기: 묻고, 아니요면 그대로, 예면 비운다
  await until(() => items().length === 1, 3000);
  confirmAnswer = false;
  $("askp-more").click(); check("the menu clears what was asked about this record", !!$("ask-clear-rec") && $("ask-clear-rec").textContent === "이 기록에 물은 것 모두 지우기" && !$("ask-clear-all")); $("ask-clear-rec").click(); await sleep(300);
  check("clear asks first; no keeps the list", items().length === 1 && (await server("/api/record?id=" + RID2)).asks.length === 1);
  confirmAnswer = true;
  $("askp-more").click(); $("ask-clear-rec").click();
  check("clear empties the list", await until(() => items().length === 0 && vis("askp-empty"), 4000));
  check("clearing also ends the continue state", !bar());
  check("cleared on the server", (await server("/api/record?id=" + RID2)).asks.length === 0);
  check("nothing left to clear", await until(() => $("askp-more").disabled, 3000));

  // 질문을 지운 뒤에도 문서 만들기는 예전처럼 (요약 쓰는 중 표시)
  $("tab-summary").click();
  $("btn-make").click();
  check("documents still write with their own label", await until(() => vis("ai-run") && $("ai-status").textContent.indexOf("요약 쓰는 중") === 0, 10000), $("ai-status").textContent);
  check("asking is off while documents are written, and says why", $("btn-askp").disabled && starters().every(b => b.disabled) && /AI가 다른 글을 만드는 중/.test($("askp-note").textContent), $("askp-note").textContent);
  $("btn-ai-cancel").click();
  await until(() => vis("ai-ready") && !vis("ai-run"), 8000);
  $("askp-close").click(); check("closed: the round button is back", !vis("ask-panel") && vis("ask-fab") && d.activeElement === $("ask-fab"));
  $("ask-fab").click(); $("askp-scope").click(); $("scope-all").click(); $("askp-close").click(); $("ask-fab").click();
  check("the round button always means this record, also after another scope was chosen", chip() === "이 기록 · 다른 회의", chip());

  // 휴대폰 너비: 탭 줄이 넘치면 옆으로 밀린다
  check("next buttons wrap and stay inside a phone-width answer", /\.asknext \{[^}]*flex-wrap: wrap;/.test(html) && /\.asknext button \{[^}]*max-width: 100%;[^}]*white-space: normal;/.test(html));
  check("phone width rules for the tab row", /@media \(max-width: 760px\)[\s\S]*?\.tabs \{ overflow-x: auto; \}/.test(html));

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
