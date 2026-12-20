# 소리글 (Sorigul)

녹음 파일을 **PC 안에서** 글로 받아쓰고, 그 글로 요약·회의록·담당자별 할 일까지 만드는 윈도우용 무료 프로그램입니다.
녹음 파일과 받아쓴 글은 컴퓨터 밖으로 나가지 않습니다. 현재 버전은 **1.4.1** 입니다.

쓰는 사람은 개발 지식이 없는 일반 사용자입니다. 그래서 화면 글은 모두 쉬운 한국어이고, 설치는 압축을 풀고 `소리글 시작`을 두 번 누르는 것이 전부입니다.

## 할 수 있는 것

- 녹음·동영상 파일 받아쓰기 (faster-whisper, CPU), 마이크로 바로 녹음해서 받아쓰기
- 기록 화면: 왼쪽 스크립트(시각을 누르면 그 부분부터 다시 듣기, 검색, 고치기), 오른쪽 요약 / 회의록 / 할 일 / 메모
- (1.3.1) 다시 듣는 동안 지금 나오는 **문장**에 배경색이 따라가고, 문장을 누르면 그 문장부터 재생 (문장 시각은 저장된 조각 시각으로 어림)
- 요약·회의록·담당자별 할 일: PC 안의 무료 AI(Ollama + 공개 모델)로 작성
- (1.3.1) **AI 프로그램 설치하기** 단추: Ollama 공식 설치 파일을 내려받아 서명을 확인하고 조용히 설치한 뒤 기본 모델까지 받음. 안 되면 "직접 설치하기"로 안내. **윈도우에서 한 번도 돌려 보지 못했음** (`t/test_install.py` 와 화면 시험은 가짜 설치로 흐름만 확인)
- 내 기록 표(검색, 별표, 폴더), 단어장(이름·전문 용어를 더 잘 알아듣게), 밝은/어두운 화면 (1.3.1 부터 흑백 테마, 밝은 화면이 기본)
- 내보내기: `.txt`, `.srt`
- (1.4.1 뒤) **PDF로 저장**: 내보내기 메뉴에서 스크립트·요약·회의록·할 일을 브라우저의 인쇄 창으로 저장(프린터를 ‘PDF로 저장’으로 고름). 숨겨 둔 인쇄용 상자(`#print-view`)를 채우고 `@media print` 로 그것만 흰 바탕에 검은 글씨로 찍음. 라이브러리 없음
- (1.4.1 뒤) **책갈피**: 스크립트 줄 오른쪽 끝의 표시로 줄에 책갈피를 꽂고, ‘책갈피만 보기’로 그 줄만 봄. 줄의 시작 시각(초)으로 기록에 저장(`/api/record/mark`, 최대 500개). 글을 고쳐 그 시각의 줄이 없어지면 책갈피도 지워짐
- (1.4.0) **말한 사람 나누기**: 목소리로 화자를 가려 스크립트 문단 앞에 `참석자 1:` 처럼 표시. 표시를 누르면 이름 바꾸기, 이미 받아쓴 기록(녹음을 보관한 것)에도 실행 가능. sherpa-onnx + 공개 모델 2개(약 33MB)를 화면의 **준비하기** 단추로 한 번 설치. 화자 분리는 따로 띄운 파이썬 프로세스에서 돎. 아래 "말한 사람 나누기" 참고.
- (1.4.0) **회의록 말투 따라 쓰기**: 설정에 예전 회의록을 넣어 두면 그 짜임새(뼈대만 추림)와 말투를 따라 회의록을 씀. (1.4.1) 새 받아쓰기 창에서도 넣을 수 있고 .docx/.hwpx 에서 불러옴
- (1.4.1) **기획서·자료 넣기**: 새 받아쓰기 창에서 기획서(.txt .md .docx .pptx .xlsx .hwpx 또는 붙여 넣은 글)를 넣으면 규칙으로(AI 없이) 제품 이름·사람 이름·줄임말을 뽑아 그 녹음의 Whisper hotwords 로 씀(녹음마다 30개까지). 받아쓴 뒤에는 **낱말 바로잡기**로 비슷하게 잘못 적힌 말을 찾아 고른 것만 바꾸고 되돌릴 수 있음(Cohere 로 받아쓴 글에도 됨)
- (1.4.1) **요약 속도**: 긴 글을 읽는 방식 `빠르게`(기본: 군말을 빼고 읽고 메모를 짧게)/`꼼꼼하게`, 기본 모델을 늘 gemma3:4b 로, 프롬프트 순서를 Ollama 캐시에 맞춤, 남은 시간 어림과 "그래픽 카드 없이 도는 중" 안내. **진짜 Ollama 로 얼마나 빨라지는지는 재지 못했습니다**
- (1.4.1) **말한 사람 다듬기**: 문장 도중에 짧게 갈린 조각을 앞뒤 화자에게 붙이기, 한 조각 안에서 화자가 바뀌면 문장 사이에서 나누기, 같은 이름을 적어 두 참석자 합치기
- (1.4.1 뒤, 2026-12-15: 웹판에는 들어갔고 설치판은 다음 버전부터) **할 일 고르기**: 긴 녹음은 메모를 뽑을 때 할 일을 `- 할 일:` 줄로 따로 적게 하고, 할 일 문서는 그 줄만 모아 만듭니다(`task_note_rule`, `task_lines`, `doc_source`). 담당자에는 이름이 없으면 `참석자 2` 같은 표시를 쓰고, 넷째 칸은 근거 대신 시각 표시입니다. AI가 쓴 줄은 `clean_tasks` 가 다듬습니다(같은 일 한 번만, 되풀이한 설명 빼기, `미정`은 맨 뒤). 웹판의 작은 모델(gemma-4-e2b)에 지어낸 회의 글을 읽혀 글귀를 정했습니다.
- (1.3.0, 시험용) 두 번째 받아쓰기 엔진 **Cohere Transcribe 2 Nano** (transformers + torch, CPU). 따로 설치(`Cohere 엔진 설치.bat`)해야 쓸 수 있으며, 단어장은 쓰지 않습니다. 아래 "Cohere(시험용) 엔진" 참고.

