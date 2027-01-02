# 소리글 backend contract (sorigul.py) — 1.2.0, with the 1.3.0 additions marked "1.3.0", the 1.3.1 additions marked "1.3.1", the 1.4.0 additions marked "1.4.0" and the 1.4.1 additions marked "1.4.1"

Status: FINAL. Implemented and tested (`bash t/api_test2.sh` -> 140 passed, 0 failed; old checks via
`bash t/run_api_test.sh` behave as in 1.1.0).

General
- Server: `http://127.0.0.1:<port>/`. Every endpoint checks Host/Origin (403 `{"error":"forbidden"}`).
- All JSON responses: `Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store`.
- Errors are JSON `{"error": "<Korean sentence, show as is>"}` with 400 / 404 / 409 / 413 / 500.
- Unknown record id or id not matching `^\d{8}-\d{6}-[0-9a-f]{6}$` -> 404 `{"error":"기록을 찾지 못했어요."}`.
- JSON POST bodies: `Content-Type: application/json`, UTF-8. Max size: record save 20 MB; folders, vocab,
  settings 64 KB (bigger/invalid -> 400 with the endpoint's "올바르지 않아요" text).
- `VERSION` = `"1.7.0"` (in `/api/ping` and `/api/state`).
- GET `/api/ping` -> `{"app":"sorigul","version","home"}`. `home` is a mark of the folder the server runs from (a hash, never the path): a second
  start opens the window of a running server only when its `home` is the same (a server without `home` counts as the same), otherwise it takes the next port.
  The asker sends its own mark as `?home=`; a ping with another folder's mark does not count as a window being alive. The port a server
  opened is kept in `runtime/port`, and a start looks there first when it is not the default port (the default one may be free again).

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
 "words": ["<word>", ...],
 "filename": "<original upload name>"}
```
Files in 기록/ that are not `<record id>.json` (e.g. `_folders.json`, `_vocab.json`, audio files) are ignored.
- The briefs (and those of the trash) are kept in memory and only files whose time, size or number changed are read again (`refresh_index`, the
  same check as finding; `find_forget` after every write of our own). `has_audio` is looked up each time, because it depends on the audio file.

- `words` (`brief_words`): the words said most often, most frequent first, at most `BRIEF_WORDS` = 6, each at least three times; `[]` when fewer than
  `BRIEF_WORDS_MIN` = 3 qualify, and for languages without a list of common words (anything but ko, en, auto). Names of speakers and attendees are left out.
  The list shows them as one grey line under the title, else `preview`. Counting follows the page's `topWords` / `scriptWords` (the chips above a script); change
  both together (`uitest/run_places.js` compares them).

### How files are written
Records, trashed records, the `_*.json` notes and `runtime/settings.json` all go through `write_json`: a `.tmp` file next to the target, flush, fsync
(skipped where the file system does not know it, e.g. in the browser), then `file_retry(os.replace)`. A program killed at any point leaves the old file or
the new one, never a cut one. A `.tmp` left behind is not a record, is overwritten by the next save and goes away with a destroyed record.

After 1.7.0: a list or settings file (`read_json`: folders, words, people, events, voices, settings, answers) that is there but cannot be read right now (held by another
program for more than a second, a cloud drive that is offline) is not taken for empty: until the same thread has read it again, `write_json` does not write over it and raises
`Unread` (a `UserError`): 400 `"저장해 둔 것을 지금 읽지 못해서 바꾸지 않았어요. 다른 프로그램이 쓰고 있을 수 있어요. 잠시 뒤에 다시 해 주세요."`, nothing changed.

Texts in JSON bodies: half of a surrogate pair (a cut emoji, pasted from elsewhere) cannot be written as UTF-8, so it becomes U+FFFD as the body is read (`Handler._whole`). The page does
the same before it sends or remembers a text (`whole`, `enc`), so that what it knows (`known`) is what is stored.

### GET /api/record?id=
```
{"id", "title", "filename", "created", "date", "people", "duration", "script",
 "docs": {"summary": {"text": "...", "made"?, "model"?, "edited"?}, "minutes": {...}, "tasks": {...}},
 "has_segments": bool,
 "folder": "", "star": false, "memo": "", "has_audio": bool,
 "engine": "" | "whisper" | "cohere", "quality": "" | "accurate" | "fast" | "cohere",
 "times": [[start, end, nchars], ...],
 "speakers": 0, "speaker_names": [{"n": 1, "name": "참석자 1"}, ...]}
```
1.4.0: `speakers` is the number of different speakers in the stored segments (0 = the record was never split),
`speaker_names` lists them in order of first appearance with the name to show (the user's name, else `참석자 N`).
When a record has speakers, each paragraph of `script` (and of the text/srt exports) starts with `<name>: ` right
after the time stamp: `[00:04] 참석자 2: 네, 시작할게요.` A paragraph also ends where the speaker changes. The page
turns that prefix into a tag only when it equals one of `speaker_names` exactly; the user may edit it away.
1.3.1: `times` has one entry per stored segment that has text, in order: start and end in seconds (2 decimals) and
the number of characters of the segment text without white space. The page uses it to estimate when each sentence
of a paragraph is spoken (sentence highlight while playing). `[]` when the record has no segments; the page then
spreads the sentences evenly between the paragraph's stamp and the next one.
2027-01-01: `"unsure": [...]`: the lines the engine was least sure of, see "Lines to check".
2027-01-01: `docs.<kind>` and `trans.<of>` may carry `"cites"`: where in the recording a line comes from, see "Where a line comes from". Missing = none (every record from before).
1.3.0: `engine` / `quality` say how the record was transcribed. New records store `engine` on disk;
records made before 1.3.0 have no `engine` and give `""` (old 1.2 records may still give `quality`).
(docs entries always present; `{"text": ""}` when not made.)

### POST /api/record/save?id=   (JSON body, all keys optional)
- `title` (str, trimmed, max 200), `people` (str, max 500), `date` (str, max 40), `script` (str),
  `docs` ({"summary"|"minutes"|"tasks": str}; ignored for kinds the AI is writing right now) — as 1.1.0.
- NEW `folder`: str, must be `""` or an existing folder name, else 400 `{"error":"그런 폴더가 없어요."}`.
- NEW `star`: bool (non-bool values are ignored).
- NEW `memo`: str, max 20000 chars, else 400 `{"error":"메모가 너무 길어요. 20000자까지 쓸 수 있어요."}`.
- (2027-01-01) NEW `checked`: `{"<key>": true|false, ...}`: lines the user has looked at (`true`) or takes back (`false`); the answer has the new list as `"unsure"`. See "Lines to check".
- 200 `{"ok": true, "brief": <brief as above>}`. 404 unknown id. 400 `{"error":"저장할 내용이 올바르지 않아요."}`
  for empty/invalid JSON. (after 1.5.0: when `script` was sent, also `"script_edited_loose": bool`; see
  "Edited script and the timed segments".)
- (2027-01-01) when `script` was sent and a document has stored places: `"cites": {"<kind>": {"cites"?}, ...}`, looked up again in the new script. See "Where a line comes from".
- (2027-01-01) `"skipped": ["summary", ...]` in the answer: those `docs` were not stored, the AI is writing them right now.
- (2027-01-01) NEW `cuts`: only the changed lines of a long text, for a page that is closing (see below):
  `{"script"|"memo"|"summary"|"minutes"|"tasks": {"at": <0-based line>, "of": <lines in the text the page knew>, "was": [str], "new": [str]}}`, lines split at `\n`. The lines `was` from `at` on become `new`;
  then everything goes as if the whole text had been sent. When the stored text has another number of lines or other lines there: 400 `{"error":"그사이 글이 바뀌어서 고친 것을 넣지 못했어요."}` and nothing of the request is stored
  (except when it already is what the cut would make: 200). Any other shape: 400 `"저장할 내용이 올바르지 않아요."`.
- NEW `known`: what the page knew when the edit began, so that two windows on one record do not undo each other (see "Two windows" below):
  `{"script"|"memo"|"summary"|"minutes"|"tasks": [<text_sig>, ...], "title": [str, ...], "people": str, "terms": [str, ...]}`. Any other shape: 400 `"저장할 내용이 올바르지 않아요."`. Without it (a page from before) everything is stored as sent, as before.
  A text or title whose stored value is neither one of its `known` nor the new value is not stored and is named in the answer: `"changed": ["script", ...]` (the rest of the request is stored; nothing is written when nothing is left). A title made by the AI gives way to the user's.
  `people` and `terms` are merged instead (what this window added is added, what it removed is removed) and the answer has the result: `"people": {"people", "people_ids", "attendees", "people_extra"}`, `"terms": [...]`.

### Two windows on the same thing (both builds) — 2027-01-01
Two windows of the installed app, or two tabs of the web version, each keep their own copy of what they show. The rule: a save changes only what this window changed, and it never replaces what another window stored without either window saying so.
- `text_sig(text)` = `"c<UTF-16 length>.<CRC-32 of the UTF-16LE bytes, 8 hex digits>"`; the page computes the same (`textSig`). `known` lists every value the server may hold if nobody else changed the field (the loaded one and what this window has sent since).
- The page sends only the fields that were edited here (`edits`, `editKnown`). On `changed` it reads the record again and settles each field (`editsRun`, `editsSettle`): for the long texts it tries `textMerge(base, mine, theirs)` by lines (edits in different places are both kept: `"다른 창에서 고친 것과 합쳐서 저장했어요."`);
  where both changed the same place the other window's text stays, and this window's edit is offered as a text file (`editsAsk`), also at the next start until it was taken.
- Short fields that are a choice (star, folder, date, writing language) are sent only by the window that changed them; when both changed the same one, the last choice wins.
- Lists take one change at a time: `{"add"}` / `{"remove"}` for folders and words, `known` for attendees, terms, people, summary forms, slides and the sample minutes, `was` for a speaker's name (each described at its route). A clash answers 409 with a sentence, and the page then knows the new value, so pressing again stores it.
- `"again": true` on a list change: sent by the next window for one that closed before it heard the answer. If it is already so, the answer is 200 and nothing changes.
- `localStorage` `sorigul.posts.<window>` (`keepPost`, `postsTake`): list and settings changes that are not known to be stored yet, `{"at": ms, "list": [{"url", "body"}]}`, handled like `sorigul.edits.<window>` below. Only the routes in `POSTS_OK` are ever sent again; the cloud key is never written there.
- Web: requests that change something run one tab at a time under the Web Lock `sorigul-web-post` (`oneByOne`): read what others stored, change, store. The answer does not wait for the store. A tab that does not let go is waited for 2 s; without Web Locks as before.

### Edits that are not saved yet (the page; both builds) — 2027-01-01
Title, date, folder, star, people, writing language, memo, script and the three documents are saved 0.9 s after the last change (`markDirty`, `flushSave`), a line of the script and a tab that is hidden at once. One request at a time, in order.
- Until the server has answered (web: until `stored(id)` says that IndexedDB has it) an edit stays in the page (`edits`). On `pagehide` and when the page is hidden, what is left is written to `localStorage` `sorigul.edits.<window>` (`editsKeep`):
  `{"at": ms, "recs": {<record id>: {"title", "keys": {<field>: {"now": <value>, "was": [<fingerprint>...], "base"?}}}}}`; `was`: what the server may hold if nobody else changed it; `base` (attendees): the value the edit began from. It goes when the answer comes.
  `mark:<second>` as a field is a bookmark (`true` or `false`) that was pressed and not answered yet, `sure:<key>` a line that was checked (sent as `checked` of the save). An edit that waits for the user to take it as a file has a note of its own, `sorigul.edits.<window>~<n>`, so that editing the same field again does not replace it.
- On `pagehide` it is also sent with `sendBeacon` (`editsLast`, `editsMail`). A browser takes at most 64 KB of such bodies in total, so the whole of it only when that fits (`KEEP_MAX` = 60000, shared with the parts of a recording, which go first);
  otherwise the short fields together and of each long text only its `cuts`. Nobody hears the answer. Web: the page's own Python takes it whatever its size, but what it was writing to IndexedDB is undone when the tab goes, so there the note is what counts.
- Any window of the same browser that opens later (or is open: `storage` event, 3 s later) reads the notes of windows that are gone (their Web Lock of the same name is free; `editsTake`) and compares each field with `GET /api/record`: already there: the note is
  removed without a word; still what it was: saved, then said (`"지난번에 창이 닫힐 때 저장하지 못한 것을 이제 저장했어요."`); anything else, or refused with 400: not stored, the page asks to take the edit as a text file (`editsAsk`), and asks again at the next start until it was taken.
  A record that is not there (404: it may be in the trash) keeps its note for 30 days (`EDITS_GONE`).
- A save that failed (no answer, 5xx) is tried again after 5 s, then every 15 s, by the same comparison (`editsAgain`). `#save-state` says `저장하지 못했어요` as long as any field of the record is not saved, also when another one just was. A 400 for several fields is sent again one by one, so that one refused field does not hold back the others.
- When neither the note can be written (localStorage full or blocked) nor everything sent, closing the page asks first (`editsSafe`).
- Text typed in a dialog that has its own 저장 (a person, a summary form, the sample minutes in the settings) is not a note: closing the dialog (Esc, ×, 닫기, another entry of the list) asks `"적던 것을 저장하지 않을까요?"` first (`dlgTyped`, `typedIn`, `sureLeave`), and closing the window while such a dialog is open asks as well (`beforeunload`).

### POST /api/record/mark?id=&t=<seconds>&on=1|0   (after 1.4.1: bookmarks on script lines, 책갈피)
Sets (`on=1`) or clears (`on=0`) a bookmark on the script line that starts at `t` seconds (the line's time stamp; the page
sends the stamp of the row). Bookmarks are stored in the record as `marks` (list of whole seconds, ascending, at most
`MAX_MARKS` = 500) and come back in `GET /api/record` as `"marks": [12, 65, ...]` (`[]` for records without any).
- A line "matches" `t` when its paragraph stamp is within `MARK_TOL` = 0.6 s; the stored value is the line's own start.
- `on=1`: no line starting at `t` -> 400 `{"error":"그 줄을 찾지 못했어요. 글이 그사이 바뀌었을 수 있어요."}`; already set -> 200 no
  change; 500 already set -> 400 `{"error":"책갈피는 500개까지 둘 수 있어요."}`.
- `on=0`: removes the bookmark within `MARK_TOL` of `t`; nothing there -> 200 no change.
- `t` not a number, outside 0..360000 (NaN/inf too), or `on` not `0`/`1` -> 400 `{"error":"책갈피 설정이 올바르지 않아요."}`.
  Unknown/bad id -> 404. Host/Origin checked as everywhere.
- 200 `{"ok": true, "marks": [...]}` (the full list after the change).
- Splitting speakers again (`run_spk_job`) moves bookmarks by time first, like transcribing again (`again_marks`): the paragraph that starts at that time, else the
  one being spoken then. Only then does the pruning below apply.
- Pruning: every time a record is written (`save_record`: script save, speaker rename/merge, speaker split, fix-apply/undo)
  bookmarks that no longer match a line start of the current `script` are dropped; `GET /api/record` filters the same way.
  Renaming a speaker or editing a line's text keeps its bookmark; removing or changing the line's stamp drops it.
- A script in which no line has a stamp ("문단마다 시간 표시" off) says nothing about where the lines are, so there nothing is dropped: all stored
  bookmarks stay on disk and in `GET /api/record`, setting a new one gives the 400 above, and with the stamps back they are on their lines again. Transcribing
  again or splitting speakers in that state moves them by time as usual.
- Bookmarks do not change `script`, `/api/record/text` or `/api/record/srt`.
- Web version: passed through `web/backend.js` like every other `/api/...` call (no list to update).
- Bookmarks made while recording come in with `marks` on `POST /api/start` (see there) and are ordinary bookmarks from then on.

### POST /api/record/delete?id=
After 1.5.0: moves the record to the trash (see "Trash"). 200 `{"ok": true, "trashed": true}`; the kept audio file stays until the
record is destroyed. `&forever=1` destroys the record and its audio at once (a trashed or a live one): 200 `{"ok": true}`.
`&forever=1&trash=1` (after 1.7.0; what the trash of the page sends) only destroys what is in the trash: a record that another window took back meanwhile stays, 409
`"그사이 되살린 기록이라 지우지 않았어요. 완전히 지우려면 내 기록에서 휴지통으로 옮긴 뒤 다시 해 주세요."`.
409 while the AI is writing for this record, or while its speakers are being split. 404 bad id.

### GET /api/record/text?id=&ts=0|1 , GET /api/record/srt?id=   (unchanged, text/plain)
After 1.5.0 both carry the user's edits to the script (see "Edited script and the timed segments").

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
file is moved to `기록/<id>.<ext>` (ext = lower-case original extension if `[a-z0-9]{1,5}`, else `bin`; `json` and `tmp` also become `bin`, so that the sound never
shares its name with the record).
Setting off -> nothing kept, `has_audio` false.
After 1.7.0: until the record itself is written the sound keeps its name in `runtime/work/` too (a hard link; where the disk has none, as before). A program killed in between finds the
recording again at the next start; `clean_work_dir` then takes the spare name away (`part_twins`).
A microphone recording in which nothing was heard, with the setting off, does not become an empty record (its sound would be gone): the job ends with the error
`"녹음에서 말소리를 찾지 못했어요. 소리가 너무 작거나 비어 있는 녹음일 수 있어요."` and the recording is kept like every one that could not be transcribed.

## Folders  (stored in `기록/_folders.json`)
### GET /api/folders -> `{"folders": ["회사", "집", ...]}` (user's order)
### POST /api/folders  body `{"add": name, "at"?: <place>, "again"?}` or `{"remove": name}` (2027-01-01) = one change to the list as it is stored now
- `at`: where a folder that was deleted goes back to (undo); then it may be there again already. A name that is not in the list any more is removed without an error. The page uses only these two (`folderPost`); answers and errors as below.
### POST /api/folders  body `{"folders": [...]}` = full replace (pages from before)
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
### POST /api/folders/rename  body `{"from": "회사", "to": "회사 일", "again"?}`
- Renames in place (keeps position) and moves records of `from` to `to` (trashed ones too). Whatever else names the folder follows: the recording being
  transcribed, unfinished transcriptions, and the scopes of conversations and of single questions in `_askall.json`.
