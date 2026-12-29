// 퀴즈 탭 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama).
// 받아쓰기를 하지 않고 기록 파일을 직접 만들어서 연다. 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_quiz.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-quiz)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, openPart } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-quiz";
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

const RID = "20261221-140000-abcdef", RID2 = "20261221-140001-abcdee", RID3 = "20261221-140002-abcded", RID4 = "20261221-140003-abcdec";
// 단답형 채점: [정답, 다른 표현, 적은 답, 맞았는지]
const GRADES = [
  ["금요일", [], " 금요일 ", true], ["금요일", [], "금요일까지요", true], ["금요일까지", [], "금요일에", true], ["Blue Pot", [], "blue-pot!", true],
  ["초록 받침", [], "초록받침", true], ["초록 받침", ["그린 받침"], "그린받침이에요", true], ["이번 주 금요일", [], "금요일", true], ["금요일", [], "아마 금요일 같아요", true],
  ["1,200원", [], "1200원", true], ["오후 3시", [], "3시", true], ["물", [], "물", true], ["고양이", [], "고양이", true],
  ["금요일", [], "목요일", false], ["금요일", [], "금", false], ["금요일", [], "금요일이 아니에요", false], ["3월 12일", [], "3월 13일", false],
  ["30만 원", [], "30원", false], ["3.5배", [], "35배", false], ["물", [], "물건", false], ["화분 받침 교체 작업", [], "작업", false],
  ["30만", [], "30", false], ["금요일", [], "월요일 화요일 수요일 목요일 금요일 토요일", false]
];
const SHORTQ = { items: GRADES.map((g, i) => ({ type: "short", q: "채점 문제 " + i, answer: g[0], accept: g[1], why: "까닭 " + i, t: i })).concat([
  { q: "섞인 객관식", choices: ["가", "나", "다", "라"], answer: 2, why: "", t: null }]), made: 2, model: "gemma3:4b", src: "옛날 글" };
const OLD = { items: [0, 1, 2].map(i => ({ q: "예전 질문 " + i + "은 무엇인가요?", choices: ["가" + i, "나" + i, "다" + i, "라" + i], answer: i, why: "예전 해설 " + i, t: null })),
  made: 1, model: "gemma3:4b", src: "옛날 글" };
