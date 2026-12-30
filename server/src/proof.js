// 진짜 소리글 앱인지(App Attest), 구독했는지(App Store 영수증)를 확인한다.
// 순서는 애플의 "Validating apps that connect to your server" 를 따른다.
import { X509Certificate, createHash, createPublicKey, timingSafeEqual, verify } from "node:crypto";
import { APP_ATTEST_ROOT, APPLE_ROOT_G3 } from "./roots.js";

export class Bad extends Error {}
const need = (ok, why) => { if (!ok) throw new Bad(why); };
export const sha = (...b) => { const h = createHash("sha256"); for (const x of b) h.update(x); return h.digest(); };
const same = (a, b) => a.length === b.length && timingSafeEqual(a, b);

/** CBOR 하나를 읽는다. App Attest 가 쓰는 만큼만 안다. [값, 다음 자리] */
export function cbor(b, i = 0, deep = 0) {
  need(deep < 12 && i < b.length, "cbor");
  const major = b[i] >> 5, low = b[i] & 31; i++;
  let n = low;
  if (low > 23) {
    need(low < 28, "cbor"); const size = 1 << (low - 24); need(i + size <= b.length, "cbor");
    n = size === 8 ? Number(b.readBigUInt64BE(i)) : b.readUIntBE(i, size); i += size;
  }
  switch (major) {
    case 0: return [n, i];
    case 1: return [-1 - n, i];
    case 2: need(i + n <= b.length, "cbor"); return [b.subarray(i, i + n), i + n];
    case 3: need(i + n <= b.length, "cbor"); return [b.toString("utf8", i, i + n), i + n];
    case 4: { need(n < 100, "cbor"); const a = []; for (let k = 0; k < n; k++) { let v; [v, i] = cbor(b, i, deep + 1); a.push(v); } return [a, i]; }
    case 5: { need(n < 100, "cbor"); const m = new Map(); for (let k = 0; k < n; k++) { let q, v; [q, i] = cbor(b, i, deep + 1); [v, i] = cbor(b, i, deep + 1); m.set(q, v); } return [m, i]; }
    case 6: return cbor(b, i, deep + 1);
    default: return [low === 20 ? false : low === 21 ? true : null, i];
  }
}

/** DER 한 토막. {tag, body, next} */
function der(b, i = 0) {
  need(i + 2 <= b.length, "der");
  const tag = b[i]; let n = b[i + 1]; i += 2;
  if (n & 128) { const k = n & 127; need(k > 0 && k < 5 && i + k <= b.length, "der"); n = b.readUIntBE(i, k); i += k; }
  need(i + n <= b.length, "der");
  return { tag, body: b.subarray(i, i + n), next: i + n };
}
const kids = (b) => { const out = []; for (let i = 0; i < b.length;) { const d = der(b, i); out.push(d); i = d.next; } return out; };
export function oid(text) {
  const [a, b, ...rest] = text.split(".").map(Number), out = [a * 40 + b];
  for (const n of rest) { const g = []; let v = n; do { g.unshift(v % 128); v = Math.floor(v / 128); } while (v); out.push(...g.map((x, k) => k < g.length - 1 ? x | 128 : x)); }
  return Buffer.from(out);
}
/** 인증서의 확장 칸 하나. 없으면 null */
export function extension(cert, id) {
  const want = oid(id), tbs = kids(kids(der(cert.raw).body)[0].body);
  const box = tbs.find((d) => d.tag === 0xa3);
  if (!box) return null;
  for (const one of kids(der(box.body).body)) { const p = kids(one.body); if (p[0].tag === 6 && p[0].body.equals(want)) return p[p.length - 1].body; }
  return null;
}

/** 잎 → 가운데 → 뿌리. 뿌리는 우리가 가진 것만 믿는다. */
function chain(list, root, now) {
  need(list.length >= 2 && list.length <= 4, "chain");
  const certs = list.map((x) => { try { return new X509Certificate(x); } catch { throw new Bad("cert"); } });
  const top = new X509Certificate(root);
  if (certs[certs.length - 1].fingerprint256 === top.fingerprint256) certs.pop();
  need(certs.length === 2, "chain");
  const line = [...certs, top];
  for (let i = 0; i < 2; i++) {
    need(line[i].checkIssued(line[i + 1]) && line[i].verify(line[i + 1].publicKey), "chain");
    need(line[i + 1].ca, "chain");
    need(Date.parse(line[i].validFrom) <= now + 300_000 && Date.parse(line[i].validTo) >= now, "expired");
  }
  return certs;
}