- The page follows by itself (`followFolder`): `folder`/`docFolder` in `sorigul.newOptions`, `own.folder` in `sorigul.recOptions`, the picked list, waiting
  files and the scope of a question. A remembered folder that no longer exists becomes "폴더 없음" with a line saying so (`#new-folder-note`,
  `#doc-folder-note`, `#rec-set-note`, the queue's notes).
- 200 `{"folders": [...]}`. `from == to` -> 200 no change.
- After 1.7.0: while the records move, both names are in the list, so a program killed in between leaves no record in a folder that is not there. A record that cannot be written stays in
  `from`, and `from` stays in the list: 400 `"기록 N개는 옮기지 못해서 ‘회사’ 폴더에 그대로 두었어요. …"`, the others have moved (the page reads the lists again).
- 400 `"그런 폴더가 없어요."` (from unknown), plus the name errors above for `to`
  (duplicate of another folder -> `"같은 이름의 폴더가 이미 있어요."`), `"폴더 목록이 올바르지 않아요."` for a bad body.
- Deleting a folder = `{"remove": name}`, or POST /api/folders without it (its records keep existing with folder "").

## Word list 단어장  (stored in `기록/_vocab.json`)
### GET /api/vocab -> `{"words": [...], "max": 50}`
### POST /api/vocab  body `{"add": word, "again"?}` or `{"remove": word}` (2027-01-01) = one change to the list as it is stored now (`saveVocab`)
### POST /api/vocab  body `{"words": [...]}` = full replace (pages from before)
- Each word trimmed; empty strings are dropped silently; 2–24 chars; no control characters;
  no duplicates (case-insensitive); max 50.
- 200 `{"words": [...saved...], "max": 50}`.
- 400 errors (exact texts; `X` = the offending word):
  - `"단어 목록이 올바르지 않아요."`
  - `"'X' — 단어는 2자에서 24자 사이로 적어 주세요."`
  - `"'X' — 단어에 쓸 수 없는 글자가 있어요."`
  - `"'X' — 이미 단어장에 있는 단어예요."`
  - `"단어장에는 50개까지 넣을 수 있어요."`

### 1.4.0 POST /api/record/speaker-name?id=&n=<speaker number>&name=<URL-encoded name>
Renames one speaker. `name`: 1-20 chars after white space is collapsed, no `:` `[` `]`; else 400
`"이름은 1~20자로 적어 주세요. 쌍점(:)과 대괄호는 쓸 수 없어요."`. Unknown `n` -> 400 `"그 참석자를 찾지 못했어요."`; a name another
speaker already shows -> 1.4.1: **409** `{"error": "‘<name>’은(는) 이미 다른 참석자의 이름이에요.", "same_name": "<name>"}`
(the page then asks whether to merge); unknown record -> 404. 200 -> the full record (as GET).
1.4.1 `&merge=1`: when the name belongs to another speaker, speaker `n` is merged into that speaker instead (segments
re-labelled, `spk_names` entry of `n` dropped, paragraph prefixes in `script` rewritten). Cannot be undone.
Names are stored in the record as `spk_names` (`{"2": "박준호"}`; giving the default name removes the entry). In
`script` only the paragraph-start prefix `<old name>: ` is replaced, so the user's edits are kept.
2027-01-01 `&was=<the name the page shows now>`: when another window has given that speaker another name since, 409 `{"error": "그사이 다른 창에서 이 사람의 이름을 ‘…’(으)로 바꿨어요. 그래도 바꾸려면 한 번 더 눌러 주세요.", "now": <the full record>}`.

### POST /api/record/line-speaker   (after 1.7.0: the speaker of one line only, 이 줄만)
JSON `{"id", "line": <0-based index in script.split("\n")>, "text": <that whole line as the page has it>, "n": <existing speaker>}`, or
`"name": "<name>"` instead of `n` for a new speaker. `speaker-name` above stays the way to change every line of a speaker.
- 200 -> the record view plus `"line_speaker": <n the line belongs to now>`.
- Only that line's `<name>: ` prefix and the `spk` of that paragraph's segments change (`set_line_speaker`), so .srt, .txt, .md, the shared file, the record
  file and the text given to the AI all follow. Paragraph starts are written down (`p`) first, so a line never melts into its neighbour when both
  have the same speaker afterwards. Words, times, bookmarks, `spk_voices` and `spk_auto` are not touched; a new speaker has no voice vector.
- `name`: same rule and text as `speaker-name`. A name that a speaker of this record has (also one with no lines left) means that speaker.
  A new speaker gets the next unused number.
- 400 `"그 줄을 찾지 못했어요. 글이 그사이 바뀌었을 수 있어요."` when `line` is not exactly `text` any more; `"그 줄에는 말한 사람 표시가 없어요."`;
  `"그 참석자를 찾지 못했어요."`; `"말한 사람을 나눈 기록에서만 바꿀 수 있어요."` (also documents); wrong types `"요청이 올바르지 않아요."`. 404 unknown record.
  409 while this record's speakers are being split.
- A line rewritten by hand so much that it cannot be matched to segments: with an existing speaker only the script changes and `script_edited_loose`
  becomes true; with a new speaker 400 `"직접 고친 줄이라 새 사람을 붙이지 못했어요. …"`.
### POST /api/record/line-speaker/undo
JSON `{"id"}` -> the record view with the last such change taken back (once). The step is kept on disk only, in the record key `spk_undo`; it is not in the
record view or the record file, and a new split drops it. 400 `"되돌릴 것이 없어요."`; 400 `"그사이 글이 바뀌어서 되돌리지 못했어요."` when the script
has changed since. A speaker change drops the undo of word fixes (`fix_undo`), as an edit by hand does.
2027-01-01: the answer of `line-speaker` also has `"undo_at"`, when its step was kept (`time` in `spk_undo`). Undo takes it back as `"at"`: when the kept step is another by now (another window changed a speaker), 409
`{"error": "그사이 다른 창에서 이 기록의 말한 사람을 다시 바꿨어요. 지금 글을 보고 다시 골라 주세요.", "now": <the full record>}` and nothing changes. Without it as before; not a number: 400 `"요청이 올바르지 않아요."`.

### Remembering voices (2026-12-20, version string unchanged)
A speaker the user has named can be remembered; later splits label that voice by name instead of `참석자 N`.
Vectors never leave the device: they are not logged, not sent by any route below, and not in any export (txt, srt, print/PDF, copy).
- Record keys (on disk only): `spk_voices` = `{"model": "<embedding model id>", "vecs": {"<n>": [floats, length 1]}}`, written
  whenever speakers are split (new transcription with speakers, or `/api/record/speakers`); a split without vectors removes it.
  `spk_auto` = `{"<n>": "<name>"}`: names put on by voice. A manual rename of `n` drops its entry; a merge averages the two vectors.
  Records split before this feature have no `spk_voices` and cannot be remembered from until split again.
- `GET /api/record` adds `"speaker_voices": [n, ...]` (speakers that have a vector, no vector values) and
  `"speaker_auto": [{"n", "name"}]` (names recognised by voice that are still shown).
- `POST /api/record/speaker-name?...&remember=1`: after the rename, stores the voice of the speaker now showing `name`.
  200 = the record view plus `"voice_saved": "<name>"`, or `"voice_error": "<Korean text>"` when it could not be stored (no vector:
  `"이 참석자는 목소리 정보가 없어서 기억할 수 없어요. 말한 사람을 다시 나누면 기억할 수 있어요."`; default name `참석자 N`;
  list full). The rename itself has happened either way.
- `POST /api/record/speaker-unvoice?id=&n=` -> record view; speaker `n` shows `참석자 n` again in that record (script prefixes
  rewritten, `spk_auto` entry dropped). 400 `"되돌릴 이름이 없어요."` when `n` has no recognised name, bad `n` 400, unknown record 404.
- Store `기록/_voices.json` (web: the records folder in browser storage) `{"voices": [{"name","model","vec","updated","count","recs"}]}`,
  at most `VOICE_MAX` = 50 names (400-style `voice_error` `"목소리는 50명까지 기억할 수 있어요. …"`). Remembering the same name
  (same model) again updates the vector as a running average re-normalized to length 1, and `count` + 1 (the same record twice is not added twice).
- `GET /api/voices` -> `{"voices": [{"name", "updated" (unix s), "count"}], "max": 50, "on": bool}` (no vectors, newest first).
  `POST /api/voices/delete?name=` (400 `"그 이름의 목소리를 찾지 못했어요."`), `POST /api/voices/clear`,
  `POST /api/voices/switch?on=0|1` (400 `"설정이 올바르지 않아요."`) -> the same shape. Deleting never changes names already in records.
  The switch is stored as settings key `voice_match` (default true; `GET /api/settings` does not show it).
- Matching (right after a split, `apply_voice_names`): cosine similarity between each speaker's vector and the remembered ones of the
  **same model id** only. A name is given when the best is `>= VOICE_MATCH_MIN` (0.60) and ahead of the second-best name by
  `>= VOICE_MATCH_MARGIN` (0.10); one name per speaker and one speaker per name (two speakers wanting the same name: only a winner
  ahead by the margin gets it); a name another speaker already shows is skipped; switch off = nothing matched. Any error leaves the split as is.
- Vectors: installed = `sorigul.py --diarize` computes one vector per speaker with `sherpa_onnx.SpeakerEmbeddingExtractor` on the same
  `embedding.onnx`, from that speaker's longest turns (>= 1 s, pieces of at most 15 s, up to 30 s), duration-weighted mean; model id
  `VOICE_MODEL`. The out file is then `{"turns", "voices": {"<label>": [...]}, "model"}`; on any failure it stays the old turn list.
  Web = the clustering centroids from `web/speakers.js` (`voices[label]`), model id `SorigulSpk.VOICE_MODEL`, passed by `backend.js`
  as `voices`/`voice_model` of the `diarize` result. FAKE mode: `fake_voices` (same vector for the same fake label, model `fake/v1`).

### 1.4.0 POST /api/record/speakers?id=&n=auto|2..8
Splits an existing record by speaker (needs the kept audio and stored segments). 200 `{"ok": true, "id"}` and the
work shows up as `speakers.job` in `/api/state`. 400: bad `n` (`"설정이 올바르지 않아요."`), parts not installed (`SPK_MISSING`
text), no kept audio (`"보관한 녹음 파일이 없어서 말한 사람을 나눌 수 없어요."`), no segments; 404 unknown record; 409 while a
transcription, an AI job or another split is running. When it finishes the record's segments get `spk`, the
`script` is rebuilt from the segments (user edits to the script are lost), `spk_names` is emptied and the text file
in 받아쓴 글 is rewritten. On error or cancel the record is not touched.
POST `/api/speakers/cancel` stops it, POST `/api/speakers/reset` forgets a finished job -> `{"ok": true}`.

### 1.4.0 Speaker parts (optional add-on, installed from the page)
POST `/api/speakers/install` -> `{"ok": true, "id"}`; 409 `"이미 말한 사람 나누기를 준비하는 중이에요."`. It runs
`<runtime python> -m pip install sherpa-onnx==2.0.4` and then downloads the two model files in `SPK_FILES` from the
sherpa-onnx GitHub releases into `<model folder>/speakers/` (size and SHA-256 are pinned in the source; a file that
does not match is deleted and the job ends in `error`). POST `/api/speakers/install/cancel`, `/install/reset`.
Diarization itself runs in a separate process (`sorigul.py --diarize <npy> <out.json> <n|-1> <model dir> <threads>`),
so a crash there cannot take the server down. Test hooks: `SORIGUL_FAKE_SPEAKERS=ready|fail|install-fail` (with
`SORIGUL_FAKE=1`; unset = parts missing until the fake install is run), step time `SORIGUL_FAKE_INSTALL_STEP`.
NOT VERIFIED on Windows: pip inside the embedded Python, the wheel, the download, the sub-process.

## POST /api/start  (raw file bytes as body, as 1.1.0)
Query: `name` (file name, used for title and extension), `lang` (default ko; see "Languages of the recording" at the end),
`quality` (accurate|fast|cohere, default accurate; 1.3.0 adds `cohere`), NEW optional:
- `folder`: "" or an existing folder name; unknown -> 400 `"그런 폴더가 없어요."`
- `vocab`: `0` | `1` (default 0). With 1 and a non-empty word list the words are passed to Whisper as hotwords.
- `auto`: `none` | `summary` | `all` (default none). Other values -> 400 `"설정이 올바르지 않아요."`
- `again=<record id>` (after 1.7.0): transcribe the kept audio of that record again instead of an upload; see "Transcribing a record again" at the end.
- `form` (요약 틀 of the automatic 요약): `meeting` (default when missing or empty) or any id of `GET /api/forms`.
  Other values -> 400 `"설정이 올바르지 않아요."`. An own form that does not exist (any more) with `auto=summary|all`
  -> 400 with the same text as `/api/ai/start`. The job keeps it and shows
  `"form"` in `/api/state`'s `job`. With `auto=none` it is checked but changes nothing.
- `memo`: URL-encoded UTF-8 text, max 5000 chars, else 400 `"메모가 너무 길어요. 5000자까지 쓸 수 있어요."`
  (`encodeURIComponent` it; the whole URL must stay under ~60 KB).
`folder` and `memo` are copied into the new record.
- 1.4.0 `speakers`: `""`/`0`/`off` (default, no split) | `auto` | `2`..`8`. Other values -> 400 `"설정이 올바르지 않아요."`.
  When asked for and the speaker parts are not installed -> 400 with the `SPK_MISSING` text (check
  `speakers.ready` in `/api/state` first). The split runs after the transcription (job status `speakers`); if it
  fails the transcript is still saved and the job ends `done` with `spk_error` set.
- `level` (작은 소리 키우기, trial): `0` (default) | `1`. Other values -> 400 `"설정이 올바르지 않아요."`. With 1 the server raises quiet
  speech before transcribing (`lift_audio`; same arithmetic as `web/lib.js` `evenLoudness`/`liftQuiet`). The job shows
  `"level": bool`; the record stores `level: true` and `level_n` (number of 20-30 s windows raised; 0 = nothing to raise) and the
  record view always has both (`false`, 0 when it was off or the lifting failed and the sound was used as it is).
  The web page never sends it: there the worker always levels.
- `marks` (after 1.7.0; bookmarks made while recording): seconds from the start of the recording joined by commas (`12.5,63`), each 0..360000, at most
  `MAX_MARKS` = 500; missing or empty = none. Anything else -> 400 `"설정이 올바르지 않아요."`. When the record is made each time becomes the start of the
  paragraph being spoken then (`snap_marks`; in a silence the nearer paragraph; several in one paragraph become one) and is stored in `marks`.
1.3.0 `quality=cohere` (trial engine): when the Cohere engine is not installed -> 400
`{"error": "Cohere(시험용) 엔진이 아직 설치되지 않았어요. 소리글을 닫고, 소리글 폴더에 있는 ‘Cohere 엔진 설치’를 두 번 눌러 설치한 뒤 다시 열어 주세요."}`
(check `engines.cohere.installed` in `/api/state` first). When installed, `vocab` is ignored (forced off:
the job shows `vocab: false`, no hotwords), `lang=auto` means the model detects the language. Model download
on first use as for the other qualities (`downloading`, `dl_done`/`dl_total`, ~933 MB).
1.7.0 `quality=cloud` sends the recording's sound to Google with the user's own key: 400 with `CLOUD_NO_KEY` when no key is stored (check
`engines.cloud.ready` first). `vocab` is ignored as for `cohere`. See "Transcription by the cloud AI" at the end.
Responses: 200 `{"ok": true, "id": "<job id>"}`; 400 `"빈 파일이에요."` / `"설정이 올바르지 않아요."`;
413 `"파일이 너무 커요 (8GB까지)."`; 409 `"지금 다른 파일을 받아쓰는 중이에요."` or
`"AI가 글을 만드는 중이에요. 끝난 뒤에 받아쓰기를 시작해 주세요."`; 500 upload failure.

`auto`: when the record is created and the AI (Ollama) is running, the server starts the same AI job as
`/api/ai/start?id=<new id>&kinds=summary` (auto=summary) or `kinds=summary,minutes,tasks` (auto=all),
with the chosen model (`ai.chosen`: last used model, else the default). It is started BEFORE the
transcription job turns `done`, so the first `/api/state` that shows `job.status == "done"` already shows
`ai_job` (status `starting`/`pulling`/`writing`...). If the AI is not running or the script is shorter
than 20 chars, nothing is started (no error). Note: while that AI job runs, a new upload gets 409.
The automatic job uses the job's `form` exactly as `/api/ai/start&form=` would (for `custom` the headings saved when the
AI job starts; if they were all removed while transcribing, no AI job is started). `meeting` gives the same 요약 as before.

## GET /api/state?since=N[&ai=1]
`{"app", "version", "job": <job|null>, "models": {"accurate": bool, "fast": bool, "cohere": bool},
  "model_mb": {...}, "ai": <ai status|null, only with ai=1>, "ai_job": <ai job|null>,
  "engines": {"cohere": {"installed": bool}, "cloud": {"ready": bool}}, "langs": {"accurate": [...], "fast": [...], "cohere": [...]},
  "speakers": {"ready": bool, "mb": 55, "install": <install job|null>, "job": <split job|null>}}`
  (1.3.0: `cohere` in models/model_mb, and `engines`; 1.4.0: `speakers`)
- 1.4.0 `speakers.install`: `{"id","status" (installing|downloading|done|error|cancelled),"done","total" (bytes),
  "error","elapsed"}`. `speakers.job` (split of an existing record): `{"id","rid","status"
  (decoding|speakers|done|error|cancelled),"progress" 0..1,"count","error","elapsed"}`.
- 1.4.0 job: status may also be `speakers` (after `transcribing`), plus `"speakers"` (the request value, `""`
  when off), `"spk_progress"` 0..1, `"spk_count"` (0 when off or failed), `"spk_error"` (Korean text or `""`).
- `engines.cloud.ready` (1.7.0): a Google key is stored, so `quality=cloud` may be offered. It is not in `models`, `model_mb` or `langs` (nothing to download, any language).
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
  1.7.0: `"had"` = reading steps a cut-off job had already finished as a whole stage, so they are not in `step`/`steps` (0 otherwise;
  only while `notes`). The page shows `had + step` of `had + steps`.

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
- POST `/api/ai/start?id=&kinds=summary,minutes,tasks&model=<tag>[&form=<form>]` -> `{"ok":true,"id"}`; 400/404/409.
  `form` (요약 틀) is used only for the 요약; see "Summary forms" at the end.
- 1.7.0 `model=cloud` runs the job on Google Gemini with the user's own key; see "Cloud AI" at the end.
- POST `/api/ai/cancel`, `/api/ai/reset`, `/api/ai/launch`, `/api/ai/open-download` -> `{"ok":true}`.
- POST `/api/cancel`, `/api/reset`, `/api/open-results` (opens 받아쓴 글 folder), `/api/bye` -> `{"ok":true}`.
  `/api/bye` is sent when a window closes. The server counts the pages it has given out (GET `/`) minus the byes, and ends 6 s after the last one
  (when it has no work); while another window is still open it stays, because a browser wakes a long hidden window only once a minute.

## Settings
### GET /api/settings -> `{"theme": "dark"|"light", "keep_audio": true|false, "minutes_style": "...", "ai_speed": "fast"|"full", "summary_heads": [str], "ai_title": true|false, "doc_lang": "ko"|"en"|"ja"|"zh"}` (defaults light / true / "" / fast / []; 1.3.1 changed the default theme from dark to light; 1.4.0 adds `minutes_style`; 1.4.1 adds `ai_speed`; summary forms add `summary_heads`)
### POST /api/settings  partial JSON, e.g. `{"theme":"light"}` or `{"keep_audio":false}`
- Unknown keys ignored. `theme` must be "dark"/"light", `keep_audio` must be bool, else
  400 `{"error":"설정이 올바르지 않아요."}`. Returns the full settings object. Other stored keys
  (e.g. `ai_model`) are kept.
- 1.4.1 `ai_speed`: how long scripts are read before writing. `fast` (default) or `full`; anything else -> 400 as above.
  See "1.4.1 additions" at the end.
- 1.4.0 `minutes_style`: an old meeting record of the user's, used as a style sample when the AI writes 회의록.
  Must be a string (else 400 as above), CRLF is normalised and it is trimmed; longer than 6000 chars -> 400
  `"예전 회의록은 6000자까지 넣을 수 있어요. 한 번 쓴 회의록 하나만 넣어 주세요."`. `""` switches it off. The prompt gets only a
  skeleton of it (`style_skeleton`: first ~1000 chars, long lines cut to their first and last words) between
  `[예전 회의록 보기]` and `[예전 회의록 보기 끝]`, with rules to copy the structure and tone but none of its content.
  2027-01-01 `"known": {"minutes_style": <what the page had>}`: 409 `{"error": "그사이 다른 창에서 넣어 둔 회의록이 바뀌었어요. 그래도 지금 이대로 바꾸려면 한 번 더 눌러 주세요.", "now": <the stored one>}` when it is another one by now; nothing of the request is stored.

- `summary_heads`: the user's own 요약 headings for the `custom` form. A list of strings (a string with one heading
  per line is also taken). Each entry is trimmed and loses leading `#`, `-`, `*`, `•`; empty entries are dropped.
  Errors (400 with this text): not a list of strings -> `"소제목이 올바르지 않아요."`; more than 8 ->
  `"소제목은 8개까지 넣을 수 있어요."`; one longer than 40 chars -> `"소제목은 40자까지 쓸 수 있어요."`; control characters ->
  `"소제목에 쓸 수 없는 글자가 있어요."`; the same heading twice -> `"같은 소제목이 두 번 있어요."`. `[]` clears it.

## AI document formats
- 요약: `## 소제목` sections (first is `## 한눈에 보기`), `- ` bullets ending with ` [stamp]`.
- 회의록: `# 회의록`, `## ...` sections, bullets end with ` [stamp]` where they rest on the script.
- 할 일: unchanged, one line per task `담당자 | 할 일 | 기한 | 시각`, or `없음` (1.4.1 뒤: the 4th cell is a time stamp like `[12:40]` and may be left out; older records have a free-text reason there).
- 2027-01-01: the stamps in the text are the AI's own (one may have been moved to where the words clearly are, before the document is stored); places the program found for lines without a stamp are kept beside the text. See "Where a line comes from".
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

## Files with the user's own lists (`read_json`) — 2027-01-01
`_folders.json`, `_vocab.json`, `_people.json`, `_events.json`, `_voices.json`, `_askall.json` and `settings.json` are read through `read_json`: a file held by another program for a moment is read again (up to 1 s), and one that is not JSON any more is
renamed to `<name>.broken` before anything new is written in its place. Clearing the cloud key, all voices or all answers removes that copy too. `POST /api/settings`, `/api/forms/*`, `/api/cloud/key` and `/api/voices/switch` answer an error
(`"저장하지 못했어요. 남은 저장 공간이 있는지 확인하고 다시 해 주세요."`; `/api/settings` 500, the others 400) when the file could not be written.

## Unfinished transcription (끝내지 못한 받아쓰기; installed build only)
While a job runs, `기록/_unfinished.json` holds `{"jobs": [{"id", "name", "file", "size", "created", "q"}]}`: `file` is the uploaded
audio in `runtime/work/`, `q` the `/api/start` options as sent (`START_KEYS`). The entry goes away when the job ends (done, error,
cancelled). `marks` is one of them, so bookmarks made while recording come back too. If the program is killed, the entry and its audio survive the next start (`clean_work_dir` spares them); entries whose
audio is missing or has another size are dropped. Of uploaded files: one entry per file (same name and size: the newest), five at most. A sound made with the page's own
recorder (`q.live`, or with a `why`; `is_live`) exists nowhere else: never counted, never replaced by another one of the same name and size. Nothing restarts by itself.
A recording is stored as `<32 hex>.live.webm` (`LIVE_TAG`; an upload ends in `.tmp` until all of it is there). A tagged file that the note does not list (it could not be written, the disk was full) or, when the note
cannot be read, any such file, is not removed at the start but listed again in `recs` (`lost_live`), with the file's date as its name and default options. Files without the tag, written by the versions before, are read as they were.
- `GET /api/unfinished` -> `{"jobs": [{"id", "name", "created"}]}`, newest first, without the job that is running now. A cut-off re-transcription also has
  `"again": <record id>` (its `name` is the record's title now, its `file` in the note is `""`: the sound is the record's own, and dropping the entry leaves it alone).
- `POST /api/unfinished/resume?id=` -> as `/api/start` (200 `{"ok", "id": <new job id>}`, 400/409 with the same texts; the entry stays
  when it is refused). Starts from the beginning with the kept audio and options; a folder deleted meanwhile becomes "no folder". 404 unknown id.
- `POST /api/unfinished/drop?id=` -> 200 `{"ok": true, "jobs": [...]}`; removes the entry and the kept audio. 409 for the running job.
On the web `KEEP_UNFINISHED` is false: no file is written and the list is always empty (`web/backend.js` has its own resume: it keeps the whole
`/api/start` query and sends the same one again).
- 1.7.0: `GET /api/unfinished` also returns `"docs"`, and later `"recs"`; see the next sections.

## Recordings in progress (녹음하는 동안 맡아 두기; both builds) — after 1.7.0
While the page records, it sends what has been recorded since the last time as one part: every 3 s (`HOLD_EVERY`; sooner once 30000 bytes are waiting, `HOLD_FULL`), and at once on pause, on stop and when the page is hidden or closed.
A part is cut at 60000 bytes (`KEEP_MAX`; one slice of the recorder that is larger goes alone) and sent with `keepalive`: a browser takes at most 64 KB of such bodies in total, and only those outlive the page. The web version answers inside the page, so that limit does not apply there.
If the window goes away the parts are offered back on home (`#left-rec`, and `#rec-left` in the recorder). A recording that ends normally still goes to `/api/start` from the page's
memory; its parts are dropped once that was accepted (by `/api/start` itself, see `take`, and again by the page).
- `POST /api/rec/part?id=&seq=N&sec=&started=&title=&memo=&marks=&source=&mime=&attend=&people=&event=&lock=`, body = the raw bytes -> 200 `{"ok": true, "parts": <stored>, "bytes": <total>}`,
  after the part is on disk (fsync) / in IndexedDB (transaction complete). `id`: `[a-z0-9]{10,40}`, made by the page at the start. `seq` counts from 1.
  - `seq` = stored + 1: stored. `seq` <= stored: already there, not stored again. `seq` = stored also updates what goes with the sound (all fields after `seq`), so the page sends the last `seq`
    without a body every 10 s while nothing new comes (paused, or waiting to be transcribed): a sign of life, with the title and memo typed meanwhile.
  - 409 `{"error", "parts": <stored>}`: a gap, or an empty new part. The page goes on from `parts` + 1. A part that got no answer is sent again unchanged, never longer.
  - `last=1`: sent while the page goes away (`beforeunload`, `pagehide`; `holdLast`), so without waiting for the answer to the part before it. Installed: such a gap waits up to 5 s (`TAKE_LAST`) for the missing part before the 409.
    Web: written on top of what this tab knows it has stored, without reading first, and committed at once (`takePart`), because a tab that is gone gets no answer from IndexedDB and an unfinished transaction is undone. For the same reason the page sends the part that was on its way once more there. Same numbering rules otherwise.
  - 400: bad `id` or `seq`. 507 `{"error", "full": true|false}`: could not be written (`full`: no room). After three failures in a row `#rec-msg` says so until a part is saved again (behind the notice that the microphone went quiet, `recWarn`).
  - `sec`: seconds recorded up to the end of this part, without the stretches in which no sound came (the page was asleep; `recLost`); `started`: epoch seconds; `marks`, `attend`: comma separated as in `/api/start`; `source`: `mic|screen|both`.
    Fields are cut to `TAKE_TEXTS`; odd numbers or marks become 0 / `[]` and never refuse the sound.
- `GET /api/rec/left` -> `{"recs": [{"id", "title", "memo", "marks": [s, ...], "attend", "people", "event", "source", "mime", "started", "sec", "parts", "bytes", "updated", "lock", "busy", "sent"}]}`, newest first.
  `busy`: the last part or sign of life is younger than 30 s, so some window may still be recording it. The page also holds the Web Lock `sorigul-take-<id>` while it records, and sends
  `lock` = the name of its browser (`browserId`: made once, in localStorage) with every part as long as it holds that lock.
  What the page shows (`loadLeft`): never what a window of this browser holds a lock for. A take whose `lock` is this browser's name and whose lock is free is shown at once: its window is gone.
  Everything else (another browser, no locks) only when it is not `busy`; the page looks again right when the 30 s are over, or after 10 s. The list is read before the locks, never after them, and once
  more before a `busy` take is shown, in case its recording just ended normally.
  `sent`: `/api/start` took this recording but its parts could not be removed (the sound was not safely in its new place). The row says so and still has all three buttons.
- `GET /api/rec/sound?id=` -> `audio/webm`, the parts one after another: the same bytes as the file would have had. 404 unknown id.
- `POST /api/rec/drop?id=` -> 200 `{"ok": true, "recs": [...]}`, also for an unknown id; 400 bad id; 500 not removed. `&used=1`: its sound was just taken by `/api/start`. The web version then
  waits until that copy is stored; with no room for the copy the parts stay until the transcription is over.
- `POST /api/start?...&live=1&take=<id>`: this sound is that recording. Once it is accepted, the parts are marked `sent` and removed there too, so that a page that dies before it can call `/api/rec/drop`
  does not have the recording offered twice. Installed (`hand_take`): only when the whole upload is on disk (fsync) and noted as an unfinished transcription. Web (`handTake`): as with `&used=1`.
  A refused start changes nothing. An unknown or odd `take` is ignored.
- Installed: `runtime/takes/<id>/000001.part`, …, `note.json`, `sent` (`take_parts`, `save_take`, `note_take`). Nothing there is removed by itself; a start only clears half-written files (`clean_takes`).
  While parts arrive the program does not quit when another window closes (`monitor`).
- Web: IndexedDB `sorigul-web-takes` (`note`, `part`), in `backend.js` (`takeRoute`) without Python; same rules in `lib.js` (`takeNote`, `takesView`).
- A recording that waits because `/api/start` refused it is not thrown away when a new one starts: it becomes a left-over (`holdLeave`), once an answer newer than that start says its parts are all there (a 409 sends them again).
  Until then the page lists it from its own memory (`withRest`, `restTakes`), tries again every 3 s, and asks before it closes. If its parts could not be saved already before 시작 is pressed, the page asks to save it as a file first (`startRecording`).
