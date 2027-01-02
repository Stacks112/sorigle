// 녹음이 조용히 멈추거나 비지 않게 하는 것들의 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1): 녹음하는 동안 화면을 켜 두는지, 마이크가 조용해지면 알리고 돌아오면 거두는지
// (저장하지 못한다는 알림과 겹칠 때도), 창이 잠들었던 동안을 시간에서 빼고 한 번 알리는지, 버린 녹음의 늦은 onstop 이 새 녹음을 끝내지 않는지,
// 끝내기를 눌렀는데 녹음기가 답이 없어도 마치는지, 소리를 섞는 처리기가 쉬면 깨우고 알리는지, 섞을 때 마이크만 죽은 것도 알리는지, 녹음이 끝난 까닭을 다른 알림이 덮지 않는지,
// 처음부터 끊겨 있는 마이크와 소리가 전혀 없는 마이크를 알리는지, 녹음기가 소리를 내놓지 않으면 거기까지로 마치는지(잠든 것과 가려서), 녹음기가 시작하지 못하면 모두 닫는지, 가려진 동안의 알림이 다시 보일 때 나오는지.
// 마이크·화면 공유·녹음기·오디오 처리기·화면 켜 두기·시계(건너뛰기)는 모두 흉내 낸 것이다. 시험에 쓰는 이름과 글은 지어낸 것이다.
// 쓰는 법: node uitest/run_steady.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-steady)
const { sleep, until, wav, check, start } = require("./kit.js");
const GOOD = wav(8);
const QUIET = "마이크 소리가 들어오지 않고 있어요. 전화나 다른 앱이 마이크를 쓰고 있는지 확인해 주세요.", BACK = "마이크 소리가 다시 들어와요.";
const UNSAVED = "녹음을 저장해 두지 못하고 있어요. 녹음은 계속되지만, 창이 닫히면 사라질 수 있어요.";
const FLAT = "마이크에서 소리가 전혀 들어오지 않아요. 마이크가 꺼져 있지 않은지, 다른 마이크를 골라야 하는지 확인해 주세요.";
const REST = "녹음할 소리가 들어오지 않고 있어요. 화면을 한 번 눌러 주세요. 그래도 이 알림이 남아 있으면 끝내고 다시 녹음해 주세요.";
const DEAD = "녹음이 멈춰서 여기까지로 마쳤어요. 녹음한 데까지 받아쓸게요.", UNPLUGGED = "마이크 연결이 끊겨서 녹음을 마쳤어요. 녹음한 데까지 받아쓸게요.";
const WAITS = "아직 받아쓰지 않은 녹음이 있어요. ‘다시 받아쓰기’를 누르거나 파일로 저장해 주세요. ‘시작’을 누르면 이 녹음은 남겨 두고 새로 녹음해요.";
const CANT = "이 창에서는 녹음 기능을 쓸 수 없어요. 휴대폰이나 녹음기로 녹음한 뒤 ‘파일 받아쓰기’로 올려 주세요.";

