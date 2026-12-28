// 일정 파일(.ics)을 달력에 가져와 일정으로 녹음·받아쓰기, 할 일을 캘린더 파일로 저장하는 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1).
// 화면의 날짜는 2026년 12월 12일 15시(한국 시각)로 고정한다. 마이크와 MediaRecorder 는 흉내 낸 것이다. 일정과 이름은 모두 지어낸 것이다.
// 서버의 날짜는 고정할 수 없어서 되풀이 일정을 펼치는 것은 t/test_events.py 에서 본다.
// 쓰는 법: node uitest/run_events.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-events)
process.env.TZ = "Asia/Seoul";
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, openPart } = require("./kit.js");
const fs = require("fs"), net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-events";
const PY = process.env.PY || ROOT + "/venv/bin/python";
const FIXED = new Date(2026, 11, 12, 15, 0, 0).getTime();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 400)));
};
const procs = [];
process.on("exit", () => procs.forEach(p => { try { process.kill(p.pid); } catch (e) {} }));
const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(40); } return false; };

const RID = "20261212-100000-abcdef";
const TASKS = "하늘 | 받침 사기 | 금요일 | [00:10]\n노을 | 물 주기 | - | -\n바람 | 화분 가게에 전화하기 | 12월 24일 | -";
const ics = evs => "BEGIN:VCALENDAR\r\nVERSION:2.0\r\n" + evs.map(e => "BEGIN:VEVENT\r\n" + e.join("\r\n") + "\r\nEND:VEVENT\r\n").join("") + "END:VCALENDAR\r\n";
const MEET = ["UID:meet@test", "DTSTART;TZID=Asia/Seoul:20261212T160000", "DTEND;TZID=Asia/Seoul:20261212T173000", "SUMMARY:화분/받침 고르기", "LOCATION:3층\\, 온실",
  "ATTENDEE;CN=이하늘:mailto:a@example.com", "ATTENDEE;CN=박노을:mailto:b@example.com"];
