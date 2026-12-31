// 받아쓰지 못한 녹음의 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1): 마이크로 녹음한 것이 안 됐거나 멈췄을 때 다시 받아쓰기·녹음 파일 저장·녹음 버리기,
// 홈의 카드(다시 열어도 남음), 다른 화면을 보고 있을 때의 알림. 그 밖에: 클라우드 AI로 나가는 것에 참고 자료도 적기, 정말 저장된 뒤에만 '저장됨'
// (웹판의 저장소는 흉내), 다른 기록의 이름 없이 가져온 퀴즈.
// 마이크와 MediaRecorder 는 흉내 낸 것이고, 보내는 소리는 시험용 파일로 바꾼다. 시험에 쓰는 이름과 글은 모두 지어낸 것이다.
// 쓰는 법: node uitest/run_kept.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-kept)
const fs = require("fs");
const { sleep, until, wav, check, start } = require("./kit.js");
const GOOD = wav(8), BROKEN = Buffer.concat([Buffer.alloc(44), GOOD.subarray(44)]), LONG = wav(160);      // BROKEN: 머리가 망가져 읽을 수 없는 소리 (크기는 GOOD 과 같음)

function mic(w) {
  const track = { stop() {}, addEventListener() {} }, s = { getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [] };
  Object.defineProperty(w.navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => s, enumerateDevices: async () => [], addEventListener() {} } });
  w.MediaRecorder = class { constructor() { this.state = "inactive"; } start() { this.state = "recording"; } pause() {} resume() {} stop() { this.state = "inactive"; this.ondataavailable({ data: new w.Blob(["소리"]) }); this.onstop(); } };
  w.MediaRecorder.isTypeSupported = () => true;
}

