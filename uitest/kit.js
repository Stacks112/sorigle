// 화면 시험에 함께 쓰는 것들: 진짜 서버(SORIGUL_FAKE=1)와 가짜 Ollama 를 띄우고 jsdom 으로 화면을 연다.
// run_again.js, run_languages.js, run_templates.js, run_refs.js, run_multi_made.js 가 쓴다 (answerSure 는 거의 모든 시험이). 이 파일만 돌리면 아무 일도 하지 않는다.
const { JSDOM, VirtualConsole } = require("jsdom");
const fs = require("fs");
const net = require("net");
const path = require("path");
const { spawn } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const PY = process.env.PY || ROOT + "/venv/bin/python";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < (ms || 5000)) { try { if (await fn()) return true; } catch (e) {} await sleep(40); } return false; };
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
// 가짜 Whisper 로 sec / 20 초쯤 걸리는 소리
function wav(sec) {
  const n = sec * 8000, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 6) * 9000), 44 + i * 2);
  return b;
}

// 소리글의 '정말 할까요?' 창(#dlg-sure)이 열리면 거기 적힌 말(제목과 글)을 fn 에 넘기고, 돌려받은 답(true/false)대로 단추를 누른다.
// beforeParse 에서 부른다. 브라우저의 confirm 창은 이제 아무 데서도 쓰지 않으므로, 부르면 오류가 되어 시험이 실패한다.
function answerSure(w, fn) {
  w.confirm = m => { throw new Error("window.confirm was called: " + m); };
  w.document.addEventListener("DOMContentLoaded", () => {
    const box = w.document.getElementById("dlg-sure"), of = id => w.document.getElementById(id);
    let shown = false;
    new w.MutationObserver(() => {
      const now = !box.classList.contains("hidden");
      if (now === shown) return;
      shown = now;
      if (now) of(fn(of("sure-title").textContent + " " + of("sure-text").textContent) ? "sure-yes" : "sure-no").click();
    }).observe(box, { attributes: true, attributeFilter: ["class"] });
  });
}

// 단추가 여닫는 판(기록 정보, 보기 설정, ⋯ 메뉴)이나 접어 둔 설정을 사람이 하듯 그 단추로 연다. 이미 열려 있으면 그대로 둔다. 연 칸을 돌려준다
function openPart(d, btnId) {
  const b = d.getElementById(btnId);
  if (b.getAttribute("aria-expanded") !== "true") b.click();
  return d.getElementById(b.getAttribute("aria-controls"));
}
// 기록 화면의 ⋯ 메뉴에서 한 줄을 찾아 돌려준다 (없으면 null). 메뉴는 연 채로 둔다
function recMenu(d, id) {
  const b = d.getElementById("btn-rec-more"), m = d.getElementById("menu");
  if (m.classList.contains("hidden") || b.getAttribute("aria-expanded") !== "true") b.click();
  return d.getElementById(id);
}
// 기록 정보 판: ⋯ 메뉴의 ‘기록 정보’로 연다. 연 판을 돌려준다
function openInfo(d) {
  const box = d.getElementById("rec-info");
  if (box.classList.contains("hidden")) recMenu(d, "btn-rec-info").click();
  return box;
}
// ⓘ 안의 설명: 바로 앞의 단추를 눌러 뜬 글을 돌려주고 다시 닫는다. 단추가 없거나 감춰져 있거나 눌러도 뜨지 않으면 ""
function tipText(d, box) {
  if (typeof box === "string") box = d.getElementById(box);
  const b = box && box.previousElementSibling;
  if (!b || !b.classList.contains("tip-btn") || b.classList.contains("hidden") || !box.classList.contains("hidden")) return "";
  b.click();
  const text = !box.classList.contains("hidden") && b.getAttribute("aria-expanded") === "true" && box.getAttribute("role") === "tooltip" ? box.textContent : "";
  b.click();
  return box.classList.contains("hidden") ? text : "";
}

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 400)));
};
const procs = [];
process.on("exit", () => procs.forEach(p => { try { process.kill(p.pid, "SIGKILL"); } catch (e) {} }));

