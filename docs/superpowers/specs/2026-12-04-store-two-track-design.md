# Microsoft Store·GitHub 2트랙 배포 설계

작성: 2026-12-04. 배경과 대안 비교는 [Store 배포 검토](../../decisions/microsoft-store-distribution.md)에 있다. 이 문서는 사용자가 같은 날 정한 2트랙 방침을 구현할 수 있게 구체화한다.

## 목적

무료로 서명 경고를 없애기 위해 Microsoft Store(MSIX)판을 낸다. Store 등록과 심사가 끝날 때까지, 또 그 뒤로도 당분간은 지금의 GitHub 릴리스(NSIS 설치 파일, 앱 안 업데이트)를 함께 유지한다.

## 사용자가 정한 것

- **2트랙**: 당분간 Store판과 GitHub판을 함께 낸다. GitHub판은 지금처럼 앱 안 업데이트를 쓰고, Store판은 Store가 업데이트한다.
- **기존 설치자**: 고려하지 않는다. 받아 간 사용자가 없으므로 데이터 이전이나 업데이트 호환 처리는 하지 않는다.
- **라이브러리 기본 위치**: 두 판 모두 새 라이브러리를 사용자 폴더 아래 `%USERPROFILE%\ScoreFolio`에 만든다.
  - 처음에는 `문서\ScoreFolio`로 정했다. 설계 리뷰 뒤 사용자가 바꿨다(같은 날).
  - 문서 폴더는 Windows 11 첫 설정에서 OneDrive 백업(Known Folder Move) 대상이 되기 쉽다. 그러면 실행 중인 SQLite WAL 파일이 따로 동기화되어 사본이 어긋날 수 있고, 랜섬웨어 방지(CFA)의 기본 보호 대상이기도 하다.
  - AppData는 OneDrive 대상이 아니다. 하지만 Store(MSIX)판에서는 새로 쓴 파일이 패키지 전용 위치로 옮겨져 앱을 제거하거나 초기화하면 지워진다. 이를 끄는 `unvirtualizedResources`는 제한 기능이라 Store 승인이 어렵다.
  - 사용자 폴더 바로 아래는 가상화되지 않고, 동기화되지 않으며, CFA의 기본 보호 대상도 아니다.
- **Partner Center**: 계정이 아직 없다. Store 패키지의 이름·게시자는 임시값으로 두고, 계정을 만들면 바꾼다.
- **로컬 QA**: 자체 서명 테스트 인증서를 관리자 권한으로 설치해 MSIX를 설치·제거해 보는 것을 허용했다. QA가 끝나면 인증서를 지운다.

## 설계

### 판 구분

- 실행 중 Store판인지는 Electron의 `process.windowsStore === true`로 판단한다. 빌드마다 코드를 따로 두지 않는다.
- Store판에서는 `electron-updater`를 불러오지 않는다(`app/main.mjs`의 `updater`가 `null`).
- `createUpdates({…, store:true})`이면 기존 `unsupported` 단계를 그대로 쓰고 문구만 "Microsoft Store에서 업데이트를 받습니다."로 바꾼다. `ui/app-update.mjs`는 `unsupported`이면 주 프로세스 문구를 보여 주고 확인 버튼을 숨기므로 렌더러는 고치지 않는다. 개발 빌드 문구("설치된 Windows 앱에서…")는 그대로다.
- `updater` 조건은 `app.isPackaged && process.platform==='win32' && !process.windowsStore`다.

### 라이브러리 기본 위치

- 위치 파일(`library-location.json`)이 없을 때 쓰는 기본 라이브러리를 `app.getPath('userData')\library.sqlite`에서 `app.getPath('home')\ScoreFolio\library.sqlite`로 바꾼다. 폴더가 없으면 만든다.
- `locateLibrary`의 "기본 라이브러리로 열기" 선택지도 같은 기본 경로를 쓴다. 기본 경로를 해석하는 함수 하나를 두 곳이 같이 쓴다.
- 테스트와 개발에서 `SCOREFOLIO_DATA_DIR`을 지정하면 지금처럼 그 폴더의 `library.sqlite`를 쓴다. GUI 테스트가 실제 사용자 폴더를 건드리지 않게 하기 위해서다. 지정하지 않은 `npm start`는 실제 `%USERPROFILE%\ScoreFolio`를 쓰므로 개발 문서에 적는다.
- **기본 위치를 쓸 수 없을 때(리뷰 B1)**: 다른 곳으로 조용히 대체하지 않는다. 대체하면 Store판에서는 제거 때 지워지는 곳에 라이브러리가 생기고, 위치가 돌아오면 라이브러리가 둘로 갈라진다.
  - 경로를 얻지 못하거나, 폴더를 만들지 못하거나, DB를 열지 못하면 기존 `locateLibrary` 대화상자와 같은 형식([다시 시도]/[종료])을 보여 준다.
  - 메시지에는 원인 후보(폴더 권한, 랜섬웨어 방지, 네트워크·동기화 폴더)를 적는다.
  - 해석된 경로가 UNC(`\\`)이면 SQLite WAL이 동작하지 않으므로 같은 오류로 처리한다.
