// 기록 달력(달력으로 보기)과 화면 소리 녹음 화면 시험 (jsdom + demo/index.html, 서버 없이).
// 날짜를 2026년 12월 12일 15시(한국 시각)로 고정해서 데모 기록이 늘 같은 날에 놓이게 한다.
// 마이크·화면 공유·오디오 처리기·MediaRecorder 는 모두 흉내 낸 것이다. 실제 화면 소리는 여기서 확인하지 못한다.
// 쓰는 법: node uitest/run_capture.js   (demo/index.html 을 먼저 새로 만든다)
process.env.TZ = "Asia/Seoul";
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, tipText } = require("./kit.js");
const fs = require("fs"), path = require("path");
const { execFileSync } = require("child_process");

execFileSync(process.execPath, [path.join(__dirname, "make_demo.js")], { stdio: "ignore" });
const html = fs.readFileSync(path.join(__dirname, "..", "demo", "index.html"), "utf8");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const FIXED = new Date(2026, 11, 12, 15, 0, 0).getTime();

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 300)));
};
const errors = [];

// ---- 흉내 낸 매체: 트랙, 흐름, 오디오 처리기, 녹음기
function fakeMedia(w, opts) {
  const log = w.__log = { gum: 0, gdm: 0, mr: [], ctx: [], tracks: [] };
  class Track {
    constructor(kind, label) { this.kind = kind; this.label = label; this.stopped = false; this.ls = {}; log.tracks.push(this); }
    stop() { this.stopped = true; }
    addEventListener(t, f) { (this.ls[t] = this.ls[t] || []).push(f); }
    fire(t) { this.stopped = true; (this.ls[t] || []).forEach(f => f({ type: t })); }
  }
  class Stream {
    constructor(tracks) { this.tracks = tracks.slice(); }
    getTracks() { return this.tracks.slice(); }
    getAudioTracks() { return this.tracks.filter(t => t.kind === "audio"); }
    getVideoTracks() { return this.tracks.filter(t => t.kind === "video"); }
    removeTrack(t) { this.tracks = this.tracks.filter(x => x !== t); }
  }
  w.__Track = Track; w.__Stream = Stream;
  w.__mic = "ok"; w.__shareAudio = true;
  const md = {
    getUserMedia(c) {
      log.gum++; log.gumArgs = c;
      if (w.__mic === "deny") return Promise.reject(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
      const s = new Stream([new Track("audio", "mic")]); log.mic = s; return Promise.resolve(s);
    }
  };
  if (opts.display) md.getDisplayMedia = function (c) {
    log.gdm++; log.gdmArgs = c; log.order = (log.order || "") + (log.gum ? "m" : "d");
    if (w.__share === "cancel") return Promise.reject(Object.assign(new Error("cancel"), { name: "NotAllowedError" }));
    const t = [new Track("video", "screen")];
    if (w.__shareAudio) t.push(new Track("audio", "tab"));
    const s = new Stream(t); log.disp = s; return Promise.resolve(s);
  };
  Object.defineProperty(w.navigator, "mediaDevices", { configurable: true, value: md });
  w.AudioContext = class {
    constructor() { this.closed = false; this.sources = []; log.ctx.push(this); }
    createMediaStreamSource(s) { this.sources.push(s); return { connect() {} }; }
    createAnalyser() { return { fftSize: 0, connect() {}, getByteTimeDomainData(b) { b.fill(128); } }; }
    createMediaStreamDestination() { this.dest = { stream: new Stream([new Track("audio", "mix")]) }; return this.dest; }
    close() { this.closed = true; return Promise.resolve(); }
  };
  w.MediaRecorder = class {
    constructor(stream, o) { this.stream = stream; this.opts = o; this.state = "inactive"; log.mr.push(this); }
    static isTypeSupported(t) { return t === "audio/webm;codecs=opus"; }
    start() { this.state = "recording"; }
    pause() { this.state = "paused"; }
    resume() { this.state = "recording"; }
    stop() {
      if (this.state === "inactive") throw Object.assign(new Error("inactive"), { name: "InvalidStateError" });
      this.state = "inactive";
      setTimeout(() => { this.ondataavailable({ data: new w.Blob([new Uint8Array(300)]) }); this.onstop(); }, 20);
    }
  };
}

async function open(hash, setup) {
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e.stack || e.message || e))); vc.on("error", e => errors.push(String(e)));
  const dom = new JSDOM(html, { url: "http://demo.local/index.html" + hash, runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const RealDate = w.Date;
      class FixedDate extends RealDate {
        constructor(...a) { if (a.length) super(...a); else super(FIXED); }
        static now() { return FIXED; }
      }
      w.Date = FixedDate;
      w.Response = Response;
      w.HTMLMediaElement.prototype.pause = () => {}; w.HTMLMediaElement.prototype.play = () => Promise.resolve();
      w.URL.createObjectURL = () => "blob:x"; w.URL.revokeObjectURL = () => {};
      w.HTMLAnchorElement.prototype.click = function () { w.__dl = this.download; };
      answerSure(w, () => true);
      if (setup) setup(w);
    } });
  dom.window.dispatchEvent(new dom.window.Event("load"));
  await sleep(400);
  return dom.window;
}
const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(40); } return false; };

