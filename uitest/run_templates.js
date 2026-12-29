// 틀 관리 창과 요약 틀을 고르는 칸 넷의 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama):
// 만들기·고치기·기본 틀 복사·지우기와 되돌리기·10개 한도, 예전 ‘내 틀’, 고르는 칸, 표로 쓴 요약, 요약에 남는 틀의 이름.
// 쓰는 법: node uitest/run_templates.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-templates)
const { sleep, until, wav, check, start } = require("./kit.js");
const BUILT = "회의,강의·세미나,면담·인터뷰,통화·상담,주간 회의,1:1 면담,고객 미팅,인터뷰,강의·수업,브레인스토밍,프로젝트 점검,전화 통화,세미나·발표,교육·온보딩".split(",");
const PICKERS = ["sum-form", "auto-form", "ro-form", "doc-form"];

(async () => {
  const S = await start("run-templates", {}, true);
  await S.post("/api/settings", { summary_heads: ["배운 것", "남은 것"] });       // 예전에 하나뿐이던 '내 틀'
  const rid = await S.make("분갈이 수업", wav(20));
  let P = await S.open({ keep: { "sorigul.newOptions": JSON.stringify({ sumForm: "custom", auto: "none" }) } });
  const texts = id => Array.from(P.$(id).options).map(o => o.textContent), rows = id => Array.from(P.$(id).children);
  const row = name => rows("forms-mine").filter(li => li.querySelector("b").textContent === name)[0];
  const names = () => rows("forms-mine").map(li => li.querySelector("b").textContent).join("|");

  // ================================================================ 고르는 칸
  await until(() => texts("sum-form").length === 15);
  check("pickers: every one lists the built-in forms, then the own ones", PICKERS.every(id => texts(id).join() === BUILT.concat("내 틀").join()), texts("doc-form"));
  check("pickers: own forms are a group of their own", PICKERS.every(id => P.$(id).querySelector("optgroup").label === "내가 만든 틀"));
  check("pickers: old choices still work", P.$("sum-form").querySelector('option[value="lecture"]').textContent === "강의·세미나" && P.$("sum-form").querySelector('option[value="custom"]').textContent === "내 틀");
  await P.w.sorigul.openRecord(rid);
  await until(() => P.vis("form-row"), 8000);
  check("record: the remembered 내 틀 is chosen and its headings are named", P.$("sum-form").value === "custom" && /소제목 2개\(배운 것, 남은 것\) 아래에/.test(P.text("sum-form-note")), P.text("sum-form-note"));
  check("every picker in a dialog has a 틀 관리 link next to it", ["auto-form-field", "ro-form-field", "doc-form-field"].every(id => P.$(id).querySelector("button.js-forms").textContent === "틀 관리"));
  // 기록 화면에서는 이름이 적힌 단추가 곧 고르는 메뉴다. 메뉴의 줄을 이름으로 누른다
  const pillMenu = () => { if (!P.vis("menu")) P.$("opt-pill").click(); return Array.from(P.d.querySelectorAll("#menu .mitem")); };
  const pill = name => pillMenu().filter(b => b.textContent === name)[0].click();
  check("record: the button says the chosen form; its menu lists every form, then 틀 관리", P.text("opt-pill-name") === "내 틀" && pillMenu().map(b => b.textContent).join() === BUILT.concat("내 틀", "틀 관리").join() && pillMenu().filter(b => b.getAttribute("aria-current") === "true").map(b => b.textContent).join() === "내 틀", pillMenu().map(b => b.textContent));

  // ================================================================ 만들기
  pill("틀 관리");
  check("dialog: opens with the old own form first and the built-in ones below", await until(() => names() === "내 틀" && rows("forms-built").length === 14) && P.text("forms-count") === "1 / 10" && P.text("forms-title") === "틀 관리");
  check("dialog: built-in rows show their headings and can only be copied", /이야기한 내용 · 결정된 것/.test(rows("forms-built")[0].textContent) && rows("forms-built").every(li => li.querySelectorAll("button").length === 1));
  P.$("btn-form-new").click();
  check("editor: opens empty with the name focused", P.vis("forms-edit") && !P.vis("forms-main") && P.d.activeElement === P.$("form-name") && P.text("forms-title") === "새 틀 만들기" && P.text("form-ask-count") === "0 / 600자");
  P.$("form-save").click(); await sleep(50);
  check("editor: a name is needed", P.vis("forms-error") && /이름을 적어/.test(P.text("forms-error")));
  P.type("form-name", "주간 보고"); P.$("form-save").click();
  check("editor: headings or instructions are needed", await until(() => /하나는 적어/.test(P.text("forms-error"))), P.text("forms-error"));
  P.type("form-heads", Array.from({ length: 9 }, (_, i) => "소제목 " + i).join("\n")); P.$("form-save").click(); await sleep(50);
  check("editor: nine headings are refused", /8개까지/.test(P.text("forms-error")));
  P.type("form-heads", "한 일\n\n할 일\n"); P.type("form-ask", "결정 사항은 표로, 숫자는 빠짐없이");
  check("editor: letters are counted", P.text("form-ask-count") === "19 / 600자" && P.$("form-ask").maxLength === 600, P.text("form-ask-count"));
  P.$("form-save").click();
  check("saved: listed with its headings and instructions", await until(() => names() === "내 틀|주간 보고") && P.vis("forms-main") && /한 일 · 할 일/.test(row("주간 보고").textContent) && /부탁: 결정 사항은 표로/.test(row("주간 보고").textContent) && P.text("forms-count") === "2 / 10");
  const fid = (await S.get("/api/forms")).forms[1].id;
  check("saved: every picker has it at once", PICKERS.every(id => texts(id).slice(-1)[0] === "주간 보고") && P.$("sum-form").value === "custom");
  check("saved: focus goes to its own row", P.d.activeElement === row("주간 보고").querySelector(".js-form-edit"));

  // 고치기, 취소
  row("주간 보고").querySelector(".js-form-edit").click();
  check("edit: filled in", P.$("form-name").value === "주간 보고" && P.$("form-heads").value === "한 일\n할 일" && P.$("form-ask").value === "결정 사항은 표로, 숫자는 빠짐없이" && P.text("forms-title") === "틀 고치기");
  P.type("form-name", "아무 이름"); P.$("form-back").click();
  check("edit: 취소 changes nothing", P.vis("forms-main") && names() === "내 틀|주간 보고");
  row("주간 보고").querySelector(".js-form-edit").click(); P.type("form-name", "회의"); P.$("form-save").click();
  check("edit: the name of a built-in form is refused", await until(() => /같은 이름/.test(P.text("forms-error"))) && P.vis("forms-edit"));
  P.type("form-name", "우리 주간 보고"); P.$("form-save").click();
  check("edit: renamed", await until(() => names() === "내 틀|우리 주간 보고") && (await S.get("/api/forms")).forms[1].id === fid);

  // 기본 틀 복사
  rows("forms-built")[4].querySelector(".js-form-copy").click();
  check("copy: a built-in form opens as a new one with its headings", P.text("forms-title") === "새 틀 만들기" && P.$("form-name").value === "주간 회의 (내 것)" && P.$("form-heads").value.split("\n")[1] === "지난주에 한 일" && P.$("form-ask").value === "", P.$("form-heads").value);
  P.$("form-save").click();
  check("copy: saved under a new id", await until(() => names() === "내 틀|우리 주간 보고|주간 회의 (내 것)"));

  // ================================================================ 지우기와 되돌리기
  P.$("forms-done").click();
  pill("우리 주간 보고");
  check("record: the own form is chosen, its instructions are mentioned", P.text("opt-pill-name") === "우리 주간 보고" && P.$("sum-form").value === fid && P.opts().sumForm === fid && /소제목 2개/.test(P.text("sum-form-note")) && /부탁에 맞춰/.test(P.text("sum-form-note")), P.text("sum-form-note"));
  pill("틀 관리");
  row("우리 주간 보고").querySelector(".js-form-del").click();
  check("delete: gone at once, no question asked", await until(() => names() === "내 틀|주간 회의 (내 것)") && P.st.confirms.length === 0);
  check("delete: the picker falls back to 회의, the toast offers to undo", P.$("sum-form").value === "meeting" && P.text("opt-pill-name") === "회의" && /지웠어요/.test(P.text("toast-text")) && P.text("toast-btn") === "되돌리기", P.text("toast-text"));
  P.$("toast-btn").click();
  check("undo: back in its place, chosen again", await until(() => names() === "내 틀|우리 주간 보고|주간 회의 (내 것)") && P.$("sum-form").value === fid && (await S.get("/api/forms")).forms[1].ask.length === 19);

  // 목록을 새로 받는 사이에 지우면: 늦게 온 답(지우기 전의 목록)이 지운 틀을 되살려 놓지 않는다
  P.$("forms-done").click();
  const plain = P.w.fetch, old = { answer: null };
  P.w.fetch = async (u, p) => { const r = await plain(u, p); if (String(u) === "/api/forms") { P.w.fetch = plain; await new Promise(done => { old.answer = done; }); } return r; };      // 답을 받아 두고 붙잡는다
  pill("틀 관리"); await until(() => old.answer);
  row("주간 회의 (내 것)").querySelector(".js-form-del").click(); await until(() => names() === "내 틀|우리 주간 보고");
  old.answer(); await sleep(150);
  check("delete: a list asked for before does not bring it back", names() === "내 틀|우리 주간 보고" && !pillMenu().some(b => b.textContent === "주간 회의 (내 것)"), names());
  P.$("opt-pill").click(); P.$("toast-btn").click();
  check("undo: works then too", await until(() => names() === "내 틀|우리 주간 보고|주간 회의 (내 것)"), names());

  // 한도
  for (let i = 0; i < 7; i++) await S.post("/api/forms/save", { name: "틀 " + i, ask: "짧게" });
  P.$("forms-close").click(); pill("틀 관리");
  check("limit: ten forms, no more can be made or copied", await until(() => P.text("forms-count") === "10 / 10") && P.$("btn-form-new").disabled && P.vis("forms-full") && rows("forms-built").concat(rows("forms-mine")).every(li => li.querySelector(".js-form-copy").disabled));
  row("틀 0").querySelector(".js-form-del").click();
  check("limit: room again after deleting one", await until(() => !P.$("btn-form-new").disabled) && !P.vis("forms-full"));
  P.$("forms-done").click();
  for (const x of (await S.get("/api/forms")).forms.slice(3)) await S.post("/api/forms/delete", { id: x.id });

  // ================================================================ 만든 틀로 요약
  await until(() => !P.$("btn-make").disabled, 15000);
  P.$("btn-make").click();
  check("summary: made in the own form and says so", await until(() => P.text("doc-note") === "‘우리 주간 보고’ 틀로 만든 요약이에요.", 30000), P.text("doc-note"));
  const sent = P.st.posts.filter(x => x[0] === "/api/ai/start").length;
  check("summary: under its own headings", Array.from(P.d.querySelectorAll("#doc-view h4")).map(h => h.textContent).join("|") === "한 일|할 일" && sent === 1);
  await S.post("/api/record/save?id=" + rid, { docs: { summary: "## 한 일\n| 무엇 | 언제 |\n|---|:--|\n| **견적서** | 금요일 [00:03] |\n| 회의실 |\n\n글 | 그냥 줄\n| 한 줄 |" } });
  await P.w.sorigul.openRecord(rid);
  const tb = P.d.querySelector("#doc-view table");
  check("summary: a table is drawn as a table", !!tb && tb.querySelectorAll("tr").length === 3 && tb.querySelectorAll("th").length === 2 && tb.querySelector("td strong").textContent === "견적서" && !!tb.querySelector("td button.stamp") && tb.querySelectorAll("td").length === 4, tb && tb.outerHTML);
  check("summary: lines with a bar that are no table stay text", P.d.querySelectorAll("#doc-view table").length === 1 && /글 \| 그냥 줄/.test(P.text("doc-view")) && /\| 한 줄 \|/.test(P.text("doc-view")));
  await S.post("/api/forms/save", { id: fid, name: "새 이름", heads: ["한 일"] });
  await S.post("/api/forms/delete", { id: fid });
  await P.w.sorigul.openRecord(rid);
  check("summary: keeps the name it was made with after the form is gone", P.text("doc-note") === "‘우리 주간 보고’ 틀로 만든 요약이에요.", P.text("doc-note"));
  pill("내 틀"); await until(() => !P.$("btn-make").disabled, 15000); P.$("btn-make").click();
  check("summary: 내 틀 is worded as before", await until(() => P.text("doc-note") === "‘내 틀’로 만든 요약이에요.", 30000), P.text("doc-note"));
  let keep = P.close();

  // ================================================================ 새 받아쓰기, 녹음 설정, 문서 올리기
  const mine = (await S.post("/api/forms/save", { name: "표로 보기", ask: "모두 표로" })).form.id;
  keep["sorigul.newOptions"] = JSON.stringify(Object.assign(JSON.parse(keep["sorigul.newOptions"]), { auto: "summary", autoForm: mine }));
  P = await S.open({ keep });
  P.$("card-file").click();
  check("upload: the remembered own form is chosen as soon as the list is here", await until(() => P.vis("dlg-new") && P.$("auto-form").value === mine) && /회의 틀의 소제목으로 정리해요/.test(P.text("auto-form-note")), P.text("auto-form-note"));
  P.pick("회의.wav"); P.$("btn-start").click();
  check("upload: sent with the start request", await until(() => P.st.starts.length === 1) && P.st.starts[0].get("form") === mine && P.opts().autoForm === mine, String(P.st.starts[0]));
  check("upload: the automatic summary is made in it", await until(() => P.vis("view-rec") && P.text("doc-note") === "‘표로 보기’ 틀로 만든 요약이에요.", 40000), P.text("doc-note"));
  P.$("nav-home").click();
  P.$("btn-home-rec-opts").click();
  check("recording: follows the same choice", P.$("ro-form").value === mine && /표로 보기/.test(P.$("ro-form").selectedOptions[0].textContent));
  P.$("ro-form-field").querySelector(".js-forms").click();
  await until(() => row("표로 보기"));
  row("표로 보기").querySelector(".js-form-del").click(); await until(() => !row("표로 보기"));
  P.$("forms-done").click();
  check("recording: the line under it says the chosen form is gone", P.$("ro-form").value === "meeting" && P.vis("dlg-rec-opts"));
  P.$("ro-done").click(); P.w.sorigul.openRecorder();
  check("recording: and the summary goes back to 회의", await until(() => /골라 둔 요약 틀이 없어져서 요약은 회의 틀로 만들어요/.test(P.text("rec-set-note"))), P.text("rec-set-note"));
  P.$("nav-home").click();
  P.w.sorigul.openDoc(null);
  if (!P.$("doc-auto").checked) P.flip("doc-auto", true);
  P.set("doc-form", "custom");
  check("document: the note follows the form there too", P.vis("doc-form-field") && /소제목 2개\(배운 것, 남은 것\)/.test(P.text("doc-form-note")), P.text("doc-form-note"));
  P.set("doc-form", "seminar");
  check("document: a new built-in form has its own note", /발표한 내용, 근거와 숫자/.test(P.text("doc-form-note")));
  P.close();
  S.end();
})().catch(e => { console.log("FAIL crashed: " + (e.stack || e)); process.exit(1); });
