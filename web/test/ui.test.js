// 소리글 웹 시험판 — 화면 시험 (jsdom + 가짜 일꾼 + 가짜 AudioContext + 가짜 IndexedDB)
// 쓰는 법: node web/test/ui.test.js
// 화면 짜임: 왼쪽 메뉴(홈 / 새 받아쓰기 / 내 기록 / 화면 색) + 홈 · 내 기록 · 받아쓰는 중 · 결과, 그리고 새 받아쓰기 창(파일 / 녹음).
// jsdom 은 uitest/node_modules 에 있는 것을 씁니다 (새로 설치하지 않음).
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.resolve(__dirname, "..", "..");
const { JSDOM, VirtualConsole } = require(path.join(ROOT, "uitest", "node_modules", "jsdom"));

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 300)));
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const flush = async () => { for (let i = 0; i < 6; i++) await sleep(0); };
const SR = 16000;

const html = fs.readFileSync(path.join(ROOT, "web", "index.html"), "utf8");
const libSrc = fs.readFileSync(path.join(ROOT, "web", "lib.js"), "utf8");
const L = require(path.join(ROOT, "web", "lib.js"));
const page = html.replace(/<script src="lib\.js\?v=[0-9a-z]+"><\/script>/, () => "<script>" + libSrc + "</script>");

// ---------------------------------------------------------------- 가짜 IndexedDB (이 페이지가 쓰는 만큼만)
function fakeIndexedDB(initial) {
  const stores = {};
  let created = false;
  if (initial) { stores.records = { keyPath: "id", map: new Map(initial.map(r => [r.id, JSON.parse(JSON.stringify(r))])) }; created = true; }
  const clone = v => JSON.parse(JSON.stringify(v));
  const db = {
    objectStoreNames: { contains: n => Object.prototype.hasOwnProperty.call(stores, n) },
    createObjectStore(name, opts) { stores[name] = { keyPath: opts.keyPath, map: new Map() }; },
    transaction(name, mode) {
      const st = stores[name];
      const tx = { oncomplete: null, onerror: null, onabort: null, error: null };
      const jobs = [];
      const req = fn => { const r = { result: undefined, onsuccess: null, onerror: null }; jobs.push(() => { r.result = fn(); if (r.onsuccess) r.onsuccess({ target: r }); }); return r; };
      tx.objectStore = () => ({
        put: v => { if (mode !== "readwrite") throw new Error("ReadOnlyError"); return req(() => { st.map.set(v[st.keyPath], clone(v)); return v[st.keyPath]; }); },
        delete: k => { if (mode !== "readwrite") throw new Error("ReadOnlyError"); return req(() => { st.map.delete(k); }); },
        getAll: () => req(() => Array.from(st.map.values()).map(clone)),
      });
      setTimeout(() => { jobs.forEach(f => f()); if (tx.oncomplete) tx.oncomplete(); }, 0);
      return tx;
    },
  };
  return {
    _stores: stores,
    open() {
      const r = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      setTimeout(() => { r.result = db; if (!created) { created = true; if (r.onupgradeneeded) r.onupgradeneeded(); } if (r.onsuccess) r.onsuccess(); }, 0);
      return r;
    },
  };
}

// ---------------------------------------------------------------- 가짜 소리: 70초, 24.0~24.6 / 51.0~51.5 초가 조용함, 두 채널
function makeChannels(sec) {
  const n = Math.round(sec * SR);
  const a = new Float32Array(n), b = new Float32Array(n);
  let s = 99;
  for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; const v = ((s / 0x7fffffff) * 2 - 1) * 0.3; a[i] = v; b[i] = v * 0.5; }
  for (const [x, y] of [[24, 24.6], [51, 51.5]]) for (let i = x * SR; i < y * SR && i < n; i++) { a[i] = 0; b[i] = 0; }
  return [a, b];
}


const T0 = new Date(2026, 11, 12, 15, 46, 0).getTime(); // 2026년 12월 12일 토요일 오후 3:46 (이 PC의 시간대)

function makeDom(opts) {
  opts = opts || {};
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e && (e.stack || e.message) || e)));
  vc.on("error", e => errors.push(String(e)));
  const env = { workers: [], ctxs: [], clock: opts.clock || T0, idb: fakeIndexedDB(opts.records), blobs: [], played: 0, streams: [], recorders: [], micDeny: null, decoded: [] };
  const dom = new JSDOM(page, {
    url: "http://localhost/sorigle/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      class FakeWorker {
        constructor() { this.posted = []; this.terminated = false; this.onmessage = null; this.onerror = null; env.workers.push(this); }
        postMessage(m, t) { this.posted.push({ m, t }); }
        terminate() { this.terminated = true; }
        emit(d) { if (this.onmessage) this.onmessage({ data: d }); }
      }
      // 가짜 마이크: 트랙을 끄면 stopped 가 true
      class FakeMediaRecorder {
        constructor(stream) { this.stream = stream; this.state = "inactive"; this.mimeType = "audio/webm;codecs=opus"; this.ondataavailable = null; this.onstop = null; env.recorders.push(this); }
        start(ts) { this.state = "recording"; this.timeslice = ts; }
        push(bytes) { if (this.ondataavailable) this.ondataavailable({ data: new w.Blob([new Uint8Array(bytes)], { type: "audio/webm" }) }); }
        stop() {
          if (this.state === "inactive") return;
          this.state = "inactive";
          setTimeout(() => { if (!env.emptyRecording) this.push([7, 7, 7]); if (this.onstop) this.onstop(); }, 0);
        }
      }
      const hooks = {
        createWorker: () => new FakeWorker(),
        createAudioContext: o => {
          const ctx = {
            opts: o, closed: false,
            close() { this.closed = true; return Promise.resolve(); },
            decodeAudioData(buf) {
              env.decoded.push(buf);
              if (env.decodeFail) return Promise.reject(env.decodeFail);
              const ch = env.silentAudio ? [new Float32Array(40 * SR), new Float32Array(40 * SR)] : makeChannels(70);
              return Promise.resolve({ sampleRate: 16000, numberOfChannels: 2, length: ch[0].length, duration: ch[0].length / SR, getChannelData: i => ch[i] });
            },
          };
          env.ctxs.push(ctx);
          return ctx;
        },
        indexedDB: env.idb,
        detectGpu: () => opts.gpu,
        now: () => env.clock,
      };
      if (opts.cohere != null) hooks.cohere = opts.cohere;
      if (opts.cohereGpu != null) hooks.cohereGpu = opts.cohereGpu;
      if (opts.noMic) { hooks.getUserMedia = null; hooks.MediaRecorder = null; }
      else {
        hooks.getUserMedia = c => {
          env.lastConstraints = c;
          if (env.micDeny) return Promise.reject(Object.assign(new Error("denied"), { name: env.micDeny }));
          const stream = { tracks: [{ kind: "audio", stopped: false, stop() { this.stopped = true; } }], getTracks() { return this.tracks; } };
          env.streams.push(stream);
          return Promise.resolve(stream);
        };
        hooks.MediaRecorder = FakeMediaRecorder;
      }
      w.sorigulHooks = hooks;
      w.confirm = () => (env.confirmAnswer !== undefined ? env.confirmAnswer : true);
      w.prompt = () => env.promptAnswer;
      w.scrollTo = () => {};
      w.URL.createObjectURL = b => { env.blobs.push(b); return "blob:fake/" + env.blobs.length; };
      w.URL.revokeObjectURL = () => {};
      w.HTMLMediaElement.prototype.play = function () { env.played++; return Promise.resolve(); };
      w.HTMLMediaElement.prototype.pause = function () {};
      w.HTMLAnchorElement.prototype.click = function () { env.download = this.download; env.downloadHref = this.href; };
      Object.defineProperty(w.navigator, "clipboard", { configurable: true, value: { writeText: t => { env.clip = t; return Promise.resolve(); } } });
    },
  });
  const w = dom.window, d = w.document;
  const $ = id => d.getElementById(id);
  const pick = (input, name) => {
    const f = new w.File([new Uint8Array([1, 2, 3, 4])], name, { type: "audio/mp4" });
    Object.defineProperty(input, "files", { configurable: true, value: [f] });
    input.dispatchEvent(new w.Event("change"));
    return f;
  };
  const type = (id, v) => { $(id).value = v; $(id).dispatchEvent(new w.Event("input")); };
  const key = (k, shift, target) => {
    const e = new w.KeyboardEvent("keydown", { key: k, shiftKey: !!shift, bubbles: true, cancelable: true });
    (target || d.activeElement || d.body).dispatchEvent(e);
    return e;
  };
  const dlgShown = () => !$("dlg-new").hidden;
  const view = () => ["view-home", "view-records", "view-run", "view-result"].filter(v => !$(v).hidden).join(",");
  const st = () => w.sorigulWeb.state();
  // 홈 카드로 창을 열고 파일을 골라 시작
  const startFile = name => { $("card-file").click(); pick($("file"), name); $("btn-start").click(); };
  return { dom, w, d, $, env, errors, pick, type, key, dlgShown, view, st, startFile };
}

// 모델이 내놓을 법한 조각 (지어낸 보기 문장, 각 조각 안의 시각, 일부는 끝 시각이 null)
const WIN = [
  [{ timestamp: [0, 4], text: " 오늘 회의는 예산 이야기부터 할게요." }, { timestamp: [4.2, 9], text: " 예산이 조금 모자라요." }, { timestamp: [12, null], text: " 일정은 다음 주로 미뤄요." }],
  [{ timestamp: [0, 3], text: " 예산을 다시 봐야 해요." }, { timestamp: [3, 6], text: " ..." }, { timestamp: [6, 9], text: " 일정이 빠듯해요." }],
  [{ timestamp: [1, 5], text: " 마지막으로 예산과 일정을 정리할게요." }, { timestamp: [5, 8], text: " 일정 확인 부탁드려요." }],
];
// 받아쓰기를 끝까지 흉내냄 (일꾼에게 세 조각 + done)
function finishJob(t, wk, stepMs) {
  const W = wk.posted[0].m.windows;
  wk.emit({ type: "ready", device: "webgpu", version: "4.3.2" });
  W.forEach((x, i) => {
    t.env.clock += stepMs || 20000;
    wk.emit({ type: "window", index: i, start: x.start, end: x.end, startSec: x.start / SR, durSec: (x.end - x.start) / SR, chunks: WIN[i % WIN.length] });
  });
  wk.emit({ type: "done" });
}

