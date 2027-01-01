// 근거 시각의 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama): 요약·회의록·할 일의 줄 끝에 붙는 작은 시각.
// AI가 새로 쓴 글에 붙는가, 누르면 스크립트의 그 자리로 가서 들리는가, 손으로 고친 줄과 말이 없어진 자리에서 사라지는가(글에 적힌 시각은 그대로 남는가), 예전 기록은 그대로인가,
// 복사와 저장에 무엇이 들어가는가를 본다. 어디에 붙는지(규칙)는 t/test_cite.py 가 본다. 시험에 쓰는 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_cite.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-cite)
const fs = require("fs");
const zlib = require("zlib");
const { sleep, until, wav, check, start } = require("./kit.js");

const NEW = "20270101-090000-aaaaaa", OLD = "20270101-090001-bbbbbb", SET = "20270101-090002-cccccc";
const clock = t => String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(Math.floor(t % 60)).padStart(2, "0");
const sig = x => "c" + x.length + "." + zlib.crc32(Buffer.from(x, "utf16le")).toString(16).padStart(8, "0");      // 서버의 text_sig 와 같은 지문
const chat = ["네 그 부분은 저도 같은 생각입니다.", "잠깐만요 제가 자료를 좀 찾아볼게요.", "그러면 순서대로 보시죠.", "커피를 새로 내려 왔습니다.", "창문을 조금만 열어 둘까요.", "그건 지난번에도 나왔던 이야기예요."];
const said = { 8: "견적서 재발송이요, 김민지 씨가 금요일까지 발송해서 다시 보내기로 했습니다.", 11: "회의실 예약은 준호 씨가 맡아 주세요.", 15: "고객사 일정은 12월 15일까지 확인하겠습니다.", 19: "다음 회의는 다음 주 월요일에 하겠습니다." };
const segs = () => { const out = []; for (let i = 0; i < 22; i++) out.push({ start: i * 20.4, end: i * 20.4 + 15, text: said[i] || chat[i % chat.length] + " " + ["하나", "둘", "셋", "넷", "다섯", "여섯", "일곱"][i % 7] + "째 이야기예요." }); return out; };
const at = i => i * 20.4, script = s => s.map(x => "[" + clock(x.start) + "] " + x.text).join("\n\n");
const base = (id, title, docs, more) => Object.assign({ id, title, title_by: "user", filename: "가.wav", created: 1798700000, date: "2027-01-01", people: "", duration: 450, script: script(segs()), segments: segs(), docs,
  folder: "", star: false, memo: "", audio: id + ".wav", lang: "ko" }, more || {});

// 이미 붙어 있는 기록: 목록, 문단, 표, 들여 쓴 줄, 할 일
const A = "- 견적서는 금요일까지 다시 보냄", B = "- 회의실은 준호 씨가 예약", C = "고객사 일정은 12월 15일까지 확인한다.", D = "| 다음 회의 | 월요일 |", E = "- 분위기가 좋았음 [00:20]", F = "- 다음 회의는 월요일 [06:27]";
const SUMMARY = ["## 한눈에 보기", A, "    " + B, "- 고래 관찰 배를 빌린다", "", C, "", "| 무엇 | 언제 |", "|---|---|", D, "", E, F].join("\n");
const TASKS = "김민지 | 견적서 다시 보내기 | 금요일\n박준호 | 회의실 예약 | - | 맡기로 함\n미정 | 간식 사기 | -";
const TA = TASKS.split("\n")[0], TB = TASKS.split("\n")[1];