function makeRecord(rid, title, script, extra) {
  return Object.assign({ id: rid, title: title, filename: "화분.m4a", created: Date.now() / 1000, date: "2026-12-21", people: "",
    duration: 3600, script: script, segments: [{ start: 0, end: 1, text: "가", spk: 1 }, { start: 1, end: 2, text: "나", spk: 2 }], docs: {} }, extra || {});
}
const clock = t => String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0");

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  fs.mkdirSync(WORK + "/Sorigul/기록", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  const paras = [];
  for (let i = 0; i < 120; i++) {
    paras.push("[" + clock(i * 30) + "] 참석자 " + (i % 2 + 1) + ": " + "문단" + i + " 화분 받침 이야기를 다시 했습니다. 창고 정리도 같이 이야기했습니다. " +
      "받침 색은 초록으로 정했고 다음 주에 다시 보기로 했습니다.");
  }
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID + ".json", JSON.stringify(makeRecord(RID, "화분 회의", paras.join("\n\n"))));
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID2 + ".json", JSON.stringify(makeRecord(RID2, "예전 퀴즈", paras.slice(0, 20).join("\n\n"), { quiz: OLD })));
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID3 + ".json", JSON.stringify(makeRecord(RID3, "짧은 회의", "[00:00] 참석자 1: 짧은 이야기입니다.")));

  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID4 + ".json", JSON.stringify(makeRecord(RID4, "단답 회의", paras.slice(0, 40).join("\n\n"), { quiz: SHORTQ })));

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
  let confirmAnswer = true, confirms = 0, lastBlob = null;
  const html = await (await fetch(base + "/")).text();
  const dom = new JSDOM(html, {
    url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.fetch = (u, o = {}) => {
        const opts = { method: o.method || "GET", headers: o.headers };
        if (typeof o.body === "string") opts.body = o.body;
        if (/kinds=quiz/.test(String(u))) started.push(String(u));
        return fetch(new URL(u, base), opts);
      };
      answerSure(w, () => { confirms++; return confirmAnswer; });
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
  const cards = () => Array.from(d.querySelectorAll("#quiz-list .quizcard"));

  await until(() => w.sorigul, 3000);
  await w.sorigul.openRecord(RID);
  await until(() => vis("view-rec"), 4000);
  check("AI ready", await until(() => vis("ai-ready"), 15000));

  // 탭과 빈 화면
  check("no quiz yet: no tab for it, a button on the record's top bar", !vis("tab-quiz") && vis("btn-rec-quiz") && $("btn-rec-quiz").textContent === "퀴즈 만들기" && !$("view-rec").querySelector(".tabs").contains($("btn-rec-quiz")));
  $("btn-rec-quiz").click();
  check("the button opens the tab next to the document tabs", vis("tab-quiz") && $("tab-quiz").textContent === "퀴즈" && $("tab-marks").nextElementSibling === $("tab-quiz") && !vis("tab-slides"));
  check("tab selected, document parts hidden", $("tab-quiz").getAttribute("aria-selected") === "true" && vis("quiz-box") && !vis("doc-view") && !vis("doc-acts") && !vis("marks-panel") && !vis("trans-doc"));
  $("tab-summary").click(); check("left without making one: the tab goes away again", !vis("tab-quiz") && vis("btn-rec-quiz")); $("btn-rec-quiz").click();
  check("empty state: explanation, count choice and make button", vis("quiz-empty") && /객관식 퀴즈/.test($("quiz-empty").textContent) && vis("quiz-make-row") && !vis("quiz-main"));
  const counts = Array.from($("quiz-n").options).map(o => o.value + "=" + o.textContent).join(",");
  check("5, 10 or 20 questions", counts === "5=5문제,10=10문제,20=20문제", counts);
  check("make button on when AI is ready, model select behind the settings button, make-doc buttons hidden", await until(() => !$("btn-quiz-make").disabled, 3000) && !vis("ai-model") && openPart(d, "btn-doc-opts") && vis("ai-model") && !vis("form-row") && !vis("lang-row") && !vis("btn-make") && !vis("btn-make-all") && $("btn-quiz-make").textContent === "퀴즈 만들기");

  // 만들기 (5문제)
  $("btn-quiz-make").click();
  check("request: quiz, 5 questions, chosen model", await until(() => started.length === 1, 3000) && /kinds=quiz&n=5&model=gemma3/.test(started[0]), started);
  check("run box shows quiz progress", await until(() => vis("ai-run") && /^퀴즈를 만드는 중… \(\d\/5\)$/.test($("ai-status").textContent), 8000), $("ai-status").textContent);
  check("quiz made: five cards", await until(() => vis("quiz-main") && cards().length === 5, 20000), cards().length);
  check("done toast", /퀴즈를 만들었어요/.test($("toast-text").textContent), $("toast-text").textContent);
  check("tab dot", !!$("tab-quiz").querySelector(".dot"));
  $("tab-summary").click(); check("the tab stays once there is a quiz", vis("tab-quiz")); $("tab-quiz").click();
  check("make row hidden once there is a quiz", !vis("quiz-make-row") && !vis("quiz-empty"));
  check("score line before answering", $("quiz-score").textContent === "5문제가 있어요. 답을 골라 보세요." && $("btn-quiz-reset").disabled);
  const z = (await server("/api/record?id=" + RID)).quiz;
  const c0 = cards()[0], btns0 = c0.querySelectorAll(".js-quiz-choice");
  check("card: numbered question and four choices", btns0.length === 4 && c0.querySelector(".quizq").textContent === "1. " + z.items[0].q && btns0[0].textContent === "①" + z.items[0].choices[0]);

  // 맞히기
  const right0 = z.items[0].answer;
  btns0[right0].click();
  let c = cards()[0];
  check("right answer marked, choices locked", c.querySelectorAll(".js-quiz-choice")[right0].classList.contains("right") && Array.from(c.querySelectorAll(".js-quiz-choice")).every(b => b.disabled));
  check("right: message and explanation", /맞았어요/.test(c.querySelector(".quizres").textContent) && c.querySelector(".quizres .why").textContent === z.items[0].why);
  const seek = c.querySelector(".js-quiz-seek");
  check("listen button with the part's time", !!seek && seek.textContent === "이 부분 듣기 (" + clock(z.items[0].t) + ")", seek && seek.textContent);
  seek.click(); await sleep(50);
  const nowRow = d.querySelector("#script-rows .srow.now .stamp");
  check("listen moves to that part of the script", !!nowRow && Number(nowRow.getAttribute("data-t")) === z.items[0].t, nowRow && nowRow.getAttribute("data-t"));
  // 틀리기
  const wrong1 = (z.items[1].answer + 1) % 4;
  cards()[1].querySelectorAll(".js-quiz-choice")[wrong1].click();
  c = cards()[1];
  const b1 = c.querySelectorAll(".js-quiz-choice");
  check("wrong answer marked and the right one shown", b1[wrong1].classList.contains("wrong") && b1[z.items[1].answer].classList.contains("right"));
  check("wrong: says the right answer", c.querySelector(".quizres").textContent.indexOf("정답은 " + "①②③④"[z.items[1].answer] + " " + z.items[1].choices[z.items[1].answer]) >= 0, c.querySelector(".quizres").textContent);
  check("score while solving", $("quiz-score").textContent === "5문제 중 2문제를 풀었어요. 지금까지 1문제 맞혔어요.", $("quiz-score").textContent);
  for (let i = 2; i < 5; i++) cards()[i].querySelectorAll(".js-quiz-choice")[z.items[i].answer].click();
  check("final score line", $("quiz-score").textContent === "5문제 중 4문제 맞혔어요.", $("quiz-score").textContent);
  check("answers spread over positions", new Set(z.items.map(x => x.answer)).size >= 3, z.items.map(x => x.answer));

  // 다시 풀기 (서버에는 남기지 않는다)
  $("btn-quiz-reset").click();
  check("again: answers cleared", cards().every(x => !x.querySelector(".quizres")) && $("quiz-score").textContent === "5문제가 있어요. 답을 골라 보세요.");
  check("answers are not stored on the server", JSON.stringify((await server("/api/record?id=" + RID)).quiz) === JSON.stringify(z));

  // 복사 / .txt / PDF
  $("btn-quiz-copy").click(); await sleep(50);
  const clip = w.__clip || "";
  check("copy: questions, choices, then answer key", clip.indexOf("화분 회의 퀴즈") === 0 && clip.indexOf("1. " + z.items[0].q) > 0 && clip.indexOf("① " + z.items[0].choices[0]) > 0 &&
    clip.indexOf("정답과 해설") > clip.indexOf("5. " + z.items[4].q) && clip.indexOf(z.items[0].why) > clip.indexOf("정답과 해설"), clip.slice(0, 200));
  $("btn-export").click();
  check("export menu has quiz items", !!exp("btn-save-quiz") && !$("btn-save-quiz").disabled && !!exp("btn-pdf-quiz") && !$("btn-pdf-quiz").disabled);
  exp("btn-save-quiz").click(); await sleep(50);
  check(".txt export", saved.length === 1 && saved[0].name === "화분 회의_퀴즈.txt" && /정답과 해설/.test(await blobText(saved[0].blob)), saved.map(x => x.name));
  exp("btn-pdf-quiz").click();
  check("PDF export: questions then answer key", await until(() => printed.length === 1, 3000) && printed[0].querySelector(".p-kind").textContent === "퀴즈" &&
    printed[0].querySelector("h3").textContent === "정답과 해설" && printed[0].querySelectorAll(".p-quiz > p").length === 5 && printed[0].textContent.indexOf(z.items[4].why) > 0);
  w.dispatchEvent(new w.Event("afterprint"));

  // 새로 만들기 (묻는다)
  $("quiz-n").value = "10";
  confirmAnswer = false; confirms = 0;
  $("btn-quiz-new").click(); await sleep(200);
  check("new asks first; no keeps the quiz", confirms === 1 && started.length === 1 && cards().length === 5);
  confirmAnswer = true;
  $("btn-quiz-new").click();
  check("new with 10 questions starts", await until(() => started.length === 2, 3000) && /n=10/.test(started[1]));
  await sleep(300);
  check("while making: old quiz stays, new/clear off", $("btn-quiz-new").disabled && $("btn-quiz-clear").disabled && cards().length === 5);
  $("btn-ai-cancel").click();
  check("stop: old quiz kept", await until(() => vis("ai-ready") && !vis("ai-run"), 10000) && cards().length === 5 && /퀴즈 만들기를 멈췄어요/.test($("toast-text").textContent), $("toast-text").textContent);
  $("btn-quiz-new").click();
  check("ten questions made", await until(() => cards().length === 10, 30000), cards().length);

  // 지우기
  confirmAnswer = false;
  $("btn-quiz-clear").click(); await sleep(300);
  check("clear asks first; no keeps it", cards().length === 10 && !!(await server("/api/record?id=" + RID)).quiz);
  confirmAnswer = true;
  $("btn-quiz-clear").click();
  check("clear removes it", await until(() => vis("quiz-empty") && !vis("quiz-main"), 3000) && (await server("/api/record?id=" + RID)).quiz === null && !$("tab-quiz").querySelector(".dot"));

  // 예전 퀴즈 (스크립트가 바뀐 뒤) : 바뀌었다는 안내, 시각이 없으면 듣기 단추도 없다
  await w.sorigul.openRecord(RID2);
  await until(() => vis("view-rec"), 4000);
  check("opening another record goes back to the summary tab", $("tab-summary").getAttribute("aria-selected") === "true" && !vis("quiz-box"));
  $("tab-quiz").click();
  await until(() => cards().length === 3, 4000);
  check("other record: its own quiz, stale note", cards().length === 3 && vis("quiz-stale") && cards()[0].querySelector(".quizq").textContent === "1. 예전 질문 0은 무엇인가요?");
  cards()[0].querySelectorAll(".js-quiz-choice")[0].click();
  check("no listen button without a time", !cards()[0].querySelector(".js-quiz-seek") && /맞았어요/.test(cards()[0].textContent));

  // 너무 짧은 기록: 서버가 알려 준다
  await w.sorigul.openRecord(RID3);
  await until(() => vis("view-rec"), 4000);
  $("tab-quiz").click();
  check("record without a quiz: empty state", vis("quiz-empty") && vis("quiz-make-row") && !vis("quiz-main"));
  $("btn-quiz-make").click();
  check("too short: Korean error shown", await until(() => vis("ai-error") && $("ai-error").textContent === "퀴즈를 만들 글이 너무 짧아요.", 4000), $("ai-error").textContent);

  // 단답형: 채점, 고쳐 치기, 점수, 내보내기
  await w.sorigul.openRecord(RID4);
  await until(() => vis("view-rec"), 4000);
  $("tab-quiz").click();
  await until(() => cards().length === GRADES.length + 1, 4000);
  const answer = (i, text) => { const inp = cards()[i].querySelector(".js-quiz-input"); inp.value = text; inp.dispatchEvent(new w.Event("input", { bubbles: true })); cards()[i].querySelector("form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true })); };
  check("short question: a box and a check button, answer not shown yet", !!cards()[0].querySelector(".js-quiz-input") && cards()[0].querySelector(".js-quiz-check").textContent === "확인" && !cards()[0].querySelector(".js-quiz-choice") && cards()[0].textContent.indexOf("금요일") < 0);
  check("mixed quiz: score line and type select follow the quiz", $("quiz-score").textContent === (GRADES.length + 1) + "문제가 있어요. 답을 고르거나 적어 보세요." && $("quiz-type").value === "mixed" && $("quiz-type-new").value === "mixed", $("quiz-score").textContent);
  answer(0, "  ");
  check("an empty answer is not checked", !cards()[0].querySelector(".quizres"));
  const draft = cards()[1].querySelector(".js-quiz-input"); draft.value = "적던 답"; draft.dispatchEvent(new w.Event("input", { bubbles: true }));
  answer(0, GRADES[0][2]);
  check("another card keeps what was being typed", cards()[1].querySelector(".js-quiz-input").value === "적던 답" && !cards()[1].querySelector(".quizres"));
  for (let i = 1; i < GRADES.length; i++) answer(i, GRADES[i][2]);
  const wrongly = GRADES.filter((g, i) => /맞았어요/.test(cards()[i].querySelector(".quizres").textContent) !== g[3]);
  check("lenient local grading", wrongly.length === 0, wrongly);
  check("answer and explanation shown either way", GRADES.every((g, i) => cards()[i].querySelector(".key").textContent.indexOf("정답: " + g[0]) === 0 && cards()[i].querySelector(".why").textContent === "까닭 " + i) &&
    cards()[5].querySelector(".key").textContent === "정답: 초록 받침 (또는 그린 받침)" && cards()[0].querySelector(".js-quiz-input").disabled && !cards()[0].querySelector(".js-quiz-check"));
  check("source time button on a short question", cards()[3].querySelector(".js-quiz-seek").textContent === "이 부분 듣기 (00:03)");
  const good = GRADES.filter(g => g[3]).length, scoreIs = n => $("quiz-score").textContent.indexOf("지금까지 " + n + "문제 맞혔어요.") > 0;
  check("score counts short answers", scoreIs(good), $("quiz-score").textContent);
  const badAt = GRADES.findIndex(g => !g[3]), flip = i => cards()[i].querySelector(".js-quiz-flip");
  check("override labels", flip(0).textContent === "틀린 것으로 하기" && flip(badAt).textContent === "맞은 것으로 하기");
  flip(badAt).click();
  check("marked right by hand: score goes up", scoreIs(good + 1) && /맞았어요/.test(cards()[badAt].textContent) && cards()[badAt].querySelector(".js-quiz-input").value === GRADES[badAt][2]);
  flip(badAt).click(); flip(0).click();
  check("and back, and marked wrong by hand", scoreIs(good - 1) && /아쉬워요/.test(cards()[0].textContent));
  flip(0).click();
  cards()[GRADES.length].querySelectorAll(".js-quiz-choice")[2].click();
  check("both kinds count in the final score", $("quiz-score").textContent === (GRADES.length + 1) + "문제 중 " + (good + 1) + "문제 맞혔어요.", $("quiz-score").textContent);
  $("btn-quiz-copy").click(); await sleep(50);
  const clip2 = w.__clip || "", keyAt = clip2.indexOf("정답과 해설");
  check("copy: blank line for the answer, answers only in the key", clip2.indexOf("1. 채점 문제 0\n   답: ____") > 0 && clip2.indexOf("초록 받침") > keyAt && clip2.indexOf("6. 초록 받침 (또는 그린 받침) — 까닭 5 [00:05]") > keyAt && clip2.indexOf("③ 다", keyAt) > 0, clip2.slice(0, 200));
  const printed0 = printed.length;
  exp("btn-pdf-quiz").click();
  await until(() => printed.length === printed0 + 1, 3000);
  const page = printed[printed0], lists = page ? page.querySelectorAll(".p-quiz ul") : [];
  check("PDF: short answers in the answer section", !!page && page.querySelectorAll(".p-quiz > p").length === GRADES.length + 1 && /^답: _+$/.test(lists[0].textContent) && lists[lists.length - 1].textContent.indexOf("금요일 — 까닭 0") > 0);
  w.dispatchEvent(new w.Event("afterprint"));
  $("btn-quiz-reset").click();
  check("again: boxes are empty", cards().every(x => !x.querySelector(".quizres")) && cards()[1].querySelector(".js-quiz-input").value === "");

  // 유형을 골라 만들기
  $("quiz-type-new").value = "short"; $("quiz-type-new").dispatchEvent(new w.Event("change", { bubbles: true }));
  check("both type selects stay together", $("quiz-type").value === "short" && Array.from($("quiz-type").options).map(o => o.textContent).join("|") === "객관식|주관식(단답)|섞어서");
  const started0 = started.length;
  $("quiz-n").value = "5"; $("btn-quiz-new").click();
  check("request carries the type", await until(() => started.length === started0 + 1, 3000) && /type=short/.test(started[started0]) && /type=choice/.test(started[0]), started[started0]);
  check("short quiz made", await until(() => cards().length === 5 && cards().every(x => x.querySelector(".js-quiz-input")), 20000), cards().length);
  const z4 = (await server("/api/record?id=" + RID4)).quiz;
  answer(0, z4.items[0].answer);
  check("made question can be answered", /맞았어요/.test(cards()[0].textContent) && $("quiz-type-new").value === "short");
  await w.sorigul.openRecord(RID2);
  await until(() => vis("view-rec") && $("rec-title").value === "예전 퀴즈", 4000);
  $("tab-quiz").click(); await until(() => cards().length === 3, 4000);
  check("a quiz without types is still multiple choice", cards().every(x => x.querySelectorAll(".js-quiz-choice").length === 4) && $("quiz-type").value === "choice");

  // AI가 꺼져 있으면 만들기 단추가 꺼진다
  await w.sorigul.openRecord(RID3);
  await until(() => vis("view-rec") && $("rec-title").value === "짧은 회의", 4000);
  $("tab-quiz").click();
  await fetch("http://127.0.0.1:" + OPORT + "/__stop").catch(() => {});
  stub.kill();
  check("AI off: make button off with a note", await until(() => $("btn-quiz-make").disabled && $("quiz-make-note").textContent === "AI가 준비되면 만들 수 있어요.", 20000), $("quiz-make-note").textContent);

  // 휴대폰 너비: 줄이 넘치면 다음 줄로, 보기는 한 줄에 하나씩
  check("phone width rules", /\.quizmake \{ gap: 10px; flex-wrap: wrap;/.test(html) && /\.quizfoot \{ gap: 8px; flex-wrap: wrap; \}/.test(html) && /\.quizchoices button \{[^}]*width: 100%/.test(html));

  // 목록: 만든 기록에만 표시가 붙고, 왼쪽에 묶음이 생겨 누르면 그 기록만 남는다
  { const rs = (await server("/api/records")).records, made = rs.filter(r => r.quiz === true).map(r => r.id);
    $("nav-records").click();
    const group = () => Array.from(d.querySelectorAll("#fixed-filters .fitem")).find(e => e.querySelector(".nm").textContent === "퀴즈");
    check("list: a record with quiz is marked, the others carry no such key", made.length > 0 && rs.filter(r => r.quiz !== true).every(r => !("quiz" in r)), rs.map(r => r.quiz));
    check("list: a group for them in the left column, with their number", await until(() => group() && group().querySelector(".n").textContent === String(made.length), 8000));
    if (group()) group().querySelector("button.pick").click();
    check("list: the group shows only those records", await until(() => { const ids = Array.from(d.querySelectorAll("#rec-rows tr.r")).map(r => r.getAttribute("data-id")); return ids.length === made.length && ids.every(i => made.indexOf(i) >= 0); }, 5000)); }

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
