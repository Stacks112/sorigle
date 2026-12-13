// 소리글 웹 시험판 — 받아쓰기 일꾼 (module Web Worker)
// 화면에서 16kHz 한 채널 소리(Float32Array)와 자를 자리 목록을 받아,
// 조각마다 Whisper 로(또는 시험용 Cohere 모델로) 받아쓰고 결과를 바로바로 화면에 돌려줍니다.
// 받아쓰기 도구(Transformers.js)는 jsDelivr 에서, 모델 파일은 그 도구가 Hugging Face 에서 받아 옵니다.
// 녹음 자체는 어디로도 보내지 않습니다.
// 받아쓰기 전에 말소리 찾기 모델(Silero VAD)로 창마다 말소리가 있는지 봅니다. 이 모델을 불러오거나 돌리다
// 무엇이든 잘못되면 그 뒤로는 말소리 찾기를 끄고 예전처럼(소리 세기만 보고) 받아씁니다. 받아쓰기는 멈추지 않습니다.

// 화면과 같은 순수 함수들 (self.SorigulLib). 같은 폴더의 파일이라 바깥 주소가 아닙니다.
// ?v= 는 고칠 때마다 index.html 의 것과 같이 바꿉니다. 브라우저가 옛 파일을 섞어 쓰지 않게 하려는 것입니다.
import "./lib.js?v=20261213a";
const L = self.SorigulLib;

const TJS_VERSION = "4.3.2";
const TJS_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@" + TJS_VERSION;

let tjs = null;
let transcriber = null;
let usedDevice = null;
let usedDtype = null;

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
  usedDtype = dtype;
  return p;
}

async function fallbackToWasm(job, e) {
  post({ type: "fallback", detail: errDetail(e) });
  try { if (transcriber && transcriber.dispose) await transcriber.dispose(); } catch (_) { /* 무시 */ }
  transcriber = null;
  transcriber = await createTranscriber(job.model, "wasm", job.wasmDtype || "q8");
}

// ---------------------------------------------------------------- 말소리 찾기 (Silero VAD)
let vad = null;          // { model, sr } 또는 null (꺼짐)
let vadDetail = "";

function vadOff(e) {
  if (!vad && vadDetail) return;
  const m = vad && vad.model;
  vad = null;
  vadDetail = errDetail(e);
  try { if (m && m.dispose) m.dispose(); } catch (_) { /* 무시 */ }
  post({ type: "vad", ok: false, detail: vadDetail });
}

function vadInitialState() {
  return new tjs.Tensor("float32", new Float32Array(L.VAD.stateSize), [2, 1, 128]);
}

// 한 창의 소리를 512 표본씩 차례로 넣어 칸마다 말소리 확률을 얻습니다. 상태는 창마다 처음부터.
async function vadProbs(samples) {
  const F = L.VAD.frame;
  const n = Math.ceil(samples.length / F);
  const probs = new Float32Array(n);
  let state = vadInitialState();
  for (let i = 0; i < n; i++) {
    const frame = new Float32Array(F);
    frame.set(samples.subarray(i * F, Math.min(samples.length, (i + 1) * F)));
    const out = await vad.model({ input: new tjs.Tensor("float32", frame, [1, F]), sr: vad.sr, state });
    const step = L.readVadStep(out);
    if (!step) throw new Error("speech detector returned an unexpected result at frame " + i);
    probs[i] = step.prob;
    state = step.state;
  }
  return probs;
}

async function loadVad() {
  vad = null; vadDetail = "";
  try {
    if (!tjs.AutoModel || !tjs.Tensor) throw new Error("AutoModel/Tensor not available");
    const model = await tjs.AutoModel.from_pretrained(L.VAD.model, {
      config: { model_type: "custom" }, dtype: "fp32", device: "wasm",
    });
    if (typeof model !== "function") throw new Error("speech detector is not callable");
    vad = { model, sr: new tjs.Tensor("int64", BigInt64Array.from([16000n]), []) };
    // 조용한 한 칸으로 한 번 돌려 봐서 결과 모양을 확인합니다.
    await vadProbs(new Float32Array(L.VAD.frame));
    post({ type: "vad", ok: true });
  } catch (e) {
    vadOff(e);
  }
}

async function detectSpeech(samples) {
  if (!vad) return null;
  try {
    return L.speechSpanFromProbs(await vadProbs(samples), L.VAD.threshold, L.VAD.frameSec);
  } catch (e) {
    vadOff(e);
    return null;
  }
}

