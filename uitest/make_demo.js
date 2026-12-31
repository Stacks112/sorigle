// 화면을 눈으로 확인하기 위한 데모 페이지를 만든다.
// 쓰는 법: node uitest/make_demo.js  ->  demo/index.html (서버 없이 열리는 한 파일)
// 시작 화면은 주소 끝의 #으로 고른다: #home #records #record #record-tasks #new #vocab #recorder #settings (+ &dark, 예전 주소의 &light 도 됨)
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SRC = path.join(ROOT, "pkg/Sorigul/app/index.html");
const OUT_DIR = path.join(ROOT, "demo");

// 2초짜리 조용한 WAV (재생 막대를 보여 주려고만 쓴다)
function silentWav(sec) {
  const rate = 8000, n = rate * sec, b = Buffer.alloc(44 + n, 128);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n, 4); b.write("WAVE", 8); b.write("fmt ", 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write("data", 36); b.writeUInt32LE(n, 40);
  return "data:audio/wav;base64," + b.toString("base64");
}

const SCRIPT = [
  ["00:00", "네, 다들 오셨으니까 시작할게요. 오늘은 3분기 신제품 출시 일정이랑 각자 맡을 일을 정리하려고 해요. 한 시간 안에 끝내 보죠."],
  ["00:21", "먼저 지난주 상황부터 짧게 볼게요. 준호 씨, 개발 쪽은 어디까지 됐어요?"],
  ["00:34", "결제 화면이랑 회원 가입 흐름은 거의 끝났고요, 알림 기능이 조금 밀려 있어요. 외부 문자 발송 업체 연동에서 시험 계정 승인이 아직 안 났거든요."],
  ["01:05", "승인은 언제쯤 날 것 같아요? 그게 늦어지면 출시일에 바로 걸리잖아요."],
  ["01:16", "업체에서는 이번 주 금요일까지 해 주겠다고 했어요. 그래도 안 되면 알림은 앱 안 알림만 먼저 내보내는 쪽으로 준비해 둘게요."],
  ["01:48", "좋아요, 그렇게 대비책이 있으면 마음이 놓이네요. 서연 씨, 디자인 쪽은요?"],
  ["02:02", "메인 화면 시안 두 가지 중에 지난번 고객 설문에서 B안이 훨씬 반응이 좋았어요. 그래서 B안으로 정리하고 있고, 아이콘만 조금 더 다듬으면 돼요."],
  ["02:40", "B안으로 가는 걸로 확정할게요. 그럼 다음으로 출시 일정이요. 원래 7월 셋째 주였는데, 솔직히 좀 빠듯하죠?"],
  ["03:05", "네, 지금 속도면 시험 기간이 일주일밖에 안 나와요. 2주는 있어야 큰 문제 없이 내보낼 수 있을 것 같아요."],
  ["03:31", "저도 같은 생각이에요. 마케팅 자료도 화면이 확정돼야 만들 수 있어서, 일주일 정도 여유가 있으면 좋겠어요."],
  ["03:58", "그럼 출시를 7월 넷째 주 화요일로 일주일 미룰게요. 대표님께는 제가 오늘 오후에 말씀드릴게요."],
  ["04:40", "다음은 가격이요. 한빛물산 쪽에서 묶음 가격을 물어봤는데, 기본 요금제랑 팀 요금제 사이에 하나 더 두는 게 어떨까 해요."],
  ["05:12", "중간 요금제를 두면 팀 요금제 가입이 줄 수도 있어서, 숫자를 한번 뽑아 보고 정하면 좋겠어요."],
  ["05:44", "맞아요. 민지 씨가 지난 분기 가입 자료로 비교표를 만들어서 다음 회의 때 보여 주기로 해요."],
  ["06:20", "네, 제가 다음 주 수요일까지 정리해 둘게요. 한빛물산에 보낼 견적서도 그 표를 보고 다시 맞출게요."],
  ["07:02", "그리고 출시 행사 말인데요, 온라인으로만 할지 작게라도 오프라인 자리를 만들지 정해야 해요."],
  ["07:35", "작년처럼 오프라인으로 하면 장소 예약을 지금 해야 해요. 7월은 금방 차거든요."],
  ["08:10", "이번엔 온라인 발표로 하고, 주요 고객사 다섯 곳만 따로 찾아가는 걸로 하죠. 비용도 줄고 반응도 더 자세히 들을 수 있을 거예요."],
  ["08:52", "좋네요. 그럼 고객사 방문 일정은 제가 잡을게요. 발표 영상은 서연 씨가 맡아 줄 수 있어요?"],
  ["09:20", "네, 영상 대본 초안을 이번 주 안에 공유드릴게요. 촬영은 다음 주 화요일쯤 하면 될 것 같아요."],
  ["10:05", "마지막으로 시험 계획이요. 내부 시험은 다음 주 월요일부터 시작하고, 외부 체험단은 열 명 정도 모집할게요."],
  ["10:38", "체험단 모집 글은 제가 쓸게요. 신청 양식은 준호 씨가 간단하게 만들어 줄 수 있죠?"],
  ["10:55", "네, 목요일까지 만들어 둘게요. 신청한 분들한테 자동으로 안내 메일이 가게도 해 둘게요."],
  ["11:30", "좋아요. 오늘 정한 건 제가 정리해서 공유할게요. 다음 회의는 다음 주 목요일 오전 10시예요. 수고 많으셨어요."]
];
// 말한 사람 (1.4.0): 문단마다 누가 말했는지. 1번은 이름을 바꾸지 않은 채로 둬서 두 가지 표시를 다 보여 준다.
const WHO = [1, 1, 2, 1, 2, 1, 3, 1, 2, 3, 1, 1, 4, 1, 4, 1, 3, 1, 4, 3, 1, 4, 2, 1];
const SPEAKERS = [{ n: 1, name: "참석자 1" }, { n: 2, name: "박준호" }, { n: 3, name: "이서연" }, { n: 4, name: "김민지" }];
const SCRIPT_TEXT = SCRIPT.map(([t, x], i) => "[" + t + "] " + SPEAKERS[WHO[i] - 1].name + ": " + x).join("\n\n") + "\n";

