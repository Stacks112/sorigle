// 단추가 놓인 자리와 화면이 이어지는 차례의 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama): 왼쪽 메뉴와 ‘새 작업’ 판, 설정에서 여는 단어장과 사람 목록,
// 홈의 카드와 단추, 기록 목록의 위쪽 줄·고르기·표, 기록 화면의 위쪽 단추와 ⋯ 메뉴와 탭, 책갈피 탭, 이 기록에 묻기, 요약 틀 단추, 받아쓰기 창의 차례.
// 시간 표시를 껐다 켜도 책갈피가 남는지, 목록에 보이는 자주 나온 낱말이 기록 화면의 것과 같은지도 본다. 이름과 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_places.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-places)
const fs = require("fs");
const { sleep, until, wav, check, start, openPart, recMenu, openInfo, tipText } = require("./kit.js");
const A = "20261226-100000-aaaaaa", B = "20261225-110000-bbbbbb", C = "20261224-120000-cccccc", M = "20261222-120000-eeeeee";

(async () => {
  const S = await start("run-places", { SORIGUL_FAKE_SPEAKERS: "ready" }, true);
  const put = (id, o) => fs.writeFileSync(S.recs + "/" + id + ".json", JSON.stringify(Object.assign({ id, title: "기록", filename: "꽃집.wav", lang: "ko", date: "2026-12-26", people: "", duration: 30, segments: [], docs: {}, script: "", created: Date.now() / 1000 }, o)));
  const stamp = t => "[" + String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0") + "] ";
  const talk = lines => ({ segments: lines.map(x => ({ start: x[0], end: x[0] + 5, text: x[2], spk: x[1] })), spk_names: { 1: "이하늘" }, script: lines.map(x => stamp(x[0]) + (x[1] === 1 ? "이하늘" : "참석자 " + x[1]) + ": " + x[2]).join("\n\n") + "\n" });
  fs.mkdirSync(S.recs, { recursive: true });
  const now = Date.now() / 1000;
  put(A, Object.assign(talk([[0, 1, "꽃집 앞 화분 자리를 정해요. 이하늘님이 화분을 옮겨요."], [8, 2, "꽃집 화분은 이름표와 받침이 있어야 해요. 창가는 어때요?"], [14, 1, "그럼 화분과 이름표를 창가에 둘게요. 받침도 둘게요."], [20, 2, "꽃집 이름표도 만들고 받침을 닦아서 창가에 놓아요."]]),
    { title: "화분 자리", created: now - 60, duration: 30, audio: A + ".wav", marks: [8, 20], docs: { summary: { text: "## 한눈에 보기\n화분은 창가에 둬요. [00:14]\n", model: "gemma3:4b", made: 1 } } }));
  fs.writeFileSync(S.recs + "/" + A + ".wav", wav(30));
  put(B, { title: "물 주는 날", created: now - 3600, filename: "녹음_2026-12-25.webm", live: true, duration: 12, folder: "온실", segments: [{ start: 0, end: 4, text: "월요일에 물을 줘요." }], script: "[00:00] 월요일에 물을 줘요.\n" });
  put(C, { title: "화단 안내문", created: now - 7200, source: "doc", pages: 2, duration: 0, filename: "안내.pdf", segments: [{ page: 1, text: "화단 안내" }, { page: 2, text: "물 주기" }], script: "[p.1] 화단 안내\n\n[p.2] 물 주기" });
  put(M, Object.assign(talk([[0, 1, "모종삽 이야기."], [9, 2, "모종삽은 창고에 있어요."]]), { title: "모종삽", created: now - 9000, duration: 14, quiz: { made: now, model: "gemma3:4b", items: [{ q: "모종삽은 어디에 있나요?", choices: ["창고", "창가", "꽃집", "온실"], answer: 0, why: "창고에 있다고 했어요.", t: 9 }] } }));
  fs.writeFileSync(S.recs + "/_folders.json", JSON.stringify({ folders: ["온실", "화단"] }));

  const P = await S.open(), { w, d, $, vis } = P, all = (q, r) => Array.from((r || d).querySelectorAll(q));
  const key = (k, at) => (at || d.activeElement || d.body).dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  const down = e => e.dispatchEvent(new w.MouseEvent("mousedown", { bubbles: true }));
  const menu = () => all("#menu .mitem").filter(vis), names = () => menu().map(b => b.textContent), toast = () => $("toast").classList.contains("show") ? P.text("toast-text") : "";
  const order = (...ids) => ids.every((id, i) => !i || !!($(ids[i - 1]).compareDocumentPosition($(id)) & w.Node.DOCUMENT_POSITION_FOLLOWING)), css = (e, p) => w.getComputedStyle(typeof e === "string" ? $(e) : e)[p];
  await until(() => all("#recent .rrow").length === 4 && P.w.sorigul, 5000);
  const state = async () => (await S.get("/api/state?ai=1")).ai.running;
  await until(state, 10000);

  // ================================================================ 왼쪽 메뉴
  const rail = all(".rail > *").filter(vis).map(e => e.id || (e.classList.contains("brand") ? "brand" : e.classList.contains("rail-line") ? "line" : e.classList.contains("spacer") ? "spacer" : e.className));
  check("rail: logo, 홈, 새 작업, 내 기록, 묻기, a line, 달력, and 설정 at the bottom", rail.filter(x => x !== "make-panel").join() === "brand,nav-home,nav-make,nav-records,nav-ask,line,nav-cal,spacer,nav-settings", rail);
  check("rail: every button has its name and a picture", ["홈", "새 작업", "내 기록", "묻기", "달력", "설정"].join() === all(".rail .nav").filter(vis).map(b => b.textContent.trim()).join() && all(".rail .nav").every(b => b.querySelector("svg")));
  check("rail: 단어장, 사람 목록 and 새 받아쓰기 are not in it", !$("nav-vocab").closest(".rail") && !$("nav-people").closest(".rail") && !$("nav-new").closest(".rail"));

  // ---- 새 작업 판
  const TILES = [["make-rec", "녹음 받아쓰기"], ["make-file", "파일 받아쓰기"], ["make-doc", "문서 분석"], ["make-trans", "문서 번역"], ["make-quiz", "퀴즈 만들기"], ["make-slides", "슬라이드 만들기"], ["make-ask", "AI에 묻기"], ["btn-import-rec", "기록 가져오기"]];
  $("nav-make").focus(); $("nav-make").click();
  check("새 작업: a panel with that title opens beside the menu", vis("make-panel") && all("#make-panel h2, #make-panel h3, #make-panel b, #make-panel .mlabel").some(e => e.textContent === "새 작업") && $("nav-make").getAttribute("aria-expanded") === "true", $("make-panel").innerHTML.slice(0, 200));
  check("새 작업: eight tiles, each a picture and a name, four in a row", JSON.stringify(all("#make-panel .tile").map(b => [b.id, b.textContent])) === JSON.stringify(TILES) && all("#make-panel .tile").every(b => vis(b) && b.querySelector(".bubble svg")) && /repeat\(4,/.test(css(d.querySelector("#make-panel .tiles"), "grid-template-columns")), css(d.querySelector("#make-panel .tiles"), "grid-template-columns"));
  key("Escape"); check("새 작업: Escape closes it, back on its button", !vis("make-panel") && d.activeElement === $("nav-make") && $("nav-make").getAttribute("aria-expanded") === "false");
  $("nav-make").click(); down(d.querySelector(".main")); check("새 작업: pressing anywhere else closes it", !vis("make-panel"));
  $("nav-make").click(); $("nav-make").click(); check("새 작업: so does the button itself", !vis("make-panel"));
  const tile = id => { if (!vis("make-panel")) $("nav-make").click(); $(id).click(); return !vis("make-panel"); };
  check("tile 파일 받아쓰기: the transcription dialog", tile("make-file") && vis("dlg-new")); $("new-close").click();
  check("tile 문서 분석: the document dialog", tile("make-doc") && vis("dlg-doc")); $("doc-cancel").click();
  check("tile 문서 번역: choose a record, then the language", tile("make-trans") && vis("dlg-pick") && P.text("pick-title") === "번역하기" && !!$("pick-trans-doc-lang")); $("pick-cancel").click();
  check("tile 퀴즈 만들기: choose records", tile("make-quiz") && vis("dlg-pick") && P.text("pick-title") === "퀴즈 만들기"); $("pick-cancel").click();
  check("tile 슬라이드 만들기: choose records", tile("make-slides") && vis("dlg-pick") && /슬라이드/.test(P.text("pick-title"))); $("pick-cancel").click();
  check("tile AI에 묻기: the ask panel", tile("make-ask") && vis("ask-panel") && d.activeElement === $("askp-q")); $("askp-close").click();
  let picked = 0; $("import-file").click = () => picked++;
  check("tile 기록 가져오기: the file picker", tile("btn-import-rec") && picked === 1);
  check("tile 녹음 받아쓰기: the recorder", tile("make-rec") && await until(() => vis("view-recorder"), 3000)); w.sorigul.home(); await until(() => vis("view-home"), 2000);

  // ---- 달력
  $("nav-cal").click(); check("달력: the calendar, marked in the menu", vis("view-records") && vis("cal") && !vis("rec-table") && $("nav-cal").getAttribute("aria-current") === "page" && !$("nav-records").hasAttribute("aria-current"));
  $("nav-records").click(); check("내 기록: the list, marked in the menu", vis("rec-table") && !vis("cal") && $("nav-records").getAttribute("aria-current") === "page" && !$("nav-cal").hasAttribute("aria-current"));

  // ================================================================ 설정의 ‘기능’
  $("nav-settings").click();
  check("settings: 기능 is the first group, with the word list and the people list", vis("dlg-settings") && P.text("settab-tools") === "기능" && vis("setgrp-tools") && all("#setgrp-tools .setlink").map(b => b.querySelector("b").textContent).join() === "단어장,사람 목록" && all("#setgrp-tools .setlink").every(vis));
  $("nav-vocab").click();
  check("단어장: its usual screen, with a way back", vis("view-vocab") && !vis("dlg-settings") && vis("vocab-back") && /설정/.test($("vocab-back").getAttribute("aria-label")) && $("nav-settings").getAttribute("aria-current") === "page");
  $("vocab-back").click(); check("단어장: the arrow leads to the settings, over the screen it was opened from", await until(() => vis("dlg-settings") && vis("setgrp-tools") && vis("view-records"), 3000));
  $("nav-people").click(); check("사람 목록: its usual window, with a way back", vis("dlg-people") && vis("people-back"));
  $("people-back").click(); check("사람 목록: the arrow leads to the settings", !vis("dlg-people") && vis("dlg-settings") && vis("setgrp-tools")); $("set-done").click();
  await w.sorigul.openRecord(A, { tab: "summary" }); $("nav-settings").click(); $("nav-vocab").click(); $("vocab-back").click();
  check("단어장 opened from a record: back to that record", await until(() => vis("dlg-settings") && vis("view-rec") && $("rec-title").value === "화분 자리", 4000)); $("set-done").click();

  // ================================================================ 홈
  $("nav-home").click(); await until(() => vis("view-home") && all("#recent .rrow").length === 4, 3000);
  check("home: date, greeting, 받아쓰기, AI에게 맡기기, 최근 기록 in this order", order("today", "hello", "card-rec", "card-file", "card-doc", "btn-all-records", "recent") && all("#view-home h2").filter(vis).map(h => h.textContent).slice(0, 2).join() === "받아쓰기,AI에게 맡기기" && !$("btn-make-new"), all("#view-home h2").filter(vis).map(h => h.textContent));
  const card = id => [$(id).querySelector("b").textContent, all(".start-sub", $(id)).map(x => x.textContent).join("|")];
  check("home: two large cards, a round picture on the left, one short line each", card("card-rec").join() === "녹음,지금 녹음하고 받아쓰기" && card("card-file").join() === "파일,녹음·영상 파일 받아쓰기" && all(".start-card").length === 2 && all(".start-card").every(c => c.firstElementChild.classList.contains("bubble")), [card("card-rec"), card("card-file")]);
  check("home: the recording card keeps its ⓘ and its gear", /바로 녹음/.test(tipText(d, $("card-rec").parentNode.querySelector(".tip"))) && ($("btn-home-rec-opts").click(), vis("dlg-rec-opts"))); $("ro-close").click();
  check("home: four pills for the AI", all(".ai-pills button").map(b => b.id + ":" + b.textContent).join() === "card-doc:문서 요약·분석,home-trans:문서 번역,home-slides:슬라이드 만들기,home-quiz:퀴즈 만들기");
  $("card-file").click(); check("home: 파일", vis("dlg-new")); $("new-close").click();
  $("card-doc").click(); check("home: 문서 요약·분석", vis("dlg-doc")); $("doc-cancel").click();
  for (const [id, t] of [["home-trans", "번역하기"], ["home-slides", "슬라이드 초안 만들기"], ["home-quiz", "퀴즈 만들기"]]) { $(id).click(); check("home: " + $(id).textContent, vis("dlg-pick") && P.text("pick-title") === t, P.text("pick-title")); $("pick-cancel").click(); }
  const recent = all("#recent .rrow").map(r => [r.querySelector(".kind").textContent, r.querySelector("b").textContent, r.querySelector(".len").textContent]);
  check("home: recent ones have a small label for the kind above the title, the length beside the date", JSON.stringify(recent.slice(0, 3)) === JSON.stringify([["받아쓰기", "화분 자리", "30초"], ["녹음", "물 주는 날", "12초"], ["문서", "화단 안내문", "문서 · 2쪽"]]) && all("#recent .rrow").every(r => r.firstElementChild.classList.contains("kind-ic") && r.lastElementChild.classList.contains("when") && r.querySelector(".kind").nextElementSibling === r.querySelector("b")), recent);
  $("btn-all-records").click(); check("home: 모두 보기 opens the list", vis("view-records") && vis("rec-table"));

  // ================================================================ 기록 목록
  const rows = () => all("#rec-rows tr"), row = id => rows().find(r => r.getAttribute("data-id") === id), box = id => row(id).querySelector("input.selbox");
  await until(() => rows().length === 4, 3000);
  check("list: the top line is only the search, 필터 and 새 받아쓰기 at its right end", all(".rtop button, .rtop input, .rtop select").filter(e => vis(e) && css(e, "display") !== "none").map(e => e.id).join() === "rec-q,btn-filter,nav-new" && $("nav-new").textContent === "새 받아쓰기" && $("nav-new").classList.contains("primary") && !!$("nav-new").querySelector("svg") && $("nav-new").previousElementSibling.classList.contains("spacer"),
    all(".rtop button, .rtop input, .rtop select").filter(e => vis(e) && css(e, "display") !== "none").map(e => e.id));
  check("list: what used to be there is gone", !["vw-list", "vw-cal", "btn-select", "askall-box"].some($) && !$("btn-import-rec").closest("#view-records"));
  $("nav-new").click(); check("list: 새 받아쓰기 opens the usual dialog", vis("dlg-new")); $("new-close").click();
  check("list: 전체, 중요 표시, 문서, the made groups (here a quiz), 휴지통, then the folders with a + beside the word", all("#fixed-filters .pick .nm").map(x => x.textContent).join() === "전체,중요 표시한 기록,문서,퀴즈,휴지통" && all("#folder-list .pick .nm").map(x => x.textContent).join() === "온실,화단" && order("fixed-filters", "btn-add-folder", "folder-list"), all("#fixed-filters .pick .nm").map(x => x.textContent));
  all("#fixed-filters .pick").find(b => /문서/.test(b.textContent)).click(); check("list: 문서 shows the documents", rows().map(r => r.getAttribute("data-id")).join() === C); all("#fixed-filters .pick")[0].click();
  $("btn-filter").click(); check("list: 필터 opens a panel with the choices that were always there", vis("filterbar") && ["flt-when", "flt-kinds", "flt-sum"].every(vis) && $("btn-filter").getAttribute("aria-expanded") === "true" && !$("btn-filter").classList.contains("on"));
  all("#flt-kinds button").find(b => b.textContent === "바로 녹음").click(); $("flt-apply").click();
  check("list: closed again with a choice on, a dot stays on 필터", !vis("filterbar") && $("btn-filter").classList.contains("on") && /켜 둔 조건/.test($("btn-filter").getAttribute("aria-label")) && rows().length === 1);
  $("btn-flt-clear").click(); check("list: no choice, no dot", !$("btn-filter").classList.contains("on") && rows().length === 4);
  // 표
  check("table: a box, 이름, 길이, 폴더, 만든 날", all("#rec-table thead th").map(t => t.textContent.trim()).join("|") === "|이름|길이|폴더|만든 날 ↓|더 보기" && $("rec-table").querySelector("thead th input") === $("sel-page"), all("#rec-table thead th").map(t => t.textContent.trim()));
  check("table: the box and the star before the title, one grey line of frequent words; else how it begins", row(A).querySelector(".pv").textContent === "화분 · 꽃집 · 이름표 · 받침 · 창가" && row(B).querySelector(".pv").textContent === "월요일에 물을 줘요." && all(".pv", row(A)).length === 1 && row(A).querySelector(".selbox").nextElementSibling === row(A).querySelector(".star-btn") && !!(row(A).querySelector(".star-btn").compareDocumentPosition(row(A).querySelector(".ttl b")) & w.Node.DOCUMENT_POSITION_FOLLOWING), [row(A).querySelector(".pv").textContent, row(B).querySelector(".pv").textContent]);
  check("table: length, folder, day", row(B).querySelector("td.num").textContent === "12초" && row(B).querySelector("td.fold").textContent === "온실");
  $("sort-created").click(); check("table: 만든 날 turns the order round, with its arrow", rows()[0].getAttribute("data-id") === M && P.text("sort-arrow") === "↑" && $("th-created").getAttribute("aria-sort") === "ascending"); $("sort-created").click();
  row(B).querySelector("td:last-child button").click(); check("table: the row's own ⋯ is still there", vis("menu") && names().includes("지우기"), names()); key("Escape");
  // 고르기
  check("choosing: nothing chosen, no bar", !vis("selbar") && rows().every(r => !r.querySelector(".selbox").checked));
  box(A).click(); box(B).click();
  check("choosing: ticking boxes brings the bar over the head of the table", vis("selbar") && P.text("sel-count") === "2개 선택됨" && order("selbar", "rec-table") && !vis("menu") && vis("view-records"), P.text("sel-count"));
  check("choosing: picture buttons for every bulk job", ["sel-zip", "sel-folder", "sel-star", "sel-make", "sel-trash", "sel-close"].every(id => vis(id) && $(id).querySelector("svg") && $(id).title && $(id).getAttribute("aria-label")));
  $("sel-page").click(); check("choosing: the box at the top takes the whole page", P.text("sel-count") === "4개 선택됨"); $("sel-page").click(); check("choosing: and lets it go", !vis("selbar"));
  box(A).click(); $("sel-close").click(); check("choosing: ✕ lets go", !vis("selbar") && !box(A).checked);
  box(M).click(); $("sel-folder").click(); menu().find(b => b.textContent === "화단").click();
  check("bulk: move to a folder", await until(async () => (await S.rec(M)).folder === "화단", 4000) && await until(() => /‘화단’ 폴더로 옮겼어요/.test(toast()) && !$("sel-zip").disabled, 3000), toast());
  $("sel-zip").click(); check("bulk: download the texts", await until(() => P.st.saved.length === 1, 4000) && /^소리글_기록_.*\.zip$/.test(P.st.saved[0].name), P.st.saved.map(f => f.name));
  await until(() => !$("sel-star").disabled); $("sel-star").click(); check("bulk: star", await until(async () => (await S.rec(M)).star === true, 4000)); await until(() => !$("sel-trash").disabled);
  $("sel-trash").click(); check("bulk: delete, with a way back", await until(() => rows().length === 3 && /휴지통으로 옮겼어요/.test(toast()) && P.text("toast-btn") === "되살리기", 4000) && !vis("selbar") && P.st.confirms.length === 0, toast());
  $("toast-btn").click(); check("bulk: the way back", await until(() => rows().length === 4 && !!row(M), 4000));

  // ================================================================ 기록 화면의 위쪽 줄
  row(A).querySelector(".ttl b").click(); await until(() => vis("view-rec") && all("#script-rows .srow").length === 4 && !$("script-kw").hidden, 5000);
  check("words: the line in the list is the frequent words of the record", all("#script-kw-chips button").map(b => b.firstChild.textContent.trim()).slice(0, 6).join(" · ") === "화분 · 꽃집 · 이름표 · 받침 · 창가", all("#script-kw-chips button").map(b => b.textContent));
  const top = () => all(".rec-top > *").filter(e => vis(e) && !e.classList.contains("pop")).map(e => e.id);
  check("record: back, title, state, 슬라이드, 퀴즈, 공유, 내보내기, ⋯", top().join() === "btn-back,rec-title,save-state,btn-rec-slides,btn-rec-quiz,btn-share,btn-export,btn-rec-more", top());
  check("record: the two pills have names, the rest are pictures with names", $("btn-rec-slides").textContent === "슬라이드 만들기" && $("btn-rec-quiz").textContent === "퀴즈 만들기" && ["btn-back", "btn-share", "btn-export", "btn-rec-more"].every(id => $(id).getAttribute("aria-label") && !$(id).textContent.trim()));
  $("btn-share").click(); check("record: 공유 saves the one file that others can open", await until(() => P.st.saved.length === 2, 4000) && /\.html$/.test(P.st.saved[1].name), P.st.saved.map(f => f.name));
  $("btn-export").click(); check("record: 내보내기 opens the usual menu", vis("menu") && !!$("btn-save") && names().includes("문서로 받기"), names()); key("Escape");
  $("btn-rec-more").click();
  check("record: what is in ⋯", names().join("|") === "기록 정보|폴더 옮기기|중요 표시|AI로 제목 짓기|다시 받아쓰기|단축키|지우기" && menu()[6].classList.contains("danger"), names());
  $("btn-rec-info").click(); check("⋯ 기록 정보", vis("rec-info") && !vis("menu") && ["rec-date", "rec-people", "rec-folder"].every(vis)); key("Escape");
  recMenu(d, "rec-move").click(); check("⋯ 폴더 옮기기: one step down", names().join("|") === "폴더 옮기기|폴더 없음|온실|화단|새 폴더 만들어 옮기기", names()); menu().find(b => b.textContent === "온실").click();
  check("⋯ 폴더 옮기기: moved", await until(async () => (await S.rec(A)).folder === "온실", 4000) && $("rec-folder").value === "온실" && /‘온실’ 폴더로 옮겼어요/.test(toast()), toast());
  recMenu(d, "rec-star").click(); check("⋯ 중요 표시", await until(async () => (await S.rec(A)).star === true, 4000) && recMenu(d, "rec-star").textContent === "중요 표시 끄기"); key("Escape");
  recMenu(d, "btn-again").click(); check("⋯ 다시 받아쓰기", vis("dlg-again")); $("again-cancel").click();
  check("⋯ no old script yet, no line for it", !recMenu(d, "rec-prev")); key("Escape");
  await w.sorigul.openRecord(B); recMenu(d, "rec-delete").click();
  check("⋯ 지우기: into the trash, back on the list, with a way back", await until(() => vis("view-records") && rows().length === 3 && /휴지통/.test(toast()), 5000) && !!(await S.get("/api/trash")).records.find(r => r.id === B), toast()); $("toast-btn").click(); await until(() => rows().length === 4, 4000);

  // ================================================================ 오른쪽 탭
  await w.sorigul.openRecord(A); await until(() => vis("view-rec") && vis("ai-ready"), 12000);
  const tabs = () => all("#tabs .tab").filter(vis).map(b => b.firstChild.textContent.trim()).join();
  check("tabs: 요약, 회의록, 할 일, 메모, 책갈피", tabs() === "요약,회의록,할 일,메모,책갈피" && !$("tab-ask"), tabs());
  $("btn-rec-slides").click(); check("슬라이드 만들기: its tab opens, only while it is open", tabs() === "요약,회의록,할 일,메모,책갈피,슬라이드" && $("tab-slides").getAttribute("aria-selected") === "true" && vis("slides-box"), tabs());
  $("btn-rec-quiz").click(); check("퀴즈 만들기: the same", tabs() === "요약,회의록,할 일,메모,책갈피,퀴즈" && vis("quiz-box"), tabs());
  $("tab-memo").click(); check("nothing made: the extra tab goes away", tabs() === "요약,회의록,할 일,메모,책갈피" && vis("memo-panel"));
  await w.sorigul.openRecord(M); check("a record that has a quiz: its tab is there from the start, the slides one is not", tabs() === "요약,회의록,할 일,메모,책갈피,퀴즈" && ($("tab-quiz").click(), vis("quiz-main")) && ($("tab-summary").click(), tabs() === "요약,회의록,할 일,메모,책갈피,퀴즈"), tabs());
  await w.sorigul.openRecord(C); check("a document: no minutes, tasks or bookmarks", tabs() === "요약,메모", tabs());

  // ---- 책갈피 탭
  await w.sorigul.openRecord(A); await until(() => all("#script-rows .srow").length === 4, 4000); $("tab-marks").click();
  const marks = () => all("#marks-list li"), line = li => [li.querySelector(".markhead .stamp").textContent, li.querySelector(".marktxt") ? li.querySelector(".marktxt").textContent : ""];
  check("책갈피: time and line of each one", vis("marks-panel") && !vis("doc-panel") && marks().length === 2 && line(marks()[0])[0] === "00:08" && /꽃집 화분은 이름표와/.test(line(marks()[0])[1]) && line(marks()[1])[0] === "00:20" && !vis("marks-none") && !vis("marks-off"), marks().map(line));
  $("audio").currentTime = 0; marks()[1].querySelector(".markgo").click();
  check("책갈피: a press goes to that line and moves the player", await until(() => $("audio").currentTime === 20 && all("#script-rows .srow")[3].classList.contains("now"), 3000), $("audio").currentTime);
  all("#script-rows .srow")[0].querySelector(".mark-btn").click();
  check("책갈피: one put on a line shows here at once", await until(() => marks().length === 3 && line(marks()[0])[0] === "00:00", 3000));
  marks()[0].querySelector(".icon-btn").click();
  check("책갈피: taken off from here, with a way back", await until(() => marks().length === 2, 3000) && /책갈피를 뺐어요/.test(toast()) && await until(async () => (await S.rec(A)).marks.join() === "8,20", 3000) && !all("#script-rows .srow")[0].classList.contains("marked"));
  $("toast-btn").click(); check("책갈피: back again", await until(async () => (await S.rec(A)).marks.join() === "0,8,20", 3000) && marks().length === 3);
  marks()[0].querySelector(".icon-btn").click(); await until(async () => (await S.rec(A)).marks.join() === "8,20", 3000);
  $("btn-script-view").click(); $("script-marks").click(); check("책갈피만 보기 is still in the view settings", all("#script-rows .srow").filter(vis).length === 2 && vis("marks-now")); key("Escape"); $("marks-now").click();

  // ---- 시간 표시를 끄고 켜도 책갈피는 남는다
  openPart(d, "btn-script-view"); P.flip("ts", false);
  check("times off: the bookmarks are kept on the server", await until(async () => !/\[00:/.test((await S.rec(A)).script), 5000) && (await S.rec(A)).marks.join() === "8,20", (await S.rec(A)).marks);
  check("times off: the tab still lists the times and says how to see the lines", await until(() => marks().length === 2 && vis("marks-off"), 3000) && marks().map(li => li.querySelector(".stamp").textContent).join() === "00:08,00:20" && vis("btn-marks-ts") && !marks()[0].querySelector(".icon-btn"), $("marks-panel").textContent);
  check("times off: only what needs the times is off", $("script-marks").disabled && P.text("script-marks-count") === "2" && !all("#script-rows .mark-btn").some(vis));
  $("audio").currentTime = 0; marks()[1].querySelector(".markgo").click(); check("times off: the time still moves the player", await until(() => $("audio").currentTime === 20, 3000));
  P.type("memo", "그사이 적은 메모"); await until(async () => (await S.rec(A)).memo === "그사이 적은 메모", 5000);
  check("times off: saving something else does not drop them", (await S.rec(A)).marks.join() === "8,20");
  await w.sorigul.openRecord(B); await w.sorigul.openRecord(A); await until(() => marks().length === 2, 4000);
  check("times off: opened again, still there", marks().length === 2 && $("script-marks").disabled);
  $("tab-marks").click(); $("btn-marks-ts").click();
  check("times on again: every bookmark is back on its line", await until(() => all("#script-rows .srow").filter(r => r.classList.contains("marked")).length === 2 && !vis("marks-off"), 5000) && /꽃집 화분은 이름표와/.test(line(marks()[0])[1]) && !$("script-marks").disabled && (await S.rec(A)).marks.join() === "8,20", marks().map(line));

  // ---- 이 기록에 묻기
  check("a round button at the bottom right asks about this record", vis("ask-fab") && css("ask-fab", "position") === "fixed" && /px$/.test(css("ask-fab", "right")) && /px$/.test(css("ask-fab", "bottom")) && !$("ask-fab").textContent.trim() && $("ask-fab").getAttribute("aria-label") === "이 기록에 묻기", [css("ask-fab", "position"), css("ask-fab", "right")]);
  $("ask-fab").click(); check("the panel opens with this record chosen", vis("ask-panel") && P.text("askp-scope-text") === "이 기록 · 화분 자리" && !vis("ask-fab"), P.text("askp-scope-text")); $("askp-close").click();
  $("nav-home").click(); check("only on a record", !vis("ask-fab")); await w.sorigul.openRecord(A);

  // ---- 요약의 위쪽 줄
  $("tab-summary").click(); await until(() => vis("ai-ready") && !!P.text("doc-view").trim() && !$("btn-remake").disabled, 10000);
  check("summary: the form on the left, make again beside it; copy and ⋯ at the right end", order("opt-pill", "btn-remake", "btn-doc-copy", "btn-doc-more") && ["opt-pill", "btn-remake", "btn-doc-copy", "btn-doc-more"].every(vis) && P.text("opt-pill") === "회의" && $("btn-remake").getAttribute("aria-label") === "요약 다시 만들기", $("btn-remake").getAttribute("aria-label"));
  $("opt-pill").click(); check("summary: the form button is the menu itself", vis("menu") && !vis("doc-opts") && names().slice(0, 2).join() === "회의,강의·세미나" && names().slice(-1)[0] === "틀 관리", names());
  menu().find(b => b.textContent === "면담·인터뷰").click(); check("summary: its name follows the choice", P.text("opt-pill") === "면담·인터뷰" && $("sum-form").value === "interview" && P.opts().sumForm === "interview");
  $("opt-pill").click(); $("opt-forms").click(); check("summary: 틀 관리 opens from there", vis("dlg-forms")); $("forms-done").click();
  openPart(d, "btn-doc-opts"); check("options: model, language, reference files; not the form", ["ai-model", "doc-lang", "rec-refs"].every(vis) && !$("doc-opts").contains($("opt-pill")) && !$("doc-opts").contains($("sum-form"))); $("btn-doc-opts").click();
  $("btn-remake").click(); check("summary: made again in that form", await until(async () => (await S.rec(A)).docs.summary.form === "interview", 30000)); await until(() => vis("ai-ready") && !vis("ai-run"), 10000);
  $("tab-minutes").click(); check("minutes: nothing to make again, no form", !vis("btn-remake") && !vis("opt-pill") && vis("doc-start") && vis("btn-make"));

  // ================================================================ 새 받아쓰기 창과 녹음 설정의 차례
  $("nav-home").click(); $("card-file").click();
  check("dialog: language, summary, folder, then the two switches, then the fold", order("lang", "auto", "new-folder", "use-spk", "use-vocab", "new-adv-btn") && ["lang", "auto", "new-folder", "use-spk", "use-vocab", "new-adv-btn"].every(vis) && ["quality", "use-level", "new-memo", "new-attend"].every(id => !vis(id)));
  check("dialog: an empty word list says why it cannot be used, in plain sight", $("use-vocab").disabled && vis("vocab-note") && /비어 있어서/.test(P.text("vocab-note")));
  $("new-close").click(); await S.post("/api/vocab", { words: ["꽃집"] }); $("nav-settings").click(); $("nav-vocab").click(); await until(() => all("#vocab-list .chip").length === 1, 3000); $("nav-home").click(); $("card-file").click();
  check("dialog: each switch has its ⓘ on its own line", ["use-spk", "use-vocab"].every(id => !!tipText(d, $(id).closest(".toggle-row").querySelector(".tip"))), ["use-spk", "use-vocab"].map(id => $(id).closest(".toggle-row").textContent));
  check("dialog: 취소 and 받아쓰기 시작 at the bottom right", order("new-cancel", "btn-start") && P.text("new-cancel") === "취소" && P.text("btn-start") === "받아쓰기 시작" && $("btn-start").parentNode.lastElementChild === $("btn-start"), [P.text("new-cancel"), P.text("btn-start")]); $("new-close").click();
  $("btn-home-rec-opts").click(); check("recording settings: the same order", order("ro-lang", "ro-auto", "ro-folder", "ro-spk", "ro-vocab", "ro-adv-btn")); $("ro-close").click();
  P.close();

  // ================================================================ 기록이 하나도 없을 때
  for (const id of [A, B, C, M]) fs.unlinkSync(S.recs + "/" + id + ".json");
  const E = await S.open(); await until(() => E.vis("recent-empty"), 4000);
  check("no records: what needs one waits, starting something new does not", ["home-trans", "home-slides", "home-quiz", "make-trans", "make-slides", "make-quiz"].every(id => E.$(id).disabled) && ["card-rec", "card-file", "card-doc", "make-rec", "make-file", "make-doc", "make-ask", "btn-import-rec"].every(id => !E.$(id).disabled));
  E.close();
  S.end();
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); process.exit(1); });
