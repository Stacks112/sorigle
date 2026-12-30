// 웹판이 화면 위쪽에 띄우는 알림의 시험 (jsdom + 진짜 web/backend.js·lib.js + 흉내 낸 IndexedDB web/test/fake-idb.js): 저장하지 못했을 때, 예전 페이지가 열려 있었을 때.
// 파이썬(Pyodide)은 파일 몇 개를 적는 흉내로 바꾼다: 저장 규칙은 web/test/backend.test.mjs 가 진짜 파이썬으로 본다. 서버도 포트도 쓰지 않는다.
// 쓰는 법: node uitest/run_notices.js
const { JSDOM, VirtualConsole } = require("jsdom");
const fs = require("fs");
const path = require("path");
const { sleep, until, ROOT } = require("./kit.js");
let pass = 0, fail = 0;
const check = (name, ok, extra) => { if (ok) pass++; else fail++; console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 400))); };
const { Storage } = require(path.join(ROOT, "web/test/fake-idb.js"));
const read = f => fs.readFileSync(path.join(ROOT, "web", f), "utf8"), PULL = 'return import(PYODIDE_URL + "pyodide.mjs" + (again ? "?again=" + again : ""));';
const OLD = "/sorigul/기록", bytes = t => new TextEncoder().encode(t), errors = [];

// 파이썬 파일 자리의 흉내: 이름 → { ino, t, data }
function fakePython() {
  const files = new Map(); let ino = 0;
  const FS = { mkdirTree() {}, readdir: d => [".", ".."].concat([...files.keys()].filter(f => f.startsWith(d + "/")).map(f => f.slice(d.length + 1))), isFile: () => true,
    stat: f => { const x = files.get(f); if (!x) throw new Error("no file"); return { ino: x.ino, mode: 0, mtime: new Date(x.t), size: x.data.length }; },
    writeFile: (f, d) => { files.set(f, { ino: ++ino, t: Date.now(), data: typeof d === "string" ? bytes(d) : Uint8Array.from(d) }); }, readFile: f => { if (!files.has(f)) throw new Error("no file"); return files.get(f).data; },
    unlink: f => { if (!files.delete(f)) throw new Error("no file"); }, utime: (f, a, t) => { files.get(f).t = +t; } };
  const web = { install: () => "1.7.0", configure() {}, mark_model() {}, audio_ids: () => "[]",
    handle: (m, p) => { const q = new URL(p, "http://x").searchParams; if (q.get("write")) FS.writeFile(OLD + "/" + q.get("write"), "글".repeat(Number(q.get("n")) || 1)); return { toJs: () => [200, "application/json", bytes("{}")], destroy() {} }; } };
  return { FS, runPython() {}, pyimport: () => web };
}
// 예전 저장소 (IDBFS 의 모양)
function oldStore(idb, files) {
  return new Promise(res => {
    const rq = idb.factory({}).open(OLD, 21);
    rq.onupgradeneeded = () => rq.result.createObjectStore("FILE_DATA").createIndex("timestamp", "timestamp");
    rq.onsuccess = () => { const db = rq.result, tx = db.transaction("FILE_DATA", "readwrite"); files.forEach(([n, t]) => tx.objectStore("FILE_DATA").put({ timestamp: new Date(t), mode: 33188, contents: bytes("{}") }, OLD + "/" + n)); tx.oncomplete = () => { db.close(); res(); }; };
  });
}
async function open(idb, ls) {
  const vc = new VirtualConsole(); vc.on("jsdomError", e => errors.push(String(e.stack || e)));
  const dom = new JSDOM("<!doctype html><body><p id=page>소리글</p></body>", { url: "http://localhost/", runScripts: "outside-only", pretendToBeVisual: true, virtualConsole: vc }), w = dom.window;
  Object.keys(ls).forEach(k => w.localStorage.setItem(k, ls[k]));
  Object.assign(w, { TextEncoder, TextDecoder, Response, indexedDB: idb.factory({}), pyodideModule: { loadPyodide: async () => fakePython() }, fetch: async () => new Response(""),
    alert: () => errors.push("alert"), confirm: () => errors.push("confirm") });
  w.eval(read("lib.js")); const back = read("backend.js"); if (back.split(PULL).length !== 2) throw new Error("the place where Pyodide is loaded has moved"); w.eval(back.replace(PULL, "return window.pyodideModule;"));
  await w.SORIGUL_WEB.ready; await sleep(60);
  const box = k => w.document.getElementById("web-notice-" + k);
  return { w, box, text: k => box(k) ? box(k).querySelector("p").textContent : "", shut: k => box(k).querySelector("button").click(),
    write: async (name, n) => { await w.fetch("/api/x?write=" + name + "&n=" + n, { method: "POST" }); await sleep(250); }, ls: () => Object.assign({}, w.localStorage), close: () => w.close() };
}

