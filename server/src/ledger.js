// 한 사람이 이번 달에 얼마나 썼는지 센다. 요약과 질문의 글은 남기지 않는다(같은 글인지 가릴 짧은 지문만 하루 둔다).
// 글을 두는 곳은 맨 아래의 공유 페이지(Sheet)뿐이고, 이용자가 ‘링크로 공유’를 켠 기록만이다.
export const LIMITS = {
  free: { sum: 3600, ask: 0, name: 60 },          // 요약 한 달 1시간
  plus: { sum: 108_000, ask: 60, name: 1000 },    // 요약 한 달 30시간, 질문 60번
};
export const PAGES = { live: 500, day: 60 };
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
  unshare(id) { return this.turn(async () => { const p = await this.store.get("pages"); if (p?.ids.includes(id)) { p.ids = p.ids.filter((x) => x !== id); await this.store.put("pages", p); } }); }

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
  async room(plan, limit, now = Date.now()) { return (await this.spent(now)) < limit * (plan === "free" ? 0.6 : 1); }
}

/** 공유 페이지 하나. 끄면 글까지 통째로 지운다. */
export class Sheet extends Line {
  async read() { return (await this.store.get("page"))?.doc ?? null; }
  /** 없으면 만들고, 있으면 암호가 맞을 때만 고친다 */
  keep(doc, pass, by) { return this.turn(async () => { const p = await this.store.get("page"); if (p && p.pass !== pass) return false; await this.store.put("page", { doc, pass, by: p?.by ?? by }); return true; }); }
  /** 지운 페이지를 만든 기기를 돌려준다. 이미 없으면 null, 암호가 틀리면 false */
  drop(pass) { return this.turn(async () => { const p = await this.store.get("page"); if (!p) return null; if (p.pass !== pass) return false; await this.store.deleteAll(); return p.by; }); }
}
