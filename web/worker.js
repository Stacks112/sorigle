// 소리글 웹 시험판 — 받아쓰기 일꾼 (module Web Worker)
// 화면에서 16kHz 한 채널 소리(Float32Array)와 자를 자리 목록을 받아,
// 조각마다 Whisper 로 받아쓰고 결과를 바로바로 화면에 돌려줍니다.
// 받아쓰기 도구(Transformers.js)는 jsDelivr 에서, 모델 파일은 그 도구가 Hugging Face 에서 받아 옵니다.
// 녹음 자체는 어디로도 보내지 않습니다.

const TJS_VERSION = "4.3.2";
const TJS_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@" + TJS_VERSION;

let tjs = null;
let transcriber = null;
let usedDevice = null;

function post(msg, transfer) { self.postMessage(msg, transfer || []); }

function errDetail(e) {
  if (!e) return "unknown error";
  const name = e.name ? e.name + ": " : "";
  return (name + (e.message || String(e))).slice(0, 2000);
}

// 내려받기 진행을 파일별로 모아 바이트로 알립니다.
function makeProgress() {
  const files = {};
  let lastTotal = null;
  let lastSent = 0;
  return (x) => {
    if (!x || typeof x !== "object") return;
    if (x.status === "progress_total" && isFinite(x.loaded) && isFinite(x.total)) {
      lastTotal = { loaded: x.loaded, total: x.total };
    } else if (x.status === "progress" && x.file) {
      files[x.file] = { loaded: Number(x.loaded) || 0, total: Number(x.total) || 0 };
    } else if (x.status === "done" && x.file && files[x.file]) {
      files[x.file].loaded = files[x.file].total;
    } else if (x.status !== "initiate" && x.status !== "download") {
      return;
    }
    let loaded = 0, total = 0;
    for (const k in files) { loaded += files[k].loaded; total += files[k].total; }
    if (lastTotal && lastTotal.total >= total) { loaded = lastTotal.loaded; total = lastTotal.total; }
    const now = Date.now();
    if (now - lastSent < 150 && loaded < total) return;
    lastSent = now;
    post({ type: "download", loaded, total });
  };
}

async function loadLibrary() {
  if (tjs) return tjs;
  post({ type: "stage", stage: "library" });
  tjs = await import(TJS_URL);
  return tjs;
}

async function createTranscriber(model, device, dtype) {
  post({ type: "stage", stage: "download", device });
  const p = await tjs.pipeline("automatic-speech-recognition", model, {
    device,
    dtype,
    progress_callback: makeProgress(),
  });
  usedDevice = device;
  return p;
}

async function fallbackToWasm(job, e) {
  post({ type: "fallback", detail: errDetail(e) });
  try { if (transcriber && transcriber.dispose) await transcriber.dispose(); } catch (_) { /* 무시 */ }
  transcriber = null;
  transcriber = await createTranscriber(job.model, "wasm", job.wasmDtype || "q8");
}

async function run(job) {
  let stage = "library";
  try {
    await loadLibrary();
    stage = "download";
    let fellBack = false;
    try {
      transcriber = await createTranscriber(job.model, job.device, job.dtype);
    } catch (e) {
      if (job.device !== "webgpu") throw e;
      fellBack = true;
      await fallbackToWasm(job, e);
    }
    post({ type: "ready", device: usedDevice, version: (tjs.env && tjs.env.version) || TJS_VERSION });

    stage = "transcribe";
    const audio = job.audio;
    const sr = job.sampleRate || 16000;
    const options = { task: "transcribe", return_timestamps: true };
    if (job.language) options.language = job.language;

    for (let i = 0; i < job.windows.length; i++) {
      const w = job.windows[i];
      const piece = audio.subarray(w.start, w.end);
      const t0 = performance.now();
      let out;
      try {
        out = await transcriber(piece, options);
      } catch (e) {
        // 그래픽 가속으로 처음 받아쓰다 실패하면 한 번만 CPU 로 바꿔 다시 해 봅니다.
        if (usedDevice !== "webgpu" || fellBack || i > 0) throw e;
        fellBack = true;
        stage = "download";
        await fallbackToWasm(job, e);
        post({ type: "ready", device: usedDevice, version: (tjs.env && tjs.env.version) || TJS_VERSION });
        stage = "transcribe";
        out = await transcriber(piece, options);
      }
      const chunks = Array.isArray(out && out.chunks) ? out.chunks.map((c) => ({
        text: String(c.text == null ? "" : c.text),
        timestamp: Array.isArray(c.timestamp) ? [c.timestamp[0], c.timestamp[1]] : [null, null],
      })) : [];
      if (!chunks.length && out && out.text) chunks.push({ text: String(out.text), timestamp: [0, null] });
      post({
        type: "window", index: i, start: w.start, end: w.end,
        startSec: w.start / sr, durSec: (w.end - w.start) / sr,
        chunks, ms: Math.round(performance.now() - t0),
      });
    }
    post({ type: "done" });
  } catch (e) {
    post({ type: "error", stage, detail: errDetail(e) });
  }
}

self.onmessage = (ev) => {
  const msg = ev.data || {};
  if (msg.type === "start") run(msg);
};
