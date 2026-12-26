# 소리글 휴대폰 앱

웹 소리글(`web/`)을 앱 틀(Capacitor 9)에 담은 것입니다. 화면과 기능은 웹 소리글과 같고, 녹음과 받아쓴 글은 휴대폰 안에만 남습니다.
받아쓰기와 요약에 쓰는 AI 모델은 처음 쓸 때 인터넷에서 내려받습니다 (수백 MB에서 몇 GB). 와이파이에서 쓰세요.

웹 소리글과 다른 점 (`native.js`):

- 파일로 저장하기를 누르면 공유 창이 열립니다. 거기서 저장할 곳이나 보낼 앱을 고릅니다.
- 안드로이드의 뒤로 단추는 열린 메뉴와 창, 묻기 판을 차례로 닫고, 기록에서는 목록으로, 그 밖에는 홈으로 갑니다. 홈에서는 앱을 뒤로 보냅니다.
- 앱이 보이는 동안에는 화면이 꺼지지 않습니다 (화면이 꺼지면 받아쓰기가 멈추기 때문입니다).
- PDF 로 저장하기는 아직 쓸 수 없습니다.

안드로이드 앱은 빌드할 때마다 가상 폰에서 켜 봅니다 (`smoke.sh`): 화면이 뜨는지, 앱 안의 엔진이 준비되는지, 파일 저장과 뒤로 단추가 되는지.
아직 실제 휴대폰에서 확인하지 못했습니다: 휴대폰에서 AI 모델이 도는 속도와 메모리, 마이크 녹음, 앱 안에서 파일 고르기.

## 안드로이드

1. 깃헙 저장소의 **Actions** 탭에서 가장 최근의 `mobile` 실행을 엽니다 (깃헙에 로그인해 있어야 합니다).
2. 아래쪽 **Artifacts** 의 `sorigul-android` 를 내려받아 압축을 풉니다. 안에 `app-debug.apk` 가 있습니다.
3. 그 파일을 안드로이드 폰으로 옮겨 엽니다. '출처를 알 수 없는 앱' 설치를 허용해야 합니다.

시험용으로 만든 파일이라 스토어에 올릴 수는 없고, 새 파일로 바꿔 깔 때는 먼저 깔린 앱을 지워야 할 수 있습니다.

## 아이폰

아이폰에는 파일을 그냥 깔 수 없습니다. Xcode 가 깔린 맥과 Apple ID 가 필요합니다.

```bash
git clone https://github.com/Stacks112/sorigle.git
cd sorigle
python3 mobile/build-www.py
cd mobile
npm ci
npx cap add ios
bash prepare-ios.sh
npx cap sync ios
npx cap open ios
```

1. Node 24 이상이 필요합니다 (`node --version`).
2. 마지막 명령으로 Xcode 가 열리면 왼쪽의 **App** → **Signing & Capabilities** 에서 **Team** 에 자기 Apple ID 를 고릅니다.
3. 아이폰을 맥에 연결하고 위쪽에서 그 아이폰을 고른 뒤 ▶ 를 누릅니다.
4. 아이폰의 **설정 → 일반 → VPN 및 기기 관리** 에서 자기 Apple ID 를 신뢰한다고 눌러 줍니다.

무료 Apple ID 로 넣은 앱은 7일 뒤에 다시 넣어야 합니다. 앱스토어나 테스트플라이트로 나눠 주려면 Apple 개발자 계정(유료)이 필요합니다.

## 직접 빌드하기 (안드로이드)

Node 24 이상, JDK 21, Android SDK 가 있어야 합니다.

```bash
python3 mobile/build-www.py
cd mobile
npm ci
npx cap add android
bash prepare-android.sh
npx cap sync android
cd android && ./gradlew assembleDebug
```

결과는 `mobile/android/app/build/outputs/apk/debug/app-debug.apk` 입니다.
