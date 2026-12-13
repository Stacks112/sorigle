# 소리글 backend contract (sorigul.py) — 1.2.0, with the 1.3.0 additions marked "1.3.0" and the 1.3.1 additions marked "1.3.1"

Status: FINAL. Implemented and tested (`bash t/api_test2.sh` -> 120 passed, 0 failed; old checks via
`bash t/run_api_test.sh` behave as in 1.1.0).

General
- Server: `http://127.0.0.1:<port>/`. Every endpoint checks Host/Origin (403 `{"error":"forbidden"}`).
- All JSON responses: `Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store`.
- Errors are JSON `{"error": "<Korean sentence, show as is>"}` with 400 / 404 / 409 / 413 / 500.
- Unknown record id or id not matching `^\d{8}-\d{6}-[0-9a-f]{6}$` -> 404 `{"error":"기록을 찾지 못했어요."}`.
- JSON POST bodies: `Content-Type: application/json`, UTF-8. Max size: record save 20 MB; folders, vocab,
  settings 64 KB (bigger/invalid -> 400 with the endpoint's "올바르지 않아요" text).
- `VERSION` = `"1.3.1"` (in `/api/ping` and `/api/state`).

## Time stamps in scripts (IMPORTANT for parsing)
- NEW records: the script uses `[mm:ss]` when under one hour and `[h:mm:ss]` from one hour on
  (e.g. `[00:05]`, `[12:40]`, `[1:02:03]`). Each paragraph = one line `"[stamp] text"`, paragraphs are
  separated by a blank line (`\n\n`).
- OLD records (1.1.0) have `[HH:MM:SS]` stamps (e.g. `[00:12:40]`). Parse both:
  `/^\[(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\]\s?/` -> seconds = h*3600 + m*60 + s.
- `/api/record/text?ts=1` uses the new format too.
- AI documents (요약/회의록) end bullets with stamps copied from the script (same format as the script).

## Records

Record fields on disk (new, defaults applied when an old record is read):
`folder` ("" = no folder), `star` (false), `memo` (""), `audio` ("" or bare file name in 기록/).

### GET /api/records
`{"records": [brief, ...]}` newest first. `brief` =
```
{"id", "title", "created" (unix s float), "date" ("YYYY-MM-DD" or user text), "duration" (s),
 "has": {"summary": bool, "minutes": bool, "tasks": bool},
 "folder": "" | "<folder name>", "star": bool, "has_audio": bool,
 "preview": "<first 90 chars of script, stamps and newlines removed, spaces collapsed>",
 "filename": "<original upload name>"}
```
Files in 기록/ that are not `<record id>.json` (e.g. `_folders.json`, `_vocab.json`, audio files) are ignored.

### GET /api/record?id=
```
{"id", "title", "filename", "created", "date", "people", "duration", "script",
 "docs": {"summary": {"text": "...", "made"?, "model"?, "edited"?}, "minutes": {...}, "tasks": {...}},
 "has_segments": bool,
 "folder": "", "star": false, "memo": "", "has_audio": bool,
 "engine": "" | "whisper" | "cohere", "quality": "" | "accurate" | "fast" | "cohere",
 "times": [[start, end, nchars], ...]}
```
1.3.1: `times` has one entry per stored segment that has text, in order: start and end in seconds (2 decimals) and
the number of characters of the segment text without white space. The page uses it to estimate when each sentence
of a paragraph is spoken (sentence highlight while playing). `[]` when the record has no segments; the page then
spreads the sentences evenly between the paragraph's stamp and the next one.
1.3.0: `engine` / `quality` say how the record was transcribed. New records store `engine` on disk;
records made before 1.3.0 have no `engine` and give `""` (old 1.2 records may still give `quality`).
(docs entries always present; `{"text": ""}` when not made.)

### POST /api/record/save?id=   (JSON body, all keys optional)
- `title` (str, trimmed, max 200), `people` (str, max 500), `date` (str, max 40), `script` (str),
  `docs` ({"summary"|"minutes"|"tasks": str}; ignored for kinds the AI is writing right now) — as 1.1.0.
- NEW `folder`: str, must be `""` or an existing folder name, else 400 `{"error":"그런 폴더가 없어요."}`.
- NEW `star`: bool (non-bool values are ignored).
- NEW `memo`: str, max 20000 chars, else 400 `{"error":"메모가 너무 길어요. 20000자까지 쓸 수 있어요."}`.
- 200 `{"ok": true, "brief": <brief as above>}`. 404 unknown id. 400 `{"error":"저장할 내용이 올바르지 않아요."}`
  for empty/invalid JSON.

### POST /api/record/delete?id=
200 `{"ok": true}`; also deletes the kept audio file. 409 while the AI is writing for this record. 404 bad id.

### GET /api/record/text?id=&ts=0|1 , GET /api/record/srt?id=   (unchanged, text/plain)

### GET /api/record/audio?id=
- 404 `{"error":"다시 들을 녹음 파일이 없어요."}` when the record has no kept audio (or file missing);
  404 `{"error":"기록을 찾지 못했어요."}` for bad/unknown id.
- 200 full file, or 206 for a single `Range: bytes=a-b` / `bytes=a-` / `bytes=-n`
  (headers `Content-Range: bytes a-b/size`, `Content-Length`). `Accept-Ranges: bytes` always.
  416 with `Content-Range: bytes */size` when unsatisfiable. Multi-range or malformed Range -> 200 full.
- Content-Type by extension: mp3 audio/mpeg; m4a, mp4 audio/mp4; aac audio/aac; wav audio/wav;
  ogg, oga, opus audio/ogg; webm audio/webm; flac audio/flac; else application/octet-stream.
- Use directly as `<audio src="/api/record/audio?id=...">`.

## Kept audio
Setting `keep_audio` (default true). When a transcription finishes and the setting is on, the uploaded
file is moved to `기록/<id>.<ext>` (ext = lower-case original extension if `[a-z0-9]{1,5}`, else `bin`).
Setting off -> nothing kept, `has_audio` false.

## Folders  (stored in `기록/_folders.json`)
### GET /api/folders -> `{"folders": ["회사", "집", ...]}` (user's order)
### POST /api/folders  body `{"folders": [...]}` = full replace
- Each name trimmed; 1–30 chars; no control characters; no duplicates (compared case-insensitively); max 30.
- Records whose folder is no longer in the list get folder "".
- 200 `{"folders": [...saved list...]}`.
- 400 errors (exact texts):
  - `"폴더 목록이 올바르지 않아요."` (body not `{"folders": [str,...]}`)
  - `"폴더 이름을 적어 주세요."` (empty after trim)
  - `"폴더 이름은 30자까지 쓸 수 있어요."`
  - `"폴더 이름에 쓸 수 없는 글자가 있어요."`
  - `"같은 이름의 폴더가 이미 있어요."`
  - `"폴더는 30개까지 만들 수 있어요."`
### POST /api/folders/rename  body `{"from": "회사", "to": "회사 일"}`
- Renames in place (keeps position) and moves records of `from` to `to`.
- 200 `{"folders": [...]}`. `from == to` -> 200 no change.
- 400 `"그런 폴더가 없어요."` (from unknown), plus the name errors above for `to`
  (duplicate of another folder -> `"같은 이름의 폴더가 이미 있어요."`), `"폴더 목록이 올바르지 않아요."` for a bad body.
- Deleting a folder = POST /api/folders without it (its records keep existing with folder "").

## Word list 단어장  (stored in `기록/_vocab.json`)
### GET /api/vocab -> `{"words": [...], "max": 50}`
### POST /api/vocab  body `{"words": [...]}` = full replace
- Each word trimmed; empty strings are dropped silently; 2–24 chars; no control characters;
  no duplicates (case-insensitive); max 50.
- 200 `{"words": [...saved...], "max": 50}`.
- 400 errors (exact texts; `X` = the offending word):
  - `"단어 목록이 올바르지 않아요."`
  - `"'X' — 단어는 2자에서 24자 사이로 적어 주세요."`
  - `"'X' — 단어에 쓸 수 없는 글자가 있어요."`
  - `"'X' — 이미 단어장에 있는 단어예요."`
  - `"단어장에는 50개까지 넣을 수 있어요."`

## POST /api/start  (raw file bytes as body, as 1.1.0)
Query: `name` (file name, used for title and extension), `lang` (ko|en|ja|zh|auto, default ko),
`quality` (accurate|fast|cohere, default accurate; 1.3.0 adds `cohere`), NEW optional:
- `folder`: "" or an existing folder name; unknown -> 400 `"그런 폴더가 없어요."`
- `vocab`: `0` | `1` (default 0). With 1 and a non-empty word list the words are passed to Whisper as hotwords.
- `auto`: `none` | `summary` | `all` (default none). Other values -> 400 `"설정이 올바르지 않아요."`
- `memo`: URL-encoded UTF-8 text, max 5000 chars, else 400 `"메모가 너무 길어요. 5000자까지 쓸 수 있어요."`
  (`encodeURIComponent` it; the whole URL must stay under ~60 KB).
`folder` and `memo` are copied into the new record.
1.3.0 `quality=cohere` (trial engine): when the Cohere engine is not installed -> 400
`{"error": "Cohere(시험용) 엔진이 아직 설치되지 않았어요. 소리글을 닫고, 소리글 폴더에 있는 ‘Cohere 엔진 설치’를 두 번 눌러 설치한 뒤 다시 열어 주세요."}`
(check `engines.cohere.installed` in `/api/state` first). When installed, `vocab` is ignored (forced off:
the job shows `vocab: false`, no hotwords), `lang=auto` means the model detects the language. Model download
on first use as for the other qualities (`downloading`, `dl_done`/`dl_total`, ~933 MB).
Responses: 200 `{"ok": true, "id": "<job id>"}`; 400 `"빈 파일이에요."` / `"설정이 올바르지 않아요."`;
413 `"파일이 너무 커요 (8GB까지)."`; 409 `"지금 다른 파일을 받아쓰는 중이에요."` or
`"AI가 글을 만드는 중이에요. 끝난 뒤에 받아쓰기를 시작해 주세요."`; 500 upload failure.

`auto`: when the record is created and the AI (Ollama) is running, the server starts the same AI job as
`/api/ai/start?id=<new id>&kinds=summary` (auto=summary) or `kinds=summary,minutes,tasks` (auto=all),
with the chosen model (`ai.chosen`: last used model, else the default). It is started BEFORE the
transcription job turns `done`, so the first `/api/state` that shows `job.status == "done"` already shows
`ai_job` (status `starting`/`pulling`/`writing`...). If the AI is not running or the script is shorter
than 20 chars, nothing is started (no error). Note: while that AI job runs, a new upload gets 409.

## GET /api/state?since=N[&ai=1]
`{"app", "version", "job": <job|null>, "models": {"accurate": bool, "fast": bool, "cohere": bool},
  "model_mb": {...}, "ai": <ai status|null, only with ai=1>, "ai_job": <ai job|null>,
  "engines": {"cohere": {"installed": bool}}}`  (1.3.0: `cohere` in models/model_mb, and `engines`)
- `engines.cohere.installed`: torch and transformers are importable (checked once with `importlib.util.find_spec`,
  nothing is imported at start). With `SORIGUL_FAKE=1` it is `SORIGUL_FAKE_COHERE == "1"` instead.
- job: `{"id","filename","status" (preparing|downloading|loading|decoding|transcribing|done|error|cancelled),
  "progress" 0..1, "duration","elapsed","eta","error","result_file","record_id","dl_done","dl_total",
  "n_segments","segments" (from index since),"quality","lang",`
  NEW `"folder","vocab" (bool),"auto" ("none"|"summary"|"all"),"auto_started" (bool)}`;
  only when the server runs with SORIGUL_FAKE=1 also `"hotwords"` (string, "" when none).
- ai: `{"running","installed","version","choices":[{"tag","name","gb","ram","note","ready","recommended"}],
  "chosen","ram_gb","known", "install": <install job|null>, "can_install": bool}`
  1.3.1: `can_install` is true on Windows (or when `SORIGUL_FAKE_INSTALL` is set). `install` is the one-button
  install job: `{"id","status" (downloading|checking|installing|starting|pulling|done|error|cancelled),
  "done","total" (bytes of the installer download, then of the model pull),"error","manual" (true: show the
  manual way),"model","model_ready","can_cancel" (only while downloading/pulling),"elapsed"}`.
- ai_job: `{"id","rid","kinds","kind","model","status" (starting|pulling|notes|writing|done|error|cancelled),
  "step","steps","text","done_kinds","error","pull_done","pull_total","elapsed"}` (unchanged).

## AI endpoints (1.3.1 adds the install ones)
- 1.3.1 POST `/api/ai/install` -> `{"ok":true,"id"}`; 409 `{"error":"이미 AI 프로그램을 설치하는 중이에요."}` while one is
  active. Steps: download the official Ollama installer (`OLLAMA_SETUP_URLS`, in order) -> size and `MZ` check ->
  Authenticode check with PowerShell (status `Valid`, signer contains `OLLAMA_SIGNER`) -> run it silently
  (`OLLAMA_SETUP_ARGS`) -> wait for the Ollama API (starts it if needed) -> pull the default model. Any failure
  ends in `status: "error"` with a Korean `error`, and `manual: true` when the user should install by hand.
  If only the model pull fails the job still ends `done` with `model_ready: false`.
- 1.3.1 POST `/api/ai/install/cancel` (stops a download or pull; the installer itself is not interrupted),
  `/api/ai/install/reset` (forgets a finished job) -> `{"ok":true}`.
- Test hooks: `SORIGUL_FAKE_INSTALL=ok|fail` skips the real download/installer (`fail` = the signature check
  refuses); `SORIGUL_FAKE_INSTALL_STEP=<seconds>` is how long each fake step takes (default 0.15).
  NOT VERIFIED on Windows: the download address, the signer name and the silent flags.
- POST `/api/ai/start?id=&kinds=summary,minutes,tasks&model=<tag>` -> `{"ok":true,"id"}`; 400/404/409.
- POST `/api/ai/cancel`, `/api/ai/reset`, `/api/ai/launch`, `/api/ai/open-download` -> `{"ok":true}`.
- POST `/api/cancel`, `/api/reset`, `/api/open-results` (opens 받아쓴 글 folder), `/api/bye` -> `{"ok":true}`.

## Settings
### GET /api/settings -> `{"theme": "dark"|"light", "keep_audio": true|false}` (defaults light / true; 1.3.1 changed the default theme from dark to light)
### POST /api/settings  partial JSON, e.g. `{"theme":"light"}` or `{"keep_audio":false}`
- Unknown keys ignored. `theme` must be "dark"/"light", `keep_audio` must be bool, else
  400 `{"error":"설정이 올바르지 않아요."}`. Returns the full settings object. Other stored keys
  (e.g. `ai_model`) are kept.

## AI document formats
- 요약: `## 소제목` sections (first is `## 한눈에 보기`), `- ` bullets ending with ` [stamp]`.
- 회의록: `# 회의록`, `## ...` sections, bullets end with ` [stamp]` where they rest on the script.
- 할 일: unchanged, one line per task `담당자 | 할 일 | 기한 | 근거`, or `없음`.
- stub/fake_ollama.py answers now carry stamps at the end of summary/minutes bullets
  (e.g. `- 견적서 재발송 [00:10]`); the rest of the text is unchanged.

## Notes for the UI worker
- `HEAD` works for every GET endpoint (same headers, no body).
- Folder names in `/api/start?folder=` and in record save are trimmed before checking.
- `/api/record/save` checks are done before anything is written: a 400 (bad folder / memo too long)
  changes nothing in the record.
- Vocab error texts quote the offending word with plain ASCII single quotes and an em dash
  (`'가' — 단어는 2자에서 24자 사이로 적어 주세요.`); show `error` as is.
- Kept audio: a record made while `keep_audio` was off, or an old 1.1.0 record, has `has_audio: false`.
- Run the server for tests like the backend tests do:
  `SORIGUL_FAKE=1 SORIGUL_OLLAMA=http://127.0.0.1:<ollama port> venv/bin/python <copy>/Sorigul/app/sorigul.py --no-browser --port <port>`
  and `venv/bin/python stub/fake_ollama.py <ollama port> [model tags already present...]`
  (with no tags the first AI start pulls the model, which the stub fakes in ~0.5 s).
- 1.3.0: `python sorigul.py --selfcheck-cohere` prints ASCII lines (`torch <ver>`, `transformers <ver>`,
  `torchaudio <ver>`, `TRANSCRIBE OK|NO`, `WORD_TIMING OK|NO`) and exits 0 when transcription can work,
  1 otherwise. Details go to `runtime/log.txt`. Used by `app/setup-cohere.ps1`.
- Other files: `t/build_zip.py` (`--out <path>` optional; default `dist/Sorigul-<VERSION>.zip`),
  `t/run_api_test.sh` (runs the old `t/api_test.sh` against a temp copy).
