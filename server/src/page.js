// 링크로 여는 공유 페이지. 이용자가 ‘링크로 공유’를 켠 기록의 글과 녹음만 담는다(메모와 소리챗은 받지 않는다).
// 글은 모두 자료로 싣고 화면에서 글자로만 넣으므로, 기록에 든 꺾쇠나 주소가 페이지의 코드가 되지 않는다.
import { randomBytes } from "node:crypto";

const cut = (v, n) => typeof v === "string" ? v.slice(0, n) : "";
const num = (v) => Number.isFinite(v) && v >= 0 ? Math.round(v * 10) / 10 : 0;
/** 앱이 보낸 것에서 아는 칸만 남긴다. 글이 하나도 없으면 null */
export function sheet(d) {
  if (!d || typeof d !== "object") return null;
  const list = (v, n) => Array.isArray(v) ? v.slice(0, n) : [];
  const names = Object.fromEntries(Object.entries(d.names && typeof d.names === "object" ? d.names : {}).filter(([k, v]) => /^[1-9][0-9]?$/.test(k) && typeof v === "string").map(([k, v]) => [k, v.slice(0, 40)]));
  const paras = list(d.paras, 20_000).filter((p) => p && typeof p.x === "string" && p.x.trim()).map((p) => ({ t: num(p.t), ...(Number.isInteger(p.s) && p.s > 0 && p.s < 100 ? { s: p.s } : {}), ...(Number.isInteger(p.p) && p.p > 0 ? { p: p.p } : {}), x: p.x.slice(0, 20_000) }));
  const out = { title: cut(d.title, 200) || "제목 없는 기록", day: cut(d.day, 60), long: num(d.long), sum: cut(d.sum, 200_000), form: cut(d.form, 40), flow: cut(d.flow, 200_000), names, paras, words: list(d.words, 12).filter((w) => typeof w === "string" && w).map((w) => w.slice(0, 30)), marks: list(d.marks, 1000).filter(Number.isFinite).map(num) };
  return paras.length || out.sum.trim() ? out : null;
}

