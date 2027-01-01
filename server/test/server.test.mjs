import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { handle, challenge, known } from "../src/serve.js";
import { Phone, authority, gemini, office, pair, sale, sha } from "./fake.mjs";

const APP = "TEAM123456.io.github.stacks112.sorigul", apple = authority(), store = authority([["1.2.840.113635.100.6.2.1", Buffer.from([5, 0])]]);
const base = (more = {}) => ({ APP_ID: APP, SIGN_KEY: "k", GEMINI_KEY: "비밀", MODELS: "gemini-3.5-flash-lite", PRODUCTS: "plus.month", DAY_LIMIT_USD: "5", ATTEST_ROOT: apple.root, STORE_ROOT: store.root, fetch: gemini(["요약", "입니다."]), ...more });
const post = (path, body, headers = {}) => new Request("https://x" + path, { method: "POST", body, headers });
async function joined(env, on, phone = new Phone(APP, apple), opt) {
  const c = challenge(env), r = await handle(post("/v1/device", JSON.stringify({ challenge: c, key: phone.id.toString("base64"), proof: phone.attest(c, opt).toString("base64") })), env, on);
  return { phone, status: r.status, d: await r.json() };
}
async function call(env, on, phone, d, { path = "/v1/write", swap, prove } = {}) {
  const body = JSON.stringify({ challenge: challenge(env), system: "비서", ...d });
  const r = await handle(post(path, swap ?? body, { "x-key": phone.id.toString("base64"), "x-proof": phone.prove(Buffer.from(body), prove).toString("base64") }), env, on);
  if (!r.headers.get("content-type").includes("event-stream")) return { status: r.status, ...(await r.json()) };
  const ev = (await r.text()).split("\n\n").filter(Boolean).map((l) => JSON.parse(l.slice(6)));
  return { status: r.status, text: ev.map((e) => e.t ?? "").join(""), ...ev.at(-1) };
}
const sum = (seconds, prompt = "글 " + randomBytes(4).toString("hex")) => ({ job: "sum", seconds, prompt });
const paid = (o = {}) => sale(store, { bundleId: "io.github.stacks112.sorigul", productId: "plus.month", transactionId: "2", originalTransactionId: "1", purchaseDate: Date.now() - 1000, expiresDate: Date.now() + 9e8, environment: "Production", ...o });