- 순수 함수는 `app/main-helpers.mjs`에 둔다. 입력은 `SCOREFOLIO_DATA_DIR` 지정 여부, userData 경로, home 경로를 얻는 함수다. 출력은 경로 또는 오류 상태다. 단위 테스트는 "home 예외일 때 대체 경로가 아니라 오류 상태를 돌려준다"를 포함한다.
- **라이브러리 잠금(리뷰 B2)**:
  - 지금은 userData 기준 단일 인스턴스 잠금이 곧 라이브러리 잠금이었다. 이제 Store판·GitHub판·`npm start`가 같은 기본 라이브러리를 열 수 있다. 두 판의 userData가 달라 단일 인스턴스 잠금이 서로를 막는지 보장되지 않는다.
  - 이 상태에서 `recoverImports()`가 다른 실행의 가져오기 보류를 풀고 원본을 지울 수 있다.
  - 그래서 라이브러리 옆 잠금 파일(`library.sqlite.lock`, 빈 SQLite DB)을 별도 연결로 열어 실행 동안 `BEGIN EXCLUSIVE`를 잡아 둔다. 프로세스가 끝나면 OS가 풀어 주므로 비정상 종료에도 남지 않는다.
  - `recoverImports()`보다 먼저 잠그고, 실패하면 "다른 ScoreFolio가 이 라이브러리를 사용 중입니다" 대화상자([다시 시도]/[종료])를 보여 준다.
  - 복원으로 라이브러리를 바꿀 때도 새 라이브러리 잠금을 먼저 잡고 이전 잠금을 놓는다.
  - 메인 DB에 `locking_mode=EXCLUSIVE`는 쓰지 않는다. 백업 워커의 별도 읽기 연결(`VACUUM INTO`)이 막히기 때문이다.
- 위치 파일, 환경 설정(`preferences.json`), 업데이트 기록은 지금처럼 사용자 데이터 폴더에 둔다.
  - Store판에서는 새로 만든 파일만 패키지 전용 위치(`%LOCALAPPDATA%\Packages\<PFN>\LocalCache\Roaming\…`)로 가고 제거 때 지워진다. 실제 AppData에 이미 있던 파일은 실제 위치에서 읽고 쓴다(Windows 10 1903 이후, 리뷰 B4).
  - 위치 파일이 지워져도 다음 설치에서 기본 위치를 다시 열므로 라이브러리는 이어진다.
  - 사용자가 라이브러리를 다른 곳으로 옮겨 둔 경우에는 재설치 뒤 기본 라이브러리가 열린다. 원래 파일은 그대로 있으므로 라이브러리 위치 기능으로 다시 연다. 이 동작을 README에 적는다.
  - Store판에서 복원 대상 폴더로 AppData 아래를 고르면 그 라이브러리는 제거 때 지워질 수 있다. 이 점도 README에 적는다.

### Store 패키지 빌드

- `package.json`에 `dist:store` 스크립트를 더한다. `electron-builder --win appx --x64 --publish never`. 산출물은 `.appx`다(Store는 `.appx`도 받는다).
- `build.appx` 설정
  - 항목: `identityName`, `publisher`(`CN=…`), `publisherDisplayName`, `displayName` "ScoreFolio", `applicationId` "ScoreFolio", `languages` `["ko-KR"]`, `backgroundColor`, `minVersion` "10.0.18362.0".
  - 임시값 규칙: `identityName`은 3~50자의 영숫자·마침표·하이픈만 쓴다.
  - Partner Center 값이 없는 동안은 임시값을 쓰고, 바꿔야 할 곳을 `docs/releases/microsoft-store.md`에 적는다. 값을 바꾸면 패키지 패밀리 이름이 달라져 다른 앱이 된다는 점도 적는다.