const safe = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const heads = (nonce) => ({
  "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow, noarchive", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff",
  "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src data: 'self'; media-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
});
const shell = (title, nonce, body, home = "") => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="dark light"><title>${safe(title)}</title><meta property="og:title" content="${safe(title)}"><meta property="og:description" content="소리글로 정리한 기록"><meta property="og:type" content="article"><meta property="og:site_name" content="소리글">${home ? `<meta property="og:image" content="${safe(home)}/card.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">` : ""}<link rel="icon" href="/icon.png"><link rel="apple-touch-icon" href="/icon.png"><style nonce="${nonce}">${CSS}</style></head><body>${body}</body></html>`;

export function show(doc, home) {
  const nonce = randomBytes(12).toString("base64"), data = JSON.stringify(doc).replace(/</g, "\\u003c");
  return new Response(shell(doc.title, nonce, `${BODY}<script type="application/json" id="data">${data}</script><script nonce="${nonce}">var __name=(f)=>f;(${run})()</script>`, home), { headers: heads(nonce) });
}
export function gone() {
  const nonce = randomBytes(12).toString("base64");
  return new Response(shell("소리글", nonce, `<main class="gone"><h1>볼 수 없는 링크예요</h1><p>공유가 꺼졌거나 주소가 잘못됐어요.<br>보내 준 사람에게 다시 물어봐 주세요.</p></main>`), { status: 404, headers: heads(nonce) });
}

const CSS = `
:root{color-scheme:dark light;--page:#1c1d1f;--top:#121315;--note:#2c2d31;--line:#3a3b3e;--ink:#d6d8dc;--head:#fff;--sub:#96989d;--faint:#64666b;--blue:#4f90fc;--mark:#1e2f55;--hit:#6b5300;--keep:#00c2b4;--star:#f5a300;--rail:#4a4b4f;--bar:#216cf8;--fs:15px}
@media(prefers-color-scheme:light){:root{--page:#fff;--top:#f3f4f7;--note:#e9eaef;--line:#eaebef;--ink:#1d1f23;--head:#000;--sub:#575b63;--faint:#999da3;--blue:#216cf8;--mark:#e3edff;--hit:#ffe48a;--rail:#d5d7dc}}
*{box-sizing:border-box;margin:0}
html,body{height:100%}
body{font-family:Pretendard,-apple-system,"Apple SD Gothic Neo","Malgun Gothic","Noto Sans KR",sans-serif;font-size:15px;line-height:1.55;background:var(--page);color:var(--ink);display:flex;flex-direction:column;-webkit-text-size-adjust:100%;overflow-wrap:anywhere;word-break:keep-all}
button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer}
button:focus-visible,input:focus-visible,a:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
[hidden]{display:none!important}
header{background:var(--top);padding:max(12px,env(safe-area-inset-top)) max(20px,env(safe-area-inset-right)) 12px max(20px,env(safe-area-inset-left));display:flex;gap:14px;align-items:baseline;flex:none}
header b{color:var(--blue);font-size:17px;flex:none}
header div{min-width:0}
header h1{font-size:16px;font-weight:600;color:var(--head);line-height:1.4}
header p{font-size:13px;color:var(--sub)}
.cols{flex:1;min-height:0;display:flex}
section{flex:1;min-width:0;display:flex;flex-direction:column}
nav{display:flex;align-items:center;gap:20px;padding:0 20px;border-bottom:1px solid var(--line);flex:none;height:48px}
nav button.tab{height:48px;color:var(--faint);font-weight:500;border-bottom:2px solid transparent}
nav button.tab[aria-selected=true]{color:var(--head);border-color:var(--head)}
nav .tools{margin-left:auto;display:flex;gap:4px}
.icon{width:40px;height:40px;display:grid;place-items:center;border-radius:20px}
.icon svg,.pill svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.pane{flex:1;min-height:0;overflow-y:auto;padding:20px max(20px,env(safe-area-inset-right)) calc(40px + env(safe-area-inset-bottom)) max(20px,env(safe-area-inset-left));-webkit-overflow-scrolling:touch;position:relative}
.pane>div{max-width:760px;margin:0 auto}
.bar{display:flex;align-items:center;gap:8px;margin-bottom:20px}
.pill{display:inline-flex;align-items:center;gap:8px;height:36px;padding:0 14px;border:1px solid var(--line);border-radius:18px;font-size:14px}
.pill svg{width:14px;height:14px}
.pop{position:absolute;z-index:3;max-height:80vh;overflow-y:auto;background:var(--page);border:1px solid var(--line);border-radius:14px;padding:6px;box-shadow:0 8px 28px #0006;min-width:190px}
.pop button{display:flex;justify-content:space-between;width:100%;padding:10px 12px;border-radius:9px;font-size:15px;text-align:left}
.pop button:hover{background:var(--note)}
.pop button[aria-checked=true]::after{content:"✓";color:var(--blue)}
.pop p{font-size:13px;color:var(--sub);padding:8px 12px 2px}
.doc{font-size:var(--fs)}
.doc h1{font-size:1.75em;line-height:1.35;color:var(--head);margin:32px 0 0}.doc h2{font-size:1.45em;line-height:1.35;color:var(--head);margin:32px 0 4px}.doc h3{font-size:1.25em;color:var(--head);margin:28px 0 4px}.doc h4{font-size:1.1em;color:var(--head);margin:20px 0 2px}
.doc>:first-child{margin-top:0}
.doc .li{display:flex;gap:10px;margin-top:8px}.doc .li>i{flex:none;min-width:12px;font-style:normal;text-align:center}.doc .li.done>span{color:var(--sub);text-decoration:line-through}
.tick{display:inline-block;position:relative;width:16px;height:16px;border:1.5px solid var(--sub);border-radius:4px;vertical-align:-2px}.done .tick{background:var(--blue);border-color:var(--blue)}.done .tick::after{content:"";position:absolute;left:4px;top:0;width:4px;height:9px;border:solid #fff;border-width:0 2px 2px 0;transform:rotate(45deg)}
.doc p{margin-top:10px}.doc blockquote{margin-top:10px;padding-left:14px;border-left:3px solid var(--line);color:var(--sub)}
.doc pre{margin-top:10px;padding:14px;border-radius:12px;background:var(--note);overflow-x:auto;font-size:13px}
.doc .wide{overflow-x:auto;margin-top:12px}.doc table{border-collapse:collapse;font-size:14px;min-width:100%}.doc td,.doc th{border:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top;min-width:90px}.doc th{background:var(--note)}
.doc .star{color:var(--star)}
.at{color:var(--blue)}
.who{border-bottom:1px solid var(--line);padding-bottom:14px;margin-bottom:22px;font-size:14px}
.who div{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center}.who div+div{margin-top:10px}
.who b{font-weight:500;color:var(--sub);margin-right:4px}
.chip{border:1px solid var(--blue);border-radius:14px;height:28px;padding:0 11px;font-size:13px}
.face{width:24px;height:24px;border-radius:12px;display:inline-grid;place-items:center;flex:none;color:#fff;font-size:11px;font-weight:600}
.para{padding:10px 12px;margin:0 -12px 12px;border-radius:12px;scroll-margin:90px;transition:background .5s}
.para.on{background:var(--mark)}
.para .by{display:flex;gap:8px;align-items:center;margin-bottom:4px}.para .by b{font-weight:600}.para .by small{font-size:13px;color:var(--sub)}
.para p{font-size:var(--fs);white-space:pre-wrap}
.para .kept{color:var(--keep);font-size:13px;margin-left:auto}
.bare .by{display:none}
mark{background:var(--hit);color:inherit;border-radius:3px}mark.now{outline:2px solid var(--blue)}
.find{display:flex;align-items:center;gap:6px;padding:8px 20px;border-bottom:1px solid var(--line);flex:none}
.find input{flex:1;min-width:0;height:36px;border-radius:18px;border:0;background:var(--note);color:var(--ink);font:inherit;font-size:16px;padding:0 14px}
.find span{font-size:13px;color:var(--sub);min-width:44px;text-align:center}
.empty{text-align:center;color:var(--sub);padding:80px 0}
footer{color:var(--faint);font-size:13px;text-align:center;padding:36px 0 0}
.toast{position:fixed;left:50%;bottom:calc(28px + env(safe-area-inset-bottom));transform:translateX(-50%);background:var(--ink);color:var(--page);padding:10px 18px;border-radius:20px;font-size:14px;z-index:9}
#play{flex:none;padding:6px max(12px,env(safe-area-inset-right)) calc(8px + env(safe-area-inset-bottom)) max(12px,env(safe-area-inset-left));position:relative}
.rail{height:22px;display:flex;align-items:center;cursor:pointer;touch-action:none;position:relative}
.rail::before{content:"";position:absolute;left:0;right:0;height:10px;border-radius:5px;background:var(--rail)}
.rail i{position:absolute;left:0;height:10px;border-radius:5px 0 0 5px;background:var(--bar)}
.rail i::after{content:"";position:absolute;right:-2px;top:-3px;width:4px;height:16px;border-radius:2px;background:var(--bar)}
.rail u{position:absolute;width:2px;height:10px;margin-left:-1px;background:var(--page)}
.tip{position:absolute;bottom:calc(100% - 4px);transform:translateX(-50%);background:var(--note);color:var(--head);border-radius:8px;padding:6px 12px;font-size:13px;line-height:1.5;text-align:center;pointer-events:none;box-shadow:0 4px 16px #0005;max-width:240px;z-index:2}
.tip small{display:block;font-size:12px;color:var(--sub)}
.times{display:flex;justify-content:space-between;font-size:12px;line-height:18px;padding:0 4px;color:var(--faint);font-variant-numeric:tabular-nums}.times span:first-child{color:var(--blue)}
.keys{display:flex;justify-content:center;gap:32px;position:relative}
.keys button{width:40px;height:40px;display:grid;place-items:center;border-radius:20px}
.keys svg{width:28px;height:28px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}.keys text{font:600 9px -apple-system,sans-serif;fill:currentColor;stroke:none;text-anchor:middle}
.keys .main svg{width:32px;height:32px;fill:currentColor;stroke:none}.keys .main .hold,.keys .main.on .go{display:none}.keys .main.on .hold{display:block}
.keys .speed{position:absolute;right:8px;width:56px;font-size:14px}
.para.can{cursor:pointer}.para.live{background:var(--mark)}.para .by button{font-size:13px;color:var(--sub);min-height:24px}
.has-play .toast{bottom:calc(112px + env(safe-area-inset-bottom))}
.gone{margin:auto;text-align:center;padding:40px}.gone h1{font-size:20px;color:var(--head);margin-bottom:10px}.gone p{color:var(--sub)}
#left{display:none}
@media(min-width:960px){#left{display:flex;border-right:1px solid var(--line)}#right .only{display:none}.pane{padding-left:28px;padding-right:28px}}
@media print{body,html,.cols,section,.pane{display:block;height:auto;overflow:visible}nav,.find,.bar,#play{display:none!important}}
`;
const icon = (d) => `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="${d}"/></svg>`;
const BODY = `<header><b>소리글</b><div><h1 id="title"></h1><p id="when"></p></div></header><div class="cols"><section id="left"></section><section id="right">
<nav role="tablist"><button class="tab" role="tab" data-tab="sum">요약</button><button class="tab only" role="tab" data-tab="text">스크립트</button><button class="tab" role="tab" data-tab="marks">북마크</button></nav>
<div class="pane" id="sum" role="tabpanel"><div><div class="bar"><button class="pill" id="kind" aria-haspopup="menu"><span></span>${icon("M5 8l5 5 5-5")}</button><button class="icon" id="copy" aria-label="전체 복사" title="전체 복사">${icon("M7 7V4h9v9h-3M4 7h9v9H4z")}</button></div><div class="doc" id="doc"></div><footer>소리글로 받아쓰고 정리한 기록이에요. 틀린 곳이 있을 수 있어요.</footer></div></div>
<div class="pane" id="marks" role="tabpanel" hidden><div></div></div></section></div>
<div id="play" role="group" aria-label="녹음 듣기" hidden><div class="tip" hidden></div><div class="rail" role="slider" tabindex="0" aria-label="재생 위치" aria-valuemin="0"><i></i></div><div class="times"><span>00:00</span><span></span></div>
<div class="keys"><button aria-label="3초 뒤로" title="3초 뒤로"><svg viewBox="0 0 28 28" aria-hidden="true"><path d="M7.200 7.800A9.200 9.200 0 1 1 4.800 14M7 3.800v4.200h4.200"/><text x="14" y="17.300">3</text></svg></button><button class="main" aria-label="재생" title="재생"><svg class="go" viewBox="0 0 32 32" aria-hidden="true"><path d="M9 6.600c0-1.200 1.300-1.900 2.300-1.300l14.500 9.400c.9.600.9 2 0 2.600L11.300 26.700c-1 .600-2.300-.1-2.300-1.300z"/></svg><svg class="hold" viewBox="0 0 32 32" aria-hidden="true"><path d="M9 6h4.500v20H9zM18.500 6H23v20h-4.500z"/></svg></button><button aria-label="3초 앞으로" title="3초 앞으로"><svg viewBox="0 0 28 28" aria-hidden="true"><path d="M20.800 7.800A9.200 9.200 0 1 0 23.200 14M21 3.800v4.200h-4.200"/><text x="14" y="17.300">3</text></svg></button><button class="speed" aria-haspopup="menu" aria-label="재생 속도">1x</button></div></div>
<template id="script"><nav><button class="tab" role="tab" aria-selected="true">스크립트</button><span class="tools"><button class="icon" data-do="find" aria-label="찾기" title="찾기">${icon("M9 3a6 6 0 1 1 0 12A6 6 0 0 1 9 3zM13.500 13.500L17 17")}</button><button class="icon" data-do="look" aria-label="보기 설정" title="보기 설정">${icon("M3 6h7M14 6h3M12 4v4M3 14h3M10 14h7M8 12v4")}</button></span></nav>
<form class="find" hidden><input type="search" placeholder="스크립트에서 찾기" aria-label="스크립트에서 찾기" enterkeyhint="search"><span></span><button type="button" class="icon" data-do="up" aria-label="앞의 것">${icon("M5 12l5-5 5 5")}</button><button type="submit" class="icon" aria-label="다음 것">${icon("M5 8l5 5 5-5")}</button><button type="button" class="icon" data-do="shut" aria-label="찾기 닫기">${icon("M5 5l10 10M15 5L5 15")}</button></form>
<div class="pane" role="tabpanel"><div><div class="who"></div><div class="paras"></div></div></div></template>`;

/** 페이지에서 도는 코드. 이 함수의 글이 그대로 실린다(바깥의 것을 쓰지 않는다). 올릴 때 쓰는 도구(esbuild)가 함수마다 __name() 을 끼워 넣으므로 위에서 빈 것을 하나 만들어 둔다. */
/* c8 ignore start */
function run() {
  const D = JSON.parse(document.getElementById("data").textContent), $ = (s, r = document) => r.querySelector(s);
  const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e; };
  const clock = (t) => { t = Math.floor(t); const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60, z = (n) => String(n).padStart(2, "0"); return h ? h + ":" + z(m) + ":" + z(s) : z(m) + ":" + z(s); };
  const name = (s) => D.names[s] || "참석자 " + s, tint = ["#2f7d6b", "#3d6fb4", "#8a4fb0", "#2b8aa3", "#5a55b8", "#6f9440", "#4c8f52", "#a5672f", "#8d8f3a", "#b05a4a"];
  const face = (s) => { const f = el("span", "face", D.names[s] ? D.names[s].slice(0, 1) : String(s)); f.style.background = tint[(s - 1) % 10]; return f; };
  const say = (t) => { $(".toast")?.remove(); const b = el("div", "toast", t); b.setAttribute("role", "status"); document.body.append(b); setTimeout(() => b.remove(), 2000); };
  const wide = matchMedia("(min-width:960px)");
  const A = D.sound ? document.createElement("audio") : null;       // 공유한 사람이 올린 녹음
  /** 그 자리부터 들려준다. 아직 길이를 모르면(막 연 때) 알게 된 뒤에 옮긴다 */
  function hear(t) { if (!A) return; const set = () => { A.currentTime = t; }; if (A.readyState) set(); else A.addEventListener("loadedmetadata", set, { once: true }); A.play().catch(() => {}); }

  document.getElementById("title").textContent = D.title;
  document.getElementById("when").textContent = [D.day, D.long ? clock(D.long) : ""].filter(Boolean).join(" · ");

  // 스크립트: 넓은 화면은 왼쪽 칸, 좁은 화면은 가운데 탭. 하나만 만들어 옮긴다
  const text = el("div"); text.style.cssText = "display:contents"; text.append(document.getElementById("script").content);
  const people = [...new Set(D.paras.map((p) => p.s).filter(Boolean))].sort((a, b) => a - b), who = $(".who", text), paras = $(".paras", text);
  if (people.length) who.append(el("div", "", el("b", "", "참석자 " + people.length + "명"), ...people.map((s) => { const x = el("span", "", face(s), " " + name(s)); x.style.cssText = "display:inline-flex;gap:6px;align-items:center"; return x; })));
  if (D.words.length) who.append(el("div", "", el("b", "", "핵심 키워드"), ...D.words.map((w) => { const c = el("button", "chip", w); c.onclick = () => { open(true); box.value = w; seek(); }; return c; })));
  who.hidden = !who.childNodes.length;
  const kept = new Set(D.marks.map((m) => near(m)).filter((i) => i >= 0));
  D.paras.forEach((p, i) => {
    const by = el("div", "by"); if (p.s) by.append(face(p.s), el("b", "", name(p.s)));
    if (A && !p.p) { const at = el("button", "", clock(p.t)); at.setAttribute("aria-label", clock(p.t) + "부터 듣기"); by.append(at); } else by.append(el("small", "", p.p ? p.p + "쪽" : clock(p.t))); if (kept.has(i)) by.append(el("span", "kept", "북마크"));
    const row = el("div", "para", by, el("p", "", p.x)); row.id = "p" + i; paras.append(row);
    if (A && !p.p) { row.classList.add("can"); row.onclick = () => { if (!String(getSelection())) hear(p.t); }; }
  });
  if (!D.paras.length) paras.append(el("p", "empty", "스크립트가 없어요"));
  function near(t) { let at = -1; D.paras.forEach((p, i) => { if (!p.p && p.t <= t + 0.6) at = i; }); return at < 0 && D.paras.length ? 0 : at; }
  function go(i) { const row = document.getElementById("p" + i); if (!row) return; if (!wide.matches) tab("text"); row.scrollIntoView({ block: "center" }); row.classList.add("on"); setTimeout(() => row.classList.remove("on"), 1800); }

  // 찾기
  const form = $(".find", text), box = $("input", form), count = $("span", form); let hits = [], now = 0;
  const wipe = () => { for (const m of hits) { const p = m.parentNode; if (p) { p.textContent = p.textContent; } } hits = []; };
  function seek() {
    wipe(); const q = box.value.trim().toLowerCase(); now = 0;
    if (q) for (const p of paras.querySelectorAll(".para p")) {
      const s = p.textContent, low = s.toLowerCase(); if (low.length !== s.length) continue; let from = 0, i; const kids = [];
      while ((i = low.indexOf(q, from)) >= 0) { const m = el("mark", "", s.slice(i, i + q.length)); kids.push(s.slice(from, i), m); hits.push(m); from = i + q.length; }
      if (kids.length) p.replaceChildren(...kids, s.slice(from));
    }
    step(0);
  }
  function step(n) { hits[now]?.classList.remove("now"); if (hits.length) { now = (now + n + hits.length) % hits.length; hits[now].classList.add("now"); hits[now].scrollIntoView({ block: "center" }); } count.textContent = box.value.trim() ? (hits.length ? now + 1 : 0) + "/" + hits.length : ""; }
  function open(on) { form.hidden = !on; if (on) { if (!wide.matches) tab("text"); } else { box.value = ""; seek(); } }
  box.oninput = seek; form.onsubmit = (e) => { e.preventDefault(); step(1); }; box.onkeydown = (e) => { if (e.key === "Escape") open(false); };

  // 작은 판
  let pop; const shut = () => { pop?.remove(); pop = null; };
  function menu(by, rows) {
    if (pop) return shut();
    pop = el("div", "pop", ...rows.map((r) => { if (typeof r === "string") return el("p", "", r); const b = el("button", "", r[0]); b.setAttribute("role", "menuitemradio"); b.setAttribute("aria-checked", String(r[1])); b.onclick = () => { shut(); r[2](); }; return b; }));
    pop.setAttribute("role", "menu"); document.body.append(pop); const a = by.getBoundingClientRect(); pop.style.position = "fixed"; pop.style.top = (a.bottom + 6 + pop.offsetHeight > innerHeight ? Math.max(8, a.top - 6 - pop.offsetHeight) : a.bottom + 6) + "px"; pop.style.left = Math.max(12, Math.min(a.left, innerWidth - pop.offsetWidth - 12)) + "px";
  }
  document.addEventListener("click", (e) => { if (pop && !pop.contains(e.target) && !e.target.closest("[aria-haspopup],[data-do=look]")) shut(); });
  let size = 15, plain = false; const root = document.documentElement;
  text.addEventListener("click", (e) => {
    const b = e.target.closest("[data-do]"); if (!b) return;
    if (b.dataset.do === "find") { open(form.hidden); if (!form.hidden) box.focus(); }
    if (b.dataset.do === "shut") open(false);
    if (b.dataset.do === "up") step(-1);
    if (b.dataset.do === "look") menu(b, ["글자 크기", ...[["작게", 13], ["보통", 15], ["크게", 18]].map(([t, n]) => [t, size === n, () => { size = n; root.style.setProperty("--fs", n + "px"); }]), "스크립트", ["참석자와 시각 보기", !plain, () => { plain = !plain; paras.classList.toggle("bare", plain); }]]);
  });

  // 요약: 앱의 Markdown 과 같은 모양
  const jump = (t) => { const a = el("button", "at", clock(t)); a.onclick = () => { go(near(t)); hear(t); }; return a; };
  const sec = (s) => s.trim().split(":").reduce((n, x) => n * 60 + Number(x), 0);
  function inline(s) {
    const out = []; let last = 0; s = s.replace(/(\d)\] ?\[(?=\d)/g, "$1, ");
    for (const m of s.matchAll(/\*\*(.+?)\*\*|`([^`]+)`|\[((?:\d{1,2}:)?\d{1,3}:\d{2}(?:, ?(?:\d{1,2}:)?\d{1,3}:\d{2})*)\]/g)) {
      out.push(s.slice(last, m.index)); last = m.index + m[0].length;
      if (m[1]) out.push(el("b", "", ...inline(m[1]))); else if (m[2]) out.push(el("code", "", m[2]));
      else { out.push("["); m[3].split(",").forEach((t, i) => out.push(...(i ? [", "] : []), D.paras.length ? jump(sec(t)) : clock(sec(t)))); out.push("]"); }
    }
    out.push(s.slice(last)); return out;
  }
  const tick = (on) => { const b = el("b", "tick"); b.setAttribute("role", "img"); b.setAttribute("aria-label", on ? "끝냄" : "아직"); return b; };
  const li = (mark, kids, deep = 0, cls = "") => { const r = el("div", "li " + cls, el("i", "", mark), el("span", "", ...kids)); r.style.marginLeft = deep * 18 + "px"; return r; };
  function md(src) {
    const out = []; let rows = [], code = null;
    const table = () => { const c = rows.filter((r) => !r.every((x) => /^[-: ]+$/.test(x))); if (c.length) { const t = el("table", ""); c.forEach((r, i) => t.append(el("tr", "", ...r.map((x) => el(i ? "td" : "th", "", ...inline(x)))))); out.push(el("div", "wide", t)); } rows = []; };
    for (const raw of src.split("\n")) {
      const line = raw.trim(); let m;
      if (line.startsWith("```")) { table(); if (code) { out.push(el("pre", "", code.join("\n"))); code = null; } else code = []; continue; }
      if (code) { code.push(raw); continue; }
      if (line.startsWith("|") && line.length > 2) { rows.push(line.replace(/^\||\|$/g, "").split("|").map((x) => x.trim())); continue; }
      table(); if (!line || line === "---") continue;
      const deep = Math.min(3, Math.floor(raw.match(/^ */)[0].length / 2));
      if (m = line.match(/^(#{1,6})\s+(.*)$/)) out.push(el("h" + Math.min(4, m[1].length), "", ...inline(m[2])));
      else if (m = line.match(/^(?:[-*•]\s+)?\[([ xX✓])\]\s+(.*)$/)) out.push(li(tick(m[1] !== " "), inline(m[2]), deep, m[1] === " " ? "" : "done"));
      else if (m = line.match(/^>\s+(.*)$/)) out.push(el("blockquote", "", ...inline(m[1])));
      else if (m = line.match(/^[-*•]\s+(.*)$/)) out.push(m[1].startsWith("★") ? li(el("span", "star", "★"), inline(m[1].slice(1).trim()), deep) : li("•", inline(m[1]), deep));
      else if (m = line.match(/^(\d{1,3}[.)])\s+(.*)$/)) out.push(li(m[1], inline(m[2]), deep));
      else out.push(el("p", "", ...inline(line)));
    }
    table(); if (code?.length) out.push(el("pre", "", code.join("\n"))); return out;
  }
  const kinds = [[D.form || "맞춤 요약", D.sum], ["시간순 요약", D.flow]].filter((k) => k[1].trim()), kind = document.getElementById("kind"), doc = document.getElementById("doc"); let at = 0;
  const draw = () => { if (kinds.length) { $("span", kind).textContent = kinds[at][0]; doc.replaceChildren(...md(kinds[at][1])); } else doc.replaceChildren(el("p", "empty", "요약이 없어요")); };
  $(".bar").hidden = !kinds.length; if (kinds.length < 2) $("svg", kind).remove();
  kind.onclick = () => { if (kinds.length > 1) menu(kind, kinds.map((k, i) => [k[0], i === at, () => { at = i; draw(); }])); };
  document.getElementById("copy").onclick = async () => { const t = kinds[at][1].replace(/^#+ /gm, "").replace(/\*\*|`/g, ""); try { await navigator.clipboard.writeText(D.title + "\n\n" + t); say("요약을 복사했어요"); } catch { say("복사하지 못했어요"); } };
  draw();

  // 북마크
  const list = $("#marks > div"), found = [...kept].sort((a, b) => a - b);
  list.append(el("p", "", el("b", "", "북마크 " + found.length)));
  for (const i of found) { const p = D.paras[i], b = el("button", "para", el("span", "by", ...(p.s ? [face(p.s), el("b", "", name(p.s))] : []), el("small", "", clock(p.t))), el("p", "", p.x)); b.style.cssText = "display:block;width:100%;text-align:left;margin-top:8px"; b.onclick = () => { go(i); if (!p.p) hear(p.t); }; list.append(b); }
  if (!found.length) list.append(el("p", "empty", "북마크한 문단이 없어요"));

  // 탭
  const tabs = [...document.querySelectorAll("#right [data-tab]")]; let cur = kinds.length ? "sum" : "text";
  function tab(t) { cur = t; for (const b of tabs) b.setAttribute("aria-selected", String(b.dataset.tab === t)); for (const id of ["sum", "marks"]) document.getElementById(id).hidden = id !== t; text.style.display = t === "text" || wide.matches ? "contents" : "none"; }
  for (const b of tabs) b.onclick = () => tab(b.dataset.tab);
  const place = () => { const nav = $("nav", text); if (wide.matches) { document.getElementById("left").append(text); $(".tab", nav).hidden = false; if (cur === "text") cur = "sum"; } else { document.getElementById("right").append(text); $(".tab", nav).hidden = true; } tab(cur); };
  wide.addEventListener("change", place); place();

  // 녹음: 시간순 요약의 대목마다 나뉜 막대, 3초씩 옮기기, 빠르기
  if (A) {
    const bar = document.getElementById("play"), rail = $(".rail", bar), fill = $("i", rail), tip = $(".tip", bar), times = bar.querySelectorAll(".times span"), [back, main, ahead, speed] = bar.querySelectorAll(".keys button");
    const long = () => Number.isFinite(A.duration) && A.duration > 0 ? A.duration : D.long || 1, parts = [];
    for (const raw of D.flow.split("\n")) { const m = raw.trim().match(/^###\s+(.+?)\s*[-–:]?\s*\[(?:(\d{1,2}):)?(\d{1,3}):(\d{2})[^\]]*\]$/); if (m) parts.push({ name: m[1].replace(/\*\*/g, "").replace(/^\d+([-.]\d+)*[.)]? +/, ""), t: Number(m[2] ?? 0) * 3600 + m[3] * 60 + Number(m[4]) }); }
    parts.sort((a, b) => a.t - b.t);
    let held = null, live = -1, moved = 0;
    const draw = () => { const n = long(), t = Math.min(n, held ?? A.currentTime); fill.style.width = t / n * 100 + "%"; times[0].textContent = clock(t); times[1].textContent = clock(n + 0.1); rail.setAttribute("aria-valuemax", Math.floor(n)); rail.setAttribute("aria-valuenow", Math.floor(t)); rail.setAttribute("aria-valuetext", clock(t)); };
    const cuts = () => { rail.querySelectorAll("u").forEach((u) => u.remove()); for (const p of parts) if (p.t > 1 && p.t < long() - 1) { const u = el("u"); u.style.left = p.t / long() * 100 + "%"; rail.append(u); } draw(); };
    // 지금 나오는 문단을 칠하고, 읽는 사람이 스크립트를 직접 옮기고 있지 않으면 따라간다
    const follow = () => {
      draw(); const i = D.paras.length ? near(A.currentTime) : -1; if (i === live) return;
      document.getElementById("p" + live)?.classList.remove("live"); live = i; const row = document.getElementById("p" + i); if (!row) return; row.classList.add("live");
      if (!A.paused && row.offsetParent && Date.now() - moved > 4000) row.scrollIntoView({ block: "center", behavior: "smooth" });
    };
    for (const e of ["wheel", "touchmove"]) text.addEventListener(e, () => { moved = Date.now(); }, { passive: true });
    const skip = (n) => { A.currentTime = Math.max(0, Math.min(long(), A.currentTime + n)); follow(); };
    const turn = () => { if (A.paused) A.play().catch(() => {}); else A.pause(); };
    const state = () => { const on = !A.paused; main.classList.toggle("on", on); main.title = on ? "일시정지" : "재생"; main.setAttribute("aria-label", main.title); };
    for (const e of ["play", "pause", "ended"]) A.addEventListener(e, state);
    A.addEventListener("timeupdate", follow); A.addEventListener("seeked", follow); A.addEventListener("durationchange", cuts);
    A.addEventListener("error", () => { state(); say("녹음을 불러오지 못했어요"); });
    back.onclick = () => skip(-3); ahead.onclick = () => skip(3); main.onclick = turn;
    speed.onclick = () => menu(speed, [0.5, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4].map((v) => [v + "x", A.playbackRate === v, () => { A.playbackRate = A.defaultPlaybackRate = v; speed.textContent = v + "x"; }]));
    const spot = (e) => { const r = rail.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * long(); };
    const hint = (e) => {
      const t = spot(e), p = parts.findLast((x) => x.t <= t + 0.5), r = rail.getBoundingClientRect(), b = bar.getBoundingClientRect();
      tip.replaceChildren(...(p?.name ? [p.name] : []), el("small", "", clock(t))); tip.hidden = false; const half = tip.offsetWidth / 2 + 8; tip.style.left = Math.max(half, Math.min(b.width - half, r.left + t / long() * r.width)) + "px";
    };
    rail.onpointerdown = (e) => { rail.setPointerCapture(e.pointerId); held = spot(e); hint(e); draw(); };
    rail.onpointermove = (e) => { if (held !== null) held = spot(e); hint(e); draw(); };
    rail.onpointerup = () => { if (held !== null) A.currentTime = held; held = null; tip.hidden = true; follow(); };
    rail.onpointercancel = rail.onpointerleave = () => { if (held === null || !rail.matches(":active")) { held = null; tip.hidden = true; draw(); } };
    const step = { ArrowLeft: -3, ArrowDown: -3, ArrowRight: 3, ArrowUp: 3, PageDown: -30, PageUp: 30 };
    rail.onkeydown = (e) => { if (step[e.key]) { e.preventDefault(); skip(step[e.key]); } };
    document.addEventListener("keydown", (e) => { if (e.key === " " && (document.activeElement === document.body || document.activeElement === rail)) { e.preventDefault(); turn(); } });
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: D.title, artist: "소리글" });
      for (const [k, f] of [["seekbackward", () => skip(-3)], ["seekforward", () => skip(3)]]) try { navigator.mediaSession.setActionHandler(k, f); } catch {}
    }
    A.preload = "metadata"; A.src = location.pathname.replace(/\/$/, "") + "/sound"; bar.hidden = false; document.body.classList.add("has-play"); cuts();
  }
}
/* c8 ignore stop */
