// 지금 녹음하기 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1): 한 번 눌러 시작하기, 새 받아쓰기 창과 똑같은 것을 보내는지, 녹음 설정(따로 기억하기, 마이크 고르기),
// 쓸 수 없는 설정은 한 줄로 알리고 바꿔 쓰는지, 녹음하면서 꽂는 책갈피, 아직 받아쓰지 않은 녹음 지키기.
// 마이크와 MediaRecorder 는 흉내 낸 것이고, 보내는 소리는 시험용 파일로 바꾼다. 시험에 쓰는 이름은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_recorder.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-recorder*)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, tipText } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const PY = process.env.PY || ROOT + "/venv/bin/python";
const SHORT = fs.readFileSync(ROOT + "/t/short.mp3");      // 8초
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(40); } return false; };
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
// 가짜 Whisper 가 3초짜리 문장 셋마다 2.5초를 쉬는 30초짜리 소리: 문단은 0초, 11초, 23초에 시작한다
const WAV30 = (() => { const n = 240000, b = Buffer.alloc(44 + n, 128); b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40); for (let i = 44; i < b.length; i++) b[i] = i % 40 < 20 ? 150 : 106; return b; })();

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 500)));
};
const procs = [], errors = [];
process.on("exit", () => procs.forEach(p => { try { process.kill(p.pid, "SIGKILL"); } catch (e) {} }));

