# 소리글 웹판 (`web/`)

설치 없이 브라우저에서 여는 소리글입니다. **화면과 뒷부분은 설치판 것을 그대로 씁니다.**

- 화면: `pkg/Sorigul/app/index.html` 을 `web/build.py` 가 웹에 맞지 않는 몇 곳만 바꿔 끼워 씁니다 (바꿀 자리는 `build.py` 의 `PATCHES`).
- 뒷부분: `pkg/Sorigul/app/sorigul.py` 를 고치지 않고 브라우저 안의 파이썬(Pyodide)에서 돌립니다. `sorigul_web.py` 가 서버 대신 요청을 받아 넘깁니다.
- `backend.js`: 화면의 `/api/…` 요청을 가로채 브라우저 안의 파이썬으로 넘기고, 받아쓰기·말한 사람 나누기·AI 글쓰기 일꾼을 부립니다.
- `worker.js` + `lib.js`: 받아쓰기 (Whisper / Cohere, Transformers.js).
- `spk-worker.js` + `speakers.js`: 말한 사람 나누기 (pyannote 구간 모델 + WeSpeaker 목소리 모델).
- `install.js`: 설정의 ‘휴대폰에서 앱처럼 쓰기’ (아래 "홈 화면에 추가").
- `ai-worker.js`: 요약·회의록·할 일을 쓰는 AI (Gemma, WebGPU. 그래픽 가속이 없으면 작은 모델을 CPU 로).

녹음과 글은 브라우저 밖으로 나가지 않습니다. 사용자가 본인의 구글 키를 넣고 ‘클라우드 AI’를 고른 때만 받아쓴 글이 구글(`generativelanguage.googleapis.com`)로 나갑니다(아래 "클라우드 AI"). 기록은 브라우저 저장소(IndexedDB)에 남고, 모델은 처음 쓸 때 한 번 Hugging Face 에서, Pyodide 와 Transformers.js 는 jsDelivr 에서 내려받습니다.

## 설치판과 다른 점

- 단어장과 자료 낱말은 받아쓰기 모델에 힌트로 넘기지 못합니다 (받아쓴 뒤 ‘낱말 바로잡기’와 AI 글에만 씁니다).
- 언어 ‘자동으로 알아내기’가 없습니다.
- ‘받아쓴 글’ 폴더가 없습니다. 기록 화면의 내보내기로 내려받습니다.
- 창을 닫으면 하던 일이 멈춥니다.
- 작은 소리 키우기는 늘 켜져 있고 스위치가 없습니다 (설치판은 새 받아쓰기 창의 시험 선택지, 기본은 꺼짐). 끊긴 받아쓰기는 `backend.js` 가 알아서 다시 시작하고, ‘끝나면 알림 받기’는 일하는 동안의 안내 막대에 있습니다. 설치판의 같은 기능(선택지, 홈의 카드, 설정의 스위치)은 `build.py` 의 `EXTRA_CSS` 와 `sorigul_web.py` 의 `KEEP_UNFINISHED = False` 로 웹에서 빠집니다.
- AI 는 Ollama 가 아니라 브라우저 안에서 도는 작은 모델이라 글 품질이 설치판보다 낮을 수 있습니다.

## 만들기와 시험

```bash
python3 web/build.py <나올 폴더>       # 그 폴더를 gh-pages 에 그대로 올립니다
python3 web/test/build.test.py         # 바꿔 끼우기 시험
node web/test/lib.test.js              # 받아쓰기 쪽 순수 함수
node web/test/speakers.test.js         # 말한 사람 나누기 계산
node web/test/install.test.js          # 홈 화면에 추가 안내 (jsdom 은 uitest/ 에 깔린 것을 씀)
PYODIDE_DIR=<npm i pyodide@314.0.8 한 곳>/node_modules/pyodide node web/test/backend.test.mjs   # 뒷부분 (흉내 낸 엔진)
```

설치판 화면(`index.html`)을 고치면 `build.py` 의 바꿀 자리가 어긋날 수 있습니다. 그때는 `build.py` 가 멈추고 어느 자리인지 알려 줍니다.
파일을 고치면 `backend.js` 의 `V` 와 `worker.js`·`spk-worker.js` 의 `?v=` 를 같은 값으로 올립니다 (브라우저가 옛 파일을 쓰지 않게).