(async () => {
  const S = await start("run-cite", null, true);
  fs.mkdirSync(S.recs, { recursive: true });
  const src = require("crypto").createHash("sha1").update(script(segs())).digest("hex");
  const cites = list => ({ cites: list.map(x => [sig(x[0].trim()), x[1]]), cites_src: src, made: 1798700001, model: "m", lang: "ko" });
  const put = r => { fs.writeFileSync(S.recs + "/" + r.id + ".json", JSON.stringify(r)); fs.writeFileSync(S.recs + "/" + r.id + ".wav", wav(1)); };
  put(base(NEW, "새 회의", {}));
  put(base(OLD, "예전 회의", { summary: { text: SUMMARY, made: 1798700001 }, tasks: { text: TASKS } }));
  put(base(SET, "붙은 회의", { summary: Object.assign({ text: SUMMARY }, cites([[A, at(8)], [B, at(11)], [C, at(15)], [D, at(19)], [F, 387]])), tasks: Object.assign({ text: TASKS }, cites([[TA, at(8)], [TB, at(11)]])) },
    { trans: { summary: { lang: "en", text: SUMMARY.replace(A, "- The quote goes out again by Friday").replace(B, "- Junho books the room"), made: 1798700002, model: "m",
      src: require("crypto").createHash("sha1").update(SUMMARY).digest("hex") } } }));

  const P = await S.open(), { w, d, $, vis } = P, audio = $("audio");
  let plays = 0, copied = null;
  w.HTMLMediaElement.prototype.play = () => { plays++; return Promise.resolve(); };
  Object.defineProperty(w.navigator, "clipboard", { value: { writeText: t => { copied = t; return Promise.resolve(); } }, configurable: true });
  const view = () => $("doc-view"), marks = box => Array.from((box || view()).querySelectorAll(".stamp")).map(b => b.textContent), cited = box => Array.from((box || view()).querySelectorAll(".stamp.cite"));
  const line = (text, box) => Array.from((box || view()).querySelectorAll("li, p, tr")).find(e => e.textContent.indexOf(text) >= 0), of = text => { const e = line(text); return e ? marks(e) : null; };
  const open = async (id, tab) => { await w.sorigul.openRecord(id, { tab: tab || "summary" }); await until(() => vis("view-rec") && $("rec-title").value === { [NEW]: "새 회의", [OLD]: "예전 회의", [SET]: "붙은 회의" }[id]); };
  const copyAs = async id => { copied = null; $("btn-doc-copy-more").click(); $(id).click(); await until(() => copied !== null, 1500); return copied; };
  const edit = async (from, to) => { $("btn-doc-edit").click(); await until(() => !$("doc").classList.contains("hidden")); const was = $("doc").value; P.type("doc", was.replace(from, to)); return was; };
  const done = async () => { $("btn-doc-edit").click(); await until(() => $("doc").classList.contains("hidden")); await until(() => /저장했어요|저장됨/.test($("save-state").textContent) || !/저장하는 중/.test($("save-state").textContent), 4000); };

  // ---- 예전 기록: 글에 적힌 시각만
  await open(OLD);
  check("old record: only the times written in the text, nothing added", marks().join() === "00:20,06:27" && cited().length === 0, marks());
  check("old record: the answer of the server has no new fields", !("cites" in (await S.rec(OLD)).docs.summary) && JSON.stringify(Object.keys((await S.rec(OLD)).docs.summary).sort()) === '["made","text"]');
  w.sorigul.setDocTab("tasks");
  check("old record: to-do cards have no time either", d.querySelectorAll("#people .person").length === 3 && d.querySelectorAll("#people .stamp").length === 0);

  // ---- 붙어 있는 기록: 줄마다 제자리에, 답의 시각과 같은 모양으로
  await open(SET);
  check("a list line, a nested one, a paragraph and a table row each end with their time", of("금요일까지 다시 보냄").join() === "02:43" && of("준호 씨가 예약").join() === "03:44" && of("12월 15일까지").join() === "05:06" && of("다음 회의월요일").join() === "06:27",
    [marks(line("금요일까지 다시 보냄")), marks()]);
  check("a line without a place has none, a line with a written time gets no second one", of("고래 관찰").length === 0 && of("분위기가").join() === "00:20" && of("다음 회의는 월요일").join() === "06:27" && cited().length === 4, cited().length);
  const one = cited()[0];
  check("it is the last thing on the line and looks like the times in an answer", one.parentNode.lastChild === one && one.classList.contains("stamp") && one.tagName === "BUTTON" && one.type === "button" && one.getAttribute("aria-label") === "02:43 부분 듣기" && one.title === "이 말이 나온 곳으로 가기");
  check("the table row carries it in its last cell", cited().some(b => b.parentNode.tagName === "TD" && !b.parentNode.nextSibling));
  check("no new words on the screen", line("금요일까지 다시 보냄").textContent === "견적서는 금요일까지 다시 보냄 02:43", line("금요일까지 다시 보냄").textContent);
  w.sorigul.setDocTab("tasks");
  const cards = () => Array.from(d.querySelectorAll("#people .person li")).map(e => e.textContent);
  check("to-do cards: under the task, with the reason when there is one", cards().join("|") === "견적서 다시 보내기 · 금요일 02:43|회의실 예약맡기로 함 03:44|간식 사기", cards());

  // ---- 누르면 그 자리로
  w.sorigul.setDocTab("summary");
  $("pane-docs").click();
  check("on a narrow screen the documents pane is up", $("view-rec").getAttribute("data-pane") === "docs");
  plays = 0; audio.currentTime = 0; cited()[1].click();
  const now = () => d.querySelector("#script-rows .srow.now");
  check("pressing it goes to the script, plays from that very sentence", $("view-rec").getAttribute("data-pane") !== "docs" && plays === 1 && Math.abs(audio.currentTime - at(11)) < 0.06 && !!now() && /회의실 예약은 준호 씨가/.test(now().textContent), [audio.currentTime, plays, now() && now().textContent]);
  w.sorigul.setDocTab("tasks"); d.querySelector("#people .stamp.cite").click();
  check("the same from a to-do card", Math.abs(audio.currentTime - at(8)) < 0.06 && plays === 2 && /견적서 재발송이요/.test(now().textContent), audio.currentTime);
  w.sorigul.setDocTab("summary");

  // ---- 복사와 저장
  await S.get("/api/ping"); $("btn-doc-copy").click(); await until(() => copied !== null);
  check("one click copies the text as it is stored", copied === SUMMARY, copied);
  check("the plain item too", await copyAs("btn-copy-plain") === SUMMARY);
  const md = await copyAs("btn-copy-md");
  check("as markdown the times go with the lines", md.indexOf(A + " [02:43]\n    " + B + " [03:44]\n") > 0 && md.indexOf("\n\n" + C + " [05:06]\n") > 0 && md.indexOf("| 다음 회의 | 월요일 [06:27] |") > 0 && md.indexOf("고래 관찰 배를 빌린다\n") > 0, md);
  const file = await (await fetch(S.base + "/api/record/export.md?id=" + SET + "&parts=summary")).text();
  check("the markdown file has the same lines", file.indexOf(A + " [02:43]\n    " + B + " [03:44]\n") > 0 && file.indexOf("| 다음 회의 | 월요일 [06:27] |") > 0, file);
  check("the messenger copy has no times", !/\d\d:\d\d/.test(await copyAs("btn-copy-chat")), copied);
  P.st.saved.length = 0; $("btn-doc-save").click(); await until(() => P.st.saved.length === 1);
  const saved = await new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(P.st.saved[0].blob); });
  check("the text file is the stored text", saved.replace(/^\ufeff/, "").replace(/\r\n/g, "\n") === SUMMARY, saved);
  w.sorigul.setDocTab("tasks");
  check("to-dos as a task list, like the file", await copyAs("btn-copy-md") === "- [ ] 김민지: 견적서 다시 보내기 (금요일) [02:43]\n- [ ] 박준호: 회의실 예약 — 맡기로 함 [03:44]\n- [ ] 미정: 간식 사기" && (await (await fetch(S.base + "/api/record/export.md?id=" + SET + "&parts=tasks")).text()).indexOf(copied) > 0, copied);
  const who = Array.from(d.querySelectorAll("#people .person button")).find(b => b.textContent === "이 사람 것 복사"); copied = null; who.click(); await until(() => copied !== null);
  check("one person's to-dos stay plain", copied === "[붙은 회의] 김민지 할 일\n- 견적서 다시 보내기 (기한: 금요일)", copied);
  w.sorigul.setDocTab("summary");
  w.print = () => {}; $("btn-export").click(); const pdf = $("btn-pdf-summary"), wide = Array.from(d.querySelectorAll("#menu button")).find(b => b.textContent === "문서로 받기");
  if (pdf) pdf.click(); else { wide.click(); $("btn-pdf-summary").click(); }
  check("printing shows what the screen shows", marks($("print-view")).join() === marks().join() && marks().length === 6, marks($("print-view"))); w.dispatchEvent(new w.Event("afterprint"));

  // ---- 번역본: 원문의 시각이 같은 줄에
  $("trans-doc-copy").click();
  check("a translated copy carries them on the same lines", of("The quote goes out").join() === "02:43" && of("Junho books").join() === "03:44", marks());
  $("trans-doc-orig").click();

  // ---- 손으로 고친 글
  await edit(B.trim(), "- 회의실은 하늘 씨가 예약");
  check("the editor shows the stored text, without the added times", $("doc").value.indexOf("[02:43]") < 0 && $("doc").value.indexOf("[06:27]") > 0);
  await done();
  check("a changed line loses its time, the others keep theirs", of("하늘 씨가 예약").length === 0 && of("금요일까지 다시 보냄").join() === "02:43" && of("12월 15일까지").join() === "05:06" && cited().length === 3, marks());
  await edit("- 회의실은 하늘 씨가 예약", "- 새 줄\n" + B.trim()); await done();
  check("put back as it was, it has its time again; a new line has none", of("준호 씨가 예약").join() === "03:44" && of("새 줄").length === 0, marks());
  await edit("- 새 줄\n", ""); await done(); await sleep(1200);
  await open(OLD); await open(SET);
  check("the same after opening the record again", of("금요일까지 다시 보냄").join() === "02:43" && of("준호 씨가 예약").join() === "03:44" && cited().length === 4, marks());

  // ---- 스크립트에서 그 말을 지우면
  $("btn-script-edit") && $("btn-script-edit").click(); await until(() => !$("text").classList.contains("hidden"));
  P.type("text", $("text").value.replace(said[8], "뺀 말입니다.").replace(said[19], "뺀 말이에요."));
  check("a place whose words are gone loses its time without opening the record again", await until(() => of("금요일까지 다시 보냄").length === 0 && of("다음 회의월요일").length === 0, 6000) && of("준호 씨가 예약").join() === "03:44", marks());
  check("a time written in the text stays whatever happens to the script, and the text itself is untouched", of("다음 회의는 월요일").join() === "06:27" && of("분위기가").join() === "00:20" && marks().length === 4 && (await S.rec(SET)).docs.summary.text === SUMMARY, marks());
  check("the markdown copy and the file keep it too, without the added one that is gone", (await copyAs("btn-copy-md")).indexOf(A + "\n") > 0 && copied.indexOf("\n" + F) > 0 && (await (await fetch(S.base + "/api/record/export.md?id=" + SET + "&parts=summary")).text()).indexOf("\n" + F) > 0, copied);
  P.type("text", $("text").value.replace("뺀 말입니다.", said[8]).replace("뺀 말이에요.", said[19]));
  check("and they come back with the words", await until(() => of("금요일까지 다시 보냄").join() === "02:43" && of("다음 회의월요일").join() === "06:27", 6000) && marks().length === 6, marks());

  // ---- AI가 새로 쓴 글
  await open(NEW, "tasks");
  await until(() => vis("ai-ready") && !$("btn-make").disabled, 15000);
  $("btn-make").click();
  check("to-dos made by the AI without times get them", await until(() => d.querySelectorAll("#people .stamp.cite").length >= 3, 40000), cards());
  const got = () => Array.from(d.querySelectorAll("#people .person li")).map(e => [e.firstChild.textContent, marks(e).join()].join("@")).sort().join("|");
  check("each at the place where it was said, none on the one that was not", got() === "견적서 다시 보내기@02:43|고객사에 일정 확인@05:06|발표 자료 검토@|회의실 예약@03:44", got());
  w.sorigul.setDocTab("summary"); await until(() => !$("btn-make").disabled, 15000); $("btn-make").click();
  check("the summary: times the AI wrote for words that are clearly elsewhere are put right, one whose words are nowhere stays as written", await until(() => /견적서 재발송/.test(view().textContent) && !!line("금요일까지 발송"), 40000) && await until(() => marks().join() === "00:00,02:43,02:43,02:43", 5000) && of("이야기했다").join() === "00:00", marks());
  const first = marks().join();
  await S.post("/api/record/save?id=" + NEW, { docs: { summary: "- 사람이 통째로 새로 쓴 줄" } }); await open(OLD); await open(NEW);
  check("a text written by hand has no times", marks().length === 0, marks());
  await until(() => vis("ai-ready") && !$("btn-remake").disabled && vis("btn-remake"), 15000); $("btn-remake").click();
  check("making it again finds them again", await until(() => marks().join() === first, 40000), [first, marks()]);
  S.end();
})();
