# Microsoft Store(MSIX) 배포 검토

상태: 진행(2트랙, 2026-12-04). 아래 "진행 결정(2트랙)"이 이 문서의 이전 추천안(앱 안 업데이트 제거, 문서 폴더 기본 위치, 릴리스 내리기)보다 우선한다. 설계는 [Store 2트랙 설계](../superpowers/specs/2026-12-04-store-two-track-design.md), 패키지 절차는 [Store 패키지](../releases/microsoft-store.md)에 있다.

## 진행 결정(2트랙)

- **2트랙**: GitHub판(NSIS, 앱 안 업데이트)과 Store판(MSIX)을 함께 낸다. 앱 안 업데이트를 빼면 GitHub판 사용자가 업데이트를 받지 못하므로, 코드를 빼는 대신 실행 중 `process.windowsStore`로 판을 구분한다. Store판은 업데이트 창에 Store 안내를 보이고 `electron-updater`를 불러오지 않는다. 빌드 설정만 다르고 코드는 하나다. 빌드 때 환경 변수로 판을 구워 넣는 방식은 빌드 단계가 늘고 실행 파일과 패키지 형식이 어긋날 수 있어 제외했다.
- **기본 라이브러리 위치**: 두 판 모두 `%USERPROFILE%\ScoreFolio`로 정했다. 문서 폴더는 OneDrive 백업 대상이 되기 쉬워 실행 중인 WAL DB가 어긋난 채 동기화될 수 있고, 랜섬웨어 방지(Controlled Folder Access)의 기본 보호 대상이라 제외했다. AppData는 MSIX가 패키지 전용 폴더로 가상화해 제거·초기화 때 지워지고, 이를 끄는 `unvirtualizedResources`는 제한 기능이라 Store 승인이 어려워 제외했다. 판마다 위치를 다르게 하면 안내와 테스트가 둘이 되어 제외했다. 기존 `%APPDATA%\scorefolio` 라이브러리 이전은 다루지 않는다.
- **Store판 userData 분리**: Task 6 설치본 QA에서 두 결함이 나왔다. D1은 GitHub판이 만든 실제 `%APPDATA%\ScoreFolio`가 있으면 MSIX가 그 폴더를 가상화하지 않고 그대로 읽고 써서 두 판의 설정이 섞인 것이고, D2는 userData가 같아 단일 인스턴스 잠금이 충돌해 둘째 판이 안내 없이 끝난 것이다. Store판만 userData를 `%APPDATA%\ScoreFolioStore`로 바꿔(실제 위치는 `%LOCALAPPDATA%\Packages\<PFN>\LocalCache\Roaming\ScoreFolioStore`) 설정과 단일 인스턴스 잠금을 분리했다. 라이브러리 기본 위치는 그대로 함께 쓰므로 같은 라이브러리를 열면 라이브러리 잠금 안내가 나온다.
- **라이브러리 잠금**: 두 판을 한 PC에 함께 설치해 같은 라이브러리를 동시에 열면 진행 중인 가져오기 원본을 잃을 수 있다. 안내 문구만으로는 막을 수 없어, `<db 파일>.lock`에 SQLite `BEGIN EXCLUSIVE`로 잠금을 잡는다. 이미 사용 중이면 안내 뒤 다시 시도하거나 종료하고, 프로세스가 죽으면 잠금이 풀린다.
- **남은 일**: Partner Center 등록과 제출, CI에서 MSIX 만들기는 사용자의 결정을 기다린다.

이하는 2026-12-04 보류 시점의 검토 기록이다. 위 결정과 다른 부분은 위 결정이 우선한다.

## 배경

0.2.0까지 Windows 설치 파일은 서명하지 않았다. 그래서 설치하거나 업데이트할 때 SmartScreen 경고가 뜬다. 스마트 앱 컨트롤이 켜진 Windows 11에서는 설치가 아예 막힌다.

## 사용자가 정한 조건(2026-12-04)

- 무료 방법만 사용한다. 코드 서명 인증서와 Azure Trusted Signing 같은 유료 방법은 고려하지 않는다.
- GitHub 릴리스(v0.1.0, v0.2.0)를 받아 간 실제 사용자는 없다. 기존 설치본의 데이터 이전이나 업데이트 호환은 다루지 않는다.
- Store로 배포하기로 하면 GitHub 릴리스 배포는 내린다. 배포 채널은 Store 하나로 한다.

## 대안 비교