const SUMMARY = `## 한눈에 보기
3분기 신제품 출시 준비 상황을 점검하고, 출시일을 7월 넷째 주 화요일로 일주일 미루기로 했다. [03:58]

## 진행 상황
- 결제 화면과 회원 가입 흐름은 거의 끝났고, 문자 알림 연동만 업체 승인을 기다리는 중 [00:34]
- 승인이 늦어지면 앱 안 알림만 먼저 내보내는 대비책을 준비 [01:16]
- 메인 화면은 고객 설문 반응이 좋았던 **B안**으로 확정 [02:40]

## 정한 것
- 출시일을 7월 셋째 주에서 **7월 넷째 주 화요일**로 변경 [03:58]
- 출시 행사는 온라인 발표로 하고, 주요 고객사 다섯 곳은 직접 방문 [08:10]
- 내부 시험은 다음 주 월요일 시작, 외부 체험단은 10명 모집 [10:05]

## 더 이야기할 것
- 중간 요금제를 둘지는 지난 분기 가입 자료를 보고 다음 회의에서 결정 [05:44]
`;

const MINUTES = `# 회의록
- 회의명: 3분기 신제품 출시 회의
- 일시: 2026-12-09
- 참석자: 김민지, 박준호, 이서연

## 안건
1. 개발과 디자인 진행 상황 [00:21]
2. 출시 일정 [02:40]
3. 가격과 출시 행사 [04:40]
4. 시험 계획 [10:05]

## 논의 내용
- 문자 알림 연동은 업체의 시험 계정 승인을 기다리는 중이며, 금요일까지 승인 예정 [01:16]
- 지금 속도로는 시험 기간이 일주일뿐이라 2주가 필요하다는 의견 [03:05]
- 중간 요금제를 두면 팀 요금제 가입이 줄 수 있어 숫자를 보고 정하기로 함 [05:12]

## 결정 사항
- 메인 화면은 B안으로 확정 [02:40]
- 출시일을 7월 넷째 주 화요일로 일주일 미룸 [03:58]
- 출시 행사는 온라인 발표 + 주요 고객사 5곳 방문 [08:10]

## 할 일
- 김민지 / 가입 자료 비교표와 한빛물산 견적서 / 다음 주 수요일 [06:20]
- 박준호 / 체험단 신청 양식 / 목요일 [10:55]
- 이서연 / 발표 영상 대본 초안 / 이번 주 [09:20]

## 다음 일정과 기타
- 다음 회의: 다음 주 목요일 오전 10시 [11:30]
`;

