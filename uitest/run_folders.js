// 폴더 이름을 바꾸거나 지웠을 때 화면이 기억하던 폴더 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama):
// 받아쓰기·문서·녹음 창이 마지막에 고른 폴더, 고르던 목록, 대기 중인 파일, 묻는 범위가 새 이름을 따라가고, 없어진 폴더는 눈에 보이게 알린다.
// 서버 쪽(기록, 휴지통, 받아쓰는 중인 일, 지난 질문)은 t/test_folder_rename.py. 웹판에서 다른 탭이 바꾼 것을 화면이 받는 것도 여기서 본다.
// 이름과 글은 모두 지어낸 것이다. 쓰는 법: node uitest/run_folders.js
const fs = require("fs");
const { sleep, until, wav, check, start } = require("./kit.js");

const A = "20261226-090001-aaaaaa", B = "20261226-090002-bbbbbb";
const record = (id, title, more) => Object.assign({ id, title, filename: "가.m4a", created: 1000 + Number(id.slice(9, 15)), date: "2026-12-26", people: "", duration: 60,
  script: "[00:00] 화분을 창가로 옮기기로 했어요.", segments: [], docs: {}, folder: "", star: false, memo: "", audio: "" }, more);

(async () => {
  const S = await start("run-folders", {}, true), put = r => fs.writeFileSync(S.recs + "/" + r.id + ".json", JSON.stringify(r));
  await S.post("/api/settings", { ai_title: false });
  await S.post("/api/folders", { folders: ["화분", "장터"] });
  put(record(A, "창가 회의", { folder: "화분" })); put(record(B, "장터 자리", { folder: "장터" }));
  // 창마다 마지막에 고른 폴더가 모두 '화분'인 채로 연다
  const P = await S.open({ keep: { "sorigul.newOptions": JSON.stringify({ lang: "ko", quality: "fast", auto: "none", folder: "화분", docFolder: "화분" }), "sorigul.recOptions": JSON.stringify({ own: { lang: "ko", quality: "fast", auto: "none", folder: "화분" } }) },
    sound: n => wav(/긴/.test(n) ? 80 : 4) });
  const { w, d, $, vis } = P, own = () => JSON.parse(w.localStorage.getItem("sorigul.recOptions")).own.folder, Q = () => w.sorigul.queueState();
  const row = name => Array.from(d.querySelectorAll("#folder-list .pick")).find(b => b.querySelector(".nm").textContent === name);
  const folderMenu = (name, text) => { row(name).parentNode.querySelector(".more").click(); Array.from(d.querySelectorAll("#menu .mitem")).find(b => b.textContent === text).click(); };
  const rename = async (from, to) => { w.sorigul.records(); await until(() => row(from)); folderMenu(from, "이름 바꾸기"); P.type("name-input", to); $("name-ok").click(); return until(() => !vis("dlg-name") && row(to)); };
  const pick = name => { w.sorigul.home(); $("card-file").click(); P.pick(name); return vis("dlg-new"); };
  await until(async () => (await S.get("/api/state?ai=1")).ai.running, 10000);

  // ---- 이름 바꾸기
  w.sorigul.records(); await until(() => row("화분")); row("화분").click();
  check("before: the folder is picked in the list", P.text("list-title") === "화분" && $("askall-scope").value === "f:화분", [P.text("list-title"), $("askall-scope").value]);
  $("nav-ask").click(); $("askp-scope").click(); $("scope-folder").click(); Array.from(d.querySelectorAll("#menu .mitem")).find(b => b.textContent === "화분").click();
  check("before: the ask panel asks that folder", P.text("askp-scope-text") === "‘화분’ 폴더", P.text("askp-scope-text"));
  check("renamed", await rename("화분", "큰 화분"));
  check("rename: the list stays on that folder", P.text("list-title") === "큰 화분" && d.querySelectorAll("#rec-rows tr").length === 1, P.text("list-title"));
  check("rename: remembered choices follow", P.opts().folder === "큰 화분" && P.opts().docFolder === "큰 화분" && own() === "큰 화분", [P.opts(), own()]);
  check("rename: the range of a question follows, on the list and in the panel", $("askall-scope").value === "f:큰 화분" && P.text("askp-scope-text") === "‘큰 화분’ 폴더", [$("askall-scope").value, P.text("askp-scope-text")]);
  P.type("askp-q", "화분은 어디로 옮기나요?"); $("askp-form").dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  check("rename: and a question asked now reaches the server with the new name", await until(async () => { const it = (await S.get("/api/ask/all")).items[0]; return it && it.scope.folder === "큰 화분" && it.sources[0].rid === A; }, 20000), P.st.posts.filter(x => /ask/.test(x[0])));
  $("askp-close").click();
  check("rename: the transcribe dialog has it chosen, no note", pick("새 녹음.wav") && $("new-folder").value === "큰 화분" && !vis("new-folder-note"), $("new-folder").value);
  $("new-cancel").click();
  w.sorigul.openDoc(null); await until(() => vis("dlg-doc"));
  check("rename: so does the document dialog", $("doc-folder").value === "큰 화분" && !vis("doc-folder-note"), $("doc-folder").value);
  $("doc-cancel").click();
  w.sorigul.openRecorder(); await sleep(50);
  check("rename: and the recorder", /‘큰 화분’ 폴더/.test(P.text("rec-set-text")) && !vis("rec-set-note"), P.text("rec-set-text"));
  // 다른 창(웹판의 다른 탭)에서 바꾸면 storage 알림으로 따라간다
  w.localStorage.setItem("sorigul.recOptions", JSON.stringify({ own: { lang: "ko", quality: "fast", auto: "none", folder: "장터" } }));
  w.dispatchEvent(new w.StorageEvent("storage", { key: "sorigul.recOptions", newValue: w.localStorage.getItem("sorigul.recOptions") }));
  check("rename in another window: the recorder follows", /‘장터’ 폴더/.test(P.text("rec-set-text")), P.text("rec-set-text"));

  // ---- 대기 중인 파일
  const send = name => { pick(name); $("btn-start").click(); };
  send("긴 하나.wav"); await until(() => Q().phase === "run", 8000); send("짧은 둘.wav"); send("짧은 셋.wav");
  check("queue: two wait for the folder", Q().waiting.length === 2 && P.st.starts.length === 1 && P.st.starts[0].get("folder") === "큰 화분", Q());
  check("queue: renamed while they wait", await rename("큰 화분", "아주 큰 화분"));
  check("queue: the waiting file goes to the new name", await until(() => P.st.starts.length >= 2, 20000) && P.st.starts[1].get("folder") === "아주 큰 화분", P.st.starts.map(String));
  await until(() => Q().waiting.length === 0 && !Q().running, 30000);
  const at = {}; (await S.get("/api/records")).records.forEach(r => { at[r.title] = r.folder; });
  check("queue: so do the one that was running and the last one", at["긴 하나"] === "아주 큰 화분" && at["짧은 둘"] === "아주 큰 화분" && at["짧은 셋"] === "아주 큰 화분", at);
  send("긴 넷.wav"); await until(() => Q().phase === "run", 8000); send("짧은 다섯.wav");
  w.sorigul.records(); await until(() => row("아주 큰 화분")); folderMenu("아주 큰 화분", "폴더 지우기"); await until(() => !row("아주 큰 화분"));
  const n = P.st.starts.length;
  check("queue: a folder deleted meanwhile does not lose the file", await until(() => P.st.starts.length > n, 20000) && P.st.starts[n].get("folder") === "" && await until(async () => (await S.get("/api/records")).records.some(r => r.title === "짧은 다섯" && r.folder === ""), 20000), P.st.starts.map(String));
  check("queue: and says so", await until(() => /‘아주 큰 화분’ 폴더가 없어져서 폴더 없이 넣어요/.test(P.text("queue-fails")), 8000), P.text("queue-fails"));

  // ---- 없어진 폴더를 기억하고 있을 때
  const keep = P.opts(); w.localStorage.setItem("sorigul.newOptions", JSON.stringify(Object.assign(keep, { folder: "아주 큰 화분", docFolder: "아주 큰 화분" })));
  check("gone: the transcribe dialog says why it is ‘폴더 없음’", pick("또 하나.wav") && $("new-folder").value === "" && vis("new-folder-note") && P.text("new-folder-note") === "마지막에 고른 ‘아주 큰 화분’ 폴더가 없어져서 ‘폴더 없음’으로 두었어요.", P.text("new-folder-note"));
  P.set("new-folder", "장터"); check("gone: the note goes away once a folder is chosen", !vis("new-folder-note")); $("new-cancel").click();
  w.sorigul.openDoc(null); await until(() => vis("dlg-doc"));
  check("gone: the document dialog too", $("doc-folder").value === "" && vis("doc-folder-note"), P.text("doc-folder-note")); $("doc-cancel").click();
  await S.post("/api/folders", { folders: ["장터", "아주 큰 화분"] }); w.sorigul.records(); await until(() => row("아주 큰 화분"));
  check("gone: chosen again if the folder comes back", pick("또 하나.wav") && $("new-folder").value === "아주 큰 화분" && !vis("new-folder-note")); $("new-cancel").click();

  // ---- 웹판: 다른 탭이 기록을 바꿨다는 알림 (backend.js 의 sorigul-files). 설치판에는 오지 않지만 받는 쪽은 같은 화면이다
  const news = (...names) => w.dispatchEvent(new w.CustomEvent("sorigul-files", { detail: names })), seen = id => JSON.parse(fs.readFileSync(S.recs + "/" + id + ".json", "utf8"));
  w.sorigul.records(); await until(() => d.querySelectorAll("#rec-rows tr").length >= 3); w.sorigul.home(); await sleep(200);
  put(Object.assign(seen(B), { title: "다른 탭에서 고친 제목" })); news(B + ".json");
  check("other tab: the lists show the change", await until(() => /다른 탭에서 고친 제목/.test(P.text("recent")), 4000), P.text("recent"));
  await w.sorigul.openRecord(B);
  put(Object.assign(seen(B), { title: "또 고친 제목", memo: "밖에서 적은 메모" })); news(B + ".json", "_folders.json");
  check("other tab: the open record is read again", await until(() => $("rec-title").value === "또 고친 제목" && $("memo").value === "밖에서 적은 메모", 4000), $("rec-title").value);
  $("btn-edit-script").click(); P.type("text", "[00:00] 여기서 고치는 중이에요.");
  put(Object.assign(seen(B), { title: "세 번째 제목" })); news(B + ".json");
  check("other tab: not while it is being edited; a notice instead", await until(() => /다른 탭에서 이 기록이 바뀌었어요/.test(P.text("toast-text")) && P.text("toast-btn") === "새로 보기", 4000) && $("text").value.includes("여기서 고치는 중") && $("rec-title").value === "또 고친 제목", P.text("toast-text"));
  await until(async () => (await S.rec(B)).script.includes("여기서 고치는 중"), 5000);
  $("toast-btn").click();
  check("other tab: the button shows the newer one, with the edit in it", await until(() => $("rec-title").value === "세 번째 제목" && $("text").value.includes("여기서 고치는 중"), 5000), [$("rec-title").value, $("text").value]);
  await S.post("/api/record/delete?id=" + B); news(B + ".json", B + ".trash.json");
  check("other tab: a record deleted there closes here, and is not written again", await until(() => vis("view-records") && /다른 탭에서 이 기록을 지웠어요/.test(P.text("toast-text")), 5000) && !fs.existsSync(S.recs + "/" + B + ".json"), P.text("toast-text"));
  P.close();
  S.end();
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); process.exit(1); });
