// 내 기록의 찾기(기록 안의 글까지), 골라 보기(날짜·종류·요약), 여러 기록 고르기(옮기기·중요 표시·휴지통·글 한꺼번에 받기) 화면 시험
// (jsdom + 진짜 서버 SORIGUL_FAKE=1). 기록 파일은 직접 만들어 두고 화면의 날짜는 2026-12-16(수) 로 고정한다. 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_find_select.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-find-select)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure } = require("./kit.js");
const fs = require("fs"), net = require("net"), zlib = require("zlib");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-find-select", RECS = WORK + "/Sorigul/기록/";
const PY = process.env.PY || ROOT + "/venv/bin/python";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(25); } return false; };

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 400)));
};
const procs = [];
process.on("exit", () => procs.forEach(p => { try { process.kill(p.pid); } catch (e) {} }));

const FIXED = new Date(2026, 11, 16, 15, 0, 0).getTime();
const at = (y, m, d, h) => new Date(y, m - 1, d, h || 10).getTime() / 1000;
const WEEK = "20261214-100000-aaaaaa", LIVE = "20261216-090000-bbbbbb", DOC = "20261203-100000-cccccc", OLD = "20251216-100000-dddddd", NOV = "20261120-100000-eeeeee";
const FILL = "가지런한 말로 채운 앞머리입니다. ".repeat(8).trim();      // 목록의 미리보기(90자)보다 길게
const make = (id, created, more) => Object.assign({ id, title: "", filename: id + ".m4a", created, date: "2026-12-01", people: "", duration: 600, segments: [{ start: 0, end: 5, text: "가", spk: 1 }],
  script: "[00:00] " + FILL, docs: {}, folder: "", star: false, memo: "", audio: "" }, more);
const RECORDS = [
  make(WEEK, at(2026, 12, 14), { title: "주간 모임", folder: "온실", star: true, spk_names: { 1: "하늘" }, memo: "보라색 리본 챙기기",
    script: "[00:00] 하늘: " + FILL + "\n\n[00:40] 하늘: 물 주기 표는 지난 회의 록에 있어요.\n\n[01:05] 하늘: 받침은 둥근 것으로 정했어요. 받침 색은 나중에요.",
    docs: { summary: { text: "## 한눈에 보기\n- **구리 받침** 두 개 [01:05]" }, minutes: { text: "# 회의록\n## 결정\n- 화요일에 점검 [00:40]" }, tasks: { text: "하늘 | 영수증 모으기 | 금요일 | [00:40]" } } }),
  make(LIVE, at(2026, 12, 16, 9), { title: "2026-12-16 녹음", filename: "2026-12-16 녹음.webm", script: "[00:00] " + FILL + "\n\n[02:00] 여기서도 받침을 이야기해요." }),
  make(DOC, at(2026, 12, 3), { title: "온실 안내", filename: "온실 안내.pdf", source: "doc", pages: 2, duration: 0, segments: [{ page: 1, text: "가" }], script: "[p.1] " + FILL + "\n\n[p.2] 자갈을 깔아요.", docs: { summary: { text: "- 자갈" } } }),
  make(NOV, at(2026, 11, 20), { title: "분갈이", folder: "온실" }),
  make(OLD, at(2025, 12, 16), { title: "작년 이맘때" })
];
for (let i = 1; i <= 23; i++) RECORDS.push(make("20261010-1000" + String(i).padStart(2, "0") + "-abcdef", at(2026, 10, 10) + i, { title: "모종 " + i }));

