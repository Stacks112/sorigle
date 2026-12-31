// 요청 하나를 다룬다. 클라우드플레어에 매이지 않게 따로 두어 시험에서 그대로 부른다.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { Bad, assertion, attestation, receipt, sha } from "./proof.js";
import { SOUND, month, day } from "./ledger.js";
import { gone, sheet, show } from "./page.js";
import { pic } from "./pics.js";

const GOOGLE = "https://generativelanguage.googleapis.com";
const JOBS = { sum: { kind: "sum", out: 16384 }, ask: { kind: "ask", out: 8192 }, name: { kind: "name", out: 1024, chars: 8000 } };
const MAX = { body: 3_000_000, page: 1_500_000, chars: 600_000, system: 6000, turns: 40 };
const PRICE = { in: 0.30, out: 2.50 };            // 백만 토큰에 몇 달러인가(가장 비싼 모델 기준으로 PRICE_IN, PRICE_OUT 에서 바꾼다)

class Stop extends Error { constructor(code, status, more) { super(code); this.status = status; this.more = more; } }
const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const seal = (env, b) => createHmac("sha256", env.SIGN_KEY).update(b).digest().subarray(0, 16);

export function challenge(env, now = Date.now()) {
  const b = Buffer.alloc(24); b.writeDoubleBE(now); randomBytes(16).copy(b, 8);
  return Buffer.concat([b, seal(env, b)]).toString("base64url");
}
export function known(env, text, now = Date.now()) {
  const b = Buffer.from(String(text ?? ""), "base64url");
  if (b.length !== 40 || !timingSafeEqual(b.subarray(24), seal(env, b.subarray(0, 24)))) return false;
  const age = now - b.readDoubleBE(0); return age >= 0 && age < 900_000;
}

async function read(request, max) {
  if (Number(request.headers.get("content-length") ?? 0) > max) throw new Stop("long", 413);
  const b = Buffer.from(await request.arrayBuffer()); if (b.length > max) throw new Stop("long", 413);
  return b;
}
const parse = (b) => { try { const d = JSON.parse(b); if (d && typeof d === "object") return d; } catch {} throw new Stop("bad", 400); };

/** 누가 보냈고 어느 한도로 세는가 */
async function who(request, env, on, body, d) {
  const key = Buffer.from(request.headers.get("x-key") ?? "", "base64"), proof = Buffer.from(request.headers.get("x-proof") ?? "", "base64");
  if (key.length !== 32 || !proof.length) throw new Stop("device", 401);
  if (!known(env, d.challenge)) throw new Stop("challenge", 401);
  const own = "d:" + key.toString("base64url"), me = on.person(own), pub = await me.pub();
  if (!pub || pub.test && env.DEV !== "1") throw new Stop("device", 401);
  if (!(await me.fresh(assertion({ blob: proof, body, pub, app: env.APP_ID })))) throw new Stop("device", 401);
  if (d.receipt) {
    try {
      const t = receipt(d.receipt, { bundle: env.APP_ID.split(".").slice(1).join("."), products: env.PRODUCTS.split(","), root: env.STORE_ROOT });
      const box = t.environment !== "Production";   // 시험 결제는 몇 분마다 갱신되므로 하루 단위로 센다
      if (!box || env.SANDBOX === "1") return { plan: "plus", period: box ? day() : new Date(t.purchaseDate).toISOString(), own, book: on.person((box ? "t:" : "s:") + t.originalTransactionId) };
    } catch (e) { if (!(e instanceof Bad)) throw e; }
  }
  return { plan: env.TRIAL === "1" ? "trial" : "free", period: month(), book: me, own };
}

