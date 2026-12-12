// 소리글 웹 시험판 — 화면 시험 (jsdom + 가짜 일꾼 + 가짜 AudioContext + 가짜 IndexedDB)
// 쓰는 법: node web/test/ui.test.js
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
const page = html.replace('<script src="lib.js"></script>', () => "<script>" + libSrc + "</script>");

// ---------------------------------------------------------------- 가짜 IndexedDB (이 페이지가 쓰는 만큼만)
function fakeIndexedDB() {
  const stores = {};
  let created = false;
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

function makeDom(opts) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e && (e.stack || e.message) || e)));
  vc.on("error", e => errors.push(String(e)));
  const env = { workers: [], ctxs: [], clock: 1_000_000_000, idb: fakeIndexedDB(), blobs: [], played: 0 };
  const dom = new JSDOM(page, {
    url: "http://localhost/sorigle/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      class FakeWorker {
        constructor() { this.posted = []; this.terminated = false; this.onmessage = null; this.onerror = null; env.workers.push(this); }
        postMessage(m, t) { this.posted.push({ m, t }); }
        terminate() { this.terminated = true; }
        emit(d) { if (this.onmessage) this.onmessage({ data: d }); }
      }
      w.sorigulHooks = {
        createWorker: () => new FakeWorker(),
        createAudioContext: o => {
          const ctx = {
            opts: o, closed: false,
            close() { this.closed = true; return Promise.resolve(); },
            decodeAudioData(buf) {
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
  return { dom, w, d, $, env, errors, pick, type };
}

// 모델이 내놓을 법한 조각 (각 조각 안의 시각, 일부는 끝 시각이 null)
const WIN = [
  [{ timestamp: [0, 4], text: " 오늘 회의는 예산 이야기부터 할게요." }, { timestamp: [4.2, 9], text: " 예산이 조금 모자라요." }, { timestamp: [12, null], text: " 일정은 다음 주로 미뤄요." }],
  [{ timestamp: [0, 3], text: " 예산을 다시 봐야 해요." }, { timestamp: [3, 6], text: " ..." }, { timestamp: [6, 9], text: " 일정이 빠듯해요." }],
  [{ timestamp: [1, 5], text: " 마지막으로 예산과 일정을 정리할게요." }, { timestamp: [5, 8], text: " 일정 확인 부탁드려요." }],
];

(async () => {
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
    check("privacy line present", /올리지 않아요/.test(t.$("privacy").textContent) && /Hugging Face/.test(t.$("privacy").textContent));
    check("diagnostics show library version + no WebGPU", /4\.3\.2/.test(t.$("diag-text").textContent) && /WebGPU\): 없음/.test(t.$("diag-text").textContent), t.$("diag-text").textContent);
    // CPU 로 돌릴 때 일꾼에게 wasm 을 넘기는지
    t.pick(t.$("file"), "짧은녹음.mp3");
    t.$("btn-start").click();
    await flush();
    const job = t.env.workers[0] && t.env.workers[0].posted[0] && t.env.workers[0].posted[0].m;
    check("no WebGPU: worker asked for wasm + q8", job && job.device === "wasm" && job.dtype === "q8" && job.model === "onnx-community/whisper-small", job && { device: job.device, dtype: job.dtype });
    check("no JS errors (no-GPU page)", t.errors.length === 0, t.errors);
    t.dom.window.close();
  }

  // ================================================================ 그래픽 가속이 있는 PC: 처음부터 끝까지
  const t = makeDom({ gpu: { ok: true, f16: true, info: { vendor: "fakevendor", architecture: "fakearch" } } });
  const { $, d, w, env } = t;
  await flush();
  check("WebGPU: 정확하게 enabled", !d.querySelector('input[name="level"][value="accurate"]').disabled);
  check("WebGPU: status says acceleration available", /쓸 수 있어요/.test($("gpu-text").textContent));
  check("WebGPU: turbo size shown", /약 1\.6GB/.test($("lv-accurate-sz").textContent), $("lv-accurate-sz").textContent);
  check("diagnostics show adapter info", /fakevendor/.test($("diag-text").textContent));
  check("header text", /소리글 웹 시험판/.test(d.querySelector(".brand").textContent));
  check("records empty note", !$("rec-empty").hidden && $("rec-list").hidden);
  check("records-only-in-this-browser note", /이 브라우저 안에만/.test(d.getElementById("view-start").textContent));

  t.pick($("file"), "회의 녹음.m4a");
  check("file name shown, start enabled", $("fname").textContent === "회의 녹음.m4a" && !$("btn-start").disabled);
  $("btn-start").click();
  check("running card shown with decode stage", !$("view-run").hidden && $("view-start").hidden && $("run-stage").textContent === "녹음 파일을 읽는 중");
  check("status text is aria-live polite", $("run-stage").getAttribute("aria-live") === "polite");
  check("progressbar indeterminate while decoding", $("run-bar").getAttribute("role") === "progressbar" && !$("run-bar").hasAttribute("aria-valuenow"));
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
  check("job: model/device/dtype/language", job.model === "onnx-community/whisper-small" && job.device === "webgpu" && job.dtype.decoder_model_merged === "q4" && job.language === "ko" && job.wasmDtype === "q8", job && { m: job.model, d: job.device, l: job.language });
  check("job: windows <= 30 s, cut in quiet gaps", job.windows.length === 3 && job.windows.every(x => x.end - x.start <= 30 * SR) && job.windows[0].end / SR >= 24 && job.windows[0].end / SR <= 24.6, job.windows);
  check("diagnostics show chosen model", /whisper-small/.test($("diag-text").textContent));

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

  check("result view shown", !$("view-result").hidden && $("view-run").hidden);
  check("worker terminated after done", wk.terminated);
  check("title = file name without extension", $("r-title").value === "회의 녹음");
  check("speed sentence", $("r-speed").textContent === "녹음 1분 10초를 1분 만에 받아썼어요", $("r-speed").textContent);
  check("meta line has length and level", /길이 1분 10초/.test($("r-meta").textContent) && /보통/.test($("r-meta").textContent), $("r-meta").textContent);
  check("audio player uses object URL of the picked file", !$("r-player").hidden && $("r-audio").getAttribute("src").startsWith("blob:fake/") && $("r-repick").hidden);
  const stamps = Array.from(d.querySelectorAll("#r-paras .stamp"));
  const texts = Array.from(d.querySelectorAll("#r-paras .ptext")).map(x => x.textContent);
  check("paragraphs built (pause >= 2 s splits)", stamps.length >= 3 && texts[0].startsWith("오늘 회의는 예산 이야기부터 할게요. 예산이 조금 모자라요."), texts);
  check("stamps formatted mm:ss", stamps[0].textContent === "[00:00]" && stamps.every(s => /^\[\d\d:\d\d\]$/.test(s.textContent)), stamps.map(s => s.textContent));
  const secondStamp = stamps[1].textContent;
  check("second paragraph starts at 12 s (pause rule)", secondStamp === "[00:12]", secondStamp);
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
  check("record saved in IndexedDB", stored.length === 1 && stored[0].title === "회의 녹음" && !stored[0].stopped && stored[0].paragraphs.length === stamps.length && stored[0].level === "normal", stored.map(s => s.title));
  check("record stores speed facts", stored[0] && Math.round(stored[0].workSec) === 60 && stored[0].duration === 70);

  // 제목 고치기
  $("r-title").value = "3월 예산 회의";
  $("r-title").dispatchEvent(new w.Event("change"));
  await flush();
  check("title edit saved", env.idb._stores.records.map.get(stored[0].id).title === "3월 예산 회의");

  $("r-new").click();
  check("new transcription returns to start", !$("view-start").hidden && $("view-result").hidden);
  check("record list shows the record", d.querySelectorAll("#rec-list li").length === 1 && /3월 예산 회의/.test($("rec-list").textContent));
  const ev2 = new w.Event("beforeunload", { cancelable: true });
  w.dispatchEvent(ev2);
  check("no beforeunload warning when idle", ev2.defaultPrevented === false);

  // ================================================================ 그만하기
  t.pick($("file"), "긴 회의.m4a");
  $("btn-start").click();
  await flush();
  const wk2 = env.workers[1];
  const job2 = wk2.posted[0].m;
  wk2.emit({ type: "ready", device: "webgpu" });
  env.clock += 30000;
  wk2.emit({ type: "window", index: 0, start: job2.windows[0].start, end: job2.windows[0].end, startSec: 0, durSec: job2.windows[0].end / SR, chunks: WIN[0] });
  $("btn-stop").click();
  await flush();
  check("stop terminates worker", wk2.terminated === true);
  check("stop keeps partial text as result", !$("view-result").hidden && !$("r-stopped").hidden && /중간에 멈춤/.test($("r-stopped").textContent));
  check("stopped speed sentence", /^녹음 1분 10초 중 앞 \d+초를 30초 만에 받아썼어요$/.test($("r-speed").textContent), $("r-speed").textContent);
  const stored2 = Array.from(env.idb._stores.records.map.values()).find(r => r.title === "긴 회의");
  check("stopped record saved with 중간에 멈춤 flag", stored2 && stored2.stopped === true && stored2.paragraphs.length >= 1);
  $("r-new").click();
  check("list marks stopped record", /중간에 멈춤/.test($("rec-list").textContent) && d.querySelectorAll("#rec-list li").length === 2);

  // ================================================================ 내 기록: 열기, 이름 바꾸기, 지우기
  const openBtn = Array.from(d.querySelectorAll("#rec-list .open")).find(b => /3월 예산 회의/.test(b.textContent));
  openBtn.click();
  check("open old record shows result", !$("view-result").hidden && $("r-title").value === "3월 예산 회의");
  check("old record: repick prompt instead of player", $("r-player").hidden && !$("r-repick").hidden && /다시 골라 주세요/.test($("r-repick").textContent));
  const playedBefore = env.played;
  d.querySelector("#r-paras .stamp").click();
  check("old record: stamp click asks to repick", env.played === playedBefore && /다시 골라/.test($("r-msg").textContent));
  t.pick($("r-repick-file"), "회의 녹음.m4a");
  check("repick shows player", !$("r-player").hidden && $("r-repick").hidden);
  d.querySelectorAll("#r-paras .stamp")[1].click();
  check("after repick stamp seeks", $("r-audio").currentTime === 12 && env.played === playedBefore + 1);
  $("r-new").click();

  env.promptAnswer = "예산 회의 (고침)";
  Array.from(d.querySelectorAll("#rec-list li")).find(li => /3월 예산 회의/.test(li.textContent)).querySelector(".rename").click();
  await flush();
  check("rename updates list and storage", /예산 회의 \(고침\)/.test($("rec-list").textContent) && Array.from(env.idb._stores.records.map.values()).some(r => r.title === "예산 회의 (고침)"));
  env.confirmAnswer = false;
  Array.from(d.querySelectorAll("#rec-list li")).find(li => /긴 회의/.test(li.textContent)).querySelector(".delete").click();
  await flush();
  check("delete cancelled keeps record", d.querySelectorAll("#rec-list li").length === 2);
  env.confirmAnswer = true;
  Array.from(d.querySelectorAll("#rec-list li")).find(li => /긴 회의/.test(li.textContent)).querySelector(".delete").click();
  await flush();
  check("delete removes from list and storage", d.querySelectorAll("#rec-list li").length === 1 && env.idb._stores.records.map.size === 1);

  // ================================================================ 일꾼 오류
  t.pick($("file"), "오류.m4a");
  $("btn-start").click();
  await flush();
  const wk3 = env.workers[2];
  wk3.emit({ type: "stage", stage: "download" });
  wk3.emit({ type: "error", stage: "download", detail: "Error: fetch failed for decoder_model_merged_q4.onnx" });
  await flush();
  check("error returns to start with Korean message", !$("view-start").hidden && !$("start-error").hidden && /내려받거나 준비하지 못했어요/.test($("start-error-text").textContent), $("start-error-text").textContent);
  check("error details collapsed and hold technical text", $("start-error-details").open === false && /fetch failed/.test($("start-error-detail").textContent));
  check("error with no text: no partial button", $("btn-partial").hidden);
  check("worker terminated on error", wk3.terminated);

  // 받아쓴 뒤에 생긴 오류는 그때까지의 글을 남김
  $("btn-start").click();
  await flush();
  const wk4 = env.workers[3];
  const j4 = wk4.posted[0].m;
  wk4.emit({ type: "ready", device: "webgpu" });
  wk4.emit({ type: "window", index: 0, start: j4.windows[0].start, end: j4.windows[0].end, startSec: 0, durSec: j4.windows[0].end / SR, chunks: WIN[0] });
  wk4.emit({ type: "error", stage: "transcribe", detail: "RangeError: out of memory" });
  await flush();
  check("transcribe error message + partial saved", /받아쓰는 중에 문제가 생겼어요/.test($("start-error-text").textContent) && !$("btn-partial").hidden && Array.from(env.idb._stores.records.map.values()).some(r => r.stopped && r.title === "오류"));
  $("btn-partial").click();
  check("partial button opens stopped result", !$("view-result").hidden && !$("r-stopped").hidden);
  $("r-new").click();

  // 그래픽 가속 실패 → CPU
  $("btn-start").click();
  await flush();
  const wk5 = env.workers[4];
  wk5.emit({ type: "fallback", detail: "GPU device lost" });
  check("fallback notice shown", !$("run-notice").hidden && /CPU로 바꿔/.test($("run-notice").textContent));
  $("btn-stop").click();
  check("stop with no text: back to start with note", !$("view-start").hidden && /멈췄어요/.test($("start-error-text").textContent));

  // ================================================================ 소리 풀기 실패
  env.decodeFail = new w.RangeError("Array buffer allocation failed");
  $("btn-start").click();
  await flush();
  check("decode out-of-memory message", /메모리/.test($("start-error-text").textContent) && /설치판/.test($("start-error-text").textContent) && /RangeError/.test($("start-error-detail").textContent), $("start-error-text").textContent);
  check("AudioContext closed after failure", env.ctxs[env.ctxs.length - 1].closed);
  env.decodeFail = Object.assign(new Error("Unable to decode audio data"), { name: "EncodingError" });
  $("btn-start").click();
  await flush();
  check("decode unsupported message", /열 수 없어요/.test($("start-error-text").textContent) && !/메모리/.test($("start-error-text").textContent));
  env.decodeFail = null;

  // 전부 조용한 녹음: 일꾼을 만들지 않고 알려 줌
  env.silentAudio = true;
  const nWorkers = env.workers.length;
  $("btn-start").click();
  await flush();
  check("all-silent recording: no worker, plain message", env.workers.length === nWorkers && /말소리를 찾지 못했어요/.test($("start-error-text").textContent) && !$("view-start").hidden);
  env.silentAudio = false;
  check("no JS errors", t.errors.length === 0, t.errors);

  // 키보드: 주요 단추들은 진짜 button
  check("controls are buttons (keyboard reachable)", ["btn-pick", "btn-start", "btn-stop", "r-copy", "r-save", "r-new", "diag-copy"].every(id => $(id).tagName === "BUTTON"));
  check("focus ring style present", /:focus-visible\s*\{\s*outline/.test(html));
  check("reduced motion respected", /prefers-reduced-motion: reduce/.test(html));

  $("diag-copy").click(); await flush();
  check("diagnostics copy", env.clip && /받아쓰기 도구: @huggingface\/transformers 4\.3\.2/.test(env.clip) && /whisper-small/.test(env.clip));

  t.dom.window.close();
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
