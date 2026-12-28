// 질문 탭(녹음에 물어보기) 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama).
// 받아쓰기를 하지 않고 기록 파일을 직접 만들어서 연다. 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_ask.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-ask)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, openPart } = require("./kit.js");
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
        if (String(u).startsWith("/api/ask")) asked.push([String(u), o.body]);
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
  check("question tab sits next to the others", Array.from(d.querySelectorAll("#tabs .tab")).map(b => b.textContent.trim()).join(",") === "요약,회의록,할 일,질문,퀴즈,슬라이드,메모");
  $("tab-ask").click();
  check("ask tab selected, document buttons hidden", $("tab-ask").getAttribute("aria-selected") === "true" && vis("doc-panel") && !vis("doc-acts") && vis("ask-box"));
  check("doc view and empty doc text hidden in the ask tab", !vis("doc-view") && !vis("doc-empty") && !vis("people"));
  check("same setup prompt as the document tabs when AI is missing", await until(() => vis("ai-install"), 9000) && !vis("ai-ready"));
  const starts = Array.from(d.querySelectorAll(".js-ask-start")).map(b => b.textContent);
  check("three starter questions while the list is empty", vis("ask-empty") && starts.join("|") === "무엇이 결정됐나요?|누가 무엇을 맡았나요?|다음 일정은 언제인가요?", starts);
  check("send and starters off without AI", $("btn-ask").disabled && d.querySelector(".js-ask-start").disabled);
  check("clear off with an empty list", $("btn-ask-clear").disabled);

  const stub = spawn(PY, [ROOT + "/stub/fake_ollama.py", String(OPORT), "gemma3:4b", "--slow"], { stdio: "ignore" });
  procs.push(stub);
  check("ready once AI runs: model select shown, make buttons hidden in the ask tab", await until(() => vis("ai-ready"), 15000) && !vis("btn-make") && !vis("btn-make-all") && !vis("ai-model") && openPart(d, "btn-doc-opts").contains($("ai-model")) && vis("ai-model"));
  check("send on once AI is ready", await until(() => !$("btn-ask").disabled, 3000));

  // 시작 질문을 누르면 바로 묻는다
  d.querySelectorAll(".js-ask-start")[0].click();
  check("asking shows the run box with a stop button", await until(() => vis("ai-run") && $("ai-status").textContent === "답을 쓰는 중…", 8000), $("ai-status").textContent);
  check("request carries the question and model", asked.length === 1 && JSON.parse(asked[0][1]).q === "무엇이 결정됐나요?" && JSON.parse(asked[0][1]).model === "gemma3:4b" && JSON.parse(asked[0][1]).id === RID, asked);
  let sawLive = false, sawEmptyHidden = false, sawChoosing = false, sawNextOnServer = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 40000 && vis("ai-run")) {
    const live = d.querySelector("#ask-list .aska.live");
    if (live && /견적서/.test(live.textContent)) sawLive = true;
    if (!vis("ask-empty") && d.querySelector("#ask-list .askq")) sawEmptyHidden = true;
    const it = d.querySelectorAll("#ask-list .askitem");
    if (!sawChoosing && $("ai-status").textContent === "답을 다 썼어요. 이어서 물어볼 질문을 고르는 중…" && it.length === 1 &&
        !it[0].querySelector(".aska.live") && /견적서는 금요일까지/.test(it[0].querySelector(".aska").textContent) &&
        /고르는 중/.test((it[0].querySelector(".asknext .note") || {}).textContent || "")) {
      sawChoosing = true;
      sawNextOnServer = (await server("/api/record?id=" + RID)).asks;
    }
    await sleep(80);
  }
  check("the question shows at once and the answer streams in", sawLive && sawEmptyHidden);
  check("the finished answer shows (not dashed) while the next questions are picked", sawChoosing);
  check("the answer is already stored while the next questions are picked", !!sawNextOnServer && sawNextOnServer.length === 1 && sawNextOnServer[0].next.length === 0, sawNextOnServer);
  check("answer in the list when done", await until(() => d.querySelectorAll("#ask-list .askitem").length === 1 && !d.querySelector("#ask-list .aska.live"), 5000));
  const ans = d.querySelector("#ask-list .aska");
  check("answer text kept, late time mark dropped", /견적서는 금요일까지/.test(ans.textContent) && !/9:59:59/.test(ans.textContent), ans.textContent);
  const st = ans.querySelector(".stamp");
  check("time marks in the answer are buttons", !!st);
  if (st) {
    const t = Number(st.getAttribute("data-t"));
    st.click();
    check("clicking a time mark jumps to it", $("audio").currentTime === t || !!d.querySelector("#script-rows .srow.flash"), [t, $("audio").currentTime]);
  }
  check("question tab gets a dot", !!$("tab-ask").querySelector(".dot"));
  check("starters hide once there is a list", !vis("ask-empty"));
  const stored1 = (await server("/api/record?id=" + RID)).asks;
  check("stored on the server", stored1.length === 1);
  const NEXT1 = ["회의실 예약은 누가 하나요?", "다음 회의는 언제인가요?", "견적서는 누구에게 보내나요?"];
  const nb = Array.from(d.querySelectorAll("#ask-list .askitem .asknext .js-ask-next"));
  check("three next questions as buttons under the answer (cleaned, no repeat of the question)", nb.map(b => b.textContent).join("|") === NEXT1.join("|"), nb.map(b => b.textContent));
  check("next buttons sit under the answer and are on while nothing runs", nb.length === 3 && nb.every(b => b.closest(".askitem") === d.querySelector("#ask-list .askitem") && !b.disabled && b.type === "button") &&
    !d.querySelector("#ask-list .asknext .note"));
  check("next questions are stored with the entry", JSON.stringify(stored1[0].next) === JSON.stringify(NEXT1), stored1[0]);

  // 입력해서 묻고, 도중에 그만두기
  $("ask-input").value = "회의실 예약은 누가 하나요?";
  $("ask-form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  check("typed question starts", await until(() => vis("ai-run"), 5000) && $("ask-input").value === "");
  check("send off while answering", $("btn-ask").disabled && $("btn-ask-clear").disabled);
  $("tab-summary").click();
  check("document tabs see the same busy box", vis("ai-run") && ["답을 쓰는 중…", "AI를 준비하는 중…"].indexOf($("ai-status").textContent) >= 0, $("ai-status").textContent);
  $("tab-ask").click();
  await sleep(300);
  $("btn-ai-cancel").click();
  check("stop returns to ready and keeps the old list", await until(() => vis("ai-ready") && !vis("ai-run"), 8000) && d.querySelectorAll("#ask-list .askitem").length === 1);
  check("next buttons come back on after the stop", d.querySelectorAll("#ask-list .js-ask-next").length === 3 && !d.querySelector("#ask-list .js-ask-next").disabled);

  // 이어서 물어보기 단추를 누르면 바로 묻는다. 질문을 고르는 동안 그만두면 답은 남고 질문은 보이지 않는다
  const nAsked = asked.length;
  d.querySelectorAll("#ask-list .js-ask-next")[1].click();
  check("pressing a next question asks it at once", asked.length === nAsked + 1 && JSON.parse(asked[nAsked][1]).q === "다음 회의는 언제인가요?" && JSON.parse(asked[nAsked][1]).id === RID, asked.slice(nAsked));
  check("all question buttons are off while it answers", await until(() => vis("ai-run"), 5000) && Array.from(d.querySelectorAll(".js-ask-next")).every(b => b.disabled) && $("btn-ask").disabled);
  check("it reaches the picking step", await until(() => $("ai-status").textContent === "답을 다 썼어요. 이어서 물어볼 질문을 고르는 중…", 30000), $("ai-status").textContent);
  $("btn-ai-cancel").click();
  check("stopping while picking keeps the answer", await until(() => vis("ai-ready") && !vis("ai-run") && d.querySelectorAll("#ask-list .askitem").length === 2, 10000), $("ask-list").textContent);
  const it2 = d.querySelectorAll("#ask-list .askitem")[1];
  check("the kept answer has no next questions and is not dashed", it2.querySelector(".askq").textContent === "다음 회의는 언제인가요?" && !!it2.querySelector(".aska").textContent.trim() &&
    !it2.querySelector(".aska.live") && !it2.querySelector(".asknext"), it2.textContent);
  const stored2 = (await server("/api/record?id=" + RID)).asks;
  check("the stopped one is stored with no next questions", stored2.length === 2 && stored2[1].q === "다음 회의는 언제인가요?" && stored2[1].next.length === 0 && stored2[0].next.length === 3, stored2);

  // 이어서 묻기: 추천 질문은 그 답에 이어지고, 한 대화로 묶여 보인다
  const threads = () => Array.from(d.querySelectorAll("#ask-list .askthread")).map(t => Array.from(t.querySelectorAll(".askitem")).map(x => (x.classList.contains("askfollow") ? ">" : "") + x.querySelector(".askq").textContent));
  const bar = () => vis("ask-after") ? $("ask-after").firstChild.textContent : "";
  const typed = q => { $("ask-input").value = q; $("ask-form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); };
  const lastBody = () => JSON.parse(asked[asked.length - 1][1]);
  const Q1 = "무엇이 결정됐나요?", Q2 = "다음 회의는 언제인가요?", Q3 = "커피는 어땠나요?", Q4 = "그럼 그건 누가 하기로 했어?";
  check("a plain question carries no after", asked.slice(0, nAsked).every(x => !("after" in JSON.parse(x[1]))), asked);
  check("a suggested question continues its thread", JSON.parse(asked[nAsked][1]).after === stored2[0].id && stored2[1].after === stored2[0].id && stored2[1].thread === stored2[0].id, stored2);
  check("the follow-up is attached under its first question", JSON.stringify(threads()) === JSON.stringify([[Q1, ">" + Q2]]), threads());
  check("the box says what the next question continues", bar() === "앞의 답에 이어서 묻는 중 · “" + Q2 + "”", bar());
  check("each answer has a continue button", d.querySelectorAll("#ask-list .js-ask-more").length === 2);
  $("btn-ask-fresh").click();
  check("새로 묻기 leaves the thread", !vis("ask-after") && d.activeElement === $("ask-input"));
  typed(Q3);
  check("a question typed afterwards starts anew", !("after" in lastBody()), lastBody());
  await until(() => $("ai-status").textContent === "답을 다 썼어요. 이어서 물어볼 질문을 고르는 중…", 30000);
  $("btn-ai-cancel").click();
  check("two threads, the newer one last", await until(() => vis("ai-ready") && !vis("ai-run") && JSON.stringify(threads()) === JSON.stringify([[Q1, ">" + Q2], [Q3]]), 10000), threads());
  check("no continue state after a fresh question", !vis("ask-after"));
  d.querySelectorAll("#ask-list .js-ask-more")[0].click();
  check("이어서 묻기 picks that answer and moves to the box", bar() === "앞의 답에 이어서 묻는 중 · “" + Q1 + "”" && d.activeElement === $("ask-input"), bar());
  typed(Q4);
  check("the typed follow-up carries after", lastBody().after === stored2[0].id && lastBody().q === Q4, lastBody());
  check("while it is answered it shows inside its thread, at the bottom", await until(() => JSON.stringify(threads()) === JSON.stringify([[Q3], [Q1, ">" + Q2, ">" + Q4]]) && !!d.querySelector("#ask-list .askfollow .aska.live"), 8000), threads());
  await until(() => $("ai-status").textContent === "답을 다 썼어요. 이어서 물어볼 질문을 고르는 중…", 30000);
  const chatLog = (await (await fetch("http://127.0.0.1:" + OPORT + "/__log")).json()).filter(x => x.chat);
  const last = chatLog.filter(x => x.follow).pop();
  check("the earlier turn reached the model", !!last && last.turns.length === 2 && last.turns[0] === Q1 && /견적서는 금요일까지/.test(last.turns[1]) && !/\[\d/.test(last.turns[1]), last);
  $("btn-ai-cancel").click();
  check("the next question would continue the new answer", await until(() => vis("ai-ready") && !vis("ai-run") && bar().indexOf(Q4) > 0, 10000), bar());
  check("the long bar and follow-ups stay inside a phone-width box", /\.askafter > span \{[^}]*max-width: 100%;[^}]*text-overflow: ellipsis;/.test(html) && /\.askfollow \{[^}]*min-width: 0;/.test(html));
  const nBefore = asked.length;
  await fetch(base + "/api/ask/clear", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: RID }) });      // 다른 창에서 지운 것처럼
  typed("이것도요?");
  check("an answer deleted elsewhere: told so, back to a fresh question", await until(() => vis("ai-error") && /새로 물어봐 주세요/.test($("ai-error").textContent) && !vis("ask-after"), 5000) && asked.length === nBefore + 1, $("ai-error").textContent);

  // 다른 기록에는 그 기록의 질문만
  await w.sorigul.openRecord(RID2);
  await until(() => $("rec-title") && vis("view-rec"), 3000);
  w.sorigul.setDocTab("ask");
  check("another record shows its own list", await until(() => d.querySelectorAll("#ask-list .askitem").length === 1 && /예전 답/.test($("ask-list").textContent), 3000), $("ask-list").textContent);
  check("an old entry without next questions shows no next buttons", !d.querySelector("#ask-list .asknext"));
  d.querySelector("#ask-list .js-ask-more").click();
  check("an old entry can be continued too", vis("ask-after") && /예전 질문/.test($("ask-after").textContent));

  // 문서 탭은 그대로: 질문 탭에서 돌아오면 글과 그 위의 단추, ⋯ 메뉴 안의 만들기가 다시 보인다
  $("tab-summary").click();
  check("summary tab back: doc view, its buttons and the menu with make", vis("doc-view") && vis("doc-acts") && vis("btn-doc-copy") && !vis("ask-box") && openPart(d, "btn-doc-more").contains($("btn-make")) && vis("btn-make") && $("doc-view").querySelector("h4").textContent === "한눈에 보기");
  check("make label still names the document", $("btn-make-label").textContent === "요약 다시 만들기");
  $("tab-tasks").click();
  check("tasks tab still shows cards", vis("people") && d.querySelectorAll("#people .person").length === 1 && !vis("ask-box"));
  $("tab-memo").click();
  check("memo tab hides the ask box with the doc panel", vis("memo-panel") && !vis("doc-panel"));
  w.sorigul.setDocTab("ask");

  // 지우기: 묻고, 아니요면 그대로, 예면 비운다
  confirmAnswer = false;
  $("btn-ask-clear").click(); await sleep(300);
  check("clear asks first; no keeps the list", d.querySelectorAll("#ask-list .askitem").length === 1 && (await server("/api/record?id=" + RID2)).asks.length === 1);
  confirmAnswer = true;
  $("btn-ask-clear").click();
  check("clear empties the list", await until(() => d.querySelectorAll("#ask-list .askitem").length === 0 && vis("ask-empty"), 3000));
  check("clearing also ends the continue state", !vis("ask-after"));
  check("cleared on the server", (await server("/api/record?id=" + RID2)).asks.length === 0);
  check("dot goes away", !$("tab-ask").querySelector(".dot"));

  // 질문을 지운 뒤에도 문서 만들기는 예전처럼 (요약 쓰는 중 표시)
  $("tab-summary").click();
  $("btn-make").click();
  check("documents still write with their own label", await until(() => vis("ai-run") && $("ai-status").textContent.indexOf("요약 쓰는 중") === 0, 10000), $("ai-status").textContent);
  w.sorigul.setDocTab("ask");
  check("asking is off while documents are written", $("btn-ask").disabled && d.querySelector(".js-ask-start").disabled);
  $("btn-ai-cancel").click();
  await until(() => vis("ai-ready") && !vis("ai-run"), 8000);

  // 휴대폰 너비: 탭 줄이 넘치면 옆으로 밀린다
  check("next buttons wrap and stay inside a phone-width answer", /\.asknext \{[^}]*flex-wrap: wrap;/.test(html) && /\.asknext button \{[^}]*max-width: 100%;[^}]*white-space: normal;/.test(html));
  check("phone width rules for the tab row", /@media \(max-width: 760px\)[\s\S]*?\.tabs \{ overflow-x: auto; \}/.test(html));

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