(async () => {
  // ================================================================ 소스 규칙 (HTML 문자열로 DOM 을 만들지 않음, 바깥 주소는 jsDelivr 와 Hugging Face 뿐)
  {
    const files = ["index.html", "lib.js", "worker.js"].map(f => fs.readFileSync(path.join(ROOT, "web", f), "utf8"));
    // 금지된 이름은 이 시험 파일에도 그대로 적지 않으려고 조각을 이어 붙입니다.
    const banned = ["inner" + "HTML", "outer" + "HTML", "insertAdjacent" + "HTML", "document" + ".write"];
    check("no HTML-string DOM building in web/ (builds DOM with createElement/textContent)", files.every(s => banned.every(b => s.indexOf(b) < 0)));
    const urls = [].concat(...files.map(s => s.match(/https?:\/\/[^\s"'`)<>]+/g) || []));
    // 모델 파일은 받아쓰기 도구가 Hugging Face 에서 받아 옵니다. 시험용 Cohere 의 토큰 표만 일꾼이 같은 곳에서 직접 받습니다.
    check("only external URLs are jsDelivr (the tool) and Hugging Face (the Cohere token table, worker only)", urls.length > 0 && urls.every(u => u.startsWith("https://cdn.jsdelivr.net/npm/@huggingface/transformers@") || u === "https://huggingface.co/") &&
      !/huggingface\.co/.test(files[0]) && !/huggingface\.co/.test(files[1]) && (files[2].match(/https:\/\/huggingface\.co\//g) || []).length === 1, urls);
  }

  // ================================================================ 그래픽 가속이 없는 PC
  {
    const t = makeDom({ gpu: { ok: false, reason: "no-api" } });
    await flush();
    const acc = t.d.querySelector('input[name="level"][value="accurate"]');
    check("no WebGPU: 정확하게 disabled", acc.disabled === true);
    check("no WebGPU: explains why and that it will be slow", /그래픽 가속/.test(t.$("gpu-text").textContent) && /쓸 수 없어요/.test(t.$("gpu-text").textContent) && /느려요/.test(t.$("gpu-text").textContent), t.$("gpu-text").textContent);
    check("no WebGPU: 정확하게 size line says unavailable", /쓸 수 없어요/.test(t.$("lv-accurate-sz").textContent));
    check("no WebGPU: CPU sizes shown", /약 80MB/.test(t.$("lv-fast-sz").textContent) && /약 250MB/.test(t.$("lv-normal-sz").textContent), [t.$("lv-fast-sz").textContent, t.$("lv-normal-sz").textContent]);
    check("start disabled until file chosen", t.$("btn-start").disabled === true);
    check("자동 language disabled with explanation", t.d.querySelector('input[name="lang"][value="auto"]').disabled && /자동/.test(t.$("lang-auto-note").textContent));
    check("privacy line present on home", /올리지 않아요/.test(t.$("privacy").textContent) && /Hugging Face/.test(t.$("privacy").textContent) && !t.$("view-home").hidden && t.$("view-home").contains(t.$("privacy")));
    check("diagnostics show library version + no WebGPU", /4\.3\.2/.test(t.$("diag-text").textContent) && /WebGPU\): 없음/.test(t.$("diag-text").textContent), t.$("diag-text").textContent);
    t.startFile("짧은녹음.mp3");
    await flush();
    const job = t.env.workers[0] && t.env.workers[0].posted[0] && t.env.workers[0].posted[0].m;
    check("no WebGPU: worker asked for wasm + q8", job && job.device === "wasm" && job.dtype === "q8" && job.model === "onnx-community/whisper-small", job && { device: job.device, dtype: job.dtype });
    check("no JS errors (no-GPU page)", t.errors.length === 0, t.errors);
    t.dom.window.close();
  }

  // ================================================================ 그래픽 가속이 있는 PC
  const t = makeDom({ gpu: { ok: true, f16: true, info: { vendor: "fakevendor", architecture: "fakearch" } } });
  const { $, d, w, env } = t;
  await flush();
  check("WebGPU: 정확하게 enabled", !d.querySelector('input[name="level"][value="accurate"]').disabled);
  check("WebGPU with f16: 정확하게 chosen by default", d.querySelector('input[name="level"][value="accurate"]').checked);
  {
    const t2 = makeDom({ gpu: { ok: true, f16: false } });
    await flush();
    check("WebGPU without f16: 보통 stays the default", t2.d.querySelector('input[name="level"][value="normal"]').checked && t2.d.querySelector('input[name="level"][value="accurate"]').disabled);
    t2.dom.window.close();
  }
  check("WebGPU: status says acceleration available", /쓸 수 있어요/.test($("gpu-text").textContent));
  check("WebGPU: turbo size shown", /약 1\.6GB/.test($("lv-accurate-sz").textContent), $("lv-accurate-sz").textContent);
  check("diagnostics show adapter info", /fakevendor/.test($("diag-text").textContent));

  // ---------------------------------------------------------------- 홈 화면
  check("rail: brand says 소리글 웹 시험판", /소리글/.test(d.querySelector(".brand").textContent) && /웹 시험판/.test(d.querySelector(".brand").textContent));
  const railBtns = Array.from(d.querySelectorAll("nav.rail button"));
  check("rail order: 홈, 새 받아쓰기, 내 기록, then theme at bottom", railBtns.map(b => b.id).join(",") === "nav-home,nav-new,nav-records,btn-theme" && railBtns.slice(0, 3).map(b => b.textContent.trim()).join(",") === "홈,새 받아쓰기,내 기록", railBtns.map(b => b.id + ":" + b.textContent.trim()));
  check("rail has accessible name and icons are inline svg", d.querySelector("nav.rail").getAttribute("aria-label") === "메뉴" && railBtns.every(b => b.querySelector("svg[aria-hidden='true']")));
  check("home is the default view", t.view() === "view-home");
  check("home: date line", $("today").textContent === "2026년 12월 12일 토요일", $("today").textContent);
  check("home: headline", $("home-title").tagName === "H1" && $("home-title").textContent === "무엇을 받아쓸까요?");
  check("home: section 받아쓰기 with two cards", $("sec-start-title").textContent === "받아쓰기" && d.querySelectorAll(".starts > button.start-card").length === 2);
  check("home: 파일 card", $("card-file").querySelector("b").textContent === "파일" && $("card-file").querySelector(".desc").textContent === "녹음 파일을 골라 받아쓰기" && $("card-file").querySelector(".bubble svg"));
  check("home: 녹음 card", $("card-rec").querySelector("b").textContent === "녹음" && $("card-rec").querySelector(".desc").textContent === "지금 말을 녹음해서 받아쓰기" && $("card-rec").querySelector(".bubble svg"));
  check("home: 최근 기록 + 전체 보기", $("recent-title").textContent === "최근 기록" && $("btn-all").textContent === "전체 보기");
  check("home: empty recent note", !$("recent-empty").hidden && $("recent-list").hidden && $("recent-empty").textContent === "아직 기록이 없어요. 위에서 받아쓰기를 시작해 보세요.");
  check("aria-current on 홈", $("nav-home").getAttribute("aria-current") === "page" && !$("nav-records").hasAttribute("aria-current"));

  // 화면 색
  const themeBefore = $("btn-theme").textContent.trim();
  $("btn-theme").click();
  check("theme toggle: label is the button's name and flips", themeBefore === "어두운 화면" && $("btn-theme").textContent.trim() === "밝은 화면" && d.documentElement.getAttribute("data-theme") === "dark");
  $("btn-theme").click();
  check("theme toggle back", $("btn-theme").textContent.trim() === "어두운 화면" && d.documentElement.getAttribute("data-theme") === "light");

  // ---------------------------------------------------------------- 메뉴로 옮겨 다니기
  $("nav-records").click();
  check("rail: 내 기록 view + aria-current", t.view() === "view-records" && $("nav-records").getAttribute("aria-current") === "page" && !$("nav-home").hasAttribute("aria-current"));
  check("내 기록: records-only-in-this-browser note + empty", /이 브라우저 안에만/.test($("view-records").textContent) && /보관하지 않아요/.test($("view-records").textContent) && !$("rec-empty").hidden);
  $("nav-home").click();
  check("rail: back to 홈", t.view() === "view-home" && $("nav-home").getAttribute("aria-current") === "page" && d.activeElement === $("home-title"));
  $("btn-all").click();
  check("전체 보기 goes to 내 기록", t.view() === "view-records");
  $("nav-home").click();

  // ---------------------------------------------------------------- 새 받아쓰기 창
  check("dialog hidden at start", !t.dlgShown());
  $("card-file").focus(); $("card-file").click();
  check("dialog opens from 파일 card", t.dlgShown() && $("tab-file").getAttribute("aria-selected") === "true" && !$("panel-file").hidden && $("panel-rec").hidden);
  const dlg = d.querySelector("#dlg-new [role='dialog']");
  check("dialog semantics", dlg.getAttribute("aria-modal") === "true" && d.getElementById(dlg.getAttribute("aria-labelledby")).textContent === "새 받아쓰기");
  check("dialog: focus starts on 파일 고르기", d.activeElement === $("btn-pick"));
  check("dialog: background marked inert", $("app").hasAttribute("inert") && $("app").getAttribute("aria-hidden") === "true");
  check("dialog holds old start card's controls", ["drop", "btn-pick", "file", "levels", "gpu-status", "btn-start", "lang-auto-note"].every(id => $("dlg-new").contains($(id))));
  // 포커스 가두기
  $("dlg-cancel").focus();
  check("start disabled so 취소 is last", $("btn-start").disabled);
  let ke = t.key("Tab");
  check("focus trap: Tab from last goes to first", ke.defaultPrevented && d.activeElement === $("dlg-close"), d.activeElement && d.activeElement.id);
  ke = t.key("Tab", true);
  check("focus trap: Shift+Tab from first goes to last", ke.defaultPrevented && d.activeElement === $("dlg-cancel"), d.activeElement && d.activeElement.id);
  $("nav-records").focus();
  check("focus trap: focus leaving the dialog is pulled back", $("dlg-new").contains(d.activeElement), d.activeElement && d.activeElement.id);
  ke = t.key("Escape");
  check("Esc closes dialog and returns focus to the card", !t.dlgShown() && d.activeElement === $("card-file") && !$("app").hasAttribute("inert"), d.activeElement && d.activeElement.id);
  $("nav-new").focus(); $("nav-new").click();
  check("dialog opens from rail 새 받아쓰기", t.dlgShown() && $("tab-file").getAttribute("aria-selected") === "true");
  $("dlg-close").click();
  check("닫기 button closes and returns focus to rail", !t.dlgShown() && d.activeElement === $("nav-new"));
  $("card-rec").focus(); $("card-rec").click();
  check("dialog opens from 녹음 card on the recording tab", t.dlgShown() && $("tab-rec").getAttribute("aria-selected") === "true" && !$("panel-rec").hidden && $("panel-file").hidden && d.activeElement === $("btn-rec-start"));
  check("recording tab: hint asks to record first", $("start-hint").textContent === "먼저 녹음해 주세요." && $("btn-start").disabled);
  // 탭은 화살표로 오감
  $("tab-rec").focus();
  t.key("ArrowLeft");
  check("tabs: arrow key switches tab", $("tab-file").getAttribute("aria-selected") === "true" && d.activeElement === $("tab-file") && $("tab-file").tabIndex === 0 && $("tab-rec").tabIndex === -1);
  $("dlg-cancel").click();
  check("취소 closes, focus back to 녹음 card", !t.dlgShown() && d.activeElement === $("card-rec"));

  // ---------------------------------------------------------------- 파일로 처음부터 끝까지 (창을 거쳐)
  $("card-file").click();
  t.pick($("file"), "회의 녹음.m4a");
  check("file name shown, start enabled", $("fname").textContent === "회의 녹음.m4a" && !$("btn-start").disabled && /회의 녹음\.m4a/.test($("start-hint").textContent));
  $("btn-start").click();
  check("start closes dialog, running view shown with decode stage", !t.dlgShown() && t.view() === "view-run" && $("run-stage").textContent === "녹음 파일을 읽는 중");
  check("status text is aria-live polite", $("run-stage").getAttribute("aria-live") === "polite");
  check("progressbar indeterminate while decoding", $("run-bar").getAttribute("role") === "progressbar" && !$("run-bar").hasAttribute("aria-valuenow"));
  check("while working: rail 홈/새 받아쓰기/내 기록 disabled with reason", ["nav-home", "nav-new", "nav-records"].every(id => $(id).disabled && /받아쓰는 동안/.test($(id).title) && $(id).getAttribute("aria-describedby") === "nav-busy-note") && !$("btn-theme").disabled);
  check("while working: no rail item marked current", !d.querySelector("nav.rail [aria-current]"));
  const ev = new w.Event("beforeunload", { cancelable: true });
  w.dispatchEvent(ev);
  check("beforeunload warns while running", ev.defaultPrevented === true);
  await flush();
  check("AudioContext created at 16 kHz and closed", env.ctxs[0] && env.ctxs[0].opts.sampleRate === 16000 && env.ctxs[0].closed);
  const wk = env.workers[0];
  const job = wk && wk.posted[0] && wk.posted[0].m;
  check("worker started with job", job && job.type === "start");
  check("job: mono Float32Array of 70 s, buffer transferred", job.audio instanceof w.Float32Array || (job.audio && job.audio.constructor && job.audio.constructor.name === "Float32Array"));
  check("job: audio length 70 s and transfer list holds its buffer", job.audio.length === 70 * SR && wk.posted[0].t && wk.posted[0].t[0] === job.audio.buffer);
  check("job: mixed down (average of two channels)", Math.abs(job.audio[100] - 0.75 * makeChannels(1)[0][100]) < 1e-6);
  check("job: model/device/dtype/language", job.model === "onnx-community/whisper-large-v3-turbo" && job.device === "webgpu" && job.dtype.encoder_model === "fp16" && job.dtype.decoder_model_merged === "q4" && job.language === "ko" && job.wasmDtype === "q8", job && { m: job.model, d: job.device, l: job.language });
  check("job: windows <= 30 s, cut in quiet gaps", job.windows.length === 3 && job.windows.every(x => x.end - x.start <= 30 * SR) && job.windows[0].end / SR >= 24 && job.windows[0].end / SR <= 24.6, job.windows);
  check("diagnostics show chosen model", /whisper-large-v3-turbo/.test($("diag-text").textContent));

  wk.emit({ type: "stage", stage: "library" });
  check("stage: loading library", /도구를 불러오는 중/.test($("run-stage").textContent));
  wk.emit({ type: "stage", stage: "download", device: "webgpu" });
  wk.emit({ type: "download", loaded: 50e6, total: 200e6 });
  check("stage: download text with MB", $("run-stage").textContent === "받아쓰기 모델을 내려받는 중 (처음 한 번만) — 50 / 200 MB", $("run-stage").textContent);
  check("progressbar shows download percent", $("run-bar").getAttribute("aria-valuenow") === "25");
  wk.emit({ type: "download", loaded: 200e6, total: 200e6 });
  check("stage: preparing after download", /준비하는 중/.test($("run-stage").textContent));
  env.clock += 5000;
  wk.emit({ type: "ready", device: "webgpu", version: "4.3.2" });
  check("stage: transcribing 0%", $("run-stage").textContent === "받아쓰는 중 … 0%", $("run-stage").textContent);
  check("no remaining-time guess before 5%", !/남음/.test($("run-sub").textContent), $("run-sub").textContent);
  env.clock += 20000;
  const W = job.windows;
  wk.emit({ type: "window", index: 0, start: W[0].start, end: W[0].end, startSec: W[0].start / SR, durSec: (W[0].end - W[0].start) / SR, chunks: WIN[0] });
  const pct0 = Math.round(100 * W[0].end / (70 * SR));
  check("progress after window 1", $("run-stage").textContent === "받아쓰는 중 … " + pct0 + "%" && $("run-bar").getAttribute("aria-valuenow") === String(pct0), [$("run-stage").textContent, $("run-bar").getAttribute("aria-valuenow")]);
  check("live text shows first window", /예산이 조금 모자라요/.test($("live").textContent) && /일정은 다음 주로/.test($("live").textContent));
  check("elapsed + remaining shown after 5%", /흐른 시간 0:25/.test($("run-sub").textContent) && /약 \d+분 남음/.test($("run-sub").textContent), $("run-sub").textContent);
  env.clock += 20000;
  wk.emit({ type: "window", index: 1, start: W[1].start, end: W[1].end, startSec: W[1].start / SR, durSec: (W[1].end - W[1].start) / SR, chunks: WIN[1] });
  check("punctuation-only chunk not in live text", !/\.\.\./.test($("live").textContent));
  env.clock += 20000;
  wk.emit({ type: "window", index: 2, start: W[2].start, end: W[2].end, startSec: W[2].start / SR, durSec: (W[2].end - W[2].start) / SR, chunks: WIN[2] });
  wk.emit({ type: "done" });
  await flush();

  check("result view shown", t.view() === "view-result");
  check("result: rail enabled again, 내 기록 current", ["nav-home", "nav-new", "nav-records"].every(id => !$(id).disabled && !$(id).title) && $("nav-records").getAttribute("aria-current") === "page");
  check("worker terminated after done", wk.terminated);
  check("title = file name without extension", $("r-title").value === "회의 녹음");
  check("speed sentence", $("r-speed").textContent === "녹음 1분 10초를 1분 만에 받아썼어요", $("r-speed").textContent);
  check("meta line has kind, length and level", /파일/.test($("r-meta").textContent) && /길이 1분 10초/.test($("r-meta").textContent) && /정확하게/.test($("r-meta").textContent), $("r-meta").textContent);
  check("audio player uses object URL of the picked file", !$("r-player").hidden && $("r-audio").getAttribute("src").startsWith("blob:fake/") && $("r-repick").hidden);
  const stamps = Array.from(d.querySelectorAll("#r-paras .stamp"));
  const texts = Array.from(d.querySelectorAll("#r-paras .ptext")).map(x => x.textContent);
  check("paragraphs built (pause >= 2 s splits)", stamps.length >= 3 && texts[0].startsWith("오늘 회의는 예산 이야기부터 할게요. 예산이 조금 모자라요."), texts);
  check("stamps formatted mm:ss", stamps[0].textContent === "[00:00]" && stamps.every(s => /^\[\d\d:\d\d\]$/.test(s.textContent)), stamps.map(s => s.textContent));
  check("second paragraph starts at 12 s (pause rule)", stamps[1].textContent === "[00:12]", stamps[1].textContent);
  stamps[1].click();
  check("stamp click seeks audio and plays", $("r-audio").currentTime === 12 && env.played === 1, [$("r-audio").currentTime, env.played]);
  const chips = Array.from(d.querySelectorAll("#r-kw-chips button.kw"));
  check("frequent-word chips shown", !$("r-kw").hidden && chips.map(c => c.textContent).join(",") === "예산,일정", chips.map(c => c.textContent));
  chips[0].click();
  check("chip click searches word", $("r-q").value === "예산" && chips[0].getAttribute("aria-pressed") === "true");
  const marks = d.querySelectorAll("#r-paras mark");
  check("search highlights matches", marks.length === 4 && Array.from(marks).every(m => m.textContent === "예산") && $("r-count").textContent === "4곳", [marks.length, $("r-count").textContent]);
  chips[0].click();
  check("chip second click clears search", $("r-q").value === "" && d.querySelectorAll("#r-paras mark").length === 0 && chips[0].getAttribute("aria-pressed") === "false");
  t.type("r-q", "없는말");
  check("search with no match", $("r-count").textContent === "없어요");
  t.type("r-q", "");

  $("r-copy").click(); await flush();
  check("copy all with stamps", env.clip && env.clip.startsWith("[00:00] 오늘 회의는") && env.clip.includes("\r\n\r\n[00:12]") && env.clip.charCodeAt(0) !== 0xFEFF, env.clip && env.clip.slice(0, 60));
  $("r-ts").checked = false;
  $("r-save").click();
  const blob = env.blobs[env.blobs.length - 1];
  const buf = Buffer.from(await new Promise(res => { const fr = new w.FileReader(); fr.onload = () => res(fr.result); fr.readAsArrayBuffer(blob); }));
  check("txt download name", env.download === "회의 녹음.txt", env.download);
  check("txt is UTF-8 with BOM, CRLF, no stamps", buf.slice(0, 3).equals(Buffer.from([0xEF, 0xBB, 0xBF])) && buf.toString("utf8").includes("\r\n\r\n") && !/\[\d\d:\d\d\]/.test(buf.toString("utf8")), buf.toString("utf8").slice(0, 80));
  $("r-ts").checked = true;

  await flush();
  const stored = Array.from(env.idb._stores.records.map.values());
  check("record saved in IndexedDB with kind file", stored.length === 1 && stored[0].title === "회의 녹음" && !stored[0].stopped && stored[0].kind === "file" && stored[0].paragraphs.length === stamps.length && stored[0].level === "accurate", stored.map(s => [s.title, s.kind]));
  check("record stores speed facts", stored[0] && Math.round(stored[0].workSec) === 60 && stored[0].duration === 70);

  $("r-title").value = "3월 예산 회의";
  $("r-title").dispatchEvent(new w.Event("change"));
  await flush();
  check("title edit saved", env.idb._stores.records.map.get(stored[0].id).title === "3월 예산 회의");

  $("r-new").click();
  check("result 새 받아쓰기: home + dialog, fresh pick", t.view() === "view-home" && t.dlgShown() && $("btn-start").disabled && $("fname").hidden);
  t.key("Escape");
  check("Esc after result: focus lands on home heading", !t.dlgShown() && d.activeElement === $("home-title"));
  const recentRows = d.querySelectorAll("#recent-list li");
  check("recent list shows the record (파일, title, date-time)", recentRows.length === 1 && recentRows[0].querySelector(".k").textContent === "파일" && recentRows[0].querySelector(".t").textContent === "3월 예산 회의" && /^2026년 12월 12일 오후 \d+:\d\d$/.test(recentRows[0].querySelector(".when").textContent) && recentRows[0].querySelector(".dot.file svg"), recentRows[0] && recentRows[0].textContent);
  check("recent rows have no rename/delete", !d.querySelector("#recent-list .rename, #recent-list .delete"));
  check("record list (내 기록) shows the record", d.querySelectorAll("#rec-list li").length === 1 && /3월 예산 회의/.test($("rec-list").textContent) && d.querySelector("#rec-list .rename") && d.querySelector("#rec-list .delete"));
  const ev2 = new w.Event("beforeunload", { cancelable: true });
  w.dispatchEvent(ev2);
  check("no beforeunload warning when idle", ev2.defaultPrevented === false);

  // ================================================================ 녹음하기
  $("card-rec").click();
  check("record tab: support ok, start button enabled", !$("btn-rec-start").disabled && $("rec-error").hidden && $("rec-time").textContent === "0:00");
  const recStartClock = env.clock;
  $("btn-rec-start").click();
  await flush();
  const mr = env.recorders[0], stream = env.streams[0];
  check("recording: asked for audio only", env.lastConstraints && env.lastConstraints.audio === true && !env.lastConstraints.video);
  check("recording: MediaRecorder started on the mic stream", mr && mr.state === "recording" && mr.stream === stream);
  check("recording: stop button shown, start hidden, file tab locked, start disabled", !$("btn-rec-stop").hidden && $("btn-rec-start").hidden && $("tab-file").disabled && $("btn-start").disabled && /녹음을 끝내면/.test($("start-hint").textContent) && d.activeElement === $("btn-rec-stop"));
  check("recording: timer starts at 0:00", $("rec-time").textContent === "0:00" && st_recording(t));
  const evR = new w.Event("beforeunload", { cancelable: true });
  w.dispatchEvent(evR);
  check("beforeunload warns while recording", evR.defaultPrevented === true);
  mr.push([1, 2, 3]);
  env.clock += 65000;
  $("btn-rec-stop").click();
  check("stop: timer shows elapsed", $("rec-time").textContent === "1:05", $("rec-time").textContent);
  await flush();
  const recName = L.recordingName(recStartClock, "audio/webm");
  check("stop: mic tracks stopped", stream.tracks.every(x => x.stopped) && mr.state === "inactive");
  check("stop: recording becomes the chosen file", t.st().pickedKind === "record" && t.st().picked.name === recName && t.st().picked.size === 6 && /^녹음 2026-12-12 \d\d-\d\d\.webm$/.test(recName), [t.st().picked && t.st().picked.name, t.st().picked && t.st().picked.size]);
  check("stop: start enabled, 다시 녹음하기 offered, state names recording", !$("btn-start").disabled && $("rec-start-label").textContent === "다시 녹음하기" && $("rec-state").textContent.includes(recName) && !$("tab-file").disabled && d.activeElement === $("btn-start"));
  check("file tab does not show the recording as a file", (() => { $("tab-file").click(); const ok = $("fname").hidden; $("tab-rec").click(); return ok; })());
  d.querySelector('input[name="lang"][value="en"]').checked = true;
  d.querySelector('input[name="level"][value="fast"]').checked = true;
  $("btn-start").click();
  check("recording run: dialog closed, running view, stage names recording", !t.dlgShown() && t.view() === "view-run" && /녹음한 소리를 읽는 중/.test($("run-stage").textContent));
  await flush();
  check("recording run: the recorded blob was decoded", env.decoded.length >= 2 && env.decoded[env.decoded.length - 1].byteLength === 6);
  const wkR = env.workers[env.workers.length - 1];
  check("recording run: same language/accuracy flow", wkR.posted[0].m.language === "en" && wkR.posted[0].m.model === "onnx-community/whisper-base");
  finishJob(t, wkR);
  await flush();
  check("recording result shown", t.view() === "view-result" && $("r-title").value === recName.replace(/\.webm$/, "") && /녹음/.test($("r-meta").textContent));
  check("recording result: player plays the recorded blob", !$("r-player").hidden && env.blobs[env.blobs.length - 1].name === recName);
  const storedR = Array.from(env.idb._stores.records.map.values()).find(r => r.fileName === recName);
  check("recording saved with kind record", storedR && storedR.kind === "record" && storedR.language === "en" && storedR.level === "fast");
  $("nav-home").click();
  const firstRecent = d.querySelector("#recent-list li");
  check("home recent: newest first, shows 녹음 with mic icon", firstRecent.querySelector(".k").textContent === "녹음" && firstRecent.querySelector(".dot.record svg") && d.querySelectorAll("#recent-list li").length === 2);
  $("nav-records").click();
  check("내 기록 shows 녹음 label too", d.querySelector("#rec-list li .k").textContent === "녹음" && d.querySelectorAll("#rec-list li").length === 2);
  d.querySelector("#rec-list li .open").click();
  check("old recording: repick note says audio was not kept", t.view() === "view-result" && !$("r-repick").hidden && /보관하지 않아서/.test($("r-repick-text").textContent));
  $("nav-home").click();

  // 녹음하는 중에 창 닫기
  $("card-rec").click();
  $("btn-rec-start").click();
  await flush();
  const mr2 = env.recorders[1], stream2 = env.streams[1];
  env.confirmAnswer = false;
  t.key("Escape");
  check("Esc while recording: asks, and 'no' keeps recording", t.dlgShown() && mr2.state === "recording" && !stream2.tracks[0].stopped);
  env.confirmAnswer = true;
  $("dlg-close").click();
  await flush();
  check("closing while recording: tracks stopped, nothing picked", !t.dlgShown() && stream2.tracks[0].stopped && mr2.state === "inactive" && !t.st().picked && !t.st().recording);
  $("card-rec").click();
  check("after discard: recording tab is fresh", $("rec-start-label").textContent === "녹음 시작" && $("rec-time").textContent === "0:00" && $("btn-start").disabled && !$("btn-rec-start").hidden && $("btn-rec-stop").hidden);
  // 소리가 없는 녹음
  env.emptyRecording = true;
  $("btn-rec-start").click(); await flush();
  $("btn-rec-stop").click(); await flush();
  check("empty recording: message, nothing picked", !$("rec-error").hidden && /녹음된 소리가 없어요/.test($("rec-error").textContent) && !t.st().picked && env.streams[2].tracks[0].stopped);
  env.emptyRecording = false;
  // 마이크 허락 거절
  env.micDeny = "NotAllowedError";
  $("btn-rec-start").click(); await flush();
  check("permission refused: plain Korean message, no recorder", !$("rec-error").hidden && /허락/.test($("rec-error").textContent) && /파일/.test($("rec-error").textContent) && env.recorders.length === 3 && !$("btn-rec-start").disabled && !t.st().recording);
  $("tab-file").click();
  t.pick($("file"), "다른 녹음.m4a");
  check("permission refused: file tab still usable", !$("btn-start").disabled && t.st().pickedKind === "file");
  env.micDeny = "NotFoundError";
  $("tab-rec").click();
  $("btn-rec-start").click(); await flush();
  check("no microphone: own message", /마이크를 찾지 못했어요/.test($("rec-error").textContent));
  env.micDeny = null;
  $("dlg-cancel").click();

  // ================================================================ 그만하기
  t.startFile("긴 회의.m4a");
  await flush();
  const wk2 = env.workers[env.workers.length - 1];
  const job2 = wk2.posted[0].m;
  wk2.emit({ type: "ready", device: "webgpu" });
  env.clock += 30000;
  wk2.emit({ type: "window", index: 0, start: job2.windows[0].start, end: job2.windows[0].end, startSec: 0, durSec: job2.windows[0].end / SR, chunks: WIN[0] });
  $("btn-stop").click();
  await flush();
  check("stop terminates worker", wk2.terminated === true);
  check("stop keeps partial text as result", t.view() === "view-result" && !$("r-stopped").hidden && /중간에 멈춤/.test($("r-stopped").textContent));
  check("stopped speed sentence", /^녹음 1분 10초 중 앞 \d+초를 30초 만에 받아썼어요$/.test($("r-speed").textContent), $("r-speed").textContent);
  const stored2 = Array.from(env.idb._stores.records.map.values()).find(r => r.title === "긴 회의");
  check("stopped record saved with 중간에 멈춤 flag", stored2 && stored2.stopped === true && stored2.paragraphs.length >= 1 && stored2.kind === "file");
  $("nav-records").click();
  check("list marks stopped record", /중간에 멈춤/.test($("rec-list").textContent) && d.querySelectorAll("#rec-list li").length === 3);

  // ================================================================ 내 기록: 열기, 이름 바꾸기, 지우기
  const openBtn = Array.from(d.querySelectorAll("#rec-list .open")).find(b => /3월 예산 회의/.test(b.textContent));
  openBtn.click();
  check("open old record shows result", t.view() === "view-result" && $("r-title").value === "3월 예산 회의");
  check("old record: repick prompt instead of player", $("r-player").hidden && !$("r-repick").hidden && /다시 골라 주세요/.test($("r-repick").textContent));
  const playedBefore = env.played;
  d.querySelector("#r-paras .stamp").click();
  check("old record: stamp click asks to repick", env.played === playedBefore && /다시 골라/.test($("r-msg").textContent));
  t.pick($("r-repick-file"), "회의 녹음.m4a");
  check("repick shows player", !$("r-player").hidden && $("r-repick").hidden);
  d.querySelectorAll("#r-paras .stamp")[1].click();
  check("after repick stamp seeks", $("r-audio").currentTime === 12 && env.played === playedBefore + 1);
  $("nav-records").click();

  env.promptAnswer = "예산 회의 (고침)";
  Array.from(d.querySelectorAll("#rec-list li")).find(li => /3월 예산 회의/.test(li.textContent)).querySelector(".rename").click();
  await flush();
  check("rename updates list, recent list and storage", /예산 회의 \(고침\)/.test($("rec-list").textContent) && /예산 회의 \(고침\)/.test($("recent-list").textContent) && Array.from(env.idb._stores.records.map.values()).some(r => r.title === "예산 회의 (고침)"));
  env.confirmAnswer = false;
  Array.from(d.querySelectorAll("#rec-list li")).find(li => /긴 회의/.test(li.textContent)).querySelector(".delete").click();
  await flush();
  check("delete cancelled keeps record", d.querySelectorAll("#rec-list li").length === 3);
  env.confirmAnswer = true;
  Array.from(d.querySelectorAll("#rec-list li")).find(li => /긴 회의/.test(li.textContent)).querySelector(".delete").click();
  await flush();
  check("delete removes from both lists and storage", d.querySelectorAll("#rec-list li").length === 2 && d.querySelectorAll("#recent-list li").length === 2 && env.idb._stores.records.map.size === 2);

  // ================================================================ 일꾼 오류
  $("nav-home").click();
  t.startFile("오류.m4a");
  await flush();
  const wk3 = env.workers[env.workers.length - 1];
  wk3.emit({ type: "stage", stage: "download" });
  wk3.emit({ type: "error", stage: "download", detail: "Error: fetch failed for decoder_model_merged_q4.onnx" });
  await flush();
  check("error returns to home with Korean message", t.view() === "view-home" && !$("start-error").hidden && /내려받거나 준비하지 못했어요/.test($("start-error-text").textContent), $("start-error-text").textContent);
  check("error details collapsed and hold technical text", $("start-error-details").open === false && /fetch failed/.test($("start-error-detail").textContent));
  check("error with no text: no partial button", $("btn-partial").hidden);
  check("worker terminated on error, rail enabled", wk3.terminated && !$("nav-home").disabled);
  $("btn-retry").click();
  check("다시 해 보기 opens dialog with the same file", t.dlgShown() && $("fname").textContent === "오류.m4a" && !$("btn-start").disabled);

  // 받아쓴 뒤에 생긴 오류는 그때까지의 글을 남김
  $("btn-start").click();
  await flush();
  const wk4 = env.workers[env.workers.length - 1];
  const j4 = wk4.posted[0].m;
  wk4.emit({ type: "ready", device: "webgpu" });
  wk4.emit({ type: "window", index: 0, start: j4.windows[0].start, end: j4.windows[0].end, startSec: 0, durSec: j4.windows[0].end / SR, chunks: WIN[0] });
  wk4.emit({ type: "error", stage: "transcribe", detail: "RangeError: out of memory" });
  await flush();
  check("transcribe error message + partial saved", /받아쓰는 중에 문제가 생겼어요/.test($("start-error-text").textContent) && !$("btn-partial").hidden && Array.from(env.idb._stores.records.map.values()).some(r => r.stopped && r.title === "오류"));
  $("btn-partial").click();
  check("partial button opens stopped result", t.view() === "view-result" && !$("r-stopped").hidden);

  // 그래픽 가속 실패 → CPU
  $("nav-home").click();
  $("btn-retry").click(); $("btn-start").click();
  await flush();
  const wk5 = env.workers[env.workers.length - 1];
  wk5.emit({ type: "fallback", detail: "GPU device lost" });
  check("fallback notice shown", !$("run-notice").hidden && /CPU로 바꿔/.test($("run-notice").textContent));
  $("btn-stop").click();
  check("stop with no text: back to home with note", t.view() === "view-home" && /멈췄어요/.test($("start-error-text").textContent));

  // ================================================================ 소리 풀기 실패
  env.decodeFail = new w.RangeError("Array buffer allocation failed");
  $("btn-retry").click(); $("btn-start").click();
  await flush();
  check("decode out-of-memory message", /메모리/.test($("start-error-text").textContent) && /설치판/.test($("start-error-text").textContent) && /RangeError/.test($("start-error-detail").textContent), $("start-error-text").textContent);
  check("AudioContext closed after failure", env.ctxs[env.ctxs.length - 1].closed);
  env.decodeFail = Object.assign(new Error("Unable to decode audio data"), { name: "EncodingError" });
  $("btn-retry").click(); $("btn-start").click();
  await flush();
  check("decode unsupported message", /열 수 없어요/.test($("start-error-text").textContent) && !/메모리/.test($("start-error-text").textContent));
  env.decodeFail = null;

  // 전부 조용한 녹음: 일꾼을 만들지 않고 알려 줌
  env.silentAudio = true;
  const nWorkers = env.workers.length;
  $("btn-retry").click(); $("btn-start").click();
  await flush();
  check("all-silent recording: no worker, plain message", env.workers.length === nWorkers && /말소리를 찾지 못했어요/.test($("start-error-text").textContent) && t.view() === "view-home");
  env.silentAudio = false;

  // 홈에 파일을 끌어다 놓기
  const dropEv = new w.Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(dropEv, "dataTransfer", { value: { files: [new w.File([new Uint8Array([9])], "끌어온 녹음.mp3", { type: "audio/mpeg" })] } });
  d.querySelector("#view-home .starts").dispatchEvent(dropEv);
  check("drop on home opens dialog with the file", dropEv.defaultPrevented && t.dlgShown() && $("fname").textContent === "끌어온 녹음.mp3" && $("tab-file").getAttribute("aria-selected") === "true");
  $("dlg-cancel").click();
  check("no JS errors", t.errors.length === 0, t.errors);

  // 키보드: 주요 단추들은 진짜 button
  check("controls are buttons (keyboard reachable)", ["nav-home", "nav-new", "nav-records", "btn-theme", "card-file", "card-rec", "btn-all", "btn-pick", "btn-start", "btn-rec-start", "btn-rec-stop", "tab-file", "tab-rec", "dlg-close", "btn-stop", "r-copy", "r-save", "r-new", "diag-copy"].every(id => $(id).tagName === "BUTTON"));
  check("tabs semantics", $("tabs").getAttribute("role") === "tablist" && $("tab-file").getAttribute("role") === "tab" && $("tab-file").getAttribute("aria-controls") === "panel-file" && $("panel-rec").getAttribute("role") === "tabpanel");
  check("focus ring style present", /:focus-visible\s*\{\s*outline/.test(html));
  check("reduced motion respected", /prefers-reduced-motion: reduce/.test(html));
  const narrow = (html.match(/@media \(max-width: 720px\) \{[\s\S]*?\n  \}/) || [""])[0];
  check("narrow screens: rail becomes a bottom bar, cards stack, dialog options stack", /\.rail \{ grid-row: 2; flex-direction: row/.test(narrow) && /start-card \{ flex-basis: 100%/.test(narrow) && /\.opts\.four \{ grid-template-columns: 1fr; \}/.test(narrow) && html.indexOf(narrow) > html.indexOf(".opts.four { grid-template-columns: repeat(2"), narrow.slice(0, 80));

  $("diag-copy").click(); await flush();
  check("diagnostics copy", env.clip && /받아쓰기 도구: @huggingface\/transformers 4\.3\.2/.test(env.clip) && /whisper-(small|base)/.test(env.clip) && /녹음하기\(MediaRecorder\): 있음/.test(env.clip));
  t.dom.window.close();

  // ================================================================ 녹음을 못 하는 브라우저
  {
    const u = makeDom({ gpu: { ok: true, f16: true }, noMic: true });
    await flush();
    u.$("card-rec").click();
    check("no MediaRecorder: plain message, record button disabled", u.dlgShown() && !u.$("rec-error").hidden && /이 브라우저에서는 녹음할 수 없어요/.test(u.$("rec-error").textContent) && u.$("btn-rec-start").disabled);
    check("no MediaRecorder: focus still inside dialog", u.$("dlg-new").contains(u.d.activeElement));
    u.$("tab-file").click();
    u.pick(u.$("file"), "파일로 하기.wav");
    check("no MediaRecorder: file tab usable", !u.$("btn-start").disabled);
    check("no JS errors (no-mic page)", u.errors.length === 0, u.errors);
    u.dom.window.close();
  }

  // ================================================================ 기록이 많을 때: 최근 6개, 예전 기록(kind 없음)은 파일
  {
    const base = new Date(2026, 11, 2, 17, 32).getTime();
    const recs = [];
    for (let i = 0; i < 8; i++) {
      const r = { id: "old" + i, title: "보기 기록 " + (i + 1), fileName: "보기" + i + ".m4a", createdAt: base - i * 86400000, duration: 60 + i, level: "normal", paragraphs: [{ start: 0, end: 5, text: "보기 문장 " + (i + 1) + " 입니다." }], segments: [] };
      if (i === 1) r.kind = "record";
      if (i === 2) r.kind = "file";
      recs.push(r);
    }
    recs.reverse(); // 저장소 순서와 상관없이 새것부터
    const u = makeDom({ gpu: { ok: false }, records: recs });
    await flush();
    const rows = Array.from(u.d.querySelectorAll("#recent-list li"));
    check("recent list: at most 6, newest first", rows.length === 6 && rows.map(li => li.querySelector(".t").textContent).join("|") === [1, 2, 3, 4, 5, 6].map(n => "보기 기록 " + n).join("|"), rows.map(li => li.querySelector(".t").textContent));
    check("recent list: date-time format", rows[0].querySelector(".when").textContent === "2026년 12월 2일 오후 5:32", rows[0].querySelector(".when").textContent);
    check("old record without kind shows 파일", rows[0].querySelector(".k").textContent === "파일" && rows[0].querySelector(".dot.file") && rows[1].querySelector(".k").textContent === "녹음" && rows[1].querySelector(".dot.record"));
    check("내 기록 shows all 8", u.d.querySelectorAll("#rec-list li").length === 8 && u.d.querySelectorAll("#rec-list .m").length === 8);
    rows[3].querySelector(".open").click();
    check("recent row opens that record", u.view() === "view-result" && u.$("r-title").value === "보기 기록 4" && /파일/.test(u.$("r-meta").textContent) && u.$("nav-records").getAttribute("aria-current") === "page");
    u.$("nav-home").click();
    check("home again after result", u.view() === "view-home" && u.$("nav-home").getAttribute("aria-current") === "page");
    check("no JS errors (many records)", u.errors.length === 0, u.errors);
    u.dom.window.close();
  }

  // ================================================================ 지어낸 말 거르기 + 말소리 없는 창 건너뛰기
  {
    const u = makeDom({ gpu: { ok: true, f16: true } });
    await flush();
    u.startFile("잡음 회의.m4a");
    await flush();
    const wk = u.env.workers[0];
    wk.emit({ type: "vad", ok: true });
    wk.emit({ type: "ready", device: "webgpu", version: "4.3.2", vad: true });
    const N = 6, total = 70 * SR;
    const bound = i => Math.round(i * total / N);
    const win = (i, chunks, extra) => Object.assign({ type: "window", index: i, start: bound(i), end: bound(i + 1), startSec: bound(i) / SR, durSec: (bound(i + 1) - bound(i)) / SR, chunks }, extra || {});
    u.env.clock += 10000;
    wk.emit(win(0, [], { noSpeech: true, speechSec: 0.1, vad: true }));
    check("noSpeech window: progress still moves", u.$("run-stage").textContent === "받아쓰는 중 … 17%" && u.$("run-bar").getAttribute("aria-valuenow") === "17", u.$("run-stage").textContent);
    u.env.clock += 10000;
    wk.emit(win(1, [{ timestamp: [2, 6], text: " 한글자막 by 홍길동" }], { speechSec: 3, vad: true }));
    wk.emit(win(2, [{ timestamp: [0, 2], text: " 아 아" }, { timestamp: [5, 6], text: " 음..." }], { speechSec: 2, vad: true }));
    wk.emit(win(3, [{ timestamp: [1, 3], text: " 안녕하세요." }, { timestamp: [6, 9], text: " 감사합니다." }], { speechSec: 4, vad: true }));
    wk.emit(win(4, [], { noSpeech: true, speechSec: 0, vad: true }));
    check("junk windows add nothing to live text", u.$("live").textContent === "", u.$("live").textContent);
    check("remaining-time guess still shown while skipping", /흐른 시간/.test(u.$("run-sub").textContent) && /남음/.test(u.$("run-sub").textContent), u.$("run-sub").textContent);
    u.env.clock += 10000;
    wk.emit(win(5, [{ timestamp: [1, 4], text: " 회의를 시작할게요." }, { timestamp: [4.5, 8], text: " 네" }, { timestamp: [9, 11], text: " 예산부터 봐요." }], { speechSec: 10, vad: true, retried: true, retryUsed: true }));
    wk.emit({ type: "done" });
    await flush();
    const texts = Array.from(u.d.querySelectorAll("#r-paras .ptext")).map(x => x.textContent);
    const stamps = Array.from(u.d.querySelectorAll("#r-paras .stamp")).map(x => x.textContent);
    const s5 = Math.floor(bound(5) / SR + 1);
    check("only the normal text appears", texts.length === 1 && texts[0] === "회의를 시작할게요. 네 예산부터 봐요.", texts);
    check("stamp of the kept text is right", stamps.length === 1 && stamps[0] === "[" + L.fmtStamp(s5) + "]", [stamps, s5]);
    check("skipped-count line shown on result", !u.$("r-skip").hidden && u.$("r-skip").textContent === "말소리가 없는 구간 2곳은 건너뛰었어요.", u.$("r-skip").textContent);
    check("skip line sits next to the meta line", u.$("r-skip").previousElementSibling === u.$("r-speed") && u.$("r-speed").previousElementSibling === u.$("r-meta"));
    await flush();
    const rec = Array.from(u.env.idb._stores.records.map.values())[0];
    check("record stores skipped and retried counts", rec && rec.skippedNoSpeech === 2 && rec.retriedWindows === 1 && rec.segments.length === 3, rec && [rec.skippedNoSpeech, rec.retriedWindows]);
    check("diagnostics show speech detector on", /말소리 찾기\(onnx-community\/silero-vad\): 켜짐/.test(u.$("diag-text").textContent), u.$("diag-text").textContent);
    check("no JS errors (junk filtering)", u.errors.length === 0, u.errors);
    u.dom.window.close();
  }
  {
    // 말소리 찾기가 꺼졌을 때: 진단에 적고, 건너뛴 곳이 없으면 줄을 숨김
    const u = makeDom({ gpu: { ok: true, f16: true } });
    await flush();
    u.startFile("보통 회의.m4a");
    await flush();
    const wk = u.env.workers[0];
    wk.emit({ type: "vad", ok: false, detail: "Error: no vad" });
    finishJob(u, wk);
    await flush();
    check("detector off: noted in diagnostics", /말소리 찾기\(onnx-community\/silero-vad\): 꺼짐 — Error: no vad/.test(u.$("diag-text").textContent));
    check("no skipped windows: line hidden", u.$("r-skip").hidden && u.view() === "view-result");
    u.dom.window.close();
  }

  // ================================================================ 들으면서 지금 문장 칠하기
  {
    const u = makeDom({ gpu: { ok: true, f16: true } });
    const { $: q, d: dd, w: ww, env: en } = u;
    await flush();
    u.startFile("문장 회의.m4a");
    await flush();
    finishJob(u, en.workers[0]);
    await flush();
    const rec = u.st().cur.rec;
    const audio = q("r-audio");
    const pieces = () => Array.from(dd.querySelectorAll("#r-paras .piece"));
    const nowText = () => Array.from(dd.querySelectorAll("#r-paras .piece.now")).map(x => x.textContent);
    const fire = (t, ev) => { audio.currentTime = t; audio.dispatchEvent(new ww.Event(ev || "timeupdate")); };
    check("each segment is its own span inside the paragraphs", pieces().length === rec.segments.length && pieces().map(p => p.textContent).join("|") === rec.segments.map(x => x.text).join("|"), pieces().map(p => p.textContent));
    check("paragraph text unchanged character for character", Array.from(dd.querySelectorAll("#r-paras .ptext")).map(x => x.textContent).join("\n") === rec.paragraphs.map(p => p.text).join("\n"));
    check("nothing highlighted before playing", nowText().length === 0);
    fire(5);
    check("timeupdate highlights the sentence being played", nowText().join() === "예산이 조금 모자라요.", nowText());
    fire(10.5);
    check("gap keeps the previous sentence highlighted", nowText().join() === "예산이 조금 모자라요.", nowText());
    fire(12.2);
    check("next sentence takes over when it starts", nowText().join() === "일정은 다음 주로 미뤄요." && dd.querySelectorAll(".piece.now").length === 1, nowText());
    fire(1, "seeking");
    check("seeking back moves the highlight", nowText().join() === "오늘 회의는 예산 이야기부터 할게요.", nowText());
    fire(53, "seeked");
    check("seeked into the last paragraph", /^마지막으로 예산과 일정을 정리할게요\.$/.test(nowText().join()), nowText());
    check("paused: highlight stays when no more events", (() => { audio.currentTime = 2; return nowText().join() === "마지막으로 예산과 일정을 정리할게요."; })());

    // 자동으로 굴리기: 듣는 중 + 보이는 곳 밖이면 scrollIntoView({block:"nearest"})
    const scrolled = [];
    ww.Element.prototype.scrollIntoView = function (o) { scrolled.push({ el: this, o }); };
    q("main").getBoundingClientRect = () => ({ top: 0, bottom: 500, left: 0, right: 800, height: 500, width: 800 });
    const placeAt = top => { ww.HTMLElement.prototype.getBoundingClientRect = function () { return { top, bottom: top + 20, left: 0, right: 100, height: 20, width: 100 }; }; };
    placeAt(900);
    fire(5); // 멈춰 있음 (paused true)
    check("paused: no auto-scroll", scrolled.length === 0);
    Object.defineProperty(audio, "paused", { configurable: true, get: () => false });
    fire(12.2);
    check("playing + out of view: scrolled into view (nearest)", scrolled.length === 1 && scrolled[0].el.textContent === "일정은 다음 주로 미뤄요." && scrolled[0].o && scrolled[0].o.block === "nearest", scrolled.map(x => x.el.textContent));
    fire(12.5);
    check("same sentence: no repeated scroll", scrolled.length === 1);
    placeAt(200);
    fire(25);
    check("playing + already visible: no scroll", scrolled.length === 1 && nowText().join() === "예산을 다시 봐야 해요.", nowText());
    placeAt(900);
    q("main").dispatchEvent(new ww.Event("wheel"));
    fire(31);
    check("user scrolled a moment ago: no auto-scroll", scrolled.length === 1 && nowText().join() === "일정이 빠듯해요.", nowText());
    en.clock += 5000;
    fire(53);
    check("a few seconds after user scroll: auto-scroll again", scrolled.length === 2, scrolled.length);
    en.clock += 1000;
    q("main").dispatchEvent(new ww.Event("scroll"));
    fire(57);
    check("scroll event (scrollbar/keys) also pauses auto-scroll", scrolled.length === 2 && nowText().join() === "일정 확인 부탁드려요.", nowText());
    en.clock += 5000;

    // 문장 누르기
    const playedA = en.played;
    const target = pieces().find(p => p.textContent === "예산이 조금 모자라요.");
    target.click();
    check("click while playing: seeks to sentence start and keeps playing", audio.currentTime === 4.2 && en.played === playedA + 1 && nowText().join() === "예산이 조금 모자라요.", [audio.currentTime, en.played - playedA]);
    Object.defineProperty(audio, "paused", { configurable: true, get: () => true });
    pieces().find(p => p.textContent === "일정이 빠듯해요.").click();
    check("click while paused: seeks without playing", Math.abs(audio.currentTime - (rec.segments.find(x => x.text === "일정이 빠듯해요.").start)) < 1e-9 && en.played === playedA + 1 && nowText().join() === "일정이 빠듯해요.", [audio.currentTime, en.played - playedA]);
    const sel = dd.getSelection(); const range = dd.createRange(); range.selectNodeContents(target); sel.removeAllRanges(); sel.addRange(range);
    target.click();
    check("click with text selected (copying) does not seek", nowText().join() === "일정이 빠듯해요.");
    sel.removeAllRanges();
    dd.querySelectorAll("#r-paras .stamp")[0].click();
    check("stamp click still seeks, plays and highlights", audio.currentTime === 0 && en.played === playedA + 2 && nowText().join() === "오늘 회의는 예산 이야기부터 할게요.");

    // 찾기와 함께
    fire(5);
    u.type("r-q", "예산");
    const marks = Array.from(dd.querySelectorAll("#r-paras mark"));
    check("search marks inside sentence spans, count unchanged", marks.length === 4 && q("r-count").textContent === "4곳" && marks.every(m => m.parentElement.classList.contains("piece")), [marks.length, q("r-count").textContent]);
    check("highlight survives search re-render", nowText().join() === "예산이 조금 모자라요." && dd.querySelector(".piece.now mark") && dd.querySelector(".piece.now mark").textContent === "예산");
    fire(12.2);
    check("highlight moves while search is on", nowText().join() === "일정은 다음 주로 미뤄요." && dd.querySelectorAll("#r-paras mark").length === 4);
    u.type("r-q", "요. 예산");
    // "…요. 예산…" 은 두 문단에 한 번씩: 조각 경계를 넘는 찾은 글자는 한 곳으로 세고, 표시는 조각·빈칸·조각 세 토막
    check("match across two sentences counted once", q("r-count").textContent === "2곳" && dd.querySelectorAll("#r-paras mark").length === 6, [q("r-count").textContent, dd.querySelectorAll("#r-paras mark").length]);
    check("text still identical with search + highlight", Array.from(dd.querySelectorAll("#r-paras .ptext")).map(x => x.textContent).join("\n") === rec.paragraphs.map(p => p.text).join("\n"));
    u.type("r-q", "");

    q("r-copy").click(); await flush();
    check("copy output unchanged (stamps)", en.clip === L.toTxt(rec.paragraphs, true).replace(/^﻿/, ""), en.clip);
    q("r-ts").checked = false;
    q("r-copy").click(); await flush();
    check("copy output unchanged (no stamps)", en.clip === L.toTxt(rec.paragraphs, false).replace(/^﻿/, ""));
    q("r-save").click();
    const blob = en.blobs[en.blobs.length - 1];
    const txt = await new Promise(res => { const fr = new ww.FileReader(); fr.onload = () => res(fr.result); fr.readAsText(blob); });
    check("saved file unchanged", txt.replace(/^﻿/, "") === L.toTxt(rec.paragraphs, false).replace(/^﻿/, ""));
    q("r-ts").checked = true;
    check("no JS errors (highlight)", u.errors.length === 0, u.errors);
    u.dom.window.close();
  }
  {
    // 예전 기록: 조각(segments) 없음 → 문단 전체를 시각 범위로 칠함. 소리가 없으면 문장 누르기는 다시 고르라고 함.
    const old = { id: "oldA", title: "예전 회의", fileName: "예전.m4a", createdAt: T0 - 86400000, duration: 60, level: "normal",
      paragraphs: [{ start: 0, end: 10, text: "첫 문단이에요. 둘째 문장이에요." }, { start: 20, end: 30, text: "둘째 문단이에요." }] };
    const u = makeDom({ gpu: { ok: false }, records: [old] });
    await flush();
    u.d.querySelector("#recent-list .open").click();
    const audio = u.$("r-audio");
    const pieces = Array.from(u.d.querySelectorAll("#r-paras .piece"));
    check("old record: one span per paragraph", pieces.length === 2 && pieces[0].textContent === old.paragraphs[0].text);
    check("old record: no skip line", u.$("r-skip").hidden);
    const played = u.env.played;
    pieces[1].click();
    check("old record without audio: sentence click asks to re-pick", u.env.played === played && /다시 골라/.test(u.$("r-msg").textContent) && u.d.activeElement === u.$("r-repick-btn") && !u.d.querySelector(".piece.now"));
    audio.currentTime = 25; audio.dispatchEvent(new u.w.Event("timeupdate"));
    check("old record without audio: no highlight", !u.d.querySelector(".piece.now"));
    u.pick(u.$("r-repick-file"), "예전.m4a");
    audio.currentTime = 25; audio.dispatchEvent(new u.w.Event("timeupdate"));
    check("old record after re-pick: whole paragraph highlighted by its time", u.d.querySelectorAll(".piece.now").length === 1 && u.d.querySelector(".piece.now").textContent === "둘째 문단이에요.");
    audio.currentTime = 15; audio.dispatchEvent(new u.w.Event("timeupdate"));
    check("old record: gap between paragraphs keeps the earlier one", u.d.querySelector(".piece.now").textContent === old.paragraphs[0].text);
    check("no JS errors (old record)", u.errors.length === 0, u.errors);
    u.dom.window.close();
  }
  // ================================================================ 시험용 Cohere
  {
    // 그래픽 가속이 없어도 고를 수 있고, 스스로 고르지는 않음
    {
      // 2026-12-13 부터는 스위치 없이도 보임 (실제 브라우저에서 CPU 로 돌아가는 것을 확인함). 스스로 고르지는 않음
      const h = makeDom({ gpu: { ok: true, f16: true } });
      await flush();
      const hc = h.d.querySelector('input[name="level"][value="cohere"]');
      check("cohere: shown without a switch, selectable, not picked", h.$("lv-cohere-opt").hidden === false && hc.disabled === false && hc.checked === false && h.d.querySelector('input[name="lang"][value="auto"]').disabled === true);
      check("cohere shown: the other three levels unchanged", h.d.querySelector('input[name="level"][value="accurate"]').checked && !h.d.querySelector('input[name="level"][value="fast"]').disabled);
      h.dom.window.close();
      // 시험 고리로 끄면 숨김
      const off = makeDom({ gpu: { ok: true, f16: true }, cohere: false });
      await flush();
      const oc = off.d.querySelector('input[name="level"][value="cohere"]');
      check("cohere: hidden and off when switched off", off.$("lv-cohere-opt").hidden === true && oc.disabled === true && oc.checked === false);
      off.dom.window.close();
    }
    const u = makeDom({ gpu: { ok: false, reason: "no-api" }, cohere: true });
    await flush();
    const co = u.d.querySelector('input[name="level"][value="cohere"]');
    check("cohere switched on: shown", u.$("lv-cohere-opt").hidden === false);
    check("cohere: fourth choice, labelled as a trial", u.d.querySelectorAll('input[name="level"]').length === 4 && /Cohere \(시험용\)/.test(co.closest("label").textContent));
    check("cohere: selectable without WebGPU, not the default", co.disabled === false && co.checked === false && u.d.querySelector('input[name="level"][value="normal"]').checked);
    check("cohere: note says trial, slow and rough sentence times, with the download size", /시험/.test(u.$("lv-cohere-d").textContent) && /느리/.test(u.$("lv-cohere-d").textContent) && /어림/.test(u.$("lv-cohere-d").textContent) && /약 350MB/.test(u.$("lv-cohere-sz").textContent), [u.$("lv-cohere-d").textContent, u.$("lv-cohere-sz").textContent]);
    u.$("card-file").click(); u.pick(u.$("file"), "시험 회의.m4a");
    co.checked = true; co.dispatchEvent(new u.w.Event("change", { bubbles: true }));
    const auto = u.d.querySelector('input[name="lang"][value="auto"]');
    check("cohere: 자동 language becomes available with a note", auto.disabled === false && /Cohere/.test(u.$("lang-auto-note").textContent));
    auto.checked = true;
    u.$("btn-start").click();
    await flush();
    const wk = u.env.workers[0], job = wk.posted[0].m;
    check("cohere: worker asked for the trial model on wasm q4, language left to the model", job.engine === "cohere" && job.model === "kaptionai/cohere-transcribe-2-nano-web" && job.device === "wasm" && job.dtype === "q4" && job.wasmDtype === "q4" && job.language == null, job && { engine: job.engine, device: job.device, dtype: job.dtype, language: job.language });
    check("cohere: diagnostics say it is loading before the worker is ready", /Cohere 시험용\(직접 돌림\): 불러오는 중/.test(u.$("diag-text").textContent));
    wk.emit({ type: "ready", device: "wasm", dtype: "q4", version: "4.3.2", info: "tokens=16384 kind=Unigram decoder=Metaspace" });
    const W = job.windows;
    W.forEach((x, i) => {
      u.env.clock += 20000;
      wk.emit({ type: "window", index: i, start: x.start, end: x.end, startSec: x.start / SR, durSec: (x.end - x.start) / SR, chunks: WIN[i % WIN.length], wordTimes: false, cohere: { text: "", tokens: 41, stopped: "eos", encMs: 5200, decMs: 3100 } });
    });
    wk.emit({ type: "done" });
    await flush();
    const stored = Array.from(u.env.idb._stores.records.map.values());
    check("cohere: job completes and the record keeps the level", u.view() === "view-result" && stored.length === 1 && stored[0].level === "cohere" && stored[0].paragraphs.length > 0, stored.map(x => x.level));
    check("cohere: diagnostics show level, model, variant, token table and the last window's timing", /고른 정확도: Cohere \(시험용\)/.test(u.$("diag-text").textContent) && /고른 모델: kaptionai\/cohere-transcribe-2-nano-web \(wasm\)/.test(u.$("diag-text").textContent) && /모델 형식\(dtype\): q4/.test(u.$("diag-text").textContent) && /Cohere 시험용\(직접 돌림\): tokens=16384 kind=Unigram decoder=Metaspace/.test(u.$("diag-text").textContent) && /Cohere 마지막 조각: \d+초 조각, 특징\+encoder 5200ms, decoder 3100ms, 토큰 41개, 끝난 까닭 eos/.test(u.$("diag-text").textContent), u.$("diag-text").textContent);
    u.$("nav-records").click();
    check("cohere: record list shows the level name", /Cohere \(시험용\)/.test(u.d.querySelector("#rec-list li").textContent), u.d.querySelector("#rec-list li").textContent);
    // 다른 정확도로 바꾸면 ‘자동’은 다시 막히고 한국어로 돌아감
    u.$("nav-new").click();
    const co2 = u.d.querySelector('input[name="level"][value="cohere"]'), auto2 = u.d.querySelector('input[name="lang"][value="auto"]');
    const fast = u.d.querySelector('input[name="level"][value="fast"]');
    fast.checked = true; fast.dispatchEvent(new u.w.Event("change", { bubbles: true }));
    check("leaving cohere: 자동 disabled again, 한국어 chosen", auto2.disabled === true && auto2.checked === false && u.d.querySelector('input[name="lang"][value="ko"]').checked && !co2.checked);
    check("no JS errors (cohere, no GPU)", u.errors.length === 0, u.errors);
    u.dom.window.close();
  }
  {
    // 불러오지 못하면 알아듣기 쉬운 안내 + 진단에 도구의 오류
    const u = makeDom({ gpu: { ok: true, f16: true }, cohere: true, cohereGpu: true });
    await flush();
    check("cohere: with WebGPU 정확하게 stays the automatic choice", u.d.querySelector('input[name="level"][value="accurate"]').checked && /약 350MB/.test(u.$("lv-cohere-sz").textContent), u.$("lv-cohere-sz").textContent);
    u.$("card-file").click(); u.pick(u.$("file"), "시험 회의.m4a");
    const co = u.d.querySelector('input[name="level"][value="cohere"]');
    co.checked = true; co.dispatchEvent(new u.w.Event("change", { bubbles: true }));
    u.$("btn-start").click();
    await flush();
    const wk = u.env.workers[0], job = wk.posted[0].m;
    check("cohere with the GPU trial switch: worker asked for webgpu q4, Korean kept", job.device === "webgpu" && job.dtype === "q4" && job.wasmDtype === "q4" && job.language === "ko", { device: job.device, dtype: job.dtype, language: job.language });
    wk.emit({ type: "stage", stage: "download" });
    wk.emit({ type: "error", stage: "download", detail: "Error: cohere tokenizer download failed: HTTP 503", engine: "cohere", device: "webgpu", dtype: "q4" });
    await flush();
    const msg = u.$("start-error-text").textContent;
    check("cohere load failure: plain message that suggests the other levels", u.view() === "view-home" && !u.$("start-error").hidden && /시험용 Cohere 모델을 이 브라우저에서 시작하지 못했어요/.test(msg) && /인터넷 연결과 남은 저장 공간/.test(msg) && /‘정확하게’나 ‘빠르게’/.test(msg), msg);
    check("cohere load failure: technical text in details and diagnostics", /tokenizer download failed: HTTP 503/.test(u.$("start-error-detail").textContent) && /받아쓰기 도구가 알려 준 오류: Error: cohere tokenizer download failed: HTTP 503/.test(u.$("diag-text").textContent) && /모델 형식\(dtype\): q4/.test(u.$("diag-text").textContent) && /4\.3\.2/.test(u.$("diag-text").textContent));
    check("cohere load failure: worker stopped", wk.terminated);
    check("no JS errors (cohere load failure)", u.errors.length === 0, u.errors);
    u.dom.window.close();
  }
  {
    // 그래픽 가속이 있어도 스위치 없이는 CPU 로 돌림 (실제 브라우저에서 확인한 길)
    const u = makeDom({ gpu: { ok: true, f16: true }, cohere: true });
    await flush();
    u.$("card-file").click(); u.pick(u.$("file"), "시험 회의.m4a");
    const co = u.d.querySelector('input[name="level"][value="cohere"]');
    co.checked = true; co.dispatchEvent(new u.w.Event("change", { bubbles: true }));
    u.$("btn-start").click();
    await flush();
    const job = u.env.workers[0].posted[0].m;
    check("cohere with WebGPU but no switch: worker asked for wasm q4", job.engine === "cohere" && job.device === "wasm" && job.dtype === "q4", { device: job.device, dtype: job.dtype });
    check("cohere on CPU: the run screen says so", /CPU로 받아써요/.test(u.$("run-device").textContent), u.$("run-device").textContent);
    u.dom.window.close();
  }
  {
    // 받아쓰는 중 오류: 그래픽 가속이 없는 PC에는 ‘빠르게’나 ‘보통’을 권함
    const u = makeDom({ gpu: { ok: false }, cohere: true });
    await flush();
    u.$("card-file").click(); u.pick(u.$("file"), "시험 회의.m4a");
    const co = u.d.querySelector('input[name="level"][value="cohere"]');
    co.checked = true; co.dispatchEvent(new u.w.Event("change", { bubbles: true }));
    u.$("btn-start").click();
    await flush();
    const wk = u.env.workers[0];
    wk.emit({ type: "ready", device: "wasm", dtype: "q4", version: "4.3.2" });
    wk.emit({ type: "error", stage: "transcribe", detail: "RangeError: Out of memory", engine: "cohere", device: "wasm", dtype: "q4" });
    await flush();
    check("cohere run failure without GPU: suggests 빠르게 or 보통", /받아쓰는 중에 문제가 생겼어요/.test(u.$("start-error-text").textContent) && /‘빠르게’나 ‘보통’/.test(u.$("start-error-text").textContent), u.$("start-error-text").textContent);
    u.dom.window.close();
  }
  check("version tags match in the page and the worker", (() => {
    const tags = (html.match(/(?:lib|worker)\.js\?v=(\w+)/g) || []).concat(fs.readFileSync(path.join(ROOT, "web", "worker.js"), "utf8").match(/lib\.js\?v=(\w+)/g) || []).map(x => x.split("=")[1]);
    return tags.length === 3 && tags.every(x => x === tags[0]);
  })());

  check("highlight colour: --now variable for light and dark, rounded, clone", /--now: #d4d4d4; --now-ink: #111111;/.test(html) && /\[data-theme="dark"\][^}]*--now: #4a4a4a; --now-ink: #ffffff;/.test(html) &&
    /\.piece\.now \{[^}]*background: var\(--now\);[^}]*color: var\(--now-ink\);[^}]*box-decoration-break: clone;/.test(html) && /\.ptext \.piece \{[^}]*border-radius: 4px;/.test(html));

  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });

function st_recording(t) { return t.st().recording === true; }