(async () => {
  const S = await start("run-kept", {}, false), work = S.recs.replace(/기록$/, "runtime/work");
  let body = BROKEN;
  const open = async (o) => {
    const P = await S.open(Object.assign({ sound: () => body, yes: true }, o)); mic(P.w);
    P.kept = id => Array.from(P.$(id).querySelectorAll("button")).map(b => b.textContent);
    P.press = (id, cls) => P.$(id).querySelector("." + cls).click();
    P.record = async () => { P.w.sorigul.home(); P.$("card-rec").click(); await until(() => !P.$("btn-rec-stop").disabled, 3000); P.$("btn-rec-stop").click(); };
    return P;
  };
  const recs = async () => (await S.get("/api/unfinished")).recs;
  let P = await open();
  check("nothing is offered at first", !P.vis("kept-rec") && !P.vis("rec-kept"));

  // ================================================================ 안 됐을 때: 녹음 화면에서 고른다
  await P.record();
  check("failed: the recorder comes back with the reason, and the sound is not lost", await until(() => P.vis("view-recorder") && P.vis("rec-kept"), 15000) && /소리를 읽지 못했어요/.test(P.text("rec-msg")) && /사라지지 않았어요/.test(P.text("rec-msg")), P.text("rec-msg"));
  check("failed: try again, save the file, or throw it away", P.kept("rec-kept").join() === "다시 받아쓰기,녹음 파일 저장,녹음 버리기", P.kept("rec-kept"));
  check("failed: the server was told that it came from the microphone", P.st.starts[0].get("live") === "1");
  P.press("rec-kept", "js-kept-save");
  check("save: the recording comes as a file, byte for byte", await until(() => P.st.saved.length === 1, 4000) && /녹음\.webm$/.test(P.st.saved[0].name) && Buffer.from(await P.st.saved[0].blob.arrayBuffer()).equals(BROKEN), P.st.saved.map(x => x.name));
  check("save: and stays where it is", P.vis("rec-kept") && (await recs()).length === 1);
  P.press("rec-kept", "js-kept-retry");
  check("again: goes to the progress screen", await until(() => P.st.posts.some(x => x[0] === "/api/unfinished/resume"), 3000));
  check("again: failing again brings the same choice back", await until(() => P.vis("view-recorder") && P.vis("rec-kept") && !P.$("rec-kept").querySelector("button").disabled, 15000) && (await recs()).length === 1 && P.st.starts.length === 1);

  // ================================================================ 홈의 카드
  P.w.sorigul.home();
  check("home: the same three, with the name and the reason", await until(() => P.vis("kept-rec"), 4000) && P.kept("kept-rec").join() === "다시 받아쓰기,녹음 파일 저장,녹음 버리기" && /녹음\.webm/.test(P.text("kept-rec")) && /그대로 남아 있어요/.test(P.text("kept-rec")) && !P.vis("unfinished"), P.text("kept-rec"));
  P.close(); await S.down(); await S.up();
  P = await open();
  check("home: still there after the program was closed", await until(() => P.vis("kept-rec"), 4000));
  fs.writeFileSync(work + "/" + fs.readdirSync(work)[0], GOOD);      // 이번에는 읽을 수 있다
  P.press("kept-rec", "js-kept-retry");
  check("again from home: done, the record opens", await until(() => P.vis("view-rec"), 20000) && /녹음$/.test(P.$("rec-title").value), P.$("rec-title").value);
  P.w.sorigul.home(); await sleep(500);
  check("again from home: then the card is gone", !P.vis("kept-rec") && (await recs()).length === 0 && fs.readdirSync(work).length === 0);

  // ================================================================ 멈췄을 때, 버리기
  body = LONG; await P.record();
  await until(async () => ((await S.get("/api/state")).job || {}).status === "transcribing", 8000);
  P.$("btn-cancel").click();
  check("stopped: the same choice", await until(() => P.vis("view-recorder") && P.vis("rec-kept"), 10000) && /받아쓰기를 멈췄어요/.test(P.text("rec-msg")), P.text("rec-msg"));
  P.st.yes = false; P.press("rec-kept", "js-kept-drop");
  check("discard: asks first, in the app's own window", await until(() => P.st.confirms.length === 1, 2000) && /다시 찾을 수 없어요/.test(P.st.confirms[0]) && P.vis("rec-kept") && (await recs()).length === 1, P.st.confirms);
  P.st.yes = true; P.press("rec-kept", "js-kept-drop");
  check("discard: gone after a yes", await until(() => !P.vis("rec-kept"), 4000) && (await recs()).length === 0 && fs.readdirSync(work).length === 0 && !P.vis("rec-msg"));

  // ================================================================ 다른 화면을 보고 있을 때, 새 녹음을 시작할 때
  body = LONG; await P.record(); await until(async () => ((await S.get("/api/state")).job || {}).status === "transcribing", 8000);
  P.w.sorigul.records(); await S.post("/api/cancel");
  check("elsewhere: the page stays, a notice leads there", await until(() => /녹음한 소리는 남아 있어요/.test(P.text("toast")), 8000) && P.vis("view-records"), P.text("toast"));
  Array.from(P.d.querySelectorAll("#toast button")).find(b => b.textContent === "녹음 보기").click();
  check("elsewhere: opens the choice", await until(() => P.vis("view-recorder") && P.vis("rec-kept"), 4000));
  body = BROKEN; P.$("btn-rec-start").click(); await until(() => !P.$("btn-rec-stop").disabled, 3000);
  check("a new recording: the old one is out of the way but not lost", !P.vis("rec-kept") && (await recs()).length === 1);
  const old = (await recs())[0].id; P.$("btn-rec-stop").click();
  const rows = id => Array.from(P.$(id).querySelectorAll(".unf-row")), says = id => rows(id).map(r => r.querySelector(".note").textContent);
  check("a new one that fails too: both are offered, the newest first, each with its own buttons", await until(async () => (await recs()).length === 2, 15000) && await until(() => P.vis("rec-kept") && rows("rec-kept").length === 2, 4000) &&
    (await recs())[1].id === old && P.kept("rec-kept").join() === "다시 받아쓰기,녹음 파일 저장,녹음 버리기,다시 받아쓰기,녹음 파일 저장,녹음 버리기", P.kept("rec-kept"));
  check("both: how big each one is, and its own reason", / · 125KB · 이 파일에서 소리를 읽지 못했어요/.test(says("rec-kept")[0]) && / · 2\.4MB · 받아쓰기를 멈췄어요/.test(says("rec-kept")[1]), says("rec-kept"));
  P.w.sorigul.home(); check("both: on the home card", await until(() => P.vis("kept-rec") && rows("kept-rec").length === 2, 4000));
  P.w.sorigul.records(); const item = () => Array.from(P.d.querySelectorAll("#view-records button")).find(b => /받아쓰지 못한 것/.test(b.textContent));
  await until(() => !!item(), 4000); check("both: counted and listed in 받아쓰지 못한 것", /2/.test(item().textContent) && (item().click(), rows("unf-box").length === 2), item().textContent);
  let n = P.st.saved.length; rows("unf-box")[1].querySelector(".js-kept-save").click();
  check("both: the older one is saved with its own sound", await until(() => P.st.saved.length === n + 1, 4000) && Buffer.from(await P.st.saved[n].blob.arrayBuffer()).equals(LONG));
  rows("unf-box")[1].querySelector(".js-kept-retry").click();
  check("both: while the older one is being transcribed the other is still there", await until(() => P.st.posts.some(x => x[0] === "/api/unfinished/resume?id=" + old || x[0] === "/api/unfinished/resume"), 3000) && await until(() => rows("kept-rec").length === 1, 4000) && /125KB/.test(says("kept-rec")[0]) && (await recs()).length === 1, says("kept-rec"));
  await until(async () => ((await S.get("/api/state")).job || {}).status === "transcribing", 8000); P.$("btn-cancel").click();
  check("both: stopped again, both are there", await until(() => P.vis("rec-kept") && rows("rec-kept").length === 2, 10000) && (await recs()).length === 2 && /2\.4MB/.test(says("rec-kept")[0]), says("rec-kept"));
  rows("rec-kept")[1].querySelector(".js-kept-drop").click();
  check("both: throwing one away leaves the other", await until(() => rows("rec-kept").length === 1, 4000) && (await recs()).length === 1 && /2\.4MB/.test(says("rec-kept")[0]) && fs.readdirSync(work).length === 1, says("rec-kept"));
  await S.post("/api/unfinished/drop?id=" + (await recs())[0].id);

  // ================================================================ 다 받아썼는데 소리를 기록에 넣지 못했을 때 (서버의 답을 바꿔 흉내 낸다)
  const fetch0 = P.w.fetch, twist = kept => { P.w.fetch = async (u, o) => { const r = await fetch0(u, o); if (!/^\/api\/state/.test(u)) return r; const j = await r.json(); if (j.job && j.job.status === "done") Object.assign(j.job, { lost_sound: true, kept }); return new Response(JSON.stringify(j)); }; };
  body = GOOD;
  for (const [kept, want] of [[true, "녹음 소리는 기록에 넣지 못했어요. 홈의 ‘받아쓰지 못한 녹음’에 남아 있어요"], [false, "녹음 소리는 기록에 넣지 못했어요"]]) {
    twist(kept); await P.record(); await until(() => P.vis("view-rec") && P.text("saved-note") !== "", 20000);
    check("no room for the sound (" + (kept ? "kept" : "a file") + "): said with the new record", P.text("saved-note").split(" · ").indexOf(want) > 0, P.text("saved-note"));
    P.$("saved-note").textContent = "";
  }
  P.w.fetch = fetch0;

  // ================================================================ 클라우드 AI: 나가는 것에 참고 자료도
  P.w.sorigul.openSettings();
  check("cloud: the settings say that reference files go too", /클라우드 AI를 고른 때에만 나가요\. 기록에 넣어 둔 참고 자료가 있으면 자료의 글도 함께 나가요\./.test(P.d.querySelector(".cloud-care").textContent), P.d.querySelector(".cloud-care").textContent.slice(0, 200));
  P.close(); body = GOOD;
  const [one, two] = [await S.make("자료 있는 회의", GOOD), await S.make("자료 없는 회의", GOOD)];
  await S.post("/api/record/refs/add?id=" + one, { name: "안건.txt", text: "화분 받침 색 고르기" });
  await S.post("/api/cloud/key", { key: "test-key-0123456789" }); await S.down();
  fs.writeFileSync(S.recs + "/_unfinished_docs.json", JSON.stringify({ jobs: [one, two].map((rid, i) => ({ id: "j" + i, rid, kinds: ["summary"], model: "cloud", form: "meeting", doc_lang: "ko", created: Date.now() / 1000 - 60 - i })) }));
  await S.up(); P = await open(); await until(() => P.vis("unfinished-docs"), 5000);
  const say = t => Array.from(P.d.querySelectorAll("#unfinished-docs-list .unf-row")).find(x => x.textContent.includes(t)).querySelector(".away").textContent;
  check("cloud: going on says that the reference files go again too", say("자료 있는 회의") === "이어서 만들면 이 기록의 받아쓴 글과 참고 자료가 다시 구글 서버로 나가요.", say("자료 있는 회의"));
  check("cloud: only where there are any", say("자료 없는 회의") === "이어서 만들면 이 기록의 받아쓴 글이 다시 구글 서버로 나가요.", say("자료 없는 회의"));

  // ================================================================ '저장됨'은 정말 저장된 뒤에만 (웹판: 파이썬이 받은 뒤 브라우저 저장소에 적는다)
  await P.w.sorigul.openRecord(two);
  P.type("memo", "설치판"); check("saved: the installed build says so when the server has written it", await until(() => P.text("save-state") === "저장됨", 4000));
  let can = false, slow = null; const asked = [];
  P.w.SORIGUL_WEB = { stored: n => { asked.push(n); return Promise.resolve(slow).then(() => can); } };
  P.type("memo", "자리가 없음");
  check("saved: not claimed when the browser refused it", await until(() => P.text("save-state") === "저장하지 못했어요", 4000) && asked.join() === two, [P.text("save-state"), asked]);
  P.w.dispatchEvent(new P.w.CustomEvent("sorigul-storage", { detail: [two] })); check("saved: still not", P.text("save-state") === "저장하지 못했어요");
  P.w.dispatchEvent(new P.w.CustomEvent("sorigul-storage", { detail: [] })); check("saved: said once it is there", P.text("save-state") === "저장됨");
  P.w.dispatchEvent(new P.w.CustomEvent("sorigul-storage", { detail: [two] })); check("saved: taken back when a later save is refused", P.text("save-state") === "저장하지 못했어요");
  let go; slow = new Promise(r => { go = r; }); can = true; P.type("memo", "천천히"); await sleep(1500);
  check("saved: while it is being written it says so", P.text("save-state") === "저장하는 중…"); go();
  check("saved: then done", await until(() => P.text("save-state") === "저장됨", 2000)); slow = null;
  can = false; P.w.sorigul.openSettings(); P.type("set-style", "# 회의록"); P.$("btn-style-save").click();
  check("saved: the settings do not claim it either", await until(() => /저장하지 못했어요/.test(P.text("style-state")), 3000) && !/저장했어요/.test(P.text("style-state")), P.text("style-state"));
  delete P.w.SORIGUL_WEB;

  // ================================================================ 여러 기록으로 만든 퀴즈가 든 기록 파일: 다른 기록은 몇 개인지만
  const q = i => Object.assign({ q: "언제 물을 주나요? " + i, choices: ["월요일", "화요일", "수요일", "목요일"], answer: 0, why: "그렇게 정했어요.", t: 3 }, i ? { from: i } : {});
  const file = JSON.stringify({ app: "sorigul", kind: "record", format: 1, version: "1.7.0", record: { title: "가져온 강의", filename: "가.m4a", created: 1, date: "2026-12-21", duration: 9, script: "[00:00] 물은 월요일에 줘요.",
    segments: [{ start: 0, end: 5, text: "물은 월요일에 줘요." }], docs: {}, quiz: { items: [q(0), q(1), q(2)], made: 2, sources: [{ title: "가져온 강의" }, {}, {}] } } });
  const got = await S.post("/api/record/import", Buffer.from(file));
  await P.w.sorigul.openRecord(got.id, { tab: "quiz" });
  check("imported quiz: says with how many others, without names", await until(() => P.vis("quiz-src"), 4000) && P.text("quiz-src") === "다른 기록 2개와 함께 만듦", P.text("quiz-src") + JSON.stringify(got).slice(0, 200));
  P.close();
  S.end();
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); process.exit(1); });