test("앱을 확인하고 요약을 받는다", async () => {
  const env = base(), on = office(), { phone, status } = await joined(env, on); assert.equal(status, 200);
  const r = await call(env, on, phone, sum(600));
  assert.equal(r.text, "요약입니다."); assert.equal(r.done, true); assert.equal(r.left.sum, 3000); assert.equal(r.plan, "free");
  const c = env.fetch.calls[0]; assert.equal(c.key, "비밀"); assert.ok(c.url.includes("/gemini-3.5-flash-lite:streamGenerateContent")); assert.equal(c.body.contents.length, 1);
  assert.equal(await on.till.spent(), Math.round(1000 * 0.3 + 250 * 2.5));
  assert.equal((await call(env, on, phone, {}, { path: "/v1/left" })).left.sum, 3000);
});
test("확장 칸이 없는 예전 기기도 된다", async () => { const env = base(); assert.equal((await joined(env, office(), undefined, { extra: false })).status, 200); });
test("가짜 앱은 등록되지 않는다", async () => {
  const env = base(), on = office(), other = authority();
  for (const [phone, opt] of [[new Phone(APP, other)], [new Phone(APP, apple), { app: "TEAM123456.other" }], [new Phone(APP, apple), { counter: 3 }], [new Phone(APP, apple), { id: sha("x") }],
    [new Phone(APP, apple, { dev: true })], [new Phone(APP, apple), { cert: { to: Date.now() - 1000 } }]]) assert.equal((await joined(env, on, phone, opt)).status, 401);
  const p = new Phone(APP, apple), c = challenge(env), r = await handle(post("/v1/device", JSON.stringify({ challenge: c, key: p.id.toString("base64"), proof: p.attest(challenge(env)).toString("base64") })), env, on);
  assert.equal(r.status, 401);
  assert.equal((await joined(base({ DEV: "1" }), on, new Phone(APP, apple, { dev: true }))).status, 200);
});
test("시험용으로 등록한 기기는 정식 서버에서 못 쓴다", async () => { const on = office(), { phone } = await joined(base({ DEV: "1" }), on, new Phone(APP, apple, { dev: true })); assert.equal((await call(base(), on, phone, sum(1))).status, 401); });
test("서명이 없거나 바뀌었거나 되풀이한 요청은 막는다", async () => {
  const env = base(), on = office(), { phone } = await joined(env, on);
  assert.equal((await call(env, on, new Phone(APP, apple), sum(1))).status, 401);
  assert.equal((await call(env, on, phone, sum(1), { swap: JSON.stringify({ challenge: challenge(env), ...sum(1) }) })).status, 401);
  assert.equal((await call(env, on, phone, sum(1), { prove: { app: "TEAM123456.other" } })).status, 401);
  assert.equal((await call(env, on, phone, sum(1), { prove: { n: 9 } })).done, true); assert.equal((await call(env, on, phone, sum(1), { prove: { n: 9 } })).status, 401);
  assert.equal((await call(env, on, phone, sum(1), { prove: { n: 8 } })).done, true);
  assert.equal((await call(env, on, phone, { ...sum(1), challenge: "없는것" })).error, "challenge");
  const old = challenge(env, Date.now() - 1_000_000); assert.equal(known(env, old), false); assert.equal(known(base({ SIGN_KEY: "z" }), challenge(env)), false);
  for (const bad of ["", "%%", "eA=="]) assert.equal((await handle(post("/v1/write", "{}", { "x-key": bad, "x-proof": bad }), env, on)).status, 401);
  assert.equal(env.fetch.calls.length, 2);
});
test("무료는 한 달 1시간까지, 질문은 구독에서만", async () => {
  const env = base(), on = office(), { phone } = await joined(env, on);
  assert.equal((await call(env, on, phone, sum(3000))).left.sum, 600);
  const no = await call(env, on, phone, sum(601)); assert.deepEqual([no.status, no.error, no.left.sum, no.need], [402, "limit", 600, 601]);
  assert.equal((await call(env, on, phone, { job: "ask", prompt: "뭐예요?" })).status, 402);
  assert.equal((await call(env, on, phone, { job: "name", prompt: "이름" })).left.name, 59);
  assert.equal((await call(env, on, phone, sum(600))).left.sum, 0);
  assert.equal(env.fetch.calls.length, 3);
});
test("녹음 길이를 줄여 말해도 글의 양으로 센다", async () => { const env = base(), on = office(), { phone } = await joined(env, on); assert.equal((await call(env, on, phone, sum(1, "가".repeat(12000)))).left.sum, 2600); });
test("한꺼번에 보내도 한도를 넘지 못한다", async () => {
  const env = base(), on = office(), { phone } = await joined(env, on), r = await Promise.all([1, 2, 3, 4].map(() => call(env, on, phone, sum(1500))));
  assert.equal(r.filter((x) => x.done).length, 2); assert.equal(r.filter((x) => x.status === 402).length, 2);
});
test("구독하면 30시간과 질문 60번, 기기가 달라도 함께 센다", async () => {
  const env = base(), on = office(), a = (await joined(env, on)).phone, b = (await joined(env, on)).phone, t = paid();
  const r = await call(env, on, a, { ...sum(3600), receipt: t }); assert.deepEqual([r.plan, r.left.sum], ["plus", 104400]);
  assert.equal((await call(env, on, b, { job: "ask", prompt: "질문", receipt: t, turns: [{ q: "앞", a: "답" }] })).left.ask, 59);
  assert.equal((await call(env, on, b, { receipt: t }, { path: "/v1/left" })).left.sum, 104400);
  assert.equal(env.fetch.calls[1].body.contents.length, 3);
  const next = paid({ transactionId: "3", purchaseDate: Date.now() + 5 }); assert.equal((await call(env, on, a, { receipt: next }, { path: "/v1/left" })).left.sum, 108000);
  assert.equal((await call(env, on, a, { ...sum(100), receipt: next })).left.sum, 107900);
  assert.equal((await call(env, on, a, { receipt: t }, { path: "/v1/left" })).left.sum, 107900, "앞 영수증으로 한도를 새로 채울 수 없다");
});
test("틀린 영수증은 무료로 본다", async () => {
  const env = base(), on = office(), { phone } = await joined(env, on), other = authority([["1.2.840.113635.100.6.2.1", Buffer.from([5, 0])]]);
  const good = paid(), [h, , s] = good.split("."), forged = [h, Buffer.from(JSON.stringify({ bundleId: "io.github.stacks112.sorigul", productId: "plus.month", transactionId: "9", originalTransactionId: "9", purchaseDate: 1, expiresDate: Date.now() + 9e8 })).toString("base64url"), s].join(".");
  for (const t of ["x", "a.b.c", forged, paid({ expiresDate: Date.now() - 1 }), paid({ revocationDate: 1 }), paid({ bundleId: "x" }), paid({ productId: "x" }), paid({ environment: "Sandbox" }), sale(other, JSON.parse(Buffer.from(good.split(".")[1], "base64url"))), sale(store, JSON.parse(Buffer.from(good.split(".")[1], "base64url")), { extra: [] })])
    assert.equal((await call(env, on, phone, { receipt: t }, { path: "/v1/left" })).plan, "free");
  assert.equal((await call(base({ SANDBOX: "1" }), on, phone, { receipt: paid({ environment: "Sandbox" }) }, { path: "/v1/left" })).plan, "plus");
});
test("답을 못 받으면 세지 않고, 끊겨서 다시 하면 더 세지 않는다", async () => {
  const on = office(), env = base(), { phone } = await joined(env, on), one = sum(600, "같은 글");
  const bad = base({ fetch: gemini([], { status: 500 }) }); assert.equal((await call(bad, on, phone, one)).error, "busy"); assert.equal(bad.fetch.calls.length, 2);
  assert.equal((await call(base({ fetch: gemini([""]) }), on, phone, one)).left.sum, 3600);
  const half = await call(base({ fetch: gemini(["앞부분만", "나머지 글"], { cut: true }) }), on, phone, one); assert.deepEqual([half.error, half.left.sum], ["cut", 3000]); assert.ok((await on.till.spent()) > 0);
  for (const want of [3000, 3000, 3000, 2400]) assert.equal((await call(env, on, phone, one)).left.sum, want);
});
test("구글이 끝났다는 표시 없이 조용히 그치면 다 된 답이라고 하지 않는다", async () => {
  const on = office(), env = base({ fetch: gemini(["앞부분만", "나머지"], { end: "" }) }), { phone } = await joined(env, on), one = sum(600, "조용히 끊긴 글");
  const got = await call(env, on, phone, one); assert.deepEqual([got.error, got.done, got.left.sum], ["cut", undefined, 3000]);
  assert.equal((await call(base(), on, phone, one)).left.sum, 3000);      // 다시 하면 더 세지 않는다
  assert.equal((await call(base({ fetch: gemini(["쓰다가", "멈춘 글"], { end: "SAFETY" }) }), on, phone, sum(600, "막힌 글"))).error, "blocked");
});
test("앱이 받다가 그만두면 구글에서도 그만 받고, 보낸 만큼 센다", async () => {
  const on = office(), env = base({ fetch: gemini(["첫 글", ...Array(200).fill("이어지는 글")]) }), { phone } = await joined(env, on), body = JSON.stringify({ challenge: challenge(env), ...sum(600) });
  const r = await handle(post("/v1/write", body, { "x-key": phone.id.toString("base64"), "x-proof": phone.prove(Buffer.from(body)).toString("base64") }), env, on), rd = r.body.getReader(); await rd.read(); await rd.cancel(); await Promise.all(on.wait);
  assert.equal((await call(env, on, phone, {}, { path: "/v1/left" })).left.sum, 3000);
});
test("붐비면 다음 모델로 넘어간다", async () => { const on = office(), env = base({ MODELS: "a,b", fetch: gemini(["답"], { status: [429, 200] }) }), { phone } = await joined(env, on); assert.equal((await call(env, on, phone, sum(1))).text, "답"); assert.ok(env.fetch.calls[1].url.includes("/b:")); });
test("하루에 쓸 돈을 넘으면 무료부터 멈춘다", async () => {
  const on = office(), env = base(), { phone } = await joined(env, on); await on.till.add(3.1e6);
  assert.equal((await call(env, on, phone, sum(1))).error, "rest"); assert.equal((await call(env, on, phone, { ...sum(1), receipt: paid() })).done, true);
  await on.till.add(2e6); assert.equal((await call(env, on, phone, { ...sum(1), receipt: paid() })).error, "rest");
});
test("생각과 안전 기준, 이상한 요청", async () => {
  const on = office(), env = base({ fetch: gemini([[{ text: "속생각", thought: true }, { text: "답" }]]) }), { phone } = await joined(env, on);
  assert.equal((await call(env, on, phone, sum(1))).text, "답");
  for (const d of [{ job: "x", prompt: "a" }, { job: "sum" }, { job: "sum", prompt: " " }, { job: "sum", prompt: "a", image: "A".repeat(200) }, { job: "sum", prompt: "a", turns: [{ q: 1 }] }]) assert.equal((await call(env, on, phone, d)).status, 400);
  assert.equal((await call(env, on, phone, sum(1, "가".repeat(600_001)))).status, 413);
  assert.equal((await handle(new Request("https://x/none"), env, on)).status, 404);
});
test("기록에 글도 열쇠도 남기지 않는다", async () => {
  const out = [], log = console.log; console.log = (...a) => out.push(a.join(" "));
  try { const on = office(), { phone } = await joined(base(), on); await call(base({ fetch: gemini([], { status: 403 }) }), on, phone, sum(1, "남기면 안 되는 말")); await call(base({ fetch: async () => { throw new Error("남기면 안 되는 말 비밀"); } }), on, phone, sum(1, "남기면 안 되는 말")); 
    const kept = JSON.stringify(await Promise.all([...on.people.values()].map(async (p) => [await p.store.get("use:free"), await p.pub()]))); assert.ok(!kept.includes("남기면")); } finally { console.log = log; }
  assert.ok(!out.join("\n").match(/남기면|비밀/), out.join("\n"));
});