(async () => {
  // ================================================================ 달력으로 보기
  let w = await open("#records"), d = w.document, $ = id => d.getElementById(id);
  const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  const cells = () => Array.from(d.querySelectorAll("#cal-grid .cal-cell"));
  const cell = k => d.querySelector('#cal-grid [data-day="' + k + '"]');
  // 그달의 날만 센다 (앞뒤 달의 흐린 칸도 숫자를 보이지만 여기서는 빼고 본다)
  const counts = () => { const o = {}; cells().filter(c => !c.classList.contains("out")).forEach(c => { const n = c.querySelector(".cal-n"); if (n) o[c.getAttribute("data-day")] = Number(n.textContent); }); return o; };
  const dayRows = () => Array.from(d.querySelectorAll("#cal-day-list .rrow")).map(b => [b.querySelector("b").textContent, b.querySelector(".when").textContent, b.querySelector(".len").textContent]);

  check("list view by default", vis("rec-table") && !vis("cal") && $("nav-records").getAttribute("aria-current") === "page" && !$("nav-cal").getAttribute("aria-current") && d.querySelectorAll("#rec-rows tr").length === 6);
  $("nav-cal").click();
  check("calendar view: table and pager hidden", vis("cal") && !vis("rec-table") && !vis("pager") && $("nav-cal").getAttribute("aria-current") === "page" && !$("nav-records").getAttribute("aria-current"));
  check("the calendar is a place of its own: nothing to remember about the list", w.localStorage.getItem("sorigul.listView") === null);
  check("month title for the fixed date", $("cal-title").textContent === "2026년 12월", $("cal-title").textContent);
  check("weekday initials start on Sunday", d.querySelector(".cal-week").textContent === "일월화수목금토");
  check("December 2026 grid: 5 weeks from Nov 29 to Jan 2", cells().length === 35 && cells()[0].getAttribute("data-day") === "2026-11-29" && cells()[34].getAttribute("data-day") === "2027-01-02" && cells()[2].getAttribute("data-day") === "2026-12-01",
    [cells().length, cells()[0] && cells()[0].getAttribute("data-day")]);
  check("days outside the month dimmed", cell("2026-11-29").classList.contains("out") && cell("2027-01-02").classList.contains("out") && !cell("2026-12-01").classList.contains("out"));
  check("today marked", cell("2026-12-12").classList.contains("today") && d.querySelectorAll("#cal-grid .today").length === 1 && /오늘/.test(cell("2026-12-12").getAttribute("aria-label")));
  check("December counts match the demo records", JSON.stringify(counts()) === JSON.stringify({ "2026-12-02": 1, "2026-12-05": 1, "2026-12-09": 1 }), counts());
  check("cell shows the record title", cell("2026-12-09").querySelector(".cal-t").textContent === "3분기 신제품 출시 회의");
  check("cell aria-label says date and count", cell("2026-12-09").getAttribute("aria-label") === "12월 9일 수요일, 기록 1개" && cell("2026-12-10").getAttribute("aria-label") === "12월 10일 목요일, 기록 없음",
    cell("2026-12-09").getAttribute("aria-label"));
  check("day cells are buttons, one tab stop (today)", cells().every(c => c.tagName === "BUTTON") && cells().filter(c => c.tabIndex === 0).length === 1 && cell("2026-12-12").tabIndex === 0);
  check("month note before a day is picked", vis("cal-day-note") && $("cal-day-note").textContent.includes("3개") && !vis("cal-day-list"), $("cal-day-note").textContent);

  $("cal-prev").click();
  check("previous month: November", $("cal-title").textContent === "2026년 11월" && cells().length === 35 && cells()[0].getAttribute("data-day") === "2026-11-01");
  check("dimmed days of the next month still show their counts", cell("2026-12-02").querySelector(".cal-n").textContent === "1");
  check("November counts", JSON.stringify(counts()) === JSON.stringify({ "2026-11-14": 1, "2026-11-21": 1, "2026-11-28": 1 }), counts());
  cell("2026-11-28").click();
  check("picking a day lists its records (title, time, length)", JSON.stringify(dayRows()) === JSON.stringify([["치과 상담 녹음", "16:12", "6분"]]) && vis("cal-day-list") && $("cal-day-title").textContent.startsWith("11월 28일 토요일"), [dayRows(), $("cal-day-title").textContent]);
  check("picked day pressed", cell("2026-11-28").getAttribute("aria-pressed") === "true" && cells().filter(c => c.getAttribute("aria-pressed") === "true").length === 1);
  d.querySelector("#cal-day-list .rrow").click();
  check("clicking a listed record opens it", await until(() => vis("view-rec") && $("rec-title").value === "치과 상담 녹음", 3000), $("rec-title").value);
  w.sorigul.records();
  check("back to records: calendar and month kept", await until(() => vis("cal") && $("cal-title").textContent === "2026년 11월" && dayRows().length === 1, 3000));
  $("cal-next").click();
  check("next month: December again, Nov 28 still picked but not shown", $("cal-title").textContent === "2026년 12월" && !vis("cal-day-list"));
  cell("2026-11-29").click();
  check("clicking a dimmed day moves to its month", $("cal-title").textContent === "2026년 11월" && cell("2026-11-29").getAttribute("aria-pressed") === "true" && $("cal-day-note").textContent === "이날은 기록이 없어요.", $("cal-day-note").textContent);
  $("cal-today").click();
  check("오늘 goes to this month and picks today", $("cal-title").textContent === "2026년 12월" && cell("2026-12-12").getAttribute("aria-pressed") === "true" && vis("cal-day-note"));
  // 화살표로 옮겨 다니기 (덤)
  cell("2026-12-12").focus();
  cell("2026-12-12").dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  check("arrow down moves focus a week", d.activeElement === cell("2026-12-19") && cell("2026-12-19").tabIndex === 0 && cell("2026-12-12").tabIndex === -1);
  cell("2026-12-19").dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  cell("2026-12-26").dispatchEvent(new w.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  check("arrow past the month end turns the page", $("cal-title").textContent === "2027년 1월" && d.activeElement === cell("2027-01-02"), [$("cal-title").textContent, d.activeElement && d.activeElement.getAttribute("data-day")]);
  $("cal-prev").click(); $("cal-prev").click();

  // 폴더와 찾기를 목록과 똑같이 따른다
  const pickFolder = name => Array.from(d.querySelectorAll(".fitem button.pick")).find(b => b.querySelector(".nm").textContent === name).click();
  pickFolder("개인");
  check("folder filter applies to the calendar", $("cal-title").textContent === "2026년 11월" && JSON.stringify(counts()) === JSON.stringify({ "2026-11-28": 1 }), counts());
  pickFolder("회사");
  check("other folder: November empty", JSON.stringify(counts()) === "{}" && $("cal-day-note").textContent.length > 0);
  pickFolder("전체");
  const q = $("rec-q"); q.value = "면접"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
  check("search applies to the calendar", JSON.stringify(counts()) === JSON.stringify({ "2026-11-21": 1 }), counts());
  q.value = "없는말"; q.dispatchEvent(new w.Event("input", { bubbles: true }));
  check("search with no match: calendar stays, note says so", vis("cal") && !vis("list-empty") && JSON.stringify(counts()) === "{}" && $("cal-day-note").textContent.includes("없는말"), $("cal-day-note").textContent);
  q.value = ""; q.dispatchEvent(new w.Event("input", { bubbles: true }));
  $("nav-records").click();
  check("back to the list", vis("rec-table") && !vis("cal") && d.querySelectorAll("#rec-rows tr").length === 6 && $("nav-records").getAttribute("aria-current") === "page");

  // 새로 열면: 예전 판이 달력으로 기억해 두었더라도 ‘내 기록’은 목록이고, 달력은 달력 단추로 연다
  w = await open("#records", x => { x.localStorage.setItem("sorigul.listView", "cal"); });
  d = w.document;
  check("a new page: 내 기록 is the list whatever an earlier version remembered", vis("rec-table") && !vis("cal") && d.querySelectorAll("#rec-rows tr").length === 6);
  d.getElementById("nav-cal").click();
  check("and 달력 opens the calendar on this month", vis("cal") && !vis("rec-table") && d.getElementById("nav-cal").getAttribute("aria-current") === "page" && d.getElementById("cal-title").textContent === "2026년 12월");

  // ================================================================ 녹음: 소리 고르기
  w = await open("#recorder", x => fakeMedia(x, { display: false }));
  d = w.document;
  check("no getDisplayMedia: source choice hidden", vis("view-recorder") && !vis("rec-src-wrap"));
  d.getElementById("btn-rec-start").click();
  check("mic only: getUserMedia used", await until(() => w.__log.mr.length === 1, 2000) && w.__log.gum === 1 && w.__log.mr[0].stream === w.__log.mic && w.__log.mr[0].state === "recording");
  d.getElementById("btn-rec-stop").click();
  check("mic only: tracks stopped, audio context closed", await until(() => w.__log.mic.getTracks().every(t => t.stopped) && w.__log.ctx.every(c => c.closed), 2000));
  check("mic only: failed start keeps the recording (retry + download)", await until(() => vis("rec-save"), 3000));
  d.getElementById("btn-rec-download").click();
  check("download works", /\.webm$/.test(w.__dl || ""), w.__dl);

  w = await open("#recorder", x => fakeMedia(x, { display: true }));
  d = w.document;
  const src = v => { const r = d.querySelector('input[name="rec-src"][value="' + v + '"]'); r.checked = true; r.dispatchEvent(new w.Event("change", { bubbles: true })); };
  check("getDisplayMedia: three choices shown, mic picked", vis("rec-src-wrap") && d.querySelectorAll('input[name="rec-src"]').length === 3 && d.querySelector('input[name="rec-src"]:checked').value === "mic" && !vis("rec-src-must") && !vis("rec-src-tell"));
  src("screen");
  check("screen picked: the one thing not to forget and the tell-others line", vis("rec-src-must") && vis("rec-src-tell") && d.getElementById("rec-src-must").textContent.includes("소리도 공유"));
  check("how sharing works is behind the ⓘ", !vis("rec-src-hint") && /회의가 열린 곳을 고르고.*화면은 남기지 않고 소리만 녹음해요/.test(tipText(d, "rec-src-hint")), tipText(d, "rec-src-hint"));

  // 소리 없이 공유하면 시작하지 않는다
  w.__shareAudio = false;
  d.getElementById("btn-rec-start").click();
  check("shared without sound: note, no recording", await until(() => vis("rec-msg"), 2000) && d.getElementById("rec-msg").textContent.includes("소리도 공유") && w.__log.mr.length === 0 && w.__log.gum === 0 && !d.getElementById("btn-rec-start").disabled, d.getElementById("rec-msg").textContent);
  check("shared without sound: shared video stopped", w.__log.disp.tracks.length === 0 ? w.__log.tracks.filter(t => t.kind === "video").every(t => t.stopped) : w.__log.disp.getTracks().every(t => t.stopped));
  // 공유 창을 닫으면
  w.__share = "cancel";
  d.getElementById("btn-rec-start").click();
  check("share picker cancelled: friendly note", await until(() => d.getElementById("rec-msg").textContent.includes("고르지 않아서"), 2000) && w.__log.mr.length === 0);
  w.__share = ""; w.__shareAudio = true;

  // 화면 소리
  d.getElementById("btn-rec-start").click();
  await until(() => w.__log.mr.length === 1, 2000);
  let mr = w.__log.mr[0], disp = w.__log.disp;
  check("screen: getDisplayMedia with video+audio, no mic", w.__log.gdmArgs && w.__log.gdmArgs.video === true && w.__log.gdmArgs.audio === true && w.__log.gum === 0);
  check("screen: video dropped right away, only audio recorded", mr && mr.stream === disp && disp.getVideoTracks().length === 0 && disp.getAudioTracks().length === 1 && w.__log.tracks.filter(t => t.kind === "video").every(t => t.stopped));
  check("screen: choices locked while recording", d.querySelector('input[name="rec-src"]').disabled);
  d.getElementById("btn-rec-pause").click();
  check("screen: pause", mr.state === "paused" && d.getElementById("btn-rec-pause").textContent.includes("이어서"));
  d.getElementById("btn-rec-pause").click();
  check("screen: resume", mr.state === "recording");
  // 브라우저의 '공유 중지'
  disp.getAudioTracks()[0].fire("ended");
  check("screen: share stopped -> recording ends cleanly, keeps what was recorded", await until(() => mr.state === "inactive" && vis("rec-save"), 3000) && d.getElementById("toast").textContent.includes("화면 공유가 끝나서"), d.getElementById("toast").textContent);
  check("screen: all tracks stopped, context closed", w.__log.tracks.every(t => t.stopped) && w.__log.ctx.length === 1 && w.__log.ctx[0].closed && !d.querySelector('input[name="rec-src"]').disabled);
  d.getElementById("btn-rec-retry").click();
  check("screen: retry tries the upload again", await until(() => vis("rec-save") && vis("rec-msg"), 3000));

  // 마이크 + 화면 소리
  src("both");
  const nMr = w.__log.mr.length, nCtx = w.__log.ctx.length, nGum = w.__log.gum;
  d.getElementById("btn-rec-start").click();
  await until(() => w.__log.mr.length === nMr + 1, 2000);
  mr = w.__log.mr[nMr]; disp = w.__log.disp;
  const ctx = w.__log.ctx[nCtx];
  check("both: share asked first, then the mic", w.__log.gum === nGum + 1 && /d$/.test(w.__log.order), w.__log.order);
  check("both: one audio context mixes mic and shared sound", w.__log.ctx.length === nCtx + 1 && ctx.dest && mr.stream === ctx.dest.stream && ctx.sources.indexOf(w.__log.mic) >= 0 && ctx.sources.indexOf(disp) >= 0);
  d.getElementById("btn-rec-pause").click();
  check("both: pause", mr.state === "paused");
  d.getElementById("btn-rec-pause").click();
  d.getElementById("btn-rec-stop").click();
  check("both: stop -> mic, shared and mixed tracks stopped, context closed", await until(() => mr.state === "inactive" && w.__log.mic.getTracks().every(t => t.stopped) && disp.getTracks().every(t => t.stopped) && ctx.dest.stream.getTracks().every(t => t.stopped) && ctx.closed, 3000));
  // 화면 소리는 아직 오고 있어도, 마이크가 뽑히면 그때까지 녹음한 것으로 마친다
  await until(() => vis("rec-save"), 3000);
  d.getElementById("btn-rec-start").click(); await until(() => w.__log.mr.length === nMr + 2, 2000);
  mr = w.__log.mr[nMr + 1]; disp = w.__log.disp; w.__log.mic.getAudioTracks()[0].fire("ended");
  check("both: the mic unplugged -> recording ends cleanly, keeps what was recorded", await until(() => mr.state === "inactive" && vis("rec-save"), 3000) && disp.getTracks().every(t => t.stopped) && d.getElementById("toast").textContent.includes("마이크 연결이 끊겨서"), d.getElementById("toast").textContent);
  // 마이크를 못 쓰면 공유도 닫는다
  w.__mic = "deny";
  const nMr2 = w.__log.mr.length;
  d.getElementById("btn-rec-start").click();
  check("both: mic denied -> mic note, shared tracks stopped", await until(() => d.getElementById("rec-msg").textContent.includes("마이크"), 2000) && w.__log.disp.getTracks().every(t => t.stopped) && w.__log.mr.length === nMr2);
  w.__mic = "ok";
  // 녹음하다 다른 화면으로 가면 버리고 정리한다
  src("screen");
  d.getElementById("btn-rec-start").click();
  await until(() => w.__log.mr.length === nMr2 + 1, 2000);
  const ctx2 = w.__log.ctx[w.__log.ctx.length - 1];
  w.sorigul.home();
  check("leaving while recording: discarded and cleaned up", await until(() => w.__log.disp.getTracks().every(t => t.stopped) && ctx2.closed, 2000));

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed " + (e.stack || e)); process.exit(1); });
