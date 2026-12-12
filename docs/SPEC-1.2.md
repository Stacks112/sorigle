# 소리글 1.2.0 spec ("보기 화면" rework)

Product: 소리글 (Sorigul), a free local Windows transcription app for a non-technical Korean user.
Source: `pkg/Sorigul/app/sorigul.py` (stdlib HTTP server on 127.0.0.1) and
`app/index.html` (single-file UI, opened in an Edge app window). All UI text is Korean, plain, friendly
(해요체), no jargon. Everything must work offline: no external scripts, fonts, images or CDNs.

Goal of 1.2.0: the user wants the app laid out the way hosted transcription services are: a left menu,
a home screen with big start cards, a records list as a table, a "new transcription" dialog with options,
and a record screen with the script on the left and summary tabs on the right.
IMPORTANT: this is our own product. Do NOT copy any other product's name, logo, icons, wording or exact
look. Keep the name 소리글, the existing icon and the existing colour identity (leaf green `--leaf`,
clay `--clay`). Write every label in our own words.

Everything that works in 1.1.0 must keep working (transcription flow, records, autosave, AI guides
install/off/wait, AI model select, pulling, three documents, per-person task cards with copy,
downloads .txt/.srt, copy buttons, 저장 폴더 열기, cancel, single window exit behaviour).

## A. Backend changes (sorigul.py) — owner: backend worker

Existing response shapes stay as they are; only add keys. All new endpoints go through the same
Host/Origin check as the others. Record ids are validated with `REC_ID_RE` everywhere. VERSION = "1.2.0".

1. Record fields (new, with defaults for old records read from disk): `folder` ("" = no folder),
   `star` (false), `memo` (""), `audio` ("" or the bare file name of the kept audio inside 기록/).
   - `record_brief` adds: `folder`, `star`, `has_audio` (bool, true only if the file exists),
     `preview` (first ~90 chars of the script with `[mm:ss]` stamps and newlines removed), `filename`.
   - `record_view` adds: `folder`, `star`, `memo`, `has_audio`.
   - `POST /api/record/save?id=` also accepts `folder` (must be "" or an existing folder), `star` (bool),
     `memo` (string, max 20000 chars).
2. Kept audio. Setting `keep_audio` (default true). When a transcription finishes and the setting is on,
   move (not copy) the uploaded work file to `기록/<id>.<ext>` (ext = lower-case original extension if it
   matches `[a-z0-9]{1,5}`, else `bin`) and store the name in `audio`. Deleting a record deletes its audio.
   `GET /api/record/audio?id=` streams the file in chunks with correct `Content-Type`
   (mp3 audio/mpeg, m4a/mp4/aac audio/mp4 or audio/aac, wav audio/wav, ogg/oga/opus audio/ogg,
   webm audio/webm, flac audio/flac, else application/octet-stream), `Accept-Ranges: bytes`, and full
   support for a single `Range: bytes=a-b` / `a-` / `-n` request (206 + `Content-Range`, 416 when
   unsatisfiable). 404 when the record has no audio. The path must resolve inside 기록/ (no traversal).
   Do not load the whole file in memory.
