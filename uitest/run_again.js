// 다시 받아쓰기의 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama, 준비된 것처럼 꾸민 말한 사람 나누기):
// 단추가 있는 기록과 없는 기록, 창의 기본값과 알리는 말, 보내는 요청, 진행 화면과 멈추기, 예전 글로 만든 문서 표시, 이전 글로 되돌리기와 치우기, 끊긴 뒤의 홈 카드.
// 쓰는 법: node uitest/run_again.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-again)
const fs = require("fs");
const { sleep, until, wav, check, start, recMenu, openInfo } = require("./kit.js");

(async () => {
  const S = await start("run-again", { SORIGUL_FAKE_SPEAKERS: "ready", SORIGUL_FAKE_COHERE: "1" }, true);
  await S.post("/api/folders", { folders: ["회사"] });
  await S.post("/api/vocab", { words: ["달빛보드"] });
  const LONG = wav(100), rid = await S.make("화분 회의", LONG, { lang: "ko", folder: "회사" });
  let rec = await S.rec(rid);
  const mine = rec.script.replace("시험 문장 1번입니다.", "분갈이는 봄에 합니다.");
  await S.post("/api/record/save?id=" + rid, { title: "화분 고르기", memo: "흙은 따로", star: true, script: mine });
  await S.post("/api/ai/start?id=" + rid + "&kinds=summary,minutes&model=gemma3:4b");
  await until(async () => (await S.get("/api/state")).ai_job.status === "done", 60000);
  await S.post("/api/ai/reset");
  await S.post("/api/settings", { keep_audio: false });
  const bare = await S.make("소리 없는 회의", wav(8));
  let P = await S.open();
  const stale = () => P.vis("doc-stale"), first = () => P.text("script-rows");
  // 다시 받아쓰기는 기록의 ⋯ 메뉴에, 그에 딸린 알림(소리가 없다, 이전 글이 있다)은 거기서 여는 기록 정보에 있다. 둘 다 본 뒤에 메뉴를 닫는다
  const inMenu = id => { const b = recMenu(P.d, id), on = !!b && P.$("menu").contains(b) && P.vis(b); P.$("btn-rec-more").click(); return on; }, inInfo = id => openInfo(P.d).contains(P.$(id)) && P.vis(id);
  const again = () => recMenu(P.d, "btn-again").click(), dot = () => P.$("btn-rec-more").classList.contains("on");

  // ================================================================ 단추가 있는 곳과 없는 곳
  await P.w.sorigul.openRecord(bare);
  check("no sound: no button, one line says why and how to keep the sound", !inMenu("btn-again") && inInfo("again-none") && /녹음 파일을 보관하지 않은 기록이라 다시 받아쓸 수 없어요\. 다음 녹음부터는 설정에서 ‘녹음 파일도 함께 보관하기’/.test(P.text("again-none")) && P.vis("btn-again-keep"), P.text("again-none"));
  P.$("btn-again-keep").click();
  check("no sound: the button there opens the settings", P.vis("dlg-settings") && P.vis("set-keep-audio"));
  P.flip("set-keep-audio", true); P.$("set-done").click();
  await until(async () => (await S.get("/api/settings")).keep_audio === true);
  await P.w.sorigul.openRecord(bare);
  check("no sound: with keeping switched on, only the reason is left", inInfo("again-none") && !P.vis("btn-again-keep") && P.text("again-none").trim() === "녹음 파일을 보관하지 않은 기록이라 다시 받아쓸 수 없어요. 설정 열기", P.text("again-none"));
  const doc = await S.post("/api/doc/start", { name: "안내문", filename: "안내문.txt", pages: [{ n: 1, text: "봄에는 분갈이를 합니다. 흙은 넉넉히 준비합니다." }], auto: "none" });
  await P.w.sorigul.openRecord(doc.id);
  check("document: neither the button nor the line", !inMenu("btn-again") && !inInfo("again-none"));
  await P.w.sorigul.openRecord(rid);
  check("kept sound: the button, nothing to go back to yet", inMenu("btn-again") && !inInfo("again-none") && !inInfo("prev-note") && !stale() && !dot() && inMenu("rec-prev") === false);

  // ================================================================ 창
  await until(() => P.w.sorigul && P.vis("ai-ready"), 8000);
  again();
  check("dialog: starts from how the record was made", P.vis("dlg-again") && P.$("again-lang").value === "ko" && P.$("again-quality").value === "fast" && !P.$("again-spk").checked && !P.$("again-vocab").checked && !P.$("again-level").checked);
  const told = P.text("again-what");
  check("dialog: says what is replaced, what stays, and that it can be undone", /받아쓴 글과 말한 사람 표시를 새것으로/.test(told) && /직접 고친 곳/.test(told) && /제목, 날짜, 폴더, 중요 표시, 참석자, 메모는 그대로/.test(told) && /책갈피/.test(told) && /요약·회의록·할 일은 지우지 않아요/.test(told) && /되돌릴 수 있게 남겨 둬요/.test(told), told);
  check("dialog: the same languages and engines as a new transcription", P.$("again-lang").options.length === P.$("lang").options.length && Array.from(P.$("again-quality").options).map(o => o.value).join() === "accurate,fast,cohere");
  P.set("again-quality", "cohere"); P.set("again-lang", "th");
  check("dialog: an engine that does not know the language is changed with a note", P.$("again-quality").value === "accurate" && P.vis("again-lang-note") && /태국어를 알아듣지 못해서/.test(P.text("again-lang-note")));
  P.set("again-lang", "en"); P.set("again-quality", "accurate");
  P.flip("again-spk", true);
  check("dialog: the number of speakers shows with the switch", P.vis("again-spk-count-row") && !P.vis("again-lang-note"));
  P.$("again-spk-count").value = "2"; P.flip("again-vocab", true); P.flip("again-level", true);
  P.type("memo", "흙은 따로 산다");      // 아직 저장하지 않은 메모
  P.$("again-go").click();
  check("start: only the choices are sent, without the sound", await until(() => P.st.starts.length === 1) && (q => q.get("again") === rid && q.get("lang") === "en" && q.get("quality") === "accurate" && q.get("speakers") === "2" && q.get("vocab") === "1" && q.get("level") === "1" && q.get("auto") === "none")(P.st.starts[0]) &&
    P.st.posts.filter(x => x[0] === "/api/start")[0][1] === "", String(P.st.starts[0]));
  check("start: unsaved changes are saved first", P.st.posts.map(x => x[0]).indexOf("/api/record/save") < P.st.posts.map(x => x[0]).indexOf("/api/start") && P.st.posts.some(x => x[0] === "/api/record/save"));

  // ================================================================ 진행 화면과 멈추기
  // 처음 쓰는 방식이면 모델(흉내지만 1.5GB 를 정말로 적는다)을 먼저 받는다. 디스크가 느리면 오래 걸리므로 시간을 정하지 않고 서버가 받아쓰기 시작할 때까지 기다리되, 그동안에도 진행 화면이 무엇을 하는지 보이고 있어야 한다
  const steps = []; let away = !await until(() => P.vis("view-run"), 2000);
  await until(async () => { if (!P.vis("view-run")) away = true; const t = P.text("run-status"); if (steps[steps.length - 1] !== t) steps.push(t); return ["transcribing", "done", "error"].includes((await S.get("/api/state")).job.status); }, 180000);
  check("run: the progress screen is there from the start, and says what it does", !away && steps.length > 0 && steps.every(t => /^(파일을 올리는|준비하는|음성 인식 모델을 (내려받는|불러오는)|녹음을 읽는|받아쓰는) 중…/.test(t)), steps);
  check("run: the usual progress screen, with a word about the record", await until(() => P.vis("view-run") && /받아쓰는 중/.test(P.text("run-status"))) && /화분 고르기/.test(P.text("run-sub")) && P.vis("run-note") && /그만하면 지금 기록이 그대로 남아요/.test(P.text("run-note")), [P.text("run-sub"), P.text("run-note")]);
  const before = fs.readFileSync(S.recs + "/" + rid + ".json", "utf8");
  P.$("btn-cancel").click();
  check("cancel: back in the record, unchanged", await until(() => P.vis("view-rec") && /멈췄어요\. 기록은 그대로/.test(P.text("toast-text")), 8000) && /분갈이는 봄에/.test(first()) && !inInfo("prev-note") && fs.readFileSync(S.recs + "/" + rid + ".json", "utf8") === before, P.text("toast-text"));

  // ================================================================ 끝까지
  again();
  P.set("again-lang", "en"); P.set("again-quality", "accurate"); P.flip("again-spk", true); P.$("again-spk-count").value = "2";
  P.$("again-go").click();
  check("done: the same record opens with the new script", await until(() => P.vis("view-rec") && inInfo("prev-note"), 30000) && !/분갈이/.test(first()) && P.d.querySelectorAll("#script-rows button.spk").length > 1 && (await S.get("/api/records")).records.length === 3);
  check("done: title, folder, star and memo are as they were", P.$("rec-title").value === "화분 고르기" && P.$("rec-folder").value === "회사" && recMenu(P.d, "rec-star").textContent === "중요 표시 끄기" && P.$("memo").value === "흙은 따로 산다", P.$("memo").value);
  check("done: says so, with the new language", /^다시 받아썼어요 · /.test(P.text("saved-note")) && /녹음에 나오는 말: 영어/.test(P.text("rec-sub")), [P.text("saved-note"), P.text("rec-sub")]);
  check("done: the ⋯ button says there is something to see, and so does its 기록 정보", dot() && /살펴볼 것이 있어요/.test(P.$("btn-rec-more").getAttribute("aria-label")) && recMenu(P.d, "btn-rec-info").classList.contains("look"));
  check("done: the ⋯ menu offers the old script too", recMenu(P.d, "rec-prev").textContent === "이전 받아쓴 글로 되돌리기"); P.$("btn-rec-more").click();
  check("done: the note offers the old script", /다시 받아쓴 글이에요\. 이전에 받아쓴 글\(기본\(빠르게\)\)도 남겨 두었어요\./.test(P.text("prev-note")) && P.text("btn-prev-undo") === "이전 받아쓴 글로 되돌리기", P.text("prev-note"));
  check("done: the summary is still there and marked", stale() && P.vis("btn-doc-stale") && !!P.text("doc-view").trim() && /다른 받아쓴 글로 만들었어요/.test(P.text("doc-stale")));
  P.w.sorigul.setDocTab("tasks");
  check("done: a tab with nothing made is not marked", !stale());
  P.w.sorigul.setDocTab("minutes");
  check("done: the minutes are marked too", stale());
  P.w.sorigul.setDocTab("summary");
  await until(() => !P.$("btn-make").disabled, 8000);
  P.$("btn-doc-stale").click();
  check("remake: making it again from there clears the mark", await until(() => P.st.posts.some(x => x[0] === "/api/ai/start")) && await until(() => !P.vis("ai-run") && P.vis("ai-ready") && !stale(), 40000));
  P.w.sorigul.setDocTab("minutes");
  check("remake: the other one keeps its mark", stale());

  // ================================================================ 되돌리기와 치우기
  P.$("btn-prev-undo").click();
  check("undo: the hand-corrected script is back", await until(() => /분갈이는 봄에/.test(first())) && (await S.rec(rid)).script === mine && P.d.querySelectorAll("#script-rows button.spk").length === 0);
  check("undo: stays on the same tab, whose text is no longer old", P.$("tab-minutes").getAttribute("aria-selected") === "true" && !stale());
  check("undo: the note turns round", /이전에 받아쓴 글로 되돌렸어요\. 다시 받아쓴 글\(기본\(정확하게\), 영어\)도 남겨/.test(P.text("prev-note")) && P.text("btn-prev-undo") === "다시 받아쓴 글로 바꾸기", P.text("prev-note"));
  check("undo: the ⋯ menu turns round with it", recMenu(P.d, "rec-prev").textContent === "다시 받아쓴 글로 바꾸기");
  recMenu(P.d, "rec-prev").click();
  check("undo: and back again, from that menu", await until(() => !/분갈이/.test(first()) && P.text("btn-prev-undo") === "이전 받아쓴 글로 되돌리기"));
  inInfo("btn-prev-drop"); P.$("btn-prev-drop").click();
  check("drop: asks once more in the line itself, not in a pop-up", P.vis("btn-prev-drop-ok") && P.d.activeElement === P.$("btn-prev-drop-no") && /다시 찾을 수 없어요/.test(P.text("prev-note")), [P.vis("rec-info"), P.d.activeElement.id, P.text("prev-note")]);
  P.$("btn-prev-drop-no").click();
  check("drop: 그대로 두기 leaves it", P.vis("btn-prev-undo") && !!(await S.rec(rid)).prev);
  P.$("btn-prev-drop").click(); P.$("btn-prev-drop-ok").click();
  check("drop: gone", await until(() => !inInfo("prev-note") && !dot()) && (await S.rec(rid)).prev === null);
  again();
  check("again: the dialog now starts from the last run", P.$("again-lang").value === "en" && P.$("again-quality").value === "accurate" && P.$("again-spk").checked);
  P.$("again-cancel").click();

  // ================================================================ 시작하지 못할 때
  await S.post("/api/ai/start?id=" + rid + "&kinds=tasks&model=gemma3:4b");
  again(); P.$("again-go").click();
  check("busy: refused with the reason in the dialog", await until(() => P.vis("dlg-again") && P.vis("again-error") && /AI가 글을 만드는 중/.test(P.text("again-error")), 8000), P.text("again-error"));
  P.$("again-cancel").click();
  await until(async () => { const j = (await S.get("/api/state")).ai_job; return !j || j.status === "done"; }, 40000);
  await until(() => P.vis("ai-ready") && !P.$("btn-make").disabled, 8000);
  const sound = S.recs + "/" + rid + ".wav";
  fs.renameSync(sound, sound + ".away");
  again(); P.$("again-go").click();
  check("lost sound: the server's answer is shown, the record opens again without the button", await until(() => P.vis("view-rec") && /보관한 녹음 파일이 없어서/.test(P.text("toast-text")), 8000) && !inMenu("btn-again") && inInfo("again-none") && !P.vis("dlg-again"), P.text("toast-text"));
  fs.renameSync(sound + ".away", sound);

  // ================================================================ 받아쓰다 꺼졌을 때
  P.w.sorigul.home(); await sleep(100);
  await P.w.sorigul.openRecord(rid);
  again(); P.set("again-lang", "ja"); P.$("again-go").click();
  await until(async () => (await S.get("/api/state")).job.status === "transcribing", 8000);
  const keep = P.close();
  await S.down(); await S.up();
  P = await S.open({ keep });
  check("cut off: home offers it, saying the record is safe", await until(() => P.vis("unfinished") && /화분 고르기/.test(P.text("unfinished-list"))) && /다시 받아쓰던 기록이에요\. 원래 글은 그대로 있어요/.test(P.text("unfinished-list")), P.text("unfinished-list"));
  P.d.querySelector("#unfinished-list button.primary").click();
  check("cut off: goes on to the end with the same choices", await until(() => P.vis("view-rec") && inInfo("prev-note"), 30000) && /일본어/.test(P.text("rec-sub")) && P.$("rec-title").value === "화분 고르기", P.text("rec-sub"));
  await S.post("/api/start?again=" + rid);
  await until(async () => (await S.get("/api/state")).job.status === "transcribing", 8000);
  P.close(); await S.down(); await S.up();
  P = await S.open();
  await until(() => P.vis("unfinished"));
  P.d.querySelectorAll("#unfinished-list button")[1].click();
  check("cut off: giving it up asks nothing, the record is as it was", await until(() => !P.vis("unfinished")) && P.st.confirms.length === 0 && (await S.rec(rid)).lang === "ja" && fs.existsSync(sound));
  P.close();
  S.end();
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); process.exit(1); });
