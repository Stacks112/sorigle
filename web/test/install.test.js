// 설정의 '휴대폰에서 앱처럼 쓰기' 시험 (jsdom).  node web/test/install.test.js
// web/build.py 로 만든 화면에서 설정 부분을 그대로 꺼내 install.js 만 돌린다 (뒷부분과 진짜 브라우저의 설치 창은 없음).
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const WEB = path.resolve(__dirname, "..");
const { JSDOM } = require(require.resolve("jsdom", { paths: [WEB + "/../uitest"] }));

let ok = 0, bad = 0;
function check(cond, name) { if (cond) ok++; else { bad++; console.log("FAIL:", name); } }
const tick = () => new Promise(r => setTimeout(r, 0));

const out = fs.mkdtempSync(path.join(os.tmpdir(), "sorigul-install-"));
let html, script;
try {
  execFileSync(process.env.PY || "python3", [WEB + "/build.py", out]);
  html = fs.readFileSync(out + "/index.html", "utf-8");
  script = fs.readFileSync(out + "/install.js", "utf-8");
} finally { fs.rmSync(out, { recursive: true, force: true }); }

// opts: { standalone: display-mode, ios: navigator.standalone }
function open(opts) {
  opts = opts || {};
  const dom = new JSDOM(html.replace(/<script[\s\S]*?<\/script>/g, ""), { runScripts: "outside-only", url: "https://example.test/sorigle/" });
  const w = dom.window;
  const mq = { matches: !!opts.standalone, cb: null, addEventListener: (t, f) => { mq.cb = f; } };
  w.matchMedia = q => (q === "(display-mode: standalone)" ? mq : { matches: false, addEventListener() {} });
  if (opts.ios !== undefined) w.navigator.standalone = opts.ios;
  w.eval(script);
  const el = id => w.document.getElementById(id);
  return { w, el, mq, shown: id => !el(id).closest(".hidden") || /^(dlg-settings|setgrp-about)$/.test(el(id).closest(".hidden").id) };      // 설정 창과 '화면·정보' 칸은 접혀 있어도 된다
}
function offer(p, fails) {
  const ev = new p.w.Event("beforeinstallprompt", { cancelable: true });
  ev.calls = 0;
  ev.prompt = () => { ev.calls++; return fails ? Promise.reject(new Error("no")) : Promise.resolve({ outcome: "accepted" }); };
  p.w.dispatchEvent(ev);
  return ev;
}

(async () => {
  let p = open();
  await tick();
  const sec = p.el("set-install");
  check(sec && sec.closest("#dlg-settings .dlg-body") && sec.classList.contains("set-sec"), "설정 창 안의 한 부분");
  check(!!sec.closest("#setgrp-about") && !!p.w.document.getElementById("settab-about"), "‘화면·정보’ 칸 안에 있음");
  check(sec.querySelector("h3").textContent === "휴대폰에서 앱처럼 쓰기", "제목");
  check(/안드로이드 크롬.*메뉴\(⋮\).*홈 화면에 추가.*앱 설치/.test(sec.textContent), "안드로이드 안내");
  check(/아이폰 사파리.*공유 단추.*홈 화면에 추가/.test(sec.textContent), "아이폰 안내");
  check(/휴대폰에서는 받아쓰기가 PC보다 훨씬 오래 걸리고, 긴 녹음은 끝까지 받아쓰지 못할 수 있어요/.test(sec.textContent), "휴대폰은 느리다는 말");
  check(p.shown("install-how") && !p.shown("btn-install") && !p.shown("install-done"), "처음에는 안내만 보이고 단추는 감춤");
  p.el("btn-install").click();
  check(!p.shown("btn-install"), "설치 창을 받지 않았으면 눌러도 아무 일 없음");

  let ev = offer(p);
  await tick();
  check(p.shown("btn-install") && p.el("btn-install").textContent === "앱으로 설치", "설치 창을 받으면 단추가 보임");
  check(ev.defaultPrevented && ev.calls === 0, "누르기 전에는 설치 창을 열지 않음");
  p.el("btn-install").click();
  check(ev.calls === 1, "누르면 설치 창을 한 번 엶");
  p.el("btn-install").click();
  check(ev.calls === 1 && !p.shown("btn-install"), "같은 설치 창을 두 번 열지 않음");
  ev = offer(p);
  check(p.shown("btn-install"), "취소한 뒤 브라우저가 다시 건네주면 단추가 다시 보임");
  p.w.dispatchEvent(new p.w.Event("appinstalled"));
  check(!p.shown("btn-install"), "설치하고 나면 단추를 감춤");
  p.el("btn-install").click();
  check(ev.calls === 0, "설치한 뒤에는 설치 창을 열지 않음");

  p = open();
  ev = offer(p, true);
  p.el("btn-install").click();
  await tick();
  check(ev.calls === 1, "설치 창이 실패해도 오류가 새지 않음");

  p = open({ standalone: true });
  offer(p);
  check(p.shown("install-done") && p.el("install-done").textContent === "앱으로 설치되어 있어요", "앱으로 열었으면 설치되어 있다고 알림");
  check(!p.shown("install-how") && !p.shown("btn-install"), "앱으로 열었으면 안내와 단추는 감춤");
  p = open({ ios: true });
  check(p.shown("install-done") && !p.shown("install-how"), "아이폰 홈 화면에서 열었을 때");
  p = open({ ios: false });
  check(!p.shown("install-done") && p.shown("install-how"), "아이폰 사파리에서 열었을 때");
  p.mq.matches = true; p.mq.cb();
  check(p.shown("install-done") && !p.shown("install-how"), "쓰던 창이 앱 창으로 바뀌면 따라 바뀜");

  console.log("RESULT: %d passed, %d failed", ok, bad);
  process.exit(bad ? 1 : 0);
})();
