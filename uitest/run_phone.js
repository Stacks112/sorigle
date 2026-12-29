// 휴대폰 너비의 화면 시험. 두 부분으로 되어 있다.
//   1부 (jsdom): 아래쪽 메뉴, 본문/요약·문서 바꾸기, 순서 고르기가 하는 일과, 너비마다 어떤 CSS 규칙이 이기는지. 크기와 자리는 재지 못한다.
//   2부 (진짜 브라우저, Playwright): 390x844 와 360x740 에서 모든 화면의 크기와 자리를 재고 phone-shots/ 에 사진을 남긴다. 1280x800 은 예전 그대로인지 본다.
// 브라우저를 찾지 못하면 2부는 건너뛰지 않고 실패로 센다. 다른 자리에 있는 브라우저는 PHONE_BROWSER=<크로미움 실행 파일> 로 알려 준다.
// 시험에 쓰는 글은 모두 지어낸 것이다.  쓰는 법: node uitest/run_phone.js   (시험용 복사본: tmp-ui/run-phone)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-phone", RECS = WORK + "/Sorigul/기록/", SHOTS = ROOT + "/phone-shots";
const PY = process.env.PY || ROOT + "/venv/bin/python";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(60); } return false; };

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 500)));
};
const procs = [];
process.on("exit", () => procs.forEach(p => { try { process.kill(p.pid); } catch (e) {} }));

// ---------------------------------------------------------------- 지어낸 자료
const two = n => String(n).padStart(2, "0"), clock = t => two(Math.floor(t / 60)) + ":" + two(t % 60);
const TALK = ["토요일 장터는 아침 아홉 시에 열고 네 시에 닫기로 했습니다. 비가 오면 강당으로 옮깁니다.", "천막은 여섯 개를 빌리고 빌리는 값은 모아 둔 돈에서 냅니다.",
  "화분 가게 옆자리는 비워 두고 아이들 놀이 자리로 쓰면 좋겠습니다.", "안내 종이는 제가 금요일까지 만들어서 게시판에 붙이겠습니다."];
const LONG = "골목 장터 준비 모임에서 천막 자리와 안내 종이, 비 오는 날의 자리 옮기기까지 한꺼번에 정한 아주 긴 제목의 기록";
const MAIN = "20261220-100000-aaaaaa", DOC = "20261219-100000-bbbbbb", GONE = "20261218-100000-cccccc";
function talkRecord(id, title, n, more) {
  const segs = Array.from({ length: n }, (_, i) => ({ start: i * 20, end: i * 20 + 18, text: TALK[i % 4], spk: i % 3 + 1 }));
  return Object.assign({ id, title, filename: "골목장터_준비모임_녹음.wav", created: Date.now() / 1000 - 3600, date: "2026-12-20", people: "", duration: n * 20, folder: "", star: false, memo: "",
    script: segs.map(s => "[" + clock(s.start) + "] 참석자 " + s.spk + ": " + s.text).join("\n\n"), segments: segs, docs: {} }, more);
}
const wav = () => { const n = 8000, b = Buffer.alloc(44 + n, 128); b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40); return b; };
const DOCS = {
  summary: { text: "## 한눈에 보기\n- 토요일 아홉 시에 장터를 열어요 [00:00]\n- 천막은 여섯 개를 빌려요 [00:20]\n\n## 다음에 할 일\n- 안내 종이 만들기 [01:00]" },
  minutes: { text: "# 회의록\n- 회의 이름: 골목 장터 준비\n\n## 논의 내용\n천막 자리와 비 오는 날의 자리를 이야기했습니다. [00:20]\n\n## 결정 사항\n- 비가 오면 강당으로 옮긴다 [00:00]" },
  tasks: { text: "참석자 1 | 천막 여섯 개를 빌리고 받는 시각을 미리 확인하기 | 목요일 | 값은 모아 둔 돈에서 [00:20]\n참석자 2 | 안내 종이를 만들어 게시판에 붙이기 | 12월 24일 | [01:00]" }
};
const ASKS = [
  { id: "q1", q: "비가 오면 장터는 어디에서 열기로 했나요?", a: "비가 오면 강당으로 옮기기로 했습니다. [00:00]", at: 1, next: ["강당은 누가 빌리기로 했나요?", "비가 오는지는 언제 정하기로 했나요?"], after: "", thread: "" },
  { id: "q2", q: "그러면 천막은 어떻게 하나요?", a: "천막은 여섯 개를 그대로 빌려 둡니다. [00:20]", at: 2, next: [], after: "q1", thread: "q1" }];
const QUIZ = { items: [{ q: "장터가 열리는 시각은 언제인가요?", choices: ["아침 아홉 시부터 낮 네 시까지", "낮 열두 시", "저녁 여섯 시", "정하지 않았다"], answer: 0, why: "아홉 시에 열고 네 시에 닫아요.", t: 0 },
  { type: "short", q: "빌리기로 한 천막은 몇 개인가요?", answer: "여섯 개", accept: ["6개"], why: "", t: 20 }], made: 1, model: "m", src: "옛글" };
const SLIDES = { items: [{ title: "골목 장터 준비 모임", bullets: ["2026.12.20"] }, { title: "토요일에 할 일과 비 오는 날의 자리", bullets: TALK }], made: 1, model: "m", of: "script", src: "옛글" };
const pad8 = d => d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()), stampOf = d => pad8(d) + "T" + two(d.getHours()) + two(d.getMinutes()) + "00";

