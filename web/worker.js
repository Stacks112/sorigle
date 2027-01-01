// 소리글 웹 시험판 — 받아쓰기 일꾼 (module Web Worker)
// 화면에서 16kHz 한 채널 소리(Float32Array)와 자를 자리 목록을 받아,
// 조각마다 Whisper 로(또는 시험용 Cohere 모델로) 받아쓰고 결과를 바로바로 화면에 돌려줍니다.
// Cohere 모델은 받아쓰기 도구가 아직 그 종류를 몰라서, 브라우저용으로 바꿔 둔 그래프 두 개(encoder, decoder)를
// 도구의 "custom" 모델로 불러와 직접 돌립니다 (소리 → 특징 → encoder → decoder 로 토큰을 하나씩 → 글).
// 받아쓰기 도구(Transformers.js)는 jsDelivr 에서, 모델 파일은 그 도구가 Hugging Face 에서 받아 옵니다.
// 녹음 자체는 어디로도 보내지 않습니다.
// 받아쓰기 전에 말소리 찾기 모델(Silero VAD)로 창마다 말소리가 있는지 봅니다. 이 모델을 불러오거나 돌리다
// 무엇이든 잘못되면 그 뒤로는 말소리 찾기를 끄고 예전처럼(소리 세기만 보고) 받아씁니다. 받아쓰기는 멈추지 않습니다.