async function serve(name, env) {
  const WORK = ROOT + "/tmp-ui/" + name;
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true }); fs.mkdirSync(WORK + "/Sorigul/기록", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  const port = await freePort(), base = "http://127.0.0.1:" + port;
  procs.push(spawn(PY, ["-B", WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(port)],
    { env: Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:9", SORIGUL_FAKE_INSTALL_STEP: "0.02" }, env), stdio: "ignore" }));
  if (!await until(async () => (await fetch(base + "/api/ping")).ok, 20000)) { console.log("FAIL server did not start"); process.exit(1); }
  const post = (p, body) => fetch(base + p, { method: "POST", body: JSON.stringify(body) }).then(r => r.json());
  await post("/api/folders", { folders: ["회사", "우리 집"] });
  await post("/api/vocab", { words: ["달빛보드", "초록상사"] });
  await post("/api/settings", { summary_heads: ["정한 것", "남은 것"] });
  return { base, post, get: async p => (await fetch(base + p)).json() };
}

async function open(srv, keep) {
  // devices: 이 컴퓨터의 마이크 [id, 이름]. named: 마이크를 허용해서 이름을 볼 수 있는가. ids: 허용하기 전에 id 라도 보이는가
  const st = { skew: 0, starts: [], posts: [], gum: [], streams: [], mics: [["default", "기본값 - 책상 마이크"], ["m-desk", "책상 마이크"], ["m-head", "이어폰 마이크"]], named: false, ids: false, deny: false, slow: null, refuse: null, body: SHORT };
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e.stack || e))); vc.on("error", e => errors.push(String(e)));
  const dom = new JSDOM(await (await fetch(srv.base + "/")).text(), { url: srv.base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      const real = w.Date.now.bind(w.Date);
      w.Date.now = () => real() + st.skew;
      if (keep) Object.keys(keep).forEach(k => w.localStorage.setItem(k, keep[k]));
      w.fetch = (u, o = {}) => {
        const url = new URL(u, srv.base), opts = { method: o.method || "GET", headers: o.headers };
        if (typeof o.body === "string") opts.body = o.body;
        if (opts.method === "POST") st.posts.push([url.pathname, opts.body]);
        if (url.pathname === "/api/rec/part" && o.body) opts.body = Buffer.alloc(o.body.size, 7);      // 녹음하는 동안 맡아 두는 조각: 크기만 같게 (바이트는 run_rec_parts.js 가 본다)
        if (url.pathname === "/api/start") {
          st.starts.push(url.searchParams); opts.body = st.body;
          if (st.refuse) return Promise.resolve(new Response(JSON.stringify({ error: st.refuse }), { status: 409 }));
        }
        return fetch(url, opts);
      };
      answerSure(w, () => true);
      w.HTMLMediaElement.prototype.play = () => Promise.resolve(); w.HTMLMediaElement.prototype.pause = () => {}; w.HTMLMediaElement.prototype.load = () => {};
      const md = {
        getUserMedia(c) {
          st.gum.push(c.audio);
          const want = c.audio.deviceId && c.audio.deviceId.exact, err = n => Object.assign(new Error(n), { name: n });
          return Promise.resolve(st.slow).then(() => {
            if (st.deny) throw err("NotAllowedError");
            if (want && !st.mics.some(m => m[0] === want)) throw err("OverconstrainedError");
            st.named = true;
            const track = { stopped: false, stop() { this.stopped = true; } }, s = { id: want || "default", track, getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [] };
            st.streams.push(s); return s;
          });
        },
        enumerateDevices: () => Promise.resolve([{ kind: "videoinput", deviceId: "cam", label: "" }].concat(st.mics.map(m => ({ kind: "audioinput", deviceId: st.named || st.ids ? m[0] : "", label: st.named ? m[1] : "" })))),
        addEventListener(n, f) { st[n] = f; }
      };
      Object.defineProperty(w.navigator, "mediaDevices", { configurable: true, value: md });
      w.MediaRecorder = class {
        constructor(stream) { this.stream = stream; this.state = "inactive"; st.mr = this; }
        static isTypeSupported() { return true; }
        start() { this.state = "recording"; } pause() { this.state = "paused"; } resume() { this.state = "recording"; }
        stop() { this.state = "inactive"; setTimeout(() => { this.ondataavailable({ data: new w.Blob([new Uint8Array(300)]) }); this.onstop(); }, 10); }
      };
    } });
  await until(() => dom.window.sorigul, 3000);
  const w = dom.window, d = w.document, $ = id => d.getElementById(id);
  const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  const fire = (e, t) => e.dispatchEvent(new w.Event(t, { bubbles: true }));
  const P = { w, d, $, vis, st,
    set(id, v) { const e = $(id); if (e.type === "checkbox") e.checked = v; else e.value = v; fire(e, "change"); },
    quality(v) { const r = d.querySelector('input[name="quality"][value="' + v + '"]'); r.checked = true; fire(r, "change"); },
    key: (e, k, x) => e.dispatchEvent(new w.KeyboardEvent("keydown", Object.assign({ key: k, bubbles: true, cancelable: true }, x))),
    options: id => Array.from($(id).options).map(o => o.textContent),
    on: () => !!st.mr && st.mr.state === "recording" && !$("btn-rec-stop").disabled,
    home: async () => { w.sorigul.home(); await until(() => vis("view-home") && w.sorigul.queueState().running === null, 8000); },
    // 새 받아쓰기 창에서 받아쓴다. choose: 창을 연 뒤 고를 것 (없으면 기억해 둔 그대로). 보낸 요청을 돌려준다
    async upload(choose) {
      await P.home();
      const n = st.starts.length; st.mr = null;
      w.sorigul.openNew(new w.File([new Uint8Array(10)], "지어낸 회의.mp3"));
      if (choose) choose();
      $("btn-start").click();
      await until(() => vis("view-rec"), 20000);
      return st.starts[n];
    },
    // 홈의 칸을 한 번 눌러 녹음하고 끝낸다
    async record() {
      await P.home();
      const n = st.starts.length; st.mr = null;
      $("card-rec").click();
      await until(P.on, 3000);
      $("btn-rec-stop").click();
      await until(() => st.starts.length > n && vis("view-rec"), 20000);
      return st.starts[n];
    },
    close() { const k = Object.assign({}, w.localStorage); w.close(); return k; } };
  await until(async () => $("ver").textContent && !!$("new-folder").options.length, 5000);
  await sleep(200);
  return P;
}
// 녹음과 파일에서 어차피 다른 것(이름, 녹음 화면에서 적은 제목 표시)만 빼고 견준다
// 받아쓰기 설정만: 이름(name, titled)과 마이크로 녹음했다는 표시(live, 받아쓰지 못해도 소리를 맡아 두게), 녹음하는 동안 맡아 둔 것의 번호(take)는 원래 다르다
const sent = q => { const o = {}; Array.from(q.entries()).sort().forEach(([k, v]) => { if (k !== "name" && k !== "titled" && k !== "live" && k !== "take") o[k] = v; }); return JSON.stringify(o); };

