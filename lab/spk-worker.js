// 소리글 웹판 — 말한 사람 나누기 일꾼 (module Web Worker)
// 화면에서 16kHz 한 채널 소리를 받아, 모델 두 개를 불러와 '누가 언제 말했는지'를 돌려줍니다.
// 계산은 speakers.js (self.SorigulSpk) 가 하고, 여기는 모델을 불러와 돌리는 일만 합니다.
// 도구(Transformers.js)는 jsDelivr 에서, 모델 파일은 그 도구가 Hugging Face 에서 받아 옵니다. 녹음은 어디로도 보내지 않습니다.
import "./speakers.js?v=20261223lab1";
const S = self.SorigulSpk;

const TJS_VERSION = "4.3.2";
const TJS_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@" + TJS_VERSION;

let tjs = null;

function post(msg) { self.postMessage(msg); }

function errDetail(e) {
  if (!e) return "unknown error";
  const name = e.name ? e.name + ": " : "";
  return (name + (e.message || String(e))).slice(0, 2000);
}

function makeProgress() {
  const files = {};
  let lastSent = 0;
  return (x) => {
    if (!x || typeof x !== "object" || !x.file) return;
    if (x.status === "progress") files[x.file] = { loaded: Number(x.loaded) || 0, total: Number(x.total) || 0 };
    else if (x.status === "done" && files[x.file]) files[x.file].loaded = files[x.file].total;
    else return;
    let loaded = 0, total = 0;
    for (const k in files) { loaded += files[k].loaded; total += files[k].total; }
    const now = Date.now();
    if (now - lastSent < 150 && loaded < total) return;
    lastSent = now;
    post({ type: "download", loaded, total });
  };
}

function names(model, key) {
  try {
    const s = model.sessions && (model.sessions.model || Object.values(model.sessions)[0]);
    const list = s && s[key];
    return Array.isArray(list) ? list : [];
  } catch (_) { return []; }
}

function firstTensor(out, preferred) {
  if (out && out[preferred] && out[preferred].data) return out[preferred];
  for (const k in out || {}) if (out[k] && out[k].data && out[k].dims) return out[k];
  return null;
}

async function graph(repo, extra, device, progress) {
  const m = await tjs.AutoModel.from_pretrained(repo, Object.assign({
    config: { model_type: "custom" }, dtype: "fp32", device, progress_callback: progress,
  }, extra || {}));
  if (typeof m !== "function") throw new Error(repo + " is not callable");
  return m;
}

async function run(job) {
  let stage = "library";
  try {
    post({ type: "stage", stage: "library" });
    tjs = tjs || await import(TJS_URL);
    stage = "download";
    post({ type: "stage", stage: "download" });
    const progress = makeProgress();
    // 말소리 조각 모델은 작고 CPU 에서 잘 돕니다.
    const seg = await graph(S.SEG_MODEL, null, "wasm", progress);
    const segIn = names(seg, "inputNames")[0] || "input_values";
    const embExtra = { subfolder: "", model_file_name: S.EMB_FILE };
    let embDevice = job.device === "webgpu" ? "webgpu" : "wasm";
    let emb;
    try {
      emb = await graph(S.EMB_REPO, embExtra, embDevice, progress);
    } catch (e) {
      if (embDevice !== "webgpu") throw e;
      embDevice = "wasm";
      emb = await graph(S.EMB_REPO, embExtra, "wasm", progress);
    }
    let embIn = names(emb, "inputNames")[0] || "feats";

    const embedOnce = async (feats, frames) => {
      const out = await emb({ [embIn]: new tjs.Tensor("float32", feats, [1, frames, 80]) });
      const t = firstTensor(out, "embs");
      if (!t || t.data.length < 64) throw new Error("voice print model returned an unexpected result");
      return Float32Array.from(t.data);
    };
    let embedded = false;
    const models = {
      async segment(buf) {
        const out = await seg({ [segIn]: new tjs.Tensor("float32", buf, [1, 1, buf.length]) });
        const t = firstTensor(out, "logits");
        if (!t || t.dims.length !== 3 || t.dims[2] !== 7) throw new Error("speech segment model returned an unexpected result");
        return { data: t.data, frames: t.dims[1] };
      },
      async embed(feats, frames) {
        try {
          const v = await embedOnce(feats, frames);
          embedded = true;
          return v;
        } catch (e) {
          // 그래픽 가속으로 처음 돌리다 실패하면 한 번만 CPU 로 바꿔 다시 합니다.
          if (embDevice !== "webgpu" || embedded) throw e;
          embDevice = "wasm";
          try { if (emb.dispose) await emb.dispose(); } catch (_) { /* 무시 */ }
          emb = await graph(S.EMB_REPO, embExtra, "wasm", progress);
          embIn = names(emb, "inputNames")[0] || "feats";
          const v = await embedOnce(feats, frames);
          embedded = true;
          return v;
        }
      },
    };
    post({ type: "ready", device: embDevice });

    stage = "split";
    const audio = job.audio;
    const minutes = audio.length / S.SR / 60;
    // CPU 로 긴 녹음을 나눌 때는 창을 덜 겹쳐 시간을 반으로 줄입니다.
    const slow = embDevice !== "webgpu";
    const opts = {
      speakers: job.speakers > 0 ? job.speakers : 0,
      step: job.step || (slow && minutes > 20 ? S.WIN : S.WIN / 2),
      maxEmbSec: slow ? 4 : 6,
      onProgress: (f) => post({ type: "progress", fraction: f }),
    };
    const t0 = performance.now();
    const res = await S.diarize(models, audio, opts);
    post({ type: "done", turns: res ? res.turns : [], speakers: res ? res.speakers : 0, device: embDevice, ms: Math.round(performance.now() - t0),
      voices: res && res.voices ? res.voices : [], voice_model: S.VOICE_MODEL });
  } catch (e) {
    post({ type: "error", stage, detail: errDetail(e) });
  }
}

self.onmessage = (ev) => {
  const msg = ev.data || {};
  if (msg.type === "start") run(msg);
};