## 클라우드 AI

설명과 조심할 것은 맨 위 `README.md` 의 "클라우드 AI". 웹판에서 다른 점만 적습니다.

- 파이썬(Pyodide)은 스스로 통신하지 못하므로 `backend.js` 의 `cloud` 가 `fetch` 로 부릅니다. 무엇을 보낼지, 어느 모델을 쓸지, 얼마나 기다릴지는 설치판 함수의 쌍둥이(`web_cloud_chat` …)가 정합니다.
- 키는 설정과 같은 파일(`기록/_settings.json`, 브라우저 저장소)에 있습니다. 이 파일은 내보내기에 들어가지 않습니다.
- 그래픽 가속(WebGPU)이 없는 브라우저에서도 쓸 수 있습니다.
- 시험용 주소 `?cloud_base=http://127.0.0.1:<포트>` 는 페이지가 `http://localhost` 나 `http://127.0.0.1` 에서 열렸을 때만 듣습니다 (`lib.js` 의 `cloudBase`). 올려 둔 페이지와 휴대폰 앱에서는 무시합니다.
- 보안 정책(Content-Security-Policy)은 지금 없습니다. 넣게 되면 `connect-src` 에 위 주소 하나를 더해야 합니다.

## 기본 엔진

새 받아쓰기 창은 그래픽 가속(WebGPU)이 있는 기기에서 Cohere 를 먼저 골라 둡니다. 없는 기기에서는 예전처럼 ‘정확하게’입니다 (Cohere 는 CPU 로는 녹음 길이만큼 걸립니다).
직접 고른 엔진은 기억합니다. 다만 기본이 바뀌기 전에 저장된 선택은 그래픽 가속이 있는 기기에서 한 번 Cohere 로 바뀝니다 (`lib.js` 의 `pickQuality`).
말소리가 거의 안 잡힌 조각(2초 미만)은 통째로 작게 녹음된 것일 수 있어(마이크에서 먼 사람만 말한 대목), 소리를 통째로 키운 뒤 말소리를 다시 찾아봅니다. 그때 말이 3초 넘게 잡히면 키운 소리로 받아씁니다 (`lib.js` 의 `RESCUE`, `liftQuiet`, `transcribeWindow`). 30배로도 모자랄 만큼 조용한 조각은 잡음으로 보고 그대로 건너뜁니다.

Cohere 를 그래픽 가속으로 돌릴 때는 그래프끼리 주고받는 상태 값(인코더가 디코더에 넘기는 값, 디코더가 다음 글자로 넘기는 값)을 그래픽 메모리에 그대로 둡니다 (`lib.js` 의 `cohereGpuOutputs`, `worker.js` 의 `cohereText`). 받아쓴 글은 같고 두 배 넘게 빠릅니다. 이 방식이 안 되는 기기에서는 예전 방식의 그래픽 가속, 그다음 CPU 로 한 단계씩 내려갑니다.

오래 걸리는 일(받아쓰기, 참석자 구분, 글 만들기)을 하는 동안에는 잠금(Web Lock)을 쥐고 있어, 절전 모드의 크롬이 뒤에 있는 탭을 멈춰 세우지 않습니다. 그래도 브라우저가 메모리를 아끼려고 탭을 재웠다가 다시 열면(`document.wasDiscarded`), 끊긴 받아쓰기는 맡아 둔 녹음으로 처음부터, 끊긴 글 만들기는 비어 있는 글만 알아서 다시 시작합니다 (`backend.js` 의 `resumeAfterSleep`, `lib.js` 의 `resumePlan`. 한 시간에 세 번까지). 크롬은 글을 쓰는 AI 처럼 메모리를 많이 쓰는 탭이 뒤에 있으면 잠금을 쥐고 있어도 재울 수 있습니다(실제로 겪음). 그래서 다시 시작했다는 안내에 ‘끝날 때까지 이 탭을 화면에 열어 두면 끊기지 않아요’를 함께 보여 줍니다.