async function startServer() {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true }); fs.mkdirSync(RECS, { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  const recs = [
    talkRecord(MAIN, LONG, 40, { star: true, folder: "골목 장터 모임", audio: MAIN + ".wav", docs: DOCS, asks: ASKS, quiz: QUIZ, slides: SLIDES, marks: [20],
      rewrites: { mail: { text: "제목: 골목 장터 준비 안내\n\n안녕하세요. 토요일 아홉 시에 장터를 엽니다.", of: "summary", made: 1, model: "m", src: "x" } },
      trans: { summary: { lang: "en", text: "## At a glance\n- The market opens at nine [00:00]", made: 1, model: "m", src: "x" } } }),
    { id: DOC, title: "골목 장터 안내문과 자리 배치 규칙", filename: "안내문.pdf", created: Date.now() / 1000 - 90000, date: "2026-12-19", people: "", duration: 0, source: "doc", pages: 2,
      script: "[p.1] 장터에 나오는 가게는 여덟 시까지 자리를 잡습니다.\n\n[p.2] 쓰레기는 저마다 가져갑니다.", segments: [], docs: { summary: { text: "- 여덟 시까지 자리 잡기 [p.1]" } }, folder: "안내문" }];
  for (let i = 0; i < 24; i++) recs.push(talkRecord("202611" + two(i + 1) + "-100000-d" + String(10000 + i), i % 3 ? "작은 모임 " + (i + 1) : LONG + " " + (i + 1), 3, { created: Date.now() / 1000 - 86400 * (i + 2), docs: i % 4 ? {} : DOCS, folder: i % 2 ? "안내문" : "" }));
  for (const r of recs) fs.writeFileSync(RECS + r.id + ".json", JSON.stringify(r));
  fs.writeFileSync(RECS + GONE + ".trash.json", JSON.stringify(talkRecord(GONE, LONG, 2, { trashed: Date.now() / 1000 - 1000 })));
  fs.writeFileSync(RECS + MAIN + ".wav", wav());
  fs.writeFileSync(RECS + "_folders.json", JSON.stringify({ folders: ["골목 장터 모임", "안내문", "우리 동네 이야기 모음", "나중에 볼 것"] }));
  const src = [{ n: 1, rid: MAIN, title: LONG, date: "2026-12-20" }];
  fs.writeFileSync(RECS + "_askall.json", JSON.stringify({ items: [
    { id: "a1", q: "천막 이야기는 언제 나왔나요?", a: "준비 모임에서 여섯 개를 빌리기로 했어요. [기록 1 00:20]", made: 1, model: "m", scope: { kind: "all", count: 2 }, sources: src, next: ["빌리는 값은 어디에서 내나요?"], after: "", thread: "" },
    { id: "a2", q: "그 값은 누가 내나요?", a: "모아 둔 돈에서 내기로 했어요. [기록 1 00:20]", made: 2, model: "m", scope: { kind: "all", count: 2 }, sources: src, next: [], after: "a1", thread: "a1" }] }));
  const PORT = await freePort(), OPORT = await freePort(), base = "http://127.0.0.1:" + PORT;
  procs.push(spawn(PY, [ROOT + "/stub/fake_ollama.py", String(OPORT), "gemma3:4b"], { stdio: "ignore" }));
  procs.push(spawn(PY, [WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT)], {
    env: Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:" + OPORT, SORIGUL_FAKE_SPEAKERS: "ready" }),
    stdio: ["ignore", fs.openSync(WORK + "/server.out", "w"), fs.openSync(WORK + "/server.err", "w")] }));
  if (!await until(async () => (await fetch(base + "/api/ping")).ok, 15000)) { console.log("FAIL server did not start"); process.exit(1); }
  const post = (p, body) => fetch(base + p, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
  for (const [name, org, email] of [["이하늘", "초록 화분 가게", "sky@test.invalid"], ["박노을", "골목 장터를 함께 여는 사람들의 모임", "a-very-long-address-for-testing@test.invalid"], ["최바람", "", ""]]) await post("/api/people", { name, org, email, note: "" });
  await post("/api/vocab", { words: ["골목장터", "초록화분가게", "토요일자리표", "안내종이"] });
  const soon = new Date(Date.now() + 5 * 60000), later = new Date(soon.getTime() + 3600000);
  await post("/api/events/import", "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:p1@test\r\nSUMMARY:" + LONG + "\r\nLOCATION:골목 끝 강당 이층 작은 방\r\nDTSTART:" + stampOf(soon) + "\r\nDTEND:" + stampOf(later) +
    "\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:p2@test\r\nSUMMARY:자리표 붙이는 날\r\nDTSTART;VALUE=DATE:" + pad8(new Date()) + "\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n");
  return base;
}

// ---------------------------------------------------------------- 1부: jsdom
// 너비 width 인 화면에서 그 요소의 CSS 값 하나 (id·class·태그 순서와 나중 규칙이 이기는 것까지 센다)
function styleAt(w, width, node, prop) {
  const mediaOn = t => t.split(",").some(q => {
    q = q.trim();
    if (/print|prefers-reduced|hover/.test(q)) return false;
    return Array.from(q.matchAll(/\((max|min)-width: *(\d+)px\)/g)).every(m => m[1] === "max" ? width <= +m[2] : width >= +m[2]);
  });
  const weight = sel => {
    const s = sel.replace(/:not\(([^)]*)\)/g, " $1 "), n = re => (s.match(re) || []).length;
    return n(/#[\w-]+/g) * 10000 + n(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g) * 100 + n(/(^|[\s>+~])[a-z][\w]*/g);
  };
  let best = [-1, ""];
  const walk = rules => Array.from(rules).forEach(r => {
    if (r.media) { if (mediaOn(r.media.mediaText)) walk(r.cssRules); return; }
    if (!r.selectorText) return;
    const v = r.style.getPropertyValue(prop); if (!v) return;
    const imp = r.style.getPropertyPriority(prop) ? 1e6 : 0;
    r.selectorText.split(/,(?![^(]*\))/).map(x => x.trim()).forEach(sel => {
      if (sel.indexOf("::") >= 0) return;
      let hit = false; try { hit = node.matches(sel); } catch (e) {}
      if (hit && weight(sel) + imp >= best[0]) best = [weight(sel) + imp, v];
    });
  });
  Array.from(w.document.styleSheets).forEach(s => walk(s.cssRules));
  return best[1];
}

async function partOne(base) {
  const errors = [], vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e.stack || e))); vc.on("error", e => errors.push(String(e)));
  const html = await (await fetch(base + "/")).text();
  const w = new JSDOM(html, { url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc, beforeParse(w) {
    w.fetch = (u, o = {}) => fetch(new URL(u, base), { method: o.method || "GET", headers: o.headers, body: typeof o.body === "string" ? o.body : undefined });
    w.HTMLMediaElement.prototype.play = () => Promise.resolve(); w.HTMLMediaElement.prototype.pause = () => {}; w.HTMLMediaElement.prototype.load = () => {};
    answerSure(w, () => true);
  } }).window;
  const d = w.document, $ = id => d.getElementById(id), at = (width, sel, prop) => styleAt(w, width, typeof sel === "string" ? d.querySelector(sel) : sel, prop);
  const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  await until(() => d.querySelectorAll("#recent .rrow").length === 6 && vis("home-events"), 8000);

  for (const width of [360, 390, 640]) {
    check(width + ": menu is a bottom row of the frame", at(width, ".rail", "flex-direction") === "row" && /^2\b/.test(at(width, ".rail", "grid-area")) && /^1\b/.test(at(width, ".main", "grid-area")) && at(width, ".brand", "display") === "none", [at(width, ".rail", "flex-direction"), at(width, ".rail", "grid-area")]);
    check(width + ": every menu item is at least 44px high by rule", Array.from(d.querySelectorAll(".nav")).every(b => parseInt(at(width, b, "min-height"), 10) >= 44));
    check(width + ": small privacy line moves to the end of home", at(width, "footer.quiet", "display") === "none" && at(width, ".home-quiet", "display") === "block" && /밖으로 나가지 않아요/.test(d.querySelector(".home-quiet").textContent));
    check(width + ": one of the two halves of a record at a time", at(width, "#pane-sw", "display") === "flex" && at(width, "#view-rec .pane + .pane", "display") === "none" && at(width, "#view-rec .pane", "display") === "flex");
  }
  for (const width of [641, 761, 1280]) {
    check(width + ": left rail and phone-only parts off", at(width, ".rail", "flex-direction") === "column" && !at(width, ".rail", "grid-area") && at(width, ".app", "grid-template-columns").indexOf("88px") === 0 &&
      ["#pane-sw", "#sort-phone", ".home-quiet"].every(s => at(width, s, "display") === "none") && at(width, "footer.quiet", "display") === "flex" && at(width, "#view-rec .pane + .pane", "display") === "flex");
  }
  check("menu names stay whole for screen readers", ["홈", "새 작업", "내 기록", "묻기", "달력", "받아쓰는 중", "설정"].join() === Array.from(d.querySelectorAll(".nav")).map(b => b.textContent.trim()).join());
  // 여섯 단추는 휴대폰에서도 그대로다. 목록 위의 ‘새 받아쓰기’는 넓은 창에서만 보이고, 휴대폰에서는 새 작업의 ‘파일 받아쓰기’가 그 일을 한다
  const bar = ["nav-home", "nav-make", "nav-records", "nav-ask", "nav-cal", "nav-settings"];
  for (const width of [360, 390, 640]) check(width + ": the same six buttons in the bar, no divider, no round 묻기 button, no second 'new' above the list", bar.every(id => at(width, "#" + id, "display") !== "none") && at(width, ".rail-line", "display") === "none" && at(width, "#ask-fab", "display") === "none" && at(width, "#nav-new", "display") === "none", [at(width, ".rail-line", "display"), at(width, "#ask-fab", "display"), at(width, "#nav-new", "display")]);
  check("wide: 'new' above the list and the round 묻기 button on a record", bar.every(id => at(1280, "#" + id, "display") !== "none") && at(1280, "#nav-new", "display") !== "none" && at(1280, "#ask-fab", "display") !== "none");
  $("nav-make").click(); check("menu: make", vis("make-panel") && $("nav-make").getAttribute("aria-expanded") === "true" && vis("make-file")); $("make-file").click(); check("menu: make, new file", vis("dlg-new") && !vis("make-panel")); $("new-close").click();
  $("nav-settings").click(); check("menu: settings", vis("dlg-settings"));
  $("nav-people").click(); check("settings: people", vis("dlg-people")); $("people-back").click(); check("settings: back from people", !vis("dlg-people") && vis("dlg-settings"));
  $("nav-vocab").click(); check("settings: words", vis("view-vocab") && !vis("dlg-settings") && $("nav-settings").getAttribute("aria-current") === "page"); $("vocab-back").click(); check("settings: back from words", vis("dlg-settings") && vis("nav-vocab")); $("set-close").click();
  $("nav-records").click(); check("menu: records", vis("view-records") && $("nav-records").getAttribute("aria-current") === "page");
  await until(() => d.querySelectorAll("#rec-rows tr").length === 20, 4000);

  // 녹음: 톱니바퀴가 카드의 글을 가리지 않게 자리를 비우고, 단추 줄은 줄을 바꾸고, 긴 마이크 이름은 칸 안에서 잘린다
  for (const width of [360, 390, 640]) {
    check(width + ": recording settings button has its own room on the home card", at(width, ".start-rec .rec-gear", "position") === "absolute" && at(width, ".start-rec .rec-gear", "right") === "8px" && at(width, ".start-rec .start-card", "padding-right") === "96px" && at(width, ".start-rec > .tip-btn", "right") === "48px" && at(width, ".start-wrap > .tip-btn", "position") === "absolute",
      [at(width, ".start-rec .rec-gear", "right"), at(width, ".start-rec .start-card", "padding-right")]);
    check(width + ": the recorder's buttons get a full row and may wrap", at(width, ".recbar", "flex-wrap") === "wrap" && at(width, ".recbtns", "flex") === "1 1 100%" && at(width, ".recbtns", "flex-wrap") === "wrap" && at(width, "#btn-rec-mark", "flex") === "1 1 auto" && at(width, ".recmarks", "flex-wrap") === "wrap",
      [at(width, ".recbtns", "flex"), at(width, "#btn-rec-mark", "flex")]);
    check(width + ": microphone select stays inside its field however long the name", at(width, "#ro-mic", "min-width") === "0px" && at(width, "#ro-mic", "width") === "100%" && at(width, "#ro-mic", "text-overflow") === "ellipsis", [at(width, "#ro-mic", "min-width"), at(width, "#ro-mic", "width")]);
    check(width + ": the settings line next to its button can shrink", at(width, ".recset > div", "min-width") === "0px" && at(width, ".recset > div", "overflow-wrap") === "anywhere" && at(width, "#btn-rec-opts", "flex") === "0 0 auto", [at(width, ".recset > div", "min-width"), at(width, ".recset > div", "overflow-wrap"), at(width, "#btn-rec-opts", "flex")]);
  }
  const rows = () => Array.from(d.querySelectorAll("#rec-rows tr")), first = rows()[0], cellOf = c => first.querySelector("td." + c);
  check("list row: one small line with date, length and folder", /^\d+월 \d+일 \d\d:\d\d · .+ · 골목 장터 모임$/.test(first.querySelector(".meta").textContent), first.querySelector(".meta").textContent);
  check("list row: no empty folder mark", !/—/.test(rows()[2].querySelector(".meta").textContent));
  check("list row: phone uses the line, desktop the cells", at(390, first.querySelector(".meta"), "display") === "block" && at(390, cellOf("num"), "display") === "none" && at(390, cellOf("fold"), "display") === "none" &&
    at(390, first, "display") === "grid" && at(1280, first.querySelector(".meta"), "display") === "none" && !at(1280, cellOf("num"), "display") && !at(1280, first, "display"));
  check("list row: checkbox, star and menu stay", at(390, first.querySelector("input.selbox"), "display") !== "none" && at(390, first.firstElementChild, "display") !== "none" && at(390, first.querySelector(".star-btn"), "display") !== "none" && at(390, first.lastChild, "display") === "block");
  const top = first.getAttribute("data-id"), sel = $("sort-phone");
  sel.value = "asc"; sel.dispatchEvent(new w.Event("change", { bubbles: true }));
  check("order select turns the list around, header arrow follows", rows()[0].getAttribute("data-id") !== top && $("sort-arrow").textContent === "↑" && $("th-created").getAttribute("aria-sort") === "ascending");
  $("sort-created").click();
  check("header button and select stay in step", rows()[0].getAttribute("data-id") === top && sel.value === "desc");
  $("nav-cal").click(); check("no order select in the calendar", !vis(sel)); $("nav-records").click(); check("order select back in the list", vis(sel));

  await w.sorigul.openRecord(MAIN);
  const pane = () => ($("view-rec").getAttribute("data-pane") || "script") + ($("pane-docs").getAttribute("aria-pressed") === "true" ? "+docs" : "+script");
  check("a record opens on its script", pane() === "script+script", pane());
  $("pane-docs").click();
  check("switch to the documents", pane() === "docs+docs" && at(390, "#view-rec .pane", "display") === "none" && at(390, "#view-rec .pane + .pane", "display") === "flex");
  check("wide windows show both either way", at(1280, "#view-rec .pane", "display") === "flex" && at(800, "#view-rec .pane", "display") === "flex");
  await until(() => d.querySelector("#doc-view .stamp"), 3000);
  d.querySelectorAll("#doc-view .stamp")[1].click();
  check("a time mark in the summary leads to that place in the script", pane() === "script+script" && !!d.querySelector("#script-rows .srow.now"));
  $("pane-docs").click(); $("audio").dispatchEvent(new w.Event("timeupdate"));
  check("playing on does not pull the reader away from the documents", pane() === "docs+docs");
  await w.sorigul.openRecord(DOC, { tab: "summary" });
  check("a document just added opens on its summary", pane() === "docs+docs");
  await until(() => d.querySelector("#doc-view .stamp.pg"), 3000);
  d.querySelector("#doc-view .stamp.pg").click(); check("a page mark leads to the text", pane() === "script+script");
  check("no script errors", errors.length === 0, errors.slice(0, 3));
  w.close();
}

