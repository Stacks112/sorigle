// 소리글 웹판 — 브라우저 안의 뒷부분
// 설치판 화면(index.html)은 "/api/..." 로 뒷부분에 말을 겁니다. 웹판에는 서버가 없으므로, 이 파일이 그 요청을 가로채
// 브라우저 안에서 도는 파이썬(Pyodide)에 넘깁니다. 파이썬은 설치판의 sorigul.py 그대로이고, sorigul_web.py 가
// 웹과 맞지 않는 곳(스레드, 받아쓰기 엔진, Ollama)만 바꿔 끼웁니다.
// 받아쓰기·말한 사람 나누기·AI 글 만들기는 일꾼(worker.js, spk-worker.js, ai-worker.js)이 이 브라우저 안에서 돌립니다.
// 녹음과 글은 어디로도 보내지 않습니다. 다만 사용자가 본인의 구글 키를 넣고 '클라우드 AI'를 고른 때에는 받아쓴 글을
// 구글(generativelanguage.googleapis.com)로 보냅니다 (아래 cloud). 기록은 이 브라우저의 저장소(IndexedDB)에 남습니다.
// 탭을 여러 개 열면 탭마다 파이썬과 그 파일이 따로 있습니다. 저장소와 맞추는 규칙은 아래 '기록 파일을 저장소와 맞추기'.
(function () {
  "use strict";
  var V = "20261226e";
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
  function lsSet(key, value) {
    try { window.localStorage.setItem("sorigul.web." + key, JSON.stringify(value)); } catch (e) { /* 무시 */ }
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
  function newTabId() {
    tabId = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    try { window.sessionStorage.setItem("sorigul.web.tab", tabId); } catch (e) { /* 무시 */ }
  }
  try {
    tabId = window.sessionStorage.getItem("sorigul.web.tab") || "";
    if (!tabId) { tabFresh = true; newTabId(); }
  } catch (e) { tabId = ""; }
  function slot(key) { return tabId ? key + ":" + tabId : key; }

  // 녹음 소리는 파이썬 쪽이 아니라 따로 둡니다 (큰 파일을 통째로 메모리에 두지 않으려고).
  var audioDb = null;
  function openAudioDb() {
    if (audioDb) return audioDb;
    audioDb = new Promise(function (resolve, reject) {
      var req = window.indexedDB.open("sorigul-web-audio", 1);
      req.onupgradeneeded = function () { req.result.createObjectStore("audio"); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
    return audioDb;
  }
  function audioTx(mode, fn) {
    return openAudioDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction("audio", mode), out;
        try { out = fn(tx.objectStore("audio")); } catch (e) { reject(e); return; }
        tx.oncomplete = function () { resolve(out && out.result); };
        tx.onerror = tx.onabort = function () { reject(tx.error); };
      });
    });
  }
  function audioPut(id, item) { return audioTx("readwrite", function (s) { return s.put(item, id); }); }
  function audioGet(id) { return audioTx("readonly", function (s) { return s.get(id); }); }
  function audioKeys() { return audioTx("readonly", function (s) { return s.getAllKeys(); }); }
  function audioDelete(id) { return audioTx("readwrite", function (s) { return s.delete(id); }); }
  var STASH = "__inflight__";      // 받아쓰는 동안만 따로 맡아 두는 녹음 (탭이 잠들었다 깨면 여기서 다시 시작). 탭마다 제 칸: slot(STASH)
  // 기록을 아주 지우면 그 녹음도 지웁니다 (휴지통에 있는 동안에는 남겨 둡니다). 다른 탭이 만든 기록을 모르고 지우지 않게 먼저 저장소와 맞추고,
  // 저장소를 못 읽었을 때는 아무것도 지우지 않습니다.
  function reconcileAudio() {
    syncNow().then(function (ok) {
      if (!ok) return null;
      var keep = JSON.parse(String(web.audio_ids()));
      return audioKeys().then(function (keys) {
        (keys || []).map(String).forEach(function (k) {
          if (keep.indexOf(k) < 0 && L.soundOver(k, base, Date.now())) { audioDelete(k); dropUrl(k); }
        });
      });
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
  //   meta: 파일 이름 → { rev: 판 번호, t: 고친 때(ms), size } 또는 { rev, t: 지운 때, gone: true }, 그리고 "#" → { rev: 마지막으로 쓴 때마다 1씩 }
  //   data: 파일 이름 → 내용(Uint8Array)
  // 이 탭은 마지막으로 맞춘 판(base)을 기억하고, 저장할 때마다 저장소의 지금 판과 견줘 파일마다 할 일을 정합니다 (lib.js 의 filePlan).
  // 견주기와 쓰기를 한 트랜잭션 안에서 하므로, 두 탭이 동시에 저장해도 한쪽이 다른 쪽의 새 글을 모르고 덮는 일이 없습니다.
  var FILES_DB = "sorigul-web-files";
  var filesDb = null, base = {}, seenRev = -1, filesOn = false;
  var syncRun = null, syncAgain = false, syncWrite = false, syncTimer = null, retryTimer = null;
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
  /** 저장소와 한 번 맞춥니다. */
  function syncOnce() {
    var write = syncWrite || L.filesDirty(base, scanFiles()), got = [], put = {}, last = 0;
    syncWrite = false;
    return openFiles().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = write ? db.transaction(["meta", "data"], "readwrite", { durability: "strict" }) : db.transaction(["meta", "data"], "readonly");
        var meta = tx.objectStore("meta"), data = tx.objectStore("data"), names = null, all, keys = meta.getAllKeys();
        keys.onsuccess = function () { names = keys.result.map(String); };
        all = meta.getAll();
        all.onsuccess = function () {
          var store = {}, local = scanFiles(), plan;
          names.forEach(function (n, i) { if (n === "#") last = all.result[i].rev; else store[n] = all.result[i]; });
          plan = L.filePlan(base, store, local);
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
            else if (!write) syncAgain = syncWrite = true;                    // 읽기로 연 사이에 바뀌었거나 저장소가 잃어버린 파일은 다음 번에 씁니다
            else if (x.step === "put") {
              data.put(py.FS.readFile(filePath(n)), n); meta.put({ rev: rev, t: local[n].t, size: local[n].size }, n);
              put[n] = { rev: rev, mark: local[n] };
            } else if (x.step === "tomb") {
              data.delete(n); meta.put({ rev: rev, t: Date.now(), gone: true }, n);
              put[n] = { rev: rev, gone: true };
            }
          });
          if (Object.keys(put).length) meta.put({ rev: ++last }, "#");
        };
        tx.oncomplete = function () { resolve(); };
        tx.onerror = tx.onabort = function () { reject(tx.error || new Error("storage transaction failed")); };
      });
    }).then(function () {
      seenRev = last;
      Object.keys(put).forEach(function (n) { base[n] = put[n]; });
      if (Object.keys(put).length) announce();
      if (got.length) filesChanged(got);
      return true;
    });
  }
  /** 지금 저장소와 맞춥니다. 맞추는 중이면 끝난 뒤 한 번 더. 잘 됐으면 true, 저장소가 거절하면 false (바뀐 파일은 다음에 다시 저장). */
  function syncNow() {
    if (!py || !filesOn) return Promise.resolve(false);
    if (syncRun) { syncAgain = true; return syncRun; }
    clearTimeout(retryTimer);
    function round() {
      syncAgain = false;
      return syncOnce().then(function (ok) { return syncAgain ? round() : ok; });
    }
    syncRun = round().catch(function (e) {
      log("save to browser storage failed:", e && (e.name + " " + e.message) || e);
      retryTimer = setTimeout(syncNow, 15000);
      return false;
    }).then(function (ok) { syncRun = null; return syncAgain ? syncNow() : ok; });      // 막 끝나는 사이에 부른 것도 놓치지 않게
    return syncRun;
  }
  function persistSoon() { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 100); }

  // 다른 탭에 '저장했다'고 알리고, 알림을 받으면 읽어 옵니다. BroadcastChannel 이 없으면 localStorage 의 storage 이벤트로 알립니다.
  // 알림을 놓쳐도 됩니다: 탭이 다시 보일 때, 그리고 화면의 요청을 처리하기 전마다(fresh) 저장소를 봅니다.
  var channel = null;
  function announce() {
    if (channel) { try { channel.postMessage({ saved: 1 }); return; } catch (e) { /* 아래로 */ } }
    lsSet("files_saved", Date.now() + Math.random());
  }
  function listenTabs() {
    try {
      if (typeof window.BroadcastChannel === "function") { channel = new window.BroadcastChannel(FILES_DB); channel.onmessage = function () { syncNow(); }; }
    } catch (e) { channel = null; }
    try {
      window.addEventListener("storage", function (e) { if (e.key === "sorigul.web.files_saved") syncNow(); });
      window.addEventListener("pageshow", function (e) { if (e.persisted) syncNow(); });
    } catch (e) { /* 무시 */ }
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

  // 처음 열 때: 저장소의 파일을 모두 읽어 놓고, 예전 모양(IDBFS)으로 저장된 것이 남아 있으면 옮깁니다.
  function loadFiles() {
    return openFiles().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(["meta", "data"], "readonly"), meta = tx.objectStore("meta"), data = tx.objectStore("data"), keys = meta.getAllKeys(), all = meta.getAll();
        all.onsuccess = function () {
          seenRev = 0;
          keys.result.map(String).forEach(function (n, i) {
            var s = all.result[i];
            if (n === "#") { seenRev = s.rev; return; }
            if (s.gone) { base[n] = { rev: s.rev, t: s.t, gone: true }; return; }
            var rq = data.get(n);
            rq.onsuccess = function () { placeFile(n, rq.result || EMPTY, s.t); base[n] = { rev: s.rev, t: s.t, mark: fileMark(n) }; };
          });
        };
        tx.oncomplete = function () { resolve(); };
        tx.onerror = tx.onabort = function () { reject(tx.error); };
      });
    }).then(moveLegacy).then(function () { filesOn = true; return syncNow(); });
  }
  // 예전 저장 모양: 이름이 REC_MOUNT 인 데이터베이스의 FILE_DATA 에 전체 경로 → { timestamp, mode, contents }.
  // 옮길 것은 이 탭의 파일로 놓기만 하고, 저장은 보통의 맞추기(syncNow)가 합니다. 예전 것은 새 저장소에 들어간 것을 다음에 열 때
  // 눈으로 확인한 뒤에야 지웁니다. 예전 판으로 열어 둔 탭이 그 뒤에 예전 자리에 쓴 것도, 더 새 것이면 다음에 열 때 옮겨집니다.
  function moveLegacy() {
    return new Promise(function (resolve, reject) {
      var req = window.indexedDB.open(REC_MOUNT), none = false;
      req.onupgradeneeded = function () { none = true; req.transaction.abort(); };      // 예전 것이 없습니다: 만들지 않습니다
      req.onerror = function () { if (none) resolve(); else reject(req.error); };
      req.onsuccess = function () {
        var db = req.result, tx, files, keys, all, took = 0, done = [];
        if (!db.objectStoreNames.contains("FILE_DATA")) { db.close(); resolve(); return; }
        tx = db.transaction("FILE_DATA", "readonly"); files = tx.objectStore("FILE_DATA");
        keys = files.getAllKeys(); all = files.getAll();
        tx.onerror = tx.onabort = function () { db.close(); reject(tx.error); };
        tx.oncomplete = function () {
          keys.result.map(String).forEach(function (key, i) {
            var name = key.slice(REC_MOUNT.length + 1), e = all.result[i], t = e && e.timestamp ? new Date(e.timestamp).getTime() : 0;
            if (key.indexOf(REC_MOUNT + "/") !== 0 || name.indexOf("/") >= 0 || !e || !e.contents) return;      // 폴더 자리 같은 것
            if (/\.tmp$/.test(name) || L.legacyStep(name, base[name], t) === "done") { done.push([key, t]); return; }
            placeFile(name, new Uint8Array(e.contents), t); took++;
          });
          if (took) log("moved", took, "files from the old storage");
          resolve();
          if (!done.length) { db.close(); return; }
          var del = db.transaction("FILE_DATA", "readwrite"), st = del.objectStore("FILE_DATA");
          done.forEach(function (x) {
            var rq = st.get(x[0]);
            rq.onsuccess = function () { if (rq.result && new Date(rq.result.timestamp).getTime() === x[1]) st.delete(x[0]); };
          });
          del.oncomplete = del.onabort = function () { db.close(); };
        };
      };
    });
  }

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
              cb("segments", doneSamples / total, 0, JSON.stringify(kept.map(function (s) { return { start: s.start, end: s.end, text: s.text }; })));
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
  function cloud(method, path, key, body, stream, cb) {
    method = String(method); path = String(path); key = String(key); body = String(body || "");
    return new Promise(function (resolve) {
      var done = false, ac = new AbortController(), unbusy = holdBusy(), idle = null, me = { stop: null };
      function finish(res) {
        if (done) return;
        done = true;
        clearTimeout(idle); unbusy();
        if (aiCall === me) aiCall = null;
        resolve(JSON.stringify(res));
      }
      function alive() { clearTimeout(idle); idle = setTimeout(function () { finish({ ok: false }); ac.abort(); }, method === "POST" ? CLOUD_IDLE_MS : 30000); }
      me.stop = function () { finish({ ok: false, cancelled: true }); ac.abort(); };
      if (method === "POST") aiCall = me;
      if (!L.cloudPathOk(path)) { finish({ ok: false }); return; }
      var headers = { "x-goog-api-key": key };
      if (body) headers["Content-Type"] = "application/json";
      alive();
      realFetch(L.cloudBase(window.location, SEARCH.get("cloud_base")) + path, {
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

  // ------------------------------------------------------------------ 파이썬에 건네는 다리
  var bridge = {
    log: function (t) { log(String(t)); },
    persist: function () { persistSoon(); },
    remember: function (key, json) {
      try {
        var v = JSON.parse(String(json));
        if (String(key) !== "ai_inflight") { lsSet(String(key), v); return; }
        if (v) lsSet(slot("ai_inflight"), v); else lsDel(slot("ai_inflight"));
        docsMark(v); if (v) workStart(); else workEnd();     // 글 만들기가 시작되고 끝날 때
      } catch (e) { /* 무시 */ }
    },
    keepAudio: function (rid, keep) {
      var item = pending;
      pending = null;
      if (!keep || !item || !item.blob) return;
      audioPut(String(rid), { blob: item.blob, name: item.name || "" }).catch(function (e) { log("keep audio failed:", e); });
    },
    // 휴지통에서 기한이 지난 기록을 지웠을 때 (목록을 읽다가 일어나므로 파이썬이 끝난 뒤에 치웁니다)
    trashPurged: function () { setTimeout(reconcileAudio, 0); persistSoon(); },
    // 받아쓰기 일이 (잘 끝났든 아니든) 끝나면 파이썬이 부릅니다: 다시 시작하려고 맡아 둔 것을 치웁니다.
    jobEnded: function () { clearStash(); workEnd(); },
    // 끝났거나 그만둔 글 만들기의 id: 그 일을 끊긴 것으로 알고 있는 다른 탭이 이어서 만들지 묻지 않게 합니다.
    docsOver: function (json) { lsSet("docs_over", lsList("docs_over").concat(JSON.parse(String(json))).slice(-30)); },
    // 질문에 답을 쓰는 동안: 안내만 띄웁니다. 끊겨도 다시 시작하지 않으므로 ai_inflight 에는 적지 않습니다.
    working: function (on) { if (on) workStart(); else workEnd(); },
    transcribe: transcribe,
    diarize: diarize,
    chat: chat,
    cloud: cloud
  };

  // ------------------------------------------------------------------ 탭이 잠들어 끊긴 일을 다시 시작하기
  // 크롬은 메모리가 모자라면 뒤에 있는 탭을 재웁니다(내용을 버리고, 다시 누르면 새로 엽니다). 그러면 하던 받아쓰기나
  // 글 만들기가 사라지므로, 시작할 때 표시를 적어 두고 잠들었다 깬 것이면(document.wasDiscarded) 알아서 다시 시작합니다.
  // 탭을 닫았거나 브라우저, PC 가 꺼진 때에는 스스로 시작하지 않습니다: 글 만들기는 화면이 이어서 만들지 묻습니다 (/api/unfinished 의 docs).
  // 표시와 맡아 둔 녹음은 탭마다 제 칸에 둡니다 (slot). 그래서 다른 탭을 새로 열거나 거기서 받아써도 지워지지 않습니다. 받아쓰는 동안에는
  // 칸 이름의 잠금도 쥡니다: '탭 복사'로 연 탭은 sessionStorage 까지 복사되어 번호가 같은데, 잠금이 쥐어져 있으면 새 번호를 씁니다.
  var jobNow = null;             // 지금 도는 받아쓰기 { free: 칸의 잠금을 놓는 함수 }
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
  function clearStash() {
    if (jobNow && jobNow.free) jobNow.free();
    jobNow = null;
    lsDel(slot("job_inflight"));
    audioDelete(slot(STASH)).catch(function () { /* 무시 */ });
  }
  function stashStart(path, staged) {
    var q = path.indexOf("?") >= 0 ? path.slice(path.indexOf("?") + 1) : "", me = jobNow = { free: null };
    slotHold().then(function (free) {
      if (jobNow !== me) { free(); return null; }                // 그사이 일이 벌써 끝났습니다
      me.free = free;
      var mark = { q: q, name: staged.name || "", t: Date.now() };
      // 다시 받아쓰기: 소리는 이미 기록과 함께 있으므로 또 맡기지 않고 표시만 적어 둡니다
      if (L.againOf(q)) { lsSet(slot("job_inflight"), mark); return null; }
      return audioPut(slot(STASH), { blob: staged.blob, name: mark.name, t: mark.t }).then(function () {
        if (jobNow === me) lsSet(slot("job_inflight"), mark);
        else if (!jobNow) audioDelete(slot(STASH)).catch(function () { /* 무시 */ });      // 맡기는 사이에 일이 끝났으면 바로 치움
      });
    }).catch(function (e) { log("stash for resume failed:", e); });
  }
  // 닫힌 탭이 남긴 칸을 치웁니다. 재워진 탭은 아직 돌아올 수 있으므로 여섯 시간(RESUME.maxAgeMs)이 지난 것만.
  function sweepSlots(state) {
    var now = Date.now(), at = {};
    function over(id, t) { return id !== tabId && L.slotOver(t, now, L.lockHeld(state, L.SLOT_LOCK + id)); }
    lsKeys().forEach(function (k) {
      ["job_inflight", "ai_inflight"].forEach(function (b) {
        if (k !== b && !L.slotOf(k, b)) return;
        var id = L.slotOf(k, b), v = lsGet(k, null), t = v && v.t;
        if (b === "job_inflight") at[id] = t;
        if (over(id, t)) lsDel(k);
      });
    });
    audioKeys().then(function (keys) {
      (keys || []).map(String).forEach(function (k) {
        if (k !== STASH && !L.slotOf(k, STASH)) return;
        var id = L.slotOf(k, STASH);
        if (id !== tabId) audioGet(k).then(function (it) { if (over(id, it && it.t || at[id])) audioDelete(k); }).catch(function () { /* 다음에 */ });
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
      var v = k === "job_inflight" || L.slotOf(k, "job_inflight") ? lsGet(k, null) : null;
      if (v && typeof v.q === "string" && o && o.from && L.folderIn(v.q) === o.from) lsSet(k, Object.assign(v, { q: L.withFolder(v.q, o.to) }));
    });
  }
  function resumeAfterSleep(state) {      // state: 지금 쥐어진 잠금들 (locksNow)
    var held = L.docsHeldIn(state), resumes = lsGet("resumes", []), slept = document.wasDiscarded === true || SEARCH.get("resume_test") === "1";
    // 탭마다 칸을 두기 전의 판에서 재워진 탭: 그때 함께 쓰던 칸을 이어받습니다
    if (slept && tabFresh) { tabId = ""; try { window.sessionStorage.removeItem("sorigul.web.tab"); } catch (e) { /* 무시 */ } }
    var job = lsGet(slot("job_inflight"), null), ai = lsGet(slot("ai_inflight"), null);
    if (L.lockHeld(state, L.SLOT_LOCK + tabId) || (ai && held && held.indexOf(String(ai.rid)) >= 0)) {
      job = ai = null; newTabId();       // 같은 칸을 쓰는 다른 탭이 지금 일하고 있습니다: 그 표시는 그대로 두고 새 칸을 씁니다
    }
    lsDel(slot("job_inflight")); lsDel(slot("ai_inflight"));
    sweepSlots(state);
    var plan = L.resumePlan({ job: job, ai: ai, slept: slept, resumes: resumes, now: Date.now() });
    if (!plan) { audioDelete(slot(STASH)).catch(function () { /* 무시 */ }); return Promise.resolve(null); }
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
      return window.fetch("/api/start?" + plan.q, { method: "POST" }).then(function (r) { if (r.ok) noted(); else clearStash(); return plan; })
        .catch(function (e) { log("resume (again) failed:", e); return null; });
    }
    return audioGet(slot(STASH)).then(function (item) {
      if (!item || !item.blob) return null;
      log("resume after sleep: transcription");
      if (L.folderIn(plan.q) && folderNames().indexOf(L.folderIn(plan.q)) < 0) plan.q = L.withFolder(plan.q, "");     // 재워진 사이에 지운 폴더: 폴더 없이 넣습니다
      return window.fetch("/api/start?" + plan.q, { method: "POST", body: item.blob }).then(function (r) { if (r.ok) noted(); else clearStash(); return plan; });
    }).catch(function (e) { log("resume (transcription) failed:", e); return null; });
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
    if (name === "/api/cancel") { if (run) run.stop(); if (spkRun) spkRun.stop(); }
    else if (name === "/api/speakers/cancel") { if (spkRun) spkRun.stop(); }
    else if (name === "/api/ai/cancel") { if (aiCall) aiCall.stop(); }
    else if (name === "/api/record/delete" || name === "/api/trash/empty") reconcileAudio();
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
  function route(method, path, body, ctype) {
    var name = path.split("?")[0], staged = null, bytes, again = method === "POST" && name === "/api/start" ? L.againOf(path) : "";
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
    if (method === "GET" && name === "/api/unfinished") return resumed.then(function () { return unfinishedHere(path); });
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
      if (staged && res.code === 200) { pending = staged; stashStart(path, staged); workStart(); }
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
    return ready.then(function () { return path.split("?")[0] === "/api/state" ? null : fresh(); })
      .then(function () { return route(method, path, init && init.body, headerOf(init, "Content-Type")); });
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
  });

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
          var list = (all.result || []).slice().sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); }), n = 0;
          list.forEach(function (r) {
            try {
              var id = web.import_record(JSON.stringify({
                title: r.title || r.fileName || "녹음", created: (r.createdAt || 0) / 1000, duration: r.duration || 0,
                segments: r.segments || [], lang: r.language || "ko", has_audio: false
              }));
              if (String(id)) n++;
            } catch (e) { log("old record skipped:", e); }
          });
          db.close();
          lsSet("migrated", true);
          if (n) { log("moved", n, "old records"); syncNow(); }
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
  function boot() {
    var stage = "gpu";
    showBanner("소리글을 준비하는 중…\n처음 열 때는 조금 걸려요.");
    return detectGpu().then(function (g) {
      gpu = g; log("gpu:", JSON.stringify(g));
      stage = "pyodide";
      return import(PYODIDE_URL + "pyodide.mjs");
    }).then(function (mod) {
      return mod.loadPyodide({ indexURL: PYODIDE_URL });
    }).then(function (p) {
      py = p;
      stage = "storage";
      py.FS.mkdirTree("/sorigul/app");
      py.FS.mkdirTree(REC_MOUNT);
      listenTabs();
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
    gpu: function () { return gpu; },
    // 새 받아쓰기 창이 처음 골라 둘 엔진 (그래픽 가속이 있으면 Cohere). 화면(build.py 가 바꿔 끼운 곳)이 부릅니다.
    pickQuality: function (opts) { return L.pickQuality(opts, gpu); },
    qualitySet: L.QUALITY_SET,
    logs: function () { return logs.slice(); },
    ready: ready
  };
  boot();
})();
