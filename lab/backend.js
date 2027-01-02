// 소리글 웹판 — 브라우저 안의 뒷부분
// 설치판 화면(index.html)은 "/api/..." 로 뒷부분에 말을 겁니다. 웹판에는 서버가 없으므로, 이 파일이 그 요청을 가로채
// 브라우저 안에서 도는 파이썬(Pyodide)에 넘깁니다. 파이썬은 설치판의 sorigul.py 그대로이고, sorigul_web.py 가
// 웹과 맞지 않는 곳(스레드, 받아쓰기 엔진, Ollama)만 바꿔 끼웁니다.
// 받아쓰기·말한 사람 나누기·AI 글 만들기는 일꾼(worker.js, spk-worker.js, ai-worker.js)이 이 브라우저 안에서 돌립니다.
// 녹음과 글은 어디로도 보내지 않습니다. 다만 사용자가 본인의 구글 키를 넣고 '클라우드 AI'를 고른 때에는 받아쓴 글을, 받아쓰는 방식으로
// 고른 때에는 녹음의 소리를 구글(generativelanguage.googleapis.com)로 보냅니다 (아래 cloud, cloudUpload). 기록은 이 브라우저의 저장소(IndexedDB)에 남습니다.
// 탭을 여러 개 열면 탭마다 파이썬과 그 파일이 따로 있습니다. 저장소와 맞추는 규칙은 아래 '기록 파일을 저장소와 맞추기'.
(function () {
  "use strict";
  var V = "20270101i";
  var PYODIDE_URL = "https://cdn.jsdelivr.net/npm/pyodide@314.0.8/";
  var REC_MOUNT = "/sorigul/기록";
  var L = window.SorigulLib;
  var SEARCH = new URLSearchParams(window.location.search || "");
  var enc = new TextEncoder();
  var EMPTY = new Uint8Array(0);
  var realFetch = window.fetch.bind(window);

  var py = null, web = null, gpu = { ok: false };
  var pending = null;            // 지금 받아쓰는 녹음 { blob, name }
  var run = null;                // 돌고 있는 받아쓰기 { worker, stop }
  var spkRun = null;             // 돌고 있는 말한 사람 나누기
  var logs = [];

  function log() {
    var t = Array.prototype.slice.call(arguments).map(String).join(" ");
    logs.push(new Date().toISOString().slice(11, 19) + " " + t);
    if (logs.length > 200) logs.shift();
    try { console.debug("[sorigul]", t); } catch (e) { /* 무시 */ }
    renderDebug();
  }

  // ------------------------------------------------------------------ 준비 중 알림과 진단
  var banner = null, debugBox = null;
  function whenBody(fn) {
    if (document.body) fn(); else document.addEventListener("DOMContentLoaded", fn);
  }
  function showBanner(text, failed) {
    whenBody(function () {
      if (!banner) {
        banner = document.createElement("div");
        banner.id = "web-boot";
        banner.setAttribute("role", "status");
        banner.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;" +
          "background:rgba(255,255,255,.96);color:#111;font-size:16px;line-height:1.6;padding:24px;text-align:center;white-space:pre-line";
        document.body.appendChild(banner);
      }
      banner.textContent = text;
      banner.style.color = failed ? "#b00020" : "#111";
    });
  }
  // 화면 위쪽에 떠 있는 알림: 닫을 때까지, 또는 까닭이 없어질 때까지 남습니다. kind 하나에 하나씩 ("storage" 저장하지 못함, "old" 예전 페이지)
  var notices = {}, noticeBox = null;
  // act: 닫기 말고 다른 단추 { text, run } (없으면 닫기만)
  function showNotice(kind, text, onClose, act) {
    if (notices[kind] && notices[kind].text === text) return;
    if (notices[kind]) hideNotice(kind);
    var me = notices[kind] = { text: text, onClose: onClose, act: act, el: null };
    whenBody(function () {
      if (notices[kind] !== me) return;
      if (!noticeBox) {
        noticeBox = document.createElement("div");
        noticeBox.id = "web-notices";
        noticeBox.style.cssText = "position:fixed;left:50%;top:calc(12px + env(safe-area-inset-top, 0px));transform:translateX(-50%);z-index:9991;width:min(94vw,640px);" +
          "display:flex;flex-direction:column;gap:8px";
        document.body.appendChild(noticeBox);
      }
      var row = me.el = document.createElement("div"), p = document.createElement("p"), b = document.createElement("button"), go = null;
      row.id = "web-notice-" + kind;
      row.setAttribute("role", kind === "storage" ? "alert" : "status");
      row.style.cssText = "background:" + (kind === "storage" ? "#7a1212" : "#111") + ";color:#fff;font-size:14px;line-height:1.55;padding:12px 14px;border-radius:10px;" +
        "box-shadow:0 4px 16px rgba(0,0,0,.25);display:flex;gap:12px;align-items:flex-start";
      p.style.cssText = "margin:0;flex:1;word-break:keep-all"; p.textContent = text;
      b.type = "button"; b.textContent = "닫기";
      b.style.cssText = "flex:none;background:#fff;color:#111;border:0;border-radius:8px;padding:6px 12px;font-size:13px;cursor:pointer";
      b.onclick = function () { closeNotice(kind); };
      row.appendChild(p);
      if (act) { go = b.cloneNode(false); go.textContent = act.text; go.onclick = act.run; row.appendChild(go); }
      row.appendChild(b); noticeBox.appendChild(row);
    });
  }
  function hideNotice(kind) { var n = notices[kind]; delete notices[kind]; if (n && n.el) n.el.remove(); }
  function closeNotice(kind) { var n = notices[kind]; hideNotice(kind); if (n && n.onClose) n.onClose(); }
  function hideBanner() { whenBody(function () { if (banner) { banner.remove(); banner = null; } }); }
  function renderDebug() {
    if (!SEARCH.has("debug") || !document.body) return;
    if (!debugBox) {
      debugBox = document.createElement("pre");
      debugBox.id = "web-debug";
      debugBox.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:9998;max-height:38vh;overflow:auto;margin:0;" +
        "background:#111;color:#eee;font-size:11px;line-height:1.35;padding:6px 8px;white-space:pre-wrap;word-break:break-all";
      document.body.appendChild(debugBox);
    }
    debugBox.textContent = logs.slice(-40).join("\n");
    debugBox.scrollTop = debugBox.scrollHeight;
  }

  // ------------------------------------------------------------------ 작은 저장소
  function lsGet(key, fallback) {
    try { var v = window.localStorage.getItem("sorigul.web." + key); return v == null ? fallback : JSON.parse(v); } catch (e) { return fallback; }
  }
  function lsSet(key, value) {      // 적었으면 true
    try { window.localStorage.setItem("sorigul.web." + key, JSON.stringify(value)); return true; } catch (e) { return false; }
  }
  function lsDel(key) { try { window.localStorage.removeItem("sorigul.web." + key); } catch (e) { /* 무시 */ } }
  function lsKeys() {
    var out = [];
    try { for (var i = 0; i < window.localStorage.length; i++) out.push(String(window.localStorage.key(i))); } catch (e) { /* 무시 */ }
    return out.filter(function (k) { return k.indexOf("sorigul.web.") === 0; }).map(function (k) { return k.slice(12); });
  }

  // 이 탭의 번호: 하던 일의 표시와 맡아 둔 녹음을 탭마다 따로 두는 데 씁니다. sessionStorage 는 새로 고침하거나 브라우저가 재웠다 깨운
  // 탭에서는 그대로 남고, 새로 연 탭에는 없습니다. 없는 브라우저에서는 "" (모든 탭이 한 칸을 함께 쓰고, 일하는 탭의 잠금으로만 가립니다).
  var tabId = "", tabFresh = false;
  function newTabId() { setTabId(Date.now().toString(36) + Math.random().toString(36).slice(2, 8)); }
  function setTabId(id) {
    tabId = id;
    try { window.sessionStorage.setItem("sorigul.web.tab", tabId); } catch (e) { /* 무시 */ }
  }
  try {
    tabId = window.sessionStorage.getItem("sorigul.web.tab") || "";
    if (!tabId) { tabFresh = true; newTabId(); }
  } catch (e) { tabId = ""; }
  function slot(key) { return tabId ? key + ":" + tabId : key; }

  // 녹음 소리는 파이썬 쪽이 아니라 따로 둡니다 (큰 파일을 통째로 메모리에 두지 않으려고).
  // 예전 판은 "sorigul-web-audio" 에 두었고, 제가 모르는 기록의 소리를 지웁니다 (예전 판의 reconcileAudio). 그 판이 낡은 탭이나 휴대폰 앱에서 아직
  // 돌 수 있으므로 새 데이터베이스를 쓰고, 예전 것은 읽기만 합니다: 거기 있는 것은 옮긴 뒤에도 고치거나 지우지 않습니다 (아래 moveSounds).
  var AUDIO_DB = "sorigul-web-audio2", OLD_AUDIO_DB = "sorigul-web-audio";
  var audioDb = null, oldAudioDb = null;
  function openAudioDb() {
    if (audioDb) return audioDb;
    audioDb = new Promise(function (resolve, reject) {
      var req = window.indexedDB.open(AUDIO_DB, 1);
      req.onupgradeneeded = function () { req.result.createObjectStore("audio"); };
      req.onsuccess = function () { var db = req.result; db.onclose = function () { audioDb = null; }; db.onversionchange = function () { db.close(); audioDb = null; }; resolve(db); };
      req.onerror = function () { audioDb = null; reject(req.error); };
    });
    return audioDb;
  }
  // 예전 판의 데이터베이스를 엽니다. 없으면 만들지 않고 null
  function openOld(name) {
    return new Promise(function (resolve, reject) {
      var req = window.indexedDB.open(name), none = false;
      req.onupgradeneeded = function () { none = true; req.transaction.abort(); };
      req.onerror = function () { if (none) resolve(null); else reject(req.error); };
      req.onsuccess = function () { resolve(req.result); };
    });
  }
  function soundTx(db, mode, fn) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction("audio", mode), out;
      try { out = fn(tx.objectStore("audio")); } catch (e) { reject(e); return; }
      tx.oncomplete = function () { resolve(out && out.result); };
      tx.onabort = function () { reject(tx.error || (out && out.error) || new Error("audio transaction failed")); };
    });
  }
  function audioTx(mode, fn) { return openAudioDb().then(function (db) { return soundTx(db, mode, fn); }); }
  function oldAudio(fn) {      // 읽기만 합니다. 없으면 undefined
    if (!oldAudioDb) {
      oldAudioDb = openOld(OLD_AUDIO_DB).then(function (db) { return db && db.objectStoreNames.contains("audio") ? db : null; });
      oldAudioDb.catch(function () { oldAudioDb = null; });
    }
    return oldAudioDb.then(function (db) { return db ? soundTx(db, "readonly", fn) : undefined; });
  }
  function audioPut(id, item) { return audioTx("readwrite", function (s) { return s.put(item, id); }); }
  function newAudioGet(id) { return audioTx("readonly", function (s) { return s.get(id); }); }
  function oldAudioGet(id) { return oldAudio(function (s) { return s.get(id); }); }
  function audioGet(id) {      // 새것을 먼저. 아직 옮기지 못한 것은 예전 데이터베이스에서 읽습니다
    var why = null;
    return newAudioGet(id).catch(function (e) { why = e; return null; }).then(function (it) {
      if (it && it.blob) return it;
      return oldAudioGet(id).then(function (was) { if (!was && why) throw why; return was; });
    });
  }
  function audioKeys() { return audioTx("readonly", function (s) { return s.getAllKeys(); }); }
  function audioDelete(id) { return audioTx("readwrite", function (s) { return s.delete(id); }); }
  var STASH = "__inflight__";      // 받아쓰는 동안만 따로 맡아 두는, 파일로 넣은 녹음 (탭이 잠들었다 깨면 여기서 다시 시작). 탭마다 제 칸: slot(STASH). 표시는 job_inflight:<칸>
  // 마이크로 녹음한 것은 소리도 표시도 KEPT:<칸> 에 둡니다. 앞의 판(20261231c 까지)은 위의 자리에 두면서 받아쓰지 못한 것을 하나만 남기고 지웁니다: 새로 고치지 않은 탭에서
  // 그 판이 아직 돌 수 있으므로, 그 판이 보지 않는 이름을 씁니다. 그 판이 위의 자리에 적어 둔 것은 읽고, 여기로 옮깁니다 (moveKept).
  var KEPT = "kept";
  // 기록을 아주 지우면 그 녹음도 지웁니다 (휴지통에 있는 동안에는 남겨 둡니다). 새 데이터베이스에서만 지웁니다. 다른 탭이 만든 기록을 모르고 지우지 않게
  // 먼저 저장소와 맞추고, 저장소를 못 읽었으면 아무것도 지우지 않습니다. 지웠다는 것을 아직 저장하지 못한 기록의 소리도 둡니다.
  function reconcileAudio() {
    syncNow().then(function () {
      if (!storeRead) return null;
      var keep = JSON.parse(String(web.audio_ids())).concat(jobMarks().map(function (x) { return x.mark && x.mark.at; }));      // 뒤의 것: 기록이 저장되지 못한 녹음의 소리 (recDone)
      return audioKeys().then(function (keys) {
        return Promise.all((keys || []).map(String).filter(function (k) { return keep.indexOf(k) < 0 && unsaved.indexOf(k) < 0 && L.soundOver(k, base, Date.now()); })
          .map(function (k) { dropUrl(k); return audioDelete(k); }));
      }).then(function (gone) { if (gone.length && unsaved.length) syncNow(); if (gone.length && kept.length) stashDo(keptAgain); });      // 자리가 생겼을 수 있습니다
    }).catch(function (e) { log("audio reconcile failed:", e); });
  }
  var urls = {};
  function dropUrl(id) { if (urls[id]) { try { URL.revokeObjectURL(urls[id]); } catch (e) { /* 무시 */ } delete urls[id]; } }
  function audioUrl(id) {
    id = String(id);
    if (urls[id]) return Promise.resolve(urls[id]);
    return audioGet(id).then(function (item) {
      if (!item || !item.blob) return "";
      urls[id] = URL.createObjectURL(item.blob);
      return urls[id];
    }).catch(function () { return ""; });
  }

  // ------------------------------------------------------------------ 기록 파일을 저장소와 맞추기
  // 파이썬이 쓰는 파일(기록/)은 탭마다 메모리에 따로 있고, 저장소(IndexedDB "sorigul-web-files")는 모든 탭이 함께 씁니다.
  //   meta: 파일 이름 → { rev: 판 번호, t: 고친 때(ms), size } 또는 { rev, t: 지운 때, gone: true }, 그리고 "#" → { rev: 마지막으로 쓴 때마다 1씩, moved }
  //         moved: 예전 저장소에서 다 옮겼다는 표시 { t, files, bytes, old: { n, t } 예전 저장소의 지문, sounds: { n, bytes } 녹음도 다 옮겼음 }
  //         old: true 는 예전 것을 옮겨 놓고 아직 아무도 고치지 않은 파일
  //   data: 파일 이름 → 내용(Uint8Array)
  // 이 탭은 마지막으로 맞춘 판(base)을 기억하고, 저장할 때마다 저장소의 지금 판과 견줘 파일마다 할 일을 정합니다 (lib.js 의 filePlan).
  // 견주기와 쓰기를 한 트랜잭션 안에서 하므로, 두 탭이 동시에 저장해도 한쪽이 다른 쪽의 새 글을 모르고 덮는 일이 없습니다.
  var FILES_DB = "sorigul-web-files";
  var filesDb = null, base = {}, seenRev = -1, filesOn = false;
  var syncRun = null, syncAgain = false, syncWrite = false, syncTimer = null, retryTimer = null;
  var moved = null;                    // 다 옮겼다는 표시 (있으면 예전 저장소에서는 아무것도 가져오지 않습니다)
  var oldLeft = false;                 // 자리가 모자라 옮기지 못해서 예전 저장소의 사본으로 돌고 있는지
  var unsaved = [], closedSig = "";    // 저장하지 못한 것들 (L.unitOf 의 이름), 사용자가 닫은 알림이 말하던 것
  var storeRead = false;               // 마지막으로 맞출 때 저장소를 읽었는지 (다른 탭이 만든 기록을 알고 있는지)
  var trouble = { why: "room", files: false, old: false, sound: false };
  function openFiles() {
    if (filesDb) return filesDb;
    filesDb = new Promise(function (resolve, reject) {
      var req = window.indexedDB.open(FILES_DB, 1);
      req.onupgradeneeded = function () { req.result.createObjectStore("meta"); req.result.createObjectStore("data"); };
      req.onsuccess = function () {
        var db = req.result;
        db.onversionchange = function () { db.close(); filesDb = null; };
        db.onclose = function () { filesDb = null; };       // 브라우저가 저장소를 닫았으면 다음에 다시 엽니다
        resolve(db);
      };
      req.onerror = function () { filesDb = null; reject(req.error); };
    });
    return filesDb;
  }
  function filePath(name) { return REC_MOUNT + "/" + name; }
  function fileMark(name) {
    var st;
    try { st = py.FS.stat(filePath(name)); } catch (e) { return null; }
    return py.FS.isFile(st.mode) ? { ino: st.ino, t: st.mtime.getTime(), size: st.size } : null;
  }
  function scanFiles() {
    var out = {};
    py.FS.readdir(REC_MOUNT).forEach(function (n) { var m = n === "." || n === ".." ? null : fileMark(n); if (m) out[n] = m; });
    return out;
  }
  // 저장소에서 읽은 파일을 이 탭에 놓습니다. 새 파일로 놓아야 파이썬이 바뀐 것을 압니다 (찾기와 목록은 파일의 번호·시각·크기로 가림)
  function placeFile(name, data, t) {
    dropFile(name);
    py.FS.writeFile(filePath(name), data);
    py.FS.utime(filePath(name), t, t);
  }
  function dropFile(name) { try { py.FS.unlink(filePath(name)); } catch (e) { /* 이미 없음 */ } }
  function sameNow(name, was) { var now = fileMark(name); return was ? L.sameMark(now, was) : !now; }
  /**
   * 저장소와 한 번 맞춥니다. only 가 없으면 모두 한 트랜잭션으로, "" 이면 읽어 오기만, 이름(L.unitOf)이면 그것만.
   * 거절되면(자리가 모자람 등) 오류로 끝나고, 저장하지 못한 파일은 이 탭에 그대로 있습니다.
   */
  function syncOnce(only) {
    var write = only || (only !== "" && (syncWrite || L.filesDirty(base, scanFiles()))), got = [], put = {}, was = 0, last = 0, why = null;
    function part(o) {
      if (!only) return o;
      var out = {};
      Object.keys(o).forEach(function (n) { if (L.unitOf(n) === only) out[n] = o[n]; });
      return out;
    }
    if (only === undefined) syncWrite = false;
    return openFiles().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = write ? db.transaction(["meta", "data"], "readwrite", { durability: "strict" }) : db.transaction(["meta", "data"], "readonly");
        var meta = tx.objectStore("meta"), data = tx.objectStore("data"), names = null, all, keys = meta.getAllKeys();
        keys.onsuccess = function () { names = keys.result.map(String); };
        all = meta.getAll();
        all.onsuccess = function () {
          var store = {}, local = part(scanFiles()), plan;
          names.forEach(function (n, i) {
            if (n !== "#") { store[n] = all.result[i]; return; }
            was = last = all.result[i].rev; moved = all.result[i].moved || moved;
          });
          plan = L.filePlan(part(base), part(store), local);
          plan.forEach(function (x) {
            var n = x.name, s = store[n], rev = Math.max(s ? s.rev : 0, base[n] ? base[n].rev : 0) + 1;
            if (x.step === "load") {
              var rq = data.get(n);
              rq.onsuccess = function () {
                if (!sameNow(n, local[n])) { syncAgain = true; return; }      // 읽는 사이에 파이썬이 그 파일을 새로 썼으면 다시 견줍니다
                placeFile(n, rq.result || EMPTY, s.t);
                base[n] = { rev: s.rev, mark: fileMark(n) }; got.push(n);
              };
            } else if (x.step === "drop") { dropFile(n); base[n] = { rev: s.rev, gone: true }; got.push(n); }
            else if (x.step === "note") base[n] = { rev: s.rev, gone: true };
            else if (x.step === "forget") delete base[n];
            else if (x.step === "undo") dropFile(n);
            else if (!write) { if (only === undefined) syncAgain = syncWrite = true; }      // 읽기로 연 사이에 바뀌었거나 저장소가 잃어버린 파일은 다음 번에 씁니다
            else if (x.step === "put") {
              data.put(py.FS.readFile(filePath(n)), n); meta.put({ rev: rev, t: local[n].t, size: local[n].size }, n);
              put[n] = { rev: rev, mark: local[n] };
            } else if (x.step === "tomb") {
              data.delete(n); meta.put({ rev: rev, t: Date.now(), gone: true }, n);
              put[n] = { rev: rev, gone: true };
            }
          });
          if (Object.keys(put).length) meta.put(moved ? { rev: ++last, moved: moved } : { rev: ++last }, "#");
        };
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function (ev) { why = why || (ev && ev.target && ev.target.error) || null; };
        tx.onabort = function () { reject(tx.error || why || new Error("storage transaction failed")); };
      });
    }).then(function () {
      if (!only || was === seenRev) seenRev = last;      // 하나만 맞춘 것이면, 그사이 다른 탭이 바꾼 다른 파일을 본 것으로 치지 않습니다
      Object.keys(put).forEach(function (n) { base[n] = put[n]; });
      if (Object.keys(put).length) announce();
      if (got.length) filesChanged(got);
      return true;
    }, function (e) { if (got.length) filesChanged(got); throw e; });
  }
  // 한꺼번에 저장하지 못했을 때: 기록(또는 설정 같은 파일) 하나씩 따로 저장합니다. 큰 것 하나가 거절되어도 나머지는 저장되게, 방금 고친 것부터.
  function savePieces() {
    var left = [], why = null;
    return syncOnce("").then(function () {
      storeRead = true;
      return L.dirtyUnits(base, scanFiles()).reduce(function (p, unit) {
        return p.then(function () { return syncOnce(unit); }).catch(function (e) { left.push(unit); why = e; });
      }, Promise.resolve());
    }, function (e) { storeRead = false; why = e; left = L.dirtyUnits(base, scanFiles()); }).then(function () {
      unsaved = left;
      if (why) { trouble.why = L.saveWhy(why); logFailed(why, left.length + " left"); }
    });
  }
  function logFailed(e, more) { log("save to browser storage failed:", e && (e.name + " " + e.message) || e, more || ""); }
  /** 지금 저장소와 맞춥니다. 맞추는 중이면 끝난 뒤 한 번 더. 다 저장했으면 true, 저장소가 거절한 것이 있으면 false (다음에 다시 저장). */
  function syncNow() {
    if (!py || !filesOn) return Promise.resolve(false);
    if (syncRun) { syncAgain = true; return syncRun; }
    clearTimeout(retryTimer);
    function round() {
      syncAgain = false;
      return (unsaved.length ? savePieces() : syncOnce().then(function () { storeRead = true; }, function (e) { logFailed(e, "trying one by one"); return savePieces(); }))
        .then(function () { return syncAgain ? round() : !unsaved.length; });
    }
    syncRun = round().catch(function (e) { logFailed(e); return false; }).then(function (ok) {
      syncRun = null;
      if (syncAgain) return syncNow();      // 막 끝나는 사이에 부른 것도 놓치지 않게
      tellTrouble();
      if (waiting.length) waitOver();
      if (!ok) retryTimer = setTimeout(syncNow, 15000);
      return ok;
    });
    return syncRun;
  }
  // 저장하지 못한 것이 있는 동안 알립니다. 닫으면, 같은 것을 다시 해 보다 또 거절된 것으로는 다시 띄우지 않고 다른 것이 저장되지 않을 때 다시 띄웁니다.
  function tellTrouble() {
    var files = unsaved.length > 0, now = files ? scanFiles() : {}, changed = files !== trouble.files, sig, text;
    if (moved) oldLeft = false;
    trouble.files = files; trouble.old = oldLeft;
    sig = JSON.stringify([oldLeft, unsaved.map(function (u) { return [u].concat(Object.keys(now).filter(function (n) { return L.unitOf(n) === u; }).map(function (n) { return now[n].t; })); })]);
    text = L.troubleText(trouble);
    if (!text) { closedSig = ""; hideNotice("storage"); }
    else if (trouble.sound || sig !== closedSig) showNotice("storage", text, function () { trouble.sound = false; closedSig = sig; });
    if (changed || files) { try { window.dispatchEvent(new CustomEvent("sorigul-storage", { detail: unsaved.slice() })); } catch (e) { /* 무시 */ } }
  }
  /** 화면이 '저장됨'이라고 말하기 전에 묻습니다: name(기록 id 나 파일 이름)이 정말 브라우저 저장소에 들어갔는지. */
  function stored(name) {
    clearTimeout(syncTimer);
    return syncNow().then(function (ok) { return ok || savedNow(name); });
  }
  function savedNow(name) { return filesOn && unsaved.indexOf(L.unitOf(name)) < 0 && !L.dirtyUnits(base, scanFiles()).some(function (u) { return u === L.unitOf(name); }); }
  function persistSoon() { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 100); }

  // 다른 탭에 '저장했다'고 알리고, 알림을 받으면 읽어 옵니다. BroadcastChannel 이 없으면 localStorage 의 storage 이벤트로 알립니다.
  // 알림을 놓쳐도 됩니다: 탭이 다시 보일 때, 그리고 화면의 요청을 처리하기 전마다(fresh) 저장소를 봅니다.
  var channel = null;
  function announce() {
    if (channel) { try { channel.postMessage({ saved: 1, v: V }); return; } catch (e) { /* 아래로 */ } }
    lsSet("files_saved", Date.now() + Math.random());
  }
  function listenTabs() {
    try {
      if (typeof window.BroadcastChannel === "function") { channel = new window.BroadcastChannel(FILES_DB); channel.onmessage = function (e) { syncNow(); if (!(e && e.data && e.data.v)) oldTab(); }; }
    } catch (e) { channel = null; }
    try {
      window.addEventListener("storage", function (e) {
        if (e.key === "sorigul.web.files_saved") syncNow();
        else if (e.key === "sorigul.web.build") heardBuild(lsGet("build", ""));
        // 앞의 판의 탭이 받아쓰지 못한 녹음을 적었습니다. 그 판은 하나만 남기고 지우므로, 다음 것이 생기기 전에 여기로 옮겨 둡니다
        else if (e.newValue && L.slotOf(e.key, "sorigul.web.job_inflight")) stashDo(moveKept);
        // 예전 판은 열릴 때 하던 일의 표시를 "null" 로 적습니다 (새 판은 지웁니다): 그런 페이지가 지금 열렸다는 뜻입니다
        else if (/^sorigul\.web\.(job|ai)_inflight$/.test(e.key || "")) lookOld(e.newValue === "null");
      });
      window.addEventListener("focus", function () { lookOld(); });
      window.addEventListener("pageshow", function (e) { if (e.persisted) syncNow(); });
    } catch (e) { /* 무시 */ }
  }
  // ---- 판이 다른 탭: 웹판은 자주 새로 올리는데, 그전에 연 탭은 새로 고칠 때까지 예전 코드로 같은 저장소를 씁니다. 저마다 제 판(V)을 알리고, 새 판이 열린 것을 들으면
  // 새로 고치라고 알립니다. 스스로 새로 고치지는 않습니다. 이 약속을 모르는 앞의 판은 화면에 알릴 길이 없으므로, 그런 탭이 저장하는 것을 들으면 이 탭에서 알립니다.
  var builds = null, buildTold = "";
  function listenBuilds() {
    try {
      if (typeof window.BroadcastChannel === "function") {
        builds = new window.BroadcastChannel("sorigul-web-build");
        builds.onmessage = function (e) { heardBuild(e && e.data && e.data.v); };
      }
    } catch (e) { builds = null; }
    tellBuild();
  }
  function tellBuild() {
    if (builds) { try { builds.postMessage({ v: V }); return; } catch (e) { /* 아래로 */ } }
    if (lsGet("build", "") !== V) lsSet("build", V);      // 다른 탭의 storage 이벤트로
  }
  function heardBuild(v) {
    if (typeof v !== "string" || !v) return;
    if (v === V) { if (buildTold === "old") { buildTold = ""; hideNotice("build"); } return; }      // 그 탭을 새로 고쳤습니다. 예전 탭이 더 있으면 다시 알립니다
    if (v < V) { tellBuild(); return; }      // 그 탭이 예전 판입니다. 이 판을 알려 주면 거기서 알립니다
    if (buildTold === v) return;
    buildTold = v; log("a newer build is open:", v);
    showNotice("build", L.NEW_BUILD, null, { text: "새로 고침", run: reloadPage });
  }
  function reloadPage() {      // 하던 일이 있으면 새로 고치지 않고 그렇다고 알립니다
    var page = window.sorigul;
    if (jobNow || run || hearing || spkRun || aiCall || docsRid || unsaved.length || kept.length || (page && page.busy && page.busy())) {
      hideNotice("build"); showNotice("build", L.NEW_BUILD_BUSY, null, { text: "새로 고침", run: reloadPage });
      return;
    }
    window.location.reload();
  }
  function oldTab() {
    if (buildTold) return;
    buildTold = "old"; log("a tab of the build before is open");
    showNotice("build", L.OLD_TAB, null);
  }

  /** 다른 탭이 저장한 것이 있으면 먼저 읽어 옵니다. 저장소가 답하지 않으면 2초만 기다리고, 답할 때까지는 기다리지 않습니다. */
  var lookLate = false;
  function fresh() {
    if (!filesOn || lookLate) return Promise.resolve();
    var look = syncRun || openFiles().then(function (db) {
      return new Promise(function (resolve, reject) {
        var rq = db.transaction("meta", "readonly").objectStore("meta").get("#");
        rq.onsuccess = function () { resolve(((rq.result || {}).rev || 0) === seenRev ? null : syncNow()); };
        rq.onerror = function () { reject(rq.error); };
      });
    });
    return new Promise(function (resolve) {
      var timer = setTimeout(function () { lookLate = true; log("storage does not answer"); resolve(); }, 2000);
      look.catch(function (e) { log("storage check failed:", e); }).then(function () { clearTimeout(timer); lookLate = false; resolve(); });
    });
  }
  // 다른 탭이 바꾼 것을 화면에도 알립니다 (index.html 이 듣고 목록과 연 기록을 다시 읽음)
  function filesChanged(names) {
    names.forEach(function (n) { if (base[n].gone && !/\.json$/.test(n)) dropUrl(n.split(".")[0]); });
    try { window.dispatchEvent(new CustomEvent("sorigul-files", { detail: names })); } catch (e) { /* 무시 */ }
  }

  // 처음 열 때: 예전 저장소에서 옮길 것이 남아 있으면 옮기고, 저장소의 파일을 모두 읽어 놓습니다.
  function loadFiles() {
    return moveOld().then(function (left) {
      return openFiles().then(function (db) {
        return new Promise(function (resolve, reject) {
          var tx = db.transaction(["meta", "data"], "readonly"), meta = tx.objectStore("meta"), data = tx.objectStore("data"), keys = meta.getAllKeys(), all = meta.getAll();
          all.onsuccess = function () {
            seenRev = 0;
            keys.result.map(String).forEach(function (n, i) {
              var s = all.result[i];
              if (n === "#") { seenRev = s.rev; moved = s.moved || moved; return; }
              if (s.gone) { base[n] = { rev: s.rev, t: s.t, gone: true }; return; }
              var rq = data.get(n);
              rq.onsuccess = function () { placeFile(n, rq.result || EMPTY, s.t); base[n] = { rev: s.rev, t: s.t, mark: fileMark(n) }; };
            });
          };
          tx.oncomplete = function () { resolve(); };
          tx.onerror = tx.onabort = function () { reject(tx.error); };
        });
      }).then(function () { if (left) placeOld(left); });
    }).then(function () { filesOn = true; return syncNow(); });
  }

  // ------------------------------------------------------------------ 예전 저장소에서 옮기기 (한 번만, 한쪽으로만)
  // 예전 저장 모양(IDBFS): 이름이 REC_MOUNT 인 데이터베이스의 FILE_DATA 에 전체 경로 → { timestamp, mode, contents }.
  // 예전 판이 낡은 탭이나 휴대폰 앱에서 아직 돌거나, 올린 것을 되돌릴 수 있으므로 약속 셋을 지킵니다:
  //   1) 예전 저장소는 비우지도 지우지도 않습니다 (비우면 예전 판이 기록이 없는 줄 알고 녹음을 모두 지웁니다). 사용자가 지운 구글 키만 거기서도 지웁니다.
  //   2) 옮긴 파일을 새 저장소에서 다시 읽어 크기와 내용(quickHash)이 같은 것을 본 뒤에만 '다 옮겼다'(moved)고 적습니다. 도중에 끊기면 다음에 열 때 다시 합니다.
  //   3) 다 옮긴 뒤에는 예전 저장소에서 아무것도 가져오지 않습니다. 거기 것이 아무리 새 것이어도 (설정 하나만 적힌 새 파일이 설정 전체를 덮은 적이 있음).
  // 예전 것을 읽습니다: null(없음) 또는 { files: [{ name, t, data }], mark: { n, t } }
  function readOld() {
    return openOld(REC_MOUNT).then(function (db) {
      if (!db) return null;
      if (!db.objectStoreNames.contains("FILE_DATA")) { db.close(); return null; }
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("FILE_DATA", "readonly"), st = tx.objectStore("FILE_DATA"), keys = st.getAllKeys(), all = st.getAll();
        tx.onerror = tx.onabort = function () { db.close(); reject(tx.error); };
        tx.oncomplete = function () {
          var out = { files: [], mark: { n: keys.result.length, t: 0 }, bytes: 0 };
          db.close();
          keys.result.map(String).forEach(function (key, i) {
            var name = key.slice(REC_MOUNT.length + 1), e = all.result[i], t = e && e.timestamp ? new Date(e.timestamp).getTime() : 0;
            out.mark.t = Math.max(out.mark.t, t);
            if (key.indexOf(REC_MOUNT + "/") !== 0 || !name || name.indexOf("/") >= 0 || !e || !e.contents || /\.tmp$/.test(name)) return;      // 폴더 자리, 쓰다 만 임시 파일
            var data = new Uint8Array(e.contents);
            out.files.push({ name: name, t: t, data: data, size: data.length, hash: L.quickHash(data) }); out.bytes += data.length;
          });
          resolve(out);
        };
      });
    });
  }
  // 새 저장소에 한 트랜잭션으로 넣습니다: 모두 들어가거나 하나도 들어가지 않습니다. again: 다시 읽어 보니 달라서 새로 넣을 이름들
  function copyOld(old, again) {
    return openFiles().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(["meta", "data"], "readwrite", { durability: "strict" }), meta = tx.objectStore("meta"), data = tx.objectStore("data"), why = null;
        var keys = meta.getAllKeys(), all = meta.getAll();
        all.onsuccess = function () {
          var store = {}, n = 0;
          keys.result.map(String).forEach(function (k, i) { store[k] = all.result[i]; });
          if (store["#"] && store["#"].moved) { moved = store["#"].moved; return; }      // 그사이 다른 탭이 다 옮겼습니다
          old.files.forEach(function (f) {
            var s = store[f.name];
            if (again.indexOf(f.name) < 0 && L.legacyStep(f.name, s, f.t, f.size) !== "take") return;
            data.put(f.data, f.name); meta.put({ rev: (s ? s.rev : 0) + 1, t: f.t, size: f.size, old: true }, f.name); n++;
          });
          if (n) meta.put({ rev: (store["#"] ? store["#"].rev : 0) + 1 }, "#");
        };
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function (ev) { why = why || (ev && ev.target && ev.target.error) || null; };
        tx.onabort = function () { reject(tx.error || why || new Error("storage transaction failed")); };
      });
    });
  }
  // 옮긴 것을 하나씩 다시 읽어 견줍니다. 다른 것의 이름들을 돌려줍니다 (새 판에서 그 뒤에 고치거나 지운 것은 견주지 않음)
  function checkOld(old) {
    return openFiles().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(["meta", "data"], "readonly"), meta = tx.objectStore("meta"), data = tx.objectStore("data"), bad = [], i = 0;
        function next() {
          var f = old.files[i++], m;
          if (!f) return;
          m = meta.get(f.name);
          m.onsuccess = function () {
            var s = m.result, d;
            if (!s) { bad.push(f.name); next(); return; }
            if (s.gone) { next(); return; }
            d = data.get(f.name);
            d.onsuccess = function () {
              var x = d.result;
              if (!x || (s.old && (s.t !== f.t || s.size !== f.size || x.length !== f.size || L.quickHash(x) !== f.hash))) bad.push(f.name);
              next();
            };
          };
        }
        next();
        tx.oncomplete = function () { resolve(bad); };
        tx.onerror = tx.onabort = function () { reject(tx.error); };
      });
    });
  }
  // "#" 의 moved 에 적습니다 (판 번호는 그대로: 파일은 바뀌지 않았음)
  function noteMoved(change) {
    return openFiles().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("meta", "readwrite", { durability: "strict" }), meta = tx.objectStore("meta"), rq = meta.get("#"), out;
        rq.onsuccess = function () { out = change((rq.result && rq.result.moved) || moved); meta.put({ rev: rq.result ? rq.result.rev : 0, moved: out }, "#"); };
        tx.oncomplete = function () { moved = out; resolve(); };
        tx.onabort = function () { reject(tx.error || new Error("storage transaction failed")); };
      });
    });
  }
  /** 옮길 것이 있으면 옮깁니다. 돌려주는 값: null, 또는 옮기지 못했을 때 예전 것 (이 탭은 그 사본으로 돕니다). 예전 것을 읽지 못하면 오류로 끝납니다. */
  function moveOld() {
    return openFiles().then(function (db) {
      return new Promise(function (resolve, reject) {
        var rq = db.transaction("meta", "readonly").objectStore("meta").get("#");
        rq.onsuccess = function () { moved = (rq.result && rq.result.moved) || moved; resolve(); };
        rq.onerror = function () { reject(rq.error); };
      });
    }).then(function () { return moved ? null : readOld(); }).then(function (old) {
      if (!old || !old.files.length) return null;      // 옮길 것이 없습니다: 표시도 적지 않습니다 (예전 판이 나중에 처음으로 쓰면 그때 옮김)
      return copyOld(old, []).then(function () { return moved ? [] : checkOld(old); }).then(function (bad) {
        if (!bad.length) return bad;
        log("copied files differ, copying again:", bad.length);
        return copyOld(old, bad).then(function () { return checkOld(old); });
      }).then(function (bad) {
        if (moved) return null;
        if (bad.length) { old.bad = bad; throw new Error("the copy of " + bad.length + " files differs"); }
        return noteMoved(function (was) { return was || { t: Date.now(), files: old.files.length, bytes: old.bytes, old: old.mark }; }).then(function () {
          log("moved", old.files.length, "files from the old storage"); return null;
        });
      }).catch(function (e) { trouble.why = L.saveWhy(e); logFailed(e, "(moving the old records)"); return old; });
    });
  }
  // 옮기지 못했을 때: 예전 것을 이 탭의 파일로 놓고 씁니다. 고친 것은 새 저장소에 저장하고, 예전 것은 건드리지 않으며, 다음에 열 때(또는 자리가 생겼을 때) 다시 옮깁니다.
  function placeOld(old) {
    old.files.forEach(function (f) {
      var b = base[f.name], bad = (old.bad || []).indexOf(f.name) >= 0;
      if (b && !bad) return;                // 새 저장소에 이미 있거나, 새 판에서 지운 것
      placeFile(f.name, f.data, f.t);
      base[f.name] = { rev: b && b.rev || 0, t: f.t, mark: fileMark(f.name), old: true };
    });
    oldLeft = true;
  }
  var moveRun = null;
  function moveAgain() {
    if (!oldLeft || moveRun) return;
    moveRun = moveOld().then(function (old) {
      if (old) return null;
      oldLeft = false;
      return syncNow().then(function () { moveSounds(); });
    }).catch(function (e) { log("moving the old records again failed:", e); }).then(function () { moveRun = null; });
  }

  // 예전 녹음을 새 데이터베이스로: 화면이 열린 뒤에 뒤에서, 하나씩(메모리에 한꺼번에 올리지 않게), 한 탭만. 자리가 모자라면 거기서 멈추고
  // 남은 것은 예전 데이터베이스에서 읽습니다 (audioGet). 다음에 열 때 이어서 합니다. 모두 있고 크기가 같은 것을 본 뒤에 moved.sounds 를 적습니다.
  function moveSounds() {
    if (!moved || moved.sounds) return Promise.resolve();
    var l = locksApi(), go = function () {
      var todo = [], n = 0, bytes = 0, missed = 0;
      return oldAudio(function (s) { return s.getAllKeys(); }).then(function (keys) {
        todo = (keys || []).map(String).filter(function (id) { return L.isRecordFile(id + ".") && !L.soundOver(id, base, Date.now()); });
        return todo.reduce(function (p, id) { return p.then(function () { return moveSound(id); }).then(function (size) { if (size < 0) missed++; else { n++; bytes += size; } }); }, Promise.resolve());
      }).then(function () {
        if (missed) { log("old sounds that could not be read:", missed); return null; }
        return noteMoved(function (was) { return was ? Object.assign({}, was, { sounds: was.sounds || { n: n, bytes: bytes } }) : was; }).then(function () { log("moved", n, "sounds,", bytes, "bytes"); });
      }).catch(function (e) { log("moving the old sounds stopped:", e && (e.name + " " + e.message) || e); });
    };
    if (!l) return go();
    return l.request("sorigul-web-sounds", { ifAvailable: true }, function (lock) { return lock ? go() : null; }).catch(function (e) { log("sound lock failed:", e); });
  }
  // 하나를 옮기고 다시 읽어 크기를 견줍니다. 크기를 돌려주고, 예전 것을 읽을 수 없으면 -1, 자리가 모자라면 오류
  function moveSound(id) {
    return newAudioGet(id).then(function (has) {
      if (has && has.blob) return has.blob.size;
      return oldAudioGet(id).catch(function () { return null; }).then(function (it) {
        if (!it || !it.blob) return -1;
        return roomLeft(it.blob.size).then(function (room) {
          if (!room) throw new Error("little room is left; the rest stays in the old storage");
          return audioPut(id, it);
        }).then(function () { return newAudioGet(id); }).then(function (now) {
          if (!now || !now.blob || now.blob.size !== it.blob.size) throw new Error("the copy of a sound differs");
          if (L.soundOver(id, base, Date.now())) return audioDelete(id).then(function () { return it.blob.size; });      // 옮기는 사이에 그 기록을 아주 지웠습니다
          return it.blob.size;
        });
      });
    });
  }
  function roomLeft(size) {
    try { if (navigator.storage && navigator.storage.estimate) return navigator.storage.estimate().then(function (e) { return L.roomFor(e, size); }, function () { return true; }); } catch (e) { /* 무시 */ }
    return Promise.resolve(true);
  }

  // 예전 판의 페이지가 살아 있거나, 옮긴 뒤에 예전 저장소가 바뀌었으면 한 번 알립니다 (바뀐 것은 가져오지 않으므로). alive: 방금 열린 것을 봤을 때.
  // 파일 수와 가장 늦게 고친 때만 견줍니다. 알린 뒤에는, 거기서 또 바뀌었을 때 다음에 이 페이지를 열면 다시 알립니다.
  var oldTold = false, oldLook = null;
  function oldNow() {
    return openOld(REC_MOUNT).then(function (db) {
      if (!db || !db.objectStoreNames.contains("FILE_DATA")) { if (db) db.close(); return null; }
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("FILE_DATA", "readonly"), st = tx.objectStore("FILE_DATA"), n = st.count(), last = null;
        if (st.indexNames.contains("timestamp")) last = st.index("timestamp").openKeyCursor(null, "prev");
        tx.oncomplete = function () { db.close(); resolve({ n: n.result, t: !last ? (moved.old || {}).t : last.result ? new Date(last.result.key).getTime() : 0 }); };      // 색인이 없으면 파일 수만 견줍니다
        tx.onerror = tx.onabort = function () { db.close(); reject(tx.error); };
      });
    });
  }
  function lookOld(alive) {
    if (!moved || oldTold || oldLook) return;
    oldLook = oldNow().then(function (m) {
      var now = L.oldMark(m);
      if (!m || oldTold || (now === L.oldMark(moved.old) && !alive) || lsGet("old_seen", "") === now) return;
      oldTold = true;
      log("a page of the old version is open or has changed the old storage");
      showNotice("old", L.OLD_PAGE, function () { lsSet("old_seen", now); });
    }).catch(function (e) { log("old storage check failed:", e); }).then(function () { oldLook = null; });
  }
  // 사용자가 구글 키를 지우면 예전 저장소의 설정에 남은 키도 지웁니다. 고친 때는 그대로 둡니다: 예전 판의 열린 탭이 그것을 바뀐 것으로 보고 되돌려 적지 않게.
  // 지금 안 되면(저장소가 열리지 않음) 다음에 열 때 다시 합니다. 열려 있는 예전 탭의 메모리에 있는 키는 지우지 못합니다.
  function dropOldKey() {
    lsSet("old_key", 1);
    return openOld(REC_MOUNT).then(function (db) {
      if (!db || !db.objectStoreNames.contains("FILE_DATA")) { if (db) db.close(); lsDel("old_key"); return null; }
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("FILE_DATA", "readwrite"), st = tx.objectStore("FILE_DATA"), key = REC_MOUNT + "/_settings.json", rq = st.get(key);
        rq.onsuccess = function () {
          var e = rq.result, d = null;
          try { d = e && e.contents ? JSON.parse(new TextDecoder().decode(e.contents)) : null; } catch (x) { d = null; }
          if (!d || typeof d !== "object" || !("cloud_key" in d)) return;
          delete d.cloud_key;
          st.put(Object.assign({}, e, { contents: enc.encode(JSON.stringify(d)) }), key);
        };
        tx.oncomplete = function () { db.close(); lsDel("old_key"); resolve(); };
        tx.onerror = tx.onabort = function () { db.close(); reject(tx.error); };
      });
    }).catch(function (e) { log("the key in the old storage is still there:", e && e.name || e); });
  }
  function keyGone() { try { return !("cloud_key" in JSON.parse(new TextDecoder().decode(py.FS.readFile(filePath("_settings.json"))))); } catch (e) { return true; } }

  // ------------------------------------------------------------------ 그래픽 가속
  function detectGpu() {
    if (SEARCH.get("gpu") === "0") return Promise.resolve({ ok: false, reason: "off" });
    if (!navigator.gpu || !navigator.gpu.requestAdapter) return Promise.resolve({ ok: false, reason: "no-api" });
    return navigator.gpu.requestAdapter().then(function (ad) {
      if (!ad) return { ok: false, reason: "no-adapter" };
      return { ok: true, f16: !!(ad.features && ad.features.has && ad.features.has("shader-f16")) };
    }).catch(function (e) { return { ok: false, reason: "error", detail: String(e && e.message || e) }; });
  }

  // 설치판의 받아쓰기 품질 이름 → 이 브라우저에서 돌릴 모델
  function planFor(quality) {
    // Cohere 도 그래픽 가속이 있으면 그것으로 돌립니다 (안 되면 일꾼이 CPU 로 바꿉니다). 주소에 cgpu=0 을 붙이면 처음부터 CPU 로 돌립니다.
    if (quality === "cohere") return L.levelPlan("cohere", gpu, { tryGpu: SEARCH.get("cgpu") !== "0" });
    if (quality === "fast") return L.levelPlan(gpu.ok ? "normal" : "fast", gpu) || L.levelPlan("fast", gpu);
    return L.levelPlan("accurate", gpu) || L.levelPlan("normal", gpu);
  }
  function modelKey(plan) { return plan.model + "|" + plan.device; }

  // ------------------------------------------------------------------ 소리 읽기
  function decodeBlob(blob) {
    var ctx = null;
    function close() { try { if (ctx && ctx.close) ctx.close(); } catch (e) { /* 무시 */ } }
    return blob.arrayBuffer().then(function (buf) {
      var AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC({ sampleRate: L.SAMPLE_RATE });
      return ctx.decodeAudioData(buf);
    }).then(function (ab) {
      if (ab.sampleRate && Math.abs(ab.sampleRate - L.SAMPLE_RATE) > 1) throw new Error("decoded sample rate " + ab.sampleRate);
      var chans = [];
      for (var c = 0; c < ab.numberOfChannels; c++) chans.push(ab.getChannelData(c));
      var mono = L.mixDown(chans);
      close();
      return mono;
    }, function (e) { close(); throw e; });
  }
  function decodeErrorText(e) {
    return L.classifyDecodeError(e) === "memory"
      ? "녹음이 너무 길어서 이 브라우저의 메모리로는 열 수 없어요. 더 짧은 파일로 해 보거나, 설치판 소리글을 써 주세요."
      : "이 파일은 이 브라우저에서 열 수 없어요. 다른 형식(m4a, mp3, wav 등)으로 바꿔 보거나, 설치판 소리글을 써 주세요.";
  }

  // ------------------------------------------------------------------ 오래 걸리는 일을 하는 동안
  // 잠금(Web Lock)을 하나 쥐고 있습니다. 절전 모드의 크롬은 뒤에 있는 탭이 CPU 를 많이 쓰면 5분 뒤 멈춰 세우는데,
  // 잠금을 쥔 탭은 멈추지 않습니다. 일이 끝나고 3초 뒤에 놓아서, 이어지는 일 사이에 틈이 생기지 않게 합니다.
  function holdBusy() {
    var release = null, freed = false;
    try {
      if (navigator.locks && navigator.locks.request) {
        navigator.locks.request("sorigul-web-busy", { mode: "shared" }, function () {
          return new Promise(function (res) { if (freed) res(); else release = res; });
        }).catch(function () { /* 무시 */ });
      }
    } catch (e) { /* 무시 */ }
    return function () {
      if (freed) return;
      freed = true;
      setTimeout(function () { if (release) { release(); release = null; } }, 3000);
    };
  }

  // ------------------------------------------------------------------ 요약·회의록·할 일을 어느 탭이 만들고 있는지
  // 탭마다 파이썬이 따로 돌아서, 다른 탭이 만들고 있는 글도 이 탭에는 끊긴 일(기록/_unfinished_docs.json)로 보입니다.
  // 만드는 탭이 그 기록 이름의 잠금(Web Lock)을 끝날 때까지 쥐고 있으면, 다른 탭은 이어서 만들지 묻지도, 같은 글을 또 만들지도 않습니다.
  // 탭이 닫히거나 브라우저가 꺼지면 잠금은 저절로 풀립니다. 잠금이 없는 브라우저는 30초마다 적는 표시(docs_beat)로 가립니다 (lib.js 의 docsOffer).
  var DOCS_ELSEWHERE = "다른 탭에서 이 기록의 글을 만들고 있어요. 그 탭에서 끝나기를 기다려 주세요.";
  var docsRun = null, docsRid = "";      // 이 탭이 쥐고 있는 자리 { rid, free }, 이 탭이 지금 글을 만들고 있는 기록
  var resumed = Promise.resolve(null);   // 잠들었다 깬 탭이 알아서 다시 시작할지 정하는 일 (resumeAfterSleep)
  function lsList(key) { var v = lsGet(key, []); return Array.isArray(v) ? v : []; }
  function locksApi() {
    try { var l = navigator.locks; return l && l.request && l.query ? l : null; } catch (e) { return null; }
  }
  // 모든 탭이 지금 쥐고 있는 잠금 (navigator.locks.query 의 답). 잠금을 쓸 수 없으면 null
  function locksNow() {
    var l = locksApi();
    if (!l) return Promise.resolve(null);
    return new Promise(function (resolve) {
      setTimeout(function () { resolve(null); }, 2000);
      l.query().then(resolve, function () { resolve(null); });
    }).catch(function () { return null; });
  }
  // 어느 탭이든 지금 글을 만들고 있는 기록 id 들. 잠금을 쓸 수 없으면 null
  function docsHeld() { return locksNow().then(L.docsHeldIn); }
  function docsBeat(rid, on) {
    var old = lsGet("docs_beat", {}), now = Date.now(), out = {};
    for (var k in old) if (k !== rid && Math.abs(now - Number(old[k])) < 86400000) out[k] = old[k];
    if (on) out[rid] = now;
    lsSet("docs_beat", out);
  }
  // 그 기록의 글을 만들 자리를 잡습니다. 다른 탭이 만들고 있으면 null.
  function docsTake(rid) {
    var release = null, freed = false, timer = null, l = locksApi();
    var me = { rid: rid,
      keep: function () { docsBeat(rid, true); timer = setInterval(function () { docsBeat(rid, true); }, L.DOCS_JOB.everyMs); },
      free: function () {
        if (freed) return;
        freed = true;
        if (timer) { clearInterval(timer); docsBeat(rid, false); }
        if (release) release();
      } };
    if (!l) return Promise.resolve(me);
    return new Promise(function (resolve) {
      l.request(L.DOCS_JOB.lock + rid, { ifAvailable: true }, function (lock) {
        if (!lock) { resolve(null); return null; }
        resolve(me);
        return new Promise(function (res) { if (freed) res(); else release = res; });
      }).catch(function () { resolve(me); });
    }).catch(function () { return me; });
  }
  function docsKeep(me) { if (docsRun) docsRun.free(); docsRun = me; me.keep(); }
  // 파이썬이 글 만들기를 시작하고 끝낼 때 (ai_inflight 표시와 함께). 받아쓴 뒤 저절로 시작한 일은 여기서 자리를 잡습니다.
  function docsMark(mark) {
    docsRid = mark ? String(mark.rid) : "";
    if (!mark) { if (docsRun) docsRun.free(); docsRun = null; return; }
    if (docsRun && docsRun.rid === docsRid) return;
    docsTake(docsRid).then(function (me) {
      if (!me) return;
      if (docsRid === me.rid && !docsRun) docsKeep(me); else me.free();
    });
  }
  // 요약·회의록·할 일을 만들라는 요청이면 그 기록 id
  function docsAsked(method, path) {
    if (method !== "POST" || path.split("?")[0] !== "/api/ai/start") return "";
    var q = new URLSearchParams(path.split("?")[1] || "");
    return /(^|,)(summary|minutes|tasks)(,|$)/.test(q.get("kinds") || "") ? q.get("id") || "" : "";
  }
  // 끝내지 못한 일의 목록에서, 다른 탭이 아직 만들고 있거나 이미 끝낸 글 만들기는 뺍니다.
  function unfinishedHere(path) {
    var res = call("GET", path), body = JSON.parse(new TextDecoder().decode(res.data));
    if (res.code !== 200 || !(body.docs || []).length) return Promise.resolve(jsonResponse(res.code, body));
    return docsHeld().then(function (held) {
      var beats = lsGet("docs_beat", {}) || {};
      body.docs = body.docs.filter(function (n) {
        return L.docsOffer({ note: n, over: lsList("docs_over"), held: held, beat: beats[n.rid], now: Date.now() }) === "ask";
      });
      return jsonResponse(200, body);
    });
  }
  // 끝내지 못한 일의 목록에 이 브라우저가 맡아 둔 '받아쓰지 못한 녹음'(recs)을 더합니다
  function unfinishedAll(path) {
    return Promise.all([unfinishedHere(path), stashTail.then(recs)]).then(function (a) {
      return a[0].json().then(function (body) { if (a[0].status === 200) body.recs = a[1]; return jsonResponse(a[0].status, body); });
    });
  }

  // ------------------------------------------------------------------ 일하는 동안의 안내와 끝났다는 알림
  // 받아쓰기(참석자 구분까지)와 글 만들기가 도는 동안 화면 아래에 '이 탭을 열어 두세요'를 띄웁니다.
  // 글을 쓰는 AI 는 메모리를 많이 써서, 탭이 뒤로 가면 브라우저가 탭을 재워 일이 끊기는 것을 실제로 겪었기 때문입니다.
  // 알림을 허용해 두면 탭이 보이지 않을 때 일이 끝났다고 알려 줍니다.
  var work = { n: 0, since: 0, endTimer: null, chipTimer: null, chip: null };
  function notifyState() { try { return typeof Notification === "function" ? Notification.permission : ""; } catch (e) { return ""; } }
  function drawChip() {
    whenBody(function () {
      var hint = L.workHint(notifyState());
      if (!work.chip) {
        work.chip = document.createElement("div");
        work.chip.id = "web-work";
        work.chip.setAttribute("role", "status");
        work.chip.style.cssText = "position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:9990;max-width:min(92vw,560px);" +
          "background:#111;color:#fff;font-size:13px;line-height:1.5;padding:10px 14px;border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,.25);" +
          "display:flex;gap:10px;align-items:center";
        document.body.appendChild(work.chip);
      }
      work.chip.textContent = "";
      var span = document.createElement("span");
      span.textContent = hint.text;
      work.chip.appendChild(span);
      if (hint.button) {
        var b = document.createElement("button");
        b.type = "button";
        b.textContent = hint.button;
        b.style.cssText = "flex:none;background:#fff;color:#111;border:0;border-radius:8px;padding:6px 10px;font-size:13px;cursor:pointer";
        b.onclick = function () {
          try { Promise.resolve(Notification.requestPermission()).then(function () { if (work.chip) drawChip(); }).catch(function () { /* 무시 */ }); } catch (e) { /* 무시 */ }
        };
        work.chip.appendChild(b);
      }
    });
  }
  function hideChip() { if (work.chip) { work.chip.remove(); work.chip = null; } }
  function workStart() {
    if (work.endTimer) { clearTimeout(work.endTimer); work.endTimer = null; }
    work.n++;
    if (!work.since) { work.since = Date.now(); work.chipTimer = setTimeout(function () { work.chipTimer = null; drawChip(); }, L.WORK.showAfterMs); }
  }
  function workEnd() {
    if (work.n > 0) work.n--;
    if (work.n > 0 || work.endTimer || !work.since) return;
    // 받아쓰기가 끝나고 글 만들기가 이어 시작되는 사이에 '끝났다'고 하지 않도록 잠깐 기다립니다.
    work.endTimer = setTimeout(function () {
      work.endTimer = null;
      var ms = Date.now() - work.since;
      work.since = 0;
      if (work.chipTimer) { clearTimeout(work.chipTimer); work.chipTimer = null; }
      hideChip();
      try {
        if (L.shouldNotifyDone({ permission: notifyState(), hidden: document.hidden === true, ms: ms })) {
          new Notification("소리글", { body: "하던 일이 끝났어요. 탭으로 돌아와 확인해 보세요." });
        }
      } catch (e) { log("notify failed:", e); }
    }, L.WORK.endAfterMs);
  }

  // ------------------------------------------------------------------ 받아쓰기
  function transcribe(quality, lang, hotwords, cb) {
    quality = String(quality); lang = String(lang || "ko");
    return new Promise(function (resolve) {
      var done = false, me = { worker: null, stop: null }, unbusy = holdBusy();
      function finish(res) {
        if (done) return;
        done = true;
        unbusy();
        if (me.worker) { try { me.worker.terminate(); } catch (e) { /* 무시 */ } }
        if (run === me) run = null;
        resolve(JSON.stringify(res));
      }
      me.stop = function () { finish({ ok: false, cancelled: true }); };
      run = me;
      var item = pending, plan = planFor(quality);
      if (!item || !item.blob) { finish({ ok: false, error: "녹음 파일을 찾지 못했어요. 다시 넣어 주세요." }); return; }
      if (!plan) { finish({ ok: false, error: "이 브라우저에서는 그 받아쓰기 품질을 쓸 수 없어요. 다른 품질을 골라 주세요." }); return; }
      var language = lang === "auto" ? (plan.engine === "cohere" ? null : "ko") : lang;
      cb("decoding", 0, 0, "");
      log("transcribe:", quality, "→", plan.model, plan.device, plan.dtype, "lang", language);
      decodeBlob(item.blob).then(function (audio) {
        if (done) return;
        if (!audio.length) throw Object.assign(new Error("decoded audio is empty"), { name: "EncodingError" });
        var total = audio.length, duration = total / L.SAMPLE_RATE;
        var todo = L.planWindows(audio, { sampleRate: L.SAMPLE_RATE }).filter(function (w) { return !w.silent; });
        if (!todo.length) { finish({ ok: false, error: "녹음에서 말소리를 찾지 못했어요. 소리가 너무 작거나 비어 있는 파일일 수 있어요." }); return; }
        var w, segments = [], started = false, doneSamples = 0;
        try { w = new Worker("worker.js?v=" + V, { type: "module" }); } catch (e) {
          finish({ ok: false, error: "받아쓰기 일꾼을 시작하지 못했어요. 브라우저를 최신으로 바꾸고 다시 해 주세요." }); return;
        }
        me.worker = w;
        w.onerror = function (ev) {
          if (ev && ev.preventDefault) ev.preventDefault();
          log("worker error:", ev && (ev.message || ev.filename) || "unknown");
          finish({ ok: false, error: "받아쓰기 일꾼을 시작하지 못했어요. 인터넷 연결을 확인하고, 브라우저를 최신으로 바꾼 뒤 다시 해 주세요." });
        };
        w.onmessage = function (ev) {
          if (done) return;
          var m = ev.data || {};
          switch (m.type) {
            case "stage":
              cb(m.stage === "download" ? "download" : "loading", 0, 0, "");
              break;
            case "download":
              if (m.total > 0 && m.loaded < m.total) cb("download", m.loaded, m.total, "");
              else cb("loading", 0, 0, "");
              break;
            case "fallback":
              log("gpu fallback:", m.detail);
              break;
            case "note":
              log("worker note:", m.detail);
              break;
            case "vad":
              if (!m.ok) log("speech detector off:", m.detail);
              break;
            case "ready":
              log("ready:", m.device, m.dtype, m.version, m.info || "");
              var models = lsGet("models", {});
              models[modelKey(plan)] = true; lsSet("models", models);
              try { web.mark_model(quality); } catch (e) { /* 무시 */ }
              if (!started) { started = true; cb("start", duration, 0, ""); }
              break;
            case "window":
              var segs = L.dropWindowNoise(L.offsetSegments(m.chunks, m.startSec, m.durSec), m.durSec);
              var kept = L.guardSegments(segments, segs);
              Array.prototype.push.apply(segments, kept);
              doneSamples = Math.max(doneSamples, m.end || 0);
              if (!started) { started = true; cb("start", duration, 0, ""); }
              cb("segments", doneSamples / total, 0, JSON.stringify(kept.map(function (s) { return L.withLp({ start: s.start, end: s.end, text: s.text }, s); })));
              break;
            case "done":
              finish({ ok: true, duration: duration });
              break;
            case "error":
              log("transcribe error:", m.stage, m.detail);
              finish({ ok: false, error: m.stage === "library"
                ? "받아쓰기 도구를 불러오지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요."
                : m.stage === "download"
                  ? "받아쓰기 모델을 내려받거나 준비하지 못했어요. 인터넷 연결과 남은 저장 공간을 확인하고 다시 해 주세요. 더 가벼운 품질로 해 보셔도 돼요."
                  : "받아쓰는 중에 문제가 생겼어요. 더 가벼운 품질로 다시 해 보거나, 설치판 소리글을 써 주세요." });
              break;
          }
        };
        w.postMessage({
          type: "start", audio: audio, sampleRate: L.SAMPLE_RATE,
          windows: todo.map(function (x) { return { start: x.start, end: x.end }; }),
          level: SEARCH.get("level") === "1" ? true : SEARCH.get("level") === "0" ? false : undefined,   // 시험용: 작은 소리 키우기를 켜고 끄기
          gpuState: SEARCH.get("cstate") === "0" ? false : undefined,   // 시험용: 상태 값을 그래픽 메모리에 두는 방식 끄기
          rescue: SEARCH.get("rescue") === "0" ? false : undefined,   // 시험용: 통째로 작게 녹음된 조각을 키워 다시 찾아보기 끄기
          model: plan.model, engine: plan.engine, device: plan.device, dtype: plan.dtype, wasmDtype: plan.wasmDtype,
          language: language
        }, [audio.buffer]);
      }).catch(function (e) {
        log("decode failed:", e && e.name, e && e.message);
        finish({ ok: false, error: decodeErrorText(e) });
      });
    });
  }

  // ------------------------------------------------------------------ 말한 사람 나누기
  function diarize(rid, speakers, cb) {
    rid = String(rid || ""); speakers = String(speakers || "");
    return new Promise(function (resolve) {
      var done = false, me = { worker: null, stop: null }, unbusy = holdBusy();
      function finish(res) {
        if (done) return;
        done = true;
        unbusy();
        if (me.worker) { try { me.worker.terminate(); } catch (e) { /* 무시 */ } }
        if (spkRun === me) spkRun = null;
        resolve(JSON.stringify(res));
      }
      me.stop = function () { finish({ ok: false, cancelled: true }); };
      spkRun = me;
      var source = rid ? audioGet(rid).then(function (it) { return it && it.blob; }) : Promise.resolve(pending && pending.blob);
      source.then(function (blob) {
        if (done) return null;
        if (!blob) { finish({ ok: false, error: "이 기록에는 녹음 소리가 남아 있지 않아서 말한 사람을 나눌 수 없어요." }); return null; }
        return decodeBlob(blob);
      }).then(function (audio) {
        if (done || !audio) return;
        var duration = audio.length / L.SAMPLE_RATE, w;
        try { w = new Worker("spk-worker.js?v=" + V, { type: "module" }); } catch (e) {
          finish({ ok: false, error: "말한 사람 나누기를 시작하지 못했어요. 브라우저를 최신으로 바꾸고 다시 해 주세요." }); return;
        }
        me.worker = w;
        w.onerror = function (ev) {
          if (ev && ev.preventDefault) ev.preventDefault();
          log("spk worker error:", ev && (ev.message || ev.filename) || "unknown");
          finish({ ok: false, error: "말한 사람 나누기를 시작하지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요." });
        };
        w.onmessage = function (ev) {
          if (done) return;
          var m = ev.data || {};
          if (m.type === "progress") cb("spk", m.fraction, 0, "");
          else if (m.type === "ready") log("speakers ready:", m.device);
          else if (m.type === "done") {
            log("speakers done:", m.speakers, "people,", m.turns.length, "turns,", m.ms, "ms,", m.device);
            // 목소리 기억하기: 참석자마다의 목소리 벡터는 이 브라우저 안의 파이썬에만 넘깁니다 (일지에도 적지 않음)
            finish({ ok: true, duration: duration, turns: m.turns, voices: m.voices || null, voice_model: m.voice_model || "" });
          } else if (m.type === "error") {
            log("speakers error:", m.stage, m.detail);
            finish({ ok: false, error: m.stage === "split"
              ? "말한 사람을 나누는 중에 문제가 생겼어요. 다시 시도해 주세요."
              : "말한 사람 나누기에 쓰는 모델을 내려받지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요." });
          }
        };
        w.postMessage({
          type: "start", audio: audio, device: gpu.ok ? "webgpu" : "wasm",
          speakers: speakers === "auto" ? 0 : (parseInt(speakers, 10) || 0)
        }, [audio.buffer]);
      }).catch(function (e) {
        log("speakers decode failed:", e && e.name, e && e.message);
        finish({ ok: false, error: decodeErrorText(e) });
      });
    });
  }

  // ------------------------------------------------------------------ AI 글 만들기 (요약, 회의록, 할 일)
  var AI_CHOICES_GPU = [
    { tag: "gemma-4-e2b", name: "기본", gb: null, ram: null, note: "그래픽 가속(WebGPU)으로 이 브라우저 안에서 돌아요" },
    { tag: "gemma-4-e4b", name: "더 꼼꼼하게", gb: 5.2, ram: null, note: "더 큰 모델이라 처음에 5GB쯤 내려받고 시간도 더 걸려요. 그래픽 메모리가 넉넉한 PC에 맞아요" },
    { tag: "gemma-3-1b", name: "가볍게", gb: null, ram: null, note: "더 작은 모델이라 빨리 끝나지만 정리가 덜 꼼꼼할 수 있어요" }
  ];
  var NO_GPU_AI = "이 브라우저에는 그래픽 가속(WebGPU)이 없어서 요약·회의록·할 일을 만들 수 없어요. 그래픽 가속이 되는 PC의 크롬이나 엣지에서 열면 쓸 수 있어요";
  var AI_CHOICES_CPU = [
    { tag: "gemma-3-1b", name: "가볍게", gb: null, ram: null, note: NO_GPU_AI }
  ];
  var aiWorker = null, aiCall = null;
  function killAi() {
    if (aiWorker) { try { aiWorker.terminate(); } catch (e) { /* 무시 */ } }
    aiWorker = null;
  }
  function chat(model, system, prompt, maxTokens, cb) {
    model = String(model);
    return new Promise(function (resolve) {
      var call = { done: false, ready: false, stop: null }, unbusy = holdBusy();
      function finish(res, kill) {
        if (call.done) return;
        call.done = true;
        unbusy();
        if (aiCall === call) aiCall = null;
        if (kill) killAi();
        resolve(JSON.stringify(res));
      }
      // 모델을 불러오는 중이면 일꾼을 없애고, 글을 쓰는 중이면 멈추라고 알립니다.
      call.stop = function () {
        if (!call.ready || !aiWorker) { finish({ ok: false, cancelled: true }, true); return; }
        try { aiWorker.postMessage({ type: "cancel" }); } catch (e) { /* 무시 */ }
        setTimeout(function () { finish({ ok: false, cancelled: true }, true); }, 4000);
      };
      aiCall = call;
      if (!gpu.ok && SEARCH.get("ai_test") !== "1") { log("ai: no WebGPU"); finish({ ok: false, error: NO_GPU_AI + "." }); return; }
      // 모델을 준비하다 실패하면(메모리가 잠깐 모자란 때가 있음) 일꾼을 새로 띄워 두 번까지 다시 해 봅니다.
      var LOAD_TRIES = 3;
      function begin(attempt) {
        if (call.done) return;
        if (!aiWorker) {
          try { aiWorker = new Worker("ai-worker.js?v=" + V, { type: "module" }); } catch (e) {
            finish({ ok: false, error: "AI를 시작하지 못했어요. 브라우저를 최신으로 바꾸고 다시 해 주세요." }); return;
          }
        }
        var w = aiWorker;
        w.onerror = function (ev) {
          if (ev && ev.preventDefault) ev.preventDefault();
          if (w !== aiWorker) return;
          log("ai worker error:", ev && (ev.message || ev.filename) || "unknown");
          finish({ ok: false, error: "AI를 시작하지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요." }, true);
        };
        w.onmessage = function (ev) {
          if (call.done || w !== aiWorker) return;
          var m = ev.data || {};
          if (m.type === "pull") cb("pull", "", m.loaded, m.total);
          else if (m.type === "note") log("ai note:", m.detail);
          else if (m.type === "ready") {
            call.ready = true;
            log("ai ready:", model, m.device, m.dtype || "");
            cb("ready", m.device === "webgpu" ? "gpu" : "cpu", 0, 0);
          } else if (m.type === "piece") cb("piece", m.text, 0, 0);
          else if (m.type === "done") { log("ai done:", m.tokens, "tokens,", m.ms, "ms"); finish(m.cancelled ? { ok: false, cancelled: true } : { ok: true, text: m.text || "" }); }
          else if (m.type === "error") {
            log("ai error:", m.stage, m.detail);
            if (m.stage === "load" && attempt + 1 < LOAD_TRIES) {
              log("ai: loading again, try", attempt + 2);
              killAi();
              begin(attempt + 1);
              return;
            }
            finish({ ok: false, retry: m.stage === "write", error: m.stage === "write"
              ? "AI가 글을 만드는 중에 문제가 생겼어요. 글이 너무 길거나 메모리가 모자랄 수 있어요. ‘가볍게’ 모델로 다시 해 보세요."
              : "AI 모델을 내려받거나 준비하지 못했어요. 인터넷 연결과 남은 저장 공간을 확인하고 다시 해 주세요." }, true);
          }
        };
        w.postMessage({
          type: "chat", model: model, device: gpu.ok ? "webgpu" : "wasm", f16: !!gpu.f16,
          system: String(system || ""), prompt: String(prompt || ""), maxTokens: Number(maxTokens) || 700,
          test: SEARCH.get("ai_test") === "1", attempt: attempt
        });
      }
      begin(0);
    });
  }

  // ------------------------------------------------------------------ 클라우드 AI: 구글에 한 번 묻기 (사용자가 고른 때에만)
  // 파이썬(sorigul.py 의 cloud_chat)이 무엇을 보낼지 정하고, 여기서는 통신만 합니다. 키는 주소가 아니라 머리말로만 보내고 일지에 적지 않습니다.
  var CLOUD_IDLE_MS = 300000;      // 긴 글은 첫 글자가 나올 때까지 오래 걸립니다
  var GOOGLE = L.cloudBase(window.location, SEARCH.get("cloud_base"));      // 보내는 곳. 정하는 규칙은 lib.js
  // firstMs 를 주면 그 안에 답이 시작되지 않을 때 { ok: false, slow: true } 로 끝냅니다 (파이썬이 다음 모델로 넘어갑니다).
  // idleMs: 끊긴 것으로 치는 시간을 따로 정합니다. 받아쓰기(interactions, files)는 '/api/cancel' 로 멈춥니다. 다만 올린 소리를 지우는 일은 멈추지 않습니다.
  function cloud(method, path, key, body, stream, cb, firstMs, idleMs) {
    method = String(method); path = String(path); key = String(key); body = String(body || "");
    firstMs = Number(firstMs) > 0 ? Number(firstMs) : 0;
    var usual = Number(idleMs) > 0 ? Number(idleMs) : method === "POST" ? CLOUD_IDLE_MS : 30000;
    return new Promise(function (resolve) {
      var done = false, started = false, ac = new AbortController(), unbusy = holdBusy(), idle = null, me = { stop: null };
      function finish(res) {
        if (done) return;
        done = true;
        clearTimeout(idle); unbusy();
        if (aiCall === me) aiCall = null;
        resolve(JSON.stringify(res));
      }
      function alive() {
        var early = method === "POST" && firstMs > 0 && !started;
        clearTimeout(idle);
        idle = setTimeout(function () { if (early) log("cloud slow:", path.split("?")[0]); finish(early ? { ok: false, slow: true } : { ok: false }); ac.abort(); },
          early ? firstMs : usual);
      }
      me.stop = function () { finish({ ok: false, cancelled: true }); ac.abort(); };
      if (!L.cloudPathOk(path, method)) { finish({ ok: false }); return; }
      if (/^\/v1beta\/(interactions|files\/)/.test(path)) { if (hearing && method !== "DELETE") hearing.call = me; }
      else if (method === "POST") aiCall = me;
      var headers = { "x-goog-api-key": key };
      if (body) headers["Content-Type"] = "application/json";
      alive();
      realFetch(GOOGLE + path, {
        method: method, headers: headers, body: body || undefined, signal: ac.signal,
        cache: "no-store", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer"
      }).then(function (r) {
        if (done) return null;
        log("cloud:", method, path.split("?")[0], r.status);
        if (r.status !== 200 || !stream) return r.text().then(function (t) { finish({ ok: true, status: r.status, body: t }); });
        var reader = r.body.getReader(), dec = new TextDecoder(), feed = L.lineFeed(function (l) { if (!done) cb(l); });
        function pump() {
          return reader.read().then(function (x) {
            if (done) return null;
            if (x.value && x.value.length) started = true;
            alive();
            if (x.done) { feed.push(dec.decode()); feed.end(); finish({ ok: true, status: 200 }); return null; }
            feed.push(dec.decode(x.value, { stream: true }));
            return pump();
          });
        }
        return pump();
      }).catch(function (e) {
        if (!done) log("cloud failed:", e && e.name || "error");
        finish({ ok: false });
      });
    });
  }

  // ------------------------------------------------------------------ 클라우드 AI로 받아쓰기: 소리를 읽고 조각마다 구글에 올리기 (사용자가 고른 때에만)
  // 어디서 자를지, 언제 다시 할지, 답을 어떻게 읽을지는 파이썬(cloud_stt 의 쌍둥이)이 정합니다. 여기서는 소리를 쥐고 있다가 달라는 만큼만 WAV 로 만들어 올립니다.
  var hearing = null;            // 지금 받아쓰는 소리 { pcm: 16비트로 줄인 소리, call: 하고 있는 통신, stop }
  function cloudOpen(cb) {
    return new Promise(function (resolve) {
      var item = pending, me = hearing = { pcm: null, call: null, over: false, unbusy: holdBusy(), stop: null };
      function finish(res) { resolve(JSON.stringify(res)); }
      me.stop = function () { me.over = true; finish({ ok: false, cancelled: true }); if (me.call) me.call.stop(); };
      if (!item || !item.blob) { finish({ ok: false, error: "녹음 파일을 찾지 못했어요. 다시 넣어 주세요." }); return; }
      cb("decoding", 0, 0, "");
      decodeBlob(item.blob).then(function (audio) {
        if (me.over) return;
        if (!audio.length) throw Object.assign(new Error("decoded audio is empty"), { name: "EncodingError" });
        var levels = L.soundLevels(audio, L.SAMPLE_RATE), duration = audio.length / L.SAMPLE_RATE;
        me.pcm = L.toPcm16(audio);       // 긴 녹음에서 메모리를 반으로 줄입니다. 펼친 소리(audio)는 여기서 놓습니다
        cb("start", duration, 0, "");
        finish({ ok: true, duration: duration, rms: levels });
      }).catch(function (e) {
        log("decode failed:", e && e.name, e && e.message);
        finish({ ok: false, error: decodeErrorText(e) });
      });
    });
  }
  function cloudClose() {
    var me = hearing;
    hearing = null;
    if (me) { me.over = true; me.pcm = null; me.unbusy(); }
  }
  // from~to 초의 소리를 올립니다 (두 번에 나눠 부릅니다): { ok, status, body }. 알려 준 주소가 구글의 올리는 곳이 아니면 아무것도 보내지 않고 { odd: true }.
  function cloudUpload(key, from, to, limitMs) {
    key = String(key); from = Math.round(Number(from) * L.SAMPLE_RATE); to = Math.round(Number(to) * L.SAMPLE_RATE);
    return new Promise(function (resolve) {
      var me = hearing, done = false, ac = new AbortController();
      var timer = setTimeout(function () { finish({ ok: false }); ac.abort(); }, Number(limitMs) || 120000);
      function finish(res) { if (done) return; done = true; clearTimeout(timer); resolve(JSON.stringify(res)); }
      function send(url, headers, body) {
        return realFetch(url, { method: "POST", headers: headers, body: body, signal: ac.signal, cache: "no-store", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" });
      }
      function answer(r) { return r.text().then(function (t) { finish({ ok: true, status: r.status, body: t }); }); }
      if (!me || me.over || !me.pcm) { finish({ ok: false, cancelled: !!(me && me.over) }); return; }
      me.call = { stop: function () { finish({ ok: false, cancelled: true }); ac.abort(); } };
      to = Math.min(to, me.pcm.length); from = Math.max(0, Math.min(from, to));
      send(GOOGLE + "/upload/v1beta/files", {
        "x-goog-api-key": key, "Content-Type": "application/json", "X-Goog-Upload-Protocol": "resumable", "X-Goog-Upload-Command": "start",
        "X-Goog-Upload-Header-Content-Length": String(44 + (to - from) * 2), "X-Goog-Upload-Header-Content-Type": "audio/wav"
      }, JSON.stringify({ file: { display_name: "sound" } })).then(function (r) {
        if (done) return null;
        log("cloud upload:", r.status, (to - from) / L.SAMPLE_RATE, "s");
        if (!r.ok) return answer(r);
        var url = r.headers.get("x-goog-upload-url");
        if (!L.cloudUploadOk(url, GOOGLE)) { log("cloud upload: the address to send to is not Google's, nothing was sent"); finish({ ok: false, odd: true }); return null; }
        // WAV 는 보내기 직전에 만들고 따로 쥐지 않습니다 (25분이면 48MB). 키는 알려 준 주소에 보내지 않습니다
        return send(url, { "X-Goog-Upload-Offset": "0", "X-Goog-Upload-Command": "upload, finalize" }, L.wavPiece(me.pcm, from, to, L.SAMPLE_RATE)).then(function (r2) {
          log("cloud upload done:", r2.status);
          return done ? null : answer(r2);
        });
      }).catch(function (e) {
        if (!done) log("cloud upload failed:", e && e.name || "error");
        finish({ ok: false });
      });
    });
  }

  // ------------------------------------------------------------------ 파이썬에 건네는 다리
  var bridge = {
    log: function (t) { log(String(t)); },
    persist: function () { clearTimeout(syncTimer); syncNow(); },      // 저절로 도는 일이 적은 것은 기다리지 않고 바로: 그사이 다른 탭이 같은 기록을 고치면 한쪽이 사라진다 (바꾸는 요청은 oneByOne 이 줄을 세운다)
    remember: function (key, json) {
      try {
        var v = JSON.parse(String(json));
        if (String(key) !== "ai_inflight") { lsSet(String(key), v); return; }
        if (v) lsSet(slot("ai_inflight"), v); else lsDel(slot("ai_inflight"));
        docsMark(v); if (v) workStart(); else workEnd();     // 글 만들기가 시작되고 끝날 때
      } catch (e) { /* 무시 */ }
    },
    keepAudio: function (rid, keep) {
      var item = pending, me = jobNow;
      pending = null;
      if (me) me.rid = String(rid);
      if (!keep || !item || !item.blob) return;
      var put = audioPut(String(rid), { blob: item.blob, name: item.name || "" }).then(function () { if (me) me.sound = true; return ""; }, function (e) {
        log("keep audio failed:", e);
        trouble.sound = true; trouble.why = L.saveWhy(e); tellTrouble();
        return "받아쓴 글은 저장했지만, 녹음 소리는 " + (trouble.why === "room" ? "저장 공간이 모자라서 " : "") + "보관하지 못했어요.";
      });
      if (jobNow) jobNow.keeping = put;
    },
    // 휴지통에서 기한이 지난 기록을 지웠을 때 (목록을 읽다가 일어나므로 파이썬이 끝난 뒤에 치웁니다)
    trashPurged: function () { setTimeout(reconcileAudio, 0); persistSoon(); },
    // 받아쓰기 일이 (잘 끝났든 아니든) 끝나면 파이썬이 부릅니다: 다시 시작하려고 맡아 둔 것을 치웁니다. 마이크로 녹음한 것이면 잘 끝난 때에만.
    jobEnded: function (status, error) { jobOver(String(status || ""), String(error || "")); workEnd(); },
    // 끝났거나 그만둔 글 만들기의 id: 그 일을 끊긴 것으로 알고 있는 다른 탭이 이어서 만들지 묻지 않게 합니다.
    docsOver: function (json) { lsSet("docs_over", lsList("docs_over").concat(JSON.parse(String(json))).slice(-30)); },
    // 질문에 답을 쓰는 동안: 안내만 띄웁니다. 끊겨도 다시 시작하지 않으므로 ai_inflight 에는 적지 않습니다.
    working: function (on) { if (on) workStart(); else workEnd(); },
    transcribe: transcribe,
    diarize: diarize,
    chat: chat,
    cloud: cloud,
    cloudOpen: cloudOpen,
    cloudUpload: cloudUpload,
    cloudClose: cloudClose
  };

  // ------------------------------------------------------------------ 탭이 잠들어 끊긴 일을 다시 시작하기
  // 크롬은 메모리가 모자라면 뒤에 있는 탭을 재웁니다(내용을 버리고, 다시 누르면 새로 엽니다). 그러면 하던 받아쓰기나
  // 글 만들기가 사라지므로, 시작할 때 표시를 적어 두고 잠들었다 깬 것이면(document.wasDiscarded) 알아서 다시 시작합니다.
  // 탭을 닫았거나 브라우저, PC 가 꺼진 때에는 스스로 시작하지 않습니다: 글 만들기는 화면이 이어서 만들지 묻습니다 (/api/unfinished 의 docs).
  // 표시와 맡아 둔 녹음은 탭마다 제 칸에 둡니다 (slot). 그래서 다른 탭을 새로 열거나 거기서 받아써도 지워지지 않습니다. 받아쓰는 동안에는
  // 칸 이름의 잠금도 쥡니다: '탭 복사'로 연 탭은 sessionStorage 까지 복사되어 번호가 같은데, 잠금이 쥐어져 있으면 새 번호를 씁니다.
  var jobNow = null;             // 지금 도는 받아쓰기 { free: 칸의 잠금을 놓는 함수, slot: 칸의 번호, stored: 녹음을 맡겼는지, live: 마이크로 녹음한 것인지, keeping: 기록에 소리를 딸려 두는 일, take: 아직 치우지 못한, 녹음하는 동안의 조각들 (takeOver) }
  var stashTail = Promise.resolve();      // 맡기기와 치우기는 차례대로 합니다 (맡기는 사이에 일이 끝나도 어긋나지 않게)
  function stashDo(fn) { return stashTail = stashTail.then(fn).catch(function (e) { log("stash for resume failed:", e); }); }
  function slotHold() {
    var l = locksApi(), none = function () { /* 놓을 잠금이 없음 */ };
    if (!l) return Promise.resolve(none);
    return new Promise(function (resolve) {
      l.request(L.SLOT_LOCK + tabId, { ifAvailable: true }, function (lock) {
        if (!lock) { resolve(null); return null; }
        return new Promise(function (res) { resolve(res); });
      }).catch(function () { resolve(none); });
    }).then(function (free) {
      if (free) return free;
      newTabId();
      return slotHold();
    });
  }
  // from: 맡아 둔 녹음(받아쓰지 못한 것)을 다시 받아쓰는 것이면 그 칸의 번호. 소리가 이미 거기 있으므로 그 칸을 이어받습니다
  function stashStart(path, staged, from) {
    var q = path.indexOf("?") >= 0 ? path.slice(path.indexOf("?") + 1) : "";
    var me = jobNow = { free: null, q: q, name: staged.name || "", t: Date.now(), live: L.liveOf(q), blob: staged.blob, slot: "", stored: false, keeping: null, take: "" };
    stashDo(function () {
      if (from) setTabId(from); else if (me.live && !tabId) newTabId();
      return slotHold().then(function (free) {
        me.slot = tabId;
        if (jobNow !== me && !me.live) { free(); return null; }                // 그사이 일이 벌써 끝났습니다
        me.free = free;
        var mark = { q: q, name: me.name, t: me.t, size: me.blob.size }, note = function () { if (jobNow === me) lsSet(me.live ? KEPT + ":" + tabId : slot("job_inflight"), mark); }, at = me.live ? KEPT + ":" + tabId : slot(STASH);
        // 다시 받아쓰기: 소리는 이미 기록과 함께 있으므로 또 맡기지 않고 표시만 적어 둡니다
        if (L.againOf(q)) { note(); return null; }
        return (from && from === tabId && !keptHere(from) ? newAudioGet(at) : Promise.resolve(null)).then(function (has) { return has && has.blob ? null : audioPut(at, { blob: staged.blob, name: mark.name, t: mark.t, q: q }); })
          .then(function () { me.stored = true; keptGone(from); note(); return me.live ? dropWas(tabId) : null; });
      });
    });
  }
  // 받아쓰기가 끝났습니다. 마이크로 녹음한 것이 안 됐거나 멈췄으면(또는 소리를 기록에 딸려 두지 못했으면) 맡아 둔 채로 둡니다
  function jobOver(status, error) {
    var me = jobNow;
    jobNow = null;
    if (me && !me.live) { lsDel(slot("job_inflight")); if (me.free) me.free(); }
    if (me && me.take) stashDo(function () { return takeDrop(me.take); });      // 이제 치웁니다. 난 자리에 아래에서 소리를 맡깁니다
    stashDo(function () {
      return Promise.resolve(me && me.keeping).then(function (lost) {
        if (me && me.live && (status !== "done" || lost)) return keepRec(me, lost || error || "");
        else if (me && me.live) return recDone(me);
        else { lsDel(slot("job_inflight")); return audioDelete(slot(STASH)).then(keptAgain); }
      }).then(function () { if (me && me.free) me.free(); }, function (e) { if (me && me.free) me.free(); throw e; });
    });
  }

  // 잘 받아쓴 마이크 녹음: 기록이 저장소에 정말 들어간 뒤에 맡아 둔 것을 치웁니다. 그 전에 탭이 사라지면 기록도 소리도 없게 됩니다.
  // 아직 들어가지 못했으면(자리가 모자람 등) 칸의 잠금을 쥔 채 기다리고(waiting), 저장되면 치웁니다 (waitOver). 탭이 먼저 사라지면 잠금이 풀려서 받아쓰지 못한 녹음으로 보입니다.
  // 표시의 rid: 그 기록의 id (그 기록이 있으면 보이지 않습니다), at: 소리가 기록의 자리(rid)에 이미 있어서, 맡아 둔 것을 치워 기록이 들어갈 자리를 냈습니다
  var waiting = [];              // { id: 칸, rid, free }
  function recDone(me) {
    var id = me.slot || tabId, mark = lsGet(KEPT + ":" + id, null);
    if (!me.rid) return dropRec(id);
    return stored(me.rid).then(function (ok) {
      if (ok) return dropRec(id);
      log("the record is not stored yet; its recording stays");
      waiting.push({ id: id, rid: me.rid, free: me.free }); me.free = null;
      if (tabId === id) newTabId();
      if (!mark || !lsSet(KEPT + ":" + id, Object.assign(mark, { rid: me.rid }, me.sound ? { at: me.rid } : {})) || !me.sound) return null;
      return audioDelete(KEPT + ":" + id).then(function () { syncNow(); });
    });
  }
  function waitOver() {
    waiting = waiting.filter(function (x) {
      if (!savedNow(x.rid)) return true;
      stashDo(function () { return dropRec(x.id).then(function () { if (x.free) x.free(); }); });
      return false;
    });
  }
  function hasRecord(rid) { return !!(fileMark(rid + ".json") || fileMark(rid + ".trash.json")); }

  // ---- 받아쓰지 못한 녹음 (마이크로 녹음한 것만. 파일로 넣은 것은 사용자에게 파일이 있습니다)
  // 표시(kept:<칸>)에 까닭(failed)을 적고 소리는 그 칸에 그대로 둔 채, 이 탭은 새 칸으로 옮깁니다. 안 된 것마다 칸이 하나씩이고, 잘 받아쓰거나 버리기 전에는
  // 몇 개든 그대로 둡니다. 화면은 GET /api/unfinished 의 recs 로 받아 다시 받아쓰거나(resume) 저장하거나(sound) 버리게(drop) 합니다. 설치판과 같은 주소입니다.
  var TAB_GONE = "받아쓰는 중에 탭이나 브라우저가 닫혔어요.";
  var kept = [];                 // 자리가 모자라 맡기지 못한 녹음들 { id, mark, blob }: 소리나 표시가 이 탭의 메모리에만 있어서 닫을 때 묻습니다. 자리가 나면 맡깁니다 (keptAgain)
  function keptHere(id) { return kept.filter(function (x) { return x.id === id; })[0] || null; }
  function keptGone(id) { kept = kept.filter(function (x) { return x.id !== id; }); }
  function keptMark(id) { return lsGet(KEPT + ":" + id, null) || lsGet("job_inflight:" + id, null); }
  function jobMarks() {
    var ids = {};
    lsKeys().forEach(function (k) { var id = L.slotOf(k, KEPT) || L.slotOf(k, "job_inflight"); if (id) ids[id] = 1; });
    return Object.keys(ids).map(function (id) { return { id: id, mark: keptMark(id) }; }).filter(function (x) { return !keptHere(x.id); }).concat(kept);
  }
  function dropWas(id) { lsDel("job_inflight:" + id); return audioDelete(STASH + ":" + id); }      // 앞의 판의 자리에 있던 것
  function dropRec(id) {
    keptGone(id);
    lsDel(KEPT + ":" + id);
    return dropWas(id).then(function () { return audioDelete(KEPT + ":" + id); }).catch(function (e) { log("old stash not removed:", e); }).then(keptAgain);
  }
  // 앞의 판이 까닭을 적어 둔 것들을 이 판의 자리로. 소리는 한 트랜잭션으로 옮기고, 안 되면 거기 그대로 두고 거기서 읽습니다 (recSound)
  function moveKept() {
    return lsKeys().map(function (k) { return L.slotOf(k, "job_inflight"); }).filter(Boolean).reduce(function (p, id) {
      return p.then(function () {
        var mark = lsGet("job_inflight:" + id, null);
        if (!mark || !L.liveOf(mark.q) || typeof mark.failed !== "string" || !lsSet(KEPT + ":" + id, mark)) return null;
        return moveSoundTo(id, mark).then(function () { lsDel("job_inflight:" + id); log("a recording kept by the build before is moved"); });
      }).catch(function (e) { log("a recording kept by the build before stays where it is:", e && e.name || e); });
    }, Promise.resolve());
  }
  function moveSoundTo(id, mark) {
    return audioTx("readwrite", function (s) {
      var rq = s.get(STASH + ":" + id);
      rq.onsuccess = function () { if (rq.result && rq.result.blob) { s.put(Object.assign({ q: mark.q }, rq.result), KEPT + ":" + id); s.delete(STASH + ":" + id); } };
      return rq;
    });
  }
  // 소리와 표시가 다 저장소에 들어가야 이 탭을 닫아도 남습니다
  function keptPut(x) {
    return audioPut(KEPT + ":" + x.id, { blob: x.blob, name: x.mark.name, t: x.mark.t, q: x.mark.q }).then(function () {
      if (!keptHere(x.id)) return dropRec(x.id);      // 넣는 사이에 버렸습니다
      if (lsSet(KEPT + ":" + x.id, x.mark)) { keptGone(x.id); log("recording kept"); }
    });
  }
  function keptAgain() {
    return kept.reduce(function (p, x) { return p.then(function () { return keptPut(x); }).catch(function (e) { log("recording kept in this tab only:", e && e.name || e); }); }, Promise.resolve());
  }
  function keepRec(me, why) {
    var id = me.slot || "r" + Date.now().toString(36), mark = { q: me.q, name: me.name, t: me.t, size: me.blob ? me.blob.size : me.size, failed: why };
    if (tabId === id) newTabId();
    if (me.stored && lsSet(KEPT + ":" + id, mark)) {
      keptGone(id); log("recording kept");
      return moveSoundTo(id, mark).then(function () { lsDel("job_inflight:" + id); }, function (e) { log("the sound stays where it is:", e && e.name || e); });      // 앞의 판이 시작한 것이면 소리와 표시가 그 판의 자리에 있습니다
    }
    if (!me.blob) return Promise.resolve();       // 소리는 저장소에 있고, 표시는 받아쓰기를 시작할 때의 것이 남아 있습니다
    keptGone(id); kept = kept.concat([{ id: id, mark: mark, blob: me.blob }]);
    return keptAgain();
  }
  function recs() {
    return locksNow().then(function (state) {
      return L.keptList(jobMarks(), state, tabId).filter(function (x) {
        if (!x.mark.rid || !hasRecord(x.mark.rid)) return true;
        stashDo(function () { return dropRec(x.id); });      // 기록은 저장됐고, 표시를 치우기 전에 탭이 닫혔을 뿐입니다
        return false;
      }).map(function (x) {
        return Object.assign({ id: x.id, name: String(x.mark.name || "녹음"), created: (Number(x.mark.t) || 0) / 1000, why: x.mark.failed || TAB_GONE },
          x.mark.size ? { size: x.mark.size } : {}, keptHere(x.id) ? { rest: true } : {},      // size: 크기를 적기 전의 판에서 남은 것에는 없습니다. rest: 아직 이 탭의 메모리에만 있습니다
          !L.byCloud(x.mark.q) ? {} : keyGone() ? { cloud_gone: true } : { cloud: true });      // 다시 받아쓰면 소리가 또 구글로 나가는지 (설치판의 unfinished_cloud 와 같은 뜻)
      });
    });
  }
  function recSound(id) {
    if (keptHere(id)) return Promise.resolve(keptHere(id).blob);
    if ((keptMark(id) || {}).at) return newAudioGet(keptMark(id).at).then(function (it) { return it && it.blob || null; });
    return newAudioGet(KEPT + ":" + id).then(function (it) { return it && it.blob ? it : audioGet(STASH + ":" + id); }).then(function (it) { return it && it.blob || null; });
  }
  // 클라우드 AI로 받아쓰던 것을 다시 할 때: 기기 안에서 하라고 했거나(device) 그사이 키를 지웠으면 기기 안의 방식으로 바꿉니다
  function keyed(q, device) { return L.byCloud(q) && (device || keyGone()) ? L.onDevice(q, L.pickQuality({}, gpu)) : q; }
  // 받아쓰지 못한 녹음에 하는 일. 그런 녹음이 아니면 null (파이썬이 답합니다)
  function recRoute(name, path) {
    var asked = new URLSearchParams(path.split("?")[1] || ""), id = asked.get("id") || "", gone = { error: "맡아 둔 녹음을 찾지 못했어요. 파일을 다시 넣어 주세요." };
    return stashTail.then(recs).then(function (list) {
      if (!list.some(function (x) { return x.id === id; })) return name === "/api/unfinished/sound" ? jsonResponse(404, gone) : null;
      var at = (keptMark(id) || {}).at;
      if (name === "/api/unfinished/drop") return dropRec(id).then(function () { return at ? audioDelete(at) : null; }).then(function () { return jsonResponse(200, { ok: true, jobs: [], recs: list.filter(function (x) { return x.id !== id; }) }); });
      return recSound(id).then(function (blob) {
        if (!blob) return dropRec(id).then(function () { return jsonResponse(404, gone); });
        if (name === "/api/unfinished/sound") return new Response(blob, { status: 200, headers: { "Content-Type": blob.type || "audio/webm" } });
        var x = jobMarks().filter(function (y) { return y.id === id; })[0], q = x && x.mark && x.mark.q || "";
        if (L.folderIn(q) && folderNames().indexOf(L.folderIn(q)) < 0) q = L.withFolder(q, "");      // 그사이 지운 폴더: 폴더 없이 넣습니다
        q = keyed(q, asked.get("device") === "1");
        return route("POST", "/api/start?" + q, blob, "", id);
      }, function (e) {      // 저장소가 잠깐 답하지 않은 것일 수 있습니다: 없는 것으로 알고 치우지 않습니다
        log("kept recording not read:", e);
        return jsonResponse(500, { error: "녹음을 꺼내지 못했어요. 잠시 뒤에 다시 눌러 주세요." });
      });
    });
  }

  // ---- 녹음하는 동안 맡아 두기: 화면이 3초마다(그리고 멈추거나 끝내거나 가려지거나 닫힐 때) 그때까지의 소리를 조각 하나로 보냅니다 (/api/rec/*, 설치판과 같은 주소와 답).
  // 조각마다 따로 저장하고(긴 녹음을 매번 통째로 다시 쓰지 않게), 저장소에 정말 들어간 뒤에(oncomplete) 답합니다. 파이썬은 거치지 않습니다. 모든 탭이 함께 봅니다.
  //   note: 녹음의 번호 → 제목·메모·책갈피와 조각의 수 (lib.js 의 takeNote), part: "번호:차례" → 소리(Blob)
  // 네트워크를 거치지 않으므로 창이 닫힐 때 보낼 수 있는 크기(64KB)에는 걸리지 않습니다. 대신 닫히는 창은 저장소의 답을 받지 못합니다 (takePart 의 last)
  //   takeHave: 이 탭이 잘 적은 것으로 아는 마지막 note
  var TAKES_DB = "sorigul-web-takes", takesDb = null, takeHave = {};
  function openTakes() {
    if (takesDb) return takesDb;
    takesDb = new Promise(function (resolve, reject) {
      var req = window.indexedDB.open(TAKES_DB, 1);
      req.onupgradeneeded = function () { req.result.createObjectStore("note"); req.result.createObjectStore("part"); };
      req.onsuccess = function () { var db = req.result; db.onclose = function () { takesDb = null; }; db.onversionchange = function () { db.close(); takesDb = null; }; resolve(db); };
      req.onerror = function () { takesDb = null; reject(req.error); };
    });
    return takesDb;
  }
  // fn(note, part, out): out 에 담은 것을 트랜잭션이 끝난 뒤에 돌려줍니다
  function takeTx(mode, fn) {
    return openTakes().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = mode === "readwrite" ? db.transaction(["note", "part"], mode, { durability: "strict" }) : db.transaction(["note", "part"], mode), out = {}, why = null;
        tx.oncomplete = function () { resolve(out); };
        tx.onerror = function (ev) { why = why || (ev && ev.target && ev.target.error) || null; };
        tx.onabort = function () { reject(tx.error || why || new Error("take transaction failed")); };
        fn(tx.objectStore("note"), tx.objectStore("part"), out, tx);
      });
    });
  }
  function takePart(asked, blob) {
    var id = asked.get("id") || "", seq = L.takeSeq(asked.get("seq")), size = blob ? blob.size : 0;
    if (!L.takeOk(id) || !seq) return Promise.resolve(jsonResponse(400, { error: "녹음의 번호가 올바르지 않아요." }));
    // 창이 닫히는 중입니다(last): 적어 둔 것을 읽어 보는 사이에 창이 사라지면 쓰기도 없던 일이 됩니다. 이 탭이 바로 앞의 조각까지 잘 적은 것을 알면 읽지 않고 이어 적고, 그 자리에서 끝냅니다(commit)
    var known = asked.get("last") === "1" && size && takeHave[id];
    return takeTx("readwrite", function (note, part, out, tx) {
      if (known && known.parts === seq - 1) {
        out.note = L.takeNote(id, function (k) { return asked.get(k); }, known, Date.now() / 1000);
        out.note.parts = seq; out.note.bytes += size;
        part.put(blob, id + ":" + seq); note.put(out.note, id);
        out.code = 200; out.json = { ok: true, parts: seq, bytes: out.note.bytes };
        if (tx.commit) tx.commit();
        return;
      }
      var rq = note.get(id);
      rq.onsuccess = function () {
        var was = rq.result, have = was ? was.parts : 0, now;
        if (seq > have + 1 || (seq === have + 1 && !size)) { out.code = 409; out.json = { error: "앞의 조각이 없어요.", parts: have }; return; }
        now = seq < have ? was : L.takeNote(id, function (k) { return asked.get(k); }, was, Date.now() / 1000);
        if (seq === have + 1) { now.parts = seq; now.bytes += size; part.put(blob, id + ":" + seq); }
        if (seq >= have) note.put(now, id);
        out.note = now; out.code = 200; out.json = { ok: true, parts: now.parts, bytes: now.bytes };
      };
    }).then(function (out) { if (out.note) takeHave[id] = out.note; return jsonResponse(out.code, out.json); }, function (e) {
      var full = L.saveWhy(e) === "room";
      log("recording part not saved:", e && (e.name + " " + e.message) || e);
      if (!full) takesDb = null;      // 브라우저가 연결을 끊은 것일 수 있습니다: 다음에는 새로 엽니다
      return jsonResponse(507, { error: full ? "저장 공간이 모자라요." : "녹음을 적어 두지 못했어요.", full: full });
    });
  }
  // 이 탭이 지금 받아쓰는 녹음은 끝내지 못한 것이 아닙니다 (takeOver)
  function takesLeft() {
    return takeTx("readonly", function (note, part, out) { out.all = note.getAll(); }).then(function (out) {
      return L.takesView(out.all.result.filter(function (x) { return !(jobNow && jobNow.take === x.id); }), Date.now() / 1000);
    });
  }
  function takeSound(id) {
    return takeTx("readonly", function (note, part, out) {
      var rq = note.get(id);
      out.rqs = [];
      rq.onsuccess = function () { for (var i = 1; rq.result && i <= rq.result.parts; i++) out.rqs.push(part.get(id + ":" + i)); };
    }).then(function (out) {
      var got = [];
      out.rqs.every(function (r) { if (r.result) got.push(r.result); return !!r.result; });
      return got.length ? new Blob(got, { type: "audio/webm" }) : null;
    });
  }
  function takeDrop(id) {
    delete takeHave[id];
    return takeTx("readwrite", function (note, part) {
      var rq = note.get(id);
      rq.onsuccess = function () { for (var i = 1; rq.result && i <= rq.result.parts; i++) part.delete(id + ":" + i); note.delete(id); };
    });
  }
  // 받아쓰기로 넘긴 녹음(used=1)은 넘겨받은 칸에 소리가 들어간 뒤에 치웁니다. 자리가 모자라 거기 넣지 못했으면 받아쓰기가 끝날 때까지 둡니다 (jobOver)
  function takeOver(id) {
    return stashTail.then(function () {
      if (jobNow && jobNow.live && !jobNow.stored) { jobNow.take = id; return null; }
      return takeDrop(id);
    });
  }
  // 받아쓰기를 시작했습니다(/api/start 의 take): 그렇게 적어 두고, 화면이 치우라고 하기 전에 탭이 닫혀도 두 번 묻지 않게 여기서도 치웁니다. 소리를 넘겨받은 뒤에만 지우는 것은 takeOver 와 같습니다
  function handTake(id) {
    if (!L.takeOk(id)) return;
    takeTx("readwrite", function (note) {
      var rq = note.get(id);
      rq.onsuccess = function () { if (rq.result) note.put(Object.assign(rq.result, { sent: true }), id); };
    }).catch(function (e) { log("recording not marked:", e && (e.name + " " + e.message) || e); }).then(function () { return takeOver(id); }).catch(function (e) { log("recording not removed:", e && (e.name + " " + e.message) || e); });
  }
  function takeRoute(method, name, path, body) {
    var asked = new URLSearchParams(path.split("?")[1] || ""), id = asked.get("id") || "", what = method + " " + name.slice(9);
    if (what === "POST part") return takePart(asked, body instanceof Blob ? body : body instanceof ArrayBuffer || ArrayBuffer.isView(body) ? new Blob([body]) : null);
    if (what === "GET left") return takesLeft().then(function (list) { return jsonResponse(200, { recs: list }); });
    if (what === "GET sound") {
      return (L.takeOk(id) ? takeSound(id) : Promise.resolve(null)).then(function (blob) {
        return blob ? new Response(blob, { status: 200, headers: { "Content-Type": "audio/webm" } }) : jsonResponse(404, { error: "맡아 둔 녹음을 찾지 못했어요." });
      });
    }
    if (what !== "POST drop") return Promise.resolve(jsonResponse(404, { error: "not found" }));
    if (!L.takeOk(id)) return Promise.resolve(jsonResponse(400, { error: "녹음의 번호가 올바르지 않아요." }));
    return (asked.get("used") === "1" ? takeOver(id) : takeDrop(id)).then(takesLeft).then(function (list) { return jsonResponse(200, { ok: true, recs: list }); }, function (e) {
      log("recording not removed:", e && (e.name + " " + e.message) || e);
      return jsonResponse(500, { error: "지우지 못했어요. 잠시 뒤에 다시 눌러 주세요." });
    });
  }

  // 닫힌 탭이 남긴 칸을 치웁니다. 재워진 탭은 아직 돌아올 수 있으므로 여섯 시간(RESUME.maxAgeMs)이 지난 것만.
  function sweepSlots(state) {
    var now = Date.now(), at = {}, stay = {}, late = [];
    function over(id, t) { return id !== tabId && L.slotOver(t, now, L.lockHeld(state, L.SLOT_LOCK + id)); }
    lsKeys().forEach(function (k) {
      ["job_inflight", "ai_inflight"].forEach(function (b) {
        if (k !== b && !L.slotOf(k, b)) return;
        var id = L.slotOf(k, b), v = lsGet(k, null), t = v && v.t;
        if (b === "job_inflight") at[id] = t;
        if (b === "job_inflight" && id && v && L.liveOf(v.q)) { if (typeof v.failed === "string" || over(id, t)) late.push({ id: id, mark: v }); }
        else if (over(id, t)) lsDel(k);
      });
    });
    lsKeys().forEach(function (k) { var id = L.slotOf(k, KEPT), v = id && lsGet(k, null); if (v) { stay[id] = 1; if (typeof v.failed !== "string" && over(id, v.t)) lsSet(k, Object.assign(v, { failed: TAB_GONE })); } });
    // 마이크로 녹음한 것은 모두 '받아쓰지 못한 녹음'으로 남깁니다
    late.forEach(function (x) {
      stay[x.id] = 1;
      if (typeof x.mark.failed !== "string") lsSet("job_inflight:" + x.id, Object.assign(x.mark, { failed: TAB_GONE }));
    });
    stashDo(moveKept);
    audioKeys().then(function (keys) {
      (keys || []).map(String).forEach(function (k) {
        if (k !== STASH && !L.slotOf(k, STASH) && !L.slotOf(k, KEPT)) return;
        var id = L.slotOf(k, KEPT) || L.slotOf(k, STASH);
        if (id !== tabId && !stay[id]) newAudioGet(k).then(function (it) {
          if (!over(id, it && it.t || at[id])) return null;
          if (!id || !it || !it.blob || !it.q || !L.liveOf(it.q)) return audioDelete(k);
          lsSet((L.slotOf(k, KEPT) ? KEPT : "job_inflight") + ":" + id, { q: it.q, name: it.name, t: it.t, size: it.blob.size, failed: TAB_GONE }); stashDo(moveKept); return null;      // 표시를 적지 못한 채(저장소가 가득 참) 닫힌 탭의 마이크 녹음: 지우지 않고 보입니다
        }).catch(function () { /* 다음에 */ });
      });
    }).catch(function (e) { log("old stash check failed:", e); });
  }
  function folderNames() {
    var r = call("GET", "/api/folders");
    try { return JSON.parse(new TextDecoder().decode(r.data)).folders || []; } catch (e) { return []; }
  }
  // 폴더 이름을 바꾸면 받아쓰던 일의 표시에 적힌 폴더도 따라갑니다 (어느 탭의 것이든)
  function followFolder(o) {
    lsKeys().forEach(function (k) {
      var v = k === "job_inflight" || L.slotOf(k, "job_inflight") || L.slotOf(k, KEPT) ? lsGet(k, null) : null;
      if (v && typeof v.q === "string" && o && o.from && L.folderIn(v.q) === o.from) lsSet(k, Object.assign(v, { q: L.withFolder(v.q, o.to) }));
    });
  }
  function resumeAfterSleep(state) {      // state: 지금 쥐어진 잠금들 (locksNow)
    var held = L.docsHeldIn(state), resumes = lsGet("resumes", []), slept = document.wasDiscarded === true || SEARCH.get("resume_test") === "1";
    // 탭마다 칸을 두기 전의 판에서 재워진 탭: 그때 함께 쓰던 칸을 이어받습니다
    if (slept && tabFresh) { tabId = ""; try { window.sessionStorage.removeItem("sorigul.web.tab"); } catch (e) { /* 무시 */ } }
    var job = tabId && lsGet(KEPT + ":" + tabId, null) || lsGet(slot("job_inflight"), null), ai = lsGet(slot("ai_inflight"), null);
    if (job && typeof job.failed === "string") { job = null; newTabId(); }      // 이 칸의 녹음은 받아쓰지 못한 것으로 남아 있습니다
    if (L.lockHeld(state, L.SLOT_LOCK + tabId) || (ai && held && held.indexOf(String(ai.rid)) >= 0)) {
      job = ai = null; newTabId();       // 같은 칸을 쓰는 다른 탭이 지금 일하고 있습니다: 그 표시는 그대로 두고 새 칸을 씁니다
    }
    if (!job || !L.liveOf(job.q)) lsDel(slot("job_inflight"));      // 마이크로 녹음한 것의 표시는 아래에서 다시 적을 때까지 그대로 둡니다: 그 사이에 탭이 닫혀도 잃지 않게
    lsDel(slot("ai_inflight"));
    sweepSlots(state);
    var plan = L.resumePlan({ job: job, ai: ai, slept: slept, resumes: resumes, now: Date.now() });
    var closed = function () {        // 이어서 하지 않는 녹음: 마이크로 녹음한 것이면 남겨 두고 묻고, 아니면 치웁니다
      if (tabId && job && L.liveOf(job.q)) keepRec({ slot: tabId, q: job.q, name: job.name, t: Number(job.t) || Date.now(), size: job.size, blob: null, stored: true }, TAB_GONE);
      else audioDelete(slot(STASH)).catch(function () { /* 무시 */ });
      return null;
    };
    if (!plan) return Promise.resolve(closed());
    if (plan.q) plan.q = keyed(plan.q, false);
    var noted = function () {
      lsSet("resumes", (Array.isArray(resumes) ? resumes : []).concat([Date.now()]).slice(-5));
      showBanner("브라우저가 이 탭을 쉬게 해서 끊긴 일을 다시 시작했어요.\n끝날 때까지 이 탭을 화면에 열어 두면 끊기지 않아요.");
      setTimeout(hideBanner, 9000);
    };
    if (plan.do === "docs") {
      audioDelete(slot(STASH)).catch(function () { /* 무시 */ });
      return window.fetch("/api/record?id=" + encodeURIComponent(plan.rid)).then(function (r) { return r.ok ? r.json() : null; }).then(function (rec) {
        var kinds = rec ? L.missingDocs(rec.record || rec, plan.kinds, plan.form, plan.lang, plan.since) : [];
        if (!kinds.length) return null;
        log("resume after sleep: documents", kinds.join(","));
        return window.fetch("/api/ai/start?id=" + encodeURIComponent(plan.rid) + "&kinds=" + encodeURIComponent(kinds.join(",")) +
          (plan.model ? "&model=" + encodeURIComponent(plan.model) : "") + (plan.form ? "&form=" + encodeURIComponent(plan.form) : "") + (plan.lang ? "&doc_lang=" + encodeURIComponent(plan.lang) : ""), { method: "POST" }).then(function (r) { if (r.ok) noted(); return plan; });
      }).catch(function (e) { log("resume (documents) failed:", e); return null; });
    }
    if (L.againOf(plan.q)) {        // 다시 받아쓰다 끊김: 기록은 예전 그대로이고, 소리는 route 가 기록에서 꺼냅니다
      log("resume after sleep: transcribe again");
      return window.fetch("/api/start?" + plan.q, { method: "POST" }).then(function (r) { if (r.ok) noted(); else jobOver("error", ""); return plan; })
        .catch(function (e) { log("resume (again) failed:", e); return null; });
    }
    return (tabId && L.liveOf(plan.q) ? recSound(tabId).then(function (blob) { return { blob: blob }; }) : audioGet(slot(STASH))).then(function (item) {
      if (!item || !item.blob) { lsDel(slot("job_inflight")); lsDel(KEPT + ":" + tabId); return null; }
      log("resume after sleep: transcription");
      if (L.folderIn(plan.q) && folderNames().indexOf(L.folderIn(plan.q)) < 0) plan.q = L.withFolder(plan.q, "");     // 재워진 사이에 지운 폴더: 폴더 없이 넣습니다
      return window.fetch("/api/start?" + plan.q, { method: "POST", body: item.blob }).then(function (r) { if (r.ok) noted(); else closed(); return plan; });
    }).catch(function (e) { log("resume (transcription) failed:", e); return null; });
  }

  // ------------------------------------------------------------------ 바꾸는 요청은 한 탭씩
  // 두 탭이 거의 동시에 바꾸면(둘 다 앞의 사본에 고치면) 파일마다 나중에 고친 쪽만 남습니다 (fileStep). 그래서 바꾸는 요청은 모든 탭이 함께 쓰는 잠금을 쥐고 하나씩 합니다:
  // 저장소를 읽어 오고(fresh), 파이썬이 고치고, 저장소에 다 적은 뒤에 놓습니다. 답은 적기를 기다리지 않고 바로 줍니다. 앞의 탭이 놓지 않으면 2초만 기다리고, 잠금이 없는 브라우저는 예전처럼 합니다.
  // 오래 걸리는 일을 시작하거나 멈추는 요청과 녹음의 조각은 거치지 않습니다: 저마다의 자리가 따로 있습니다.
  var POST_LOCK = "sorigul-web-post", POST_FREE = /^\/api\/(start|reset|cancel|bye|open-results|rec\/.*|unfinished\/.*|cloud\/test|ai\/.*|ask|ask\/all|speakers\/.*|record\/speakers|record\/import|doc\/.*|terms\/.*|refs\/read)$/;
  function oneByOne(name, fn) {
    var l = locksApi();
    if (!l || POST_FREE.test(name)) return fn();
    return new Promise(function (resolve, reject) {
      var ran = false, ac = typeof AbortController === "function" ? new AbortController() : null, timer = setTimeout(function () { if (ac) ac.abort(); }, 2000);
      function go() {
        ran = true; clearTimeout(timer);
        var p = fn();
        p.then(resolve, reject);
        return p.then(function () { return Promise.race([stored(""), new Promise(function (r) { setTimeout(r, 3000); })]); }).catch(function () { /* 답은 이미 줬습니다 */ });
      }
      l.request(POST_LOCK, ac ? { signal: ac.signal } : {}, go).catch(function () { if (!ran) go(); });
    });
  }

  // ------------------------------------------------------------------ 요청 가로채기
  function apiPath(url) {
    url = String(url);
    if (url.indexOf("/api/") === 0) return url;
    try {
      var u = new URL(url, window.location.href);
      if (u.origin === window.location.origin && u.pathname.indexOf("/api/") === 0) return u.pathname + u.search;
    } catch (e) { /* 무시 */ }
    return "";
  }
  function jsonResponse(code, obj) {
    return new Response(JSON.stringify(obj), { status: code, headers: { "Content-Type": "application/json; charset=utf-8" } });
  }
  function call(method, path, bytes, ctype) {
    var r = web.handle(method, path, bytes || EMPTY, ctype || "");
    var a = r.toJs(); r.destroy();
    return { code: a[0], ct: a[1], data: a[2] };
  }
  var WEB_ONLY_NO = /^\/api\/(ai\/(launch|install|install\/cancel|install\/reset|open-download)|speakers\/install(\/cancel|\/reset)?)$/;
  function afterPost(name) {
    if (name === "/api/cancel") { if (run) run.stop(); if (hearing) hearing.stop(); if (spkRun) spkRun.stop(); }
    else if (name === "/api/speakers/cancel") { if (spkRun) spkRun.stop(); }
    else if (name === "/api/ai/cancel") { if (aiCall) aiCall.stop(); }
    else if (name === "/api/record/delete" || name === "/api/trash/empty") reconcileAudio();
    else if (name === "/api/cloud/key" && keyGone()) dropOldKey();
    persistSoon();
  }
  function routeSync(method, path, bytes, ctype) {
    var name = path.split("?")[0];
    if (name === "/api/bye" || name === "/api/open-results") return { code: 200, ct: "application/json; charset=utf-8", data: enc.encode("{}") };
    if (WEB_ONLY_NO.test(name)) return { code: 400, ct: "application/json; charset=utf-8", data: enc.encode(JSON.stringify({ error: "웹판에서는 쓸 수 없는 기능이에요." })) };
    var res = call(method, path, bytes, ctype);
    if (method === "POST") afterPost(name);
    return res;
  }
  function route(method, path, body, ctype, from) {      // from: 맡아 둔 녹음을 다시 받아쓰는 것이면 그 칸의 번호 (recRoute)
    var name = path.split("?")[0], staged = null, bytes, again = method === "POST" && name === "/api/start" ? L.againOf(path) : "";
    if (/^\/api\/rec\//.test(name)) return takeRoute(method, name, path, body);
    if (again) {        // 이미 받아쓴 기록을 다시 받아쓰기: 기록에 딸린 소리를 여기서 꺼내 엔진에 넘깁니다
      bytes = audioGet(again).catch(function (e) { log("kept audio read failed:", e); return null; }).then(function (it) {
        if (it && it.blob) staged = { blob: it.blob, name: it.name || "" };
        return EMPTY;
      });
    } else if (name === "/api/start" && body instanceof Blob) {
      var nameParam = "";
      try { nameParam = new URLSearchParams(path.split("?")[1] || "").get("name") || ""; } catch (e) { /* 무시 */ }
      staged = { blob: body, name: nameParam };
      bytes = Promise.resolve(new Uint8Array([0]));     // 파이썬에는 자리만 잡아 두는 1바이트를 넘깁니다
    } else if (typeof body === "string") bytes = Promise.resolve(enc.encode(body));
    else if (body instanceof Blob) bytes = body.arrayBuffer().then(function (b) { return new Uint8Array(b); });
    else if (body instanceof ArrayBuffer) bytes = Promise.resolve(new Uint8Array(body));
    else if (body && body.buffer instanceof ArrayBuffer) bytes = Promise.resolve(new Uint8Array(body.buffer, body.byteOffset, body.byteLength));
    else bytes = Promise.resolve(EMPTY);
    // '연결 확인'은 구글의 답을 기다려야 해서 파이썬의 다른 함수를 부릅니다
    if (method === "POST" && name === "/api/cloud/test") {
      return Promise.resolve(web.cloud_test()).then(function (t) { var a = JSON.parse(String(t)); return jsonResponse(a[0], a[1]); });
    }
    if (method === "GET" && name === "/api/unfinished") return resumed.then(function () { return unfinishedAll(path); });
    if (/^\/api\/unfinished\/(sound|resume|drop)$/.test(name) && !from) {
      return recRoute(name, path).then(function (res) { return res || route(method, path, body, ctype, "-"); });
    }
    var rid = docsAsked(method, path);
    if (rid && !(docsRun && docsRun.rid === rid)) {
      return docsTake(rid).then(function (me) {
        if (!me) return jsonResponse(409, { error: DOCS_ELSEWHERE });
        var res = routeSync(method, path, EMPTY, ctype);
        if (res.code === 200) docsKeep(me); else me.free();
        return new Response(res.data, { status: res.code, headers: { "Content-Type": res.ct } });
      });
    }
    return bytes.then(function (b) {
      if (again && !staged) {     // 기록은 있는데 브라우저가 소리를 지웠을 때. 없는 기록이면 파이썬의 답(404)을 그대로 돌려줍니다
        var rec = call("GET", "/api/record?id=" + encodeURIComponent(again));
        if (rec.code !== 200) return new Response(rec.data, { status: rec.code, headers: { "Content-Type": rec.ct } });
        return jsonResponse(400, { error: "보관한 녹음을 이 브라우저에서 찾지 못해서 다시 받아쓸 수 없어요. 기록은 그대로예요." });
      }
      var res = routeSync(method, path, b, ctype);
      if (name === "/api/folders/rename" && res.code === 200) { try { followFolder(JSON.parse(new TextDecoder().decode(b))); } catch (e) { log("folder rename not followed:", e); } }
      if (staged && res.code === 200) {
        pending = staged; stashStart(path, staged, from); workStart();
        if (L.liveOf(path)) handTake(new URLSearchParams(path.split("?")[1] || "").get("take"));
      }
      return new Response(res.data, { status: res.code, headers: { "Content-Type": res.ct } });
    });
  }
  function headerOf(init, key) {
    var h = init && init.headers;
    if (!h) return "";
    if (typeof h.get === "function") return h.get(key) || "";
    for (var k in h) if (k.toLowerCase() === key.toLowerCase()) return String(h[k]);
    return "";
  }

  var bootResolve, bootReject;
  var ready = new Promise(function (res, rej) { bootResolve = res; bootReject = rej; });
  ready.catch(function () { /* 알림은 boot 가 띄웁니다 */ });

  window.fetch = function (input, init) {
    var url = typeof input === "string" ? input : (input && input.url) || String(input);
    var path = apiPath(url);
    if (!path) return realFetch(input, init);
    var method = String((init && init.method) || "GET").toUpperCase();
    // 다른 탭이 그사이 바꾼 것을 먼저 읽어 옵니다 (낡은 글을 보이거나 낡은 글에 이어 고치지 않게). 자주 묻는 상태만 빼고
    var name = path.split("?")[0], go = function () {
      return (/^\/api\/(state$|rec\/)/.test(name) ? Promise.resolve() : fresh()).then(function () { return route(method, path, init && init.body, headerOf(init, "Content-Type")); });
    };
    return ready.then(function () { return method === "POST" ? oneByOne(name, go) : go(); });
  };
  // 창을 닫을 때 화면이 보내는 마지막 저장. 파이썬은 바로 답하므로 그 자리에서 처리합니다.
  var realBeacon = navigator.sendBeacon ? navigator.sendBeacon.bind(navigator) : null;
  navigator.sendBeacon = function (url, data) {
    var path = apiPath(url);
    if (!path) return realBeacon ? realBeacon(url, data) : false;
    if (!web) return true;
    try {
      routeSync("POST", path, typeof data === "string" ? enc.encode(data) : EMPTY, typeof data === "string" ? "application/json" : "");
      clearTimeout(syncTimer); syncNow();
    } catch (e) { log("beacon failed:", e); }
    return true;
  };
  document.addEventListener("visibilitychange", function () {
    clearTimeout(syncTimer); syncNow();      // 가려질 때는 저장하고, 다시 보일 때는 다른 탭이 바꾼 것을 읽어 옵니다 (둘 다 '맞추기')
    moveAgain(); lookOld();
  });
  window.addEventListener("beforeunload", function (e) { if (unsaved.length || kept.length) { e.preventDefault(); e.returnValue = ""; } });      // 닫으면 사라질 것이 있습니다

  // ------------------------------------------------------------------ 예전 웹 시험판의 기록 옮기기 (한 번만)
  function migrateOld() {
    if (lsGet("migrated", false)) return Promise.resolve();
    return new Promise(function (resolve) {
      var req;
      try { req = window.indexedDB.open("sorigul-web"); } catch (e) { resolve(); return; }
      req.onerror = function () { resolve(); };
      req.onupgradeneeded = function () { try { req.transaction.abort(); } catch (e) { /* 무시 */ } };
      req.onsuccess = function () {
        var db = req.result, all;
        if (!db.objectStoreNames.contains("records")) { db.close(); lsSet("migrated", true); resolve(); return; }
        try {
          all = db.transaction("records", "readonly").objectStore("records").getAll();
        } catch (e) { db.close(); resolve(); return; }
        all.onerror = function () { db.close(); resolve(); };
        all.onsuccess = function () {
          var list = (all.result || []).slice().sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); }), n = 0, was = lsGet("migrated_ids", {}), ids = {};
          list.forEach(function (r) {
            var key = (r.createdAt || 0) + " " + (r.title || r.fileName || "");
            if (was[key] && hasRecord(was[key])) { ids[key] = was[key]; return; }      // 지난번에 옮겨서 저장까지 한 것
            try {
              var id = web.import_record(JSON.stringify({
                title: r.title || r.fileName || "녹음", created: (r.createdAt || 0) / 1000, duration: r.duration || 0,
                segments: r.segments || [], lang: r.language || "ko", has_audio: false
              }));
              if (String(id)) { n++; ids[key] = String(id); }
            } catch (e) { log("old record skipped:", e); }
          });
          db.close();
          // 다 옮겼다는 표시는 저장소에 들어간 뒤에: 그 전에 탭이 닫히거나 자리가 모자라면 다음에 다시 옮깁니다
          if (n) { log("moved", n, "old records"); lsSet("migrated_ids", ids); }
          (n ? syncNow() : Promise.resolve(true)).then(function (ok) { if (ok) { lsSet("migrated", true); lsDel("migrated_ids"); } });
          resolve();
        };
      };
    });
  }

  // ------------------------------------------------------------------ 시험용: 주소로 시험 녹음 받아쓰기 (?sample=1 또는 2)
  function runSample() {
    var which = SEARCH.get("sample");
    if (which !== "1" && which !== "2") return;
    var file = which === "1" ? "sample-en.wav" : "sample-long.flac";
    realFetch("test/" + file).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.blob();
    }).then(function (blob) {
      var q = "name=" + encodeURIComponent(file) + "&lang=" + encodeURIComponent(SEARCH.get("lang") || "en") +
        "&quality=" + encodeURIComponent(SEARCH.get("q") || "fast") + "&folder=&vocab=0&auto=" + encodeURIComponent(SEARCH.get("auto") || "none") +
        (SEARCH.get("spk") ? "&speakers=" + encodeURIComponent(SEARCH.get("spk")) : "");
      return window.fetch("/api/start?" + q, { method: "POST", body: blob });
    }).then(function (r) { log("sample start:", r.status); }).catch(function (e) { log("sample failed:", e); });
  }

  // ------------------------------------------------------------------ 시작
  function fetchText(url) {
    return realFetch(url + "?v=" + V, { cache: "no-cache" }).then(function (r) {
      if (!r.ok) throw new Error(url + " HTTP " + r.status);
      return r.text();
    });
  }
  // 파이썬을 돌리는 부품을 받아 온다. 받아 오는 곳이 잠깐 닿지 않아도(막 켠 기기, 끊겼다 붙는 인터넷) 한 번의 실패로 멈추지 않고,
  // 쉬었다가 몇 번 다시 받아 본다. 다시 받을 때는 주소에 꼬리를 붙인다: 브라우저가 실패한 모듈 주소를 기억해 두고 다시 받지 않는 일이 있다.
  // 인터넷과 상관없는 실패(브라우저가 못 돌리는 것 등)는 기다리지 않고 바로 알린다.
  var PULL_WAITS = [2000, 4000, 8000, 16000, 30000];
  function pullPyodide(again) {
    return import(PYODIDE_URL + "pyodide.mjs" + (again ? "?again=" + again : ""));
  }
  function loadRuntime() {
    var again = 0;
    function go() {
      return Promise.resolve(again).then(pullPyodide).then(function (mod) {
        return mod.loadPyodide({ indexURL: PYODIDE_URL });
      }).catch(function (e) {
        var why = String(e && e.message || e);
        if (again >= PULL_WAITS.length || !/fetch|network|load failed|import/i.test(why)) throw e;
        log("the runtime did not come (" + why + "), asking again in", PULL_WAITS[again], "ms");
        showBanner("소리글을 준비하는 중…\n인터넷에서 받아 오지 못해 다시 받아 보고 있어요.");
        return new Promise(function (r) { setTimeout(r, PULL_WAITS[again++]); }).then(go);
      });
    }
    return go().then(function (p) {
      if (again) showBanner("소리글을 준비하는 중…\n처음 열 때는 조금 걸려요.");
      return p;
    });
  }
  function boot() {
    var stage = "gpu";
    showBanner("소리글을 준비하는 중…\n처음 열 때는 조금 걸려요.");
    return detectGpu().then(function (g) {
      gpu = g; log("gpu:", JSON.stringify(g));
      stage = "pyodide";
      return loadRuntime();
    }).then(function (p) {
      py = p;
      stage = "storage";
      py.FS.mkdirTree("/sorigul/app");
      py.FS.mkdirTree(REC_MOUNT);
      listenTabs(); listenBuilds();
      return loadFiles();
    }).then(function () {
      stage = "app";
      return Promise.all([fetchText("app/sorigul.py"), fetchText("sorigul_web.py")]);
    }).then(function (src) {
      py.FS.writeFile("/sorigul/app/sorigul.py", src[0]);
      py.FS.writeFile("/sorigul/app/sorigul_web.py", src[1]);
      py.runPython('import sys; sys.path.insert(0, "/sorigul/app"); import sorigul, sorigul_web');
      web = py.pyimport("sorigul_web");
      var version = String(web.install(bridge));
      var flags = lsGet("models", {}), models = {}, mb = {};
      ["accurate", "fast", "cohere"].forEach(function (k) {
        var plan = planFor(k);
        if (!plan) return;
        models[k] = !!flags[modelKey(plan)];
        mb[k] = plan.sizeMB;
      });
      web.configure(JSON.stringify({
        models: models, model_mb: mb, ai_ok: true, ai_models: lsGet("ai_models", []),
        ai_choices: gpu.ok && gpu.f16 ? AI_CHOICES_GPU : gpu.ok ? AI_CHOICES_GPU.filter(function (c) { return c.tag === "gemma-3-1b"; }) : AI_CHOICES_CPU
      }));
      log("소리글", version, "web backend ready");
      stage = "old";
      return migrateOld();
    }).then(locksNow).then(function (state) {
      try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* 무시 */ }
      bootResolve();
      hideBanner();
      runSample();
      try { resumed = resumeAfterSleep(state); } catch (e) { log("resume check failed:", e); }
      if (lsGet("old_key", 0) && keyGone()) dropOldKey();
      lookOld(); moveSounds();
    }).catch(function (e) {
      log("boot failed at", stage + ":", e && (e.stack || e.message) || e);
      showBanner(stage === "pyodide" || stage === "app"
        ? "소리글을 시작하지 못했어요.\n인터넷 연결을 확인하고 이 페이지를 새로 고쳐 주세요."
        : "소리글을 시작하지 못했어요.\n브라우저를 최신으로 바꾸거나, 사생활 보호 창이 아닌 보통 창에서 열어 주세요.", true);
      bootReject(e);
    });
  }

  window.SORIGUL_WEB = {
    version: V,
    audioUrl: audioUrl,
    sound: function (id) { return audioGet(String(id)); },
    stored: stored,                                        // 정말 저장됐는지 (화면의 '저장됨')
    notices: function () { var out = {}; Object.keys(notices).forEach(function (k) { out[k] = notices[k].text; }); return out; },
    closeNotice: closeNotice,
    gpu: function () { return gpu; },
    // 새 받아쓰기 창이 처음 골라 둘 엔진 (그래픽 가속이 있으면 Cohere). 화면(build.py 가 바꿔 끼운 곳)이 부릅니다.
    pickQuality: function (opts, cloud) { return L.pickQuality(opts, gpu, cloud); },
    qualitySet: L.QUALITY_SET,
    logs: function () { return logs.slice(); },
    ready: ready
  };
  boot();
})();