// 화면과 같은 순수 함수들 (self.SorigulLib). 같은 폴더의 파일이라 바깥 주소가 아닙니다.
// ?v= 는 고칠 때마다 index.html 의 것과 같이 바꿉니다. 브라우저가 옛 파일을 섞어 쓰지 않게 하려는 것입니다.
import "./lib.js?v=20270101e";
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
// known = { "폴더/파일.onnx": 바이트 } 를 주면 그 크기를 처음부터 전체에 넣어, 파일이 차례로 시작돼도 막대가 뒤로 가지 않습니다.
function makeProgress(known) {
  const files = {};
  if (known) for (const k in known) files[k] = { loaded: 0, total: known[k] };
  let lastTotal = null;
  let lastSent = 0;
  return (x) => {
    if (!x || typeof x !== "object") return;
    if (x.status === "progress_total" && isFinite(x.loaded) && isFinite(x.total)) {
      lastTotal = { loaded: x.loaded, total: x.total };
    } else if (x.status === "progress" && x.file) {
      const prev = files[x.file];
      files[x.file] = { loaded: Number(x.loaded) || 0, total: Number(x.total) || (prev ? prev.total : 0) };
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
    const probs = await vadProbs(samples);
    const span = L.speechSpanFromProbs(probs, L.VAD.threshold, L.VAD.frameSec);
    span.probs = probs;   // 받아쓴 조각 사이 빈 곳에 말소리가 있는지 볼 때 씁니다
    return span;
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

// ---------------------------------------------------------------- 시험용 Cohere 모델 직접 돌리기
let cohereRt = null;     // { encoder, decoder, table, device, gpuState }
let cohereInfo = "";

// gpuState: 그래픽 가속일 때, 그래프끼리 주고받는 상태 값(인코더가 내는 값, 디코더가 다음 글자로 넘기는 값)을
// 그래픽 메모리에 그대로 둡니다. 글자 하나를 풀 때마다 이 값들을 메모리로 내렸다 다시 올리던 시간이 없어져
// 같은 글이 두 배 넘게 빨리 나옵니다. 다 쓴 값은 cohereText 가 바로 치웁니다.
async function cohereGraph(name, device, progress, gpuState) {
  const C = L.COHERE;
  const opts = {
    config: { model_type: "custom" }, revision: C.revision, subfolder: C.subfolder,
    model_file_name: name, dtype: "fp32", device, progress_callback: progress,
  };
  if (gpuState && device === "webgpu") {
    opts.session_options = { preferredOutputLocation: L.cohereGpuOutputs(name) };
  }
  const m = await tjs.AutoModel.from_pretrained(C.repo, opts);
  if (typeof m !== "function") throw new Error("cohere " + name + " graph is not callable");
  return m;
}

// 토큰 표(tokenizer.json, 약 1.8MB)는 한 번 받아 브라우저 저장소에 둡니다.
async function cohereTokenizerJson() {
  const C = L.COHERE;
  const url = "https://huggingface.co/" + C.repo + "/resolve/" + C.revision + "/" + C.tokenizerFile;
  let cache = null, res = null;
  try { cache = await caches.open("sorigul-web-cohere"); res = await cache.match(url); } catch (_) { cache = null; }
  if (!res) {
    res = await fetch(url);
    if (!res.ok) throw new Error("cohere tokenizer download failed: HTTP " + res.status);
    if (cache) { try { await cache.put(url, res.clone()); } catch (_) { /* 저장 못 해도 계속 */ } }
  }
  return await res.json();
}

async function disposeCohere() {
  const rt = cohereRt;
  cohereRt = null;
  if (!rt) return;
  for (const m of [rt.encoder, rt.decoder]) { try { if (m && m.dispose) await m.dispose(); } catch (_) { /* 무시 */ } }
}

async function loadCohere(device, gpuState) {
  gpuState = !!gpuState && device === "webgpu";
  const C = L.COHERE;
  post({ type: "stage", stage: "download", device });
  const known = {};
  C.files.forEach((f) => { known[f.path] = f.bytes; });
  const progress = makeProgress(known);
  const table = L.cohereTokenTable(await cohereTokenizerJson());
  if (table.size < 1000) throw new Error("cohere tokenizer looks wrong: " + table.size + " tokens");
  const encoder = await cohereGraph("encoder", device, progress, gpuState);
  const decoder = await cohereGraph("decoder", device, progress, gpuState);
  cohereRt = { encoder, decoder, table, device, gpuState };
  cohereInfo = "tokens=" + table.size + " kind=" + table.kind + " decoder=" + (table.decoder || "?") + (gpuState ? " state=gpu" : "");
  usedDevice = device;
  usedDtype = C.subfolder;
}

function int64Row(ids) {
  return new tjs.Tensor("int64", BigInt64Array.from(ids, (v) => BigInt(v)), [1, ids.length]);
}

// 한 조각(35초 이하)을 받아써 글과, 토큰마다의 번호와 로그 확률을 돌려줍니다. 낱말 시각은 이 그래프에 없습니다.
async function cohereText(piece, language, sr) {
  const C = L.COHERE, rt = cohereRt;
  if (piece.length < C.minClipSec * sr) return { text: "", tokens: 0, stopped: "short" };
  const maxSamples = Math.floor(C.maxClipSec * sr);
  const feats = L.cohereFeatures(piece.length > maxSamples ? piece.subarray(0, maxSamples) : piece);
  if (!feats.frames) return { text: "", tokens: 0, stopped: "short" };
  const t0 = performance.now();
  const enc = await rt.encoder({ input_features: new tjs.Tensor("float32", feats.data, [1, feats.frames, C.mels]) });
  const encMs = performance.now() - t0;
  const cross = {};
  for (let i = 0; i < C.layers; i++) {
    for (const k of ["cross_key.", "cross_value."]) {
      if (!enc || !enc[k + i]) throw new Error("cohere encoder did not return " + k + i);
      cross[k + i] = enc[k + i];
    }
  }
  const emptyPast = () => {
    const p = {};
    for (let i = 0; i < C.layers; i++) {
      p["past_key." + i] = new tjs.Tensor("float32", new Float32Array(0), [1, C.pastHeads, 0, C.headDim]);
      p["past_value." + i] = new tjs.Tensor("float32", new Float32Array(0), [1, C.pastHeads, 0, C.headDim]);
    }
    return p;
  };
  // 그래픽 메모리에 둔 값은 알아서 치워지지 않으므로, 다 쓴 것은 바로 돌려줍니다.
  let freed = 0, lastPast = null;
  const free = (o) => {
    if (!o) return;
    for (const k in o) {
      const t = o[k];
      try { if (t && t.location === "gpu-buffer") { t.dispose(); freed++; } } catch (_) { /* 무시 */ }
    }
  };
  const step = async (ids, past) => {
    const out = await rt.decoder(Object.assign({ input_ids: int64Row(ids) }, cross, past || emptyPast()));
    free(past);
    const lg = out && out.logits;
    if (!lg || !lg.dims || lg.dims.length !== 3) throw new Error("cohere decoder returned no logits");
    const T = lg.dims[1], V = lg.dims[2];
    const next = {};
    for (let i = 0; i < C.layers; i++) {
      if (!out["present_key." + i] || !out["present_value." + i]) throw new Error("cohere decoder did not return present state " + i);
      next["past_key." + i] = out["present_key." + i];
      next["past_value." + i] = out["present_value." + i];
    }
    lastPast = next;
    return { logits: lg.data.subarray((T - 1) * V, T * V), past: next };
  };
  const t1 = performance.now();
  // 말이 아무리 빨라도 1초에 토큰 16개를 넘기 어렵습니다. 그보다 길어지면 지어내는 중이라 보고 멈춥니다.
  const maxNew = Math.ceil(piece.length / sr * 16) + 24;
  let res;
  try {
    res = await L.cohereGreedy(L.coherePrompt(language, "verbatim"), step, { maxNew });
  } finally {
    free(lastPast);
    free(cross);
  }
  return {
    text: L.cohereDecode(rt.table, res.ids), ids: res.ids, lps: res.lps, tokens: res.ids.length, stopped: res.stopped,
    encMs: Math.round(encMs), decMs: Math.round(performance.now() - t1),
    gpuState: !!rt.gpuState, freed,
  };
}

async function run(job) {
  let stage = "library";
  const cohere = job.engine === "cohere";
  try {
    await loadLibrary();
    // 시험용: 말소리 찾기 기준을 바꿔서 돌려 볼 수 있게 합니다 (화면은 보내지 않습니다).
    if (job.vad && typeof job.vad === "object") Object.assign(L.VAD, job.vad);
    stage = "download";
    let fellBack = false;
    // Cohere 를 그래픽 가속으로 돌릴 때는 상태 값을 그래픽 메모리에 둡니다 (주소에 cstate=0 을 붙이면 끔).
    let gpuState = cohere && job.device === "webgpu" && job.gpuState !== false;
    // 불러오기. 그래픽 가속으로 안 되면 한 단계씩 내려갑니다.
    const load = (device) => cohere ? loadCohere(device, gpuState) : createTranscriber(job.model, device, job.dtype).then((p) => { transcriber = p; });
    const toWasm = async (e) => {
      if (!cohere) return fallbackToWasm(job, e);
      post({ type: "fallback", detail: errDetail(e) });
      await disposeCohere();
      await loadCohere("wasm");
    };
    // 한 단계 내려가기: 먼저 상태 값을 그래픽 메모리에 두는 방식만 끄고(예전 방식의 그래픽 가속), 그래도 안 되면 CPU.
    const stepDown = async (e) => {
      if (cohere && gpuState) {
        gpuState = false;
        post({ type: "note", detail: "gpu state off: " + errDetail(e) });
        await disposeCohere();
        try { await loadCohere("webgpu", false); return; } catch (e2) { e = e2; }
      }
      fellBack = true;
      await toWasm(e);
    };
    try {
      await load(job.device);
    } catch (e) {
      if (job.device !== "webgpu") throw e;
      await stepDown(e);
    }
    // 말소리 찾기 모델은 작아서(몇 MB) 진행 막대에 넣지 않습니다. 실패해도 받아쓰기는 그대로 합니다.
    await loadVad();
    const version = () => (tjs.env && tjs.env.version) || TJS_VERSION;
    post({ type: "ready", device: usedDevice, dtype: usedDtype, version: version(), vad: !!vad, info: cohere ? cohereInfo : undefined });

    stage = "transcribe";
    const audio = job.audio;
    const sr = job.sampleRate || 16000;
    const options = { task: "transcribe", return_timestamps: true };
    if (job.language) options.language = job.language;

    let transcribedOnce = false;
    let lastCohere = null;   // 마지막으로 Cohere 로 받아쓴 조각의 걸린 시간 등 (진단용)
    // 한 번 받아쓰기. Cohere 는 글만 나와서, 문장으로 나눠 조각 길이에 고르게 펴 놓습니다. 문장마다 모델이 얼마나 자신 있어 했는지(lp)도 붙입니다.
    // Whisper 는 도구가 글과 시각만 돌려주고 점수는 주지 않아서 붙이지 않습니다.
    async function attempt(piece) {
      if (!cohere) return chunksOf(await transcriber(piece, options));
      const { ids, lps, ...res } = await cohereText(piece, job.language, sr);
      lastCohere = res;
      const chunks = L.wordsToChunks(res.text, [], piece.length / sr);
      const scores = L.sentenceLps(cohereRt.table, ids, lps, chunks.map((c) => c.text));
      return chunks.map((c, i) => L.withLp(c, { lp: scores[i] }));
    }
    async function transcribe(piece) {
      for (;;) {
        try {
          const chunks = await attempt(piece);
          transcribedOnce = true;
          return chunks;
        } catch (e) {
          // 그래픽 가속으로 처음 받아쓰다 실패하면 한 단계 내려가 다시 해 봅니다.
          // Cohere 는 도중에 실패해도 한 단계씩 내려가 그 조각부터 이어 갑니다 (느려지지만 끝까지 받아씁니다).
          if (usedDevice !== "webgpu" || fellBack || (transcribedOnce && !cohere)) throw e;
          stage = "download";
          await stepDown(e);
          post({ type: "ready", device: usedDevice, dtype: usedDtype, version: version(), vad: !!vad, info: cohere ? cohereInfo : undefined });
          stage = "transcribe";
        }
      }
    }

    for (let i = 0; i < job.windows.length; i++) {
      const w = job.windows[i];
      const piece = audio.subarray(w.start, w.end);
      // 또렷한 말소리가 있는 조각은 작게 말한 소리를 키워서 받아씁니다 (엔진과 상관없이 켜 둠; 주소에 level=0을 붙이면 끔)
      const level = job.level === false ? null : (x) => L.evenLoudness(x, sr);
      const t0 = performance.now();
      // 말소리가 거의 안 잡힌 조각은 통째로 작게 녹음된 것일 수 있어, 키워서 한 번 더 찾아봅니다 (주소에 rescue=0 을 붙이면 끔)
      const rescue = job.rescue === false ? null : (x) => L.liftQuiet(x, sr);
      const res = await L.transcribeWindow(piece, { sampleRate: sr, detectSpeech, transcribe, level, rescue });
      post({
        type: "window", index: i, start: w.start, end: w.end,
        startSec: w.start / sr, durSec: (w.end - w.start) / sr,
        chunks: res.chunks, ms: Math.round(performance.now() - t0),
        speechSec: res.speechSec, vad: res.vad, noSpeech: res.noSpeech, retried: res.retried, retryUsed: res.retryUsed,
        gaps: res.gaps, gapFilled: res.gapFilled, holes: res.holes, levelled: res.levelled, rescued: !!res.rescued,
        wordTimes: cohere ? false : undefined, cohere: cohere && lastCohere ? lastCohere : undefined,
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