// ---------------------------------------------------------------- 2부: 진짜 브라우저
const SIZES = [[390, 844], [360, 740]];
async function phone(page, base, W, H) {
  const tag = W + "x" + H, name = s => tag + " " + s;
  const js = (fn, arg) => page.evaluate(fn, arg);
  const tap = async sel => { await page.click(sel); await sleep(150); };
  const seen = sel => js(s => { const e = document.querySelector(s); if (!e) return false; for (let n = e; n && n.classList; n = n.parentNode) if (n.classList.contains("hidden")) return false; return true; }, sel);
  const wait = (sel, ms) => until(() => seen(sel), ms || 6000);
  // 한 화면을 재고 사진을 남긴다
  const look = async (title, file) => {
    await sleep(250);
    const m = await js(() => {
      const shown = e => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && getComputedStyle(e).visibility !== "hidden"; };
      const rail = document.querySelector(".rail").getBoundingClientRect(), wide = innerWidth;
      const boxes = Array.from(document.querySelectorAll(".view, .askp, .askp-body, .askp-foot, .askp-head, .dialog, .dlg-body, .dlg-foot, .tabs, .rec-top, .dlg-head, .doc-bar, .doc-opts, .pane-head, .find, .player, .pop, .tip")).filter(shown);
      const who = e => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "." + e.className);
      return { doc: document.documentElement.scrollWidth, wide,
        side: boxes.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => who(e) + " " + e.scrollWidth + ">" + e.clientWidth),
        out: Array.from(document.querySelectorAll("button, input, select, textarea, h1, h2, h3, h4, p, b, li, .note")).filter(e => shown(e) && !e.closest(".fcol, .kw-chips, .sr-only, .toast, #print-view"))
          .filter(e => { const r = e.getBoundingClientRect(); return r.left < -1 || r.right > wide + 1; }).slice(0, 5).map(who),
        over: Array.from(document.querySelectorAll("#player, #event-notice > *, .toast.show, .dialog, .menu, .pop, .tip, .askp, .view")).filter(shown).filter(e => {
          const r = e.getBoundingClientRect(); return r.bottom > rail.top + 1 && r.top < rail.bottom - 1; }).filter(e => !e.closest(".view") || e.classList.contains("view")).map(who) };
    });
    check(name(title + ": no sideways scrolling"), m.doc <= m.wide && !m.side.length && !m.out.length, m);
    check(name(title + ": nothing lies over the tab bar"), !m.over.length, m.over);
    await page.screenshot({ path: SHOTS + "/" + W + "-" + file + ".png" });
  };
  const toEnd = async (title, sel, last) => {
    const r = await js(([s, l]) => { const v = document.querySelector(s); v.scrollTop = v.scrollHeight; const all = Array.from(v.querySelectorAll(l)).filter(e => e.getBoundingClientRect().height > 0), e = all[all.length - 1];
      const out = e ? [e.getBoundingClientRect().bottom, document.querySelector(".rail").getBoundingClientRect().top] : null; return out; }, [sel, last]);
    check(name(title + ": the last thing scrolls clear of the tab bar"), !!r && r[0] <= r[1] + 0.5, r);
  };
  const toTop = sel => js(s => { document.querySelector(s).scrollTop = 0; }, sel);

  await page.goto(base + "/");
  await wait("#recent"); await wait("#home-events", 8000);
  await until(() => js(() => document.querySelectorAll("#event-notice > *").length > 0), 45000);      // 일정은 30초마다 살핀다
  await look("home with the event notice", "home-notice");
  check(name("the event notice shows"), await js(() => document.querySelectorAll("#event-notice > *").length > 0));
  await js(() => { Array.from(document.querySelectorAll("#event-notice button")).filter(b => b.textContent === "닫기").forEach(b => b.click()); });

  // 아래쪽 메뉴
  const nav = await js(() => Array.from(document.querySelectorAll(".nav:not(.hidden)")).filter(b => b.offsetWidth).map(b => { const r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { id: b.id, w: r.width, h: r.height, l: r.left, r: r.right, b: r.bottom, sw: b.scrollWidth, cw: b.clientWidth, hit: !!hit && b.contains(hit) }; }));
  const bar = await js(() => { const r = document.querySelector(".rail").getBoundingClientRect(); return [r.top, r.bottom, r.width, innerHeight, innerWidth]; });
  check(name("the menu sits at the bottom, full width"), Math.abs(bar[1] - bar[3]) < 1 && bar[0] > bar[3] - 90 && bar[2] === bar[4], bar);
  check(name("six menu items, all on screen, 44px or more, none cut"), nav.length === 6 && nav.every(n => n.hit && n.h >= 44 && n.w >= 44 && n.l >= 0 && n.r <= W && n.b <= H && n.sw <= n.cw + 1), nav);
  const newFile = async () => { await tap("#nav-make"); await tap("#make-file"); };
  await tap("#nav-make"); await look("make menu", "make-menu"); await tap("#make-file"); check(name("the 새 작업 panel opens a new file"), await seen("#dlg-new")); await tap("#new-close");
  for (const [id, sel, close] of [["records", "#view-records"], ["cal", "#cal"], ["settings", "#dlg-settings", "#set-close"], ["home", "#view-home"]]) {
    await tap("#nav-" + id); check(name("menu opens " + id), await seen(sel)); if (close) await tap(close);
  }

  // 홈
  const home = await js(() => Array.from(document.querySelectorAll("#recent .rrow")).map(r => { const t = r.querySelector(".ttlwrap").getBoundingClientRect(), m = r.querySelector(".when").getBoundingClientRect(); return [t.width, t.bottom <= m.top + 1]; }));
  check(name("home recent: titles 150px or wider, details below"), home.length === 6 && home.every(x => x[0] >= 150 && x[1]), home);
  check(name("home: the recording settings button does not lie on the card's words"), await js(() => { const g = document.getElementById("btn-home-rec-opts").getBoundingClientRect();
    return g.width >= 40 && g.height >= 40 && g.right <= innerWidth && Array.from(document.querySelectorAll(".start-rec .start-card b, .start-rec .start-card span")).every(e => { const r = e.getBoundingClientRect(); return r.right <= g.left || r.bottom <= g.top || r.top >= g.bottom; }); }));
  await tap("#btn-home-rec-opts"); await look("recording settings", "rec-options");
  await tap("#ro-adv-btn"); await look("recording settings, unfolded", "rec-options-more");
  await js(() => { const s = document.getElementById("ro-mic"); s.replaceChildren(new Option("아주 긴 이름을 가진 바깥 마이크 (USB 이름표에 적힌 글자가 아주 길어요, 0123456789 0123456789)")); });
  check(name("recording settings: a long microphone name stays in its field"), await js(() => { const b = document.getElementById("ro-mic").getBoundingClientRect(), f = document.getElementById("ro-mic-field").getBoundingClientRect(); return b.width > 150 && b.right <= f.right + 1 && b.right <= innerWidth; }));
  await js(() => { const b = document.querySelector("#dlg-rec-opts .dlg-body"); b.scrollTop = b.scrollHeight; }); await look("recording settings, end", "rec-options-end"); await tap("#ro-close");
  await look("home", "home"); await toEnd("home", "#view-home", ".page > *"); await look("home, lower part", "home-end"); await toTop("#view-home");

  // 새 받아쓰기
  await newFile(); await look("new", "new");
  await page.setInputFiles("#file", ["골목 장터 준비 모임 첫째 날에 녹음한 긴 이름의 파일.mp3", "둘째 날.mp3", "셋째 날.mp3"].map(n => ({ name: n, mimeType: "audio/mpeg", buffer: fs.readFileSync(ROOT + "/t/short.mp3") })));
  await js(() => { const a = document.getElementById("auto"); a.value = "all"; a.dispatchEvent(new Event("change")); });
  check(name("new: file list shows"), await wait("#files-box")); await look("new, three files", "new-files"); await tap("#new-adv-btn");
  for (const [sel, file] of [["#quality", "new-quality"], ["#auto-form", "new-form"], ["#new-memo", "new-end"]]) { await js(s => document.querySelector(s).scrollIntoView({ block: "center" }), sel); await look("new, at " + sel, file); }
  await tap("#new-cancel");
  await js(() => window.sorigul.openDoc(null)); await look("add a document", "add-document"); await tap("#doc-cancel");
  await js(() => window.sorigul.openRecorder()); await look("recorder", "recorder"); await toEnd("recorder", "#view-recorder", ".recbox");
  // 녹음하는 동안에만 보이는 단추와 책갈피 줄 (진짜 마이크 없이 모양만 만들어 잰다)
  await toTop("#view-recorder");
  await js(() => { document.querySelectorAll(".recbtns button").forEach(b => { b.disabled = false; }); document.getElementById("rec-marks").classList.remove("hidden"); document.getElementById("rec-marks-text").textContent = "책갈피 12개 · 마지막 1:02:03"; });
  await look("recorder while recording", "recorder-on");
  check(name("recorder: buttons are whole and do not overlap"), await js(() => { const b = Array.from(document.querySelectorAll(".recbtns button")).filter(e => e.offsetWidth).map(e => [e.getBoundingClientRect(), e.scrollWidth <= e.clientWidth + 1]);
    return b.length >= 3 && b.every(([r, whole], i) => whole && r.right <= innerWidth && b.slice(i + 1).every(([q]) => q.left >= r.right - 0.5 || q.top >= r.bottom - 0.5)); }));
  await page.reload(); await wait("#recent");

  // 내 기록
  await tap("#nav-records"); await wait("#rec-table");
  const list = await js(() => Array.from(document.querySelectorAll("#rec-rows tr")).map(r => {
    const box = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }, parts = [r.querySelector(".ttl b"), r.querySelector(".meta"), r.querySelector(".badges"), r.querySelector(".star-btn"), r.lastChild.firstChild].map(box).filter((b, i) => !i || b[2] - b[0] > 0);
    const hit = (a, b) => a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5;
    let clash = 0; parts.forEach((a, i) => parts.slice(i + 1).forEach(b => { if (hit(a, b)) clash++; }));
    return { w: parts[0][2] - parts[0][0], clash, h: r.getBoundingClientRect().height };
  }));
  check(name("records: titles 150px or wider, nothing overlaps"), list.length === 20 && list.every(x => x.w >= 150 && !x.clash), list.filter(x => x.w < 150 || x.clash));
  check(name("records: the list starts in the upper part"), await js(() => document.getElementById("rec-table").getBoundingClientRect().top < innerHeight * 0.6));
  check(name("records: the search box has room"), await js(() => document.getElementById("rec-q").getBoundingClientRect().width >= 180));
  await look("records", "records"); await toEnd("records", "#view-records", ".pager, #rec-rows tr"); await look("records, end", "records-end"); await toTop("#view-records");
  const before = await js(() => document.querySelector("#rec-rows tr").getAttribute("data-id"));
  await page.selectOption("#sort-phone", "asc"); check(name("records can be sorted"), await js(id => document.querySelector("#rec-rows tr").getAttribute("data-id") !== id, before)); await page.selectOption("#sort-phone", "desc");
  await tap("#rec-rows tr:nth-child(6) td:last-child button"); await look("record menu", "records-menu"); await page.keyboard.press("Escape");
  // 골라 보기의 날짜 칸, 여러 기록을 고를 때 아래에 붙는 막대
  await tap("#btn-filter"); await page.selectOption("#flt-when", "pick"); await look("records, picking days", "records-days"); await page.selectOption("#flt-when", ""); await tap("#btn-filter");
  await js(() => [0, 1].forEach(i => document.querySelectorAll("#rec-rows input.selbox")[i].click())); await look("records, choosing", "records-select");
  check(name("records, choosing: the bar fits the screen and stays above the tabs"), await js(() => {
    const b = document.getElementById("selbar").getBoundingClientRect(), tabs = document.querySelector(".rail").getBoundingClientRect().top;
    return b.left >= 0 && b.right <= innerWidth + 0.5 && b.bottom <= tabs + 0.5 && Array.from(document.querySelectorAll(".selacts button")).every(x => x.scrollWidth <= x.clientWidth + 1);
  }));
  await tap("#sel-close");
  await js(() => Array.from(document.querySelectorAll("#fixed-filters .pick")).find(b => /휴지통/.test(b.textContent)).click()); await wait("#trash-list .rrow"); await look("trash", "trash");
  await js(() => document.querySelector("#fixed-filters .pick").click());
  await tap("#nav-cal"); await tap("#cal-today"); await until(() => js(() => !!document.querySelector(".cal-ev")), 4000);
  const cells = await js(() => Array.from(document.querySelectorAll(".cal-cell")).map(c => c.getBoundingClientRect().width));
  check(name("calendar: wide cells with event marks"), Math.min(...cells) >= (W >= 390 ? 44 : 40) && await seen(".cal-ev"), Math.min(...cells));
  await look("calendar", "calendar"); await toEnd("calendar", "#view-records", "#events-box button"); await look("calendar, end", "calendar-end"); await tap("#nav-records");

  // 기록 화면
  await js(id => window.sorigul.openRecord(id), MAIN); await wait("#player"); await look("record", "record");
  // 기록 정보, 보기 설정, ⋯ 메뉴와 ⓘ 설명: 화면 밖으로 나가지 않는다
  for (const [btn, box, file] of [["#btn-script-view", "#script-view", "record-view"], ["#btn-script-more", "#script-tools", "record-tools"]]) {
    await tap(btn); check(name("record: " + box + " opens"), await seen(box)); await look("record, " + box, file); await page.keyboard.press("Escape"); check(name("record: Escape closes " + box), !await seen(box));
  }
  await tap("#btn-rec-more"); await look("record, its menu", "record-menu"); await tap("#btn-rec-info"); check(name("record: 기록 정보 opens"), await seen("#rec-info")); await look("record, 기록 정보", "record-info");
  await tap("#rec-people-field .tip-btn"); check(name("record: an ⓘ shows its words"), await js(() => { const t = document.querySelector("#rec-people-field .tip").getBoundingClientRect(); return t.height > 20 && t.left >= 0 && t.right <= innerWidth; }));
  await look("record, a tip", "record-tip"); await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
  check(name("record: script text has room"), await js(() => document.querySelector("#script-rows .stext").getBoundingClientRect().width >= innerWidth - 60));
  check(name("record: speaker, bookmark, copy and pencil do not overlap the text"), await js(() => Array.from(document.querySelectorAll("#script-rows .srow")).slice(0, 8).every(r => {
    const t = r.querySelector(".stext").getBoundingClientRect(), k = r.querySelector(".spk").getBoundingClientRect(), b = r.querySelector(".line-btn").getBoundingClientRect(), m = r.querySelector(".mark-btn").getBoundingClientRect(), c = r.querySelector(".copy-btn").getBoundingClientRect();
    return [k, b, m, c].every(x => x.bottom <= t.top + 3) && k.right <= m.left && m.right <= c.left + 1 && c.right <= b.left + 1; })));
  await js(() => { document.getElementById("view-rec").scrollTop = 900; }); await look("record, further down", "record-script");
  check(name("record: switch and player stay in reach"), await js(() => { const s = document.getElementById("pane-sw").getBoundingClientRect(), p = document.getElementById("player").getBoundingClientRect(), v = document.getElementById("view-rec").getBoundingClientRect();
    return Math.abs(s.top - v.top) < 2 && Math.abs(p.bottom - v.bottom) < 2 && p.height > 60 && p.height < 130; }));
  await js(() => document.querySelectorAll("#script-rows .line-btn")[4].click()); await look("record, one line open", "record-line"); await page.keyboard.press("Escape");
  await js(() => document.querySelectorAll("#script-rows button.spk")[1].click()); await look("record, speaker menu", "record-speaker"); await page.keyboard.press("Escape");
  await tap("#btn-script-find"); await page.fill("#script-q", "천막"); await look("record, search", "record-search"); await tap("#script-find-close");
  await toEnd("record script", "#view-rec", "#player"); await look("record, end of script", "record-end"); await toTop("#view-rec");
  await tap("#btn-export"); await look("export menu", "record-export"); await js(() => document.querySelectorAll("#menu .mitem.sub")[1].click()); await look("export menu, one group", "record-export-group"); await page.keyboard.press("Escape");
  await tap("#pane-docs"); check(name("record: documents reachable"), await js(() => document.getElementById("tab-summary").getBoundingClientRect().height > 0 && document.getElementById("script-body").getBoundingClientRect().height === 0));
  await js(() => { document.getElementById("view-rec").scrollTop = document.querySelector(".rec-head").offsetHeight; }); await wait("#ai-ready", 12000);
  for (const t of ["summary", "minutes", "tasks", "memo", "marks", "quiz", "slides"]) {      // 퀴즈와 슬라이드 탭은 만들어 둔 것이 있어서 보인다
    await tap("#tab-" + t); await look("tab " + t, "tab-" + t);
    await toEnd("tab " + t, "#view-rec", t === "marks" ? "#marks-list li, #marks-none" : t === "memo" ? "#memo" : t === "quiz" ? ".quizcard" : t === "slides" ? ".slidecard" : "#doc-view > *, #people > *, #rewrite-box"); await look("tab " + t + ", end", "tab-" + t + "-end");
  }
  await tap("#tab-summary"); await tap("#opt-pill"); await look("summary, form menu", "record-forms"); await page.keyboard.press("Escape"); await tap("#btn-doc-opts"); await look("summary, settings open", "record-options"); await tap("#btn-doc-opts");
  await tap("#btn-doc-more"); await look("document menu", "record-doc-menu"); await tap("#btn-doc-copy-more"); await look("copy menu", "record-copy"); await page.keyboard.press("Escape");
  await tap("#btn-rewrite"); await look("rewrite menu", "record-rewrite"); await page.keyboard.press("Escape");
  await js(() => document.querySelector("#doc-view .stamp").click()); await sleep(400);
  check(name("a time mark in the summary shows that line of the script"), await js(() => { const r = document.querySelector("#script-rows .srow.now"), b = r && r.getBoundingClientRect(); return !!b && b.height > 0 && b.top >= 0 && b.bottom <= document.querySelector(".rail").getBoundingClientRect().top; }));
  await tap("#btn-rec-more"); check(name("record: the ⋯ menu also makes slides and a quiz"), await seen("#rec-more-slides") && await seen("#rec-more-quiz")); await page.keyboard.press("Escape");
  await js(id => window.sorigul.openRecord(id), DOC); await look("document record", "document");

  // 단어장, 사람, 설정, 알림
  await tap("#nav-settings"); await look("settings", "settings"); await tap("#nav-vocab"); await look("words", "words"); await toEnd("words", "#view-vocab", ".vbox");
  await tap("#vocab-back"); await tap("#nav-people"); await look("people", "people"); await tap("#people-back"); check(name("settings: back from the people list"), await seen("#dlg-settings"));
  for (const k of ["tools", "stt", "ai", "cloud", "people", "notify", "data", "about"]) { await tap("#sethead-" + k); check(name("settings: " + k + " unfolds"), await seen("#setgrp-" + k)); await look("settings, " + k, "settings-" + k); }
  await js(() => { const b = document.querySelector("#dlg-settings .dlg-body"); b.scrollTop = b.scrollHeight; }); await look("settings, end", "settings-end"); await tap("#set-close");

  // 묻기 판: 위가 조금 보이고 탭 막대는 가리지 않는다. 화면을 옮기면 이름 줄만 남는다
  await tap("#nav-ask"); check(name("ask panel opens"), await seen("#ask-panel")); await look("ask panel", "ask-panel");
  await tap("#askp-chats"); await wait("#askp-list .chatrow"); await look("ask panel, conversations", "ask-panel-list"); await tap("#askp-list .chatrow .pick"); await wait("#askp-items .askitem"); await look("ask panel, a conversation", "ask-panel-chat");
  await tap("#askp-scope"); await look("ask panel, scope menu", "ask-panel-scope"); await page.keyboard.press("Escape");
  await tap("#nav-records"); check(name("ask panel shrinks to its name bar when another screen opens"), await js(() => { const p = document.getElementById("ask-panel").getBoundingClientRect(), r = document.querySelector(".rail").getBoundingClientRect(); return p.height > 40 && p.height < 80 && Math.abs(p.bottom - r.top) < 2; }));
  await look("ask panel, name bar", "ask-panel-mini"); await toEnd("records under the name bar", "#view-records", ".pager, #rec-rows tr"); await toTop("#view-records"); await tap("#askp-close");
  await tap("#nav-records"); await js(() => document.querySelector("#rec-rows .star-btn").click());
  await js(() => { const t = document.getElementById("toast"); document.getElementById("toast-text").textContent = "‘골목 장터 준비 모임’ 기록을 휴지통으로 옮겼어요."; t.classList.add("show"); });
  await look("toast", "toast");
  check(name("toast is wide enough to read"), await js(() => document.getElementById("toast").getBoundingClientRect().width > 250));

  // 받아쓰는 화면
  await newFile();
  await page.setInputFiles("#file", ["첫째.m4a", "둘째.m4a", "셋째.m4a"].map(n => ({ name: n, mimeType: "audio/mp4", buffer: fs.readFileSync(ROOT + "/t/녹음_테스트.m4a") })));
  await js(() => { const a = document.getElementById("auto"); a.value = "none"; a.dispatchEvent(new Event("change")); }); await tap("#btn-start");
  check(name("progress screen"), await wait("#view-run")); await look("progress", "progress");
  check(name("seven menu items still fit while writing"), await js(() => { const n = Array.from(document.querySelectorAll(".nav:not(.hidden)")).filter(b => b.offsetWidth); return n.length === 7 && n.every(b => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().right <= innerWidth); }));
  await toEnd("progress", "#view-run", ".run-card, #queue");
  await until(() => js(() => { const s = window.sorigul.queueState(); return !s.running && !s.waiting.length; }), 90000);
}

