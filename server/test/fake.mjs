// 시험용 가짜 애플(인증서와 서명), 가짜 구글, 가짜 저장소
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { Ledger, Sheet, Till } from "../src/ledger.js";
import { oid } from "../src/proof.js";
export const sha = (...b) => { const h = createHash("sha256"); for (const x of b) h.update(x); return h.digest(); };
const der = (tag, ...b) => { const body = Buffer.concat(b.map((x) => Buffer.from(x))), n = body.length; return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), body]); };
const seq = (...b) => der(0x30, ...b), id = (t) => der(6, oid(t)), time = (t) => der(0x18, Buffer.from(new Date(t).toISOString().replace(/[-:T]|\.\d+/g, "")));
const name = (n) => seq(der(0x31, seq(id("2.5.4.3"), der(0x0c, Buffer.from(n)))));
export const pair = () => generateKeyPairSync("ec", { namedCurve: "P-256" });
export function cert(cn, key, by, { ca = false, extra = [], from = Date.now() - 86_400_000, to = Date.now() + 86_400_000 } = {}) {
  const alg = seq(id("1.2.840.10045.4.3.2")), ext = [seq(id("2.5.29.19"), der(1, [255]), der(4, ca ? seq(der(1, [255])) : seq())), ...extra.map(([o, v]) => seq(id(o), der(4, v)))];
  const tbs = seq(der(0xa0, der(2, [2])), der(2, [1, Math.floor(Math.random() * 100)]), alg, name(by.cn), seq(time(from), time(to)), name(cn), key.publicKey.export({ type: "spki", format: "der" }), der(0xa3, seq(...ext)));
  return seq(tbs, alg, der(3, [0], sign("sha256", tbs, by.key.privateKey)));
}
export const pem = (d) => "-----BEGIN CERTIFICATE-----\n" + d.toString("base64").match(/.{1,64}/g).join("\n") + "\n-----END CERTIFICATE-----";
export function authority(midExtra = []) {
  const root = { cn: "root", key: pair() }, mid = { cn: "mid", key: pair() };
  return { root: pem(cert("root", root.key, root, { ca: true })), mid, midCert: cert("mid", mid.key, root, { ca: true, extra: midExtra }) };
}
const cb = (v) => {
  const head = (m, n) => n < 24 ? Buffer.from([m << 5 | n]) : n < 256 ? Buffer.from([m << 5 | 24, n]) : Buffer.from([m << 5 | 25, n >> 8, n & 255]);
  if (typeof v === "number") return v < 0 ? head(1, -1 - v) : head(0, v);
  if (typeof v === "string") return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cb)]);
  const e = v instanceof Map ? [...v] : Object.entries(v); return Buffer.concat([head(5, e.length), ...e.flatMap(([k, x]) => [cb(k), cb(x)])]);
};
export class Phone {
  constructor(app, by, { dev = false } = {}) { Object.assign(this, { app, by, dev, key: pair(), n: 0 }); const j = this.key.publicKey.export({ format: "jwk" }); this.x = Buffer.from(j.x, "base64url"); this.y = Buffer.from(j.y, "base64url"); this.id = sha(Buffer.from([4]), this.x, this.y); }
  attest(challenge, { app = this.app, counter = 0, id: other = this.id, cert: opt = {}, extra = true } = {}) {
    const c = Buffer.alloc(4); c.writeUInt32BE(counter);
    const auth = Buffer.concat([sha(app), Buffer.from([extra ? 0xc0 : 0x40]), c, this.dev ? Buffer.from("appattestdevelop") : Buffer.concat([Buffer.from("appattest"), Buffer.alloc(7)]), Buffer.from([0, 32]), other, cb(new Map([[1, 2], [3, -7], [-1, 1], [-2, this.x], [-3, this.y]])), extra ? cb({ apple_validation_category_01: 4, apple_bundle_version_01: "1" }) : Buffer.alloc(0)]);
    const leaf = cert("leaf", this.key, this.by.mid, { extra: [["1.2.840.113635.100.8.2", seq(der(0xa1, der(4, sha(auth, sha(challenge)))))]], ...opt });
    return cb({ fmt: "apple-appattest", attStmt: { x5c: [leaf, this.by.midCert], receipt: Buffer.from("x") }, authData: auth });
  }
  prove(body, { app = this.app, n = ++this.n } = {}) {
    const c = Buffer.alloc(4); c.writeUInt32BE(n); const auth = Buffer.concat([sha(app), Buffer.from([0]), c]);
    return cb({ signature: sign("sha256", sha(auth, sha(body)), this.key.privateKey), authenticatorData: auth });
  }
}
export function sale(by, d, { extra = [["1.2.840.113635.100.6.11.1", Buffer.from([5, 0])]] } = {}) {
  const key = pair(), leaf = cert("store", key, by.mid, { extra }), b = (x) => Buffer.from(x).toString("base64url");
  const head = b(JSON.stringify({ alg: "ES256", x5c: [leaf, by.midCert].map((c) => c.toString("base64")) })), body = b(JSON.stringify(d));
  return `${head}.${body}.${sign("sha256", Buffer.from(head + "." + body), { key: key.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}
export function shelf() { const m = new Map(); return { get: async (k) => structuredClone(m.get(k)), put: async (k, v) => void m.set(k, structuredClone(v)), delete: async (k) => m.delete(k), deleteAll: async () => m.clear() }; }
export function office() {
  const people = new Map(), pages = new Map(), till = new Till(shelf()), wait = [];
  return { wait, till, people, pages, page: (id) => pages.get(id) ?? pages.set(id, new Sheet(shelf())).get(id), person: (n) => people.get(n) ?? people.set(n, new Ledger(shelf())).get(n), total: () => till, later: (p) => wait.push(p) };
}
/** 구글처럼 조금씩 답한다. cut 은 도중에 오류로 끊기, end 를 비우면 끝 표시 없이 조용히 그치기 */
export function gemini(parts, { status = 200, usage = { promptTokenCount: 1000, candidatesTokenCount: 200, thoughtsTokenCount: 50 }, cut = false, end = "STOP" } = {}) {
  const calls = [];
  const f = async (url, o) => {
    calls.push({ url, body: JSON.parse(o.body), key: o.headers["x-goog-api-key"] });
    const s = Array.isArray(status) ? status[Math.min(calls.length - 1, status.length - 1)] : status;
    if (s !== 200) return new Response("{}", { status: s });
    const all = parts.map((p, i) => "data: " + JSON.stringify({ candidates: [{ content: { parts: typeof p === "string" ? [{ text: p }] : p }, ...(end && i === parts.length - 1 ? { finishReason: end } : {}) }], ...(i === parts.length - 1 ? { usageMetadata: usage } : {}) }) + "\r\n\r\n").join("");
    const bytes = new TextEncoder().encode(all); let i = 0;
    return new Response(new ReadableStream({ pull(c) { if (cut && i > bytes.length / 2) return c.error(new Error("끊김")); if (i >= bytes.length) return c.close(); c.enqueue(bytes.slice(i, i += 37)); } }));
  };
  f.calls = calls; return f;
}