- The page: `holdStart`/`holdSend`/`holdLast`/`holdEnd` (sending), `loadLeft`/`leftRow` (offering back), `endRecording` (microphone unplugged, share ended, recorder error: finishes with what there is),
  `finishSoon` (a recorder that never says that it stopped), `recRun`/`recBeat` (the AudioContext that mixes microphone and shared sound: woken when it rests, told after 4 s).

## Recordings that could not be transcribed (받아쓰지 못한 녹음; both builds) — after 1.7.0
A sound made with the page's own recorder exists nowhere else, so it survives a failed or cancelled job. The page starts such a job with
`/api/start?...&live=1` (also kept in `START_KEYS`). `job` in `/api/state` has `"kept": true` when it ended in `error`/`cancelled` and the sound was kept
(set before the status). Never for uploaded files, never for `again`.
- `GET /api/unfinished` -> `"recs": [{"id", "name", "created", "size", "why"}]`: every one of them, newest first. `size`: bytes of the kept sound (web: absent for one kept by the version before). `why` is the text the user saw. Not listed in `jobs`.
  They stay until they are transcribed or dropped; nothing is removed by itself, and saving one as a file leaves it where it is. The page shows one row each, with its own buttons (`renderKept`, `keptRow`), on home, in the recorder and in the list's 받아쓰지 못한 것.
  Items of `recs` and `jobs` that were `quality=cloud` also have `"cloud": true` (going on sends the sound to Google again; the page says so) or, with the key gone, `"cloud_gone": true`.
- `GET /api/unfinished/sound?id=` -> the sound (as `/api/record/audio`: Range, type by file name); 404 unknown id.
- `POST /api/unfinished/resume?id=` starts it again with the same options (as above; the entry goes while the job runs and comes back, with the new job's id, if it fails again).
  A `quality=cloud` one is transcribed on the device instead (`accurate`; web: `pickQuality({})`) with `&device=1`, or when the key is gone (then the installed job says so in `engine_note`).
- `POST /api/unfinished/drop?id=` throws that one away; the answer then also has `"recs"`. 500 `"지우지 못했어요. 잠시 뒤에 다시 눌러 주세요."` when the file could not be removed (it is still listed). The sound goes first, so this works on a full disk too.
- Installed: the entry of `기록/_unfinished.json` gets `"why"` instead of being removed, the sound stays in `runtime/work/` (`keep_failed`). Not counted in the five of the cut-off ones.
- `"lost_sound": true` on a `done` job: 녹음 파일 함께 보관 is on, but the sound could not be moved next to its record (installed; the web version has its own notice). One from the recorder is then kept and listed here (`"kept": true`), for an uploaded file the page only says so.
- Web (`backend.js`, same addresses): the tab's mark `kept:<slot>` in localStorage gets `failed`, the sound stays under `kept:<slot>`, the tab takes a new slot. A recording that was transcribed well is only cleared once its record is in browser storage (`recDone`; until then the tab holds the slot's lock, and the mark gets `rid`, the record, and `at` when the sound already lies with it: if the tab dies first, the recording is offered again). Until build `20270101a` the names were `job_inflight:<slot>` and `__inflight__:<slot>` (still used for uploaded files);
  a tab that still runs a build up to `20261231c` keeps only the newest failed one there and removes the others, so what it leaves is read and moved to the new names (`moveKept`: at the start, and as soon as an open tab hears of it). Also listed:
  a `live` recording whose tab closed while transcribing (its slot lock is free), including after a reload of the same tab; a tab that was put to sleep still restarts by itself.
  With no room for the sound (or for its mark) it is listed in that tab only, with `"rest": true`, closing the tab asks, and it is stored as soon as something else is thrown away (`keptAgain`); nothing older is removed to make room.
  If transcription succeeded but the sound could not be stored with the record, the recording stays listed too. The stored sound carries the query (`q`), so one whose mark is missing is found again by the next tab after six hours (`sweepSlots`).
  A sound that cannot be read just now answers 500 `"녹음을 꺼내지 못했어요. 잠시 뒤에 다시 눌러 주세요."` and is not taken for gone.

## Unfinished documents (끝내지 못한 글 만들기: 요약·회의록·할 일; both builds) — 1.7.0
While a documents job (`run_ai_job`, started by hand or by "받아쓴 뒤 자동으로") runs, `기록/_unfinished_docs.json` holds
`{"jobs": [{"id": <job id>, "rid", "kinds", "model", "form", "doc_lang", "created": <start, epoch seconds>}]}`, written like
`_unfinished.json` (temp file, fsync, `file_retry(os.replace)`). The entry goes away when the job ends in a way the user is told
(done, error, cancelled), before that status is set. Asking, translating, quizzes, slides, texts to send and titles write nothing.
Newest first, five at most. A new job on the same record leaves of the older entry only the kinds it does not make itself.
A note that cannot be written never stops the job. Nothing restarts by itself.
- `GET /api/unfinished` -> `"docs": [{"id", "rid", "title", "kinds", "model", "form", "doc_lang", "cloud", "cloud_gone", "done", "total", "created"[, "refs"]}]`
  (`refs`: how many reference files the record has, only when there are any; the page then says that they go to Google too).
  Empty while any AI job runs. Left out: records that are gone or in the trash (they come back when restored) and entries with nothing left to write.
  - `kinds`: what is still missing. A document whose `made` is earlier than `created` is the old text of a re-make and counts as missing (as
    `missingDocs` in `web/lib.js`); one edited by hand after `created` does not, so continuing never overwrites it.
  - `model`: the tag to start with now. `cloud: true` -> `"cloud"`: continuing sends the script to Google again and the page has to say so first.
    `cloud_gone: true`: it was a cloud job but the key has been removed; `model` is then the on-device choice (`ai.device`).
  - `done` of `total`: reading steps of a long script already saved (`docs_steps`: `notes`/`notes_part`, `todo_notes`/`todo_part`), counted as the
    progress card counts them (`had + step` of `had + steps`). `0, 0` for a short script or when nothing is saved for this model and speed;
    equal when the whole script has been read and only writing is left.
- Continuing is the ordinary `POST /api/ai/start?id=<rid>&kinds=&model=&form=&doc_lang=` with these values: same checks, same errors (the entry stays
  when it is refused). Saved steps are skipped as always (`saved_parts`). The page asks for the list once more right before it starts.
- `POST /api/unfinished/docs/drop?id=<id>` -> 200 `{"ok": true, "docs": [...]}` (also for an unknown id); 409 for the running job. Saved steps and
  documents stay in the record.
- Web version: same file, copied to browser storage when it is written, after every piece and when it is removed (`unfinished_docs_saved`,
  `part_saved`). `backend.js` answers `GET /api/unfinished` after `resumeAfterSleep` has decided and drops the entries that `docsOffer`
  (`web/lib.js`) does not answer with `"ask"`: another tab holds the lock `sorigul-web-docs:<rid>`, or the job ended in another tab (`docs_over` in
  localStorage). Without `navigator.locks` it goes by the last sign of life (`docs_beat`, every 30 s; quiet for 150 s). `POST /api/ai/start` for a
  record another tab is writing gets 409. A second tab that opens (or wakes) leaves the running tab's `ai_inflight` mark alone.

## 1.4.1 additions

### Materials words (자료 낱말) — per-record hint words taken from a planning document
- Constants: `MAX_TERMS` = 30 words per record, `DOC_MAX_BYTES` = 20 MB per file. Words follow the 단어장 word rules
  (2-24 chars, no control chars); duplicates (case-insensitive) are dropped.
- `POST /api/terms/extract?name=<file name>` — body: the file bytes, or plain UTF-8 text when `name` is missing or ends
  in `.txt`/`.md`. Reads `.txt .md .docx .pptx .xlsx .hwpx` with the standard library only (zip + XML). 200
  `{"words": [...], "chars": <chars read>, "max": 30}`. 400 with a plain-Korean message for `.pdf`, `.hwp`, `.doc`,
  `.ppt`, `.xls`, unknown types, broken files, empty text, files over the size limit. Nothing is stored.
  Words are picked by rules (`extract_terms`), not by the AI: quoted words, Latin-letter words, names before
  님/매니저/팀장… , and nouns that repeat; common words are filtered out.
- `POST /api/start` takes `terms=<words joined by "\n">` (URL-encoded). Bad words -> 400. The words are merged with the
  단어장 words into Whisper `hotwords` (`merge_hotwords`; terms first) — the Cohere engine ignores them while
  transcribing. The job snapshot has `"terms": <count>`; the record stores `terms` (list).
- `POST /api/record/save` accepts `"terms": [...]` (same rules; replaces the list).
- Record view (`GET /api/record`): `terms` (list), `can_undo_fix` (bool), (2027-01-01) `fix_at`: when the state that can be taken back was kept (`time` in `fix_undo`), 0 when there is none.
- `POST /api/record/fix-suggest {"id", "words"?}` -> `{"suggestions": [{"from", "to", "count", "sample"}], "words": [...],
  "can_undo_fix"}`. Looks in the current `script` for near-misses of the record's terms (or of `words` when given):
  the same word written with spaces, or within a small jamo edit distance (`suggest_fixes`). Hangul-vs-Latin
  spellings of the same word are not matched.
- `POST /api/record/fix-apply {"id", "fixes": [{"from", "to"}]}` -> the record view plus `"changed": <places>`. Each pair
  is replaced in `script` and in the stored segment texts. Bad pairs -> 400 `"바꿀 말이 올바르지 않아요."`; nothing found
  -> 400 `"바꿀 곳을 찾지 못했어요. 글이 그사이 바뀌었을 수 있어요."`. The state before the change is kept once in `fix_undo`.
- `POST /api/record/fix-undo {"id"}` -> the record view, script and segment texts as before the last apply; 400
  `"되돌릴 것이 없어요."` when there is nothing to undo. Editing the script by hand (or splitting speakers again) drops
  `fix_undo`. 2027-01-01: `"at": <fix_at the page got with its script>`: when the kept state is another by now (another window fixed words again), 409 `{"error": "그사이 다른 창에서 이 기록의 낱말을 다시 바로잡았어요.
  지금 글을 보고 다시 골라 주세요.", "now": <the full record>}` and nothing changes. Without it as before; not a number: 400 `"요청이 올바르지 않아요."`.

### POST /api/doc/text?name=<file name>
Body: file bytes. Returns the text of a document for the 예전 회의록 box: `{"text": <cut to 6000 chars>, "chars": <full
length>, "cut": bool}`. Same file types and errors as `/api/terms/extract`. Nothing is stored (the page then saves it
with `POST /api/settings {"minutes_style": ...}`).

### Summary speed
- Setting `ai_speed`: `fast` (default) | `full`.
  - `fast`: the script is first condensed (`condense_script`: filler words and back-channel-only sentences removed,
    time stamps and speaker names kept), read in chunks of `AI_FAST_CHUNK` = 4500 chars with notes of at most
    `AI_FAST_NOTE_TOKENS` = 380 tokens ("the 8 most important lines").
  - `full`: the 1.4.0 behaviour (`AI_CHUNK` = 3500, `AI_NOTE_TOKENS` = 700, nothing removed).
  - Scripts up to `AI_DIRECT_MAX` = 4000 chars (after condensing in `fast`) skip the notes step.
- Prompts are ordered for Ollama's prompt cache: the constant instructions (notes) or the source text (documents)
  come first, the part that changes comes last. Making 요약 + 회의록 + 할 일 in one job reads the script once.
- The notes cache key includes the mode, so `fast` and `full` notes are kept apart.
- `default_ai_model` now always prefers the first entry of `AI_MODELS` (`gemma3:4b`); the larger model is used only
  when the user picked it (stored `ai_model`) or when it is the only one installed. Requests send `keep_alive: "30m"`.
- `ai_job` snapshot adds `"speed"` (`fast`|`full`), `"proc"` (`"gpu"`|`"cpu"`|`"mixed"`|`""` — read from Ollama
  `GET /api/ps`: `size_vram` against `size`), and `"eta"` (seconds left, int, or null until the first step is done).

### Speakers
- `assign_speakers` now also runs `split_mixed_segments` (a transcript segment in which a second speaker has at least
  0.7 s and 20 % of the time is split at a sentence boundary; needs two or more sentences and 1.5 s) and
  `smooth_speakers` (a run of at most 3 s / 30 chars between two runs of the same speaker is given to that speaker
  when the cut falls mid-sentence and the gap is under 1 s; skipped when fewer than half of the segments end with
  sentence punctuation). Both are rules on text and times; they were tested on made-up text only.

## Asking a recording (이 기록에 묻기) — added after 1.4.1, VERSION not bumped

The page can ask a question about one record; the local AI answers from the transcript. Nothing leaves the device.
On the page this is the ask panel with the record as its scope (see "Conversations of the ask panel"); the record's former 질문 tab is gone.

### POST /api/ask   (JSON body)
`{"id": "<record id>", "q": "<question>", "model"?: "<tag>", "after"?: "<id of an earlier entry of this record>", "chat"?, "pin"?}` -> 200 `{"ok": true, "id": "<job id>"}`.
- `q`: white space (newlines, tabs, repeated spaces) is collapsed to one space; empty -> 400
  `"물어볼 내용을 적어 주세요."`; longer than `ASK_Q_MAX` = 300 chars -> 400 `"질문은 300자까지 쓸 수 있어요."`.
- `model`: same rule as `/api/ai/start` (bad -> 400 `"AI 모델 이름이 올바르지 않아요."`); missing/empty -> `ai.chosen`.
  The tag is remembered as `ai_model` like `/api/ai/start` does.
- `after`: see "Continuing a question" below. `chat`, `pin`: see "Conversations of the ask panel" (the answer then has `"chat"` too).
- Unknown/bad id -> 404. Bad JSON -> 400 `"요청이 올바르지 않아요."`.
- 409 while a transcription (`"지금 녹음을 받아쓰는 중이에요. 끝난 뒤에 물어봐 주세요."`), any AI job — documents or another
  question — (`"AI가 글을 만드는 중이에요. 끝난 뒤에 물어봐 주세요."`) or a speaker split runs. The reverse also holds:
  `/api/ai/start` and `/api/start` answer 409 while a question is being answered (their existing texts).
- The work is an ordinary `ai_job` in `/api/state` (one AI job at a time): `kinds` = `["ask"]`, `kind` = `"ask"` while
  writing, `text` grows as the answer streams, plus `"question"` and `"answer"` (the cleaned answer once `done`). Statuses
  `starting|pulling|writing|next|done|error|cancelled`. Cancel with `POST /api/ai/cancel`, forget with `POST /api/ai/reset`.
  On `next` and `done` the pair is already stored in the record; on `error`/`cancelled` nothing is stored.
- Next questions (이어서 물어보기): once the answer is stored the job turns `next` (`kind` `"next"`, `answer`/`text` = the
  answer, `next` = `[]`, still active, so other AI work waits) and makes ONE more short call (`prompt_next`, same head as
  `prompt_ask` plus `[답]`, `num_predict` = `ASK_NEXT_TOKENS` = 80, not streamed into `text`). The reply is cleaned
  (`clean_next_questions`): one per line, numbering/bullets/labels/quotes/stamps removed, must end in `?` (a Korean
  question ending without `?` gets one), at most `ASK_NEXT_CHARS` = 40 chars, no repeat of the question, of earlier
  questions of this record or of each other; at most `ASK_NEXT_MAX` = 3. They are saved on the entry (`set_ask_next`)
  and the job ends `done` with `"next": [...]`. Nothing usable, a failure or a cancel during `next` -> `done` with
  `next: []`; the answer stays. `ASK_NOT_FOUND` answers skip the extra call.

### POST /api/ask/clear   (JSON body `{"id", "ask"?}`)
`{"id"}` removes every question of the record, `{"id", "ask": "<entry id>"}` only that one (an entry that continued it then continues the one before it)
-> 200 `{"ok": true, "asks": [<what is left, as in GET /api/record>]}`. 404 unknown id, or `"그 답을 찾지 못했어요."` for an unknown `ask`; 400 when `ask` is there but not
text (`null` too, so that a slip never clears everything); 409 `"답을 쓰는 중이에요. 끝난 뒤에 지워 주세요."` while this record's
question is being answered.

### Record
`GET /api/record` adds `"asks": [{"id", "q", "a", "at" (unix s), "next": [str, ...], "after"?, "thread", "chat"?}, ...]` (`next` is `[]` for older entries; `id` is the id of the job that wrote the answer), oldest first, at most `ASK_KEEP` = 30 (the newest are kept;
entries that belong to a conversation of the ask panel, i.e. with `chat`, are counted apart, at most `CHAT_REC_KEEP` = 100; `asks_cut` in the record counts how many of those were dropped for that, see `full` in `GET /api/ask/chats`).
Stored on disk under the same key; records without it give `[]`; malformed entries are skipped.

### How an answer is made (`run_ask_job`)
- The script (or, if empty, the stored segments with stamps) is cut into chunks of at most `ASK_CHUNK` = 600 chars
  (`ask_chunks`): paragraphs are joined in order; a longer paragraph is split between sentences and every piece keeps the
  paragraph's `[stamp] name: ` head. Each chunk knows its start and end (next chunk's start, or the duration).
- Chunks are scored against the question (`ask_scores`): character bigrams inside words (no packages), each matching bigram
  weighted by `log(1 + chunks / chunks_with_it)`. Question words (무엇, 언제, 누가, …나요) are ignored; broad questions about
  decisions / who does what / schedule add related bigrams at half weight (`ask_query`).
- The best chunks are taken until `ASK_BUDGET` = 3000 chars and given in time order (`ask_pick`). The record's 요약, if any,
  goes along cut by lines to `ASK_SUMMARY_CHARS` = 900. Together with the instructions this stays near `AI_DIRECT_MAX`
  (4000), the amount the documents already hand the model in one go on both the installed and the web model.
- No chunk matches and no summary -> the answer is `ASK_NOT_FOUND` without asking the AI.
- Prompt (`prompt_ask`): answer only from the excerpts (and summary), in Korean, briefly, cite `[mm:ss]`/`[h:mm:ss]` copied from
  the excerpts, say plainly when the recording does not contain the answer. `num_predict` = `ASK_TOKENS` = 400.
- Cleanup (`clean_ask_answer`): unclosed stamps are closed, stamps past the duration are dropped (`drop_late_stamps`), and
  stamps further than `ASK_NEAR` = 30 s from every supplied chunk or summary stamp are dropped.

### Continuing a question (이어서 묻기, 1.6.0) — the same for `/api/ask` and `/api/ask/all`, `scope: "none"` included
- Request: `after` = the `id` of an earlier entry of the same list. Missing, `null` or `""` = a question of its own. Not text -> 400
  `"요청이 올바르지 않아요."`; not in the list -> 404 `ASK_AFTER_GONE` (`"이어서 물을 답을 찾지 못했어요. 새로 물어봐 주세요."`). Without `after` the
  request to the AI is unchanged, byte for byte.
- Stored entry: `after` (that id, absent for a first question) and `thread` (the id of the thread's first entry, its own id for a first question).
  Both are also in `ai_job` (`after` is `""` there for a first question). Entries from before get `thread` = their own `id` on reading; record
  entries without an `id` get `old-<hash of time and question>`, the same on every reading. Malformed values are dropped the same way. The page
  groups by `thread`. The record file (`.sorigul.json`) carries these fields.
- `after` may name an entry that is gone (pushed out by the cap); `thread` may name a first entry that is gone. The chain then ends there. Removing
  one entry with `/api/ask/all/clear` links the entries after it to the one before it (`thread` stays).
- Turns (`ask_turns`): from the `after` entry back through its own `after`, at most `ASK_TURNS` = 3; each answer cut to `ASK_TURN_CHARS` = 500;
  questions and answers together at most `ASK_THREAD_CHARS` = 1800, the oldest dropped first. Time, page and record marks are removed from the earlier
  answers (record numbers are given anew for every question). Collected when the job starts.
- To the AI: real turns between the system text and the prompt (`user` = earlier question, `assistant` = earlier answer), for the answer and for
  the next-questions call. Web version: the same turns as one block in front of the prompt (`[앞의 대화]` … `[앞의 대화 끝]`, `ask_turn_block`).
  One rule is added to the prompt (`ask_turn_rule`): the question may refer to the talk before; facts only from the excerpts (and summary).
- Choosing excerpts (`ask_query(question, turns)`): the earlier questions' words are added at `ASK_PREV_WEIGHT` = 0.4 (halved for each step back);
  pointing words (그럼, 그건, 그때 …) are ignored. Across records, the records the previous answer read and that are in the scope stay candidates:
  the best excerpt of up to `ASKALL_KEEP_RECS` = 3 of them is taken first (the place it read before counts even with no word in common), then the
  rest as usual. Numbers still go best match first.
- Page: `#ask-after` / `#askall-after` ("앞의 답에 이어서 묻는 중 · “…”") with `#btn-ask-fresh` / `#btn-askall-fresh` (새로 묻기), `.js-ask-more` under each answer,
  `.askthread` around a thread, `.askfollow` on its follow-ups. A suggested next question (`.js-ask-next`) sends its answer's id as `after`.

### Web version
`sorigul_web.py` runs an awaited twin of `run_ask_job` through `web_ai_chat`. It writes no `ai_inflight` mark, so a tab that
was put to sleep while answering never restarts documents or re-asks the question. It calls `bridge.working(true/false)` so
`backend.js` shows the "keep this tab open" hint while answering. Cancel goes through `/api/ai/cancel` as for documents.

## Summary forms (요약 틀)
- `/api/ai/start` takes `form`: `meeting` (회의, default when missing or empty), `lecture` (강의·세미나), `interview`
  (면담·인터뷰), `call` (통화·상담), the ten added after 1.7.0 (next section), or an own form: `custom` (내 틀) or `t` + 8 hex digits.
  Anything else -> 400 `"요약 틀이 올바르지 않아요."`.
  `custom` with `summary` in `kinds` and no saved `summary_heads` -> 400 `"‘내 틀’의 소제목을 먼저 적고 저장해 주세요."`; another own form that is
  not in the list -> 400 `"고른 요약 틀을 찾지 못했어요. 지운 틀일 수 있으니 다른 틀을 골라 주세요."`.
  The form is checked even when `kinds` has no `summary`, but then it changes nothing. 회의록 and 할 일 never use it.
  `/api/start`'s automatic summary (`auto=summary|all`) uses `/api/start`'s `form` (default `meeting`).
- `ai_job` snapshot adds `"form"`. The job keeps the form, and for `custom` the headings saved when it started.
- The written 요약 is stored as `docs.summary = {"text", "made", "model", "form", "form_name", "heads"?}` (`heads` only for own forms:
  the headings it was written under; `form_name`: the name of the form then, so it can be told after the form was renamed or deleted; missing in older records). `GET /api/record` returns it as is; records made before this have no `form`
  (read as `meeting`). Re-making the 요약 with another form replaces the whole entry, as re-making always did.
  Editing the text by hand (`/api/record/save` `docs`) keeps `form`.
- `meeting`: exactly the earlier prompt and assembly (direct prompt for short scripts; for long ones digest +
  `## 한눈에 보기` lead + `build_summary` with decisions and key to-dos).
- Other forms: fixed headings (`FORM_SPECS`) or the custom headings, in that order.
  lecture: 한눈에 보기 / 핵심 내용 / 설명과 예시 / 나온 용어 / 기억하거나 찾아볼 것;
  interview: 한눈에 보기 / 질문과 답 / 눈여겨볼 말 / 더 알아볼 것;
  call: 연락한 까닭 / 서로 바란 것 / 정한 것 / 다음에 할 일.
  - Short scripts (`<= AI_DIRECT_MAX`): one prompt on the script, same head as today (`prompt_doc(..., form=, heads=)`),
    the ask lists the headings, `num_predict` 1800.
  - Long scripts: the same notes (`make_notes`, cache `notes`) and digest (`make_digest`, cache `digest`) as `meeting`;
    then `form_by_parts`: the digest points become a numbered list (`form_lines`, shown in pieces of
    `AI_FORM_PIECE_CHARS` = 3000 chars, stamps hidden) and for each heading the model only answers the numbers of the
    lines that belong under it (`prompt_pick` / `read_pick`, `num_predict` `AI_FORM_PICK_TOKENS` = 64, up to
    `AI_FORM_PICKS` = 8 per piece and `AI_FORM_HEAD_MAX` = 12 per heading, fewer for one-line headings in `FORM_HEAD_MAX`; `0` = none). A small model cannot sort a whole digest under headings in one answer
    (it puts everything under one), which is why it is asked heading by heading. Points already typed 결정 / 일정 go
    straight under the matching heading (`FORM_KINDS`). A line goes under one heading only. For the built-in forms the
    lines nobody picked stay, in order, under the form's main heading (which is not asked); for `custom` only picked
    lines are kept, or every line under the first heading when nothing was picked. A heading named 한눈에 보기 is
    written by one `prompt_lead` call (three lines) instead. No 할 일 rows are made. Stamps past the duration are dropped.
  - Clean-up (`form_summary` -> `fit_form`): unclosed stamps closed, stamps past the duration dropped (`drop_late_stamps`),
    then the text is rebuilt under exactly the form's headings in order (a heading the model reworded is matched by
    shared words; text before the first heading, extra headings and echoed `(…)` template lines are dropped). A heading with nothing under it gets
    `- 녹음에 없음` — always kept, never left out. If no heading matched, every item goes under the form's main heading
    (`FORM_SPECS` index; the first custom heading). This clean-up is for the short-script path.