async function desktop(page, base) {
  await page.goto(base + "/"); await sleep(1200);
  const m = await page.evaluate(() => { const r = document.querySelector(".rail").getBoundingClientRect(), v = document.querySelector(".main").getBoundingClientRect(); return [r.left, r.top, r.width, r.height, v.left, innerHeight, getComputedStyle(document.querySelector("footer.quiet")).display]; });
  check("1280x800 the menu is still the left rail", m[0] === 0 && m[1] === 0 && Math.abs(m[2] - 88) < 1 && Math.abs(m[3] - m[5]) < 1 && Math.abs(m[4] - 88) < 1 && m[6] === "flex", m);
  await page.click("#nav-records"); await sleep(500);
  check("1280x800 records are still a table", await page.evaluate(() => getComputedStyle(document.querySelector("#rec-rows tr")).display === "table-row" && getComputedStyle(document.querySelector("#rec-table thead")).display === "table-header-group" && getComputedStyle(document.getElementById("sort-phone")).display === "none"));
  await page.evaluate(id => window.sorigul.openRecord(id), MAIN); await sleep(500);
  check("1280x800 the round 묻기 button is at the bottom right, clear of the player", await page.evaluate(() => { const f = document.getElementById("ask-fab").getBoundingClientRect(), p = document.getElementById("player").getBoundingClientRect(); return f.width >= 44 && innerWidth - f.right < 40 && innerHeight - f.bottom < 80 && (f.left >= p.right - 1 || f.bottom <= p.top + 1); }));
  check("1280x800 script and documents side by side", await page.evaluate(() => { const p = Array.from(document.querySelectorAll("#view-rec .pane")).map(e => e.getBoundingClientRect()); return p[0].width > 300 && p[1].width > 300 && p[1].left >= p[0].right - 1 && document.getElementById("pane-sw").offsetHeight === 0; }));
}

