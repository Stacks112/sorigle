// 한 사람이 이번 달에 얼마나 썼는지 센다. 요약과 질문의 글은 남기지 않는다(같은 글인지 가릴 짧은 지문만 하루 둔다).
// 글과 녹음을 두는 곳은 맨 아래의 공유 페이지(Sheet)뿐이고, 이용자가 ‘링크로 공유’를 켠 기록만이다.
export const LIMITS = {
  free: { sum: 3600, ask: 0, name: 60 },          // 요약 한 달 1시간
  plus: { sum: 108_000, ask: 60, name: 1000 },    // 요약 한 달 30시간, 질문 60번
  trial: { sum: 108_000, ask: 60, name: 1000 },   // 만드는 사람만 시험하는 동안(TRIAL=1)의 무료 한도
};
export const PAGES = { live: 500, day: 60 };
/** 공유한 녹음: 한 조각의 크기, 녹음 하나의 크기, 한 기기가 올려 둘 수 있는 크기(바이트) */
export const SOUND = { piece: 1_000_000, one: 150_000_000, all: 2_000_000_000 };
const DAY = 86_400_000, HOLD = 600_000, AGAIN = 3;

/** 한국 시각의 달. 무료 한도는 매달 1일에 새로 찬다. */
export const month = (now = Date.now()) => new Date(now + 9 * 3_600_000).toISOString().slice(0, 7);
export const day = (now = Date.now()) => new Date(now + 9 * 3_600_000).toISOString().slice(0, 10);

/** 읽고 고쳐 적는 일을 한 줄로 세운다. 한꺼번에 온 요청이 서로의 셈을 지우지 못하게. */
class Line {
  #last = Promise.resolve();
  constructor(store) { this.store = store; }
  turn(job) { const p = this.#last.then(job); this.#last = p.catch(() => {}); return p; }
}

export class Ledger extends Line {

  join(pub) { return this.turn(async () => { if (!(await this.store.get("pub"))) await this.store.put("pub", pub); return true; }); }
  async pub() { return (await this.store.get("pub")) ?? null; }