function open(auth, attest) {
  need(auth.length >= 37, "auth");
  const out = { rp: auth.subarray(0, 32), flags: auth[32], counter: auth.readUInt32BE(33), extra: new Map() };
  let i = 37;
  if (attest) {
    need(auth.length >= 55, "auth");
    out.aaguid = auth.subarray(37, 53); const n = auth.readUInt16BE(53); need(auth.length >= 55 + n, "auth"); out.id = auth.subarray(55, 55 + n);
    [, i] = cbor(auth, 55 + n);
  }
  if (out.flags & 128 && i < auth.length) { const [m] = cbor(auth, i); if (m instanceof Map) out.extra = m; }
  return out;
}

const PROD = Buffer.concat([Buffer.from("appattest"), Buffer.alloc(7)]), DEV = Buffer.from("appattestdevelop");

/** 처음 한 번: 기기가 만든 열쇠가 진짜 앱의 것인지 본다. 맞으면 앞으로 서명을 확인할 공개 열쇠를 돌려준다. */
export function attestation({ blob, key, challenge, app, dev = false, now = Date.now(), root = APP_ATTEST_ROOT }) {
  const [o] = cbor(blob);
  need(o instanceof Map && o.get("fmt") === "apple-appattest", "format");
  const st = o.get("attStmt"), auth = o.get("authData");
  need(st instanceof Map && Array.isArray(st.get("x5c")) && Buffer.isBuffer(auth), "format");
  const [leaf] = chain(st.get("x5c"), root, now);
  const box = extension(leaf, "1.2.840.113635.100.8.2"); need(box, "nonce");
  const inner = kids(der(box).body).find((d) => d.tag === 0xa1); need(inner, "nonce");
  need(same(der(inner.body).body, sha(auth, sha(challenge))), "nonce");
  const jwk = leaf.publicKey.export({ format: "jwk" }); need(jwk.crv === "P-256", "key");
  need(same(sha(Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")), key), "key");
  const a = open(auth, true);
  need(same(a.rp, sha(app)), "app");
  need(a.counter === 0, "counter");
  need(a.aaguid.equals(PROD) || dev && a.aaguid.equals(DEV), "place");
  need(same(a.id, key), "key");
  return { x: jwk.x, y: jwk.y, test: a.aaguid.equals(DEV) };
}

/** 부를 때마다: 이 요청을 그 기기의 앱이 보냈는지 본다. 되풀이인지 가릴 번호를 돌려준다. */
export function assertion({ blob, body, pub, app }) {
  const [o] = cbor(blob);
  need(o instanceof Map && Buffer.isBuffer(o.get("signature")) && Buffer.isBuffer(o.get("authenticatorData")), "format");
  const auth = o.get("authenticatorData"), a = open(auth, false);
  const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: pub.x, y: pub.y }, format: "jwk" });
  need(verify("sha256", sha(auth, sha(body)), key, o.get("signature")), "signature");
  need(same(a.rp, sha(app)), "app");
  need(a.counter > 0, "counter");
  return a.counter;
}

/** 영수증의 서명(숫자 둘을 이어 붙인 64바이트)을 DER 로. workerd 의 verify 는 dsaEncoding 을 받지 않는다. */
function asDer(b) {
  need(b.length === 64, "receipt");
  const num = (x) => { let i = 0; while (i < 31 && x[i] === 0) i++; const v = x.subarray(i); return Buffer.concat([Buffer.from(v[0] & 128 ? [2, v.length + 1, 0] : [2, v.length]), v]); };
  const n = Buffer.concat([num(b.subarray(0, 32)), num(b.subarray(32))]);
  return Buffer.concat([Buffer.from([0x30, n.length]), n]);
}

/** App Store 가 서명한 거래(StoreKit 2 의 jwsRepresentation)를 확인하고 내용을 돌려준다. */
export function receipt(jws, { bundle, products, now = Date.now(), root = APPLE_ROOT_G3 }) {
  const part = String(jws).split("."); need(part.length === 3, "receipt");
  let head, d;
  try { head = JSON.parse(Buffer.from(part[0], "base64url")); d = JSON.parse(Buffer.from(part[1], "base64url")); } catch { throw new Bad("receipt"); }
  need(head.alg === "ES256" && Array.isArray(head.x5c), "receipt");
  const [leaf, mid] = chain(head.x5c.map((x) => Buffer.from(String(x), "base64")), root, now);
  need(extension(leaf, "1.2.840.113635.100.6.11.1") && extension(mid, "1.2.840.113635.100.6.2.1"), "receipt");
  need(verify("sha256", Buffer.from(part[0] + "." + part[1]), leaf.publicKey, asDer(Buffer.from(part[2], "base64url"))), "receipt");
  need(d.bundleId === bundle && products.includes(d.productId), "receipt");
  need(!d.revocationDate && d.expiresDate > now, "over");
  need(d.originalTransactionId && d.transactionId, "receipt");
  return d;
}