async function partTwo(base) {
  let browser;
  try { browser = await require("playwright").chromium.launch(process.env.PHONE_BROWSER ? { executablePath: process.env.PHONE_BROWSER } : {}); }
  catch (e) { check("layout in a real browser (sizes, overlaps, screenshots): NOT RUN, no browser", false, String(e.message || e).split("\n")[0]); return; }
  fs.mkdirSync(SHOTS, { recursive: true });
  const errors = [];
  const open = async (width, height, touch) => {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: touch ? 2 : 1, hasTouch: touch, isMobile: touch, locale: "ko-KR" });
    await ctx.route("**/*", r => r.request().url().startsWith(base) || /^(blob|data):/.test(r.request().url()) ? r.continue() : r.abort());      // 바깥으로는 나가지 않는다
    const page = await ctx.newPage(); page.on("pageerror", e => errors.push(String(e))); page.on("dialog", x => x.accept().catch(() => {}));
    return page;
  };
  try {
    for (const [W, H] of SIZES) { const page = await open(W, H, true); await phone(page, base, W, H); await page.context().close(); }
    const page = await open(1280, 800, false); await desktop(page, base); await page.context().close();
  } finally { await browser.close(); }
  check("no script errors in the browser", errors.length === 0, errors.slice(0, 3));
}

(async () => {
  const base = await startServer();
  await partOne(base);
  await partTwo(base);
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
