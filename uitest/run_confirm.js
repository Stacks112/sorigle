// '정말 할까요?' 묻기 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama): 브라우저의 confirm 창 대신, 되돌릴 수 있는 일은 묻지 않고 하고
// 알림의 되돌리기를 주며, 되돌릴 수 없는 일은 소리글의 창(#dlg-sure)으로 묻는다. 창 자체(글자판, 초점, 두 번 누르기)도 본다.
// 기능마다의 물음은 그 기능의 시험에도 있다 (run_people, run_events, run_export, run_trans, run_quiz, run_slides, run_rewrite, run_ask, run_askall, run_unfinished, run3).
// 이름과 글은 모두 지어낸 것이다. 쓰는 법: node uitest/run_confirm.js
const fs = require("fs");
const { sleep, until, wav, check, start } = require("./kit.js");

const [A, B, C, D] = ["1", "2", "3", "4"].map(n => "20261226-09000" + n + "-aaaaaa");
const record = (id, title, more) => Object.assign({ id, title, filename: "가.m4a", created: 1000 + Number(id.slice(9, 15)), date: "2026-12-26", people: "", duration: 60,
  script: "[00:00] 화분을 창가로 옮기기로 했어요.\n\n[00:30] 물은 월요일에 줘요.", segments: [{ start: 0, end: 5, text: "화분을 창가로 옮기기로 했어요." }, { start: 30, end: 35, text: "물은 월요일에 줘요." }],
  docs: { summary: { text: "- 화분은 창가로" } }, folder: "", star: false, memo: "", audio: "" }, more);