(async () => {
  const S = await start("run-steady", {}, false);

  // 화면 하나. m: 흉내 낸 매체, lock: 화면 켜 두기를 어떻게 할지 ("ok", "refuse", "throw", "late", 없으면 기능 자체가 없다)
  async function open(lock) {
    const P = await S.open({ yes: true, sound: () => GOOD }), w = P.w, m = P.m = { skew: 0, sent: [], locks: [], lag: 10, lock, sound: 0, mrs: [], bad: false, peak: 3, looks: 0, beats: 0, muted: false, tracks: [], ctxs: [], woke: 0 }, real = w.fetch, at = Date.now();
    w.Date.now = () => at + m.skew;      // 시계는 시험이 옮길 때만 간다
    P.parts = []; w.HTMLMediaElement.prototype.load = () => {};
    w.fetch = async (u, p) => {
      const url = new URL(u, S.base);
      if (url.pathname === "/api/rec/part") { if (m.bad) throw new TypeError("Failed to fetch"); P.parts.push(Number(url.searchParams.get("sec"))); }
      if (url.pathname === "/api/start" && m.refuse) return new Response(JSON.stringify({ error: "지금 다른 파일을 받아쓰는 중이에요." }), { status: 409 });
      if (url.pathname === "/api/start") P.body = await new Promise(r => { const f = new w.FileReader(); f.onload = () => r(Buffer.from(f.result).toString()); f.readAsArrayBuffer(p.body); });
      return real(u, p);
    };
    const track = (kind, muted) => { const ls = {}, t = { kind, muted: !!muted, stopped: false, stop() { this.stopped = true; }, addEventListener(t, f) { (ls[t] = ls[t] || []).push(f); }, fire(t) { (ls[t] || []).forEach(f => f({ type: t })); } }; m.tracks.push(t); return t; };
    const stream = t => ({ getTracks: () => [t], getAudioTracks: () => [t], getVideoTracks: () => [], removeTrack() {} });
    Object.defineProperty(w.navigator, "mediaDevices", { configurable: true, value: { enumerateDevices: async () => [], addEventListener() {},
      getUserMedia: async () => { if (m.deny) throw Object.assign(new Error("no"), { name: "NotAllowedError" }); return m.micStream = stream(m.mic = track("audio", m.muted)); }, getDisplayMedia: async () => stream(m.shared = track("audio", m.muted)) } });
    if (lock) Object.defineProperty(w.navigator, "wakeLock", { configurable: true, value: { request(kind) {
      const l = { kind, released: false, async release() { this.released = true; } }; m.locks.push(l);
      if (m.lock === "throw") throw new TypeError("not here");
      if (m.lock === "refuse") return Promise.reject(Object.assign(new Error("no"), { name: "NotAllowedError" }));
      return m.lock === "late" ? new Promise(r => { m.grant = () => r(l); }) : Promise.resolve(l);
    } } });
    // sound: 오디오 처리기의 시계가 간 만큼(초). 창이 잠들면 함께 멈춘다. peak: 소리의 크기(한가운데 128 에서 벗어난 만큼. 진짜 마이크는 조용해도 0 이 아니다). own: 마이크만의 크기(적지 않으면 peak 와 같다)
    // state: 처리기의 상태(적지 않으면 돌고 있다), woke: 깨워 달라고 한 횟수, wakes: 깨우면 깨어나는지
    w.AudioContext = class {
      constructor() { this.closed = false; this.ls = []; m.ctxs.push(this); }
      addEventListener(t, f) { if (t === "statechange") this.ls.push(f); }
      async resume() { m.woke++; if (!m.wakes) throw Object.assign(new Error("no"), { name: "NotAllowedError" }); m.state = ""; this.ls.forEach(f => f({})); }
      get currentTime() { return m.sound; } get state() { return m.state || "running"; }
      createMediaStreamSource(s) { return { connect(to) { to.from = s; } }; } createAnalyser() { return { connect() {}, getByteTimeDomainData(b) { m.looks++; b.fill(128); b[9] += this.from === m.micStream && m.own !== undefined ? m.own : m.peak; } }; }
      createMediaStreamDestination() { return { stream: stream(track("audio")) }; } close() { this.closed = true; return Promise.resolve(); }
    };
    w.MediaRecorder = class {
      constructor() { this.state = "inactive"; this.sent = []; m.mr = this; m.mrs.push(this); }
      static isTypeSupported() { return true; }
      start() { if (m.broken) throw Object.assign(new Error("no"), { name: m.broken }); this.state = "recording"; } pause() { this.state = "paused"; } resume() { this.state = "recording"; } requestData() {}
      give(text) { this.sent.push(text); this.ondataavailable({ data: new w.Blob([text]) }); }
      stop() { this.state = "inactive"; if (!m.dumb) setTimeout(() => { if (!m.empty) this.give("끝;"); this.onstop(); }, m.lag); }
    };
    const every = w.setInterval; w.setInterval = (f, ms, ...a) => every(ms === 250 ? () => { f(); m.beats++; } : f, ms, ...a);      // beats: 녹음 화면의 시계가 돈 횟수
    P.toasts = []; const say = Object.getOwnPropertyDescriptor(w.Node.prototype, "textContent");
    Object.defineProperty(P.$("toast-text"), "textContent", { get() { return say.get.call(this); }, set(t) { P.toasts.push(t); say.set.call(this, t); } });
    P.begin = async () => { m.sound = 0; P.toasts.length = 0; P.parts.length = 0; const n = m.mrs.length; w.sorigul.openRecorder(); P.$("btn-rec-start").click(); return until(() => m.mrs.length > n && !P.$("btn-rec-stop").disabled, 3000); };
    P.run = (sec, text) => { for (let i = 0; i < sec; i++) { m.skew += 1000; m.sound += 1; m.mr.give(text || "."); } };      // 소리가 1초마다 온다
    P.gone = (sec, heard) => { m.skew += sec * 1000; m.sound += heard || 0; };      // 창이 아무 일도 하지 못했다. heard: 그동안 오디오 처리기는 간 만큼
    P.ticks = () => sleep(320);      // 화면의 시계가 한 번은 돌게
    // 1초씩 가면서 그때마다 소리의 크기를 한 번은 보게 한다. text 가 null 이면 녹음기는 아무것도 내놓지 않는다(멈춰 둔 동안)
    P.listen = async (sec, text) => { for (let i = 0; i < sec; i++) { m.skew += 1000; m.sound += 1; if (text !== null) m.mr.give(text || "."); const n = m.looks, late = Date.now() + 2000; while (m.looks < n + 2 && Date.now() < late) await sleep(4); } };
    // step 초씩 가면서 그때마다 화면의 시계가 한 번은 돌게 한다. 소리는 오지 않는다. 녹음이 끝나면 시계도 멈추므로 1초만 기다린다
    P.silent = async (sec, step) => { for (let i = 0; i < sec; i += step || 3) { m.skew += (step || 3) * 1000; m.sound += step || 3; const n = m.beats, late = Date.now() + 1000; while (m.beats === n && Date.now() < late) await sleep(10); } };
    P.time = () => P.text("rec-timer");
    P.hide = on => { if (on) m.locks.forEach(l => { l.released = true; }); Object.defineProperty(P.d, "visibilityState", { configurable: true, value: on ? "hidden" : "visible" }); P.d.dispatchEvent(new w.Event("visibilitychange")); };
    P.held = () => m.locks.filter(l => !l.released).length;
    P.leave = () => { w.sorigul.home(); return until(() => P.vis("view-home"), 2000); };      // 녹음을 그만두고 홈으로
    P.over = () => until(() => P.vis("view-rec"), 20000);
    P.lost = () => P.toasts.filter(t => /녹음되지 않았을 수/.test(t));
    return P;
  }
  const msg = P => P.vis("rec-msg") ? P.text("rec-msg") : "";

  // ================================================================ 1. 화면 켜 두기
  let P = await open("ok"), m = P.m;
  check("awake: nothing is asked for before a recording", m.locks.length === 0);
  await P.begin(); P.run(2); await sleep(30);
  check("awake: asked for the screen once at the start", m.locks.length === 1 && m.locks[0].kind === "screen" && P.held() === 1, m.locks);
  P.hide(true); check("awake: gone while hidden, not asked for there", P.held() === 0 && m.locks.length === 1);
  P.hide(false); await sleep(30); check("awake: asked for again when the page is seen again", m.locks.length === 2 && P.held() === 1, m.locks);
  P.$("btn-rec-pause").click(); P.hide(true); P.hide(false); await sleep(30); check("awake: also while paused", m.locks.length === 3 && P.held() === 1, m.locks); P.$("btn-rec-pause").click();
  P.$("btn-rec-stop").click(); await until(() => P.held() === 0, 2000);
  check("awake: let go when the recording ends", P.held() === 0 && await P.over());
  P.hide(true); P.hide(false); await sleep(30); check("awake: nothing is asked for afterwards", m.locks.length === 3);
  await P.begin(); P.run(1); await sleep(30); await P.leave();
  check("awake: let go when the recording is given up", m.locks.length === 4 && P.held() === 0 && P.vis("view-home"));
  await P.begin(); P.run(1); await sleep(30); m.mic.fire("ended"); await until(() => P.held() === 0, 2000);
  check("awake: let go when the microphone is unplugged", m.locks.length === 5 && P.held() === 0 && await P.over());
  await P.begin(); P.run(1); await sleep(30); m.mr.state = "inactive"; m.mr.onerror({}); await until(() => P.held() === 0, 3000);
  check("awake: let go when the recorder fails without a word after it", m.locks.length === 6 && P.held() === 0 && await P.over());
  m.empty = true; await P.begin(); await sleep(30); P.$("btn-rec-stop").click(); await until(() => /녹음된 소리가 없어요/.test(msg(P)), 2000);
  check("awake: let go when nothing was recorded", m.locks.length === 7 && P.held() === 0, msg(P)); m.empty = false;
  m.lock = "late"; await P.begin(); P.run(1); await P.leave(); m.grant(); await sleep(30);
  check("awake: granted only after the recording ended: let go at once", m.locks.length === 8 && P.held() === 0);
  for (const how of ["refuse", "throw"]) {
    m.lock = how; await P.begin(); P.run(2); await sleep(30); P.hide(true); P.hide(false); await sleep(30);
    // 앞에서 마이크를 뽑았을 때의 알림은 꼭 읽어야 하는 것이라, 다음 알림에 밀렸으면 2.6초 뒤에 다시 나온다 (toast 의 keep). 그때가 여기일 수도 있다: 이 녹음의 말이 아니다 (이 녹음이 그렇게 끝났다면 녹음기가 멈췄다)
    const said = P.toasts.filter(t => !/^마이크 연결이 끊겨서/.test(t));
    check("awake (" + how + "): recording as always, not a word", m.mr.state === "recording" && !P.vis("rec-msg") && said.length === 0 && !P.$("btn-rec-stop").disabled && P.time() === "00:02", [msg(P), P.toasts]);
    P.$("btn-rec-stop").click(); check("awake (" + how + "): and it ends as always", await P.over());
  }
  P.close();

  // ================================================================ 2. 마이크가 조용해졌다 (여기부터는 화면 켜 두기가 없는 브라우저)
  P = await open(); m = P.m;
  await P.begin(); P.run(3); await sleep(30);
  check("no such thing in the browser: recording as always", !("wakeLock" in P.w.navigator) && m.mr.state === "recording" && !P.vis("rec-msg"));
  m.mic.fire("mute");
  check("quiet: one line says so, the recording goes on", msg(P) === QUIET && m.mr.state === "recording" && !P.$("btn-rec-stop").disabled && P.toasts.length === 0, msg(P));
  m.mic.fire("mute"); m.mic.fire("unmute");
  check("quiet: the line goes and a toast says that it is back", msg(P) === "" && P.toasts.join("|") === BACK, [msg(P), P.toasts]);
  m.mic.fire("unmute"); check("quiet: back is said once", P.toasts.length === 1);
  const fails = async n => { m.bad = true; for (let i = 0; i < n; i++) { P.run(i ? 4 : 11); await sleep(60); } }, saves = async () => { m.bad = false; P.run(4); await until(() => P.parts.length > 0, 2000); await sleep(80); };
  await fails(3); check("saving fails: said", msg(P) === UNSAVED, msg(P));
  m.mic.fire("mute"); check("saving fails, then quiet: quiet is shown", msg(P) === QUIET);
  P.run(4); await sleep(60); check("and stays although saving goes on failing", msg(P) === QUIET);
  m.mic.fire("unmute"); check("back: what is still true is shown again", msg(P) === UNSAVED && P.toasts.join("|") === BACK + "|" + BACK, [msg(P), P.toasts]);
  P.parts.length = 0; await saves(); check("saved again: gone", msg(P) === "", msg(P));
  m.mic.fire("mute"); await fails(3); check("quiet, then saving fails: quiet stays", msg(P) === QUIET, msg(P));
  m.mic.fire("unmute"); check("back: now the other one", msg(P) === UNSAVED);
  m.mic.fire("mute"); P.parts.length = 0; await saves(); check("saved again while quiet: quiet stays", msg(P) === QUIET, msg(P));
  m.mic.fire("unmute"); check("back: nothing left to say", msg(P) === "" && !P.vis("rec-msg"));
  m.mic.fire("mute"); const old = m.mic; await P.leave(); P.toasts.length = 0; await P.begin(); P.run(1);
  check("given up while quiet: the next one starts without the line", msg(P) === "");
  old.fire("unmute"); old.fire("mute"); old.fire("ended"); check("the microphone of the one given up says nothing any more", msg(P) === "" && P.toasts.length === 0 && m.mr.state === "recording", [msg(P), P.toasts]);
  m.mic.fire("mute"); P.$("btn-rec-stop").click(); check("ended while quiet: transcribed, no line left", await P.over() && msg(P) === "");
  // 마이크 + 화면 소리: 마이크만 본다
  P.w.sorigul.openRecorder(); P.radio("rec-src", "both"); await P.begin(); P.run(1); m.shared.fire("mute"); check("mixed: a quiet shared tab is ordinary", msg(P) === "");
  m.mic.fire("mute"); check("mixed: the microphone is watched", msg(P) === QUIET); m.mic.fire("unmute"); check("mixed: and back", msg(P) === "" && P.toasts.join("|") === BACK);
  await P.leave(); P.w.sorigul.openRecorder(); P.radio("rec-src", "mic");

  // ================================================================ 3. 창이 잠들었던 동안
  await P.begin(); P.run(10); await sleep(80); P.gone(181); await P.ticks();
  check("frozen: until sound comes, the timer stays where it was", P.time() === "00:11" && P.lost().length === 0, [P.time(), P.toasts]);
  m.mr.give("."); await P.ticks();
  check("frozen: taken out of the timer, said once", P.time() === "00:11" && P.toasts.join("|") === "화면이 꺼져 있던 3분 동안은 녹음되지 않았을 수 있어요.", [P.time(), P.toasts]);
  P.run(10); await sleep(80); await P.ticks();
  check("frozen: then on as always, not said again", P.time() === "00:21" && P.lost().length === 1, [P.time(), P.toasts]);
  P.$("btn-rec-mark").click(); check("frozen: a bookmark counts recorded time", P.text("rec-marks-text") === "책갈피 1개 · 마지막 00:21", P.text("rec-marks-text"));
  P.run(11); await until(() => P.text("rec-saved") === "32초까지 저장됨", 2000);
  check("frozen: the saved line and what is sent count recorded time", P.text("rec-saved") === "32초까지 저장됨" && P.time() === "00:32" && P.parts.every((x, i) => x <= 32 && (!i || x >= P.parts[i - 1])), [P.text("rec-saved"), P.parts]);
  P.gone(3700); m.mr.give("."); await P.ticks();
  check("frozen again: said again, long ones in hours", P.time() === "00:33" && P.lost().length === 2 && P.lost()[1] === "화면이 꺼져 있던 1시간 1분 동안은 녹음되지 않았을 수 있어요.", [P.time(), P.toasts]);
  P.hide(true); P.gone(61); m.mr.give("."); P.gone(121); m.mr.give("."); await P.ticks();
  check("frozen while hidden: nobody would see it yet", P.lost().length === 2 && P.time() === "00:35", [P.time(), P.toasts]);
  P.hide(false); check("frozen while hidden: said when the page is seen, all of it once", P.lost().length === 3 && P.lost()[2] === "화면이 꺼져 있던 3분 동안은 녹음되지 않았을 수 있어요.", P.toasts);
  P.hide(true); P.hide(false); check("and not again", P.lost().length === 3);
  P.gone(120); P.$("btn-rec-pause").click(); await P.ticks();
  check("frozen, then paused before any sound came: taken out too", P.time() === "00:36" && P.lost().length === 4, [P.time(), P.toasts]);
  P.gone(600); await P.ticks(); P.$("btn-rec-pause").click(); P.run(3); await P.ticks();
  check("paused for long: no freeze", P.time() === "00:39" && P.lost().length === 4, [P.time(), P.toasts]);
  P.gone(120); P.$("btn-rec-stop").click(); await sleep(5);
  check("frozen, then ended before any sound came: taken out too", P.lost().length === 5 && await until(() => P.time() === "00:40", 1000), [P.time(), P.toasts]); await P.over();

  // 얼지 않은 것들
  await P.begin(); P.run(5); P.hide(true);
  for (let i = 0; i < 4; i++) { P.run(60); await sleep(i ? 5 : 320); }      // 창의 시계는 1분에 한 번 돌까 말까, 소리는 1초마다
  P.hide(false); await P.ticks();
  check("only the page's clock is slow, sound keeps coming: nothing is taken out, nothing is said", P.time() === "04:05" && P.toasts.length === 0, [P.time(), P.toasts]);
  P.gone(5); await P.ticks(); m.mr.give("."); await P.ticks(); check("five seconds late is still nothing", P.time() === "04:10" && P.toasts.length === 0, [P.time(), P.toasts]);
  P.gone(20, 20); await P.ticks(); check("the page was held up (a question of the browser) while the sound went on: the timer goes on", P.time() === "04:30", P.time());
  m.mr.give("."); P.run(1); await P.ticks(); check("and nothing is said", P.time() === "04:31" && P.toasts.length === 0, [P.time(), P.toasts]);
  P.gone(200, 80); m.mr.give("."); await P.ticks(); check("held up and then asleep: only the part without sound is taken out", P.time() === "05:51" && P.lost().join() === "화면이 꺼져 있던 2분 동안은 녹음되지 않았을 수 있어요.", [P.time(), P.toasts]);
  P.toasts.length = 0; for (let i = 0; i < 3; i++) { P.gone(4, 4); await P.ticks(); }      // 창은 깨어 있는데 녹음기가 소리를 내놓지 않는다 (15초가 되면 마친다: 아래 7)
  check("the page is awake but no sound comes: the timer waits", P.time() === "05:52" && P.toasts.length === 0, [P.time(), P.toasts]);
  m.mr.give("."); await P.ticks(); check("and it says so without blaming the screen", P.time() === "05:52" && P.toasts.join() === "11초 동안은 녹음되지 않았을 수 있어요.", [P.time(), P.toasts]);
  m.skew += 3000; m.mr.ondataavailable({ data: new P.w.Blob([]) }); m.skew += 3000; m.mr.ondataavailable({ data: new P.w.Blob([]) }); m.skew += 3000; m.mr.give("."); await P.ticks();
  check("a recorder that is there but has nothing yet counts as there", P.time() === "06:01" && P.toasts.length === 1, [P.time(), P.toasts]);
  await P.leave(); await P.begin(); P.gone(60); await P.ticks();
  check("a recorder that never gave any sound is not judged", P.time() === "01:00" && P.toasts.length === 0, [P.time(), P.toasts]);

  // ================================================================ 4. 늦은 onstop
  await P.leave(); m.lag = 250; await P.begin(); P.run(2, "버림;"); const gone = m.mr; await P.leave();
  await P.begin(); const next = m.mr; P.run(2, "새것;"); check("given up, and a new one started right away", gone !== next && next.state === "recording" && gone.sent.join("") === "버림;버림;");
  await sleep(400); check("the late end of the old one leaves the new one alone", gone.sent.length === 3 && next.state === "recording" && !P.$("btn-rec-stop").disabled && msg(P) === "" && !P.vis("rec-save") && P.vis("view-recorder") && P.time() === "00:02", [msg(P), P.time()]);
  gone.onerror({}); gone.onstop(); await sleep(50); check("nor does anything else from it", next.state === "recording" && !P.$("btn-rec-stop").disabled && P.toasts.length === 0);
  P.run(1, "새것;"); P.$("btn-rec-stop").click(); check("the new one ends with its own sound", await P.over() && P.body === "새것;새것;새것;끝;", P.body);
  // 녹음기가 멈췄고 onstop 은 마친 뒤에야 왔다
  m.lag = 10; await P.begin(); P.run(1, "앞;"); const slow = m.mr; slow.state = "inactive"; slow.onerror({}); await P.over(); const body = P.body;
  await P.begin(); P.run(2, "뒤;"); slow.give("늦은 조각;"); slow.onstop(); await P.ticks();
  check("an end that comes after the recording was already finished is ignored too", body === "앞;" && m.mr.state === "recording" && !P.$("btn-rec-stop").disabled && P.time() === "00:02", [body, P.time()]);
  P.$("btn-rec-stop").click(); check("and its sound does not get into the new one", await P.over() && P.body === "뒤;뒤;끝;", P.body);

  // ================================================================ 5. 처음부터 끊겨 있는 마이크: mute 가 오지 않는다
  m.muted = true; await P.begin(); P.run(1);
  check("muted from the start: said, the recording goes on", msg(P) === QUIET && m.mr.state === "recording" && P.toasts.length === 0, msg(P));
  m.muted = m.mic.muted = false; m.mic.fire("unmute"); check("muted from the start, then back: gone, and said", msg(P) === "" && P.toasts.join() === BACK, [msg(P), P.toasts]);
  await P.leave(); await P.begin(); P.run(1); check("not muted at first: nothing", msg(P) === ""); m.mic.muted = true;
  check("muted a moment later without an event: seen a second after the start", await until(() => msg(P) === QUIET, 2500), msg(P));
  await P.leave(); await P.begin(); const early = m.mic; await P.leave(); early.muted = true; await P.begin(); P.run(1); await sleep(1200);
  check("given up in the first second: the second look says nothing in the next one", msg(P) === "" && m.mr.state === "recording", msg(P)); await P.leave();
  m.muted = true; P.w.sorigul.openRecorder(); P.radio("rec-src", "screen"); await P.begin(); await sleep(1200); check("screen only: a muted tab is ordinary", msg(P) === "", msg(P)); await P.leave();
  P.w.sorigul.openRecorder(); P.radio("rec-src", "both"); await P.begin(); check("mixed: the microphone is looked at", msg(P) === QUIET, msg(P)); await P.leave();
  m.muted = false; P.w.sorigul.openRecorder(); P.radio("rec-src", "mic");

  // ================================================================ 6. 마이크는 열려 있는데 소리가 전혀 없다
  await P.begin(); m.peak = 0; await P.listen(14); check("nothing at all for 14 seconds: not yet a word", msg(P) === "", msg(P));
  await P.listen(3); check("for 15 seconds: said once, the recording goes on", msg(P) === FLAT && m.mr.state === "recording" && P.toasts.length === 0 && !P.$("btn-rec-stop").disabled, msg(P));
  await P.listen(20); check("and stays while there is nothing", msg(P) === FLAT);
  m.peak = -1; await P.listen(1); check("the faintest sound: gone at once, without a toast", msg(P) === "" && !P.vis("rec-msg") && P.toasts.length === 0, [msg(P), P.toasts]);
  m.peak = 0; await P.listen(10); m.peak = 1; await P.listen(1); m.peak = 0; await P.listen(13); check("only 15 seconds in a row count", msg(P) === "", msg(P)); await P.listen(4); check("and then it is said again", msg(P) === FLAT);
  m.peak = 5; await P.listen(1);
  for (const quiet of [-1, 1, 2]) { m.peak = quiet; await P.listen(30); check("a quiet room (" + quiet + " of 128) is not nothing", msg(P) === "", msg(P)); }
  // 멈춘 동안, 가려진 동안, 보지 못한 동안, 오디오 처리기가 쉬는 동안
  m.peak = 0; await P.listen(10); P.$("btn-rec-pause").click(); await P.listen(40, null); check("paused: not judged", msg(P) === "", msg(P));
  P.$("btn-rec-pause").click(); await P.listen(13); check("going on: counted from the start", msg(P) === "", msg(P)); await P.listen(4); check("and said", msg(P) === FLAT);
  P.$("btn-rec-pause").click(); await P.listen(2, null); check("paused while it is shown: stays", msg(P) === FLAT); m.peak = 4; await P.listen(1, null); check("sound while paused: gone", msg(P) === ""); P.$("btn-rec-pause").click();
  m.peak = 0; await P.listen(10); P.hide(true); await P.listen(40); check("hidden: not judged", msg(P) === "", msg(P)); P.hide(false); await P.listen(13); check("seen again: counted from the start", msg(P) === "", msg(P)); await P.listen(4); check("and said then", msg(P) === FLAT);
  m.peak = 3; await P.listen(1); m.peak = 0; await P.listen(1); P.run(60); await P.listen(1); check("nobody looked for a minute: that minute does not count", msg(P) === "", msg(P)); await P.listen(16); check("only what was seen does", msg(P) === FLAT);
  m.peak = 3; await P.listen(1); m.peak = 0; m.state = "suspended"; await P.listen(30); check("the audio processor is resting: not judged", msg(P) === "", msg(P)); m.state = ""; await P.listen(16); check("and judged when it runs", msg(P) === FLAT);
  // 다른 알림과 함께
  m.mic.fire("mute"); check("then muted: that is shown instead", msg(P) === QUIET); await P.listen(30); check("muted: nothing else is said about it", msg(P) === QUIET);
  m.mic.fire("unmute"); check("back: not told at once that nothing comes", msg(P) === "" && P.toasts.join() === BACK, [msg(P), P.toasts]); await P.listen(16); check("still nothing 15 seconds later: told", msg(P) === FLAT);
  m.bad = true; for (let i = 0; i < 24; i++) { await P.listen(1); await sleep(20); } check("saving fails too: this one stays", msg(P) === FLAT, msg(P));
  m.peak = 3; await P.listen(1); check("sound comes: now that it is not saved", msg(P) === UNSAVED, msg(P)); P.parts.length = 0; m.bad = false; P.run(4); await until(() => msg(P) === "", 3000);
  check("saved again: nothing left to say", msg(P) === "", msg(P));
  m.peak = 0; await P.listen(16); check("shown when it ends", msg(P) === FLAT); P.$("btn-rec-stop").click(); check("ended: transcribed, no line left", await P.over() && msg(P) === "", msg(P));
  await P.begin(); await P.listen(2); check("the next one starts without the line", msg(P) === "", msg(P)); await P.leave();
  P.w.sorigul.openRecorder(); P.radio("rec-src", "screen"); await P.begin(); await P.listen(40); check("screen only: a silent tab is ordinary", msg(P) === "" && m.mr.state === "recording", msg(P)); await P.leave();
  P.w.sorigul.openRecorder(); P.radio("rec-src", "both"); await P.begin(); await P.listen(16); check("mixed: neither the microphone nor the tab: said", msg(P) === FLAT, msg(P)); await P.leave();
  m.peak = 3; P.w.sorigul.openRecorder(); P.radio("rec-src", "mic");

  // ================================================================ 7. 녹음기가 아무 말 없이 멈췄다
  const on = () => m.mr.state === "recording" && !P.$("btn-rec-stop").disabled && P.vis("view-recorder");
  await P.begin(); P.run(10, "앞;"); await P.silent(12); check("no sound for 12 seconds: still recording", on() && P.toasts.length === 0, P.toasts);
  await P.silent(6); check("for 15 seconds with the page awake: ended", m.mr.state === "inactive");
  check("and transcribed, all there was", await P.over() && P.body === "앞;".repeat(10) + "끝;", P.body);
  check("and says so, not that a part is missing", P.toasts.filter(t => t === DEAD).length === 1 && P.lost().length === 0, P.toasts);
  m.dumb = true; await P.begin(); P.run(3, "말없음;"); await P.silent(18); check("it does not even say that it stopped: the timer stands at the last sound", P.time() === "00:04", P.time());
  check("and what there was is transcribed all the same", await P.over() && P.body === "말없음;".repeat(3) && P.toasts.includes(DEAD), [P.body, P.toasts]);
  await P.begin(); P.run(2, "꺼짐;"); m.mr.state = "inactive"; await P.silent(18); check("it is off already: the same", await P.over() && P.body === "꺼짐;꺼짐;" && P.toasts.includes(DEAD), [P.body, P.toasts]); m.dumb = false;
  // 잠든 것과 가려서
  await P.begin(); P.gone(5); await P.silent(60); check("before the first sound: not judged", on() && P.toasts.length === 0, P.toasts);
  P.run(5); await sleep(80); P.gone(300); await P.ticks(); check("asleep for five minutes: still recording", on() && P.toasts.length === 0, P.toasts);
  await P.silent(12); check("awake again, no sound yet: it gets its 15 seconds", on(), P.toasts);
  m.mr.give("."); await P.ticks(); check("sound again: goes on, and the gap is told as before", on() && P.toasts.length === 1 && P.lost().length === 1 && /^화면이 꺼져 있던 5분 동안은/.test(P.toasts[0]), P.toasts);
  P.toasts.length = 0; for (let i = 0; i < 8; i++) { P.gone(10); await P.ticks(); } check("a page that sleeps again and again: not judged", on() && P.toasts.length === 0, P.toasts); m.mr.give("."); P.toasts.length = 0;
  P.$("btn-rec-pause").click(); await P.silent(60); check("paused: not judged", m.mr.state === "paused" && P.toasts.length === 0, P.toasts); P.$("btn-rec-pause").click(); await P.silent(12); check("going on: counted from there", on()); m.mr.give("."); P.toasts.length = 0;
  m.mic.fire("mute"); await P.silent(60); check("the microphone is muted (a call): goes on waiting", on() && msg(P) === QUIET, P.toasts);
  m.mic.fire("unmute"); await P.silent(12); check("back: counted from there", on()); m.mr.give("."); await P.ticks(); check("and it goes on", on() && !P.toasts.includes(DEAD), P.toasts);
  for (let i = 0; i < 20; i++) { m.mr.ondataavailable({ data: new P.w.Blob([]) }); await P.silent(3); } check("a recorder that answers with nothing in it is there", on() && !P.toasts.includes(DEAD), P.toasts);
  P.run(1, "잠들기 전;"); await sleep(80); P.gone(300); await P.ticks(); const at = P.time(); await P.silent(18); check("asleep, and the recorder does not come back within 15 seconds: ended there", m.mr.state === "inactive" && P.time() === at && await P.over() && P.body.endsWith("잠들기 전;끝;") && P.toasts.includes(DEAD) && P.toasts[P.toasts.length - 1] === DEAD, [P.time(), at, P.toasts]);
  // 화면 소리만: 조용한 탭은 소리를 내놓지 않을 수 있다. 멈춘 것도 끊긴 것도 아니다
  P.w.sorigul.openRecorder(); P.radio("rec-src", "screen"); await P.begin(); P.run(5, "탭;"); await P.ticks(); check("screen only: five seconds in", P.time() === "00:05", P.time());
  await P.silent(60); check("screen only: a tab that gives nothing for a minute is not ended", on() && P.toasts.length === 0, P.toasts);
  check("and the minute counts as recorded", /^01:0[4-6]$/.test(P.time()), P.time());
  m.mr.give("탭;"); await P.ticks(); check("sound again: nothing is said to be missing", on() && P.lost().length === 0 && /^01:0[4-6]$/.test(P.time()), [P.time(), P.toasts]);
  await P.silent(30); P.gone(300); await P.ticks(); await P.silent(6); check("screen only, asleep for five minutes after a quiet half minute: still recording", on() && !P.toasts.includes(DEAD), P.toasts);
  m.mr.give("탭;"); await P.ticks(); check("and only the sleep is taken out and told", P.lost().length === 1 && /^화면이 꺼져 있던 5분 동안은/.test(P.lost()[0]) && /^01:4[0-4]$/.test(P.time()), [P.time(), P.toasts]);
  P.$("btn-rec-stop").click(); check("ended by hand: all of it is transcribed", await P.over() && P.body === "탭;".repeat(7) + "끝;", P.body);
  P.w.sorigul.openRecorder(); P.radio("rec-src", "mic");
  P.close();

  // ================================================================ 8. 녹음기가 시작하지 못했다
  P = await open("ok"); m = P.m;
  const shut = () => m.tracks.every(t => t.stopped) && m.ctxs.every(c => c.closed) && P.held() === 0;
  for (const [src, err] of [["mic", "NotSupportedError"], ["both", "InvalidStateError"], ["screen", "SecurityError"]]) {
    P.w.sorigul.openRecorder(); if (src !== "mic") P.radio("rec-src", src); m.broken = err; m.tracks.length = m.ctxs.length = 0; P.parts.length = 0;
    P.$("btn-rec-start").click(); await until(() => P.vis("rec-msg"), 2000); await sleep(50);
    check("cannot start (" + src + "): says so, and is ready again", msg(P) === CANT && P.vis("btn-rec-start") && !P.$("btn-rec-start").disabled && P.$("btn-rec-stop").disabled && P.$("btn-rec-pause").disabled && P.time() === "00:00", msg(P));
    check("cannot start (" + src + "): nothing is left open", m.tracks.length > 0 && shut(), [m.tracks.map(t => t.stopped), m.ctxs.map(c => c.closed), P.held()]);
    m.skew += 30000; await sleep(1300); check("cannot start (" + src + "): nothing is put by", P.parts.length === 0 && (await S.get("/api/rec/left")).recs.length === 0, P.parts);
    P.w.sorigul.home(); check("cannot start (" + src + "): leaving does not ask about a recording", P.vis("view-home") && P.st.confirms.length === 0, P.st.confirms);
  }
  m.broken = ""; P.w.sorigul.openRecorder(); P.radio("rec-src", "mic"); m.broken = "UnknownError"; P.$("btn-rec-start").click(); await until(() => msg(P) === CANT, 2000);
  m.broken = ""; P.$("btn-rec-start").click(); check("a second try on the same page works", await until(() => !P.$("btn-rec-stop").disabled && msg(P) === "", 3000) && m.mr.state === "recording", msg(P));
  P.run(2, "이번엔;"); m.refuse = true; P.$("btn-rec-stop").click(); check("(refused by the server: the sound waits on the page)", await until(() => P.vis("rec-save"), 4000), msg(P));
  for (const [name, off, say] of [["the recorder does not start", () => { m.broken = "UnknownError"; }, t => t === CANT + " " + WAITS], ["the microphone is not allowed", () => { m.deny = true; }, t => /^마이크를 쓸 수 없다고 나왔어요/.test(t) && t.endsWith(WAITS)]]) {
    off(); P.$("btn-rec-start").click(); check("a new one that cannot start (" + name + "): said, and the one still waiting keeps its row right there", await until(() => say(msg(P)), 2000) && P.vis("rec-save") && P.vis("btn-rec-retry") && P.vis("btn-rec-download") && !P.$("btn-rec-start").disabled, [msg(P), P.vis("rec-save")]); m.broken = ""; m.deny = false;
  }
  m.refuse = false; P.w.sorigul.openRecorder();
  check("a new one that cannot start does not cost the one still waiting", P.vis("rec-save") && /아직 받아쓰지 않은 녹음이 있어요/.test(msg(P)), msg(P));
  P.$("btn-rec-retry").click(); check("which is transcribed", await P.over() && P.body === "이번엔;이번엔;끝;", P.body);

  // ================================================================ 9. 가려진 동안의 알림
  const showing = () => P.$("toast").classList.contains("show") ? P.text("toast-text") : "", slow_ = P.w.setTimeout; P.w.setTimeout = (f, ms, ...a) => slow_(f, ms === 2600 ? 260 : ms, ...a);      // 알림을 빨리 넘긴다
  await until(() => !showing(), 9000); await P.begin(); P.run(3, "가려짐;"); P.hide(true); m.mic.fire("ended"); check("ended while hidden: transcribed", await P.over() && P.body === "가려짐;".repeat(3) + "끝;", P.body);
  await sleep(400); check("ended while hidden: not said to nobody", showing() === "" && !P.toasts.includes(UNPLUGGED), P.toasts);
  P.hide(false); check("said when the page is seen again", await until(() => showing() === UNPLUGGED, 1000), P.toasts); check("and goes like any other", await until(() => showing() === "", 2000));
  P.hide(true); P.hide(false); await sleep(100); check("and does not come again", showing() === "" && P.toasts.filter(t => t === UNPLUGGED).length === 1, P.toasts);
  const { recMenu } = require("./kit.js"), star = () => recMenu(P.d, "rec-star").click(), STAR = "중요 표시를 했어요.", UNSTAR = "중요 표시를 껐어요.", COPIED = "복사했어요. 원하는 곳에 붙여 넣으세요.";
  P.toasts.length = 0; star(); check("seen: at once, as always", showing() === STAR); star(); check("seen: the next one takes its place at once", showing() === UNSTAR && P.toasts.length === 2); check("seen: gone after its time", await until(() => showing() === "", 2000)); await sleep(400); check("seen: nothing comes back", P.toasts.length === 2, P.toasts);
  P.hide(true); P.toasts.length = 0; star(); star(); P.$("btn-copy").click(); P.$("btn-copy").click(); recMenu(P.d, "rec-delete").click(); await until(() => P.vis("view-records"), 3000); check("hidden: five of them, none shown", showing() === "" && P.toasts.length === 0, P.toasts);
  P.hide(false); await until(() => P.toasts.length === 3, 4000); check("seen again: the newest three, in order, each once", P.toasts[0] === UNSTAR && P.toasts[1] === COPIED && /기록을 휴지통으로 옮겼어요/.test(P.toasts[2]) && P.toasts.length === 3, P.toasts);
  const many = async () => (await S.get("/api/records")).records.length, had = await many(); P.$("toast-btn").click(); check("its button still works: the record is back", await until(async () => await many() === had + 1, 3000), had);
  await until(() => /되살렸어요/.test(showing()), 2000); await until(() => showing() === "", 3000);
  await P.begin(); P.run(1); P.hide(true); m.mic.fire("mute"); m.mic.fire("unmute"); P.hide(false); await until(() => showing() === BACK, 1000); P.toasts.length = 0; P.gone(100); m.mr.give(".");
  check("a new one while a kept one is shown: at once", /녹음되지 않았을 수/.test(showing()), showing()); check("and the kept one is shown again after it", await until(() => showing() === BACK, 2000) && P.toasts.length === 2, P.toasts);
  await until(() => showing() === "", 2000); P.hide(true); P.gone(100); m.mr.give("."); m.mic.fire("ended"); await sleep(150); P.toasts.length = 0; P.hide(false); await until(() => P.toasts.length === 2, 3000);
  check("a gap and an end while hidden: both are said, one after the other", P.toasts.length === 2 && /녹음되지 않았을 수/.test(P.toasts[0]) && P.toasts[1] === UNPLUGGED, P.toasts); P.w.setTimeout = slow_; await P.over();
  P.close();

  // ================================================================ 10. 끝내기를 눌렀는데 녹음기가 멈췄다고 하지 않는다
  P = await open(); m = P.m; const off = id => P.$(id).disabled, sends = () => P.st.starts.length;
  m.dumb = true; await P.begin(); P.run(3, "답없음;"); await sleep(80); P.$("btn-rec-mark").click(); let n0 = sends(); P.$("btn-rec-stop").click(); await P.ticks();
  check("stop, no answer from the recorder: the buttons stay off while it waits", ["btn-rec-stop", "btn-rec-pause", "btn-rec-mark"].every(off) && P.vis("view-recorder") && P.$("btn-rec-pause").textContent === "잠깐 멈춤" && sends() === n0, ["btn-rec-stop", "btn-rec-pause", "btn-rec-mark"].map(off));
  m.skew += 2000; P.d.dispatchEvent(new P.w.KeyboardEvent("keydown", { code: "KeyB", key: "b", ctrlKey: true })); await P.ticks(); check("and the timer and the bookmarks stand still", P.time() === "00:03" && P.text("rec-marks-text") === "책갈피 1개 · 마지막 00:03", [P.time(), P.text("rec-marks-text")]);
  check("then it goes on with what there is", await until(() => sends() === n0 + 1, 6000) && P.body === "답없음;".repeat(3), P.body);
  const mute_ = m.mr; mute_.give("늦은 것;"); mute_.onstop(); check("an answer that comes after all changes nothing", await P.over() && sends() === n0 + 1 && P.body === "답없음;".repeat(3) && P.toasts.length === 0, [sends() - n0, P.body, P.toasts]);
  m.dumb = false; m.lag = 1500; await P.begin(); P.run(2, "느림;"); n0 = sends(); P.$("btn-rec-stop").click(); check("a slow answer: waited for, its last piece is in", await until(() => sends() === n0 + 1, 3000) && P.body === "느림;느림;끝;", P.body);
  await sleep(2600); check("and finished once", sends() === n0 + 1 && await P.over()); m.lag = 10;
  m.dumb = true; await P.begin(); P.run(2, "뽑힘;"); m.mic.fire("ended"); m.mic.fire("ended"); check("unplugged, no answer from the recorder: the same, and why", await until(() => P.toasts.includes(UNPLUGGED), 6000) && await P.over() && P.body === "뽑힘;뽑힘;", [P.body, P.toasts]);
  await P.begin(); P.run(2, "버림;"); n0 = sends(); P.$("btn-rec-stop").click(); await P.leave(); await P.begin(); P.run(1, "새것;"); await sleep(3600);
  check("stopped without an answer and then given up: nothing is sent, the next recording is left alone", sends() === n0 && m.mr.state === "recording" && !off("btn-rec-stop") && P.time() === "00:01", [sends() - n0, P.time()]); m.dumb = false; await P.leave();
  // 끝내라고 하지 않았는데 onstop 만 왔다
  for (const [name, state, why] of [["by itself", "live", DEAD], ["because the microphone is gone", "ended", UNPLUGGED]]) {
    await P.begin(); P.run(12, "혼자;"); await sleep(80); m.mic.readyState = state; m.mr.state = "inactive"; m.mr.onstop();
    check("the recorder stops " + name + ": says so, with the right length", await until(() => P.toasts.includes(why), 2000) && P.time() === "00:12" && await until(() => P.parts[P.parts.length - 1] === 12, 2000) && await P.over() && P.body === "혼자;".repeat(12), [P.toasts, P.time(), P.parts]);
  }

  await until(() => !P.$("toast").classList.contains("show"), 9000);

  // ================================================================ 11. 마이크와 화면 소리를 섞는 처리기가 쉰다
  const both = () => { P.w.sorigul.openRecorder(); P.radio("rec-src", "both"); }, going = () => m.mr.state === "recording" && !off("btn-rec-stop") && P.vis("view-recorder");
  both(); m.state = "suspended"; m.woke = 0; await P.begin(); check("mixer asleep at the start: woken at once", m.woke > 0, m.woke);
  await P.silent(3, 1); check("mixer asleep for three seconds: not yet a word", msg(P) === "", msg(P)); await P.silent(3, 1);
  check("still asleep: said, and it goes on waiting", msg(P) === REST && going() && P.toasts.length === 0, msg(P)); await P.silent(60);
  check("nothing was recorded yet: the timer stands at zero", P.time() === "00:00" && going() && msg(P) === REST, [P.time(), msg(P)]);
  let w0 = m.woke; P.d.body.click(); P.d.dispatchEvent(new P.w.KeyboardEvent("keydown", { key: "Shift" })); check("a press or a key: tried again", m.woke === w0 + 2, m.woke - w0); await sleep(30); check("refused: the line stays", msg(P) === REST);
  m.wakes = true; P.d.body.click(); await P.ticks(); check("and once it runs the line goes", msg(P) === "" && m.state === "" && going(), msg(P)); P.run(5); await P.ticks(); check("and the time goes from there", P.time() === "00:05" && P.toasts.length === 0, [P.time(), P.toasts]);
  m.wakes = false; m.state = "interrupted"; w0 = m.woke; m.ctxs[m.ctxs.length - 1].ls.forEach(f => f({})); check("it stops in the middle: woken at once", m.woke === w0 + 1, m.woke - w0);
  await P.silent(6, 1); check("in the middle: said", msg(P) === REST, msg(P)); await P.silent(60); check("a minute without a sound because of that is not a dead recorder", going() && msg(P) === REST && !P.toasts.includes(DEAD), [msg(P), P.toasts]);
  m.mic.fire("mute"); check("a muted microphone as well: nothing at all comes in, so this one stays", msg(P) === REST); m.mic.fire("unmute"); P.toasts.length = 0;
  w0 = m.woke; m.wakes = true; P.hide(true); check("hidden: not tried", m.woke === w0); P.hide(false); await P.ticks(); check("seen again: woken, and the line goes", m.woke === w0 + 1 && msg(P) === "", [m.woke - w0, msg(P)]);
  m.mr.give("."); await P.ticks(); check("and what is missing is said", going() && P.lost().length === 1, P.toasts); P.run(2); m.wakes = false;
  P.$("btn-rec-pause").click(); m.state = "suspended"; await P.silent(20, 2); check("paused: not judged", msg(P) === "", msg(P)); w0 = m.woke; P.$("btn-rec-pause").click(); check("going on: woken", m.woke > w0); await P.silent(6, 1); check("and said if it does not", msg(P) === REST);
  P.toasts.length = 0; P.gone(300); m.state = ""; await P.ticks(); check("runs again: gone", msg(P) === "", msg(P)); m.state = "suspended"; await P.silent(2, 1); P.gone(300); await P.ticks(); check("asleep with the page: gets its seconds after waking", msg(P) === "", msg(P)); m.state = ""; m.mr.give(".");
  m.dumb = false; P.$("btn-rec-stop").click(); check("ended: transcribed", await P.over() && msg(P) === "");
  P.w.sorigul.openRecorder(); P.radio("rec-src", "mic"); m.state = "suspended"; w0 = m.woke; await P.begin(); await P.listen(8); await P.ticks(); check("microphone only: the recording does not need it, woken without a word", m.woke > w0 && msg(P) === "" && P.time() === "00:08", [m.woke - w0, msg(P), P.time()]); m.state = ""; await P.leave();

  // ================================================================ 12. 섞을 때 화면 소리에 가려진 죽은 마이크
  both(); await P.begin(); m.peak = 40; m.own = 0; await P.listen(14); check("mixed, the tab plays, nothing from the microphone for 14 seconds: not yet a word", msg(P) === "", msg(P));
  await P.listen(3); check("for 15 seconds: said, the recording goes on", msg(P) === FLAT && going() && P.toasts.length === 0, msg(P)); check("the bar shows the sound of both", parseInt(P.$("rec-level").style.width, 10) === 50, P.$("rec-level").style.width);
  m.own = -1; await P.listen(1); check("the faintest sound from it: gone", msg(P) === "", msg(P)); m.own = 3; m.peak = 3; await P.listen(30); check("a silent tab next to a quiet room is ordinary", msg(P) === "", msg(P));
  await P.leave(); P.w.sorigul.openRecorder(); P.radio("rec-src", "mic"); m.own = undefined; m.peak = 3;

  // ================================================================ 13. 녹음이 끝난 까닭을 다른 알림이 덮지 않는다
  P.w.localStorage.setItem("sorigul.newOptions", JSON.stringify({ folder: "없는 폴더" })); const NOTE = "‘없는 폴더’ 폴더가 없어서 폴더 없이 넣어요.", now_ = () => P.$("toast").classList.contains("show") ? P.text("toast-text") : "";
  await until(() => !now_(), 9000); await P.begin(); P.run(2); m.mic.fire("ended"); await until(() => sends() && now_() !== "", 2000); await sleep(400);
  check("ended, and something to say about the settings: why it ended comes first", now_() === UNPLUGGED && P.toasts.join("|") === UNPLUGGED, P.toasts);
  check("and the other one after it", await until(() => now_() === NOTE, 4000) && P.toasts.join("|") === UNPLUGGED + "|" + NOTE, P.toasts); await P.over();
  await until(() => !now_(), 9000); await P.begin(); P.run(2); P.gone(120); m.mic.fire("ended"); await until(() => P.toasts.includes(NOTE), 9000);
  check("a gap just before the end: all three are said, none is lost", P.toasts.lastIndexOf(UNPLUGGED) < P.toasts.map(t => /녹음되지 않았을 수/.test(t)).lastIndexOf(true) && P.toasts[P.toasts.length - 1] === NOTE && P.toasts.filter(t => t === UNPLUGGED).length === 1, P.toasts); await P.over();
  await until(() => !now_(), 9000); await P.begin(); P.run(2); P.$("btn-rec-stop").click(); check("ended by hand: only the settings, at once", await until(() => now_() === NOTE, 2000) && P.toasts.join() === NOTE, P.toasts); await P.over();
  P.w.localStorage.removeItem("sorigul.newOptions"); await until(() => !now_(), 9000); const quick = P.w.setTimeout; P.w.setTimeout = (f, ms, ...a) => quick(f, ms === 2600 ? 9000 : ms, ...a);      // 받아쓴 기록이 열릴 때까지 보이게
  await P.begin(); P.run(1); m.mic.fire("ended"); await P.over(); P.w.setTimeout = (f, ms, ...a) => quick(f, ms === 2600 ? 260 : ms, ...a); star();
  check("another one in the middle of it: at once, and why it ended comes back after it", now_() === STAR && await until(() => now_() === UNPLUGGED, 2000) && P.toasts.join("|") === [UNPLUGGED, STAR, UNPLUGGED].join("|"), P.toasts);
  P.close();
  S.end();
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); process.exit(1); });