- (1.4.1 뒤, 버전은 그대로) **질문**: 기록 화면의 `질문` 탭에서 그 녹음에 물어보면 PC 안의 AI가 받아쓴 글에서 질문과 맞는 부분만 골라 읽고(`ask_chunks`, `ask_pick`: 두 글자 묶음 겹침, 새 패키지 없음) 짧게 답하며 근거 시각을 붙입니다. 질문과 답은 기록의 `asks`에 새것 30개까지 남고 `지우기`로 비웁니다. 가짜 AI로만 시험했습니다(`t/test_ask.py`, `uitest/run_ask.js`). **진짜 모델의 답 품질과, 고른 부분이 실제 회의에서 맞는지는 확인하지 못했습니다.**

아직 없는 것: 유튜브 링크 받아쓰기, 여러 기록을 한꺼번에 두고 묻기.

## 폴더 구성

| 경로 | 내용 |
| --- | --- |
| `pkg/Sorigul/` | 사용자에게 주는 묶음 그대로. `소리글 시작.bat`, `읽어주세요.txt`, `app/` |
| `pkg/Sorigul/app/sorigul.py` | 프로그램 본체. 파이썬 표준 라이브러리 HTTP 서버(127.0.0.1:47615) + 받아쓰기 + AI 작업 |
| `pkg/Sorigul/app/index.html` | 화면 전체(파일 하나, 바닐라 JS, 외부 자원 없음). Edge 앱 창으로 열림 |
| `pkg/Sorigul/app/setup.ps1` | 첫 실행 때 파이썬(임베더블)과 필요한 패키지를 받아 설치 |
| `pkg/Sorigul/Cohere 엔진 설치.bat`, `app/setup-cohere.ps1`, `app/requirements-cohere.txt` | (1.3.0) 시험용 Cohere 엔진을 원할 때만 따로 설치 (torch, torchaudio, transformers) |
| `docs/SPEC-1.2.md` | 1.2.0 을 만들 때 쓴 명세 |
| `docs/BACKEND_CONTRACT.md` | 서버 API 의 정확한 모양 (화면을 고칠 때 먼저 읽기) |
| `t/` | API 시험, 묶음(zip) 만들기, 시험용 소리 파일. `t/test_cohere.py` + `t/cohere_stub/`(가짜 torch·transformers·torchaudio) 는 Cohere 엔진 시험, `t/test_speakers.py` 는 말한 사람 나누기와 회의록 말투 시험 |
| `stub/fake_ollama.py` | 시험용 가짜 Ollama |
| `uitest/` | 화면 시험(jsdom), 서버 없이 보는 미리보기 만들기 |
| `web/` | 설치 없는 **웹판** (설치판 화면과 뒷부분을 브라우저 안에서 돌림). 아래 "웹판" 참고 |

