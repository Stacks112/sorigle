// demo/index.html 이 각 화면으로 바로 열리는지 jsdom 으로 확인한다.  쓰는 법: node uitest/check_demo.js
const { JSDOM, VirtualConsole } = require("jsdom");
const fs = require("fs"), path = require("path");
const html = fs.readFileSync(path.join(__dirname, "..", "demo", "index.html"), "utf8");
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fail = 0, pass = 0;
const check = (n, ok, x) => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + n + (ok || x === undefined ? "" : " -> " + JSON.stringify(x))); };
const allErrors = [];
async function open(hash) {
  const errors = allErrors, vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e.message || e))); vc.on("error", e => errors.push(String(e)));
  const dom = new JSDOM(html, { url: "http://demo.local/index.html" + hash, runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) { w.Response = Response; w.HTMLMediaElement.prototype.pause = () => {}; w.HTMLMediaElement.prototype.play = () => Promise.resolve(); } });
  dom.window.dispatchEvent(new dom.window.Event("load"));
  await sleep(500);
  return { w: dom.window, d: dom.window.document, errors };
}
(async () => {
  const vis = (d, id) => { let e = d.getElementById(id); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  let o = await open("#home");
  check("#home recent rows", vis(o.d, "view-home") && o.d.querySelectorAll("#recent .rrow").length === 6 && o.d.documentElement.dataset.theme === "light");
  o = await open("#records&dark");
  check("#records table + folders, dark", vis(o.d, "view-records") && o.d.querySelectorAll("#rec-rows tr").length === 6 && o.d.querySelectorAll("#folder-list .fitem").length === 2 && o.d.documentElement.dataset.theme === "dark");
  const line = o.d.querySelector('#rec-rows tr[data-id="20261209-140212-a1b2c3"] .pv').textContent;
  o = await open("#record");
  check("#record rows + summary rendered", vis(o.d, "view-rec") && o.d.querySelectorAll("#script-rows .srow").length === 24 && o.d.querySelector("#doc-view h4").textContent === "한눈에 보기" && vis(o.d, "ai-ready") && vis(o.d, "player"), o.d.querySelectorAll("#script-rows .srow").length);
  const kws = Array.from(o.d.querySelectorAll("#script-kw-chips button")).map(b => b.firstChild.textContent.trim()).slice(0, 6).join(" · ");
  check("#records shows the frequent words of the record", kws.length > 0 && line === kws, [line, kws]);
  const tags = () => Array.from(o.d.querySelectorAll("#script-rows button.spk")).map(b => b.textContent);
  check("#record speaker tags on every paragraph", tags().length === 24 && tags()[0] === "참석자 1" && tags()[2] === "박준호" && new Set(tags()).size === 4, tags().slice(0, 4));
  o.d.querySelector('#script-rows button.spk[data-spk="1"]').click(); o.d.getElementById("spk-all").click();
  const q = o.d.getElementById("spk-q"); q.value = "최 팀장"; q.dispatchEvent(new o.d.defaultView.Event("input", { bubbles: true })); o.d.getElementById("spk-new").click();
  await sleep(300);
  check("#record rename a speaker", !vis(o.d, "spk-pop") && tags()[0] === "최 팀장" && !tags().includes("참석자 1") && tags()[2] === "박준호", tags().slice(0, 4));
  o.d.getElementById("opt-pill").click(); o.d.getElementById("opt-forms").click();
  await sleep(100);
  check("#record 틀 관리 lists the demo form and the built-in ones with their headings", vis(o.d, "dlg-forms") && o.d.querySelectorAll("#forms-mine li").length === 1 && o.d.querySelectorAll("#forms-built li").length === 14 &&
    Array.from(o.d.querySelectorAll("#forms-built .optnote")).every(x => x.textContent.split(" · ").length >= 4), o.d.querySelectorAll("#forms-built li").length);
  o.d.getElementById("btn-rec-more").click(); o.d.getElementById("btn-again").click();
  check("#record 다시 받아쓰기 opens with the record's language", vis(o.d, "dlg-again") && o.d.getElementById("again-lang").value === "ko" && o.d.getElementById("again-lang").options.length === 36, o.d.getElementById("again-lang").options.length);
  o = await open("#record-tasks");
  check("#record-tasks cards", o.d.querySelectorAll("#people .person").length === 3 && o.d.getElementById("tab-tasks").getAttribute("aria-selected") === "true");
  o = await open("#new");
  check("#new dialog with file", vis(o.d, "dlg-new") && o.d.getElementById("file-name").textContent.includes("3분기") && !o.d.getElementById("btn-start").disabled && o.d.getElementById("auto").value === "summary");
  o = await open("#vocab");
  check("#vocab chips", vis(o.d, "view-vocab") && o.d.querySelectorAll("#vocab-list .chip").length === 6 && o.d.getElementById("vocab-count").textContent === "6 / 50");
  o = await open("#recorder");
  check("#recorder", vis(o.d, "view-recorder") && /녹음$/.test(o.d.getElementById("recorder-title").value));
  o = await open("#settings&light");
  check("#settings light", vis(o.d, "dlg-settings") && o.d.getElementById("theme-light").checked);
  check("no script errors on any screen", allErrors.length === 0, allErrors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})();
