#!/bin/bash
# 예전(1.1.0) API 시험 t/api_test.sh 를 임시 복사본 + 가짜 Ollama 로 돌린다.
# 쓰는 법: bash t/run_api_test.sh   (포트 47720, 가짜 Ollama 11470)
set -u
ROOT=$(cd "$(dirname "$0")/.." && pwd)
PY=${PY:-$ROOT/venv/bin/python}; export PY
PORT=${PORT:-47720}
OPORT=${OPORT:-11470}
mkdir -p "$ROOT/tmp-backend"
WORK=$(mktemp -d "$ROOT/tmp-backend/old-XXXXXX")
mkdir -p "$WORK/Sorigul"
cp -r "$ROOT/pkg/Sorigul/app" "$WORK/Sorigul/app"
rm -rf "$WORK/Sorigul/app/__pycache__"
$PY "$ROOT/stub/fake_ollama.py" "$OPORT" > "$WORK/ollama.out" 2>&1 &
OPID=$!
SORIGUL_FAKE=1 SORIGUL_OLLAMA=http://127.0.0.1:$OPORT $PY "$WORK/Sorigul/app/sorigul.py" --no-browser --port "$PORT" > "$WORK/server.out" 2>&1 &
SPID=$!
trap 'kill $SPID $OPID 2>/dev/null' EXIT
for i in $(seq 1 50); do curl -s --noproxy '*' "http://127.0.0.1:$PORT/api/ping" >/dev/null && break; sleep 0.2; done
cd "$ROOT"
B=http://127.0.0.1:$PORT OL=http://127.0.0.1:$OPORT bash "$ROOT/t/api_test.sh"
echo "temp dir: $WORK"
