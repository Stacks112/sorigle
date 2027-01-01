// 소리글 서버: 받아쓴 글을 구글 AI 에 보내 요약을 받아 돌려준다. 이때 녹음은 받지 않는다.
// 요약과 질문의 글과 답은 저장하지 않고 기록에도 남기지 않는다. 남기는 것은 쓴 양과 확인용 공개 열쇠,
// 그리고 이용자가 ‘링크로 공유’를 켠 기록의 글과 녹음(공유 페이지)이다. 공유를 끄면 지운다.
import { DurableObject } from "cloudflare:workers";
import { handle } from "./serve.js";
import { Ledger, Sheet, Till } from "./ledger.js";

export class Person extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.book = new Ledger(ctx.storage); }
  join(pub) { return this.book.join(pub); }
  pub() { return this.book.pub(); }
  fresh(n) { return this.book.fresh(n); }
  look(...a) { return this.book.look(...a); }
  hold(...a) { return this.book.hold(...a); }
  settle(...a) { return this.book.settle(...a); }
  share(id) { return this.book.share(id); }
  unshare(id) { return this.book.unshare(id); }
  sound(...a) { return this.book.sound(...a); }
}
export class Total extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.till = new Till(ctx.storage); }
  add(n) { return this.till.add(n); }
  room(...a) { return this.till.room(...a); }
}
export class Page extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.sheet = new Sheet(ctx.storage); }
  read() { return this.sheet.read(); }
  keep(...a) { return this.sheet.keep(...a); }
  drop(pass) { return this.sheet.drop(pass); }
  tune() { return this.sheet.tune(); }
  pieces(...a) { return this.sheet.pieces(...a); }
  lay(...a) { return this.sheet.lay(...a); }
  hush(pass) { return this.sheet.hush(pass); }
}

export default {
  fetch(request, env, ctx) {
    const at = (space, name) => space.get(space.idFromName(name), { locationHint: "apac-ne" });
    return handle(request, env, { person: (name) => at(env.PERSON, name), page: (id) => at(env.PAGE, id), total: () => at(env.TOTAL, "all"), later: (p) => ctx.waitUntil(p) });
  },
};
