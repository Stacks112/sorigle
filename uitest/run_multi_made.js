// 여러 기록으로 만드는 퀴즈·슬라이드, 퀴즈의 문제 수와 난이도, 슬라이드마다 말할 내용의 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama):
// ‘새로 만들기’ 메뉴와 기록 목록의 고르기에서 여러 기록 고르기, 한도, 어디에 남는지, 읽은 기록으로 가는 길, 같은 기록들로 새로 만들기, 말할 내용 보기·고치기.
// 쓰는 법: node uitest/run_multi_made.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-multi-made)
const fs = require("fs");
const { sleep, until, check, start } = require("./kit.js");
const clock = t => String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0");
const ID = n => "20261221-10000" + n + "-aaaaaa";
const script = (tag, n) => Array.from({ length: n }, (_, i) => "[" + clock(i * 30) + "] 참석자 1: " + (tag + "문단" + i + " 화분 받침 이야기를 다시 했습니다. 받침 색은 초록으로 정했고 다음 주에 다시 보기로 했습니다. ").repeat(3).trim()).join("\n\n");

(async () => {
  const S = await start("run-multi-made", {}, true);
  fs.mkdirSync(S.recs, { recursive: true });
  const put = (n, title, text) => fs.writeFileSync(S.recs + "/" + ID(n) + ".json", JSON.stringify({ id: ID(n), title, filename: "강의.m4a", created: 1766300000 + n * 86400, date: "2026-12-0" + n, people: "", duration: 3600, script: text,
    segments: [{ start: 0, end: 1, text: "가", spk: 1 }, { start: 1, end: 2, text: "나", spk: 2 }], docs: {} }));
  put(1, "1강", script("하나", 40)); put(2, "2강", script("둘째", 30)); put(3, "3강", script("셋째", 20)); put(4, "짧은 것", "[00:00] 네, 그렇게 하죠.");
  for (let i = 5; i < 9; i++) put(i, i + "강", script("더", 12));
  const P = await S.open(), { w, d, $, vis, text } = P, all = q => Array.from(d.querySelectorAll(q)), urls = [];
  const real = w.fetch; w.fetch = (u, p) => { if (/\/api\/ai\/start/.test(String(u))) urls.push(new URL(String(u), S.base).searchParams); return real(u, p); };
  const row = n => all("#pick-rows li").filter(x => x.getAttribute("data-id") === ID(n))[0].querySelector("input"), choose = (...ns) => ns.forEach(n => row(n).click());
  const change = (id, v) => P.set(id, v), idle = () => until(async () => { const j = (await S.get("/api/state")).ai_job; return !j; }, 60000).then(() => sleep(1300));
  const make = id => { w.sorigul.home(); $("btn-make-new").click(); $(id).click(); };
  await until(async () => (await S.get("/api/state?ai=1")).ai.running, 10000); await until(() => !$("home-ai-ok").classList.contains("hidden"), 8000);

  // ================================================================ 새로 만들기 메뉴 → 퀴즈
  make("make-quiz");
  check("chooser: any number of records, with count, type and level", vis("dlg-pick") && all("#pick-rows input").every(x => x.type === "checkbox") && Array.from($("pick-quiz-level").options).map(o => o.textContent).join() === "쉬움,보통,어려움" && $("pick-quiz-level").value === "normal" &&
    Array.from($("pick-quiz-n").options).map(o => o.value).join() === "5,10,20" && /여러 개를 고르면 함께 읽어/.test(text("pick-lead")));
  choose(3);
  check("chooser: one record needs no word about where it goes", !vis(d.querySelector(".js-made-note")) && !$("pick-ok").disabled && text("pick-count") === "1개를 골랐어요");
  choose(2, 1);
  check("chooser: with several, says where the quiz will be (the oldest record)", vis(d.querySelector(".js-made-note")) && /기록 3개를 함께 읽어/.test(d.querySelector(".js-made-note").textContent) && /‘1강’ 기록의 퀴즈 탭/.test(d.querySelector(".js-made-note").textContent), d.querySelector(".js-made-note").textContent);
  choose(5, 6, 7);
  check("chooser: more records than questions cannot be started, and it says why", $("pick-ok").disabled && text("pick-count") === "5문제로는 기록을 5개까지 고를 수 있어요.", text("pick-count"));
  change("pick-quiz-n", "10");
  check("chooser: more questions make room", !$("pick-ok").disabled && text("pick-count") === "6개를 골랐어요", text("pick-count"));
  choose(5, 6, 7); change("pick-quiz-level", "hard"); change("pick-quiz-type", "mixed"); $("pick-ok").click();
  check("quiz: the oldest record opens on its quiz tab and it starts with the others", await until(() => urls.length === 1, 5000) && $("rec-title").value === "1강" && $("tab-quiz").getAttribute("aria-selected") === "true" &&
    ["id", "n", "type", "level", "with"].map(k => urls[0].get(k)).join("|") === ID(1) + "|10|mixed|hard|" + ID(2) + "," + ID(3), urls.map(String));
  check("quiz: made", await until(() => vis("quiz-main") && all("#quiz-list .quizcard").length === 10, 60000), all("#quiz-list .quizcard").length);
  await idle();
  check("quiz: says which records it was made from, others can be opened", vis("quiz-src") && text("quiz-src") === "기록 3개로 만들었어요: 1강, 2강, 3강" && all("#quiz-src .js-made-src").map(b => b.textContent).join() === "2강,3강", text("quiz-src"));
  check("quiz: the choosers show what it was made with, both rows alike", ["quiz-n", "quiz-n-new"].every(id => $(id).value === "10") && ["quiz-level", "quiz-level-new"].every(id => $(id).value === "hard") && ["quiz-type", "quiz-type-new"].every(id => $(id).value === "mixed"));
  const items = (await S.rec(ID(1))).quiz.items, other = items.findIndex(x => x.from === 1 && !x.type);
  const card = i => all("#quiz-list .quizcard")[i];
  const own = items.findIndex(x => !x.from && !x.type); card(own).querySelector(".js-quiz-choice").click();
  check("quiz: a question from this record plays here as before", /^이 부분 듣기 \(/.test(card(own).querySelector(".js-quiz-seek").textContent) && !/기록에서 낸/.test(card(own).textContent));
  card(other).querySelector(".js-quiz-choice").click();
  check("quiz: a question from another record says so", /‘2강’ 기록에서 낸 문제예요/.test(card(other).textContent) && /^그 기록에서 듣기 \(/.test(card(other).querySelector(".js-quiz-seek").textContent), card(other).textContent);
  $("btn-export").click(); all("#menu .mitem.sub").filter(b => b.textContent === "글 받기")[0].click(); $("btn-save-quiz").click(); await until(() => P.st.saved.length === 1);
  const txt = await new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(P.st.saved[0].blob); });
  check("quiz: the text file names the records and where each answer is", /읽은 기록: 1강, 2강, 3강/.test(txt) && /\[‘2강’ \d\d:\d\d\]/.test(txt) && /\[\d\d:\d\d\]/.test(txt), txt.slice(-300));
  card(other).querySelector(".js-quiz-seek").click();
  check("quiz: and opens that record at that place", await until(() => $("rec-title").value === "2강", 5000));
  $("tab-quiz").click(); check("quiz: the other record has none of its own", vis("quiz-empty") && !vis("quiz-main"));
  await w.sorigul.openRecord(ID(1)); await until(() => $("rec-title").value === "1강"); $("tab-quiz").click(); all("#quiz-src .js-made-src")[1].click();
  check("quiz: the name of a record opens it", await until(() => $("rec-title").value === "3강", 5000));

  // ================================================================ 난이도와 문제 수 (기록 하나)
  $("tab-quiz").click(); change("quiz-level", "easy"); change("quiz-n", "20");
  check("quiz tab: twenty from a short recording may come out fewer, said beforehand", /20문제보다 적게/.test(text("quiz-make-note")), text("quiz-make-note"));
  $("btn-quiz-make").click();
  check("quiz tab: count and level go with the request", await until(() => urls.length === 2, 4000) && ["n", "level", "with"].map(k => urls[1].get(k)).join() === "20,easy,", urls.slice(-1).map(String));
  await until(() => vis("quiz-main"), 60000); await idle();
  check("quiz tab: made from this record alone, no line about others", !vis("quiz-src") && $("quiz-level-new").value === "easy");
  change("quiz-level-new", "normal"); change("quiz-n-new", "5"); check("quiz tab: 새로 만들기 has the same choosers", $("quiz-level").value === "normal" && $("quiz-n").value === "5");

  // ================================================================ 이미 있는 퀴즈
  make("make-quiz"); choose(1, 2); $("pick-ok").click();
  check("already there: shown first, replaced only when pressed", await until(() => /‘1강’ 기록에 이미 만든 퀴즈가 있어요/.test(text("toast-text")), 5000) && text("toast-btn") === "새것으로 바꾸기" && urls.length === 2 && vis("quiz-main"), text("toast-text"));
  $("toast-btn").click();
  check("already there: then it starts with the chosen records", await until(() => urls.length === 3, 4000) && urls[2].get("with") === ID(2) && urls[2].get("level") === null, urls.slice(-1).map(String));
  await until(async () => ((await S.rec(ID(1))).quiz.sources || []).length === 2, 60000); await idle();
  w.confirm = () => true; $("btn-quiz-new").click();
  // 새로 만들기는 같은 기록들로 (묻는 창이 화면 안의 것으로 바뀌어도 그 단추를 눌러 준다)
  await until(() => urls.length === 4 || (all(".modal:not(.hidden) .primary").slice(-1).forEach(b => b.click()), false), 4000);
  check("new quiz: reads the same records again", urls.length === 4 && urls[3].get("with") === ID(2), urls.slice(-1).map(String));
  await idle();

  // ================================================================ 기록 목록에서 골라서 → 슬라이드
  w.sorigul.home(); $("nav-records").click(); await until(() => vis("view-records") && all("#rec-rows tr").length === 8, 5000);
  $("btn-select").click();
  check("list: 만들기 waits for a choice", vis("sel-make") && $("sel-make").disabled);
  [3, 2, 5].forEach(n => { const tr = all("#rec-rows tr").filter(x => x.getAttribute("data-id") === ID(n))[0]; tr.querySelector("input.selbox").click(); });
  $("sel-make").click();
  check("list: 만들기 offers a quiz and slides", !$("sel-make").disabled && all("#menu .mitem").map(b => b.textContent).join() === "퀴즈 만들기,슬라이드 초안 만들기" && /고른 기록 3개로/.test(text("menu")));
  $("sel-make-slides").click();
  check("list: the chooser opens with them chosen, on top", vis("dlg-pick") && text("pick-title") === "슬라이드 초안 만들기" && all("#pick-rows li").slice(0, 3).every(li => li.querySelector("input").checked) && all("#pick-rows input:checked").length === 3 && /‘2강’ 기록의 슬라이드 탭/.test(d.querySelector(".js-made-note").textContent));
  choose(6); check("slides: title and closing slides are counted off", $("pick-ok").disabled && text("pick-count") === "5장으로는 기록을 3개까지 고를 수 있어요.", text("pick-count"));
  choose(6); $("pick-ok").click();
  check("slides: start on the oldest record, with speaker notes", await until(() => urls.length === 5, 5000) && ["id", "kinds", "n", "notes", "with"].map(k => urls[4].get(k)).join("|") === ID(2) + "|slides|5|1|" + ID(3) + "," + ID(5), urls.slice(-1).map(String));
  check("slides: made", await until(() => vis("slides-main") && all("#slides-list .slidecard").length === 5, 60000)); await idle();
  check("slides: says which records", text("slides-src") === "기록 3개로 만들었어요: 2강, 3강, 5강" && !/바탕으로/.test(text("slides-count")), text("slides-src"));
  const notes = () => all("#slides-list .slidecard").map(c => (c.querySelector(".slidenotes") || { textContent: "" }).textContent);
  check("slides: what to say stands under every slide", notes().every(t => /^말할 내용./.test(t)) && /다룰 내용: /.test(notes()[0]) && all(".slide .slidenotes").length === 0, notes());
  all(".js-slide-edit")[1].click();
  const said = $("slide-notes-1").value; $("slide-notes-1").value = "고친 말\n둘째 줄"; d.querySelector(".js-slide-save").click();
  check("slides: notes can be edited, the others stay", said.length > 10 && await until(() => /고친 말\n둘째 줄/.test(notes()[1]), 4000) && /^말할 내용./.test(notes()[2]) && (await S.rec(ID(2))).slides.items[1].notes === "고친 말\n둘째 줄", notes()[1]);
  $("btn-export").click(); all("#menu .mitem.sub").filter(b => b.textContent === "문서로 받기")[0].click(); $("btn-pptx-slides").click();
  const pptx = await until(() => P.st.saved.length === 2, 4000) && Buffer.from(await new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsArrayBuffer(P.st.saved[1].blob); }));
  check("slides: the slide file has the speaker notes", P.st.saved[1].name === "2강_슬라이드.pptx" && pptx.includes("ppt/notesSlides/notesSlide2.xml"));

  // ================================================================ 읽은 기록이 없어졌을 때, 거절
  await S.post("/api/record/delete?id=" + ID(3));
  await w.sorigul.openRecord(ID(2)); await until(() => /지금은 없는/.test(text("slides-src")) || ($("tab-slides").click(), false), 4000);
  check("a record that is gone is named but has no link", text("slides-src") === "기록 3개로 만들었어요: 2강, 3강 (지금은 없는 기록), 5강" && all("#slides-src .js-made-src").map(b => b.textContent).join() === "5강", text("slides-src"));
  make("make-quiz"); choose(4, 5); $("pick-ok").click();
  check("too short a record is named in the refusal", await until(() => vis("ai-error") && /‘짧은 것’ 기록은 글이 너무 짧아요/.test(text("ai-error")), 5000), text("ai-error"));
  S.end();
})().catch(e => { console.log("FAIL crashed -> " + (e && e.stack || e)); process.exit(1); });
