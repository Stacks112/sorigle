# AI 작업자를 위한 안내

이 저장소에서 작업하는 AI(코딩 에이전트)는 먼저 아래를 읽으세요.

1. `README.md` — 무엇을 만드는지, 폴더 구성, 시험 방법, **아직 확인하지 못한 것**, 지켜야 할 것.
2. `docs/BACKEND_CONTRACT.md` — 서버 API 의 정확한 모양. 화면(`index.html`)이나 API 를 고치기 전에 읽기.
3. `docs/SPEC-1.2.md` — 1.2.0 화면과 기능의 명세.

일하는 방식:

- 고칠 파일은 대부분 `pkg/Sorigul/app/sorigul.py` (서버) 와 `pkg/Sorigul/app/index.html` (화면) 두 개입니다. 둘 다 큰 파일이니 고칠 곳을 찾아서 읽으세요.
- 고친 뒤에는 `bash t/api_test2.sh`, `node uitest/run3.js`, `node uitest/make_demo.js && node uitest/check_demo.js` 를 모두 돌리고, 기능을 바꿨으면 시험도 같이 고칩니다. API 를 바꿨으면 `docs/BACKEND_CONTRACT.md` 도 고칩니다.
- 사용자에게 보이는 것이 바뀌면 `pkg/Sorigul/읽어주세요.txt` (UTF-8 BOM, CRLF 유지) 와 `VERSION` 을 같이 고칩니다.
- 실제 브라우저나 윈도우에서 확인할 수 있는 환경이라면 README 의 "아직 아무도 확인하지 못한 것"부터 확인하고, 결과를 README 에 반영하세요.
- 1.3.0 의 Cohere(시험용) 엔진을 고치면 `t/test_cohere.py` 도 돌리고(api_test2.sh 안에서도 돈다), 가짜 모듈 `t/cohere_stub/` 은
  transformers 의 실제 API 모양(README "Cohere(시험용) 엔진")과 어긋나지 않게 고칩니다. 기본 설치(`setup.ps1`, `requirements.txt`)에는 torch 를 넣지 않습니다.