/** 앱이 보낸 글만 골라 구글에 보낼 모양으로 만든다. 다른 것은 버린다. */
function shape(d) {
  const job = JOBS[d.job]; if (!job) throw new Stop("bad", 400);
  const turns = Array.isArray(d.turns) ? d.turns.slice(-MAX.turns) : [];
  const text = (v) => { if (typeof v !== "string") throw new Stop("bad", 400); return v; };
  const system = text(d.system ?? "").slice(0, MAX.system), prompt = text(d.prompt); if (!prompt.trim()) throw new Stop("bad", 400);
  const contents = turns.flatMap((t) => [{ role: "user", parts: [{ text: text(t?.q) }] }, { role: "model", parts: [{ text: text(t?.a) }] }]);
  const parts = [{ text: prompt }];
  if (d.image !== undefined) { if (d.job !== "ask" || !/^[A-Za-z0-9+/=]{100,2000000}$/.test(text(d.image))) throw new Stop("bad", 400); parts.unshift({ inline_data: { mime_type: "image/jpeg", data: d.image } }); }
  contents.push({ role: "user", parts });
  const chars = contents.reduce((n, c) => n + c.parts.reduce((k, p) => k + (p.text?.length ?? 0), 0), 0);
  if (chars > (job.chars ?? MAX.chars)) throw new Stop("long", 413);
  // 앱이 말한 녹음 길이를 믿되, 글이 그 시간에 말할 수 있는 양보다 많으면 글로 센다(1초에 12글자).
  const said = Number.isFinite(d.seconds) && d.seconds > 0 ? Math.ceil(d.seconds) : 0;
  return { job, n: job.kind === "sum" ? Math.max(said, Math.ceil(prompt.length / 12), 1) : 1,
    print: sha(JSON.stringify([d.job, system, contents])).toString("base64url").slice(0, 22),
    body: { system_instruction: { parts: [{ text: system }] }, contents, generationConfig: { maxOutputTokens: job.out, thinkingConfig: { thinkingLevel: "low" } } } };
}

async function google(env, body, signal) {
  let last = 0;
  for (const model of env.MODELS.split(",")) for (let go = 0; go < 2; go++) {
    const r = await (env.fetch ?? fetch)(`${env.GOOGLE ?? GOOGLE}/v1beta/models/${model}:streamGenerateContent?alt=sse`, { method: "POST", signal, headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_KEY }, body: JSON.stringify(body) });
    if (r.ok && r.body) return r;
    last = r.status; await r.body?.cancel();
    if (last === 429 || last < 500) break;
    if (go === 0) await new Promise((ok) => setTimeout(ok, 1200));
  }
  console.log("google", last);
  throw new Stop("busy", 503);
}

