// 문서 기록(문서 분석) 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama).
// PDF 는 진짜 pdf.js 대신 window.SORIGUL_PDFJS_LOADER 로 끼운 가짜가 지어낸 쪽을 돌려준다 (인터넷 없이).
// 글 파일(.txt)은 화면의 진짜 읽기 코드로 읽는다. 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_docs.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-docs)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, openPart, recMenu, openInfo, tipText } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-docs";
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

const RID = "20261221-140000-abcdef";      // 녹음 기록 (문서와 섞여도 예전처럼 보이는지)
// 지어낸 안내서 세 쪽: 쪽마다 글 조각 [글, x, y]. 같은 y 는 한 줄, 줄 사이가 넓으면 문단 사이
const FAKE_PAGES = [
  [["봄맞이 화단", 50, 800], ["가꾸기 안내", 140, 800], ["이 안내서는 마을 화단을 함께 가꾸는 방법을", 50, 760], ["적은 것입니다.", 50, 745], ["씨앗은 3월 둘째 주에 뿌립니다.", 50, 700]],
  [["물 주기", 50, 800], ["아침에 한 번 물을 줍니다. 견적서는 금요일까지 꽃집에 다시 보내기로 했습니다.", 50, 760]],
  [["다음 모임은 4월 첫째 주 토요일 오전 10시에 엽니다.", 50, 800], ["장갑과 모종삽을 챙겨 오세요.", 50, 785]]
];

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  fs.mkdirSync(WORK + "/Sorigul/기록", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  fs.writeFileSync(WORK + "/Sorigul/기록/" + RID + ".json", JSON.stringify({ id: RID, title: "화분 회의", filename: "화분.m4a", created: Date.now() / 1000 - 60,
    date: "2026-12-21", people: "", duration: 1200, script: "[00:00] 화분 받침 이야기를 했습니다.\n\n[00:30] 창고 정리도 이야기했습니다.",
    segments: [{ start: 0, end: 1, text: "가" }], docs: {} }));
  fs.writeFileSync(WORK + "/Sorigul/기록/_folders.json", JSON.stringify({ folders: ["자료"] }));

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
  // 이 시험은 기록을 파일 이름으로 찾으므로 'AI가 기록 제목 짓기'는 끈다 (그 기능은 run_title.js 에서 본다)
  await fetch(base + "/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ai_title: false }) });

  const errors = [], posted = [], printed = [], saved = [], gdArgs = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e.stack || e)));
  vc.on("error", e => errors.push(String(e)));
  let lastBlob = null;
  const html = await (await fetch(base + "/")).text();
  const dom = new JSDOM(html, {
    url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.fetch = (u, o = {}) => {
        const opts = { method: o.method || "GET", headers: o.headers };
        if (typeof o.body === "string") opts.body = o.body;
        if (/\/api\/doc\/start/.test(String(u))) posted.push(JSON.parse(o.body));
        return fetch(new URL(u, base), opts);
      };
      w.TextDecoder = TextDecoder;
      answerSure(w, () => true);
      w.URL.createObjectURL = b => { lastBlob = b; return "blob:x"; }; w.URL.revokeObjectURL = () => {};
      w.HTMLAnchorElement.prototype.click = function () { if (this.download) saved.push({ name: this.download, blob: lastBlob }); };
      w.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
      w.HTMLMediaElement.prototype.pause = function () {};
      w.print = () => printed.push(w.document.getElementById("print-view").cloneNode(true));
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
  const progress = [];
  new w.MutationObserver(() => { const t = $("doc-progress").textContent; if (t && progress[progress.length - 1] !== t) progress.push(t); })
    .observe($("doc-progress"), { childList: true, characterData: true, subtree: true });

  // 가짜 pdf.js: getDocument({data, cMapUrl, cMapPacked}).promise -> {numPages, getPage(i) -> {getTextContent()}}
  function fakeLib(pages, opts = {}) {
    return {
      getDocument(args) {
        gdArgs.push({ cMapUrl: args.cMapUrl, cMapPacked: args.cMapPacked, bytes: args.data && args.data.length });
        if (opts.fail) return { promise: Promise.reject(opts.fail) };
        return { promise: Promise.resolve({
          numPages: pages.length,
          getPage: async i => ({ getTextContent: async () => { await sleep(120); return { items: pages[i - 1].map(([str, x, y]) => ({ str, transform: [12, 0, 0, 12, x, y], width: str.length * 12, height: 12, hasEOL: false })) }; } }),
          destroy() { this.destroyed = true; }
        }) };
      }
    };
  }
  const pdfFile = (name = "화단 안내.pdf") => new w.File([new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55])], name, { type: "application/pdf" });

  await until(() => w.sorigul, 3000);
  // AI 가 준비된 것을 화면이 알 때까지 (녹음 기록을 열어 본다)
  await w.sorigul.openRecord(RID);
  check("AI ready", await until(() => vis("ai-ready"), 15000));
  const part = id => openPart(d, id);
  check("recording: script title, minutes/tasks tabs, time toggle in its place",
    $("script-title").textContent === "스크립트" && vis("tab-minutes") && vis("tab-tasks") && part("btn-script-view").contains($("ts-field")) && vis("ts-field") && openInfo(d).contains($("rec-people-field")) && vis("rec-people-field") && vis("rec-sub") && /녹음 길이 20분/.test($("rec-sub").textContent));

  // 홈의 '문서 요약·분석'
  w.sorigul.home();
  check("home: the document button in the AI row below the recorder and file cards", vis("card-doc") && $("card-doc").textContent === "문서 요약·분석" && !!($("card-file").compareDocumentPosition($("card-doc")) & w.Node.DOCUMENT_POSITION_FOLLOWING) &&
    /PDF나 글 파일\(\.txt, \.md\)을 올리면/.test(tipText(d, d.querySelector(".ai-row [data-tip]"))));
  $("card-doc").click();
  check("dialog opens, start disabled until a file is chosen", vis("dlg-doc") && $("btn-doc-start").disabled && $("doc-file").getAttribute("accept").indexOf(".pdf,.txt,.md") === 0);
  check("summary options: on when AI is ready, lecture form by default", $("doc-auto").checked && $("doc-form").value === "lecture" && vis("doc-form-field"));
  // 다른 종류의 파일
  w.sorigul.openDoc(new w.File(["x"], "보고서.docx"));
  check("unsupported file: Korean message, still no file", vis("doc-error") && $("doc-error").textContent === "PDF나 글 파일(.txt, .md)만 올릴 수 있어요." && $("btn-doc-start").disabled);

  // PDF: 도구를 내려받지 못함
  w.SORIGUL_PDFJS_LOADER = () => Promise.reject(new Error("network"));
  w.sorigul.openDoc(pdfFile());
  check("file chosen: name filled from the file", $("doc-name").value === "화단 안내" && !$("btn-doc-start").disabled && $("doc-file-name").textContent === "화단 안내.pdf");
  $("btn-doc-start").click();
  check("library not loaded -> message", await until(() => vis("doc-error"), 3000) && $("doc-error").textContent === "PDF를 읽는 도구를 내려받지 못했어요. 인터넷 연결을 확인해 주세요." && vis("dlg-doc") && !$("btn-doc-start").disabled, $("doc-error").textContent);
  // 스캔한 PDF
  w.SORIGUL_PDFJS_LOADER = () => fakeLib([[], [["   ", 1, 1]]]);
  $("btn-doc-start").click();
  check("no text (scanned) -> message", await until(() => vis("doc-error") && /스캔/.test($("doc-error").textContent), 3000) && $("doc-error").textContent === "글자를 찾지 못했어요. 스캔한 PDF는 아직 읽지 못해요.", $("doc-error").textContent);
  // 암호
  w.SORIGUL_PDFJS_LOADER = () => fakeLib([], { fail: Object.assign(new Error("No password given"), { name: "PasswordException" }) });
  $("btn-doc-start").click();
  check("password -> message", await until(() => /암호/.test($("doc-error").textContent), 3000) && $("doc-error").textContent === "암호가 걸린 PDF는 읽지 못해요. 암호를 푼 파일로 다시 올려 주세요.");
  w.SORIGUL_PDFJS_LOADER = () => fakeLib([], { fail: Object.assign(new Error("Invalid PDF structure."), { name: "InvalidPDFException" }) });
  $("btn-doc-start").click();
  check("broken file -> message", await until(() => /손상/.test($("doc-error").textContent), 3000));
  check("no record made by the failures", posted.length === 0 && (await server("/api/records")).records.length === 1);

  // 제대로 읽히는 PDF, 폴더와 요약
  w.SORIGUL_PDFJS_LOADER = () => fakeLib(FAKE_PAGES);
  $("doc-folder").value = "자료";
  progress.length = 0;
  $("btn-doc-start").click();
  check("progress while reading: page count", await until(() => progress.some(t => t === "PDF를 읽는 중… 2/3쪽"), 4000) && $("btn-doc-start").disabled && $("doc-name").disabled, progress);
  check("record opened after reading", await until(() => vis("view-rec") && !vis("dlg-doc") && w.document.title.indexOf("화단 안내") === 0, 8000));
  check("pdf.js asked with the Korean font maps", gdArgs.length > 0 && gdArgs[gdArgs.length - 1].cMapUrl === "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/cmaps/" && gdArgs[gdArgs.length - 1].cMapPacked === true && gdArgs[gdArgs.length - 1].bytes === 8, gdArgs);
  const req = posted[0] || {};
  check("request: pages with numbers, name, file name, folder, summary in lecture form",
    req.name === "화단 안내" && req.filename === "화단 안내.pdf" && req.folder === "자료" && req.auto === "summary" && req.form === "lecture" &&
    JSON.stringify(req.pages.map(p => p.n)) === "[1,2,3]", req);
  check("pdf text: pieces on one line joined, wide gaps become paragraph breaks",
    req.pages && req.pages[0].text === "봄맞이 화단 가꾸기 안내\n\n이 안내서는 마을 화단을 함께 가꾸는 방법을\n적은 것입니다.\n\n씨앗은 3월 둘째 주에 뿌립니다.", req.pages && req.pages[0].text);
  const docId = (await server("/api/records")).records.find(r => r.doc).id;
  const stored = await server("/api/record?id=" + docId);
  check("server record: document with 3 pages in the folder", stored.doc === true && stored.pages === 3 && stored.folder === "자료" && stored.script.indexOf("[p.1] 봄맞이 화단 가꾸기 안내\n\n이 안내서는") === 0);
  check("document view: '본문' with page headings", $("script-title").textContent === "본문" &&
    Array.from(d.querySelectorAll("#script-rows .pagehead")).map(h => h.textContent).join(",") === "1쪽,2쪽,3쪽", Array.from(d.querySelectorAll("#script-rows .pagehead")).map(h => h.textContent));
  check("no time marks or bookmarks in the text", !d.querySelector("#script-rows .stamp") && !d.querySelector("#script-rows .mark-btn") && !/\[p\./.test($("script-rows").textContent));
  check("sub line shows pages, not a length", /문서 · 3쪽/.test($("rec-sub").textContent) && !/녹음 길이/.test($("rec-sub").textContent), $("rec-sub").textContent);
  part("btn-script-more"); check("recording-only menu items hidden", vis("btn-copy") && !vis("btn-spk") && !recMenu(d, "btn-again") && !!$("rec-delete"));
  openInfo(d); check("the record's details without attendees", vis("rec-date") && !vis("rec-people-field"));
  check("recording-only parts hidden", !vis("player") && !vis("btn-script-view") && !vis("rec-who") && !vis("tab-minutes") && !vis("tab-tasks"));
  check("summary written with page marks", await until(() => d.querySelectorAll("#doc-view .stamp.pg").length > 0 && !vis("ai-run"), 20000) &&
    !d.querySelector("#doc-view .stamp:not(.pg)") && !/9:59:59/.test($("doc-view").textContent), $("doc-view").textContent.slice(0, 300));
  check("summary made in the lecture form, one-button make (no all-three)", /강의·세미나/.test($("doc-note").textContent) && part("btn-doc-more") && vis("btn-make") && !vis("btn-make-all") && $("sum-form").value === "lecture", $("doc-note").textContent);
  const pg = d.querySelector("#doc-view .stamp.pg");
  check("page mark reads 'N쪽'", /^\d+쪽$/.test(pg.textContent) && /쪽 본문 보기$/.test(pg.getAttribute("aria-label")));
  pg.click();
  const n = pg.getAttribute("data-page");
  check("pressing a page mark shows that page", d.querySelector('#script-rows .pagehead[data-page="' + n + '"]').classList.contains("flash"));
  check("goPage to a later page", w.sorigul.goPage(3) && d.querySelector('#script-rows .pagehead[data-page="3"]').classList.contains("flash"));

  // 찾기
  $("script-q").value = "모종삽"; $("script-q").dispatchEvent(new w.Event("input"));
  check("search in the text", $("script-count").textContent === "1 / 1");
  $("script-q").value = ""; $("script-q").dispatchEvent(new w.Event("input"));

  // 내보내기: 자막, 회의록, 할 일은 없다
  $("btn-export").click();
  const items = Array.from(d.querySelectorAll("#menu .mitem")).map(b => b.id), groups = d.querySelectorAll("#menu .mitem.sub").length;      // 첫 화면과 묶음 안의 것을 모두
  for (let i = 0; i < groups; i++) { d.querySelectorAll("#menu .mitem.sub")[i].click(); items.push(...Array.from(d.querySelectorAll("#menu .mitem")).map(b => b.id)); d.querySelector("#menu .mitem.up").click(); }
  check("export menu without .srt, minutes, tasks", items.indexOf("btn-srt") < 0 && items.indexOf("btn-pdf-minutes") < 0 && items.indexOf("btn-pdf-tasks") < 0 && items.indexOf("btn-save") >= 0 && items.indexOf("btn-pdf-script") >= 0, items);
  check("text export named '본문'", /본문 글 파일/.test($("btn-save").textContent));
  $("btn-save").click(); await sleep(50);
  check(".txt export keeps page marks", saved.length === 1 && saved[0].name === "화단 안내_본문.txt" && /\[p\.2\] 물 주기/.test(await blobText(saved[0].blob)), saved.map(x => x.name));
  exp("btn-pdf-script").click();
  check("PDF of the text: page column", await until(() => printed.length === 1, 3000) && printed[0].querySelector(".p-kind").textContent === "본문" &&
    Array.from(printed[0].querySelectorAll(".p-time")).map(x => x.textContent).filter(Boolean).join(",") === "1쪽,2쪽,3쪽");
  w.dispatchEvent(new w.Event("afterprint"));

  // 이 기록에 묻기
  $("ask-fab").click();
  check("ask panel: document wording", vis("ask-panel") && await until(() => vis("askp-empty"), 4000) && /이 문서에 궁금한 것을/.test($("askp-empty-note").textContent) && /이 문서에서/.test($("askp-q").placeholder) &&
    Array.from(d.querySelectorAll("#askp-starts button")).map(b => b.textContent).join("|") === "핵심 내용은 무엇인가요?|중요한 날짜나 숫자는 무엇인가요?|해야 할 일이 적혀 있나요?");
  await until(() => !$("btn-askp").disabled, 8000);
  $("askp-q").value = "견적서는 언제까지 보내나요?";
  $("askp-form").dispatchEvent(new w.Event("submit", { cancelable: true }));
  const cites = () => Array.from(d.querySelectorAll("#askp-items .js-askall-cite"));
  check("answer cites pages, invented page and time dropped", await until(() => cites().length > 0 && !vis("askp-run"), 20000) &&
    !/p\.999|999쪽|9:59:59/.test($("askp-items").textContent) && cites().every(b => /^\d+쪽$/.test(b.textContent)), $("askp-items").textContent);
  check("ask panel: says that the marks can be pressed to check", /표시를 눌러 직접 확인/.test(tipText(d, "askp-tip")));
  cites()[0].click();
  check("answer page mark scrolls the text", await until(() => !!d.querySelector("#script-rows .pagehead.flash"), 3000));
  $("askp-close").click();

  // 고치기: 쪽 표시를 지우지 않으면 쪽 머리가 그대로
  $("btn-edit-script").click();
  check("editing shows the raw text with page marks", vis("text") && $("text").value.indexOf("[p.1] ") === 0);
  $("text").value = $("text").value.replace("물 주기", "물 주는 법"); $("text").dispatchEvent(new w.Event("input"));
  $("btn-edit-script").click();
  check("edited text saved, headings kept", await until(async () => /물 주는 법/.test((await server("/api/record?id=" + docId)).script), 4000) &&
    d.querySelectorAll("#script-rows .pagehead").length === 3);

  // 목록, 홈, 달력: 길이 대신 '문서 · N쪽'
  w.sorigul.records();
  check("records list: pages instead of length", await until(() => d.querySelector('#rec-rows tr[data-id="' + docId + '"]'), 3000) &&
    d.querySelector('#rec-rows tr[data-id="' + docId + '"] td.num').textContent === "문서 · 3쪽" &&
    d.querySelector('#rec-rows tr[data-id="' + RID + '"] td.num').textContent === "20분");
  $("nav-cal").click();
  const today = d.querySelector('#cal-grid button[aria-label*="오늘"]');
  if (today) today.click();
  check("calendar day list: pages", await until(() => Array.from(d.querySelectorAll("#cal-day-list .len")).some(x => x.textContent === "문서 · 3쪽"), 3000));
  $("nav-records").click(); check("the list again", vis("rec-table") && !vis("cal"));
  w.sorigul.home();
  check("home recent list: pages", await until(() => Array.from(d.querySelectorAll("#recent .len")).some(x => x.textContent === "문서 · 3쪽"), 3000));

  // 글 파일(.txt): 화면의 진짜 읽기 코드. 홈에 끌어다 놓으면 문서 올리기 창이 열린다
  const para = i => "둘째 묶음의 " + i + "번째 문단입니다. 화단 둘레에 돌을 놓고 이름표를 붙이기로 했습니다. ".repeat(4);
  const txt = ["화단 일지", "", ...Array.from({ length: 30 }, (_, i) => para(i + 1) + "\n")].join("\n");
  const dropEv = new w.Event("drop", { cancelable: true });
  Object.defineProperty(dropEv, "dataTransfer", { value: { files: [new w.File([txt], "화단 일지.txt", { type: "text/plain" })] } });
  w.dispatchEvent(dropEv);
  check("text file dropped on home opens the document dialog", await until(() => vis("dlg-doc"), 2000) && $("doc-name").value === "화단 일지" && !vis("doc-error"));
  $("doc-auto").checked = false; $("doc-auto").dispatchEvent(new w.Event("change"));
  check("summary off hides the form choice", !vis("doc-form-field"));
  posted.length = 0;
  $("btn-doc-start").click();
  check("text file record opened", await until(() => vis("view-rec") && posted.length === 1 && w.document.title.indexOf("화단 일지") === 0, 6000));
  const tp = posted[0] && posted[0].pages || [];
  check("text split into pages of about 3,000 characters at paragraph breaks", tp.length === 2 && tp[0].text.length > 2500 && tp.every(p => p.text.length <= 3000) &&
    tp[0].text.indexOf("화단 일지\n\n둘째 묶음의 1번째") === 0 && tp.every((p, i) => p.n === i + 1) && posted[0].auto === "none", tp.map(p => p.text.length));
  check("text record: no summary started, page headings shown", !vis("ai-run") && d.querySelectorAll("#script-rows .pagehead").length === tp.length);
  // 빈 글 파일
  w.sorigul.openDoc(new w.File(["  \n\n "], "빈 파일.txt", { type: "text/plain" }));
  $("btn-doc-start").click();
  check("empty text file -> message", await until(() => vis("doc-error"), 3000) && $("doc-error").textContent === "파일에 글이 없어요. 글이 들어 있는 파일인지 확인해 주세요.");
  $("doc-cancel").click();

  // 메모장에서 저장한 글 파일: 줄바꿈이 \r\n 이거나, UTF-8 이 아니거나(EUC-KR), 앞에 표시(BOM)가 붙어 있어도 같은 글이 된다
  const readText = async (bytes, name) => { try { const r = await w.sorigul.readDocFile(new w.File([bytes], name || "글.txt")); return r.pages.map(p => p.text).join("|"); } catch (e) { return "오류: " + e.message; } };
  const TWO = "첫 문단의 첫 줄\n첫 문단의 둘째 줄\n\n둘째 문단\n둘째 문단의 둘째 줄", CRLF = TWO.replace(/\n/g, "\r\n");
  // "가나\r\n다라\r\n\r\n마바" 를 EUC-KR 로 적은 바이트
  const EUC = new Uint8Array([0xb0, 0xa1, 0xb3, 0xaa, 13, 10, 0xb4, 0xd9, 0xb6, 0xf3, 13, 10, 13, 10, 0xb8, 0xb6, 0xb9, 0xd9]);
  check("decodeText: Windows line ends keep the paragraphs, no stray \\r", await readText(CRLF) === TWO, await readText(CRLF));
  check("decodeText: old line ends (\\r) too", await readText(TWO.replace(/\n/g, "\r")) === TWO);
  check("decodeText: EUC-KR text", await readText(EUC) === "가나\n다라\n\n마바", await readText(EUC));
  check("decodeText: the mark in front is not part of the text", await readText("\uFEFF" + CRLF) === TWO);
  check("decodeText: only one definition in the page", html.split("function decodeText(").length === 2);
  // 설정의 '글 파일에서 불러오기'도 같은 것을 쓴다
  const giveStyle = f => { Object.defineProperty($("style-file"), "files", { value: [f], configurable: true }); $("style-file").dispatchEvent(new w.Event("change")); };
  giveStyle(new w.File([EUC], "회의록.txt"));
  check("decodeText: the style file is read the same way", await until(() => $("set-style").value === "가나\n다라\n\n마바", 3000), $("set-style").value);
  $("btn-style-clear").click();

  // 나눠 읽기만 따로
  const pages = w.sorigul.splitTextPages("가".repeat(7000));
  check("one long paragraph is cut into pages", pages.length === 3 && pages[0].text.length === 3000 && pages[2].text.length === 1000);
  const lined = w.sorigul.splitTextPages("첫 줄\n둘째 줄\n셋째 줄");
  check("a file with one paragraph per line keeps the lines as paragraphs", lined.length === 1 && lined[0].text === "첫 줄\n\n둘째 줄\n\n셋째 줄", lined);

  // 녹음 기록으로 돌아가면 예전 모습
  await w.sorigul.openRecord(RID);
  await until(() => vis("view-rec"), 3000);
  part("btn-script-view"); check("back to a recording: the view settings are there", vis("ts-field") && vis("script-marks"));
  openInfo(d); check("back to a recording: everything as before", $("script-title").textContent === "스크립트" && vis("tab-minutes") && vis("tab-tasks") && vis("rec-people-field") && d.querySelectorAll("#script-rows .stamp").length === 2 && !d.querySelector("#script-rows .pagehead") &&
    $("sum-form").value === "meeting");
  $("ask-fab").click(); check("back to a recording: asking about it too", await until(() => vis("askp-empty"), 4000) && /이 녹음에 궁금한 것을/.test($("askp-empty-note").textContent)); $("askp-close").click();
  $("btn-export").click();
  check("recording export menu still has .srt and minutes", !!exp("btn-srt") && !!exp("btn-pdf-minutes"));
  d.body.click(); w.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape" }));

  // 새 받아쓰기 창에서도 문서 올리기로 갈 수 있다
  w.sorigul.openNew(null);
  $("btn-new-doc").click();
  check("link from the new-transcription dialog", vis("dlg-doc") && !vis("dlg-new"));
  $("doc-cancel").click();

  // 휴대폰 너비: 첫 화면 카드는 한 줄에 하나, 대화상자는 화면 폭에 맞춘다
  check("phone width rules, and the document dialog wide enough for its two columns", /\.newgrid, \.starts \{ grid-template-columns: 1fr; \}/.test(html) && /\.starts \{ display: grid; grid-template-columns: repeat\(auto-fit, minmax\(220px, 1fr\)\);/.test(html) && /id="dlg-doc"[^>]*>\s*<div class="dialog lg">/.test(html));

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
