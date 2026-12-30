// 녹음이 조용히 멈추거나 비지 않게 하는 것들의 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1): 녹음하는 동안 화면을 켜 두는지, 마이크가 조용해지면 알리고 돌아오면 거두는지
// (저장하지 못한다는 알림과 겹칠 때도), 창이 잠들었던 동안을 시간에서 빼고 한 번 알리는지, 버린 녹음의 늦은 onstop 이 새 녹음을 끝내지 않는지.
// 마이크·화면 공유·녹음기·오디오 처리기·화면 켜 두기·시계(건너뛰기)는 모두 흉내 낸 것이다. 시험에 쓰는 이름과 글은 지어낸 것이다.
// 쓰는 법: node uitest/run_steady.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-steady)
const { sleep, until, wav, check, start } = require("./kit.js");
const GOOD = wav(8);
const QUIET = "마이크 소리가 들어오지 않고 있어요. 전화나 다른 앱이 마이크를 쓰고 있는지 확인해 주세요.", BACK = "마이크 소리가 다시 들어와요.";
const UNSAVED = "녹음을 저장해 두지 못하고 있어요. 녹음은 계속되지만, 창이 닫히면 사라질 수 있어요.";

(async () => {
  const S = await start("run-steady", {}, false);

  // 화면 하나. m: 흉내 낸 매체, lock: 화면 켜 두기를 어떻게 할지 ("ok", "refuse", "throw", "late", 없으면 기능 자체가 없다)
  async function open(lock) {
    const P = await S.open({ yes: true, sound: () => GOOD }), w = P.w, m = P.m = { skew: 0, sent: [], locks: [], lag: 10, lock, sound: 0, mrs: [], bad: false }, real = w.fetch, at = Date.now();
    w.Date.now = () => at + m.skew;      // 시계는 시험이 옮길 때만 간다
    P.parts = [];
    w.fetch = async (u, p) => {
      const url = new URL(u, S.base);
      if (url.pathname === "/api/rec/part") { if (m.bad) throw new TypeError("Failed to fetch"); P.parts.push(Number(url.searchParams.get("sec"))); }
      if (url.pathname === "/api/start") P.body = await new Promise(r => { const f = new w.FileReader(); f.onload = () => r(Buffer.from(f.result).toString()); f.readAsArrayBuffer(p.body); });
      return real(u, p);
    };
    const track = kind => { const ls = {}; return { kind, stop() {}, addEventListener(t, f) { (ls[t] = ls[t] || []).push(f); }, fire(t) { (ls[t] || []).forEach(f => f({ type: t })); } }; };
    const stream = t => ({ getTracks: () => [t], getAudioTracks: () => [t], getVideoTracks: () => [], removeTrack() {} });
    Object.defineProperty(w.navigator, "mediaDevices", { configurable: true, value: { enumerateDevices: async () => [], addEventListener() {},
      getUserMedia: async () => stream(m.mic = track("audio")), getDisplayMedia: async () => stream(m.shared = track("audio")) } });
    if (lock) Object.defineProperty(w.navigator, "wakeLock", { configurable: true, value: { request(kind) {
      const l = { kind, released: false, async release() { this.released = true; } }; m.locks.push(l);
      if (m.lock === "throw") throw new TypeError("not here");
      if (m.lock === "refuse") return Promise.reject(Object.assign(new Error("no"), { name: "NotAllowedError" }));
      return m.lock === "late" ? new Promise(r => { m.grant = () => r(l); }) : Promise.resolve(l);
    } } });
    w.AudioContext = class {      // sound: 오디오 처리기의 시계가 간 만큼(초). 창이 잠들면 함께 멈춘다
      get currentTime() { return m.sound; }
      createMediaStreamSource() { return { connect() {} }; } createAnalyser() { return { connect() {}, getByteTimeDomainData(b) { b.fill(128); } }; }
      createMediaStreamDestination() { return { stream: stream(track("audio")) }; } close() { return Promise.resolve(); }
    };
    w.MediaRecorder = class {
      constructor() { this.state = "inactive"; this.sent = []; m.mr = this; m.mrs.push(this); }
      static isTypeSupported() { return true; }
      start() { this.state = "recording"; } pause() { this.state = "paused"; } resume() { this.state = "recording"; } requestData() {}
      give(text) { this.sent.push(text); this.ondataavailable({ data: new w.Blob([text]) }); }
      stop() { this.state = "inactive"; setTimeout(() => { if (!m.empty) this.give("끝;"); this.onstop(); }, m.lag); }
    };
    P.toasts = []; const say = Object.getOwnPropertyDescriptor(w.Node.prototype, "textContent");
    Object.defineProperty(P.$("toast-text"), "textContent", { get() { return say.get.call(this); }, set(t) { P.toasts.push(t); say.set.call(this, t); } });
    P.begin = async () => { m.sound = 0; P.toasts.length = 0; P.parts.length = 0; const n = m.mrs.length; w.sorigul.openRecorder(); P.$("btn-rec-start").click(); return until(() => m.mrs.length > n && !P.$("btn-rec-stop").disabled, 3000); };
    P.run = (sec, text) => { for (let i = 0; i < sec; i++) { m.skew += 1000; m.sound += 1; m.mr.give(text || "."); } };      // 소리가 1초마다 온다
    P.gone = (sec, heard) => { m.skew += sec * 1000; m.sound += heard || 0; };      // 창이 아무 일도 하지 못했다. heard: 그동안 오디오 처리기는 간 만큼
    P.ticks = () => sleep(320);      // 화면의 시계가 한 번은 돌게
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
    check("awake (" + how + "): recording as always, not a word", m.mr.state === "recording" && !P.vis("rec-msg") && P.toasts.length === 0 && !P.$("btn-rec-stop").disabled && P.time() === "00:02", [msg(P), P.toasts]);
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
  P.run(11); await until(() => P.text("rec-saved") === "31초까지 저장됨", 2000);
  check("frozen: the saved line and what is sent count recorded time", P.text("rec-saved") === "31초까지 저장됨" && P.time() === "00:32" && P.parts.every((x, i) => x <= 31 && (!i || x >= P.parts[i - 1])), [P.text("rec-saved"), P.parts]);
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
  P.toasts.length = 0; for (let i = 0; i < 4; i++) { P.gone(4, 4); await P.ticks(); }      // 창은 깨어 있는데 녹음기가 소리를 내놓지 않는다
  check("the page is awake but no sound comes: the timer waits", P.time() === "05:52" && P.toasts.length === 0, [P.time(), P.toasts]);
  m.mr.give("."); await P.ticks(); check("and it says so without blaming the screen", P.time() === "05:52" && P.toasts.join() === "15초 동안은 녹음되지 않았을 수 있어요.", [P.time(), P.toasts]);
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
  P.close();
  S.end();
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); process.exit(1); });
