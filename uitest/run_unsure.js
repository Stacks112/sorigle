// 확인할 곳 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1): 엔진이 자신 없어 한 줄에 점선과 ‘확인’이 붙는지, ‘확인할 곳 N’과 앞뒤로 가기(그 대목부터 듣기), 고치거나 ‘확인’을 누르면 없어지고
// 다시 열어도 그대로인지, 닫히는 창·느린 답·창 둘에서도 잃거나 되살아나지 않는지, 점수가 없는 예전 기록에는 아무것도 없고 내보내는 글은 그대로인지.
// 어느 줄을 고르는지(규칙)는 t/test_unsure.py 가 본다. 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_unsure.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-unsure)
const fs = require("fs");
const { sleep, until, wav, check, start } = require("./kit.js");
const MAIN = "20270101-100000-aaaaaa", OLD = "20270101-100001-bbbbbb", EVEN = "20270101-100002-cccccc", DOC = "20270101-100003-dddddd";
const two = n => String(n).padStart(2, "0"), stamp = t => "[" + two(Math.floor(t / 60)) + ":" + two(t % 60) + "] ";
// 스물넉 줄, 10초마다 하나. 3번 줄은 문장이 셋이고 가운데 것이 흐릿하다. 7번은 한 문장, 12번은 같은 초에 다른 사람의 줄이 바로 이어진다. 스물다섯 줄의 열의 하나(올림)라 셋까지다
const SEGS = [];
for (let k = 0; k < 24; k++) {
  const spk = k % 2 + 1, lp = -0.25 - k * 0.001;
  if (k === 3) SEGS.push({ start: 30, end: 33, text: "흙은 새로 샀어요.", spk, lp }, { start: 33, end: 36, text: "받침은 초록 걸로 할게요.", spk, lp: -1.4 }, { start: 36, end: 38, text: "나머지는 그대로 둬요.", spk, lp });
  else if (k === 12) SEGS.push({ start: 120.1, end: 120.5, text: "열두째 화분은 문 옆에 둬요.", spk: 1, lp: -1.1 }, { start: 120.6, end: 126, text: "그건 제가 할게요.", spk: 2, lp });
  else SEGS.push({ start: k * 10, end: k * 10 + 6, text: k + "번째 화분에 물을 줬어요.", spk, lp: k === 7 ? -1.2 : lp });
}
const script = segs => { let out = [], last = null; segs.forEach(s => { if (last && s.start - last.end < 2 && s.spk === last.spk) out[out.length - 1] += " " + s.text; else out.push(stamp(Math.floor(s.start)) + "참석자 " + s.spk + ": " + s.text); last = s; }); return out.join("\n\n") + "\n"; };
const SCRIPT = script(SEGS), ROW3 = 3, ROW7 = 7, ROW12 = 12;      // 화면의 몇째 문단인가

