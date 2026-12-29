// 차분한 화면의 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama): ⓘ 설명(열기, 닫기, 글이 그대로 남는지), 기록 정보, 스크립트의 찾기·보기 설정·⋯ 메뉴,
// 사람 칩, 재생 막대와 단추, 만들기 설정과 만든 글의 ⋯ 메뉴, 글이 없을 때의 화면, 클라우드로 나간다는 알림이 늘 보이는지. 이름과 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_calm.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-calm)
const fs = require("fs");
const { sleep, until, wav, check, start, openPart, recMenu, openInfo, tipText } = require("./kit.js");
const A = "20261226-100000-aaaaaa", B = "20261226-110000-bbbbbb", C = "20261226-120000-cccccc";

(async () => {
  const S = await start("run-calm", { SORIGUL_FAKE_SPEAKERS: "ready" }, true);
  // 두 사람이 말한 기록(소리 있음), 사람도 소리도 없는 기록, 요약이 있는 기록
  const lines = [[0, 6, "꽃집 앞 화분 자리를 정해요.", 1], [8, 12, "꽃집 화분은 이름표와 문 옆이 좋겠어요.", 2], [14, 18, "그럼 화분과 이름표를 문 옆에 둘게요.", 1], [20, 30, "꽃집 화분 이름표도 만들어요.", 2]];
  const put = (id, o) => fs.writeFileSync(S.recs + "/" + id + ".json", JSON.stringify(Object.assign({ id, title: "화분 자리", filename: "꽃집.wav", created: Date.now() / 1000, date: "2026-12-26", people: "", duration: 30, segments: [], docs: {}, script: "" }, o)));
  fs.mkdirSync(S.recs, { recursive: true });
  put(A, { audio: A + ".wav", segments: lines.map(x => ({ start: x[0], end: x[1], text: x[2], spk: x[3] })), spk_names: { 1: "이하늘" }, marks: [14],
    script: "[00:00] 이하늘: 꽃집 앞 화분 자리를 정해요.\n\n[00:08] 참석자 2: 꽃집 화분은 이름표와 문 옆이 좋겠어요.\n\n[00:14] 이하늘: 그럼 화분과 이름표를 문 옆에 둘게요.\n\n[00:20] 참석자 2: 꽃집 화분 이름표도 만들어요.\n" });
  fs.writeFileSync(S.recs + "/" + A + ".wav", wav(30));
  put(B, { title: "물 주는 날", segments: [{ start: 0, end: 4, text: "월요일에 물을 줘요." }], script: "[00:00] 월요일에 물을 줘요.\n" });
  put(C, { title: "이름표 만들기", segments: [{ start: 0, end: 4, text: "이름표는 나무로 해요." }], script: "[00:00] 이름표는 나무로 해요.\n", docs: { summary: { text: "## 한눈에 보기\n이름표는 나무로 만들어요. [00:00]\n", model: "gemma3:4b", created: 1 } } });

  const P = await S.open(), { w, d, $, vis } = P;
  const key = (k, at) => (at || d).dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  const down = e => e.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true }));
  const toast = () => P.text("toast-text"), menu = () => Array.from($("menu").querySelectorAll("button")), item = t => menu().find(b => b.textContent.includes(t));
  const shownIds = box => Array.from($(box).querySelectorAll("button, select, input")).filter(e => vis(e)).map(e => e.id).filter(Boolean);
  let clip = ""; Object.defineProperty(w.navigator, "clipboard", { value: { writeText: async t => { clip = t; } }, configurable: true });
  await until(() => vis("view-home") && w.sorigul);

  // ================================================================ ⓘ 설명
  const tips = () => Array.from(d.querySelectorAll(".tip"));
  check("tips: every explanation has its own button right before it, closed at first", tips().length > 40 && tips().every(t => t.previousElementSibling && t.previousElementSibling.classList.contains("tip-btn") && !vis(t)), tips().filter(t => !(t.previousElementSibling && t.previousElementSibling.classList.contains("tip-btn")) || vis(t)).map(t => t.id || t.textContent.slice(0, 40)));
  tips().forEach(t => t.previousElementSibling.dispatchEvent(new w.MouseEvent("mouseover", { bubbles: true })));
  check("tips: the button says what it explains, is a plain button and carries its words as a title", tips().every(t => { const b = t.previousElementSibling; return b.tagName === "BUTTON" && b.type === "button" && / 설명$/.test(b.getAttribute("aria-label")) && b.getAttribute("aria-expanded") === "false" && t.getAttribute("role") === "tooltip" && b.title === t.textContent; }),
    tips().filter(t => t.previousElementSibling.title !== t.textContent).map(t => [t.id, t.previousElementSibling.title, t.textContent]).slice(0, 2));
  check("tips: a button with nothing to explain is not shown", tips().every(t => !!t.textContent.trim() || t.previousElementSibling.classList.contains("hidden")), tips().filter(t => !t.textContent.trim() && !t.previousElementSibling.classList.contains("hidden")).map(t => t.id));
  const t0 = d.querySelector("#view-home .start-wrap .tip"), b0 = t0.previousElementSibling, words = t0.textContent;
  const open = () => vis(t0) && b0.getAttribute("aria-expanded") === "true", shut = () => !vis(t0) && b0.getAttribute("aria-expanded") === "false";
  check("tip: starts closed, its words are on the page already", shut() && words.length > 20);
  b0.click(); check("tip: a press shows the words", open() && t0.textContent === words);
  b0.click(); check("tip: a second press puts them away and keeps them", shut() && t0.textContent === words);
  b0.click(); down(d.body); check("tip: pressing anywhere else closes it", shut());
  b0.click(); down(t0); check("tip: pressing the words does not", open());
  key("Escape"); check("tip: Escape closes it and stays on the screen it was on", shut() && vis("view-home"));
  check("tip: pressing ⓘ on a card does not start the card", (() => { b0.click(); const ok = !vis("dlg-new") && open(); b0.click(); return ok; })());
  b0.dispatchEvent(new w.MouseEvent("mouseover", { bubbles: true })); check("tip: the pointer over it shows the same words as a title", b0.title === words);
  key("Tab"); b0.focus(); check("tip: reaching it with Tab shows the words", open());
  b0.click(); check("tip: Enter there leaves them up", open()); b0.click(); check("tip: Enter once more closes them", shut());
  $("nav-home").focus(); key("Tab"); b0.focus(); key("Tab"); $("nav-home").focus(); check("tip: Tab away closes it", shut());
  const all = Array.from(d.querySelectorAll("#view-home .tip")).filter(t => !t.previousElementSibling.classList.contains("hidden") && vis(t.parentNode));
  all[0].previousElementSibling.click(); all[1].previousElementSibling.click(); check("tip: only one is open at a time", !vis(all[0]) && vis(all[1])); key("Escape");
  // 창 안에서: Esc 는 설명만 닫는다
  $("nav-settings").click(); await until(() => vis("dlg-settings")); $("settab-stt").click();
  const st = Array.from(d.querySelectorAll("#dlg-settings .tip")).find(t => vis(t.parentNode) && !t.previousElementSibling.classList.contains("hidden"));
  st.previousElementSibling.click(); check("tip in a dialog: opens", vis(st)); key("Escape"); check("tip in a dialog: Escape closes the words, not the dialog", !vis(st) && vis("dlg-settings"));
  key("Escape"); check("tip in a dialog: the next Escape closes the dialog", !vis("dlg-settings"));

  // ================================================================ 기록 화면: 무엇이 보이고 무엇이 접혀 있나
  await w.sorigul.openRecord(A); await until(() => vis("view-rec") && d.querySelectorAll("#script-rows .srow").length === 4 && !$("script-kw").hidden && vis("ai-ready"), 20000);
  check("record: the form, menus and settings are all folded at first", ["rec-info", "script-view", "script-tools", "script-find", "doc-more", "doc-opts"].every(id => !vis(id)));
  check("record: above the script only the people and the frequent words", vis("rec-who") && !$("script-kw").hidden && $("rec-who").nextElementSibling === $("script-kw") && $("script-kw").nextElementSibling.classList.contains("pane-head") && $("rec-who").parentNode.firstElementChild === $("rec-who"));
  const head = $("script-title").parentNode;
  check("record: the script line holds its name and three picture buttons", $("script-title").textContent === "스크립트" && Array.from(head.querySelectorAll("button")).filter(vis).map(b => b.id).join() === "btn-script-find,btn-script-view,btn-script-more", Array.from(head.querySelectorAll("button")).filter(vis).map(b => b.id));
  check("record: picture buttons are named", ["btn-back", "btn-share", "btn-export", "btn-rec-more", "btn-script-find", "btn-script-view", "btn-script-more", "btn-doc-opts", "btn-doc-copy", "btn-doc-more", "pl-back", "pl-play", "pl-fwd"].every(id => $(id).getAttribute("aria-label") && $(id).title && $(id).querySelector("svg")));
  check("record: no button bar under the script or the documents", !d.querySelector(".pane-foot") && !$("doc-foot") && !$("player").closest(".pane") && $("player").previousElementSibling === d.querySelector("#view-rec .panes"));

  // 기록 정보
  const info = openInfo(d);
  check("info: opens with the date, the people and the folder", info === $("rec-info") && !vis("menu") && ["rec-date", "rec-people", "rec-folder"].every(vis));
  check("info: the grey line about the file is in it", vis("rec-sub") && /꽃집\.wav/.test(P.text("rec-sub")), P.text("rec-sub"));
  await S.post("/api/folders", { name: "꽃집" });
  P.set("rec-date", "2026-12-24"); P.type("rec-people", "정노을, 한바다");
  check("info: pressing inside keeps it open", (() => { down($("rec-date")); return vis("rec-info"); })());
  check("info: what is typed there is saved to the record", await until(async () => { const r = await S.rec(A); return r.date === "2026-12-24" && r.people === "정노을, 한바다"; }, 6000), await S.rec(A).then(r => [r.date, r.people]));
  key("Escape"); check("info: Escape closes it and goes back to its button", !vis("rec-info") && d.activeElement === $("btn-rec-more") && $("btn-rec-more").getAttribute("aria-expanded") === "false" && vis("view-rec"));
  openInfo(d); down($("script-body")); check("info: pressing the script closes it", !vis("rec-info"));
  openInfo(d); $("btn-script-view").click(); check("only one of these is open at a time", !vis("rec-info") && vis("script-view")); $("btn-script-view").click(); check("pressing the same button closes it", !vis("script-view"));
  openInfo(d); const ptip = d.querySelector("#rec-people-field .tip") || d.querySelector("#rec-info .tip"); if (ptip.previousElementSibling.classList.contains("hidden")) check("info: has an ⓘ", false);
  ptip.previousElementSibling.click(); key("Escape"); check("info: Escape closes an ⓘ first, then the panel", !vis(ptip) && vis("rec-info")); key("Escape"); check("info: closed", !vis("rec-info"));

  // 사람 칩
  const chips = () => Array.from($("rec-who-chips").children);
  check("people: a chip for everyone who spoke, in their colour, with the count", /참석자 2명/.test(P.text("rec-who-label")) && chips().map(c => c.textContent.trim()).join() === "이하늘,참석자 2" && new Set(chips().map(c => (c.querySelector("[style]") || c).getAttribute("style"))).size === 2, [P.text("rec-who-label"), $("rec-who-chips").innerHTML.slice(0, 300)]);
  chips()[0].click(); check("people: pressing one opens the panel for naming that person", vis("spk-pop") && !vis("spk-scope") && $("spk-list").querySelector("[aria-current]").textContent === "이하늘" && d.activeElement === $("spk-q")); key("Escape"); check("people: Escape closes it, back on the chip", !vis("spk-pop") && d.activeElement === chips()[0]);

  // ================================================================ 찾기와 보기 설정
  $("btn-script-find").click(); check("find: the button shows the find box and goes to it", vis("script-find") && d.activeElement === $("script-q") && $("btn-script-find").getAttribute("aria-expanded") === "true");
  P.type("script-q", "문 옆"); check("find: counts what it found", await until(() => d.querySelectorAll("#script-rows mark").length === 2 && /2/.test(P.text("script-count")), 3000), P.text("script-count"));
  $("script-find-close").click(); check("find: closing it clears the marks", !vis("script-find") && !d.querySelector("#script-rows mark") && $("script-q").value === "" && d.activeElement === $("btn-script-find"));
  d.querySelector("#script-kw-chips button").click(); check("find: a frequent word opens it with that word", vis("script-find") && $("script-q").value === "화분" && d.querySelectorAll("#script-rows mark").length >= 4, [$("script-q").value]);
  P.type("script-q", ""); check("find: emptied again, it folds back", !vis("script-find"));

  openPart(d, "btn-script-view");
  check("view: who spoke, times and bookmarks", ["show-spk", "ts", "script-marks"].every(vis) && $("show-spk").checked && $("ts").checked);
  P.flip("show-spk", false); check("view: names off, the script stays", $("script-body").classList.contains("nospk") && d.querySelectorAll("#script-rows .srow").length === 4 && w.localStorage.getItem("sorigul.hideSpeakers") === "1");
  P.flip("show-spk", true); check("view: names on again", !$("script-body").classList.contains("nospk"));
  openPart(d, "btn-script-view"); $("script-marks").click();
  check("view: only the bookmarked line, and a pill on the title line says so", $("script-marks").getAttribute("aria-pressed") === "true" && vis("marks-now") && Array.from(d.querySelectorAll("#script-rows .srow")).filter(vis).length === 1);
  key("Escape"); $("marks-now").click(); check("view: pressing the pill shows every line again", !vis("marks-now") && $("script-marks").getAttribute("aria-pressed") === "false" && Array.from(d.querySelectorAll("#script-rows .srow")).filter(vis).length === 4);
  openPart(d, "btn-script-view"); check("view: times are beside the lines", d.querySelectorAll("#script-rows .stamp").length === 4);
  P.flip("ts", false); check("view: times off", await until(() => d.querySelectorAll("#script-rows .srow").length === 4 && !d.querySelector("#script-rows .stamp"), 5000));
  openPart(d, "btn-script-view"); P.flip("ts", true); await until(() => d.querySelectorAll("#script-rows .stamp").length === 4, 5000);

  // ================================================================ 스크립트의 ⋯ 메뉴
  const tool = id => { openPart(d, "btn-script-more"); const ok = vis(id) && !$(id).disabled && $("script-tools").contains($(id)); $(id).click(); return ok && !vis("script-tools"); };
  openPart(d, "btn-script-more");
  check("tools: everything that was under the script is here", ["btn-edit-script", "btn-fix", "btn-spk", "btn-copy", "trans-script-lang", "btn-trans-script"].every(vis) && !$("script-tools").contains($("btn-again")), shownIds("script-tools"));
  check("tools: the keyboard starts at the first one", d.activeElement === $("btn-edit-script")); key("Escape"); check("tools: Escape closes", !vis("script-tools") && d.activeElement === $("btn-script-more"));
  check("tools: copy the whole script", tool("btn-copy") && await until(() => /이하늘/.test(clip) && /이름표도 만들어요/.test(clip), 2000), clip);
  check("tools: fix words opens its window", tool("btn-fix") && await until(() => vis("dlg-fix"), 3000)); key("Escape"); await until(() => !vis("dlg-fix"));
  check("record menu: write it down again opens its window", !!recMenu(d, "btn-again") && (recMenu(d, "btn-again").click(), !vis("menu")) && await until(() => vis("dlg-again"), 3000)); key("Escape"); await until(() => !vis("dlg-again"));
  check("tools: edit turns the script into a text box", tool("btn-edit-script") && await until(() => vis("text"), 3000));
  check("tools: while editing, the way out is on the title line", vis("btn-edit-script") && $("script-edit-slot").contains($("btn-edit-script")) && !vis("script-tools"));
  P.type("text", $("text").value.replace("이름표도", "이름표와 물뿌리개도")); $("btn-edit-script").click();
  check("tools: finished, saved, and back in the menu", await until(() => !vis("text") && $("script-tools").contains($("btn-edit-script")), 4000) && await until(async () => /물뿌리개도/.test((await S.rec(A)).script), 5000));
  P.set("trans-script-lang", "en"); check("tools: translating starts from here", tool("btn-trans-script") && await until(() => vis("trans-script-switch"), 20000), P.text("trans-script-note"));
  check("translation: the switch sits above the script, the original can be seen again", (() => { $("trans-script-orig").click(); return vis("script-rows") && !vis("trans-rows"); })());
  check("tools: the translation can be thrown away here too", tool("btn-trans-script-clear") && await until(() => !vis("trans-script"), 5000));

  // ================================================================ 재생 막대
  const au = $("audio"), M = w.HTMLMediaElement.prototype; let on = false, calls = [];
  Object.defineProperty(au, "paused", { get: () => !on, configurable: true });
  M.play = function () { on = true; calls.push("play"); this.dispatchEvent(new w.Event("play")); return Promise.resolve(); };
  M.pause = function () { if (on) { on = false; calls.push("pause"); this.dispatchEvent(new w.Event("pause")); } };
  check("player: at the bottom of the record, the browser's own controls are not shown", vis("player") && !au.hasAttribute("controls") && au.closest("#player") && /\/api\/record\/audio/.test(au.src), au.src);
  check("player: time so far on the left, whole length on the right", P.text("pl-now") === "00:00" && P.text("pl-total") === "00:30", [P.text("pl-now"), P.text("pl-total")]);
  $("pl-play").click(); check("player: play", calls.join() === "play" && $("pl-play").getAttribute("aria-label") === "잠깐 멈춤");
  $("pl-play").click(); check("player: the same button pauses", calls.join() === "play,pause" && $("pl-play").getAttribute("aria-label") === "재생");
  const at = t => { au.currentTime = t; au.dispatchEvent(new w.Event("timeupdate")); };
  at(10); check("player: the bar and the clock follow the sound", P.text("pl-now") === "00:10" && Number($("pl-bar").value) === 10 && Number($("pl-bar").max) === 30);
  $("pl-fwd").click(); check("player: three seconds on", au.currentTime === 13 && P.text("pl-now") === "00:13");
  $("pl-back").click(); $("pl-back").click(); check("player: three seconds back, twice", au.currentTime === 7);
  at(1); $("pl-back").click(); check("player: not before the start", au.currentTime === 0); at(29); $("pl-fwd").click(); check("player: not past the end", au.currentTime === 30);
  check("player: skipping does not start the sound", calls.length === 2);
  P.type("pl-bar", "15"); check("player: dragging the bar moves the sound and marks that line", au.currentTime === 15 && d.querySelectorAll("#script-rows .srow")[2].classList.contains("now"));
  key("ArrowRight", $("pl-bar")); check("player: arrow keys on the bar move three seconds", au.currentTime === 18);
  P.set("speed", "1.5"); check("player: the speed changes the sound", au.playbackRate === 1.5 && $("speed").selectedOptions[0].textContent === "1.5x"); P.set("speed", "1"); check("player: back to the usual speed", au.playbackRate === 1);
  check("player: no label beside the speed, its name is kept for screen readers", !/빠르기/.test(P.text("player")) && $("speed").getAttribute("aria-label") === "빠르기");

  // ================================================================ 만든 글: 없을 때
  check("documents: nothing made yet is one line and two buttons", vis("doc-start") && vis("btn-make") && vis("btn-make-all") && P.text("doc-empty").length < 30 && $("btn-make").classList.contains("primary") && !$("btn-make-all").classList.contains("primary") && !vis("btn-doc-copy"), P.text("doc-empty"));
  openPart(d, "btn-doc-more"); check("documents: the menu offers only writing by hand", vis("btn-doc-edit") && ["btn-rewrite", "btn-doc-copy-more", "btn-doc-save", "btn-make", "trans-doc-make", "tasks-ics"].every(id => !$("doc-more").contains($(id)) || !vis(id)), shownIds("doc-more")); key("Escape");
  check("documents: what else can be done here is behind the ⓘ", /직접/.test(tipText(d, "doc-empty-tip")), tipText(d, "doc-empty-tip"));
  check("form: the chosen one is on a small pill above the text, the options are folded", !vis("doc-opts") && vis("opt-pill") && P.text("opt-pill") === "회의" && $("opt-pill").getAttribute("aria-haspopup") === "menu", P.text("opt-pill"));
  $("opt-pill").click(); check("form: the pill is the menu itself, with the way to the forms at its end", vis("menu") && !vis("doc-opts") && $("opt-pill").getAttribute("aria-expanded") === "true" && menu()[menu().length - 1].textContent === "틀 관리", menu().map(b => b.textContent));
  key("Escape"); check("form: Escape folds the menu, back on the pill", !vis("menu") && d.activeElement === $("opt-pill"));
  $("btn-doc-opts").click(); check("options: their own button opens them", vis("doc-opts") && $("btn-doc-opts").getAttribute("aria-expanded") === "true"); $("btn-doc-opts").click(); check("options: the button folds them", !vis("doc-opts") && $("btn-doc-opts").getAttribute("aria-expanded") === "false");
  openPart(d, "btn-doc-opts"); check("options: model, language and reference files", ["ai-model", "doc-lang", "rec-refs"].every(vis) && !$("doc-opts").contains($("opt-pill")) && vis("opt-pill"));
  check("options: what is only an explanation is behind an ⓘ there too", /메모리는 \d+GB예요/.test(tipText(d, "ai-hint")) && /정리해요/.test(tipText(d, "sum-form-note")), [P.text("ai-hint"), P.text("sum-form-note")]);
  $("opt-pill").click(); menu().find(b => b.textContent === "강의·세미나").click(); check("form: the pill follows the choice", P.text("opt-pill") === "강의·세미나" && $("sum-form").value === "lecture", P.text("opt-pill"));
  $("btn-make").click(); check("documents: made with the chosen form", await until(async () => !!((await S.rec(A)).docs.summary || {}).text, 30000) && await until(() => vis("doc-view") && !vis("doc-start"), 5000) && (await S.rec(A)).docs.summary.form === "lecture");

  // 있을 때: 글이 먼저, 나머지는 ⋯ 안에
  await w.sorigul.openRecord(C); await until(() => /나무로 만들어요/.test(P.text("doc-view")));
  check("document: copy and ⋯ on the right, the text right below", vis("btn-doc-copy") && vis("btn-doc-more") && !vis("doc-more") && !vis("doc-start") && !vis("btn-make"));
  $("btn-doc-copy").click(); check("document: copy", await until(() => /나무로 만들어요/.test(clip), 2000));
  openPart(d, "btn-doc-more");
  check("document menu: everything that was under the text", ["btn-make", "btn-make-all", "btn-doc-edit", "btn-rewrite", "btn-doc-copy-more", "btn-doc-save", "trans-doc-lang", "btn-trans-doc"].every(vis) && P.text("btn-make-label") === "요약 다시 만들기", shownIds("doc-more"));
  $("btn-doc-save").click(); check("document menu: saved as a text file, the menu closes", !vis("doc-more") && await until(() => P.st.saved.some(f => /\.txt$/.test(f.name)), 3000), P.st.saved.map(f => f.name));
  openPart(d, "btn-doc-more"); $("btn-doc-copy-more").click(); check("document menu: other ways to copy open beside it", vis("menu") && menu().length >= 2); key("Escape"); check("document menu: Escape closes the small one first", !vis("menu") && vis("doc-more")); key("Escape"); check("document menu: then this one", !vis("doc-more"));
  openPart(d, "btn-doc-more"); $("btn-rewrite").click(); check("document menu: a text to send can be asked for", vis("menu") && menu().length >= 2); menu()[0].click(); check("document menu: the pieces are made", !vis("doc-more") && await until(() => vis("rewrite-box") && d.querySelectorAll("#rewrite-list > *").length && /짧은 글을 만들었어요/.test(toast()), 20000));
  openPart(d, "btn-doc-more"); $("btn-doc-edit").click(); check("document menu: edit, the way out is beside the text", vis("doc") && vis("btn-doc-edit") && $("doc-edit-slot").contains($("btn-doc-edit")) && !vis("doc-more"));
  P.type("doc", "이름표는 대나무로 만들어요."); $("btn-doc-edit").click(); check("document menu: the edit is saved", await until(async () => /대나무로/.test((await S.rec(C)).docs.summary.text), 6000) && $("doc-more").contains($("btn-doc-edit")));
  await until(() => !$("btn-make").disabled, 10000); openPart(d, "btn-doc-more"); $("btn-make").click(); check("document menu: made again", await until(async () => !/대나무로/.test((await S.rec(C)).docs.summary.text), 30000) && P.st.confirms.length > 0, P.st.confirms);
  await until(() => !vis("ai-run"), 5000);
  $("tab-tasks").click(); check("another tab without a text is calm again", vis("doc-start") && vis("btn-make") && P.text("btn-make-label") === "할 일 만들기" && !vis("btn-doc-copy") && $("doc-start").contains($("make-acts")));

  // ================================================================ 사람도 소리도 없는 기록
  await w.sorigul.openRecord(B); await until(() => /물을 줘요/.test(P.text("script-rows")));
  check("a record without people or sound: no empty rows, no player", !vis("rec-who") && $("script-kw").hidden && !vis("player"));
  openPart(d, "btn-script-view"); check("without speakers there is no switch for them", !vis("show-spk") && vis("ts")); key("Escape");
  openInfo(d); P.type("rec-people", "정노을, 한바다"); key("Escape");
  check("people typed in 기록 정보 come up as chips", vis("rec-who") && /참석자 2명/.test(P.text("rec-who-label")) && chips().length === 2); chips()[0].click(); check("such a chip opens 기록 정보", vis("rec-info")); key("Escape");

  // ================================================================ 클라우드로 나간다는 알림은 접히지 않는다
  await S.post("/api/cloud/key", { key: "" }); w.close();
  const src = fs.readFileSync(__dirname + "/../pkg/Sorigul/app/index.html", "utf-8"), D = new (require("jsdom").JSDOM)(src).window.document;
  const priv = Array.from(D.querySelectorAll(".tip, [data-tip]")).filter(t => /구글 서버로 나가요|구글 서버로 보내/.test(t.textContent)).map(t => t.textContent);
  check("cloud: no notice that something leaves for the cloud is folded into an ⓘ", priv.length === 0, priv);
  check("cloud: the strip about the chosen cloud model is outside the folded options", D.getElementById("cloud-remind") && !D.getElementById("cloud-remind").closest("#doc-opts") && D.getElementById("cloud-remind").closest("#doc-top"));
  S.end();
})().catch(e => { check("the test itself ran", false, String(e && e.stack || e)); process.exit(1); });
