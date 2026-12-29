// 기록 화면과 목록을 다듬은 자리의 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama): 두 칸에 걸친 재생 막대와 그 위의 책갈피 점, 문단의 머리줄과 단추들,
// ‘참석자 지정’ 판, 단축키와 단축키 창, 요약 아래의 ‘다음에 해 볼 것’, 필터 판, 줄 앞의 고르는 칸과 별, 그 자리에서 이름 바꾸기, 머리줄을 덮는 고르기 막대,
// 메뉴의 ‘묻기’가 여닫는 판, 메모 도구, 책갈피 탭. 이름과 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_closer.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-closer)
const fs = require("fs");
const { sleep, until, wav, check, start, recMenu, tipText } = require("./kit.js");
const A = "20261226-100000-aaaaaa", B = "20261225-110000-bbbbbb", C = "20261224-120000-cccccc", D = "20261223-120000-dddddd";

(async () => {
  const S = await start("run-closer", { SORIGUL_FAKE_SPEAKERS: "ready" }, true), now = Date.now() / 1000;
  const put = (id, o) => fs.writeFileSync(S.recs + "/" + id + ".json", JSON.stringify(Object.assign({ id, title: "기록", filename: "꽃집.wav", lang: "ko", date: "2026-12-26", people: "", duration: 30, segments: [], docs: {}, script: "", created: now }, o)));
  const stamp = t => "[" + String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0") + "] ", NAMES = { 1: "이하늘" }, who = n => NAMES[n] || "참석자 " + n;
  const talk = lines => ({ segments: lines.map(x => ({ start: x[0], end: x[0] + 5, text: x[2], spk: x[1] })), spk_names: NAMES, spk_voices: { model: "fake/v1", vecs: { 1: [1, 0, 0], 2: [0, 1, 0], 3: [0, 0, 1] } }, script: lines.map(x => stamp(x[0]) + who(x[1]) + ": " + x[2]).join("\n\n") + "\n" });
  fs.mkdirSync(S.recs, { recursive: true });
  put(A, Object.assign(talk([[0, 1, "꽃집 앞 화분 자리를 정해요. 이름표는 나무로 해요."], [8, 2, "창가는 어때요?"], [14, 1, "그럼 창가에 둘게요."], [20, 2, "받침도 닦아서 둘게요."], [25, 3, "물은 월요일에 줄게요."]]),
    { title: "화분 자리", created: now - 60, audio: A + ".wav", marks: [8, 20], docs: { summary: { text: "## 한눈에 보기\n화분은 창가에 둬요. [00:14]\n", model: "gemma3:4b", made: 1 } } }));
  fs.writeFileSync(S.recs + "/" + A + ".wav", wav(30));
  put(B, { title: "물 주는 날", created: now - 3600, filename: "녹음_2026-12-25.webm", duration: 12, folder: "온실", audio: B + ".wav", segments: [{ start: 0, end: 4, text: "월요일에 물을 줘요." }, { start: 6, end: 10, text: "수요일에는 볕을 쬐어요." }], script: "[00:00] 월요일에 물을 줘요.\n\n[00:06] 수요일에는 볕을 쬐어요.\n" });
  fs.writeFileSync(S.recs + "/" + B + ".wav", wav(12));
  put(C, { title: "화단 안내문", created: now - 7200, source: "doc", pages: 2, duration: 0, filename: "안내.pdf", segments: [{ page: 1, text: "화단 안내" }, { page: 2, text: "물 주기" }], script: "[p.1] 화단 안내\n\n[p.2] 물 주기", docs: { summary: { text: "- 물 주기 [p.2]\n", model: "gemma3:4b", made: 1 } } });
  put(D, { title: "모종삽", created: now - 9000, duration: 14, folder: "화단", segments: [{ start: 0, end: 4, text: "모종삽은 창고에 있어요." }], script: "[00:00] 모종삽은 창고에 있어요.\n" });
  fs.writeFileSync(S.recs + "/_folders.json", JSON.stringify({ folders: ["온실", "화단"] }));
  for (const [name, org] of [["정노을", "초록상사"], ["한바다", ""], ["최구름", "골목 꽃집"]]) await S.post("/api/people/save", { name, org, email: "", note: "" });

  let P = await S.open(); const src = fs.readFileSync(__dirname + "/../pkg/Sorigul/app/index.html", "utf-8"), sheet = src.slice(src.indexOf("<style>"), src.indexOf("</style>"));
  let w, d, $, vis, all, toast, clip = "", calls = [], playing = false;
  const take = p => {      // 새 창으로 바꿔 끼운다
    P = p; ({ w, d, $, vis } = p); all = (q, r) => Array.from((r || d).querySelectorAll(q)); toast = () => $("toast").classList.contains("show") ? p.text("toast-text") : "";
    Object.defineProperty(w.navigator, "clipboard", { value: { writeText: async t => { clip = t; } }, configurable: true });
    const au = $("audio"), M = w.HTMLMediaElement.prototype; playing = false; calls = [];
    Object.defineProperty(au, "paused", { get: () => !playing, configurable: true });
    M.play = function () { playing = true; calls.push("play"); this.dispatchEvent(new w.Event("play")); return Promise.resolve(); };
    M.pause = function () { if (playing) { playing = false; calls.push("pause"); this.dispatchEvent(new w.Event("pause")); } };
    M.load = () => {};
  };
  take(P);
  // 키 하나를 누른다. 기본 동작이 막혔으면 true. more: { code, ctrlKey, … }
  const key = (k, at, more) => !(at || d.activeElement || d.body).dispatchEvent(new w.KeyboardEvent("keydown", Object.assign({ key: k, bubbles: true, cancelable: true }, more)));
  const ctrl = (k, code, at) => key(k, at, { code, ctrlKey: true }), down = e => e.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  const css = (e, p) => w.getComputedStyle(typeof e === "string" ? $(e) : e)[p], before = (a, b) => !!(a.compareDocumentPosition(b) & w.Node.DOCUMENT_POSITION_FOLLOWING), rule = re => re.test(sheet);
  const rows = () => all("#script-rows .srow"), names = () => rows().map(r => (r.querySelector("button.spk") || { textContent: "" }).textContent), chips = () => all("#rec-who-chips button");
  const menu = () => all("#menu .mitem"), item = t => menu().find(b => b.textContent === t);
  await until(() => all("#recent .rrow").length === 4 && w.sorigul, 5000); await until(async () => (await S.get("/api/state?ai=1")).ai.running, 10000);

  // ================================================================ 1. 두 칸에 걸친 재생 막대
  await w.sorigul.openRecord(A); await until(() => vis("view-rec") && rows().length === 5 && vis("ai-ready"), 12000);
  const player = $("player"), au = () => $("audio");
  check("player: a bar of the record screen itself, under both panes", player.parentNode === $("view-rec") && !player.closest(".pane") && player.previousElementSibling === d.querySelector("#view-rec > .panes"));
  const onTabs = ["summary", "minutes", "tasks", "memo", "marks"].map(t => { $("tab-" + t).click(); return vis("player"); }); $("tab-summary").click();
  check("player: there whichever tab is open on the right", onTabs.every(Boolean), onTabs);
  check("player: the bar on top; time, the three buttons, whole length and speed under it", before($("pl-bar"), $("pl-now")) && ["pl-now", "pl-back", "pl-play", "pl-fwd", "pl-total", "speed"].every((id, i, a) => !i || before($(a[i - 1]), $(id))) && $("pl-back").parentNode === $("pl-play").parentNode && css(d.querySelector(".pl-acts"), "display") === "grid" && P.text("pl-total") === "00:30");
  check("player: on a phone only beside the script, as before", rule(/\.view\.rec\[data-pane="docs"\] > \.player \{ display: none; \}/));
  check("player: the round 묻기 button stands above it", rule(/#player:not\(\.hidden\) ~ \.ask-fab \{ bottom: 12\dpx; \}/) && before(player, $("ask-fab")) && player.parentNode === $("ask-fab").parentNode);
  const dots = () => all("#pl-marks button"), spot = b => Number(b.style.getPropertyValue("--p"));
  check("player: a dot for each bookmark, at its time", dots().map(b => b.getAttribute("data-t")).join() === "8,20" && Math.abs(spot(dots()[0]) - 8 / 30) < 0.001 && Math.abs(spot(dots()[1]) - 20 / 30) < 0.001 && dots()[0].getAttribute("aria-label") === "00:08 책갈피로 가기", dots().map(b => b.outerHTML));
  dots()[1].click(); check("player: pressing a dot jumps there and marks the paragraph, without starting the sound", au().currentTime === 20 && P.text("pl-now") === "00:20" && rows()[3].classList.contains("now") && calls.length === 0, [au().currentTime, calls]);
  rows()[2].querySelector(".mark-btn").click(); check("player: a new bookmark shows at once", dots().map(b => b.getAttribute("data-t")).join() === "8,14,20" && await until(async () => (await S.rec(A)).marks.join() === "8,14,20", 3000));
  rows()[2].querySelector(".mark-btn").click(); check("player: a removed one goes", dots().length === 2 && await until(async () => (await S.rec(A)).marks.join() === "8,20", 3000));
  await w.sorigul.openRecord(B); check("player: another record, its own dots (none)", vis("player") && dots().length === 0 && P.text("pl-total") === "00:12");

  // ================================================================ 2. 문단
  check("paragraph without speakers: only the time in the head line, no face", rows().length === 2 && rows().every(r => r.querySelector(".shead").children.length === 1 && r.querySelector(".shead .stamp") && !r.querySelector(".ava")));
  await w.sorigul.openRecord(A); await until(() => rows().length === 5);
  const head = r => r.querySelector(".shead"), col = r => r.querySelector("button.spk").style.getPropertyValue("--spk");
  check("paragraph: face, name, then the time on one line; the words below", rows().every(r => head(r) === r.firstElementChild && head(r).children[0].classList.contains("spk") && head(r).children[0].firstElementChild.classList.contains("ava") && !!head(r).querySelector(".ava svg") && head(r).children[1].classList.contains("stamp") && before(head(r), r.querySelector(".stext")) && !head(r).contains(r.querySelector(".stext"))) && names()[0] === "이하늘" && head(rows()[1]).textContent === "참석자 200:08");
  check("paragraph: one colour for each speaker, everywhere", col(rows()[0]) === col(rows()[2]) && col(rows()[1]) === col(rows()[3]) && new Set(rows().map(col)).size === 3 && chips()[0].style.getPropertyValue("--spk") === col(rows()[0]) && !!chips()[0].querySelector(".ava svg"));
  check("paragraph: bold name, quiet time", css(rows()[0].querySelector("button.spk"), "font-weight") === "700" && rule(/\.shead \.stamp \{[^}]*border: 0; background: none; color: var\(--muted\)/));
  const acts = r => all(".sacts button", r);
  check("paragraph: 책갈피, 복사, 고치기 in a small group", rows().every(r => acts(r).length === 3) && acts(rows()[1]).map(b => b.title).join() === "책갈피 빼기,이 문단 복사,이 줄 고치기" && acts(rows()[1]).every(b => b.querySelector("svg") && b.getAttribute("aria-label") && !b.textContent));
  check("paragraph: the group and the tint come with the pointer or the keyboard, and stay on touch screens", css(rows()[0].querySelector(".sacts"), "opacity") === "0" && rule(/\.srow:hover \.sacts \{ opacity: 1;/) && rule(/\.srow:has\(:focus-visible\) \.sacts \{ opacity: 1;/) && rule(/\.srow:hover \{ background: /) && rule(/@media \(hover: none\), \(max-width: 760px\) \{\s*\.sacts \{[^}]*opacity: 1;/));
  acts(rows()[0])[1].click(); check("paragraph: 복사 takes the words of that paragraph alone", await until(() => clip === "꽃집 앞 화분 자리를 정해요. 이름표는 나무로 해요.", 2000), clip);
  check("paragraph: a bookmarked one is tinted and carries the mark at its right", rows().map(r => r.classList.contains("marked")).join() === "false,true,false,true,false" && rows()[1].querySelector(".mark-flag svg") && css(rows()[1].querySelector(".mark-flag"), "display") === "block" && css(rows()[0].querySelector(".mark-flag"), "display") === "none" && rule(/\.srow\.marked, \.srow\.now \{ background: var\(--leaf-pale\); \}/) && (sheet.match(/--leaf-pale: /g) || []).length === 2);
  rows()[2].querySelector(".stamp").click(); check("paragraph: the time still plays from there, the sentence is highlighted as before", au().currentTime === 14 && calls.join() === "play" && rows()[2].querySelectorAll(".sent.now").length === 1); $("pl-play").click();
  acts(rows()[1])[2].click(); check("paragraph: 고치기 opens that paragraph", !!rows()[1].querySelector("textarea") && rows()[1].querySelector("textarea").value === "창가는 어때요?"); key("Escape"); check("paragraph: Esc cancels", !d.querySelector("#script-rows textarea") && rows()[1].querySelector(".stext").textContent === "창가는 어때요?");
  await w.sorigul.openRecord(C); check("document: copy and edit, no bookmark, no head line", rows().length === 2 && rows().every(r => !head(r) && acts(r).length === 2)); await w.sorigul.openRecord(A); await until(() => rows().length === 5);

  // ================================================================ 3. 참석자 지정
  let shown = []; w.Element.prototype.scrollIntoView = function () { shown.push(this); };
  const list = () => all("#spk-list button"), opts = () => list().map(b => b.textContent), mark = () => (d.querySelector("#spk-list button.on") || { textContent: "" }).textContent;
  chips()[1].click();
  check("chip: goes to that person's first paragraph and flashes it", shown.includes(rows()[1]) && rows()[1].classList.contains("flash") && !rows()[3].classList.contains("flash"));
  check("chip: opens 참석자 지정 for the whole person", vis("spk-pop") && P.text("spk-pop-title") === "참석자 지정" && !vis("spk-scope") && d.activeElement === $("spk-q") && chips()[1].getAttribute("aria-expanded") === "true");
  check("panel: who speaks here, then everyone on the people list", opts().join() === "이하늘,참석자 2,참석자 3,정노을(초록상사),최구름(골목 꽃집),한바다" || ["이하늘", "참석자 2", "참석자 3", "정노을(초록상사)", "최구름(골목 꽃집)", "한바다"].every(t => opts().includes(t)) && opts().slice(0, 3).join() === "이하늘,참석자 2,참석자 3", opts());
  P.type("spk-q", "초록"); check("panel: typing narrows the list, by group too, and offers what is typed as a new name", opts().join() === "정노을(초록상사),‘초록’ 새 이름으로 쓰기" && mark() === "정노을(초록상사)", opts());
  key("ArrowDown"); check("panel: arrow keys move along", mark() === "‘초록’ 새 이름으로 쓰기" && $("spk-q").getAttribute("aria-activedescendant") === "spk-new"); key("ArrowUp");
  key("Enter"); check("panel: Enter names the person in every paragraph", await until(() => names().join() === "이하늘,정노을,이하늘,정노을,참석자 3", 4000) && !vis("spk-pop") && (await S.rec(A)).speaker_names[1].name === "정노을" && /‘참석자 2’을\(를\) ‘정노을’\(으\)로 바꿨어요/.test(toast()), names());
  check("panel: back on that person's chip", d.activeElement === chips()[1] && chips()[1].textContent === "정노을");
  chips()[2].click(); P.type("spk-q", "새 손님"); check("panel: a name nobody has", opts().join() === "‘새 손님’ 새 이름으로 쓰기"); $("spk-new").click();
  check("panel: used as it is", await until(() => names()[4] === "새 손님", 4000));
  chips()[0].click(); chips()[0].click(); check("chip: pressing it again closes the panel", !vis("spk-pop"));
  chips()[0].click(); down(d.querySelector(".pane-title")); check("panel: so does pressing elsewhere", !vis("spk-pop"));
  chips()[0].click(); key("Escape"); check("panel: and Escape", !vis("spk-pop") && d.activeElement === chips()[0]);
  chips()[0].click(); $("spk-people").click(); check("panel: a quiet way to the people list", vis("dlg-people") && !vis("spk-pop")); $("people-done").click();
  // 문단의 이름에서
  rows()[1].querySelector("button.spk").click();
  check("name in a paragraph: the same panel with the choice of how far", vis("spk-pop") && vis("spk-scope") && P.text("spk-one") === "이 문단만" && P.text("spk-all") === "이 사람의 모든 문단" && $("spk-one").getAttribute("aria-pressed") === "true");
  list().find(b => b.textContent === "한바다").click();
  check("이 문단만: that paragraph alone", await until(() => names().join() === "이하늘,한바다,이하늘,정노을,새 손님", 4000) && P.st.posts.some(p => p[0] === "/api/record/line-speaker") && /이 문단을 ‘한바다’의 말로 바꿨어요/.test(toast()) && d.activeElement === rows()[1].querySelector("button.spk"), names());
  $("toast-btn").click(); check("이 문단만: with a way back", await until(() => names()[1] === "정노을", 4000));
  rows()[1].querySelector("button.spk").click(); $("spk-all").click(); check("이 사람의 모든 문단: the voice can be remembered here", $("spk-all").getAttribute("aria-pressed") === "true" && vis("name-voice-row") && !$("name-voice").checked && /이 기기 안에만/.test(tipText(d, d.querySelector("#name-voice-row .tip"))));
  list().find(b => b.textContent === "한바다").click(); check("이 사람의 모든 문단: every one of them", await until(() => names().join() === "이하늘,한바다,이하늘,한바다,새 손님", 4000), names());
  chips()[2].click(); list().find(b => b.textContent === "이하늘").click();
  check("someone who already speaks here: asks, then makes the two one", await until(() => names().join() === "이하늘,한바다,이하늘,한바다,이하늘", 4000) && P.st.confirms.some(t => /두 참석자를 합칠까요/.test(t)) && (await S.rec(A)).speakers === 2 && chips().length === 2, [names(), P.st.confirms]);

  // ================================================================ 4. 단축키
  recMenu(d, "rec-keys").click(); const box = id => $("key-" + id);
  const lines = id => all("#" + id + " li").map(li => Array.from(li.children).map(x => x.textContent).join(" "));
  check("⋯ 단축키: a window with two groups", vis("dlg-keys") && P.text("keys-title") === "단축키" && all("#dlg-keys h3").map(h => h.textContent).join() === "재생,스크립트" && lines("keys-play").join("|") === "재생/멈춤 F2|3초 뒤로 F1|3초 앞으로 F3" && lines("keys-script").join("|") === "찾기 Ctrl+F|고친 글 저장 Ctrl+S|참석자 지정 Ctrl+Enter|고치기 취소 Esc", [lines("keys-play"), lines("keys-script")]);
  calls = []; au().currentTime = 10; key("F2", d.body); key("F3", d.body); check("shortcuts rest while a window is open", calls.length === 0 && au().currentTime === 10 && !ctrl("f", "KeyF", d.body)); $("keys-done").click();
  check("F2 plays, and stops", key("F2", d.body) && key("F2", d.body) && calls.join() === "play,pause", calls);
  check("F1 and F3: three seconds back and on, the browser's own help and search stay away", key("F3", d.body) && au().currentTime === 13 && key("F1", d.body) && key("F1", d.body) && au().currentTime === 7);
  $("tab-memo").click(); $("memo").focus(); check("function keys work while writing", key("F3") && au().currentTime === 10);
  // 바꾸기
  const listen = id => { if (!vis("dlg-keys")) recMenu(d, "rec-keys").click(); box(id).click(); return box(id).getAttribute("aria-pressed") === "true" && box(id).textContent === "키를 누르세요"; };
  check("rebinding: the key box waits for a key", listen("play") && /Esc/.test(P.text("keys-msg")));
  key("F5"); check("rebinding: the browser's keys are refused", /브라우저가 쓰는 키/.test(P.text("keys-msg")) && box("play").getAttribute("aria-pressed") === "true");
  key(" ", undefined, { code: "Space" }); check("rebinding: so are the keys of writing and pressing", /고를 수 없어요/.test(P.text("keys-msg")) && box("play").textContent === "키를 누르세요"); key("Enter"); check("rebinding: Enter does not press anything", box("play").textContent === "키를 누르세요");
  key("k", undefined, { code: "KeyK", ctrlKey: true }); check("rebinding: and keys together with Ctrl", /고를 수 없어요/.test(P.text("keys-msg")));
  key("F1"); check("rebinding: a key can do one thing only", /이미 ‘3초 뒤로’에 쓰고 있어요/.test(P.text("keys-msg")));
  key("Shift", undefined, { shiftKey: true }); key("Escape"); check("rebinding: Esc gives up, the window stays", vis("dlg-keys") && box("play").textContent === "F2" && box("play").getAttribute("aria-pressed") === "false");
  listen("play"); down($("keys-title")); check("rebinding: pressing elsewhere gives up too", box("play").textContent === "F2");
  listen("play"); key("ㅏ", undefined, { code: "KeyK" }); check("rebinding: a letter, also with the Korean keyboard on", box("play").textContent === "K" && JSON.parse(w.localStorage.getItem("sorigul.keys")).play === "KeyK" && d.activeElement === box("play") && !$("keys-reset").disabled, box("play").textContent);
  $("keys-close").click(); calls = [];
  check("the new key works, the old one is free", key("k", d.body, { code: "KeyK" }) && calls.join() === "play" && !key("F2", d.body) && calls.join() === "play");
  const quiet = ["memo", "rec-title", "speed"].map(id => key("k", $(id), { code: "KeyK" })), wide = ["rec-title", "memo"].map(id => key("F3", $(id)));
  check("a letter never acts while writing or choosing, function keys do", quiet.every(x => !x) && calls.join() === "play" && wide.every(Boolean), [quiet, wide]);
  check("a letter with Ctrl or Shift is not the shortcut", !key("k", d.body, { code: "KeyK", ctrlKey: true }) && !key("K", d.body, { code: "KeyK", shiftKey: true }) && calls.join() === "play"); $("pl-play").click();
  const keep = P.close(); take(await S.open({ keep }));
  await until(() => w.sorigul && all("#recent .rrow").length === 4, 5000); await w.sorigul.openRecord(A); await until(() => rows().length === 5 && vis("ai-ready"), 12000);
  check("remembered on this device", key("k", d.body, { code: "KeyK" }) && calls.join() === "play"); $("pl-play").click();
  recMenu(d, "rec-keys").click(); check("remembered in the window too", box("play").textContent === "K"); $("keys-reset").click();
  check("처음 값으로", box("play").textContent === "F2" && $("keys-reset").disabled && !w.localStorage.getItem("sorigul.keys") && /처음 값/.test(P.text("keys-msg"))); $("keys-done").click(); calls = [];
  check("and the first keys work again", key("F2", d.body) && !key("k", d.body, { code: "KeyK" }) && calls.join() === "play"); $("pl-play").click();
  // 스크립트
  check("Ctrl+F: the find box instead of the browser's", ctrl("f", "KeyF", d.body) && vis("script-find") && d.activeElement === $("script-q")); P.type("script-q", "창가"); $("tab-summary").focus();
  check("Ctrl+F again: back in it with the word chosen", ctrl("ㄹ", "KeyF") && d.activeElement === $("script-q") && $("script-q").value === "창가" && $("script-q").selectionEnd === 2); $("script-find-close").click();
  check("Ctrl+S with nothing being edited: left to the browser", !ctrl("s", "KeyS", d.body));
  const pen = i => rows()[i].querySelector(".line-btn"), field = () => d.querySelector("#script-rows textarea"), write = t => { field().value = t; field().dispatchEvent(new w.Event("input", { bubbles: true })); };
  pen(1).click(); write("창가 말고 문 옆은 어때요?"); check("Ctrl+S on a paragraph: saved and closed", ctrl("s", "KeyS") && !field() && d.activeElement === pen(1) && await until(async () => /문 옆은 어때요/.test((await S.rec(A)).script), 4000));
  pen(1).click(); write("다른 말"); check("Esc: the paragraph as it was", key("Escape") && !field() && rows()[1].querySelector(".stext").textContent === "창가 말고 문 옆은 어때요?" && !/다른 말/.test((await S.rec(A)).script));
  $("btn-script-more").click(); $("btn-edit-script").click(); P.type("text", $("text").value.replace("월요일", "화요일")); check("Ctrl+S on the whole script: saved, still editing", ctrl("s", "KeyS", $("text")) && vis("text") && await until(async () => /화요일/.test((await S.rec(A)).script), 4000));
  check("Ctrl+F while the whole script is open: the browser's own", !ctrl("f", "KeyF", $("text")));
  P.type("text", $("text").value.replace("화요일", "목요일")); $("text").focus(); check("Esc on the whole script: as it was before, with a way back", key("Escape", $("text")) && !vis("text") && /월요일/.test(P.text("script-rows")) && /고친 것을 취소했어요/.test(toast()) && await until(async () => /월요일/.test((await S.rec(A)).script), 4000));
  $("toast-btn").click(); check("the way back brings the edit again", await until(async () => /목요일/.test((await S.rec(A)).script), 4000) && /목요일/.test(P.text("script-rows")));
  await until(async () => (await S.rec(A)).marks.join() === "8,20", 3000);
  $("btn-script-more").click(); $("btn-edit-script").click(); P.type("text", $("text").value.split("\n").filter(l => !l.startsWith("[00:20]")).join("\n")); ctrl("s", "KeyS", $("text"));
  check("Esc after a bookmarked paragraph was taken out and saved: the bookmark comes back too", await until(async () => (await S.rec(A)).marks.join() === "8", 4000) && key("Escape", $("text")) && await until(async () => { const r = await S.rec(A); return r.marks.join() === "8,20" && /\[00:20\]/.test(r.script); }, 4000) && dots().length === 2, (await S.rec(A)).marks);
  // 참석자 지정
  pen(0).click(); write("꽃집 앞 화분 자리를 정해요. 이름표는 대나무로 해요."); field().blur(); chips()[1].click(); await sleep(400); P.type("spk-q", "이");
  check("a line redrawn meanwhile does not take the panel away", vis("spk-pop") && chips()[1].getAttribute("aria-expanded") === "true" && opts().length > 0); key("Escape"); check("and Escape leads to the chip that is there now", d.activeElement === chips()[1]);
  rows()[2].focus(); check("Ctrl+Enter on a paragraph: 참석자 지정 for it", ctrl("Enter", "Enter") && vis("spk-pop") && vis("spk-scope") && rows()[2].querySelector("button.spk").getAttribute("aria-expanded") === "true"); key("Escape");
  rows()[4].querySelector(".copy-btn").focus(); check("Ctrl+Enter from a button in it does not press the button", ctrl("Enter", "Enter") && vis("spk-pop") && rows()[4].querySelector("button.spk").getAttribute("aria-expanded") === "true"); key("Escape");
  pen(3).click(); write("받침도 깨끗이 닦아요."); check("Ctrl+Enter while editing: the words are kept first", ctrl("Enter", "Enter") && !field() && vis("spk-pop") && rows()[3].querySelector("button.spk").getAttribute("aria-expanded") === "true");
  list().find(b => b.textContent === "이하늘").click(); check("then the person changes", await until(() => names()[3] === "이하늘", 4000) && /\[00:20\] 이하늘: 받침도 깨끗이 닦아요\./.test((await S.rec(A)).script), (await S.rec(A)).script);
  check("Ctrl+Enter elsewhere does nothing", !ctrl("Enter", "Enter", $("rec-title")) && !vis("spk-pop"));
  await w.sorigul.openRecord(B); rows()[0].focus(); ctrl("Enter", "Enter"); check("a record without speakers: says why not", !vis("spk-pop") && /말한 사람을 나눈 기록에서/.test(toast()), toast());
  $("nav-home").click(); calls = []; check("shortcuts belong to the record screen", !key("F2", d.body) && !ctrl("f", "KeyF", d.body) && calls.length === 0);
  // 맥
  Object.defineProperty(w.navigator, "platform", { value: "MacIntel", configurable: true }); await w.sorigul.openRecord(A); await until(() => rows().length === 5); recMenu(d, "rec-keys").click();
  check("on a Mac: ⌘ in place of Ctrl", lines("keys-script").join("|") === "찾기 ⌘F|고친 글 저장 ⌘S|참석자 지정 ⌘Enter|고치기 취소 Esc", lines("keys-script")); $("keys-done").click();
  check("on a Mac: ⌘ works, Ctrl does not", !ctrl("f", "KeyF", d.body) && !vis("script-find") && key("f", d.body, { code: "KeyF", metaKey: true }) && vis("script-find")); $("script-find-close").click(); Object.defineProperty(w.navigator, "platform", { value: "Win32", configurable: true });

  // ================================================================ 5. 다음에 해 볼 것
  const next = () => vis("next-steps") ? all("#next-rows button").map(b => b.id.slice(5)).join() : "", ready = () => until(() => vis("ai-ready") && !vis("ai-run") && !$("btn-make").disabled, 30000);
  $("tab-summary").click(); await until(() => vis("ai-ready") && !!P.text("doc-view").trim(), 12000);
  check("under the summary: 다음에 해 볼 것, with what is not made yet", P.text("next-title") === "다음에 해 볼 것" && before($("doc-view"), $("next-steps")) && next() === "slides,quiz,minutes,tasks" && all("#next-rows b").map(b => b.textContent).join() === "슬라이드 만들기,퀴즈 만들기,회의록 만들기,할 일 뽑기", next());
  check("each row: a picture, a bold title, one grey line, an arrow", all("#next-rows button").every(b => b.children.length === 3 && b.firstElementChild.tagName === "svg" && b.children[1].children.length === 2 && b.children[1].lastElementChild.classList.contains("optnote") && b.lastElementChild.tagName === "svg"));
  $("tab-tasks").click(); check("only on the summary", !vis("next-steps")); $("tab-summary").click();
  $("next-slides").click(); check("슬라이드 만들기: the same as the pill above", $("tab-slides").getAttribute("aria-selected") === "true" && vis("slides-box")); $("tab-summary").click();
  $("next-quiz").click(); check("퀴즈 만들기: the same", $("tab-quiz").getAttribute("aria-selected") === "true" && vis("quiz-box")); $("tab-summary").click();
  await ready(); $("next-minutes").click(); check("회의록 만들기: opens the tab and starts", $("tab-minutes").getAttribute("aria-selected") === "true" && await until(() => P.st.posts.some(p => p[0] === "/api/ai/start"), 3000) && await until(async () => !!((await S.rec(A)).docs.minutes || {}).text, 30000));
  await until(() => !vis("ai-run"), 5000); $("tab-summary").click(); check("once there are minutes, that row goes", await until(() => next() === "slides,quiz,tasks", 4000), next());
  $("btn-doc-more").click(); $("btn-doc-edit").click(); check("not while the summary is being edited", !vis("next-steps")); $("btn-doc-edit").click(); check("and back afterwards", vis("next-steps"));
  await w.sorigul.openRecord(C); await until(() => /물 주기/.test(P.text("doc-view"))); check("a document: slides and quiz only", next() === "slides,quiz", next());
  await w.sorigul.openRecord(D); await until(() => vis("doc-start")); check("no summary, no card", !vis("next-steps"));

  // ================================================================ 6. 기록 목록
  $("nav-records").click(); const tr = () => all("#rec-rows tr"), row = id => tr().find(r => r.getAttribute("data-id") === id), ids = () => tr().map(r => r.getAttribute("data-id")).join(), pick = (id, v) => { $(id).value = v; $(id).dispatchEvent(new w.Event("change", { bubbles: true })); };
  await until(() => vis("rec-table") && tr().length === 4, 4000);
  $("btn-filter").click();
  check("필터: a panel by its button, with its fields one under another", vis("filterbar") && $("filterbar").classList.contains("pop") && $("btn-filter").getAttribute("aria-expanded") === "true" && all("#filterbar .field").map(f => f.firstChild.textContent).join() === "날짜,폴더,종류,요약" && all("#flt-kinds button").map(b => b.textContent).join() === "녹음 파일,바로 녹음,문서" && !vis("flt-kind") && P.text("flt-reset") === "처음으로" && $("flt-apply").classList.contains("primary") && $("flt-reset").nextElementSibling === $("flt-apply"));
  const kind = t => all("#flt-kinds button").find(b => b.textContent === t);
  kind("바로 녹음").click(); check("필터: choosing alone changes nothing in the list", kind("바로 녹음").getAttribute("aria-pressed") === "true" && tr().length === 4 && !$("btn-filter").classList.contains("on"));
  key("Escape"); check("필터: closed without 적용, forgotten", !vis("filterbar") && d.activeElement === $("btn-filter") && tr().length === 4 && ($("btn-filter").click(), kind("바로 녹음").getAttribute("aria-pressed") === "false"));
  kind("바로 녹음").click(); $("flt-apply").click(); check("필터: 적용 closes it and narrows the list, with a dot on the button", !vis("filterbar") && ids() === B && $("btn-filter").classList.contains("on") && /켜 둔 조건/.test($("btn-filter").getAttribute("aria-label")) && all("#flt-chips .chip").length === 1);
  $("btn-filter").click(); check("필터: opened again, it shows what is on", kind("바로 녹음").getAttribute("aria-pressed") === "true"); kind("바로 녹음").click(); check("필터: pressing a kind again lets it go", $("flt-kind").value === "" && kind("바로 녹음").getAttribute("aria-pressed") === "false");
  pick("flt-folder", "화단"); pick("flt-sum", "no"); key("Enter", $("flt-sum")); check("필터: Enter applies too; the folder is the one in the left column", !vis("filterbar") && ids() === D && all("#folder-list .fitem.on .nm").map(x => x.textContent).join() === "화단", ids());
  $("btn-filter").click(); pick("flt-sum", ""); $("flt-apply").click(); check("필터: a folder alone keeps the dot", ids() === D && $("btn-filter").classList.contains("on") && !vis("flt-chips"));
  $("btn-filter").click(); pick("flt-when", "pick"); check("필터: 직접 고르기 brings two day boxes", vis("flt-days")); $("flt-reset").click();
  check("필터: 처음으로 empties the fields and the conditions", tr().length === 4 && !$("btn-filter").classList.contains("on") && ["flt-when", "flt-folder", "flt-kind", "flt-sum"].every(id => $(id).value === "") && !vis("flt-days") && vis("filterbar")); $("btn-filter").click(); check("필터: its button closes it", !vis("filterbar"));
  // 줄
  const ckbox = id => row(id).querySelector(".ckbox"), star = id => row(id).querySelector(".star-btn");
  check("row: the box and the star at the left of the title", tr().every(r => r.firstElementChild.classList.contains("ck") && r.firstElementChild.querySelector("input.selbox") && r.firstElementChild.querySelector(".star-btn")) && before(star(A), row(A).querySelector(".ttl b")) && !row(A).querySelector(".ttl .star-btn"));
  const seen = e => css(e, "opacity") !== "0";
  check("row: both unseen until the pointer or the keyboard is there", !seen(ckbox(A).firstElementChild) && !seen(star(A)) && rule(/\.rtable tr\.r:hover \.ckbox > \*, \.rtable tr\.r:focus-within \.ckbox > \*/) && (row(A).focus(), seen(star(A))), css(star(A), "opacity"));
  check("row: always there on touch screens", rule(/@media \(hover: none\) \{ \.rtable tr\.r \.ckbox > \* \{ opacity: 1; \}/));
  star(B).click(); check("row: a star stays in sight", await until(() => star(B).getAttribute("aria-pressed") === "true" && seen(star(B)) && !seen(ckbox(B).firstElementChild), 4000) && (await S.rec(B)).star === true && vis("view-records"));
  // 이름 바꾸기
  const ren = () => d.querySelector("#rec-rows input.ren-in"), title = id => row(id).querySelector(".ttl b").textContent;
  check("row: a pencil right after the title", row(A).querySelector(".ttl b").nextElementSibling === row(A).querySelector(".ren-btn") && /이름 바꾸기$/.test(row(A).querySelector(".ren-btn").getAttribute("aria-label")) && !seen(row(B).querySelector(".ren-btn")));
  row(A).querySelector(".ren-btn").click(); check("rename: in place, the old name chosen", ren() && ren().value === "화분 자리" && d.activeElement === ren() && ren().selectionEnd === 5 && vis("view-records"));
  ren().value = "화분 놓을 자리"; key("Enter"); check("rename: Enter saves", !ren() && title(A) === "화분 놓을 자리" && await until(async () => (await S.rec(A)).title === "화분 놓을 자리", 4000) && d.activeElement === row(A) && await until(() => /이름을 바꿨어요/.test(toast()), 2000));
  row(D).querySelector(".ren-btn").click(); ren().value = "버릴 이름"; key("Escape"); check("rename: Esc cancels", !ren() && title(D) === "모종삽" && vis("view-records") && d.activeElement === row(D));
  row(D).querySelector(".ren-btn").click(); ren().value = "   "; key("Enter"); check("rename: an empty name is not taken", !ren() && title(D) === "모종삽");
  row(D).querySelector(".ren-btn").click(); ren().value = "모종삽과 물뿌리개"; await w.sorigul.records(); check("rename: a list drawn anew keeps what is being typed", !!ren() && ren().value === "모종삽과 물뿌리개" && d.activeElement === ren());
  ren().blur(); check("rename: leaving the box saves too", await until(async () => (await S.rec(D)).title === "모종삽과 물뿌리개", 4000) && !ren());
  await until(() => title(D) === "모종삽과 물뿌리개");
  row(D).querySelector(".ren-btn").click(); ren().value = "모종삽 두 개"; ren().blur(); row(D).click();
  check("rename: leaving it by opening that very record, the new name is there too", await until(() => vis("view-rec") && $("rec-title").value === "모종삽 두 개", 4000) && (await S.rec(D)).title === "모종삽 두 개", $("rec-title").value);
  $("btn-back").click(); await until(() => vis("rec-table") && title(D) === "모종삽 두 개", 3000);
  const more = id => row(id).querySelector("td:last-child button").click();
  more(D); check("row ⋯: 이름 바꾸기, 폴더 옮기기, the rest, 지우기 last in red", menu().map(b => b.textContent).join() === "이름 바꾸기,폴더 옮기기,AI로 제목 짓기,지우기" && menu()[3].classList.contains("danger"), menu().map(b => b.textContent));
  item("폴더 옮기기").click(); check("row ⋯ 폴더 옮기기: one step down", ["폴더 없음", "온실", "화단"].every(item) && item("화단").disabled); item("온실").click(); check("row ⋯ 폴더 옮기기: moved", await until(async () => (await S.rec(D)).folder === "온실", 4000));
  await until(() => row(D).querySelector("td.fold").textContent === "온실"); more(D); item("이름 바꾸기").click(); check("row ⋯ 이름 바꾸기: the same box", !!ren() && ren().value === "모종삽 두 개" && d.activeElement === ren()); key("Escape");
  // 고르기 막대
  const height = /\.rtable th \{ height: (\d+)px;/.exec(sheet)[1];
  ckbox(A).firstElementChild.click(); check("choosing: the bar takes the place of the head row, exactly as high", vis("selbar") && $("rec-table").classList.contains("choosing") && css("selbar", "height") === height + "px" && css("selbar", "margin-bottom") === "-" + height + "px" && $("selbar").nextElementSibling === $("rec-table") && css($("sel-page"), "visibility") === "hidden" && seen(ckbox(A).firstElementChild), [css("selbar", "height"), css("selbar", "margin-bottom")]);
  check("choosing: ✕, how many, then the buttons", all("#selbar > *").map(e => e.id || e.className).join() === "sel-close,sel-count,selacts,spacer,sel-all" && P.text("sel-count") === "1개 선택됨");
  $("sel-close").click(); check("choosing: ✕ brings the head row back", !vis("selbar") && !$("rec-table").classList.contains("choosing") && d.activeElement === $("sel-page"));
  $("sel-page").focus(); $("sel-page").click(); check("choosing: the box in the head row takes the page, the keyboard goes on in the bar", P.text("sel-count") === "4개 선택됨" && d.activeElement === $("sel-close")); $("sel-close").click();

  // ================================================================ 7. 묻기
  $("nav-ask").focus(); $("nav-ask").click(); check("묻기: the panel at the side, the list stays", vis("ask-panel") && vis("view-records") && $("nav-ask").getAttribute("aria-expanded") === "true" && d.querySelector(".app").classList.contains("asking") && d.activeElement === $("askp-q"));
  check("묻기: title at the left; 대화 목록, 새 대화, 닫기 at the right", all(".askp-head > *").filter(e => e.id !== "askp-mini").map(e => e.id).join() === "askp-title,askp-chats,askp-new,askp-close" && P.text("askp-title") === "새 대화" && $("askp-title").tagName === "H2" && ["askp-chats", "askp-new", "askp-close"].map(id => $(id).title).join() === "대화 목록,새 대화,닫기" && ["askp-chats", "askp-new", "askp-close"].every(id => $(id).querySelector("svg") && !$(id).textContent.trim()));
  check("묻기: empty, one heading and the suggestions in a column", vis("askp-empty") && $("askp-empty-note").tagName === "H3" && all("#askp-starts button").length === 3 && css("askp-starts", "flex-direction") === "column");
  check("묻기: the box and what to read at the bottom", !!$("askp-scope").closest(".askp-foot") && !!$("askp-q").closest(".askp-foot") && P.text("askp-scope-text") === "모든 기록");
  $("nav-ask").click(); check("묻기: the same button closes it", !vis("ask-panel") && vis("view-records") && $("nav-ask").getAttribute("aria-expanded") === "false" && d.activeElement === $("nav-ask"));
  $("nav-ask").click(); const items = () => all("#askp-items .askitem"), asked = async q => { P.type("askp-q", q); $("btn-askp").click(); return until(() => items().length && !vis("askp-run") && items().slice(-1)[0].getAttribute("data-id"), 30000); };
  check("묻기: the question, the scope and a round send button share one box", $("askp-q").parentElement === $("askp-form") && $("askp-form").contains($("askp-scope")) && $("btn-askp").closest(".askp-bar") &&
    $("btn-askp").getAttribute("aria-label") === "묻기" && !!$("btn-askp").querySelector("svg") && /\.askform \{[^}]*border-radius: 16px/.test(d.documentElement.innerHTML));
  await until(() => !$("btn-askp").disabled, 10000); check("묻기: asks about every record from here", await asked("물은 언제 주나요?") && await until(() => P.text("askp-title") === "물은 언제 주나요?", 3000) && P.st.posts.some(p => p[0] === "/api/ask/all"), [P.text("askp-title"), items().length, P.text("askp-error"), P.text("askp-note"), toast()]);
  $("askp-new").click(); check("묻기: 새 대화", items().length === 0 && P.text("askp-title") === "새 대화" && vis("askp-empty"));
  $("askp-chats").click(); check("묻기: 대화 목록", await until(() => vis("askp-list") && all("#askp-rows .chatrow").length === 1, 3000) && $("askp-chats").getAttribute("aria-expanded") === "true" && d.querySelector("#askp-rows .nm").textContent === "물은 언제 주나요?" && $("askp-more").closest("#askp-list") && vis("askp-more"));
  d.querySelector("#askp-rows .pick").click(); check("묻기: back in that conversation", await until(() => items().length === 1, 3000) && !vis("askp-list"));
  $("askp-chats").click(); d.querySelector("#askp-rows .chatrow .icon-btn").click(); check("묻기: each conversation can be renamed or deleted", ["이름 바꾸기", "대화 지우기"].every(item)); key("Escape");
  $("askp-more").click(); check("묻기: and all of them cleared at once", !!$("ask-clear-all")); key("Escape"); $("askp-chats").click();
  items()[0].querySelector(".js-askp-del").click(); check("묻기: an answer can be deleted", await until(() => items().length === 0, 4000));
  $("askp-scope").click(); check("묻기: what to read can be chosen", ["scope-record", "scope-ids", "scope-folder", "scope-person", "scope-all", "scope-none"].every(id => !!$(id))); key("Escape");
  $("askp-close").click(); check("묻기: 닫기", !vis("ask-panel"));
  await w.sorigul.openRecord(A); $("nav-ask").click(); check("묻기 on a record: beside it, about it, like the round button", vis("view-rec") && vis("ask-panel") && P.text("askp-scope-text") === "이 기록 · 화분 놓을 자리" && !vis("ask-fab")); $("nav-ask").click(); check("묻기: and away again", !vis("ask-panel") && vis("ask-fab"));

  // ================================================================ 8. 메모와 책갈피
  $("tab-memo").click(); const memo = $("memo"), sel = (a, b) => { memo.focus(); memo.setSelectionRange(a, b === undefined ? a : b); };
  check("memo: a small row of tools above the text", all("#memo-tools button").map(b => b.title).join() === "되돌리기,다시 하기,글머리 목록,번호 목록,내어쓰기,들여쓰기" && before($("memo-tools"), memo) && $("memo-tools").getAttribute("role") === "toolbar" && $("memo-undo").disabled && $("memo-redo").disabled);
  check("memo: pressing a tool leaves the caret where it is", !$("memo-ul").dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true, cancelable: true })));
  P.type("memo", "흙 사기\n물뿌리개\n\n이름표"); sel(0, memo.value.length); $("memo-ul").click();
  check("memo: 글머리 목록 on the chosen lines, empty ones left alone", memo.value === "- 흙 사기\n- 물뿌리개\n\n- 이름표", memo.value);
  $("memo-ol").click(); check("memo: 번호 목록 in its place", memo.value === "1. 흙 사기\n2. 물뿌리개\n\n3. 이름표", memo.value);
  $("memo-ol").click(); check("memo: pressed again, plain lines", memo.value === "흙 사기\n물뿌리개\n\n이름표", memo.value);
  const start2 = memo.value.indexOf("물"); sel(start2, start2 + 2); $("memo-in").click(); $("memo-in").click(); check("memo: 들여쓰기, two spaces each time", memo.value === "흙 사기\n    물뿌리개\n\n이름표", memo.value);
  $("memo-out").click(); check("memo: 내어쓰기", memo.value === "흙 사기\n  물뿌리개\n\n이름표"); $("memo-out").click(); $("memo-out").click(); check("memo: not past the edge", memo.value === "흙 사기\n물뿌리개\n\n이름표", memo.value);
  sel(3); $("memo-ul").click(); check("memo: without a choice, the line of the caret, and the caret moves with the words", memo.value === "- 흙 사기\n물뿌리개\n\n이름표" && memo.selectionStart === 5, [memo.value, memo.selectionStart]);
  $("memo-undo").click(); check("memo: 되돌리기", memo.value === "흙 사기\n물뿌리개\n\n이름표" && !$("memo-redo").disabled); $("memo-redo").click(); check("memo: 다시 하기", memo.value === "- 흙 사기\n물뿌리개\n\n이름표" && $("memo-redo").disabled);
  check("memo: Ctrl+Z and Ctrl+Shift+Z take the same steps", ctrl("z", "KeyZ", memo) && memo.value === "흙 사기\n물뿌리개\n\n이름표" && key("Z", memo, { code: "KeyZ", ctrlKey: true, shiftKey: true }) && memo.value.startsWith("- 흙"));
  for (let i = 0; i < 12 && !$("memo-undo").disabled; i++) $("memo-undo").click(); check("memo: all the way back to how it was opened", memo.value === "" && $("memo-undo").disabled); $("memo-redo").click(); $("memo-redo").click();
  check("memo: saved as before, whatever changed it", memo.value === "- 흙 사기\n- 물뿌리개\n\n- 이름표" && await until(async () => (await S.rec(A)).memo === memo.value, 5000), (await S.rec(A)).memo);
  P.type("memo", "1. 하나\n"); sel(memo.value.length); $("memo-ol").click(); check("memo: numbers go on from the line above", memo.value === "1. 하나\n2. ", memo.value);
  await w.sorigul.openRecord(B); $("tab-memo").click(); check("memo: another record, another history", memo.value === "" && $("memo-undo").disabled); await w.sorigul.openRecord(A); await until(() => rows().length === 5);
  $("tab-marks").click(); const marks = () => all("#marks-list li");
  check("책갈피: a heading with how many, and an ⓘ", P.text("marks-title") === "책갈피 (2)" && vis("marks-title") && tipText(d, d.querySelector(".marks-head .tip")).length > 10, P.text("marks-title"));
  check("책갈피: name and time on one line, the words under it", marks().length === 2 && all(".markhead > *", marks()[0]).map(e => e.textContent).join() === "한바다,00:08" && marks()[0].querySelector(".markhead").nextElementSibling === marks()[0].querySelector(".marktxt") && marks()[0].querySelector(".marktxt").textContent === "창가 말고 문 옆은 어때요?", marks()[0].innerHTML);
  marks()[1].querySelector(".markgo").click(); check("책갈피: pressing one goes there", au().currentTime === 20 && rows()[3].classList.contains("now")); $("pl-play").click();
  check("책갈피: the way to remove one comes with the pointer", !seen(marks()[0].querySelector(".icon-btn")) && rule(/\.marks-list li:hover \.icon-btn, \.marks-list li:focus-within \.icon-btn \{ opacity: 1; \}/));
  marks()[0].querySelector(".icon-btn").click(); check("책갈피: removed, the heading, the dot and the paragraph follow", P.text("marks-title") === "책갈피 (1)" && dots().length === 1 && !rows()[1].classList.contains("marked") && await until(async () => (await S.rec(A)).marks.join() === "20", 3000));
  await w.sorigul.openRecord(B); $("tab-marks").click(); check("책갈피: none yet", P.text("marks-title") === "책갈피 (0)" && vis("marks-none"));
  P.close(); S.end();
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); process.exit(1); });
