#!/bin/bash
# 소리글 1.4.1 API 시험 (가짜 Whisper + 가짜 Ollama). 1.2.0 때 만들고 1.3.0 에서 Cohere(시험용), 1.3.1 에서 AI 프로그램 설치, 1.4.0 에서 말한 사람 나누기와 회의록 말투 검사를, 1.4.1 에서 자료 낱말(t/test_terms.py)과 요약 속도(t/test_speed.py) 검사를, 그 뒤 책갈피(t/test_marks.py) 검사를 더했다.
# 패키지를 임시 폴더에 복사해서 돌리므로 pkg/Sorigul/기록 에는 아무것도 남지 않는다.
# 쓰는 법: bash t/api_test2.sh            (포트 47721, 가짜 Ollama 11471)
#          PORT=47722 OPORT=11472 CPORT=47725 bash t/api_test2.sh   (CPORT: Cohere 가 설치된 것처럼 띄우는 두 번째 서버)
# 끝나면 PASS/FAIL 개수를 찍고, 하나라도 FAIL 이면 1 로 끝난다. 임시 폴더 경로를 마지막에 알려 준다.
set -u
ROOT=$(cd "$(dirname "$0")/.." && pwd)
PY=${PY:-$ROOT/venv/bin/python}; export PY
PORT=${PORT:-47721}
OPORT=${OPORT:-11471}
B=http://127.0.0.1:$PORT
OL=http://127.0.0.1:$OPORT
mkdir -p "$ROOT/tmp-backend"
WORK=$(mktemp -d "$ROOT/tmp-backend/run-XXXXXX")
mkdir -p "$WORK/Sorigul"
cp -r "$ROOT/pkg/Sorigul/app" "$WORK/Sorigul/app"
rm -rf "$WORK/Sorigul/app/__pycache__"
REC="$WORK/Sorigul/기록"
TMPF="$WORK/tmpfiles"; mkdir -p "$TMPF"