// 공유 페이지
const note = (o = {}) => ({ title: "화분 옮기기", day: "2027년 1월 1일", long: 65, sum: "## 핵심 요약\n- 화분을 토요일에 옮김 [00:03]", flow: "", names: { 1: "민지" }, paras: [{ t: 3, s: 1, x: "화분은 토요일에 옮겨요." }, { t: 9, s: 2, x: "좋아요." }], words: ["화분"], marks: [9], ...o });
const link = () => ({ id: randomBytes(16).toString("base64url"), pass: randomBytes(32).toString("base64url") });
const open_ = async (env, on, id, method = "GET") => { const r = await handle(new Request("https://x/s/" + id, { method }), env, on); return { status: r.status, h: r.headers, text: await r.text() }; };
const share = (env, on, phone, d) => call(env, on, phone, d, { path: "/v1/share" });

test("링크로 공유하고, 고치고, 끈다", async () => {
  const env = base(), on = office(), { phone } = await joined(env, on), l = link();
  assert.equal((await open_(env, on, l.id)).status, 404);
  assert.equal((await share(env, on, phone, { ...l, doc: note() })).ok, true);
  let p = await open_(env, on, l.id); assert.equal(p.status, 200); assert.ok(p.text.includes("화분은 토요일에 옮겨요."));
  assert.ok(p.text.includes('property="og:image" content="https://x/card.jpg"'));
  assert.match(p.h.get("x-robots-tag"), /noindex/); assert.equal(p.h.get("cache-control"), "private, no-store"); assert.match(p.h.get("content-security-policy"), /default-src 'none'/);
  assert.equal((await share(env, on, phone, { ...l, doc: note({ title: "화분 옮기는 날" }) })).ok, true);
  p = await open_(env, on, l.id); assert.ok(p.text.includes("<title>화분 옮기는 날</title>")); assert.equal(on.pages.size, 1);
  assert.equal((await share(env, on, phone, { ...l, off: true })).ok, true);
  assert.equal((await open_(env, on, l.id)).status, 404); assert.equal((await share(env, on, phone, { ...l, off: true })).ok, true);
  assert.equal(await on.page(l.id).read(), null); assert.equal(env.fetch.calls.length, 0);
});
test("남의 페이지는 고치거나 끌 수 없고, 가짜 앱은 올리지 못한다", async () => {
  const env = base(), on = office(), { phone } = await joined(env, on), other = (await joined(env, on)).phone, l = link();
  await share(env, on, phone, { ...l, doc: note() });
  const bad = { id: l.id, pass: link().pass };
  assert.equal((await share(env, on, other, { ...bad, doc: note({ title: "바꿈" }) })).status, 404); assert.equal((await share(env, on, other, { ...bad, off: true })).status, 404);
  assert.ok((await open_(env, on, l.id)).text.includes("<title>화분 옮기기</title>"));
  assert.equal((await share(env, on, new Phone(APP, apple), { ...link(), doc: note() })).status, 401);
  assert.equal((await share(env, on, other, { ...l, off: true })).ok, true);      // 기록을 새 기기로 옮긴 사람은 암호로 끌 수 있다
  assert.equal((await open_(env, on, l.id)).status, 404);
  for (const d of [{ id: "짧음", pass: l.pass, doc: note() }, { ...link(), pass: "x", doc: note() }, { ...link(), doc: {} }, { ...link(), doc: note({ paras: [], sum: "" }) }, link()]) assert.equal((await share(env, on, phone, d)).status, 400);
});
test("기록에 든 꺾쇠가 페이지의 코드가 되지 않고, 모르는 칸은 버린다", async () => {
  const env = base(), on = office(), { phone } = await joined(env, on), l = link(), evil = `</script><script>alert(1)</script><img src=x onerror=alert(2)>`;
  await share(env, on, phone, { ...l, doc: note({ title: `"><b>${evil}`, sum: evil, names: { 1: evil, x: "버림" }, paras: [{ t: 0, s: 1, x: evil }, { t: -5, s: 700, x: "둘" }, { x: 3 }], memo: "비밀 메모" }) });
  const { text } = await open_(env, on, l.id), body = text.replace(/<script nonce="[^"]+">var[^]*<\/script>/, "");
  assert.equal((body.match(/<script/g) ?? []).length, 1); assert.ok(!body.includes("<img")); assert.ok(!text.includes("비밀 메모")); assert.ok(!text.includes("버림"));
  const d = JSON.parse(text.match(/id="data">([^]*?)<\/script>/)[1]); assert.equal(d.paras.length, 2); assert.equal(d.paras[0].x, evil); assert.deepEqual(d.paras[1], { t: 0, x: "둘" });
});
test("한 기기가 하루에 만들 수 있는 페이지에 끝이 있다", async () => {
  const env = base(), on = office(), { phone } = await joined(env, on); let ok = 0, last, first;
  for (let i = 0; i < 61; i++) { const l = link(); first ??= l; last = await share(env, on, phone, { ...l, doc: note() }); if (last.ok) ok++; }
  assert.equal(ok, 60); assert.equal(last.status, 429); assert.equal(last.error, "many");
  assert.equal((await share(env, on, phone, { ...first, doc: note({ title: "고침" }) })).ok, true);
});