## 개발 준비

```bash
python3 -m venv venv
venv/bin/pip install -r pkg/Sorigul/app/requirements.txt   # faster-whisper 등
(cd uitest && npm ci)                                       # jsdom
```

다른 곳에 있는 파이썬을 쓰려면 `PY=/경로/python` 을 앞에 붙이면 됩니다.

## 시험

진짜 모델 없이 흐름만 확인합니다 (`SORIGUL_FAKE=1` 가짜 Whisper + 가짜 Ollama). 시험은 임시 복사본에서 돌아서 `pkg/` 에 기록을 남기지 않습니다.

```bash
bash t/api_test2.sh                                   # 서버 API: 144개 통과가 기준 (아래 test_cohere.py, test_install.py, test_speakers.py, test_terms.py, test_speed.py, test_marks.py 도 안에서 돌림)
node uitest/run3.js                                   # 화면 흐름: 299개 중 298개 통과 (2026-12-19: "summary: job runs in 'fast' way on the cpu" 하나는 책갈피·PDF 를 넣기 전부터 실패)
venv/bin/python -I t/test_cohere.py                   # Cohere 엔진: 순수 함수 + 가짜 모듈로 흐름 (31개)
venv/bin/python -I t/test_install.py                  # AI 프로그램 설치 단추: 가짜 설치로 흐름 (16개)
venv/bin/python -I t/test_speakers.py                 # 말한 사람 나누기·회의록 말투: 가짜 화자 분리로 흐름 (25개)
node uitest/make_demo.js && node uitest/check_demo.js # 미리보기(demo/index.html) 만들고 확인: 11개
node uitest/run_ask.js                                # 질문 탭 화면(기록 파일을 직접 만들어 엶, 가짜 AI)
node uitest/run_capture.js                            # 기록 달력과 화면 소리 녹음(demo 를 새로 만들어 날짜를 2026-12-12 로 고정, 마이크·화면 공유는 흉내): 56개
venv/bin/python -I t/test_ask.py                      # 질문 탭: 조각 고르기, 프롬프트, 시각 다듬기, 저장, API (api_test2.sh 안에서도 돎)
bash t/run_api_test.sh                                # 1.1.0 때의 API 흐름(출력을 읽어서 확인)
```

`demo/index.html` 은 예시 자료가 들어 있어 브라우저로 바로 열어 볼 수 있습니다.
주소 끝에 `#home` `#records` `#record` `#record-tasks` `#new` `#vocab` `#recorder` `#settings` (밝은 화면은 `&light`) 를 붙이면 그 화면으로 갑니다.

## 웹판 (`web/`)

설치 없이 브라우저에서 여는 소리글입니다. 설치판의 화면(`index.html`)과 뒷부분(`sorigul.py`)을 그대로 쓰고, 뒷부분은 브라우저 안의 파이썬(Pyodide)에서 돕니다.
받아쓰기, 말한 사람 나누기, 요약·회의록·할 일, 폴더, 단어장, 자료 낱말, 예전 회의록 말투까지 브라우저 안에서 합니다. 녹음과 글은 브라우저 밖으로 나가지 않습니다.
설치판과 다른 점, 만드는 법, 확인하지 못한 것은 `web/README.md` 에 있습니다.

