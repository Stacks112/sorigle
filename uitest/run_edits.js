// 고친 글이 창을 닫을 때 사라지지 않는지 (jsdom + 진짜 서버 SORIGUL_FAKE=1): 닫히는 창이 보낼 수 있는 것은 모두 합쳐 64KB 까지(흉내)이고 답도 받지 못한다.
// 긴 글은 바뀐 줄만 보내고, 그래도 못 보낸 것과 보내던 것은 이 브라우저(localStorage)에 적어 두었다가 다음에 연 창이 넣는다. 저장이 실패한 것을 저장됐다고 하지 않고 다시 저장하는지,
// 그사이 다른 곳에서 바뀐 글을 덮지 않고 파일로 받게 하는지, 아직 열려 있는 창의 것은 가져가지 않는지, 웹판(저장소는 흉내)에서는 저장소에 들어간 뒤에만 치우는지.
// 시험에 쓰는 글은 모두 지어낸 것이다. 쓰는 법: node uitest/run_edits.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-edits)
const fs = require("fs");
const { sleep, until, check, start } = require("./kit.js");
const LIMIT = 65536, bytes = t => Buffer.byteLength(t);
const two = n => String(n).padStart(2, "0"), stamp = t => "[" + (t >= 3600 ? Math.floor(t / 3600) + ":" : "") + two(Math.floor(t % 3600 / 60)) + ":" + two(t % 60) + "] ";
const TEXTS = Array.from({ length: 1500 }, (_, k) => k + "번째 화분에 물을 주고 흙을 새로 골랐어요."), LINES = TEXTS.map((t, k) => stamp(k * 10) + t), SCRIPT = LINES.join("\n\n") + "\n";
const LONG = "20270101-100000-aaaaaa", SHORT = "20270101-100001-bbbbbb", THIRD = "20270101-100002-cccccc";
const long = (head, n) => "## " + head + "\n" + Array.from({ length: n || 1200 }, (_, k) => "- " + head + "에 적은 " + k + "번째 줄이에요. 화분을 옮겨요.").join("\n");

