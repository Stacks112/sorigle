// 시험용 IndexedDB 흉내. 진짜 브라우저가 아니라 표준의 약속을 이 저장소의 시험이 쓰는 만큼만 따른다:
//  - 트랜잭션은 만든 차례대로 돈다. 같은 저장소를 다루는 쓰기(readwrite)는 혼자 돌고, 읽기끼리는 함께 돈다 (탭이 달라도).
//  - 요청은 나중에(비동기로) 하나씩 답하고, 남은 요청이 없으면 저절로 끝난다(commit). 끝나기 전에 멈추면 쓴 것이 모두 없던 일이 된다.
//  - commit() 을 부른 트랜잭션은 더 받지 않고, 탭이 닫혀도 저장소가 마저 한다 (답은 받을 곳이 없다).
//  - 넣고 꺼낼 때마다 값을 복사한다. 답을 받는 함수가 오류를 내면 트랜잭션이 취소된다.
//  - 열 때 판(version)이 올라가면 onupgradeneeded 를 부르고, 거기서 취소하면 새 데이터베이스는 생기지 않는다.
// 진짜 IDBFS(Pyodide 에 든 것)도 이 위에서 돈다: 예전 저장 모양을 시험 자료로 만들 때 쓴다.
"use strict";

const later = (f) => setImmediate(f);
const err = (name, msg) => Object.assign(new Error(msg || name), { name });

class Storage {      // 브라우저 하나의 저장소
  // refuse(저장소, 열쇠, 값): 참이면 그 쓰기를 자리가 모자란다고 거절한다. full(트랜잭션): 참이면 다 받아 놓고 끝낼 때(commit) 거절한다 (진짜 브라우저는 이럴 때가 많다).
  // broken: 열리지 않는 데이터베이스의 이름들
  // unread(저장소, 열쇠): 참이면 그 읽기가 오류로 끝난다 (브라우저가 저장소를 잠깐 읽지 못한 것)
  constructor() { this.dbs = new Map(); this.refuse = null; this.full = null; this.unread = null; this.broken = new Set(); this.writes = []; }
  // 탭 하나가 보는 indexedDB. tab.dead 이면 그 탭의 일은 거기서 멈추고, 끝내지 못한 트랜잭션은 취소된다
  factory(tab) { return { open: (name, version) => this._open(tab || {}, String(name), version) }; }

  _open(tab, name, version) {
    const req = { onsuccess: null, onerror: null, onupgradeneeded: null, result: undefined, error: null, transaction: null };
    const say = (h, type) => { if (!tab.dead && typeof req[h] === "function") req[h]({ type, target: req, preventDefault() {} }); };
    const go = () => {
      if (tab.dead) return;
      if (this.broken.has(name)) { req.error = err("UnknownError", "Internal error opening backing store"); say("onerror", "error"); return; }
      let db = this.dbs.get(name);
      const fresh = !db, want = version || (db ? db.version : 1);
      if (db && want < db.version) { req.error = err("VersionError"); say("onerror", "error"); return; }
      if (db && want > db.version && db.conns.some((c) => !c.closed && !c.tab.dead)) {
        db.conns.forEach((c) => { if (!c.closed && !c.tab.dead && c.onversionchange) c.onversionchange({}); });
        setTimeout(go, 5); return;       // 다른 탭이 닫을 때까지 막힌다
      }
      if (!db) { db = { name, version: 0, stores: new Map(), txs: [], conns: [] }; this.dbs.set(name, db); }
      const conn = this._conn(db, tab);
      req.result = conn;
      if (want > db.version) {
        const was = db.version, tx = new Tx(this, db, conn, [], "versionchange");
        db.version = want; req.transaction = tx; tx.scope = [...db.stores.keys()];
        tx.done = (ok) => {
          req.transaction = null;
          if (ok) { say("onsuccess", "success"); return; }
          db.version = was; if (fresh) this.dbs.delete(name);
          conn.closed = true; req.result = undefined; req.error = err("AbortError"); say("onerror", "error");
        };
        tx.upgrade = () => say("onupgradeneeded", "upgradeneeded");
        this._pump(db);
      } else say("onsuccess", "success");
    };
    later(go);
    return req;
  }

  _conn(db, tab) {
    const conn = { tab, closed: false, onversionchange: null, onclose: null, name: db.name, version: db.version,
      objectStoreNames: { contains: (n) => db.stores.has(n) },
      close() { conn.closed = true; },
      createObjectStore: (n) => { db.stores.set(n, { data: new Map(), indexes: new Set() }); const tx = db.txs[0]; tx.scope.push(n); tx.view.set(n, db.stores.get(n).data); return tx.objectStore(n); },
      transaction: (names, mode) => {
        if (conn.closed) throw err("InvalidStateError", "The database connection is closing.");
        names = [].concat(names);
        if (names.some((n) => !db.stores.has(n))) throw err("NotFoundError");
        const tx = new Tx(this, db, conn, names, mode || "readonly");
        later(() => this._pump(db));
        return tx;
      } };
    db.conns.push(conn);
    return conn;
  }

