// 소리글 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama). 1.2.0 때 만들고 1.3.0 에서 Cohere(시험용) 검사를, 1.3.1 에서 AI 프로그램 설치 단추 검사를, 1.4.0 에서 말한 사람 나누기와 회의록 말투 검사를,
// 1.4.1 에서 자료 낱말·낱말 바로잡기·새 받아쓰기 창의 예전 회의록·요약하는 방식·참석자 합치기 검사를 더했다. 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run3.js
// 포트: 서버 47731, 가짜 Ollama 11481, Cohere 가 설치된 것처럼 띄우는 서버 47732, 설치 단추 시험 서버 47733 과 그 가짜 Ollama 11482, 말한 사람 나누기 시험 서버 47734.
// 시험용 복사본: tmp-ui/run3, tmp-ui/run3c, tmp-ui/run3i, tmp-ui/run3s
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, openPart, recMenu, openInfo, tipText } = require("./kit.js");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run3";
const PY = process.env.PY || ROOT + "/venv/bin/python";
const PORT = 47731, OPORT = 11481;
const base = "http://127.0.0.1:" + PORT;
const AUDIO = fs.readFileSync(ROOT + "/t/녹음_테스트.m4a");
const sleep = ms => new Promise(r => setTimeout(r, ms));

let pass = 0, fail = 0;
const check = (name, ok, extra) => {
  if (ok) pass++; else fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (ok || extra === undefined ? "" : " -> " + JSON.stringify(extra).slice(0, 300)));
};
const procs = [];
function stopAll() { procs.forEach(p => { try { process.kill(p.pid); } catch (e) {} }); }
process.on("exit", stopAll);