test("메신저에 붙인 링크의 그림과 아이콘", async () => {
  const env = base(), on = office(), l = link();
  for (const [path, type, head] of [["/card.jpg", "image/jpeg", "ffd8"], ["/icon.png", "image/png", "8950"], ["/favicon.ico", "image/png", "8950"]]) {
    const r = await handle(new Request("https://x" + path), env, on); assert.equal(r.status, 200); assert.equal(r.headers.get("content-type"), type); assert.equal(Buffer.from(await r.arrayBuffer()).toString("hex", 0, 2), head);
  }
  assert.equal((await handle(new Request("https://x/card.png"), env, on)).status, 404);
  const dead = await open_(env, on, l.id); assert.equal(dead.status, 404); assert.ok(!dead.text.includes("og:image"));      // 꺼진 링크에는 그림을 달지 않는다
});
test("혼자 시험하는 동안의 한도는 켰을 때만, 앱 확인과 돈의 선은 그대로", async () => {
  const env = { ...base(), TRIAL: "1" }, on = office(), { phone } = await joined(env, on);
  const one = await call(env, on, phone, sum(7200)); assert.equal(one.status, 200);
  const plain = base(), on2 = office(), two = await joined(plain, on2); assert.equal((await call(plain, on2, two.phone, sum(7200))).status, 402);
  const dry = { ...base(), TRIAL: "1", DAY_LIMIT_USD: "0" }, on3 = office(), three = await joined(dry, on3); assert.equal((await call(dry, on3, three.phone, sum(60))).status, 503);
});
test("구글 키가 없으면 공유 페이지만 한다", async () => {
  const on = office(), env = base({ GEMINI_KEY: undefined, fetch: () => assert.fail("구글을 부르면 안 된다") }), { phone } = await joined(env, on);
  const hello = async (e) => (await (await handle(new Request("https://x/v1/challenge"), e, on)).json()).ai;
  assert.equal(await hello(env), false); assert.equal(await hello(base()), true);
  const r = await call(env, on, phone, sum(1)); assert.equal(r.status, 503); assert.equal(r.error, "off");
  assert.equal((await call(env, on, phone, {}, { path: "/v1/left" })).left.sum, 3600);
});