const TASKS = `김민지 | 지난 분기 가입 자료로 요금제 비교표 만들기 | 다음 주 수요일 | [05:44] 다음 회의 때 보여 주기로 함
김민지 | 한빛물산 견적서 다시 맞추기 | 다음 주 수요일 | [06:20] 비교표를 보고 맞추겠다고 함
김민지 | 대표님께 출시일 변경 보고 | 오늘 오후 | [03:58]
박준호 | 문자 발송 업체 승인 확인, 안 되면 앱 안 알림으로 준비 | 금요일 | [01:16]
박준호 | 체험단 신청 양식과 안내 메일 만들기 | 목요일 | [10:55]
이서연 | 메인 화면 B안 아이콘 다듬기 | - | [02:02]
이서연 | 발표 영상 대본 초안 공유 | 이번 주 | [09:20] 촬영은 다음 주 화요일쯤
`;

const DATA = {
  main: "20261209-140212-a1b2c3",
  script: SCRIPT_TEXT, speakers: SPEAKERS, summary: SUMMARY, minutes: MINUTES, tasks: TASKS,
  memo: "대표님께 출시일 바뀐 것 꼭 말씀드리기.\n한빛물산 견적은 비교표 나오고 나서 보내기.",
  folders: ["회사", "개인"],
  words: ["김민지", "박준호", "이서연", "한빛물산", "소리글", "3분기 로드맵"],
  records: [
    { id: "20261209-140212-a1b2c3", title: "3분기 신제품 출시 회의", ago: 3, hour: 14, duration: 724, folder: "회사", star: true, has: [1, 1, 1], audio: true, filename: "3분기 신제품 출시 회의.m4a", people: "김민지, 박준호, 이서연",
      kw: ["출시", "시험", "요금제", "가입", "알림", "B안"] },      // 기록 화면의 자주 나온 낱말과 같게 (check_demo.js 가 견준다)
    { id: "20261205-103011-d4e5f6", title: "고객사 미팅 - 한빛물산", ago: 7, hour: 10, duration: 2290, folder: "회사", star: false, has: [1, 0, 0], audio: true, filename: "한빛물산 미팅.m4a",
      preview: "오늘 시간 내 주셔서 감사합니다. 지난번에 말씀드린 묶음 가격 건으로 몇 가지 여쭤보려고 왔어요.", kw: ["묶음", "가격", "견적서", "도입", "교육", "일정"] },
    { id: "20261202-093045-0a1b2c", title: "주간 팀 회의", ago: 10, hour: 9, duration: 1512, folder: "회사", star: false, has: [1, 1, 0], audio: false, filename: "주간회의_1202.mp3",
      preview: "이번 주 공유할 거 각자 짧게 말해 주세요. 저부터 하면, 고객 문의가 지난주보다 조금 늘었어요.", kw: ["문의", "배포", "화면", "고객", "디자인"] },
    { id: "20261128-161520-3d4e5f", title: "치과 상담 녹음", ago: 14, hour: 16, duration: 371, folder: "개인", star: false, has: [0, 0, 0], audio: true, filename: "치과 상담.m4a",
      preview: "오른쪽 아래 어금니는 지금 바로 치료하지 않아도 되고, 석 달 뒤에 다시 사진 찍어 보면 돼요.", kw: ["어금니", "사진", "치료"] },
    { id: "20261121-201033-6a7b8c", title: "면접 연습", ago: 21, hour: 20, duration: 1034, folder: "", star: true, has: [1, 0, 0], audio: true, filename: "면접연습.webm",
      preview: "자기소개 한번 해 볼게요. 저는 5년 동안 작은 회사에서 기획 일을 해 왔고, 사용자 이야기를 듣는 걸 좋아해요.", kw: ["기획", "사용자", "경험", "서비스"] },
    { id: "20261114-190000-9d0e1f", title: "강의 - 데이터 분석 기초 3강", ago: 28, hour: 19, duration: 4335, folder: "", star: false, has: [0, 0, 0], audio: false, filename: "데이터분석 3강.mp4",
      preview: "지난 시간에는 평균과 중앙값을 봤고요, 오늘은 표를 묶어서 보는 방법을 해 볼게요." }
  ]
};