질문 탭에서 묻는 일(설치판과 같은 `run_ask_job` 을 await 로 돌림)은 끊겨도 다시 시작하지 않습니다: `ai_inflight` 표시를 적지 않아서 문서를 다시 만들거나 같은 질문을 다시 묻는 일이 없습니다. 답을 쓰는 동안에도 아래 안내는 띄웁니다(`bridge.working`).

받아쓰기와 글 만들기가 도는 동안에는 화면 아래에 ‘끝날 때까지 이 탭을 화면에 열어 두세요’를 띄웁니다 (`backend.js` 의 `workStart`·`workEnd`, 글귀는 `lib.js` 의 `workHint`). 거기 있는 ‘끝나면 알림 받기’를 눌러 브라우저 알림을 허용해 두면, 탭이 보이지 않을 때 일이 끝났다고 알려 줍니다 (`shouldNotifyDone`).
설치판의 기본은 그대로 ‘정확하게’입니다.

## 홈 화면에 추가

휴대폰의 홈 화면에 추가하면 주소창 없이 앱처럼 열립니다. 안드로이드 크롬은 메뉴(⋮) → ‘홈 화면에 추가’ 또는 ‘앱 설치’, 아이폰 사파리는 공유 단추 → ‘홈 화면에 추가’입니다. 같은 안내가 웹판의 설정 맨 아래에 있습니다.

- 앱 정보는 `manifest.webmanifest`, 머리에 넣는 줄과 설정의 안내는 `build.py` 의 `HEAD`·`INSTALL` 입니다. 설치판 화면에는 넣지 않습니다. 주소는 모두 상대 주소라 `/sorigle/` 같은 아래 폴더에서도 됩니다.
- 브라우저가 설치 창을 건네주면(`beforeinstallprompt`) 설정에 ‘앱으로 설치’ 단추가 보이고, 누를 때만 설치 창을 엽니다. 앱으로 열었을 때는 ‘앱으로 설치되어 있어요’로 바뀝니다 (`install.js`).
- **서비스 워커는 없습니다.** 인터넷 없이 열리지 않고, 새 판은 지금처럼 `?v=` 로 받아 갑니다.
- 노치와 홈 막대에 단추가 가려지지 않게 `viewport-fit=cover` 와 `env(safe-area-inset-*)` 로 그만큼 비웁니다 (`build.py` 의 `EXTRA_CSS`. PC 에서는 0).
- 아이콘은 `icons/` 에 만들어 둔 것을 복사만 합니다. 다시 만들려면 `python3 web/tools/make_icons.py` (Pillow 필요). `icon.ico` 와 같은 그림을 크게 다시 그리며, 어긋나면 멈춥니다.

## 시험용 주소 꼬리표

- `?debug=1` 화면 아래에 일지 줄을 보입니다.
- `?sample=1` (9초) / `?sample=2` (53초) 시험 소리를 바로 받아씁니다. `&q=fast|accurate|cohere` `&lang=en` `&spk=auto|2..8` `&auto=none|summary|all`
- `?gpu=0` 그래픽 가속을 쓰지 않습니다. `?cgpu=0` Cohere 엔진만 처음부터 CPU 로 돌립니다 (기본은 그래픽 가속, 안 되면 CPU 로 바꿉니다). `?cstate=0` Cohere 의 상태 값을 그래픽 메모리에 두는 방식만 끕니다. `?rescue=0` 통째로 작게 녹음된 조각을 키워 다시 찾아보는 일을 끕니다. `?resume_test=1` 새로 고침을 ‘탭이 잠들었다 깬 것’으로 여겨, 끊긴 일을 다시 시작하는 흐름을 시험합니다. `?ai_test=1` AI 글쓰기를 아주 작은 시험용 모델로 돌립니다 (글은 엉터리, 흐름 확인용).

## 확인하지 못한 것

WebGPU 로 도는 AI 글쓰기, 한국어 회의 녹음에서의 말한 사람 나누기, 실제 휴대폰, 긴 녹음에서의 속도와 메모리.
홈 화면에 추가하기도 실제 휴대폰에서 해 보지 못했습니다: 설치 창, 홈 화면의 아이콘 모양, 앱으로 열었을 때 노치·홈 막대 둘레의 빈 곳, 브라우저에서 만든 기록이 앱에서도 보이는지(아이폰은 저장소가 따로일 수 있음).