C() { curl -s --noproxy '*' --max-time 20 "$@"; }
PASS=0; FAIL=0
ok() { PASS=$((PASS+1)); echo "PASS $1"; }
bad() { FAIL=$((FAIL+1)); echo "FAIL $1 ${2:-}"; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "(got: $2 | want: $3)"; fi; }
# jq 대신: 표준 입력의 JSON 을 d 로 읽고 식을 계산해 찍는다
J() { $PY -c 'import sys,json
d=json.load(sys.stdin)
v=eval(sys.argv[1])
print(json.dumps(v, ensure_ascii=False) if not isinstance(v,str) else v)' "$1"; }
code() { C -o "$TMPF/body" -w '%{http_code}' "$@"; }
post_json() { C -X POST -H 'Content-Type: application/json' --data-binary "$2" "$B$1"; }
post_code() { C -o "$TMPF/body" -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data-binary "$2" "$B$1"; }
body() { cat "$TMPF/body"; }
wait_job() { local s=""; for i in $(seq 1 150); do s=$(C "$B/api/state" | J 'd["job"]["status"] if d["job"] else "none"'); [ "$s" = "$1" ] && return 0; sleep 0.2; done; echo "TIMEOUT job $1 (last $s)"; return 1; }
wait_ai() { local s=""; for i in $(seq 1 300); do s=$(C "$B/api/state" | J 'd["ai_job"]["status"] if d["ai_job"] else "none"'); [ "$s" = "$1" ] && return 0; sleep 0.2; done; echo "TIMEOUT ai $1 (last $s)"; return 1; }

# --- 띄우기 ---
$PY "$ROOT/stub/fake_ollama.py" "$OPORT" > "$WORK/ollama.out" 2>&1 &
OPID=$!
SORIGUL_FAKE=1 SORIGUL_OLLAMA=$OL $PY "$WORK/Sorigul/app/sorigul.py" --no-browser --port "$PORT" > "$WORK/server.out" 2>&1 &
SPID=$!
cleanup() { kill "$SPID" 2>/dev/null; [ -n "${OPID:-}" ] && kill "$OPID" 2>/dev/null; }
trap cleanup EXIT
for i in $(seq 1 50); do C "$B/api/ping" >/dev/null && break; sleep 0.2; done

echo "== basics"
check "ping version" "$(C "$B/api/ping" | J 'd["version"]')" "1.7.0"
check "state version" "$(C "$B/api/state" | J 'd["version"]')" "1.7.0"
check "host check on new endpoint" "$(code -H 'Host: evil.example' "$B/api/folders")" "403"
check "origin check on new POST" "$(C -o /dev/null -w '%{http_code}' -X POST -H 'Origin: http://evil.example' -H 'Content-Type: application/json' --data '{"folders":[]}' "$B/api/folders")" "403"

echo "== settings"
check "settings default" "$(C "$B/api/settings" | J 'd')" '{"theme": "light", "keep_audio": true, "minutes_style": "", "ai_speed": "fast", "summary_heads": [], "ai_title": true, "doc_lang": "ko", "cloud": {"has_key": false, "model": "auto", "default_on": false, "tasks_on": false, "models": []}}'
check "settings partial theme" "$(post_json /api/settings '{"theme":"dark"}' | J 'd')" '{"theme": "dark", "keep_audio": true, "minutes_style": "", "ai_speed": "fast", "summary_heads": [], "ai_title": true, "doc_lang": "ko", "cloud": {"has_key": false, "model": "auto", "default_on": false, "tasks_on": false, "models": []}}'
check "settings bad theme 400" "$(post_code /api/settings '{"theme":"blue"}')" "400"
check "settings bad theme text" "$(body | J 'd["error"]')" "설정이 올바르지 않아요."
check "settings bad keep_audio 400" "$(post_code /api/settings '{"keep_audio":"yes"}')" "400"
check "settings not json 400" "$(post_code /api/settings 'xx')" "400"
check "settings bad ai_speed 400" "$(post_code /api/settings '{"ai_speed":"turbo"}')" "400"
check "settings unknown key ignored" "$(post_json /api/settings '{"foo":1}' | J 'd')" '{"theme": "dark", "keep_audio": true, "minutes_style": "", "ai_speed": "fast", "summary_heads": [], "ai_title": true, "doc_lang": "ko", "cloud": {"has_key": false, "model": "auto", "default_on": false, "tasks_on": false, "models": []}}'

echo "== folders"
check "folders empty" "$(C "$B/api/folders" | J 'd')" '{"folders": []}'
check "folders replace trims" "$(post_json /api/folders '{"folders":["회사"," 집 ","공부"]}' | J 'd["folders"]')" '["회사", "집", "공부"]'
check "folders kept order" "$(C "$B/api/folders" | J 'd["folders"]')" '["회사", "집", "공부"]'
check "folders dup 400" "$(post_code /api/folders '{"folders":["회사","회사 "]}')" "400"
check "folders dup text" "$(body | J 'd["error"]')" "같은 이름의 폴더가 이미 있어요."
check "folders empty name" "$(post_code /api/folders '{"folders":["  "]}'; echo -n ' '; body | J 'd["error"]')" "400 폴더 이름을 적어 주세요."
LONG31=$($PY -c 'print("가"*31)')
check "folders long name" "$(post_code /api/folders "{\"folders\":[\"$LONG31\"]}"; echo -n ' '; body | J 'd["error"]')" "400 폴더 이름은 30자까지 쓸 수 있어요."
MANY=$($PY -c 'import json; print(json.dumps({"folders":["f%d"%i for i in range(31)]}))')
check "folders max 30" "$(post_code /api/folders "$MANY"; echo -n ' '; body | J 'd["error"]')" "400 폴더는 30개까지 만들 수 있어요."
check "folders control char" "$(post_code /api/folders '{"folders":["a\nb"]}'; echo -n ' '; body | J 'd["error"]')" "400 폴더 이름에 쓸 수 없는 글자가 있어요."
check "folders bad body" "$(post_code /api/folders '{"folders":"회사"}'; echo -n ' '; body | J 'd["error"]')" "400 폴더 목록이 올바르지 않아요."
check "folders unchanged after errors" "$(C "$B/api/folders" | J 'd["folders"]')" '["회사", "집", "공부"]'

echo "== vocab"
check "vocab empty" "$(C "$B/api/vocab" | J 'd')" '{"words": [], "max": 50}'
check "vocab save" "$(post_json /api/vocab '{"words":[" 소리글 ","김민지","",  "Kubernetes"]}' | J 'd')" '{"words": ["소리글", "김민지", "Kubernetes"], "max": 50}'
check "vocab too short" "$(post_code /api/vocab '{"words":["가"]}'; echo -n ' '; body | J 'd["error"]')" "400 '가' — 단어는 2자에서 24자 사이로 적어 주세요."
check "vocab too long" "$(post_code /api/vocab "{\"words\":[\"$($PY -c 'print("나"*25)')\"]}")" "400"
check "vocab dup" "$(post_code /api/vocab '{"words":["kubernetes","Kubernetes"]}'; echo -n ' '; body | J 'd["error"]')" "400 'Kubernetes' — 이미 단어장에 있는 단어예요."
W51=$($PY -c 'import json; print(json.dumps({"words":["단어%d"%i for i in range(51)]}))')
check "vocab max 50" "$(post_code /api/vocab "$W51"; echo -n ' '; body | J 'd["error"]')" "400 단어장에는 50개까지 넣을 수 있어요."
W50=$($PY -c 'import json; print(json.dumps({"words":["단어%d"%i for i in range(50)]}))')
check "vocab 50 ok" "$(post_json /api/vocab "$W50" | J 'len(d["words"])')" "50"
check "vocab bad body" "$(post_code /api/vocab '{"words":[1,2]}'; echo -n ' '; body | J 'd["error"]')" "400 단어 목록이 올바르지 않아요."
post_json /api/vocab '{"words":["소리글","김민지"]}' >/dev/null
check "vocab stored in 기록" "$(J 'd["words"]' < "$REC/_vocab.json")" '["소리글", "김민지"]'

echo "== start validation"
check "start unknown folder" "$(C -o "$TMPF/body" -w '%{http_code}' -X POST --data-binary @"$ROOT/t/short.mp3" "$B/api/start?name=a.mp3&folder=%EC%97%86%EC%9D%8C"; echo -n ' '; body | J 'd["error"]')" "400 그런 폴더가 없어요."
check "start bad auto" "$(C -o /dev/null -w '%{http_code}' -X POST --data-binary @"$ROOT/t/short.mp3" "$B/api/start?name=a.mp3&auto=everything")" "400"
check "start bad vocab" "$(C -o /dev/null -w '%{http_code}' -X POST --data-binary @"$ROOT/t/short.mp3" "$B/api/start?name=a.mp3&vocab=2")" "400"
MEMO_LONG=$($PY -c 'print("%EA%B0%80"*5001)')
check "start memo too long" "$(C -o "$TMPF/body" -w '%{http_code}' -X POST --data-binary @"$ROOT/t/short.mp3" "$B/api/start?name=a.mp3&memo=$MEMO_LONG"; echo -n ' '; body | J 'd["error"]')" "400 메모가 너무 길어요. 5000자까지 쓸 수 있어요."
echo "== Cohere(시험용) not installed"
check "state lists cohere engine (not installed)" "$(C "$B/api/state" | J 'd["engines"]')" '{"cohere": {"installed": false}, "cloud": {"ready": false}}'
check "state models has cohere" "$(C "$B/api/state" | J '[d["models"]["cohere"], d["model_mb"]["cohere"], sorted(d["models"])]')" '[false, 933, ["accurate", "cohere", "fast"]]'
check "start cohere not installed -> 400 + text" "$(C -o "$TMPF/body" -w '%{http_code}' -X POST --data-binary @"$ROOT/t/short.mp3" "$B/api/start?name=a.mp3&quality=cohere"; echo -n ' '; body | J '"Cohere 엔진 설치" in d["error"] and "설치되지 않았어요" in d["error"]')" "400 true"
check "start unknown quality still 400" "$(C -o /dev/null -w '%{http_code}' -X POST --data-binary @"$ROOT/t/short.mp3" "$B/api/start?name=a.mp3&quality=best")" "400"
check "start bad summary form" "$(C -o "$TMPF/body" -w '%{http_code}' -X POST --data-binary @"$ROOT/t/short.mp3" "$B/api/start?name=a.mp3&auto=summary&form=essay"; echo -n ' '; body | J 'd["error"]')" "400 설정이 올바르지 않아요."
check "start 내 틀 with no saved headings" "$(C -o "$TMPF/body" -w '%{http_code}' -X POST --data-binary @"$ROOT/t/short.mp3" "$B/api/start?name=a.mp3&auto=all&form=custom"; echo -n ' '; body | J '"내 틀" in d["error"]')" "400 true"
check "server still fine after refused cohere" "$(C "$B/api/ping" | J 'd["app"]')" "sorigul"
check "no job after rejected starts" "$(C "$B/api/state" | J 'd["job"]')" "null"

echo "== start with folder + vocab + memo + auto=all (AI model not pulled yet)"
MEMO_ENC=$($PY -c 'import urllib.parse; print(urllib.parse.quote("첫 메모 & 둘째=줄\n끝"))')
check "start ok" "$(C -X POST --data-binary @"$ROOT/t/녹음_테스트.m4a" "$B/api/start?name=%EC%A3%BC%EA%B0%84%ED%9A%8C%EC%9D%98.M4A&lang=ko&quality=fast&folder=%ED%9A%8C%EC%82%AC&vocab=1&auto=all&memo=$MEMO_ENC" | J 'd["ok"]')" "true"
check "job hotwords (FAKE view)" "$(C "$B/api/state" | J 'd["job"]["hotwords"]')" "소리글 김민지"
check "job options in view" "$(C "$B/api/state" | J '[d["job"]["folder"], d["job"]["vocab"], d["job"]["auto"], d["job"]["form"]]')" '["회사", true, "all", "meeting"]'
wait_job done
ST=$(C "$B/api/state")
check "ai job already there at done" "$(echo "$ST" | J 'd["ai_job"] is not None and d["ai_job"]["kinds"]')" '["summary", "minutes", "tasks"]'
check "auto_started" "$(echo "$ST" | J 'd["job"]["auto_started"]')" "true"
RID=$(echo "$ST" | J 'd["job"]["record_id"]')
echo "record: $RID"
check "busy upload while auto AI runs" "$(C -o /dev/null -w '%{http_code}' -X POST --data-binary @"$ROOT/t/short.mp3" "$B/api/start?name=a.mp3")" "409"
wait_ai done
check "auto AI made three docs" "$(C "$B/api/state" | J 'd["ai_job"]["done_kinds"]')" '["summary", "minutes", "tasks"]'
check "auto summary in the meeting form when none is given" "$(C "$B/api/state" | J 'd["ai_job"]["form"]')" "meeting"
C -X POST "$B/api/ai/reset" >/dev/null; C -X POST "$B/api/reset" >/dev/null
C "$B/api/record?id=$RID" > "$TMPF/rec.json"
check "record docs all filled" "$(J 'all(d["docs"][k]["text"] for k in ("summary","minutes","tasks"))' < "$TMPF/rec.json")" "true"
check "summary has stamps" "$(J '"[00:" in d["docs"]["summary"]["text"]' < "$TMPF/rec.json")" "true"
check "pull happened (pullable model)" "$(C "$OL/__log" | J 'len([x for x in d if "pull" in x])')" "1"
check "record view new fields" "$(J '[d["folder"], d["star"], d["memo"], d["has_audio"]]' < "$TMPF/rec.json")" '["회사", false, "첫 메모 & 둘째=줄\n끝", true]'
check "script uses mm:ss stamps" "$(J 'd["script"][:8]' < "$TMPF/rec.json")" "[00:00] "
check "audio kept as <id>.m4a" "$(ls "$REC" | grep -c "^$RID\.m4a$")" "1"
check "work dir empty" "$(ls "$WORK/Sorigul/runtime/work" | wc -l)" "0"
C "$B/api/records" > "$TMPF/recs.json"
check "records ignore _folders/_vocab/audio" "$(J 'len(d["records"])' < "$TMPF/recs.json")" "1"
check "brief new keys" "$(J 'sorted(d["records"][0].keys())' < "$TMPF/recs.json")" '["created", "date", "duration", "filename", "folder", "has", "has_audio", "id", "preview", "star", "title", "words"]'
check "brief words: a list, empty for a short script" "$(J 'd["records"][0]["words"]' < "$TMPF/recs.json")" '[]'
check "brief values" "$(J '[d["records"][0]["folder"], d["records"][0]["star"], d["records"][0]["has_audio"], d["records"][0]["filename"]]' < "$TMPF/recs.json")" '["회사", false, true, "주간회의.M4A"]'
check "brief preview clean" "$(J '(lambda p: "[" not in p and "\n" not in p and 0 < len(p) <= 90)(d["records"][0]["preview"])' < "$TMPF/recs.json")" "true"
check "brief has docs" "$(J 'd["records"][0]["has"]' < "$TMPF/recs.json")" '{"summary": true, "minutes": true, "tasks": true}'
check "settings kept with ai_model" "$($PY -c 'import json,sys; d=json.load(open(sys.argv[1],encoding="utf-8")); print(d.get("theme"), d.get("ai_model"))' "$WORK/Sorigul/runtime/settings.json")" "dark gemma3:4b"

echo "== translated copies (번역본)"
TR="$B/api/ai/start?id=$RID&kinds=translate"
check "translate bad kind 400" "$(code -X POST "$TR&of=memo&to=en")" "400"
check "translate bad kind text" "$(body | J 'd["error"]')" "무엇을 번역할지 알 수 없어요."
check "translate bad language 400" "$(code -X POST "$TR&of=summary&to=de")" "400"
check "translate bad language text" "$(body | J 'd["error"]')" "번역할 언어가 올바르지 않아요."
check "translate unknown record 404" "$(code -X POST "$B/api/ai/start?id=20991231-000000-ffffff&kinds=translate&of=summary&to=en")" "404"
check "record has no copies yet" "$(C "$B/api/record?id=$RID" | J 'd["trans"]')" "{}"
check "translate summary starts" "$(C -X POST "$TR&of=summary&to=en&model=gemma3:4b" | J 'd["ok"]')" "true"
check "busy while translating 409" "$(code -X POST "$TR&of=minutes&to=ja&model=gemma3:4b")" "409"
check "busy text same as documents" "$(body | J 'd["error"]')" "AI가 이미 다른 글을 만드는 중이에요."
check "clear refused while making that copy" "$(code -X POST "$B/api/record/trans/clear?id=$RID&of=summary")" "409"
wait_ai done
check "translate job view" "$(C "$B/api/state" | J '[d["ai_job"]["kinds"], d["ai_job"]["of"], d["ai_job"]["to"], d["ai_job"]["step"] == d["ai_job"]["steps"] >= 1]')" '[["translate"], "summary", "en", true]'
C -X POST "$B/api/ai/reset" >/dev/null
C "$B/api/record?id=$RID" > "$TMPF/rec.json"
check "copy stored with language and model" "$(J '[d["trans"]["summary"][k] for k in ("lang", "model", "stale")]' < "$TMPF/rec.json")" '["en", "gemma3:4b", false]'
check "copy has the same lines and stamps" "$(J '(lambda a, b: len(a) == len(b) and all(__import__("re").findall(r"\[[0-9:]+\]", x) == __import__("re").findall(r"\[[0-9:]+\]", y) for x, y in zip(a, b)))(d["docs"]["summary"]["text"].split("\n"), d["trans"]["summary"]["text"].split("\n"))' < "$TMPF/rec.json")" "true"
check "copy is translated" "$(J '"[EN]" in d["trans"]["summary"]["text"]' < "$TMPF/rec.json")" "true"
check "translate script to Korean" "$(C -X POST "$TR&of=script&to=ko&model=gemma3:4b" | J 'd["ok"]')" "true"
wait_ai done; C -X POST "$B/api/ai/reset" >/dev/null
SCRIPT_JSON=$(C "$B/api/record?id=$RID" | J 'json.dumps({"script": d["script"] + "\n\n[09:59] 고친 줄"}, ensure_ascii=False)')
check "script copy fresh" "$(C "$B/api/record?id=$RID" | J 'd["trans"]["script"]["stale"]')" "false"
post_json "/api/record/save?id=$RID" "$SCRIPT_JSON" > /dev/null
check "script edited -> script copy stale, summary copy not" "$(C "$B/api/record?id=$RID" | J '[d["trans"]["script"]["stale"], d["trans"]["summary"]["stale"]]')" "[true, false]"
check "clear script copy" "$(C -X POST "$B/api/record/trans/clear?id=$RID&of=script" | J 'sorted(d["trans"])')" '["summary"]'
check "clear bad kind 400" "$(code -X POST "$B/api/record/trans/clear?id=$RID&of=x")" "400"
check "remake summary" "$(C -X POST "$B/api/ai/start?id=$RID&kinds=summary&model=gemma3:4b" | J 'd["ok"]')" "true"
wait_ai done; C -X POST "$B/api/ai/reset" >/dev/null
check "remade summary drops its copy" "$(C "$B/api/record?id=$RID" | J 'd["trans"]')" "{}"

echo "== quiz (퀴즈)"
QZ="$B/api/ai/start?id=$RID&kinds=quiz"
check "quiz bad count 400" "$(code -X POST "$QZ&n=7&model=gemma3:4b")" "400"
check "quiz bad count text" "$(body | J 'd["error"]')" "문제 수는 5나 10, 20 가운데에서 골라 주세요."
check "quiz unknown record 404" "$(code -X POST "$B/api/ai/start?id=20991231-000000-ffffff&kinds=quiz&n=5")" "404"
check "record has no quiz yet" "$(C "$B/api/record?id=$RID" | J 'd["quiz"]')" "null"
QSCRIPT=$(C "$B/api/record?id=$RID" | J 'd["script"]')
LONG_JSON=$($PY -c 'import json,sys; s=sys.argv[1].strip(); print(json.dumps({"script": s + "".join("\n\n[%02d:%02d] 지어낸 화분 이야기 %d번째 문단입니다. 받침 색은 초록으로 정했습니다." % (10 + i // 60, i % 60, i) for i in range(60))}, ensure_ascii=False))' "$QSCRIPT")
post_json "/api/record/save?id=$RID" "$LONG_JSON" > /dev/null
check "quiz starts" "$(C -X POST "$QZ&n=5&model=gemma3:4b" | J 'd["ok"]')" "true"
check "busy while making a quiz 409" "$(code -X POST "$QZ&n=5&model=gemma3:4b")" "409"
check "quiz busy text same as documents" "$(body | J 'd["error"]')" "AI가 이미 다른 글을 만드는 중이에요."
check "quiz clear refused while making it" "$(code -X POST "$B/api/record/quiz/clear?id=$RID")" "409"
wait_ai done
check "quiz job view" "$(C "$B/api/state" | J '[d["ai_job"]["kinds"], d["ai_job"]["n"], d["ai_job"]["done_kinds"], d["ai_job"]["step"] == d["ai_job"]["steps"] >= 3]')" '[["quiz"], 5, ["quiz"], true]'
C -X POST "$B/api/ai/reset" >/dev/null
C "$B/api/record?id=$RID" > "$TMPF/rec.json"
check "quiz stored" "$(J '[len(d["quiz"]["items"]) >= 3, d["quiz"]["model"], d["quiz"]["stale"]]' < "$TMPF/rec.json")" '[true, "gemma3:4b", false]'
check "quiz items have four choices and an answer" "$(J 'all(len(x["choices"]) == 4 and 0 <= x["answer"] <= 3 and x["q"] for x in d["quiz"]["items"])' < "$TMPF/rec.json")" "true"
check "quiz answers spread" "$(J '[x["answer"] for x in d["quiz"]["items"]][:3]' < "$TMPF/rec.json")" "[0, 1, 2]"
check "quiz times are numbers" "$(J 'all(isinstance(x["t"], (int, float)) for x in d["quiz"]["items"])' < "$TMPF/rec.json")" "true"
post_json "/api/record/save?id=$RID" "$(J 'json.dumps({"script": d["script"] + "\n\n[59:00] 고친 줄"}, ensure_ascii=False)' < "$TMPF/rec.json")" > /dev/null
check "script edited -> quiz stale" "$(C "$B/api/record?id=$RID" | J 'd["quiz"]["stale"]')" "true"
check "quiz clear" "$(C -X POST "$B/api/record/quiz/clear?id=$RID" | J '[d["ok"], d["quiz"]]')" "[true, null]"
check "quiz gone" "$(C "$B/api/record?id=$RID" | J 'd["quiz"]')" "null"
post_json "/api/record/save?id=$RID" "$($PY -c 'import json,sys; print(json.dumps({"script": sys.argv[1]}, ensure_ascii=False))' "$QSCRIPT")" > /dev/null
check "script put back" "$(C "$B/api/record?id=$RID" | J 'd["script"]')" "$QSCRIPT"

echo "== slides (슬라이드 초안)"
SL="$B/api/ai/start?id=$RID&kinds=slides"
check "slides bad count 400" "$(code -X POST "$SL&n=7&model=gemma3:4b")" "400"
check "slides bad count text" "$(body | J 'd["error"]')" "슬라이드 수는 5, 8, 12 가운데에서 골라 주세요."
check "slides unknown record 404" "$(code -X POST "$B/api/ai/start?id=20991231-000000-ffffff&kinds=slides&n=5")" "404"
check "record has no slides yet" "$(C "$B/api/record?id=$RID" | J 'd["slides"]')" "null"
check "slides pptx without a draft 404" "$(code "$B/api/record/slides.pptx?id=$RID"; echo -n ' '; body | J 'd["error"]')" "404 슬라이드 초안이 없어요. 먼저 만들어 주세요."
check "slides save without a draft 409" "$(post_code "/api/record/slides/save?id=$RID" '{"items":[{"title":"가","bullets":[]}]}')" "409"
post_json "/api/record/save?id=$RID" "$LONG_JSON" > /dev/null
check "slides starts" "$(C -X POST "$SL&n=5&model=gemma3:4b" | J 'd["ok"]')" "true"
check "busy while making slides 409" "$(code -X POST "$SL&n=5&model=gemma3:4b"; echo -n ' '; body | J 'd["error"]')" "409 AI가 이미 다른 글을 만드는 중이에요."
check "slides clear refused while making them" "$(code -X POST "$B/api/record/slides/clear?id=$RID")" "409"
wait_ai done
check "slides job view" "$(C "$B/api/state" | J '[d["ai_job"]["kinds"], d["ai_job"]["n"], d["ai_job"]["done_kinds"], d["ai_job"]["step"] == d["ai_job"]["steps"] == 4]')" '[["slides"], 5, ["slides"], true]'
C -X POST "$B/api/ai/reset" >/dev/null
C "$B/api/record?id=$RID" > "$TMPF/rec.json"
check "slides stored" "$(J '[len(d["slides"]["items"]), d["slides"]["model"], d["slides"]["stale"], d["slides"]["edited"], d["slides"]["items"][-1]["title"]]' < "$TMPF/rec.json")" '[5, "gemma3:4b", false, false, "정리"]'
check "slides title slide" "$(J 'd["slides"]["items"][0]["title"] == d["title"] and len(d["slides"]["items"][0]["bullets"]) == 1' < "$TMPF/rec.json")" "true"
check "slides content has 3-5 bullets, no marks" "$(J 'all(3 <= len(x["bullets"]) <= 5 and "[" not in x["title"] + "".join(x["bullets"]) for x in d["slides"]["items"][1:])' < "$TMPF/rec.json")" "true"
check "slides save ok" "$(post_json "/api/record/slides/save?id=$RID" '{"items":[{"title":"고친 제목","bullets":["하나","둘"]}]}' | J '[d["ok"], d["slides"]["items"], d["slides"]["edited"]]')" '[true, [{"title": "고친 제목", "bullets": ["하나", "둘"]}], true]'
check "slides save too many 400" "$(post_code "/api/record/slides/save?id=$RID" "$($PY -c 'import json; print(json.dumps({"items":[{"title":"가","bullets":[]}]*21}))')"; echo -n ' '; body | J 'd["error"]')" "400 슬라이드는 1장에서 20장까지 둘 수 있어요."
check "slides save long bullet 400" "$(post_code "/api/record/slides/save?id=$RID" "$($PY -c 'import json; print(json.dumps({"items":[{"title":"가","bullets":["나"*201]}]}))')"; echo -n ' '; body | J 'd["error"]')" "400 1번 슬라이드의 요점 한 줄이 너무 길어요. 200자까지 쓸 수 있어요."
check "slides save bad body 400" "$(post_code "/api/record/slides/save?id=$RID" 'nope'; echo -n ' '; body | J 'd["error"]')" "400 슬라이드 내용이 올바르지 않아요."
check "slides save origin check" "$(C -o /dev/null -w '%{http_code}' -X POST -H 'Origin: http://evil.example' -H 'Content-Type: application/json' --data '{"items":[]}' "$B/api/record/slides/save?id=$RID")" "403"
check "slides pptx 200" "$(C -D "$TMPF/h" -o "$TMPF/s.pptx" -w '%{http_code}' "$B/api/record/slides.pptx?id=$RID")" "200"
check "slides pptx content-type" "$(grep -i '^content-type:' "$TMPF/h" | tr -d '\r' | cut -d' ' -f2-)" "application/vnd.openxmlformats-officedocument.presentationml.presentation"
check "slides pptx is a zip with the slide" "$($PY -c 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(sorted(n for n in z.namelist() if n.startswith("ppt/slides/slide")), "고친 제목" in z.read("ppt/slides/slide1.xml").decode("utf-8"))' "$TMPF/s.pptx")" "['ppt/slides/slide1.xml'] True"
post_json "/api/record/save?id=$RID" "$(J 'json.dumps({"script": d["script"] + "\n\n[59:00] 고친 줄"}, ensure_ascii=False)' < "$TMPF/rec.json")" > /dev/null
check "script edited -> slides stale" "$(C "$B/api/record?id=$RID" | J 'd["slides"]["stale"]')" "true"
check "slides clear" "$(C -X POST "$B/api/record/slides/clear?id=$RID" | J '[d["ok"], d["slides"]]')" "[true, null]"
check "slides gone" "$(C "$B/api/record?id=$RID" | J 'd["slides"]')" "null"
post_json "/api/record/save?id=$RID" "$($PY -c 'import json,sys; print(json.dumps({"script": sys.argv[1]}, ensure_ascii=False))' "$QSCRIPT")" > /dev/null
check "script put back after slides" "$(C "$B/api/record?id=$RID" | J 'd["script"]')" "$QSCRIPT"

echo "== audio streaming"
SIZE=$(stat -c %s "$ROOT/t/녹음_테스트.m4a")
check "audio full 200" "$(C -D "$TMPF/h" -o "$TMPF/a" -w '%{http_code}' "$B/api/record/audio?id=$RID")" "200"
check "audio full bytes equal" "$(cmp -s "$TMPF/a" "$ROOT/t/녹음_테스트.m4a" && echo same)" "same"
check "audio content-type" "$(grep -i '^content-type:' "$TMPF/h" | tr -d '\r' | cut -d' ' -f2-)" "audio/mp4"
check "audio accept-ranges" "$(grep -i '^accept-ranges:' "$TMPF/h" | tr -d '\r' | cut -d' ' -f2-)" "bytes"
check "audio content-length" "$(grep -i '^content-length:' "$TMPF/h" | tr -d '\r' | cut -d' ' -f2-)" "$SIZE"
check "range a-b 206" "$(C -D "$TMPF/h" -o "$TMPF/a" -w '%{http_code}' -H 'Range: bytes=100-199' "$B/api/record/audio?id=$RID")" "206"
check "range a-b content-range" "$(grep -i '^content-range:' "$TMPF/h" | tr -d '\r' | cut -d' ' -f2-)" "bytes 100-199/$SIZE"
check "range a-b bytes" "$(cmp -s "$TMPF/a" <(tail -c +101 "$ROOT/t/녹음_테스트.m4a" | head -c 100) && echo same)" "same"
check "range a- 206" "$(C -D "$TMPF/h" -o "$TMPF/a" -w '%{http_code}' -H "Range: bytes=$((SIZE-1000))-" "$B/api/record/audio?id=$RID")" "206"
check "range a- content-range" "$(grep -i '^content-range:' "$TMPF/h" | tr -d '\r' | cut -d' ' -f2-)" "bytes $((SIZE-1000))-$((SIZE-1))/$SIZE"
check "range a- size" "$(stat -c %s "$TMPF/a")" "1000"
check "range -n 206" "$(C -D "$TMPF/h" -o "$TMPF/a" -w '%{http_code}' -H 'Range: bytes=-500' "$B/api/record/audio?id=$RID")" "206"
check "range -n bytes" "$(cmp -s "$TMPF/a" <(tail -c 500 "$ROOT/t/녹음_테스트.m4a") && echo same)" "same"
check "range end clamped" "$(C -D "$TMPF/h" -o /dev/null -w '%{http_code}' -H "Range: bytes=0-999999999" "$B/api/record/audio?id=$RID"; grep -i '^content-range:' "$TMPF/h" | tr -d '\r' | cut -d' ' -f2- | sed 's/^/ /')" "206 bytes 0-$((SIZE-1))/$SIZE"
check "range past end 416" "$(C -D "$TMPF/h" -o /dev/null -w '%{http_code}' -H "Range: bytes=$SIZE-" "$B/api/record/audio?id=$RID")" "416"
check "416 content-range" "$(grep -i '^content-range:' "$TMPF/h" | tr -d '\r' | cut -d' ' -f2-)" "bytes */$SIZE"
check "range -0 416" "$(C -o /dev/null -w '%{http_code}' -H 'Range: bytes=-0' "$B/api/record/audio?id=$RID")" "416"
check "multi range -> 200 full" "$(C -o /dev/null -w '%{http_code}' -H 'Range: bytes=0-1,5-6' "$B/api/record/audio?id=$RID")" "200"
check "HEAD audio" "$(C -I -o /dev/null -w '%{http_code}' "$B/api/record/audio?id=$RID")" "200"
check "audio bad id 404" "$(code "$B/api/record/audio?id=..%2F..%2Fetc%2Fpasswd")" "404"
check "audio unknown id 404" "$(code "$B/api/record/audio?id=20260101-000000-abcdef")" "404"

echo "== save folder / star / memo"
check "save star+memo+folder" "$(post_json "/api/record/save?id=$RID" '{"star":true,"memo":"메모 고침","folder":"집"}' | J '[d["ok"], d["brief"]["star"], d["brief"]["folder"]]')" '[true, true, "집"]'
check "view after save" "$(C "$B/api/record?id=$RID" | J '[d["star"], d["memo"], d["folder"]]')" '[true, "메모 고침", "집"]'
check "save unknown folder" "$(post_code "/api/record/save?id=$RID" '{"folder":"없는 폴더"}'; echo -n ' '; body | J 'd["error"]')" "400 그런 폴더가 없어요."
MEMO20001=$($PY -c 'import json; print(json.dumps({"memo":"가"*20001}))')
check "save memo too long" "$(post_code "/api/record/save?id=$RID" "$MEMO20001"; echo -n ' '; body | J 'd["error"]')" "400 메모가 너무 길어요. 20000자까지 쓸 수 있어요."
check "save star non-bool ignored" "$(post_json "/api/record/save?id=$RID" '{"star":"no"}' | J 'd["brief"]["star"]')" "true"
check "save nothing changed by errors" "$(C "$B/api/record?id=$RID" | J '[d["star"], d["memo"], d["folder"]]')" '[true, "메모 고침", "집"]'
check "save folder empty" "$(post_json "/api/record/save?id=$RID" '{"folder":""}' | J 'd["brief"]["folder"]')" ""
post_json "/api/record/save?id=$RID" '{"folder":"회사"}' >/dev/null
check "save bad id 404" "$(post_code "/api/record/save?id=..%2Fx" '{"star":true}')" "404"

echo "== folder rename / remove (records follow)"
check "rename" "$(post_json /api/folders/rename '{"from":"회사","to":"본사"}' | J 'd["folders"]')" '["본사", "집", "공부"]'
check "record followed rename" "$(C "$B/api/record?id=$RID" | J 'd["folder"]')" "본사"
check "rename to existing" "$(post_code /api/folders/rename '{"from":"본사","to":"집"}'; echo -n ' '; body | J 'd["error"]')" "400 같은 이름의 폴더가 이미 있어요."
check "rename unknown" "$(post_code /api/folders/rename '{"from":"없음","to":"새"}'; echo -n ' '; body | J 'd["error"]')" "400 그런 폴더가 없어요."
check "rename empty to" "$(post_code /api/folders/rename '{"from":"본사","to":" "}'; echo -n ' '; body | J 'd["error"]')" "400 폴더 이름을 적어 주세요."
check "rename same name" "$(post_json /api/folders/rename '{"from":"본사","to":"본사"}' | J 'd["folders"]')" '["본사", "집", "공부"]'
check "rename bad body" "$(post_code /api/folders/rename '{"from":1}')" "400"
check "remove folder" "$(post_json /api/folders '{"folders":["공부","집"]}' | J 'd["folders"]')" '["공부", "집"]'
check "record folder cleared" "$(C "$B/api/record?id=$RID" | J 'd["folder"]')" ""
check "folders file in 기록" "$(J 'd["folders"]' < "$REC/_folders.json")" '["공부", "집"]'

echo "== old record + bad audio names"
OLD=20250101-101010-abc123
printf '%s' '{"id":"'$OLD'","title":"옛 기록","filename":"old.mp3","created":1735700000,"date":"2025-01-01","people":"","duration":12.0,"segments":[{"start":0,"end":3,"text":"옛 문장"}],"script":"[00:00:00] 옛 문장입니다.\n\n[00:00:05] 둘째 문단","docs":{"summary":{"text":"요약"}}}' > "$REC/$OLD.json"
check "old record view defaults" "$(C "$B/api/record?id=$OLD" | J '[d["folder"], d["star"], d["memo"], d["has_audio"]]')" '["", false, "", false]'
check "old record brief" "$(C "$B/api/records" | J '[ (r["folder"], r["star"], r["has_audio"], r["preview"]) for r in d["records"] if r["id"]=="'$OLD'"][0]')" '["", false, false, "옛 문장입니다. 둘째 문단"]'
check "old record audio 404" "$(code "$B/api/record/audio?id=$OLD"; echo -n ' '; body | J 'd["error"]')" "404 다시 들을 녹음 파일이 없어요."
check "old record save works" "$(post_json "/api/record/save?id=$OLD" '{"star":true}' | J 'd["brief"]["star"]')" "true"
EVIL=20250101-101011-abc124
echo "secret" > "$WORK/Sorigul/secret.mp3"
printf '%s' '{"id":"'$EVIL'","title":"x","created":1,"script":"","segments":[],"docs":{},"audio":"../secret.mp3"}' > "$REC/$EVIL.json"
check "traversal audio 404" "$(code "$B/api/record/audio?id=$EVIL")" "404"
check "traversal has_audio false" "$(C "$B/api/record?id=$EVIL" | J 'd["has_audio"]')" "false"
printf '%s' '{"id":"'$EVIL'","title":"x","created":1,"script":"","segments":[],"docs":{},"audio":"'$RID'.m4a"}' > "$REC/$EVIL.json"
check "other record's audio 404" "$(code "$B/api/record/audio?id=$EVIL")" "404"
check "delete evil keeps other audio" "$(C -X POST "$B/api/record/delete?id=$EVIL" | J 'd["ok"]'; ls "$REC" | grep -c "^$RID\.m4a$")" "true
1"
check "secret untouched" "$(cat "$WORK/Sorigul/secret.mp3")" "secret"
echo '{"id":"x"}' > "$REC/notes.json"
check "stray json ignored" "$(C "$B/api/records" | J 'len(d["records"])')" "2"

echo "== keep_audio off + no auto + no vocab"
post_json /api/settings '{"keep_audio":false}' >/dev/null
C -X POST --data-binary @"$ROOT/t/short.mp3" "$B/api/start?name=b.mp3&lang=ko&quality=fast&auto=none" >/dev/null
check "hotwords empty without vocab" "$(C "$B/api/state" | J 'd["job"]["hotwords"]')" ""
wait_job done
ST=$(C "$B/api/state"); RID2=$(echo "$ST" | J 'd["job"]["record_id"]')
check "no ai job with auto=none" "$(echo "$ST" | J '[d["ai_job"], d["job"]["auto_started"]]')" '[null, false]'
check "no audio kept when off" "$(C "$B/api/record?id=$RID2" | J 'd["has_audio"]'; ls "$REC" | grep -c "^$RID2\.")" "false
1"
check "work dir empty (off)" "$(ls "$WORK/Sorigul/runtime/work" | wc -l)" "0"
C -X POST "$B/api/reset" >/dev/null
post_json /api/settings '{"keep_audio":true}' >/dev/null

echo "== delete removes audio"
check "delete ok" "$(C -X POST "$B/api/record/delete?id=$RID" | J 'd["ok"]')" "true"
check "audio kept while in the trash" "$(ls "$REC" | grep -c "^$RID\.m4a$")" "1"
check "destroy ok" "$(C -X POST "$B/api/record/delete?id=$RID&forever=1" | J 'd["ok"]')" "true"
check "audio file gone" "$(ls "$REC" | grep -c "^$RID")" "0"
check "deleted record 404" "$(code "$B/api/record?id=$RID")" "404"
check "delete bad id 404" "$(C -o /dev/null -w '%{http_code}' -X POST "$B/api/record/delete?id=..%2Fx")" "404"

echo "== auto=summary while AI is off -> skipped silently"
kill "$OPID"; wait "$OPID" 2>/dev/null; OPID=""
sleep 0.5
C -X POST --data-binary @"$ROOT/t/short.mp3" "$B/api/start?name=c.webm&lang=ko&quality=fast&auto=summary" >/dev/null
wait_job done
ST=$(C "$B/api/state"); RID3=$(echo "$ST" | J 'd["job"]["record_id"]')
check "auto skipped (no error)" "$(echo "$ST" | J '[d["job"]["status"], d["job"]["auto_started"], d["ai_job"]]')" '["done", false, null]'
check "whisper record carries engine field" "$(C "$B/api/record?id=$RID3" | J '[d["engine"], d["quality"]]')" '["whisper", "fast"]'
check "webm audio type" "$(C -D "$TMPF/h" -o /dev/null -w '%{http_code}' "$B/api/record/audio?id=$RID3"; grep -i '^content-type:' "$TMPF/h" | tr -d '\r' | cut -d' ' -f2- | sed 's/^/ /')" "200 audio/webm"

echo "== old record without engine field"
OLDID=20240101-000000-abcdef
echo '{"id":"'$OLDID'","title":"예전","created":1704067200,"date":"2024-01-01","duration":5,"script":"[00:00:00] 예전 글","segments":[],"docs":{}}' > "$REC/$OLDID.json"
check "old record view engine empty" "$(C "$B/api/record?id=$OLDID" | J '[d["engine"], d["quality"]]')" '["", ""]'
C -X POST "$B/api/record/delete?id=$OLDID" >/dev/null

echo "== Cohere(시험용) installed (second FAKE server, SORIGUL_FAKE_COHERE=1)"
CPORT=${CPORT:-47725}
CB=http://127.0.0.1:$CPORT
mkdir -p "$WORK/cohere/Sorigul"
cp -r "$ROOT/pkg/Sorigul/app" "$WORK/cohere/Sorigul/app"
rm -rf "$WORK/cohere/Sorigul/app/__pycache__"
SORIGUL_FAKE=1 SORIGUL_FAKE_COHERE=1 SORIGUL_OLLAMA=$OL $PY "$WORK/cohere/Sorigul/app/sorigul.py" --no-browser --port "$CPORT" > "$WORK/cohere/server.out" 2>&1 &
CPID=$!
cleanup() { kill "$SPID" 2>/dev/null; [ -n "${OPID:-}" ] && kill "$OPID" 2>/dev/null; [ -n "${CPID:-}" ] && kill "$CPID" 2>/dev/null; }
for i in $(seq 1 50); do C "$CB/api/ping" >/dev/null && break; sleep 0.2; done
check "cohere engine installed (FAKE)" "$(C "$CB/api/state" | J 'd["engines"]["cohere"]["installed"]')" "true"
C -X POST -H 'Content-Type: application/json' --data-binary '{"words":["소리글","김민지"]}' "$CB/api/vocab" >/dev/null
check "start cohere ok" "$(C -X POST --data-binary @"$ROOT/t/녹음_테스트.m4a" "$CB/api/start?name=cohere.m4a&lang=auto&quality=cohere&vocab=1" | J 'd["ok"]')" "true"
check "cohere job: quality, no vocab/hotwords" "$(C "$CB/api/state" | J '[d["job"]["quality"], d["job"]["vocab"], d["job"]["hotwords"], d["job"]["lang"]]')" '["cohere", false, "", "auto"]'
for i in $(seq 1 150); do s=$(C "$CB/api/state" | J 'd["job"]["status"] if d["job"] else "none"'); [ "$s" = "done" ] && break; sleep 0.2; done
ST=$(C "$CB/api/state")
check "cohere job done" "$(echo "$ST" | J '[d["job"]["status"], d["job"]["n_segments"] > 0, d["models"]["cohere"]]')" '["done", true, true]'
CRID=$(echo "$ST" | J 'd["job"]["record_id"]')
check "cohere record engine field" "$(C "$CB/api/record?id=$CRID" | J '[d["engine"], d["quality"]]')" '["cohere", "cohere"]'
check "cohere record on disk" "$(J '[d["engine"], d["quality"], d["lang"]]' < "$WORK/cohere/Sorigul/기록/$CRID.json")" '["cohere", "cohere", "auto"]'
check "cohere model dir used" "$(ls "$WORK/cohere/Sorigul/runtime/models" | tr '\n' ' ')" "cohere-transcribe-2.0-nano "
kill "$CPID" 2>/dev/null; wait "$CPID" 2>/dev/null; CPID=""

echo "== --selfcheck-cohere without the parts (no traceback on screen)"
SC=$(cd "$WORK" && $PY -I "$WORK/Sorigul/app/sorigul.py" --selfcheck-cohere 2>&1); SCC=$?
check "selfcheck-cohere exit 1 when torch missing" "$SCC" "1"
check "selfcheck-cohere plain lines" "$(echo "$SC" | grep -E '^(TRANSCRIBE|WORD_TIMING) ' | tr '\n' ' ')" "TRANSCRIBE NO WORD_TIMING NO "
check "selfcheck-cohere no traceback" "$(echo "$SC" | grep -c 'Traceback')" "0"

echo "== Cohere engine unit + plumbing (t/test_cohere.py, stub torch/transformers)"
CT=$($PY -I "$ROOT/t/test_cohere.py" 2>&1)
echo "$CT" | grep -E '(FAIL|ERROR)' | head -5
check "test_cohere.py all passed" "$(echo "$CT" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== lifting quiet speech: same as web/lib.js, on only when asked (t/test_level.py, needs node)"
TL=$($PY -I -B "$ROOT/t/test_level.py" 2>&1)
echo "$TL" | grep -E '(FAIL|ERROR)' | head -5
check "test_level.py all passed" "$(echo "$TL" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== transcription cut off by a crash (t/test_unfinished.py, server killed and started again)"
TU=$($PY -I -B "$ROOT/t/test_unfinished.py" 2>&1)
echo "$TU" | grep -E '(FAIL|ERROR)' | head -5
check "test_unfinished.py all passed" "$(echo "$TU" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== recordings that could not be transcribed (t/test_kept_recording.py)"
TKR=$($PY -I -B "$ROOT/t/test_kept_recording.py" 2>&1)
echo "$TKR" | grep '^RESULT:'
check "test_kept_recording.py all passed" "$(echo "$TKR" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== only the changed lines of a long text (t/test_cuts.py)"
TCU=$($PY -I -B "$ROOT/t/test_cuts.py" 2>&1)
echo "$TCU" | grep '^RESULT:'
check "test_cuts.py all passed" "$(echo "$TCU" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== two windows changing the same thing, a clock that jumps, old answers (t/test_two_windows.py)"
TTW=$($PY -I -B "$ROOT/t/test_two_windows.py" 2>&1)
echo "$TTW" | grep '^RESULT:'
check "test_two_windows.py all passed" "$(echo "$TTW" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== recordings saved in parts while they are made (t/test_rec_parts.py, server killed and started again)"
TRP=$($PY -I -B "$ROOT/t/test_rec_parts.py" 2>&1)
echo "$TRP" | grep '^RESULT:'
check "test_rec_parts.py all passed" "$(echo "$TRP" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== nothing of other records in the file of one (t/test_export_leaks.py)"
TEL=$($PY -I -B "$ROOT/t/test_export_leaks.py" 2>&1)
echo "$TEL" | grep '^RESULT:'
check "test_export_leaks.py all passed" "$(echo "$TEL" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== transcribing a record again (t/test_again.py, server killed and started again)"
TG=$($PY -I -B "$ROOT/t/test_again.py" 2>&1)
echo "$TG" | grep -E '(FAIL|ERROR)' | head -5
check "test_again.py all passed" "$(echo "$TG" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== languages of the recording (t/test_languages.py)"
TL=$($PY -I -B "$ROOT/t/test_languages.py" 2>&1)
echo "$TL" | grep -E '(FAIL|ERROR)' | head -5
check "test_languages.py all passed" "$(echo "$TL" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== own summary forms (t/test_templates.py)"
TT=$($PY -I -B "$ROOT/t/test_templates.py" 2>&1)
echo "$TT" | grep -E '(FAIL|ERROR)' | head -5
check "test_templates.py all passed" "$(echo "$TT" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== documents cut off by a crash (t/test_ai_unfinished.py, server killed and started again, fake AI)"
TAU=$($PY -I -B "$ROOT/t/test_ai_unfinished.py" 2>&1)
echo "$TAU" | grep -E '(FAIL|ERROR)' | head -5
check "test_ai_unfinished.py all passed" "$(echo "$TAU" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== one-button AI program install (t/test_install.py)"
IT=$($PY -I "$ROOT/t/test_install.py" 2>&1)
echo "$IT" | grep -E '(FAIL|ERROR)' | head -5
check "test_install.py all passed" "$(echo "$IT" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== what goes wrong only on Windows, imitated here (t/test_windows.py)"
TWN=$($PY -I -B "$ROOT/t/test_windows.py" 2>&1)
echo "$TWN" | grep '^RESULT:'
check "test_windows.py all passed" "$(echo "$TWN" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== speakers + minutes style (t/test_speakers.py, fake diarizer)"
ST=$($PY -I "$ROOT/t/test_speakers.py" 2>&1)
echo "$ST" | grep -E '(FAIL|ERROR)' | head -5
check "test_speakers.py all passed" "$(echo "$ST" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== materials words + fixing near-misses (t/test_terms.py)"
TT=$($PY -I -B "$ROOT/t/test_terms.py" 2>&1)
echo "$TT" | grep -E '(FAIL|ERROR)' | head -5
check "test_terms.py all passed" "$(echo "$TT" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== summary speed (t/test_speed.py, fake AI)"
TS=$($PY -I -B "$ROOT/t/test_speed.py" 2>&1)
echo "$TS" | grep -E '(FAIL|ERROR)' | head -5
check "test_speed.py all passed" "$(echo "$TS" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== asking a recording (t/test_ask.py, fake AI)"
TQ=$($PY -I -B "$ROOT/t/test_ask.py" 2>&1)
echo "$TQ" | grep -E '(FAIL|ERROR)' | head -5
check "test_ask.py all passed" "$(echo "$TQ" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== asking across records (t/test_askall.py, fake AI)"
TQA=$($PY -I -B "$ROOT/t/test_askall.py" 2>&1)
echo "$TQA" | grep -E '(FAIL|ERROR)' | head -5
check "test_askall.py all passed" "$(echo "$TQA" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== which records a question is read from (t/test_askall_pick.py, no AI)"
TQP=$($PY -I -B "$ROOT/t/test_askall_pick.py" 2>&1)
echo "$TQP" | grep -E '(FAIL|ERROR)' | head -5
check "test_askall_pick.py all passed" "$(echo "$TQP" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== conversations of the ask panel (t/test_chats.py, fake AI, fake cloud)"
TCH=$($PY -I -B "$ROOT/t/test_chats.py" 2>&1)
echo "$TCH" | grep -E '(FAIL|ERROR)' | head -5
check "test_chats.py all passed" "$(echo "$TCH" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== bookmarks on script lines (t/test_marks.py)"
TM=$($PY -I -B "$ROOT/t/test_marks.py" 2>&1)
echo "$TM" | grep -E '(FAIL|ERROR)' | head -5
check "test_marks.py all passed" "$(echo "$TM" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== lines the engine was unsure of (t/test_unsure.py)"
TUN=$($PY -I -B "$ROOT/t/test_unsure.py" 2>&1)
echo "$TUN" | grep -E '(FAIL|ERROR)' | head -5
check "test_unsure.py all passed" "$(echo "$TUN" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== where in the recording a line of a summary comes from (t/test_cite.py)"
TCI=$($PY -I -B "$ROOT/t/test_cite.py" 2>&1)
echo "$TCI" | grep -E '(FAIL|ERROR)' | head -5
check "test_cite.py all passed" "$(echo "$TCI" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== files are written whole or not at all (t/test_safe_write.py, killed in the middle of a write)"
TSW=$($PY -I -B "$ROOT/t/test_safe_write.py" 2>&1)
echo "$TSW" | grep -E '(FAIL|ERROR)' | head -5
check "test_safe_write.py all passed" "$(echo "$TSW" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== renaming a folder is followed everywhere (t/test_folder_rename.py)"
TFR=$($PY -I -B "$ROOT/t/test_folder_rename.py" 2>&1)
echo "$TFR" | grep -E '(FAIL|ERROR)' | head -5
check "test_folder_rename.py all passed" "$(echo "$TFR" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== the list reads only what changed (t/test_list_cache.py)"
TLC=$($PY -I -B "$ROOT/t/test_list_cache.py" 2>&1)
echo "$TLC" | grep -E '(FAIL|ERROR)' | head -5
check "test_list_cache.py all passed" "$(echo "$TLC" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== changing the speaker of one line (t/test_line_speaker.py)"
TLS=$($PY -I -B "$ROOT/t/test_line_speaker.py" 2>&1)
echo "$TLS" | grep -E '(FAIL|ERROR)' | head -5
check "test_line_speaker.py all passed" "$(echo "$TLS" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== remembering voices (t/test_voices.py, fake diarizer and made-up vectors)"
TV=$($PY -I -B "$ROOT/t/test_voices.py" 2>&1)
echo "$TV" | grep -E '(FAIL|ERROR)' | head -5
check "test_voices.py all passed" "$(echo "$TV" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== translated copies (t/test_translate.py, fake AI)"
TX=$($PY -I -B "$ROOT/t/test_translate.py" 2>&1)
echo "$TX" | grep -E '(FAIL|ERROR)' | head -5
check "test_translate.py all passed" "$(echo "$TX" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== quiz (t/test_quiz.py, fake AI)"
TZ=$($PY -I -B "$ROOT/t/test_quiz.py" 2>&1)
echo "$TZ" | grep -E '(FAIL|ERROR)' | head -5
check "test_quiz.py all passed" "$(echo "$TZ" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== cloud AI (t/test_cloud.py, fake Google)"
TCL=$($PY -I -B "$ROOT/t/test_cloud.py" 2>&1)
echo "$TCL" | grep -E '(FAIL|ERROR)' | head -5
check "test_cloud.py all passed" "$(echo "$TCL" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== transcription by the cloud AI (t/test_cloud_stt.py, fake Google)"
TCS=$($PY -I -B "$ROOT/t/test_cloud_stt.py" 2>&1)
echo "$TCS" | grep -E '(FAIL|ERROR)' | head -5
check "test_cloud_stt.py all passed" "$(echo "$TCS" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== text to send (t/test_rewrite.py, fake AI)"
TRW=$($PY -I -B "$ROOT/t/test_rewrite.py" 2>&1)
echo "$TRW" | grep -E '(FAIL|ERROR)' | head -5
check "test_rewrite.py all passed" "$(echo "$TRW" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== slides (t/test_slides.py, fake AI)"
TS=$($PY -I -B "$ROOT/t/test_slides.py" 2>&1)
echo "$TS" | grep -E '(FAIL|ERROR)' | head -5
check "test_slides.py all passed" "$(echo "$TS" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== quiz levels, quiz and slides from several records, speaker notes (t/test_multi_made.py, fake AI)"
TMM=$($PY -I -B "$ROOT/t/test_multi_made.py" 2>&1)
echo "$TMM" | grep -E '(FAIL|ERROR)' | head -5
check "test_multi_made.py all passed" "$(echo "$TMM" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== share file + record export/import (t/test_share.py)"
TSH=$($PY -I -B "$ROOT/t/test_share.py" 2>&1)
echo "$TSH" | tail -20
check "test_share.py all passed" "$(echo "$TSH" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== markdown file + edited script into the timed segments (t/test_export_md.py)"
TMD=$($PY -I -B "$ROOT/t/test_export_md.py" 2>&1)
echo "$TMD" | tail -20
check "test_export_md.py all passed" "$(echo "$TMD" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== word files (t/test_docx.py)"
TDX=$($PY -I -B "$ROOT/t/test_docx.py" 2>&1)
echo "$TDX" | grep -E '(FAIL|ERROR)' | head -5
check "test_docx.py all passed" "$(echo "$TDX" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== calendar files: events in, tasks out (t/test_events.py)"
TEV=$($PY -I -B "$ROOT/t/test_events.py" 2>&1)
echo "$TEV" | grep -E '(FAIL|ERROR)' | head -5
check "test_events.py all passed" "$(echo "$TEV" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== people list and trash (t/test_people_trash.py, fake AI)"
TPT=$($PY -I -B "$ROOT/t/test_people_trash.py" 2>&1)
echo "$TPT" | grep -E '(FAIL|ERROR)' | head -5
check "test_people_trash.py all passed" "$(echo "$TPT" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== finding inside the records (t/test_find.py)"
TFD=$($PY -I -B "$ROOT/t/test_find.py" 2>&1)
echo "$TFD" | grep -E '(FAIL|ERROR)' | head -5
check "test_find.py all passed" "$(echo "$TFD" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== several records at once: move, star, trash, zip (t/test_batch.py, fake AI)"
TBT=$($PY -I -B "$ROOT/t/test_batch.py" 2>&1)
echo "$TBT" | grep -E '(FAIL|ERROR)' | head -5
check "test_batch.py all passed" "$(echo "$TBT" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== summary forms (t/test_forms.py, fake AI)"
TF=$($PY -I -B "$ROOT/t/test_forms.py" 2>&1)
echo "$TF" | grep -E '(FAIL|ERROR)' | head -5
check "test_forms.py all passed" "$(echo "$TF" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== memo in the prompts + AI record titles (t/test_memo_title.py, fake AI)"
TMT=$($PY -I -B "$ROOT/t/test_memo_title.py" 2>&1)
echo "$TMT" | grep -E "^(FAIL|ERROR):|^RESULT:" | sed 's/^/  /'
check "test_memo_title.py all passed" "$(echo "$TMT" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== reference files read with the documents (t/test_refs.py, fake AI)"
TRF=$($PY -I -B "$ROOT/t/test_refs.py" 2>&1)
echo "$TRF" | grep -E '(FAIL|ERROR)' | head -5
check "test_refs.py all passed" "$(echo "$TRF" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== language of the documents (t/test_doc_lang.py, fake AI)"
TDL=$($PY -I -B "$ROOT/t/test_doc_lang.py" 2>&1)
echo "$TDL" | grep -E "^(FAIL|ERROR):|^RESULT:" | sed 's/^/  /'
check "test_doc_lang.py all passed" "$(echo "$TDL" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== long recordings: documents go on from the last finished piece (t/test_notes_resume.py, fake AI)"
TNR=$($PY -I -B "$ROOT/t/test_notes_resume.py" 2>&1)
echo "$TNR" | grep -E "^(FAIL|ERROR):|^RESULT:" | sed 's/^/  /'
check "test_notes_resume.py all passed" "$(echo "$TNR" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== long meetings: no AI prompt grows without limit (t/test_long_meeting.py, fake AI)"
TLM=$($PY -I -B "$ROOT/t/test_long_meeting.py" 2>&1)
echo "$TLM" | grep -E "^(FAIL|ERROR):|^RESULT:" | sed 's/^/  /'
check "test_long_meeting.py all passed" "$(echo "$TLM" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== document records (문서 분석: /api/doc/start, t/test_docs.py)"
DOCB='{"name":"안내서.pdf","auto":"none","pages":[{"n":1,"text":"첫 쪽의 지어낸 안내 글입니다.\n\n둘째 문단입니다."},{"n":2,"text":"둘째 쪽 글입니다."}]}'
check "doc start 200" "$(post_code /api/doc/start "$DOCB")" "200"
DID=$(body | J 'd["id"]')
check "doc start brief" "$(body | J '[d["ok"], d["ai"], d["brief"]["doc"], d["brief"]["pages"], d["brief"]["title"]]')" '[true, false, true, 2, "안내서"]'
check "doc record view" "$(C "$B/api/record?id=$DID" | J '[d["doc"], d["pages"], d["duration"], d["times"], d["script"]]')" '[true, 2, 0, [], "[p.1] 첫 쪽의 지어낸 안내 글입니다.\n\n둘째 문단입니다.\n\n[p.2] 둘째 쪽 글입니다.\n"]'
check "doc in records list" "$(C "$B/api/records" | J '[[r["doc"], r["pages"]] for r in d["records"] if r["id"] == "'"$DID"'"]')" '[[true, 2]]'
check "recordings brief has no doc key" "$(C "$B/api/records" | J 'sorted(set("doc" in r for r in d["records"] if r["id"] != "'"$DID"'"))')" '[false]'
check "doc text export ts=0" "$(C "$B/api/record/text?id=$DID&ts=0" | head -1)" "첫 쪽의 지어낸 안내 글입니다."
check "doc srt 400" "$(code "$B/api/record/srt?id=$DID"; echo -n ' '; body | J 'd["error"]')" "400 문서에는 자막 파일(.srt)이 없어요."
check "doc minutes 400" "$(code -X POST "$B/api/ai/start?id=$DID&kinds=minutes&model=gemma3:4b"; echo -n ' '; body | J 'd["error"]')" "400 문서에는 회의록과 할 일을 만들지 않아요. 요약을 만들어 주세요."
check "doc tasks 400" "$(code -X POST "$B/api/ai/start?id=$DID&kinds=tasks&model=gemma3:4b")" "400"
check "doc mark 400" "$(code -X POST "$B/api/record/mark?id=$DID&t=0&on=1"; echo -n ' '; body | J 'd["error"]')" "400 문서에는 책갈피를 둘 수 없어요."
check "doc empty 400" "$(post_code /api/doc/start '{"name":"a","pages":[{"n":1,"text":"  "}]}'; echo -n ' '; body | J 'd["error"]')" "400 문서에서 읽은 글이 없어요. 글자가 들어 있는 파일인지 확인해 주세요."
P501=$($PY -c 'import json; print(json.dumps({"name":"a","pages":[{"n":i,"text":"가"} for i in range(1,502)]}))')
check "doc 501 pages 400" "$(post_code /api/doc/start "$P501"; echo -n ' '; body | J 'd["error"]')" "400 문서는 500쪽까지 올릴 수 있어요."
$PY -c 'import json; print(json.dumps({"name":"a","pages":[{"n":1,"text":"가"*800001}]}))' > "$TMPF/doclong.json"
check "doc too long 400" "$(C -o "$TMPF/body" -w '%{http_code}' -X POST -H 'Content-Type: application/json' --data-binary @"$TMPF/doclong.json" "$B/api/doc/start"; echo -n ' '; body | J 'd["error"]')" "400 문서가 너무 길어요. 800,000자까지 올릴 수 있어요."
check "doc bad json 400" "$(post_code /api/doc/start 'nope'; echo -n ' '; body | J 'd["error"]')" "400 문서 내용이 올바르지 않아요."
check "doc bad auto 400" "$(post_code /api/doc/start '{"name":"a","auto":"all","pages":[{"n":1,"text":"가나다"}]}')" "400"
check "doc origin check" "$(C -o /dev/null -w '%{http_code}' -X POST -H 'Origin: http://evil.example' -H 'Content-Type: application/json' --data "$DOCB" "$B/api/doc/start")" "403"
check "doc delete" "$(C -X POST "$B/api/record/delete?id=$DID" | J 'd["ok"]')" "true"
TD=$($PY -I -B "$ROOT/t/test_docs.py" 2>&1)
echo "$TD" | grep -E '(FAIL|ERROR)' | head -5
check "test_docs.py all passed" "$(echo "$TD" | grep '^RESULT:' | sed 's/RESULT: [0-9]* passed, //')" "0 failed"

echo "== unit checks (python)"
UNIT=$(cd "$WORK/Sorigul/app" && SORIGUL_FAKE=1 $PY -I -c '
import sys; sys.path.insert(0, ".")
import sorigul as s
r = s.parse_range
cases = [(None, 100, None), ("bytes=0-9", 100, (0, 9)), ("bytes=90-", 100, (90, 99)), ("bytes=-10", 100, (90, 99)),
         ("bytes=-200", 100, (0, 99)), ("bytes=100-", 100, "bad"), ("bytes=-0", 100, "bad"), ("bytes=5-2", 100, None),
         ("bytes=0-1,4-5", 100, None), ("items=0-1", 100, None), ("bytes=0-", 0, "bad"), ("bytes=-", 100, None)]
bad = [c for c in cases if r(c[0], c[1]) != c[2]]
print("range", "ok" if not bad else bad)
print("hotwords", s.whisper_takes_hotwords())
print("ext", s.audio_ext("a.MP3"), s.audio_ext("a.toolongext"), s.audio_ext("noext"), s.audio_ext("a.m-4"))
print("stamp", s.fmt_stamp(5), s.fmt_stamp(760), s.fmt_stamp(3723))
print("preview", s.script_preview("[1:02:03] 가\n\n[00:00:05] 나 [12:40] 다"))
')
check "parse_range cases" "$(echo "$UNIT" | grep '^range')" "range ok"
check "installed faster-whisper takes hotwords" "$(echo "$UNIT" | grep '^hotwords')" "hotwords True"
check "audio ext rule" "$(echo "$UNIT" | grep '^ext')" "ext mp3 bin bin bin"
check "stamp format" "$(echo "$UNIT" | grep '^stamp')" "stamp 00:05 12:40 1:02:03"
check "preview strips stamps" "$(echo "$UNIT" | grep '^preview')" "preview 가 나 다"

echo
echo "RESULT: $PASS passed, $FAIL failed"
echo "temp dir: $WORK"
[ "$FAIL" -eq 0 ]