// 기본 요약 틀의 이름과 소제목은 sorigul.py 에 적힌 것을 그대로 읽는다 (틀 관리 창)
const FORMS = (() => {
  const py = fs.readFileSync(path.join(ROOT, "pkg/Sorigul/app/sorigul.py"), "utf8");
  const names = py.slice(py.indexOf("SUMMARY_FORM_NAMES = {")), specs = py.slice(py.indexOf("FORM_SPECS = {"), py.indexOf("\n}\n", py.indexOf("FORM_SPECS = {")));
  return Array.from(names.slice(0, names.indexOf("\n}\n")).matchAll(/"(\w+)": "([^"]+)"/g)).map(m => {
    const at = specs.indexOf('    "' + m[1] + '": ('), body = at < 0 ? "" : specs.slice(at, specs.indexOf("\n    ],", at));
    return { id: m[1], name: m[2], heads: at < 0 ? ["한눈에 보기", "이야기한 내용", "결정된 것", "다음에 할 일"] : Array.from(body.matchAll(/\n        \("([^"]+)",/g)).map(x => x[1]) };
  });
})();

const MOCK = `
(function () {
  "use strict";
  var D = ${JSON.stringify(DATA)};
  var SILENT = ${JSON.stringify(silentWav(2))};
  var hash = (location.hash || "#home").slice(1).split("&");
  var start = hash[0] || "home", light = hash.indexOf("dark") < 0;
  document.documentElement.setAttribute("data-theme", light ? "light" : "dark");
  try { localStorage.removeItem("sorigul.newOptions"); localStorage.removeItem("sorigul.recOptions"); } catch (e) {}
  var now = Date.now() / 1000;
  var settings = { theme: light ? "light" : "dark", keep_audio: true, minutes_style: "", ai_speed: "fast", summary_heads: [] };
  var vocab = D.words.slice(), folders = D.folders.slice();
  var forms = [{ id: "t00000001", name: "주간 보고", heads: ["이번 주에 한 일", "다음 주에 할 일"], ask: "결정 사항은 표로, 숫자는 빠짐없이" }], builtForms = ${JSON.stringify(FORMS)};
  var KINDS = ["summary", "minutes", "tasks"];
  var recs = D.records.map(function (r) {
    var c = new Date(); c.setDate(c.getDate() - r.ago); c.setHours(r.hour, 12, 0, 0);
    var main = r.id === D.main;
    var script = main ? D.script : "[00:00] " + r.preview + "\\n\\n[00:24] (데모용 짧은 글이에요.)\\n";
    var docs = {};
    KINDS.forEach(function (k, i) { docs[k] = { text: r.has[i] ? (main ? D[k] : "## 한눈에 보기\\n데모용 " + ["요약", "회의록", "할 일"][i] + "이에요. [00:00]\\n") : "" }; });
    if (!main && r.has[2]) docs.tasks = { text: "김민지 | 데모 할 일 | - | [00:00]" };
    return { id: r.id, title: r.title, filename: r.filename, created: c.getTime() / 1000, date: c.toISOString().slice(0, 10),
             people: r.people || "", kw: r.kw || [], duration: r.duration, script: script, docs: docs, has_segments: true,
             folder: r.folder, star: r.star, memo: main ? D.memo : "", has_audio: r.audio, lang: "ko", quality: "accurate", prev: null,
             speakers: main ? D.speakers.length : 0, speaker_names: main ? D.speakers.map(function (s) { return { n: s.n, name: s.name }; }) : [],
             marks: main ? (D.script.match(/^\\[[0-9:]+\\]/mg) || []).slice(1, 3).map(function (x) { return x.slice(1, -1).split(":").reduce(function (a, b) { return a * 60 + Number(b); }, 0); }) : [] };
  });
  function brief(r) {
    return { id: r.id, title: r.title, created: r.created, date: r.date, duration: r.duration,
             has: { summary: !!r.docs.summary.text, minutes: !!r.docs.minutes.text, tasks: !!r.docs.tasks.text },
             folder: r.folder, star: r.star, has_audio: r.has_audio, filename: r.filename, words: r.kw,
             preview: r.script.replace(/\\[[0-9:]+\\]\\s?/g, "").replace(/\\s+/g, " ").trim().slice(0, 90) };
  }
  var people = [{ id: "p1", name: "김민지", org: "마케팅", email: "minji@demo.invalid", note: "", used: 2 }, { id: "p2", name: "박준호", org: "개발", email: "", note: "", used: 1 }], trash = [];
  function find(id) { return recs.filter(function (r) { return r.id === id; })[0]; }
  function json(obj, status) { return Promise.resolve(new Response(JSON.stringify(obj), { status: status || 200, headers: { "Content-Type": "application/json" } })); }
  function text(t) { return Promise.resolve(new Response(t, { status: 200, headers: { "Content-Type": "text/plain" } })); }
  var AI = { running: true, installed: true, version: "0.0.0", known: true, ram_gb: 16, chosen: "gemma3:4b", install: null, can_install: false,
             choices: [{ tag: "gemma3:4b", name: "Gemma 3 4B", gb: 3.3, ram: 8, note: "대부분의 PC에 알맞아요", ready: true, recommended: true },
                       { tag: "gemma3:12b", name: "Gemma 3 12B", gb: 8.1, ram: 24, note: "더 꼼꼼하지만 느려요", ready: false, recommended: true }] };
  window.fetch = function (url, o) {
    o = o || {};
    var u = new URL(url, "http://demo.local"), p = u.pathname, q = u.searchParams, m = (o.method || "GET").toUpperCase();
    var body = {}; try { body = typeof o.body === "string" ? JSON.parse(o.body) : {}; } catch (e) {}
    if (p === "/api/state") return json({ app: "sorigul", version: "1.7.0", job: null, speakers: { ready: true, mb: 55, install: null, job: null }, models: { accurate: true, fast: true, cohere: false }, model_mb: { accurate: 1600, fast: 500, cohere: 933 }, engines: { cohere: { installed: false } }, ai: q.get("ai") === "1" ? AI : null, ai_job: null });
    if (p === "/api/records") return json({ records: recs.map(brief).sort(function (a, b) { return b.created - a.created; }), trash: trash.length });
    if (p === "/api/records/find") {      // 미리보기의 찾기: 적은 말이 그대로 나온 첫 줄만 (진짜 규칙은 sorigul.py 의 find_records)
      var fq = (q.get("q") || "").trim().toLowerCase();
      return json({ q: q.get("q"), results: recs.map(function (r) {
        var hits = [];
        [["title", "제목", r.title], ["script", "받아쓴 글", r.script], ["summary", "요약", r.docs.summary.text], ["minutes", "회의록", r.docs.minutes.text], ["tasks", "할 일", r.docs.tasks.text], ["memo", "메모", r.memo]].forEach(function (x) {
          (x[2] || "").split("\\n").some(function (line, i) {
            var st = /^\\[([0-9:]+)\\] ?/.exec(line), body = st ? line.slice(st[0].length) : line, a = body.toLowerCase().indexOf(fq);
            if (a < 0) return false;
            var h = { part: x[0], label: x[1], text: [body.slice(0, a), body.substr(a, fq.length), body.slice(a + fq.length)], find: body.substr(a, fq.length) };
            if (x[0] === "script") { h.line = i; if (st) h.t = st[1].split(":").reduce(function (n, v) { return n * 60 + Number(v); }, 0); }
            hits.push(h); return true;
          });
        });
        return { id: r.id, hits: hits.slice(0, 3) };
      }).filter(function (x) { return x.hits.length; }) });
    }
    if (p === "/api/records/batch") {
      var here = body.action === "restore" ? trash : recs, some = here.filter(function (r) { return body.ids.indexOf(r.id) >= 0; });
      some.forEach(function (r) {
        if (body.action === "folder") r.folder = body.folder;
        else if (body.action === "star") r.star = body.star;
        else { here.splice(here.indexOf(r), 1); r.trashed = Date.now() / 1000; if (here === recs) trash.unshift(r); else recs.push(r); }
      });
      return json({ ok: true, done: some.map(function (r) { return r.id; }), failed: [], briefs: body.action === "trash" ? [] : some.map(brief) });
    }
    if (p === "/api/records/zip") return json({ error: "데모 화면이라 파일을 만들지 않아요." }, 409);
    if (p === "/api/folders" && m === "GET") return json({ folders: folders });
    if (p === "/api/folders") { folders = body.add ? folders.slice(0, "at" in body ? body.at : folders.length).concat([body.add], "at" in body ? folders.slice(body.at) : []) : folders.filter(function (f) { return f !== body.remove; }); recs.forEach(function (r) { if (folders.indexOf(r.folder) < 0) r.folder = ""; }); return json({ folders: folders }); }
    if (p === "/api/folders/rename") { folders = folders.map(function (f) { return f === body.from ? body.to : f; }); recs.forEach(function (r) { if (r.folder === body.from) r.folder = body.to; }); return json({ folders: folders }); }
    if (p === "/api/vocab" && m === "GET") return json({ words: vocab, max: 50 });
    if (p === "/api/vocab") { var word = (body.add || "").trim();
      if (body.add && (word.length < 2 || word.length > 24)) return json({ error: "'" + word + "' — 단어는 2자에서 24자 사이로 적어 주세요." }, 400);
      vocab = body.add ? vocab.concat([word]) : vocab.filter(function (w) { return w !== body.remove; }); return json({ words: vocab, max: 50 }); }
    if (p === "/api/settings") { if (m === "POST") Object.keys(body).forEach(function (k) { if (k !== "known") settings[k] = body[k]; }); return json(settings); }
    if (p === "/api/forms/save") {
      var fo = forms.filter(function (x) { return x.id === body.id; })[0], isNew = !fo;
      if (forms.concat(builtForms).some(function (x) { return x !== fo && x.name === body.name; })) return json({ error: "같은 이름의 틀이 이미 있어요." }, 400);
      if (!body.heads.length && !body.ask.trim()) return json({ error: "소제목이나 모양에 대한 부탁 가운데 하나는 적어 주세요." }, 400);
      if (isNew) { fo = { id: "t" + ("0000000" + forms.length + Date.now().toString(16)).slice(-8) }; forms.push(fo); }
      fo.name = body.name; fo.heads = body.heads; fo.ask = body.ask;
      return json({ ok: true, form: fo, built: builtForms, forms: forms, max: 10 });
    }
    if (p === "/api/forms/delete") { var fx = forms.filter(function (x) { return x.id === body.id; })[0], fi = forms.indexOf(fx); forms.splice(fi, 1); return json({ ok: true, removed: Object.assign({ at: fi }, fx), built: builtForms, forms: forms, max: 10 }); }
    if (p === "/api/forms/restore") { forms.splice(body.at, 0, { id: body.id, name: body.name, heads: body.heads, ask: body.ask }); return json({ ok: true, built: builtForms, forms: forms, max: 10 }); }
    if (p === "/api/forms") return json({ built: builtForms, forms: forms, max: 10 });
    var r = find(q.get("id") || (p.indexOf("/api/record/line-speaker") === 0 && body.id) || "");
    if (p === "/api/record") return r ? json(r) : json({ error: "기록을 찾지 못했어요." }, 404);
    if (p === "/api/record/save" && r) {
      Object.keys(body).forEach(function (k) { if (k === "docs") Object.keys(body.docs).forEach(function (d) { r.docs[d] = { text: body.docs[d] }; }); else if (k !== "known") r[k] = body[k]; });
      return json({ ok: true, brief: brief(r) });
    }
    if (p === "/api/record/speaker-name" && r) {
      var who = r.speaker_names.filter(function (s) { return String(s.n) === q.get("n"); })[0], nm = (q.get("name") || "").trim();
      if (!who) return json({ error: "그 참석자를 찾지 못했어요." }, 400);
      if (!nm || nm.length > 20 || /[:\\[\\]]/.test(nm)) return json({ error: "이름은 1~20자로 적어 주세요. 쌍점(:)과 대괄호는 쓸 수 없어요." }, 400);
      if (r.speaker_names.some(function (s) { return s !== who && s.name === nm; })) return json({ error: "이미 다른 참석자가 쓰는 이름이에요." }, 400);
      r.script = r.script.split("\\n").map(function (line) {
        var m = /^(\\[[0-9:]+\\] )?/.exec(line)[0];
        return line.slice(m.length).indexOf(who.name + ": ") === 0 ? m + nm + ": " + line.slice(m.length + who.name.length + 2) : line;
      }).join("\\n");
      who.name = nm; return json(r);
    }
    if (p === "/api/record/line-speaker" && r) {      // 한 줄의 말한 사람만 (되돌리기는 바로 앞의 한 번)
      var ln = r.script.split("\\n"), had = r.speaker_names.filter(function (s) { return String(ln[body.line] || "").replace(/^\\[[0-9:]+\\] /, "").indexOf(s.name + ": ") === 0; })[0];
      if (ln[body.line] !== body.text || !had) return json({ error: "그 줄을 찾지 못했어요. 글이 그사이 바뀌었을 수 있어요." }, 400);
      var to = r.speaker_names.filter(function (s) { return body.n ? s.n === body.n : s.name === body.name; })[0];
      r.lineUndo = { script: r.script, names: r.speaker_names.slice() };
      if (!to) { to = { n: Math.max.apply(null, r.speaker_names.map(function (s) { return s.n; })) + 1, name: body.name }; r.speaker_names.push(to); }
      ln[body.line] = body.text.replace(had.name + ": ", function () { return to.name + ": "; });
      r.script = ln.join("\\n"); r.speakers = r.speaker_names.length;
      return json(Object.assign({}, r, { line_speaker: to.n }));
    }
    if (p === "/api/record/line-speaker/undo" && r && r.lineUndo) {
      r.script = r.lineUndo.script; r.speaker_names = r.lineUndo.names; r.speakers = r.speaker_names.length; r.lineUndo = null; return json(r);
    }
    if (p === "/api/record/mark" && r) {
      var mt = Number(q.get("t")), on = q.get("on") === "1";
      r.marks = r.marks.filter(function (x) { return Math.abs(x - mt) > 0.6; });
      if (on) r.marks.push(mt);
      r.marks.sort(function (a, b) { return a - b; });
      return json({ ok: true, marks: r.marks });
    }
    if (p === "/api/record/speakers" && r) return json({ error: "미리보기에서는 말한 사람을 다시 나눌 수 없어요." }, 400);
    if (p === "/api/record/delete" && r) { recs.splice(recs.indexOf(r), 1); r.trashed = Date.now() / 1000; trash.unshift(r); return json({ ok: true, trashed: true }); }
    var gone = trash.filter(function (x) { return x.id === q.get("id"); })[0];
    if (p === "/api/record/delete" && gone) { trash.splice(trash.indexOf(gone), 1); return json({ ok: true }); }
    if (p === "/api/trash/restore" && gone) { trash.splice(trash.indexOf(gone), 1); recs.push(gone); return json({ ok: true, brief: brief(gone) }); }
    if (p === "/api/trash/empty") { trash = []; return json({ ok: true }); }
    if (p === "/api/trash") return json({ records: trash.map(function (x) { var b = brief(x); b.trashed = x.trashed; b.days_left = 30; return b; }), days: 30 });
    if (p === "/api/people") return json({ people: people, max: 500 });
    if (p.indexOf("/api/people/") === 0) {
      if (p === "/api/people/delete") { people = people.filter(function (x) { return x.id !== body.id; }); return json({ ok: true }); }
      var pp = people.filter(function (x) { return x.id === body.id; })[0];
      if (!pp) { pp = { id: "p" + Date.now(), name: "", org: "", email: "", note: "", used: 0 }; people.push(pp); }
      Object.keys(body).forEach(function (k) { if (k !== "known") pp[k] = body[k]; }); return json({ ok: true, person: pp });
    }
    if (p === "/api/record/people" && r) {
      r.attendees = people.filter(function (x) { return body.ids.indexOf(x.id) >= 0; }).map(function (x) { return { id: x.id, name: x.name, org: x.org }; });
      r.people_ids = r.attendees.map(function (x) { return x.id; }); r.people_extra = body.extra;
      r.people = r.attendees.map(function (x) { return x.name + (x.org ? "(" + x.org + ")" : ""); }).concat(body.extra ? [body.extra] : []).join(", ");
      return json({ ok: true, people: r.people, people_ids: r.people_ids, people_extra: r.people_extra, attendees: r.attendees, rewrites: {} });
    }
    if (p === "/api/record/text" && r) return text(q.get("ts") === "1" ? r.script : r.script.replace(/\\[[0-9:]+\\]\\s?/g, ""));
    if (p === "/api/record/srt" && r) return text("1\\n00:00:00,000 --> 00:00:21,000\\n데모 자막이에요.\\n");
    if (p === "/api/record/share.html" || p === "/api/record/export" || p === "/api/record/import") return json({ error: "데모 화면이라 파일을 만들거나 가져오지 않아요." }, 409);
    if (p === "/api/start") return json({ error: "데모 화면이라 받아쓰기를 시작하지 않아요." }, 409);
    if (p === "/api/events" && m === "GET") return json({ events: [], total: 0, max: 2000 });
    if (p.indexOf("/api/events/") === 0 || p.indexOf("/api/record/tasks") === 0) return json({ error: "데모 화면이라 일정 파일을 읽거나 만들지 않아요." }, 409);
    if (p === "/api/ask/all" && m === "GET") return json({ items: [], max: 50 });
    if (p === "/api/ask/all/clear") return json({ ok: true, items: [], max: 50 });
    if (p === "/api/ask/all" || p === "/api/ask") return json({ error: "데모 화면이라 AI를 쓰지 않아요." }, 409);
    if (p === "/api/ask/chats" && m === "GET") return json({ chats: [] });
    if (p === "/api/ask/chat" || p.indexOf("/api/ask/chats/") === 0) return json({ error: "그 대화를 찾지 못했어요." }, 404);
    if (p === "/api/ai/start") return json({ error: "데모 화면이라 AI를 쓰지 않아요." }, 409);
    return json({ ok: true });
  };
  try { navigator.sendBeacon = function () { return true; }; } catch (e) {}
  var desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "src");
  Object.defineProperty(HTMLMediaElement.prototype, "src", { configurable: true, get: desc.get,
    set: function (v) { desc.set.call(this, /\\/api\\/record\\/audio/.test(String(v)) ? SILENT : v); } });
  window.addEventListener("load", function () {
    var S = window.sorigul;
    if (!S) return;
    setTimeout(function () {
      if (start === "records") S.records();
      else if (start === "record") S.openRecord(D.main, { tab: "summary" });
      else if (start === "record-tasks") S.openRecord(D.main, { tab: "tasks" });
      else if (start === "new") S.openNew(new File([new Uint8Array(18400000)], "3분기 신제품 출시 회의.m4a", { type: "audio/mp4" }));
      else if (start === "vocab") S.vocab();
      else if (start === "recorder") S.openRecorder();
      else if (start === "settings") S.openSettings();
    }, 60);
  });
})();
`;

let html = fs.readFileSync(SRC, "utf8");
const marker = "<script>\n(function () {\n  \"use strict\";\n  var $ = function";
const at = html.indexOf(marker);
if (at < 0) throw new Error("app script not found in index.html");
html = html.slice(0, at) + "<script>" + MOCK.replace(/<\/script/gi, "<\\/script") + "</script>\n" + html.slice(at);
html = html.replace('<link rel="icon" href="/icon.ico">', "");
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, "index.html"), html);
console.log("wrote " + path.join(OUT_DIR, "index.html") + " (" + Math.round(html.length / 1024) + " KB)");
