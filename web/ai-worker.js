// 소리글 웹판 — AI 글 만들기 일꾼 (module Web Worker)
// 요약·회의록·할 일을 만드는 언어 모델을 이 브라우저 안에서 돌립니다. 받아쓴 글은 어디로도 보내지 않습니다.
// 도구(Transformers.js)는 jsDelivr 에서, 모델 파일은 그 도구가 Hugging Face 에서 한 번 받아 브라우저에 넣어 둡니다.
//  - gemma-4-e2b: 그래픽 가속(WebGPU, 16비트 계산)이 있어야 돕니다.
//  - gemma-3-1b : 더 작은 모델. 이것도 그래픽 가속(WebGPU)이 있어야 돕니다 (4비트 파일의 계산이 CPU 쪽에는 없음. 실제 브라우저에서 확인).
// 일꾼은 한 번 불러온 모델을 들고 있다가, 같은 모델로 다시 부르면 바로 씁니다.

const TJS_VERSION = "4.3.2";
const TJS_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@" + TJS_VERSION;

const MODELS = {
  "gemma-4-e2b": { kind: "gemma4", repo: "onnx-community/gemma-4-E2B-it-ONNX", dtype: "q4f16" },
  // 더 큰 모델: 처음에 5GB쯤 내려받고, 그래픽 메모리를 더 씁니다.
  "gemma-4-e4b": { kind: "gemma4", repo: "onnx-community/gemma-4-E4B-it-ONNX", dtype: "q4f16" },
  "gemma-3-1b": { kind: "pipeline", repo: "onnx-community/gemma-3-1b-it-ONNX", dtype: "q4" },
  // 시험용(?ai_test=1): 같은 길로 도는 아주 작은 모델. 글의 질은 보지 않고 흐름만 확인합니다.
  "test": { kind: "pipeline", repo: "onnx-community/gemma-3-270m-it-ONNX", dtype: "fp32" },
};

let tjs = null;
let loaded = null;       // { key, device, kind, generator | { processor, model } }
let stopper = null;
let busy = false;

function post(msg) { self.postMessage(msg); }

function errDetail(e) {
  if (!e) return "unknown error";
  const name = e.name ? e.name + ": " : "";
  return (name + (e.message || String(e))).slice(0, 2000);
}

function makeProgress(watch) {
  const files = {};
  let lastSent = 0;
  return (x) => {
    if (!x || typeof x !== "object" || !x.file) return;
    if (watch) watch(x);
    if (x.status === "progress") files[x.file] = { loaded: Number(x.loaded) || 0, total: Number(x.total) || 0 };
    else if (x.status === "done" && files[x.file]) files[x.file].loaded = files[x.file].total;
    else return;
    let done = 0, total = 0;
    for (const k in files) { done += files[k].loaded; total += files[k].total; }
    const now = Date.now();
    if (now - lastSent < 200 && done < total) return;
    lastSent = now;
    post({ type: "pull", loaded: done, total });
  };
}

async function dispose() {
  const old = loaded;
  loaded = null;
  if (!old) return;
  try {
    if (old.generator && old.generator.dispose) await old.generator.dispose();
    if (old.model && old.model.dispose) await old.model.dispose();
  } catch (_) { /* 무시 */ }
}

// 큰 파일 두 개를 차례로 읽기
// 이 모델은 1.5GB 안팎인 자료 파일이 둘(낱말 표, 글 쓰는 부분)입니다. 도구는 넷으로 나뉜 부분의 파일을 한꺼번에 읽어 들이는데,
// 큰 둘이 같은 때에 메모리에 올라와 있으면 브라우저가 "memory copy" 오류로 모델을 만들지 못하는 일이 있습니다 (실제 PC 크롬에서 봄).
// 그래서 받아 둔 둘째 큰 파일은 첫째를 다 읽고 조금 지난 뒤에야 읽히게 합니다. 다시 해 보는 번째(attempt)가 늘수록 더 오래 기다립니다.
// 도구가 파일을 찾을 때 쓰는 저장소(Cache)를 감싸서 하는 일이라, 받아 둔 파일과 새로 받는 파일 모두 그대로 같은 곳에 있습니다.
// 도구는 읽기 전에 파일 크기부터 알아보는데(머리글만 봄), 그때는 막지 않도록 '내용을 읽는 순간'에만 기다리게 합니다.
const BIG_FIRST = /embed_tokens[^/]*\.onnx_data$/;
const BIG_SECOND = /decoder_model_merged[^/]*\.onnx_data$/;
const TURN_GAP_MS = [3000, 12000, 30000];
const TURN_QUIET_MS = 90000;   // 첫째 파일 소식이 이만큼 끊기면 더 기다리지 않습니다 (파일 이름이 달라졌을 때의 안전판)