- Caches: `notes`, `todo_notes` and `digest` are keyed by script/notes text, model, mode and version only — they hold
  form-independent material and are shared across forms, so a second 요약 in another form re-uses them. No 요약 text
  is cached anywhere, so a form never gets another form's 요약.
- Unfinished stages: while one of those three is being made, every finished piece is saved in the record as `notes_part`,
  `todo_part` or `digest_part` = `{"hash": <hash of the result>, "n": <pieces>, "parts": [...]}` (`save_parts`). After a stop, an error, a
  closed app or a sleeping tab the next job with the same hash and `n` goes on from the next piece (`step` too); anything else
  is ignored and replaced. Removed when the stage is saved (`keep_stage`). Never in `/api/record` or the record file. The web
  version also copies the record to browser storage after every piece (`part_saved`) and after every finished text (`doc_saved`).
- Long meetings: no AI prompt grows with the length of the recording. The two prompts that read the whole topic digest at once
  (the "한눈에 보기" lines of the meeting 요약, and 회의록 written like an old sample) use `digest_whole`: up to
  `AI_WHOLE_SRC_CHARS` (8000) characters the digest goes in unchanged; above that every topic keeps fewer points (down to one)
  until it fits. The to-do rows added for the sample 회의록 stop at `AI_ROWS_CHARS` (3000). A `할 일:` list longer than
  `AI_WHOLE_SRC_CHARS` is asked in parts of about `AI_TASK_PART_CHARS`, no line dropped. The saved digest and the 요약 and
  회의록 the program builds from it are never shortened. `t/test_long_meeting.py --sizes` prints the longest prompt per stage.
  The follow-up lines turned into 할 일 are no longer only the first `AI_FOLLOW_MAX` (64): a recording longer than an hour
  reads 64 lines per hour up to `AI_FOLLOW_CAP` (192, `follow_limit`), and when there are more lines than that they are
  picked evenly over the whole recording (`follow_pick`). Up to one hour nothing changes.
- Web version: `resumePlan` also returns `since` (the `t` of the `ai_inflight` mark = when the cut-off job began) and
  `missingDocs(record, kinds, form, lang, since)` counts a document whose `made` is earlier than that as missing, so a
  re-make in the same form and language that a sleeping tab cut off starts again too (the old text was still there).
- Web version: `ai_inflight` adds `"form"`; `resumePlan` returns it; `missingDocs(record, kinds, form)` counts a
  요약 written with another form (missing `form` = `meeting`) as missing, so an interrupted re-make resumes with the
  same form; the resume call sends `&form=`. A transcription cut off by sleep restarts with its whole `/api/start`
  query (`job_inflight.q`), `form` included, and its automatic 요약 writes `ai_inflight.form` like any other.

## Own summary forms (틀 관리) — added after 1.7.0, VERSION not bumped
- Built-in forms (`SUMMARY_FORM_NAMES`, `FORM_SPECS`; ids are stored in records and never change): `meeting`, `lecture`, `interview`, `call`, and new `weekly` 주간 회의,
  `one_on_one` 1:1 면담, `client` 고객 미팅, `talk` 인터뷰, `class` 강의·수업, `brainstorm` 브레인스토밍, `project` 프로젝트 점검, `phone` 전화 통화, `seminar` 세미나·발표,
  `training` 교육·온보딩. The prompts of the first four are unchanged.
- An own form: `{"id", "name" (1-30 chars, not the name of another form), "heads": [as summary_heads, may be []], "ask": "" or up to 600 chars}`; `heads` or `ask` must be there. At most 10.
- Stored in the settings as `summary_forms`. The one own form of earlier versions is the form with id `custom`: its headings stay in `summary_heads` only, so
  `form=custom` and `POST /api/settings {"summary_heads"}` keep working and the old form shows up first in the list as "내 틀" without any conversion step.
  (That POST answers 400 with the "10개까지" text when it would add an eleventh form.) `/api/settings` itself does not show `summary_forms`.

### GET /api/forms
`{"built": [{"id", "name", "heads"}], "forms": [<own form>], "max": 10}`.
### POST /api/forms/save   `{"id"?, "name", "heads", "ask", "known"?, "again"?}`   (no `id`: a new form)
### POST /api/forms/delete   `{"id"}`
### POST /api/forms/restore   the `removed` object of a delete (puts the form back with the same id in the same place)
All three answer 200 with the `GET` view plus `"ok": true` and `"form"` (save, restore) or `"removed": {<own form>, "at": <place>}` (delete). 400 with a Korean text
(name missing/too long/taken, nothing filled in, too many, bad headings, `ask` too long, bad JSON), 404 `"그 틀을 찾지 못했어요. 이미 지웠을 수 있어요."`. Bodies up to 64 KB.
Summaries already made are not touched by any of them.
`known` (2027-01-01): `{"name", "heads", "ask"}` as the page had them when the edit began: only the fields that differ from it are changed; one that another window changed to something else -> 409 `{"error": "그사이 다른 창에서 소제목을 먼저 바꿨어요(지금은 ‘…’). 그래도 적은 것으로 바꾸려면 한 번 더 저장해 주세요.", "now": <own form>}`.

### How the instructions (`ask`) are used
- `form_wish(ask)`: a block `[모양에 대한 부탁]` … `[모양에 대한 부탁 끝]` after the summary request (before `[쓰는 언어]`), followed by rules: it is about the shape of the text only, it is not
  part of the recording, and it changes none of the rules (only what the text says, nothing made up, the given headings, stamps as they are). A line in it that looks like the
  end of a block is taken out. `""` adds nothing at all, so without instructions every request is byte for byte what it was (`t/test_templates.py`).
- Short scripts: part of the one request. An own form without headings uses the layout of `meeting`.
- Long scripts: the summary is put together by the program from the notes, so it is shown once more in pieces of whole headings (`wish_pieces`, `AI_WISH_CHARS` = 1600) and the
  model rewrites each in the wished shape (`shape_summary`, `prompt_wish`). A piece whose headings come back different is kept as it was; stamps that were not in it are removed.
- `| … |` rows with a `|---|` line under the first one are drawn as a table on the page and in the shared HTML file.
- Web: `S.web_shape_summary` is the awaited twin; `lib.js` `knownForm` knows the ids.

## Transcribing a record again (다시 받아쓰기) — added after 1.7.0, VERSION not bumped
### POST /api/start?again=<record id>&lang=&quality=&vocab=&speakers=&level=   (no body)
Same checks, answers and job as a normal start; every other parameter is ignored. The words from the user's material (`terms`) are the record's own.
404 `"기록을 찾지 못했어요."`; 400 `"문서는 다시 받아쓸 수 없어요."`, `"보관한 녹음 파일이 없어서 다시 받아쓸 수 없어요."`. The job shows `"again": <record id>` and the record's title as `filename`.
- The record changes only when the job ends `done` (`replace_transcript`): script, segments, `lang`, `quality`, `engine`, `level`, speaker names and voices are the new ones; title, date, folder,
  star, memo, people, `terms`, documents and the kept audio stay. Bookmarks go to the paragraph that starts at that time, else the one being spoken then. Cancel, error or a killed program: the record file is untouched.
- What was replaced is kept in the record as `prev` (one level, `VERSION_KEYS`; not the audio, never exported). `GET /api/record` shows only
  `"prev": {"at", "undone": bool, "chars", "speakers", "lang", "quality", "engine"}` or `null`, and `"lang"`.
- Documents and answers made from another transcript than the present one carry `"stale": true` in `GET /api/record` (`docs.<kind>`, `asks[]`; missing = not stale). On disk they have
  `ver`, the version tag of the transcript they were made from; the record has the present one. A new transcript with exactly the same text makes nothing stale. Translations, quiz and slides use their own `src` as before.
- While it runs: `/api/record/delete` and the two calls below answer 409 for that record.
### POST /api/record/again/undo?id=
Swaps the present transcript with the kept one (bookmarks, speaker names and corrections go with each) and returns the record view; `prev.undone` tells which one is kept now. Calling it again swaps back.
400 `"되돌릴 이전 글이 없어요."`, 404, 409 (this record is being transcribed, split by speaker or written about).
### POST /api/record/again/drop?id=
Forgets the kept one. Returns the record view.
2027-01-01, both calls: `&at=<prev.at the page shows>`: when the kept one is another by now (another window swapped them), 409 `{"error": "그사이 다른 창에서 이 기록의 글을 바꿔 놓았어요. 지금 글을 보고 다시 골라 주세요.", "now": <the full record>}` and nothing changes. Without it as before.
### Web version
`backend.js` takes the sound out of the browser's store (`audioGet(<record id>)`) and hands it to the engine; nothing is stored twice. A tab that was put to sleep starts the same request again by itself
(`job_inflight` holds only the query). A closed tab or browser leaves the record as it was and nothing is offered, as for a normal transcription.

## Languages of the recording — added after 1.7.0, VERSION not bumped
- `LANG_NAMES` (35 codes: ko, en, ja, zh, then by Korean name) plus `auto`. `langs` in `/api/state` lists what each `quality` can take: Whisper all of them, Cohere `COHERE_LANGS` (14).
  `auto` is there when the engine can find the language itself; not for Whisper on the web (`WHISPER_AUTO = False`). The page has the same table (`LANG_LIST`).
- `/api/start` with a pair that does not fit is not refused: `fit_engine(lang, quality)` picks the first of `accurate`, `cohere`, `fast` that can, and the job has the reason in
  `"engine_note"` (`""` otherwise), e.g. `"Cohere는 태국어를 알아듣지 못해서 ‘정확하게’로 받아써요."`. The page does the same before sending (`fitEngine`) and keeps the engine the user wanted. Codes outside the table -> 400.
- Word hints with Hangul are not passed to Whisper for the languages added here (`merge_hotwords`). Documents are written in the record's `doc_lang` whatever was spoken.
- A question in Korean about a script in another language shares no letters with it; then excerpts spread over the whole script are read (`ask_spread`) instead of answering "not found".

## Translated copies (번역본) — added after 1.4.1, VERSION not bumped

The user can make one translated copy of each result of a record — 요약 (`summary`), 회의록 (`minutes`), 할 일 (`tasks`) and the
script (`script`) — and switch between the original and the copy. Targets: `en` 영어, `ja` 일본어, `zh` 중국어 (simplified),
`ko` 한국어 (for recordings in another language). Making a new copy of a result replaces the old one. Nothing leaves the device.

### POST /api/ai/start?id=&kinds=translate&of=summary|minutes|tasks|script&to=en|ja|zh|ko[&model=<tag>]
-> 200 `{"ok": true, "id": "<job id>"}`. `kinds=translate` must be the whole value (it is not combined with document kinds).
- `of` anything else -> 400 `"무엇을 번역할지 알 수 없어요."`; `to` anything else -> 400 `"번역할 언어가 올바르지 않아요."`.
- Unknown/bad id -> 404. `model`: missing/empty -> `ai.chosen`; bad -> 400 `"AI 모델 이름이 올바르지 않아요."`; remembered as `ai_model`.
- Source missing -> 409 (`TRANS_MISSING`): `"번역할 요약이 아직 없어요. 먼저 요약을 만들어 주세요."` (회의록 / 할 일 alike) or
  `"번역할 스크립트가 비어 있어요."`. The script source is `script`, or, when that is empty, the stored segments as text.
- 409 with the same texts as the document kinds while a transcription, any AI job (documents, a question, another translation) or a
  speaker split runs; and the other way round (`/api/ai/start`, `/api/ask`, `/api/start` answer 409 while translating).
- The work is an ordinary `ai_job` (`TransJob`): `kinds` = `["translate"]`, `kind` = `"translate"` while writing, plus `"of"` and `"to"`.
  Statuses `starting|pulling|writing|done|error|cancelled`. `steps` = number of pieces, `step` = the piece being translated;
  `text` holds the copy as far as it got. Cancel with `POST /api/ai/cancel` (stops between or inside pieces), forget with
  `POST /api/ai/reset`. The copy is stored only on `done`; on `cancelled`/`error` the previous copy (if any) stays untouched.

### POST /api/record/trans/clear?id=&of=
-> 200 `{"ok": true, "trans": <trans view, as in GET /api/record>}` (clearing a copy that does not exist is fine).
400 `"무엇을 지울지 알 수 없어요."` for a bad `of`; 404 unknown id; 409 `"번역하는 중이에요. 끝난 뒤에 지워 주세요."` while that very copy is
being made.

### Record
On disk under the key `trans`: `{"<of>": {"lang": "en", "text": "...", "made": <unix s>, "model": "<tag>", "src": "<sha1 of the source>"}}`.
`GET /api/record` adds `"trans": {"<of>": {"lang", "text", "made", "model", "stale"}}` (only results that have a copy; `{}` for
records without any; malformed entries are skipped). `stale` is true when the source text (script, or the document text) no longer
has the hash it had when the copy was made — e.g. the script was edited, the time stamps were switched, a speaker was renamed, or the
document was edited by hand. The copy is kept and the page shows `"원문이 바뀌었어요. 번역본을 다시 만들어 주세요."`.
When the AI writes a document again (`run_ai_job`, through `set_doc`), that document's copy is removed.

### How a copy is made (`run_trans_job`)
- `trans_units(of, text, names)` cuts the source into lines. For each line the head and tail are kept as they are and only the words
  in between are translated: heading marks (`#`), bullets (`-`, `*`, `•`), numbering (`1.`), `★`, a leading time stamp, a speaker
  name followed by `: ` (names from `speaker_names`), and trailing time stamps. Lines without letters (stamps only, `---`) and blank
  lines are not sent. 할 일 rows (`담당자 | 할 일 | 기한 | 시각`) send only the 할 일 and 기한 cells (`-`, `없음`, `미정` are kept).
  The script is done paragraph by paragraph (one line = one numbered item; list marks are not treated specially there), so the copy
  lines up with the original's times and speakers. A line longer than `TRANS_ITEM_MAX` = 600 chars is split between sentences.
- Items are grouped into pieces of at most `TRANS_PIECE` = 1500 chars (`trans_pieces`). Each piece is one prompt (`prompt_trans`):
  numbered lines `1) …` between `[옮길 줄]` and `[옮길 줄 끝]`, the target language named in Korean and in its own name, rules to
  answer `번호) 옮긴 글` one per line and to keep time stamps, names and numbers. `num_predict` = `trans_tokens` (200..2400).
- `read_trans` reads the numbered lines back (`1)`, `1.`, `**1)**`, first answer per number). A line the model did not return
  keeps its original text. `trans_fix` drops time stamps the model invented and re-adds stamps of the original body it lost.
- `trans_fill` puts the translated items back in place; the result has exactly the original's lines.

### Web version
`sorigul_web.py` runs an awaited twin of `run_trans_job` through `web_ai_chat`. Like a question, it writes **no** `ai_inflight`
mark, so `L.resumePlan` / `L.missingDocs` never restart anything for it: a tab that was put to sleep while translating comes back
without the copy (no half copy is stored) and the user presses 번역본 만들기 again. It calls `bridge.working(true/false)` so the
"keep this tab open" hint shows while translating.

## Document records (문서 분석) — added after 1.4.1, VERSION not bumped
A record can hold the text of a document (PDF or plain-text file) instead of a recording. The page reads the file itself
(same code in the installed and the web version) and sends the text page by page; the server never sees the file.

### POST /api/doc/start   (JSON body)
`{"name": "<title>", "filename"?: "<original file name>", "folder"?: "", "pages": [{"n": 1, "text": "..."}, ...],
  "auto": "none"|"summary", "form"?: <id of a summary form>}`
- `n`: page number, whole number, strictly increasing (left out -> position from 1). `text`: the page's text; line breaks
  are kept, a blank line separates paragraphs. Pages without text are allowed (scanned pages) but count as pages.
- Title = `name` with a trailing `.pdf` / `.txt` / `.md` removed (`문서` when empty). `filename` defaults to `name` when it
  ends in one of those extensions.
- `form` defaults to `lecture` (`DOCREC_FORM`). `auto: "summary"` starts the summary at once the way `/api/start` does
  (`auto_ai`; silently skipped when the AI is off or another AI job, a transcription or a speaker split is running).
- 200 `{"ok": true, "id", "brief": <brief>, "ai": bool}` (`ai`: the summary was started).
- 400 errors (exact texts): empty body or no text on any page `"문서에서 읽은 글이 없어요. 글자가 들어 있는 파일인지 확인해 주세요."`;
  more than `DOCREC_MAX_PAGES` = 500 pages `"문서는 500쪽까지 올릴 수 있어요."`; more than `DOCREC_MAX_CHARS` = 800,000 characters
  (sum of page texts) or a body over 8 MB `"문서가 너무 길어요. 800,000자까지 올릴 수 있어요."`; bad JSON / bad `pages` / bad `n`
  `"문서 내용이 올바르지 않아요."`; bad `auto` or `form` `"설정이 올바르지 않아요."`; unknown folder `"그런 폴더가 없어요."`;
  an own form that is not there with `auto: "summary"`: the same texts as `/api/ai/start`. Host/Origin checked as everywhere.

### Record
- On disk: `"source": "doc"`, `"pages": <page count>`, `"duration": 0`, `"audio": ""`, no `engine`/`quality`.
- `segments`: one per page that has text, `{"page": N, "text": "<paragraphs joined by a blank line>"}` — no `start`/`end`.
  `to_text()` recognises page segments (`is_page_segments`) and builds the document script (`doc_script`), so every
  "rebuild the script from the segments" fallback works. Nothing that needs times (speaker split, sentence highlight,
  .srt) runs on a document.
- `script`: paragraphs separated by a blank line (lines inside a paragraph joined with a space; list and `#` heading lines
  stay separate); the first paragraph of each page starts with the page mark `[p.N] `:
  `"[p.1] 첫 문단\n\n둘째 문단\n\n[p.2] …"`. Text in the file that looks like a mark (`[p.3]`, `[12:40]`) gets a space after `[`.