- **서명(리뷰 R1)**: `win.signExecutable:false` 때문에 electron-builder가 appx 서명을 건너뛴다. Store 제출용은 서명하지 않은 채 두고 Store가 다시 서명한다. 로컬 테스트용은 빌드 뒤 `signtool sign /fd SHA256 /f <test.pfx> /p <암호> dist\*.appx`로 서명한다. 인증서 Subject는 `appx.publisher`와 정확히 같아야 한다.
- 타일·로고 이미지(`StoreLogo`, `Square44x44Logo`, `Square150x150Logo`, `Wide310x150Logo`)를 `build/appx/`에 둔다. 기존 `assets/scorefolio.ico`에서 만들어 커밋한다(만드는 스크립트는 커밋하지 않아도 된다).
- GitHub 릴리스 워크플로(`windows-release.yml`)와 `npm run dist`(NSIS)는 바꾸지 않는다. Store 패키지는 우선 로컬에서 만든다. CI에 넣는 일은 Partner Center 값이 정해진 뒤 따로 정한다.

### 문서

- `docs/releases/microsoft-store.md`(새 문서): Store 패키지를 만드는 법, 로컬 테스트 인증서로 서명·설치·제거하는 절차, 임시값을 바꿀 곳, Partner Center 제출 순서.
- `docs/privacy.md`(새 문서): Store 등록에 필요한 개인정보 처리방침. 앱은 개인정보를 수집하거나 전송하지 않는다. GitHub판만 업데이트 확인을 위해 GitHub에 접속한다.
- `docs/decisions/microsoft-store-distribution.md`: 상태를 "진행(2트랙)"으로 바꾸고, 업데이트를 빼는 대신 판 구분으로 바꾼 이유와 라이브러리 위치 결정을 적는다.
- `README.md`: 설치 방법에 Store판이 있을 예정임과 라이브러리 기본 위치를 적는다. 다른 위치로 옮긴 라이브러리를 재설치 뒤 다시 여는 법도 적는다.
- `docs/backlog.md`: Store 배포 행을 진행 상태로 바꾼다.

## 대안

| 방법 | 판단 |
|---|---|
| 실행 중 `process.windowsStore`로 판 구분 | 채택. 빌드 설정만 다르고 코드는 하나다. |
| 빌드할 때 환경 변수로 판을 구워 넣기 | 제외. 빌드 단계가 늘고, 실행 파일과 패키지 형식이 어긋날 수 있다. |
| Store판만 문서 폴더, GitHub판은 사용자 데이터 폴더 | 제외(사용자 결정). 판마다 동작이 달라 안내와 테스트가 둘이 된다. |
| Store판에서 업데이트 메뉴를 숨기기 | 제외. 메뉴가 판마다 달라지는 것보다, 같은 창에서 Store 안내를 보여 주는 편이 단순하다. |

## 범위 밖

- Partner Center 계정 등록, 앱 이름 예약, 실제 제출(사용자가 직접 한다)
- CI에서 MSIX 만들기
- 기존 `%APPDATA%\scorefolio` 라이브러리 이전

## 검증

- 단위 테스트: 기본 라이브러리 경로 함수(데이터 폴더 지정, 문서 폴더, 문서 경로 예외), `createUpdates`의 Store판 상태와 문구.
- 기존 GUI 테스트는 `SCOREFOLIO_DATA_DIR`을 쓰므로 그대로 통과해야 한다.
- 실제 Windows 수동 QA(테스트 인증서):
  1. `npm run dist:store`로 만든 MSIX를 설치하고 실행하면 `문서\ScoreFolio\library.sqlite`가 생긴다.
  2. 곡을 하나 추가하고 앱 업데이트 창에 Store 안내가 보이는지 확인한다.
  3. 앱을 제거한 뒤에도 문서 폴더의 라이브러리가 남는다.
  4. 다시 설치하면 같은 곡이 보인다.
  5. 테스트 인증서를 지운다.
- GitHub판(NSIS): 설치 파일로 새로 설치해 문서 폴더에 라이브러리가 생기고 업데이트 확인이 지금처럼 동작한다.