(async () => {
  const S = await start("run-unsure", { SORIGUL_FAKE_LP: "-0.3,-0.3,-0.3,-0.3,-1.3,-0.3,-0.3,-0.3,-0.3" }, false);
  fs.mkdirSync(S.recs, { recursive: true });
  const put = (id, o) => fs.writeFileSync(S.recs + "/" + id + ".json", JSON.stringify(Object.assign({ id, title: "화분 회의", filename: "가.wav", created: 1798000000, date: "2027-01-01", people: "", duration: 240, docs: {}, title_by: "user", audio: id + ".wav", segments: SEGS, script: SCRIPT }, o)));
  const fresh = () => {
    put(MAIN); put(OLD, { segments: SEGS.map(({ lp, ...s }) => s) }); put(EVEN, { segments: SEGS.map(s => Object.assign({}, s, { lp: -0.6 })) });
    put(DOC, { source: "doc", pages: 1, audio: "", duration: 0, script: "[p.1] 화단 안내서예요.\n", segments: [{ page: 1, text: "화단 안내서예요." }] });
    [MAIN, OLD, EVEN].forEach(id => fs.writeFileSync(S.recs + "/" + id + ".wav", wav(2)));
  };
  fresh(); await S.post("/api/settings", { ai_title: false });

  // 창 하나. 닫힌 창과 다음에 연 창은 브라우저의 저장소(ls)를 함께 쓴다. hold: 저장이 가다가 멈춘다, slow: 저장의 답이 이만큼 늦는다, lost: 닫히며 보낸 것도 닿지 않는다
  let ls = {};
  const open = async (keep) => {
    const P = await S.open({ keep: keep ? ls : {} }), w = P.w, d = P.d, real = w.fetch; let dead = false;
    let at = 0; P.played = 0; P.views = [];
    Object.defineProperty(w.HTMLMediaElement.prototype, "currentTime", { configurable: true, get: () => at, set: v => { at = v; } });
    w.HTMLMediaElement.prototype.play = () => { P.played++; return Promise.resolve(); };
    w.Element.prototype.scrollIntoView = function () { P.views.push(this); };
    w.fetch = (u, p) => {
      const saving = p && p.method === "POST" && /^\/api\/record\/save/.test(u);
      if (dead || saving && P.hold) return new Promise(() => {});
      const got = real(u, p), late = saving ? P.slow || 0 : 0;
      return late ? got.then(async r => { await sleep(late); return r; }) : got;
    };
    P.mail = [];
    w.navigator.sendBeacon = (u, b) => { P.mail.push([u, b]); if (!P.lost && u !== "/api/bye") P.last = fetch(S.base + u, { method: "POST", body: b }); return true; };
    P.shut = async () => { w.dispatchEvent(new w.Event("pagehide")); dead = true; await P.last; ls = P.close(); };
    P.time = () => at; P.saves = () => P.st.posts.filter(x => x[0] === "/api/record/save").map(x => JSON.parse(x[1]));
    P.rows = () => Array.from(d.querySelectorAll("#script-rows .srow"));
    P.marked = () => P.rows().map((r, i) => r.querySelector(".sent.unsure") || r.querySelector(".sure-btn") ? i : -1).filter(i => i >= 0);
    P.under = i => Array.from(P.rows()[i].querySelectorAll(".sent.unsure")).map(e => e.textContent.trim());
    P.sure = i => P.rows()[i].querySelector("button.sure-btn"); P.now = () => P.rows().findIndex(r => r.classList.contains("now"));
    P.n = () => P.vis("unsure-nav") ? P.text("unsure-label") : ""; P.go = id => w.sorigul.openRecord(id, { tab: "summary" });
    P.line = (i, t) => { P.rows()[i].querySelector("button.line-btn").click(); const ta = d.querySelector("#script-rows textarea"); ta.value = t; ta.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); };
    P.said = () => P.$("toast").classList.contains("show") ? P.text("toast-text") : "";
    P.quiet = () => until(() => P.text("save-state") === "저장됨", 5000);
    return P;
  };
  const ts = async id => (await S.rec(id || MAIN)).unsure.map(u => u.t).join();
  const J = x => JSON.stringify(x);

  // ================================================================ 점수가 없으면 아무것도 없다
  let P = await open();
  await P.go(OLD); check("old record: nothing on the page", P.rows().length === 25 && P.marked().length === 0 && !P.vis("unsure-nav") && !P.d.querySelector("#script-rows .sure-btn"), [P.rows().length, P.marked()]);
  await P.go(EVEN); check("a record that is equally unsure all over: nothing either", P.marked().length === 0 && !P.vis("unsure-nav"));
  await P.go(DOC); check("document: nothing", !P.vis("unsure-nav") && P.marked().length === 0);

  // ================================================================ 표시
  await P.go(MAIN);
  check("the three least sure lines are marked", P.marked().join() === [ROW3, ROW7, ROW12].join() && P.n() === "확인할 곳 3", [P.marked(), P.n()]);
  check("only the doubtful sentence is underlined, not the whole line", J(P.under(ROW3)) === J(["받침은 초록 걸로 할게요."]) && J(P.under(ROW7)) === J(["7번째 화분에 물을 줬어요."]) && J(P.under(ROW12)) === J(["열두째 화분은 문 옆에 둬요."]), [P.under(ROW3), P.under(ROW7), P.under(ROW12)]);
  check("the button says what it is for, and the two arrows have names", P.sure(ROW7).textContent === "확인" && P.sure(ROW7).getAttribute("aria-label") === "01:10 문단 확인" && P.$("unsure-next").getAttribute("aria-label") === "다음 확인할 곳" && P.$("unsure-prev").getAttribute("aria-label") === "앞의 확인할 곳");
  check("no explaining text on the page: a tooltip only", !!P.$("unsure-nav").title && P.$("unsure-nav").textContent.trim() === "확인할 곳 3", P.$("unsure-nav").textContent);

  // ================================================================ 앞뒤로 가기: 그 대목부터 듣는다
  const next = () => P.$("unsure-next").click(), prev = () => P.$("unsure-prev").click(), at = () => [P.now(), P.time()].join();
  next(); check("next: the first one, played from the doubtful sentence", at() === ROW3 + ",33" && P.played === 1 && P.rows()[ROW3].contains(P.views[P.views.length - 1]), [at(), P.played, P.views.length]);
  check("and that sentence is the one shown as playing", P.rows()[ROW3].querySelector(".sent.now").textContent.trim() === "받침은 초록 걸로 할게요.");
  next(); check("next: the second", at() === ROW7 + ",70", at());
  next(); check("next: the third, also when another line starts in the same second", at() === ROW12 + ",120.1", at());
  next(); check("next: round to the first", at() === ROW3 + ",33", at());
  prev(); check("previous: round to the last", at() === ROW12 + ",120.1", at());
  prev(); check("previous", at() === ROW7 + ",70", at());
  P.rows()[9].querySelector(".sent").click(); next(); check("next goes on from the line that was pressed", at() === ROW12 + ",120.1", at());
  P.rows()[5].querySelector(".stamp").click(); prev(); check("previous too", at() === ROW3 + ",33", at());
  check("stepping saves nothing", P.saves().length === 0);

  // ================================================================ 찾기, 책갈피와 함께
  P.type("script-q", "초록"); check("search: the found word is shown inside the underlined sentence", P.rows()[ROW3].querySelector(".sent.unsure mark").textContent === "초록" && P.marked().length === 3 && P.n() === "확인할 곳 3"); P.type("script-q", "");
  check("search closed: marks as before", J(P.under(ROW3)) === J(["받침은 초록 걸로 할게요."]) && P.marked().length === 3);
  P.rows()[0].querySelector(".mark-btn").click(); await until(async () => (await S.rec(MAIN)).marks.length === 1, 3000); P.$("btn-script-view").click(); P.$("script-marks").click();
  check("bookmarks only: the line to check is hidden", P.rows()[ROW3].classList.contains("hidden")); await P.w.sorigul.seekTo(0, false);
  next(); check("bookmarks only: stepping shows every line again", !P.rows()[ROW3].classList.contains("hidden") && at() === ROW3 + ",33" && P.$("script-marks").getAttribute("aria-pressed") === "false", at());

  // ================================================================ ‘확인’
  const before = P.saves().length; P.sure(ROW7).click();
  check("확인: the mark goes at once, the count too, and the line stays as it was", P.marked().join() === [ROW3, ROW12].join() && P.n() === "확인할 곳 2" && P.rows()[ROW7].querySelector(".stext").textContent === "7번째 화분에 물을 줬어요." && P.d.activeElement === P.rows()[ROW7], [P.marked(), P.n()]);
  await P.quiet(); check("확인: only that is sent, no text", J(Object.keys(P.saves()[before])) === '["checked"]' && J(P.saves()[before]) === J({ checked: { "70.00-76.00": true } }), P.saves()[before]);
  check("확인: stored, and no other line takes its place", await ts() === "30,120" && P.n() === "확인할 곳 2", await ts());
  check("확인: can be taken back", P.said() === "확인했어요." && P.text("toast-btn") === "되돌리기"); P.$("toast-btn").click();
  check("되돌리기: the mark is back", P.marked().length === 3 && J(P.under(ROW7)) === J(["7번째 화분에 물을 줬어요."]) && await until(async () => await ts() === "30,70,120", 3000), [P.marked(), await ts()]);
  P.sure(ROW7).click(); next(); check("next after 확인 goes on from there", at() === ROW12 + ",120.1", at());
  await until(async () => await ts() === "30,120", 3000); await P.go(OLD); await P.go(MAIN); check("opened again: still gone", P.marked().join() === [ROW3, ROW12].join() && P.n() === "확인할 곳 2", P.marked());

  // ================================================================ 고치기
  P.line(1, "첫째 화분에도 물을 줬어요."); await until(async () => /첫째/.test((await S.rec(MAIN)).script), 3000); await P.quiet();
  check("editing a line without a mark: the marks stay", P.marked().join() === [ROW3, ROW12].join() && await ts() === "30,120", P.marked());
  P.rows()[ROW3].querySelector("button.line-btn").click(); P.d.querySelector("#script-rows textarea").dispatchEvent(new P.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  check("opened and closed without a change: the mark stays", P.marked().join() === [ROW3, ROW12].join());
  const n0 = P.saves().length; P.line(ROW3, "흙은 새로 샀어요. 받침은 노란 걸로 할게요. 나머지는 그대로 둬요.");
  check("editing a marked line: the mark goes with the save", P.marked().join() === String(ROW12) && P.n() === "확인할 곳 1", P.marked());
  await until(async () => /노란/.test((await S.rec(MAIN)).script), 3000); await P.quiet(); await sleep(350);
  check("and the save is the same as ever", J(Object.keys(P.saves()[n0])) === '["script","known"]' && await ts() === "120" && P.marked().join() === String(ROW12), [Object.keys(P.saves()[n0]), await ts(), P.marked()]);
  P.close(); P = await open(); await P.go(MAIN); check("a new window: gone for good, nothing new in their place", P.marked().join() === String(ROW12) && P.n() === "확인할 곳 1", P.marked());
  P.sure(ROW12).click(); check("the last one: the control goes away", !P.vis("unsure-nav") && P.marked().length === 0); await P.quiet(); P.close();

  // ================================================================ 전체 고치기, 시간 표시, 번역본
  fresh(); P = await open(); await P.go(MAIN);
  P.$("btn-edit-script").click(); check("whole editor: the control is not there meanwhile", !P.vis("unsure-nav"));
  P.type("text", SCRIPT.replace("7번째 화분에", "일곱째 화분에")); P.$("btn-edit-script").click();
  check("whole editor: the changed line is done, the others stay", await until(() => P.marked().join() === [ROW3, ROW12].join() && P.n() === "확인할 곳 2", 3000), P.marked());
  P.$("btn-edit-script").click(); P.type("text", P.$("text").value.replace("열두째 화분은", "열둘째 화분은")); await until(async () => /열둘째/.test((await S.rec(MAIN)).script), 4000);
  P.$("text").dispatchEvent(new P.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  check("whole editor given up after it had been saved: the mark comes back", await until(async () => P.marked().join() === [ROW3, ROW12].join() && await ts() === "30,120", 5000) && (await S.rec(MAIN)).script.includes("열두째 화분은"), [P.marked(), await ts()]);
  P.flip("ts", false); check("time stamps off: no line can be told, nothing is shown", await until(() => P.rows().length === 25 && !P.d.querySelector("#script-rows .stamp"), 4000) && !P.vis("unsure-nav") && P.marked().length === 0, P.marked()); await P.quiet();
  P.flip("ts", true); check("time stamps on again: they are back", await until(() => P.marked().join() === [ROW3, ROW12].join() && P.n() === "확인할 곳 2", 4000), [P.marked(), P.n()]); await P.quiet(); P.close();
  put(MAIN, { trans: { script: { lang: "en", text: "[00:00] Speaker: Pots.\n", made: 1, src: "x" } } }); P = await open(); await P.go(MAIN);
  P.$("trans-script-copy").click(); check("translated copy: no control", !P.vis("unsure-nav")); P.$("trans-script-orig").click(); check("back to the original: it is there", P.n() === "확인할 곳 3", P.n()); P.close();

  // ================================================================ 말한 사람의 이름, 낱말 바로잡기: 표시는 그대로
  fresh(); P = await open(); await P.go(MAIN);
  P.rows()[ROW7].querySelector("button.spk").click(); P.$("spk-all").click(); P.type("spk-q", "이하늘"); P.$("spk-q").dispatchEvent(new P.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  check("a speaker's new name: marks stay", await until(() => /이하늘/.test(P.rows()[ROW7].textContent), 4000) && P.marked().join() === [ROW3, ROW7, ROW12].join(), [P.rows()[ROW7].textContent, P.marked()]);

  // ================================================================ 느린 답: 앞의 답이 와도 방금 확인한 줄이 되살아나 보이지 않는다
  P.slow = 500; P.sure(ROW3).click(); P.sure(ROW7).click(); let seen = false; const watch = setInterval(() => { if (P.marked().join() !== String(ROW12)) seen = P.marked(); }, 10);
  await until(async () => await ts() === "120", 5000); await sleep(900); clearInterval(watch);
  check("slow answers: a line that was just seen does not come back for a moment", seen === false && P.marked().join() === String(ROW12), seen); P.slow = 0;
  P.close();

  // ================================================================ 창이 닫힌다
  fresh(); ls = {}; P = await open(true); await P.go(MAIN); P.hold = true; P.sure(ROW7).click(); await sleep(100); await P.shut();
  check("closed while it was on its way: sent with the last message, without any text", P.mail.some(m => J(JSON.parse(m[1] || "{}")) === J({ checked: { "70.00-76.00": true } })) && await ts() === "30,120", [P.mail, await ts()]);
  P = await open(true); await until(() => !Object.keys(P.w.localStorage).some(k => /^sorigul\.edits\./.test(k)), 4000); check("the next window finds it done and says nothing", !Object.keys(P.w.localStorage).some(k => /^sorigul\.edits\./.test(k)) && P.said() === "" && P.st.confirms.length === 0, [P.said(), P.st.confirms]);
  P.hold = P.lost = true; await P.go(MAIN); P.sure(ROW3).click(); await sleep(100); await P.shut(); check("nothing reached the server: not stored yet", await ts() === "30,120", await ts());
  // 그사이 다른 창이 다른 줄을 고쳤다
  const other = (await S.rec(MAIN)).script; await S.post("/api/record/save?id=" + MAIN, { script: other.replace("5번째 화분에", "다섯째 화분에") });
  P = await open(true); check("the next window stores it, and the other window's text stays", await until(async () => await ts() === "120", 5000) && /다섯째/.test((await S.rec(MAIN)).script) && P.st.confirms.length === 0 && P.saves().every(b => !("script" in b)), [await ts(), P.st.confirms, P.saves()]);
  await P.go(MAIN); check("and shows it", P.marked().join() === String(ROW12), P.marked()); P.close();
  // 그사이 다시 받아쓴 글로 바뀌었다: 앞의 글을 보고 누른 확인은 새 글에 들지 않는다
  fresh(); ls = {}; P = await open(true); P.hold = P.lost = true; await P.go(MAIN); P.sure(ROW7).click(); await sleep(100); await P.shut(); put(MAIN, { ver: "ab12" });
  P = await open(true); await until(() => !Object.keys(P.w.localStorage).some(k => /^sorigul\.edits\./.test(k)), 4000); await sleep(200);
  check("transcribed again meanwhile: the late 확인 is dropped without a word", await ts() === "30,70,120" && P.st.confirms.length === 0 && P.saves().length === 0 && !Object.keys(P.w.localStorage).some(k => /^sorigul\.edits\./.test(k)), [await ts(), P.st.confirms, P.saves()]); P.close();

  // ================================================================ 창 둘
  fresh(); const A = await open(), B = await open(); await A.go(MAIN); await B.go(MAIN);
  A.line(5, "다섯째 화분은 창가로 옮겼어요."); await A.quiet(); B.sure(ROW7).click(); await B.quiet(); A.sure(ROW3).click(); await A.quiet();
  let r = await S.rec(MAIN); check("two windows: a text changed in one, lines seen in both: all of it is there", /창가로/.test(r.script) && r.unsure.map(u => u.t).join() === "120" && B.st.confirms.length === 0, [r.unsure, B.st.confirms]);
  check("two windows: each learns what the other has done with its next save", A.marked().join() === String(ROW12), A.marked());
  B.line(ROW12, "열두째 화분은 문 옆에 두고 물을 줘요."); await until(async () => /두고 물을/.test((await S.rec(MAIN)).script), 5000); r = await S.rec(MAIN);
  check("two windows: a marked line edited in the older window: merged, and the mark is gone", /창가로/.test(r.script) && r.unsure.length === 0 && await until(() => B.marked().length === 0 && !B.vis("unsure-nav"), 4000), [r.unsure, B.marked()]);
  A.close(); B.close();
  // 한 창이 전체 고치기를 하는 사이에 다른 창이 확인한 줄: 고치기를 취소해도 확인한 채로 있다. 이 창에서 고쳤던 줄만 다시 확인할 곳이 된다
  const esc = X => X.$("text").dispatchEvent(new X.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })), took = X => X.saves().filter(b => b.checked).map(b => Object.keys(b.checked).filter(k => !b.checked[k]).join()).join();
  for (const when of ["before a save of the editor", "after its last save"]) {
    fresh(); const E = await open(), O = await open(); await E.go(MAIN); await O.go(MAIN); E.$("btn-edit-script").click(); const check7 = async () => { O.sure(ROW7).click(); await O.quiet(); };
    if (/^before/.test(when)) await check7();
    E.type("text", SCRIPT.replace("열두째 화분은", "열둘째 화분은").replace("5번째 화분에", "다섯째 화분에")); await until(async () => /열둘째/.test((await S.rec(MAIN)).script), 4000); await E.quiet();
    if (/^after/.test(when)) await check7();
    esc(E); await until(async () => (await S.rec(MAIN)).script === SCRIPT && await ts(MAIN) === "30,120", 3000); await sleep(600);
    check("two windows: a line checked in the other window stays checked when the editor is given up: " + when, (await S.rec(MAIN)).script === SCRIPT && await ts(MAIN) === "30,120" && took(E) === "120.10-120.50" && await until(() => E.marked().join() === [ROW3, ROW12].join(), 2000), [await ts(MAIN), took(E), E.marked()]);
    E.close(); O.close();
  }
  // 고쳤다가 손으로 도로 적은 줄, 다른 창의 글과 합쳐진 줄도 이 창에서 고친 줄이다. 줄 끝에 덧붙인 것도
  fresh(); const E = await open(), O = await open(); await E.go(MAIN); await O.go(MAIN); E.$("btn-edit-script").click(); O.sure(ROW7).click(); await O.quiet(); O.line(21, "스무째 화분을 옮겼어요."); await O.quiet();
  E.type("text", SCRIPT.replace("문 옆에 둬요.", "문 옆에 둬요. 정말로요.")); await until(async () => /정말로요/.test((await S.rec(MAIN)).script) && /스무째/.test(E.$("text").value), 5000); await E.quiet();
  E.type("text", E.$("text").value.replace(" 정말로요.", "").replace("초록 걸로", "노란 걸로")); await until(async () => /노란/.test((await S.rec(MAIN)).script), 4000); await E.quiet(); esc(E);
  await until(async () => await ts(MAIN) === "30,120" && /초록/.test((await S.rec(MAIN)).script), 4000); await sleep(600); r = await S.rec(MAIN);
  check("two windows: all the lines changed in the editor are to be checked again, also one typed back by hand, and nothing of the other window is lost", r.script === SCRIPT.replace("20번째 화분에 물을 줬어요.", "스무째 화분을 옮겼어요.") && await ts(MAIN) === "30,120" && await until(() => E.marked().join() === [ROW3, ROW12].join(), 2000), [await ts(MAIN), took(E), E.marked(), r.script.slice(0, 300)]); E.close(); O.close();
  // 한 창이 다시 받아쓴 글로 바꿨는데 다른 창은 아직 앞의 글을 보인다: 새 글의 확인할 곳을 앞의 글에 표시하지 않고, 본 적 없는 새 글의 줄을 확인한 것으로 적지 않는다
  const again = SEGS.map((s, k) => Object.assign({}, s, { text: "다시 들은 말 " + k + ".", lp: k === 5 || k === 15 ? -1.3 : -0.3 }));
  fresh(); put(MAIN, { prev: { segments: again, script: script(again), ver: "abc123", engine: "whisper", kept: 1 } }); const C = await open(); await C.go(MAIN); await S.post("/api/record/again/undo?id=" + MAIN); const two_ = await ts(MAIN);
  C.sure(ROW7).click(); await C.quiet(); check("two windows: the marks of a newer transcript are not put on the older text", C.marked().join() === [ROW3, ROW12].join(), [C.marked(), two_]);
  for (let b; (b = C.d.querySelector(".sure-btn"));) { b.click(); await C.quiet(); } check("two windows: nor is a line of it taken as looked at", two_.split(",").length === 2 && await ts(MAIN) === two_, [two_, await ts(MAIN)]); C.close();

  // ================================================================ 내보내는 글은 점수가 있든 없든, 확인했든 아니든 같다
  fresh(); P = await open(); const files = async id => { const out = []; for (const p of ["text?", "text?ts=1&", "srt?", "export.md?", "share.html?"]) out.push(await (await fetch(S.base + "/api/record/" + p + "id=" + id)).text()); return out; };
  const plain = await files(OLD); check("exports: the same as for a record without scores", J(await files(MAIN)) === J(plain) && plain.every(t => /물을 줬어요/.test(t)));
  await P.go(MAIN); P.sure(ROW7).click(); await P.quiet(); check("exports: and after 확인", J(await files(MAIN)) === J(plain));
  P.$("btn-export").click(); Array.from(P.d.querySelectorAll("#menu .mitem")).find(b => b.textContent.startsWith("글 받기")).click(); P.$("btn-save").click(); await until(() => P.st.saved.length === 1, 3000);
  const txt = P.st.saved.length ? Buffer.from(await P.st.saved[0].blob.arrayBuffer()).toString("utf8").replace(/^\ufeff/, "").replace(/\r\n/g, "\n") : ""; check("exports: the text file of the page holds the script and nothing of the marks", txt.includes(SCRIPT.trim()) && !/확인/.test(txt), txt.slice(0, 200)); P.close();

  // ================================================================ 받아쓴 때부터: 점수가 붙어 새 기록에 바로 보인다
  const id = await S.make("새 회의", wav(60)); r = await S.rec(id); P = await open(); await P.go(id);
  check("a new transcription: its doubtful line is marked", r.unsure.length === 1 && P.n() === "확인할 곳 1" && /5번입니다/.test(P.under(P.marked()[0]).join()) && P.under(P.marked()[0]).length === 1, [r.unsure, P.n(), P.marked()]);
  P.close();
  S.end();
})().catch(e => { console.log("FAIL crashed " + (e.stack || e)); process.exit(1); });