  /** 같은 서명을 두 번 받지 않는다. 나란히 보낸 요청이 조금 뒤바뀌어 와도 된다. */
  fresh(counter) { return this.turn(() => this.#fresh(counter)); }
  async #fresh(counter) {
    const c = (await this.store.get("count")) ?? { top: 0, seen: [] };
    if (counter <= c.top - 64 || c.seen.includes(counter)) return false;
    c.top = Math.max(c.top, counter); c.seen = [...c.seen, counter].filter((n) => n > c.top - 64);
    await this.store.put("count", c); return true;
  }

  async #open(plan, period, now) {
    let u = await this.store.get("use:" + plan);
    // 앞선 기간의 영수증을 다시 내도 한도가 새로 차지 않는다. 기간은 글자 순서가 곧 시간 순서다.
    if (!u || u.period < period) u = { period, sum: 0, ask: 0, name: 0, holds: {}, paid: {} };
    for (const [k, h] of Object.entries(u.holds)) if (h.at < now - HOLD) delete u.holds[k];
    for (const [k, p] of Object.entries(u.paid)) if (p.at < now - DAY) delete u.paid[k];
    return u;
  }
  static #left(u, plan) {
    const left = { ...LIMITS[plan] };
    for (const k of Object.keys(left)) left[k] = Math.max(0, left[k] - u[k] - Object.values(u.holds).reduce((n, h) => n + (h.kind === k ? h.n : 0), 0));
    return left;
  }
  async look(plan, period, now = Date.now()) { return Ledger.#left(await this.#open(plan, period, now), plan); }

  /** 쓸 만큼 잡아 둔다. 하루 안에 똑같은 것을 다시 하면(끊겨서 다시 하는 때) 세 번까지 더 세지 않는다. */
  hold(plan, period, kind, n, print, now = Date.now()) { return this.turn(() => this.#hold(plan, period, kind, n, print, now)); }
  async #hold(plan, period, kind, n, print, now) {
    const u = await this.#open(plan, period, now), left = Ledger.#left(u, plan), before = u.paid[print];
    const again = before && before.n < AGAIN;
    if (!again && left[kind] < n) return { ok: false, left };
    const id = crypto.randomUUID();
    u.holds[id] = { kind, n: again ? 0 : n, at: now, print };
    if (again) before.n++;
    await this.store.put("use:" + plan, u);
    return { ok: true, id, left: Ledger.#left(u, plan) };
  }
  /** 켜 둔 공유 페이지의 주소를 적어 둔다. 한 기기에 500개, 하루에 새로 60개까지. */
  share(id, now = Date.now()) { return this.turn(async () => {
    const p = (await this.store.get("pages")) ?? { ids: [], day: "", n: 0 }, today = day(now);
    if (p.ids.includes(id)) return true;
    if (p.day !== today) { p.day = today; p.n = 0; }
    if (p.ids.length >= PAGES.live || p.n >= PAGES.day) return false;
    p.ids.push(id); p.n++; await this.store.put("pages", p); return true;
  }); }
  unshare(id) { return this.turn(async () => { const p = await this.store.get("pages"); if (p?.ids.includes(id) || p?.sizes?.[id]) { p.ids = p.ids.filter((x) => x !== id); delete p.sizes?.[id]; await this.store.put("pages", p); } }); }
  /** 그 페이지에 올리는 녹음의 크기를 적어 둔다(0이면 뺀다). 한 기기의 몫을 넘으면 false */
  sound(id, size) { return this.turn(async () => {
    const p = (await this.store.get("pages")) ?? { ids: [], day: "", n: 0 }, all = (p.sizes ??= {});
    if ((all[id] ?? 0) === size) return true;
    if (size) { if (Object.entries(all).reduce((n, [k, v]) => n + (k === id ? 0 : v), size) > SOUND.all) return false; all[id] = size; } else delete all[id];
    await this.store.put("pages", p); return true;
  }); }

  /** 끝났다. 답을 한 글자라도 보냈으면 센다. */
  settle(plan, period, id, sent, now = Date.now()) { return this.turn(() => this.#settle(plan, period, id, sent, now)); }
  async #settle(plan, period, id, sent, now) {
    const u = await this.#open(plan, period, now), h = u.holds[id];
    if (h) {
      delete u.holds[id];
      if (sent) { u[h.kind] += h.n; u.paid[h.print] ??= { at: now, n: 0 }; }
      await this.store.put("use:" + plan, u);
    }
    return Ledger.#left(u, plan);
  }
}

/** 모두가 하루에 쓴 돈(백만분의 1달러). 정한 선을 넘으면 무료부터 멈춘다. */
export class Till extends Line {
  async spent(now = Date.now()) { const d = await this.store.get("day"); return d?.day === day(now) ? d.spent : 0; }
  add(micro, now = Date.now()) { return this.turn(async () => { const spent = (await this.spent(now)) + Math.max(0, Math.round(micro)); await this.store.put("day", { day: day(now), spent }); return spent; }); }
  async room(plan, limit, now = Date.now()) { return (await this.spent(now)) < limit * (plan === "plus" ? 1 : 0.6); }
}

/** 공유 페이지 하나. 글과 녹음(조각으로)을 둔다. 끄면 통째로 지운다. */
export class Sheet extends Line {
  async read() { const p = await this.store.get("page"); return p ? { ...p.doc, ...(p.sound ? { sound: true } : {}) } : null; }
  /** 들려줄 녹음의 이름과 크기. 아직 다 받지 못했으면 null */
  async tune() { return (await this.store.get("page"))?.sound ?? null; }
  async pieces(mark, from, n) { const out = []; for (let i = from; i < from + n; i++) { const b = await this.store.get(`s:${mark}:${i}`); if (!b) return null; out.push(b); } return out; }
  /** 없으면 만들고, 있으면 암호가 맞을 때만 고친다 */
  keep(doc, pass, by) { return this.turn(async () => { const p = await this.store.get("page"); if (p && p.pass !== pass) return false; await this.store.put("page", { ...p, doc, pass, by: p?.by ?? by }); return true; }); }
  /** 녹음 조각을 차례대로 받는다(bytes 가 없으면 어디까지 받았는지만). 다음에 받을 조각의 번호를 돌려주고, 다 모이면 그때부터 새 녹음을 들려준다. */
  lay(pass, s, i, bytes) { return this.turn(async () => {
    const p = await this.store.get("page"); if (!p || p.pass !== pass) return false;
    if (p.sound?.mark === s.mark && p.sound.size === s.size) return { done: true };
    let c = await this.store.get("coming");
    if (c?.mark !== s.mark || c.size !== s.size) { await this.#wipe(c); c = { ...s, got: 0 }; await this.store.put("coming", c); }
    if (bytes && i === c.got) { await this.store.put(`s:${s.mark}:${i}`, bytes); c.got++; await this.store.put("coming", c); }
    if (c.got < c.n) return { next: c.got };
    await this.store.put("page", { ...p, sound: s }); await this.store.delete("coming"); await this.#wipe(p.sound); return { done: true };
  }); }
  /** 녹음만 지운다 */
  hush(pass) { return this.turn(async () => {
    const p = await this.store.get("page"); if (!p || p.pass !== pass) return false;
    const { sound, ...rest } = p; await this.store.put("page", rest); await this.#wipe(await this.store.get("coming")); await this.store.delete("coming"); await this.#wipe(sound); return true;
  }); }
  async #wipe(s) { for (let i = 0; i < (s?.n ?? 0); i++) await this.store.delete(`s:${s.mark}:${i}`); }
  /** 지운 페이지를 만든 기기를 돌려준다. 이미 없으면 null, 암호가 틀리면 false */
  drop(pass) { return this.turn(async () => { const p = await this.store.get("page"); if (!p) return null; if (p.pass !== pass) return false; await this.store.deleteAll(); return p.by; }); }
}
