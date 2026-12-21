// 퀴즈 탭 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama).
// 받아쓰기를 하지 않고 기록 파일을 직접 만들어서 연다. 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_quiz.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-quiz)
const { JSDOM, VirtualConsole } = require("jsdom");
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

const RID = "20261221-140000-abcdef", RID2 = "20261221-140001-abcdee", RID3 = "20261221-140002-abcded";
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
      w.confirm = () => { confirms++; return confirmAnswer; };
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
  const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(100); } return false; };
  const blobText = b => new Promise(res => { const r = new w.FileReader(); r.onload = () => res(String(r.result)); r.readAsText(b); });
  const cards = () => Array.from(d.querySelectorAll("#quiz-list .quizcard"));

  await until(() => w.sorigul, 3000);
  await w.sorigul.openRecord(RID);
  await until(() => vis("view-rec"), 4000);
  check("AI ready", await until(() => vis("ai-ready"), 15000));

  // 탭과 빈 화면
  check("quiz tab next to the document tabs", $("tab-quiz") && $("tab-quiz").textContent === "퀴즈" && $("tab-ask").nextElementSibling === $("tab-quiz"));
  $("tab-quiz").click();
  check("tab selected, document parts hidden", $("tab-quiz").getAttribute("aria-selected") === "true" && vis("quiz-box") && !vis("doc-view") && !vis("doc-foot") && !vis("ask-box") && !vis("trans-doc"));
  check("empty state: explanation, count choice and make button", vis("quiz-empty") && /객관식 퀴즈/.test($("quiz-empty").textContent) && vis("quiz-make-row") && !vis("quiz-main"));
  const counts = Array.from($("quiz-n").options).map(o => o.value + "=" + o.textContent).join(",");
  check("5 or 10 questions", counts === "5=5문제,10=10문제", counts);
  check("make button on when AI is ready, model select shown, make-doc buttons hidden", await until(() => !$("btn-quiz-make").disabled, 3000) && vis("ai-model") && !vis("btn-make") && !vis("btn-make-all") && $("btn-quiz-make").textContent === "퀴즈 만들기");

  // 만들기 (5문제)
  $("btn-quiz-make").click();
  check("request: quiz, 5 questions, chosen model", await until(() => started.length === 1, 3000) && /kinds=quiz&n=5&model=gemma3/.test(started[0]), started);
  check("run box shows quiz progress", await until(() => vis("ai-run") && /^퀴즈를 만드는 중… \(\d\/5\)$/.test($("ai-status").textContent), 8000), $("ai-status").textContent);
  check("quiz made: five cards", await until(() => vis("quiz-main") && cards().length === 5, 20000), cards().length);
  check("done toast", /퀴즈를 만들었어요/.test($("toast-text").textContent), $("toast-text").textContent);
  check("tab dot", !!$("tab-quiz").querySelector(".dot"));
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
  check("export menu has quiz items", !!$("btn-save-quiz") && !$("btn-save-quiz").disabled && !!$("btn-pdf-quiz") && !$("btn-pdf-quiz").disabled);
  $("btn-save-quiz").click(); await sleep(50);
  check(".txt export", saved.length === 1 && saved[0].name === "화분 회의_퀴즈.txt" && /정답과 해설/.test(await blobText(saved[0].blob)), saved.map(x => x.name));
  $("btn-export").click(); $("btn-pdf-quiz").click();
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

  // AI가 꺼져 있으면 만들기 단추가 꺼진다
  await fetch("http://127.0.0.1:" + OPORT + "/__stop").catch(() => {});
  stub.kill();
  check("AI off: make button off with a note", await until(() => $("btn-quiz-make").disabled && $("quiz-make-note").textContent === "AI가 준비되면 만들 수 있어요.", 20000), $("quiz-make-note").textContent);

  // 휴대폰 너비: 줄이 넘치면 다음 줄로, 보기는 한 줄에 하나씩
  check("phone width rules", /\.quizmake \{ gap: 10px; flex-wrap: wrap;/.test(html) && /\.quizfoot \{ gap: 8px; flex-wrap: wrap; \}/.test(html) && /\.quizchoices button \{[^}]*width: 100%/.test(html));

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
