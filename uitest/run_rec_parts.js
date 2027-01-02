// 녹음하는 동안 맡아 두기의 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1): 3초마다, 잠깐 멈추거나 창이 가려질 때 조각을 차례대로 보내는지, 어디까지 저장했는지 보이는지,
// 창이 닫힐 때 브라우저가 받아 주는 크기(64KB, 흉내) 안에서 남은 것을 다 보내는지, 받아쓰지 못한 녹음이 있는데 새로 녹음해도 앞의 것이 남는지(적어 두지 못하고 있을 때도),
// 저장하지 못하면 알리고 되면 거두는지, 다 끝나거나 그만두면 치우는지, 창이 닫힌 뒤 홈과 내 기록의 ‘받아쓰지 못한 것’에서 돌려주는지(받아쓰기·파일로 저장·지우기), 마이크가 뽑히면 거기까지로 마치는지.
// 닫힌 창의 녹음이 곧바로 나오고 다른 창이 녹음하는 중인 것은 나오지 않는지(잠금을 흉내 낸다), 받아쓰기가 시작된 뒤에 창이 닫혀도 두 번 묻지 않는지, 받아쓰기가 거절되면 누른 곳에 머무는지.
// 마이크와 MediaRecorder, 시계(건너뛰기)는 흉내 낸 것이다. 소리는 지어낸 바이트이고, 시험에 쓰는 이름과 글도 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_rec_parts.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-rec-parts)
const fs = require("fs");
const { sleep, until, wav, check, start } = require("./kit.js");
const GOOD = wav(8), LONG = wav(60);