(async () => {
  const S = await start("run-confirm", {}, true);
  const put = r => fs.writeFileSync(S.recs + "/" + r.id + ".json", JSON.stringify(r));
  await S.post("/api/settings", { ai_title: false });
  await S.post("/api/folders", { folders: ["화분", "장터", "잡동사니"] });
  [record(A, "창가 회의", { folder: "장터" }), record(B, "물 주기"), record(C, "장터 자리", { folder: "장터" }), record(D, "비 오는 날")].forEach(put);
  await S.post("/api/people/save", { name: "이하늘" });

  const P = await S.open({ byHand: true }), { w, d, $, vis } = P, list = async () => (await S.get("/api/records")).records;
  const key = (k, more) => (d.activeElement || d.body).dispatchEvent(new w.KeyboardEvent("keydown", Object.assign({ key: k, bubbles: true, cancelable: true }, more)));
  const asks = () => vis("dlg-sure") ? $("sure-title").textContent + " / " + $("sure-text").textContent + " / " + $("sure-yes").textContent + " / " + $("sure-no").textContent : "";
  const page = d.querySelectorAll("script"), code = Array.from(page).map(s => s.textContent).join("\n");
  check("the page calls no confirm() or alert() of the browser", !/(^|[^\w.$])(?:window\.)?(?:confirm|alert)\s*\(/m.test(code.replace(/^\s*\/\/.*$/gm, "")), (code.match(/.*[^\w.$](?:confirm|alert)\s*\(.*/) || [])[0]);
  w.confirm = w.alert = t => { throw new Error("browser dialog: " + t); };

  // ---- 되돌릴 수 있는 일: 묻지 않는다
  w.sorigul.records(); await until(() => d.querySelectorAll("#rec-rows tr").length === 4);
  const menu = (btn, text) => { btn.click(); Array.from(d.querySelectorAll("#menu .mitem")).find(b => b.textContent === text).click(); };
  const rowMenu = (id, text) => menu(d.querySelector('#rec-rows [data-id="' + id + '"] td:last-child button'), text);
  rowMenu(B, "지우기");
  check("record: moved to the trash without a question", await until(async () => (await list()).length === 3) && !vis("dlg-sure"));
  check("record: the notice offers a way back", await until(() => /‘물 주기’ 기록을 휴지통으로 옮겼어요. 30일 동안 되살릴 수 있어요/.test(P.text("toast-text")) && vis("toast-btn")), P.text("toast-text"));
  $("toast-btn").click();
  check("record: back again", await until(async () => (await list()).length === 4 && d.querySelectorAll("#rec-rows tr").length === 4));

  const folderNames = () => Array.from(d.querySelectorAll("#folder-list .pick .nm")).map(x => x.textContent).join();
  const folderMenu = (name, text) => menu(Array.from(d.querySelectorAll("#folder-list .more")).find(b => b.getAttribute("aria-label").startsWith(name)), text);
  const folderOf = async () => Object.fromEntries((await list()).map(r => [r.id, r.folder]));
  folderMenu("장터", "폴더 지우기");
  check("folder: deleted without a question", await until(async () => (await S.get("/api/folders")).folders.join() === "화분,잡동사니") && !vis("dlg-sure") && await until(() => folderNames() === "화분,잡동사니"), folderNames());
  check("folder: the notice says what happened to its records", /‘장터’ 폴더를 지웠어요. 안에 있던 기록 2개는 폴더 없이 남아 있어요/.test(P.text("toast-text")) && P.text("toast-btn") === "되돌리기" && (await folderOf())[A] === "", P.text("toast-text"));
  await S.post("/api/record/save?id=" + C, { folder: "화분" });       // 그사이 한 기록은 다른 폴더로 옮겼다
  w.sorigul.records(); await until(() => /^1$/.test(d.querySelector("#folder-list .n").textContent));
  $("toast-btn").click();
  check("folder: undo puts it back in its place, with its records", await until(async () => (await folderOf())[A] === "장터") && (await S.get("/api/folders")).folders.join() === "화분,장터,잡동사니" && await until(() => folderNames() === "화분,장터,잡동사니"), folderNames());
  check("folder: a record moved meanwhile stays where it is", (await folderOf())[C] === "화분" && await until(() => /‘장터’ 폴더를 되돌렸어요/.test(P.text("toast-text"))), [await folderOf(), P.text("toast-text")]);
  folderMenu("잡동사니", "폴더 지우기");
  check("folder: an empty one says nothing about records", await until(() => P.text("toast-text") === "‘잡동사니’ 폴더를 지웠어요."), P.text("toast-text"));

  // ---- 되돌릴 수 없는 일: 소리글의 창으로 묻는다
  rowMenu(D, "지우기"); await until(async () => (await list()).length === 3);
  Array.from($("fixed-filters").querySelectorAll(".pick")).find(b => /휴지통/.test(b.textContent)).click();
  await until(() => $("trash-list").children.length === 1);
  const gone = () => $("trash-list").querySelector('[data-id="' + D + '"]').querySelectorAll("button")[1];
  gone().focus(); gone().click();
  check("question: in plain words, with what is lost", /^완전히 지울까요\? \/ ‘비 오는 날’ 기록의 글과 보관한 녹음 파일이 함께 지워지고, 되살릴 수 없어요. \/ 완전히 지우기 \/ 취소$/.test(asks()), asks());
  const box = $("dlg-sure");
  check("question: read out as a question", box.getAttribute("role") === "alertdialog" && box.getAttribute("aria-modal") === "true" && box.getAttribute("aria-labelledby") === "sure-title" && box.getAttribute("aria-describedby") === "sure-text");
  await sleep(30); check("question: ‘취소’ has the focus, so Enter does no harm", d.activeElement === $("sure-no"), d.activeElement && d.activeElement.id);
  key("Escape");
  check("question: Esc means no, and the focus goes back", !vis("dlg-sure") && d.activeElement === gone(), d.activeElement && d.activeElement.outerHTML.slice(0, 80));
  gone().click(); $("sure-close").click(); gone().click(); $("sure-no").click(); await sleep(200);
  check("question: so do × and ‘취소’", !vis("dlg-sure") && (await S.get("/api/trash")).records.length === 1);
  const posts = P.st.posts.length;
  gone().click(); $("sure-yes").click(); $("sure-yes").click();
  check("question: yes does it, once", await until(async () => (await S.get("/api/trash")).records.length === 0) && P.st.posts.slice(posts).filter(x => x[0] === "/api/record/delete").length === 1);

  // ---- 글 새로 만들기: 있던 글을 덮는다
  await w.sorigul.openRecord(A); w.sorigul.setDocTab("summary");
  await until(() => vis("ai-ready") && !$("btn-make").disabled, 15000);
  $("btn-make").click();
  check("make again: asks, naming what is replaced", /글을 새로 만들까요\?.*요약/.test(asks()), asks());
  check("make again: says nothing about edits when there are none", !/고친/.test(asks()), asks());
  $("sure-no").click(); $("btn-doc-edit").click(); P.type("doc", "- 화분은 창가로"); $("btn-doc-edit").click(); $("btn-make").click();
  check("make again: says that what was edited by hand goes too", /직접 고친 내용도 사라져요\./.test(asks()), asks());
  $("sure-no").click(); await sleep(200);
  check("make again: no keeps the summary", !vis("ai-run") && (await S.rec(A)).docs.summary.text === "- 화분은 창가로");
  // 묻는 사이에 다른 기록이 열리면 그 기록에 하지 않는다
  $("btn-make").click(); await w.sorigul.openRecord(B); $("sure-yes").click(); await sleep(300);
  check("make again: a question about one record is never answered for another", !vis("ai-run") && (await S.rec(B)).docs.summary.text === "- 화분은 창가로" && !(await S.get("/api/state")).ai_job);
  await w.sorigul.openRecord(A); w.sorigul.setDocTab("summary"); await until(() => vis("ai-ready") && !$("btn-make").disabled, 8000);
  $("btn-make").click(); $("sure-yes").click();
  check("make again: yes makes it", await until(async () => (await S.rec(A)).docs.summary.text !== "- 화분은 창가로", 20000));
  await until(() => vis("ai-ready"), 10000);

  // ---- 사람, 목소리
  $("nav-people").click(); await until(() => $("people-rows").children.length === 1);
  $("people-rows").querySelectorAll("button")[1].click();
  check("person: asks above the open window", vis("dlg-people") && /^사람 목록에서 지울까요\? \/ ‘이하늘’을\(를\).*이름은 그대로 남아요/.test(asks()), asks());
  key("Escape");
  check("person: Esc closes only the question", !vis("dlg-sure") && vis("dlg-people") && (await S.get("/api/people")).people.length === 1);
  $("people-rows").querySelectorAll("button")[1].click(); $("sure-yes").click();
  check("person: yes deletes", await until(async () => (await S.get("/api/people")).people.length === 0));
  $("people-done").click();

  fs.writeFileSync(S.recs + "/_voices.json", JSON.stringify({ voices: ["김하나", "최바람"].map((name, i) => ({ name, model: "m", vec: Array.from({ length: 8 }, (_, k) => (k === i ? 1 : 0.1)), count: 1, updated: 1, recs: [] })) }));
  w.sorigul.openSettings(); const voices = async () => (await S.get("/api/voices")).voices.length;
  await until(() => !$("btn-voices-clear").classList.contains("hidden"), 5000);
  $("btn-voices-clear").click();
  check("voices: clearing all asks", /^기억한 목소리를 모두 지울까요\?.*되돌릴 수 없어요/.test(asks()), asks());
  $("sure-no").click(); await sleep(150); check("voices: no keeps them", await voices() === 2);
  $("btn-voices-clear").click(); $("sure-yes").click();
  check("voices: yes clears them", await until(async () => await voices() === 0));
  $("set-done").click();
  P.close();

  // ---- 녹음하는 중에 다른 화면으로
  const R = await S.open({ byHand: true }), track = { stop() {}, addEventListener() {}, kind: "audio" };
  Object.defineProperty(R.w.navigator, "mediaDevices", { configurable: true, value: { getUserMedia: () => Promise.resolve({ getTracks: () => [track], getAudioTracks: () => [track] }) } });
  R.w.MediaRecorder = class { constructor() { this.state = "inactive"; } static isTypeSupported() { return true; } start() { this.state = "recording"; } stop() { this.state = "inactive"; setTimeout(() => { this.ondataavailable({ data: new R.w.Blob([wav(1)]) }); this.onstop(); }, 10); } };
  const rec = async () => { R.w.sorigul.openRecorder(); if (!R.$("btn-rec-start").classList.contains("hidden")) R.$("btn-rec-start").click(); return until(() => !R.$("btn-rec-stop").disabled); };
  await rec(); R.$("nav-records").click();
  check("recording: leaving asks, and nothing has moved yet", R.vis("dlg-sure") && R.vis("view-recorder") && R.text("sure-title") === "녹음을 그만둘까요?" && R.text("sure-no") === "계속 녹음하기" && !R.$("btn-rec-stop").disabled);
  R.$("sure-no").click(); check("recording: no goes on recording", R.vis("view-recorder") && !R.$("btn-rec-stop").disabled && R.st.starts.length === 0);
  R.$("nav-records").click(); R.$("sure-yes").click();
  check("recording: yes goes where it was going, with the list loaded", R.vis("view-records") && await until(() => R.d.querySelectorAll("#rec-rows tr").length === 3), R.d.querySelectorAll("#rec-rows tr").length);
  await sleep(60);       // 녹음기가 멈췄다고 알릴 때까지 (흉내 낸 녹음기는 10ms 뒤에 알린다)
  await rec(); R.w.sorigul.openRecord(B); await until(() => R.vis("dlg-sure")); R.$("sure-yes").click();
  check("recording: opening a record from there opens that record", await until(() => R.vis("view-rec") && R.$("rec-title").value === "물 주기"));
  await sleep(200); check("recording: what was dropped is not transcribed", R.st.starts.length === 0, R.st.starts.map(String));
  R.close();
  S.end();
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); process.exit(1); });