```bash
python3 web/build.py <나올 폴더>   # gh-pages 에 올릴 묶음 만들기
python3 web/test/build.test.py && node web/test/lib.test.js && node web/test/speakers.test.js
PYODIDE_DIR=<pyodide 폴더> node web/test/backend.test.mjs
```

## 묶음 만들기

```bash
venv/bin/python t/build_zip.py   # dist/Sorigul-<버전>.zip
```

## Cohere(시험용) 엔진 (1.3.0)

- 기본 설치는 그대로입니다. `Cohere 엔진 설치.bat` 을 실행한 사람만 `runtime\python` 에 torch 2.11.0, torchaudio 2.11.1,
  transformers 5.27.1 이 더 깔립니다 (`pip install -c requirements.txt -r requirements-cohere.txt`, 기본 버전 고정 유지).
- 서버는 시작할 때 torch 를 불러오지 않고 `find_spec` 으로 설치 여부만 봅니다 (`/api/state` 의 `engines`).
- 모델 `CohereLabs/cohere-transcribe-2.0-nano` (약 933MB) 는 처음 쓸 때 `runtime/models/cohere-transcribe-2.0-nano` 로 받습니다.
- `CohereModel` (sorigul.py): Silero VAD(faster-whisper 안의 것, 안 되면 소리 크기)로 말소리를 찾고, 30초 이하 창으로 묶어
  창마다 `apply_transcription_request` → `generate(return_alignment_logits=True)` → `decode` → `align_word_timestamps`.
  낱말 시각이 안 되면(torchaudio 등) 그 작업 동안은 시각 없이(`generate` + `decode`) 하고, 문장 시각은 글자 수로 나눕니다.
- 시험은 진짜 모델 없이 합니다: `t/test_cohere.py` 가 `t/cohere_stub/` 의 가짜 모듈로 진짜 `CohereModel` 코드를 돌립니다.
  FAKE 서버에서는 `SORIGUL_FAKE_COHERE=1` 이면 설치된 것으로 칩니다.

## 말한 사람 나누기 (1.4.0)

- 부품: `sherpa-onnx==2.0.4` (pip, Apache 2.0) + pyannote segmentation 3.0 (MIT) + WeSpeaker ResNet34 화자 임베딩 (CC BY 4.0). 모델은 sherpa-onnx 의 GitHub 릴리스에서 받고, 크기와 SHA-256 을 소스(`SPK_FILES`)에 박아 두었습니다. 기본 설치에는 넣지 않고 화면의 준비 단추(`/api/speakers/install`)로만 설치합니다.
- 흐름: 받아쓰기 뒤(또는 기록 화면에서) 16kHz 소리를 임시 `.npy` 로 저장 → `sorigul.py --diarize …` 를 다른 프로세스로 실행 → 화자 구간을 받아 조각마다 가장 많이 겹치는 화자를 붙임(`assign_speakers`) → 처음 말한 순서대로 번호를 다시 매김. 사람 수 "자동"은 묶음 문턱값 0.8, 아주 조금만 말한 묶음은 이웃에 합칩니다.
- 리눅스에서 진짜 모델로 확인한 것: 네 사람 영어 시험 소리 → 4명, 두 사람 → 2명. 약 30분 소리(4 스레드)에 3분 34초. **한국어 회의 녹음, 겹쳐 말하는 실제 회의, 윈도우에서는 확인하지 못했습니다.**
- 이름: 기록의 `spk_names` 에 저장. 스크립트에서는 문단 앞의 `이름: ` 만 바꿉니다.

## 지금 상태: 확인한 것과 못 한 것

확인한 것: 위 자동 시험 전부 통과(리눅스, 가짜 모델).

**아직 아무도 확인하지 못한 것** (다음 작업자가 먼저 해 주면 좋은 일):