(async () => {
  // ---- 시험용 복사본 준비
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  // 첫 서버의 설치 단추는 "설치 파일을 믿을 수 없어 멈춤"을 흉내 낸다 (SORIGUL_FAKE_INSTALL=fail)
  const env = Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:" + OPORT, SORIGUL_FAKE_INSTALL: "fail", SORIGUL_FAKE_INSTALL_STEP: "0.4" });
  const srv = spawn(PY, [WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT)],
    { env, stdio: ["ignore", fs.openSync(WORK + "/server.out", "w"), fs.openSync(WORK + "/server.err", "w")] });
  procs.push(srv);
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { try { up = (await fetch(base + "/api/ping")).ok; } catch (e) {} if (!up) await sleep(250); }
  if (!up) { console.log("FAIL server did not start"); process.exit(1); }

  const server = async p => (await fetch(base + p)).json();
  // 이 시험은 기록을 파일 이름으로 찾으므로 'AI가 기록 제목 짓기'는 끈다 (그 기능은 run_title.js 에서 본다)
  await fetch(base + "/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ai_title: false }) });
  const errors = [], starts = [], aiStarts = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e.stack || e)));
  vc.on("error", e => errors.push(String(e)));
  const html = await (await fetch(base + "/")).text();
  const dom = new JSDOM(html, {
    url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.fetch = (u, o = {}) => {
        const opts = { method: o.method || "GET", headers: o.headers };
        if (typeof o.body === "string") opts.body = o.body; else if (o.body) opts.body = AUDIO;
        if (String(u).startsWith("/api/start")) starts.push(String(u));
        if (String(u).startsWith("/api/ai/start")) aiStarts.push(String(u));
        return fetch(new URL(u, base), opts);
      };
      answerSure(w, () => true);
      w.URL.createObjectURL = () => "blob:x"; w.URL.revokeObjectURL = () => {};
      w.HTMLAnchorElement.prototype.click = function () { w.__dl = this.download; };
      w.__played = 0;
      w.HTMLMediaElement.prototype.play = function () { w.__played++; return Promise.resolve(); };
      w.HTMLMediaElement.prototype.pause = function () {}; w.HTMLMediaElement.prototype.load = function () {};
      Object.defineProperty(w.navigator, "clipboard", { value: { writeText: t => { w.__clip = t; return Promise.resolve(); } } });
      w.__mic = "deny";
      Object.defineProperty(w.navigator, "mediaDevices", { value: { getUserMedia: () => w.__mic === "deny"
        ? Promise.reject(Object.assign(new Error("denied"), { name: "NotAllowedError" }))
        : Promise.resolve({ getTracks: () => [{ stop() { w.__trackStopped = true; } }] }) } });
      w.MediaRecorder = class {
        constructor(stream, opts) { this.state = "inactive"; this.opts = opts; w.__mr = this; }
        static isTypeSupported(t) { return t === "audio/webm;codecs=opus"; }
        start() { this.state = "recording"; }
        pause() { this.state = "paused"; }
        resume() { this.state = "recording"; }
        stop() { this.state = "inactive"; setTimeout(() => { this.ondataavailable({ data: new w.Blob([new Uint8Array(300)]) }); this.onstop(); }, 20); }
      };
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
  const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(120); } return false; };
  const type = (id, v, ev) => { const e = typeof id === "string" ? $(id) : id; e.value = v; e.dispatchEvent(new w.Event(ev || "input", { bubbles: true })); };
  const key = (e, k, extra) => e.dispatchEvent(new w.KeyboardEvent("keydown", Object.assign({ key: k, bubbles: true }, extra || {})));
  const menuItem = text => Array.from(d.querySelectorAll("#menu button")).find(b => b.textContent.trim() === text);
  const savedOk = () => until(() => $("save-state").textContent === "저장됨", 5000);
  const rowsText = () => Array.from(d.querySelectorAll("#rec-rows tr")).map(tr => tr.querySelector(".ttl b").textContent);

  // ================================================================ 홈
  await until(() => vis("recent-empty"), 4000);
  check("home first, nav highlighted", vis("view-home") && !vis("view-rec") && $("nav-home").getAttribute("aria-current") === "page");
  check("home empty state + date", vis("recent-empty") && /^\d{4}년 \d{1,2}월 \d{1,2}일 .요일$/.test($("today").textContent), $("today").textContent);
  check("light theme by default", d.documentElement.getAttribute("data-theme") === "light");
  check("quiet privacy line", d.querySelector("footer.quiet").textContent.includes("이 컴퓨터 밖으로 나가지 않아요"));
  check("AI hint on home when AI missing", await until(() => vis("home-ai"), 9000) && $("home-ai-text").textContent.includes("설치"));
  $("btn-home-ai").click();
  check("AI guide dialog from home", vis("dlg-ai") && vis("home-ai-install"));
  // 설치 단추: 누르면 진행 상자가 뜨고, 설치 파일을 믿을 수 없으면 멈추고 '직접 설치하기'를 권한다
  const hq = sel => $("home-ai-install").querySelector(sel);
  check("install button + manual link in guide", vis(hq(".js-ai-install")) && hq(".js-ai-install").textContent === "AI 프로그램 설치하기" && vis(hq(".js-ai-page")) && !vis(hq(".js-inst-run")) && !vis(hq(".js-inst-error")));
  hq(".js-ai-install").click();
  check("install: progress box replaces the button", await until(() => vis(hq(".js-inst-run")) && !vis(hq(".js-inst-idle")), 4000));
  check("install: download status + size", await until(() => hq(".js-inst-status").textContent.includes("내려받는 중") && /MB \/ .*(MB|GB)/.test(hq(".js-inst-sub").textContent), 3000), [hq(".js-inst-status").textContent, hq(".js-inst-sub").textContent]);
  check("install: bar shows a share while downloading", !hq(".js-inst-bar").classList.contains("busy") && /%$/.test(hq(".js-inst-fill").style.width), hq(".js-inst-fill").style.width);
  check("install: second start refused while running", (await fetch(base + "/api/ai/install", { method: "POST" })).status === 409);
  check("install: refused installer -> error + manual way", await until(() => vis(hq(".js-inst-error")) && vis(hq(".js-inst-idle")), 8000) && hq(".js-inst-error").textContent.includes("확인하지 못해 설치하지 않았어요") && hq(".js-inst-error").textContent.includes("직접 설치하기") && !hq(".js-ai-install").disabled, hq(".js-inst-error").textContent);
  check("install: error also in the record pane guide", $("ai-install").querySelector(".js-inst-error").textContent.includes("설치하지 않았어요"));
  check("install: server keeps the failed state", ((await server("/api/state?ai=1")).ai.install || {}).status === "error" && (await server("/api/state?ai=1")).ai.install.manual === true);
  key(d.body, "Escape");
  check("Esc closes dialog", !vis("dlg-ai"));

  // ================================================================ 단어장
  $("nav-settings").click();
  check("the word list and the people list are in the settings, under 기능", vis("dlg-settings") && $("setgrp-tools").contains($("nav-vocab")) && $("setgrp-tools").contains($("nav-people")) && vis("nav-vocab") && vis("nav-people"));
  $("nav-vocab").click();
  check("vocab view", vis("view-vocab") && !vis("dlg-settings") && $("nav-settings").getAttribute("aria-current") === "page" && vis("vocab-empty"));
  type("vocab-input", "김민지"); key($("vocab-input"), "Enter");
  check("vocab add with Enter", await until(() => d.querySelectorAll("#vocab-list .chip").length === 1, 3000) && $("vocab-count").textContent === "1 / 50", $("vocab-count").textContent);
  type("vocab-input", "가"); $("btn-vocab-add").click();
  check("vocab server error shown", await until(() => vis("vocab-error") && $("vocab-error").textContent.includes("2자에서 24자"), 3000), $("vocab-error").textContent);
  type("vocab-input", "김민지"); $("btn-vocab-add").click();
  check("vocab duplicate message", vis("vocab-error") && $("vocab-error").textContent.includes("이미"));
  type("vocab-input", "소리글"); $("btn-vocab-add").click();
  await until(() => d.querySelectorAll("#vocab-list .chip").length === 2, 3000);
  d.querySelectorAll("#vocab-list .chip button")[1].click();
  check("vocab remove", await until(() => d.querySelectorAll("#vocab-list .chip").length === 1, 3000) && !vis("vocab-error"));
  check("vocab saved on server", JSON.stringify((await server("/api/vocab")).words) === '["김민지"]');

  // ================================================================ 폴더
  $("nav-records").click();
  check("records view empty state", vis("view-records") && await until(() => vis("list-empty") && $("list-empty").textContent.includes("아직 기록이 없어요"), 3000));
  const addFolder = async name => {
    $("btn-add-folder").click(); await sleep(30);
    type("name-input", name); $("name-ok").click();
    return until(() => !vis("dlg-name"), 3000);
  };
  check("add folder 회사", await addFolder("회사") && $("folder-list").textContent.includes("회사"));
  check("filter switches to new folder", $("list-title").textContent === "회사");
  await addFolder("집");
  $("btn-add-folder").click(); type("name-input", "회사"); $("name-ok").click();
  check("duplicate folder error in dialog", await until(() => vis("name-error") && $("name-error").textContent.includes("같은 이름"), 3000), $("name-error").textContent);
  $("name-cancel").click();
  const folderMore = name => Array.from(d.querySelectorAll("#folder-list .fitem")).find(f => f.querySelector(".nm").textContent === name).querySelector(".more");
  folderMore("집").click();
  check("folder menu opens", vis("menu") && !!menuItem("이름 바꾸기"));
  menuItem("이름 바꾸기").click();
  check("rename dialog prefilled", vis("dlg-name") && $("name-input").value === "집");
  type("name-input", "우리 집"); $("name-ok").click();
  check("folder renamed", await until(async () => JSON.stringify((await server("/api/folders")).folders) === '["회사","우리 집"]', 3000) && $("list-title").textContent === "우리 집");

  // ================================================================ 설정
  $("nav-settings").click();
  check("settings dialog", vis("dlg-settings") && $("theme-light").checked && $("set-keep-audio").checked && /1\.7\.0/.test($("ver").textContent), $("ver").textContent);
  $("theme-dark").checked = true; $("theme-dark").dispatchEvent(new w.Event("change", { bubbles: true }));
  check("dark theme applied", d.documentElement.getAttribute("data-theme") === "dark");
  check("theme saved on server", await until(async () => (await server("/api/settings")).theme === "dark", 3000));
  $("set-keep-audio").checked = false; $("set-keep-audio").dispatchEvent(new w.Event("change", { bubbles: true }));
  check("keep_audio off saved", await until(async () => (await server("/api/settings")).keep_audio === false, 3000));
  $("set-keep-audio").checked = true; $("set-keep-audio").dispatchEvent(new w.Event("change", { bubbles: true }));
  $("theme-light").checked = true; $("theme-light").dispatchEvent(new w.Event("change", { bubbles: true }));
  check("settings restored", await until(async () => { const s = await server("/api/settings"); return s.keep_audio === true && s.theme === "light"; }, 3000) && d.documentElement.getAttribute("data-theme") === "light");
  $("set-done").click();

  // ================================================================ 새 받아쓰기 창
  $("nav-home").click(); await sleep(50);
  $("card-file").click();
  check("new dialog opens", vis("dlg-new") && $("btn-start").disabled && $("lang").value === "ko");
  $("new-adv-btn").click();      // 정확도·요약 틀·단어장·메모는 ‘자세한 설정’ 안에 있다. 펴 둔 것은 다음에 열 때도 펴져 있다
  check("auto defaults to none with note (AI missing)", $("auto").value === "none" && $("auto-note").textContent.includes("준비되지"), $("auto-note").textContent);
  await until(() => !$("use-vocab").disabled, 3000);
  check("vocab option shows count", !$("use-vocab").disabled && $("vocab-note").textContent.includes("1개"), $("vocab-note").textContent);
  const ev = new w.Event("drop", { bubbles: true }); ev.dataTransfer = { files: [new w.File([new Uint8Array(10)], "회의 녹음.m4a")] };
  w.dispatchEvent(ev);
  check("file chosen by drop", $("file-name").textContent === "회의 녹음.m4a" && !$("btn-start").disabled);
  // Cohere(시험용): 설치되지 않았으면 시작하지 않고 안내한다
  const coh = d.querySelector('input[name="quality"][value="cohere"]');
  check("cohere trial option shown", !!coh && coh.closest("label").textContent.includes("시험용") && coh.closest("label").textContent.includes("단어장"));
  coh.checked = true; coh.dispatchEvent(new w.Event("change", { bubbles: true }));
  check("cohere not installed hint", await until(() => $("model-hint").textContent.includes("Cohere 엔진 설치"), 3000), $("model-hint").textContent);
  const nStarts = starts.length;
  $("btn-start").click(); await sleep(200);
  check("cohere not installed: no job, message in dialog", starts.length === nStarts && vis("dlg-new") && vis("new-error") &&
    $("new-error").textContent.includes("Cohere 엔진 설치") && (await server("/api/state")).job === null, $("new-error").textContent);
  const cres = await fetch(base + "/api/start?name=a.m4a&quality=cohere", { method: "POST", body: AUDIO });
  check("API refuses cohere when not installed", cres.status === 400 && (await cres.json()).error.includes("Cohere 엔진 설치"));
  const fast = d.querySelector('input[name="quality"][value="fast"]'); fast.checked = true; fast.dispatchEvent(new w.Event("change", { bubbles: true }));
  // 자동으로 만드는 요약의 틀: '요약만'이나 '세 가지'를 고를 때만 보인다. 만든 틀이 없으면 기본 틀만 고를 수 있다
  check("auto form: hidden while nothing is made automatically", !vis("auto-form-field") && $("auto-form").value === "meeting");
  $("auto").value = "summary"; $("auto").dispatchEvent(new w.Event("change"));
  check("auto form: shown for an automatic summary, meeting by default, same choices as the record view",
    vis("auto-form-field") && $("auto-form").value === "meeting" && Array.from($("auto-form").options).map(o => o.value + ":" + o.textContent).join() === "meeting:회의,lecture:강의·세미나,interview:면담·인터뷰,call:통화·상담,weekly:주간 회의,one_on_one:1:1 면담,client:고객 미팅,talk:인터뷰,class:강의·수업,brainstorm:브레인스토밍,project:프로젝트 점검,phone:전화 통화,seminar:세미나·발표,training:교육·온보딩" &&
    /결정된 것/.test($("auto-form-note").textContent), $("auto-form-note").textContent);
  check("auto form: 내 틀 is not offered before one is made", !$("auto-form").querySelector("optgroup") && !Array.from($("auto-form").options).some(o => o.value === "custom"));
  const nStartsC = starts.length;
  $("auto-form-field").querySelector(".js-forms").click();
  check("auto form: 틀 관리 opens over the dialog and starts nothing", await until(() => vis("dlg-forms") && $("forms-built").children.length === 14, 3000) && vis("dlg-new") && starts.length === nStartsC, $("forms-built").children.length);
  $("forms-done").click();
  check("auto form: the dialog is still there afterwards", !vis("dlg-forms") && vis("dlg-new"));
  $("auto").value = "none"; $("auto").dispatchEvent(new w.Event("change"));
  check("auto form: hidden again when nothing is made automatically", !vis("auto-form-field"));
  $("auto-form").value = "meeting"; $("auto-form").dispatchEvent(new w.Event("change"));
  $("new-error").classList.add("hidden");
  $("auto").value = "summary"; $("new-folder").value = "회사"; $("use-vocab").checked = true;
  type("new-memo", "첫 메모: 고객 미팅");
  $("btn-start").click();
  await sleep(200);
  const su = starts[starts.length - 1] || "", sq = new URL(su, base).searchParams;
  check("start request carries options", sq.get("name") === "회의 녹음.m4a" && sq.get("lang") === "ko" && sq.get("quality") === "fast" &&
    sq.get("folder") === "회사" && sq.get("vocab") === "1" && sq.get("auto") === "summary" && sq.get("memo") === "첫 메모: 고객 미팅", su);
  check("auto form: the meeting form sends no form (the request is as before)", !sq.has("form"), su);
  check("options remembered", JSON.parse(w.localStorage.getItem("sorigul.newOptions")).folder === "회사" && JSON.parse(w.localStorage.getItem("sorigul.newOptions")).autoForm === "meeting");
  check("run view after start", vis("view-run") && !vis("dlg-new"));
  let sawPct = false, sawJob = null;
  for (let i = 0; i < 120 && !vis("view-rec"); i++) {
    if (/받아쓰는 중… \d+%/.test($("run-status").textContent)) sawPct = true;
    if (!sawJob) { const st = await server("/api/state"); if (st.job && st.job.status !== "done") sawJob = st.job; }
    await sleep(150);
  }
  check("saw transcribing percent", sawPct);
  check("server job has folder/vocab/auto/hotwords", sawJob && sawJob.folder === "회사" && sawJob.vocab === true && sawJob.auto === "summary" && sawJob.hotwords === "김민지", sawJob && { f: sawJob.folder, v: sawJob.vocab, a: sawJob.auto, h: sawJob.hotwords });

  // ================================================================ 기록 화면
  check("record view opens when done", vis("view-rec") && $("nav-records").getAttribute("aria-current") === "page");
  const rid = (await server("/api/records")).records[0].id;
  check("title, folder, memo filled", $("rec-title").value === "회의 녹음" && $("rec-folder").value === "회사" && $("memo").value === "첫 메모: 고객 미팅", [$("rec-title").value, $("rec-folder").value]);
  check("note after transcription", $("saved-note").textContent.includes("다 받아썼어요"));
  check("engine shown in record details", $("rec-sub").textContent.includes("받아쓰기 엔진: 기본(빠르게)"), $("rec-sub").textContent);
  const srows = d.querySelectorAll("#script-rows .srow");
  check("read mode rows with stamps", srows.length >= 2 && srows[0].querySelector(".stamp").textContent === "00:00" && srows[0].querySelector(".stext").textContent.startsWith("시험 문장 1번"), srows.length && srows[0].textContent);
  check("textarea hidden in read mode", !vis("text") && vis("script-rows"));
  check("player shown with audio src", vis("player") && $("audio").getAttribute("src") === "/api/record/audio?id=" + rid && $("audio").getAttribute("preload") === "metadata");
  check("audio endpoint serves kept file", (await fetch(base + "/api/record/audio?id=" + rid)).status === 200);
  check("summary tab selected by default", $("tab-summary").getAttribute("aria-selected") === "true" && $("tab-memo").getAttribute("aria-selected") === "false");

  // 찾기
  type("script-q", "문장 2");
  const nMarks = d.querySelectorAll("#script-rows mark").length;
  check("script search highlights + count", nMarks >= 1 && $("script-count").textContent === "1 / " + nMarks && d.querySelector("#script-rows mark.cur"), $("script-count").textContent);
  type("script-q", "시험");
  const nAll = d.querySelectorAll("#script-rows mark").length;
  $("script-next").click();
  check("search next moves current", $("script-count").textContent === "2 / " + nAll && d.querySelectorAll("#script-rows mark")[1].classList.contains("cur"), $("script-count").textContent);
  $("script-prev").click(); $("script-prev").click();
  check("search prev wraps", $("script-count").textContent === nAll + " / " + nAll);
  type("script-q", "없는말");
  check("search no match", $("script-count").textContent === "없어요" && !d.querySelector("#script-rows mark"));
  type("script-q", "");

  // 시간 누르기
  const st2 = d.querySelectorAll("#script-rows .srow .stamp")[1];
  const t2 = Number(st2.getAttribute("data-t"));
  const played0 = w.__played;
  st2.click();
  check("stamp click seeks + plays", $("audio").currentTime === t2 && w.__played === played0 + 1 && st2.closest(".srow").classList.contains("now"), { t: $("audio").currentTime, t2 });
  check("stamp click marks the row's first sentence", st2.closest(".srow").querySelectorAll(".sent.now").length === 1 && st2.closest(".srow").querySelector(".sent") === st2.closest(".srow").querySelector(".sent.now") && d.querySelectorAll("#script-rows .sent.now").length === 1);
  check("every row is made of sentence spans", Array.from(d.querySelectorAll("#script-rows .stext")).every(x => x.children.length >= 1 && Array.from(x.children).every(c => c.classList.contains("sent"))));
  $("speed").value = "1.5"; $("speed").dispatchEvent(new w.Event("change"));
  check("speed select", $("audio").playbackRate === 1.5);

  // 고치기
  $("btn-edit-script").click();
  check("edit mode shows textarea", vis("text") && !vis("script-rows") && $("btn-edit-script").textContent.includes("다 고쳤어요") && $("script-q").disabled);
  type("text", $("text").value + "\n\n[00:30] 직접 덧붙인 문장.");
  check("script autosave", await savedOk() && (await server("/api/record?id=" + rid)).script.includes("[00:30] 직접 덧붙인 문장."));
  $("btn-edit-script").click();
  const last = Array.from(d.querySelectorAll("#script-rows .srow")).pop();
  check("back to read mode re-parsed", vis("script-rows") && last.querySelector(".stamp").textContent === "00:30" && last.querySelector(".stext").textContent === "직접 덧붙인 문장.");

  // 읽고 있는 문장에 배경색: 문장 나누기, 문장 누르기, 찾기와 함께 쓰기
  const ss = t => w.sorigul.splitSentences(t).map(r => t.slice(r[0], r[1]));
  check("splitSentences on marks", JSON.stringify(ss("첫째예요. 둘째죠? 셋째!")) === '["첫째예요. ","둘째죠? ","셋째!"]', ss("첫째예요. 둘째죠? 셋째!"));
  check("splitSentences keeps 3.5 and covers all", ss("값은 3.5 정도예요. 끝").join("") === "값은 3.5 정도예요. 끝" && ss("값은 3.5 정도예요. 끝").length === 2);
  const longT = Array(40).fill("문장부호 없이 길게 이어지는 말").join(" ");
  check("splitSentences cuts long unpunctuated text at spaces", ss(longT).length > 5 && ss(longT).every(x => x.length <= 90) && ss(longT).join("") === longT, ss(longT).map(x => x.length));
  $("btn-edit-script").click();
  type("text", $("text").value + "\n\n[00:40] 첫째 문장이에요. 둘째 문장이에요? 셋째 문장.");
  await savedOk();
  $("btn-edit-script").click();
  const lastRow = Array.from(d.querySelectorAll("#script-rows .srow")).pop();
  const sp = () => Array.from(lastRow.querySelectorAll(".sent"));
  check("three sentence spans in the new paragraph", sp().length === 3 && sp()[1].textContent === "둘째 문장이에요? " && lastRow.querySelector(".stext").textContent === "첫째 문장이에요. 둘째 문장이에요? 셋째 문장.", sp().map(x => x.textContent));
  const playedS = w.__played;
  sp()[1].click();
  const tS = $("audio").currentTime;
  check("sentence click plays from inside the paragraph", tS > 40 && w.__played === playedS + 1 && sp()[1].classList.contains("now") && !sp()[0].classList.contains("now") && lastRow.classList.contains("now") && d.querySelectorAll("#script-rows .sent.now").length === 1, tS);
  sp()[2].click();
  check("later sentence is later", $("audio").currentTime > tS && sp()[2].classList.contains("now") && !sp()[1].classList.contains("now"), $("audio").currentTime);
  type("script-q", "문장");
  check("search marks live inside sentence spans, highlight kept", sp().length === 3 && sp().every(x => x.querySelectorAll("mark").length === 1) && sp()[2].classList.contains("now") && lastRow.querySelector(".stext").textContent === "첫째 문장이에요. 둘째 문장이에요? 셋째 문장.");
  type("script-q", "");
  lastRow.querySelector(".stamp").click();
  check("stamp click goes back to the first sentence", $("audio").currentTime === 40 && sp()[0].classList.contains("now") && !sp()[2].classList.contains("now"));

  // 자주 나온 낱말: topWords 함수
  const tw = (t, n) => w.sorigul.topWords(t, n || 10);
  const twWords = (t, n) => tw(t, n).map(x => x.word);
  let twr = tw("도감이 좋아요. 도감을 봤어요. 도감은 새것. 도감. 지도가 있고 지도를 펴고 지도에서 찾고");
  check("topWords strips particles + orders by count", JSON.stringify(twr) === '[{"word":"도감","count":4},{"word":"지도","count":3}]', twr);
  check("topWords drops fillers", twWords("그래서 이제 그래서 이제 그래서 이제 그래서 이제 회의 회의 회의").join() === "회의", twWords("그래서 이제 그래서 이제 그래서 이제 그래서 이제 회의 회의 회의"));
  check("topWords drops verb forms", twWords("됩니다 됩니다 됩니다 하고요 하고요 하고요 했는데 했는데 했는데 예산 예산 예산").join() === "예산");
  check("topWords needs 3 times", twWords("예산이 예산을 일정이 일정을 일정은").join() === "일정");
  const many = ["사과", "포도", "수박", "참외", "딸기", "자두", "앵두", "살구", "매실", "유자", "모과", "대추"].map((x, i) => Array(3 + (i % 2)).fill(x).join(" ")).join(" ");
  twr = twWords(many);
  check("topWords at most 10, ties by first appearance", twr.length === 10 && twr[0] === "포도" && twr[5] === "대추" && twr[6] === "사과" && twr[9] === "앵두", twr);
  check("topWords ignores stamps and numbers", twWords("[12:40] 서버 [12:40] 서버 [12:40] 서버 2026 2026 2026 40 40 40").join() === "서버", twWords("[12:40] 서버 [12:40] 서버 [12:40] 서버 2026 2026 2026"));
  check("topWords Latin case-insensitive, first form shown", JSON.stringify(tw("Wwise 연동, wwise 설정, WWISE 버전")) === '[{"word":"Wwise","count":3}]', tw("Wwise 연동, wwise 설정, WWISE 버전"));

  // 자주 나온 낱말: 화면
  const scriptKeep = $("text").value;
  const kwChips = () => Array.from(d.querySelectorAll("#script-kw-chips button.kw"));
  check("keyword row exists, hidden for few repeats", !!$("script-kw") && $("script-kw").hidden && d.querySelector("#script-kw .kw-label").textContent === "자주 나온 낱말", kwChips().map(b => b.textContent));
  const editScript = async t => { $("btn-edit-script").click(); type("text", t); await savedOk(); $("btn-edit-script").click(); };
  await editScript("[00:00] 오늘 회의를 시작합니다.\n[00:05] 예산과 일정을 봅니다.\n[00:10] 마지막으로 정리합니다.");
  check("keyword row hidden with no repeated words", $("script-kw").hidden && kwChips().length === 0);
  await editScript("[00:00] 도감이 나왔어요. 도감을 고치고 배포 일정도 봐요.\n[00:05] 도감은 크고, 배포는 다음 주예요. 예산 예산 예산.\n[00:10] 그래서 도감 배포를 마쳐요. 이제 이제 이제 그래서 그래서.");
  const chipWords = kwChips().map(b => b.textContent);
  check("keyword chips after edit + save", !$("script-kw").hidden && chipWords[0] === "도감" && chipWords.includes("배포") && chipWords.includes("예산") && !chipWords.includes("그래서") && !chipWords.includes("이제") && kwChips().every(b => b.type === "button" && b.getAttribute("aria-pressed") === "false"), chipWords);
  kwChips()[0].click();
  const kwMarks = d.querySelectorAll("#script-rows mark").length;
  check("keyword chip runs search", $("script-q").value === "도감" && kwMarks === 4 && !!d.querySelector("#script-rows mark.cur") && $("script-count").textContent === "1 / 4" && kwChips()[0].getAttribute("aria-pressed") === "true" && kwChips()[1].getAttribute("aria-pressed") === "false", { q: $("script-q").value, kwMarks });
  kwChips()[0].click();
  check("keyword chip again clears search", $("script-q").value === "" && !d.querySelector("#script-rows mark") && kwChips().every(b => b.getAttribute("aria-pressed") === "false"));
  type("script-q", "배포");
  check("typed search marks matching chip", kwChips().find(b => b.textContent === "배포").getAttribute("aria-pressed") === "true");
  type("script-q", "");
  $("btn-edit-script").click();
  check("keyword row hidden while editing", $("script-kw").hidden);
  type("text", scriptKeep); await savedOk(); $("btn-edit-script").click();
  check("script restored after keyword checks", (await server("/api/record?id=" + rid)).script === scriptKeep && $("script-kw").hidden);

  // 제목, 날짜, 참석자, 별, 폴더
  type("rec-title", "주간 회의"); type("rec-people", "김민지, 박준호"); type("rec-date", "2026-12-10", "change");
  recMenu(d, "rec-star").click(); $("rec-folder").value = ""; $("rec-folder").dispatchEvent(new w.Event("change"));
  await savedOk();
  let r = await server("/api/record?id=" + rid);
  check("autosave title/people/date/star/folder", r.title === "주간 회의" && r.people === "김민지, 박준호" && r.date === "2026-12-10" && r.star === true && r.folder === "" && recMenu(d, "rec-star").textContent === "중요 표시 끄기", { t: r.title, s: r.star, f: r.folder, d: r.date });
  $("btn-rec-more").click();      // 메뉴를 닫는다
  $("rec-folder").value = "회사"; $("rec-folder").dispatchEvent(new w.Event("change"));
  await savedOk();
  check("folder change saved", (await server("/api/record?id=" + rid)).folder === "회사");

  // 메모
  $("tab-memo").click();
  check("memo tab", vis("memo-panel") && !vis("doc-panel") && $("tab-memo").getAttribute("aria-selected") === "true" && !!$("tab-memo").querySelector(".dot"));
  type("memo", "다음 주에 견적 다시 보기");
  check("memo autosave", await savedOk() && (await server("/api/record?id=" + rid)).memo === "다음 주에 견적 다시 보기");

  // ================================================================ AI 글
  $("tab-summary").click();
  check("install guide when AI missing", await until(() => vis("ai-install"), 9000) && !vis("ai-ready"));
  check("empty doc message", vis("doc-empty") && $("doc-empty").textContent.includes("아직 만든 요약"));
  $("btn-make-all").click(); await sleep(200);
  check("no AI job without AI", (await server("/api/state")).ai_job === null);

  const stub = spawn(PY, [ROOT + "/stub/fake_ollama.py", String(OPORT), "--slow"], { stdio: "ignore" });
  procs.push(stub);
  check("ready bar once AI runs", await until(() => vis("ai-ready"), 15000) && !vis("ai-install"));
  check("model option says download", ($("ai-model").options[0] || {}).textContent.includes("내려받기"));
  check("make label", $("btn-make-label").textContent === "요약 만들기");
  $("btn-make-all").click();
  check("AI run box appears", await until(() => vis("ai-run"), 5000));
  let sawPull = false, sawWrite = false, sawLive = false, sawLock = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 120000 && vis("ai-run")) {
    if ($("ai-status").textContent.includes("내려받는") && /KB|MB/.test($("ai-sub").textContent)) sawPull = true;
    if ($("ai-status").textContent.includes("요약 쓰는 중… (1/3)")) sawWrite = true;
    if ($("btn-doc-edit").disabled) sawLock = true;
    if ($("doc-view").textContent.includes("한눈에")) sawLive = true;
    await sleep(100);
  }
  check("saw model download progress", sawPull);
  check("saw writing status (1/3)", sawWrite);
  check("live text while writing, editing locked", sawLive && sawLock);
  await until(() => !$("btn-doc-edit").disabled && $("doc-view").querySelector("h4"), 4000);
  const h4 = $("doc-view").querySelector("h4");
  check("summary rendered with headings + bullets", h4 && h4.textContent === "한눈에 보기" && $("doc-view").querySelectorAll("li").length >= 3, $("doc-view").textContent.slice(0, 60));
  check("no raw markdown marks", !$("doc-view").textContent.includes("##"));
  const dstamps = $("doc-view").querySelectorAll(".stamp");
  check("document stamps are buttons", dstamps.length >= 3 && dstamps[1].textContent === "00:03", dstamps.length);
  check("make label becomes remake", $("btn-make-label").textContent === "요약 다시 만들기");
  check("dots on summary/minutes/tasks/memo", d.querySelectorAll("#tabs .dot").length === 4);
  const p0 = w.__played; dstamps[1].click();
  const flashed = d.querySelector("#script-rows .srow.flash");
  check("doc stamp seeks audio + flashes row", $("audio").currentTime === 3 && w.__played === p0 + 1 && flashed && Number(flashed.querySelector(".stamp").getAttribute("data-t")) <= 3, $("audio").currentTime);

  // 할 일
  $("tab-tasks").click();
  const cards = d.querySelectorAll("#people .person");
  check("task cards per person", vis("people") && cards.length === 3 && cards[0].querySelector("h4 span").textContent === "김민지 (2)", cards.length);
  cards[0].querySelector("button").click(); await sleep(80);
  check("copy one person's tasks", w.__clip === "[주간 회의] 김민지 할 일\n- 견적서 다시 보내기 (기한: 금요일)\n- 고객사에 일정 확인 (기한: 12월 15일)", w.__clip);
  $("btn-doc-edit").click();
  check("doc edit mode", vis("doc") && !vis("people") && $("doc").value.includes("김민지 | 견적서"));
  type("doc", $("doc").value + "\n이서연 | 장소 답사 | 다음 주 | 직접 추가\n");
  await savedOk();
  $("btn-doc-edit").click();
  check("cards follow edits", d.querySelectorAll("#people .person").length === 4 && !vis("doc"), [d.querySelectorAll("#people .person").length, vis("doc"), vis("people"), $("btn-doc-edit").textContent]);
  check("tasks autosave", (await server("/api/record?id=" + rid)).docs.tasks.text.includes("이서연 | 장소 답사"));

  // 회의록
  $("tab-minutes").click();
  check("minutes rendered", $("doc-view").querySelector("h3").textContent === "회의록" && !vis("people"));
  $("btn-doc-save").click();
  check("minutes download name", w.__dl === "주간 회의_회의록.txt", w.__dl);
  $("btn-doc-copy").click(); await sleep(80);
  check("copy whole doc", (w.__clip || "").startsWith("# 회의록"));

  // 다시 만들다가 그만두면 전 글이 남는다
  $("tab-summary").click();
  const before = (await server("/api/record?id=" + rid)).docs.summary.text;
  $("btn-make").click();
  check("rewrite started", await until(() => vis("ai-run") && $("ai-status").textContent.includes("요약 쓰는 중"), 8000), $("ai-status").textContent);
  await sleep(900);
  $("btn-ai-cancel").click();
  check("cancel returns to ready", await until(() => vis("ai-ready") && !vis("ai-run"), 8000));
  await sleep(700);
  check("old summary kept after cancel", (await server("/api/record?id=" + rid)).docs.summary.text === before && $("doc-view").querySelector("h4").textContent === "한눈에 보기");

  // 내보내기
  $("btn-export").click();
  check("export menu", vis("menu") && $("btn-export").getAttribute("aria-expanded") === "true" && !!exp("btn-srt"));
  exp("btn-save").click();
  check("script download name", w.__dl === "주간 회의_스크립트.txt" && !vis("menu"), w.__dl);
  $("btn-export").click(); key(d.activeElement || d.body, "Escape");
  check("Esc closes menu", !vis("menu"));
  exp("btn-srt").click(); await sleep(400);
  check("srt download name", w.__dl === "주간 회의_자막.srt", w.__dl);
  $("ts").checked = false; $("ts").dispatchEvent(new w.Event("change")); await sleep(500);
  check("timestamps off: rows without stamps", !d.querySelector("#script-rows .stamp") && d.querySelector("#script-rows .stext").textContent.startsWith("시험 문장 1번"));
  $("ts").checked = true; $("ts").dispatchEvent(new w.Event("change")); await sleep(500);
  check("timestamps back on (new format)", (d.querySelector("#script-rows .stamp") || {}).textContent === "00:00");
  $("btn-copy").click(); await sleep(80);
  check("copy whole script", (w.__clip || "").startsWith("[00:00]"));
  await savedOk();

  // ================================================================ 책갈피
  const mrows = () => Array.from(d.querySelectorAll("#script-rows .srow"));
  const mb = i => mrows()[i].querySelector("button.mark-btn");
  const marksOnServer = async () => JSON.stringify((await server("/api/record?id=" + rid)).marks);
  check("bookmark button on every stamped row", mrows().length >= 2 && mrows().every(x => !!x.querySelector("button.mark-btn")) && mb(0).getAttribute("aria-pressed") === "false" && mb(0).getAttribute("aria-label") === "00:00 줄에 책갈피 꽂기" && mb(0).querySelector("svg") && $("script-marks-count").textContent === "0", mb(0) && mb(0).getAttribute("aria-label"));
  $("script-marks").click();
  check("bookmarks only with none: friendly note, rows hidden", $("script-marks").getAttribute("aria-pressed") === "true" && vis("marks-empty") && mrows().every(x => !vis(x)));
  $("script-marks").click();
  check("bookmarks only off: all rows back", $("script-marks").getAttribute("aria-pressed") === "false" && !vis("marks-empty") && mrows().every(x => vis(x)));
  const tM = Number(mrows()[1].querySelector(".stamp").getAttribute("data-t"));
  mb(1).click();
  check("bookmark on at once", mb(1).classList.contains("on") && mb(1).getAttribute("aria-pressed") === "true" && mrows()[1].classList.contains("marked") && mb(1).getAttribute("aria-label").endsWith("줄의 책갈피 빼기") && $("script-marks-count").textContent === "1");
  check("bookmark saved by start time", await until(async () => await marksOnServer() === JSON.stringify([tM]), 4000), await marksOnServer());
  $("script-marks").click();
  check("bookmarks only shows that row", mrows().filter(x => vis(x)).length === 1 && vis(mrows()[1]) && !vis("marks-empty"));
  type("script-q", "시험");
  const mMarks = Array.from(d.querySelectorAll("#script-rows mark"));
  check("search looks only inside bookmarked rows", mMarks.length >= 1 && mMarks.every(m => mrows()[1].contains(m)) && $("script-count").textContent.endsWith("/ " + mMarks.length), [mMarks.length, $("script-count").textContent]);
  type("script-q", "");
  mrows()[1].querySelector(".stamp").click();
  check("playing highlight works in bookmarks only", mrows()[1].classList.contains("now") && mrows()[1].querySelectorAll(".sent.now").length === 1);
  $("script-marks").click();
  await w.sorigul.openRecord(rid);
  check("bookmark kept after reopening, view reset", mb(1).classList.contains("on") && !mb(0).classList.contains("on") && $("script-marks-count").textContent === "1" && $("script-marks").getAttribute("aria-pressed") === "false");
  mb(1).click();
  check("bookmark off", !mb(1).classList.contains("on") && $("script-marks-count").textContent === "0" && await until(async () => await marksOnServer() === "[]", 4000));
  // 그 줄의 시각을 글에서 지우면 책갈피도 없어진다
  mb(1).click(); await until(async () => await marksOnServer() === JSON.stringify([tM]), 4000);
  const keepM = $("text").value, stampM = "[" + mrows()[1].querySelector(".stamp").textContent + "] ";
  $("btn-edit-script").click();
  check("bookmarks-only button locked while editing", $("script-marks").disabled);
  type("text", keepM.replace(stampM, "")); await savedOk(); $("btn-edit-script").click();
  check("bookmark dropped when its line's time goes", $("script-marks-count").textContent === "0" && await until(async () => await marksOnServer() === "[]", 4000));
  $("btn-edit-script").click(); type("text", keepM); await savedOk(); $("btn-edit-script").click();

  // ================================================================ PDF로 저장 (인쇄 창)
  const printed = [];
  w.print = () => printed.push($("print-view").cloneNode(true));
  $("btn-export").click();
  check("PDF entries in export menu", ["script", "summary", "minutes", "tasks"].every(k => exp("btn-pdf-" + k) && !$("btn-pdf-" + k).disabled) && $("btn-pdf-script").textContent === "스크립트를 PDF로 저장" && $("btn-pdf-tasks").textContent === "할 일을 PDF로 저장");
  $("btn-pdf-script").click();
  check("script PDF opens print with the view filled", await until(() => printed.length === 1, 3000) && printed[0].querySelector("h1").textContent === "주간 회의" && printed[0].querySelector(".p-kind").textContent === "스크립트" && printed[0].textContent.includes("참석자 김민지, 박준호") && printed[0].textContent.includes("날짜 2026.12.10"), printed[0] && printed[0].textContent.slice(0, 120));
  const pr = printed[0] ? Array.from(printed[0].querySelectorAll(".p-row")) : [];
  check("script PDF rows: time + text", pr.length === mrows().length && pr[0].querySelector(".p-time").textContent === "00:00" && pr[0].querySelector(".p-text").textContent.startsWith("시험 문장 1번"), pr.length);
  check("print hint toast", $("toast-text").textContent.includes("PDF로 저장"));
  w.dispatchEvent(new w.Event("afterprint"));
  check("print view emptied after printing", $("print-view").children.length === 0);
  exp("btn-pdf-summary").click();
  check("summary PDF keeps headings and lists", await until(() => printed.length === 2, 3000) && printed[1].querySelector(".p-kind").textContent === "요약" && printed[1].querySelector("h4").textContent === "한눈에 보기" && printed[1].querySelectorAll("li").length >= 3);
  w.dispatchEvent(new w.Event("afterprint"));
  exp("btn-pdf-tasks").click();
  check("tasks PDF per person", await until(() => printed.length === 3, 3000) && printed[2].querySelectorAll(".p-person").length === 4 && printed[2].querySelector(".p-person h4").textContent === "김민지 (2)");
  w.dispatchEvent(new w.Event("afterprint"));
  const css = Array.from(d.querySelectorAll("style")).map(x => x.textContent).join("\n");
  check("print stylesheet: only the print view, rows kept whole", /@media print[\s\S]*body > \*:not\(#print-view\)[\s\S]*break-inside: avoid/.test(css));
  // 아직 없는 글은 메뉴에서 고를 수 없다
  $("tab-minutes").click(); $("btn-doc-edit").click();
  const keepMin = $("doc").value;
  type("doc", ""); await savedOk(); $("btn-doc-edit").click();
  $("btn-export").click();
  check("PDF entry disabled for a missing document", exp("btn-pdf-minutes").disabled && !exp("btn-pdf-summary").disabled);
  key(d.activeElement || d.body, "Escape");
  $("btn-doc-edit").click(); type("doc", keepMin); await savedOk(); $("btn-doc-edit").click();
  $("tab-summary").click();

  // ================================================================ 지금 녹음하기
  $("nav-home").click(); await sleep(100);
  check("home recent list", d.querySelectorAll("#recent .rrow").length === 1 && d.querySelector("#recent .rrow b").textContent === "주간 회의");
  $("card-rec").click();
  const today = new Date(), two = n => (n < 10 ? "0" : "") + n;
  const iso = today.getFullYear() + "-" + two(today.getMonth() + 1) + "-" + two(today.getDate());
  check("recorder view prefilled", vis("view-recorder") && $("recorder-title").value === iso + " 녹음" && $("btn-rec-pause").disabled);
  $("btn-rec-start").click();
  check("mic refused message", await until(() => vis("rec-msg") && $("rec-msg").textContent.includes("허용"), 2000) && !$("btn-rec-start").disabled);
  w.__mic = "ok";
  $("btn-rec-start").click();
  check("recording started", await until(() => w.__mr && w.__mr.state === "recording", 2000) && w.__mr.opts.mimeType === "audio/webm;codecs=opus" && !$("btn-rec-stop").disabled && $("rec-dot").classList.contains("on"));
  await sleep(1300);
  check("timer runs", $("rec-timer").textContent === "00:01", $("rec-timer").textContent);
  $("btn-rec-pause").click();
  check("pause", w.__mr.state === "paused" && $("btn-rec-pause").textContent.includes("이어서"));
  $("btn-rec-pause").click();
  check("resume", w.__mr.state === "recording" && $("btn-rec-pause").textContent.includes("잠깐 멈춤"));
  type("recorder-memo", "녹음 메모");
  const ns = starts.length;
  $("btn-rec-stop").click();
  check("stop uploads", await until(() => starts.length === ns + 1, 3000) && w.__trackStopped === true);
  const rq = new URL(starts[ns], base).searchParams;
  check("recorder start request", rq.get("name") === iso + " 녹음.webm" && rq.get("lang") === "ko" && rq.get("quality") === "fast" && rq.get("folder") === "회사" && rq.get("auto") === "summary" && rq.get("vocab") === "1" && rq.get("memo") === "녹음 메모" && !rq.has("form"), starts[ns]);
  check("recorder: the prefilled title does not count as typed by hand", !rq.has("titled"));
  check("recorder -> record view", await until(() => vis("view-rec") && $("rec-title").value === iso + " 녹음", 25000), $("rec-title").value);
  check("auto summary starts on new record", await until(() => vis("ai-run"), 5000) || (await server("/api/state")).ai_job !== null);
  check("auto summary finishes", await until(() => !vis("ai-run") && $("doc-view").querySelector("h4"), 60000));
  check("recorded memo kept", $("memo").value === "녹음 메모");
  const rid2 = (await server("/api/records")).records[0].id;

  // ================================================================ 내 기록 표
  $("btn-back").click();
  await until(() => vis("view-records") && d.querySelectorAll("#rec-rows tr").length >= 1, 3000);
  d.querySelectorAll("#fixed-filters .pick")[0].click();
  check("records table rows", JSON.stringify(rowsText()) === JSON.stringify([iso + " 녹음", "주간 회의"]), rowsText());
  const row1 = Array.from(d.querySelectorAll("#rec-rows tr")).find(tr => tr.querySelector(".ttl b").textContent === "주간 회의");
  check("badges and folder column", row1.querySelectorAll(".badge").length === 3 && row1.querySelector("td.fold").textContent === "회사" && row1.querySelector(".pv").textContent.startsWith("시험 문장"), row1.textContent);
  check("star shown", row1.querySelector(".star-btn").getAttribute("aria-pressed") === "true");
  $("sort-created").click();
  check("sort toggles", JSON.stringify(rowsText()) === JSON.stringify(["주간 회의", iso + " 녹음"]) && $("th-created").getAttribute("aria-sort") === "ascending");
  $("sort-created").click();
  type("rec-q", "주간");
  check("search filters", JSON.stringify(rowsText()) === '["주간 회의"]');
  type("rec-q", "문장 1번");
  check("search uses preview", rowsText().length === 2);
  type("rec-q", "아무것도없음");
  check("search empty state", !vis("rec-table") && $("list-empty").textContent.includes("찾은 기록이 없어요"));
  type("rec-q", "");
  d.querySelectorAll("#fixed-filters .pick")[1].click();
  check("star filter", JSON.stringify(rowsText()) === '["주간 회의"]' && $("list-title").textContent === "중요 표시한 기록");
  const starBtn = d.querySelector("#rec-rows tr .star-btn"); starBtn.click();
  check("unstar from table", await until(async () => (await server("/api/record?id=" + rid)).star === false, 3000) && await until(() => vis("list-empty"), 2000));
  d.querySelectorAll("#fixed-filters .pick")[0].click();
  Array.from(d.querySelectorAll("#folder-list .pick")).find(b => b.textContent.includes("회사")).click();
  check("folder filter", rowsText().sort().join("|") === [iso + " 녹음", "주간 회의"].join("|") && $("list-title").textContent === "회사", rowsText());      // 바로 녹음한 것도 마지막으로 쓴 폴더에 들어간다
  d.querySelectorAll("#fixed-filters .pick")[0].click();
  const row2 = Array.from(d.querySelectorAll("#rec-rows tr")).find(tr => tr.getAttribute("data-id") === rid2);
  row2.querySelector("td:last-child button").click();
  check("row menu: delete is there, the folders are behind 폴더 옮기기", vis("menu") && !!menuItem("지우기") && !!$("row-move") && !menuItem("우리 집"));
  $("row-move").click();
  check("row menu with folders", vis("menu") && !!menuItem("우리 집"));
  menuItem("우리 집").click();
  check("move to folder", await until(async () => (await server("/api/record?id=" + rid2)).folder === "우리 집", 3000) &&
    await until(() => Array.from(d.querySelectorAll("#rec-rows tr")).find(tr => tr.getAttribute("data-id") === rid2).querySelector("td.fold").textContent === "우리 집", 2000));
  check("folder count", Array.from(d.querySelectorAll("#folder-list .fitem")).find(f => f.querySelector(".nm").textContent === "우리 집").querySelector(".n").textContent === "1");
  folderMore("우리 집").click(); menuItem("폴더 지우기").click();
  check("delete folder keeps records", await until(async () => JSON.stringify((await server("/api/folders")).folders) === '["회사"]', 3000) &&
    (await server("/api/record?id=" + rid2)).folder === "" && (await server("/api/records")).records.length === 2);
  check("row opens with Enter", (key(d.querySelector("#rec-rows tr"), "Enter"), await until(() => vis("view-rec"), 3000)));
  $("btn-back").click(); await until(() => vis("view-records"), 2000);
  const kept = fs.readdirSync(WORK + "/Sorigul/기록").filter(f => f.startsWith(rid2) && !f.endsWith(".json"));
  Array.from(d.querySelectorAll("#rec-rows tr")).find(tr => tr.getAttribute("data-id") === rid2).querySelector("td:last-child button").click();
  menuItem("지우기").click();
  check("deleted record goes to the trash with its audio", await until(async () => (await server("/api/records")).records.length === 1, 3000) && kept.length === 1 &&
    fs.existsSync(WORK + "/Sorigul/기록/" + kept[0]) && await until(() => rowsText().length === 1, 2000), kept);
  await fetch(base + "/api/record/delete?forever=1&id=" + rid2, { method: "POST" });
  check("delete record + its audio", (await server("/api/trash")).records.length === 0 && !fs.existsSync(WORK + "/Sorigul/기록/" + kept[0]), kept);

  // 쪽 나누기: 기록 파일을 직접 22개 만든다
  for (let i = 0; i < 22; i++) {
    const id = "20250101-0000" + two(i) + "-abcd" + two(i);
    fs.writeFileSync(WORK + "/Sorigul/기록/" + id + ".json", JSON.stringify({ id, title: "예전 기록 " + (i + 1), created: 1735689600 + i, date: "2025-01-01", duration: 60, script: "[00:00] 예전 글", segments: [], docs: {} }));
  }
  $("nav-home").click(); await sleep(50); $("nav-records").click();
  check("pager shows 20 rows", await until(() => d.querySelectorAll("#rec-rows tr").length === 20 && vis("pager") && $("page-text").textContent === "1 / 2", 3000), $("page-text").textContent);
  $("page-next").click();
  check("second page", d.querySelectorAll("#rec-rows tr").length === 3 && $("page-text").textContent === "2 / 2" && $("page-next").disabled);
  $("nav-home").click(); await sleep(50);
  check("home shows latest 6", d.querySelectorAll("#recent .rrow").length === 6);

  // ================================================================ Cohere(시험용)가 설치된 것처럼 (두 번째 서버)
  const WORK2 = ROOT + "/tmp-ui/run3c", PORT2 = 47732, base2 = "http://127.0.0.1:" + PORT2;
  fs.rmSync(WORK2, { recursive: true, force: true });
  fs.mkdirSync(WORK2 + "/Sorigul/app", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK2 + "/Sorigul/app/" + f);
  const srv2 = spawn(PY, [WORK2 + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT2)],
    { env: Object.assign({}, env, { SORIGUL_FAKE_COHERE: "1" }), stdio: ["ignore", fs.openSync(WORK2 + "/server.out", "w"), fs.openSync(WORK2 + "/server.err", "w")] });
  procs.push(srv2);
  let up2 = false;
  for (let i = 0; i < 60 && !up2; i++) { try { up2 = (await fetch(base2 + "/api/ping")).ok; } catch (e) {} if (!up2) await sleep(250); }
  check("second server (cohere installed) up", up2);
  const errors2 = [], starts2 = [];
  const vc2 = new VirtualConsole();
  vc2.on("jsdomError", e => errors2.push(String(e.stack || e)));
  vc2.on("error", e => errors2.push(String(e)));
  const dom2 = new JSDOM(await (await fetch(base2 + "/")).text(), {
    url: base2 + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc2,
    beforeParse(w2) {
      w2.fetch = (u, o = {}) => {
        const opts = { method: o.method || "GET", headers: o.headers };
        if (typeof o.body === "string") opts.body = o.body; else if (o.body) opts.body = AUDIO;
        if (String(u).startsWith("/api/start")) starts2.push(String(u));
        return fetch(new URL(u, base2), opts);
      };
      answerSure(w2, () => true);
      w2.URL.createObjectURL = () => "blob:x"; w2.URL.revokeObjectURL = () => {};
      w2.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
      w2.HTMLMediaElement.prototype.pause = function () {};
    }
  });
  const w2 = dom2.window, d2 = w2.document, $2 = id => d2.getElementById(id);
  await until(() => /1\.7\.0/.test($2("ver").textContent), 5000);
  w2.sorigul.openNew(new w2.File([new Uint8Array(10)], "시험 회의.m4a"));
  const coh2 = d2.querySelector('input[name="quality"][value="cohere"]');
  coh2.checked = true; coh2.dispatchEvent(new w2.Event("change", { bubbles: true }));
  check("cohere installed: model size hint", await until(() => $2("model-hint").textContent.includes("933MB") && $2("model-hint").textContent.includes("단어장"), 4000), $2("model-hint").textContent);
  $2("btn-start").click();
  await sleep(200);
  const sq2 = new URL(starts2[starts2.length - 1] || "/", base2).searchParams;
  check("cohere start request", sq2.get("quality") === "cohere" && sq2.get("name") === "시험 회의.m4a", starts2);
  check("cohere options remembered", JSON.parse(w2.localStorage.getItem("sorigul.newOptions")).quality === "cohere");
  const vis2 = e => { if (typeof e === "string") e = $2(e); while (e && e !== d2) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  check("cohere job finishes into record view", await until(() => vis2("view-rec"), 30000));
  check("record shows Cohere engine", $2("rec-sub").textContent.includes("받아쓰기 엔진: Cohere(시험용)"), $2("rec-sub").textContent);
  const rid3 = (await (await fetch(base2 + "/api/records")).json()).records[0].id;
  check("cohere record engine on server", (await (await fetch(base2 + "/api/record?id=" + rid3)).json()).engine === "cohere");
  w2.sorigul.openNew(null);
  check("cohere choice restored next time", d2.querySelector('input[name="quality"][value="cohere"]').checked);
  check("no script errors (cohere page)", errors2.length === 0, errors2.slice(0, 3));
  w2.close();

  // ================================================================ AI 프로그램 설치 단추가 끝까지 가는 길 (세 번째 서버)
  const WORK3 = ROOT + "/tmp-ui/run3i", PORT3 = 47733, OPORT3 = 11482, base3 = "http://127.0.0.1:" + PORT3;
  fs.rmSync(WORK3, { recursive: true, force: true });
  fs.mkdirSync(WORK3 + "/Sorigul/app", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK3 + "/Sorigul/app/" + f);
  const srv3 = spawn(PY, [WORK3 + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT3)],
    { env: Object.assign({}, env, { SORIGUL_OLLAMA: "http://127.0.0.1:" + OPORT3, SORIGUL_FAKE_INSTALL: "ok", SORIGUL_FAKE_INSTALL_STEP: "0.5" }),
      stdio: ["ignore", fs.openSync(WORK3 + "/server.out", "w"), fs.openSync(WORK3 + "/server.err", "w")] });
  procs.push(srv3);
  let up3 = false;
  for (let i = 0; i < 60 && !up3; i++) { try { up3 = (await fetch(base3 + "/api/ping")).ok; } catch (e) {} if (!up3) await sleep(250); }
  check("third server (install button) up", up3);
  const errors3 = [];
  const vc3 = new VirtualConsole();
  vc3.on("jsdomError", e => errors3.push(String(e.stack || e)));
  vc3.on("error", e => errors3.push(String(e)));
  const dom3 = new JSDOM(await (await fetch(base3 + "/")).text(), {
    url: base3 + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc3,
    beforeParse(w3) {
      w3.fetch = (u, o = {}) => fetch(new URL(u, base3), { method: o.method || "GET", headers: o.headers, body: typeof o.body === "string" ? o.body : undefined });
      answerSure(w3, () => true);
    }
  });
  const w3 = dom3.window, d3 = w3.document, $3 = id => d3.getElementById(id);
  const vis3 = e => { if (typeof e === "string") e = $3(e); while (e && e !== d3) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  const st3 = async () => (await (await fetch(base3 + "/api/state?ai=1")).json()).ai || {};
  await until(() => vis3("home-ai"), 9000);
  $3("btn-home-ai").click();
  const h3 = sel => $3("home-ai-install").querySelector(sel);
  check("install(ok): guide with button", vis3("home-ai-install") && vis3(h3(".js-ai-install")));
  // 먼저 멈추기
  h3(".js-ai-install").click();
  check("install(ok): running, can stop", await until(() => vis3(h3(".js-inst-run")) && vis3(h3(".js-inst-cancel")), 4000));
  h3(".js-inst-cancel").click();
  check("install(ok): stop -> back to the button", await until(() => vis3(h3(".js-inst-idle")) && !vis3(h3(".js-inst-run")), 6000) && (await st3()).install.status === "cancelled" && !vis3(h3(".js-inst-error")));
  check("install(ok): stop toast", $3("toast-text").textContent === "설치를 멈췄어요.", $3("toast-text").textContent);
  // 다시 눌러 끝까지: 설치가 끝날 즈음 AI 프로그램(가짜)이 켜진다
  h3(".js-ai-install").click();
  check("install(ok): running again", await until(() => vis3(h3(".js-inst-run")), 4000));
  const seen3 = new Set();
  const watch3 = setInterval(() => { seen3.add(h3(".js-inst-status").textContent); }, 100);
  await until(async () => ["installing", "starting"].includes(((await st3()).install || {}).status), 8000);
  const stub3 = spawn(PY, [ROOT + "/stub/fake_ollama.py", String(OPORT3), "--slow"], { stdio: "ignore" });
  procs.push(stub3);
  const done3 = await until(async () => ((await st3()).install || {}).status === "done", 60000);
  clearInterval(watch3);
  const fin3 = (await st3());
  check("install(ok): finishes with the model ready", done3 && fin3.install.model_ready === true && fin3.running === true, fin3.install);
  const said3 = Array.from(seen3).join(" | ");
  check("install(ok): stages shown in order of work", /설치 파일을 내려받는 중/.test(said3) && /설치하는 중/.test(said3) && /AI 모델을 내려받는 중/.test(said3), said3);
  check("install(ok): guide goes away, done toast", await until(() => !vis3("home-ai-install") && /AI 프로그램을 설치했어요/.test($3("toast-text").textContent), 6000), $3("toast-text").textContent);
  check("install(ok): default model is on the AI server", (fin3.choices || []).some(c => c.tag === fin3.install.model && c.ready), fin3.choices);
  check("no script errors (install page)", errors3.length === 0, errors3.slice(0, 3));
  w3.close();


  // ================================================================ 말한 사람 나누기와 회의록 말투 (네 번째 서버, 가짜 화자 분리)
  const WORK4 = ROOT + "/tmp-ui/run3s", PORT4 = 47734, base4 = "http://127.0.0.1:" + PORT4;
  fs.rmSync(WORK4, { recursive: true, force: true });
  fs.mkdirSync(WORK4 + "/Sorigul/app", { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK4 + "/Sorigul/app/" + f);
  const srv4 = spawn(PY, [WORK4 + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT4)],
    { env: Object.assign({}, env, { SORIGUL_FAKE_INSTALL_STEP: "0.5" }), stdio: ["ignore", fs.openSync(WORK4 + "/server.out", "w"), fs.openSync(WORK4 + "/server.err", "w")] });
  procs.push(srv4);
  let up4 = false;
  for (let i = 0; i < 60 && !up4; i++) { try { up4 = (await fetch(base4 + "/api/ping")).ok; } catch (e) {} if (!up4) await sleep(250); }
  check("fourth server (speakers) up", up4);
  const errors4 = [], starts4 = [], posts4 = [];
  const vc4 = new VirtualConsole();
  vc4.on("jsdomError", e => errors4.push(String(e.stack || e)));
  vc4.on("error", e => errors4.push(String(e)));
  const dom4 = new JSDOM(await (await fetch(base4 + "/")).text(), {
    url: base4 + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc4,
    beforeParse(w4) {
      w4.fetch = (u, o = {}) => {
        const opts = { method: o.method || "GET", headers: o.headers };
        if (typeof o.body === "string") opts.body = o.body; else if (o.body && o.body.__bytes) opts.body = o.body.__bytes; else if (o.body) opts.body = AUDIO;
        if (String(u).startsWith("/api/start")) starts4.push(String(u));
        if (opts.method === "POST") posts4.push(String(u));
        return fetch(new URL(u, base4), opts);
      };
      answerSure(w4, m => { w4.__confirmMsg = m; return w4.__confirm !== false; });
      w4.URL.createObjectURL = () => "blob:x"; w4.URL.revokeObjectURL = () => {};
      w4.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
      w4.HTMLMediaElement.prototype.pause = function () {};
    }
  });
  const w4 = dom4.window, d4 = w4.document, $4 = id => d4.getElementById(id);
  const vis4 = e => { if (typeof e === "string") e = $4(e); while (e && e !== d4) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  const server4 = async p => (await fetch(base4 + p)).json();
  const type4 = (id, v) => { const e = $4(id); e.value = v; e.dispatchEvent(new w4.Event("input", { bubbles: true })); };
  await until(() => /1\.7\.0/.test($4("ver").textContent), 5000);
  check("settings dialog shows 1.7.0", /소리글 1\.7\.0/.test($4("ver").textContent), $4("ver").textContent);

  // 준비가 안 된 PC: 스위치는 꺼져 있고 누를 수 없으며, 준비 단추가 보인다
  w4.sorigul.openNew(new w4.File([new Uint8Array(10)], "주간 회의.m4a"));
  const f4 = sel => $4("spk-field").querySelector(sel);
  check("speakers: switch disabled until ready", await until(() => vis4(f4(".js-spk-setup")), 4000) && $4("use-spk").disabled && !$4("use-spk").checked && !vis4("spk-count-row"));
  check("speakers: note + size before setup", $4("spk-note").textContent.includes("먼저 아래 단추로 준비") && /^\d+$/.test(f4(".js-spk-mb").textContent) && f4(".js-spk-install").textContent === "말한 사람 나누기 준비하기", [$4("spk-note").textContent, f4(".js-spk-mb").textContent]);
  // 준비 단추: 먼저 멈춰 보고, 다시 눌러 끝까지
  f4(".js-spk-install").click();
  check("speakers: setup running, can stop", await until(() => vis4(f4(".js-spk-run")) && !vis4(f4(".js-spk-idle")), 4000) && f4(".js-spk-status").textContent.length > 0, f4(".js-spk-status").textContent);
  f4(".js-spk-inst-cancel").click();
  check("speakers: stop -> back to the button, still not ready", await until(() => vis4(f4(".js-spk-idle")) && !vis4(f4(".js-spk-run")), 6000) && $4("use-spk").disabled && !vis4(f4(".js-spk-error")));
  await until(() => !f4(".js-spk-install").disabled, 3000);
  f4(".js-spk-install").click();
  const seen4 = new Set();
  const watch4 = setInterval(() => { if (vis4(f4(".js-spk-run"))) seen4.add(f4(".js-spk-status").textContent.replace(/\s*\d.*$/, "")); }, 80);
  const ready4 = await until(() => !vis4(f4(".js-spk-setup")) && !$4("use-spk").disabled, 20000);
  clearInterval(watch4);
  check("speakers: setup finishes, switch turns on by itself", ready4 && $4("use-spk").checked && vis4("spk-count-row") && $4("spk-count").value === "auto", Array.from(seen4));
  check("speakers: setup stage shown in words", seen4.size >= 1 && Array.from(seen4).every(s => /설치하는 중|내려받는 중/.test(s)), Array.from(seen4));
  check("speakers: ready toast", /쓸 준비가 됐어요/.test($4("toast-text").textContent), $4("toast-text").textContent);
  check("speakers: server ready", (await server4("/api/state")).speakers.ready === true);

  // 받아쓰기와 함께 나누기
  $4("btn-start").click();
  await sleep(200);
  const sq4 = new URL(starts4[starts4.length - 1] || "/", base4).searchParams;
  check("speakers: start request carries speakers=auto", sq4.get("speakers") === "auto", starts4);
  check("speakers: choice remembered", JSON.parse(w4.localStorage.getItem("sorigul.newOptions")).speakers === "auto");
  check("speakers: job finishes into record view", await until(() => vis4("view-rec"), 30000));
  const rid4 = (await server4("/api/records")).records[0].id;
  const tags4 = () => Array.from(d4.querySelectorAll("#script-rows button.spk"));
  const rows4 = () => Array.from(d4.querySelectorAll("#script-rows .srow"));
  check("speakers: every paragraph has a speaker tag", await until(() => rows4().length > 1 && tags4().length === rows4().length, 4000), [rows4().length, tags4().length]);
  check("speakers: two speakers, first is 참석자 1", tags4()[0].textContent === "참석자 1" && new Set(tags4().map(b => b.textContent)).size === 2, tags4().map(b => b.textContent));
  check("speakers: tag is not part of the paragraph text", rows4().every(r => !/참석자/.test(r.querySelector(".stext").textContent)) && /^시험 문장/.test(rows4()[0].querySelector(".stext").textContent), rows4()[0].querySelector(".stext").textContent);
  check("speakers: tags differ in colour", tags4()[0].style.getPropertyValue("--spk") !== tags4().find(b => b.textContent === "참석자 2").style.getPropertyValue("--spk"));
  check("speakers: record button says 'again'", openPart(d4, "btn-script-more").contains($4("btn-spk")) && vis4("btn-spk") && $4("btn-spk").textContent.trim() === "말한 사람 다시 나누기", $4("btn-spk").textContent);

  // 이름 바꾸기: 문단의 이름을 눌러 ‘참석자 지정’ 판을 열고 ‘이 사람의 모든 문단’을 고른다
  const everyLine4 = name => { tags4().find(b => b.textContent === name).click(); $4("spk-all").click(); }, use4 = name => { type4("spk-q", name); d4.querySelector("#spk-list button.on").click(); };
  everyLine4("참석자 2");
  check("rename: the panel opens, the name it has now is marked", vis4("spk-pop") && $4("spk-pop-title").textContent === "참석자 지정" && $4("spk-all").getAttribute("aria-pressed") === "true" && d4.querySelector("#spk-list [aria-current]").textContent === "참석자 2" && $4("spk-q").value === "");
  use4("박:준호");
  check("rename: bad name refused with the reason", await until(() => vis4("spk-pop-error") && $4("spk-pop-error").textContent.includes("쌍점"), 3000) && vis4("spk-pop"), $4("spk-pop-error").textContent);
  use4("이름이스무자를넘으면안되는데이것은스무자가넘어요");
  check("rename: a name that is too long is refused too", await until(() => $4("spk-pop-error").textContent.includes("1~20자"), 3000) && vis4("spk-pop"), $4("spk-pop-error").textContent);
  check("rename: hint says the same name merges two speakers", tipText(d4, "spk-pop-tip").includes("한 사람으로 합칠 수 있어요"), $4("spk-pop-tip").textContent);
  // 다른 참석자의 이름을 적으면 합칠지 물어본다. '아니요'면 그대로 둔다.
  w4.__confirm = false;
  use4("참석자 1");
  check("rename: same name asks before merging; 'no' keeps both", await until(() => $4("toast-text").textContent.includes("합치지 않았어요"), 3000) && /한 말로 합칠까요/.test(w4.__confirmMsg || "") && /되돌릴 수 없어요/.test(w4.__confirmMsg || "") && (await server4("/api/record?id=" + rid4)).speakers === 2, [$4("toast-text").textContent, w4.__confirmMsg]);
  w4.__confirm = true;
  everyLine4("참석자 2"); use4("박준호");
  check("rename: the panel closes, tags change", await until(() => !vis4("spk-pop") && tags4().some(b => b.textContent === "박준호") && !tags4().some(b => b.textContent === "참석자 2"), 4000), tags4().map(b => b.textContent));
  check("rename: script text box follows", $4("text").value.includes("] 박준호: ") && !$4("text").value.includes("참석자 2"));
  check("rename: saved on server, exports follow", (await server4("/api/record?id=" + rid4)).speaker_names[1].name === "박준호" && (await (await fetch(base4 + "/api/record/srt?id=" + rid4)).text()).includes("\n박준호: "));
  check("rename: toast", /‘참석자 2’을\(를\) ‘박준호’\(으\)로 바꿨어요/.test($4("toast-text").textContent), $4("toast-text").textContent);

  // 합치기 (1.4.1): 같은 사람이 둘로 나뉘었을 때, 다른 참석자와 같은 이름을 적고 '예'
  everyLine4("참석자 1"); use4("박준호");
  check("merge: same name + yes -> every paragraph is one speaker", await until(() => !vis4("spk-pop") && !vis4("dlg-sure") && tags4().length > 0 && tags4().every(b => b.textContent === "박준호"), 4000), tags4().map(b => b.textContent));
  check("merge: toast, server has one speaker", /‘참석자 1’이\(가\) 한 말을 ‘박준호’에게 합쳤어요/.test($4("toast-text").textContent) && (await server4("/api/record?id=" + rid4)).speakers === 1 && !$4("text").value.includes("참석자 1"), $4("toast-text").textContent);
  check("merge: one colour left", new Set(tags4().map(b => b.style.getPropertyValue("--spk"))).size === 1);

  // 다시 나누기 (세 명으로 정해서): 창 → 진행 → 끝나면 창이 닫히고 이름은 처음으로
  $4("btn-spk").click();
  check("again: dialog with count + warning", vis4("dlg-spk") && vis4("spk-rec-count-row") && vis4("spk-go") && !vis4("spk-noaudio") && !vis4("spk-run") && $4("spk-warn").textContent.includes("바꿔 둔 이름"), $4("spk-warn").textContent);
  $4("spk-rec-count").value = "3";
  $4("spk-go").click();
  check("again: request carries n=3", await until(() => posts4.some(u => u.startsWith("/api/record/speakers?id=" + rid4 + "&n=3")), 3000), posts4.slice(-3));
  check("again: progress replaces the form", await until(() => vis4("spk-run") && !vis4("spk-form") && vis4("spk-stop") && !vis4("spk-go"), 4000), $4("spk-run-status").textContent);
  check("again: done -> dialog closes, names reset", await until(() => !vis4("dlg-spk") && tags4().length > 0 && !tags4().some(b => b.textContent === "박준호"), 15000), tags4().map(b => b.textContent));
  check("again: done toast", /참석자 \d명으로 나눴어요/.test($4("toast-text").textContent), $4("toast-text").textContent);
  check("again: server job cleared", await until(async () => (await server4("/api/state")).speakers.job === null, 4000));
  // 도중에 그만두기
  const before4 = $4("text").value;
  $4("btn-spk").click(); $4("spk-go").click();
  await until(() => vis4("spk-stop"), 4000);
  $4("spk-stop").click();
  check("again: stop keeps the script", await until(() => /멈췄어요/.test($4("toast-text").textContent), 8000) && (await server4("/api/record?id=" + rid4)).script === before4, $4("toast-text").textContent);
  check("again: after stop the form is back", await until(() => vis4("spk-form") && vis4("spk-go") && !vis4("spk-run"), 4000));
  $4("spk-cancel").click();
  check("again: dialog closes", !vis4("dlg-spk"));

  // 스위치를 끄고 받아쓰면 표시가 없다
  $4("btn-back").click();
  w4.sorigul.openNew(new w4.File([new Uint8Array(10)], "혼자 메모.m4a"));
  check("speakers: switch restored on", $4("use-spk").checked && !$4("use-spk").disabled);
  $4("use-spk").checked = false; $4("use-spk").dispatchEvent(new w4.Event("change", { bubbles: true }));
  check("speakers: count hidden when off", !vis4("spk-count-row"));
  $4("btn-start").click();
  await sleep(200);
  check("speakers: off -> no speakers in request", !new URL(starts4[starts4.length - 1], base4).searchParams.get("speakers"), starts4.slice(-1));
  check("speakers: plain record has no tags, button offers first split", await until(() => vis4("view-rec") && rows4().length > 0 && $4("rec-title") && tags4().length === 0, 30000) && $4("btn-spk").textContent.trim() === "말한 사람 나누기", $4("btn-spk").textContent);

  // ---------------------------------------------------------------- 목소리 기억하기 (가짜 화자 분리는 화자 번호마다 늘 같은 목소리를 낸다)
  const optsBefore4 = w4.localStorage.getItem("sorigul.newOptions");
  await w4.sorigul.openRecord(rid4);
  await until(() => vis4("view-rec") && tags4().length > 0, 4000);
  check("voice: no recognised note on a record with no remembered voices", !vis4("voice-note"));
  everyLine4("참석자 2");
  check("voice: remember checkbox shown when naming a person, off by default", vis4("spk-pop") && vis4("name-voice-row") && !$4("name-voice").checked && !vis4("name-voice-none") &&
    /다음 녹음에서도 이 이름으로/.test($4("name-voice-row").textContent) && /이 기기 안에만/.test($4("name-voice-row").textContent), $4("name-voice-row").textContent);
  $4("name-voice").checked = true; use4("한빛나");
  check("voice: rename with remember=1 and the voice is stored", await until(async () => !vis4("spk-pop") && (await server4("/api/voices")).voices.some(v => v.name === "한빛나"), 4000) &&
    posts4.some(u => /speaker-name\?.*&remember=1$/.test(u)), posts4.slice(-2));
  check("voice: toast says it was remembered", /목소리를 기억했어요/.test($4("toast-text").textContent), $4("toast-text").textContent);
  // 다음 녹음: 같은 목소리에 그 이름이 붙고, 참석자 줄 아래에 알림과 되돌리기
  $4("btn-back").click();
  w4.sorigul.openNew(new w4.File([new Uint8Array(10)], "다음 회의.m4a"));
  $4("use-spk").checked = true; $4("use-spk").dispatchEvent(new w4.Event("change", { bubbles: true }));
  $4("btn-start").click();
  check("voice: next recording names the remembered voice", await until(() => vis4("view-rec") && tags4().some(b => b.textContent === "한빛나"), 30000), tags4().map(b => b.textContent));
  check("voice: recognised note with undo near the attendees line", openInfo(d4).contains($4("voice-note")) && vis4("voice-note") && /목소리로 알아본 이름이에요/.test($4("voice-note").textContent) &&
    !!$4("voice-note").querySelector("button[data-unvoice]") && $4("voice-note").previousElementSibling.classList.contains("rec-meta"), $4("voice-note").textContent);
  $4("voice-note").querySelector("button[data-unvoice]").click();
  check("voice: undo restores 참석자 N in that record", await until(() => !vis4("voice-note") && !tags4().some(b => b.textContent === "한빛나") && tags4().some(b => b.textContent === "참석자 2"), 4000) &&
    !$4("text").value.includes("한빛나") && /되돌렸어요/.test($4("toast-text").textContent), [tags4().map(b => b.textContent), $4("toast-text").textContent]);
  // 설정: 기억한 목소리 목록, 지우기
  w4.sorigul.openSettings(); $4("settab-people").click();
  const vitems4 = () => Array.from(d4.querySelectorAll("#voice-list li"));
  check("voice: settings list the remembered names with a delete button and the main switch", await until(() => vis4("dlg-settings") && vitems4().length === 1, 3000) &&
    vitems4()[0].querySelector("b").textContent === "한빛나" && vitems4()[0].querySelector("button").textContent === "지우기" && vis4("voice-switch-row") && $4("set-voice-match").checked &&
    vis4("btn-voices-clear") && !vis4("voices-empty"), vitems4().map(li => li.textContent));
  $4("set-voice-match").checked = false; $4("set-voice-match").dispatchEvent(new w4.Event("change", { bubbles: true }));
  check("voice: switch saved", await until(async () => (await server4("/api/voices")).on === false, 3000));
  $4("set-voice-match").checked = true; $4("set-voice-match").dispatchEvent(new w4.Event("change", { bubbles: true }));
  await until(async () => (await server4("/api/voices")).on === true, 3000);
  w4.__confirm = false; w4.__confirmMsg = "";
  vitems4()[0].querySelector("button").click(); await sleep(100);
  check("voice: delete asks first; 'no' keeps it", /목소리를 지울까요/.test(w4.__confirmMsg) && /그대로 남아요/.test(w4.__confirmMsg) && (await server4("/api/voices")).voices.length === 1, w4.__confirmMsg);
  w4.__confirm = true;
  vitems4()[0].querySelector("button").click();
  check("voice: deleted -> empty list and note", await until(async () => vitems4().length === 0 && vis4("voices-empty") && !vis4("btn-voices-clear") && !vis4("voice-switch-row") && (await server4("/api/voices")).voices.length === 0, 3000));
  $4("set-done").click();
  if (optsBefore4 === null) w4.localStorage.removeItem("sorigul.newOptions"); else w4.localStorage.setItem("sorigul.newOptions", optsBefore4);

  // 회의록 말투: 설정에 넣고 저장
  w4.sorigul.openSettings();
  check("style: empty at first, save disabled", await until(() => vis4("dlg-settings") && $4("style-state").textContent.length > 0, 3000) && $4("set-style").value === "" && $4("btn-style-save").disabled, $4("style-state").textContent);
  type4("set-style", "주간 회의 결과\n\n1. 안건\n 가. 견적\n");
  check("style: typing marks unsaved", !$4("btn-style-save").disabled && $4("style-state").textContent === "아직 저장하지 않았어요.", $4("style-state").textContent);
  $4("btn-style-save").click();
  check("style: saved on server", await until(async () => (await server4("/api/settings")).minutes_style === "주간 회의 결과\n\n1. 안건\n 가. 견적", 3000));
  check("style: state says it is in use", await until(() => /따라/.test($4("style-state").textContent) && $4("btn-style-save").disabled, 3000), $4("style-state").textContent);
  $4("btn-style-clear").click();
  check("style: clear empties it on server", await until(async () => (await server4("/api/settings")).minutes_style === "", 3000) && $4("set-style").value === "");

  // ---------------------------------------------------------------- 긴 녹음을 요약하는 방식 (1.4.1)
  const on4 = id => $4(id).parentNode.classList.contains("on");
  const pick4 = id => { $4(id).checked = true; $4(id).dispatchEvent(new w4.Event("change", { bubbles: true })); };
  check("speed: 'fast' is the default", $4("speed-fast").checked && !$4("speed-full").checked && on4("speed-fast") && !on4("speed-full"));
  pick4("speed-full");
  check("speed: 'full' saved on server and shown", await until(async () => (await server4("/api/settings")).ai_speed === "full", 3000) && on4("speed-full") && !on4("speed-fast"));
  pick4("speed-fast");
  check("speed: back to 'fast'", await until(async () => (await server4("/api/settings")).ai_speed === "fast", 3000) && on4("speed-fast"));
  $4("set-done").click();

  // ---------------------------------------------------------------- 새 받아쓰기 창: 기획서·자료 낱말과 예전 회의록 (1.4.1)
  const PLAN4 = "달빛마켓 2분기 개편 기획서\n\n달빛마켓은 동네 가게와 손님을 이어 주는 서비스입니다. 지난 분기 달빛마켓의 MAU는 늘었습니다.\n" +
    "이번 개편에서는 '바로픽업' 기능을 새로 만들고, 단골쿠폰을 다시 설계합니다.\n바로픽업 화면은 한지우 매니저가 맡고, 단골쿠폰 정책은 오세라 님이 정리합니다.\n" +
    "단골쿠폰과 바로픽업은 달빛마켓 앱에 먼저 넣습니다. MAU 를 지킵니다.\n";
  const OLDMIN4 = "주간 회의 결과\n\n1. 참석: 한지우 매니저, 박도현 님\n2. 안건\n 가. 새벽배송 시범 운영 결과를 박도현 님이 보고함.\n 나. 새벽배송 지역을 넓히기로 함.\n3. 결정\n 가. 새벽배송 안내문을 고침.\n";
  const chips4 = () => Array.from(d4.querySelectorAll("#terms-list .chip > span")).map(s => s.textContent);
  const giveFile4 = (id, name, text) => {
    const f = new w4.File([new Uint8Array(4)], name); f.__bytes = Buffer.from(text, "utf8");
    Object.defineProperty($4(id), "files", { value: [f], configurable: true });
    $4(id).dispatchEvent(new w4.Event("change", { bubbles: true }));
  };
  $4("btn-back").click();
  w4.sorigul.openNew(new w4.File([new Uint8Array(10)], "기획 회의.m4a"));
  $4("new-adv-btn").click();      // 자료 낱말과 예전 회의록은 ‘자세한 설정’ 안에 있다
  check("new dialog: materials and previous-minutes fields are there", vis4("terms-field") && vis4("style-field") && $4("btn-terms").textContent.trim() === "자료 넣기" && $4("btn-new-style").textContent.trim() === "회의록 넣기" && /기획서나 안건/.test($4("terms-note").textContent) && /넣어 두면/.test($4("new-style-note").textContent), [$4("terms-note").textContent, $4("new-style-note").textContent]);
  $4("btn-terms").click();
  check("terms: dialog opens empty", vis4("dlg-terms") && vis4("terms-empty") && $4("terms-count").textContent === "0 / 30" && $4("terms-ok").textContent === "이 낱말 쓰기");
  $4("btn-terms-extract").click();
  check("terms: nothing pasted -> says so", vis4("terms-error") && $4("terms-error").textContent.includes("붙여 넣은 뒤"), $4("terms-error").textContent);
  type4("terms-text", PLAN4);
  $4("btn-terms-extract").click();
  check("terms: words picked from pasted text", await until(() => chips4().length >= 5, 4000) && ["달빛마켓", "바로픽업", "단골쿠폰", "MAU", "한지우", "오세라"].every(x => chips4().includes(x)) && !vis4("terms-empty") && !vis4("terms-error"), chips4());
  check("terms: count + state line", $4("terms-count").textContent === chips4().length + " / 30" && /낱말 \d+개를 더했어요/.test($4("terms-state").textContent), [$4("terms-count").textContent, $4("terms-state").textContent]);
  const n4a = chips4().length;
  Array.from(d4.querySelectorAll("#terms-list .chip")).find(c => c.firstChild.textContent === "오세라").querySelector("button").click();
  check("terms: a word can be taken out", chips4().length === n4a - 1 && !chips4().includes("오세라"));
  type4("terms-input", "가"); $4("btn-terms-add").click();
  check("terms: too-short word refused", vis4("terms-error") && $4("terms-error").textContent.includes("2자에서 24자"));
  type4("terms-input", "토스페이먼츠"); $4("btn-terms-add").click();
  check("terms: typed word added", chips4().includes("토스페이먼츠") && $4("terms-input").value === "" && !vis4("terms-error"));
  giveFile4("terms-file", "안건.txt", "검색은 Elasticsearch 로 옮깁니다. Elasticsearch 색인은 박도현 님이 맡습니다. 달빛마켓 검색입니다.");
  check("terms: words picked from a file, no repeats", await until(() => chips4().includes("Elasticsearch") && chips4().includes("박도현"), 4000) && chips4().filter(x => x === "달빛마켓").length === 1, chips4());
  giveFile4("terms-file", "기획서.pdf", "%PDF-1.4");
  check("terms: a PDF says to paste instead", await until(() => vis4("terms-error") && /PDF/.test($4("terms-error").textContent), 4000), $4("terms-error").textContent);
  const want4 = chips4();
  $4("terms-ok").click();
  check("terms: dialog closes, new dialog shows the count", !vis4("dlg-terms") && vis4("dlg-new") && $4("terms-note").textContent.includes("낱말 " + want4.length + "개를 이 녹음에 써요") && $4("btn-terms").textContent.trim() === "낱말 고치기", $4("terms-note").textContent);
  $4("btn-terms").click();
  check("terms: reopening shows the same words", vis4("dlg-terms") && JSON.stringify(chips4()) === JSON.stringify(want4));
  $4("terms-cancel").click();

  // 예전 회의록: 파일에서 불러와 넣어 두면 설정에 저장되고, 거기 나온 이름도 자료 낱말에 더한다
  $4("btn-new-style").click();
  check("minutes sample: dialog opens empty, nothing to clear", vis4("dlg-style") && $4("nstyle-text").value === "" && $4("nstyle-terms").checked && $4("nstyle-clear").disabled);
  $4("nstyle-save").click();
  check("minutes sample: empty refused", vis4("nstyle-error") && vis4("dlg-style"), $4("nstyle-error").textContent);
  giveFile4("nstyle-file", "지난 회의록.hwp", "x");
  check("minutes sample: old .hwp says to paste instead", await until(() => vis4("nstyle-error") && /붙여 넣어/.test($4("nstyle-error").textContent), 4000), $4("nstyle-error").textContent);
  giveFile4("nstyle-file", "지난 회의록.txt", OLDMIN4);
  check("minutes sample: file loaded into the box", await until(() => $4("nstyle-text").value === OLDMIN4.trim(), 4000) && /불러왔어요/.test($4("nstyle-state").textContent) && !vis4("nstyle-error"), $4("nstyle-state").textContent);
  $4("nstyle-save").click();
  check("minutes sample: saved on server, dialog closes", await until(async () => !vis4("dlg-style") && (await server4("/api/settings")).minutes_style === OLDMIN4.trim(), 4000));
  check("minutes sample: new dialog says one is kept", /넣어 둔 회의록이 있어요/.test($4("new-style-note").textContent) && $4("btn-new-style").textContent.trim() === "회의록 바꾸기", $4("new-style-note").textContent);
  check("minutes sample: its words join the materials", /낱말 \d+개도 자료 낱말에 더했어요/.test($4("toast-text").textContent) && $4("terms-note").textContent.includes("낱말 " + (want4.length + 1) + "개"), [$4("toast-text").textContent, $4("terms-note").textContent]);
  w4.sorigul.openSettings();
  check("minutes sample: settings shows the same text", await until(() => $4("set-style").value === OLDMIN4.trim(), 3000));
  $4("set-done").click();

  // 받아쓰기 시작: 낱말이 요청에 실리고, 기록에 남는다
  $4("btn-start").click();
  await sleep(200);
  const tq4 = (new URL(starts4[starts4.length - 1] || "/", base4).searchParams.get("terms") || "").split("\n");
  check("terms: start request carries the words", want4.every(x => tq4.includes(x)) && tq4.includes("새벽배송") && tq4.length === want4.length + 1, tq4);
  check("terms: job finishes into record view", await until(() => vis4("view-rec") && rows4().length > 0, 30000));
  const rid4t = (await server4("/api/records")).records[0].id;
  check("terms: kept on the record", JSON.stringify((await server4("/api/record?id=" + rid4t)).terms) === JSON.stringify(tq4));
  check("terms: done note says they were used", await until(() => new RegExp("자료 낱말 " + tq4.length + "개를 썼어요").test(d4.body.textContent), 3000));

  // 낱말 바로잡기: 지어낸 글에 비슷하게 틀린 말을 넣어 두고 찾아 바꾼다
  check("fix: button on the record", openPart(d4, "btn-script-more").contains($4("btn-fix")) && vis4("btn-fix") && $4("btn-fix").textContent.trim() === "낱말 바로잡기");
  $4("btn-fix").click();
  check("fix: nothing to fix in a clean script", await until(() => vis4("dlg-fix") && vis4("fix-empty") && !vis4("fix-busy"), 4000) && $4("fix-go").disabled && !vis4("fix-undo") && $4("fix-words").textContent.includes("달빛마켓"), [$4("fix-empty").textContent, $4("fix-words").textContent]);
  $4("fix-cancel").click();
  await fetch(base4 + "/api/record/save?id=" + rid4t, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ script: "[00:00] 이번에 달빛 마켓 개편에서는 바로피겁 기능이 제일 중요합니다.\n\n[00:05] 단골구폰은 다시 정하죠. 달빛 마켓 앱에 먼저 넣고요." }) });
  $4("btn-back").click();
  await w4.sorigul.openRecord(rid4t);
  await until(() => vis4("view-rec") && $4("text").value.includes("바로피겁"), 4000);
  $4("btn-fix").click();
  const fixRows4 = () => Array.from(d4.querySelectorAll("#fix-list .fixrow"));
  const fixPairs4 = () => fixRows4().map(r => Array.from(r.querySelectorAll(".fixmain b")).map(b => b.textContent).join(">"));
  check("fix: near-misses listed, none ticked", await until(() => fixRows4().length >= 3, 4000) && ["달빛 마켓>달빛마켓", "바로피겁>바로픽업", "단골구폰>단골쿠폰"].every(x => fixPairs4().includes(x)) && fixRows4().every(r => !r.querySelector("input").checked) && $4("fix-go").disabled && vis4("fix-all-row"), fixPairs4());
  const tick4 = pair => { const cb = fixRows4()[fixPairs4().indexOf(pair)].querySelector("input"); cb.checked = true; cb.dispatchEvent(new w4.Event("change", { bubbles: true })); };
  tick4("달빛 마켓>달빛마켓"); tick4("바로피겁>바로픽업");
  check("fix: ticking enables the button", !$4("fix-go").disabled);
  $4("fix-go").click();
  check("fix: only the ticked ones change", await until(() => !vis4("dlg-fix") && $4("text").value.includes("바로픽업 기능"), 4000) && !$4("text").value.includes("달빛 마켓") && $4("text").value.includes("단골구폰"), $4("text").value);
  check("fix: toast counts the places + offers undo", /3곳을 바꿨어요/.test($4("toast-text").textContent), $4("toast-text").textContent);
  check("fix: rows on screen follow, saved on server", rows4().some(r => r.textContent.includes("바로픽업")) && (await server4("/api/record?id=" + rid4t)).script.includes("달빛마켓 앱에"));
  $4("btn-fix").click();
  check("fix: undo offered after a change", await until(() => vis4("dlg-fix") && vis4("fix-undo") && !vis4("fix-busy"), 4000) && fixPairs4().includes("단골구폰>단골쿠폰") && !fixPairs4().includes("바로피겁>바로픽업"), fixPairs4());
  $4("fix-undo").click();
  check("fix: undo puts the script back", await until(() => $4("text").value.includes("바로피겁") && $4("text").value.includes("달빛 마켓"), 4000) && /되돌렸어요/.test($4("toast-text").textContent), $4("toast-text").textContent);
  check("fix: list is found again after undo", await until(() => fixPairs4().includes("바로피겁>바로픽업") && !vis4("fix-undo"), 4000), fixPairs4());
  // 이 기록의 자료 낱말을 고치면 다시 찾는다
  $4("fix-edit-terms").click();
  check("fix: record's words open for editing", vis4("dlg-terms") && $4("terms-ok").textContent === "저장하고 다시 찾기" && chips4().includes("바로픽업"));
  Array.from(d4.querySelectorAll("#terms-list .chip")).find(c => c.firstChild.textContent === "바로픽업").querySelector("button").click();
  $4("terms-ok").click();
  check("fix: after editing words the list is redone", await until(() => !vis4("dlg-terms") && vis4("dlg-fix") && !vis4("fix-busy") && fixRows4().length > 0 && !fixPairs4().includes("바로피겁>바로픽업"), 5000) && !(await server4("/api/record?id=" + rid4t)).terms.includes("바로픽업"), fixPairs4());
  $4("fix-cancel").click();

  // 다음 새 받아쓰기 창: 낱말은 비어 있고(녹음마다 따로), 넣어 둔 회의록은 남아 있다
  $4("btn-back").click();
  w4.sorigul.openNew(new w4.File([new Uint8Array(10)], "다음 회의.m4a"));
  check("new dialog again: words start empty, minutes sample stays", $4("btn-terms").textContent.trim() === "자료 넣기" && /넣어 둔 회의록이 있어요/.test($4("new-style-note").textContent), [$4("terms-note").textContent, $4("new-style-note").textContent]);
  const coh4 = d4.querySelector('input[name="quality"][value="cohere"]');
  $4("btn-new-style").click();
  check("minutes sample: reopening shows what is kept, can clear", vis4("dlg-style") && $4("nstyle-text").value === OLDMIN4.trim() && !$4("nstyle-clear").disabled);
  $4("nstyle-clear").click();
  check("minutes sample: cleared on server", await until(async () => !vis4("dlg-style") && (await server4("/api/settings")).minutes_style === "", 4000) && /넣어 두면/.test($4("new-style-note").textContent) && $4("btn-new-style").textContent.trim() === "회의록 넣기", $4("new-style-note").textContent);
  $4("new-close").click();

  // ---------------------------------------------------------------- 요약이 도는 동안: 남은 시간과 느린 까닭 (1.4.1)
  // 긴 글(지어낸 것)을 넣고 요약을 시작한다. 가짜 AI는 그래픽 카드 없이 도는 것으로 답한다.
  const long4 = Array.from({ length: 70 }, (_, i) => "[" + String(Math.floor(i / 2)).padStart(2, "0") + ":" + (i % 2 ? "30" : "00") + "] 어 그러니까 이번 주 견적서는 이제 금요일까지 다시 보내기로 했습니다. 네. 맞아요. 음 그리고 회의실 예약은 " + (i + 1) + "번 방으로 잡아 두겠습니다. 발표 자료도 같이 검토하면 좋겠습니다.").join("\n\n");
  await fetch(base4 + "/api/record/save?id=" + rid4t, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ script: long4 }) });
  await w4.sorigul.openRecord(rid4t);
  await until(() => vis4("view-rec") && $4("text").value.includes("70번 방"), 4000);
  w4.sorigul.setDocTab("summary");
  check("summary: ready to make", await until(() => vis4("ai-ready") && !$4("btn-make").disabled, 12000));
  w4.__confirm = true;
  $4("btn-make").click();
  check("summary: reading in pieces", await until(() => vis4("ai-run") && /글을 나눠 읽는 중… \(\d+\/\d+\)/.test($4("ai-status").textContent), 30000), $4("ai-status").textContent);
  check("summary: says it runs without a graphics card", await until(() => /그래픽 카드 없이/.test($4("ai-run-note").textContent), 8000), $4("ai-run-note").textContent);
  check("summary: time left appears after the first piece", await until(() => /걸린 시간 .* · 남은 시간 약 /.test($4("ai-sub").textContent), 20000), $4("ai-sub").textContent);
  const aj4 = (await server4("/api/state")).ai_job;
  check("summary: job runs in 'fast' way on the cpu", aj4 && aj4.speed === "fast" && aj4.proc === "cpu" && aj4.steps < Math.ceil(long4.length / 3500), aj4 && [aj4.speed, aj4.proc, aj4.steps]);
  $4("btn-ai-cancel").click();
  check("summary: stop works", await until(() => /멈췄어요/.test($4("toast-text").textContent), 15000), $4("toast-text").textContent);
  check("no script errors (speakers page)", errors4.length === 0, errors4.slice(0, 3));
  w4.close();

  // ================================================================ 요약 틀 (회의 / 강의·세미나 / 면담·인터뷰 / 통화·상담 / 내 틀)
  await w.sorigul.openRecord(rid);
  w.sorigul.setDocTab("summary");
  const pill = () => $("opt-pill-name").textContent, formItems = () => { if (!vis("menu")) $("opt-pill").click(); return Array.from(d.querySelectorAll("#menu .mitem")); };
  const pickPill = name => formItems().filter(b => b.textContent === name)[0].click(), manage = () => { formItems(); $("opt-forms").click(); };
  check("form: chooser shown above the summary, its name on the button", await until(() => vis("ai-ready") && vis("form-row") && !$("btn-make").disabled, 15000) && vis("opt-pill") && pill() === "회의" && !openPart(d, "btn-doc-opts").contains($("form-row")) &&
    formItems().map(b => b.textContent).join("|") === Array.from($("sum-form").options).map(o => o.textContent).concat("틀 관리").join("|") && formItems().filter(b => b.getAttribute("aria-current") === "true").map(b => b.textContent).join() === "회의" &&
    Array.from($("sum-form").options).map(o => o.value).join() === "meeting,lecture,interview,call,weekly,one_on_one,client,talk,class,brainstorm,project,phone,seminar,training" && $("sum-form").value === "meeting" &&
    /결정된 것/.test($("sum-form-note").textContent));
  check("form: existing summary says it was written as a meeting", $("doc-note").textContent === "‘회의’ 틀로 만든 요약이에요.", $("doc-note").textContent);
  w.sorigul.setDocTab("minutes");
  $("opt-pill").click();
  check("form: chooser hidden on other tabs", openPart(d, "btn-doc-opts") && vis("ai-model") && !vis("form-row") && $("doc-note").textContent === "");
  w.sorigul.setDocTab("summary");
  const nStart = aiStarts.length;
  // 예전에 하나뿐이던 '내 틀'(설정의 summary_heads): 틀 관리에 첫 번째 틀로 들어 있고, 고르는 칸에도 나온다
  await fetch(base + "/api/settings", { method: "POST", body: JSON.stringify({ summary_heads: ["오늘 배운 것", "궁금한 점"] }) });
  manage();
  const mine = () => Array.from($("forms-mine").children).map(li => li.getAttribute("data-form") + ":" + li.querySelector("b").textContent + ":" + li.querySelector(".optnote").textContent).join("|");
  check("form: the old own form is in the list", await until(() => mine() === "custom:내 틀:오늘 배운 것 · 궁금한 점", 4000) && $("forms-count").textContent === "1 / 10", mine());
  $("forms-done").click();
  pickPill("내 틀");
  check("form: 내 틀 can be chosen and says its headings", $("sum-form").value === "custom" && pill() === "내 틀" && /소제목 2개\(오늘 배운 것, 궁금한 점\)/.test($("sum-form-note").textContent), $("sum-form-note").textContent);
  pickPill("강의·세미나");
  check("form: the note follows a fixed form, choice remembered", /용어/.test($("sum-form-note").textContent) && JSON.parse(w.localStorage.getItem("sorigul.newOptions") || "{}").sumForm === "lecture", w.localStorage.getItem("sorigul.newOptions"));
  $("btn-make").click();
  check("form: start call carries the form", await until(() => aiStarts.length === nStart + 1, 3000) && /&kinds=summary&.*&form=lecture$/.test(aiStarts[nStart]), aiStarts.slice(nStart));
  check("form: lecture summary written and labelled", await until(async () => !vis("ai-run") && ((await server("/api/record?id=" + rid)).docs.summary.form === "lecture"), 60000) &&
    await until(() => $("doc-note").textContent === "‘강의·세미나’ 틀로 만든 요약이에요." && Array.from($("doc-view").querySelectorAll("h4")).map(h => h.textContent).join("|") === "한눈에 보기|핵심 내용|설명과 예시|나온 용어|기억하거나 찾아볼 것", 4000),
    [$("doc-note").textContent, Array.from($("doc-view").querySelectorAll("h4")).map(h => h.textContent)]);
  pickPill("내 틀"); manage();
  await until(() => $("forms-mine").querySelector(".js-form-edit"), 3000);
  $("forms-mine").querySelector(".js-form-edit").click();
  type("form-heads", "오늘 배운 것\n\n궁금한 점\n다음 준비\n");
  $("form-save").click();
  await until(() => !vis("forms-edit"), 3000); $("forms-done").click();
  $("btn-make").click();
  check("form: headings changed in 틀 관리 are used for the next summary", await until(() => aiStarts.length === nStart + 2, 4000) && /&form=custom$/.test(aiStarts[nStart + 1]) &&
    JSON.stringify((await server("/api/settings")).summary_heads) === JSON.stringify(["오늘 배운 것", "궁금한 점", "다음 준비"]), aiStarts.slice(nStart));
  check("form: 내 틀 summary under exactly those headings", await until(async () => !vis("ai-run") && ((await server("/api/record?id=" + rid)).docs.summary.form === "custom"), 60000) &&
    await until(() => $("doc-note").textContent === "‘내 틀’로 만든 요약이에요." && Array.from($("doc-view").querySelectorAll("h4")).map(h => h.textContent).join("|") === "오늘 배운 것|궁금한 점|다음 준비", 4000),
    [$("doc-note").textContent, Array.from($("doc-view").querySelectorAll("h4")).map(h => h.textContent)]);
  pickPill("회의");
  $("tab-minutes").click(); $("btn-make").click();
  check("form: minutes start without a form", await until(() => aiStarts.length === nStart + 3, 3000) && !/form=/.test(aiStarts[nStart + 2]), aiStarts.slice(nStart));
  // 회의록 만들기가 서버에 닿은 것을 먼저 보고(누른 직후에는 앞의 요약 작업이 '끝남'으로 남아 있다), 그것이 끝나기를 기다린다
  await until(async () => { const a = (await server("/api/state")).ai_job; return !!a && a.kinds.join() === "minutes"; }, 5000);
  await until(async () => { const a = (await server("/api/state")).ai_job; return !a || ["done", "error", "cancelled"].indexOf(a.status) >= 0; }, 60000);
  await until(() => !vis("ai-run") && vis("ai-ready"), 60000);

  // ================================================================ 받아쓰기 창에서 고른 요약 틀로 자동 요약
  const views0 = () => ({ "view-home": 1, "view-run": 1, "view-rec": 1, "dlg-new": 1, "view-records": 1 });
  await until(async () => { const a = (await server("/api/state")).ai_job; return !a || ["done", "error", "cancelled"].indexOf(a.status) >= 0; }, 60000);   // 앞에서 만들던 회의록이 끝날 때까지
  $("nav-home").click(); await sleep(50);
  $("card-file").click();
  check("auto form: dialog remembers the last automatic choice", vis("dlg-new") && $("auto").value === "summary" && vis("auto-form-field") && $("auto-form").value === "meeting");
  $("auto").value = "all"; $("auto").dispatchEvent(new w.Event("change"));
  $("auto-form").value = "custom"; $("auto-form").dispatchEvent(new w.Event("change"));
  check("auto form: 내 틀 note names the saved headings", /소제목 3개\(오늘 배운 것, 궁금한 점, 다음 준비\)/.test($("auto-form-note").textContent), $("auto-form-note").textContent);
  $("auto-form").value = "interview"; $("auto-form").dispatchEvent(new w.Event("change"));
  check("auto form: note follows the chosen form", /물은 것과 답/.test($("auto-form-note").textContent), $("auto-form-note").textContent);
  const evF = new w.Event("drop", { bubbles: true }); evF.dataTransfer = { files: [new w.File([new Uint8Array(10)], "면담 녹음.m4a")] };
  w.dispatchEvent(evF);
  const nsF = starts.length;
  $("btn-start").click();
  check("auto form: start request carries the form", await until(() => starts.length === nsF + 1, 3000) &&
    new URL(starts[nsF], base).searchParams.get("form") === "interview" && new URL(starts[nsF], base).searchParams.get("auto") === "all", starts.slice(nsF));
  const optsF = JSON.parse(w.localStorage.getItem("sorigul.newOptions"));
  check("auto form: choice remembered; the record view's form is left alone", optsF.autoForm === "interview" && optsF.auto === "all" && optsF.sumForm === "meeting", optsF);
  check("auto form: job keeps the form", await until(async () => { const st = await server("/api/state"); return st.job && st.job.form === "interview"; }, 5000),
    [Object.keys(views0()).filter(k => vis(k)), $("new-error").textContent, $("toast-text").textContent, $("run-status").textContent]);
  check("auto form: record view opens", await until(() => vis("view-rec") && $("rec-title").value === "면담 녹음", 30000), $("rec-title").value);
  const ridF = (await server("/api/records")).records[0].id;
  check("auto form: the automatic job writes all three, summary in the chosen form", await until(async () => {
    const r = await server("/api/record?id=" + ridF);
    return !vis("ai-run") && r.docs.summary.form === "interview" && !!r.docs.minutes.text && !!r.docs.tasks.text;
  }, 90000));
  w.sorigul.setDocTab("summary");
  check("auto form: summary labelled and under the form's headings", await until(() => $("doc-note").textContent === "‘면담·인터뷰’ 틀로 만든 요약이에요." &&
    Array.from($("doc-view").querySelectorAll("h4")).map(h => h.textContent).join("|") === "한눈에 보기|질문과 답|눈여겨볼 말|더 알아볼 것", 4000),
    [$("doc-note").textContent, Array.from($("doc-view").querySelectorAll("h4")).map(h => h.textContent)]);
  check("auto form: minutes ignore the form", !("form" in (await server("/api/record?id=" + ridF)).docs.minutes));
  $("nav-home").click(); await sleep(50);
  $("card-file").click();
  check("auto form: reopened dialog shows the remembered form", vis("dlg-new") && $("auto").value === "all" && $("auto-form").value === "interview" && vis("auto-form-field"));
  $("new-cancel").click();

  // ================================================================ 마무리
  const html2 = d.documentElement.outerHTML;
  check("no stray script text", !/<script[^>]*src=/.test(html2));
  const slog = await (await fetch("http://127.0.0.1:" + OPORT + "/__log")).json();
  check("AI server saw the cancel", slog.some(x => x.client_gone === "/api/chat"));
  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  w.close(); stopAll();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); stopAll(); process.exit(1); });
