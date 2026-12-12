set -u
B=${B:-http://127.0.0.1:47700}
OL=${OL:-http://127.0.0.1:11999}
C() { curl -s --noproxy '*' --max-time 20 "$@"; }
PY=${PY:-$(cd "$(dirname "$0")/.." && pwd)/venv/bin/python}
wait_job() { for i in $(seq 1 80); do s=$(C "$B/api/state" | $PY -c 'import sys,json; j=json.load(sys.stdin)["job"]; print(j["status"] if j else "none")'); [ "$s" = "$1" ] && return 0; sleep 0.3; done; echo "TIMEOUT waiting job $1 (last $s)"; return 1; }
wait_ai() { for i in $(seq 1 200); do s=$(C "$B/api/state" | $PY -c 'import sys,json; j=json.load(sys.stdin)["ai_job"]; print(j["status"] if j else "none")'); [ "$s" = "$1" ] && return 0; sleep 0.2; done; echo "TIMEOUT waiting ai $1 (last $s)"; return 1; }
echo "== upload"; C -X POST --data-binary @t/녹음_테스트.m4a "$B/api/start?name=%EC%A3%BC%EA%B0%84%ED%9A%8C%EC%9D%98.m4a&lang=ko&quality=fast"; echo
wait_job done
RID=$(C "$B/api/state" | $PY -c 'import sys,json; print(json.load(sys.stdin)["job"]["record_id"])'); echo "record: $RID"
C -X POST "$B/api/reset"; echo
echo "== records"; C "$B/api/records"; echo
echo "== record"; C "$B/api/record?id=$RID" | $PY -c 'import sys,json; j=json.load(sys.stdin); print(sorted(j.keys())); print(repr(j["script"][:80])); print(j["docs"])'
echo "== bad ids"; C -o /dev/null -w "%{http_code} " "$B/api/record?id=../../etc/passwd"; C -o /dev/null -w "%{http_code} " "$B/api/record?id=20260101-000000-abcdef"; C -o /dev/null -w "%{http_code}\n" -X POST "$B/api/record/delete?id=..%2Fx"
echo "== save"; C -X POST -H 'Content-Type: application/json' --data '{"title":"주간 회의","people":"김민지, 박준호","date":"2026-12-11"}' "$B/api/record/save?id=$RID"; echo
echo "== ai status"; C "$B/api/state?ai=1" >/dev/null; sleep 4; C "$B/api/state?ai=1" | $PY -c 'import sys,json; a=json.load(sys.stdin)["ai"]; print({k:a[k] for k in ("running","installed","chosen","ram_gb","known")}); [print("  ",c["tag"],c["ready"]) for c in a["choices"]]'
echo "== ai start all (model must be pulled first)"; C -X POST "$B/api/ai/start?id=$RID&kinds=tasks,summary,minutes&model=gemma3:4b"; echo
echo "== busy checks"; C -X POST "$B/api/ai/start?id=$RID&kinds=summary&model=gemma3:4b"; echo; C -X POST --data-binary @t/short.mp3 "$B/api/start?name=a.mp3&lang=ko&quality=fast"; echo
wait_ai done
C "$B/api/state" | $PY -c 'import sys,json; j=json.load(sys.stdin)["ai_job"]; print(j["status"], j["done_kinds"], j["elapsed"])'
C -X POST "$B/api/ai/reset"; echo
C "$B/api/record?id=$RID" | $PY -c 'import sys,json; j=json.load(sys.stdin); [print("---",k,"\n"+j["docs"][k]["text"][:160]) for k in ("summary","minutes","tasks")]'
echo "== long script -> notes path"
$PY - <<'PY2' > t/long.json
import json
para = "[00:00:10] 이번 주에는 견적서를 다시 보내야 합니다. 민지 씨가 금요일까지 보내 주세요. 회의실 예약은 준호 씨가 맡아 주세요. " * 4
print(json.dumps({"script": "\n\n".join([para] * 30)}, ensure_ascii=False))
PY2
C -X POST -H 'Content-Type: application/json' --data @t/long.json "$B/api/record/save?id=$RID" | head -c 100; echo
C -X POST "$B/api/ai/start?id=$RID&kinds=tasks&model=gemma3:4b"; echo
sleep 0.15; C "$B/api/state" | $PY -c 'import sys,json; j=json.load(sys.stdin)["ai_job"]; print("mid:", j["status"], j["step"], "/", j["steps"])'
wait_ai done; C -X POST "$B/api/ai/reset" >/dev/null
N1=$(C $OL/__log | $PY -c 'import sys,json; print(len([x for x in json.load(sys.stdin) if "chat" in x]))')
C -X POST "$B/api/ai/start?id=$RID&kinds=summary&model=gemma3:4b" >/dev/null; wait_ai done; C -X POST "$B/api/ai/reset" >/dev/null
N2=$(C $OL/__log | $PY -c 'import sys,json; print(len([x for x in json.load(sys.stdin) if "chat" in x]))')
echo "chat calls after long tasks: $N1, after cached summary: $N2 (expect +1)"
C $OL/__log | $PY -c 'import sys,json; L=json.load(sys.stdin); print("pulls:", [x for x in L if "pull" in x]); c=[x for x in L if "chat" in x]; print("max prompt chars:", max(x["chars"] for x in c), "options:", c[0]["options"], "system first:", all(x["system"] for x in c))'
echo "== error path"; C -X POST -H 'Content-Type: application/json' --data '{"script":"이 글은 고장 시험입니다. 충분히 긴 글이어야 합니다. 고장 고장."}' "$B/api/record/save?id=$RID" >/dev/null
C -X POST "$B/api/ai/start?id=$RID&kinds=summary&model=gemma3:4b" >/dev/null; wait_ai error; C "$B/api/state" | $PY -c 'import sys,json; print(json.load(sys.stdin)["ai_job"]["error"])'; C -X POST "$B/api/ai/reset" >/dev/null
echo "== regenerate text / srt"; C "$B/api/record/text?id=$RID&ts=0" | head -c 60; echo; C "$B/api/record/srt?id=$RID" | head -4
echo "== delete"; C -X POST "$B/api/record/delete?id=$RID"; echo; C "$B/api/records"; echo