// 공유한 녹음
const PIECE = 1_000_000;
const tape = (n, seed = 1) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + seed * 7 + (i >> 11)) & 255; b.write("\0\0\0 ftypM4A ", 0, "latin1"); return b; };
const mark = (c) => c.repeat(22);
async function lay(env, on, phone, d, bytes = Buffer.alloc(0), swap) {
  const head = Buffer.from(JSON.stringify({ challenge: challenge(env), ...d })), n = Buffer.alloc(4); n.writeUInt32BE(head.length); const body = Buffer.concat([n, head, bytes]);
  const r = await handle(post("/v1/sound", swap ? swap(body) : body, { "x-key": phone.id.toString("base64"), "x-proof": phone.prove(body).toString("base64") }), env, on); return { status: r.status, ...(await r.json()) };
}
async function record(env, on, phone, l, m, b) { let r = await lay(env, on, phone, { ...l, mark: m, size: b.length }); while (r.status === 200 && !r.done) r = await lay(env, on, phone, { ...l, mark: m, size: b.length, i: r.next }, b.subarray(r.next * PIECE, (r.next + 1) * PIECE)); return r; }
const listen = async (env, on, id, range, more = {}) => { const r = await handle(new Request(`https://x/s/${id}/sound`, { headers: { ...(range ? { range } : {}), ...more } }), env, on); return { status: r.status, h: r.headers, b: Buffer.from(await r.arrayBuffer()) }; };