(async () => {
  const S = await start("run-edits", {}, false);
  const put = (id, o) => fs.writeFileSync(S.recs + "/" + id + ".json", JSON.stringify(Object.assign({ id, title: "화분 회의", filename: "가.m4a", created: 1798000000, date: "2027-01-01", people: "", duration: 60, docs: {}, title_by: "user", script: "[00:00] 짧은 글이에요.\n",
    segments: [{ start: 0, end: 5, text: "짧은 글이에요." }] }, o)));
  fs.mkdirSync(S.recs, { recursive: true });
  const fresh = () => { put(LONG, { title: "긴 회의", script: SCRIPT, segments: TEXTS.map((text, k) => ({ start: k * 10, end: k * 10 + 9, text })) }); put(SHORT, { title: "짧은 회의" }); put(THIRD, { title: "셋째 회의" }); };
  fresh(); await S.post("/api/settings", { ai_title: false });

  // 창 하나. 이 브라우저의 저장소(ls)는 창들이 함께 쓴다. shut: 창을 닫는다. 가고 있던 보통 요청은 닿지 않고, 보낸 것(sendBeacon)은 64KB 까지만 닿는다
  let ls = {};
  const open = async (o) => {
    o = o || {};
    const P = await S.open(Object.assign({ keep: ls }, o)), w = P.w, real = w.fetch; let room = LIMIT, dead = false;
    P.mail = []; P.refused = 0; P.saves = () => P.st.posts.filter(x => x[0] === "/api/record/save").map(x => JSON.parse(x[1]));
    P.stuck = false; P.broken = false;      // stuck: 저장이 가다가 멈춘다, broken: 서버가 저장하지 못한다
    w.fetch = (u, p) => {
      const saving = p && p.method === "POST" && /^\/api\/record\/(save|people)/.test(u);
      if (dead || saving && P.stuck) return new Promise(() => {});
      if (saving && P.writing) { P.writing = false; return Promise.resolve(new Response('{"ok": true, "skipped": ["memo"]}', { status: 200 })); }      // AI가 쓰고 있는 글이라 서버가 넣지 않았다 (진짜 서버의 답은 t/test_safe_write.py)
      if (saving && P.broken) { P.st.posts.push(["(broken)", p.body]); return Promise.resolve(new Response('{"error": "디스크가 가득 찼어요."}', { status: 500 })); }
      return real(u, p);
    };
    w.navigator.sendBeacon = (u, b) => {
      const n = b ? bytes(b) : 0;
      if (n > room) { P.refused++; return false; }
      room -= n; if (b) P.mail.push({ u, b: JSON.parse(b), n, sent: P.lost ? null : fetch(S.base + u, { method: "POST", body: b }).then(r => r.status) });
      return true;
    };
    P.shut = async () => {
      const ev = new w.Event("beforeunload", { cancelable: true }); w.dispatchEvent(ev); P.asked = ev.defaultPrevented;
      w.dispatchEvent(new w.Event("pagehide")); dead = true; P.codes = await Promise.all(P.mail.map(m => m.sent));
      ls = P.close(); return P;
    };
    P.left = () => Object.keys(w.localStorage).filter(k => k.startsWith("sorigul.edits.")).map(k => JSON.parse(w.localStorage.getItem(k)));
    P.said = () => P.$("toast").classList.contains("show") ? P.text("toast-text") : "";
    P.go = (id, tab) => w.sorigul.openRecord(id, { tab: tab || "summary" });
    P.line = (i, t) => { const row = P.d.querySelectorAll("#script-rows .srow")[i]; row.querySelector("button.line-btn").click(); P.d.querySelector("#script-rows textarea").value = t; };
    return P;
  };
  const boxes = () => Object.keys(ls).filter(k => k.startsWith("sorigul.edits.")).map(k => JSON.parse(ls[k]));
  const SAVED = "지난번에 창이 닫힐 때 저장하지 못한 것을 이제 저장했어요.", DAY = 86400000;

  // ================================================================ 짧은 것: 예전처럼 통째로 닿고, 다음 창은 견주어 보고 말없이 치운다
  let P = await open(); await P.go(SHORT);
  P.type("rec-title", " 새 제목 "); P.type("memo", "닫기 바로 전에 적은 메모"); await P.shut();
  check("short: one message carries it all", P.mail.length === 1 && P.codes.join() === "200" && P.mail[0].b.title === " 새 제목 " && !P.asked && P.refused === 0, P.mail);
  let r = await S.rec(SHORT); check("short: and it is saved", r.title === "새 제목" && r.memo === "닫기 바로 전에 적은 메모");
  check("short: written down too, as nobody hears the answer", boxes().length === 1 && Object.keys(boxes()[0].recs[SHORT].keys).sort().join() === "memo,title", boxes());
  P = await open(); check("short: the next window finds it saved: nothing is said, sent or left behind", await until(() => P.left().length === 0, 4000) && P.saves().length === 0 && P.said() === "" && P.st.confirms.length === 0, [P.left(), P.saves(), P.said()]);

  // ================================================================ 긴 스크립트에서 줄 하나: 통째로는 64KB 를 넘으므로 바뀐 줄만
  await P.go(LONG); P.line(2, "둘째 화분은 창가로 옮겼어요."); await P.shut();
  r = await S.rec(LONG); const want = SCRIPT.replace(LINES[2], "[00:20] 둘째 화분은 창가로 옮겼어요.");
  check("long: the whole script would not fit", bytes(JSON.stringify({ script: want })) > LIMIT);
  check("long: only the changed line is sent", P.mail.length === 1 && P.mail[0].n < 1000 && P.codes.join() === "200" && P.refused === 0, P.mail.map(m => m.n));
  check("long: and the script is saved, every other line as it was", r.script === want && r.script_edited_loose === false, [r.script === want, r.script_edited_loose, P.mail[0].b]);
  P = await open(); check("long: nothing is left to do", await until(() => P.left().length === 0, 4000) && P.saves().length === 0 && P.said() === "", [P.said(), P.saves().length]);

  // ================================================================ 바뀐 줄도 64KB 를 넘는다: 적어 두었다가 다음에 연 창이 넣고, 알린다
  await P.go(LONG); P.$("btn-edit-script").click(); const all = want.replace(/화분에/g, "꽃밭에"); P.type("text", all); await P.shut();
  r = await S.rec(LONG); check("too long: nothing could be sent", P.mail.length === 0 && r.script === want && !P.asked, P.mail.length);
  check("too long: kept in this browser", boxes().length === 1 && boxes()[0].recs[LONG].keys.script.now === all);
  P = await open(); check("too long: the next window saves it and says so", await until(async () => (await S.rec(LONG)).script === all, 5000) && await until(() => P.said() === SAVED, 3000) && P.left().length === 0, P.said());
  P.$("toast-btn").click(); check("too long: the notice leads to the record", await until(() => P.vis("view-rec") && P.$("text").value === all, 4000) && P.$("rec-title").value === "긴 회의");
  await P.shut(); P = await open(); await sleep(500); check("too long: said once", P.said() === "" && P.saves().length === 0);

  // ================================================================ 칸마다: 무엇을 고치다 닫아도 남는다
  await S.post("/api/people/save", { name: "이하늘", org: "초록상사" }); await S.post("/api/folders", { folders: ["화분"] });
  const FIELDS = [["title", "닫기 전의 제목", r => r.title, 0], ["memo", "가".repeat(20000), r => r.memo, 1], ["summary", long("요약"), r => r.docs.summary.text, 1], ["minutes", long("회의록"), r => r.docs.minutes.text, 1], ["tasks", long("할 일"), r => r.docs.tasks.text, 1],
    ["date", "2027-01-02", r => r.date, 0], ["folder", "화분", r => r.folder, 0], ["star", true, r => r.star, 0], ["people", "정노을, 최바람", r => r.people, 0], ["doc_lang", "en", r => r.doc_lang, 0]];
  const edit = async (P, key, v) => {
    if (["summary", "minutes", "tasks"].includes(key)) { P.w.sorigul.setDocTab(key); P.$("btn-doc-edit").click(); P.type("doc", v); }
    else if (key === "star") { P.$("btn-rec-more").click(); P.d.getElementById("rec-star").click(); }
    else if (key === "title" || key === "memo") P.type(key === "title" ? "rec-title" : "memo", v);
    else if (key === "people") P.set("rec-people", v);
    else P.set({ date: "rec-date", folder: "rec-folder", doc_lang: "doc-lang" }[key], v);
  };
  for (const [key, v, of, big] of FIELDS) {
    fresh(); P.close(); ls = {}; P = await open(); await P.go(THIRD); if (key === "people") P.$("rec-people").focus();
    await edit(P, key, v); if (key === "people") P.$("rec-people").dispatchEvent(new P.w.Event("input", { bubbles: true })); await P.shut();
    const sent = of(await S.rec(THIRD)), kept = boxes().length; P = await open();
    check("each: " + key + (big ? " (over the limit)" : "") + " survives a closing window", kept === 1 && (sent === v) === !big && await until(async () => of(await S.rec(THIRD)) === v, 4000) && await until(() => P.left().length === 0, 4000) && (P.said() === SAVED) === !!big, [kept, String(sent).slice(0, 60), P.said(), P.left().length]);
  }
  // 이미 있던 긴 글에서 한 줄만: 넣어 둘 것도 없이 바로 닿는다. 여러 칸을 한꺼번에 고쳐도
  put(THIRD, { memo: long("메모", 500), docs: { summary: { text: long("요약") }, minutes: { text: long("회의록") } } }); P.close(); ls = {}; P = await open(); await P.go(THIRD);
  await edit(P, "summary", long("요약") + "\n- 더한 줄"); P.w.sorigul.setDocTab("minutes"); await edit(P, "minutes", "# 머리\n" + long("회의록")); await edit(P, "memo", long("메모", 500).replace("5번째", "다섯째")); await edit(P, "title", "여러 칸"); await P.shut(); r = await S.rec(THIRD);
  check("several long ones at once: the changed lines of all of them fit", P.mail.length === 4 && P.mail.every(m => m.n < 1000) && r.docs.summary.text.endsWith("\n- 더한 줄") && r.docs.minutes.text.startsWith("# 머리\n## 회의록") && r.memo.includes("다섯째") && r.title === "여러 칸", [P.codes, P.mail.map(m => m.b), r.title, r.docs.summary.text.slice(-30), r.docs.minutes.text.slice(0, 20)]);
  // 하나가 너무 커도 나머지는 보낸다
  P = await open(); await until(() => P.left().length === 0, 3000); await P.go(THIRD); await edit(P, "summary", long("새로 쓴 요약", 1500)); await edit(P, "title", "작은 것은 간다"); await P.shut(); r = await S.rec(THIRD);
  check("one that is too big does not hold back the small ones", r.title === "작은 것은 간다" && !/새로 쓴/.test(r.docs.summary.text) && P.mail.length === 1, P.mail.map(m => m.n));
  P = await open(); check("and it follows with the next window", await until(async () => /새로 쓴/.test((await S.rec(THIRD)).docs.summary.text), 4000) && await until(() => P.said() === SAVED && P.left().length === 0, 3000), P.said());
  // 목록에서 고른 참석자는 다른 길로 간다
  await P.go(SHORT); await until(() => P.d.querySelector("#rec-attend input"), 2000); const who = P.d.querySelector("#rec-attend input"); who.value = "이하늘"; who.dispatchEvent(new P.w.Event("input", { bubbles: true })); who.dispatchEvent(new P.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await until(() => /이하늘/.test(P.text("rec-attend")), 2000); P.type("memo", "참석자와 함께"); await P.shut(); r = await S.rec(SHORT);
  check("people chosen from the list, and a memo with them", P.mail.map(m => m.u.split("?")[0]).sort().join() === "/api/record/people,/api/record/save" && r.attendees.length === 1 && r.attendees[0].name === "이하늘" && r.memo === "참석자와 함께", [P.mail, r.attendees]);
  P = await open(); check("people: nothing left, nothing said", await until(() => P.left().length === 0, 4000) && P.said() === "" && P.st.confirms.length === 0, [P.left(), P.said(), P.st.confirms]);

  // ================================================================ 보내던 저장이 창과 함께 끊긴다
  fresh(); await P.go(SHORT); P.stuck = true; P.type("memo", "보내던 메모"); await until(() => P.st.posts.length > 0 && P.text("save-state") === "저장하는 중…", 500); await sleep(1100); P.type("rec-title", "그다음에 고친 제목"); await P.shut(); r = await S.rec(SHORT);
  check("in flight: what had been sent but not answered goes again with the last edit", r.memo === "보내던 메모" && r.title === "그다음에 고친 제목", [r.memo, r.title, P.mail]);
  // 닫히며 보낸 것도 닿지 않을 수 있다 (서버가 막 꺼지는 중이었다 등)
  P = await open(); P.lost = true; await P.go(SHORT); P.type("memo", "닿지 않은 메모"); await P.shut(); check("lost on the way: not saved yet", (await S.rec(SHORT)).memo === "보내던 메모");
  P = await open(); check("lost on the way: the next window saves it", await until(async () => (await S.rec(SHORT)).memo === "닿지 않은 메모", 4000) && await until(() => P.said() === SAVED, 3000), P.said());
  // 닫았다가 뒤로 가기로 되살아난 창: 보낸 것이 닿았는지 보고 아니면 다시 저장한다
  await P.go(SHORT); P.lost = true; P.type("memo", "되살아난 창의 메모"); P.w.dispatchEvent(new P.w.Event("pagehide"));
  check("a window that comes back saves it itself", await until(async () => (await S.rec(SHORT)).memo === "되살아난 창의 메모", 6000) && await until(() => P.text("save-state") === "저장됨" && P.left().length === 0, 3000), [P.text("save-state"), P.left()]); P.lost = false;

  // ================================================================ 저장하지 못했다: 저장됐다고 하지 않고, 조금 뒤에 다시 한다
  P.broken = true; P.type("memo", "저장하지 못한 메모"); check("failed: says so", await until(() => P.text("save-state") === "저장하지 못했어요", 3000) && /가득/.test(P.said()), P.text("save-state"));
  P.broken = false; P.type("rec-title", "저장된 제목"); await until(async () => (await S.rec(SHORT)).title === "저장된 제목", 3000); await sleep(200);
  check("failed: another edit that is saved does not make it ‘저장됨’", P.text("save-state") === "저장하지 못했어요" && (await S.rec(SHORT)).memo === "되살아난 창의 메모", P.text("save-state"));
  P.broken = true; await P.go(THIRD); await P.go(SHORT); check("failed: the edited text is still shown after looking at another record", P.$("memo").value === "저장하지 못한 메모" && P.text("save-state") === "저장하지 못했어요", [P.$("memo").value, P.text("save-state")]); P.broken = false;
  check("failed: saved a little later by itself", await until(async () => (await S.rec(SHORT)).memo === "저장하지 못한 메모", 17000) && await until(() => P.text("save-state") === "저장됨", 2000), P.text("save-state"));
  P.broken = true; P.type("memo", "꺼진 서버에 적은 메모"); await until(() => P.text("save-state") === "저장하지 못했어요", 3000); P.lost = true; await P.shut(); P = await open();
  check("failed, then closed: saved by the next window", await until(async () => (await S.rec(SHORT)).memo === "꺼진 서버에 적은 메모", 4000));
  P.writing = true; await P.go(SHORT); P.type("memo", "서버가 넣지 않은 글"); check("skipped: a text the server did not take is not called saved", await until(() => !P.writing && P.text("save-state") === "저장하지 못했어요", 3000) && (await S.rec(SHORT)).memo !== "서버가 넣지 않은 글", P.text("save-state"));
  check("skipped: saved a little later by itself", await until(async () => (await S.rec(SHORT)).memo === "서버가 넣지 않은 글", 9000) && await until(() => P.text("save-state") === "저장됨", 3000), P.text("save-state"));
  // 서버가 받지 않는 것(너무 긴 메모) 하나 때문에 함께 고친 것까지 잃지 않는다
  await P.go(SHORT); P.type("memo", "가".repeat(20001)); P.type("rec-title", "긴 메모와 함께");
  check("refused: the others are saved, and it says which one is not", await until(async () => (await S.rec(SHORT)).title === "긴 메모와 함께", 4000) && await until(() => /메모가 너무 길어요/.test(P.said()), 2000) && P.text("save-state") === "저장하지 못했어요", [P.said(), P.text("save-state")]);
  P.type("memo", "줄인 메모"); check("refused: fine once it is shorter", await until(() => P.text("save-state") === "저장됨", 3000) && (await S.rec(SHORT)).memo === "줄인 메모", P.text("save-state"));

  // ================================================================ 그사이 다른 곳에서 바뀌었다: 덮지도 버리지도 않는다
  P.lost = true; P.type("memo", "닫기 전에 적은 메모"); await P.shut(); await S.post("/api/record/save?id=" + SHORT, { memo: "다른 창에서 적은 메모" });
  P = await open({ yes: false }); check("changed elsewhere: asks what to do, and names the record and the field", await until(() => P.st.confirms.length === 1, 4000) && /저장하지 못한 수정이 있어요/.test(P.st.confirms[0]) && /‘긴 메모와 함께’의 메모/.test(P.st.confirms[0]), P.st.confirms);
  await sleep(300); check("changed elsewhere: the newer text stays, and later means later", (await S.rec(SHORT)).memo === "다른 창에서 적은 메모" && P.left().length === 1 && P.st.saved.length === 0 && /다음에 열 때/.test(P.said()), P.said());
  ls = P.close(); P = await open(); check("changed elsewhere: asked again, and given as a file", await until(() => P.st.saved.length === 1, 4000) && P.st.saved[0].name === "저장하지 못한 수정.txt" && P.left().length === 0, [P.st.confirms, P.left()]);
  const got = Buffer.from(await P.st.saved[0].blob.arrayBuffer()).toString("utf8"); check("changed elsewhere: the file holds the edit", got.includes("■ 긴 메모와 함께 · 메모") && got.includes("닫기 전에 적은 메모"), got);
  check("changed elsewhere: the text is still the newer one", (await S.rec(SHORT)).memo === "다른 창에서 적은 메모" && P.saves().length === 0);
  // 저장하지 못한 스크립트가 있는데 서버가 글을 새로 줬다 (말한 사람을 바꿨다 등): 새 글을 덮지 않는다
  put(THIRD, { script: "[00:00] 참석자 1: 물을 줘요.\n\n[00:30] 참석자 2: 흙을 골라요.\n", segments: [{ start: 0, end: 5, text: "물을 줘요.", spk: 1 }, { start: 30, end: 35, text: "흙을 골라요.", spk: 2 }] });
  await P.go(THIRD); P.broken = true; P.$("btn-edit-script").click(); P.type("text", P.$("text").value.replace("물을 줘요", "물을 많이 줘요")); await until(() => P.text("save-state") === "저장하지 못했어요", 3000); P.$("btn-edit-script").click(); P.broken = false;
  let n = P.st.saved.length; P.d.querySelector("#script-rows button.spk").click(); P.type("spk-q", "새 이름"); P.$("spk-all").click(); P.$("spk-q").dispatchEvent(new P.w.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); P.$("spk-q").dispatchEvent(new P.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await until(async () => /새 이름/.test((await S.rec(THIRD)).script), 4000); await sleep(400); r = await S.rec(THIRD);
  check("an unsaved script when the server gives a new one: both are there", /새 이름: 물을/.test(r.script) && (/많이/.test(r.script) || P.st.saved.length === n + 1 && Buffer.from(await P.st.saved[n].blob.arrayBuffer()).toString("utf8").includes("물을 많이 줘요")), [r.script, P.st.saved.length - n, P.said()]);

  // ================================================================ 휴지통에 있는 기록의 것, 없어진 기록의 것, 망가진 것
  await sleep(300); await P.go(SHORT); P.lost = true; P.type("memo", "휴지통으로 간 기록의 메모"); await P.shut(); await S.post("/api/record/delete?id=" + SHORT); const kept = Object.assign({}, ls);
  P = await open(); await sleep(600); check("in the trash: kept, nothing said", P.left().length === 1 && P.said() === "" && P.st.confirms.length === 0, P.said()); ls = P.close(); await S.post("/api/trash/restore?id=" + SHORT);
  P = await open(); check("in the trash: saved once the record is back", await until(async () => (await S.rec(SHORT)).memo === "휴지통으로 간 기록의 메모", 4000) && await until(() => P.left().length === 0, 2000)); P.close();
  const k0 = Object.keys(kept).find(k => k.startsWith("sorigul.edits.")), old = JSON.parse(kept[k0]); old.at -= 31 * DAY; old.recs = { "20200101-000000-ffffff": old.recs[SHORT] };
  ls = { [k0]: JSON.stringify(old), "sorigul.edits.bad1": "{", "sorigul.edits.bad2": "3", "sorigul.edits.bad3": '{"recs":{"x":null}}', "sorigul.edits.bad4": JSON.stringify({ at: Date.now(), recs: { [SHORT]: { keys: { memo: null, title: { now: 3, was: [] }, script: { now: "x" }, attendees: { now: {}, was: [] }, other: { now: "x", was: [] } } } } }), "sorigul.edits.bad5": JSON.stringify({ recs: { "20200101-000000-ffffff": old.recs["20200101-000000-ffffff"] } }) }; P = await open();
  check("a record gone for a month, and broken notes: cleared", await until(() => P.left().length === 0, 3000) && P.said() === "" && P.st.confirms.length === 0, P.left()); P.close();

  // ================================================================ 창이 둘일 때: 아직 열려 있는 창의 것은 가져가지 않는다. 닫히면 바로 넣는다
  const note = (memo, was) => JSON.stringify({ at: Date.now(), recs: { [SHORT]: { title: "짧은 회의", keys: { memo: { now: memo, was } } } } });
  ls = {}; P = await open(); await P.go(SHORT); P.lost = true; P.type("memo", "둘째 창이 볼 메모"); await P.shut(); const box = Object.keys(ls).find(k => k.startsWith("sorigul.edits.")), held = new Set([box]), locks = { query: async () => ({ held: [...held].map(name => ({ name })) }), request: () => new Promise(() => {}) };
  P = await S.open({ keep: {} }); Object.defineProperty(P.w.navigator, "locks", { configurable: true, value: locks }); const tell = () => { P.w.localStorage.setItem(box, ls[box]); P.w.dispatchEvent(new P.w.StorageEvent("storage", { key: box, newValue: ls[box] })); };
  tell(); await sleep(3600); check("two windows: one that is still open keeps its own", (await S.rec(SHORT)).memo !== "둘째 창이 볼 메모" && !!P.w.localStorage.getItem(box));
  await P.w.sorigul.openRecord(SHORT); held.clear(); tell(); check("two windows: once it is closed, this one saves it", await until(async () => (await S.rec(SHORT)).memo === "둘째 창이 볼 메모", 6000) && await until(() => !P.w.localStorage.getItem(box), 2000));
  check("two windows: and shows it in the open record", await until(() => P.$("memo").value === "둘째 창이 볼 메모", 3000), P.$("memo").value); P.close();

  // ================================================================ 가려질 때, 적어 둘 수 없을 때
  ls = {}; P = await open(); await P.go(SHORT); let vis = "visible"; Object.defineProperty(P.d, "visibilityState", { configurable: true, get: () => vis });
  n = P.saves().length; P.stuck = true; P.type("memo", "가려지기 전의 메모"); vis = "hidden"; P.d.dispatchEvent(new P.w.Event("visibilitychange"));
  check("hidden: written down at once (a phone may close it without a word)", P.left().length === 1 && P.left()[0].recs[SHORT].keys.memo.now === "가려지기 전의 메모"); ls = Object.assign({}, P.w.localStorage); P.w.close();
  P = await open(); check("hidden, then gone: saved by the next window", await until(async () => (await S.rec(SHORT)).memo === "가려지기 전의 메모", 4000)); await until(() => P.left().length === 0, 2000);
  await P.go(SHORT); vis = "visible"; Object.defineProperty(P.d, "visibilityState", { configurable: true, get: () => vis }); n = P.saves().length; P.type("memo", "가려진 뒤에도 열려 있다"); vis = "hidden"; P.d.dispatchEvent(new P.w.Event("visibilitychange"));
  check("hidden: saved without waiting, and the note goes with the answer", await until(async () => (await S.rec(SHORT)).memo === "가려진 뒤에도 열려 있다", 700) && await until(() => P.left().length === 0, 2000) && P.saves().length === n + 1, [P.left(), P.saves().length - n]);
  await P.go(LONG); const real = P.w.Storage.prototype.setItem; P.w.Storage.prototype.setItem = () => { throw new Error("QuotaExceededError"); };
  const asks = () => { const ev = new P.w.Event("beforeunload", { cancelable: true }); P.w.dispatchEvent(ev); return ev.defaultPrevented; };
  check("no room to write it down, nothing to save: closing asks nothing", !asks()); P.type("memo", "짧은 메모"); check("no room, a short one: it can be sent, so nothing is asked", !asks()); await until(() => P.text("save-state") === "저장됨", 3000);
  P.$("btn-edit-script").click(); P.type("text", SCRIPT.replace(/화분에/g, "꽃밭에") + "\n닫을지 묻는 사이에"); check("no room, a long one: the browser asks before closing", asks());
  check("no room, a long one: and meanwhile it is being saved", await until(async () => /닫을지 묻는 사이에/.test((await S.rec(LONG)).script), 800)); await until(() => P.text("save-state") === "저장됨", 3000); check("no room: then closing asks nothing", !asks()); P.w.Storage.prototype.setItem = real;

  // ================================================================ 웹판: 파이썬이 받았어도 저장소에 들어간 뒤에만 치운다
  let can = false; P.w.SORIGUL_WEB = { stored: () => Promise.resolve(can) }; await P.go(SHORT); P.type("memo", "저장소에 자리가 없는 메모"); await until(() => P.text("save-state") === "저장하지 못했어요", 3000);
  const ev = new P.w.Event("beforeunload", { cancelable: true }); P.w.dispatchEvent(ev); check("web: kept though the page's own server has it", P.left().length === 1 && P.left()[0].recs[SHORT].keys.memo.now === "저장소에 자리가 없는 메모" && !ev.defaultPrevented, P.left());
  P.w.dispatchEvent(new P.w.CustomEvent("sorigul-storage", { detail: [SHORT] })); check("web: still kept", P.left().length === 1); P.w.dispatchEvent(new P.w.CustomEvent("sorigul-storage", { detail: [] })); check("web: gone once it is stored", P.left().length === 0 && P.text("save-state") === "저장됨", P.left());
  P.type("text", ""); await P.go(LONG); P.$("btn-edit-script").click(); const whole = SCRIPT.replace(/화분에/g, "꽃밭에"); P.type("text", whole); P.mail.length = 0; const asked = []; P.w.navigator.sendBeacon = (u, b) => { asked.push(b ? JSON.parse(b) : null); return true; }; P.w.dispatchEvent(new P.w.Event("pagehide"));
  check("web: the closing window hands over the whole text, whatever its size", asked[0] && asked[0].script === whole && P.left().length === 1, asked.map(x => x && Object.keys(x)));
  can = true; P.close();
  S.end();
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); process.exit(1); });
