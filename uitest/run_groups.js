// 목록 왼쪽의 ‘번역본’과 ‘받아쓰지 못한 것’ 묶음, 두 칸으로 나뉜 ‘문서 올리기’ 창의 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1).
// 이름과 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_groups.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-groups)
const fs = require("fs");
const { sleep, until, wav, check, start } = require("./kit.js");
const A = "20261226-100000-aaaaaa", B = "20261225-110000-bbbbbb", C = "20261224-120000-cccccc";

(async () => {
  const S = await start("run-groups", {}, false), now = Date.now() / 1000;
  const put = (id, o) => fs.writeFileSync(S.recs + "/" + id + ".json", JSON.stringify(Object.assign({ id, title: "기록", filename: "꽃집.wav", lang: "ko", date: "2026-12-26", people: "", duration: 30, segments: [{ start: 0, end: 4, text: "화분은 창가에 둬요." }], docs: {}, script: "[00:00] 화분은 창가에 둬요.\n", created: now }, o)));
  fs.mkdirSync(S.recs, { recursive: true });
  put(A, { title: "화분 자리", created: now - 60, docs: { summary: { text: "## 한눈에 보기\n화분은 창가에 둬요.\n", model: "gemma3:4b", made: 1 } }, trans: { summary: { lang: "en", text: "## At a glance\nThe pots go by the window.\n", made: 2, model: "gemma3:4b", src: "x" } } });
  put(B, { title: "물 주는 날", created: now - 3600 });
  put(C, { title: "모종삽", created: now - 7200, trans: { summary: { lang: "xx", text: "아무 말" }, script: "글이 아님" } });

  // ================================================================ 1. 서버: 번역본이 있는 기록에만 표시
  const briefs = (await S.get("/api/records")).records, brief = id => briefs.find(r => r.id === id);
  check("brief: trans only where a translation is kept", brief(A).trans === true && !("trans" in brief(B)) && !("trans" in brief(C)), briefs.map(r => r.trans));

  // ================================================================ 2. 목록 왼쪽의 ‘번역본’
  let P = await S.open(); let { w, d, $, vis } = P;
  const all = q => Array.from(d.querySelectorAll(q)), side = () => all("#fixed-filters .pick"), names = () => side().map(b => b.querySelector(".nm").textContent).join();
  const item = t => side().find(b => b.querySelector(".nm").textContent === t), count = t => item(t).querySelector(".n").textContent, titles = () => all("#rec-rows tr").map(r => r.textContent).filter(t => /화분 자리|물 주는 날|모종삽/.test(t)).length;
  $("nav-records").click(); await until(() => all("#rec-rows tr").length === 3, 5000);
  check("side: 번역본 after the other groups, before the trash, with its count", names() === "전체,중요 표시한 기록,번역본,휴지통" && count("번역본") === "1", names());
  item("번역본").click();
  check("번역본: only the record with a translation, under its own heading", P.text("list-title") === "번역본을 만든 기록" && all("#rec-rows tr").length === 1 && /화분 자리/.test($("rec-rows").textContent) && item("번역본").getAttribute("aria-current") === "true", [P.text("list-title"), all("#rec-rows tr").length]);
  check("번역본: named among the conditions that are on", /번역본을 만든 기록/.test($("flt-chips").textContent) || /번역본을 만든 기록/.test($("view-records").textContent));
  item("전체").click(); check("전체: all three again", all("#rec-rows tr").length === 3 && P.text("list-title") === "전체 기록");
  check("no group for what could not be transcribed while there is nothing", !item("받아쓰지 못한 것") && !vis("unf-box"));

  // ================================================================ 3. ‘받아쓰지 못한 것’: 받아쓰다 꺼진 일
  await S.post("/api/start?" + new URLSearchParams({ name: "온실 회의.wav", quality: "fast", auto: "none" }), wav(400));
  await until(async () => (await S.get("/api/state")).job.status === "transcribing", 8000);
  const keep = P.close();
  await S.down(); await S.up();
  P = await S.open({ keep }); ({ w, d, $, vis } = P);
  check("home: the card as before", await until(() => vis("unfinished") && /온실 회의/.test(P.text("unfinished-list")), 6000));
  $("nav-records").click(); await until(() => !!item("받아쓰지 못한 것"), 5000);
  check("side: 받아쓰지 못한 것 with its count, after 번역본", names() === "전체,중요 표시한 기록,번역본,받아쓰지 못한 것,휴지통" && count("받아쓰지 못한 것") === "1", names());
  item("받아쓰지 못한 것").click();
  const box = () => $("unf-box"), btns = () => Array.from(box().querySelectorAll("button")).map(b => b.textContent).join();
  check("받아쓰지 못한 것: the rows of the home card in place of the table", vis("unf-box") && P.text("list-title") === "받아쓰지 못한 것" && !vis("rec-table") && !vis("trash-box") && /온실 회의/.test(box().textContent) && btns() === "이어서 받아쓰기,그만두기", [P.text("list-title"), btns()]);
  check("받아쓰지 못한 것: no search, filter or calendar there", $("view-records").querySelector(".rmain").classList.contains("trash") && !vis("cal") && !vis("pager"));
  item("휴지통").click(); check("to the trash and back: each shows its own box", vis("trash-box") && !vis("unf-box")); item("받아쓰지 못한 것").click(); check("back", vis("unf-box") && !vis("trash-box"));
  // 그만두기 전에 물은 목록의 답이 그만둔 뒤에 온다
  const quick = w.fetch; let free, late = new Promise(r => { free = r; }), asked = 0;
  w.fetch = async (u, p) => { const r = await quick(u, p); if (u === "/api/unfinished") { asked++; await late; } return r; };
  w.sorigul.records(); await until(() => asked === 1, 3000); w.fetch = quick;
  box().querySelectorAll("button")[1].click();
  check("그만두기: asks first, then the group goes and the whole list is back", await until(() => !item("받아쓰지 못한 것") && !vis("unf-box") && vis("rec-table") && P.text("list-title") === "전체 기록", 5000) && P.st.confirms.length === 1 && (await S.get("/api/unfinished")).jobs.length === 0, [names(), P.st.confirms.length]);
  free(); await sleep(150);
  check("그만두기: a list asked for before it does not bring the row back", !item("받아쓰지 못한 것") && !$("unfinished-list").children.length && P.text("list-title") === "전체 기록", [names(), P.text("unfinished-list")]);
  w.sorigul.home(); await sleep(200); check("home: the card is gone too", !vis("unfinished"));
  // 지어낸 답으로: 먼저 물은 답이 나중에 올 때, 그리고 받아쓰지 못한 녹음을 버릴 때
  const JOB = { id: "20261226-100000-dddddd", name: "늦은 줄.wav", created: now }, REC = { id: "20261226-100000-eeeeee", name: "버릴 녹음.webm", created: now, why: "받아쓰기를 멈췄어요." };
  const told = [], tell = j => new Response(JSON.stringify(j), { status: 200, headers: { "Content-Type": "application/json" } });
  w.fetch = (u, p) => u === "/api/unfinished" ? new Promise(r => { told.push(j => r(tell(j))); }) : /^\/api\/unfinished\/drop/.test(u) ? Promise.resolve(tell({ ok: true, jobs: [], recs: [] })) : quick(u, p);
  const ask = async () => { const n = told.length; w.sorigul.home(); await until(() => told.length === n + 1, 2000); return told[n]; };
  let one = await ask(), two_ = await ask(); two_({ jobs: [], docs: [], recs: [] }); await sleep(50); one({ jobs: [JOB], docs: [], recs: [REC] }); await sleep(80);
  check("two lists asked for: the older answer that comes last is not shown", !vis("unfinished") && !vis("kept-rec"), P.text("unfinished-list"));
  one = await ask(); two_ = await ask(); one({ jobs: [JOB], docs: [], recs: [REC] }); await sleep(80); check("in order: each is shown", vis("unfinished") && vis("kept-rec"));
  two_({ jobs: [JOB], docs: [], recs: [REC] }); await sleep(80); check("in order: the newer one too", vis("unfinished") && vis("kept-rec") && $("unfinished-list").children.length === 1);
  one = await ask(); $("kept-rec").querySelector(".js-kept-drop").click(); await until(() => !vis("kept-rec"), 3000); one({ jobs: [JOB], docs: [], recs: [REC] }); await sleep(80);
  check("녹음 버리기: a list asked for before it does not bring the recording back, the rest of it is used", !vis("kept-rec") && vis("unfinished"));
  one = await ask(); one({ jobs: [], docs: [], recs: [] }); await sleep(80); check("the next list is shown as always", !vis("unfinished") && !vis("kept-rec"));
  // 끝내지 못한 녹음(/api/rec/left)도 함께: 셋을 모두 세고, 홈의 카드와 같은 차례로 보인다
  const LEFT = { id: "abcdefghij00", title: "덜 끝난 녹음", memo: "", started: now, sec: 65, marks: [], attend: "", people: "", event: "", busy: false }, mixed = w.fetch; let takes = [LEFT];
  w.fetch = (u, p) => u === "/api/rec/left" ? Promise.resolve(tell({ recs: takes })) : u === "/api/unfinished" ? Promise.resolve(tell({ jobs: [JOB], docs: [], recs: [REC] })) : mixed(u, p);
  w.sorigul.records(); check("all three kinds are counted together", await until(() => item("받아쓰지 못한 것") && count("받아쓰지 못한 것") === "3", 3000), names());
  item("받아쓰지 못한 것").click(); const rowNames = Array.from(box().querySelectorAll(".unf-row b")).map(b => b.textContent).join();
  check("and shown in the order of the home cards", rowNames === "덜 끝난 녹음,늦은 줄.wav,버릴 녹음.webm" && btns() === "받아쓰기,파일로 저장,지우기,이어서 받아쓰기,그만두기,다시 받아쓰기,녹음 파일 저장,녹음 버리기", [rowNames, btns()]);
  takes = []; w.sorigul.records(); check("a left-over that is gone elsewhere: counted out while the list is open", await until(() => count("받아쓰지 못한 것") === "2", 3000) && vis("unf-box") && !box().querySelector(".js-left-list .unf-row")); w.fetch = quick;

  // ================================================================ 4. 문서 올리기: 두 칸
  const src = fs.readFileSync(__dirname + "/../pkg/Sorigul/app/index.html", "utf-8"), sheet = src.slice(src.indexOf("<style>"), src.indexOf("</style>"));
  w.sorigul.openDoc(null); await until(() => vis("dlg-doc"), 3000);
  const two = d.querySelector("#dlg-doc .doc2"), left = two.children[0], right = two.children[1];
  check("document dialog: the drop zone on the left, the guide and the settings on the right", two.children.length === 2 && left.contains($("doc-drop")) && left.contains($("doc-file")) && right.contains($("doc-guide")) && right.contains($("doc-name")) && right.contains($("doc-folder")) && right.contains($("doc-auto")) && !!(right.querySelector("#doc-guide").compareDocumentPosition(right.querySelector(".docopts")) & w.Node.DOCUMENT_POSITION_FOLLOWING));
  check("document dialog: three short lines of what a document is for, each with an icon", Array.from($("doc-guide").children).length === 3 && Array.from($("doc-guide").children).every(li => li.querySelector("svg") && li.textContent.trim().length > 4 && li.textContent.trim().length < 24));
  check("document dialog: wide enough for two columns, one column on a phone", d.querySelector("#dlg-doc .dialog").classList.contains("lg") && /\.doc2 \{ display: grid; grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\);/.test(sheet) && /@media \(max-width: 760px\) \{\s*\.doc2 \{ grid-template-columns: 1fr;/.test(sheet));
  check("document dialog: the error line and the progress line span both columns", $("doc-error").parentNode === two.parentNode && $("doc-progress").parentNode === two.parentNode && $("btn-doc-start").disabled);
  $("doc-cancel").click();
  S.end();
})();