test("공유한 녹음을 조각으로 받아 들려주고, 끄면 지운다", async () => {
  const env = base(), on = office(), { phone } = await joined(env, on), l = link(), b = tape(2_300_000);
  assert.equal((await lay(env, on, phone, { ...l, mark: mark("a"), size: b.length })).status, 404);      // 켜지 않은 기록의 녹음은 받지 않는다
  await share(env, on, phone, { ...l, doc: note({ sound: true }) });
  assert.ok(!(await open_(env, on, l.id)).text.includes('"sound":true')); assert.equal((await listen(env, on, l.id)).status, 404);
  assert.equal((await lay(env, on, phone, { ...l, mark: mark("a"), size: b.length, i: 0 }, b.subarray(0, PIECE))).next, 1);
  assert.equal((await lay(env, on, phone, { ...l, mark: mark("a"), size: b.length, i: 0 }, b.subarray(0, PIECE))).next, 1);      // 끊겨 다시 보내도 둘이 되지 않는다
  assert.equal((await lay(env, on, phone, { ...l, mark: mark("a"), size: b.length, i: 2 }, b.subarray(2 * PIECE))).next, 1);     // 건너뛴 조각은 받지 않는다
  assert.equal((await listen(env, on, l.id)).status, 404);                                               // 다 모이기 전에는 들려주지 않는다
  assert.equal((await lay(env, on, phone, { ...l, mark: mark("a"), size: b.length })).next, 1);
  assert.equal((await record(env, on, phone, l, mark("a"), b)).done, true);
  const page = await open_(env, on, l.id); assert.ok(page.text.includes('"sound":true')); assert.match(page.h.get("content-security-policy"), /media-src 'self'/);
  const all = await listen(env, on, l.id); assert.equal(all.status, 200); assert.ok(all.b.equals(b)); assert.equal(all.h.get("content-type"), "audio/mp4"); assert.equal(all.h.get("cache-control"), "private, no-store");
  // 필요한 데만: 처음 두 바이트, 가운데, 끝, 넘치는 끝
  for (const [ask, from, to] of [["bytes=0-1", 0, 1], ["bytes=999990-1000009", 999_990, 1_000_009], ["bytes=-5", 2_299_995, 2_299_999], ["bytes=2299999-9999999", 2_299_999, 2_299_999], ["bytes=0-", 0, 1_999_999], ["bytes=1500000-", 1_500_000, 2_299_999]]) {
    const r = await listen(env, on, l.id, ask); assert.equal(r.status, 206, ask); assert.equal(r.h.get("content-range"), `bytes ${from}-${to}/2300000`); assert.ok(r.b.equals(b.subarray(from, to + 1)), ask);
  }
  const over = await listen(env, on, l.id, "bytes=2300000-"); assert.equal(over.status, 416); assert.equal(over.h.get("content-range"), "bytes */2300000");
  assert.equal((await listen(env, on, l.id, "bytes=0-1", { "if-range": '"다른 것"'.replace(/[^"]+/, "x") })).status, 200);
  // 글을 고쳐도 녹음은 그대로, 녹음을 바꾸면 다 모인 뒤에 새것으로
  await share(env, on, phone, { ...l, doc: note({ title: "고침" }) }); assert.ok((await listen(env, on, l.id)).b.equals(b));
  const c = tape(1_200_000, 5); await lay(env, on, phone, { ...l, mark: mark("c"), size: c.length, i: 0 }, c.subarray(0, PIECE)); assert.ok((await listen(env, on, l.id)).b.equals(b));
  await record(env, on, phone, l, mark("c"), c); assert.ok((await listen(env, on, l.id)).b.equals(c));
  const store = on.page(l.id).store; for (let i = 0; i < 3; i++) assert.equal(await store.get(`s:${mark("a")}:${i}`), undefined);      // 예전 녹음은 남지 않는다
  assert.equal((await lay(env, on, phone, { ...l, off: true })).ok, true); assert.equal((await listen(env, on, l.id)).status, 404); assert.equal((await open_(env, on, l.id)).status, 200);
  await record(env, on, phone, l, mark("c"), c); await share(env, on, phone, { ...l, off: true });
  assert.equal((await listen(env, on, l.id, "bytes=0-1")).status, 404); assert.equal(await store.get(`s:${mark("c")}:0`), undefined);
  assert.equal((await lay(env, on, phone, { ...l, mark: mark("c"), size: c.length, i: 0 }, c.subarray(0, PIECE))).status, 404);      // 끈 뒤에 늦게 온 조각은 버린다
});
test("남의 페이지, 가짜 앱, 이상한 녹음은 받지 않는다", async () => {
  const env = base(), on = office(), { phone } = await joined(env, on), { phone: other } = await joined(env, on), l = link(), b = tape(PIECE + 50), ok = { mark: mark("a"), size: b.length };
  await share(env, on, phone, { ...l, doc: note() });
  assert.equal((await lay(env, on, other, { ...l, pass: link().pass, ...ok })).status, 404); assert.equal((await lay(env, on, other, { ...l, pass: link().pass, off: true })).status, 404);
  assert.equal((await lay(env, on, new Phone(APP, apple), { ...l, ...ok })).status, 401);
  assert.equal((await lay(env, on, phone, { ...l, ...ok, i: 0 }, b.subarray(0, PIECE), (x) => { const y = Buffer.from(x); y[y.length - 1] ^= 1; return y; })).status, 401);      // 가는 길에 바뀐 조각
  for (const [d, x] of [[{ ...ok, mark: "짧음" }], [{ ...ok, size: 1.5 }], [{ ...ok, size: -1 }], [{ ...ok, i: 0 }, b.subarray(0, 100)], [{ ...ok, i: 1 }, b.subarray(0, PIECE)], [{ ...ok, i: 2 }, b.subarray(PIECE)], [{ ...ok, i: 0 }, Buffer.alloc(PIECE, 60)]]) assert.equal((await lay(env, on, phone, { ...l, ...d }, x)).status, 400);
  assert.equal((await lay(env, on, phone, { ...l, ...ok, size: 150_000_001 })).status, 413);
  assert.equal((await handle(post("/v1/sound", Buffer.from([0, 0, 255, 255, 1, 2, 3, 4]), {}), env, on)).status, 400);
  for (const id of ["x/sound", l.id + "/other", l.id + "/sound/x"]) assert.equal((await open_(env, on, id)).status, 404);
});
test("한 기기가 올려 둘 수 있는 녹음의 크기", async () => {
  const env = base(), on = office(), { phone } = await joined(env, on), size = 150_000_000, ls = Array.from({ length: 14 }, link); let last;
  for (const l of ls) { await share(env, on, phone, { ...l, doc: note() }); last = await lay(env, on, phone, { ...l, mark: mark("a"), size }); }
  assert.equal(last.status, 429); assert.equal(last.error, "many");
  await share(env, on, phone, { ...ls[0], off: true }); assert.equal((await lay(env, on, phone, { ...ls[13], mark: mark("a"), size })).status, 200);      // 하나를 끄면 자리가 난다
});