function chunksOf(out) {
  const chunks = Array.isArray(out && out.chunks) ? out.chunks.map((c) => ({
    text: String(c.text == null ? "" : c.text),
    timestamp: Array.isArray(c.timestamp) ? [c.timestamp[0], c.timestamp[1]] : [null, null],
  })) : [];
  if (!chunks.length && out && out.text) chunks.push({ text: String(out.text), timestamp: [0, null] });
  return chunks;
}

// Cohere 모델의 결과({text, chunks:[낱말]})를 다른 곳이 쓰는 문장 조각 모양으로 바꿉니다.
function cohereChunks(out, durSec) {
  const o = Array.isArray(out) ? out[0] : out;
  const text = o && o.text != null ? String(o.text) : "";
  const words = o && Array.isArray(o.chunks) ? o.chunks : [];
  return L.wordsToChunks(text, words, durSec);
}

async function run(job) {
  let stage = "library";
  const cohere = job.engine === "cohere";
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
    // 말소리 찾기 모델은 작아서(몇 MB) 진행 막대에 넣지 않습니다. 실패해도 받아쓰기는 그대로 합니다.
    await loadVad();
    const version = () => (tjs.env && tjs.env.version) || TJS_VERSION;
    post({ type: "ready", device: usedDevice, dtype: usedDtype, version: version(), vad: !!vad });

    stage = "transcribe";
    const audio = job.audio;
    const sr = job.sampleRate || 16000;
    // Whisper 에만 있는 설정(task)은 Cohere 모델에 넘기지 않습니다. 언어를 비우면 Cohere 모델이 스스로 알아냅니다.
    const options = cohere ? {} : { task: "transcribe", return_timestamps: true };
    if (job.language) options.language = job.language;
    let wordTimes = true; // Cohere: 낱말 시각을 달라고 하는지. 첫 창에서 실패하면 시각 없이 계속합니다.

    let transcribedOnce = false;
    // 한 번 받아쓰기. Cohere 는 낱말 시각으로 부르고, 첫 창에서 그게 실패하면 시각 없이 한 번 더 부르고 그 뒤로도 그렇게 합니다.
    async function attempt(piece) {
      if (!cohere) return chunksOf(await transcriber(piece, options));
      const durSec = piece.length / sr;
      if (wordTimes) {
        try {
          return cohereChunks(await transcriber(piece, Object.assign({}, options, { return_timestamps: "word" })), durSec);
        } catch (e) {
          if (transcribedOnce) throw e;
          wordTimes = false;
          post({ type: "wordtimes", ok: false, detail: errDetail(e) });
        }
      }
      return cohereChunks(await transcriber(piece, options), durSec);
    }
    async function transcribe(piece) {
      let chunks;
      try {
        chunks = await attempt(piece);
      } catch (e) {
        // 그래픽 가속으로 처음 받아쓰다 실패하면 한 번만 CPU 로 바꿔 다시 해 봅니다.
        if (usedDevice !== "webgpu" || fellBack || transcribedOnce) throw e;
        fellBack = true;
        stage = "download";
        await fallbackToWasm(job, e);
        post({ type: "ready", device: usedDevice, dtype: usedDtype, version: version(), vad: !!vad });
        stage = "transcribe";
        if (cohere && !wordTimes) { wordTimes = true; post({ type: "wordtimes", ok: true }); }
        chunks = await attempt(piece);
      }
      transcribedOnce = true;
      return chunks;
    }

    for (let i = 0; i < job.windows.length; i++) {
      const w = job.windows[i];
      const piece = audio.subarray(w.start, w.end);
      const t0 = performance.now();
      const res = await L.transcribeWindow(piece, { sampleRate: sr, detectSpeech, transcribe });
      post({
        type: "window", index: i, start: w.start, end: w.end,
        startSec: w.start / sr, durSec: (w.end - w.start) / sr,
        chunks: res.chunks, ms: Math.round(performance.now() - t0),
        speechSec: res.speechSec, vad: res.vad, noSpeech: res.noSpeech, retried: res.retried, retryUsed: res.retryUsed,
        wordTimes: cohere ? wordTimes : undefined,
      });
    }
    post({ type: "done" });
  } catch (e) {
    post({ type: "error", stage, detail: errDetail(e), engine: cohere ? "cohere" : "whisper", device: usedDevice, dtype: usedDtype });
  }
}

self.onmessage = (ev) => {
  const msg = ev.data || {};
  if (msg.type === "start") run(msg);
};