// name: 시험용 복사본의 폴더(tmp-ui/<name>), env: 서버의 환경 변수, ai: 가짜 Ollama 도 띄울지
async function start(name, env, ai) {
  const work = ROOT + "/tmp-ui/" + name, errors = [];
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work + "/Sorigul/app", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, work + "/Sorigul/app/" + f);
  const oport = await freePort(), S = { base: "", errors, recs: work + "/Sorigul/기록" };
  if (ai) procs.push(spawn(PY, ["-B", ROOT + "/stub/fake_ollama.py", String(oport), "gemma3:4b"], { stdio: "ignore" }));
  let server = null;
  S.up = async () => {
    const port = await freePort();
    S.base = "http://127.0.0.1:" + port;
    server = spawn(PY, ["-B", work + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(port)],
      { env: Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:" + (ai ? oport : 9) }, env), stdio: "ignore" });
    procs.push(server);
    if (!await until(async () => (await fetch(S.base + "/api/ping")).ok, 20000)) { console.log("FAIL server did not start"); process.exit(1); }
  };
  S.down = () => new Promise(res => { server.once("exit", res); server.kill("SIGKILL"); });      // 갑자기 꺼진 것처럼
  S.get = async p => (await fetch(S.base + p)).json();
  S.post = async (p, o) => { const r = await fetch(S.base + p, { method: "POST", body: o instanceof Buffer ? o : o === undefined ? "" : JSON.stringify(o) }); return Object.assign(await r.json(), { code: r.status }); };
  S.rec = id => S.get("/api/record?id=" + id);
  // 화면을 거치지 않고 녹음 하나를 받아쓴다
  S.make = async (title, sound, q) => {
    await S.post("/api/start?" + new URLSearchParams(Object.assign({ name: title + ".wav", quality: "fast", auto: "none" }, q)), sound);
    let j; await until(async () => { j = (await S.get("/api/state")).job; return j && j.status === "done"; }, 60000);
    await S.post("/api/reset");
    return j.record_id;
  };
  // 화면 하나. yes: '정말 할까요?' 창에 줄 답(기본은 예). sound(이름): /api/start 의 몸통으로 보낼 소리 (jsdom 의 File 은 진짜 fetch 로 보내지 못한다)
  S.open = async (o) => {
    const st = Object.assign({ starts: [], posts: [], confirms: [], keep: {}, sound: () => wav(8) }, o || {}), vc = new VirtualConsole();
    vc.on("jsdomError", e => errors.push(String(e.stack || e))); vc.on("error", e => errors.push(String(e)));
    const dom = new JSDOM(await (await fetch(S.base + "/")).text(), { url: S.base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
      beforeParse(w) {
        Object.keys(st.keep).forEach(n => w.localStorage.setItem(n, st.keep[n]));
        w.fetch = async (u, p = {}) => {
          const url = new URL(u, S.base), opts = { method: p.method || "GET", headers: p.headers };
          if (typeof p.body === "string") opts.body = p.body;
          if (opts.method === "POST") st.posts.push([url.pathname, typeof p.body === "string" ? p.body : p.body ? "(file)" : ""]);
          // 화면이 고른 파일을 보내는 다른 요청: jsdom 의 File 에서 바이트를 꺼내 보낸다
          if (url.pathname !== "/api/start" && p.body instanceof w.Blob) opts.body = await new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(Buffer.from(fr.result)); fr.readAsArrayBuffer(p.body); });
          if (url.pathname === "/api/start") { st.starts.push(url.searchParams); if (p.body) opts.body = st.sound(url.searchParams.get("name")); }
          return fetch(url, opts);
        };
        // 내려받은 파일들: st.saved 에 { name, blob }
        st.saved = []; let blob = null;
        w.URL.createObjectURL = b => { blob = b; return "blob:x"; }; w.URL.revokeObjectURL = () => {};
        w.HTMLAnchorElement.prototype.click = function () { if (this.download) st.saved.push({ name: this.download, blob }); };
        if (!st.byHand) answerSure(w, t => { st.confirms.push(t); return st.yes !== false; });      // st.byHand: 시험이 직접 단추를 누른다
        w.HTMLMediaElement.prototype.play = () => Promise.resolve();
        w.HTMLMediaElement.prototype.pause = () => {};
      } });
    await until(() => dom.window.sorigul && dom.window.document.getElementById("ver").textContent, 5000);      // 서버의 상태를 한 번 받을 때까지
    await sleep(300);
    const w = dom.window, d = w.document, $ = id => d.getElementById(id);
    const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
    return { w, d, $, vis, st,
      text: id => $(id).textContent,
      set(id, v) { $(id).value = v; $(id).dispatchEvent(new w.Event("change", { bubbles: true })); },
      type(id, v) { $(id).value = v; $(id).dispatchEvent(new w.Event("input", { bubbles: true })); },
      flip(id, on) { $(id).checked = on; $(id).dispatchEvent(new w.Event("change", { bubbles: true })); },
      radio(name, v) { const r = d.querySelector('input[name="' + name + '"][value="' + v + '"]'); r.checked = true; r.dispatchEvent(new w.Event("change", { bubbles: true })); },
      radioNow: name => d.querySelector('input[name="' + name + '"]:checked').value,
      pick(name) { Object.defineProperty($("file"), "files", { value: [new w.File([new Uint8Array(64)], name)], configurable: true }); $("file").dispatchEvent(new w.Event("change", { bubbles: true })); },
      opts: () => JSON.parse(w.localStorage.getItem("sorigul.newOptions") || "{}"),
      close() { const keep = Object.assign({}, w.localStorage); w.close(); return keep; } };
  };
  S.end = () => {
    check("no script errors", errors.length === 0, errors.slice(0, 3));
    console.log("RESULT: " + pass + " passed, " + fail + " failed");
    process.exit(fail ? 1 : 0);
  };
  await S.up();
  return S;
}

module.exports = { ROOT, sleep, until, wav, check, start, answerSure, openPart, recMenu, openInfo, tipText };