async function write(request, env, on) {
  if (!env.GEMINI_KEY) throw new Stop("off", 503);      // 구글 키 없이 공유 페이지만 켠 서버
  const raw = await read(request, MAX.body), d = parse(raw), me = await who(request, env, on, raw, d), w = shape(d);
  if (!(await on.total().room(me.plan, Number(env.DAY_LIMIT_USD) * 1e6))) throw new Stop("rest", 503);
  const got = await me.book.hold(me.plan, me.period, w.job.kind, w.n, w.print);
  if (!got.ok) throw new Stop("limit", 402, { plan: me.plan, left: got.left, need: w.n });
  const stop = new AbortController();
  let from;
  try { from = await google(env, w.body, stop.signal); } catch (e) { await me.book.settle(me.plan, me.period, got.id, false); throw e instanceof Stop ? e : new Stop("busy", 503); }

  let sent = false, used = null, over = null, rest = "", why = "", ended = false;
  const enc = new TextEncoder(), dec = new TextDecoder(), reader = from.body.getReader();
  const line = (d) => enc.encode("data: " + JSON.stringify(d) + "\n\n");
  const close = () => over ??= (async () => {
    const micro = used ? (used.promptTokenCount ?? 0) * Number(env.PRICE_IN ?? PRICE.in) + ((used.candidatesTokenCount ?? 0) + (used.thoughtsTokenCount ?? 0)) * Number(env.PRICE_OUT ?? PRICE.out) : JSON.stringify(w.body).length * Number(env.PRICE_IN ?? PRICE.in);
    await on.total().add(micro);
    return me.book.settle(me.plan, me.period, got.id, sent);
  })();
  const pick = (text) => {
    let out = ""; rest += text; const L = rest.split("\n"); rest = L.pop();
    for (const l of L) {
      if (!l.startsWith("data:")) continue;
      let e; try { e = JSON.parse(l.slice(5)); } catch { continue; }
      if (e.usageMetadata) used = e.usageMetadata;
      if (e.promptFeedback?.blockReason) why = "blocked"; else if (e.error) why = "busy";
      const end = e.candidates?.[0]?.finishReason;
      if (end) ended = true;
      if (["SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "RECITATION"].includes(end)) why = "blocked";      // 쓰다가 안전 기준에 걸려 멈춘 것도 다 된 답이 아니다
      for (const p of e.candidates?.[0]?.content?.parts ?? []) if (p.text && !p.thought) out += p.text;
    }
    return out;
  };
  const stream = new ReadableStream({
    async pull(c) {
      try {
        for (;;) {
          const { done, value } = await reader.read(), t = pick(done ? dec.decode() + "\n" : dec.decode(value, { stream: true }));
          if (t) { sent = true; c.enqueue(line({ t })); }
          // 구글이 끝났다는 표시 없이 그치면 도중에 끊긴 것이다. 반쪽을 다 된 답이라고 하지 않는다
          if (done) { why ||= !sent ? "empty" : ended ? "" : "cut"; const left = await close(); c.enqueue(line(why ? { error: why, left } : { done: true, plan: me.plan, left })); c.close(); return; }
          if (t) return;
        }
      } catch { c.enqueue(line({ error: "cut", left: await close() })); c.close(); }
    },
    async cancel() { stop.abort(); on.later(close()); },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" } });
}

/** 공유 페이지를 올리거나 고치거나(doc) 없앤다(off). 주소와 끄는 암호는 앱이 지어 오므로, 끊겨서 다시 보내도 페이지가 둘이 되지 않는다. */
async function share(request, env, on) {
  const raw = await read(request, MAX.page), d = parse(raw), me = await who(request, env, on, raw, d);
  if (!/^[\w-]{22}$/.test(d.id ?? "") || !/^[\w-]{43}$/.test(d.pass ?? "")) throw new Stop("bad", 400);
  const page = on.page(d.id), pass = sha(d.pass).toString("base64url"), mine = on.person(me.own);
  if (d.off === true) {
    const by = await page.drop(pass); if (by === false) throw new Stop("none", 404);
    await mine.unshare(d.id); if (by && by !== me.own) await on.person(by).unshare(d.id);
    return json({ ok: true });
  }
  const doc = sheet(d.doc); if (!doc) throw new Stop("bad", 400);
  if (!(await mine.share(d.id))) throw new Stop("many", 429);
  if (!(await page.keep(doc, pass, me.own))) { await mine.unshare(d.id); throw new Stop("none", 404); }
  return json({ ok: true });
}

/** 공유 페이지에 녹음을 올린다(off 면 녹음만 지운다). 한 번에 한 조각: 앞 네 바이트는 글의 길이, 그다음 글(JSON), 나머지가 조각. 답의 next 부터 이어 보내면 된다. */
async function sound(request, env, on) {
  const raw = await read(request, SOUND.piece + 20_000), n = raw.length > 6 ? raw.readUInt32BE(0) : 0; if (n < 2 || n > Math.min(16_000, raw.length - 4)) throw new Stop("bad", 400);
  const d = parse(raw.subarray(4, 4 + n)), bytes = raw.subarray(4 + n), me = await who(request, env, on, raw, d);
  if (!/^[\w-]{22}$/.test(d.id ?? "") || !/^[\w-]{43}$/.test(d.pass ?? "")) throw new Stop("bad", 400);
  const page = on.page(d.id), pass = sha(d.pass).toString("base64url"), mine = on.person(me.own);
  if (d.off === true) { if (!(await page.hush(pass))) throw new Stop("none", 404); await mine.sound(d.id, 0); return json({ ok: true }); }
  if (!/^[\w-]{22}$/.test(d.mark ?? "") || !Number.isSafeInteger(d.size) || d.size < 12) throw new Stop("bad", 400);
  if (d.size > SOUND.one) throw new Stop("long", 413);
  const all = Math.ceil(d.size / SOUND.piece);
  // 크기가 맞는 조각만, 첫 조각은 m4a 인 것만 받는다
  if (bytes.length && (!Number.isInteger(d.i) || d.i < 0 || d.i >= all || bytes.length !== Math.min(SOUND.piece, d.size - d.i * SOUND.piece) || d.i === 0 && bytes.toString("latin1", 4, 8) !== "ftyp")) throw new Stop("bad", 400);
  if (!(await mine.sound(d.id, d.size))) throw new Stop("many", 429);
  const got = await page.lay(pass, { mark: d.mark, size: d.size, n: all }, d.i, bytes.length ? new Uint8Array(bytes) : null);
  if (!got) { await mine.sound(d.id, 0); throw new Stop("none", 404); }
  return json(got);
}

/** 공유 페이지의 녹음을 들려준다. 브라우저는 필요한 데만 달라고 하고(Range), 많이 달라고 하면 앞부분만 준다: 이어서 다시 달라고 한다. */
async function play(request, page) {
  const s = await page.tune(); if (!s) return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  const tag = `"${s.mark}"`, m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? ""), same = request.headers.get("if-range") ?? tag, P = SOUND.piece;
  const headers = { "content-type": "audio/mp4", "accept-ranges": "bytes", etag: tag, "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin", "content-security-policy": "default-src 'none'; sandbox" };
  if (m && (m[1] || m[2]) && same === tag) {
    const a = m[1] ? Number(m[1]) : Math.max(0, s.size - Number(m[2])), end = m[1] && m[2] ? Math.min(s.size - 1, Number(m[2])) : s.size - 1;
    if (a > end) return new Response(null, { status: 416, headers: { ...headers, "content-range": `bytes */${s.size}` } });
    const from = Math.floor(a / P), b = Math.min(end, (from + 2) * P - 1), got = await page.pieces(s.mark, from, Math.floor(b / P) - from + 1);
    if (!got) return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
    return new Response(Buffer.concat(got).subarray(a - from * P, b - from * P + 1), { status: 206, headers: { ...headers, "content-range": `bytes ${a}-${b}/${s.size}` } });
  }
  // 통째로 달라고 하면 이어서 흘려보낸다. 한 요청에서 부를 수 있는 횟수(무료 50번)를 넘지 않게 묶어 읽는다
  let i = 0; const step = Math.max(1, Math.ceil(s.n / 40));
  return new Response(new ReadableStream({ async pull(c) {
    if (i >= s.n) return c.close();
    const got = await page.pieces(s.mark, i, Math.min(step, s.n - i)); if (!got) return c.error(new Error("꺼짐"));
    i += got.length; for (const g of got) c.enqueue(new Uint8Array(g));
  } }), { headers });
}

export async function handle(request, env, on) {
  const path = request.method + " " + new URL(request.url).pathname;
  try {
    if (path.startsWith("GET /s/")) {
      const [id, more] = path.slice(7).split("/"), page = /^[\w-]{22}$/.test(id) ? on.page(id) : null;
      if (page && more === "sound") return await play(request, page);
      const doc = page && more === undefined ? await page.read() : null;
      return doc ? show(doc, new URL(request.url).origin) : gone();
    }
    if (path.startsWith("GET ")) { const p = pic(path.slice(4)); if (p) return p; }
    switch (path) {
      case "GET /v1/challenge": return json({ challenge: challenge(env), ai: !!env.GEMINI_KEY });      // ai: 요약도 하는 서버인가
      case "POST /v1/device": {
        const d = parse(await read(request, 60_000)); if (!known(env, d.challenge)) throw new Stop("challenge", 401);
        const key = Buffer.from(String(d.key ?? ""), "base64"); if (key.length !== 32) throw new Stop("device", 401);
        const pub = attestation({ blob: Buffer.from(String(d.proof ?? ""), "base64"), key, challenge: d.challenge, app: env.APP_ID, dev: env.DEV === "1", root: env.ATTEST_ROOT });
        await on.person("d:" + key.toString("base64url")).join(pub); return json({ ok: true });
      }
      case "POST /v1/left": { const raw = await read(request, 60_000), me = await who(request, env, on, raw, parse(raw)); return json({ plan: me.plan, left: await me.book.look(me.plan, me.period) }); }
      case "POST /v1/share": return await share(request, env, on);
      case "POST /v1/sound": return await sound(request, env, on);
      case "POST /v1/write": return await write(request, env, on);
      default: return json({ error: "none" }, 404);
    }
  } catch (e) {
    if (e instanceof Bad) { console.log("proof", e.message); return json({ error: "device" }, 401); }
    if (e instanceof Stop) return json({ error: e.message, ...e.more }, e.status);
    console.log("fail", e?.name); return json({ error: "busy" }, 500);
  }
}