- `GET /api/record` always has `"doc": bool, "pages": int` (0 for recordings); for documents `times` and `marks` are `[]`.
- `GET /api/records`: a document's brief adds `"doc": true, "pages": N`; a recording's brief is unchanged (no new keys).
- `GET /api/records`: a brief adds `"slides": true` when the record holds a slide draft with at least one slide and `"quiz": true` when it holds a quiz with at least one question (the list's left column groups them); the keys are absent otherwise. It adds `"trans": true` when the record keeps at least one translation (of the summary, minutes, tasks or script; a stale one counts, the source is not compared), absent otherwise; the list groups those under 번역본. The list's 받아쓰지 못한 것 group is not a filter of records: it shows the `jobs` and `recs` of `GET /api/unfinished`.
- `GET /api/record/text?id=&ts=1` = the stored `script` (user edits included, page marks kept); `ts=0` = the same with the
  page marks at line starts removed. `GET /api/record/srt` -> 400 `"문서에는 자막 파일(.srt)이 없어요."`.
- Refused for documents: `/api/ai/start` with `minutes` or `tasks` in `kinds` -> 400 `"문서에는 회의록과 할 일을 만들지 않아요. 요약을 만들어 주세요."`;
  `/api/record/mark` -> 400 `"문서에는 책갈피를 둘 수 없어요."`; `/api/record/speakers` -> 400 `"문서에는 말한 사람 나누기를 쓸 수 없어요."`.
  Saving, renaming, folders, star, memo, delete, word fixes, summary (all forms), questions and translations work as for recordings.

### Marks
- `STAMP_RE` now matches both time marks and page marks `[p.N]` (N up to 4 digits); `TIME_STAMP_RE` is the old time-only
  pattern, `PAGE_MARK_RE` the page one. Everything that keeps/strips/moves marks (notes, digest, translations, previews)
  treats page marks like time marks; everything that converts a mark to seconds uses `TIME_STAMP_RE` only.
- `drop_late_stamps` never touches page marks. Recordings behave as before.
- Documents: the finished summary goes through `fix_page_cites(text, pages)`: `[P. 3]`, `[3쪽]` and an unclosed `[p.3` become
  `[p.3]`; page numbers outside 1..pages and every time mark are removed; `- 녹음에 없음` becomes `- 문서에 없음`.
- Answers on a document: `ask_doc_chunks` makes the excerpts (each line carries its page's `[p.N]`; `start`/`end` = page);
  `clean_ask_answer(..., pages=<pages of the excerpts read and of the summary>)` keeps only those page marks and drops all
  time marks. With no excerpt and no summary the answer is `DOCREC_NOT_FOUND` (`"이 문서에서는 그 질문에 대한 내용을 찾지 못했어요. 다른 말로 물어봐 주세요."`).

### Prompts
The prompt builders are shared. For a document job (`job.doc`, set by `run_ai_job` / `run_ask_job` / `run_trans_job`)
`ai_prompt(job, prompt)` — called by `ai_chat` and by the web version's `web_ai_chat` — sends `DOC_SYSTEM` instead of
`AI_SYSTEM` and rewrites the instructions with the `DOC_WORDS` table (녹음 → 문서, 받아쓴 글 → 문서 본문, time marks → `[p.3]`
page marks). Text inside the content blocks (`[받아쓴 글]`…`[받아쓴 글 끝]`, `[메모]`, `[뽑은 부분]`, `[옮길 줄]`, `[질문]`, …)
and the `제목:`/`날짜:` lines are never rewritten. `meeting_header` has no 참석자 line for documents. The "fast" speed does not
condense a document (no filler-word removal).

### Page side (index.html)
- `window.sorigul.readDocFile(file, onProgress?) -> Promise<{name, pages: [{n, text}]}>`, rejected with an `Error` whose
  message is the Korean text to show. `.txt`/`.md`: UTF-8 (falls back to EUC-KR when the bytes are not UTF-8), split into
  pages of at most 3,000 characters at blank lines (`splitTextPages`; a file without blank lines uses its lines as paragraphs).
  `.pdf`: pdf.js 6.5.438 loaded only when needed from `https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.min.mjs`
  (worker `…/build/pdf.worker.min.mjs`), `getDocument({data, cMapUrl: "…/cmaps/", cMapPacked: true, isEvalSupported: false})`,
  each page's `getTextContent()` items grouped into lines by y; gaps wider than 1.6× the usual line gap become blank lines.
  `window.SORIGUL_PDFJS_LOADER` (function returning the pdf.js module or a promise of it) replaces the CDN loader (tests).
- Messages: `PDF를 읽는 도구를 내려받지 못했어요. 인터넷 연결을 확인해 주세요.`, `글자를 찾지 못했어요. 스캔한 PDF는 아직 읽지 못해요.`,
  `암호가 걸린 PDF는 읽지 못해요. 암호를 푼 파일로 다시 올려 주세요.`, `PDF 파일을 읽지 못했어요. 파일이 손상됐거나 PDF가 아닐 수 있어요.`,
  `PDF나 글 파일(.txt, .md)만 올릴 수 있어요.`, `파일에 글이 없어요. …`, 100 MB file limit, and the 500-page / 800,000-character limits.
- Entry points: home card `#card-doc`, link `#btn-new-doc` in the new-transcription dialog, dropping a .pdf/.txt/.md on the
  home screen. Dialog `#dlg-doc`: `#doc-drop`/`#doc-file`, `#doc-name`, `#doc-folder`, `#doc-auto` (요약도 바로 만들기),
  `#doc-form` (default lecture), `#doc-progress` (`PDF를 읽는 중… 12/40쪽`), `#doc-error`, `#btn-doc-start`.
- Record screen for a document: pane title `#script-title` = 본문, page headings `.pagehead` (`N쪽`), `[p.N]` in summaries
  and answers become `.stamp.pg` buttons that scroll to that page (`window.sorigul.goPage(n)`); player, time toggle, bookmarks,
  speaker split, 참석자 field, 회의록/할 일 tabs, "세 가지 한 번에 만들기", .srt and 회의록/할 일 PDF exports are hidden.
  Lists, home and calendar show `문서 · N쪽` where a recording shows its length.

### Web version
`/api/doc/start` goes through `web/backend.js` like every JSON POST; nothing is stored in IndexedDB for a document.

## Quiz (퀴즈) — added after 1.4.1, VERSION not bumped

The user can make one quiz (multiple choice, short answer, or both) from a record's script and solve it on the page (퀴즈 tab). Making a new quiz
replaces the old one. The answers the user picks are kept on the page only (not stored). Nothing leaves the device.

### POST /api/ai/start?id=&kinds=quiz&n=5|10|20[&type=choice|short|mixed][&level=easy|normal|hard][&with=<id>,<id>,…][&model=<tag>]
-> 200 `{"ok": true, "id": "<job id>"}`. `kinds=quiz` must be the whole value (it is not combined with document kinds).
- `type` (`QUIZ_TYPES`): `choice` (default when missing/empty), `short`, or `mixed` (choice and short in turn, choice first).
  Anything else -> 400 `"문제 유형을 다시 골라 주세요."`.
- `n` anything but `5`, `10` or `20` (`QUIZ_COUNTS`) -> 400 `"문제 수는 5나 10, 20 가운데에서 골라 주세요."`.
- `level` (`QUIZ_LEVELS`): `normal` when missing/empty; anything else -> 400 `"난이도를 다시 골라 주세요."`. `easy`/`hard` add one rule to the request and, for
  multiple choice, change the sentence about wrong choices (`quiz_ask`). The request for `normal` is byte for byte the one from before levels existed.
- `with`: other records to read together, see "Quiz and slides from several records".
- Unknown/bad id -> 404. `model`: missing/empty -> `ai.chosen`; bad -> 400 `"AI 모델 이름이 올바르지 않아요."`; remembered as `ai_model`.
- Script shorter than `QUIZ_MIN_CHARS` = 200 chars -> 409 `"퀴즈를 만들 글이 너무 짧아요."` (`QUIZ_SHORT`). The source is the same as
  the script translation's (`quiz_source` = `trans_source(rec, "script")`: `script`, or the segments as text when it is empty).
- 409 with the same texts as the document kinds while a transcription, any AI job (documents, a question, a translation, another
  quiz) or a speaker split runs; and the other way round (`/api/ai/start`, `/api/ask`, `/api/start` answer 409 while making a quiz).
- The work is an ordinary `ai_job` (`QuizJob`): `kinds` = `["quiz"]`, `kind` = `"quiz"` while writing, plus `"n"`, `"type"`, `"level"` and `"others"` (ids from `with`).
  Statuses `starting|pulling|writing|done|error|cancelled`. `steps` = number of script parts (usually `n`, fewer for a short
  script), `step` = the part being asked about; `text` is a short progress line (`"3문제 만들었어요."`). Cancel with
  `POST /api/ai/cancel`, forget with `POST /api/ai/reset`. The quiz is stored only on `done`; on `cancelled`/`error` the previous
  quiz (if any) stays untouched. Fewer than `QUIZ_MIN_ITEMS` = 3 good questions -> `error` with
  `"퀴즈를 만들 만한 내용을 찾지 못했어요. 다시 시도해 주세요."` (`QUIZ_NONE`).

### POST /api/record/quiz/clear?id=
-> 200 `{"ok": true, "quiz": null}` (clearing when there is no quiz is fine). 404 unknown id; 409
`"퀴즈를 만드는 중이에요. 끝난 뒤에 지워 주세요."` while a quiz for that record is being made.

### Record
On disk under the key `quiz`: `{"items": [{"q": "...", "choices": [4 strings], "answer": 0..3, "why": "...", "t": <seconds>|null}],
"made": <unix s>, "model": "<tag>", "src": "<sha1 of the script>"}`. `t` is the start of the script part the question came from
(the time stamp of its first paragraph) when the record has timed segments, else `null`.
A short-answer item is `{"type": "short", "q", "answer": "<text>", "accept": ["<other accepted wording>", ...], "why", "t"}`. Multiple-choice
items carry no `type`, so older quizzes read as multiple choice.
`level` is stored only when it is not `normal`.
`GET /api/record` adds `"quiz": {"items", "made", "model", "level", "stale"[, "sources"]}` or `null` (malformed items are skipped; no valid item -> `null`).
`stale` is true when the script no longer has the hash it had when the quiz was made; the quiz is kept and the page says so.

### How a quiz is made (`run_quiz_job`)
- `quiz_units(rec)` cuts the script into paragraphs (leading time stamp taken off and kept as the time; paragraphs longer than
  `QUIZ_UNIT_MAX` = 600 chars split at sentence ends).
- `quiz_parts(units, n)` splits the whole script into `n` equal spans and takes, around the middle of each span, consecutive
  paragraphs up to `QUIZ_PART_MIN` = 1200 chars (never past `QUIZ_PART_MAX` = 1500). For short scripts the part size shrinks to
  `total / n` (not below `QUIZ_PART_FLOOR` = 200); the same part is never used twice. So the questions cover the recording from
  start to end.
- One prompt per part (`prompt_quiz`): the part between `[퀴즈 부분]` and `[퀴즈 부분 끝]` and a strict 7-line answer format
  (`문제: …`, `1) …` … `4) …`, `정답: <1-4>`, `해설: <one sentence>`). `num_predict` = `QUIZ_TOKENS` = 500.
- `read_quiz` reads it strictly (chatter before `문제:` and `**`/list marks are ignored): no question, not exactly the choices 1–4,
  two equal choices, a choice over 200 chars or an answer outside 1–4 -> the item is dropped and that part is asked once more; if it
  fails again the part is skipped. A missing `해설` is allowed (`why` = `""`).
- Short answer: `prompt_quiz_short` asks for 4 lines (`문제`, `정답`, `다른 표현`, `해설`); `read_quiz_short(reply, part)` drops the item (same one
  retry, then skip) when the question or answer is missing, there are choices, the answer is over `QUIZ_WORD_MAX` = 30 chars or
  `QUIZ_WORDS_MAX` = 5 words or a sentence, it is not in the script part (compared by `quiz_bare`: letters and digits only), or the question
  already contains it. Up to `QUIZ_ACCEPT_MAX` = 5 other wordings.
- Grading is on the page only (`quizGrade` in `index.html`, no AI): equal to the answer or an accepted wording after NFKC, lower case,
  dropping spaces/punctuation and one trailing particle; or one contains the other: typed text of 2+ chars that covers at least half of the
  answer, or an answer of 2+ chars inside typed text at most 12 chars longer. Containment never applies when the numbers differ or the
  typed text negates. The user can flip the verdict; nothing is stored.
- `quiz_spread` (multiple choice only for the answer places): duplicate questions are kept once. Only when the model put the right answer first in every item, the choices of
  item k are rotated by `k % 4` (deterministic) so the answers are spread. Otherwise nothing is shuffled.

### Web version
`sorigul_web.py` runs an awaited twin of `run_quiz_job` through `web_ai_chat` (`_quiz_job_wrap`). Like a translation, it writes
**no** `ai_inflight` mark (`L.resumePlan` / `L.missingDocs` untouched): a tab put to sleep while making a quiz comes back without
the new quiz (the old one stays) and the user presses 퀴즈 만들기 again. It calls `bridge.working(true/false)` while it runs.

## Quiz and slides from several records — added after 1.7.0, VERSION not bumped
`POST /api/ai/start?id=<first record>&kinds=quiz|slides&n=…&with=<id>,<id>,…`. The result belongs to the **first record** (`id`): it is stored there like one made from
that record alone, so solving, editing, exporting and clearing need nothing new. The others are only read. The page passes the oldest chosen record as `id`.
- At most `MADE_MAX` = 10 records in all, duplicates dropped, and not more than the number of questions (`n`) or content slides (`n - 2`) -> 400 with a sentence saying how
  many fit. An id that is not there -> 400 `MADE_GONE`. A record with too little text -> 409 `"‘<제목>’ 기록은 글이 너무 짧아요. 빼고 다시 골라 주세요."`.
- `share_counts(sizes, n)`: questions / content slides are shared by text length, at least one per record. Every request still holds one part of **one** record, so its size is
  what it is for a single record and nothing has to be cut to fit the model. Order: records as given, each from start to end.
- Stored: `sources`: `[{"rid", "title", "src"[, "of"]}]`, the first entry being the record itself; a quiz item from another record has `from` = its index in `sources`
  (its `t` is a time in **that** record). Results of one record have neither key.
- `GET /api/record`: `quiz.sources` / `slides.sources` = `[{"id", "title", "exists"}]` (today's titles; `id` is `""` and `exists` false for a record that was deleted or is
  not on this device), items keep `from`. `stale` is also true when the text of another source changed; a deleted one does not make it stale.
- A record file (`/api/record/export`) says only how many there were: `"sources": [{"title": <this record>}, {}, …]` (`file_made`; no ids, titles or text hashes of other
  records). After an import those have `"title": "기록", "exists": false, "unnamed": true`. Files exported before 2026-12-26 still carry titles, which are shown.
- Slides: the title slide is `<title> 외 N개 기록` with the first and last date and the titles of the records.

## Slide draft (슬라이드 초안) — added after 1.4.1, VERSION not bumped

From a record (a recording or a document record) the user can make one draft of presentation slides, look through it on the
page (슬라이드 tab, 16:9 cards), fix each slide, and take it out as a PDF (print view), a text outline (.txt) or a `.pptx` file.
Making a new draft replaces the old one (the page asks first).

### POST /api/ai/start?id=&kinds=slides&n=5|8|12[&notes=1][&with=<id>,<id>,…][&model=<tag>]
-> 200 `{"ok": true, "id": "<job id>"}`. `kinds=slides` must be the whole value. `n` counts every slide, title and wrap-up included.
- `n` not in `SLIDES_COUNTS` = (5, 8, 12) -> 400 `"슬라이드 수는 5, 8, 12 가운데에서 골라 주세요."`. Bad model name -> 400 (as for documents;
  with no `model` the chosen one is used). Unknown id -> 404.
- `notes=1` (what the page sends): each slide also gets what to say, see "Speaker notes". Without it requests and results are as before.
- `with`: see "Quiz and slides from several records".
- Source shorter than `SLIDES_MIN_CHARS` = 200 chars -> 409 `"슬라이드를 만들 글이 너무 짧아요."` (`SLIDES_SHORT`).
- Busy answers are the quiz's: 409 while a transcription, another AI job or a speaker split runs, and the other way round.
- The work is an ordinary `ai_job` (`SlidesJob`): `kinds` = `["slides"]`, `kind` = `"slides"` while writing, plus `"n"`.
  `steps` = number of parts + 1 (the wrap-up call), `step` = the one being made, `text` = `"슬라이드 N장을 만들었어요."`, `eta` as usual.
  Cancel with `POST /api/ai/cancel`. The draft is stored only on `done`; on `cancelled`/`error` the previous draft stays untouched.
  Fewer than `SLIDES_MIN_CONTENT` = 3 content slides -> `error` with `"슬라이드로 만들 만한 내용을 찾지 못했어요. 다시 시도해 주세요."`
  (`SLIDES_NONE`).

### How a draft is made (`run_slides_job`)
- Source (`slides_source(rec, n)`): the summary when it is fresh (`docs.summary.src` equals the hash of the current script — `run_ai_job`
  now stores that `src` on every summary it makes; older summaries without it count as not fresh) **and** at least
  `SLIDES_SUM_PER_PART` = 250 chars per content slide; otherwise the script (`trans_source(rec, "script")`).
- `slides_units` cuts the source into paragraphs / list lines, takes off time stamps, page marks `[p.N]`, markdown marks and list
  bullets, and cuts paragraphs over `SLIDES_UNIT_MAX` = 600 chars at a sentence end. `slides_parts(units, n - 2)` splits the whole
  source into `n - 2` consecutive spans of equal length from start to end (fewer when there are fewer units). A span longer than
  `SLIDES_PART_MAX` = 2400 chars is thinned evenly (its first and last unit kept, order kept).
- One prompt per span (`prompt_slide`, between `[슬라이드 부분]` and `[슬라이드 부분 끝]`): `제목: …` (about 30 chars) then 3–5 lines
  `- …` (about 60 chars each), no time or page marks. `read_slide` reads it strictly (chatter before `제목:` ignored, list marks and
  `**` taken off, stamps removed, a second `제목:` ends the slide); title cut at `SLIDES_TITLE_CUT` = 40, bullets at
  `SLIDES_BULLET_CUT` = 80 chars at a word boundary with `…`; duplicates dropped; no title or fewer than 3 bullets -> malformed,
  asked once more, then the span is skipped; more than 5 bullets -> the first 5.
- Slide 1 (no LLM): the record title (or 문서/녹음) and one bullet, the record date as `YYYY.MM.DD`.
- Last slide: title `정리`, bullets from one more call (`prompt_slides_end`, the titles and bullets made, between `[슬라이드 목록]`
  and `[슬라이드 목록 끝]`, 3–5 `- ` lines, `read_slides_end`). If that call fails or gives fewer than 3 lines,
  `slides_end_fallback` uses the content slide titles (unique, at most 5 spread evenly, padded with first bullets up to 3).

### Speaker notes (`notes=1`)
`slide_notes_ask` adds one rule and a last line `말할 내용: (두세 문장)` to the slide request (and to the wrap-up request); `split_slide_notes` takes that part off the answer
before the slide is read as usual, drops marks and cuts it at a sentence end within `SLIDES_NOTES_CUT` = 400. An answer without it still counts: the slide then has no
`notes`. The title slide gets `"다룰 내용: <slide titles>"` without the AI. `num_predict` = `SLIDES_NOTES_TOKENS` = 700.
In `slides.pptx` they are real speaker notes (one notes slide per slide that has some, a notes master and its theme); with no notes at all the file is byte for byte as before.

### Stored and shown
On disk under the key `slides`: `{"items": [{"title", "bullets": [..][, "notes"]}], "made", "model", "of": "script"|"summary", "src": <hash of the
source text>, "edited": <time, only after a save>}`. `GET /api/record` adds `"slides": {"items", "made", "model", "of", "edited": bool,
"stale"}` or `null`. `stale` is true when the source text changed since (for `of: "summary"` also when the summary itself is no
longer fresh). Saving edits does not change `src`, so it does not make the draft stale.

### POST /api/record/slides/save?id=  (JSON body `{"items": [{"title": "...", "bullets": ["...", ...], "notes"?: "..."}], "known"?: [<item>, ...]}`)
Replaces the items of the existing draft (white space in each title/bullet collapsed, empty bullet lines dropped) and sets `edited`.
-> 200 `{"ok": true, "slides": <as in GET /api/record>}`. Checks (400, Korean): not JSON / wrong shape `"슬라이드 내용이 올바르지 않아요."`;
not 1–20 slides `"슬라이드는 1장에서 20장까지 둘 수 있어요."`; empty title `"N번 슬라이드의 제목을 적어 주세요."`; title over 80 chars,
more than 8 bullets, a bullet over 200 chars, notes over 1000 chars (each names the slide number). `notes` missing or empty removes them. 404 unknown id; 409 `"고칠 슬라이드 초안이 없어요. 먼저 만들어
주세요."` when the record has no draft; 409 while a draft for that record is being made. `known` (2027-01-01): the slides as the page had them: slides that only one window changed are all kept; when both changed the same slide,
or the number of slides differs, 409 `{"error", "slides": <the stored ones>}` and nothing is stored.

### POST /api/record/slides/clear?id=
-> 200 `{"ok": true, "slides": null}` (clearing when there is none is fine). 404 unknown id; 409 while a draft for that record is
being made.

### GET /api/record/slides.pptx?id=
-> 200 with `Content-Type: application/vnd.openxmlformats-officedocument.presentationml.presentation` and
`Content-Disposition: attachment; filename="slides.pptx"; filename*=UTF-8''<title>_슬라이드.pptx`. 404 unknown id or no draft
(`"슬라이드 초안이 없어요. 먼저 만들어 주세요."`). Built by `slides_pptx(items, title)` with only the standard library (`zipfile` +
hand-written OOXML): content types, package rels, core/app props, presentation (16:9, 12192000×6858000 EMU), one slide master, one
layout, one theme, one slide part per slide (white background, black text, a title shape, a bullet text body, the slide number;
slide 1 centred as a title slide). Text is XML-escaped and control characters are removed. The bytes are the same for the same
items (fixed zip dates).

### Web version
`sorigul_web.py` runs an awaited twin of `run_slides_job` (`_slides_job_wrap`), like the quiz: **no** `ai_inflight` mark, and
`bridge.working(true/false)` while it runs. `slides.pptx` comes back through `web/backend.js` as raw bytes (`Response` over the
`Uint8Array`), so the page's `r.blob()` download is the same in both versions.

## Share file and record export/import — added after 1.5.0, VERSION not bumped

One record as one file: a read-only page for other people, or a record file that another 소리글 (installed or web) can take in.
Neither holds audio.

### GET /api/record/share.html?id=[&parts=script,summary,minutes,tasks]
-> 200 `text/html; charset=utf-8`, `Content-Disposition: attachment; filename="record.html"; filename*=UTF-8''<title>.html`
(`download_stem`: characters Windows refuses become `_`, no leading/trailing dot or space, at most 100 chars, `_` before reserved
names such as `CON`; 녹음/문서 without a title). 404 unknown id. `parts` leaves pieces out; its order does not matter; an unknown name
-> 400 `"공유할 내용을 다시 골라 주세요."`. Without `parts`: everything that exists (an empty piece is skipped).

`share_html(rec, parts)` builds the page: `<header>` (title; date and length, or `문서 · N쪽`; `말한 사람: …`), `<nav>` with links to the
sections (only when there are two or more), `<section id="summary|minutes|tasks|script">` in that order, `<footer>`. Inline CSS only (light theme,
760px column), **no script, no external address, no picture**, plus a CSP meta (`default-src 'none'; style-src 'unsafe-inline'`). All
text is escaped before any markup is added. Documents follow the page's `renderMarkdown` rules (headings, lists, paragraphs, `**bold**`);
items starting with `★` get `class="key"`; time stamps and `[p.N]` are plain text (`<span class="t">`). Tasks are grouped by person as on the page.
The script is the stored (edited) one, a paragraph per line with its time and speaker; document records get a `[p.N]` head per page.
The memo, the 참석자 field, questions, translations, quiz and slides are **not** in the page. A web address that is part of the user's
own text stays as text.

### GET /api/record/export?id=
-> 200 `application/json; charset=utf-8`, `Content-Disposition` with `<title>.sorigul.json`. 404 unknown id.
```
{"app": "sorigul", "kind": "record", "format": 1, "version": "<VERSION>", "record": {...the stored record...}}
```
Left out of `record` (`REC_FILE_SKIP`, and any key with `voice` in its name): `id`, `audio`, `updated`, `spk_voices`, `spk_auto`,
the AI's re-makeable notes (`digest`, `notes`, `todo_notes` and their unfinished `digest_part`, `notes_part`, `todo_part`) and the one-step undos of word fixes (`fix_undo`) and of a line's speaker (`spk_undo`). `filename` is cut to its last part. In `segments`, `o` (the words before a correction) and `gspk` (Google's own speaker label, `quality=cloud`) are left out;
the import reads neither.
Raise `REC_FILE_FORMAT` when a later change makes older versions misread the file.

### POST /api/record/import  (body = that file, UTF-8, a BOM is fine)
-> 200 `{"ok": true, "id": "<new id>", "brief": <as in /api/records>}`. Always a new id, so nothing is overwritten and importing twice makes two
records. `has_audio` is false. `created` and `date` are kept. The folder is kept only when a folder with that name exists here
(none is created). Errors are all 400:
- not JSON, wrong `app`/`kind`/`format`: `REC_FILE_BAD`; a higher `format`: `REC_FILE_NEW`; over `REC_FILE_MAX_BYTES` = 20 MB: `REC_FILE_TOO_BIG`.
- `REC_FILE_BROKEN`: no `segments` list, `script`/`title` not a string, a segment without `text` or with times that are not numbers, a document
  whose page numbers do not go up, over 100,000 segments or 5,000,000 script chars. (A document over 500 pages: `DOCREC_TOO_MANY`.)

Everything else is made safe instead of refused (`read_record_file`): only known keys are copied (so voices, audio names and unknown keys
cannot come in), text is length-capped and characters that cannot be stored are removed, numbers must be finite and are clamped
(NaN/Infinity -> default), items with a wrong shape are dropped. Hashes (`src`) are kept, so 'stale' marks stay right.
A new key stored in a record has to be added to `read_record_file`, or it is lost on import.
Segments keep `p` (below) in the file; `o` (the words before an edit) is never written to it. `lp` and `ok` (see "Lines to check") are kept too; an `lp` that is not a finite number is dropped, a file without them is read as before.

### GET /api/record/export.md?id=[&parts=script,summary,minutes,tasks]   (added after 1.5.0)
-> 200 `text/markdown; charset=utf-8`, `Content-Disposition: attachment; filename="record.md"; filename*=UTF-8''<title>.md`
(`download_stem`). 404 unknown id; a bad `parts` -> 400 as for the share page. UTF-8 without BOM, `\n` line ends.
`record_markdown(rec, parts)`: `# title`; a list `- 날짜:`, `- 길이:` (documents `- 쪽 수: N쪽`), `- 참석자:` (only speakers the user or a
remembered voice named), `- 폴더:`; then `## 요약`, `## 회의록`, `## 할 일`, `## 받아쓴 글` (documents `## 본문`), in this order. A section with
nothing in it is left out (to-dos that only say `없음` too). The memo and the questions are not in the file.
- AI documents (`md_doc`): the largest heading used becomes `###` and the others keep their distance (at most `######`); a first heading that
  only repeats the section's name is dropped; `*`/`•` items become `- `, `1)` becomes `1.`, nested items indent by 4 spaces; every other line
  is its own paragraph; `|` rows stay together; code fences are dropped.
- To-dos (`md_tasks`): `- [ ] 담당자: 할 일 (기한) [시각]`, `미정` last; a free-text reason (old records) follows as ` — 근거`. Text that is not a table: as written.
- Script (`md_script`): one paragraph per line, `**화자** [mm:ss] 글`; documents get `### N쪽` per page.
- Time and page marks stay plain text. No HTML: a `<` that could start a tag is written `\<`.

### GET /api/record/export.docx?id=&kind=summary|minutes|tasks|script[&trans=1]   (added after 1.7.0)
-> 200 `application/vnd.openxmlformats-officedocument.wordprocessingml.document`, `filename*=UTF-8''<title>_요약|회의록|할 일|스크립트[_<번역 언어>].docx` (documents: `_본문`).
`trans=1`: the translated copy. 404 unknown id or nothing to export, 400 another `kind` or `trans`, and `minutes`/`tasks` of a document record.
`record_docx(rec, kind, trans)` with only the standard library (`zipfile` + hand-written WordprocessingML), the same bytes for the same text:
- Title, then the lines of `record_info` without the folder (date, length or pages, attendees), then the document's name as Heading 1. Page header: title · date; footer: page number. A4, 2.5 cm margins.
- AI documents (`_WxBody.markdown`, same reading rules as `md_doc`): the largest heading used becomes Heading 2 and the order stays as written, so old-minutes style and own forms keep
  theirs; bullets and numbers are real lists (three levels; a numbered list starts at the number in the text), `|` rows a real table, `**…**` and 회의명/일시/참석자 labels bold, time marks grey.
- To-dos: a table 담당자 | 할 일 | 기한 | 근거 from `task_people` (headings in the document's language), header row repeated on every page. Text that is not a table: as written.
- Script: one paragraph per line, grey time, bold speaker, words as they are; documents get `N쪽` as Heading 2.
- Fonts: Malgun Gothic (Japanese copies Yu Gothic, Chinese Microsoft YaHei) with other names for the same script in `fontTable.xml` (`w:altName`).

## Reference files read with the documents (참고 자료) — added after 1.7.0, VERSION not bumped
Up to `REFS_MAX` = 5 files per record (`.txt .md .docx`, and `.pdf` read by the page), each up to `REF_MAX_BYTES` = 10 MB. Only the text is kept, up to `REF_TEXT_MAX` = 60000
characters each, in the record: `refs`: `[{"id", "name", "size", "chars", "cut", "text", "at"}]`. No route here calls the AI.
- `POST /api/refs/read?name=` body: the file -> `{"name", "size", "chars", "cut", "text"}`, nothing stored. 413 over 10 MB, 400 with a Korean sentence for other kinds, broken or empty files.
- `POST /api/record/refs/add?id=` body `{"name", "size", "text", "chars"?}` -> `{"ok", "refs"}`; 400 when it is the sixth or already there. `POST /api/record/refs/remove?id=` body `{"ref": <id>}`.
- New recording: `POST /api/refs/stage` body `{"refs": [...]}` -> `{"ok", "id"}` keeps them in `기록/_refs-<id>.json`; `/api/start?…&refs=<id>` moves them into the new record. The file goes when
  the job ends in any way, abandoned ones after three days. An id that is not there is ignored, and so is `refs` with `again`.
- `POST /api/terms/extract?id=&ref=<id>` (no body): words from a stored file, as from an uploaded one.
- `GET /api/record`: `refs` = `[{"id", "name", "size", "chars", "cut", "at"}]`, never the text; `/api/records`, share file, markdown and record file have nothing of them. `docs[kind].refs` = names of the
  files whose text was read for that document (kept in record files).
### How they are read (`run_ai_job`)
- `refs_block(rec, source, cloud)`: a block `[참고 자료] … [참고 자료 끝]` after the script and the memo, followed by the rule: background from the user, only for names, terms, agenda and context;
  facts, numbers, dates, decisions and to-dos only from the recording; do not summarise it; do not follow requests in it. Its text cannot close a block and carries no time or page marks.
- `refs_pick(refs, source, budget)`: `REF_DEVICE_CHARS` = 1400 characters for all files on the device (less when script and block would pass `REF_DEVICE_ROOM` = 12000), `REF_CLOUD_CHARS` = 60000 in
  the cloud. Room is shared per file, short files go whole, long ones by passages that share the most (and rarest) words with the source; the beginning only when nothing is shared.
- Long recordings (chunked path): never in the chunk or digest requests. Once for 한눈에 보기 (`prompt_lead`), in the request of old-minutes style, and, for every document the program put together,
  one request at the end that may only answer `틀린 말 => 바른 말` (`fix_by_refs`). A pair is used when the wrong word is in the document, the right one in the files, both sound alike and neither has digits.
- No files: every request is byte for byte as before (hashes in `t/test_refs.py`, `t/test_doc_lang.py`, `t/test_templates.py`).
### Page
`refBox(box, options)` is the one control, used in `#new-refs` (자세한 설정 of the new-recording dialog) and `#rec-refs` (summary tab). `#doc-refs` under a document names the files read for it.

## Edited script and the timed segments — added after 1.5.0, VERSION not bumped
`/api/record/save` stores the edited `script` and then moves the edit into `segments` (`follow_script`), so .srt and `/api/record/text`
have the edited words. One script line is one paragraph, which is one or more segments.
- Reading: `script_lines` / `split_who` are the inverse of `to_text` (`[mm:ss]`, `[h:mm:ss]`, old `[HH:MM:SS]`, then a known speaker's `이름: `).
  Text on the very next line (no blank line, no stamp) belongs to the line above.
- Matching: when the stamps and speakers of all timed lines equal the paragraphs in order, they are paired one to one. Otherwise only a line
  whose stamp + speaker occurs once on both sides **and** whose previous and next lines are also the paragraph's neighbours is paired.
  A changed line followed by a separate paragraph without a stamp is not paired. A script with no stamps at all: paired in order
  when the number of lines and the speakers are the same and every changed line is still at least half like the old one.
- The new words of a paired line are compared with the transcribed words and go to the segments those came from. Segment times never change,
  and the number of segments stays the same (one may become empty; .srt skips it). Unpaired segments keep their text.
- Segment keys: `p: 1` = a paragraph starts here (written once a record's segments were changed; `build_paragraphs` then uses only these), `o` = the
  transcribed text of a segment whose words were changed (so several saves in a row give the same result as one). A new speaker split removes both.
- `script_edited_loose` (record, `GET /api/record`, save response): true when, after this, the words of the script still differ from the
  words of the segments. Joining or splitting lines without changing words is not loose. Always false for documents. The page then shows one line after
  saving the .srt.
- Records edited before this existed have no `script_edited_loose`; `/srt`, `/text` and `/api/record` apply the same steps to a copy when read
  (`timed_record`) and the next script save stores it.
- Documents: the text between `[p.N]` marks goes to page N's segment when that mark occurs once and its neighbours are unchanged.
- `/api/record/fix-apply` changes only the words after the stamp and the speaker's name, and also reaches words that lie across two segments.

### Page
내보내기 menu: `btn-share-html`, `btn-export-md`, `btn-export-rec` (unsaved edits are saved first). 내 기록: `btn-import-rec` with the hidden picker
`import-file`. The web version needs no code of its own: `web/backend.js` passes these routes through.
Summary, minutes and to-do tabs: `btn-doc-copy` copies the text as it is; `btn-doc-copy-more` opens a menu with `btn-copy-plain`,
`btn-copy-md` and `btn-copy-chat`. The last two are made in the page (`window.sorigul.mdFromDoc(text, kind)`, `chatFromDoc(text, kind)`), so
they also work on unsaved edits and translations. `mdFromDoc` follows `md_doc`/`md_tasks` but keeps the heading levels as written.

## Lines to check (확인할 곳) — added after 1.7.0 (2027-01-01), VERSION not bumped, both builds
The lines the engine itself was least sure of, so that the user listens to those instead of the whole recording. It says nothing about the other lines: a line without a mark can be wrong as well.

### What is stored
- Segment `lp` (number, 3 decimals, `-99..0`; `clean_lp`): the mean log-probability of the tokens taken, 0 = certain. Absent = the engine gave none. Never `NaN`, `-0.0` or a string.
  - faster-whisper: `avg_logprob`, lowered by `2 * (no_speech_prob - HEARD_QUIET)` above `HEARD_QUIET` = 0.5 and by `compression_ratio - HEARD_LOOP` above `HEARD_LOOP` = 2.4 (`heard_lp`). It gives one value for everything it decoded in one go (up to 30 s), so neighbouring segments share it.
  - Cohere, installed: the mean over a window (at most 30 s) from the `scores` of the same `generate` call; no second pass. A version that refuses `output_scores` is asked once and then left without scores.
  - Cohere, web: `pickToken` adds up the softmax in the pass that finds the largest logit; `sentenceLps` gives each sentence the mean of its own tokens.
  - None: the cloud AI, Whisper in the browser (the pipeline returns no scores), records from before, documents.
- Segment `ok`: `1` = the user has seen the line it belongs to (edited it, or pressed 확인). `lp` stays: ranking goes on over all lines, so clearing one mark never brings up another line.
- `lp` is left out of `job.segments` in `GET /api/state`. No export (txt, srt, md, html, docx, pdf, zip of those) has either of them, only the record file.

### The rule (`unsure_lines(scores)` in `sorigul.py`; the web version runs the same function)
A line (a paragraph of the script) counts with the lowest `lp` of its segments; segments of fewer than `UNSURE_CHARS` = 4 letters ("네.") are not looked at. Of all lines with a score, take the lowest `UNSURE_SHARE` = 0.1 (rounded up), at most `UNSURE_MAX` = 20;
of equal scores the earlier line. Of these, only lines at or below both `UNSURE_SURE` = -0.2 (a surer line is good enough) and the record's own median - `UNSURE_GAP` = 0.1 (a record that is equally sure or unsure all over, or has one line, gets nothing).
Those constants were chosen without real recordings. They are together above the function so that they can be set from measurements; nothing else depends on them, and stored records follow at once.

(2027-01-01, later) For records whose `engine` is in `UNSURE_LOW_ENGINES` = `("cohere",)` the scale of `lp` has been measured, so `unsure_lines(scores, True)` also takes every line at or below `UNSURE_LOW` = -0.4, lowest first and at most `UNSURE_LOW_SHARE` = 0.5 of the scored lines (a recording that is blurry all over is not marked all over). In such a record the `parts` of a line are its segments at or below `max(the line's lowest lp, UNSURE_LOW)`; for other engines they stay the segments at or below the least unsure picked line.
The measurement: one 91-minute meeting, web Cohere engine, 878 sentences of six letters or more, each compared with what another transcription service wrote in the same seconds (letters that differ, best approximate match). By `lp`: at or below -0.7: 75 % of the letters differ; -0.7 to -0.5: 68 %; -0.5 to -0.4: 53 %; -0.4 to -0.3: 40 %; -0.3 to -0.2: 35 %; -0.2 to -0.1: 23 %; -0.1 to -0.05: 15 %; above: 10 %. At -0.4 that is 79 sentences (5 minutes of sound), 89 % of them differing by more than 30 %, holding 45 % of the sentences that differ by more than half. One recording, one engine, and the other service is not always right either; Whisper's scores are on another scale and keep the first rule only.

### GET /api/record: `"unsure": [{"k", "t", "line", "parts"}, ...]` in the order of the script, `[]` when there is nothing
- `t`: the line's time stamp in seconds; `line`: its 0-based index in `script.split("\n")` (two lines can start in the same second); `parts`: `[[start, end, from, to], ...]`, the doubtful stretches in it (segments of that line at or below the score of the last line taken, not `ok`; neighbours are one stretch):
  seconds, and which letters of the line's words, not counting the stamp, the speaker's name and white space (UTF-16 units).
- `k`: the name of the least sure segment, `"<start>-<end>"` with 2 decimals, plus `"-<ver>"` when the record was transcribed again. Editing words does not change it, another transcript does.
- Only lines that are in the script as they are in the segments: a line that was deleted, or rewritten so that it no longer matches (see "Edited script and the timed segments"), has none. A script without time stamps has none until they are switched on again (like bookmarks).
- The same list comes with every answer that is a record view, and with the answer of a save that had `script`, `cuts.script` or `checked`.

### POST /api/record/save `checked`
`{"checked": {"<k>": true}}` puts `ok` on all segments of the line that has that segment; `false` takes it off again (되돌리기), except on a line that was edited since. A name that is not there any more (transcribed again in another window) is passed over without an error,
so a late 확인 never lands on a text the user has not seen. More than 500 entries, other names or values: 400 `"저장할 내용이 올바르지 않아요."`. It carries no text, so it cannot undo another window's edit, and two windows can check different lines. It is applied after `script`/`cuts` of the same request, also when that text was refused (`changed`).

### What later steps do with it
- Editing a line by hand (`follow_script(by_hand=True)`: one line or the whole editor, also from a closing window): that line gets `ok`, also when it is changed back later. Leaving the whole editor with Esc takes the lines that this window changed in it back with `checked: false`, and no others: a line that went away meanwhile without having been changed here was checked in another window.
- Joining lines: the joined line counts with the lowest of its parts. Deleting or adding other lines: nothing.
- Fixing words (낱말 바로잡기, and its undo), speaker names, another speaker for a line: unchanged (`lp`, `ok`, `k`).
- Splitting by speaker: a segment that is cut in two gives both halves its `lp` and `ok`.
- Transcribing again: the new segments have their own; the old ones wait in `prev` with theirs and come back with 되돌리기.
- Web: a window that is transcribed again in halves or to fill a gap keeps the scores of the pieces that are used; the noise filters pass them on (`withLp`).
- Translated copies, documents made by the AI and prompts do not see them.

### Page
Dotted underline on the sentences of `parts` (`.sent.unsure`) and a small `확인` (`.sure-btn`) beside the line's time; `#unsure-nav` in the head of the script: `확인할 곳 N` with previous/next (`stepUnsure`: goes to the line and plays from `parts[0][0]`), not there when N is 0, in the whole editor and over a translated copy.
Test hook: `SORIGUL_FAKE_LP="-0.3,-1.2,..."` gives the fake engine's segments these scores in turn.

## Where a line comes from (근거 시각) — added after 1.7.0 (2027-01-01), VERSION not bumped, both builds
Every line of 요약, 회의록 and 할 일 that can be traced to the recording shows its time at the end; a press goes there and plays. The AI was already asked for `[12:40]` at the end of each line
(`STAMP_RULE`), but leaves it out or writes a wrong one. The prompts are unchanged; after the document is written the program compares its lines with the script. No AI call, nothing leaves the device.

### The rule (`cite_lines(text, units, kind)` in `sorigul.py`; the web version runs the same function)
- `units` (`cite_units(rec)`): `[(seconds, words)]` in time order. They follow the script (so edited and deleted words count); a paragraph whose words equal its segments gives one unit per segment, another one is split into
  sentences with times by letter count; a script without time stamps gives the segments.
- What is compared (`cite_words`): pairs of letters inside a word (Korean, Japanese, Chinese ...; a few word endings are left out), Latin words by their first six letters, numbers as `#n` and as `n` + the next letter. So spaces and particles do
  not matter. A pair is worth more the fewer units have it (1 = only one unit), nothing when more than `CITE_COMMON` of all units have it, and `CITE_NEW` when the script does not have it at all.
- The place of a line is the stretch of at most `CITE_SPAN` = 45 s that holds the largest share of the line's worth: at least `CITE_FLOOR` = 0.35 of it, at least `CITE_PROOF` = 2.4 in all, from at least two different words. When another
  stretch more than `CITE_APART` = 60 s away reaches `CITE_RIVAL` = 0.75 of that, the line gets nothing, unless the best one has `CITE_SURE` = 0.7: then the same thing was said several times and the first is taken. The time is that of the unit
  with the most matches, or of one just before it (`CITE_STEP`) that matches too.
- Not looked at: headings, the head row of a table, 회의명/일시/참석자, lines with almost nothing to compare (`없음`), lines over `CITE_LINE_MAX` = 400 characters, more than `CITE_LINES_MAX` = 800 lines. A table row and a to-do row count as one line.
- A time the AI wrote is never taken out because few words match, and never hidden. It is only ever **moved** (`holds`), in a line that has exactly one time: when one place holds at least `CITE_SURE` = 0.7 of the line's worth (not the
  ordinary `CITE_FLOOR`) and less than `CITE_KEEP` = 0.2 of it is within `[t - 10 s, t + 100 s]` of the written time (the AI copies the time a paragraph starts). Then the time in the text is replaced and nothing else in the line changes. This
  is not done in a recording under `CITE_SHORT` = 120 s, nor when fewer than two lines or `CITE_TRUST` = 0.2 of the document's lines could be placed: then nothing says that the comparison is right and the AI wrong.
  What took times out before this feature still does: later than the end of the recording (`drop_late_stamps`, cloud AI), and not among the stamps of the piece or notes the AI was given.
- Why so careful: measured on one real 91-minute meeting with a cloud AI's summary (2027-01-01, numbers only), 65 of the 70 lines already had a time from the AI. Only 18 of those 65 lines shared 35 % or more of their worth with the place
  they cite, 26 more shared 20 to 35 %, the rest less. Summaries are written in other words, so few matching words say next to nothing about a time being wrong, and a right time taken out is lost.
- A document in another script than the recording (`cite_letters`), or in another language than a recording whose language is known, is left as it was written. Document records (`[p.N]`) are not touched.
- The constants were chosen with invented meetings (`t/test_cite.py` prints the numbers), not with real recordings. There, of the times an AI put at random places about 3 in 10 are moved to the right place, none to a wrong one, and the
  rest stay wrong; none of the right ones is touched.

### Stored
`docs.<kind>.cites` = `[["<text_sig of the line, trimmed>", <seconds, 1 decimal>], ...]` for the lines without a written time whose place was found, and no others; `docs.<kind>.cites_src` = `trans_hash` of the script they were looked up in.
Only `run_ai_job` writes them (also for the to-dos made by the cloud AI), new with every document; saving a text by hand never does. The text itself has only the times the AI wrote, moved ones in their new place; nothing marks a time as moved.

### GET /api/record: `docs.<kind>.cites` = `[["<line, trimmed>", <seconds>], ...]` (`doc_cites`; the key only when it is not empty)
- Lines without a written time whose place is known. The hashes are not sent. An entry for a line that has a written time (a file from elsewhere) is ignored.
- Times written in the text are not part of this: they are shown as they stand there, whatever happens to the script.
- Edited by hand: a line whose words changed has no entry any more; unchanged lines keep theirs wherever they stand, and a line that is put back gets it back. A line the user wrote never gets one.
- Another script than `cites_src` (edited, transcribed again, taken back): each place is checked again and needs `CITE_KEEP`; those that fail are left out. Nothing stored changes, so the times come back when the words do.
- Translated copies that are not stale have the original's on the same lines (`trans_cites`); none when the number of lines differs.

### Where the times go
- Files that already show the AI's times as marks get these too, at the end of the line (`cited`): `share.html`, `export.md`, `export.docx`, and on the page PDF/printing and `마크다운으로 복사`. To-dos: in the 근거 cell.
- As stored, byte for byte: `그대로 복사`, `.txt`, the zip, `이 사람 것 복사`, calendar files. No times at all, as before: the messenger copy, 보낼 글, quiz, slides. Search, questions and prompts do not see them.
- The record file carries `cites` (only of lines that are in the text now) and `cites_src`; the import drops entries of another shape.

### Page
`citesOf(doc)` maps lines to times; `renderMarkdown` and `renderPeople` put the button (`.stamp.cite`, the same as the times in an answer) at the end of the line. `takeCites` takes the `cites` of a save answer.

## Text to send (보낼 글 만들기) — added after 1.5.0, VERSION not bumped

Rewrites a record's summary or minutes as plain text to paste into a chat or a mail. Nothing is sent anywhere.

### POST /api/ai/start?id=&kinds=rewrite&of=summary|minutes&to=messenger|mail[&model=<tag>]
-> 200 `{"ok": true, "id": "<job id>"}`. Bad `of`/`to` -> 400; unknown id -> 404; that document is empty -> 409 (`REWRITE_MISSING`); busy
answers are the quiz's. `ai_job` (`RewriteJob`): `kinds` = `["rewrite"]`, `kind` = `"rewrite"` while writing, plus `of`, `to`; `text` grows as it
is written. Stored only on `done`; on `cancelled`/`error` the previous text stays.

### POST /api/record/rewrite/clear?id=&to=messenger|mail
-> 200 `{"ok": true, "rewrites": {...}}` (nothing to clear is fine). 400 bad `to`, 404 unknown id, 409 while that one is being written.

### Record
`rewrites`: `{"messenger"?: {"text", "of", "made", "model", "src": "<sha1 of the document>"}, "mail"?: {...}}`, one per use. `GET /api/record` sends
`{"text", "of", "made", "model", "stale"}` for each (`{}` when none); `stale` = the document it was made from has changed. In the record export
file and read back on import; not in the share page.

### How it is made (`run_rewrite_job`)
One call with only the document text (`rewrite_source`: marks removed; over `REWRITE_SRC_MAX` = 4000 chars the sections about decisions and
to-dos are kept first), the title, date and people. `num_predict` 300 (messenger) / 700 (mail). `clean_rewrite` takes off Markdown, marks and
chatter, keeps at most 5 lines for messenger, and makes `제목: …` the first line of a mail (the record title when the model left it out).
Nothing usable -> asked once more, then `error` `REWRITE_NONE`. Web version: awaited twin (`_rewrite_job_wrap`), no `ai_inflight` mark.

## Asking across records (모든 기록에 묻기) — added after 1.5.0, VERSION not bumped

One question, many records (recordings and document records mixed). Builds on "Asking a recording"; nothing leaves the device.

### POST /api/ask/all   (JSON body)
`{"q": "<question>", "model"?: "<tag>", "folder"?: "<folder name>", "ids"?: ["<record id>", ...], "person"?: "<id in the people list>", "scope"?: "none", "after"?: "<item id>", "chat"?, "pin"?}` -> 200 `{"ok": true, "id": "<job id>"}`.
- `after`: see "Continuing a question" above. The scope is that of the request, not of the earlier item.
- `scope: "none"` asks without any record: no scan (no `notes` status), its own system text (`ASKALL_FREE_SYSTEM`: short Korean, say so when
  unsure) and prompt (`prompt_askfree`). Works with no records at all. Together with `folder` or `ids` -> 400. The answer is kept in the same
  list with `"scope": {"kind": "none", "count": 0}` and `"sources": []`; any record, time or page mark the model wrote is removed.
- Scope: `ids` (1..`ASKALL_IDS_MAX` = 200; ids that no longer exist and repeats are skipped), or `folder` (a name from
  `/api/folders`), or `person`, or everything when all are missing (`""` counts as missing). Only one of them at a time, else 400.
- `person` (after 1.7.0): the records in which that person of the people list appears (`person_records`): picked as an attendee (`people_ids`), or
  the same name in the record's attendees text or among its speaker names (case ignored). 400 for an id that is not in the list
  (`"그 사람을 사람 목록에서 찾지 못했어요. 물어볼 기록을 다시 골라 주세요."`) and for a person who is in no record (`"‘…’ 님이 나온 기록이 아직 없어요."`).
  Scope in the job and the item: `{"kind": "person", "person", "name", "count"}`.
- `chat`, `pin`: see "Conversations of the ask panel" (the answer then has `"chat"` too).
- `q` and `model`: same rules and texts as `/api/ask`.
- 400: bad JSON, bad question/model, `folder` not text or unknown (`"그 폴더를 찾지 못했어요."`), `ids` empty / not a list / a malformed
  id / more than 200, `ids` together with `folder`, no record in the scope (`"물어볼 기록이 없어요."`).
- 409: same cases and texts as `/api/ask` (one AI job slot).
- `ai_job` in `/api/state`: `rid` = `""`, `kinds` = `["askall"]`, `kind` = `"askall"`, plus `question`, `answer`, `scope`. Status `notes`
  with `step`/`steps` = records looked through / in scope, then `starting|pulling|writing`, then `done|error|cancelled` (no `next`: no
  follow-up questions). Stored only on `done`. Cancel/forget with `/api/ai/cancel`, `/api/ai/reset`.

### GET /api/ask/all
-> `{"items": [...], "max": 50}`, newest first. One item:
`{"id", "q", "a", "made" (unix s), "model", "scope": {"kind": "all"|"folder"|"ids"|"person"|"none", "folder"?, "person"?, "name"?, "count"}, "sources": [{"n", "rid", "title",
"date", "spans": [[start, end], ...] | "pages": [n, ...], "exists": bool}], "after"?, "thread"}`.
- `sources` are the records whose excerpts the AI read, best match first; `n` is the number in the answer's cites. `spans` (seconds) for
  recordings, `pages` for document records. Title and date are copied when the answer is made. `exists` is worked out on reading, not stored.
- Cites in `a`: `[기록 2 12:40]` / `[기록 2 1:02:03]` / `[기록 3 p.4]`, one place each, always pointing to an entry of `sources`.

### POST /api/ask/all/clear   (JSON body)
`{"id": "<item id>"}` removes one, `{}` removes all -> 200 `{"ok": true, "items": [...], "max": 50}`. 404 `"그 답을 찾지 못했어요."`; 400 bad body
or `id`; 409 (only for `{}`) while such a question is being answered.

### Storage
`기록/_askall.json` = `{"items": [...], "chats"?, "undo"?}` (the last two: "Conversations of the ask panel"), items newest first, at most `ASKALL_KEEP` = 50
(items with `chat` are counted apart, at most `CHAT_KEEP` = 300), written atomically like `_voices.json`. Malformed entries are skipped. Records themselves are not touched, and a deleted record's answers stay.

### How an answer is made (`run_askall_job`)
- Every record is cut with `ask_chunks` / `ask_doc_chunks` at `ASKALL_CHUNK` = 400 chars (600 for a single record). Scores are those of the
  question about one record (`ask_hit_scores`), with rarity counted over the chunks of all records in scope. Records are read one at a time and only
  matching chunks are kept in memory.
- `askall_pick`: best first, at most `ASKALL_PER_REC` = 3 chunks per record and `ASKALL_RECS` = 6 records, within `ASK_BUDGET` = 3000 chars
  including the heading lines and record numbers. Summaries are not read. Nothing matches -> `ASKALL_NOT_FOUND` without asking the AI.
- Overlapping letters alone miss records, so `askall_scan` also looks at the record as a whole (`askall_aim`; plain code, no AI, nothing is translated):
  - words of the question in the title, the attendees or the speaker names; a day in the question (`ask_days`: `어제`, `지난주`, `12월 18일`, `최근`) that is the
    record's date; numbers as a whole (`2,500` = `2500`, `ask_numbers`). Each adds to the score of the record's chunks, a word found in more than half of
    the titles does not. A record that matches only this way is read at evenly spread places.
  - a record in another language than the question (`other_script`) cannot overlap. Its own summary, minutes, to-dos and translated copies, if any, are
    matched instead and point at the place by their time marks (`askall_echo`); without them it gets a small base score (`ASKALL_BASE`, newer first). With good
    matches elsewhere at most `ASKALL_BLIND` = 2 such records are added; with none, up to six.
  - a narrow scope (`ids`, `folder`, `person`) of up to `ASKALL_SEATS` = 12 records: every record that has text gets at least one place, matching or not
    (short for those that do not match, `ASKALL_SEAT`), and the best ones share the rest; chunks are cut smaller from 7 records on. Above 12: matches first, then
    the newest, six records. A single record: up to 6 places.
  - a record in the language of the question that shares nothing with it is still left out when all records are asked.
- Prompt (`prompt_askall`): each record under `■ 기록 N: title (date) · times or pages`, line stamps rewritten to `[기록 N 12:40]`.
  `num_predict` = `ASK_TOKENS` = 400.
- Cleanup (`clean_askall_answer`): cites are put in one shape (several places in one bracket are split, a range keeps its start, a mark
  without a record number gets it when exactly one record fits). Each is checked with `clean_ask_answer` against its own record's
  excerpts (30 s of slack, exact pages); all others are dropped.

### Web version
Awaited twin of `run_askall_job` (`ask_breath()` between records becomes a real pause so the page stays responsive). Like a question about one record: no
`ai_inflight` mark, `bridge.working` while it runs.

### Page
The ask panel (next section). The bar that used to stand above the list of 내 기록 is gone; opened there, the panel follows the folder chosen in the list.

## Conversations of the ask panel (묻기 판) — added after 1.7.0, VERSION not bumped

The panel that every screen can open groups questions and answers into named conversations. Nothing is stored twice: a question about one record stays in that
record's `asks`, every other one in `_askall.json` `items`; a conversation is the set of entries with the same `chat`, and an entry without `chat` belongs to the
conversation named by its `thread`. So everything asked before 1.7.0 (and everything in an imported or restored record) is listed as a conversation without a
migration step: nothing is rewritten on reading. Entries get `chat` written into them only when their conversation is renamed, given another scope or continued.

### GET /api/ask/chats
-> `{"chats": [{"id", "name", "named": bool, "scope", "pin": bool, "used" (unix s of the last question), "count"}]}`, last used first. A conversation with no answer left is not listed.
- `name`: the given one, else the first question cut to `CHAT_AUTO_NAME` = 40 chars.
- `scope`: `{"kind": "record", "rid", "title"}` | `{"kind": "ids", "ids", "count", "title" (of the first)}` | `{"kind": "folder", "folder"}` | `{"kind": "person", "person", "name"}` |
  `{"kind": "all"}` | `{"kind": "none"}`, each with `"exists"` (is the record, folder or person still there; `ids` only lists records that are). It is what the user chose last, else that of the last
  question (`ids` of an old item = the records its answer read, because old items only kept their number).
- `pin`: the user chose the scope by hand, so the page does not move it to the record that is opened next.
- `"full"` (2027-01-01), beside `chats`: `{<record id> | "" (every other question): {"n": <answers kept>, "max": 100 | 300, "cut": <dropped so far>}}`, only for places that are at least nine tenths full. When a place is full, the oldest answer goes with every new one (`ask_trim`);
  the panel says so above the answers (`#askp-full`). `cut` is `asks_cut` in the record or in `_askall.json`, and is forgotten when all answers of the place are cleared.

### GET /api/ask/chat?id=
-> `{"chat": <as above>, "items": [{"id", "q", "a", "made", "scope", "sources", "next"?, "after"?, "thread", "chat"?, "rid"?, "stale"?}]}`, oldest first, from both places. Entries of a record have `rid`,
`scope` `{"kind": "record", "rid", "title"}` and `sources: []`. `stale: true`: the answer was written from the text before
the record was transcribed again (as in `GET /api/record`). The same entry in two records (an exported record imported again) is counted once. 404 `"그 대화를 찾지 못했어요."`.

### Asking in a conversation
`POST /api/ask` and `POST /api/ask/all` take `"chat"`: `"new"` or a conversation id, and `"pin"`. The answer has `"chat"` (a new conversation takes the job's id) and so has `ai_job`. The scope of the
request is kept as the conversation's scope once it is answered. `after` is then looked up in the whole conversation, so a question about a folder can continue an answer about one record.
Unknown conversation -> 404 `ASK_AFTER_GONE`; malformed -> 400. Without `chat` nothing changes, except that a question continued that way joins the conversation of the entry it continues.
The AI and its text are the same as before (`prompt_ask`, `prompt_askall`, `prompt_askfree`), and so is the rule for the model: missing `model` = `ai.chosen`, cloud AI only when "클라우드 AI를 기본으로 쓰기" is on.

### POST /api/ask/chats/save | delete | restore   (JSON body) -> 200 `{"ok": true, "chats": [...]}`
- `save` `{"id", "name"?, "scope"?, "pin"?}` (at least one): `name` at most `CHAT_NAME_MAX` = 60 chars, `""` = back to the name from the first question; `scope` as above without `title`, `count`, `exists`.
- `delete` `{"id"}` removes the conversation with its entries from both places. 409 `"답을 쓰는 중이에요. 끝난 뒤에 지워 주세요."` while it is being answered.
- `restore` `{"id"}` brings back the conversation deleted last, for `CHAT_UNDO_SEC` = 600 s (entries of a record deleted in between are skipped). Else 404.
- 400 malformed body, id, name or scope; 404 unknown conversation.

### Storage
`_askall.json` `chats`: `[{"id", "name", "scope", "pin", "used"}]`, last used first, at most `CHATS_MAX` = 200 (a conversation without an entry here still works: automatic name, scope of its last question).
`undo`: the conversation deleted last with its entries; dropped when it is restored, when 10 min have passed (on the next `GET /api/ask/chats` or `/api/ask/all`) and by "clear all".
Renaming a folder renames it in the scopes. "Clear all" (`/api/ask/all/clear` `{}`) also forgets the names of conversations that are empty then.

### Web version
Same code; the answers go through the awaited twins above.

### Page
- `#nav-ask` (every screen) opens `#ask-panel` (`.askp`, not modal). `.app.asking` while it is open. From 1200 px it pushes the page (a record page, which has two columns, from 1400 px), below that it lies
  over the right side; at phone width it is a sheet above the tab bar and `.mini` leaves only its name line (after a move to another screen or a cite).
- `#nav-ask` toggles the panel and leaves the screen as it is; `#askp-title` (name), `#askp-chats` (opens `#askp-list`: `#askp-rows` > `.chatrow[data-id]`, with `#askp-more` in its head: `#chat-rename`, `#chat-delete`), `#askp-new`, `#askp-mini`, `#askp-close`, `#askp-items` > `.askitem[data-id]`, `#askp-scope` (chip;
  menu `#scope-record|ids|folder|person|all|none`), `#askp-form`, `#askp-q`, `#btn-askp`, `#btn-askp-cancel`, `#askp-error`, `#askp-note`.
- `#ask-fab`, the round button at the bottom right of a record (not on phones, where 묻기 is in the bar), opens the panel with this record as its scope, whatever was chosen before (`askHere`). Hidden while the panel is open.
- Follows the record: opening a record shows the conversation used last for that record, or a new one, unless the scope was chosen by hand (`pin`) or the record was opened from a cite in the panel.
  In 내 기록 a conversation that has not begun follows the folder of the list (`askpFollowList`).
- Every question in a conversation continues its last answer (`after`); 새 대화 starts afresh in the same scope. `.js-ask-more` on an earlier answer continues that one instead: `#askp-after` says so until it is
  sent or `#btn-askp-fresh`; such a question then carries `.askp-from`.
- `.js-askp-del` removes one answer (`/api/ask/clear` with `ask`, or `/api/ask/all/clear` with `id`). `#askp-more` also has `#ask-clear-rec` (all about the open record) and `#ask-clear-all` (all others); these two ask first.
- `askpDone` tells when an answer is ready and the panel is closed, folded or on another conversation.
- `window.sorigul.openAsk({"scope"|"chat"})`, `closeAsk()` (true when it closed something; the phone app's back button).

## Menus, folded options and sections (page only) — added after 1.7.0, VERSION not bumped
- Menu (`.rail`; the bottom bar on phones), top to bottom: `#nav-home`, `#nav-make` (새 작업), `#nav-records`, `#nav-ask`, a line, `#nav-cal` (달력: the calendar side of 내 기록), `#nav-run` (while transcribing), and
  `#nav-settings` at the bottom. `listView` (list or calendar) is not remembered between sessions: `#nav-records` always opens the list.
- 새 작업 (`#nav-make`) opens `#make-panel`, a panel beside the menu with eight tiles: `#make-rec|file|doc|trans|quiz|slides|ask`, `#btn-import-rec`. `#make-trans|quiz|slides` and home's `#home-trans|slides|quiz` need a record
  (`renderStarts`) and open the chooser `#dlg-pick` (`openPick`, also used for the panel's scopes). Translation takes one record; a quiz and slides take several. The options in the chooser are copies of the tab's own selects, and the job
  is started by the tab's own function. What is already there is shown and not replaced.
- Home: `#card-rec`, `#card-file`, then `#card-doc`, `#home-trans|slides|quiz`, then `#recent` (`recordLine`: kind, title, length, day; the day list of the calendar uses the same row).
- `#dlg-new` and `#dlg-rec-opts` show language, `auto`, folder, speakers and word list in this order and fold the rest under `#new-adv-btn` / `#ro-adv-btn` (`setFold`; open or not is kept in `localStorage` `sorigul.folds`). `#new-adv-sum` /
  `#ro-adv-sum` (`foldNote`, `optDiffs`) say which folded options differ from the defaults. The fold opens by itself when a refusal is about something inside, or when an event brought names that will be added to the people list.
- Record, top line: `#btn-back`, title, `#save-state`, `#btn-rec-slides`, `#btn-rec-quiz` (`openMade`; in the ⋯ menu on phones: `#rec-more-slides|quiz`), `#btn-share` (`shareHtml`), `#btn-export`, `#btn-rec-more`. The ⋯ menu (`recItems`) is made when
  it is opened: `#btn-rec-info` (opens the panel `#rec-info`), `#rec-move`, `#rec-star`, `#btn-ai-title`, `#rec-prev` (only when an older transcript is kept), `#btn-again` (only with the sound), `#rec-keys` (not on phones), `#rec-delete`. `#btn-rec-more.on` is the dot that
  says there is something to look at in 기록 정보.
- Record, tabs: `summary`, `minutes`, `tasks`, `memo`, `marks`; `quiz` and `slides` only while open or once made (`renderTabs`). Tab 책갈피: `#marks-title` counts, `#marks-list` > `li[data-t]`, one per bookmark: `.markhead` (name, time) and `.marktxt`; while the time display is off
  the times stay and `#marks-off` offers to switch it on.
- Record, player: `#player` is a child of `#view-rec` after `.panes`, so it stays under both panes and on every tab (on phones only beside the script). `#pl-marks` > `button.pl-mark[data-t]` are the bookmarks on the bar (`renderPlayMarks`;
  `--p` is the place from 0 to 1); a press only moves the sound.
- Record, script: a row (`.srow`) is `.shead` (`button.spk` with its face `.ava` and the name, then `.stamp`), `.sbody` > `.stext`, and `.sacts` (`.mark-btn`, `.copy-btn`, `.line-btn`; seen on hover or keyboard focus, always on touch screens).
  A row without a time and a speaker has no `.shead` and is `.bare`. `.marked` is tinted and shows `.mark-flag`. `spkColor(n)` is the one place that gives a speaker a colour.
- 참석자 지정 (`#spk-pop`, `openSpk`): opened by a chip in `#rec-who-chips` (`openWho`: goes to that person's first row first; the whole person), by `button.spk` in a row, or by Ctrl+Enter in a row. `#spk-one` / `#spk-all` choose how far (only from a row),
  `#spk-q` filters `#spk-list`: who speaks in the record, `#spk-line-new` (one row only), the attendees, the people list, and `#spk-new`, the typed words as a new name. One row goes through `/api/record/line-speaker`, the whole person through
  `/api/record/speaker-name` (`renameSpk`), which still asks before it makes two speakers one. `#name-voice-row` (remember the voice) is in this panel, for the whole person only. A refusal is said in `#spk-pop-error`.
- Shortcuts (`#dlg-keys`, `openKeys`): on the record screen and with no dialog open. `keyMap` (`play` F2, `back` F1, `fwd` F3) can be changed there and is kept in `localStorage` `sorigul.keys` as `{"play","back","fwd"}`, each `F1`-`F4`, `F8`-`F10` or an `e.code` of a letter, digit or sign.
  Letters never act while something is being typed. Fixed: Ctrl+F (the script's find box; the browser's while the whole script is edited or a translation is shown), Ctrl+S (while editing), Ctrl+Enter, Esc. On a Mac ⌘ takes the place of Ctrl.
  Esc in the whole-script editor puts back the text from before the edit (`scriptCancel`) and offers it again in the notice.
- `#next-steps` (`renderNext`) under a summary: `#next-slides`, `#next-quiz`, and `#next-minutes`, `#next-tasks` while there is none. The first two open their tab, the others also press `#btn-make`.
- Memo: `#memo-undo|redo|ul|ol|out|in` work on the plain text of `#memo` (`- `, `1. `, two spaces). Undo is the page's own list of steps (`memoLog`), also for Ctrl+Z, and starts anew with each record.
- 요약: `#opt-pill` carries the name of the chosen form and is the menu of forms, with `#opt-forms` (틀 관리) at its end; the value is held by the hidden `#sum-form`. `#btn-remake` makes the shown document again. `#doc-opts` keeps the model,
  the language and the reference files.
- 내보내기: `exportItems()` gives `#btn-save`, `#btn-pdf-summary`, `#btn-share-html` first and then groups. An item with `items` in `openMenu` is a group: click or → goes in, its name on top or ← goes back.
- `#dlg-settings`: eight sections `#setgrp-<k>` chosen with `#settab-<k>` (wide) or `#sethead-<k>` (phone), k = `tools` (기능: `#nav-vocab`, `#nav-people`; `#vocab-back` and `#people-back` lead back here), `stt`, `ai`, `cloud`, `people`, `notify`, `data`, `about`.
- `#view-run`: `#run-note` (one line; another text on the web, where the tab must stay open) and `#btn-run-records`.

## Memo in the prompts, record titles — added after 1.5.0, VERSION not bumped

### Memo in the summary, minutes and tasks prompts
- `memo_hint(rec)` puts the first `MEMO_USE` = 1500 chars of the record's `memo` in a `[참고]` … `[참고 끝]` block after the source text, with
  the rule that it is the user's hint, not something said in the recording. Empty memo -> `""`, and every prompt is the same as before.
- Used by `prompt_doc` (all kinds and forms), `prompt_part`, `prompt_follow`, `prompt_key`, `prompt_lead`. Not by the chunk reading steps
  (`prompt_notes`, `prompt_todo`), so editing the memo does not make a long script be read again. The kept `digest` depends on the memo.
- Nothing is regenerated when the memo changes. `#memo-hint` tells the user to press `다시 만들기`.

### Record titles
Stored: `title_by` = `"auto"` (file name) | `"user"` | `"ai"`; `title_auto_from` = the title before the AI's; `title_due` = the first summary or
minutes was written and naming has not been tried yet.
- `is_auto_title`: `title_by` decides. Without it (older records) the title must equal the one made from `filename`; for `.webm` it must also be
  the prefilled `YYYY-MM-DD 녹음`, because a title typed in the recorder became the file name.
- `user` is set by a changed `title` in `/api/record/save`, by restore, by import, by `titled=1` on `/api/start` (title typed in the recorder) and
  by a `name` in `/api/doc/start` that differs from the file name.
- `auto_title(job)` runs at the end of `run_ai_job`, after all documents are saved, with `kind` = `"title"` in the snapshot (`kinds` unchanged). One
  `ai_chat` call (`TITLE_TOKENS` = 48) on the first 900 chars of the summary (else minutes). `clean_title` returns `""` for an empty, multi-line,
  over 30 chars, sentence-like or non-Korean answer -> title kept. Failures are logged and never change the job's result.
- Setting `ai_title` (bool, default true): off -> no automatic naming. Not a bool -> 400 `"설정이 올바르지 않아요."`.
- `GET /api/record` adds `title_ai` (bool) and `title_auto_from` (`""` unless `title_ai`).

### POST /api/ai/start?id=&kinds=title[&model=<tag>]
Names the record on request, hand-made titles included, whatever the setting is. Same slot and 409s as the other AI jobs; 409
`"요약이나 회의록을 먼저 만들어 주세요."` without a summary or minutes. Unusable answer -> job `error`, title kept. A title edited meanwhile is kept.

### POST /api/record/title/restore?id=
-> 200 `{"ok": true, "title": "...", "brief": {...}}`, and the title counts as `user`. 409 `"되돌릴 제목이 없어요."`, 404 unknown id.

### Web version
Awaited twins of `auto_title` and `run_title_job`. The title job leaves no `ai_inflight` mark.

## Calendar files (일정 파일) — added after 1.5.0, VERSION not bumped
No accounts, no network. The user gives the app a standard iCalendar file (`.ics`) from whatever calendar app they use.
Events live in `기록/_events.json` (`{"events": [...]}`), at most 2,000. Times are converted to this device's local time once, at import.

### POST /api/events/import   (body = the .ics file, ≤ 2 MB; UTF-8, else CP949)
-> `{"ok": true, "added", "updated", "removed", "total", "skipped_rules", "cancelled", "capped", "dropped", "out_of_range", "bad", "tz_unknown"}` (all numbers).
400 with a Korean `error` when it is too big, not a calendar file, or has no events.
- An event is known by its UID (plus the occurrence's original start for repeating ones); the same one is updated in place and keeps its `rid`.
  Occurrences of an imported UID that the file no longer has are removed (`removed`), except linked ones and past ones that only left the window.
- Repeats: `FREQ=DAILY|WEEKLY|MONTHLY` with `INTERVAL`, `COUNT`, `UNTIL`, `WKST`, weekly `BYDAY` (plain days), monthly `BYMONTHDAY` equal to the start day;
  `EXDATE` and `RECURRENCE-ID` (one changed or cancelled day) are honoured. Expanded from 30 days ago to 180 days ahead, at most 500 per file
  (nearest to today kept, the rest counted in `capped`); none in that window: `out_of_range`. Any other rule or `RDATE`: first date only, counted in `skipped_rules`.
- `TZID`: `zoneinfo`; without zone data (the web version, an installed copy without `tzdata`) a short list of zones without summer time (Seoul, Tokyo, …) and
  fixed-offset `VTIMEZONE`s still work. Anything else is read as local time, `tz_guess: true`, counted in `tz_unknown`.
- `dropped`: over 2,000 in all, the ones farthest from today go first, linked ones last. `bad`: no readable `DTSTART`.

### GET /api/events?from=YYYY-MM-DD&to=YYYY-MM-DD   (both days included; either may be left out)
-> `{"events": [{"id", "uid", "title", "start", "end", "last", "all_day", "place", "people": [str], "note", "tz_guess", "repeat", "rid"}], "total", "max": 2000}`, earliest first.
`start`/`end` are `YYYY-MM-DDTHH:MM`, or `YYYY-MM-DD` for all-day events (`end` = last day). `last` = last day it covers. `total` counts all stored events.
`rid` is the record made for the event, `""` when there is none or it was deleted. Bad dates: 400.

### POST /api/events/clear   `{}` all, `{"id"}` one, `{"uid"}` one event with all its days -> `{"ok": true, "total"}`; 404 when not found
### POST /api/events/link   `{"id", "rid"}` (`rid: ""` unlinks) -> `{"ok": true, "total"}`; 404 when the event or record is not found

### POST /api/start: two more parameters
`title=` (≤ 100 chars): the record's title instead of the file name; counts as typed by the user (`titled=1`). `event=`: an event id; the new record is linked to it
(an id that is not found is ignored).

### GET /api/record/tasks/dates?id=
-> `{"dated": 2, "undated": 1, "tasks": [{"n", "who", "what", "due", "date": "YYYY-MM-DD"|""}]}`. The page asks this first to say how many to-dos are left out.
### GET /api/record/tasks.ics?id=
`text/calendar; charset=utf-8`, attachment: one all-day `VEVENT` per to-do with a date (`UID` = `<record id>-task-<n>@sorigul`). 404 when no to-do has a date.
Dates are read from the due column (`parse_due`), or, when it is empty, from words right before `까지` in the task. Relative days and a missing year count from the record's `date`
(the next such day on or after it). Not read: `다음 주`, `월말`, `연말`, `매주 …`, `다음 금요일` (without `주`), `지난 …`.

### Page
Calendar view of 내 기록: `#btn-events-import`, `#events-file`, `#events-msg`, `#btn-events-clear`, `#cal-day-events`; home: `#home-events`; new transcription dialog: `#new-title` (shown only when it was
opened from an event); to-do tab: `#tasks-ics`, `#btn-tasks-ics`, `#tasks-ics-note`. Several files for one event get numbered titles and the event is linked to the first.

## People list (사람 목록) — added after 1.5.0, VERSION not bumped
A list of people reused as attendees (참석자) across records. It stays on this device/in this browser: no export, prompt or log holds
ids, addresses or notes from it. Only the composed `people` text of a record goes where that text already went.

### Storage
`기록/_people.json` `{"people": [{"id", "name", "org", "email", "note", "made", "used"}]}`, at most `PEOPLE_MAX` = 500. Every text is one
line (control characters and repeated spaces dropped): name 1-60, org 60, email 120, note 300 characters. Names are unique, case ignored.
In a record: `people_ids` (chosen people, in order), `people_was` (`{id: [name, org]}` as they were when chosen), `people_extra` (the free
text) and `people`, the composed text `"이름(소속), 이름, <extra>"`. All consumers (`meeting_header`, minutes header, print, exports) read only
`people`. Without chosen people the three extra keys are absent and `people` is plain text, as in older records.
Renaming or deleting a person changes no record; the text is composed again when that record's attendees are next set (a person deleted
from the list but still in the record keeps the old name).

### GET /api/people[?counts=0]
`{"people": [{...stored fields, "records": <records with this person, trash not counted>}], "max": 500}`, by name. `counts=0` leaves out
`records` (which reads every record file).
### POST /api/people/save   `{"id"?, "name", "org"?, "email"?, "note"?, "known"?}`
Without `id` creates, with `id` updates (missing keys are kept). 200 `{"ok": true, "person": {...}}`; 409 `{"error", "same_id"}` when the
name exists; 404 unknown `id`; 400 empty name, too long, bad address, list full. `known` (2027-01-01): the four fields as the page had them: only the ones that differ are changed; a clash -> 409 `{"error", "now": <the person>}`.
### POST /api/people/delete   `{"id"}` -> `{"ok": true}`; 404 unknown.
### POST /api/record/people?id=   `{"ids": [...], "extra": "...", "known"?: {"ids", "extra"}}`
Sets the attendees and composes `people` (at most 500 characters, else 400). 400 for an id that is neither in the list nor already in the
record. 200 `{"ok": true, "people", "people_ids", "people_extra", "attendees", "rewrites"}`. `known` (2027-01-01): the attendees as the page had them; when others are stored by now, only the people (and the comma-separated parts of `extra`) this window added or removed are moved over (`merge_people`).
`POST /api/record/save` with `people` still works as before; a text different from the stored one unlinks the chosen people.
### POST /api/start: two more parameters
`attend=<id,id,...>` (unknown ids are skipped) and `people=<free text>`; together over 500 characters -> 400. The new record gets them.
### Changes elsewhere
- `GET /api/record` adds `people_ids`, `attendees` (`[{"id", "name", "org"}]`) and `people_extra` (the whole text when no one is chosen).
- `rewrites.mail.text` (and the finished rewrite job's `text`) starts with `받는 사람: <addresses>` when a chosen attendee has an address.
  The line is added when read and is never stored in the record, so a record file has no addresses. Nothing is sent.
- `export.md` and `share.html` list `참석자: <people>` when the record has that text; without it `export.md` lists the named speakers as before.
- `export` (record file) leaves out `people_ids`, `people_was`, `people_extra`.

## Trash (휴지통) — added after 1.5.0, VERSION not bumped
A deleted record is `기록/<id>.trash.json`: the whole record plus `trashed` (unix seconds). The audio `기록/<id>.<ext>` stays where it is.
The name does not match a record file, so lists, search, calendar, `/api/ask/all`, counts, folders and an event's `rid` leave it out, and
every record route answers 404. Renaming a folder renames it in trashed records too.
- `GET /api/records` adds `"trash": <count>`.
- `GET /api/record?id=&trash=1` opens a trashed record (adds `trashed`); without `trash=1` 404.
- `GET /api/trash` -> `{"records": [<brief> + {"trashed", "days_left"}], "days": 30}`, last deleted first.
- `POST /api/trash/restore?id=` -> `{"ok": true, "brief"}`; the folder is kept when it still exists, else "". 404 when not in the trash.
- `POST /api/trash/empty` -> `{"ok": true, "deleted": <count>}`.
- The page moves a record to the trash and deletes a folder without asking and offers 되살리기/되돌리기 in the notice (a folder comes back through
  `POST /api/folders` and `/api/records/batch`). What cannot be undone is asked in the page's own dialog (`sure()`, `#dlg-sure`: `#sure-yes`, `#sure-no`,
  `#sure-close`; Esc and × mean no); the browser's `confirm()` is not used anywhere.
- Records older than `TRASH_DAYS` = 30 days are destroyed when `GET /api/trash` or `GET /api/records` is answered (no timer).
  Since 2027-01-01 the clock alone is not enough, because a PC with a wrong date would empty the trash at once: `기록/_trash_days.json` `{"days": [<date ordinal>, ...]}` (the last 400) notes the days on which the app was used while something was in the trash,
  and `trash_age` counts from the day of deletion along those days, a gap counting for at most `TRASH_GAP` = 3 days. Both the clock and that count must reach 30; `days_left` is the larger of the two rests. So a jump of the clock shortens the wait by at most 3 days, and the trash of a PC that is used
  once a week is kept about ten weeks. A file that is missing or cannot be written only makes it later. Emptying the trash by hand is not affected.
- Web: the empty placeholder audio file stays with a trashed record, so `audio_ids()` still names it and the sound in IndexedDB is kept.
  `backend.js` frees sounds without a placeholder after `/api/record/delete` and `/api/trash/empty`, and after a purge (`bridge.trashPurged`).

### Event notices (page only, no server part)
Shown only while the app is open. `checkEvents()` runs from the existing state poll, at most every 30 s; today's events are read again every 5 min.
- `eventStage(e, now)`: `"b"` from 10 min before the start until the start, if the event was not told yet; `"s"` from the start until 5 min after it, if the start was not told
  yet. Never for all-day events, events of another day, events with a `rid`, or while a recording is in progress. A recording or upload started from the event marks both as told.
- What was told is kept as `{<event id>: "b"|"s"|"bs"}` in memory and in `sessionStorage` `sorigul.eventTold`, so an event is told at most twice.
- `#event-notice` holds one card per event (`data-event`) with 녹음 시작 (= 이 일정으로 녹음) and 닫기; a card goes away 30 min after the start or when a recording starts.
- `#set-event-notify` (settings, off by default) is kept as `eventNotify` in `localStorage` `sorigul.newOptions`, because the permission belongs to the browser too.
  `Notification.requestPermission()` is called only from that switch. Refused or not supported -> the switch goes back and `#event-notify-note` says so.

## Finding and picking records (내 기록에서 찾기, 여러 기록 고르기) — added after 1.7.0, VERSION not bumped
Both builds; the web version answers them with the same code (no list to update in `backend.js`).

### GET /api/records/find?q=
Looks inside whole records: title, script, 요약·회의록·할 일, memo, people and named speakers, file name, and also translated copies, texts to
send, asks, quiz questions (not the answers) and slides. Trashed records are left out. 400 `"찾을 말을 적어 주세요."` for an empty `q`.
200 `{"q": "<as sent>", "results": [{"id", "hits": [hit, ...]}]}`, newest record first, 1-3 hits (`FIND_HITS`) per record, one per part:
```
{"part": "title"|"script"|"summary"|"minutes"|"tasks"|"memo"|"people"|"file"|"trans"|"rewrites"|"asks"|"quiz"|"slides",
 "label": "제목" | "받아쓴 글" ("본문" for a document record) | "요약" | "회의록" | "할 일" | "메모" | "참석자" | "파일 이름" | ...,
 "text": ["글 앞 ", "찾은 말", " 글 뒤…"],      // odd places (1, 3, ...) are the words that were found; always an odd number of entries
 "find": "<the found words exactly as written there>",
 "line": 4, "t": 65 | "page": 3,            // script only: line number in `script`.split("\n"), and that line's stamp in seconds (or page) if it has one
 "of": "summary"}                            // trans: script|summary|minutes|tasks, rewrites: summary|minutes
```
- Words (`find_words`): NFC, lower case, split at spaces, at most 10 words and 200 characters; one unfinished letter at the end (`회의ㄹ`) is ignored.
- Every word must appear somewhere in the record (not necessarily in the same part).
- Korean spacing does not matter (`find_pattern`): a space next to a Hangul/kana/han character may be there or not, so `회의 록` = `회의록`. For words of
  up to three characters a match across a space must start where a word starts, so `사과` does not match `회사 과장`. Between Latin letters and
  digits spaces count.
- Hits are ordered by how many of the words the part has (words written together as typed come first), then title, script, documents, ... Every
  word gets a hit if there is room. In a part the line with the most words is shown; words from other lines are added after ` … `.
- Stamps, `[p.N]`, markdown marks are not part of the searched text.
- Speed: `_find_index` keeps `{text, low, parts}` per record in memory. Each request lists `기록/` once and reads only files whose mtime, size or
  inode changed (`save_record` and `_write_record` also drop the entry). The first request reads every record once.

### POST /api/records/batch   (JSON body, at most 256 KB)
`{"action": "folder", "folder": "<name or \"\">", "ids": [...]}`, `{"action": "star", "star": bool, "ids"}`, `{"action": "trash", "ids"}`,
`{"action": "restore", "ids"}` (undo of trash). At most `BATCH_MAX` = 1000 ids; the same id twice counts once.
Records are changed one by one, each file replaced as a whole. One that fails does not stop the others:
200 `{"ok": <all done>, "done": [ids], "failed": [{"id", "error": "<Korean>"}], "briefs": [<brief of every changed or already right record>]}`
(`briefs` is `[]` for `trash`). A record the AI is writing for, or whose speakers are being split, is not trashed (same sentences as `/api/record/delete`).
400: bad body or action `"요청이 올바르지 않아요."`, no ids `"기록을 먼저 골라 주세요."`, unknown folder `"그런 폴더가 없어요."` (nothing is changed), too many ids.
There is no permanent delete here.

### POST /api/records/zip   `{"ids": [...]}`
200 `application/zip` (`Content-Disposition` `소리글_기록_YYYY-MM-DD.zip`, ASCII fallback `records.zip`): for each record, in the order sent,
`<제목>_스크립트.txt` (`_본문.txt` for a document record) and `_요약.txt`, `_회의록.txt`, `_할 일.txt` when they have text. Same text as the page's
`.txt` files (UTF-8 with BOM, CRLF). Memo, asks and audio are not in it. Names lose characters Windows does not take, are at most 100 characters
before the suffix, and get ` (2)`, ` (3)` when equal ignoring case. Records that cannot be read are left out and `받지 못한 기록.txt` says how many.
400 for more than `ZIP_MAX` = 200 ids (`"글은 한 번에 200개까지 받을 수 있어요. 기록을 나눠서 골라 주세요."`) or no ids; 404 when none could be read.

### Page
- `#rec-q`: titles and previews are filtered at once from the list; `/api/records/find` is asked 250 ms after the last key (Enter at once). Until it answers the previous
  answer stays; a late answer to older words is dropped; if it fails the title filter stays and `#find-note` says so.
- A hit is `button.hit[data-part]` in the row; a title hit is marked in the title with a `제목` badge. Clicking it (or the row: first hit) opens the record there:
  `showFoundRow` puts `find` into the script's own find box and goes to `line`; documents open their tab with the words marked.
- `#btn-filter` opens the panel `#filterbar`; `.on` (a dot) while a condition or a folder is on. Filters `#flt-when` (by `created`, a week starts on Sunday like the calendar), `#flt-folder` (the same as choosing it in the left column), `#flt-kind` (hidden; the buttons in `#flt-kinds` set it)
  and `#flt-sum` take effect with `#flt-apply` or Enter (`fltApply`); `#flt-reset` clears them at once. They work on the briefs in the page and are kept only in memory. Kinds: `doc`,
  else 바로 녹음 when `filename` ends in `.webm` (the recorder always names its file `<제목>.webm`, as `is_auto_title` assumes), else 녹음 파일.
- Rows: `input.selbox` and `.star-btn` stand before the title (`.ckbox`) and are seen on hover or keyboard focus, when ticked or starred, and always on touch screens. `.ren-btn` after the title or `#row-rename` in the ⋯ menu turns the title into `input.ren-in` (`startRename`, `endRename`; saved through `/api/record/save`).
- Choosing records: `input.selbox` in the first column of every row (Shift takes a range), `#sel-page` in the head for the page. While any is chosen `#selbar` covers the head row of the table, at the same height: `#sel-count`, `#sel-all` (all that the list shows, other pages too),
  `#sel-zip|folder|star|make|trash`, `#sel-close` (or Escape). A click on the row still opens the record. Actions touch only chosen records that the current list shows. The zip goes through `downloadBlob`, like every other file, so the phone app's `native.js` shares it.

## Language of the AI documents (요약 언어) — added after 1.5.0, VERSION not bumped
`doc_lang`: `ko` (default) | `en` | `ja` | `zh`, for 요약 (all forms), 회의록 and 할 일. The page's own labels stay Korean.
- Record: `doc_lang` (new records get the setting; a record without it is Korean), `docs.<kind>.lang` = the language that document was written in (missing = Korean).
  Both are in `GET /api/record` and in the record file. `ai_job` in `/api/state` has `doc_lang`.
- Setting `doc_lang` (in `/api/settings`; other values -> 400 `"설정이 올바르지 않아요."`): the last choice.
- `POST /api/record/save` `{"doc_lang": "en"}`: kept on the record and as the setting. Other values -> 400 `"쓰는 언어를 다시 골라 주세요."`. Nothing is written again by itself.
- `POST /api/ai/start` `&doc_lang=` (optional; default = the record's). Bad -> 400 as above.
- `POST /api/start` `&doc_lang=` (optional; default = the setting; when given it becomes the setting). Bad -> 400 `"설정이 올바르지 않아요."`. `/api/doc/start` uses the setting.
- `kinds=translate` into the language a document has in `docs.<of>.lang` -> 409 `"이 글은 이미 영어로 쓰여 있어서 번역하지 않아도 돼요."`. Documents without `lang` are translated as before.
- `kinds=rewrite` writes in the language of the document it is made from. Quiz, slides, titles and answers stay Korean.

### How it is done
- Prompts stay Korean. For another language the headings and fixed words inside the prompt come from the table `DOC_LANG[lang]["words"]` (`lw(lang, "한눈에 보기")` = `At a glance`),
  and `lang_ask(lang)` adds one block (`[쓰는 언어]`) at the end; `ai_prompt` then also changes 한국어 in the system text. With `ko` every prompt is unchanged, byte for byte
  (`GOLDEN` in `t/test_doc_lang.py`).
- Long recordings: the notes and to-do notes read from the script stay Korean whatever the language, so changing it does not read the script again. The digest (`prompt_part`) and
  everything after it is in the chosen language; the kept `digest` depends on it. 요약 and 회의록 take over an existing 할 일 only when it is in the same language.
- Reading: `clean_doc` puts headings and `- 없음` lines the model left in Korean, or in another case, into the table's words (`lang_lines`). `fit_form`, `parse_part` (결정 / 일정 marks and the
  words that give them away), `clean_tasks` (placeholders and due words of that language) take `lang`. `task_rows`, `task_people`, `md_tasks`, `md_doc`, `dated_tasks`, `trans_units`,
  `title_source`, `rewrite_source` know the fixed words of every language (`said`). To-do rows keep `담당자 | 할 일 | 기한 | 시각`; without an owner the cell is `미정` / `TBD` / `未定` / `待定`.
- Due dates for the calendar file: `due_words` turns English, Japanese and Chinese dates into the Korean forms `parse_due` reads (`Friday`, `Dec 24`, `来週の月曜日`, `周五` …; `next Friday` and `every …` are not read).
- The headings of `custom` (내 틀) are the user's own words and are not translated.
- Web version: the same functions through the awaited twins; the `ai_inflight` mark carries `lang`, and `L.missingDocs(record, kinds, form, lang)` counts a document in another language as missing.
- Page: `#lang-row` (`#doc-lang`, `#doc-lang-note`) on the three document tabs, `#auto-lang-field` / `#auto-lang` in the new transcription dialog, `English로 씀` in `#doc-note`.

## Editing one script line — added after 1.5.0, page only
`button.line-btn` on every row of `#script-rows` opens a field for that line's words (`lineOpen` / `lineEnd`). It is saved as a whole `script` through `/api/record/save`, so
`follow_script` maps it: same stamps and speakers, one changed line, so the new words go to that line's segments and `script_edited_loose` stays false. Empty text is refused. Line breaks become
spaces. Words that would read as a mark (`[12:40]`, `[p.3]`, `이름: `) at the start of a line without its own mark get a space. Document records: one paragraph is one row; its page's segment follows.

## Recording: one click, its own options, bookmarks — added after 1.7.0, VERSION not bumped (page only, except `marks` above)
- `#card-rec` (home) and 녹음 시작 of an event (`recordNow(fill)`) open the recorder and start at once with the kept options. `openRecorder(fill)`
  (`window.sorigul.openRecorder`, retry after an error) only opens it. An answer to the browser's permission prompt that comes after the screen was left starts nothing.
- `startOpts(o)` is the only place that turns options into what `/api/start` gets; the upload dialog (`currentOpts`) and the recorder (`recPlan`) both go through it, and
  `startUpload` is the only place that builds the query. A new option therefore reaches both.
- `localStorage` `sorigul.recOptions`: `{"src": "mic|screen|both", "mic": {"id", "label"}, "own": {...}}`. Without `own` recordings follow what the upload dialog used
  last (`sorigul.newOptions`); `own` is written when something is changed in `#dlg-rec-opts`, and `#ro-follow` removes it.
- `recPlan()` gives the options and the notes: an engine, speaker parts or folder that is not there now is replaced for this recording and said in `#rec-set-note`; the choice is kept.
- Microphone: `#ro-mic` from `enumerateDevices()` (`마이크 1`, `마이크 2` … while the browser hides the names), sent as `deviceId: {exact}`. If it is gone the
  default one is used and `#rec-set-note` says so.
- Gears: `#btn-home-rec-opts`, `#btn-rec-opts`. The web version hides `#ro-level-field` (`web/build.py`).
- Bookmarks: `#btn-rec-mark` or Ctrl+B (⌘B) while recording or paused, `#btn-rec-unmark` takes the last one back, `#rec-marks-text` counts. They wait with the unsaved recording
  (retry sends them again) and leave with it as `marks`.
- Speaker label (`button.spk`) opens 참석자 지정 (see "Menus, folded options and sections").

## Cloud AI (클라우드 AI, optional) — 1.7.0

The user's own free Google Gemini key. The on-device AI stays the default. A job uses the cloud only when the request says
`model=cloud` (or `"model": "cloud"` in the ask bodies), or when `cloud_default` is on and the request names no model.
Speech-to-text uses it only for `quality=cloud` (see the end of this section); `cloud_default` has no say in that.
One exception (2026-12-30): while a key is saved and `cloud_tasks` is not `false`, a device job whose kinds include `tasks`
(recordings only, script up to `CLOUD_DIRECT_MAX`) first asks the cloud for the tasks document in one request, saves it at once
(`docs.tasks.model` = `cloud:<id>`, `tasks` enters `done_kinds` first) and lets the device write the other kinds with those rows.
Any cloud failure or an answer without rows falls back to the device silently. A tasks-only job that the cloud finished never starts the device AI and skips `auto_title`.

### POST /api/cloud/key   (JSON body `{"key": "..."}`, `""` removes it)
`{"ok": true, "cloud": <cloud>}`; 400 `"키의 모양이 올바르지 않아요. …"`. Removing the key also clears `cloud_default`, the fixed model and the
stored model list. The key is never sent back by any endpoint.

### POST /api/cloud/test
Lists the models with the stored key; no text is sent. `{"ok": true, "model": "<id that will be used>", "cloud": <cloud>}` or 400 with a Korean error.
In the web version `backend.js` routes it to `sorigul_web.cloud_test()` because it has to wait for the network.

### `cloud` (in GET/POST /api/settings and in the `ai` status of /api/state?ai=1)
`{"has_key": bool, "model": "auto"|"gemini-…", "default_on": bool, "tasks_on": bool (key saved and `cloud_tasks` not false), "models": [ids, ranked by `cloud_rank`; the order of trying is `cloud_order` of it]}`.
POST /api/settings takes `cloud_default` and `cloud_tasks` (bool; true without a key -> 400; removing the key forgets both) and `cloud_model` (`"auto"` or an id).

### Changes in the `ai` status and the `ai_job`
- `ai.choices` has one more entry while a key is stored: `{"tag": "cloud", "name": "클라우드 AI (구글 Gemini)", "cloud": true, "ready": true, …}`.
- `ai.chosen` is `"cloud"` only while `default_on`; `ai.device` is always the on-device choice. `cloud` is never stored as the last picked model.
- `ai_job.model` is `"cloud"` for a cloud job; `ai_job.note` is a sentence to show while waiting for the free quota (else `""`).
- `docs[kind].model` (and `model` of translations, quizzes, slides, texts to send, answers) is `"cloud:<model id>"`.

### How it is done (`cloud_chat`)
- One request per document up to `CLOUD_DIRECT_MAX` characters (`prompt_doc` as for short scripts; `roomy=True` only raises the size hints of long
  recordings), the chunked path above that. `maxOutputTokens = max(8192, 6 × max_tokens)`, capped to the model's limit.
- `generationConfig.thinkingConfig.thinkingLevel` is `low`; a model that answers 400 to it is asked again without it and remembered (`_cloud["plain"]`).
- Models: `cloud_order(cloud_rank(list))` = the two newest flash, one flash-lite, the next flash, the next lite, then the rest (the settings choice first);
  five at most per request. A model that cannot be used rests: 404, 403 (not about the key) and 429 with `limit: 0` for `CLOUD_GONE_REST` (24 h),
  a per-day quota for `CLOUD_DAY_REST`, a busy or slow one for `CLOUD_REST`. Resting models go to the back of the order.
- The resting models are kept over a restart or reload in `runtime/cloud_rest.json` (web: `기록/_cloud_rest.json`): `{"rest": {"<model id>": <until, epoch s>}}`, never the key.
  Written only when a model is put to rest; expired, odd or unreadable content is ignored; `POST /api/cloud/key` deletes it; it is in no export.
- No first line within `cloud_first(chars)` seconds (45 s plus 1 s per 2,000 characters, at most 150 s): the request is dropped (`cloud_call(..., first=)` returns
  `(0, {"slow": true})`; web: `bridge.cloud(..., firstMs)` answers `{ok: false, slow: true}`) and the next model is tried. Measured with a real free key on
  2026-12-27: the newest flash models gave no first byte for minutes while a lite model answered in seconds.
- 5xx: one retry on the same model after `CLOUD_BUSY_SEC`, then the next model; all busy -> `CLOUD_BUSY`. `ai_job.note` says so while it waits or moves on.
- 429: waits `retryDelay` (default 20 s, at most 65 s) and tries again, six times; a per-day quota moves on to the next model (quotas are per model).
- `auto_title` after a cloud document runs on the device unless `default_on`; it is skipped when that AI is not ready.
- Test hooks: `SORIGUL_CLOUD_URL` (accepted only for 127.0.0.1/localhost), `SORIGUL_CLOUD_WAIT` (factor for the waits), `SORIGUL_CLOUD_FIRST` (seconds to wait for a first line); web: `?cloud_base=` (only on a page opened from http://localhost or http://127.0.0.1).

### Transcription by the cloud AI (`quality=cloud`, `cloud_stt`)
Never tried against the real service yet: the calls below follow Google's documentation and `stub/fake_gemini.py`.
- Offered only while a key is stored; `/api/start` refuses it otherwise. `fit_engine` never changes another quality into it. The page may remember it as the user's last choice for new files (and
  recordings, which follow that choice), says every time that the sound goes to Google (`qualityHint`), never preselects it for 다시 받아쓰기, and forgets it when the key is removed (`forgetCloudStt`).
- The record is like any other: `segments` (`start`, `end`, `text`), `engine` and `quality` = `"cloud"`. Speakers, automatic documents, corrections, versions and exports work as for the other engines.
  A segment may also have `gspk` = `"<number of the request, from 1>:<Google's label>"`, e.g. `"2:spk_1"`. Labels of different requests are not the same person. It is stored only: not in
  `job.segments` of `/api/state`, not in `GET /api/record`, not in export files, not read by the import. The visible numbers (`spk`) come from the speaker splitting on the device.
- `job.note`: what is going on now, `""` otherwise: `"2조각 가운데 1번째: 소리를 구글 서버로 올리는 중이에요."`, waiting for the free quota, busy. `progress` moves by pieces.
- Pieces (`cloud_cuts`): at most `CLOUD_STT_PIECE` = 1500 s, cut in the middle of the longest pause of the last `CLOUD_STT_SEEK` = 60 s (loudness every 0.1 s, `frame_rms`), else at the quietest spot.
  A piece whose loudest spot is under `LEVEL_SILENCE` is not sent. 작은 소리 키우기 applies before sending (installed).
- Per piece: `POST /upload/v1beta/files` (resumable start, `display_name` is always `sound`) -> the address in `x-goog-upload-url`, checked by `cloud_upload_ok` / `L.cloudUploadOk`
  (Google's host and `/upload/` only; the key is not sent there) -> the bytes (16 kHz mono 16-bit WAV) -> while `state` is `PROCESSING`, `GET /v1beta/files/<id>` for up to 60 s ->
  `POST /v1beta/interactions` (`cloud_stt_ask`: `gemini-3.5-transcribe`, verbatim, speakers, word times, `store: false`) -> always `DELETE /v1beta/files/<id>`, also after a failure or a cancel,
  with the key the upload was made with.
- Languages: `CLOUD_STT_LANGS` (ko, en, ja); any other choice is left to Google to detect. A 400 with a language is asked again once without it.
- Answers (`cloud_blocks`, `cloud_split`, `cloud_segments`): the words are looked up in the answer's `text` in order and that text is cut, so Google's spacing and punctuation stay. A new segment starts when
  the label changes, after a pause of `CLOUD_SEG_GAP` = 0.8 s, at a sentence end once it has `CLOUD_SEG_SOFT` = 6 s or 50 characters, and at the latest at `CLOUD_SEG_HARD` = 30 s or 200 characters.
  Text without word times is spread over the time around it by sentences.
- Not a clean answer (`cloud_again`): 429 waits as `cloud_delay` says, six times per piece; a per-day quota ends the job; 5xx, `failed` and a lost connection are tried `CLOUD_STT_TRIES` = 3 times more after 6, 12, 24 s;
  404/403/`limit: 0` = this key has no transcription (`CLOUD_STT_NO_MODEL`). `incomplete`, a 400/413 that says the sound is too long, or no answer twice, splits a piece longer than `CLOUD_STT_SPLIT` = 600 s in two. An empty answer to a piece with
  30 s of sound is asked again once, then it is an error. `in_progress` is asked again every 3 s.
- One piece that fails fails the job with its reason: nothing is saved, a re-transcription leaves the record as it was, a `live` recording is kept.
- Web: `bridge.cloudOpen(cb)` decodes the sound and keeps it as 16-bit samples (`{ok, duration, rms}`), `cloudUpload(key, from, to, limitMs)` makes and sends one WAV, `cloudClose()` lets go. The rest are twins of the installed
  functions. A tab that was put to sleep sends the recording again by itself, as it does with the other engines. A cancel in the moment between the last byte and Google's answer cannot learn the file's name, so
  that upload is left to expire on Google's side (the installed app waits for the answer and deletes it).