const TRIP = ["UID:trip@test", "DTSTART;VALUE=DATE:20261222", "DTEND;VALUE=DATE:20261225", "SUMMARY:씨앗 나눔 여행"];
const YEAR = ["UID:year@test", "DTSTART;VALUE=DATE:20261212", "SUMMARY:온실 생일", "RRULE:FREQ=YEARLY"];
const ODD = ["UID:odd@test", "DTSTART;TZID=Moon/Crater:20261202T090000", "SUMMARY:달 구경"];

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  const PORT = await freePort(), base = "http://127.0.0.1:" + PORT;
  const srv = spawn(PY, [WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT)],
    { env: Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:9" }),
      stdio: ["ignore", fs.openSync(WORK + "/server.out", "w"), fs.openSync(WORK + "/server.err", "w")] });
  procs.push(srv);
  if (!await until(async () => (await fetch(base + "/api/ping")).ok, 15000)) { console.log("FAIL server did not start"); process.exit(1); }
  const server = async p => (await fetch(base + p)).json();
  const html = await (await fetch(base + "/")).text();

  const errors = [];
  async function open() {
    const vc = new VirtualConsole(), st = { calls: [], saved: [], confirms: [], yes: true, blob: null };
    vc.on("jsdomError", e => errors.push(String(e.stack || e))); vc.on("error", e => errors.push(String(e)));
    const dom = new JSDOM(html, { url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
      beforeParse(w) {
        const RealDate = w.Date;
        w.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(FIXED); } static now() { return FIXED; } };
        const bytes = b => new Promise(res => { const r = new w.FileReader(); r.onload = () => res(Buffer.from(new Uint8Array(r.result))); r.readAsArrayBuffer(b); });
        w.fetch = async (u, o = {}) => {
          const opts = { method: o.method || "GET", headers: o.headers };
          if (typeof o.body === "string") opts.body = o.body; else if (o.body instanceof w.Blob) opts.body = await bytes(o.body);
          st.calls.push(opts.method + " " + u);
          return fetch(new URL(u, base), opts);
        };
        w.URL.createObjectURL = b => { st.blob = b; return "blob:x"; }; w.URL.revokeObjectURL = () => {};
        w.HTMLAnchorElement.prototype.click = function () { if (this.download) st.saved.push({ name: this.download, blob: st.blob }); };
        w.HTMLMediaElement.prototype.play = () => Promise.resolve(); w.HTMLMediaElement.prototype.pause = () => {};
        answerSure(w, t => { st.confirms.push(t); return st.yes; });
        const track = { stop() {}, addEventListener() {}, kind: "audio" };
        Object.defineProperty(w.navigator, "mediaDevices", { configurable: true, value: { getUserMedia: () => Promise.resolve({ getTracks: () => [track], getAudioTracks: () => [track] }) } });
        w.MediaRecorder = class {
          constructor() { this.state = "inactive"; }
          static isTypeSupported() { return true; }
          start() { this.state = "recording"; }
          stop() { this.state = "inactive"; setTimeout(() => { this.ondataavailable({ data: new w.Blob([SOUND]) }); this.onstop(); }, 20); }
        };
      } });
    dom.window.dispatchEvent(new dom.window.Event("load"));
    await until(() => dom.window.sorigul, 3000);
    return { w: dom.window, d: dom.window.document, st };
  }
  const SOUND = new Uint8Array(fs.readFileSync(ROOT + "/t/short.mp3"));
  let { w, d, st } = await open();
  const $ = id => d.getElementById(id);
  const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  const cell = k => d.querySelector('#cal-grid [data-day="' + k + '"]');
  const marked = () => Array.from(d.querySelectorAll("#cal-grid .cal-ev")).map(x => x.closest(".cal-cell").getAttribute("data-day"));
  const rows = box => Array.from($(box).querySelectorAll("[data-event]")).map(r => [r.querySelector("b").textContent, r.querySelector(".note").textContent]);
  const press = (box, text, i) => Array.from($(box).querySelectorAll("button")).filter(b => b.textContent === text)[i || 0].click();
  const give = (id, list) => { Object.defineProperty($(id), "files", { configurable: true, value: list }); $(id).dispatchEvent(new w.Event("change")); };
  const imp = (text, name) => give("events-file", [new w.File([text], name || "일정.ics", { type: "text/calendar" })]);

  // ================================================================ 기록이 하나도 없을 때도 가져올 수 있다
  check("home: no event block without events", await until(() => vis("recent-empty"), 3000) && !vis("home-events"));
  w.sorigul.records(); $("vw-cal").click();
  check("no records yet: guide and calendar both shown", await until(() => vis("list-empty") && vis("cal") && vis("btn-events-import"), 3000) && !vis("btn-events-clear"));
  check("file input takes calendar files, note says where events live", $("events-file").getAttribute("accept") === ".ics,text/calendar" && $("events-box").textContent.includes("이 PC에만 있어요"));
  imp("그냥 글", "a.ics");
  check("not a calendar file: reason shown", await until(() => $("events-msg").textContent.includes("일정 파일이 아니에요"), 3000) && marked().length === 0, $("events-msg").textContent);
  imp("x".repeat(2 * 1048576 + 1));
  check("too big: refused in the page", $("events-msg").textContent.includes("2MB") && st.calls.filter(c => c.includes("events/import")).length === 1);
  cell("2026-12-12").focus();
  imp(ics([MEET, TRIP, YEAR, ODD]));
  check("import: marks on the event days", await until(() => marked().length === 5, 3000) && marked().join() === "2026-12-02,2026-12-12,2026-12-22,2026-12-23,2026-12-24", marked());
  check("import: tells what was simplified", ["일정 4개를 가져왔어요", "복잡한 일정 1개", "시간대를 알 수 없는 일정 1개"].every(t => $("events-msg").textContent.includes(t)), $("events-msg").textContent);
  check("marks have words, records count separately", cell("2026-12-12").getAttribute("aria-label") === "12월 12일 토요일, 오늘, 기록 없음, 일정 2개" && !cell("2026-12-12").querySelector(".cal-n"), cell("2026-12-12").getAttribute("aria-label"));
  check("clear button appears", vis("btn-events-clear"));

  cell("2026-12-12").click();
  check("day list: all-day first, then time, place, people", vis("cal-day-events") && JSON.stringify(rows("cal-day-events")) ===
    JSON.stringify([["온실 생일", "종일"], ["화분/받침 고르기", "16:00~17:30 · 3층, 온실 · 이하늘, 박노을"]]), rows("cal-day-events"));
  check("focus stays on the picked day", d.activeElement === cell("2026-12-12"));
  cell("2026-12-23").click();
  check("event over several days", JSON.stringify(rows("cal-day-events")) === JSON.stringify([["씨앗 나눔 여행", "12월 22일~12월 24일"]]), rows("cal-day-events"));
  cell("2026-12-02").click();
  check("unknown time zone flagged", rows("cal-day-events")[0][1].includes("시간대를 알 수 없어"), rows("cal-day-events"));
  $("cal-next").click();
  check("next month: no marks inside it, list hidden", $("cal-title").textContent === "2027년 1월" && await until(() => marked().length === 0, 3000) && !vis("cal-day-events"));
  $("cal-prev").click();
  check("back: marks again", await until(() => marked().length === 5, 3000));
  imp(ics([MEET]));
  check("same file again updates, no doubles", await until(() => $("events-msg").textContent.includes("이미 있던 일정 1개"), 3000) && (await server("/api/events")).total === 4, $("events-msg").textContent);

  // ================================================================ 홈의 오늘 일정, 파일 받아쓰기
  w.sorigul.home();
  check("home: today's events", await until(() => vis("home-events") && rows("home-events-list").length === 2, 3000) && rows("home-events-list")[1][0] === "화분/받침 고르기");
  $("card-file").click();
  check("plain new dialog has no title field", vis("dlg-new") && !vis("new-title-field") && $("new-memo").value === "");
  $("new-cancel").click();
  press("home-events-list", "이 일정으로 파일 받아쓰기", 1);
  const MEMO = "일정 이름: 화분/받침 고르기\n때: 2026년 12월 12일 토요일 16:00~17:30\n곳: 3층, 온실\n참석자: 이하늘, 박노을";
  check("new dialog: title and memo from the event", vis("dlg-new") && vis("new-title-field") && $("new-title").value === "화분/받침 고르기" && $("new-memo").value === MEMO, $("new-memo").value);
  $("auto").value = "none";
  give("file", [new w.File([SOUND], "가나다.mp3")]);
  $("btn-start").click();
  check("transcribed: record opens with the event title", await until(() => vis("view-rec") && $("rec-title").value === "화분/받침 고르기", 15000), $("rec-title").value);
  const url = st.calls.find(c => c.startsWith("POST /api/start"));
  check("start request carries title and event", /&title=[^&]+&event=[0-9a-f]{16}/.test(url || ""), url);
  const ev = (await server("/api/events")).events.find(e => e.uid === "meet@test");
  const rec1 = await server("/api/record?id=" + ev.rid);
  check("record: memo, file name kept, linked to the event", rec1.memo === MEMO && rec1.filename === "가나다.mp3" && rec1.title === "화분/받침 고르기", rec1.memo);
  w.sorigul.home();
  check("event now offers the record", await until(() => rows("home-events-list").length === 2 && Array.from($("home-events-list").querySelectorAll("button")).some(b => b.textContent === "기록 보기"), 3000));
  press("home-events-list", "기록 보기");
  check("기록 보기 opens it", await until(() => vis("view-rec") && $("rec-title").value === "화분/받침 고르기", 3000));

  // ================================================================ 일정으로 녹음
  w.sorigul.records();
  $("cal-today").click();
  await until(() => rows("cal-day-events").length === 2, 3000);
  press("cal-day-events", "이 일정으로 녹음", 0);
  check("recorder: title and memo from the event", vis("view-recorder") && $("recorder-title").value === "온실 생일" && $("recorder-memo").value === "일정 이름: 온실 생일\n때: 2026년 12월 12일 토요일 종일", $("recorder-memo").value);
  st.calls.length = 0;
  $("btn-rec-start").click();
  await until(() => !$("btn-rec-stop").disabled, 2000);
  $("btn-rec-stop").click();
  check("recorded and transcribed", await until(() => vis("view-rec") && $("rec-title").value === "온실 생일", 15000), $("rec-title").value);
  const start2 = st.calls.find(c => c.startsWith("POST /api/start")) || "";
  check("recording: marked as hand-titled, linked", start2.includes("&titled=1") && !!(await server("/api/events")).events.find(e => e.uid === "year@test").rid, start2);
  w.sorigul.openRecorder();
  check("plain recorder: default title again", $("recorder-title").value === "2026-12-12 녹음" && $("recorder-memo").value === "");

  // 파일 여러 개: 제목에 번호, 첫 기록만 일정에
  w.sorigul.records(); cell("2026-12-22").click();
  await until(() => rows("cal-day-events").length === 1, 3000);
  press("cal-day-events", "이 일정으로 파일 받아쓰기");
  $("auto").value = "none"; $("new-title").value = "나눔";
  give("file", [new w.File([SOUND], "1.mp3"), new w.File([SOUND], "2.mp3")]);
  $("btn-start").click();
  check("two files: numbered titles", await until(async () => (await server("/api/records")).records.filter(r => /^나눔 [12]$/.test(r.title)).length === 2, 20000), (await server("/api/records")).records.map(r => r.title));
  const trip = (await server("/api/events")).events.find(e => e.uid === "trip@test");
  check("two files: the event keeps the first record", (await server("/api/record?id=" + trip.rid)).title === "나눔 1");

  // ================================================================ 할 일을 캘린더 파일로
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID + ".json", JSON.stringify({ id: RID, title: "화분: 회의", filename: "가.m4a", created: FIXED / 1000, date: "2026-12-12", people: "",
    duration: 60, script: "[00:00] 받침을 삽니다.\n", segments: [{ start: 0, end: 3, text: "받침을 삽니다." }], docs: { summary: { text: "- 받침" }, tasks: { text: TASKS } } }));
  await w.sorigul.openRecord(RID, { tab: "summary" });
  w.sorigul.setDocTab("summary");
  check("button only on the to-do tab", !vis("tasks-ics"));
  w.sorigul.setDocTab("tasks");
  check("to-do tab: the button is in the ⋯ menu", openPart(d, "btn-doc-more").contains($("tasks-ics")) && vis("tasks-ics") && $("btn-tasks-ics").textContent === "캘린더 파일로 저장 (.ics)");
  st.saved.length = 0;
  $("btn-tasks-ics").click();
  check("the menu closes and the answer is said on the page", !vis("doc-more") && !$("doc-more").contains($("tasks-ics-note")) && vis("tasks-ics-note"));
  check("saved, and says how many were left out", await until(() => st.saved.length === 1, 3000) && st.saved[0].name === "화분_ 회의_할일.ics" && /^text\/calendar/.test(st.saved[0].blob.type) &&
    $("tasks-ics-note").textContent.includes("할 일 2개를 저장했어요. 날짜가 없는 1개는 뺐어요."), [st.saved.map(x => x.name), $("tasks-ics-note").textContent]);
  const text = await new Promise(res => { const r = new w.FileReader(); r.onload = () => res(r.result); r.readAsText(st.saved[0].blob); });
  check("file: two all-day events, CRLF", text.split("BEGIN:VEVENT").length === 3 && text.includes("DTSTART;VALUE=DATE:20261218\r\n") && text.includes("DTSTART;VALUE=DATE:20261224\r\n") && text.includes("SUMMARY:하늘: 받침 사기\r\n"), text);
  $("btn-doc-edit").click();
  check("hidden while editing", !vis("tasks-ics"));
  $("doc").value = "노을 | 물 주기 | - | -"; $("doc").dispatchEvent(new w.Event("input", { bubbles: true }));
  $("btn-doc-edit").click();
  $("btn-tasks-ics").click();
  check("no dates at all: message, no file", await until(() => $("tasks-ics-note").textContent.includes("저장하지 않았어요"), 3000) && st.saved.length === 1, $("tasks-ics-note").textContent);
  w.sorigul.setDocTab("ask");
  check("hidden on other tabs", !vis("tasks-ics") && !vis("doc-acts") && $("tasks-ics-note").textContent === "");

  // ================================================================ 모두 지우기
  w.sorigul.records(); $("cal-today").click();
  await until(() => marked().length === 5, 3000);
  st.yes = false; $("btn-events-clear").click(); await sleep(150);
  check("clear asks first", st.confirms.some(t => t.includes("일정을 모두 지울까요")) && (await server("/api/events")).total === 4);
  st.yes = true; $("btn-events-clear").click();
  check("cleared: marks, rows and button gone, records stay", await until(() => marked().length === 0 && !vis("cal-day-events") && !vis("btn-events-clear"), 3000) &&
    (await server("/api/events")).total === 0 && (await server("/api/records")).records.length === 5, (await server("/api/records")).records.length);
  w.sorigul.home();
  check("home block gone", await until(() => !vis("home-events"), 3000));

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed " + (e.stack || e)); process.exit(1); });
