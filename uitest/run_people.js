// 사람 목록·참석자 고르기와 휴지통 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1). 기록 파일은 직접 만들어 두고, 마이크는 흉내 낸다.
// 이름과 글은 모두 지어낸 것이다. 쓰는 법: node uitest/run_people.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-people)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, openInfo } = require("./kit.js");
const fs = require("fs"), net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-people";
const PY = process.env.PY || ROOT + "/venv/bin/python";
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

const RID = "20261222-100000-aaaaaa", OLD = "20261222-090000-bbbbbb", RECS = WORK + "/Sorigul/기록/";
const make = (rid, title, more) => Object.assign({ id: rid, title, filename: "가.m4a", created: Date.now() / 1000 - 60, date: "2026-12-22", people: "", duration: 60,
  script: "[00:00] 참석자 1: 초록 받침으로 정했어요.\n\n[00:10] 참석자 2: 물은 월요일에 줍니다.",
  segments: [{ start: 0, end: 5, text: "초록 받침으로 정했어요.", spk: 1 }, { start: 10, end: 15, text: "물은 월요일에 줍니다.", spk: 2 }],
  docs: { summary: { text: "- 초록 받침 [00:00]" } }, folder: "", star: false, memo: "", audio: rid + ".m4a" }, more);

// 이름과 표시가 문단마다 나오는 기록: 1번은 김하나, 2번은 최 과장으로 바꾸고 3번은 그대로 둔다
const KW = "20261130-090000-abc123";
const KW_LINES = [[1, "이하늘 님이 화분을 봐요. 김하나가 왔어요."], [2, "비료를 사고 화분을 옮겨요."], [3, "과장 광고는 그만해요. 김하나 씨 거름도 봐요."], [1, "이하늘가 비료를 줘요. 과장 말고요."],
  [2, "거름이 좋고 화분이 커요. 참석자 3 말이 맞아요."], [3, "이하늘는 비료와 거름을 알아요. 과장이 심해요."], [1, "최 과장, 이하늘의 화분이에요."], [2, "네."], [3, "참석자 3 이에요."], [1, "좋아요."]];