  _pump(db) {
    db.txs = db.txs.filter((t) => { if (!t.over && t.conn.tab.dead && !t.sealed) t._end(false, true); return !t.over; });
    db.txs.forEach((t, i) => {
      if (t.running) return;
      const wait = db.txs.slice(0, i).some((o) => o.mode === "versionchange" || t.mode === "versionchange" ||
        ((o.mode === "readwrite" || t.mode === "readwrite") && o.scope.some((n) => t.scope.includes(n))));
      if (!wait) t._run();
    });
  }
}

class Tx {
  constructor(storage, db, conn, scope, mode) {
    Object.assign(this, { storage, db, conn, scope, mode, reqs: [], view: new Map(), running: false, over: false, sealed: false, error: null, oncomplete: null, onerror: null, onabort: null, done: null });
    db.txs.push(this);
  }
  _say(h, type) { if (!this.conn.tab.dead && typeof this[h] === "function") this[h]({ type, target: this, preventDefault() {} }); }
  _run() {
    this.running = true;
    this.scope.forEach((n) => { const d = this.db.stores.get(n).data; this.view.set(n, this.mode === "readonly" ? d : new Map(d)); });
    if (this.upgrade) { try { this.upgrade(); } catch (e) { console.error(e); this.abort(); } }
    later(() => this._step());
  }
  _step() {
    if (this.over) return;
    if (this.conn.tab.dead && !this.sealed) { this._end(false, true); this.storage._pump(this.db); return; }
    const r = this.reqs.shift();
    if (!r) { this._end(true); return; }
    try {
      try { r.req.result = r.op(); r.req.readyState = "done"; } catch (e) {
        r.req.error = e;
        if (r.req.onerror && !this.conn.tab.dead) r.req.onerror({ type: "error", target: r.req, preventDefault() {} });
        this.error = e; this._say("onerror", "error"); this._end(false); return;
      }
      if (r.req.onsuccess && !this.conn.tab.dead) r.req.onsuccess({ type: "success", target: r.req });
    } catch (e) { console.error("fake-idb: a handler failed:", e); this.error = err("AbortError", String(e)); this._end(false); return; }
    later(() => this._step());
  }
  _end(ok, silent) {
    if (this.over) return;
    this.over = true;
    if (ok && this.mode === "readwrite" && this.storage.full && this.storage.full(this)) { ok = false; this.error = err("QuotaExceededError", "no space at commit"); }
    if (ok && this.mode !== "readonly") this.scope.forEach((n) => { this.db.stores.get(n).data = this.view.get(n); });
    this.db.txs = this.db.txs.filter((t) => t !== this);
    if (!silent) { this._say(ok ? "oncomplete" : "onabort", ok ? "complete" : "abort"); if (this.done) this.done(ok); }
    this.storage._pump(this.db);
  }
  abort() { if (this.over) throw err("InvalidStateError"); this.error = this.error || null; later(() => this._end(false)); this.reqs.length = 0; }
  commit() { if (this.over || this.sealed) throw err("InvalidStateError"); this.sealed = true; }
  _ask(op) {
    if (this.over || this.sealed || this.conn.tab.dead) throw err("TransactionInactiveError");
    const req = { onsuccess: null, onerror: null, result: undefined, error: null, transaction: this };
    this.reqs.push({ req, op });
    return req;
  }
  objectStore(name) {
    if (!this.scope.includes(name)) throw err("NotFoundError");
    const map = () => this.view.get(name), sorted = () => [...map().keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), copy = (v) => structuredClone(v);
    const write = () => { if (this.mode === "readonly") throw err("ReadOnlyError"); };
    return {
      get: (k) => this._ask(() => { if (this.storage.unread && this.storage.unread(name, k)) throw err("UnknownError", "Internal error"); return copy(map().get(k)); }),
      getAll: () => this._ask(() => sorted().map((k) => copy(map().get(k)))),
      getAllKeys: () => this._ask(sorted),
      count: () => this._ask(() => map().size),
      put: (v, k) => {
        write(); v = copy(v);
        return this._ask(() => {
          if (this.storage.refuse && this.storage.refuse(name, k, v)) throw err("QuotaExceededError", "no space");
          map().set(k, v); this.storage.writes.push([this.db.name, name, k]); return k;
        });
      },
      delete: (k) => { write(); return this._ask(() => { map().delete(k); this.storage.writes.push([this.db.name, name, k, "delete"]); }); },
      indexNames: { contains: (n) => this.db.stores.get(name).indexes.has(n) },
      createIndex: (n) => { this.db.stores.get(name).indexes.add(n); },
      index: (path) => ({ openKeyCursor: (_range, dir) => {      // 그 칸이 있는 것만, 칸의 차례대로 (dir 이 "prev" 면 거꾸로)
        let list = null, i = 0;
        const next = () => { list = list || sorted().filter((k) => map().get(k)[path] !== undefined).sort((a, b) => (map().get(a)[path] - map().get(b)[path]) * (dir === "prev" ? -1 : 1)); return i < list.length ? { key: copy(map().get(list[i])[path]), primaryKey: list[i], continue: () => { i++; this.reqs.push({ req, op: next }); } } : null; };
        const req = this._ask(next);
        return req;
      } }),
    };
  }
}

module.exports = { Storage };