(async () => {
  const srv = await serve("run-recorder", { SORIGUL_FAKE_COHERE: "1", SORIGUL_FAKE_SPEAKERS: "ready" });
  let P = await open(srv), { $, vis, st, d, w } = P;
  const swap = p => { P = p; ({ $, vis, st, d, w } = p); };

  // ================================================================ 한 번 눌러 시작
  check("home: the gear sits next to the card, not inside it", vis("btn-home-rec-opts") && !$("card-rec").contains($("btn-home-rec-opts")) && $("btn-home-rec-opts").parentNode === $("card-rec").parentNode && $("btn-home-rec-opts").getAttribute("aria-label") === "녹음 설정");
  $("card-rec").click();
  check("one click opens the screen and asks for the microphone", vis("view-recorder") && st.gum.length === 1 && !st.gum[0].deviceId && /허용/.test($("rec-lead").textContent), $("rec-lead").textContent);
  check("one click: recording without another press", await until(P.on, 3000) && st.gum.length === 1 && !vis("btn-rec-start"));
  check("the screen says what is happening and what will be used", /녹음하고 있어요/.test($("rec-lead").textContent) && $("rec-set-text").textContent === "마이크 · 한국어 · 정확하게 · 받아쓰기만 · 폴더 없음" && !vis("rec-set-note"), [$("rec-lead").textContent, $("rec-set-text").textContent]);
  check("the focus goes to the bookmark button", d.activeElement === $("btn-rec-mark"));
  $("btn-rec-stop").click();
  check("stop: transcribed and opened", await until(() => vis("view-rec") && /녹음$/.test($("rec-title").value), 20000));
  check("first time: the same as the dialog's own defaults", sent(st.starts[0]) === sent(await P.upload()), [sent(st.starts[0]), sent(st.starts[1])]);

  // ================================================================ 새 받아쓰기 창이 보내는 것과 똑같이
  const combos = [
    ["other language, fast, folder, speakers", () => { P.set("lang", "en"); P.quality("fast"); P.set("auto", "none"); P.set("new-folder", "회사"); P.set("use-spk", true); P.set("spk-count", "auto"); P.set("use-vocab", true); },
      { lang: "en", quality: "fast", folder: "회사", speakers: "auto", vocab: "1", auto: "none" }, "마이크 · 영어 · 빠르게 · 말한 사람 나누기(자동) · 받아쓰기만 · ‘회사’ 폴더"],
    ["Cohere, three speakers, all documents, lecture form", () => { P.set("lang", "ko"); P.quality("cohere"); P.set("auto", "all"); P.set("auto-form", "lecture"); P.set("new-folder", ""); P.set("spk-count", "3"); },
      { lang: "ko", quality: "cohere", folder: null, speakers: "3", vocab: "1", auto: "all", form: "lecture" }, "마이크 · 한국어 · Cohere (시험용) · 말한 사람 나누기(3명) · 요약·회의록·할 일 만들기(강의·세미나) · 폴더 없음"],
    ["Cohere finds the language, own form, lifting, no speakers", () => { P.set("lang", "auto"); P.set("auto", "summary"); P.set("auto-form", "custom"); P.set("new-folder", "우리 집"); P.set("use-spk", false); P.set("use-level", true); P.set("use-vocab", false); },
      { lang: "auto", quality: "cohere", folder: "우리 집", speakers: null, vocab: "0", auto: "summary", form: "custom", level: "1" }, "마이크 · 자동으로 알아내기 · Cohere (시험용) · 요약 만들기(내 틀) · ‘우리 집’ 폴더"],
    ["Japanese, documents in English", () => { P.set("lang", "ja"); P.quality("accurate"); P.set("auto-form", "meeting"); P.set("auto-lang", "en"); P.set("use-level", false); },
      { lang: "ja", quality: "accurate", folder: "우리 집", form: null, level: null }, "마이크 · 일본어 · 정확하게 · 요약 만들기(English) · ‘우리 집’ 폴더"]];
  for (const [name, choose, want, line] of combos) {
    await P.upload(choose);
    const file = await P.upload(), sound = await P.record();
    check(name + ": the recording sends exactly what the dialog sends", sent(file) === sent(sound), [sent(file), sent(sound)]);
    check(name + ": only the recording says that it came from the microphone", sound.get("live") === "1" && !file.has("live") && /^[a-z0-9]{10,40}$/.test(sound.get("take")) && !file.has("take"));
    check(name + ": and that is what was chosen", Object.keys(want).every(k => (sound.get(k) || null) === want[k]), sent(sound));
    const r = (await srv.get("/api/records")).records[0], full = await srv.get("/api/record?id=" + r.id);
    check(name + ": the record follows", r.folder === (want.folder || "") && full.quality === want.quality && (full.speakers > 0) === !!want.speakers && /녹음\.webm$/.test(r.filename), [r.folder, full.quality, full.speakers]);
    await P.home(); $("card-rec").click(); await until(P.on, 3000);
    check(name + ": the recording screen says so", $("rec-set-text").textContent === line, $("rec-set-text").textContent);
    w.sorigul.home(); await sleep(50);
  }

  // ================================================================ 녹음 설정: 따로 기억하기
  const dialogs = w.localStorage.getItem("sorigul.newOptions"), n0 = st.gum.length;
  $("btn-home-rec-opts").focus(); $("btn-home-rec-opts").click();
  check("gear on home opens the settings without recording", vis("dlg-rec-opts") && vis("view-home") && st.gum.length === n0);
  check("settings start as the dialog's last choice", $("ro-lang").value === "ja" && $("ro-quality").value === "accurate" && $("ro-folder").value === "우리 집" && $("ro-auto").value === "summary" && $("ro-doc-lang").value === "en" && !$("ro-spk").checked && !vis("ro-spk-count-row") &&
    !vis("ro-follow") && !vis("ro-own") && /마지막으로 쓴 것을 따라가요/.test(tipText(d, "ro-own-tip")), $("ro-own-tip").textContent);
  check("the same choices as in the dialog", ["lang:ro-lang", "auto:ro-auto", "auto-form:ro-form", "auto-lang:ro-doc-lang", "spk-count:ro-spk-count", "new-folder:ro-folder"].every(x => P.options(x.split(":")[0]).join() === P.options(x.split(":")[1]).join()) &&
    P.options("ro-quality").join() === "정확하게,빠르게,Cohere (시험용)", P.options("ro-quality"));
  P.set("ro-lang", "zh"); P.set("ro-quality", "cohere"); P.set("ro-folder", "회사"); P.set("ro-spk", true);
  check("speaker count appears when turned on", vis("ro-spk-count-row") && $("ro-spk-count").value === "auto");
  P.set("ro-spk-count", "2"); P.set("ro-auto", "none");
  check("no documents: their form and language are hidden", !vis("ro-form-field") && !vis("ro-doc-lang-field") && vis("ro-follow") && vis("ro-own") && /녹음에만 따로 기억하고/.test($("ro-own").textContent));
  $("ro-done").click();
  check("settings closed, focus back on the gear", !vis("dlg-rec-opts") && d.activeElement === $("btn-home-rec-opts"));
  let q = await P.record();
  check("recording uses its own settings", [q.get("lang"), q.get("quality"), q.get("folder"), q.get("speakers"), q.get("auto")].join() === "zh,cohere,회사,2,none", sent(q));
  check("the dialog's memory is untouched", w.localStorage.getItem("sorigul.newOptions") === dialogs);
  q = await P.upload(() => P.set("lang", "en"));
  check("the dialog still sends its own", q.get("lang") === "en" && q.get("quality") === "accurate" && q.get("folder") === "우리 집", sent(q));
  swap(await open(srv, P.close()));
  $("btn-home-rec-opts").click();
  check("remembered after opening the app again", $("ro-lang").value === "zh" && $("ro-quality").value === "cohere" && $("ro-folder").value === "회사" && $("ro-spk-count").value === "2" && $("ro-spk").checked);
  P.set("ro-auto", "summary"); P.set("ro-doc-lang", "ja"); $("ro-close").click();
  check("language of the documents can be its own", (await P.record()).get("doc_lang") === "ja");
  $("nav-home").click(); $("btn-home-rec-opts").click(); $("ro-follow").click();
  check("back to following the dialog", $("ro-lang").value === "en" && $("ro-folder").value === "우리 집" && !vis("ro-follow")); $("ro-done").click();
  await until(async () => (await srv.get("/api/state")).job === null, 5000);
  check("and the recording follows it again", sent(await P.record()) === sent(await P.upload()));

  // ================================================================ 마이크 고르기
  await P.home(); st.named = false; st.mics = [["m-desk", "책상 마이크"], ["m-head", "이어폰 마이크"]];
  $("btn-home-rec-opts").click(); await sleep(60);
  check("before the first permission: only the default, and why", P.options("ro-mic").join() === "기본 마이크" && /허용한 뒤에 보여요/.test($("ro-mic-note").textContent), [P.options("ro-mic"), $("ro-mic-note").textContent]);
  st.ids = true; st.devicechange(); await sleep(60);
  check("no names yet: numbered", P.options("ro-mic").join() === "기본 마이크,마이크 1,마이크 2", P.options("ro-mic"));
  st.named = true; st.mics.unshift(["default", "기본값 - 책상 마이크"], ["communications", "통신 - 책상 마이크"]); st.devicechange(); await sleep(60);
  check("names once allowed, the default is not listed twice", P.options("ro-mic").join() === "기본 마이크,책상 마이크,이어폰 마이크" && $("ro-mic-note").textContent === "", P.options("ro-mic"));
  P.set("ro-mic", "m-head"); $("ro-done").click();
  check("the choice does not detach the other settings", !JSON.parse(w.localStorage.getItem("sorigul.recOptions")).own);
  $("card-rec").click(); await until(P.on, 3000);
  let ask = st.gum[st.gum.length - 1];
  check("the chosen microphone is asked for", ask.deviceId.exact === "m-head" && ask.echoCancellation === true && st.mr.stream.id === "m-head" && /^이어폰 마이크 · /.test($("rec-set-text").textContent), ask);
  $("btn-rec-opts").click(); await sleep(60);
  check("while recording: the microphone and the source are fixed, the rest is not", $("ro-mic").disabled && /바꿀 수 없어요/.test($("ro-mic-note").textContent) && !vis("rec-src-wrap") && !$("ro-lang").disabled);
  P.set("ro-lang", "ko"); $("ro-done").click();
  check("a change while recording shows at once", / · 한국어 · /.test($("rec-set-text").textContent), $("rec-set-text").textContent);
  $("btn-rec-stop").click(); await until(() => vis("view-rec"), 20000);
  check("and is used for this recording", st.starts[st.starts.length - 1].get("lang") === "ko");
  swap(await open(srv, P.close()));
  st.named = true; st.mics = [["m-desk", "책상 마이크"]];
  $("card-rec").click(); await until(P.on, 3000);
  check("gone microphone: the default one is used, said in one line", st.gum.length === 2 && st.gum[0].deviceId.exact === "m-head" && !st.gum[1].deviceId && vis("rec-set-note") && $("rec-set-note").textContent === "‘이어폰 마이크’ 마이크를 찾지 못해서 기본 마이크로 녹음해요." && /^마이크 · /.test($("rec-set-text").textContent), [st.gum, $("rec-set-note").textContent]);
  $("btn-rec-opts").click(); await sleep(60);
  check("gone microphone: still remembered, marked as not connected", $("ro-mic").value === "m-head" && P.options("ro-mic").join() === "기본 마이크,책상 마이크,이어폰 마이크 (지금 연결돼 있지 않아요)", P.options("ro-mic"));
  $("ro-done").click(); w.sorigul.home(); await until(() => vis("view-home"), 2000); st.deny = true; const g = st.gum.length;
  $("card-rec").click();
  check("refused: the usual note, not another microphone", await until(() => vis("rec-msg"), 2000) && $("rec-msg").textContent.includes("허용") && st.gum.length === g + 1 && !$("btn-rec-start").disabled && vis("btn-rec-start") && /시작을 누르면/.test($("rec-lead").textContent));
  st.deny = false;

  // 묻는 사이에 다른 화면으로 가면 몰래 녹음하지 않는다
  let answer; st.slow = new Promise(r => { answer = r; }); st.mr = null;
  $("btn-rec-start").click(); w.sorigul.home(); answer(); st.slow = null; await sleep(100);
  check("left before the microphone was allowed: nothing is recorded", vis("view-home") && !st.mr && st.streams[st.streams.length - 1].track.stopped);

  // ================================================================ 책갈피
  st.body = WAV30;
  $("btn-home-rec-opts").click(); P.set("ro-mic", ""); $("ro-done").click();
  $("card-rec").click(); await until(P.on, 3000);
  const marks = () => $("rec-marks-text").textContent;
  check("bookmark: the key is in the tooltip, nothing shown yet", /책갈피 꽂기 \(Ctrl\+B\)/.test($("btn-rec-mark").title) && $("btn-rec-mark").getAttribute("aria-keyshortcuts") === "Control+B" && !vis("rec-marks"));
  st.skew += 2000; $("btn-rec-mark").click();
  check("bookmark: counted with its time", vis("rec-marks") && marks() === "책갈피 1개 · 마지막 00:02", marks());
  $("btn-rec-mark").click();
  check("bookmark: pressing twice at the same place makes one", marks() === "책갈피 1개 · 마지막 00:02");
  st.skew += 12000; $("recorder-memo").focus();
  P.key($("recorder-memo"), "b", { ctrlKey: true, code: "KeyB" });
  check("bookmark: Ctrl+B, also while writing a memo", marks() === "책갈피 2개 · 마지막 00:14", marks());
  st.skew += 3000; P.key(d.body, "ㅠ", { ctrlKey: true, code: "KeyB" });
  check("bookmark: the key works with the Korean keyboard", marks() === "책갈피 3개 · 마지막 00:17", marks());
  st.skew += 3000; P.key(d.body, "b", { code: "KeyB" });
  check("bookmark: a plain B is only a letter", marks() === "책갈피 3개 · 마지막 00:17");
  $("btn-rec-unmark").click();
  check("bookmark: the last one can be taken back", marks() === "책갈피 2개 · 마지막 00:14", marks());
  $("btn-rec-pause").click(); st.skew += 60000; $("btn-rec-pause").click(); st.skew += 6000; $("btn-rec-mark").click();
  check("bookmark: paused time does not count", marks() === "책갈피 3개 · 마지막 00:26", marks());

  // 서버가 거절해도 녹음과 책갈피는 남는다
  st.refuse = "지금 다른 파일을 받아쓰는 중이에요.";
  $("btn-rec-stop").click();
  check("refused: recording and bookmarks stay on the screen", await until(() => vis("rec-save") && vis("view-recorder"), 4000) && /사라지지 않았어요/.test($("rec-msg").textContent) && marks() === "책갈피 3개 · 마지막 00:26" && vis("btn-rec-start"), $("rec-msg").textContent);
  w.sorigul.home(); const g2 = st.gum.length; $("card-rec").click(); await sleep(60);
  check("a recording that is still waiting is not wiped by the one click", st.gum.length === g2 && vis("rec-save") && /아직 받아쓰지 않은 녹음이 있어요/.test($("rec-msg").textContent) && marks() === "책갈피 3개 · 마지막 00:26");
  const leave = new w.Event("beforeunload", { cancelable: true }); w.dispatchEvent(leave);
  check("closing the window asks while it waits", leave.defaultPrevented);
  st.refuse = null; $("btn-rec-retry").click();
  check("retry: opened with the bookmarks", await until(() => vis("view-rec") && d.querySelectorAll("#script-rows .srow").length === 3, 20000));
  q = st.starts[st.starts.length - 1];
  check("the times travel with the request", /^2(\.\d)?,14(\.\d)?,2[56](\.\d)?$/.test(q.get("marks")), q.get("marks"));
  const rec = await srv.get("/api/record?id=" + (await srv.get("/api/records")).records[0].id);
  check("they are ordinary bookmarks of the paragraphs spoken then", JSON.stringify(rec.marks) === "[0,11,23]" && $("script-marks-count").textContent === "3" && d.querySelectorAll("#script-rows .srow.marked").length === 3, rec.marks);
  d.querySelector("#script-rows .srow .mark-btn").click();
  check("and can be taken off like any other", await until(async () => (await srv.get("/api/record?id=" + rec.id)).marks.length === 2, 3000));
  await P.home(); $("card-rec").click(); await until(P.on, 3000);
  check("the next recording starts without bookmarks", !vis("rec-marks") && marks() === ""); st.body = SHORT;
  $("btn-rec-stop").click(); await until(() => vis("view-rec"), 20000);
  check("no bookmarks: nothing extra is sent", !st.starts[st.starts.length - 1].has("marks"));
  const keep = P.close();

  // ================================================================ 기억해 둔 것을 쓸 수 없을 때: Cohere 도 말한 사람 부품도 없는 설치판
  const bare = await serve("run-recorder-bare", { SORIGUL_FAKE_COHERE: "0" });
  await bare.post("/api/folders", { folders: ["우리 집"] }); await bare.post("/api/settings", { summary_heads: [] });
  const saved = { lang: "ko", quality: "cohere", auto: "summary", autoForm: "custom", folder: "회사", vocab: false, level: false, speakers: "2" };
  swap(await open(bare, { "sorigul.recOptions": JSON.stringify({ own: saved }) }));
  $("card-rec").click(); await until(P.on, 3000);
  await until(() => $("rec-set-note").textContent.includes("회의 틀로 만들어요."), 5000);      // 화면이 켜지며 묻는 것(틀, 폴더 …)의 답이 다 온 뒤에 본다
  const why = $("rec-set-note").textContent;
  check("cannot be used: each reason in plain words, before the recording ends", vis("rec-set-note") && ["Cohere 엔진이 설치돼 있지 않아서 ‘정확하게’로 받아써요.", "‘회사’ 폴더가 없어서", "말한 사람 나누기가 준비되지 않아서", "회의 틀로 만들어요."].every(x => why.includes(x)), why);
  check("cannot be used: the line shows what will really be used", $("rec-set-text").textContent === "마이크 · 한국어 · 정확하게 · 요약 만들기 · 폴더 없음", $("rec-set-text").textContent);
  $("btn-rec-stop").click();
  check("cannot be used: still transcribed", await until(() => vis("view-rec"), 20000));
  q = st.starts[0];
  check("cannot be used: sent without them", q.get("quality") === "accurate" && q.get("folder") === "" && !q.has("speakers") && !q.has("form") && q.get("auto") === "summary", sent(q));
  check("the wish itself is kept", JSON.stringify(JSON.parse(w.localStorage.getItem("sorigul.recOptions")).own) === JSON.stringify(saved));
  $("nav-home").click(); $("btn-home-rec-opts").click();
  check("settings: tells how to get Cohere, offers the speaker setup", /설치해 주세요/.test($("ro-quality-note").textContent) && $("ro-spk").disabled && vis($("ro-spk-field").querySelector(".js-spk-install")));
  P.set("ro-lang", "en");
  check("changing one thing keeps the wish for speakers", JSON.parse(w.localStorage.getItem("sorigul.recOptions")).own.speakers === "2");
  $("ro-spk-field").querySelector(".js-spk-install").click();
  check("the parts can be prepared from here", await until(() => !$("ro-spk").disabled && $("ro-spk").checked, 15000) && $("ro-spk-count").value === "2");
  P.close();
  // 옛 판에서 쓰던 저장값만 있는 사람: 새 받아쓰기 창에서 쓰던 Cohere 가 그대로 쓰인다
  swap(await open(srv, { "sorigul.newOptions": keep["sorigul.newOptions"].replace(/"quality":"\w+"/, '"quality":"cohere"') }));
  check("remembered Cohere is used when it is installed", (await P.record()).get("quality") === "cohere");
  P.close();

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed " + (e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
