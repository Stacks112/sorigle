// 창 둘이 같은 것을 저마다 고칠 때 (jsdom + 진짜 서버 SORIGUL_FAKE=1): 나중에 저장한 창이 앞의 창의 글을 모르고 덮지 않는지, 다른 줄을 고쳤으면 합치고 같은 줄이면 알리고 파일로 받게 하는지,
// 폴더·단어장·사람·요약 틀·참석자·슬라이드를 낡은 목록으로 되돌리지 않는지. 그리고 말없이 잃던 것들: 닫기 바로 전의 책갈피와 목록 바꾸기, 적던 사람과 틀, 오래된 답, 묻는 범위.
// 서버 쪽은 t/test_two_windows.py, 닫히는 창의 고친 글은 run_edits.js 가 본다. 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_windows.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-windows)
const fs = require("fs");
const { sleep, until, check, start, recMenu, openInfo } = require("./kit.js");
const RID = "20270101-100000-aaaaaa", SHORT = "20270101-100001-bbbbbb";
const LINES = Array.from({ length: 40 }, (_, k) => "[" + String(Math.floor(k / 6)).padStart(2, "0") + ":" + (k % 6) + "0] 참석자 " + (k % 2 + 1) + ": " + k + "번째 화분에 물을 줬어요."), SCRIPT = LINES.join("\n\n") + "\n";
const sig = t => { let c = -1; const b = Buffer.from(t, "utf16le"); for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? c >>> 1 ^ 0xedb88320 : c >>> 1; } return "c" + t.length + "." + (~c >>> 0).toString(16).padStart(8, "0"); };