(async () => {
  const S = await start("run-rec-parts", {}, false), takes = S.recs.replace(/기록$/, "runtime/takes");
  const left = async () => (await S.get("/api/rec/left")).recs, dirs = () => fs.existsSync(takes) ? fs.readdirSync(takes) : [];
  const stored = async id => Buffer.from(await (await fetch(S.base + "/api/rec/sound?id=" + id)).arrayBuffer());
  // 마지막 조각이 온 지 오래된 것처럼 (서버는 30초가 지나야 끊긴 것으로 본다)
  const age = id => { const f = takes + "/" + id, x = JSON.parse(fs.readFileSync(f + "/note.json", "utf8")), t = Date.now() / 1000 - 90; fs.writeFileSync(f + "/note.json", JSON.stringify(Object.assign(x, { updated: t }))); fs.readdirSync(f).forEach(n => { if (/part$/.test(n)) fs.utimesSync(f + "/" + n, t, t); }); };

  // 화면 하나. m: 흉내 낸 마이크와 녹음기, log: 조각을 보낸 요청들, gate(요청): 답을 바꾸거나 늦출 때
  async function open(o) {
    const P = await S.open(Object.assign({ yes: true }, o)), w = P.w, m = P.m = { skew: 0, asked: 0, sent: [] }, log = P.log = [], real = w.fetch, now = w.Date.now.bind(w.Date);
    w.Date.now = () => now() + m.skew;
    P.flying = 0; P.most = 0; P.gate = null; P.calls = []; P.body = null; P.keep = 0; P.over = 0;
    w.fetch = async (u, p) => {
      const url = new URL(u, S.base);
      if (/^\/api\/(rec|start)/.test(url.pathname)) P.calls.push((p && p.method || "GET") + " " + url.pathname);
      if (url.pathname === "/api/start") { P.body = Buffer.from(await bytes(w, p.body)); P.st.sound = () => P.play || P.body; }
      if (url.pathname !== "/api/rec/part") return real(u, p);
      log.push({ seq: Number(url.searchParams.get("seq")), q: url.searchParams, size: p.body ? p.body.size : 0, body: p.body ? Buffer.from(await bytes(w, p.body)).toString() : "", keep: !!p.keepalive });
      const one = log[log.length - 1], size = p.keepalive ? one.size : 0;
      if (P.keep + size > 65536) { P.over++; throw new TypeError("Failed to fetch"); }      // 창보다 오래 사는 요청의 몸통은 모두 합쳐 64KB 까지 (진짜 브라우저처럼)
      P.most = Math.max(P.most, ++P.flying); P.keep += size;
      try { return (P.gate && await P.gate(one)) || await real(u, p); } finally { P.flying--; P.keep -= size; }
    };
    const track = () => { const ls = {}; return { stop() {}, addEventListener(t, f) { (ls[t] = ls[t] || []).push(f); }, fire(t) { (ls[t] || []).forEach(f => f({ type: t })); } }; };
    Object.defineProperty(w.navigator, "mediaDevices", { configurable: true, value: { enumerateDevices: async () => [], addEventListener() {},
      getUserMedia: async () => { const t = m.track = track(); return { getTracks: () => [t], getAudioTracks: () => [t], getVideoTracks: () => [] }; } } });
    w.MediaRecorder = class {
      constructor() { this.state = "inactive"; this.hand = ""; m.mr = this; }
      static isTypeSupported() { return true; }
      start() { this.state = "recording"; } pause() { this.state = "paused"; } resume() { this.state = "recording"; }
      give(text) { m.sent.push(text); this.ondataavailable({ data: new w.Blob([text]) }); }
      requestData() { m.asked++; if (this.hand) { const x = this.hand; this.hand = ""; setTimeout(() => this.give(x), 5); } }
      stop() { this.state = "inactive"; setTimeout(() => { if (m.tail !== "") this.give(m.tail || "끝;"); this.onstop(); }, 10); }
    };
    P.record = async () => { m.sent = []; m.tail = undefined; w.sorigul.home(); P.$("card-rec").click(); await until(() => !P.$("btn-rec-stop").disabled, 3000); };
    // 시계를 건너뛰고 소리 한 조각이 나온다. 진짜 녹음기는 그사이에도 1초마다 무언가 내놓으므로(그러지 않으면 창이 잠든 것이다, run_steady.js) 빈 것이라도 내놓는다
    P.wait = (sec, text) => { for (; sec > 1; sec--) { m.skew += 1000; if (m.mr.state === "recording") m.mr.ondataavailable({ data: new w.Blob([]) }); } m.skew += sec * 1000; if (text) m.mr.give(text); };
    P.look = async () => { w.sorigul.home(); await sleep(300); return P.vis("left-rec"); };      // 홈에서 새로 묻고, 돌려줄 녹음이 보이는지
    P.quiet = () => until(() => P.flying === 0, 4000).then(() => sleep(30));
    P.hide = on => { Object.defineProperty(P.d, "visibilityState", { configurable: true, value: on ? "hidden" : "visible" }); P.d.dispatchEvent(new w.Event("visibilitychange")); };
    P.buttons = id => Array.from(P.$(id).querySelectorAll(".js-left-list button")).map(b => b.textContent);
    P.press = (id, cls) => P.$(id).querySelector(".js-left-list ." + cls).click();
    return P;
  }
  const bytes = (w, b) => b instanceof w.Blob ? new Promise(r => { const f = new w.FileReader(); f.onload = () => r(f.result); f.readAsArrayBuffer(b); }) : b.arrayBuffer();
  const seqs = P => P.log.map(x => x.seq).join(), bodies = P => P.log.map(x => x.body).join("|");

  // ================================================================ 3초마다, 차례대로, 한 번에 하나씩
  let P = await open();
  check("nothing is offered at first", !P.vis("left-rec") && P.calls.join() === "", P.calls);
  await P.record();
  check("while recording: nothing is claimed before anything is saved", P.vis("rec-saved") && P.text("rec-saved") === "" && P.$("rec-saved").getAttribute("aria-live") === "off" && P.$("rec-saved").parentNode.contains(P.$("rec-timer")));
  P.wait(1, "하나;"); P.wait(1, "둘;"); await sleep(60);
  check("the first seconds are not sent one by one", P.log.length === 0);
  P.wait(8.2, "셋;"); await until(() => P.text("rec-saved") !== "", 3000); await P.quiet();
  check("then everything so far as one part", seqs(P) === "1" && bodies(P) === "하나;둘;셋;", P.log);
  check("the line next to the timer says how far", P.text("rec-saved") === "10초까지 저장됨", P.text("rec-saved"));
  let answer, slow = new Promise(r => { answer = r; }); P.gate = () => slow.then(() => null);
  P.wait(11, "넷;"); await sleep(30); P.wait(11, "다섯;"); P.wait(11, "여섯;"); await sleep(60);
  check("one request at a time, however long it takes", P.log.length === 2 && P.most === 1, P.log);
  P.gate = null; answer(); await P.quiet();
  P.wait(11, "일곱;"); await P.quiet();
  check("then the rest, in order, nothing twice", seqs(P) === "1,2,3" && bodies(P) === "하나;둘;셋;|넷;|다섯;여섯;일곱;" && P.most === 1, bodies(P));
  check("the line follows", P.text("rec-saved") === "54초까지 저장됨", P.text("rec-saved"));
  const id = dirs()[0];
  check("the server holds exactly what was recorded", dirs().length === 1 && (await stored(id)).toString() === P.m.sent.join(""), (await stored(id)).toString());

  // ================================================================ 제목·메모·책갈피, 잠깐 멈춤, 가려질 때
  P.type("recorder-title", "봄 화분 고르기"); P.type("recorder-memo", "흙은 두 봉지"); P.$("btn-rec-mark").click();
  P.wait(706, "여덟;"); await P.quiet();
  check("minutes and seconds", P.text("rec-saved") === "12분 40초까지 저장됨", P.text("rec-saved"));
  let x = (await left())[0];
  check("title, memo and bookmarks go with the sound", x.title === "봄 화분 고르기" && x.memo === "흙은 두 봉지" && x.marks.length === 1 && x.sec === 760 && x.source === "mic" && /^audio\/webm/.test(x.mime) && Math.abs(x.started - Date.now() / 1000) < 60 && x.busy === true && x.parts === 4, x);
  let n = P.log.length; P.m.mr.hand = "아홉;"; P.wait(2); P.$("btn-rec-pause").click(); await until(() => P.log.length === n + 1, 2000); await P.quiet();
  check("pausing saves at once, with the second the recorder still held", P.m.asked === 1 && P.log.length === n + 1 && P.log[n].body === "아홉;" && P.m.mr.state === "paused", P.log.slice(n));
  P.type("recorder-memo", "흙은 세 봉지"); P.wait(11); await until(() => P.log.length === n + 2, 3000); await P.quiet();
  check("while paused: a sign of life with the new memo, no sound", P.log[n + 1].size === 0 && P.log[n + 1].seq === P.log[n].seq && (await left())[0].memo === "흙은 세 봉지" && (await left())[0].parts === 5, P.log.slice(n));
  P.$("btn-rec-pause").click(); P.wait(1, "열;"); n = P.log.length; await sleep(50);
  check("going on: not at once", P.log.length === n);
  P.hide(true); await until(() => P.log.length > n, 2000); await P.quiet(); P.hide(false);
  check("when the page is hidden: at once", P.log[n].body === "열;" && (await stored(id)).toString() === P.m.sent.join(""), P.log.slice(n));
  n = P.log.length; P.wait(1, "열하나;"); P.w.dispatchEvent(new P.w.Event("pagehide")); await until(() => P.log.length > n, 2000); await P.quiet();
  check("when the page goes away: at once, and the request may outlive it", P.log[n].body === "열하나;" && P.log[n].keep && P.log[n].q.get("last") === "1", P.log.slice(n));
  n = P.log.length; P.wait(3, "열둘;"); await P.quiet(); check("a new sound three seconds after the last: sent", P.log.length === n + 1 && P.log[n].body === "열둘;" && !P.log[n].q.has("last"), P.log.slice(n));
  n = P.log.length; P.wait(4); await sleep(1100); check("nothing new for four seconds: nothing is sent", P.log.length === n, P.log.slice(n));

  // ================================================================ 저장하지 못할 때
  const no = (code, j) => new Response(JSON.stringify(j), { status: code });
  n = P.log.length; P.gate = async () => { throw new TypeError("Failed to fetch"); };
  P.wait(11, "가;"); await P.quiet(); P.wait(4, "나;"); await P.quiet();
  check("two failures: not yet a word", P.log.length === n + 2 && !P.vis("rec-msg"), P.text("rec-msg"));
  P.wait(4, "다;"); await P.quiet();
  check("three: the notice says what it means", P.vis("rec-msg") && P.text("rec-msg") === "녹음을 저장해 두지 못하고 있어요. 녹음은 계속되지만, 창이 닫히면 사라질 수 있어요." && !P.$("btn-rec-stop").disabled, P.text("rec-msg"));
  check("the same part is sent again unchanged, in case only the answer was lost", P.log.slice(n).every(y => y.seq === P.log[n].seq && y.body === "가;"), P.log.slice(n));
  P.gate = async () => no(507, { error: "저장 공간이 모자라요.", full: true }); P.wait(4, "라;"); await P.quiet();
  check("no room: says so", /^저장 공간이 모자라서 녹음을 저장해 두지 못하고 있어요\./.test(P.text("rec-msg")), P.text("rec-msg"));
  P.gate = async y => { if (y.seq === P.log[n].seq) { const r = await fetch(S.base + "/api/rec/part?" + y.q, { method: "POST", body: y.body }); if (!P.once) { P.once = r; throw new TypeError("the answer was lost"); } } return null; };
  P.wait(4, "마;"); await P.quiet(); P.wait(4, "바;"); await P.quiet(); P.gate = null; P.wait(11, "사;"); await P.quiet();
  check("saved again: the notice goes", !P.vis("rec-msg") && P.text("rec-msg") === "");
  check("nothing lost and nothing twice, even though an answer was lost", (await stored(id)).toString() === P.m.sent.join(""), [(await stored(id)).toString(), P.m.sent.join("")]);
  await S.post("/api/rec/drop?id=" + id);      // 다른 창에서 지웠다
  P.wait(11, "아;"); await until(async () => (await stored(id)).toString() === P.m.sent.join(""), 4000);
  check("removed elsewhere while recording: sent again from the start", (await stored(id)).toString() === P.m.sent.join("") && (await left())[0].parts === 1, await left());

  // ================================================================ 끝내기: 받아쓰기가 시작되면 치운다
  P.play = GOOD; P.calls.length = 0; P.$("btn-rec-stop").click();
  check("stop: transcribed as always", await until(() => P.vis("view-rec"), 20000) && P.$("rec-title").value === "봄 화분 고르기", P.$("rec-title").value);
  check("stop: the upload is the whole recording from memory", P.body.toString() === P.m.sent.join("") && /아;끝;$/.test(P.body.toString()));
  check("stop: what was put by is removed, after the upload was taken", await until(() => dirs().length === 0, 3000) && P.calls.indexOf("POST /api/rec/drop") > P.calls.indexOf("POST /api/start") && P.calls.filter(y => /drop/.test(y)).length === 1, P.calls);
  check("stop: the last seconds were put by too", P.log[P.log.length - 1].body === "끝;", P.log.slice(-1));
  P.w.sorigul.home(); await sleep(300);
  check("stop: nothing is offered", !P.vis("left-rec") && (await left()).length === 0);

  // ================================================================ 메모에 반으로 잘린 이모지가 들어 있어도(다른 프로그램에서 붙여 넣은 글): 주소에 그대로 넣으면 오류가 나서 조각도 보내지 못하고, 다 녹음한 뒤에 받아쓰기도 시작하지 못한다
  await P.record(); P.type("recorder-title", "반쪽 \ud83c 글자"); P.type("recorder-memo", "화분 \udf31 세 개 🌱"); P.wait(11, "하나;"); await P.quiet();
  check("half an emoji in the memo: the sound is put by all the same", dirs().length === 1 && (await stored(dirs()[0])).toString() === "하나;" && (await left())[0].memo === "화분 \ufffd 세 개 🌱", [dirs(), await left()]);
  P.$("btn-rec-stop").click();
  check("half an emoji in the memo: and it is transcribed", await until(() => P.vis("view-rec"), 20000) && P.$("rec-title").value === "반쪽 \ufffd 글자" && await until(() => dirs().length === 0, 3000), [P.$("rec-title").value, dirs()]);
  P.type("memo", "받침 \ud83c 색"); await until(() => P.text("save-state") === "저장됨", 4000); P.type("memo", "받침 \ud83c 색은 초록");
  check("half an emoji in a record's memo: saved, and the next edit too", await until(async () => (await S.get("/api/records")).records.length === 2 && (await S.rec((await S.get("/api/records")).records[0].id)).memo === "받침 \ufffd 색은 초록", 4000) && P.text("save-state") === "저장됨", P.text("save-state"));
  P.w.sorigul.home(); await sleep(300);

  // ================================================================ 받아쓰기가 거절되면 그대로 두고, 되면 치운다. 새로 녹음해도 앞의 것은 ‘끝내지 못한 녹음’으로 남는다
  const WAITS = "아직 받아쓰지 않은 녹음이 있어요. ‘다시 받아쓰기’를 누르거나 파일로 저장해 주세요. ‘시작’을 누르면 이 녹음은 남겨 두고 새로 녹음해요.", STAYS = "앞의 녹음은 지우지 않고 홈의 ‘끝내지 못한 녹음’에 남겨 두었어요.";
  const today = () => { const t = new Date(); return t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0") + " 녹음"; };
  const row0 = id => { const r = P.$(id).querySelector(".js-left-list .unf-row"); return r ? [r.querySelector("b").textContent, r.querySelector(".note").textContent] : ["", ""]; };
  await P.record(); P.type("recorder-title", "비 오는 날"); P.type("recorder-memo", "우산 두 개"); P.wait(11, "하나;"); P.$("btn-rec-mark").click(); await P.quiet();
  const start_ = P.w.fetch; P.w.fetch = (u, p) => /^\/api\/start/.test(u) ? Promise.resolve(no(409, { error: "지금 다른 파일을 받아쓰는 중이에요." })) : start_(u, p);
  P.$("btn-rec-stop").click(); await until(() => P.vis("rec-save"), 4000); await P.quiet();
  check("refused: still put by, all of it", dirs().length === 1 && (await stored(dirs()[0])).toString() === "하나;끝;" && !P.vis("rec-saved"), dirs());
  P.w.sorigul.home(); await sleep(200);
  check("refused: not offered as cut off by the page that has it", !P.vis("left-rec"));
  const old = dirs()[0]; P.w.sorigul.openRecorder(); check("refused: the recorder says what 시작 does with it", P.text("rec-msg") === WAITS, P.text("rec-msg"));
  P.type("recorder-memo", "우산 세 개"); P.$("btn-rec-start").click(); await until(() => !P.$("btn-rec-stop").disabled, 3000);
  check("a new recording: the one before it stays, and that is said", P.text("toast-text") === STAYS && dirs().join() === old && !P.vis("rec-msg") && P.st.confirms.length === 0, [P.text("toast-text"), dirs()]);
  check("the new one starts with a title, memo and bookmarks of its own", P.$("recorder-title").value === today() && P.$("recorder-memo").value === "" && !P.vis("rec-marks"), [P.$("recorder-title").value, P.$("recorder-memo").value]);
  await P.quiet(); await sleep(200); check("no list in the way while recording", !P.vis("rec-left"));
  P.wait(11, "둘;"); await P.quiet(); check("both are put by", dirs().length === 2 && (await stored(old)).toString() === "하나;끝;" && (await stored(dirs().find(y => y !== old))).toString() === "둘;", dirs());
  P.$("btn-rec-stop").click(); await until(() => P.vis("rec-save"), 4000); check("the new one is refused too: the earlier one is listed below it", await until(() => P.vis("rec-left") && row0("rec-left")[0] === "비 오는 날", 3000), row0("rec-left"));
  P.w.fetch = start_; P.$("btn-rec-retry").click();
  check("retry: removed once it is taken, the earlier one stays", await until(() => P.vis("view-rec"), 20000) && await until(() => dirs().join() === old, 3000) && P.body.toString() === "둘;끝;", dirs());
  P.w.sorigul.home(); check("home offers it with what was typed last, without waiting", await until(() => P.vis("left-rec"), 3000) && row0("left-rec")[0] === "비 오는 날" && /^11초 · /.test(row0("left-rec")[1]) && !/저장해 두지 못했어요/.test(row0("left-rec")[1]) && P.buttons("left-rec").join() === "받아쓰기,파일로 저장,지우기", row0("left-rec"));
  P.st.starts.length = 0; P.press("left-rec", "js-left-go"); check("and it is transcribed from there: its own sound, memo and bookmark", await until(() => P.st.starts.length === 1 && P.body.toString() === "하나;끝;", 3000) && P.st.starts[0].get("name") === "비 오는 날.webm" && P.st.starts[0].get("memo") === "우산 세 개" && P.st.starts[0].get("marks") === "11" && P.st.starts[0].get("take") === old, P.st.starts.map(String));
  check("and put away then", await until(() => P.vis("view-rec"), 20000) && await until(() => dirs().length === 0, 3000), dirs()); P.w.sorigul.home(); await sleep(300); check("and gone from the list", !P.vis("left-rec"));

  // ---- 거절된 동안 다른 곳에서 치웠으면 다시 적는다
  const refuse = on => { P.w.fetch = on ? (u, p) => /^\/api\/start/.test(u) ? Promise.resolve(no(409, { error: "지금 다른 파일을 받아쓰는 중이에요." })) : start_(u, p) : start_; }, waiting = async text => { await P.record(); P.type("recorder-title", "비 오는 날"); P.wait(11, text); await P.quiet(); refuse(true); P.$("btn-rec-stop").click(); await until(() => P.vis("rec-save"), 4000); await P.quiet(); refuse(false); return dirs()[0]; };
  const again = async () => { P.$("btn-rec-start").click(); return until(() => !P.$("btn-rec-stop").disabled, 3000); };
  let was = await waiting("셋;"); await S.post("/api/rec/drop?id=" + was); await again();
  check("its parts are gone when a new one starts: put by again from this page", await until(async () => (await stored(was)).toString() === "셋;끝;", 3000), dirs());
  P.w.sorigul.home(); check("and offered once the new one is given up", await until(() => P.vis("left-rec"), 3000) && row0("left-rec")[0] === "비 오는 날" && dirs().join() === was, dirs());
  P.press("left-rec", "js-left-drop"); check("deleted from there", await until(() => dirs().length === 0 && !P.vis("left-rec"), 3000), dirs());

  // ---- 앞의 녹음을 적어 두지 못하고 있다: 파일로 남긴 다음에만 새로 시작하고, 이 창에 있는 소리로 목록에 보인다
  was = await waiting("넷;"); P.gate = async () => no(507, { error: "x", full: false }); P.wait(11); await until(() => P.log.length && P.flying === 0 && P.log[P.log.length - 1].size === 0, 3000); await P.quiet();
  P.st.confirms.length = P.st.saved.length = 0; P.st.yes = false; P.$("btn-rec-start").click(); await sleep(100);
  check("cannot be saved: asked first, and no leaves all as it is", P.st.confirms.join() === "앞의 녹음을 파일로 저장할까요? 앞의 녹음을 소리글에 저장해 두지 못했어요. 먼저 파일로 저장한 다음 새로 녹음할게요." && P.text("sure-yes") === "저장하고 녹음하기" && P.text("sure-no") === "그대로 두기" && P.$("btn-rec-stop").disabled && P.vis("rec-save") && P.st.saved.length === 0, P.st.confirms);
  P.st.yes = true; await again();
  check("yes: the earlier one is in a file before the new one starts", P.st.saved.length === 1 && P.st.saved[0].name === "비 오는 날.webm" && Buffer.from(await bytes(P.w, P.st.saved[0].blob)).toString() === "넷;끝;", P.st.saved.map(y => y.name));
  await S.post("/api/rec/drop?id=" + was); await sleep(50); P.wait(1, "다섯;"); P.w.sorigul.home();
  check("still in this page: listed from its memory, and it says so", await until(() => P.vis("left-rec"), 3000) && row0("left-rec")[0] === "비 오는 날" && row0("left-rec")[1].endsWith(" · 아직 저장해 두지 못했어요. 창을 닫으면 사라질 수 있어요.") && dirs().length === 0, row0("left-rec"));
  P.press("left-rec", "js-left-save"); check("its sound can be had", await until(() => P.st.saved.length === 2, 3000) && Buffer.from(await bytes(P.w, P.st.saved[1].blob)).toString() === "넷;끝;");
  P.gate = null; P.wait(4); check("saved as soon as that works again, and the line goes", await until(async () => (await stored(was)).toString() === "넷;끝;" && !/저장해 두지 못했어요/.test(row0("left-rec")[1]) && P.vis("left-rec"), 5000), row0("left-rec"));
  P.press("left-rec", "js-left-drop"); await until(() => dirs().length === 0, 3000);
  // 새로 녹음하기 시작한 바로 뒤에 적지 못하게 됐다
  was = await waiting("여섯;"); P.gate = async y => y.q.get("id") === was ? no(507, { error: "x" }) : null; await again(); await P.quiet();
  const closing = () => { const e = new P.w.Event("beforeunload", { cancelable: true }); P.w.dispatchEvent(e); return e.defaultPrevented; };
  for (let i = 0; i < 2; i++) { P.wait(4, "일곱;"); await sleep(1200); }
  check("fails only after that: said once it goes on", await until(() => P.text("toast-text") === "앞의 녹음을 저장해 두지 못하고 있어요. 창을 닫으면 사라질 수 있어요.", 6000), P.text("toast-text"));
  P.w.sorigul.home(); await until(() => P.vis("left-rec"), 3000); check("closing the window asks while it is only here", closing()); P.press("left-rec", "js-left-save"); await until(() => P.st.saved.length === 3, 3000); check("and no longer once it is in a file", !closing(), P.st.saved.length);
  P.st.starts.length = 0; P.press("left-rec", "js-left-go"); check("transcribed from the page's own memory", await until(() => P.st.starts.length === 1, 3000) && P.body.toString() === "여섯;끝;" && await until(() => P.vis("view-rec"), 20000) && await until(() => dirs().length === 0, 3000), dirs()); P.gate = null;
  P.w.sorigul.home(); await sleep(300); check("and nothing is left", !P.vis("left-rec"));

  // ================================================================ 창이 닫힐 때: 남은 것이 모두 64KB 안에 들어야 닿는다
  const loud = (c, kb) => c.repeat(kb * 1000), whole = async () => (await stored(dirs()[0])).toString() === P.m.sent.join(""), leave = () => P.w.dispatchEvent(new P.w.Event("pagehide"));
  await P.record(); n = P.log.length; "abcdefgh".split("").forEach(c => P.wait(1, loud(c, 16))); await P.quiet(); P.wait(1, loud("i", 16)); await P.quiet();
  check("128 kbps: sent before three seconds are over, so that what is not yet sent always fits", P.log.slice(n).every(y => y.size <= 60000 && y.keep) && P.log.length - n >= 3 && P.over === 0, P.log.slice(n).map(y => y.size));
  P.wait(1, loud("j", 16)); await P.quiet(); leave(); await P.quiet(); check("closed: all that the recorder gave is there", await whole() && P.over === 0, P.log.slice(n).map(y => [y.seq, y.size]));
  let go; const stuck = new Promise(r => { go = r; }); P.gate = y => y.q.has("last") ? null : stuck.then(() => null); n = P.log.length;      // 앞의 조각이 아직 가고 있다
  P.wait(3, loud("k", 16)); await until(() => P.log.length === n + 1, 2000); P.wait(1, loud("l", 16)); leave(); await until(() => P.log.length === n + 2, 2000); await sleep(150);
  check("closed while a part is on its way: the rest goes beside it at once", P.log[n].body[0] === "k" && P.log[n + 1].body === loud("l", 16) && P.log[n + 1].seq === P.log[n].seq + 1 && P.flying === 2, P.log.slice(n).map(y => [y.seq, y.size]));
  go(); P.gate = null; check("and is taken once that one is in", await until(whole, 4000) && P.over === 0); await P.quiet();
  P.gate = async () => { throw new TypeError("Failed to fetch"); }; n = P.log.length; "mnopqrst".split("").forEach(c => P.wait(4, loud(c, 16))); await P.quiet(); P.gate = null; const cutAt = P.log.length; leave();
  check("closed after a while without saving: what fits goes, in order", await until(async () => { const t = (await stored(dirs()[0])).toString(); return t.endsWith("o") && P.m.sent.join("").startsWith(t); }, 2000) && P.over === 0 && P.log.slice(cutAt).filter(y => y.q.has("last")).map(y => y.size).join() === "16000,32000", P.log.slice(cutAt).map(y => [y.seq, y.size]));
  P.wait(4, "끝에;"); check("not closed after all: the rest follows, nothing twice", await until(whole, 6000) && P.log.every(y => y.size <= 60000) && P.over === 0, P.log.slice(cutAt).map(y => [y.seq, y.size]));
  P.wait(1, "묻는 동안;"); n = P.log.length; check("asked whether to close: what there is goes before the answer", closing() && await until(() => P.log.length === n + 1, 2000) && P.log[n].body === "묻는 동안;" && await until(whole, 2000), P.log.slice(n).map(y => y.body)); await P.quiet();
  P.gate = () => new Promise(r => setTimeout(r, 300, null)); n = P.log.length; P.wait(1, loud("u", 40)); closing(); P.wait(1, loud("v", 15)); leave(); await until(() => P.log.length === n + 2, 2000);
  check("and closed then: only what came meanwhile, so that it still fits", P.log.slice(n).map(y => y.body[0] + y.size).join() === "u40000,v15000" && P.over === 0 && await until(whole, 3000), P.log.slice(n).map(y => [y.seq, y.size])); P.gate = null; await P.quiet();
  P.wait(4, "남았다;"); await P.quiet(); check("and staying costs nothing", await whole()); P.w.sorigul.home(); check("given up: removed", await until(() => dirs().length === 0, 3000), dirs());

  // 웹판은 이 창 안에서 적으므로 크기를 가리지 않고, 적고 있던 것도 또 보낸다 (backend.js 의 takePart)
  P.w.SORIGUL_WEB = { qualitySet: [], pickQuality: () => "fast" }; await P.record(); n = P.log.length; P.gate = y => y.q.has("last") ? null : new Promise(() => {}); P.wait(3, loud("a", 16)); await until(() => P.log.length === n + 1, 2000);
  "bcdefg".split("").forEach(c => P.wait(1, loud(c, 16))); leave(); await until(() => P.log.length === n + 3, 2000);
  check("web: all of it goes, however much, and the part on its way once more", P.log.slice(n).map(y => [y.seq, y.size, y.q.get("last")].join(":")).join() === "1:16000:,1:16000:1,2:96000:1" && await until(whole, 6000), P.log.slice(n).map(y => [y.seq, y.size, y.q.get("last")]));
  delete P.w.SORIGUL_WEB; P.gate = null; for (const y of dirs()) await S.post("/api/rec/drop?id=" + y); P.close(); P = await open(); P.play = GOOD;

  // ================================================================ 그만두기
  await P.record(); P.wait(11, "하나;"); await P.quiet(); check("discard: put by until then", dirs().length === 1);
  P.w.sorigul.home(); check("discard: removed", await until(() => dirs().length === 0, 3000) && P.vis("view-home")); await sleep(300); check("discard: nothing is offered", !P.vis("left-rec"));

  // ================================================================ 마이크가 뽑히거나 녹음기가 멈추면
  for (const [name, stop, say] of [["microphone gone", () => P.m.track.fire("ended"), "마이크 연결이 끊겨서 녹음을 마쳤어요. 녹음한 데까지 받아쓸게요."],
    ["recorder error", () => { P.m.mr.state = "inactive"; P.m.mr.onerror({ error: { name: "UnknownError" } }); setTimeout(() => { P.m.mr.give("마지막;"); P.m.mr.onstop(); }, 60); }, "녹음이 갑자기 멈춰서 여기까지로 마쳤어요. 녹음한 데까지 받아쓸게요."],
    ["recorder error without a word after it", () => { P.m.mr.state = "inactive"; P.m.mr.onerror({}); }, "녹음이 갑자기 멈춰서 여기까지로 마쳤어요. 녹음한 데까지 받아쓸게요."]]) {
    await P.record(); P.wait(3, "하나;"); const said = []; const seen = new P.w.MutationObserver(() => said.push(P.text("toast"))); seen.observe(P.$("toast"), { childList: true, subtree: true, characterData: true });
    stop(); check(name + ": says so and transcribes what there is", await until(() => said.some(t => t.includes(say)), 3000) && await until(() => P.vis("view-rec"), 20000) && P.body.toString() === P.m.sent.join(""), [said, P.body.toString()]);
    seen.disconnect(); check(name + ": nothing is left behind", await until(() => dirs().length === 0, 3000), dirs());
  }

  // ================================================================ 창이 닫히고 프로그램도 꺼졌다: 다시 열면 홈에서 돌려준다
  const cut = async (title, memo, sound) => {      // 녹음하다가 창이 그냥 사라진다
    const Q = await open(); await Q.record(); if (title) Q.type("recorder-title", title); Q.type("recorder-memo", memo); Q.wait(4); Q.$("btn-rec-mark").click(); Q.wait(126, sound); await Q.quiet(); Q.close(); return dirs().find(y => !cut.had.includes(y) && cut.had.push(y));
  };
  cut.had = []; P.close();
  const one = await cut("봄 화분 고르기", "흙은 두 봉지", "앞;뒤;"); await S.down(); await S.up();
  P = await open();
  check("just now: another window may still be recording it", !P.vis("left-rec") && (await left())[0].busy);
  const tick = P.w.setTimeout; P.w.setTimeout = (f, ms, ...a) => tick(f, ms === 10000 ? 60 : ms, ...a); P.w.sorigul.home(); await sleep(200); check("still busy: still not offered", !P.vis("left-rec"));
  age(one); check("offered by itself once it is quiet", await until(() => P.vis("left-rec"), 3000)); P.w.setTimeout = tick;
  const card = P.$("left-rec"), day = new Date(), when = (day.getMonth() + 1) + "월 " + day.getDate() + "일";
  check("the card: title, what each one is", P.text("left-title") === "끝내지 못한 녹음이 있어요." && card.querySelector(".unf-row b").textContent === "봄 화분 고르기" && card.querySelector(".unf-row .note").textContent.startsWith("2분 10초 · " + when + " ") && P.buttons("left-rec").join() === "받아쓰기,파일로 저장,지우기", card.textContent);
  check("the card is above the other two", card.compareDocumentPosition(P.$("unfinished")) === 4 && card.className === "card queue" && P.$("unfinished").className === "card queue hidden");
  P.w.sorigul.openRecorder(); check("the recorder shows the same list", P.vis("rec-left") && P.buttons("rec-left").length === 3);
  P.$("btn-rec-start").click(); await until(() => !P.$("btn-rec-stop").disabled, 3000); check("but not while recording", !P.vis("rec-left")); P.w.sorigul.home(); await until(() => P.vis("view-home") && P.vis("left-rec"), 3000);
  P.press("left-rec", "js-left-save");
  check("save: the sound as a file, byte for byte, and it stays", await until(() => P.st.saved.length === 1, 3000) && P.st.saved[0].name === "봄 화분 고르기.webm" && Buffer.from(await P.st.saved[0].blob.arrayBuffer()).toString() === "앞;뒤;" && P.vis("left-rec") && dirs().includes(one) && /다운로드 폴더에 저장했어요/.test(P.text("toast")), P.st.saved.map(y => y.name));
  const pass_ = P.w.fetch; P.w.fetch = (u, p) => /^\/api\/start/.test(u) ? Promise.resolve(no(409, { error: "AI가 글을 만드는 중이에요." })) : pass_(u, p); P.press("left-rec", "js-left-go");
  check("refused: said in the card, nothing is lost", await until(() => P.vis(card.querySelector(".js-left-error")), 3000) && card.querySelector(".js-left-error").textContent === "AI가 글을 만드는 중이에요. 녹음한 내용은 사라지지 않았어요." && P.vis("view-home") && dirs().includes(one) && !card.querySelector("button").disabled, card.textContent);
  P.w.fetch = pass_; P.play = LONG; P.calls.length = 0; P.press("left-rec", "js-left-go"); await until(() => P.st.starts.length === 1, 3000); const q = P.st.starts[0];
  check("transcribe: the sound, title, memo and bookmark, as a recording", P.body.toString() === "앞;뒤;" && q.get("name") === "봄 화분 고르기.webm" && q.get("titled") === "1" && q.get("memo") === "흙은 두 봉지" && q.get("marks") === "4" && q.get("live") === "1", [P.body.toString(), q.toString()]);
  check("transcribe: removed once it has started", await until(() => !dirs().includes(one), 3000) && P.calls.indexOf("POST /api/start") < P.calls.indexOf("POST /api/rec/drop"), P.calls);
  check("transcribe: becomes a record", await until(() => P.vis("view-rec"), 20000) && P.$("rec-title").value === "봄 화분 고르기" && (await S.get("/api/records")).records[0].title === "봄 화분 고르기");
  P.w.sorigul.home(); await sleep(300); check("transcribe: the card is gone", !P.vis("left-rec")); P.close();

  // ---- 여럿일 때, 제목을 비웠을 때, 지우기, 다른 창이 아직 쥐고 있을 때
  const two = await cut("", "", "둘;"), three = await cut("가을 화분", "", "셋;"); [two, three].forEach(age);
  P = await open(); await until(() => P.vis("left-rec"), 3000);
  const names = () => Array.from(P.$("left-rec").querySelectorAll(".unf-row b")).map(b => b.textContent), iso = day.getFullYear() + "-" + String(day.getMonth() + 1).padStart(2, "0") + "-" + String(day.getDate()).padStart(2, "0");
  check("two: newest first, the untouched title is the day", names().join() === "가을 화분," + iso + " 녹음", names());
  P.st.yes = false; P.press("left-rec", "js-left-drop"); await until(() => P.st.confirms.length === 1, 2000);
  check("delete: asks in the app's own window, no means no", /^녹음을 지울까요\? ‘가을 화분’의 소리를 지워요\. 파일로 저장해 두지 않았으면 다시 찾을 수 없어요\.$/.test(P.st.confirms[0]) && names().length === 2 && dirs().includes(three), P.st.confirms);
  let free, wait_ = new Promise(r => { free = r; }), asked = 0; const quick = P.w.fetch;      // 지우기 전에 물은 목록의 답이 지운 뒤에 온다
  P.w.fetch = async (u, p) => { const r = await quick(u, p); if (/^\/api\/rec\/left/.test(u)) { asked++; await wait_; } return r; };
  P.w.sorigul.home(); await until(() => asked === 1, 2000); await sleep(50); P.w.fetch = quick;
  P.st.yes = true; P.press("left-rec", "js-left-drop");
  check("delete: gone after a yes, the other stays", await until(() => names().length === 1, 3000) && dirs().join() === two && P.text("toast").includes("녹음을 지웠어요."), [dirs(), P.text("toast")]);
  free(); await sleep(100); check("delete: a list asked for before it does not bring it back", names().length === 1 && names()[0] !== "가을 화분", names());
  P.press("left-rec", "js-left-go"); await until(() => P.st.starts.length === 1, 3000);
  check("the day's title is not one typed by hand", P.st.starts[0].get("name") === iso + " 녹음.webm" && !P.st.starts[0].has("titled") && P.st.starts[0].get("marks") === "4" && !P.st.starts[0].has("memo"), P.st.starts[0].toString());
  await until(() => P.vis("view-rec") || P.vis("view-recorder"), 20000); P.close();
  const four = await cut("쉬는 녹음", "", "넷;"); age(four); P = await open(); await until(() => P.vis("left-rec"), 3000);
  Object.defineProperty(P.w.navigator, "locks", { configurable: true, value: { query: async () => ({ held: [{ name: "sorigul-take-" + four }] }) } }); P.w.sorigul.home();
  check("another window still holds it (paused for long): not offered", await until(() => !P.vis("left-rec"), 3000) && dirs().join() === four);
  delete P.w.navigator.locks; P.w.sorigul.home(); await until(() => P.vis("left-rec"), 3000); fs.rmSync(takes + "/" + four, { recursive: true }); P.press("left-rec", "js-left-save");
  check("gone meanwhile: said in the card", await until(() => /녹음을 꺼내지 못했어요/.test(P.$("left-rec").textContent) || !P.vis("left-rec"), 3000)); P.close();
  // 먼저 물은 답이 나중에 온다: 그사이 다른 창이 치운 것을 도로 보이지 않는다
  const five = await cut("늦은 답", "", "다섯;"); age(five); P = await open(); await until(() => P.vis("left-rec"), 3000);
  wait_ = new Promise(r => { free = r; }); asked = 0; const fast = P.w.fetch;
  P.w.fetch = async (u, p) => { const r = await fast(u, p); if (/^\/api\/rec\/left/.test(u)) { asked++; await wait_; } return r; };
  P.w.sorigul.home(); await until(() => asked === 1, 2000); P.w.fetch = fast; await S.post("/api/rec/drop?id=" + five); P.w.sorigul.home();
  check("removed in another window: the next list is without it", await until(() => !P.vis("left-rec"), 3000));
  free(); await sleep(100); check("and an older answer that comes late does not bring it back", !P.vis("left-rec")); P.close();

  // ================================================================ 내 기록의 ‘받아쓰지 못한 것’에서도 같은 줄
  for (const r of (await S.get("/api/unfinished")).recs) await S.post("/api/unfinished/drop?id=" + r.id);      // 위에서 받아쓰지 못한 것은 치워 둔다
  const six = await cut("여름 화분", "", "여섯;"), seven = await cut("겨울 화분", "물은 조금", "일곱;"); [six, seven].forEach(age); P = await open();
  const side = () => Array.from(P.d.querySelectorAll("#fixed-filters .pick")), item = () => side().find(b => b.querySelector(".nm").textContent === "받아쓰지 못한 것"), count = () => item() ? item().querySelector(".n").textContent : "";
  const rowsOf = id => Array.from(P.$(id).querySelectorAll(".js-left-list .unf-row")).map(r => r.textContent), inBox = () => Array.from(P.$("unf-box").querySelectorAll(".unf-row b")).map(b => b.textContent).join();
  P.$("nav-records").click();
  check("records: the filter is there with nothing but left-over recordings, and counts them", await until(() => count() === "2", 4000) && (await S.get("/api/unfinished")).jobs.length === 0 && (await S.get("/api/unfinished")).recs.length === 0, count());
  item().click(); check("records: the same rows as on the home card, with the same three buttons", P.vis("unf-box") && !P.vis("rec-table") && P.text("list-title") === "받아쓰지 못한 것" && inBox() === "겨울 화분,여름 화분" && rowsOf("unf-box").join("|") === rowsOf("left-rec").join("|") && P.buttons("unf-box").join() === "받아쓰기,파일로 저장,지우기,받아쓰기,파일로 저장,지우기", [inBox(), P.buttons("unf-box")]);
  P.press("unf-box", "js-left-save"); check("records, 파일로 저장: the sound as a file, and it stays", await until(() => P.st.saved.length === 1, 3000) && P.st.saved[0].name === "겨울 화분.webm" && Buffer.from(await P.st.saved[0].blob.arrayBuffer()).toString() === "일곱;" && count() === "2" && P.vis("unf-box"), P.st.saved.map(y => y.name));
  const real_ = P.w.fetch; P.w.fetch = (u, p) => /^\/api\/rec\/drop/.test(u) ? Promise.resolve(no(500, { error: "x" })) : real_(u, p); P.press("unf-box", "js-left-drop");
  check("records, 지우기 that fails: said there, nothing is gone", await until(() => P.vis(P.$("unf-box").querySelector(".js-left-error")), 3000) && P.$("unf-box").querySelector(".js-left-error").textContent === "지우지 못했어요. 잠시 뒤에 다시 눌러 주세요." && count() === "2" && dirs().includes(seven), P.$("unf-box").textContent); P.w.fetch = real_;
  P.st.confirms.length = 0; P.st.yes = false; P.press("unf-box", "js-left-drop"); await until(() => P.st.confirms.length === 1, 2000); check("records, 지우기: asks first, no means no", /^녹음을 지울까요\? ‘겨울 화분’의 소리를 지워요\./.test(P.st.confirms[0]) && count() === "2" && dirs().includes(seven), P.st.confirms);
  P.play = LONG; P.st.starts.length = 0; P.press("unf-box", "js-left-go"); await until(() => P.st.starts.length === 1, 3000);
  check("records, 받아쓰기: starts with its own sound and notes", P.body.toString() === "일곱;" && P.st.starts[0].get("name") === "겨울 화분.webm" && P.st.starts[0].get("memo") === "물은 조금" && P.st.starts[0].get("live") === "1", P.st.starts[0].toString());
  check("records, 받아쓰기: put away once it has started, becomes a record", await until(() => !dirs().includes(seven), 3000) && await until(() => P.vis("view-rec"), 20000) && P.$("rec-title").value === "겨울 화분");
  P.w.sorigul.records(); check("records: one is left, still under the filter", await until(() => count() === "1" && P.vis("unf-box") && inBox() === "여름 화분", 3000), [count(), inBox()]);
  P.st.yes = true; P.press("unf-box", "js-left-drop"); check("records, 지우기: gone after a yes, the filter with it, the whole list is back", await until(() => !item() && !P.vis("unf-box") && P.vis("rec-table") && P.text("list-title") === "전체 기록", 3000) && dirs().length === 0 && P.text("toast").includes("녹음을 지웠어요."), [count(), dirs()]);
  const eight = await cut("봄비 소리", "", "여덟;"); P.w.sorigul.records(); await sleep(300); check("records: one that may still be recorded in another window is not counted", !item(), count());
  age(eight); P.w.sorigul.records(); check("records: comes by itself once it is quiet", await until(() => count() === "1", 3000), count());

  // ================================================================ 받아쓰기가 거절되면 누른 곳에 머문다
  const errorIn = id => { const e = P.$(id).querySelector(".js-left-error"); return P.vis(e) ? e.textContent : ""; }, BUSY = "AI가 글을 만드는 중이에요. 녹음한 내용은 사라지지 않았어요.", rows = id => P.$(id).querySelectorAll(".js-left-list .unf-row").length;
  let hold_ = null; const open_ = P.w.fetch, answers = f => { P.w.fetch = (u, p) => /^\/api\/start/.test(u) ? Promise.resolve(hold_).then(f) : open_(u, p); }; answers(() => no(409, { error: "AI가 글을 만드는 중이에요." }));
  await until(() => !P.$("toast").classList.contains("show"), 9000); item().click(); P.press("unf-box", "js-left-go"); check("refused in the records view: still there, said there, still listed", await until(() => errorIn("unf-box") === BUSY, 3000) && P.vis("view-records") && P.vis("unf-box") && rows("unf-box") === 1 && count() === "1" && !P.$("unf-box").querySelector("button").disabled && dirs().includes(eight), [errorIn("unf-box"), count()]);
  check("and not said a second time in a toast", !P.$("toast").classList.contains("show"), P.text("toast"));
  P.w.sorigul.openRecorder(); P.type("recorder-title", "적던 제목"); P.press("rec-left", "js-left-go"); check("refused in the recorder: the same, what was typed there stays", await until(() => P.vis("view-recorder") && errorIn("rec-left") === BUSY, 3000) && rows("rec-left") === 1 && P.$("recorder-title").value === "적던 제목" && !P.vis("view-home") && P.vis("btn-rec-start"), [errorIn("rec-left"), P.$("recorder-title").value]);
  answers(() => { throw new TypeError("Failed to fetch"); }); P.press("rec-left", "js-left-go"); check("not reached at all: the same", await until(() => P.vis("view-recorder") && /^파일을 열지 못했어요\. .*사라지지 않았어요\.$/.test(errorIn("rec-left")), 3000) && rows("rec-left") === 1, errorIn("rec-left"));
  P.w.sorigul.home(); await until(() => P.vis("left-rec"), 3000); answers(() => no(409, { error: "AI가 글을 만드는 중이에요." })); P.press("left-rec", "js-left-go"); check("refused on home: on home", await until(() => errorIn("left-rec") === BUSY, 3000) && P.vis("view-home"));
  // 보내는 사이에 다른 화면으로 갔다
  let letGo; hold_ = new Promise(r => { letGo = r; }); P.press("left-rec", "js-left-go"); await until(() => P.vis("view-run"), 3000); P.w.sorigul.openRecorder(); P.$("btn-rec-start").click(); await until(() => !P.$("btn-rec-stop").disabled, 3000); P.st.confirms.length = 0; P.wait(2, "새 녹음;"); letGo(); hold_ = null;
  check("refused while a new recording is going on: only a notice, nobody is asked to give the recording up", await until(() => P.text("toast").includes(BUSY), 3000) && P.vis("view-recorder") && !P.$("btn-rec-stop").disabled && P.m.mr.state === "recording" && P.st.confirms.length === 0, [P.text("toast"), P.st.confirms]);
  P.w.fetch = open_; P.st.yes = true; P.w.sorigul.home(); await until(() => P.vis("view-home"), 3000);

  // ================================================================ 받아쓰기로 보내는 사이에 새로 녹음하기 시작했고, 앞의 것이 거절됐다. 마지막 조각은 아직 적어 두지 못했다
  await until(() => dirs().join() === eight, 3000); await P.record(); P.st.confirms.length = 0; P.wait(11, "앞;"); await P.quiet(); const first = dirs().find(y => y !== eight); P.gate = async () => { throw new TypeError("Failed to fetch"); };
  hold_ = new Promise(r => { letGo = r; }); answers(() => no(409, { error: "AI가 글을 만드는 중이에요." })); P.$("btn-rec-stop").click(); await until(() => P.vis("view-run"), 3000); await P.quiet(); P.w.sorigul.openRecorder(); P.$("btn-rec-start").click(); await until(() => !P.$("btn-rec-stop").disabled, 3000); letGo(); hold_ = null; await sleep(300);
  check("refused after a new recording was started: a notice, the recorder belongs to the new one", P.text("toast").includes(BUSY) && P.vis("view-recorder") && !P.vis("rec-save") && !P.vis("rec-msg") && !P.$("btn-rec-stop").disabled && P.st.confirms.length === 0, [P.text("toast"), P.text("rec-msg"), P.vis("rec-save")]);
  check("(the last piece of the first one is not saved yet)", (await stored(first)).toString() === "앞;"); P.gate = null; P.w.fetch = open_; P.wait(4, "다음;"); check("it is saved before the page lets go of it", await until(async () => (await stored(first)).toString() === "앞;끝;", 5000), (await stored(first)).toString());
  P.w.sorigul.home(); await until(() => P.vis("view-home"), 3000); age(first); P.w.sorigul.home(); check("and then it is offered", await until(() => rows("left-rec") === 2, 3000), rows("left-rec")); P.close();
  for (const y of dirs()) await S.post("/api/rec/drop?id=" + y);

  // ================================================================ 창이 닫힌 녹음은 바로 돌려준다. 잠금은 흉내 낸 것이다: 같은 브라우저의 창끼리만 보이고, 창이 닫히면 풀린다
  const browser = id => { const held = []; return { held, async open() {
    const Q = await open({ keep: { "sorigul.browser": id } }), mine = [], shut = Q.close; let gone = false;
    Object.defineProperty(Q.w.navigator, "locks", { configurable: true, value: { request: (name, fn) => new Promise(r => { const l = { name }; held.push(l); mine.push(l); setTimeout(() => { if (!gone) fn(l).then(() => { held.splice(held.indexOf(l), 1); r(); }); }, 1); }),
      query: async () => { if (Q.asking) await Q.asking(); return { held: held.map(l => ({ name: l.name })) }; } } });
    Q.close = () => { gone = true; mine.forEach(l => { if (held.includes(l)) held.splice(held.indexOf(l), 1); }); return shut(); };
    return Q;
  } }; };
  const edge = browser("b1edge"), other = browser("b2other"), A = await edge.open(); await A.record(); A.wait(11, "하나;"); await A.quiet(); const nine = dirs()[0];
  check("the page says under which name it holds the lock", A.log[0].q.get("lock") === "b1edge" && (await left())[0].lock === "b1edge" && edge.held.length === 1, A.log[0].q.toString());
  let B = await edge.open(); const C = await other.open(), D = await open({ keep: { "sorigul.browser": "b1edge" } });
  check("recorded in another window right now: not offered, whatever the browser can see", !await B.look() && !await C.look() && !await D.look() && (await left())[0].busy);
  age(nine); check("quiet for long, but its window still holds it: not offered in that browser", !await B.look()); A.wait(11, "둘;"); await A.quiet();
  // 묻는 차례: 목록을 받은 뒤에 잠금을 본다. 그사이 끝난 것은 나오지 않는다
  let order = []; const ask_ = B.w.fetch; B.w.fetch = async (u, p) => { const r = await ask_(u, p); if (/^\/api\/rec\/left/.test(u)) order.push("list"); return r; }; B.asking = () => { order.push("locks"); };
  await B.look(); check("the list first, then who holds what", order.join() === "list,locks", order);
  let over = false; order = []; B.asking = async () => { if (over) return; over = true; A.w.sorigul.home(); await until(() => dirs().length === 0 && edge.held.length === 0, 3000); };      // 목록과 잠금 사이에 그 녹음이 잘 치워졌다
  check("ended between the two: not offered", !await B.look() && over && order.filter(y => y === "list").length === 2 && B.$("left-rec").querySelectorAll(".unf-row").length === 0, order); B.asking = null; B.w.fetch = ask_;
  await A.record(); A.wait(11, "하나;"); await A.quiet(); const ten = dirs()[0]; A.close();
  check("its window is closed: offered at once in that browser, though it was busy a moment ago", await B.look() && (await left())[0].busy && B.$("left-rec").querySelectorAll(".unf-row").length === 1);
  check("elsewhere nobody can tell: not yet", !await C.look() && !await D.look()); D.close();
  B.close(); B = await edge.open(); check("the window is opened again: offered at once", await B.look()); B.close();
  // 잠금을 알 수 없는 곳에서는 30초가 되는 바로 그때 (예전에는 10초마다 보았다)
  const older = (id, sec) => { age(id); const f = takes + "/" + id, t = Date.now() / 1000 - sec, y = JSON.parse(fs.readFileSync(f + "/note.json", "utf8")); fs.writeFileSync(f + "/note.json", JSON.stringify(Object.assign(y, { updated: t }))); };
  older(ten, 27.5); check("not known: not before the half minute is over", !await C.look()); check("but right then", await until(() => C.vis("left-rec"), 4000)); C.close();
  await S.post("/api/rec/drop?id=" + ten);
  // 거절된 녹음은 그 창의 것이다가, 그 창에서 새로 녹음하면 잠금이 풀려 어느 창에서나 바로 보인다
  const E = await edge.open(), F = await edge.open(), sent_ = E.w.fetch; await E.record(); E.wait(11, "앞의 것;"); await E.quiet(); E.w.fetch = (u, p) => /^\/api\/start/.test(u) ? Promise.resolve(no(409, { error: "지금 다른 파일을 받아쓰는 중이에요." })) : sent_(u, p);
  E.$("btn-rec-stop").click(); await until(() => E.vis("rec-save"), 4000); await E.quiet(); check("refused, still in its window: not offered in another one", !await F.look() && dirs().length === 1 && edge.held.length === 1);
  E.$("btn-rec-start").click(); await until(() => !E.$("btn-rec-stop").disabled, 3000); E.wait(11, "새것;"); await E.quiet();
  check("a new one is recorded there: the earlier one is offered in the other window, the new one is not", await until(() => F.look(), 3000) && F.$("left-rec").querySelectorAll(".unf-row").length === 1 && dirs().length === 2 && edge.held.length === 1, [dirs(), edge.held]);
  E.w.sorigul.home(); check("and in its own once the new one is given up", await until(() => E.vis("left-rec") && dirs().length === 1, 3000) && E.$("left-rec").querySelectorAll(".unf-row").length === 1); E.close(); F.close();
  for (const y of dirs()) await S.post("/api/rec/drop?id=" + y);

  // ================================================================ 받아쓰기가 시작된 뒤, 화면이 맡아 둔 것을 치우기 전에 창이 닫혔다
  P = await open(); P.play = LONG; await P.record(); P.wait(11, "하나;"); await P.quiet(); const eleven = dirs()[0], away_ = P.w.fetch; let drops = 0; P.w.fetch = (u, p) => /^\/api\/rec\/drop/.test(u) ? (drops++, new Promise(() => {})) : away_(u, p);
  P.$("btn-rec-stop").click(); check("the program puts it away itself once it has the sound", await until(() => P.st.starts.length === 1 && drops === 1 && dirs().length === 0, 4000) && P.st.starts[0].get("take") === eleven, [dirs(), drops]); P.close();
  P = await open(); await sleep(300); check("so it is not offered a second time", !P.vis("left-rec") && (await left()).length === 0);
  await until(async () => { const j = (await S.get("/api/state")).job; return !j || j.status === "done"; }, 20000); P.close();
  // 치우지 못한 것은 그렇게 적힌다
  const twelve = await cut("겨울 화분", "", "열둘;"); age(twelve); fs.writeFileSync(takes + "/" + twelve + "/sent", ""); P = await open(); await until(() => P.vis("left-rec"), 3000);
  check("one that was started before says so, and can still be used", P.$("left-rec").querySelector(".unf-row .note").textContent.endsWith(" · 받아쓰기를 시작했던 녹음이에요. 받아쓴 기록이 이미 있으면 지워도 돼요.") && P.buttons("left-rec").join() === "받아쓰기,파일로 저장,지우기", P.$("left-rec").textContent); P.close();
  S.end();
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); process.exit(1); });