function takeTurns(attempt) {
  if (typeof caches === "undefined" || typeof ReadableStream === "undefined") return null;
  const gap = TURN_GAP_MS[Math.max(0, Math.min(TURN_GAP_MS.length - 1, attempt | 0))];
  let firstDone = false, lastNews = Date.now(), opened = false, real = null, wait = null;
  const name = (key) => String(key || "").split("?")[0];
  const store = () => real || (real = caches.open(tjs.env.cacheKey || "transformers-cache"));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const turn = () => wait || (wait = (async () => {
    lastNews = Date.now();
    while (!firstDone && Date.now() - lastNews < TURN_QUIET_MS) await sleep(200);
    if (firstDone) await sleep(gap);
    opened = true;
    post({ type: "note", detail: "second big file after " + (firstDone ? "the first" : "a quiet wait") });
  })());
  // 내용을 읽기 시작할 때에야 차례를 기다리는 응답으로 바꿉니다. 머리글(크기)은 바로 볼 수 있습니다.
  const inTurn = (res) => {
    const body = res.body;
    let reader = null;
    const stream = new ReadableStream({
      async pull(controller) {
        if (!reader) { await turn(); reader = body.getReader(); }
        const { done, value } = await reader.read();
        if (done) controller.close(); else controller.enqueue(value);
      },
      cancel(reason) { return reader ? reader.cancel(reason) : body.cancel(reason); },
    }, { highWaterMark: 0 });
    return new Response(stream, { status: res.status, statusText: res.statusText, headers: res.headers });
  };
  tjs.env.useCustomCache = true;
  tjs.env.customCache = {
    async match(key) {
      const res = await (await store()).match(key);
      if (!res || opened || !res.body || !BIG_SECOND.test(name(key))) return res;
      return inTurn(res);
    },
    async put(key, response) { return (await store()).put(key, response); },
    async delete(key) { return (await store()).delete(key); },
  };
  return {
    watch(x) {
      if (!BIG_FIRST.test(name(x.file))) return;
      lastNews = Date.now();
      if (x.status === "done") firstDone = true;
    },
  };
}

async function load(key, device, attempt) {
  if (loaded && loaded.key === key && loaded.device === device) return loaded;
  await dispose();
  const spec = MODELS[key];
  if (!spec) throw new Error("unknown model " + key);
  const turns = spec.kind === "gemma4" ? takeTurns(attempt) : null;
  const progress = makeProgress(turns && turns.watch);
  if (spec.kind === "gemma4") {
    if (device !== "webgpu") throw new Error("this model needs WebGPU");
    const processor = await tjs.AutoProcessor.from_pretrained(spec.repo, { progress_callback: progress });
    const model = await tjs.Gemma4ForConditionalGeneration.from_pretrained(spec.repo, { dtype: spec.dtype, device, progress_callback: progress });
    loaded = { key, device, kind: spec.kind, processor, model, tokenizer: processor.tokenizer, dtype: spec.dtype };
  } else {
    const generator = await tjs.pipeline("text-generation", spec.repo, { dtype: spec.dtype, device, progress_callback: progress });
    loaded = { key, device, kind: spec.kind, generator, tokenizer: generator.tokenizer, dtype: spec.dtype };
  }
  return loaded;
}

async function generate(rt, system, prompt, maxTokens, onPiece) {
  stopper = new tjs.InterruptableStoppingCriteria();
  const streamer = new tjs.TextStreamer(rt.tokenizer, { skip_prompt: true, skip_special_tokens: true, callback_function: onPiece });
  const withSystem = [{ role: "system", content: system }, { role: "user", content: prompt }];
  const merged = [{ role: "user", content: (system ? system + "\n\n" : "") + prompt }];
  const gen = { max_new_tokens: maxTokens, do_sample: false, streamer, stopping_criteria: stopper };
  if (rt.kind === "gemma4") {
    let text;
    try {
      text = rt.processor.apply_chat_template(system ? withSystem : merged, { enable_thinking: false, add_generation_prompt: true });
    } catch (_) {
      text = rt.processor.apply_chat_template(merged, { enable_thinking: false, add_generation_prompt: true });
    }
    const inputs = await rt.processor(text, null, null, { add_special_tokens: false });
    await rt.model.generate(Object.assign({}, inputs, gen));
    return;
  }
  try {
    await rt.generator(system ? withSystem : merged, gen);
  } catch (e) {
    // 대화 틀이 system 을 받지 않는 모델이면 한 덩어리로 합쳐 다시 합니다.
    if (!system || !/system|role|template/i.test(String(e && e.message))) throw e;
    await rt.generator(merged, gen);
  }
}

async function chat(job) {
  if (busy) { post({ type: "error", stage: "write", detail: "busy" }); return; }
  busy = true;
  let stage = "library";
  try {
    tjs = tjs || await import(TJS_URL);
    stage = "load";
    const key = job.test ? "test" : job.model;
    const device = job.test ? "wasm" : "webgpu";
    if (!job.test && job.device !== "webgpu") throw new Error("this model needs WebGPU");
    const tLoad = performance.now();
    const fresh = !(loaded && loaded.key === key && loaded.device === device);
    const rt = await load(key, device, job.attempt | 0);
    if (fresh) post({ type: "note", detail: "model ready in " + Math.round((performance.now() - tLoad) / 1000) + " s, try " + ((job.attempt | 0) + 1) });
    post({ type: "ready", device: rt.device, dtype: rt.dtype });
    stage = "write";
    const t0 = performance.now();
    let text = "", pieces = 0;
    await generate(rt, String(job.system || ""), String(job.prompt || ""), Math.max(16, Math.min(4096, job.maxTokens | 0 || 700)), (t) => {
      if (!t) return;
      text += t; pieces++;
      post({ type: "piece", text: t });
    });
    const cancelled = !!(stopper && stopper.interrupted);
    post({ type: "done", text, tokens: pieces, ms: Math.round(performance.now() - t0), cancelled });
  } catch (e) {
    post({ type: "error", stage, detail: errDetail(e) });
  } finally {
    busy = false;
  }
}

self.onmessage = (ev) => {
  const msg = ev.data || {};
  if (msg.type === "chat") chat(msg);
  else if (msg.type === "cancel") { try { if (stopper) stopper.interrupt(); } catch (_) { /* 무시 */ } }
};