3. Folders. Stored with user data (so they survive a reinstall of app/ and runtime/), e.g.
   `기록/_folders.json`; the records listing must ignore non-record files.
   - `GET /api/folders` -> `{"folders": ["회사", ...]}` (kept in the user's order).
   - `POST /api/folders` body `{"folders": [...]}` = full replace. Names trimmed, 1–30 chars, no
     duplicates, max 30. Records whose folder is no longer in the list get folder "".
   - `POST /api/folders/rename` body `{"from": "...", "to": "..."}` renames and updates records.
   Errors: 400 with `{"error": "<Korean sentence the UI can show>"}`.
4. Word list (단어장). Stored with user data, e.g. `기록/_vocab.json`.
   - `GET /api/vocab` -> `{"words": [...], "max": 50}`.
   - `POST /api/vocab` body `{"words": [...]}` = full replace; each word trimmed, 2–24 chars, no
     duplicates, max 50 (reject more with a Korean error). Returns the saved `{"words":..., "max":50}`.
   - Transcription uses them when the start request says `vocab=1`: pass to faster-whisper
     `transcribe(..., hotwords="단어1 단어2 ...")`. Check with `inspect.signature` in the venv
     (`venv`) that the installed faster-whisper accepts `hotwords`; if the
     installed version at runtime does not, fall back silently (try/except TypeError is not enough —
     check the signature once). In FAKE mode record the hotwords string on the job so tests can see it
     (expose as `job.hotwords` in `/api/state` job view only when FAKE).
5. `POST /api/start` (existing upload) new optional query params: `folder` (existing folder name or ""),
   `vocab` (0|1), `auto` (`none` | `summary` | `all`), `memo` (URL-encoded UTF-8, max 5000 chars).
   These are stored on the job and copied into the new record (`folder`, `memo`).
   `auto`: right after the record is created, if the AI is running and installed (model present or
   pullable exactly as a manual start would do), start the same AI job a manual
   `/api/ai/start?id=<new id>&kinds=...` would start (`summary` -> kinds=summary; `all` ->
   summary,minutes,tasks) with the default model. If the AI is not available, skip silently (no error).
6. Settings: `GET /api/settings` -> `{"theme": "dark"|"light", "keep_audio": true|false}` (default theme
   "dark"); `POST /api/settings` partial JSON body, validated, returns the full settings. Keep existing
   settings keys (e.g. chosen AI model) intact.
7. AI prompts: the script given to the AI has `[mm:ss]` (or `[h:mm:ss]`) stamps. Change the prompts so
   that 요약 and 회의록 bullets end with the stamp of the part they rest on, in square brackets, e.g.
   `- 출시 일정을 3분기로 미룸 [12:40]`, only using stamps that appear in the given text, and so that
   the per-part notes (long scripts) keep the stamps. Tasks output format stays
   `담당자 | 할 일 | 기한 | 근거`. Also make 요약 use short `## 소제목` sections with `- ` bullets.
8. Extend `t/api_test.sh` (or add `t/api_test2.sh`) to cover every new endpoint with the fake Whisper
   (`SORIGUL_FAKE=1`) and `stub/fake_ollama.py`: record fields, save folder/star/memo, audio full +
   ranged requests (206, Content-Range, 416), delete removes audio, folders add/rename/remove (records
   follow), vocab validation + hotwords passed, start with memo/folder/auto=all producing three docs,
   settings round trip, bad ids 404. Note: in curl use `--noproxy '*'` QUOTED.
9. Write `t/build_zip.py`: builds `dist/Sorigul-1.2.0.zip` with top folder `Sorigul/` containing
   `소리글 시작.bat`, `읽어주세요.txt`, `app/sorigul.py`, `app/index.html`, `app/setup.ps1`,
   `app/requirements.txt`, `app/icon.ico` only (no runtime/, 기록/, 받아쓴 글/, __pycache__), deflate,
   UTF-8 file name flag set, then prints size, sha256 and `testzip()` result.
10. Update `pkg/Sorigul/읽어주세요.txt` for 1.2.0 (keep UTF-8 with BOM and CRLF line endings, same
    friendly style): new screens (왼쪽 메뉴, 홈, 내 기록, 새 받아쓰기 창, 단어장, 녹음하기, 기록 화면의
    다시 듣기·메모·검색), that kept audio takes disk space and can be turned off in 설정, and that
    automatic speaker separation is still not included.
11. When done and tests pass, write `BACKEND_DONE.md`: the final contract of
    every new/changed endpoint (exact params, response keys, error texts) and anything that differs from
    this spec. The UI worker waits for this file.

## B. UI rework (index.html) — owner: UI worker

Single HTML file, vanilla JS, no build step, no external resources. Must run in Edge (Chromium) and in
jsdom for tests. Window is usually ~1200x800 but must stay usable down to 900px wide (panes stack).

Look: our own. Dark theme by default plus a light theme (the current paper/leaf palette), switched in
설정 and stored via `/api/settings` (apply `data-theme` on `<html>`). Dark palette: deep neutral
green-grey surfaces, `--leaf` family accent brightened for contrast, clay for warnings. Good contrast
(WCAG AA for text), visible focus rings, buttons at least 36px tall, base font 15–16px,
font stack `"Pretendard", "Malgun Gothic", "Apple SD Gothic Neo", system-ui, sans-serif`.
Icons: inline SVG drawn by you (simple strokes), no emoji as icons, no icon fonts.

1. App shell: narrow left rail (icon + short label) with 홈, 새 받아쓰기 (opens the dialog), 내 기록,
   단어장, and at the bottom 설정. Current item highlighted. Brand mark "소리글" at the top.
2. 홈: today's date (e.g. "2026년 12월 12일 토요일"), a short greeting in our own words, two big start
   cards: "파일 받아쓰기" (opens the new-transcription dialog) and "지금 녹음하기" (opens the recorder).
   Below: "최근 기록" — the latest 6 records as rows (title, date/time, length) with "모두 보기".
   An AI status hint line when the AI is not ready (links to the same guide as the AI tab).
   Dropping a file anywhere on home opens the dialog with that file chosen.
3. 새 받아쓰기 dialog (modal, Esc/닫기 closes, focus trapped): left = drop zone / file picker (one
   file); right = options: 언어 (한국어 default, 영어, 일본어, 중국어, 자동 — whatever the backend
   accepts today), 정확도 (정확하게 / 빠르게, as today), 받아쓴 뒤 자동으로 (만들지 않기 / 요약만 /
   요약·회의록·할 일; default 요약만 when the AI is ready, else 만들지 않기, with a small note when the
   AI is not ready), 폴더 (no folder + user folders), 단어장 쓰기 (toggle; shows word count and a link
   to 단어장; disabled with a note when the list is empty). Buttons 취소 / 받아쓰기 시작 (disabled until
   a file is chosen). Remember the last chosen options in localStorage.
4. 진행 화면 (run view): as today (progress %, model download progress, cancel), restyled.
   When it finishes, open the new record.
5. 내 기록: second column (inside the page, left) with 전체 / 중요 표시한 기록 / 폴더 list with counts,
   "+ 폴더" to add, rename/delete per folder (confirm; deleting a folder keeps its records).
   Main: search box (filters by title and preview, client side), table with columns 이름 (title + grey
   preview line), 길이, 폴더, 만든 날, and per row: star toggle, small badges for 요약/회의록/할 일 that
   exist, a row menu (폴더 옮기기, 지우기 with confirm). Click a row opens the record. Sort by 만든 날
   (toggle asc/desc). 20 rows per page with simple pager. Empty states in our own words.
6. 기록 화면 (record view): header with 뒤로, editable title, star, date input, 참석자 input, folder
   select, "저장됨" indicator, and a "내보내기" menu (스크립트 .txt, 자막 .srt, 저장 폴더 열기).
   Two panes side by side (script left ~55%, documents right), each scrolling on its own.
   Left "스크립트":
   - Audio player at the top when `has_audio` (native `<audio controls>` with `preload="metadata"`,
     src `/api/record/audio?id=`), plus speed select (0.75/1/1.25/1.5/2). If the audio cannot be played
     (`error` event) hide the player and show one quiet line saying this file type can't be replayed here.
   - Read mode (default): the script shown as rows parsed from the `[mm:ss] text` lines: a stamp chip and
     the text. Clicking a stamp seeks the audio there and plays. While playing, the row for the current
     time is highlighted and kept in view (only auto-scroll when the user hasn't scrolled manually in
     the last few seconds). Lines without a stamp are shown as plain rows.
   - Search inside the script: box with match count, next/previous, matches highlighted.
   - "고치기" switches to the existing editable textarea (autosave as today); "다 고쳤어요" returns to
     read mode re-parsed from the text. 시간 표시 toggle and 전체 복사 keep working.
   Right: tabs 요약 / 회의록 / 할 일 / 메모, with a dot on tabs that have content.
   - Document tabs keep all 1.1.0 behaviour (guides, make/remake, 세 가지 한 번에, model select, memory
     hint, progress with 그만하기, live text while writing, copy, .txt 저장, per-person task cards).
     New: read mode renders the text nicely (lines starting with `#`/`##` as headings, `- `/`* `/`1. `
     as list items, `**bold**`), and every `[mm:ss]` / `[h:mm:ss]` in it becomes a small clickable
     stamp that seeks the audio and scrolls the script to the nearest row at or before that time
     (briefly flashing it). "고치기" switches the tab to the textarea; "다 고쳤어요" back. Never use
     innerHTML with unescaped AI or user text (escape first; build with DOM APIs).
   - 메모: free textarea, autosaved to the record's `memo`.
7. 단어장: explanation in our words (names and special terms written here are heard more accurately;
   2–24 chars; up to the `max` the server returns), input + 추가 (Enter adds), chips/list with remove,
   count "n / max". Saves through `/api/vocab`; shows server error text when rejected.
8. 지금 녹음하기 (recorder): title input prefilled "YYYY-MM-DD 녹음", a memo textarea, a control bar with
   level indicator, timer, 시작 / 잠깐 멈춤·이어서 / 끝내기. Uses `navigator.mediaDevices.getUserMedia`
   + `MediaRecorder` (audio/webm;codecs=opus when supported). 끝내기 uploads the blob through the normal
   start request as `<title>.webm` with the memo (`memo` param), language 한국어, the last used accuracy,
   auto option and vocab option, then shows the run view. If the microphone is refused or the APIs are
   missing, show a plain Korean message with what to do. Warn before leaving while recording.
9. 설정 (small dialog or page): 화면 (어둡게 / 밝게), "녹음 파일도 함께 보관하기 (다시 듣기용)" toggle
   with a note that it uses disk space, 저장 폴더 열기, version text.
10. Footer/quiet line somewhere stable: "녹음 파일과 받아쓴 글, 요약과 회의록은 이 컴퓨터 밖으로 나가지 않아요."
11. Accessibility basics: real buttons, labels on inputs, `aria-selected` on tabs, dialog roles,
    keyboard: Enter/Space on rows, Esc closes dialogs and menus.

Tests (UI worker): write `uitest/run3.js` (jsdom, same approach as `uitest/run2.js`, which targets the
old UI and may be used as reference) against the real server started with `SORIGUL_FAKE=1` and
`stub/fake_ollama.py`. Cover: home + empty state; dialog open/choose file/options sent in the start
request (lang, quality, folder, vocab, auto, memo); run view to record; record read mode rows and
stamps; script search; edit mode + autosave; star/folder/title/date/people autosave; memo autosave;
AI guide when AI is missing; making documents; rendered document with clickable stamps (stub
`HTMLMediaElement.prototype.play/pause` and check `currentTime`); per-person task cards + copy;
cancel keeps the old document; records table (search, star filter, folder filter, sort, badges, move
to folder, delete); folders add/rename/delete; vocab add/remove/error; settings theme + keep_audio;
recorder with a stubbed `getUserMedia`/`MediaRecorder`; no uncaught script errors. Print PASS/FAIL
lines and exit non-zero on any FAIL.

Demo page for visual review: write `uitest/make_demo.js` that writes `demo/index.html` = the real
`index.html` plus an injected script (before the app script) that replaces `fetch` with canned,
realistic Korean sample data (5–6 records, one opened record with a 12-minute meeting script with
stamps, a summary with headings/bullets/stamps, minutes, tasks for 3 people, a memo, 2 folders, 6
vocab words, AI ready) so the page works with no server. The demo picks its start screen from the URL
hash: `#home`, `#records`, `#record`, `#record-tasks`, `#new`, `#vocab`, `#recorder`, `#settings`,
optional `&light` for the light theme. The demo file must be self-contained.

## Rules for both workers
- Work only inside `저장소 폴더`. Backend worker edits only `app/sorigul.py`, `t/`, `stub/`,
  `읽어주세요.txt`, `BACKEND_DONE.md`. UI worker edits only `app/index.html`, `uitest/`, `demo/`.
  The other worker is editing its files at the same time; do not touch them.
- Do not install anything and do not use the network (it is blocked); use what is there
  (`venv/bin/python`, node + `uitest/node_modules` with jsdom).
- Use test ports other than 47615 and different from the other worker: backend worker 47720–47729 and
  fake Ollama 11470–11479; UI worker 47730–47739 and fake Ollama 11480–11489. Check how the port and
  `SORIGUL_OLLAMA` are set in the existing tests. Stop only processes you started, by pid.
  Use a temporary copy of the package for test runs so test records do not land in `pkg/Sorigul/기록`
  (and clean test data you created there if any).
- No secrets, no telemetry, nothing leaves the PC except the existing model downloads.
- Report at the end: what you changed, test command and its exact pass/fail counts, what is NOT
  verified, and any deviation from this spec.
