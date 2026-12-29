// 참고 자료와 워드 파일의 화면 시험 (jsdom + 진짜 서버 SORIGUL_FAKE=1 + 가짜 Ollama):
// 새 받아쓰기 창과 기록 화면에서 자료 넣기·빼기(글 파일, 워드 파일, 화면이 읽는 PDF), 한도와 잘못된 파일, 낱말도 뽑기,
// 받아쓰기와 함께 보내기, 글 아래의 자료 이름, 내보내기 메뉴의 워드 파일.
// 쓰는 법: node uitest/run_refs.js   (포트는 빈 것을 고른다. 시험용 복사본: tmp-ui/run-refs)
const zlib = require("zlib");
const { sleep, until, wav, check, start, openPart, tipText } = require("./kit.js");
const AGENDA = "봄 행사 준비 회의 안건\n화분 받침 색 고르기 (상품 이름 WX-200)\n참석: 김민제, 박준오";

// 압축하지 않은 zip 하나에 파일 하나 (지어낸 워드 파일)
function zipOne(name, text) {
  const n = Buffer.from(name), b = Buffer.from(text), crc = Buffer.alloc(4); crc.writeUInt32LE(zlib.crc32 ? zlib.crc32(b) : crc32(b));
  const head = (sig, more) => { const h = Buffer.alloc(sig === 0x04034b50 ? 30 : 46); h.writeUInt32LE(sig, 0); more(h); return h; };
  const l = head(0x04034b50, h => { h.writeUInt16LE(20, 4); crc.copy(h, 14); h.writeUInt32LE(b.length, 18); h.writeUInt32LE(b.length, 22); h.writeUInt16LE(n.length, 26); });
  const c = head(0x02014b50, h => { h.writeUInt16LE(20, 4); h.writeUInt16LE(20, 6); crc.copy(h, 16); h.writeUInt32LE(b.length, 20); h.writeUInt32LE(b.length, 24); h.writeUInt16LE(n.length, 28); });
  const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(1, 8); e.writeUInt16LE(1, 10); e.writeUInt32LE(c.length + n.length, 12); e.writeUInt32LE(l.length + n.length + b.length, 16);
  return Buffer.concat([l, n, b, c, n, e]);
}
function crc32(b) { let c, r = 0xffffffff; for (const x of b) { c = (r ^ x) & 255; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; r = (r >>> 8) ^ c; } return (r ^ 0xffffffff) >>> 0; }
const word = paras => zipOne("word/document.xml", '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + paras.map(p => "<w:p><w:r><w:t>" + p + "</w:t></w:r></w:p>").join("") + "</w:body></w:document>");

(async () => {
  const S = await start("run-refs", {}, true);
  const rid = await S.make("녹음", wav(20));
  await S.post("/api/record/save?id=" + rid, { title: "화분 회의" });       // 사람이 적은 제목은 AI가 바꾸지 않는다
  const P = await S.open({ keep: { "sorigul.newOptions": JSON.stringify({ auto: "none" }) } }), { w, d, $, vis } = P;
  const box = id => { const b = $(id); return { b, rows: () => Array.from(b.querySelectorAll(".flist li")), names: () => Array.from(b.querySelectorAll(".flist .nm")).map(x => x.textContent).join("|"),
    note: () => tipText(d, b.querySelector(".tip")), warn: () => { const e = b.querySelector(".js-ref-warn"); return e.classList.contains("hidden") ? "" : e.textContent; }, err: () => { const e = b.querySelector(".notice"); return e.classList.contains("hidden") ? "" : e.textContent; }, add: b.querySelector(".js-ref-add"),
    put(...files) { const i = b.querySelector(".js-ref-file"); Object.defineProperty(i, "files", { value: files, configurable: true }); i.dispatchEvent(new w.Event("change", { bubbles: true })); } }; };
  const file = (name, data) => new w.File([data], name), sent = p => P.st.posts.filter(x => x[0] === p);
  w.SORIGUL_PDFJS_LOADER = async () => ({ getDocument: () => ({ promise: (async () => ({ numPages: 2, destroy() {}, getPage: async i => ({ getTextContent: async () => { await sleep(60); return { items: [{ str: i === 1 ? "행사 안내서 첫 쪽" : "둘째 쪽 물 주는 요일", transform: [12, 0, 0, 12, 50, 700], width: 200, height: 12 }] }; } }) }))() }) });

  // ================================================================ 새 받아쓰기 창
  w.sorigul.home(); $("card-file").click();
  const N = box("new-refs");
  check("dialog: one control inside the folded settings", $("new-adv").contains(N.b) && !vis("new-refs") && d.querySelectorAll("#dlg-new .js-ref-add").length === 1);
  $("new-adv-btn").click();
  check("dialog: says what it is for and what it takes", vis("new-refs") && /이름과 낱말, 배경을 참고해요/.test(N.note()) && /5개까지, 하나에 10MB까지/.test(N.note()) && !N.rows().length && !/구글/.test(N.note()), N.note());
  check("dialog: takes txt, md, pdf and docx", N.b.querySelector(".js-ref-file").accept.split(",").slice(0, 4).join() === ".txt,.md,.pdf,.docx" && N.b.querySelector(".js-ref-file").multiple);
  N.put(file("안건.txt", AGENDA), file("안내서.pdf", "%PDF"), file("용어.docx", word(["초록이 받침", "WX-200 화분"])));
  check("dialog: says which file it is reading, start waits for it", await until(() => /읽는 중/.test(N.b.textContent), 2000) && N.add.disabled);
  P.pick("새 회의.wav"); $("btn-start").click();
  check("dialog: starting while a file is being read is refused in words", /참고 자료를 읽는 중/.test(P.text("new-error")) && vis("dlg-new") && !P.st.starts.length);
  check("dialog: three kinds of file are listed in order with their sizes", await until(() => N.names() === "안건.txt|안내서.pdf|용어.docx" && !N.add.disabled, 5000) && N.rows().every(li => /\d(KB|MB)$/.test(li.querySelector(".sz").textContent)) && !N.err(), [N.names(), N.err()]);
  check("dialog: a PDF is read here, the rest by the program", sent("/api/refs/read").length === 2);
  check("dialog: the folded line counts them", /참고 자료 3개/.test(P.text("new-adv-sum")), P.text("new-adv-sum"));
  N.put(file("안건.txt", AGENDA), file("그림.png", "x"));
  check("dialog: the same file and a wrong kind are refused by name", await until(() => /‘안건\.txt’: 이미 넣은 자료예요\. ‘그림\.png’: 참고 자료는 글 파일/.test(N.err()), 4000) && N.rows().length === 3, N.err());
  const big = file("큰 것.txt", "x"); Object.defineProperty(big, "size", { value: 10 * 1048576 + 1 }); N.put(big);
  check("dialog: over 10MB is refused before it is read", await until(() => /10MB까지/.test(N.err()), 3000) && sent("/api/refs/read").length === 3, [N.err(), sent("/api/refs/read").length]);
  N.put(file("빈 것.txt", " \n"));
  check("dialog: a file without text is refused", await until(() => /글을 찾지 못했어요/.test(N.err()), 3000));
  N.put(file("넷.md", "넷째 자료"), file("다섯.md", "다섯째 자료"), file("여섯.md", "여섯째 자료"));
  check("dialog: five at most", await until(() => N.rows().length === 5 && /5개까지 넣을 수 있어요/.test(N.err()), 4000) && N.add.disabled, [N.names(), N.err()]);
  N.rows()[4].querySelector(".js-ref-del").click(); await until(() => N.rows().length === 4); N.rows()[3].querySelector(".js-ref-del").click();
  check("dialog: taken out again, focus stays in the control", await until(() => N.names() === "안건.txt|안내서.pdf|용어.docx" && !N.add.disabled) && d.activeElement === N.add && !N.err());
  // 낱말도 뽑기: 이미 읽은 글에서
  const reads = sent("/api/refs/read").length;
  N.rows()[0].querySelector(".js-ref-words").click();
  check("words: the usual word list opens with words from this file, not sent again as a file", vis("dlg-terms") && await until(() => /WX-200/.test(P.text("terms-list")), 4000) && sent("/api/refs/read").length === reads && sent("/api/terms/extract").slice(-1)[0][1] === AGENDA, P.text("terms-list"));
  $("terms-ok").click();
  check("words: used for this recording as before", !vis("dlg-terms") && /낱말 \d+개를 이 녹음에 써요/.test(P.text("terms-note")) && /WX-200/.test(P.text("terms-note")), P.text("terms-note"));
  P.set("auto", "summary"); $("btn-start").click();
  check("start: files are handed over first, their number goes with the recording", await until(() => P.st.starts.length === 1, 5000) && /^[0-9a-f]{32}$/.test(P.st.starts[0].get("refs")) && JSON.parse(sent("/api/refs/stage")[0][1]).refs.map(x => x.name).join("|") === "안건.txt|안내서.pdf|용어.docx" &&
    JSON.parse(sent("/api/refs/stage")[0][1]).refs[1].text === "행사 안내서 첫 쪽\n\n둘째 쪽 물 주는 요일");
  let made = null;
  check("start: the new record has them", await until(async () => { const l = (await S.get("/api/records")).records.filter(r => r.id !== rid)[0]; made = l && await S.rec(l.id); return made && made.refs.length === 3 && made.docs.summary.text; }, 60000), made && made.refs);
  check("start: the summary made by itself read them", (made.docs.summary.refs || []).length === 3, made.docs.summary);
  await until(async () => !(await S.get("/api/state")).ai_job, 20000); await sleep(500);
  w.sorigul.home(); $("card-file").click();
  check("dialog: empty again for the next recording", !N.rows().length && !N.err());
  P.pick("그냥.wav"); P.set("auto", "none"); $("btn-start").click(); await until(() => P.st.starts.length === 2, 4000);
  check("start: without files nothing new is sent", P.st.starts[1].get("refs") === null && sent("/api/refs/stage").length === 1);
  await until(async () => (await S.get("/api/records")).records.length === 3, 60000); await sleep(1200);

  // ================================================================ 기록 화면
  await w.sorigul.openRecord(rid); await until(() => vis("ai-ready"), 8000);
  const R = box("rec-refs");
  check("record: out of sight until the settings are opened", !vis("rec-refs") && openPart(d, "btn-doc-opts").contains($("rec-refs")));
  check("record: a small block in the summary's settings", vis("rec-refs") && !R.rows().length && /글만 꺼내서 기록과 함께/.test(R.note()), R.note());
  $("tab-minutes").click(); check("record: not on the other tabs", !vis("rec-refs")); $("tab-quiz").click(); check("record: nor on the quiz tab", !vis("rec-refs")); $("tab-summary").click();
  // 만들기는 서버에 바로 맡기고 기록을 다시 연다 (다시 만들 때의 물음은 이 시험이 볼 것이 아니다)
  const make = async () => {
    await S.post("/api/ai/start?id=" + rid + "&kinds=summary&model=gemma3:4b");
    await until(async () => { const j = (await S.get("/api/state")).ai_job; return !j || j.status === "done"; }, 30000); await S.post("/api/ai/reset");
    await w.sorigul.openRecord(rid); await until(() => vis("ai-ready") && !$("btn-make").disabled, 8000);
  };
  await make();
  check("record: made without them, no names under the document", !!(await S.rec(rid)).docs.summary.text && !vis("doc-refs"));
  R.put(file("명단.docx", word(["참석: 김민제, 박준오"])), file("안건.txt", AGENDA));
  check("record: added and kept with the record", await until(() => R.names() === "명단.docx|안건.txt" && !R.add.disabled, 5000) && (await S.rec(rid)).refs.map(x => x.name).join("|") === "명단.docx|안건.txt" && !R.err(), R.err());
  check("record: says that the summary does not have them yet", /다시 만들면 새로 넣은 자료도 참고해요/.test(R.warn()), R.warn());
  await make();
  check("record: names under the document", await until(() => vis("doc-refs") && P.text("doc-refs") === "함께 읽은 참고 자료: 명단.docx, 안건.txt", 4000), P.text("doc-refs"));
  check("record: and nothing more to warn about, the plain note is behind the ⓘ", R.warn() === "" && /이름과 낱말, 배경을 참고해요/.test(R.note()), [R.warn(), R.note()]);
  R.rows()[1].querySelector(".js-ref-words").click();
  check("record words: from the stored text, by its number", vis("dlg-terms") && await until(() => /WX-200/.test(P.text("terms-list")), 4000) && P.text("terms-ok") === "기록에 저장" && sent("/api/terms/extract").slice(-1)[0][1] === "", P.text("terms-list"));
  $("terms-ok").click();
  check("record words: saved with the record", await until(async () => (await S.rec(rid)).terms.indexOf("WX-200") >= 0, 4000) && await until(() => !vis("dlg-terms")) && /기록에 저장했어요/.test(P.text("toast-text")));
  $("btn-doc-edit").click(); check("record: names are out of the way while editing", !vis("doc-refs")); $("btn-doc-edit").click();
  R.rows()[0].querySelector(".js-ref-del").click();
  check("record: taken out", await until(async () => R.names() === "안건.txt" && (await S.rec(rid)).refs.length === 1, 4000));
  check("record: the document still says what it was made with", vis("doc-refs") && /명단\.docx/.test(P.text("doc-refs")));
  R.put(file("a.exe", "x")); check("record: a wrong file is refused in words", await until(() => /‘a\.exe’: 참고 자료는/.test(R.err()), 3000));
  await w.sorigul.openRecord(made.id); await until(() => R.rows().length === 3, 4000);
  check("record: another record shows its own files", R.names() === "안건.txt|안내서.pdf|용어.docx", R.names());
  check("nobody was asked with a system box", P.st.confirms.length === 0, P.st.confirms);

  // ================================================================ 내보내기: 워드 파일
  const rec = await S.rec(rid);
  await S.post("/api/record/save?id=" + rid, { docs: { minutes: "# 회의록\n- 회의명: 화분\n\n## 안건\n1. 받침", tasks: "김하나 | 받침 사기 | 금요일 | [00:01]" } });
  await w.sorigul.openRecord(rid); $("tab-minutes").click(); await until(() => { $("tab-minutes").click(); return /받침/.test(P.text("doc-view")); });
  const menu = name => { $("btn-export").click(); Array.from(d.querySelectorAll("#menu .mitem.sub")).filter(b => b.textContent === name)[0].click(); };
  menu("문서로 받기");
  const ids = Array.from(d.querySelectorAll("#menu .mitem")).map(b => b.id).filter(Boolean);
  check("word files: in the group next to PDF, one per document", ["script", "summary", "minutes", "tasks"].every(k => ids.includes("btn-docx-" + k) && ids.includes("btn-pdf-" + k)) && /워드 파일 \(\.docx\)/.test($("menu").textContent), ids);
  $("btn-docx-summary").click();
  for (const [kind, name] of [["minutes", "회의록"], ["tasks", "할 일"], ["script", "스크립트"]]) { await until(() => P.st.saved.length > 0); menu("문서로 받기"); $("btn-docx-" + kind).click(); await sleep(250); }
  check("word files: four files with their names", await until(() => P.st.saved.length === 4, 4000) && P.st.saved.map(x => x.name).join("|") === "화분 회의_요약.docx|화분 회의_회의록.docx|화분 회의_할 일.docx|화분 회의_스크립트.docx", P.st.saved.map(x => x.name));
  const bytes = b => new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(Buffer.from(fr.result)); fr.readAsArrayBuffer(b); });
  const got = await bytes(P.st.saved[0].blob), want = Buffer.from(await (await fetch(S.base + "/api/record/export.docx?id=" + rid + "&kind=summary")).arrayBuffer());
  check("word files: the bytes arrive whole", got.equals(want) && got.slice(0, 2).toString() === "PK" && P.st.saved[0].blob.type.indexOf("wordprocessingml") > 0, [got.length, want.length]);
  const last = (await S.get("/api/records")).records.filter(r => r.id !== rid && r.id !== made.id)[0];
  await w.sorigul.openRecord(last.id); await until(() => $("rec-title").value === last.title); menu("문서로 받기");
  check("word files: what is not there cannot be chosen", $("btn-docx-summary").disabled && $("btn-docx-minutes").disabled && $("btn-docx-tasks").disabled && !$("btn-docx-script").disabled);
  check("the record itself was not touched by exporting", (await S.rec(rid)).script === rec.script);
  S.end();
})().catch(e => { console.log("FAIL crashed -> " + (e && e.stack || e)); process.exit(1); });