1. 실제 브라우저에서의 화면 모양. 1.2.0 화면은 CSS 를 읽어서만 점검했습니다.
2. 윈도우에서의 설치와 실행 (`소리글 시작.bat`, `setup.ps1`, 바로가기, Edge 앱 창).
3. 진짜 Whisper 모델로 받아쓴 품질과 속도, 단어장(hotwords) 효과.
4. 진짜 Ollama 와 모델로 만든 요약·회의록·할 일의 품질, 시각 표시(`[mm:ss]`)가 제대로 붙는지.
5. 마이크 녹음, 보관한 녹음 다시 듣기(구간 이동), 파일 끌어다 놓기.
6. 웹판(`web/`)은 실제 브라우저에서 짧은 영어 시험 소리로만 돌려 봤습니다 (CPU). WebGPU 로 도는 AI 글쓰기는 돌려 보지 못했습니다.
7. 웹판으로 진짜 녹음을 받아썼을 때의 속도와 정확도는 모릅니다.
8. 웹판에서 아주 긴 파일(예: 90분 .m4a)을 열 때 메모리가 버티는지 모릅니다.
9. 웹판의 마이크 녹음은 실제 브라우저와 진짜 마이크로 확인하지 못했습니다.
10. Cohere(시험용) 엔진은 진짜 모델로 한 번도 돌리지 못했습니다: `Cohere 엔진 설치.bat`/`setup-cohere.ps1` (윈도우·PowerShell 에서 실행해 본 적 없음),
    torch/transformers 설치, 모델 내려받기(로그인 요구 여부 포함), 불러오기, 받아쓴 품질과 속도(90분 녹음, CPU), 메모리, 낱말 시각(torchaudio)
    모두 확인하지 못했습니다. API 모양은 transformers 5.27.1 소스를 읽고 맞췄고, 시험은 가짜 모듈로만 했습니다.
11. (1.3.1) AI 프로그램 설치 단추는 윈도우에서 한 번도 돌려 보지 못했습니다: 내려받는 주소, 서명 확인(PowerShell `Get-AuthenticodeSignature`, 서명자 이름),
    조용히 설치하는 옵션, 설치 뒤 Ollama 가 스스로 켜지는지 모두 확인하지 못했습니다. 어느 단계든 실패하면 "직접 설치하기"로 안내합니다.
12. (1.3.1) 설치판의 흑백 테마와 문장 배경색은 jsdom 시험만 통과했고 실제 브라우저에서 본 적이 없습니다. 문장 시각은 조각 시각으로 어림한 값입니다.

13. (1.4.0) 말한 사람 나누기는 윈도우에서 한 번도 돌려 보지 못했습니다: 임베더블 파이썬에서 `pip install sherpa-onnx`, 모델 내려받기(tar.bz2 풀기 포함),
    따로 띄우는 프로세스, 걸리는 시간. 한국어 회의 녹음에서의 정확도(사람 수, 겹쳐 말한 곳)도 모릅니다. 화면은 jsdom 시험만 통과했습니다.
14. (1.4.0) 회의록 말투 따라 쓰기는 가짜 Ollama 로 프롬프트가 바뀌는 것만 확인했습니다. 진짜 모델(gemma3:4b)이 보기의 짜임새를 얼마나 따르는지,
    보기의 내용을 옮겨 쓰지 않는지는 확인하지 못했습니다.
15. (1.4.1) 요약 속도: 가짜 Ollama 로 호출 횟수, 메모 길이 한도, 프롬프트 앞부분이 같은지만 확인했습니다. 진짜 Ollama 에서 걸리는 시간,
    프롬프트 캐시가 실제로 재사용되는지, `/api/ps` 의 `size_vram` 으로 가린 gpu/cpu 표시가 맞는지, `빠르게`에서 요약 품질이 얼마나 달라지는지는 모릅니다.