// zip 을 직접 읽는다 (가운데 목록을 따라): 받은 바이트가 그대로인지 보려고
function unzip(b) {
  const out = {}, end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  let p = b.readUInt32LE(end + 16);
  for (let n = b.readUInt16LE(end + 10); n > 0; n--) {
    const size = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), more = b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32), off = b.readUInt32LE(p + 42);
    const from = off + 30 + b.readUInt16LE(off + 26) + b.readUInt16LE(off + 28);
    out[b.toString("utf8", p + 46, p + 46 + nl)] = zlib.inflateRawSync(b.subarray(from, from + size)).toString("utf8");
    p += 46 + nl + more;
  }
  return out;
}

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true }); fs.mkdirSync(RECS);
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  RECORDS.forEach(r => fs.writeFileSync(RECS + r.id + ".json", JSON.stringify(r)));
  fs.writeFileSync(RECS + "_folders.json", JSON.stringify({ folders: ["온실", "화단"] }));
  const PORT = await freePort(), base = "http://127.0.0.1:" + PORT;
  procs.push(spawn(PY, [WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT)],
    { env: Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:9" }),
      stdio: ["ignore", fs.openSync(WORK + "/server.out", "w"), fs.openSync(WORK + "/server.err", "w")] }));
  if (!await until(async () => (await fetch(base + "/api/ping")).ok, 15000)) { console.log("FAIL server did not start"); process.exit(1); }
  const server = async p => (await fetch(base + p)).json();
  const rec = async id => server("/api/record?id=" + id);

  const errors = [], dialogs = [], calls = [], blobs = [], clicks = [];
  let slow = {}, broken = false;
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e.stack || e))); vc.on("error", e => errors.push(String(e)));
  const w = new JSDOM(await (await fetch(base + "/")).text(), { url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const RealDate = w.Date;
      w.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(FIXED); } static now() { return FIXED; } };
      w.fetch = async (u, o = {}) => {
        calls.push({ m: o.method || "GET", u: String(u), body: o.body });
        const q = /find\?q=(.*)/.exec(u), key = q && decodeURIComponent(q[1]);
        if (q && broken) throw new Error("offline");
        const r = await fetch(new URL(u, base), { method: o.method || "GET", headers: o.headers, body: o.body });
        if (key && slow[key]) await sleep(slow[key]);
        return { ok: r.ok, status: r.status, headers: r.headers, json: () => r.json(), text: () => r.text(),
          arrayBuffer: async () => { const b = new Uint8Array(await r.arrayBuffer()), out = new w.Uint8Array(b.length); out.set(b); return out.buffer; } };
      };
      answerSure(w, m => { dialogs.push(m); return true; }); w.alert = m => { dialogs.push(m); };
      w.HTMLMediaElement.prototype.play = () => Promise.resolve(); w.HTMLMediaElement.prototype.pause = () => {}; w.HTMLMediaElement.prototype.load = () => {};
      w.URL.createObjectURL = b => { blobs.push(b); return "blob:x"; }; w.URL.revokeObjectURL = () => {};
      w.HTMLAnchorElement.prototype.click = function () { clicks.push({ name: this.download, href: this.href }); };
      w.Element.prototype.scrollIntoView = function () { w.__seen = this; };
    } }).window;
  const d = w.document, $ = id => d.getElementById(id);
  const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  const type = (id, v) => { $(id).value = v; $(id).dispatchEvent(new w.Event("input", { bubbles: true })); };
  const pick = (id, v) => { $(id).value = v; $(id).dispatchEvent(new w.Event("change", { bubbles: true })); $("flt-apply").click(); };      // 판의 칸을 바꾸고 ‘적용’
  const key = (e, k, more) => e.dispatchEvent(new w.KeyboardEvent("keydown", Object.assign({ key: k, bubbles: true, cancelable: true }, more)));
  const click = (e, more) => e.dispatchEvent(new w.MouseEvent("click", Object.assign({ bubbles: true, cancelable: true }, more)));
  const rows = () => Array.from(d.querySelectorAll("#rec-rows tr")), row = id => d.querySelector('#rec-rows tr[data-id="' + id + '"]');
  const ids = () => rows().map(r => r.getAttribute("data-id"));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const finds = () => calls.filter(c => c.u.includes("/api/records/find"));
  const hits = id => Array.from(row(id).querySelectorAll(".hit")).map(h => [h.querySelector(".in").textContent, (h.querySelector(".at") || {}).textContent || "", Array.from(h.querySelectorAll("mark")).map(m => m.textContent).join("|")]);
  const search = async q => { type("rec-q", q); return until(() => !/찾는 중/.test($("find-note").textContent + $("list-empty").textContent) && finds().some(c => decodeURIComponent(c.u.split("q=")[1]) === q) && !$("rec-table").dataset.wait, 4000).then(() => sleep(60)); };
  const chips = () => Array.from(d.querySelectorAll("#flt-chips .chip")).map(c => c.textContent);
  const folderPick = name => Array.from(d.querySelectorAll(".fitem .pick")).find(b => b.querySelector(".nm").textContent === name).click();
  const menuItem = t => Array.from(d.querySelectorAll("#menu .mitem")).find(b => b.textContent === t);
  const toast = () => $("toast").classList.contains("show") ? $("toast-text").textContent : "";

  await until(() => w.sorigul, 3000);
  w.sorigul.records();
  check("list: first page of 28", await until(() => rows().length === 20 && $("page-text").textContent === "1 / 2", 4000) && ids()[0] === LIVE);
  check("nothing extra shown before searching or filtering", !vis("find-note") && !vis("flt-chips") && !vis("selbar") && !vis("flt-days") && !vis("filterbar") && vis("btn-filter") && $("btn-filter").getAttribute("aria-expanded") === "false" && !$("btn-filter").classList.contains("on"));

  // ================================================================ 찾기
  type("rec-q", "받");
  type("rec-q", "받침");
  type("rec-q", "받침은");
  check("search: title only at first, says it is still looking", !vis("rec-table") && /제목에서 찾은 기록이 없어요.*찾는 중/.test($("list-empty").textContent), $("list-empty").textContent);
  check("search: finds words deep in the script", await until(() => same(ids(), [WEEK]), 3000), ids());
  check("search: one request after typing stops", finds().length === 1 && /q=%EB%B0%9B%EC%B9%A8%EC%9D%80$/.test(finds()[0].u), finds().map(c => c.u));
  check("search: which part, when, and the words marked", same(hits(WEEK), [["받아쓴 글", "01:05", "받침은"]]) && /^받아쓴 글01:05하늘: 받침은 둥근/.test(row(WEEK).querySelector(".hit").textContent), hits(WEEK));
  check("search: says how many", vis("find-note") && $("find-note").textContent === "‘받침은’ 로 찾은 기록 1개", $("find-note").textContent);
  await search("받침");
  check("search: every part that has it, newest record first", same(ids(), [LIVE, WEEK]) && same(hits(LIVE), [["받아쓴 글", "02:00", "받침"]]) && same(hits(WEEK).map(h => h[0]), ["받아쓴 글", "요약"]), hits(WEEK));
  await search("회의 록");
  check("search: Korean spacing does not matter", ids().includes(WEEK) && hits(WEEK).some(h => h[0] === "받아쓴 글" && h[1] === "00:40" && h[2] === "회의 록"), hits(WEEK));
  await search("회의록 점검");
  check("search: all the words must appear", same(ids(), [WEEK]) && hits(WEEK).some(h => h[0] === "회의록" && h[2] === "회의록|점검"), hits(WEEK));
  await search("주간");
  check("search: a title hit is marked in the title", same(ids(), [WEEK]) && row(WEEK).querySelector(".ttl b mark").textContent === "주간" && row(WEEK).querySelector(".ttl b").textContent === "주간 모임" &&
    row(WEEK).querySelector(".badge.where").textContent === "제목" && !row(WEEK).querySelector(".hit") && !!row(WEEK).querySelector(".pv"), row(WEEK).innerHTML);
  await search("자갈");
  check("search: a document shows its page", same(hits(DOC), [["본문", "2쪽", "자갈"], ["요약", "", "자갈"]]), hits(DOC));
  await search("영수증");
  check("search: tasks", same(hits(WEEK), [["할 일", "", "영수증"]]), hits(WEEK));
  await search("리본");
  check("search: memo", same(hits(WEEK), [["메모", "", "리본"]]), hits(WEEK));
  await search("없는말이에요");
  check("search: nothing found", vis("list-empty") && /‘없는말이에요’ 로 찾은 기록이 없어요다른 말로 찾아보세요/.test($("list-empty").textContent) && !vis("find-note"), $("list-empty").textContent);
  slow = { "리본": 500 };
  type("rec-q", "리본"); key($("rec-q"), "Enter"); await sleep(30);
  await search("주간");
  await sleep(600);
  check("search: a late answer to older words is thrown away", same(ids(), [WEEK]) && !!row(WEEK).querySelector(".ttl mark") && !row(WEEK).querySelector(".hit"));
  slow = {}; broken = true;
  type("rec-q", "분갈");
  check("search: if the search fails, titles are still searched and it says so", await until(() => /찾아보지 못했어요/.test($("find-note").textContent), 3000) && same(ids(), [NOV]), [ids(), $("find-note").textContent]);
  broken = false;
  type("rec-q", "");
  check("search: cleared", rows().length === 20 && !vis("find-note") && !row(LIVE).querySelector(".hit"));

  // ---- 찾은 자리로 열기
  await search("받침");
  row(WEEK).querySelector('.hit[data-part="script"]').click();
  const cur = () => { const m = d.querySelector("#script-rows mark.cur"); return m && m.closest(".srow"); };
  check("open at the script hit: that paragraph is highlighted and scrolled to", await until(() => vis("view-rec") && cur(), 4000) && cur().querySelector(".stamp").textContent === "01:05" && cur().classList.contains("flash") &&
    $("script-q").value === "받침" && $("script-count").textContent === "1 / 2" && w.__seen === cur(), [$("script-q").value, $("script-count").textContent]);
  $("btn-back").click();
  check("back: the search is still there", await until(() => vis("view-records") && same(ids(), [LIVE, WEEK]) && hits(WEEK).length === 2, 3000), ids());
  row(WEEK).querySelector('.hit[data-part="summary"]').click();
  check("open at the summary hit: that tab, with the words marked", await until(() => vis("view-rec") && $("tab-summary").getAttribute("aria-selected") === "true" && d.querySelector("#doc-view mark"), 4000) &&
    d.querySelector("#doc-view mark").textContent === "받침" && $("view-rec").getAttribute("data-pane") === "docs");
  $("btn-back").click(); await until(() => vis("view-records"), 2000);
  await search("영수증"); row(WEEK).click();
  check("clicking the row opens the first hit: the tasks tab", await until(() => vis("view-rec") && $("tab-tasks").getAttribute("aria-selected") === "true" && d.querySelector("#people mark"), 4000) && d.querySelector("#people mark").textContent === "영수증");
  $("btn-back").click(); await until(() => vis("view-records"), 2000);
  await search("리본"); key(row(WEEK), "Enter");
  check("Enter on the row opens the memo tab", await until(() => vis("view-rec") && vis("memo-panel") && $("memo").value.includes("리본"), 4000));
  $("btn-back").click(); await until(() => vis("view-records"), 2000);
  await search("회의록");
  row(WEEK).querySelector('.hit[data-part="script"]').click();
  check("open: the find box holds the words as written there", await until(() => vis("view-rec") && cur(), 4000) && $("script-q").value === "회의 록" && cur().querySelector(".stamp").textContent === "00:40", $("script-q").value);
  $("btn-back").click(); await until(() => vis("view-records"), 2000);
  await search("하늘"); row(WEEK).querySelector('.hit[data-part="script"]').click();
  check("open: a speaker's name is not in the text, so the find box stays empty", await until(() => vis("view-rec") && d.querySelector("#script-rows .srow.flash"), 4000) && $("script-q").value === "" && $("script-count").textContent === "");
  $("btn-back").click(); await until(() => vis("view-records"), 2000);
  type("rec-q", "");

  // ================================================================ 골라 보기: ‘필터’ 단추가 고르는 칸들을 여닫는다
  $("btn-filter").click();
  check("filter button: shows the choices", vis("filterbar") && ["flt-when", "flt-folder", "flt-kinds", "flt-sum"].every(vis) && $("btn-filter").getAttribute("aria-expanded") === "true" && !$("btn-filter").classList.contains("on"));
  pick("flt-when", "today");
  check("filter button: a dot while a condition is on, also with the choices folded", !vis("filterbar") && $("btn-filter").classList.contains("on") && /켜/.test($("btn-filter").getAttribute("aria-label") || $("btn-filter").title) && vis("flt-chips"), [$("btn-filter").className, $("btn-filter").getAttribute("aria-label"), $("btn-filter").title]);
  check("filter: today", same(ids(), [LIVE]) && same(chips(), ["오늘"]) && $("find-note").textContent === "조건에 맞는 기록 1개", [ids(), chips()]);
  pick("flt-when", "week");
  check("filter: this week starts on Sunday like the calendar", same(ids(), [LIVE, WEEK]) && same(chips(), ["이번 주"]), ids());
  pick("flt-when", "month");
  check("filter: this month, not last year's", same(ids(), [LIVE, WEEK, DOC]), ids());
  pick("flt-kind", "live"); check("filter: kinds: recorded here", same(ids(), [LIVE]) && same(chips(), ["이번 달", "바로 녹음"]), [ids(), chips()]);
  pick("flt-kind", "doc"); check("filter: kinds: documents", same(ids(), [DOC]));
  pick("flt-kind", "file"); check("filter: kinds: recording files", same(ids(), [WEEK]));
  pick("flt-kind", ""); pick("flt-sum", "yes");
  check("filter: with a summary", same(ids(), [WEEK, DOC]) && same(chips(), ["이번 달", "요약 있음"]), chips());
  pick("flt-sum", "no"); check("filter: without a summary", same(ids(), [LIVE]) && same(chips(), ["이번 달", "요약 없음"]));
  await search("받침");
  check("filters combine with the search", same(ids(), [LIVE]) && hits(LIVE).length === 1, ids());
  pick("flt-sum", "yes"); check("filters combine with the search (the other way)", same(ids(), [WEEK]));
  folderPick("온실");
  check("filters combine with the folder, which gets a chip too", same(ids(), [WEEK]) && same(chips(), ["폴더: 온실", "이번 달", "요약 있음"]), chips());
  pick("flt-kind", "doc");
  check("empty: says which conditions are on", vis("list-empty") && $("list-empty").textContent === "‘받침’ 로 찾은 기록이 없어요켜 둔 조건: ‘폴더: 온실’, ‘이번 달’, ‘문서’, ‘요약 있음’조건 모두 지우기", $("list-empty").textContent);
  d.querySelectorAll("#flt-chips .chip button")[2].click();
  check("a chip removes only its own condition", same(chips(), ["폴더: 온실", "이번 달", "요약 있음"]) && $("flt-kind").value === "" && same(ids(), [WEEK]), chips());
  $("btn-flt-clear").click();
  check("'모두 지우기' clears every condition and keeps the search words", !vis("flt-chips") && $("flt-when").value === "" && $("flt-sum").value === "" && $("list-title").textContent === "전체 기록" && $("rec-q").value === "받침" && same(ids(), [LIVE, WEEK]), ids());
  type("rec-q", "");
  $("btn-filter").click(); $("flt-when").value = "pick"; $("flt-when").dispatchEvent(new w.Event("change", { bubbles: true }));
  check("filter: picking dates shows two date boxes, nothing filtered yet", vis("flt-days") && !vis("flt-chips") && rows().length === 20); $("flt-apply").click();
  check("filter: no day chosen, still nothing filtered", !vis("filterbar") && !vis("flt-chips") && rows().length === 20);
  pick("flt-from", "2026-11-01");
  check("filter: from a day", same(ids(), [LIVE, WEEK, DOC, NOV]) && same(chips(), ["11월 1일부터"]), chips());
  pick("flt-to", "2026-12-03");
  check("filter: up to and including the last day", same(ids(), [DOC, NOV]) && same(chips(), ["11월 1일 ~ 12월 3일"]), chips());
  pick("flt-from", "2026-12-20");
  check("filter: days the wrong way round still work", same(ids(), [LIVE, WEEK, DOC]) && same(chips(), ["12월 3일 ~ 12월 20일"]), chips());
  pick("flt-from", ""); pick("flt-to", "2025-12-31");
  check("filter: another year is named", same(ids(), [OLD]) && same(chips(), ["2025년 12월 31일까지"]), chips());
  $("nav-cal").click();
  check("calendar follows the filters", d.querySelectorAll("#cal-grid .cal-n").length === 0 && $("cal-day-note").textContent === "이 달에는 조건에 맞는 기록이 없어요.", $("cal-day-note").textContent);
  $("nav-records").click();
  folderPick("휴지통");
  check("trash: no records table to tick in", !row(OLD) || !vis("rec-table"));
  check("trash hides the filter button and its row by style", $("view-records").querySelector(".rmain").classList.contains("trash") && ["btn-filter", "filterbar"].every(id => w.getComputedStyle($(id)).display === "none"), ["btn-filter", "filterbar"].map(id => w.getComputedStyle($(id)).display));
  folderPick("전체");
  $("nav-home").click(); $("btn-all-records").click();
  check("'모두 보기' on the home screen starts without conditions", await until(() => vis("view-records") && rows().length === 20 && !vis("flt-chips"), 3000));
  check("conditions are not remembered between sessions", !Object.keys(w.localStorage).some(k => /flt|filter|find|sel/i.test(k)), Object.keys(w.localStorage));

  // ================================================================ 여러 기록 고르기
  const box = id => row(id).querySelector("input.selbox"), on = () => rows().filter(r => r.classList.contains("sel")).map(r => r.getAttribute("data-id"));
  const wide = $("sel-page");
  check("select: a checkbox in the first column of every row, none ticked, no bar", rows().length === 20 && rows().every(r => r.firstElementChild.classList.contains("ck") && r.firstElementChild.querySelector("input.selbox") && r.querySelector(".star-btn")) && on().length === 0 && !vis("selbar") && wide.closest("th") === d.querySelector("#rec-table thead th") && !wide.checked);
  box(WEEK).click();
  check("select: ticking a box chooses the record, does not open it, and brings the bar over the head of the table", vis("view-records") && box(WEEK).checked && same(on(), [WEEK]) && vis("selbar") && !!($("selbar").compareDocumentPosition($("rec-table")) & w.Node.DOCUMENT_POSITION_FOLLOWING) && $("sel-count").textContent === "1개 선택됨", $("sel-count").textContent);
  check("select: the bar has a named picture button for each thing to do, and ✕", ["sel-zip", "sel-folder", "sel-star", "sel-make", "sel-trash", "sel-close"].every(id => vis(id) && !$(id).disabled && $(id).getAttribute("aria-label") && $(id).title && $(id).querySelector("svg") && !$(id).textContent.trim()), ["sel-zip", "sel-folder", "sel-star", "sel-make", "sel-trash", "sel-close"].map(id => $(id) && $(id).getAttribute("aria-label")));
  check("select: the box at the top shows that some are chosen", !wide.checked && wide.indeterminate);
  box(WEEK).click();
  check("select: unticking the last one puts the bar away", !box(WEEK).checked && on().length === 0 && !vis("selbar") && !wide.indeterminate);
  wide.click();
  check("select: the box at the top takes every record on this page", $("sel-count").textContent === "20개 선택됨" && on().length === 20 && wide.checked && !wide.indeterminate, $("sel-count").textContent);
  wide.click(); check("select: and lets them all go", on().length === 0 && !vis("selbar") && !wide.checked);
  box(WEEK).click(); row(WEEK).querySelector(".ttl b").click();
  check("select: a click on the row still opens the record", await until(() => vis("view-rec") && $("rec-title").value === "주간 모임", 4000)); $("btn-back").click(); await until(() => vis("view-records") && rows().length === 20, 3000);
  check("select: nothing chosen after coming back", on().length === 0 && !vis("selbar"));
  const list = ids();
  box(list[2]).click(); click(box(list[6]), { shiftKey: true });
  check("select: Shift-click takes the range", same(on(), list.slice(2, 7)) && $("sel-count").textContent === "5개 선택됨", on());
  click(box(list[0]), { shiftKey: true });
  check("select: Shift-click upwards from the same start", same(on(), list.slice(0, 7)), on());
  box(list[1]).click(); click(box(list[3]), { shiftKey: true });
  check("select: a range started by unchecking unchecks", same(on(), [list[0]].concat(list.slice(4, 7))), on());
  $("sel-all").click();
  check("select all: the whole list, not only this page", $("sel-count").textContent === "28개 선택됨" && $("sel-all").textContent === "모두 빼기" && ($("page-next").click(), on().length === 8), $("sel-count").textContent);
  $("sel-all").click();
  check("select none", !vis("selbar") && on().length === 0);
  pick("flt-when", "month"); await search("받침"); box(WEEK).click(); $("sel-all").click();
  check("select all on a filtered list takes only what is shown", $("sel-count").textContent === "2개 선택됨" && same(on(), [LIVE, WEEK]) && !!row(LIVE).querySelector(".hit"), $("sel-count").textContent);
  type("rec-q", "");
  check("widening the list keeps the choice", $("sel-count").textContent === "2개 선택됨" && rows().length === 3);
  pick("flt-kind", "live");
  check("what is not in the list is not touched", $("sel-count").textContent === "1개 선택됨");
  pick("flt-kind", "");

  // ---- 키보드
  $("sel-folder").click(); await sleep(20);
  key(d.activeElement, "Escape");
  check("Escape closes the menu first", !vis("menu") && vis("selbar"));
  key(d.body, "Escape");
  check("Escape lets go of all of them", !vis("selbar") && on().length === 0 && rows().every(r => !r.querySelector(".selbox").checked) && d.activeElement === wide);
  box(LIVE).click(); $("sel-close").click();
  check("so does ✕; choosing again starts from nothing", !vis("selbar") && on().length === 0 && d.activeElement === wide && (box(WEEK).click(), $("sel-count").textContent === "1개 선택됨"));

  // ---- 중요 표시
  $("sel-all").click();
  const starName = () => $("sel-star").getAttribute("aria-label");
  check("star button turns stars on when any is off", starName() === "중요 표시" && $("sel-star").getAttribute("aria-pressed") === "false", starName());
  calls.length = 0; $("sel-star").click();
  check("star: all at once in one request", await until(async () => (await rec(LIVE)).star && (await rec(DOC)).star, 3000) && calls.filter(c => c.m === "POST").length === 1 && same(JSON.parse(calls.find(c => c.m === "POST").body), { action: "star", star: true, ids: [LIVE, WEEK, DOC] }), calls.filter(c => c.m === "POST"));
  check("star: says so, choice kept, button turns around", await until(() => toast() === "기록 3개에 중요 표시를 했어요." && starName() === "중요 표시 끄기" && $("sel-star").getAttribute("aria-pressed") === "true" && !$("sel-star").disabled, 3000) && $("sel-count").textContent === "3개 선택됨", [toast(), starName()]);
  box(DOC).click(); $("sel-star").click();
  check("unstar", await until(async () => !(await rec(LIVE)).star && !(await rec(WEEK)).star && (await rec(DOC)).star, 3000) && await until(() => /중요 표시를 껐어요/.test(toast()) && !$("sel-star").disabled, 2000));

  // ---- 폴더
  $("sel-folder").click();
  check("folder menu: no folder, the folders, a new one", ["폴더 없음", "온실", "화단", "새 폴더 만들어 옮기기"].every(menuItem));
  menuItem("화단").click();
  check("move: to a folder", await until(async () => (await rec(LIVE)).folder === "화단" && (await rec(WEEK)).folder === "화단" && (await rec(DOC)).folder === "", 3000) && await until(() => toast() === "기록 2개를 ‘화단’ 폴더로 옮겼어요." &&
    row(LIVE).querySelector("td.fold").textContent === "화단", 2000), toast());
  await until(() => !$("sel-folder").disabled, 2000);
  $("sel-folder").click(); menuItem("새 폴더 만들어 옮기기").click(); type("name-input", "새 화분"); $("name-ok").click();
  check("move: into a new folder", await until(async () => (await rec(WEEK)).folder === "새 화분", 4000) && await until(() => !vis("dlg-name") && /‘새 화분’ 폴더로 옮겼어요/.test(toast()), 2000), toast());
  await until(() => !$("sel-folder").disabled, 2000);
  $("sel-folder").click(); menuItem("폴더 없음").click();
  check("move: out of the folder", await until(async () => (await rec(WEEK)).folder === "" && (await rec(LIVE)).folder === "", 3000) && await until(() => /폴더에서 뺐어요/.test(toast()) && !$("sel-zip").disabled, 2000));

  // ---- 글 한꺼번에 받기
  box(DOC).click(); blobs.length = clicks.length = calls.length = 0;
  $("sel-zip").click();
  check("zip: downloaded the same way as the other files", await until(() => clicks.length === 1 && blobs.length === 1, 4000) && clicks[0].name === "소리글_기록_2026-12-16.zip" && /^blob:/.test(clicks[0].href) && blobs[0].type === "application/zip", clicks);
  const bytes = await new Promise(res => { const r = new w.FileReader(); r.onload = () => res(Buffer.from(new Uint8Array(r.result))); r.readAsArrayBuffer(blobs[0]); });
  const files = unzip(bytes);
  check("zip: the texts are in it", same(Object.keys(files), ["2026-12-16 녹음_스크립트.txt", "주간 모임_스크립트.txt", "주간 모임_요약.txt", "주간 모임_회의록.txt", "주간 모임_할 일.txt", "온실 안내_본문.txt", "온실 안내_요약.txt"]) &&
    files["주간 모임_스크립트.txt"].includes("받침은 둥근") && files["온실 안내_요약.txt"] === "\ufeff- 자갈", Object.keys(files));
  check("zip: says so and keeps the choice", /기록 3개의 글을 다운로드 폴더에 저장했어요/.test(toast()) && $("sel-count").textContent === "3개 선택됨", toast());

  // ---- 도중에 안 되는 것이 있을 때: 그 사이에 지워진 기록
  await until(() => !$("sel-star").disabled, 2000);
  fs.unlinkSync(RECS + DOC + ".json");
  $("sel-star").click();
  check("partly failed: tells how many were done and why the rest was not", await until(() => /기록 2개에 중요 표시를 했어요\. 1개는 하지 못했어요\. 기록을 찾지 못했어요\./.test(toast()), 3000) && same(on(), [DOC]) && (await rec(LIVE)).star, [toast(), on()]);
  key(d.body, "Escape"); $("btn-flt-clear") && $("btn-flt-clear").click();
  await w.sorigul.records(); await until(() => !row(DOC), 3000);

  // ---- 휴지통
  await search("받침");
  wide.click(); calls.length = 0; $("sel-trash").click();
  check("trash: moved without asking, with undo", await until(async () => (await server("/api/trash")).records.length === 2, 3000) && await until(() => toast() === "기록 2개를 휴지통으로 옮겼어요. 30일 동안 되살릴 수 있어요." && vis("toast-btn") && $("toast-btn").textContent === "되살리기", 2000), toast());
  check("trash: the bar goes away, list and count follow", !vis("selbar") && await until(() => vis("list-empty") && Array.from(d.querySelectorAll("#fixed-filters .pick")).some(b => /휴지통/.test(b.textContent) && b.querySelector(".n").textContent === "2"), 3000));
  $("toast-btn").click();
  check("trash: undo brings them back", await until(() => same(ids(), [LIVE, WEEK]) && /기록 2개를 되살렸어요/.test(toast()), 4000) && (await server("/api/trash")).records.length === 0, [ids(), toast()]);
  check("only batch requests, no request for each record", calls.filter(c => c.m === "POST" && /\/api\/record\/(save|delete)|trash\/restore/.test(c.u)).length === 0);

  // ---- 화면을 옮기면 고르기가 끝난다
  wide.click(); check("chosen again", vis("selbar")); $("nav-cal").click();
  check("calendar: nothing stays chosen", !vis("selbar") && vis("cal"));
  $("nav-records").click();
  check("back on the list: nothing chosen", vis("rec-table") && !vis("cal") && !vis("selbar") && on().length === 0);
  wide.click(); $("nav-home").click(); $("nav-records").click();
  check("leaving the list lets go of them too", await until(() => vis("view-records") && !vis("selbar") && on().length === 0, 2000));
  check("no browser dialogs were used", dialogs.length === 0, dialogs);
  check("no page errors", errors.length === 0, errors);
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); process.exit(1); });
