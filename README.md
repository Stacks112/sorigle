# 소리글 웹 시험판

설치 없이 **브라우저 안에서** 녹음을 글로 받아써 보는 시험판입니다.
알고 싶은 것은 하나입니다: 90분짜리 한국어 회의 녹음(.m4a)을 브라우저 안에서 받아써도 쓸 만큼 빠르고 정확한가?

- 녹음은 브라우저 안에서만 다루고 어디에도 올리지 않습니다.
- 받아쓰기 도구(Transformers.js `@huggingface/transformers` 4.3.2)는 cdn.jsdelivr.net 에서,
  받아쓰기 모델(Whisper)은 그 도구가 Hugging Face 에서 처음 한 번 내려받아 브라우저에 보관합니다.
- 받아쓴 글은 이 브라우저의 IndexedDB 에만 남습니다. 녹음 파일은 보관하지 않습니다.
- 지금은 받아쓰기만 합니다. 요약·회의록·할 일은 설치판에만 있습니다.

## 파일

| 파일 | 내용 |
| --- | --- |
| `index.html` | 화면 전체 (바닐라 JS, 설치판과 같은 색·글꼴) |
| `worker.js` | 받아쓰기 일꾼 (module Web Worker). 도구를 불러오고 30초 이하 조각마다 받아씀 |
| `lib.js` | 화면과 시험이 같이 쓰는 순수 함수 (조각 나누기, 시각 고치기, 헛소리 거르기, 문단, 자주 나온 낱말, 내보내기) |
| `test/lib.test.js` | `lib.js` 시험 |
| `test/ui.test.js` | 화면 시험 (jsdom + 가짜 일꾼·가짜 AudioContext·가짜 IndexedDB) |
| `.nojekyll` | GitHub Pages 가 파일을 그대로 내보내게 함 |

정확도 세 단계 (모델 페이지의 파일 크기를 더한 대략값):

| 화면 | 모델 | 그래픽 가속 있을 때 | 없을 때 |
| --- | --- | --- | --- |
| 빠르게 | `onnx-community/whisper-base` | webgpu, 인코더 fp32 + 디코더 q4, 약 210MB | wasm q8, 약 80MB |
| 보통 | `onnx-community/whisper-small` | webgpu, 인코더 fp32 + 디코더 q4, 약 590MB | wasm q8, 약 250MB |
| 정확하게 | `onnx-community/whisper-large-v3-turbo` | webgpu, 인코더 fp16 + 디코더 q4, 약 1.6GB (shader-f16 필요) | 쓸 수 없음 |

## 내 PC에서 열어 보기

`file://` 로 열면 일꾼(module worker)이 돌지 않으니 작은 웹 서버로 엽니다.

```bash
cd web
python -m http.server 8000
```

브라우저(Edge 또는 Chrome)에서 `http://localhost:8000/` 을 엽니다.

## 시험

```bash
node web/test/lib.test.js   # 순수 함수
node web/test/ui.test.js    # 화면 흐름 (jsdom 은 uitest/node_modules 것을 씀)
```

둘 다 마지막 줄에 `RESULT: N passed, M failed` 를 찍고, 실패가 있으면 0 이 아닌 값으로 끝납니다.

## 내보내기 (GitHub Pages)

`web/` 폴더를 그대로 GitHub Pages 에 올리면 됩니다. 주소는 모두 상대 주소라 `/sorigle/` 같은 하위 경로에서도 열립니다.
GitHub Pages 는 COOP/COEP 머리글을 붙일 수 없어 `crossOriginIsolated` 가 꺼져 있고, 그래서 CPU(wasm) 받아쓰기는 여러 스레드를 쓰지 못하고 한 스레드로만 돕니다 (onnxruntime-web 문서). 그래픽 가속(WebGPU)은 이와 상관없습니다.

## 아직 확인하지 못한 것

- 실제 브라우저에서 진짜 모델로 한 번도 돌려 보지 않았습니다. 위 시험은 가짜 일꾼으로 흐름만 확인합니다.
- 진짜 녹음에서의 속도와 정확도는 모릅니다.
- 아주 긴 파일(90분 이상)에서 메모리가 버티는지 모릅니다. 90분 녹음을 16kHz 한 채널로 풀면 그것만 약 350MB 이고, 푸는 도중에는 그보다 몇 배가 잠깐 필요할 수 있습니다.
- `decodeAudioData` 가 `.m4a` 를 16kHz 로 바로 풀어 주는지 (Edge/Chrome 에서 될 것으로 보지만 확인 못 함).
- 모델을 이미 받아 둔 두 번째 실행에서도 "내려받는 중 (처음 한 번만)" 글이 잠깐 보일 수 있습니다 (보관된 파일을 읽을 때도 진행 알림이 오는지 확인 못 함).
- ‘자동’ 언어는 막아 두었습니다. 이 도구(4.3.2)는 언어를 정하지 않으면 영어로 정해 버립니다(소스의 경고 문구로 확인).