(async () => {
  // ================================================================ 저장하지 못했을 때
  let idb = new Storage(), P = await open(idb, { "sorigul.web.migrated": "true" });
  check("nothing is shown while all is well", !P.box("storage") && !P.box("old") && !P.w.document.getElementById("web-boot"));
  idb.refuse = (store, k, v) => store === "data" && v.length > 1000;
  await P.write("big.json", 900);
  check("no room: a notice at the top says what is not saved and what to do", P.box("storage") && P.box("storage").getAttribute("role") === "alert" && /^저장 공간이 모자라서 .*저장하지 못했어요/.test(P.text("storage")) && /이 탭을 닫으면/.test(P.text("storage")) && /휴지통을 비우고/.test(P.text("storage")) && /내보내기/.test(P.text("storage")), P.text("storage"));
  const box = P.w.document.getElementById("web-notices");
  check("no room: it floats over the page and has a close button", box.style.position === "fixed" && box.style.top.includes("12px") && P.box("storage").querySelector("button").textContent === "닫기" && P.box("storage").querySelector("button").type === "button");
  const leave = () => { const e = new P.w.Event("beforeunload", { cancelable: true }); P.w.dispatchEvent(e); return e.defaultPrevented; };
  check("no room: the browser asks before the tab is closed", leave());
  await P.write("small.json", 1);
  check("no room: a small change is saved, the notice stays for the big one", await P.w.SORIGUL_WEB.stored("small.json") && !(await P.w.SORIGUL_WEB.stored("big.json")) && P.w.document.querySelectorAll("#web-notice-storage").length === 1);
  P.shut("storage"); P.w.document.dispatchEvent(new P.w.Event("visibilitychange")); await sleep(200);
  check("no room: closed, it stays closed for the same thing", !P.box("storage"));
  await P.write("small.json", 2); check("no room: also when something else is saved meanwhile", !P.box("storage"));
  await P.write("big.json", 950); check("no room: comes back when another change cannot be saved", !!P.box("storage"));
  idb.refuse = null; P.w.document.dispatchEvent(new P.w.Event("visibilitychange")); await sleep(250);
  check("room again: saved, and the notice goes by itself", !P.box("storage") && await P.w.SORIGUL_WEB.stored("big.json") && !leave());
  P.close();

  // ================================================================ 예전 페이지가 열려 있었을 때
  idb = new Storage(); await oldStore(idb, [["_folders.json", 1000], ["_vocab.json", 2000]]);
  P = await open(idb, { "sorigul.web.migrated": "true" });
  check("old page: moved quietly", !P.box("old") && !P.box("storage") && idb.dbs.get("sorigul-web-files").stores.get("data").data.size === 2);
  await oldStore(idb, [["_vocab.json", 3000]]);
  P.w.dispatchEvent(new P.w.Event("focus"));
  check("old page: a notice says that changes there are not carried over, and what to do", await until(() => P.box("old"), 2000) && P.box("old").getAttribute("role") === "status" && /예전 소리글 페이지가 열려 있었어요/.test(P.text("old")) && /여기로 옮겨지지 않아요/.test(P.text("old")) && /예전 탭을 모두 닫고 이 페이지를 새로 고쳐/.test(P.text("old")), P.text("old"));
  P.shut("old"); await oldStore(idb, [["_vocab.json", 4000]]); P.w.dispatchEvent(new P.w.Event("focus")); await sleep(200);
  check("old page: once in this page", !P.box("old"));
  let ls = P.ls(); P.close();
  P = await open(idb, ls); check("old page: told again when it was changed once more after the notice", await until(() => P.box("old"), 2000));
  P.shut("old"); ls = P.ls(); P.close();
  P = await open(idb, ls); await sleep(200); check("old page: and not when nothing was", !P.box("old")); P.close();
  check("no alert, no confirm, no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); process.exit(1); });
