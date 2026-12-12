# 소리글 (Sorigul)

녹음 파일을 **PC 안에서** 글로 받아쓰고, 그 글로 요약·회의록·담당자별 할 일까지 만드는 윈도우용 무료 프로그램입니다.
녹음 파일과 받아쓴 글은 컴퓨터 밖으로 나가지 않습니다. 현재 버전은 **1.2.0** 입니다.

쓰는 사람은 개발 지식이 없는 일반 사용자입니다. 그래서 화면 글은 모두 쉬운 한국어이고, 설치는 압축을 풀고 `소리글 시작`을 두 번 누르는 것이 전부입니다.

## 할 수 있는 것

- 녹음·동영상 파일 받아쓰기 (faster-whisper, CPU), 마이크로 바로 녹음해서 받아쓰기
- 기록 화면: 왼쪽 스크립트(시각을 누르면 그 부분부터 다시 듣기, 검색, 고치기), 오른쪽 요약 / 회의록 / 할 일 / 메모
- 요약·회의록·담당자별 할 일: PC 안의 무료 AI(Ollama + 공개 모델)로 작성
- 내 기록 표(검색, 별표, 폴더), 단어장(이름·전문 용어를 더 잘 알아듣게), 어두운/밝은 화면
- 내보내기: `.txt`, `.srt`

아직 없는 것: 말한 사람 자동 구분, 유튜브 링크 받아쓰기, 받아쓴 글을 두고 묻는 AI 채팅.

## 폴더 구성

| 경로 | 내용 |
| --- | --- |
| `pkg/Sorigul/` | 사용자에게 주는 묶음 그대로. `소리글 시작.bat`, `읽어주세요.txt`, `app/` |
| `pkg/Sorigul/app/sorigul.py` | 프로그램 본체. 파이썬 표준 라이브러리 HTTP 서버(127.0.0.1:47615) + 받아쓰기 + AI 작업 |
| `pkg/Sorigul/app/index.html` | 화면 전체(파일 하나, 바닐라 JS, 외부 자원 없음). Edge 앱 창으로 열림 |
| `pkg/Sorigul/app/setup.ps1` | 첫 실행 때 파이썬(임베더블)과 필요한 패키지를 받아 설치 |
| `docs/SPEC-1.2.md` | 1.2.0 을 만들 때 쓴 명세 |
| `docs/BACKEND_CONTRACT.md` | 서버 API 의 정확한 모양 (화면을 고칠 때 먼저 읽기) |
| `t/` | API 시험, 묶음(zip) 만들기, 시험용 소리 파일 |
| `stub/fake_ollama.py` | 시험용 가짜 Ollama |
| `uitest/` | 화면 시험(jsdom), 서버 없이 보는 미리보기 만들기 |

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
bash t/api_test2.sh                                   # 서버 API: 120개 통과가 기준
node uitest/run3.js                                   # 화면 흐름: 124개 통과가 기준
node uitest/make_demo.js && node uitest/check_demo.js # 미리보기(demo/index.html) 만들고 확인: 9개
bash t/run_api_test.sh                                # 1.1.0 때의 API 흐름(출력을 읽어서 확인)
```

`demo/index.html` 은 예시 자료가 들어 있어 브라우저로 바로 열어 볼 수 있습니다.
주소 끝에 `#home` `#records` `#record` `#record-tasks` `#new` `#vocab` `#recorder` `#settings` (밝은 화면은 `&light`) 를 붙이면 그 화면으로 갑니다.

## 묶음 만들기

```bash
venv/bin/python t/build_zip.py   # dist/Sorigul-<버전>.zip
```

## 지금 상태: 확인한 것과 못 한 것

확인한 것: 위 자동 시험 전부 통과(리눅스, 가짜 모델).

**아직 아무도 확인하지 못한 것** (다음 작업자가 먼저 해 주면 좋은 일):

1. 실제 브라우저에서의 화면 모양. 1.2.0 화면은 CSS 를 읽어서만 점검했습니다.
2. 윈도우에서의 설치와 실행 (`소리글 시작.bat`, `setup.ps1`, 바로가기, Edge 앱 창).
3. 진짜 Whisper 모델로 받아쓴 품질과 속도, 단어장(hotwords) 효과.
4. 진짜 Ollama 와 모델로 만든 요약·회의록·할 일의 품질, 시각 표시(`[mm:ss]`)가 제대로 붙는지.
5. 마이크 녹음, 보관한 녹음 다시 듣기(구간 이동), 파일 끌어다 놓기.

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
요약·회의록·할 일: Ollama (MIT), Google Gemma 3 공개 모델 (Gemma 이용 약관)
