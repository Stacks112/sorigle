// 모든 기록에 묻기(내 기록) 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama).
// 받아쓰기를 하지 않고 기록 파일을 직접 만들어서 연다. 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_askall.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-askall)
const { JSDOM, VirtualConsole } = require("jsdom");
const { answerSure, tipText } = require("./kit.js");
const fs = require("fs");
const net = require("net");
const { spawn } = require("child_process");

const ROOT = require("path").resolve(__dirname, "..");
const WORK = ROOT + "/tmp-ui/run-askall";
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

const R1 = "20261219-120000-abcdef", R2 = "20261218-120000-abcdee", R3 = "20261217-120000-abcded", OLD = "20260101-120000-abcdec";
function makeRecord(rid, title, script, duration, extra) {
  return Object.assign({ id: rid, title: title, filename: "가.m4a", created: Date.now() / 1000, date: rid.slice(0, 4) + "-" + rid.slice(4, 6) + "-" + rid.slice(6, 8), people: "",
    duration: duration, script: script, segments: [{ start: 0, end: 1, text: "가" }], docs: {}, audio: rid + ".m4a" }, extra || {});
}

(async () => {
  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK + "/Sorigul/app", { recursive: true });
  const REC = WORK + "/Sorigul/기록/";
  fs.mkdirSync(REC, { recursive: true });
  for (const f of ["sorigul.py", "index.html", "icon.ico"]) fs.copyFileSync(ROOT + "/pkg/Sorigul/app/" + f, WORK + "/Sorigul/app/" + f);
  const put = (r) => { fs.writeFileSync(REC + r.id + ".json", JSON.stringify(r)); if (r.audio) fs.writeFileSync(REC + r.audio, "x"); };
  put(makeRecord(R1, "주간 회의", "[00:00] 인사를 나눴습니다. " + "날씨가 맑았습니다. ".repeat(40) + "\n\n[02:30] 견적서는 금요일까지 다시 보내기로 했습니다.", 300));
  put(makeRecord(R2, "바깥 회의", "[00:20] 견적서를 한빛물산에 보여 주기로 했습니다.", 60, { folder: "바깥일" }));
  put(makeRecord(R3, "견적 안내문", "[p.1] 달빛 문서입니다.\n\n[p.2] 견적서 쓰는 법을 적었습니다.", 0, { source: "doc", pages: 2, audio: "", segments: [{ page: 1, text: "달빛 문서입니다." }, { page: 2, text: "견적서 쓰는 법을 적었습니다." }] }));
  fs.writeFileSync(REC + "_folders.json", JSON.stringify({ folders: ["바깥일"] }));
  fs.writeFileSync(REC + "_askall.json", JSON.stringify({ items: [{ id: "old1", q: "예전 질문", a: "예전 답이에요. [기록 1 00:10]", made: 1, model: "m", scope: { kind: "all", count: 1 },
    sources: [{ n: 1, rid: OLD, title: "없어진 회의", date: "2026-01-01", spans: [[0, 20]] }] }] }));

  const PORT = await freePort(), OPORT = await freePort(), base = "http://127.0.0.1:" + PORT;
  const env = Object.assign({}, process.env, { SORIGUL_FAKE: "1", SORIGUL_OLLAMA: "http://127.0.0.1:" + OPORT });
  const srv = spawn(PY, [WORK + "/Sorigul/app/sorigul.py", "--no-browser", "--port", String(PORT)],
    { env, stdio: ["ignore", fs.openSync(WORK + "/server.out", "w"), fs.openSync(WORK + "/server.err", "w")] });
  procs.push(srv);
  let up = false;
  for (let i = 0; i < 60 && !up; i++) { try { up = (await fetch(base + "/api/ping")).ok; } catch (e) {} if (!up) await sleep(250); }
  if (!up) { console.log("FAIL server did not start"); process.exit(1); }
  const server = async p => (await fetch(base + p)).json();

  const errors = [], asked = [];
  const vc = new VirtualConsole();
  vc.on("jsdomError", e => errors.push(String(e.stack || e)));
  vc.on("error", e => errors.push(String(e)));
  let confirmAnswer = true;
  const html = await (await fetch(base + "/")).text();
  const dom = new JSDOM(html, {
    url: base + "/", runScripts: "dangerously", pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.fetch = (u, o = {}) => {
        const opts = { method: o.method || "GET", headers: o.headers };
        if (typeof o.body === "string") opts.body = o.body;
        if (String(u).startsWith("/api/ask/") && o.method === "POST") asked.push([String(u), JSON.parse(o.body)]);
        return fetch(new URL(u, base), opts);
      };
      answerSure(w, () => confirmAnswer);
      w.URL.createObjectURL = () => "blob:x"; w.URL.revokeObjectURL = () => {};
      w.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
      w.HTMLMediaElement.prototype.pause = function () {};
    }
  });
  const w = dom.window, d = w.document, $ = id => d.getElementById(id);
  const vis = e => { if (typeof e === "string") e = $(e); while (e && e !== d) { if (e.classList && e.classList.contains("hidden")) return false; e = e.parentNode; } return !!e; };
  const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { try { if (await fn()) return true; } catch (e) {} await sleep(100); } return false; };

  await until(() => w.sorigul, 3000);
  const items = () => Array.from(d.querySelectorAll("#askall-list .askall-item"));
  const submit = () => $("askall-form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  w.sorigul.records();
  check("panel sits above the list, folded to one line", await until(() => vis("askall-box") && d.querySelectorAll("#rec-rows tr").length === 3, 4000) && !vis("askall-body") &&
    !!($("askall-box").compareDocumentPosition($("rec-table")) & w.Node.DOCUMENT_POSITION_FOLLOWING));
  check("scope: all records, each folder, then no record at all", Array.from($("askall-scope").options).map(o => o.textContent).join("|") === "모든 기록|바깥일|기록 없이 그냥 묻기" && $("askall-scope").value === "");
  check("earlier answers wait behind one link", await until(() => vis("btn-askall-toggle") && $("btn-askall-toggle").textContent === "지난 답 1개", 3000), $("btn-askall-toggle").textContent);
  $("btn-askall-toggle").click();
  check("the link opens the list", vis("askall-body") && items().length === 1 && $("btn-askall-toggle").getAttribute("aria-expanded") === "true");
  check("a deleted record: greyed source and a dead cite", /없어진 회의 · 2026-01-01 · 지워진 기록/.test(items()[0].querySelector(".askall-src .gone").textContent) &&
    items()[0].querySelector(".js-askall-cite").disabled && !items()[0].querySelector(".js-askall-src"));
  check("AI missing: the same setup guide as the question tab", await until(() => vis("askall-ai-install"), 9000) && !vis("askall-ai-wait") && !vis("askall-ai-off") &&
    $("askall-ai-install").querySelector("h3").textContent === $("ai-install").querySelector("h3").textContent && !!$("askall-ai-install").querySelector(".js-ai-install"));
  check("no id appears twice", (() => { const ids = Array.from(d.querySelectorAll("[id]")).map(e => e.id); return new Set(ids).size === ids.length; })());
  $("askall-q").value = "견적서는 언제 보내나요?"; submit(); await sleep(200);
  check("asking without AI sends nothing and keeps the question", asked.length === 0 && $("askall-q").value === "견적서는 언제 보내나요?");

  procs.push(spawn(PY, [ROOT + "/stub/fake_ollama.py", String(OPORT), "gemma3:4b", "--slow"], { stdio: "ignore" }));
  check("guide goes away once AI runs", await until(() => !vis("askall-ai-install") && !vis("askall-ai-off") && !vis("askall-ai-wait"), 20000));
  $("askall-q").value = "   "; submit(); await sleep(150);
  check("an empty question does nothing", asked.length === 0);

  // 모든 기록에 묻기
  $("askall-q").value = " 견적서는  언제 보내나요? "; submit();
  check("request: question and model, no folder", asked.length === 1 && asked[0][0] === "/api/ask/all" && JSON.stringify(asked[0][1]) === JSON.stringify({ q: "견적서는 언제 보내나요?", model: "gemma3:4b" }), asked);
  check("progress with a stop button", await until(() => vis("askall-run") && vis("btn-askall-cancel"), 5000) && $("askall-q").value === "" && $("btn-askall").disabled);
  let live = false, status = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 40000 && items().length < 2 || d.querySelector("#askall-list .aska.live")) {
    const l = d.querySelector("#askall-list .aska.live");
    if (l && /견적서/.test(l.textContent) && !l.querySelector("button")) live = true;
    if ($("askall-status").textContent === "답을 쓰는 중…") status = true;
    if (Date.now() - t0 > 40000) break;
    await sleep(60);
  }
  check("the answer streams in as plain text", live && status);
  check("newest answer first", await until(() => items().length === 2 && !vis("askall-run"), 6000) && /견적서는 언제 보내나요/.test(items()[0].querySelector(".askq").textContent) && /예전 질문/.test(items()[1].textContent));
  const cites = () => Array.from(items()[0].querySelectorAll(".js-askall-cite"));
  const stored = (await server("/api/ask/all")).items[0], nOf = id => stored.sources.filter(s => s.rid === id)[0].n;
  const cite = id => cites().filter(b => b.textContent.indexOf("기록 " + nOf(id) + " ·") === 0)[0];
  check("one cite button for each record, bad ones gone", cites().length === 3 && cite(R3).textContent.endsWith("· 2쪽") && !/기록 9|9:59:59|\[/.test(items()[0].querySelector(".docview").textContent), items()[0].textContent);
  check("source line lists title and date", items()[0].querySelectorAll(".js-askall-src").length === 3 && /주간 회의 · 2026-12-19/.test(items()[0].querySelector(".askall-src").textContent));

  // 표시를 누르면 그 기록의 그 자리
  const c1 = stored.a.match(new RegExp("\\[기록 " + nOf(R2) + " ([0-9:]+)\\]"))[1];
  cite(R2).click();
  check("a time cite opens that record at that time", await until(() => vis("view-rec") && $("rec-title").value === "바깥 회의" && $("audio").currentTime === 20, 5000), [c1, $("rec-title").value, $("audio").currentTime]);
  w.sorigul.records(); await until(() => vis("askall-list") && items().length === 2, 3000);
  cite(R3).click();
  check("a page cite opens the document at that page", await until(() => vis("view-rec") && $("rec-title").value === "견적 안내문" && !!d.querySelector('#script-rows .flash[data-page="2"], #script-rows .flash'), 5000));
  w.sorigul.records(); await until(() => vis("askall-list") && items().length === 2, 3000);
  Array.from(items()[0].querySelectorAll(".js-askall-src")).filter(b => /주간 회의/.test(b.textContent))[0].click();
  check("a source opens its record", await until(() => vis("view-rec") && $("rec-title").value === "주간 회의", 5000));

  // 폴더: 목록에서 고른 폴더를 따라간다
  w.sorigul.records(); await until(() => vis("view-records"), 3000); await sleep(300);
  Array.from(d.querySelectorAll("#folder-list .pick")).filter(b => /바깥일/.test(b.textContent))[0].click();
  check("scope follows the folder of the list", $("askall-scope").value === "f:바깥일");
  await until(() => !$("btn-askall").disabled, 5000);
  $("askall-q").value = "견적서"; submit();
  check("request carries the folder", asked.length === 2 && asked[1][1].folder === "바깥일", asked[1]);
  check("folder answer cites only that folder", await until(() => items().length === 3 && !vis("askall-run"), 40000) && items()[0].querySelectorAll(".js-askall-src").length === 1 && /바깥일 폴더에서/.test(items()[0].textContent), items()[0].textContent);
  Array.from(d.querySelectorAll("#fixed-filters .pick"))[0].click();
  check("back to all records", $("askall-scope").value === "");

  // 그만하기
  $("askall-q").value = "견적서"; submit();
  await until(() => vis("askall-run") && $("askall-status").textContent === "답을 쓰는 중…", 8000);
  check("clear is off while answering", $("btn-askall-clear").disabled);
  $("btn-askall-cancel").click();
  check("stop keeps the list as it was", await until(() => !vis("askall-run") && items().length === 3 && !$("btn-askall").disabled, 8000), items().length);

  // 다른 화면에 있는 동안 끝나면 알린다
  $("askall-q").value = "견적서"; submit(); await sleep(300);
  w.sorigul.home();
  check("done while on another screen: a toast with a way back", await until(() => /모든 기록에 물어본 질문에 답했어요/.test($("toast-text").textContent), 40000));
  $("toast-btn").click();
  check("the way back shows the answer", await until(() => vis("askall-list") && items().length === 4, 4000), items().length);

  // 기록 없이 묻기
  $("askall-scope").value = "none"; $("askall-scope").dispatchEvent(new w.Event("change", { bubbles: true }));
  check("no-record scope explains itself", /기록을 읽지 않고/.test($("askall-note").textContent), $("askall-note").textContent);
  $("askall-q").value = "물은 몇 도에서 끓나요?"; submit();
  const last = asked[asked.length - 1][1];
  check("request carries the scope, no folder", JSON.stringify(last) === JSON.stringify({ q: "물은 몇 도에서 끓나요?", model: "gemma3:4b", scope: "none" }), last);
  check("while answering: no talk of searching records", await until(() => vis("askall-run") && d.querySelector("#askall-list .aska.live"), 8000) && !/기록에서/.test($("askall-status").textContent + items()[0].querySelector(".aska").textContent) && /기록 없이 답함/.test(items()[0].textContent));
  check("answer with its label and a caution, no cites or sources", await until(() => items().length === 5 && !vis("askall-run"), 40000) && items()[0].querySelector(".askq .js-askall-free").textContent === " · 기록 없이 답함" &&
    tipText(d, items()[0].querySelector(".askq .tip")) === "PC 안의 작은 AI가 답한 글이라 틀릴 수 있어요." && !items()[0].querySelector(".js-askall-cite, .js-askall-src, .stamp") && !/\[|기록 \d/.test(items()[0].textContent), items()[0].textContent);
  check("the other answers have no such label", items().slice(1).every(x => !x.querySelector(".js-askall-free")));
  check("the scope stays for the next question", $("askall-scope").value === "none");
  items()[0].querySelector(".js-askall-del").click();
  await until(() => items().length === 4, 3000);

  // 이어서 묻기
  const threads = () => Array.from(d.querySelectorAll("#askall-list .askthread")).map(t => Array.from(t.querySelectorAll(".askall-item")).map(x => x.getAttribute("data-id")));
  const bar = () => vis("askall-after") ? $("askall-after").firstChild.textContent : "";
  check("answers asked apart stand apart", threads().length === 4 && threads().every(t => t.length === 1) && !d.querySelector("#askall-list .askfollow"), threads());
  const parent = items().filter(x => /바깥일 폴더에서/.test(x.textContent))[0], pid = parent.getAttribute("data-id");
  parent.querySelector(".js-ask-more").click();
  check("이어서 묻기: says so, takes the scope of that answer", bar() === "앞의 답에 이어서 묻는 중 · “견적서”" && $("askall-scope").value === "f:바깥일" && d.activeElement === $("askall-q"), [bar(), $("askall-scope").value]);
  $("btn-askall-toggle").click();
  check("the state stays in sight when the list is folded", !vis("askall-body") && vis("askall-after"));
  $("askall-q").value = "그럼 그건 누가 하기로 했어?"; submit();
  const fbody = asked[asked.length - 1][1];
  check("follow-up request carries after", JSON.stringify(fbody) === JSON.stringify({ q: "그럼 그건 누가 하기로 했어?", model: "gemma3:4b", folder: "바깥일", after: pid }), fbody);
  check("it is answered inside its thread, on top", await until(() => { const t = d.querySelector("#askall-list .askthread"); return t.querySelectorAll(".askall-item").length === 2 && t.querySelector(".askall-item").getAttribute("data-id") === pid && !!t.querySelector(".askfollow .aska.live"); }, 8000));
  check("done: grouped, first question first", await until(() => items().length === 5 && !vis("askall-run") && threads().length === 4 && threads()[0].length === 2 && threads()[0][0] === pid, 40000), threads());
  const fid = threads()[0][1], fsaved = (await server("/api/ask/all")).items[0];
  check("the source of the earlier answer was read again", fsaved.id === fid && fsaved.after === pid && fsaved.thread === pid && fsaved.sources.length === 1 && fsaved.sources[0].rid === R2, fsaved);
  const log = (await (await fetch("http://127.0.0.1:" + OPORT + "/__log")).json()).filter(x => x.follow).pop();
  check("the earlier turn reached the model without its cites", !!log && log.turns.length === 2 && log.turns[0] === "견적서" && !/\[기록/.test(log.turns[1]), log);
  check("the next question would continue the new answer", /그럼 그건 누가/.test(bar()), bar());
  items()[0].querySelector(".js-askall-del").click();
  check("deleting the first question leaves the follow-up standing", await until(() => items().length === 4 && threads()[0].length === 1 && threads()[0][0] === fid && !d.querySelector("#askall-list .askfollow"), 3000) && /그럼 그건 누가/.test(bar()), threads());
  $("btn-askall-fresh").click();
  check("새로 묻기 ends it", !vis("askall-after") && d.activeElement === $("askall-q"));
  $("askall-q").blur();          // 진짜 브라우저에서는 다음 단추를 누를 때 초점이 옮겨 간다

  // 지우기
  items()[0].querySelector(".js-askall-del").click();
  check("× removes one answer", await until(() => items().length === 3, 3000) && (await server("/api/ask/all")).items.length === 3);
  confirmAnswer = false; $("btn-askall-clear").click(); await sleep(250);
  check("clear asks first", items().length === 3);
  confirmAnswer = true; $("btn-askall-clear").click();
  check("clear empties the list", await until(() => items().length === 0, 3000) && (await server("/api/ask/all")).items.length === 0 && !vis("btn-askall-clear"));
  $("btn-askall-toggle").click();
  check("folds back to one line", !vis("askall-body") && !vis("btn-askall-toggle"));
  $("askall-q").focus();
  check("focus on the question opens it", vis("askall-body"));

  check("no script errors", errors.length === 0, errors.slice(0, 3));
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("FAIL crashed: " + (e && e.stack || e)); console.log("RESULT: " + pass + " passed, " + (fail + 1) + " failed"); process.exit(1); });
