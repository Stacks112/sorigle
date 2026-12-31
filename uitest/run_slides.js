// 슬라이드 탭 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama).
// 받아쓰기를 하지 않고 기록 파일을 직접 만들어서 연다. 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_slides.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-slides)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, openPart } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-slides";
const PY = process.env.PY || ROOT + "/venv/bin/python";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 300)));
};
const procs = [];
process.on("exit", () => procs.forEach(p => { try { process.kill(p.pid); } catch (e) {} }));

const RID = "20261221-150000-abcdef", RID2 = "20261221-150001-abcdee", RID3 = "20261221-150002-abcded", RID4 = "20261221-150003-abcdec";
const OLD = { items: [{ title: "예전 화분 회의", bullets: ["2026.12.01"] }, { title: "예전 제목", bullets: ["예전 요점 하나", "예전 요점 둘", "예전 요점 셋"] },
  { title: "정리", bullets: ["예전 정리"] }], made: 1, model: "gemma3:4b", of: "script", src: "옛날 글" };
function makeRecord(rid, title, script, extra) {
  return Object.assign({ id: rid, title: title, filename: "화분.m4a", created: Date.now() / 1000, date: "2026-12-21", people: "",
    duration: 3600, script: script, segments: [{ start: 0, end: 1, text: "가", spk: 1 }, { start: 1, end: 2, text: "나", spk: 2 }], docs: {} }, extra || {});
}
const clock = t => String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0");

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  fs.mkdirSync(WORK + "/Sorigul/기록", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  const paras = [];
  for (let i = 0; i < 120; i++) {
    paras.push("[" + clock(i * 30) + "] 참석자 " + (i % 2 + 1) + ": " + "문단" + i + " 화분 받침 이야기를 다시 했습니다. 창고 정리도 같이 이야기했습니다. " +
      "받침 색은 초록으로 정했고 다음 주에 다시 보기로 했습니다.");
  }
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID + ".json", JSON.stringify(makeRecord(RID, "화분 회의", paras.join("\n\n"))));
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID2 + ".json", JSON.stringify(makeRecord(RID2, "예전 슬라이드", paras.slice(0, 20).join("\n\n"), { slides: OLD })));
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID3 + ".json", JSON.stringify(makeRecord(RID3, "짧은 회의", "[00:00] 참석자 1: 짧은 이야기입니다.")));
  const doc = []; for (let i = 1; i <= 20; i++) doc.push("[p." + i + "] 지어낸 화단 안내서 " + i + "쪽입니다. 화단에는 초록 받침을 씁니다. 물은 월요일과 목요일에 줍니다.");
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID4 + ".json", JSON.stringify(makeRecord(RID4, "화단 안내서", doc.join("\n\n"), { source: "doc", pages: 20, duration: 0, segments: [] })));

  const PORT = await freePort(), OPORT = await freePort(), base = "http://127.0.0.1:" + PORT;
  const env = Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:" + OPORT });
  const stub = spawn(PY, [ROOT + "/stub/fake_ollama.py", String(OPORT), "gemma3:4b"], { stdio: "ignore" });
  procs.push(stub);
  const srv = spawn(PY, [WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT)],
    { env, stdio: ["ignore", fs.openSync(WORK + "/server.out", "w"), fs.openSync(WORK + "/server.err", "w")] });
  procs.push(srv);
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { try { up = (await fetch(base + "/api/ping")).ok; } catch (e) {} if (!up) await sleep(250); }
  if (!up) { console.log("FAIL server did not start"); process.exit(1); }
  const server = async p => (await fetch(base + p)).json();

  const errors = [], started = [], printed = [], saved = [], posts = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e.stack || e)));
  vc.on("error", e => errors.push(String(e)));
  let confirmAnswer = true, confirms = 0, lastBlob = null;
  const html = await (await fetch(base + "/")).text();
  const dom = new JSDOM(html, {
    url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.fetch = (u, o = {}) => {
        const opts = { method: o.method || "GET", headers: o.headers };
        if (typeof o.body === "string") opts.body = o.body;
        if (/kinds=slides/.test(String(u))) started.push(String(u));
        if (/\/api\/record\/slides\//.test(String(u))) posts.push({ url: String(u), body: opts.body });
        return fetch(new URL(u, base), opts).then(r => {
          if (!/slides\.pptx/.test(String(u))) return r;
          // 이 창(jsdom)의 ArrayBuffer 로 옮겨 준다 (브라우저에서는 같은 창의 것이 온다)
          return { ok: r.ok, status: r.status, headers: r.headers,
            arrayBuffer: async () => { const b = new Uint8Array(await r.arrayBuffer()); const out = new w.Uint8Array(b.length); out.set(b); return out.buffer; } };
        });
      };
      answerSure(w, () => { confirms++; return confirmAnswer; });
      w.URL.createObjectURL = b => { lastBlob = b; return "blob:x"; }; w.URL.revokeObjectURL = () => {};
      w.HTMLAnchorElement.prototype.click = function () { if (this.download) saved.push({ name: this.download, blob: lastBlob }); };
      Object.defineProperty(w.navigator, "clipboard", { value: { writeText: t => { w.__clip = t; return Promise.resolve(); } } });
      w.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
      w.HTMLMediaElement.prototype.pause = function () {};
      w.print = () => printed.push({ view: w.document.getElementById("print-view").cloneNode(true), page: (w.document.getElementById("print-slides-page") || {}).textContent || "" });
    }
  });
  const w = dom.window, d = w.document, $ = id => d.getElementById(id);
  const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  // 내보내기 메뉴의 항목: 첫 화면에 없으면 묶음(글 받기·문서로 받기·자막·기타·공유)을 하나씩 열어 찾는다. 없으면 null
  const exp = id => {
    if (!vis("menu")) $("btn-export").click();
    const up = () => { const b = d.querySelector("#menu .mitem.up"); if (b) b.click(); }, subs = () => d.querySelectorAll("#menu .mitem.sub");
    up();
    for (let i = 0; !$(id) && i < subs().length; i++) { subs()[i].click(); if (!$(id)) up(); }
    return $(id);
  };
  const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(100); } return false; };
  const blobText = b => new Promise(res => { const r = new w.FileReader(); r.onload = () => res(String(r.result)); r.readAsText(b); });
  const blobBytes = b => new Promise(res => { const r = new w.FileReader(); r.onload = () => res(new Uint8Array(r.result)); r.readAsArrayBuffer(b); });
  const cards = () => Array.from(d.querySelectorAll("#slides-list .slidecard"));

  await until(() => w.sorigul, 3000);
  await w.sorigul.openRecord(RID);
  await until(() => vis("view-rec"), 4000);
  check("AI ready", await until(() => vis("ai-ready"), 15000));

  // 탭과 빈 화면
  check("slides tab right after the quiz tab", $("tab-slides") && $("tab-slides").textContent === "슬라이드" && $("tab-quiz").nextElementSibling === $("tab-slides"));
  $("tab-slides").click();
  check("tab selected, document parts hidden", $("tab-slides").getAttribute("aria-selected") === "true" && vis("slides-box") && !vis("doc-view") && !vis("doc-acts") && !vis("marks-panel") && !vis("quiz-box"));
  check("empty state: explanation, count choice and make button", vis("slides-empty") && /발표 슬라이드 초안/.test($("slides-empty").textContent) && /녹음/.test($("slides-empty").textContent) && vis("slides-make-row") && !vis("slides-main"));
  const counts = Array.from($("slides-n").options).map(o => o.value + "=" + o.textContent).join(",");
  check("5, 8 or 12 slides", counts === "5=5장,8=8장,12=12장", counts);
  check("make button on when AI is ready, model select behind the settings button, make-doc buttons hidden", await until(() => !$("btn-slides-make").disabled, 3000) && !vis("ai-model") && openPart(d, "btn-doc-opts") && vis("ai-model") && !vis("form-row") && !vis("lang-row") && !vis("btn-make") && !vis("btn-make-all") && $("btn-slides-make").textContent === "슬라이드 초안 만들기");

  // 만들기 (8장)
  $("slides-n").value = "8";
  $("btn-slides-make").click();
  check("request: slides, 8, chosen model", await until(() => started.length === 1, 3000) && /kinds=slides&n=8&model=gemma3/.test(started[0]), started);
  check("run box shows slide progress", await until(() => vis("ai-run") && /^슬라이드 초안을 만드는 중… \(\d\/7\)$/.test($("ai-status").textContent), 8000), $("ai-status").textContent);
  check("draft made: eight cards", await until(() => vis("slides-main") && cards().length === 8, 20000), cards().length);
  check("done toast", /슬라이드 초안을 만들었어요/.test($("toast-text").textContent), $("toast-text").textContent);
  check("tab dot", !!$("tab-slides").querySelector(".dot"));
  check("make row hidden once there is a draft", !vis("slides-make-row") && !vis("slides-empty"));
  check("count line", $("slides-count").textContent === "슬라이드 8장이에요. 받아쓴 글을 바탕으로 만들었어요.", $("slides-count").textContent);
  const z = (await server("/api/record?id=" + RID)).slides;
  const s0 = cards()[0].querySelector(".slide"), s1 = cards()[1].querySelector(".slide");
  check("first card is the title slide", s0.classList.contains("first") && s0.querySelector(".slidetitle").textContent === "화분 회의" && s0.querySelector("li").textContent === "2026.12.21" && s0.querySelector(".slidenum").textContent === "1");
  check("content card: title, bullets, number", s1.querySelector(".slidetitle").textContent === z.items[1].title && Array.from(s1.querySelectorAll("li")).map(x => x.textContent).join("|") === z.items[1].bullets.join("|") && s1.querySelector(".slidenum").textContent === "2");
  check("last card is the wrap-up", cards()[7].querySelector(".slidetitle").textContent === "정리");
  check("every card has an edit button", cards().every(c => c.querySelector(".js-slide-edit") && /고치기/.test(c.querySelector(".js-slide-edit").textContent)));
  check("no stale note", !vis("slides-stale"));

  // 고치기
  cards()[1].querySelector(".js-slide-edit").click();
  const ti = () => cards()[1].querySelector(".js-slide-title"), ta = () => cards()[1].querySelector(".js-slide-bullets");
  check("edit opens a title box and a bullet box", !!ti() && !!ta() && ti().value === z.items[1].title && ta().value === z.items[1].bullets.join("\n"));
  check("other edit buttons wait", cards().filter((c, i) => i !== 1).every(c => c.querySelector(".js-slide-edit").disabled) && $("btn-slides-new").disabled);
  ti().value = "  "; cards()[1].querySelector(".js-slide-save").click(); await sleep(100);
  check("empty title: Korean error, nothing sent", vis(cards()[1].querySelector(".slideerr")) && cards()[1].querySelector(".slideerr").textContent === "제목을 적어 주세요." && posts.length === 0);
  ti().value = "고친 제목 & <받침>"; ta().value = "- 고친 요점 하나\n둘째 줄\n\n  셋째 줄  ";
  cards()[1].querySelector(".js-slide-save").click();
  check("saved: card shows the new slide", await until(() => !ti() && cards()[1].querySelector(".slidetitle").textContent === "고친 제목 & <받침>", 3000) &&
    Array.from(cards()[1].querySelectorAll("li")).map(x => x.textContent).join("|") === "고친 요점 하나|둘째 줄|셋째 줄");
  const z2 = (await server("/api/record?id=" + RID)).slides;
  check("saved on the server through the save route", posts.length === 1 && /slides\/save\?id=/.test(posts[0].url) && z2.edited === true && z2.items[1].title === "고친 제목 & <받침>" && z2.items.length === 8 && z2.items[2].title === z.items[2].title);
  check("toast and count line say it was edited", /슬라이드를 고쳤어요/.test($("toast-text").textContent) && /고친 내용이 저장돼 있어요/.test($("slides-count").textContent));
  cards()[3].querySelector(".js-slide-edit").click();
  cards()[3].querySelector(".js-slide-title").value = "바꾸지 않을 제목";
  cards()[3].querySelector(".js-slide-cancel").click();
  check("cancel keeps the slide", !cards()[3].querySelector(".js-slide-title") && cards()[3].querySelector(".slidetitle").textContent === z.items[3].title && posts.length === 1);

  // 복사 / .txt / PDF / .pptx
  $("btn-slides-copy").click(); await sleep(50);
  const clip = w.__clip || "";
  check("copy: outline of titles and bullets", clip.indexOf("화분 회의 슬라이드 초안") === 0 && clip.indexOf("2. 고친 제목 & <받침>\n   - 고친 요점 하나\n   - 둘째 줄") > 0 && clip.indexOf("8. 정리") > 0, clip.slice(0, 200));
  $("btn-export").click();
  check("export menu has the slide items", ["btn-save-slides", "btn-pdf-slides", "btn-pptx-slides"].every(id => exp(id) && !$(id).disabled) &&
    exp("btn-save-slides").textContent.indexOf("슬라이드 글 파일 (.txt)") >= 0 && exp("btn-pdf-slides").textContent.indexOf("슬라이드를 PDF로 저장") >= 0 && $("btn-pptx-slides").textContent.indexOf("슬라이드 파일 (.pptx)") >= 0);
  exp("btn-save-slides").click(); await sleep(50);
  check(".txt export", saved.length === 1 && saved[0].name === "화분 회의_슬라이드.txt" && /2\. 고친 제목 & <받침>/.test(await blobText(saved[0].blob)), saved.map(x => x.name));
  exp("btn-pdf-slides").click();
  check("PDF export: one page per slide, landscape", await until(() => printed.length === 1, 3000) && printed[0].view.querySelectorAll(".p-slide").length === 8 &&
    printed[0].view.querySelector(".p-slide.first h2").textContent === "화분 회의" && /size: A4 landscape/.test(printed[0].page) &&
    printed[0].view.querySelectorAll(".p-slide")[1].querySelector("h2").textContent === "고친 제목 & <받침>", printed[0] && printed[0].page);
  w.dispatchEvent(new w.Event("afterprint"));
  check("landscape page rule removed after printing", !$("print-slides-page") && !$("print-view").firstChild);
  check("print rules: a page break after each slide, large type", /#print-view \.p-slide \{[^}]*break-after: page/.test(html) && /#print-view \.p-slide h2 \{ font-size: 30pt/.test(html) && /#print-view \.p-slide ul \{ font-size: 20pt/.test(html));
  exp("btn-pptx-slides").click();
  check(".pptx export", await until(() => saved.length === 2, 3000) && saved[1].name === "화분 회의_슬라이드.pptx" && saved[1].blob.type === "application/vnd.openxmlformats-officedocument.presentationml.presentation", saved.map(x => x.name));
  const want = new Uint8Array(await (await fetch(base + "/api/record/slides.pptx?id=" + RID)).arrayBuffer());
  const got = await blobBytes(saved[1].blob);
  check(".pptx bytes are the server's file", got.length === want.length && got.length > 3000 && got[0] === 0x50 && got[1] === 0x4b && got.every((b, i) => b === want[i]), [got.length, want.length]);

  // 새로 만들기 (묻는다)
  $("slides-n").value = "5";
  confirmAnswer = false; confirms = 0;
  $("btn-slides-new").click(); await sleep(200);
  check("new asks first; no keeps the draft", confirms === 1 && started.length === 1 && cards().length === 8);
  confirmAnswer = true;
  $("btn-slides-new").click();
  check("new with 5 slides starts", await until(() => started.length === 2, 3000) && /n=5/.test(started[1]));
  await sleep(300);
  check("while making: old draft stays, new/clear/edit off", $("btn-slides-new").disabled && $("btn-slides-clear").disabled && cards().length === 8 && cards()[1].querySelector(".js-slide-edit").disabled);
  $("btn-ai-cancel").click();
  check("stop: old draft kept", await until(() => vis("ai-ready") && !vis("ai-run"), 10000) && cards().length === 8 && /슬라이드 만들기를 멈췄어요/.test($("toast-text").textContent), $("toast-text").textContent);
  $("btn-slides-new").click();
  check("five slides made", await until(() => cards().length === 5, 30000), cards().length);
  check("new draft has no edits", !/고친 내용/.test($("slides-count").textContent) && cards()[1].querySelector(".slidetitle").textContent !== "고친 제목 & <받침>");

  // 지우기
  confirmAnswer = false;
  $("btn-slides-clear").click(); await sleep(300);
  check("clear asks first; no keeps it", cards().length === 5 && !!(await server("/api/record?id=" + RID)).slides);
  confirmAnswer = true;
  $("btn-slides-clear").click();
  check("clear removes it", await until(() => vis("slides-empty") && !vis("slides-main"), 3000) && (await server("/api/record?id=" + RID)).slides === null && !$("tab-slides").querySelector(".dot"));
  $("btn-export").click();
  check("export items off without a draft", exp("btn-save-slides").disabled && exp("btn-pdf-slides").disabled && exp("btn-pptx-slides").disabled);
  d.body.click();

  // 예전 초안 (스크립트가 바뀐 뒤): 바뀌었다는 안내
  await w.sorigul.openRecord(RID2);
  await until(() => vis("view-rec"), 4000);
  check("opening another record goes back to the summary tab", $("tab-summary").getAttribute("aria-selected") === "true" && !vis("slides-box"));
  $("tab-slides").click();
  await until(() => cards().length === 3, 4000);
  check("other record: its own draft, stale note", cards().length === 3 && vis("slides-stale") && /스크립트가 바뀌었어요/.test($("slides-stale").textContent) && cards()[1].querySelector(".slidetitle").textContent === "예전 제목");

  // 고치다가 저장을 누르지 않고 다른 기록을 연다: 적은 것이 있으면 저장하고, 없으면 그대로 둔다. 창을 닫으려 하면 묻는다
  const shutting = () => { const e = new w.Event("beforeunload", { cancelable: true }); w.dispatchEvent(e); return e.defaultPrevented; };
  const pen = async () => { await w.sorigul.openRecord(RID2); $("tab-slides").click(); await until(() => cards().length === 3, 4000); const b = cards()[1].querySelector(".js-slide-edit"); if (b) b.click(); return cards()[1]; };
  const sent = posts.length; await pen();
  check("left open without a change: closing asks nothing", !shutting()); await w.sorigul.openRecord(RID3); await sleep(200); check("and nothing is saved", posts.length === sent);
  (await pen()).querySelector(".js-slide-bullets").value = "떠나기 전에 적은 요점";
  check("typed but not saved: closing the window asks", shutting()); await w.sorigul.openRecord(RID3);
  check("typed but not saved: opening another record saves it", await until(async () => (await server("/api/record?id=" + RID2)).slides.items[1].bullets.join() === "떠나기 전에 적은 요점", 3000) && posts.length === sent + 1 && !shutting());
  (await pen()).querySelector(".js-slide-title").value = " "; await w.sorigul.openRecord(RID3);
  check("typed something that cannot be saved: says so", /고치던 슬라이드를 저장하지 못했어요\. 제목을 적어 주세요\./.test($("toast-text").textContent) && posts.length === sent + 1, $("toast-text").textContent);
  (await pen()).querySelector(".js-slide-cancel").click();

  // 문서 기록: 문서에 맞는 말
  await w.sorigul.openRecord(RID4);
  await until(() => vis("view-rec"), 4000);
  $("tab-slides").click();
  check("document record: tab shown, wording for a document", vis("tab-slides") && vis("slides-empty") && /문서 내용으로/.test($("slides-empty").textContent));
  $("btn-slides-make").click();
  check("document draft made", await until(() => cards().length === 5, 20000) && /본문을 바탕으로/.test($("slides-count").textContent) && cards()[0].querySelector(".slidetitle").textContent === "화단 안내서", $("slides-count").textContent);
  check("no page marks on the slides", !/\[p\.\d+\]/.test($("slides-list").textContent));
  // 고치던 칸은 그 기록의 것이다: 슬라이드가 있는 다른 기록을 열고 슬라이드 탭을 보지 않은 채 또 옮겨도 그 기록에 적히지 않는다
  (await pen()).querySelector(".js-slide-bullets").value = "앞의 기록에 적은 요점"; const was4 = JSON.stringify((await server("/api/record?id=" + RID4)).slides.items); let to = posts.length;
  await w.sorigul.openRecord(RID4); await until(() => posts.length === to + 1, 3000); const asks4 = shutting(); await w.sorigul.openRecord(RID3); await sleep(300);
  check("what was typed goes to its own record only", posts.length === to + 1 && posts[to].url.includes(RID2) && !asks4 && JSON.stringify((await server("/api/record?id=" + RID4)).slides.items) === was4, posts.slice(to).map(x => x.url));
  (await pen()).querySelector(".js-slide-cancel").click(); await w.sorigul.openRecord(RID4);

  // 너무 짧은 기록: 서버가 알려 준다
  await w.sorigul.openRecord(RID3);
  await until(() => vis("view-rec"), 4000);
  $("tab-slides").click();
  check("record without a draft: empty state", vis("slides-empty") && vis("slides-make-row") && !vis("slides-main"));
  $("btn-slides-make").click();
  check("too short: Korean error shown", await until(() => vis("ai-error") && $("ai-error").textContent === "슬라이드를 만들 글이 너무 짧아요.", 4000), $("ai-error").textContent);

  // AI가 꺼져 있으면 만들기 단추가 꺼진다
  stub.kill();
  check("AI off: make button off with a note", await until(() => $("btn-slides-make").disabled && $("slides-make-note").textContent === "AI가 준비되면 만들 수 있어요.", 20000), $("slides-make-note").textContent);

  // 휴대폰 너비: 카드는 폭에 맞춘 16:9, 글씨는 카드 폭을 따라 작아지고, 단추 줄은 넘치면 다음 줄로
  check("phone width rules", /\.slide \{[^}]*aspect-ratio: 16 \/ 9; width: 100%/.test(html) && /container-type: inline-size/.test(html) &&
    /\.slide \.slidetitle \{[^}]*font-size: clamp\(/.test(html) && /\.slidefoot \{ gap: 8px; align-items: center; flex-wrap: wrap; \}/.test(html) && /\.slide \{[^}]*background: #fff; color: #000;/.test(html));

  // 목록: 만든 기록에만 표시가 붙고, 왼쪽에 묶음이 생겨 누르면 그 기록만 남는다
  { const rs = (await server("/api/records")).records, made = rs.filter(r => r.slides === true).map(r => r.id);
    $("nav-records").click();
    const group = () => Array.from(d.querySelectorAll("#fixed-filters .fitem")).find(e => e.querySelector(".nm").textContent === "슬라이드");
    check("list: a record with slides is marked, the others carry no such key", made.length > 0 && rs.filter(r => r.slides !== true).every(r => !("slides" in r)), rs.map(r => r.slides));
    check("list: a group for them in the left column, with their number", await until(() => group() && group().querySelector(".n").textContent === String(made.length), 8000));
    if (group()) group().querySelector("button.pick").click();
    check("list: the group shows only those records", await until(() => { const ids = Array.from(d.querySelectorAll("#rec-rows tr.r")).map(r => r.getAttribute("data-id")); return ids.length === made.length && ids.every(i => made.indexOf(i) >= 0); }, 5000)); }

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
