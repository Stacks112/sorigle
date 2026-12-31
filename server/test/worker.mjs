// 실제 서버와 같은 프로그램(workerd)에서 돌려 본다. WRANGLER=wrangler가_있는_곳 node test/worker.mjs [적어 둘 폴더]
// 구글 대신 이 컴퓨터의 가짜 구글을 부른다. 인터넷에는 올리지 않는다.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { Phone, authority, sale } from "./fake.mjs";

const APP = "TEAM123456.io.github.stacks112.sorigul", apple = authority(), store = authority([["1.2.840.113635.100.6.2.1", Buffer.from([5, 0])]]), port = 8799;
let asked = 0;
const fake = createServer((q, s) => { let b = ""; q.on("data", (c) => b += c).on("end", async () => { asked++; s.writeHead(200, { "content-type": "text/event-stream" });
  for (let i = 0; i < 5; i++) { s.write("data: " + JSON.stringify({ candidates: [{ content: { parts: [{ text: "조각" + i + " " }] }, ...(i === 4 ? { finishReason: "STOP" } : {}) }], ...(i === 4 ? { usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 } } : {}) }) + "\r\n\r\n"); await new Promise((r) => setTimeout(r, 200)); } s.end(); }); });
await new Promise((r) => fake.listen(8798, "127.0.0.1", r));
const dir = process.argv[2] ?? mkdtempSync(join(tmpdir(), "sorigul-")), vars = join(dir, "vars.env");
writeFileSync(vars, Object.entries({ APP_ID: APP, SIGN_KEY: "local", GEMINI_KEY: "local", GOOGLE: "http://127.0.0.1:8798", ATTEST_ROOT: apple.root, STORE_ROOT: store.root }).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join("\n"));
const p = spawn(process.execPath, [process.env.WRANGLER, "dev", "--local", "--port", port, "--ip", "127.0.0.1", "--env-file", vars, "--persist-to", dir, "--show-interactive-dev-session=false"], { cwd: new URL("..", import.meta.url).pathname, env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" } });
let log = ""; for (const s of [p.stdout, p.stderr]) s.on("data", (d) => log += d);
const at = (path) => `http://127.0.0.1:${port}${path}`, until = Date.now() + 45_000;
try {
  let c; while (!c) { try { c = (await (await fetch(at("/v1/challenge"))).json()).challenge; } catch { if (Date.now() > until || p.exitCode !== null) throw new Error("서버가 뜨지 않음\n" + log.slice(-2500)); await new Promise((r) => setTimeout(r, 400)); } }
  const phone = new Phone(APP, apple), key = phone.id.toString("base64");
  const join_ = await fetch(at("/v1/device"), { method: "POST", body: JSON.stringify({ challenge: c, key, proof: phone.attest(c).toString("base64") }) }); assert.equal(join_.status, 200, await join_.text() + log.slice(-1500)); console.log("앱 확인 됨");
  assert.equal((await fetch(at("/v1/device"), { method: "POST", body: JSON.stringify({ challenge: c, key, proof: new Phone(APP, authority()).attest(c).toString("base64") }) })).status, 401); console.log("가짜 앱 막음");
  const call = (d, path = "/v1/write") => { const body = JSON.stringify({ challenge: c, system: "비서", ...d }); return fetch(at(path), { method: "POST", body, headers: { "x-key": key, "x-proof": phone.prove(Buffer.from(body)).toString("base64") } }); };
  const t0 = Date.now(), r = await call({ job: "sum", seconds: 600, prompt: "글" }); assert.equal(r.status, 200); let first = 0, text = ""; const dec = new TextDecoder(); for await (const x of r.body) { first ||= Date.now() - t0; text += dec.decode(x, { stream: true }); }
  assert.ok(text.includes("조각0") && text.includes("조각4") && text.includes('"done":true') && text.includes('"sum":3000'), text); console.log(`요약이 조금씩 옴: 첫 글 ${first}ms, 끝 ${Date.now() - t0}ms`); assert.ok(first < Date.now() - t0 - 400);
  const many = await Promise.all([1, 2, 3, 4].map((i) => call({ job: "sum", seconds: 1500, prompt: "글" + i }).then(async (x) => (await x.text(), x.status)))); assert.deepEqual(many.sort(), [200, 200, 402, 402]); console.log("한꺼번에 보내도 한도를 지킴");
  const jws = sale(store, { bundleId: "io.github.stacks112.sorigul", productId: "io.github.stacks112.sorigul.plus.month", transactionId: "2", originalTransactionId: "1", purchaseDate: Date.now() - 1000, expiresDate: Date.now() + 9e8, environment: "Production" });
  const left = await (await call({ receipt: jws }, "/v1/left")).json(); if (left.plan !== "plus") console.log(left, log.slice(-1200)); assert.deepEqual([left.plan, left.left.ask], ["plus", 60]); console.log("구독 영수증 확인 됨", left);
  const page = { id: "A".repeat(22), pass: "B".repeat(43) }, open = async () => { const r = await fetch(at("/s/" + page.id)); return [r.status, await r.text()]; };
  const put = await call({ ...page, doc: { title: "화분 <b>옮기기</b>", sum: "## 핵심 요약\n- 토요일에 옮김 [00:03]", paras: [{ t: 3, s: 1, x: "화분은 토요일에 옮겨요." }] } }, "/v1/share"); assert.equal(put.status, 200, await put.text() + log.slice(-1500));
  const tape = Buffer.alloc(2_300_000, 7); tape.write("\0\0\0 ftypM4A ", 0, "latin1"); for (let i = 40; i < tape.length; i += 997) tape[i] = i & 255;
  const lay = async (d, bytes) => { const h = Buffer.from(JSON.stringify({ challenge: c, ...page, mark: "c".repeat(22), size: tape.length, ...d })), n = Buffer.alloc(4); n.writeUInt32BE(h.length); const body = Buffer.concat([n, h, bytes ?? Buffer.alloc(0)]); const t = Date.now(), r = await fetch(at("/v1/sound"), { method: "POST", body, headers: { "x-key": key, "x-proof": phone.prove(body).toString("base64") } }); return { ms: Date.now() - t, status: r.status, ...(await r.json()) }; };
  let got = await lay({}); const took = []; while (!got.done) { assert.equal(got.status, 200, JSON.stringify(got) + log.slice(-1500)); const i = got.next; got = await lay({ i }, tape.subarray(i * 1e6, (i + 1) * 1e6)); took.push(got.ms); }
  const hear = async (range) => { const r = await fetch(at(`/s/${page.id}/sound`), { headers: range ? { range } : {} }); return [r.status, Buffer.from(await r.arrayBuffer()), r.headers.get("content-range"), r.headers.get("content-length")]; };
  assert.ok((await hear())[1].equals(tape)); const some = await hear("bytes=999000-1000999"); assert.equal(some[0], 206); assert.ok(some[1].equals(tape.subarray(999000, 1001000))); assert.deepEqual(some.slice(2), ["bytes 999000-1000999/2300000", "2000"]); assert.equal((await hear("bytes=0-"))[1].length, 2_000_000); console.log("녹음을 조각으로 받아 들려줌: 조각마다", took.join(", ") + "ms");
  const [code, html] = await open(); assert.equal(code, 200); assert.ok(html.includes("화분은 토요일에 옮겨요.") && !html.includes("<b>옮기기")); assert.equal((await call({ ...page, off: true }, "/v1/share")).status, 200); assert.equal((await open())[0], 404); assert.equal((await hear("bytes=0-1"))[0], 404); console.log("공유 페이지를 올리고 끔");
  assert.equal(asked, 3); console.log("모두 통과");
} finally { p.kill("SIGINT"); fake.close(); setTimeout(() => process.exit(process.exitCode), 1500); }