(async () => {
  const S = await start("run-windows", {}, false);
  const slides = { items: [{ title: "하나", bullets: ["가"] }, { title: "둘", bullets: ["나"] }], made: 1, of: "script" };
  const put = (id, o) => fs.writeFileSync(S.recs + "/" + id + ".json", JSON.stringify(Object.assign({ id, title: "화분 회의", filename: "가.m4a", created: 1798000000, date: "2027-01-01", people: "", duration: 400, title_by: "user", script: SCRIPT, memo: "첫 줄\n둘째 줄\n셋째 줄",
    segments: LINES.map((t, k) => ({ start: k * 10, end: k * 10 + 9, text: k + "번째 화분에 물을 줬어요.", spk: k % 2 + 1 })), docs: { summary: { text: "## 요약\n- 물 주기\n- 흙 고르기", made: 1, lang: "ko" } }, slides }, o)));
  fs.mkdirSync(S.recs, { recursive: true });
  const fresh = () => { put(RID); put(SHORT, { title: "짧은 회의", memo: "" }); };
  fresh(); await S.post("/api/settings", { ai_title: false });

  // 창 하나. 같은 브라우저라 저장소(ls)를 함께 쓰는 것은 닫힌 창과 다음에 연 창 사이에서만 흉내 낸다. hold: 이 요청은 가다가 멈춘다, fail: 이 요청은 서버가 하지 못한다, lost: 닫히며 보낸 것도 닿지 않는다
  let ls = {}; const opened = [];
  const open = async (o) => {
    const P = await S.open(Object.assign({ keep: ls }, o || {})), w = P.w, real = w.fetch; let dead = false; opened.push(P);
    P.mail = []; P.saves = (p) => P.st.posts.filter(x => x[0] === (p || "/api/record/save")).map(x => JSON.parse(x[1] || "{}"));
    w.fetch = (u, p) => {
      if (dead || P.hold && P.hold.test(u) && p && p.method === "POST") return new Promise(() => {});
      if (P.fail && P.fail.test(u) && p && p.method === "POST") return Promise.resolve(new Response('{"error": "디스크가 가득 찼어요."}', { status: 500 }));
      return real(u, p);
    };
    w.navigator.sendBeacon = (u, b) => { P.mail.push([u, b]); if (!P.lost && u !== "/api/bye") P.last = fetch(S.base + u, { method: "POST", body: b }); return true; };
    P.shut = async () => {
      const ev = new w.Event("beforeunload", { cancelable: true }); w.dispatchEvent(ev); P.asked = ev.defaultPrevented;
      w.dispatchEvent(new w.Event("pagehide")); dead = true; await P.last; ls = P.close(); return P;
    };
    P.leaves = () => { const ev = new w.Event("beforeunload", { cancelable: true }); w.dispatchEvent(ev); return ev.defaultPrevented; };
    P.said = () => P.$("toast").classList.contains("show") ? P.text("toast-text") : "";
    P.go = (id, tab) => w.sorigul.openRecord(id, { tab: tab || "summary" });
    P.line = (i, t) => { const row = P.d.querySelectorAll("#script-rows .srow")[i]; row.querySelector("button.line-btn").click(); const ta = P.d.querySelector("#script-rows textarea"); ta.value = t; ta.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); };
    P.row = i => P.d.querySelectorAll("#script-rows .srow")[i].textContent;
    P.file = async () => { const f = P.st.saved[P.st.saved.length - 1]; return f ? f.name + "\n" + Buffer.from(await f.blob.arrayBuffer()).toString("utf8") : ""; };
    P.name = async (v) => { await until(() => P.vis("dlg-name"), 2000); P.$("name-input").value = v; P.$("name-ok").click(); await until(() => !P.vis("dlg-name"), 3000); };
    P.key = (id, key) => P.$(id).dispatchEvent(new w.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    return P;
  };
  const both = async (o) => { opened.splice(0).forEach(P => { try { P.close(); } catch (e) { /* 이미 닫음 */ } }); ls = {}; fresh(); const A = await open(), B = await open(o); await A.go(RID); await B.go(RID); return [A, B]; };
  const saved = P => until(() => P.text("save-state") === "저장됨", 5000), rec = () => S.rec(RID);
  const MIXED = "다른 창에서 고친 것과 합쳐서 저장했어요.", FIRST = /^다른 창에서 먼저 고쳤어요/, LATER = "고친 것은 남아 있어요. 다음에 열 때 다시 물어볼게요.";

  // ================================================================ 다른 줄을 고쳤다: 둘 다 남는다
  let [A, B] = await both(), r;
  A.type("memo", "첫 줄\n둘째 줄\n고친 셋째 줄"); await saved(A);
  check("known: a save says what the window knew", JSON.stringify(A.saves()[0].known) === JSON.stringify({ memo: [sig("첫 줄\n둘째 줄\n셋째 줄")] }), A.saves());
  B.w.sorigul.setDocTab("memo"); B.$("memo").focus(); B.type("memo", "고친 첫 줄\n둘째 줄\n셋째 줄"); B.$("memo").setSelectionRange(4, 4); await until(() => B.said() === MIXED, 5000);
  r = await rec(); check("memo: two windows, two lines: both are kept", r.memo === "고친 첫 줄\n둘째 줄\n고친 셋째 줄" && await saved(B), r.memo);
  check("memo: the second window shows both, and the cursor stays", B.$("memo").value === r.memo && B.$("memo").selectionStart === 4 && B.said() === MIXED && B.st.confirms.length === 0, [B.$("memo").value, B.$("memo").selectionStart, B.said(), B.st.confirms]);
  B.type("memo", B.$("memo").value + "\n넷째 줄"); await until(async () => /넷째/.test((await rec()).memo), 4000);
  check("memo: and it goes on from there", (await rec()).memo === "고친 첫 줄\n둘째 줄\n고친 셋째 줄\n넷째 줄" && B.st.confirms.length === 0);
  // 스크립트의 줄. 한 창은 두 군데를, 다른 창은 그 사이를
  A.line(2, "둘째 화분은 창가로 옮겼어요."); await saved(A); A.line(30, "서른째는 그늘로."); await until(async () => /그늘로/.test((await rec()).script), 4000);
  B.line(10, "열째 화분은 이웃에게 줬어요."); await until(async () => /이웃에게/.test((await rec()).script), 5000); r = await rec();
  check("script: lines changed in two windows are all there", r.script === SCRIPT.replace("2번째 화분에 물을 줬어요.", "둘째 화분은 창가로 옮겼어요.").replace("30번째 화분에 물을 줬어요.", "서른째는 그늘로.").replace("10번째 화분에 물을 줬어요.", "열째 화분은 이웃에게 줬어요."), r.script.split("\n").filter((t, i) => t !== SCRIPT.split("\n")[i]));
  check("script: and shown", await until(() => /창가로/.test(B.row(2)) && /그늘로/.test(B.row(30)) && /이웃에게/.test(B.row(10)), 4000) && B.$("text").value === r.script, B.row(2));
  // 줄 수가 달라져도: 한 창이 위에 끼워 넣고, 다른 창은 아래를 고친다
  A.$("btn-edit-script").click(); await until(() => A.vis("text"), 1000); const now = (await rec()).script; await A.go(RID); A.$("btn-edit-script").click(); A.type("text", "[00:00] 참석자 1: 맨 앞에 더한 줄.\n\n" + now); A.$("btn-edit-script").click(); await until(async () => /맨 앞에/.test((await rec()).script), 4000);
  B.line(20, "스무째 화분을 옮겼어요."); await until(async () => /스무째/.test((await rec()).script), 5000); r = await rec();
  check("script: also when the other window put lines in above", r.script === "[00:00] 참석자 1: 맨 앞에 더한 줄.\n\n" + now.replace("20번째 화분에 물을 줬어요.", "스무째 화분을 옮겼어요."), r.script.slice(0, 200));
  // 다른 창이 위에 줄을 더했는데 이 창은 모르고 두 줄을 이어서 고친다: 둘째 것이 첫째 것의 답을 기다리는 사이에 합쳐져도, 합치기 전의 글로 덮지 않는다
  const top = async t => { await A.go(RID); const was = (await rec()).script; A.$("btn-edit-script").click(); A.type("text", "[00:00] 참석자 1: " + t + "\n\n" + was); A.$("btn-edit-script").click(); await until(async () => (await rec()).script.includes(t), 4000); return was; };
  const enter = P => P.d.querySelector("#script-rows textarea").dispatchEvent(new P.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })), lineOf = i => (t => t.split("\n")[i])(r.script);
  await B.go(RID); let was = await top("또 더한 줄."); B.line(3, "셋째 줄 앞의 것."); B.line(8, "이어서 고친 줄."); await until(async () => /이어서 고친/.test((await rec()).script) && /또 더한/.test((await rec()).script), 5000); await sleep(1200); r = await rec();
  check("script: two edits in a row, the second waiting for the first: nothing of the other window is lost", r.script.startsWith("[00:00] 참석자 1: 또 더한 줄.\n\n") && lineOf(18) === was.split("\n")[16].replace(/: .*/, ": 이어서 고친 줄.") && /셋째 줄 앞의 것/.test(lineOf(8)) && r.script.split("\n").length === was.split("\n").length + 2 && B.st.confirms.length === 0, r.script.split("\n").slice(0, 24));
  // 줄을 고치는 동안 줄이 밀렸다: 적던 것은 제 줄에 들어간다
  await B.go(RID); was = await top("한 번 더 더한 줄."); B.$("toast").classList.remove("show"); B.line(5, "다섯째 줄 앞의 것."); B.d.querySelectorAll("#script-rows .srow")[12].querySelector("button.line-btn").click(); await until(() => B.said() === MIXED, 5000);
  B.d.querySelector("#script-rows textarea").value = "밀린 뒤에 마친 줄."; enter(B); await until(async () => /밀린 뒤에/.test((await rec()).script), 5000); r = await rec();
  check("script: a line being typed finds its place after others moved it", lineOf(26) === was.split("\n")[24].replace(/: .*/, ": 밀린 뒤에 마친 줄.") && /다섯째 줄 앞의 것/.test(lineOf(12)) && /한 번 더 더한/.test(lineOf(0)), [was.split("\n")[24], r.script.split("\n").slice(0, 30)]);
  // 요약
  A.w.sorigul.setDocTab("summary"); B.w.sorigul.setDocTab("summary");
  B.$("btn-doc-edit").click(); A.$("btn-doc-edit").click(); A.type("doc", "## 요약\n- 물 주기\n- 흙 고르기\n- 화분 옮기기"); await until(async () => /옮기기/.test((await rec()).docs.summary.text), 4000);
  B.type("doc", "## 짧은 요약\n- 물 주기\n- 흙 고르기"); await until(async () => /짧은/.test((await rec()).docs.summary.text), 5000);
  check("summary: both edits, also in the box being typed in", (await rec()).docs.summary.text === "## 짧은 요약\n- 물 주기\n- 흙 고르기\n- 화분 옮기기" && B.$("doc").value === (await rec()).docs.summary.text, [(await rec()).docs.summary.text, B.$("doc").value]);

  // ================================================================ 같은 줄을 고쳤다: 다른 창의 글을 두고, 바로 알리고, 고친 것은 파일로
  [A, B] = await both(); A.line(4, "넷째는 다른 창에서 고쳤어요."); await saved(A);
  B.line(4, "넷째는 이 창에서 고쳤어요."); check("same line: says so at once", await until(() => B.st.confirms.length === 1, 5000) && FIRST.test(B.st.confirms[0]) && /‘화분 회의’의 스크립트에 다른 창에서 먼저 고친 글이 있어서 그대로 두었어요/.test(B.st.confirms[0]), B.st.confirms);
  r = await rec(); check("same line: the other window's text stays, and this window shows it", /넷째는 다른 창에서/.test(r.script) && !/이 창에서/.test(r.script) && await until(() => /다른 창에서 고쳤어요/.test(B.row(4)), 3000) && B.$("text").value === r.script, B.row(4));
  let f = await B.file(); check("same line: the edit is in the file, the changed line first", /^저장하지 못한 수정\.txt/.test(f) && /■ 화분 회의 · 스크립트/.test(f) && /\[고친 곳\]\s+\[00:40\] 참석자 1: 넷째는 이 창에서 고쳤어요\.\s+\[글 전체\]/.test(f) && f.includes("39번째 화분에"), f.slice(0, 300));
  B.line(5, "그 뒤에 고친 줄."); check("same line: the next edit is an ordinary one", await until(async () => /그 뒤에 고친/.test((await rec()).script), 4000) && /넷째는 다른 창에서/.test((await rec()).script) && B.st.confirms.length === 1 && await saved(B));
  // 제목. 목록에서 바꿀 때도
  A.type("rec-title", "다른 창의 제목"); await until(async () => (await rec()).title === "다른 창의 제목", 4000); B.type("rec-title", "이 창의 제목");
  check("title: the same", await until(() => B.st.confirms.length === 2, 5000) && (await rec()).title === "다른 창의 제목" && B.$("rec-title").value === "다른 창의 제목" && /이 창의 제목/.test(await B.file()), [B.st.confirms, B.$("rec-title").value]);

  // ================================================================ ‘나중에’: 같은 칸을 또 고쳐도 먼저 적은 것이 남는다
  [A, B] = await both({ yes: false }); A.type("memo", "다른 창의 메모"); await saved(A); B.type("memo", "나중에 받을 메모"); await until(() => B.said() === LATER, 5000);
  check("later: the note is on the screen of neither, and is written down", B.$("memo").value === "다른 창의 메모" && Object.keys(B.w.localStorage).filter(k => /^sorigul\.edits\..*~1$/.test(k)).length === 1, Object.keys(B.w.localStorage));
  B.type("memo", "다른 창의 메모\n그 뒤에 적은 줄"); await until(async () => /그 뒤에/.test((await rec()).memo), 4000); await saved(B); await B.shut();
  check("later: closing asks nothing, as it is written down", !B.asked); B = await open(); await until(() => B.st.saved.length === 1, 5000); f = await B.file();
  check("later: the next window asks again and gives it", /저장하지 못한 수정이 있어요/.test(B.st.confirms[0] || "") && /나중에 받을 메모/.test(f) && (await rec()).memo === "다른 창의 메모\n그 뒤에 적은 줄" && !Object.keys(B.w.localStorage).some(k => /^sorigul\.edits\./.test(k)), [B.st.confirms, f]);
  // 닫히는 창이 보낸 것도 다른 창의 글을 덮지 않는다
  [A, B] = await both(); A.type("memo", "다른 창이 먼저"); await saved(A); B.type("memo", "닫히며 보낸 것"); await B.shut();
  check("closing: what a closing window sends does not overwrite either", (await rec()).memo === "다른 창이 먼저" && /known/.test(B.mail[0][1]), B.mail); B = await open(); check("closing: the next window gives it", await until(() => B.st.saved.length === 1, 5000) && /닫히며 보낸 것/.test(await B.file()), B.st.confirms);
  // 저장하던 것이 있는데 이어 적고 닫았다: 앞의 저장이 먼저 닿았어도 거절되지 않는다
  await B.go(RID); let go; const slow = new Promise(res => { go = res; }), realFetch = B.w.fetch; B.w.fetch = async (u, p) => { const x = await realFetch(u, p); if (/record\/save/.test(u)) await slow; return x; };
  B.type("memo", "먼저 닿은 것"); await until(async () => (await rec()).memo === "먼저 닿은 것", 4000); B.type("memo", "먼저 닿은 것에 이어"); await B.shut(); go();
  check("closing: a save on its way does not make the last one refused", (await rec()).memo === "먼저 닿은 것에 이어", (await rec()).memo);

  // ================================================================ 짧은 칸과 참석자: 이 창이 바꾼 것만
  const who = []; for (const n of ["이하늘", "정노을", "최바람"]) who.push((await S.post("/api/people/save", { name: n })).person.id);
  await S.post("/api/folders", { folders: ["화분", "장터"] }); [A, B] = await both();
  const add = (P, n) => { const i = P.d.querySelector("#rec-attend input"); i.value = n; i.dispatchEvent(new P.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); };
  A.set("rec-folder", "장터"); A.set("rec-date", "2027-01-05"); add(A, "이하늘"); await until(async () => (await rec()).attendees.length === 1 && (await rec()).folder === "장터", 4000);
  recMenu(B.d, "rec-star").click(); add(B, "정노을"); await until(async () => (await rec()).attendees.length === 2, 5000); r = await rec();
  check("short fields: neither window undoes what the other chose", r.folder === "장터" && r.date === "2027-01-05" && r.star === true && r.people === "이하늘, 정노을", [r.folder, r.date, r.star, r.people]);
  check("people: the second window shows both", await until(() => /이하늘/.test(B.text("rec-attend")) && /정노을/.test(B.text("rec-attend")), 3000), B.text("rec-attend"));
  add(A, "최바람"); await until(async () => (await rec()).attendees.length === 3, 4000); const quick = B.w.fetch; B.w.fetch = async (u, p) => { const x = await quick(u, p); if (/record\/people/.test(u)) await sleep(1500); return x; };
  B.d.querySelector("#rec-attend .chip button").click(); await until(async () => (await rec()).attendees.length === 2, 4000); B.d.querySelector("#rec-attend .chip button").click();      // 앞의 답이 오기 전에 하나 더
  check("people: two taken out in a row do not take out the one that came from the other window", await until(async () => (await rec()).attendees.length < 2, 5000) && (await rec()).people === "최바람" && await until(() => /최바람/.test(B.text("rec-attend")), 3000), [(await rec()).people, B.text("rec-attend")]);
  B.w.fetch = quick;
  await A.go(RID); for (const n of ["이하늘", "정노을"]) { add(A, n); await until(async () => (await rec()).people.includes(n), 4000); } await B.go(RID);
  A.$("rec-people").focus(); A.type("rec-people", "손님 하나"); await until(async () => /손님 하나/.test((await rec()).people), 4000); B.type("rec-people", "손님 둘"); await until(async () => /손님 둘/.test((await rec()).people), 5000);
  check("people: also what was typed beside the list", (await rec()).people === "최바람, 이하늘, 정노을, 손님 하나, 손님 둘" && B.st.confirms.length === 0, (await rec()).people);
  // 책갈피는 하나씩이라 본디 어긋나지 않는다. 이름 바꾸기: 다른 창이 정한 이름을 모르고 덮지 않는다
  const spk = async (P, i, n) => { P.d.querySelectorAll("#script-rows .srow")[i].querySelector("button.spk").click(); await until(() => P.vis("spk-pop"), 1000); P.$("spk-all").click(); P.type("spk-q", n); P.key("spk-q", "Enter"); };
  [A, B] = await both(); await spk(A, 0, "박바다"); await until(async () => /박바다: 0번째/.test((await rec()).script), 4000); await spk(B, 0, "한구름");
  check("speaker: a name typed in the other window is shown, not replaced", await until(() => /다른 창에서 이 사람의 이름을 ‘박바다’/.test(B.text("spk-pop-error")), 4000) && /박바다: 0번째/.test((await rec()).script), B.text("spk-pop-error"));
  await spk(B, 0, "한구름"); check("speaker: the second time it is meant", await until(async () => /한구름: 0번째/.test((await rec()).script), 4000));

  // ================================================================ 목록들: 낡은 창이 다른 창의 것을 되돌리지 않는다
  [A, B] = await both(); await S.post("/api/folders", { folders: ["화분", "장터"] }); await S.post("/api/vocab", { words: ["달빛보드"] }); for (const P of [A, B]) { P.w.sorigul.records(); P.w.sorigul.vocab(); await until(() => /달빛보드/.test(P.text("vocab-list")), 2000); P.w.sorigul.records(); await until(() => /장터/.test(P.text("view-records")), 3000); }
  A.$("btn-add-folder").click(); await A.name("새 폴더"); await until(async () => (await S.get("/api/folders")).folders.length === 3, 3000);
  B.$("btn-add-folder").click(); await B.name("다른 폴더"); check("folders: one made in each window: both are there", await until(async () => (await S.get("/api/folders")).folders.join() === "화분,장터,새 폴더,다른 폴더", 3000), (await S.get("/api/folders")).folders);
  A.w.sorigul.vocab(); await until(() => A.vis("view-vocab"), 1000); B.w.sorigul.vocab(); await sleep(200); A.type("vocab-input", "모종"); A.$("btn-vocab-add").click(); await until(async () => (await S.get("/api/vocab")).words.length === 2, 3000);
  B.d.querySelector("#vocab-list button").click(); check("vocabulary: a word taken out in one window, one put in in the other", await until(async () => (await S.get("/api/vocab")).words.join() === "모종", 3000) && await until(() => /모종/.test(B.text("vocab-list")), 1000), (await S.get("/api/vocab")).words);
  // 사람과 요약 틀: 같은 사람의 다른 칸
  for (const P of [A, B]) { P.w.sorigul.openPeople(); await until(() => P.d.querySelector('#people-rows li[data-id="' + who[0] + '"]'), 3000); P.d.querySelector('#people-rows li[data-id="' + who[0] + '"] button').click(); }
  A.type("person-email", "a@example.com"); A.$("person-save").click(); await until(async () => (await S.get("/api/people")).people.some(p => p.email), 3000); B.type("person-note", "물 담당"); B.$("person-save").click();
  await until(async () => (await S.get("/api/people")).people.some(p => p.note), 3000); r = (await S.get("/api/people")).people.find(p => p.id === who[0]); check("a person: what each window wrote", r.email === "a@example.com" && r.note === "물 담당", r);
  B.d.querySelector('#people-rows li[data-id="' + who[0] + '"] button').click(); await S.post("/api/people/save", { id: who[0], note: "흙 담당" }); B.type("person-note", "물과 흙"); B.$("person-save").click();
  check("a person: the same box in both: says what is there, and keeps what was typed", await until(() => /메모를 먼저 바꿨어요\(지금은 ‘흙 담당’\)/.test(B.text("people-error")), 3000) && B.$("person-note").value === "물과 흙", B.text("people-error"));
  B.$("person-save").click(); check("a person: once more, and it is meant", await until(async () => (await S.get("/api/people")).people.find(p => p.id === who[0]).note === "물과 흙", 3000));
  const form = (await S.post("/api/forms/save", { name: "주간", heads: ["한 일"], ask: "" })).form; await S.post("/api/forms/save", { name: "딴 틀", heads: ["가"], ask: "" });
  const editForm = async P => { P.w.document.querySelector(".js-forms").click(); await until(() => P.d.querySelector('[data-form="' + form.id + '"] .js-form-edit'), 3000); P.d.querySelector('[data-form="' + form.id + '"] .js-form-edit').click(); };
  await editForm(A); await editForm(B); A.type("form-ask", "표로 써 주세요"); A.$("form-save").click(); await until(async () => (await S.get("/api/forms")).forms[0].ask, 3000); B.type("form-heads", "한 일\n할 일"); B.$("form-save").click();
  await until(async () => (await S.get("/api/forms")).forms[0].heads.length === 2, 3000); r = (await S.get("/api/forms")).forms[0]; check("a template: what each window wrote", r.ask === "표로 써 주세요" && r.heads.join() === "한 일,할 일", r);
  // 슬라이드: 다른 장
  [A, B] = await both(); for (const P of [A, B]) { P.w.sorigul.setDocTab("slides"); await until(() => P.d.querySelectorAll(".js-slide-edit").length === 2, 3000); }
  const slide = (P, i, v) => { P.d.querySelectorAll(".js-slide-edit")[i].click(); P.d.querySelector(".js-slide-title").value = v; P.d.querySelector(".js-slide-save").click(); };
  slide(A, 0, "고친 하나"); await until(async () => (await rec()).slides.items[0].title === "고친 하나", 3000); slide(B, 1, "고친 둘"); await until(async () => (await rec()).slides.items[1].title === "고친 둘", 3000);
  check("slides: a slide changed in each window", (await rec()).slides.items.map(x => x.title).join() === "고친 하나,고친 둘" && await until(() => /고친 하나/.test(B.text("slides-list")), 2000), (await rec()).slides.items);
  slide(A, 1, "다른 창의 둘"); await until(() => /먼저 바꿨어요\(지금은 ‘고친 둘’\)/.test(A.text("slides-list")), 3000); check("slides: the same slide: says so and keeps what was typed", A.d.querySelector(".js-slide-title").value === "다른 창의 둘" && (await rec()).slides.items[1].title === "고친 둘", A.text("slides-list"));
  A.d.querySelector(".js-slide-save").click(); check("slides: once more, and it is meant", await until(async () => (await rec()).slides.items.map(x => x.title).join() === "고친 하나,다른 창의 둘", 3000), (await rec()).slides.items);
  // 목록의 ⋯ 메뉴에서 이름 바꾸기
  B.w.sorigul.records(); await until(() => B.d.querySelector('#rec-list [data-id="' + RID + '"], #view-records [data-id="' + RID + '"]'), 3000); await S.post("/api/record/save?id=" + RID, { title: "다른 창이 지은 이름" });
  const row = () => B.d.querySelector('#view-records [data-id="' + RID + '"]'), more = row().querySelector('[aria-haspopup="menu"]'); more.click(); const it = Array.from(B.d.querySelectorAll("#menu .mitem")).find(x => /이름 바꾸기/.test(x.textContent)); it.click();
  await until(() => row().querySelector("input[type=text], input:not([type])"), 1000); const box = row().querySelector("input[type=text], input:not([type])"); box.value = "낡은 목록에서 지은 이름"; box.dispatchEvent(new B.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  check("list: a name given from a stale list does not replace the newer one", await until(() => /다른 창에서 이름을 ‘다른 창이 지은 이름’/.test(B.said()), 3000) && (await rec()).title === "다른 창이 지은 이름", [B.said(), (await rec()).title]);

  // ================================================================ 닫기 바로 전의 책갈피, 되살리지 못한 책갈피
  [A, B] = await both(); const mark = (P, i) => P.d.querySelectorAll("#script-rows .srow")[i].querySelector("button.mark-btn, .sacts button").click(), marks = async () => (await rec()).marks.join();
  B.hold = /record\/mark/; mark(B, 3); await sleep(50); await B.shut(); check("bookmark: one clicked just before closing arrives", await marks() === "30" && B.mail.some(m => /record\/mark\?id=.*&t=30&on=1/.test(m[0])), [await marks(), B.mail]);
  B = await open(); await sleep(400); check("bookmark: the next window has nothing to do", B.said() === "" && !Object.keys(B.w.localStorage).some(k => /sorigul\.edits/.test(k)), Object.keys(B.w.localStorage));
  await B.go(RID); B.hold = /record\/mark/; B.lost = true; mark(B, 3); mark(B, 5); await sleep(50); await B.shut(); check("bookmark: lost on the way", await marks() === "30"); B = await open();
  check("bookmark: the next window sets it and takes the other out", await until(async () => await marks() === "50", 5000), await marks());
  await B.go(RID); B.fail = /record\/mark/; mark(B, 7); check("bookmark: a refusal is told, and nothing is left for later", await until(() => /가득/.test(B.said()), 3000) && !B.leaves()); await sleep(300); await B.shut(); B = await open(); await sleep(500); check("bookmark: not set behind the back", await marks() === "50", await marks());
  await B.go(RID); await until(() => B.d.querySelectorAll("#script-rows .srow").length === 40, 3000); B.$("btn-edit-script").click(); B.type("text", SCRIPT.replace(LINES[5] + "\n\n", "")); await until(async () => await marks() === "", 4000); B.fail = /record\/mark/; B.key("text", "Escape");
  check("cancelled edit: a bookmark that could not be put back is told", await until(() => /책갈피를 모두 되살리지 못했어요/.test(B.said()), 12000) && (await rec()).script === SCRIPT, B.said());

  // ================================================================ 닫기 바로 전에 바꾼 폴더, 단어, 설정: 다음 창이 다시 한다
  [A, B] = await both(); await S.post("/api/folders", { folders: ["화분"] }); await S.post("/api/vocab", { words: [] }); B.w.sorigul.records(); await until(() => /화분/.test(B.text("view-records")), 2000);
  B.hold = /api\/(folders|vocab|settings|people|forms)/; B.$("btn-add-folder").click(); await until(() => B.vis("dlg-name"), 1000); B.$("name-input").value = "급히 만든 폴더"; B.$("name-ok").click(); B.key("name-input", "Escape"); B.w.sorigul.vocab(); await sleep(100); B.type("vocab-input", "급한말"); B.$("btn-vocab-add").click();
  B.w.sorigul.openSettings(); B.flip("set-keep-audio", false); await sleep(50); const note = () => Object.keys(ls).filter(k => /^sorigul\.posts\./.test(k)).map(k => JSON.parse(ls[k]).list.map(x => x.url));
  await B.shut(); check("lists: written down until they are known to be saved", JSON.stringify(note()) === '[["/api/folders","/api/vocab","/api/settings"]]', note());
  B = await open(); check("lists: done by the next window", await until(async () => (await S.get("/api/folders")).folders.join() === "화분,급히 만든 폴더" && (await S.get("/api/vocab")).words.join() === "급한말" && (await S.get("/api/settings")).keep_audio === false, 5000), [(await S.get("/api/folders")).folders, (await S.get("/api/vocab")).words]);
  check("lists: and shown there, without a word", await until(() => Object.keys(B.w.localStorage).every(k => !/sorigul\.posts/.test(k)), 3000) && B.st.confirms.length === 0 && B.said() === "", [B.said(), B.st.confirms]);
  // 실은 닿았던 것을 또 보내도 둘이 되지 않는다. 넣을 수 없게 된 것은 파일로
  const KEY = "sorigul.posts.gone", again = [{ url: "/api/folders", body: { add: "화분" } }, { url: "/api/people/save", body: { name: "이하늘" } }, { url: "/api/forms/save", body: { name: "주간", heads: ["한 일", "할 일"], ask: "표로 써 주세요" } }, { url: "/api/forms/delete", body: { id: "t00000000" } }];
  ls = { [KEY]: JSON.stringify({ at: 1, list: again }) }; B.close(); B = await open(); await until(() => !B.w.localStorage.getItem(KEY), 4000);
  check("lists: what had arrived after all is not done twice, nor asked about", !B.w.localStorage.getItem(KEY) && B.st.confirms.length === 0 && (await S.get("/api/folders")).folders.length === 2 && (await S.get("/api/people")).people.length === 3 && (await S.get("/api/forms")).forms.length === 2, [B.st.confirms, (await S.get("/api/forms")).forms]);
  ls = { [KEY]: JSON.stringify({ at: 1, list: [{ url: "/api/people/save", body: { id: "gone", name: "사라진 사람", org: "", known: { name: "옛 이름" } } }, { url: "/api/cloud/key", body: { key: "x" } }] }) }; B.close(); B = await open({ yes: false });
  check("lists: one that cannot be done any more is offered as a file", await until(() => /‘사람 목록’에 고친 것을 저장하지 못했어요/.test(B.st.confirms[0] || ""), 4000) && JSON.parse(B.w.localStorage.getItem(KEY)).list.length === 1 && !B.st.posts.some(x => /cloud/.test(x[0])), [B.st.confirms, B.st.posts]);
  ls = B.close(); B = await open(); check("lists: until it is taken", await until(() => B.st.saved.length === 1 && !B.w.localStorage.getItem(KEY), 4000) && /사라진 사람/.test(await B.file()) && !/옛 이름/.test(await B.file()), await B.file());

  // ================================================================ 적던 사람과 요약 틀: 닫기 전에 묻는다
  const asked = async n => { await until(() => B.st.confirms.length === n, 1500); await sleep(30); };
  [A, B] = await both({ yes: false }); B.w.sorigul.openPeople(); await until(() => B.vis("dlg-people"), 1000); check("typed: nothing typed, nothing asked", !B.leaves());
  B.type("person-name", "적다 만 사람"); check("typed: closing the window asks", B.leaves()); B.$("people-done").click(); await asked(1); check("typed: so does closing the dialog, and it stays open on no", /적던 것을 저장하지 않을까요/.test(B.st.confirms[0] || "") && B.vis("dlg-people") && B.$("person-name").value === "적다 만 사람", B.st.confirms);
  B.d.querySelector("#people-rows button").click(); await asked(2); check("typed: and going to another person", B.st.confirms.length === 2 && B.$("person-name").value === "적다 만 사람"); B.$("person-save").click(); await until(async () => (await S.get("/api/people")).people.length === 4, 3000); await until(() => B.$("person-name").value === "", 1000);
  await sleep(200); check("typed: nothing is asked once it is saved", !B.leaves() && B.st.confirms.length === 2); B.$("people-done").click(); check("typed: closed", !B.vis("dlg-people"));
  await editForm(B); check("template: opened to edit, nothing typed", !B.leaves()); B.type("form-ask", "적다 만 부탁"); B.key("form-ask", "Escape"); await asked(3); check("template: Escape and closing the window ask", B.leaves() && B.st.confirms.length === 3 && B.vis("dlg-forms") && B.$("form-ask").value === "적다 만 부탁", B.st.confirms);
  B.st.yes = true; B.$("forms-close").click(); await asked(4); check("template: left without saving when asked to", !B.vis("dlg-forms") && B.st.confirms.length === 4 && !B.leaves());
  await editForm(B); B.type("form-ask", "그만둘 부탁"); B.$("form-back").click(); check("template: 취소 is an answer already", B.vis("forms-main") && !B.leaves()); B.$("forms-done").click(); await sleep(50); check("template: and nothing more is asked", B.st.confirms.length === 4 && !B.vis("dlg-forms"));
  B.st.yes = false; B.w.sorigul.openSettings("tools"); B.type("set-style", "# 회의록\n- 적다 만 것"); check("minutes to follow: the same", B.leaves()); B.$("set-done").click(); await asked(5); check("minutes to follow: stays open on no", B.vis("dlg-settings") && B.$("set-style").value !== "");

  // ================================================================ 묻기: 범위를 저장하지 못했을 때, 오래된 답
  const chat = "c".repeat(32), ask = (n, o) => Array.from({ length: n }, (_, k) => Object.assign({ id: String(k + 1).padStart(32, "0"), q: "질문 " + k, a: "답이에요.", at: 1798000000 + k, next: [], chat, thread: chat }, o));
  opened.splice(0).forEach(P => P.close()); ls = {}; put(RID, { asks: ask(95) }); put(SHORT, { title: "짧은 회의", asks: ask(100, {}).map(x => Object.assign(x, { id: "f" + x.id.slice(1), chat: "d".repeat(32), thread: "d".repeat(32) })), asks_cut: 7 }); B = await open(); await B.go(RID); B.w.sorigul.openAsk();
  check("old answers: says when they are about to go", await until(() => /이 기록에 물은 답은 새것부터 100개까지 남아요\. 지금 95개예요\. 다 차면 오래된 답부터 지워지니 남겨 둘 답은 복사해 두세요\./.test(B.text("askp-full")), 4000) && B.vis("askp-full"), B.text("askp-full"));
  await B.go(SHORT); check("old answers: and when they are going", await until(() => /다 차서 새로 물으면 가장 오래된 답부터 지워져요\(지금까지 7개 지워졌어요\)\. 남겨 둘/.test(B.text("askp-full")), 4000), B.text("askp-full"));
  B.$("askp-chats").click(); await until(() => B.d.querySelectorAll("#askp-list .pick").length === 2, 3000); B.d.querySelectorAll("#askp-list .pick")[0].click(); await until(() => /답이에요/.test(B.text("askp-items")), 3000);
  B.fail = /ask\/chats\/save/; B.$("askp-scope").click(); B.$("scope-all").click(); check("scope: a choice that could not be saved is told", await until(() => /가득/.test(B.said()), 3000), B.said());
  check("old answers: nothing is said where there is room", await until(() => !B.vis("askp-full"), 2000));

  // ================================================================ 이 창의 되돌리기와 적는 중인 칸이 다른 창에서 고친 것을 말없이 지우지 않는다
  const only = (s, o) => s.split("\n").filter((x, i) => x !== SCRIPT.split("\n")[i]).join("|") === o;      // 처음 글과 다른 줄은 이것뿐인가
  [A, B] = await both(); B.$("btn-edit-script").click(); await until(() => B.vis("text"), 1000); A.line(4, "넷째는 다른 창에서 고쳤어요."); await saved(A);
  B.type("text", SCRIPT.replace("20번째 화분에 물을 줬어요.", "스무째를 적다가")); await until(async () => /스무째를/.test((await rec()).script) && /다른 창에서/.test(B.$("text").value), 5000); B.key("text", "Escape");
  check("cancelled edit: what came from the other window while typing stays", await until(async () => only((await rec()).script, "[00:40] 참석자 1: 넷째는 다른 창에서 고쳤어요."), 4000) && /다른 창에서/.test(B.row(4)), (await rec()).script.slice(0, 300));
  [A, B] = await both(); B.$("btn-edit-script").click(); await until(() => B.vis("text"), 1000); A.line(4, "넷째는 다른 창에서 고쳤어요."); await saved(A);
  B.type("text", SCRIPT.replace(" 4번째 화분에 물을 줬어요.", " 넷째는 이 창에서.")); await until(() => B.st.confirms.length === 1, 5000); await sleep(200); B.key("text", "Escape"); await sleep(1200);
  check("cancelled edit: also when both had changed the same line", only((await rec()).script, "[00:40] 참석자 1: 넷째는 다른 창에서 고쳤어요."), (await rec()).script.slice(0, 300));
  [A, B] = await both(); B.w.sorigul.setDocTab("memo"); B.$("memo").focus(); B.type("memo", "첫 줄\n둘째 줄\n셋째 줄\n넷째 줄"); await saved(B); await sleep(750);
  await A.go(RID); A.type("memo", "다른 창의 첫 줄\n둘째 줄\n셋째 줄\n넷째 줄"); await saved(A); B.type("memo", B.$("memo").value + "\n다섯째 줄"); await until(async () => /다른 창의 첫 줄[^]*다섯째/.test((await rec()).memo) && /다른 창의/.test(B.$("memo").value), 5000);
  B.$("memo-undo").click(); check("memo: undo takes back what was typed here, not the other window's line", await until(async () => (await rec()).memo === "다른 창의 첫 줄\n둘째 줄\n셋째 줄\n넷째 줄", 4000), (await rec()).memo);
  B.$("memo-undo").click(); await until(async () => !/넷째/.test((await rec()).memo), 4000); check("memo: and so does the next", (await rec()).memo === "다른 창의 첫 줄\n둘째 줄\n셋째 줄" && B.$("memo-undo").disabled, (await rec()).memo);
  B.$("memo-redo").click(); B.$("memo-redo").click(); check("memo: and redo", await until(async () => (await rec()).memo === "다른 창의 첫 줄\n둘째 줄\n셋째 줄\n넷째 줄\n다섯째 줄", 4000), (await rec()).memo);
  // 참석자 칸에 커서를 둔 채 이어 적는다
  [A, B] = await both(); A.type("rec-people", "손님 하나"); await until(async () => /하나/.test((await rec()).people), 4000); openInfo(B.d); B.$("rec-people").focus(); B.type("rec-people", "손님 둘"); await until(async () => /둘/.test((await rec()).people), 4000);
  check("people: the box that is being typed in shows the other window's too", await until(() => B.$("rec-people").value === "손님 하나, 손님 둘", 2000) && B.d.activeElement === B.$("rec-people"), B.$("rec-people").value);
  B.type("rec-people", B.$("rec-people").value + ", 손님 셋"); await until(async () => /셋/.test((await rec()).people), 4000); check("people: typing on does not take it out", (await rec()).people === "손님 하나, 손님 둘, 손님 셋", (await rec()).people);
  // 저장이 한 번 실패했다가 된 뒤, 그리고 새 이름을 목록에 넣는 사이에 답이 왔을 때
  [A, B] = await both(); B.fail = /record\/people/; add(B, "정노을"); await until(() => B.text("save-state") === "저장하지 못했어요", 4000); add(A, "이하늘"); await until(async () => /이하늘/.test((await rec()).people), 4000); B.fail = null;
  check("people: saved on the second try: shows who the other window put in", await until(() => /이하늘/.test(B.text("rec-attend")) && /정노을/.test(B.text("rec-attend")), 9000), B.text("rec-attend"));
  add(B, "최바람"); await until(async () => /최바람/.test((await rec()).people), 4000); check("people: and the next change leaves them in", (await rec()).people === "이하늘, 정노을, 최바람", (await rec()).people);
  [A, B] = await both(); add(A, "이하늘"); await until(async () => /이하늘/.test((await rec()).people), 4000); const swift = B.w.fetch; B.w.fetch = async (u, p) => { const x = await swift(u, p); if (/people\/save/.test(u)) await sleep(1200); return x; };
  add(B, "정노을"); await sleep(700); add(B, "나새벽"); await until(async () => /나새벽/.test((await rec()).people), 6000); B.w.fetch = swift;
  check("people: a new name being put in the list does not take out the other window's", (await rec()).people === "이하늘, 정노을, 나새벽" && /이하늘/.test(B.text("rec-attend")), [(await rec()).people, B.text("rec-attend")]);
  // 슬라이드: 적던 칸은 다음 상태 확인이 와도, AI가 하던 다른 일이 끝나도 그대로다
  const deck = async () => { const W = await both(); for (const P of W) { P.w.sorigul.setDocTab("slides"); await until(() => P.d.querySelectorAll(".js-slide-edit").length === 2, 3000); } return W; }, titleNow = P => (P.d.querySelector(".js-slide-title") || {}).value;
  [A, B] = await deck(); slide(A, 1, "다른 창의 둘"); await until(async () => (await rec()).slides.items[1].title === "다른 창의 둘", 3000); slide(B, 1, "이 창의 둘"); await until(() => /먼저 바꿨어요/.test(B.text("slides-list")), 3000); await sleep(3500);
  check("slides: after the other window was first, what was typed is still there a while later", titleNow(B) === "이 창의 둘" && /먼저 바꿨어요/.test(B.text("slides-list")), [titleNow(B), B.text("slides-list")]);
  for (const k of [0, 1]) {
    [A, B] = await deck(); B.d.querySelectorAll(".js-slide-edit")[1].click(); B.d.querySelector(".js-slide-title").value = "적는 중인 둘"; slide(A, k, "다른 창의 것"); await until(async () => (await rec()).slides.items[k].title === "다른 창의 것", 3000);
    const plain = B.w.fetch, job = { id: "job" + k, rid: RID, kinds: ["title"], kind: "title", done_kinds: [], status: "done", elapsed: 1 }; let sent = 0;
    B.w.fetch = async (u, p) => { const x = await plain(u, p); if (!/api\/state/.test(u) || sent++) return x; return new Response(JSON.stringify(Object.assign(await x.json(), { ai_job: job }))); }; await until(() => /제목/.test(B.said()), 5000); await sleep(300);
    check("slides: an AI job that ends leaves the box being typed in alone " + k, titleNow(B) === "적는 중인 둘", titleNow(B)); if (!B.d.querySelector(".js-slide-save")) continue; B.d.querySelector(".js-slide-save").click();
    if (k) check("slides: and the same slide is still not replaced without a word", await until(() => /먼저 바꿨어요\(지금은 ‘다른 창의 것’\)/.test(B.text("slides-list")), 3000) && (await rec()).slides.items[1].title === "다른 창의 것", (await rec()).slides.items);
    else check("slides: and both are saved", await until(async () => (await rec()).slides.items.map(x => x.title).join() === "다른 창의 것,적는 중인 둘", 3000), (await rec()).slides.items);
  }
  // 적는 사이에 다른 창이 바꾼 것을 알게 됐다(웹판은 바로, 설치판은 다음에 저장하거나 읽을 때): 그래도 적기 시작할 때 알던 것을 보낸다
  const hears = (P, n) => P.w.dispatchEvent(new P.w.CustomEvent("sorigul-files", { detail: [n] }));
  await S.post("/api/settings", { minutes_style: "처음 넣은 회의록" }); [A, B] = await both(); B.w.sorigul.openSettings("ai"); await until(() => B.$("set-style").value === "처음 넣은 회의록", 3000); B.type("set-style", "이 창의 회의록");
  await S.post("/api/settings", { minutes_style: "다른 창의 회의록" }); hears(B, "_settings.json"); await sleep(600); B.$("btn-style-save").click();
  check("minutes to follow: the other window's is not replaced without a word, also when this one has heard of it", await until(() => /다른 창에서 넣어 둔 회의록이 바뀌었어요/.test(B.text("style-state")), 3000) && (await S.get("/api/settings")).minutes_style === "다른 창의 회의록" && B.$("set-style").value === "이 창의 회의록", B.text("style-state"));
  B.$("btn-style-save").click(); check("minutes to follow: once more, and it is meant", await until(async () => (await S.get("/api/settings")).minutes_style === "이 창의 회의록", 3000));
  [A, B] = await both(); B.w.sorigul.openNew(null); B.$("btn-new-style").click(); await until(() => B.$("nstyle-text").value === "이 창의 회의록", 2000); B.$("nstyle-terms").checked = false; B.type("nstyle-text", "새 받아쓰기 창에서 적은 것");
  await S.post("/api/settings", { minutes_style: "다른 창의 회의록" }); hears(B, "_settings.json"); await sleep(600); B.$("nstyle-save").click();
  check("minutes to follow: the same in the window for a new transcription", await until(() => /바뀌었어요/.test(B.text("nstyle-error")), 3000) && (await S.get("/api/settings")).minutes_style === "다른 창의 회의록", B.text("nstyle-error"));
  await S.post("/api/settings", { minutes_style: "" }); [A, B] = await both(); await S.post("/api/record/save?id=" + RID, { terms: ["달빛보드"] }); await B.go(RID); B.$("btn-fix").click(); await until(() => B.vis("dlg-fix"), 1000); B.$("fix-edit-terms").click(); await until(() => B.vis("dlg-terms"), 1000); B.type("terms-input", "새벽시장"); B.$("btn-terms-add").click();
  await S.post("/api/record/save?id=" + RID, { terms: ["달빛보드", "모종상자"] }); hears(B, RID + ".json"); await sleep(900); B.$("terms-ok").click(); await until(async () => (await rec()).terms.includes("새벽시장"), 3000);
  check("words of a record: what the other window put in while the dialog was open stays", (await rec()).terms.join() === "달빛보드,모종상자,새벽시장", (await rec()).terms);
  // 저장하지 못한 줄이 있을 때 시간 표시를 끄면: 서버가 만드는 글에는 그 줄이 없다
  [A, B] = await both(); B.fail = /record\/save/; B.line(5, "저장되지 않은 다섯째 줄."); await until(() => B.text("save-state") === "저장하지 못했어요", 3000); B.flip("ts", false); await until(() => /글을 불러오지 못했어요/.test(B.said()), 3000); B.fail = null;
  check("time stamps: not switched while an edit is not saved, and nothing of it is lost", B.$("ts").checked && await until(async () => /저장되지 않은 다섯째/.test((await rec()).script), 9000) && /^\[00:00\]/.test((await rec()).script), [B.$("ts").checked, (await rec()).script.slice(0, 200)]);

  // 한 창이 이전 글로 되돌렸는데 다른 창은 모른다: 남겨 둔 글 지우기가 지우려던 것이 아닌 글을 아주 지우지 않고, 되돌리기가 거꾸로 되지 않는다
  const first = SCRIPT.replace(/화분에/g, "처음 들은 화분에"), kept = { script: first, segments: LINES.map((t, k) => ({ start: k * 10, end: k * 10 + 9, text: k + "번째 처음 들은 화분에 물을 줬어요.", spk: k % 2 + 1 })), engine: "whisper", kept: 1798000000.25 };
  for (const what of ["drop", "undo"]) {
    [A, B] = await both(); put(RID, { prev: kept, ver: "a1" }); await A.go(RID); await B.go(RID); A.$("btn-prev-undo").click(); await until(async () => (await rec()).script === first, 3000);
    if (what === "drop") { B.$("btn-prev-drop").click(); B.$("btn-prev-drop-ok").click(); } else B.$("btn-prev-undo").click();
    check("transcribed again: " + what + " in a window that does not know that the other one swapped them: told, and shown as it is", await until(() => /다른 창에서 이 기록의 글을 바꿔 놓았어요/.test(B.said()), 4000) && (await rec()).script === first && (await rec()).prev.undone === true && B.$("text").value === first && /다시 받아쓴 글로 바꾸기/.test(B.text("prev-note")), [B.said(), (await rec()).prev, B.text("prev-note")]);
    B.$("btn-prev-undo").click(); check("transcribed again: and then it does what it says " + what, await until(async () => (await rec()).script === SCRIPT, 3000));
  }

  // 한 창이 낱말을 바로잡은 뒤에 다른 창이 또 바로잡았다: 앞의 창의 되돌리기가 뒤의 것을 말없이 되돌리지 않는다. 알림의 ‘되돌리기’와 창 안의 단추
  const words = [[3, "달빛 보드"], [6, "모종 상자"]].reduce((t, x) => t.replace(x[0] + "번째 화분에", x[0] + "번째 " + x[1] + "에"), SCRIPT);
  const fix = async (P, a, b) => {
    P.$("btn-fix").click(); const has = () => Array.from(P.d.querySelectorAll("#fix-list .fixrow")).find(x => x.querySelector("b").textContent === a); await until(has, 4000);
    const cb = has().querySelector("input"); cb.checked = true; cb.dispatchEvent(new P.w.Event("change", { bubbles: true })); P.$("fix-go").click(); await until(async () => !P.vis("dlg-fix") && (await rec()).script.includes(b), 4000);
  };
  for (const how of ["toast", "dialog", "toast, after the record was read again"]) {
    [A, B] = await both(); put(RID, { script: words, segments: [], terms: ["달빛보드", "모종상자"] }); await A.go(RID); await fix(A, "달빛 보드", "달빛보드"); await B.go(RID); await fix(B, "모종 상자", "모종상자"); const done = (await rec()).script;
    if (/again$/.test(how)) await A.go(RID); if (/^toast/.test(how)) A.$("toast-btn").click(); else { A.$("btn-fix").click(); await until(() => A.vis("fix-undo") && !A.vis("fix-busy"), 4000); A.$("fix-undo").click(); }
    check("words fixed: undo in a window that does not know of the newer fix: told, and shown as it is: " + how, await until(() => /^그사이 다른 창에서 이 기록의 낱말을 다시 바로잡았어요/.test(A.said()), 4000) && (await rec()).script === done && /달빛보드/.test(done) && A.$("text").value === done, [A.said(), (await rec()).script.slice(0, 400)]);
    if (/^toast/.test(how)) A.$("btn-fix").click(); await until(() => A.vis("fix-undo") && !A.vis("fix-busy"), 4000); A.$("fix-undo").click();
    check("words fixed: and then it takes back that one: " + how, await until(async () => (await rec()).script === words.replace("달빛 보드", "달빛보드"), 4000) && await until(() => A.$("text").value === words.replace("달빛 보드", "달빛보드"), 2000), (await rec()).script.slice(0, 400));
  }
  [A, B] = await both(); put(RID, { script: words, segments: [], terms: ["달빛보드"] }); await A.go(RID); await fix(A, "달빛 보드", "달빛보드"); A.$("toast-btn").click(); check("words fixed: one window alone: undo is as ever", await until(async () => (await rec()).script === words, 4000) && await until(() => /되돌렸어요/.test(A.said()), 2000), A.said());
  put(SHORT, { script: words.replace("달빛 보드", "달빛보드"), segments: [], fix_undo: { script: words, seg: [], time: 5 } }); await A.go(RID); await fix(A, "달빛 보드", "달빛보드"); await A.go(SHORT); A.$("toast-btn").click();
  check("words fixed: undo from the notice, with another record open by then: the record it was about", await until(async () => (await rec()).script === words, 4000) && (await S.rec(SHORT)).can_undo_fix && /달빛보드/.test(A.$("text").value), [(await rec()).script.slice(0, 300), A.said()]);
  // 한 문단의 말한 사람도
  const oneSpk = async (P, i, n) => { P.d.querySelectorAll("#script-rows .srow")[i].querySelector("button.spk").click(); await until(() => P.vis("spk-pop"), 1000); P.$("spk-one").click(); P.type("spk-q", n); P.key("spk-q", "Enter"); await until(() => /말로 바꿨어요/.test(P.said()), 4000); };
  [A, B] = await both(); await oneSpk(A, 2, "참석자 2"); await B.go(RID); await oneSpk(B, 4, "참석자 2"); const turned = (await rec()).script; A.$("toast-btn").click();
  check("speaker of a line: undo in a window that does not know of the newer change: told, and shown as it is", await until(() => /^그사이 다른 창에서 이 기록의 말한 사람을 다시 바꿨어요/.test(A.said()), 4000) && (await rec()).script === turned && /참석자 2: 2번째/.test(turned) && /참석자 2: 4번째/.test(turned) && A.$("text").value === turned, [A.said(), (await rec()).script.slice(0, 400)]);
  B.$("toast-btn").click(); check("speaker of a line: the window that made it still takes it back", await until(async () => /참석자 2: 2번째/.test((await rec()).script) && /참석자 1: 4번째/.test((await rec()).script), 4000) && await until(() => /되돌렸어요/.test(B.said()), 2000), [B.said(), (await rec()).script.slice(0, 400)]);

  // ================================================================ 휴지통: 한 창에서 되살린 기록을, 휴지통을 열어 둔 채였던 다른 창에서 완전히 지우지 않는다
  const inBin = () => B.d.querySelector('#trash-list [data-id="' + RID + '"]');
  const bin = async () => { B.w.sorigul.records(); await sleep(300); Array.from(B.$("fixed-filters").querySelectorAll(".pick")).find(b => /휴지통/.test(b.textContent)).click(); await until(inBin, 3000); };
  [A, B] = await both(); await S.post("/api/record/delete?id=" + RID); await bin();
  await S.post("/api/trash/restore?id=" + RID); inBin().querySelectorAll("button")[1].click();
  check("trash: deleting for good in a window that does not know it was taken back: refused and told", await until(() => /^그사이 되살린 기록이라 지우지 않았어요/.test(B.said()), 4000) && fs.existsSync(S.recs + "/" + RID + ".json") && await until(() => !inBin(), 3000), B.said());
  await S.post("/api/record/delete?id=" + RID); await bin(); inBin().querySelectorAll("button")[1].click();
  check("trash: and deleted for good when it is there", await until(() => !fs.readdirSync(S.recs).some(n => n.startsWith(RID)), 4000), fs.readdirSync(S.recs));

  // ================================================================ 웹판의 새로 고침 안내가 묻는 것
  [A, B] = await both(); check("busy: not when nothing is going on", B.w.sorigul.busy() === false); B.hold = /record\/save/; B.type("memo", "저장하는 중"); check("busy: while an edit is not saved", B.w.sorigul.busy() === true);
  S.end();
})().catch(e => { console.log("FAIL " + (e && e.stack || e)); process.exit(1); });