const KW_TALK = { script: KW_LINES.map((x, i) => "[00:" + String(i * 5).padStart(2, "0") + "] 참석자 " + x[0] + ": " + x[1]).join("\n\n"),
  segments: KW_LINES.map((x, i) => ({ start: i * 5, end: i * 5 + 4, text: x[1], spk: x[0] })) };

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true }); fs.mkdirSync(RECS);
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  for (const r of [make(RID, "화분 회의", { rewrites: { mail: { text: "제목: 화분\n\n안녕하세요.", of: "summary", made: 1, model: "m", src: "x" } } }), make(OLD, "예전 기록", { people: "예전에 적은 이름" })]) {
    fs.writeFileSync(RECS + r.id + ".json", JSON.stringify(r)); fs.writeFileSync(RECS + r.id + ".m4a", "소리 아님");
  }
  const PORT = await freePort(), base = "http://127.0.0.1:" + PORT;
  procs.push(spawn(PY, [WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT)],
    { env: Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:9" }),
      stdio: ["ignore", fs.openSync(WORK + "/server.out", "w"), fs.openSync(WORK + "/server.err", "w")] }));
  if (!await until(async () => (await fetch(base + "/api/ping")).ok, 15000)) { console.log("FAIL server did not start"); process.exit(1); }
  const server = async p => (await fetch(base + p)).json();
  const post = async (p, o) => (await fetch(base + p, { method: "POST", body: JSON.stringify(o || {}) })).json();
  const day = new Date(), key8 = day.getFullYear() + String(day.getMonth() + 1).padStart(2, "0") + String(day.getDate()).padStart(2, "0");
  await fetch(base + "/api/events/import", { method: "POST", body: "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:a@test\r\nSUMMARY:화분 고르기\r\nDTSTART;VALUE=DATE:" + key8 +
    "\r\nATTENDEE;CN=이하늘:mailto:a@test.invalid\r\nATTENDEE;CN=최바람:mailto:b@test.invalid\r\nATTENDEE;CN=정노을:mailto:c@test.invalid\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n" });
  const html = await (await fetch(base + "/")).text();

  const errors = [], confirms = [], calls = [], gates = [];
  const gate = path => { const g = { path, held: [], one: () => until(() => g.held.length > 0, 5000).then(ok => { if (ok) g.held.shift()(); return ok; }), open: () => { gates.splice(gates.indexOf(g), 1); g.held.splice(0).forEach(go => go()); } }; gates.push(g); return g; };
  let yes = true, loads = 0;
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e.stack || e))); vc.on("error", e => errors.push(String(e)));
  const SOUND = new Uint8Array(fs.readFileSync(ROOT + "/t/short.mp3"));
  const w = new JSDOM(html, { url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const bytes = b => new Promise(res => { const r = new w.FileReader(); r.onload = () => res(Buffer.from(new Uint8Array(r.result))); r.readAsArrayBuffer(b); });
      w.fetch = async (u, o = {}) => {
        const opts = { method: o.method || "GET", headers: o.headers };
        if (typeof o.body === "string") opts.body = o.body; else if (o.body instanceof w.Blob) opts.body = await bytes(o.body);
        calls.push(opts.method + " " + u);
        const res = await fetch(new URL(u, base), opts), gate = gates.find(g => u.indexOf(g.path) === 0);      // 서버는 이미 답했고, 화면에 닿는 때만 시험이 정한다
        if (gate) await new Promise(go => gate.held.push(go));
        return res;
      };
      answerSure(w, t => { confirms.push(t); return yes; });
      w.HTMLMediaElement.prototype.play = () => Promise.resolve(); w.HTMLMediaElement.prototype.pause = () => {}; w.HTMLMediaElement.prototype.load = () => { loads++; };
      const track = { stop() {}, addEventListener() {}, kind: "audio" };
      Object.defineProperty(w.navigator, "mediaDevices", { configurable: true, value: { getUserMedia: () => Promise.resolve({ getTracks: () => [track], getAudioTracks: () => [track] }) } });
      w.MediaRecorder = class {
        constructor() { this.state = "inactive"; }
        static isTypeSupported() { return true; }
        start() { this.state = "recording"; }
        stop() { this.state = "inactive"; setTimeout(() => { this.ondataavailable({ data: new w.Blob([SOUND]) }); this.onstop(); }, 20); }
      };
    } }).window;
  const d = w.document, $ = id => d.getElementById(id);
  const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  const key = (e, k, more) => e.dispatchEvent(new w.KeyboardEvent("keydown", Object.assign({ key: k, bubbles: true, cancelable: true }, more)));
  const type = (id, v) => { $(id).value = v; $(id).dispatchEvent(new w.Event("input", { bubbles: true })); };
  const chips = id => Array.from($(id).querySelectorAll(".chip")).map(c => c.textContent + (c.classList.contains("new") ? "*" : ""));
  const opts = id => Array.from($(id + "-list").children).map(b => b.textContent);
  const open = id => { w.sorigul.openRecord(id); return until(() => vis("view-rec") && $("rec-title").value === (id === RID ? "화분 회의" : id === KW ? "낱말 많은 회의" : "예전 기록"), 4000); };
  const waitRec = (id, fn) => until(async () => fn(await server("/api/record?id=" + id)), 5000);
  await until(() => w.sorigul && calls.some(c => /\/api\/people/.test(c)), 4000);

  // ---- 사람 목록 창
  $("nav-settings").click(); $("nav-people").click();
  check("people dialog from the settings, empty, says it stays here", await until(() => vis("dlg-people") && vis("people-none"), 2000) && /이 기기의 소리글 안에만 있고 밖으로 보내지 않아요/.test($("dlg-people").textContent));
  $("person-save").click();
  check("a name is needed", vis("people-error") && /이름을 적어/.test($("people-error").textContent));
  type("person-name", "이하늘"); type("person-org", "초록상사"); type("person-email", "sky@test.invalid"); $("person-save").click();
  check("person added", await until(() => $("people-rows").children.length === 1, 3000) && /이하늘\(초록상사\)sky@test\.invalid · 기록 0개/.test($("people-rows").textContent) && $("person-name").value === "", $("people-rows").textContent);
  type("person-name", "이하늘"); key($("person-name"), "Enter");
  check("same name refused", await until(() => /이미 목록에 있어요/.test($("people-error").textContent), 3000));
  $("people-rows").querySelectorAll("button")[0].click();      // 적던 이름이 남아 있어서 먼저 묻는다 (답은 answerSure)
  check("edit fills the form", await until(() => $("person-org").value === "초록상사", 1000) && $("person-save").textContent === "저장" && vis("person-cancel"));
  type("person-note", "금요일에 바쁨"); $("person-save").click();
  check("edited", await until(() => /금요일에 바쁨/.test($("people-rows").textContent), 3000) && $("person-save").textContent === "추가");
  $("people-back").click(); check("the arrow leads back to the settings it was opened from", !vis("dlg-people") && vis("dlg-settings") && vis("nav-people"));
  $("nav-people").click(); $("people-done").click(); if (vis("dlg-settings")) $("set-done").click();

  // ---- 기록 화면
  check("record opens", await open(RID));
  check("picker and the free text box", openInfo(d).contains($("rec-attend-add")) && vis("rec-attend-add") && vis("rec-people") && $("rec-people").value === "" && chips("rec-attend").length === 0);
  $("rec-attend-add").focus(); type("rec-attend-add", "하늘");
  check("type-ahead over the list, with a choice to add", JSON.stringify(opts("rec-attend")) === '["이하늘(초록상사)","‘하늘’ 새로 넣기"]' && $("rec-attend-add").getAttribute("aria-expanded") === "true", opts("rec-attend"));
  key($("rec-attend-add"), "Enter", { isComposing: true });
  check("Enter while composing Korean does nothing", chips("rec-attend").length === 0 && $("rec-attend-add").value === "하늘");
  key($("rec-attend-add"), "ArrowDown"); key($("rec-attend-add"), "Enter");
  check("arrow and Enter pick a person", JSON.stringify(chips("rec-attend")) === '["이하늘(초록상사)"]' && $("rec-attend-add").value === "", chips("rec-attend"));
  check("attendees saved", await waitRec(RID, r => r.people === "이하늘(초록상사)" && r.people_ids.length === 1));
  type("rec-attend-add", "박바다"); key($("rec-attend-add"), "Enter");
  check("Enter adds a new name to the list at once", await waitRec(RID, r => r.people === "이하늘(초록상사), 박바다") && (await server("/api/people")).people.length === 2);
  type("rec-people", "손님 두 분");
  check("free text is kept after the chosen people", await waitRec(RID, r => r.people === "이하늘(초록상사), 박바다, 손님 두 분" && r.people_extra === "손님 두 분"));
  check("mail text starts with the addresses", await until(() => { const c = d.querySelector('#rewrite-list [data-to="mail"] .rwtext'); return c && c.textContent.indexOf("받는 사람: sky@test.invalid\n제목: 화분") === 0; }, 3000), $("rewrite-list").textContent);
  const group = name => { const all = Array.from($("spk-list").children), at = all.findIndex(e => e.classList.contains("mlabel") && e.textContent === name), out = []; for (let i = at + 1; at >= 0 && i < all.length && !all[i].classList.contains("mlabel"); i++) out.push(all[i]); return out; };
  $("script-rows").querySelector("button.spk").click(); $("spk-all").click();
  check("speaker rename offers the attendees first", vis("spk-pop") && group("이 기록의 참석자").map(b => b.textContent).join() === "이하늘(초록상사),박바다" && group("사람 목록").length === 0, $("spk-list").textContent);
  group("이 기록의 참석자")[0].click();
  check("speaker renamed", await waitRec(RID, r => r.speaker_names[0].name === "이하늘"));
  await until(() => !vis("spk-pop"), 2000);
  $("script-rows").querySelectorAll("button.spk")[1].click(); $("spk-all").click();
  check("a name another speaker shows is not offered again as an attendee", group("이 기록의 참석자").map(b => b.textContent).join() === "박바다" && group("이 기록에서 말한 사람").some(b => b.textContent === "이하늘"), $("spk-list").textContent);
  key($("spk-q"), "Escape");
  $("btn-add-folder").click(); check("not offered for folders", vis("dlg-name") && !vis("spk-pop") && !$("dlg-name").querySelector(".chips")); $("name-cancel").click();
  $("rec-attend").querySelectorAll(".chip button")[1].click();
  check("chip removed", await waitRec(RID, r => r.people === "이하늘(초록상사), 손님 두 분"));
  $("rec-attend").querySelector(".chip button").click(); type("rec-people", "손님 셋");
  check("no one chosen: only the text is left", await waitRec(RID, r => r.people === "손님 셋" && r.people_ids.length === 0));
  type("rec-people", "손님 넷");
  check("the text alone is saved as before", await waitRec(RID, r => r.people === "손님 넷"));
  type("rec-attend-add", "이하늘, 박바다"); key($("rec-attend-add"), "Enter");
  check("several names at once", chips("rec-attend").length === 2);

  // 앞 이름의 답이 오기 전에 다음 이름을 적기: 답이 오는 차례를 시험이 정한다 (gate)
  const add = name => { type("rec-attend-add", name); key($("rec-attend-add"), "Enter"); };
  const names = async id => (await server("/api/record?id=" + id)).people;
  $("rec-attend").querySelectorAll(".chip button")[1].click(); $("rec-attend").querySelector(".chip button").click(); type("rec-people", "");
  await waitRec(RID, r => r.people === "");
  let g1 = gate("/api/people/save"), g2 = gate("/api/record/people");
  add("첫이름"); add("둘이름");
  check("race: the second name is typed before the first one is in the list", chips("rec-attend").join() === "첫이름*,둘이름*", chips("rec-attend"));
  await g1.one(); await sleep(30);
  check("race: the answer for the first one leaves the second", chips("rec-attend").map(x => x.replace("*", "")).join() === "첫이름,둘이름", chips("rec-attend"));
  await g1.one(); await g2.one(); add("셋이름"); await sleep(30);
  check("race: a saved answer does not wipe a name added since", chips("rec-attend").map(x => x.replace("*", "")).join() === "첫이름,둘이름,셋이름", chips("rec-attend"));
  g1.open(); g2.open();
  check("race: all three are saved", await waitRec(RID, r => r.people === "첫이름, 둘이름, 셋이름" && r.people_ids.length === 3), await names(RID));
  check("race: and stay on the screen, no longer new", await until(() => chips("rec-attend").join() === "첫이름,둘이름,셋이름", 3000), chips("rec-attend"));
  g1 = gate("/api/people/save");
  add("넷이름"); $("rec-attend").querySelector(".chip button").click();       // 넣는 사이에 다른 사람을 뺀다
  await sleep(30); g1.open();
  check("race: someone taken out meanwhile stays out", await waitRec(RID, r => r.people === "둘이름, 셋이름, 넷이름") && chips("rec-attend").join() === "둘이름,셋이름,넷이름", [await names(RID), chips("rec-attend")]);
  g1 = gate("/api/people/save");
  add("다섯이름"); await open(OLD); add("여섯이름"); await sleep(30); g1.open();       // 답이 오기 전에 다른 기록으로 옮겨 간다
  check("race: each name goes to the record it was typed in", await waitRec(RID, r => r.people === "둘이름, 셋이름, 넷이름, 다섯이름") && await waitRec(OLD, r => r.people === "여섯이름, 예전에 적은 이름"), [await names(RID), await names(OLD)]);
  check("race: no one is in the list twice", (await server("/api/people")).people.length === 8, (await server("/api/people")).people.map(p => p.name));
  $("rec-attend").querySelector(".chip button").click(); await waitRec(OLD, r => r.people === "예전에 적은 이름");
  await open(RID);
  while ($("rec-attend").querySelector(".chip button")) $("rec-attend").querySelector(".chip button").click();
  type("rec-attend-add", "이하늘, 박바다"); key($("rec-attend-add"), "Enter"); type("rec-people", "손님 넷");
  for (const p of (await server("/api/people")).people) if (/이름$/.test(p.name)) await post("/api/people/delete", { id: p.id });      // 뒤의 시험이 사람 수를 센다
  await open(OLD);
  check("edits of the last record are saved on leaving", await waitRec(RID, r => r.people === "이하늘(초록상사), 박바다, 손님 넷"));
  check("old record: its text sits in the free box, nothing chosen", $("rec-people").value === "예전에 적은 이름" && chips("rec-attend").length === 0 && (await server("/api/record?id=" + OLD)).people === "예전에 적은 이름");

  // ---- 자주 나온 낱말: 말한 사람, '참석자 N' 표시, 목록에서 고른 참석자의 이름은 세지 않는다
  const kwRec = make(KW, "낱말 많은 회의", Object.assign({ docs: {}, duration: 60 }, KW_TALK));
  fs.writeFileSync(RECS + KW + ".json", JSON.stringify(kwRec)); fs.writeFileSync(RECS + KW + ".m4a", "소리 아님");
  await post("/api/record/speaker-name?id=" + KW + "&n=1&name=" + encodeURIComponent("김하나"));
  await post("/api/record/speaker-name?id=" + KW + "&n=2&name=" + encodeURIComponent("최 과장"));
  await open(KW);
  const kw = () => Array.from(d.querySelectorAll("#script-kw-chips button.kw")).map(b => b.textContent);
  check("frequent words: no speaker names, no 참석자 N labels", (await server("/api/record?id=" + KW)).script.split("김하나: ").length === 5 && !$("script-kw").hidden && kw().join() === "이하늘,화분,비료,과장,거름", kw());
  type("rec-attend-add", "이하늘"); key($("rec-attend-add"), "Enter");
  check("frequent words: a chosen attendee's name goes away too", await until(() => kw().join() === "화분,비료,과장,거름", 5000), kw());
  await waitRec(KW, r => (r.people_ids || []).length === 1);
  await open(OLD);
  fs.rmSync(RECS + KW + ".json"); fs.rmSync(RECS + KW + ".m4a");        // 뒤의 시험이 기록의 수를 세므로 치운다

  // ---- 일정으로 받아쓰기
  w.sorigul.home();
  await until(() => $("home-events-list").querySelector("[data-event]"), 3000);
  const evBtn = t => Array.from($("home-events-list").querySelectorAll("button")).find(b => b.textContent === t);
  evBtn("이 일정으로 파일 받아쓰기").click();
  check("event attendees: known people and new chips", JSON.stringify(chips("new-attend")) === '["이하늘(초록상사)","최바람*","정노을*"]' && vis("new-attend-note") && (await server("/api/people")).people.length === 2, chips("new-attend"));
  $("new-attend").querySelectorAll(".chip button")[1].click();
  Object.defineProperty($("file"), "files", { configurable: true, value: [new w.File([SOUND], "소리.mp3", { type: "audio/mpeg" })] });
  $("file").dispatchEvent(new w.Event("change"));
  type("new-attend-add", "한구름");
  $("btn-start").click();
  check("transcription started with the kept names", await until(() => calls.some(c => /POST \/api\/start\?.*&attend=/.test(c)), 4000));
  let made = null;
  check("new record has them", await until(async () => { const r = (await server("/api/records")).records.find(x => x.title === "화분 고르기"); made = r && await server("/api/record?id=" + r.id); return made && made.people === "이하늘(초록상사), 정노을, 한구름"; }, 20000), made && made.people);
  check("only the kept names were created", (await server("/api/people")).people.map(p => p.name).sort().join() === ["박바다", "이하늘", "정노을", "한구름"].sort().join());
  await until(() => vis("view-rec"), 5000);

  // ---- 녹음 화면
  w.sorigul.openNew(null); check("a plain new transcription starts empty", chips("new-attend").length === 0 && !vis("new-attend-note")); $("new-cancel").click();
  w.sorigul.home(); await sleep(100); evBtn("이 일정으로 녹음").click();
  check("recorder is filled too", JSON.stringify(chips("recorder-attend")) === '["이하늘(초록상사)","최바람*","정노을"]', chips("recorder-attend"));
  $("btn-rec-start").click(); await until(() => !$("btn-rec-stop").disabled, 2000); $("btn-rec-stop").click();
  check("recorded with attendees", await until(async () => { for (const r of (await server("/api/records")).records) if (r.id !== made.id && r.title === "화분 고르기") return (await server("/api/record?id=" + r.id)).people === "이하늘(초록상사), 최바람, 정노을"; return false; }, 20000));
  await until(() => vis("view-rec"), 5000);
  $("nav-settings").click(); $("nav-people").click();
  check("number of records per person", await until(() => /이하늘\(초록상사\)[^]*기록 3개/.test($("people-rows").textContent), 3000), $("people-rows").textContent);
  const row = Array.from($("people-rows").children).find(x => /이하늘/.test(x.textContent));
  row.querySelectorAll("button")[1].click();
  check("person deleted, records keep the name", await until(() => !/이하늘/.test($("people-rows").textContent), 3000) && /그대로 남아요/.test(confirms[confirms.length - 1]) && /이하늘/.test((await server("/api/record?id=" + RID)).people));
  $("people-close").click();
  await open(RID);
  check("a deleted person's chip stays in the record", chips("rec-attend")[0] === "이하늘(초록상사)");

  // ---- 휴지통
  w.sorigul.records();
  const trashItem = () => Array.from($("fixed-filters").querySelectorAll(".pick")).find(b => /휴지통/.test(b.textContent));
  const rowMenu = id => { d.querySelector('#rec-rows [data-id="' + id + '"] td:last-child button').click(); Array.from(d.querySelectorAll("#menu .mitem")).find(b => b.textContent === "지우기").click(); };
  await until(() => d.querySelectorAll("#rec-rows tr").length === 4, 3000);
  check("trash entry with a count", trashItem().querySelector(".n").textContent === "0");
  const asked = confirms.length; rowMenu(OLD);        // 되살릴 수 있는 일이라 묻지 않고 바로 옮긴다
  check("moved to the trash without a question", await until(() => d.querySelectorAll("#rec-rows tr").length === 3 && trashItem().querySelector(".n").textContent === "1", 3000) && fs.existsSync(RECS + OLD + ".m4a") && confirms.length === asked, confirms.slice(asked));
  check("the notice names the record, says 30 days and offers a way back", /‘예전 기록’ 기록을 휴지통으로 옮겼어요. 30일 동안 되살릴 수 있어요/.test($("toast-text").textContent) && vis("toast-btn") && $("toast-btn").textContent === "되살리기", $("toast-text").textContent);
  $("toast-btn").click();
  check("undo from the notice", await until(() => d.querySelectorAll("#rec-rows tr").length === 4, 3000));
  rowMenu(OLD); await until(() => d.querySelectorAll("#rec-rows tr").length === 3, 3000);
  const src = () => $("audio").getAttribute("src");
  check("deleting another record leaves the player alone", src() === "/api/record/audio?id=" + RID && loads === 0, [src(), loads]);
  rowMenu(RID); await until(() => d.querySelectorAll("#rec-rows tr").length === 2, 3000);
  check("the player lets go of a deleted record's sound", src() === null && loads === 1, [src(), loads]);
  trashItem().click();
  const inTrash = id => $("trash-list").querySelector('[data-id="' + id + '"]');
  check("trash list: title, date, days left", await until(() => $("trash-list").children.length === 2, 3000) && /예전 기록2026-12-22 · 1분 · .*에 지움 · 30일 남음/.test(inTrash(OLD).textContent) && $("list-title").textContent === "휴지통", $("trash-list").textContent);
  check("one line on the 30 days; the record list is hidden", /30일 동안/.test($("trash-box").textContent) && !vis("rec-table") && !vis("pager") && !vis("cal"));
  inTrash(OLD).querySelectorAll("button")[0].click();
  check("restored", await until(() => $("trash-list").children.length === 1, 3000) && (await server("/api/record?id=" + OLD)).has_audio === true);
  yes = false; inTrash(RID).querySelectorAll("button")[1].click(); await sleep(100);
  check("destroying asks first", /완전히 지울까요/.test(confirms[confirms.length - 1]) && fs.existsSync(RECS + RID + ".m4a"));
  yes = true; inTrash(RID).querySelectorAll("button")[1].click();
  check("destroyed with its sound", await until(() => vis("trash-none"), 3000) && !fs.readdirSync(RECS).some(f => f.startsWith(RID)) && $("btn-trash-empty").disabled);
  await post("/api/record/delete?id=" + OLD);
  w.sorigul.records(); await until(() => $("trash-list").children.length === 1, 3000);
  $("btn-trash-empty").click();
  check("trash emptied", await until(() => vis("trash-none"), 3000) && /기록 1개/.test(confirms[confirms.length - 1]) && !fs.readdirSync(RECS).some(f => f.startsWith(OLD)));
  $("fixed-filters").querySelector(".pick").click();
  check("back to all records", vis("rec-table") && !vis("trash-box") && d.querySelectorAll("#rec-rows tr").length === 2);
  check("phone width: chips shrink, rows wrap", /\.ppick \.chip \{[^}]*max-width: 100%/.test(html) && /\.people-rows li \{[^}]*flex-wrap: wrap/.test(html) && /\.ppick \{[^}]*flex-wrap: wrap/.test(html));

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