- 1.3.1 의 AI 프로그램 설치 단추(`ai_install_run` 등)를 고치면 `t/test_install.py` 도 돌립니다(api_test2.sh 안에서도 돈다). 설치 파일은 서명 확인을 통과한 것만 실행하고, 확인을 빼거나 느슨하게 하지 마세요.
- 1.4.0 의 말한 사람 나누기(`diarize`, `assign_speakers`, `rename_speaker`, `spk_install_run` 등)나 회의록 말투(`style_skeleton`, `prompt_doc`)를 고치면 `t/test_speakers.py` 도 돌립니다(api_test2.sh 안에서도 돈다). 내려받는 모델 파일의 크기와 SHA-256 확인을 빼지 마세요. 기본 설치(`setup.ps1`, `requirements.txt`)에는 sherpa-onnx 를 넣지 않습니다(화면의 준비 단추로만 설치).
- 1.4.1 의 자료 낱말(`doc_text`, `extract_terms`, `suggest_fixes`, `apply_fixes`)을 고치면 `t/test_terms.py`, 요약 속도(`condense_script`, `prompt_notes`, `prompt_doc`, `default_ai_model`, `ai_proc`)를 고치면 `t/test_speed.py` 도 돌립니다(둘 다 api_test2.sh 안에서도 돈다). 시험에 쓰는 글은 지어낸 것만 씁니다. 실제 회의나 회사 자료의 글을 시험·문서·저장소에 넣지 마세요.
- 새 받아쓰기 창과 녹음이 보내는 선택지는 `index.html` 의 `startOpts` 한 곳에서 만들고 `startUpload` 한 곳에서 보냅니다. 받아쓰기 선택지를 더하면 이 둘과 녹음 설정 창(`#dlg-rec-opts`)을 함께 고치고 `uitest/run_recorder.js` 를 돌립니다. 말한 사람 한 줄 바꾸기(`set_line_speaker`)를 고치면 `t/test_line_speaker.py` 와 `uitest/run_line_speaker.js` 도 돌립니다.
- 사용자의 자료를 적는 파일은 모두 `write_json` 으로 씁니다(다 쓰고 이름 바꾸기, `t/test_safe_write.py`). 화면에서 브라우저의 `confirm()`·`alert()` 를 쓰지 않습니다: 되돌릴 수 있는 일은 묻지 않고 하고 알림의 되돌리기를 주며, 되돌릴 수 없는 일만 `sure()` 로 묻습니다(`uitest/run_confirm.js`, 시험에서 답하기는 `uitest/kit.js` 의 `answerSure`).
- 창(탭) 둘이 같은 것을 고칠 수 있습니다. 화면이 목록이나 글을 통째로 보내 다른 창의 것을 덮게 만들지 않습니다: 글은 알던 것(`known`)과 함께 보내고, 목록은 더하고 뺀 것만 보내고, 서버가 넣지 않은 것은 화면에서 알립니다(`docs/BACKEND_CONTRACT.md` "Two windows on the same thing"). 저장이나 목록을 고치면 `t/test_two_windows.py`, `uitest/run_windows.js`, `uitest/run_edits.js` 를 돌립니다.
- 확인할 곳(조각의 `lp`·`ok`, `unsure_lines`, 웹판의 `pickToken`·`sentenceLps`)을 고치거나 조각을 새로 만들고 옮기는 코드를 더하면 `t/test_unsure.py`, `uitest/run_unsure.js`, `web/test/lib.test.js` 를 돌립니다. 고르는 수(`UNSURE_*`)는 진짜 녹음으로 맞춘 것이 아니니, 잰 것이 있을 때만 바꿉니다. 점수는 내보내는 글에 넣지 않습니다.
- 근거 시각(요약·회의록·할 일의 줄이 녹음의 어디에서 나온 말인지: `cite_lines`, `doc_cites`, 화면의 `citesOf`)을 고치거나 글·스크립트를 바꾸는 코드를 더하면 `t/test_cite.py`, `uitest/run_cite.js`, `web/test/backend.test.mjs` 를 돌립니다. AI에게 시각을 더 부탁하지 않고 글이 다 된 뒤에 견주어 찾습니다. 문턱(`CITE_*`)은 지어낸 글로 맞춘 것이니 `t/test_cite.py` 가 찍는 수를 보고 바꿉니다.
- 클라우드 AI(`cloud_chat`, 받아쓰기 `cloud_stt`)를 고치면 `t/test_cloud.py`, `t/test_cloud_stt.py`, `uitest/run_cloud.js`, `web/test/backend.test.mjs` 를 돌립니다. 소리나 글이 저절로 구글로 가는 길을 만들지 않고, 고를 수 있는 곳마다 나간다고 알리며, 올린 소리는 멈추거나 실패해도 지웁니다.
- 웹판의 저장(`web/backend.js` 의 "기록 파일을 저장소와 맞추기", `web/lib.js` 의 `fileStep`)을 고칠 때 지킬 것: 어느 탭도 새 글을 낡은 사본으로 덮지 않고, 지운 기록을 되살리지 않습니다. 예전 판의 저장소(`/sorigul/기록`, `sorigul-web-audio`)는 비우거나 지우지 않고, 한 번 옮긴 뒤에는 거기서 아무것도 가져오지 않습니다(`web/README.md` "예전 저장소에서 옮기기"). `web/test/lib.test.js` 와 `web/test/backend.test.mjs` 의 여러 탭 시험을 돌립니다.
- 웹판(`web/`)은 설치판의 `index.html` 과 `sorigul.py` 를 그대로 씁니다. 이 두 파일을 고치면 `python3 web/test/build.test.py` 와 `web/test/backend.test.mjs` 도 돌립니다 (`web/build.py` 가 화면에서 바꿔 끼울 자리를 못 찾으면 멈춥니다). 웹판을 올릴 때는 `web/build.py` 로 만든 폴더를 gh-pages 에 올립니다. 자세한 것은 `web/README.md`.
- 확인하지 못한 것을 확인했다고 쓰지 마세요.
- 다른 서비스의 이름·로고·문구·화면을 베끼지 마세요. 외부로 자료를 보내는 코드를 넣지 마세요. 예외는 셋뿐입니다: 사용자가 본인의 키를 넣고 직접 고른 때에만 도는 ‘클라우드 AI’(README 의 "클라우드 AI"), 그리고 아이패드·아이폰 앱에서 구글 키가 없는 사람의 **글**을 요약하는 소리글 서버(`server/`, 2026-12-30 에 정함). 요약하려고 소리글 서버로 녹음을 보내지 않고, 보내기 전에 묻고, 서버는 글과 답을 저장하거나 기록에 남기지 않습니다. 셋째는 같은 앱에서 사용자가 기록마다 직접 켠 ‘링크로 공유’(2027-01-01 에 정함)입니다: 켠 기록의 글(제목, 요약, 스크립트, 참석자 이름, 북마크)과 녹음만 소리글 서버에 두고, 끄거나 기록을 버리면 지웁니다(녹음도 올리는 것은 2027-01-01 에 정함). 메모와 소리챗은 올리지 않고, 처음 켤 때 녹음도 올라간다고 묻고, 저절로 켜지는 길을 만들지 않습니다. 설치판과 웹판은 이 서버를 쓰지 않습니다.
- 소리글 서버(`server/`)를 고치면 `node --test server/test/*.test.mjs` 와 `server/test/worker.mjs`(실제 서버와 같은 프로그램에서)를 돌립니다. 앱 확인(App Attest), 영수증 확인, 하루에 쓸 돈의 선을 빼거나 느슨하게 하지 마세요. 공유 페이지(`server/src/page.js`)는 기록의 글을 자료로만 싣고 화면에서 글자로만 넣습니다(HTML 로 넣지 않기). 검색에 걸리지 않게 하는 머리말과 CSP 를 빼지 마세요. 비밀 값과 `APP_ID` 는 저장소에 적지 않습니다.