16. (1.4.1) 자료 낱말: 지어낸 기획서로만 시험했습니다. 진짜 기획서에서 쓸 만한 낱말이 뽑히는지, hotwords 가 진짜 Whisper 에서 얼마나 도움이 되는지,
    낱말 바로잡기가 엉뚱한 말을 후보로 내지 않는지는 모릅니다. .hwpx/.pptx/.xlsx 는 표준 구조의 작은 시험 파일로만 읽어 봤습니다.
17. (1.4.1) 말한 사람 다듬기(`smooth_speakers`, `split_mixed_segments`)는 지어낸 글과 시각으로만 시험했습니다. 진짜 회의 녹음에서
    짧게 묻고 답하는 대목이 나아지는지, 맞게 나뉜 짧은 맞장구를 잘못 붙이지 않는지는 모릅니다.
18. (1.4.1 뒤) PDF로 저장: 실제 브라우저의 인쇄 창과 찍힌 PDF(쪽 여백, 줄이 쪽 사이에서 잘리지 않는지, 어두운 화면에서도 흰 바탕인지, 한글이 잘리지 않는지)는 본 적이 없습니다. jsdom 에서 인쇄 상자가 채워지고 `window.print` 가 불리는 것만 확인했습니다. 책갈피 표시의 모양(마우스를 올릴 때, 터치 화면)도 실제 브라우저에서 보지 못했습니다.
19. (1.4.1 뒤) 기록 달력(‘내 기록’의 목록/달력)과 화면 소리 녹음(지금 녹음하기의 ‘화면 소리’, ‘마이크 + 화면 소리’)은 jsdom 에서 흉내 낸 마이크·화면 공유·오디오 처리기로만 시험했습니다.
    실제 Edge·크롬에서 공유 창의 소리 공유 칸, 탭·창·전체 화면 공유 때 소리가 실제로 담기는지, 영상 트랙을 바로 멈춰도 소리가 계속 오는지, 두 소리를 섞은 녹음의 크기 균형과 메아리,
    ‘공유 중지’를 눌렀을 때 녹음이 깔끔하게 끝나는지, 좁은 화면에서 달력 모양은 확인하지 못했습니다. 달력은 서버의 `/api/records` 를 바꾸지 않고 목록과 같은 자료(폴더·찾기 적용)를 날짜로 나눠 보여 줍니다.

## 지켜야 할 것

- **우리 제품입니다.** 다른 서비스의 이름, 로고, 문구, 화면을 그대로 베끼지 않습니다. 이름은 소리글, 색은 잎 초록(`--leaf`)과 점토색(`--clay`).
- **밖으로 내보내지 않습니다.** 녹음, 글, 요약은 PC 밖으로 나가지 않습니다. 통신은 첫 설치와 모델 내려받기뿐입니다. 통계 수집·외부 스크립트·외부 글꼴을 넣지 않습니다.
- **쉬운 말.** 화면 글은 해요체의 쉬운 한국어. 사용자는 개발자가 아닙니다.
- 사용자 글·AI 가 쓴 글을 `innerHTML` 로 넣지 않습니다 (DOM API / `textContent`).
- 서버는 127.0.0.1 에서만 듣고, Host/Origin 을 확인하고, 기록 id 는 정규식으로 검사합니다. 새 주소를 만들 때도 똑같이 합니다.
- 사용자 자료(`기록/`: 기록, 보관한 녹음, 폴더, 단어장)는 새 버전으로 바꿔도 그대로 읽혀야 합니다.
- 고친 뒤에는 위 시험을 모두 다시 돌리고, 확인하지 못한 것은 못 했다고 적습니다.

## 만든 재료

음성 인식: OpenAI Whisper 공개 모델, faster-whisper (MIT), CTranslate2 (MIT), PyAV (BSD)
말한 사람 나누기(준비했을 때만): sherpa-onnx (Apache 2.0), pyannote segmentation 3.0 공개 모델 (MIT), WeSpeaker ResNet34 공개 모델 (CC BY 4.0)
요약·회의록·할 일: Ollama (MIT), Google Gemma 3 공개 모델 (Gemma 이용 약관)