| 방법 | 비용 | 판단 |
|---|---|---|
| Microsoft Store(MSIX) | 개인 개발자 계정 무료(등록 때 확인) | 채택 후보. Store가 패키지를 다시 서명하므로 인증서가 필요 없다. |
| Store에 기존 NSIS `.exe` 등록 | 무료 | 제외. EXE·MSI 제출은 개발자가 직접 서명해야 하므로 서명 문제가 남는다. |
| Azure Trusted Signing, OV 코드 서명 인증서 | 유료 | 제외(무료 조건). |
| 지금처럼 미서명 배포 | 없음 | 경고가 계속 뜨고, 스마트 앱 컨트롤에서 막힌다. |

## Store 배포의 영향

### 좋아지는 점

- SmartScreen 경고와 스마트 앱 컨트롤 차단이 없어진다.
- 설치·제거·업데이트를 Store가 처리한다.

### 바꿀 것

1. **앱 안 업데이트 제거**: `electron-updater`는 MSIX 안에서 동작하지 않는다. 배포 채널이 Store 하나이므로 조건 분기를 두지 않고 다음을 뺀다.
   - `electron-updater`와 `app/updates.mjs`
   - 업데이트 화면(`ui/app-update.mjs`)
   - 업데이트 설치 전 저장 확인 흐름
   - `.github/workflows/windows-release.yml`, `scripts/release-*.mjs`
   - `docs/releases/windows-updates.md`
   - 관련 테스트
2. **기본 라이브러리 위치(데이터 보존, 가장 중요)**:
   - 지금 기본 라이브러리는 `app.getPath('userData')`(`%APPDATA%\scorefolio`)에 있다(`app/main.mjs`의 `home`).
   - MSIX 앱이 AppData에 쓴 파일은 패키지 전용 폴더(`AppData\Local\Packages\<패키지>\LocalCache`)로 옮겨 저장되고, 패키지를 제거하면 함께 지워진다.
   - 그대로 두면 앱을 지웠다가 다시 설치하기만 해도 라이브러리가 사라진다.
   - 추천안은 새 라이브러리를 `문서\ScoreFolio`에 만드는 것이다. 문서 폴더는 패키지 전용 폴더로 옮겨지지 않아 제거 후에도 남고, 사용자가 위치를 찾기도 쉽다.
   - 대안은 위치를 그대로 두고 제거 전에 백업하라고 안내하는 것이다. 데이터 손실 위험이 남는다.
   - 위치 파일(포인터)과 환경 설정도 어디에 둘지 함께 정한다.
3. **빌드**: `electron-builder`에 `appx` 대상을 추가한다.
   - Partner Center가 발급한 패키지 이름(`identityName`), 게시자(`publisher`), 게시자 표시 이름을 넣는다.
   - Store 타일 아이콘을 크기별로 준비한다.
   - CI는 `.msix`를 빌드해 산출물로 올린다. 제출은 Partner Center에서 직접 하고, 나중에 자동화를 검토한다.
4. **Store 등록 자료**: 개인정보 처리방침 URL, 스크린샷, 한국어 설명, 연령 등급 설문이 필요하다. 개인정보 처리방침은 저장소 문서나 GitHub Pages(무료)에 둔다. 이 경우 릴리스만 내리고 저장소는 유지한다.

### 운영상 제약

- 첫 등록과 업데이트 모두 Store 인증 심사를 거친다. 보통 몇 시간에서 며칠 걸리므로 급한 수정도 바로 배포되지 않는다.
- Partner Center 계정 등록과 신원 확인은 사용자가 직접 한다. 확인에 며칠 걸릴 수 있다.

## 진행 순서(진행하기로 할 때)

1. 사용자가 Partner Center 개인 계정을 등록하고 앱 이름을 예약한다.
2. 설계 문서를 쓰고 독립 리뷰를 받는다. 다룰 범위는 업데이트 제거, 기본 라이브러리 위치, `appx` 빌드, 등록 자료다.
3. 구현한다. 데이터 경로는 TDD와 독립 리뷰를 거친다.
4. 실제 Windows에서 MSIX를 설치·실행·제거·재설치하며 라이브러리가 남는지 QA한다.
5. 등록 자료를 준비해 첫 제출을 한다.
6. Store 게시를 확인한 뒤 GitHub 릴리스 v0.1.0과 v0.2.0을 내린다. 되돌릴 수 없는 작업이므로 그 시점에 사용자 확인을 다시 받는다.
