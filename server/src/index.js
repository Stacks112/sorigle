// 소리글 서버: 받아쓴 글을 구글 AI 에 보내 요약을 받아 돌려준다. 녹음은 받지 않는다.
// 글과 답은 저장하지 않고 기록에도 남기지 않는다. 남기는 것은 쓴 양과 확인용 공개 열쇠뿐이다.
import { DurableObject } from "cloudflare:workers";
import { handle } from "./serve.js";
import { Ledger, Till } from "./ledger.js";

export class Person extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.book = new Ledger(ctx.storage); }
  join(pub) { return this.book.join(pub); }
  pub() { return this.book.pub(); }
  fresh(n) { return this.book.fresh(n); }
  look(...a) { return this.book.look(...a); }
  hold(...a) { return this.book.hold(...a); }
  settle(...a) { return this.book.settle(...a); }
}
export class Total extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.till = new Till(ctx.storage); }
  add(n) { return this.till.add(n); }
  room(...a) { return this.till.room(...a); }
}

export default {
  fetch(request, env, ctx) {
    const at = (space, name) => space.get(space.idFromName(name), { locationHint: "apac-ne" });
    return handle(request, env, { person: (name) => at(env.PERSON, name), total: () => at(env.TOTAL, "all"), later: (p) => ctx.waitUntil(p) });
  },
};
