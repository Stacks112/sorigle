// 녹음에 나오는 말 고르기의 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1, 설치된 것처럼 꾸민 Cohere):
// 목록의 차례, 고른 방식이 모르는 말이면 방식을 바꾸고 한 줄로 알리는지, 되돌아오는지, 녹음 설정과 진행 화면, 다른 언어의 기록.
// 쓰는 법: node uitest/run_languages.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-languages)
const { sleep, until, wav, check, start } = require("./kit.js");

(async () => {
  const S = await start("run-languages", { SORIGUL_FAKE_COHERE: "1" });
  let P = await S.open();
  const list = id => Array.from(P.$(id).options).map(o => o.textContent);

  // ================================================================ 새 받아쓰기 창
  P.$("card-file").click();
  const names = list("lang");
  check("list: Korean first, the common ones, then 자동, then the rest in 가나다 order", names.slice(0, 5).join() === "한국어,영어,일본어,중국어,자동으로 알아내기" &&
    names.slice(5).join() === names.slice(5).slice().sort((a, b) => a < b ? -1 : 1).join() && names.length === 36, names);
  check("list: the languages asked for are there", ["스페인어", "프랑스어", "독일어", "베트남어", "태국어", "인도네시아어", "러시아어", "포르투갈어", "이탈리아어", "힌디어", "아랍어", "튀르키예어"].every(n => names.includes(n)));
  check("list: the value is Korean and nothing is said", P.$("lang").value === "ko" && !P.vis("lang-note"));
  P.radio("quality", "cohere");
  P.set("lang", "vi");
  check("fit: a language the engine knows changes nothing", P.radioNow("quality") === "cohere" && !P.vis("lang-note"));
  P.set("lang", "th");
  check("fit: an unknown one switches the engine and says why in one line", P.radioNow("quality") === "accurate" && P.vis("lang-note") && P.text("lang-note") === "Cohere는 태국어를 알아듣지 못해서 ‘정확하게’로 받아써요.", P.text("lang-note"));
  check("fit: the chosen engine is marked in the picker", P.d.querySelector('#quality label.on input').value === "accurate");
  P.set("lang", "de");
  check("fit: back to the wanted engine when it can be used again", P.radioNow("quality") === "cohere" && !P.vis("lang-note"));
  P.set("lang", "hi"); P.radio("quality", "cohere");
  check("fit: choosing the engine again does not get past it", P.radioNow("quality") === "accurate" && P.vis("lang-note"));
  P.radio("quality", "fast");
  check("fit: another engine that knows the language is taken as it is", P.radioNow("quality") === "fast" && !P.vis("lang-note"));
  P.radio("quality", "cohere"); P.set("lang", "ru");
  P.pick("회의.wav"); P.$("auto").value = "none"; P.$("btn-start").click();
  check("start: sends the language and the engine that can hear it", await until(() => P.st.starts.length === 1) && P.st.starts[0].get("lang") === "ru" && P.st.starts[0].get("quality") === "accurate", String(P.st.starts[0]));
  check("start: the wanted engine is what is remembered", P.opts().quality === "cohere" && P.opts().lang === "ru", P.opts());
  check("record: opens and says the language", await until(() => P.vis("view-rec"), 20000) && /녹음에 나오는 말: 러시아어/.test(P.text("rec-sub")), P.text("rec-sub"));
  const rid = (await S.get("/api/records")).records[0].id;

  // ================================================================ 서버가 바꿨을 때 (다른 프로그램이나 예전 화면이 보낸 요청)
  await S.post("/api/reset");
  P.$("nav-home").click();
  await S.post("/api/start?name=%EA%B0%80.wav&lang=th&quality=cohere&auto=none", wav(100));
  check("run: the progress screen shows why the engine changed", await until(() => P.vis("view-run") && P.vis("run-note") && P.text("run-note") === "Cohere는 태국어를 알아듣지 못해서 ‘정확하게’로 받아써요.", 8000), P.text("run-note"));
  await S.post("/api/cancel");
  await until(() => P.vis("view-home"), 5000);
  P.$("card-file").click();
  check("dialog: the last choice comes back fitted, with the note", P.$("lang").value === "ru" && P.radioNow("quality") === "accurate" && P.vis("lang-note"));
  P.set("lang", "auto");
  check("dialog: 자동으로 알아내기 works with every installed engine", P.radioNow("quality") === "cohere" && !P.vis("lang-note"));
  P.$("new-cancel").click();

  // ================================================================ 녹음 설정
  P.$("btn-home-rec-opts").click();
  check("recording: the same list", list("ro-lang").join() === names.join());
  check("recording: follows the dialog, fitted", P.$("ro-lang").value === "ru" && P.$("ro-quality").value === "accurate" && /러시아어를 알아듣지 못해서/.test(P.text("ro-quality-note")), P.text("ro-quality-note"));
  P.set("ro-lang", "ja");
  const own = () => JSON.parse(P.w.localStorage.getItem("sorigul.recOptions")).own;
  check("recording: changing the language keeps the wanted engine", own().lang === "ja" && own().quality === "cohere" && P.$("ro-quality").value === "cohere", own());
  P.set("ro-lang", "tr"); P.set("ro-vocab", "on");
  check("recording: another change does not store the fitted engine", own().lang === "tr" && own().quality === "cohere" && P.$("ro-quality").value === "accurate", own());
  P.set("ro-quality", "fast");
  check("recording: an engine picked by hand is stored", own().quality === "fast" && !/알아듣지/.test(P.text("ro-quality-note")));
  P.set("ro-quality", "cohere");
  P.$("ro-done").click();
  P.w.sorigul.openRecorder();
  await until(() => /튀르키예어/.test(P.text("rec-set-text")), 4000);
  check("recording: the line under the recorder names both and explains", /튀르키예어 · 정확하게/.test(P.text("rec-set-text")) && /튀르키예어를 알아듣지 못해서/.test(P.text("rec-set-note")), [P.text("rec-set-text"), P.text("rec-set-note")]);

  // ================================================================ 다른 언어의 기록
  const lines = ["La réunion est déplacée à vendredi.", "Le devis de la société Bréval est prêt.", "La société veut le devis pour jeudi.", "Le devis part demain à la société."];
  await S.post("/api/record/save?id=" + rid, { script: lines.map((t, i) => "[00:0" + i * 2 + "] " + t).join("\n\n") });
  await P.w.sorigul.openRecord(rid);
  check("other language: no list of frequent words that is only small words", P.d.querySelectorAll("#script-kw-chips button").length === 0 && P.$("script-kw").hidden);
  check("other language: words with marks stay whole", JSON.stringify(P.w.sorigul.topWords("société société société", 3)) === JSON.stringify([{ word: "société", count: 3 }]), P.w.sorigul.topWords("société société société", 3));
  P.type("script-q", "société");
  await sleep(300);
  check("other language: finding works", /3/.test(P.text("script-count")), P.text("script-count"));
  P.close();
  S.end();
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); process.exit(1); });
