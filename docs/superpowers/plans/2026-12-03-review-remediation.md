# 전체 리뷰 지적 사항 개선 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 0.1.0 전체 리뷰에서 나온 버그·데이터·UX·문구·구조 지적을 모두 수정한다.

**Architecture:** 동작은 기존 모듈 경계를 따른다. 진입점은 셋이다. 셸의 문서 세션은 `ui/document-session.mjs`로 분리한다. 무거운 작업은 `app/worker.mjs`의 `worker_threads`로 옮긴다. 공용 대화상자·메뉴·되돌리기 알림은 `ui/controls.mjs`에 둔다. 도메인 변경(`geometry`, `chords`, `store`)은 단위 테스트로, 화면 변경은 Playwright Electron GUI 스크립트로 검증한다.

**Tech Stack:** Electron 45, Node 26 `node:sqlite`·`node:test`, pdf-lib·pdfjs-dist, Playwright Electron, ESLint(신규)

**Spec:** [docs/superpowers/specs/2026-12-03-review-remediation-design.md](../specs/2026-12-03-review-remediation-design.md)

## Global Constraints

- 사용자 의사소통·주석·Docstring·문서·커밋 제목과 본문은 한국어로 쓴다. 식별자와 Conventional Commits의 type·scope는 영어로 쓴다.
- 커밋 메시지 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`를 붙인다.
- 기존 코드 스타일(압축형 한 줄 구문, 2칸 들여쓰기)을 유지하고 요청과 무관한 재서식은 하지 않는다.
- 화면 문구는 "버전"을 쓰고 "편곡"을 쓰지 않는다. 코드 식별자 `arrangement`는 유지한다.
- 새 UI는 `docs/DESIGN.md`의 토큰을 따른다. 컨트롤 높이는 30–32px, 모서리 4px, 대화상자 8px, 포커스 윤곽 2px이며, 색은 `ui/style.css`의 변수만 쓴다.
- 모든 작업이 끝나면 `npm test`가 통과해야 한다. 화면이나 IPC를 바꾼 작업은 해당 `tests/windows-*.mjs` 스크립트도 통과해야 한다.
- 원격 푸시·태그·릴리스 공개는 하지 않는다.

## Review Focus

- 종료 확인 중 사용자가 두 번째로 X를 누르는 경우: 대화상자가 하나만 떠야 한다. Task 4의 GUI 시나리오에 포함한다.
- 워커에서 PDF를 만드는 동안 앱을 종료하는 경우: 임시 파일이 남지 않고 기존 대상 파일이 바뀌지 않아야 한다. Task 6에서 테스트한다.
- 회전한 악보를 비균등 확대한 경우: 가림이 원본 영역을 덮어야 한다. Task 8에서 90° 회전 사례를 테스트한다.
- 악보집 삭제를 되돌리기 전에 앱을 종료하는 경우: 보류한 원본이 다음 실행의 `recoverImports`에서 정리돼야 한다. Task 13에서 테스트한다.
- 곡 추가 창에서 같은 버전을 두 번 추가하는 경우: 두 행으로 추가되고(현재 동작) "2곡 추가됨"으로 집계돼야 한다. Task 14에서 테스트한다.

## 실행 순서

1단계(병렬, 파일 겹침 없음): Task 1, 5, 11
2단계(순차): Task 3 → 4 → 6 → 7 → 8 → 9 → 10 → 12(Figma 설계) → 13 → 14 → 15 → 2 → 16 → 17
3단계: Task 18(QA·최종 리뷰·통합)

Task 4가 의존하는 세션 분리는 Task 4 안에서 먼저 수행한다.

---

### Task 1: 버전 체계와 문서 정합성

**Files:**
- Rename: `docs/releases/1.*.md` 22개 → `docs/releases/0.0.N.md`
- Modify: 저장소 안에서 이 파일들을 링크하거나 번호를 언급하는 모든 문서(`docs/superpowers/plans/*`, `docs/superpowers/specs/*`, `docs/backlog.md`, `README.md`), `docs/releases/windows-updates.md`, `scripts/release-assets.mjs:9`, `tests/updates.test.mjs`, `tests/release-assets.test.mjs`, `tests/release-draft.test.mjs`, `tests/windows-app-update.mjs`

- [x] **Step 1:** 기존 22개 파일을 semver 오름차순으로 정렬하고 `0.0.1`부터 차례로 번호를 매긴다. `git mv`로 이름을 바꾸고 문서 안의 링크·제목·번호·설치 파일 이름을 새 번호로 바꾼다. 새 `0.0.1.md`의 첫 문단 아래에 다음 문장을 넣는다: "공개 전 개발 후보 번호는 0.0.x로 재지정했다. 기록된 설치 파일의 SHA-256은 당시 내부 번호로 만든 파일 기준이다."
- [x] **Step 2:** `README.md`를 정리한다. 11행의 업데이트 안내에서 이전 버전 문장을 지우고 "앱을 열면 공개된 새 버전을 확인합니다"로 시작하게 한다. 88행 DB 형식 문단은 "0.1.0은 라이브러리 형식 4를 사용합니다. 이전 형식의 라이브러리는 새 앱을 열면 자동으로 이관되며, 이관 직전 사본을 같은 폴더에 남깁니다."로 바꾼다(사본은 Task 5에서 구현).
- [x] **Step 3:** `docs/backlog.md`를 정리한다. 이미 제공한 라이트·다크 테마와 패널 표시·숨김은 "0.1.0에서 제공"으로 바꾼다. 1.2.0·1.3.0 같은 개발 번호는 새 0.0.N으로 바꾼다.
- [x] **Step 4:** `windows-updates.md`와 `scripts/release-assets.mjs`의 예시 태그를 `v0.2.0`으로 바꾼다. 이 문서에는 아티팩트 보존 기간(3일)이 지나면 초안을 수동으로 삭제한 뒤 다시 실행해야 한다는 제약도 적는다.
- [x] **Step 5:** 테스트 데이터의 버전을 대소 관계를 유지한 0.x 값으로 바꾼다. 기준: 현재 `0.2.0`, 새 버전 `0.3.0`, 그다음 `0.4.0`, 이전 `0.1.0`, 사전 배포 `0.5.0-beta.1`. `release-assets`의 `v1.12.0`은 `v0.12.0`으로 바꾼다. 무효 예시는 같은 형식 오류를 유지한다.
- [x] **Step 6:** 검증. `git ls-files | grep -v package-lock | grep -v '^assets/' | xargs grep -nE '\bv?1\.[0-9]+\.[0-9]+'`의 결과가 의존성 버전(`package.json`의 fontkit·pdf-lib·playwright)뿐이어야 한다. `npm test`가 통과해야 한다.
- [x] **Step 7:** 커밋 `docs: 공개 전 개발 후보 번호를 0.0.x 체계로 정리`

### Task 2: 용어 통일과 단축키 안내 (화면 작업 이후)

**Files:** `ui/*.mjs`, `ui/index.html`, `README.md`, `docs/PRD.md`, `docs/DESIGN.md`, `domain/*.mjs`(주석), `tests/windows-*.mjs`(라벨 참조)

- [x] **Step 1:** 화면 문자열의 "편곡"을 "버전"으로 바꾼다(예: `ui/song-picker.mjs:113-114` "편곡" → "버전", "편곡 미리보기" → "버전 미리보기", 43행 aria-label). 바꾼 문장이 어색하면 문장 단위로 다시 쓴다.
- [x] **Step 2:** 헤더 `#preview-book`의 "악보집 미리보기"를 "PDF 미리보기"로 바꾼다. 라이브러리 이름 변경 창(`ui/library.mjs` 376행 근처)의 제목과 메뉴 항목은 "곡 이름 변경"으로 바꾼다. "제거"와 "삭제"는 설계의 정의대로 맞춘다.
- [x] **Step 3:** 주석의 "콘티"를 "악보집"으로 바꾼다(`domain/store.mjs:668,677` 등).
- [x] **Step 4:** 단축키 창(`ui/shell.mjs`의 `shortcuts()`)을 README 단축키 표와 같은 범위로 채운다: V·T·M·P·B·H·E·U·S·X·A·C, F2(곡 이름), Delete·Backspace, Alt+↑/↓, 방향키 이동(Task 9), Ctrl+A(Task 9). 기호 버튼의 접근 가능한 이름 "X"는 "X 표시"로 바꾼다.
- [x] **Step 5:** README·PRD·DESIGN의 "편곡"을 "버전"으로 바꾸고, 바뀐 UI 이름(Task 13·14 포함)을 반영한다. README에 나오는 굵은 UI 라벨을 모두 grep해 실제 코드에 존재하는지 확인한다.
- [x] **Step 6:** 바뀐 라벨을 참조하는 GUI 스크립트를 수정한다. `git grep -n "편곡" -- ui README.md docs/PRD.md docs/DESIGN.md`의 결과가 없어야 한다. `npm test`와 라벨 영향 GUI 스크립트(`windows-library.mjs`, `windows-flow.mjs`, `windows-version-switch.mjs`)가 통과해야 한다.
- [x] **Step 7:** 커밋 `style(ui): 편곡 명칭을 버전으로 통일하고 단축키 안내 보완`

### Task 3: 메인 프로세스 견고화

**Files:** `app/main.mjs`, `app/preload.cjs`, `ui/shell.mjs`(테마 조기 적용·참고 링크), `ui/library.mjs:33`, 새 `app/main-helpers.mjs`, 새 `tests/main-helpers.test.mjs`

**Interfaces:**
- Produces: `app/main-helpers.mjs`의 `safeFileName(name: string): string`, `localDate(date?: Date): string`(YYYY-MM-DD), `readLibraryPointer(file: string): {path: string}|null`(손상이면 `null`이 아닌 `Error('라이브러리 위치 파일이 손상되었습니다.')`), `friendlyFsError(error): Error`, `isWebUrl(text: string): boolean`
- Produces: preload `folio.openExternal(url)`, `folio.setTheme(mode)`, 그리고 모든 invoke 오류의 `"Error invoking remote method '…': Error: "` 접두어 제거

- [x] **Step 1: 실패 테스트** `tests/main-helpers.test.mjs`
  - `safeFileName('CON')`은 `'CON_'`이 된다. `safeFileName('a<b>:c. ')`은 `'a_b__c'`가 된다. 120자를 넘는 이름은 120자로 자른다.
  - `localDate(new Date('2026-12-02T16:30:00Z'))`는 KST 기준 `'2026-12-03'`이다. 테스트에서 `process.env.TZ='Asia/Seoul'`을 설정한다.
  - `readLibraryPointer`는 손상된 JSON과 `path`가 문자열이 아닌 경우에 모두 위 오류를 던진다.
  - `friendlyFsError({code:'EPERM'})`과 `'EBUSY'`의 메시지는 `'다른 프로그램이 파일을 사용 중입니다. 파일을 닫은 뒤 다시 시도하세요.'`이다.
  - `isWebUrl`은 `http`와 `https`만 허용하고 `javascript:`, `file:`은 거부한다.
- [x] **Step 2:** `node --test tests/main-helpers.test.mjs`로 모듈이 없어 실패하는지 확인한다.
- [x] **Step 3:** `app/main-helpers.mjs`를 구현하고 `main.mjs`에 연결한다.
  - 내보내기 기본 이름에 `safeFileName`을 적용하고, 백업 이름에는 `localDate`를 쓴다(`domain/document.mjs`의 `today()`를 재사용할 수 있으면 재사용한다).
  - 쓰기 실패는 `friendlyFsError`로 감싼다.
  - `app.on('second-instance')`에서 창을 `restore()`·`focus()`한다.
  - `session.defaultSession.setPermissionRequestHandler`와 `setPermissionCheckHandler`를 설정한다. 앱 origin(`scorefolio://local`)의 클립보드 권한(`clipboard-read`, `clipboard-sanitized-write`)만 허용하고 나머지는 거부한다. `shell.mjs`의 붙여넣기(`clipboard.readText`)가 계속 동작하는지 GUI로 확인한다.
  - `pickFiles`는 파일당 300MB를 넘으면 `'300MB보다 큰 파일은 가져올 수 없습니다: 파일명'` 오류를 낸다.
  - `openExternal`은 `isWebUrl`을 통과한 URL만 `shell.openExternal`로 연다.
  - 라이브러리 위치를 읽지 못하면 `dialog.showMessageBox`로 [다시 시도] [기본 라이브러리로 열기] [종료]를 제시한다. 기본 라이브러리를 고르면 포인터 파일을 `library-location.json.broken-<시각>`으로 옮기고 기본 경로로 연다.
- [x] **Step 4:** 테마를 처리한다. `setTheme(mode)`는 `nativeTheme.themeSource`를 설정하고 `userData/preferences.json`의 `theme`에 기록한다. 시작할 때 이 값을 읽어 `themeSource`를 정하고, `BrowserWindow.backgroundColor`는 `nativeTheme.shouldUseDarkColors`에 따라 `#15181C` 또는 `#ECEFF2`로 둔다. 셸은 첫 `await` 전에 저장된 테마를 `<html data-theme>`에 적용하고, 테마를 바꿀 때 `api.setTheme`를 호출한다.
- [x] **Step 5:** `library.mjs:33`의 참고 URL을 링크 모양 버튼으로 표시하고 클릭하면 `api.openExternal`을 호출한다.
- [x] **Step 6:** `npm test`, `node tests/windows-library.mjs`, `node tests/windows-app-update.mjs`를 실행한다. 두 번째 인스턴스를 실행하면 기존 창이 앞으로 오는지 `tests/windows-flow.mjs` 끝에 시나리오를 추가해 확인한다.
- [x] **Step 7:** 커밋 `fix(app): 메인 프로세스 오류 처리와 실행 안정성 보강`

### Task 4: 문서 세션 분리와 창 닫기 보호

**Files:** 새 `ui/document-session.mjs`, `ui/shell.mjs`, `app/main.mjs`, `app/preload.cjs`, 새 `tests/windows-close-guard.mjs`

**Interfaces:**
- Produces: `createDocumentSession({api, editor, status, onDocument})`. 반환값은 `{get doc, get dirty, changed(opts), save(opts), canReplace(), flushPending(): Promise<void>, setDoc(next, opts)}`이다. 기존 `shell.mjs`의 `changed`·`save`·`askToSave`·`canReplace`·`setDoc` 중 문서 상태에 해당하는 부분을 옮긴다. 화면 갱신은 콜백으로 남긴다.
- Produces: preload `folio.onCloseRequested(cb)`와 `folio.answerClose(allow: boolean)`. 메인 `close` 이벤트가 이 둘을 사용한다.

- [x] **Step 1:** 기존 GUI 스크립트(`windows-flow.mjs`, `windows-workflow-dialogs.mjs`, `windows-songbooks.mjs`)를 실행해 기준 통과를 기록한다.
- [x] **Step 2:** 동작 변경 없이 세션 모듈을 추출하고 Step 1의 스크립트로 같은 결과를 확인한다. 커밋 `refactor(ui): 악보집 문서 세션을 별도 모듈로 분리`
- [x] **Step 3: 실패 GUI 테스트** `tests/windows-close-guard.mjs`. 다른 windows-* 스크립트처럼 `SCOREFOLIO_DATA_DIR`을 임시 폴더로 둔다.
  - (a) 새 악보집에서 캔버스 텍스트를 입력하는 중에 `app.evaluate`로 `BrowserWindow.getAllWindows()[0].close()`를 호출하면 "악보집을 저장할까요?" 대화상자가 보인다.
  - (b) 취소를 누르면 창이 열린 채 입력한 텍스트가 페이지 items에 남는다.
  - (c) 다시 닫고 저장을 누르면 앱이 종료되고, 재실행하면 저장한 악보집에 텍스트가 있다.
  - (d) 저장 안 함을 고르면 종료되고 재실행해도 초안이 복구되지 않는다.
  - (e) 확인 대화상자가 떠 있는 동안 close를 한 번 더 호출해도 대화상자는 하나다.
  - (f) 변경이 없으면 바로 종료한다.
- [x] **Step 4:** 테스트가 (a)에서 실패하는지 확인한다.
- [x] **Step 5:** 메인과 렌더러에 닫기 흐름을 구현한다.
  - 메인: `windowRef.on('close')`에서 허용 플래그가 없으면 `preventDefault`하고 `folio:closeRequested`를 보낸다. 렌더러는 받자마자 `folio.ackClose()`로 수신을 확인한다. 10초 제한은 수신 확인까지만 적용하고, 사용자 선택은 제한 없이 기다린다(설계 리뷰 B3). 수신 확인이 없으면 `destroy()`한다. 닫기 요청이 이미 진행 중이면 추가 요청은 무시한다. `answerClose(true)`를 받으면 플래그를 세우고 `close()`한다.
  - 업데이트 설치: `installUpdate`가 `quitAndInstall`을 호출하기 직전에 메인의 종료 허용 플래그를 세운다(B4). `prepareUpdateInstall`은 기존처럼 초안을 기록한다.
  - 다른 모달이 열려 있을 때 닫기 요청을 받으면, 그 모달을 닫고(취소로 처리) 저장 확인을 띄운다. 모달 결과는 기존 `close` 이벤트 계약을 따른다.
  - 테스트 종료 경로: 기존 GUI 스크립트는 `app.close()`로 끝난다. 환경 변수 `SCOREFOLIO_TEST_ALLOW_QUIT=1`이면 저장 확인 없이 종료한다. 모든 windows-* 스크립트의 실행 환경에 이 변수를 추가하고, 새 close-guard 스크립트에서만 빼고 실행한다.
  - 렌더러: `editor.flush()` → 대기 중인 초안 저장 완료 → `canReplace()` 결과를 응답한다. 라이브러리 악보 편집 창이 열려 있고 변경이 있으면 그 창의 확인을 먼저 거친다(Task 13의 dirty 플래그 사용).
  - 업데이트 설치 경로(`prepareUpdateInstall`)는 같은 함수를 재사용한다.
- [x] **Step 6:** 새 스크립트와 Step 1의 스크립트, `windows-app-update.mjs`를 실행한다.
- [x] **Step 7:** 커밋 `fix(app): 창을 닫을 때 편집 내용 확정과 저장 확인 추가`

### Task 5: 데이터 계층 무결성

**Files:** `domain/store.mjs`, `domain/store-document.mjs`, `domain/library-metadata.mjs`, `tests/store.test.mjs`, `tests/document.test.mjs`

**Interfaces:**
- Produces: `Store#version(id)`가 `{id, ...document}`를 반환한다. 이와 함께 `list()`의 형태가 바뀐다. 각 arrangement의 `versions` 배열에서 head 버전만 `pages`를 포함하고, 나머지는 `pages`가 없는 요약 `{id, sequence, savedAt?, entry 메타}`이며 `summary:true` 표시를 단다. IPC 이름은 `version`이다(preload `names`에 추가).
- Produces: `normalizeTitle`이 제로폭 문자(`​-‍﻿`)를 제거하고 NFKC를 적용한다. 폴더 이름도 같은 키로 중복을 판정한다.

- [x] **Step 1: 실패 테스트** (`tests/store.test.mjs`)
  - `악보집에서 가져온 새 원본은 수록곡을 지우고 초안을 비우면 회수된다`: putAsset(모드 song) → saveDraft(수록곡 있음) → saveDraft(빈 문서) → recoverImports 뒤 `assets` 행 수가 0이다.
  - `저장한 악보집이 참조하는 원본은 회수하지 않는다`: 위 흐름에서 saveService 뒤에는 1이다.
  - `백업 검증은 예상 밖 트리거·뷰·인덱스 누락을 거절한다`: 백업 파일에 `CREATE TRIGGER x AFTER INSERT ON versions BEGIN SELECT 1; END`를 추가하면 `Store.restoreTo`가 `'라이브러리 구조가 예상과 다릅니다.'`로 실패한다. 인덱스 `preferred_per_song`을 DROP해도 같다.
  - `같은 내용으로 현재 버전을 업데이트하면 새 버전을 만들지 않는다`: saveArrangement로 첫 버전을 등록한 뒤 같은 문서로 saveVersion을 3번 실행해도 그 arrangement의 버전 수는 1이다. 내용을 바꾼 saveVersion 뒤에는 2다.
  - `곡명 비교는 제로폭 문자와 전각 문자를 무시한다`: `'주​님'`은 `'주님'`, `'ＡＢＣ'`는 `'ABC'`와 같은 곡으로 판정한다.
  - `NFD 폴더명은 NFC 폴더와 중복이다`: createFolder가 `'같은 이름의 폴더가 있습니다.'`류의 기존 오류를 낸다.
  - `문서 필드 타입을 검증한다`: `date:12345`, `title:{}`, 텍스트 항목 `text:{a:1}`, `date:'2026-13-01x'`가 저장 시 거절된다.
  - `구버전 라이브러리를 열면 이관 전 사본을 남긴다`: 형식 3 DB를 열면 같은 폴더에 `*.pre-v4-*.sqlite`가 생기고, 이 파일의 `user_version`은 3이다.
  - `list는 이력 버전의 페이지를 포함하지 않고 version(id)로 조회한다`
- [x] **Step 2:** 실패를 확인한다.
- [x] **Step 3:** 구현한다.
  - 원본 회수: `putAsset`이 새로 만든 원본을 항상 `retired_score_assets`에 넣는다. `recoverImports`에서 보류가 없고 참조도 없는 원본을 일괄 회수한다.
  - 회수 성능: 트랜잭션마다 참조 집합을 한 번 계산하는 헬퍼(`#referencedAssets()`)를 만들어 `emptyTrash`와 일괄 회수에서 재사용한다.
  - 스키마 대조: 버전별 기대 `sqlite_schema` 목록(type, name)을 정의하고 정확히 일치하는지 확인한다. 기대 목록은 새 DB를 만들어 얻은 값과 대조하는 테스트로 고정한다.
  - 버전 업데이트: head 문서와 새 문서에서 `versionId`(및 저장 시마다 바뀌는 식별 필드)를 뺀 정규화 비교가 같으면 head를 그대로 반환한다. digest 직접 비교는 `versionId`가 달라 항상 다르므로 쓰지 않는다.
  - 스키마 대조 범위: 기대 목록의 테이블은 정확히 일치해야 한다. `IF NOT EXISTS`로 붙는 `pending_imports`와 그 인덱스는 있어도 되고 없어도 된다. 트리거·뷰와 목록에 없는 객체는 거절한다.
  - `version` IPC는 `app/preload.cjs`의 `names`와 `app/main.mjs:46`의 protect 목록 양쪽에 추가한다. 요약 버전에는 `pageCount`를 포함한다(`library.mjs:488-494` 이력의 쪽수 표시가 사용한다).
  - NFKC 정규화를 적용하면 시작 시 `#distinguishSongTitles`가 기존 곡명 일부에 `(2)`를 붙일 수 있다. 이 동작을 테스트로 고정하고 README의 같은 이름 규칙 문단에 전각·제로폭 문자도 같은 이름으로 본다고 적는다.
  - 0.1.0 데이터의 기존 고아 원본: `recoverImports`의 일괄 회수는 회수 후보 표시가 없는 원본도 참조가 없으면 회수한다(참조 검사는 `#collectRetiredAsset`과 같은 조건). 테스트로 고정한다.
  - 이관 사본: 이관 직전에 `VACUUM INTO`로 사본을 만든다.
  - `list()`는 위 Interfaces의 형태로 반환한다. UI 소비처(`ui/library.mjs`의 이력·복원 화면 등)에서 `summary:true`인 버전의 본문이 필요하면 `api.version(id)`로 조회하도록 바꾼다.
- [x] **Step 4:** `npm test`, `node tests/windows-library.mjs`, `node tests/windows-version-switch.mjs`를 실행한다.
- [x] **Step 5:** 커밋을 둘로 나눈다. `fix(database): 고아 원본 회수와 백업 스키마 검증 강화`, `perf(database): 라이브러리 목록에서 이력 버전 본문 제외`

### Task 6: 무거운 작업을 워커로 이동하고 진행 표시

**Files:** 새 `app/worker.mjs`, `app/main.mjs`, `app/pdf.mjs`, `domain/store.mjs`(`validateFile` export), `ui/shell.mjs`, 새 `tests/worker.test.mjs`

**Interfaces:**
- Produces: `runWorker(task: 'exportPdf'|'backup'|'restore', payload): Promise<result>`(main 내부)
  - `exportPdf`: payload `{pages, assets: Record<id,{bytes,mime}>, marginMm}`, 결과 `{bytes}`(Task 7이 `missingGlyphs`를 추가). 워커는 쪽마다 진행 메시지 `{done, total}`을 보내고, 메인은 이를 `folio:progress` 이벤트(`{task, done, total}`)로 렌더러에 전달한다. 렌더러는 "PDF 만드는 중… done / total쪽"으로 표시한다(설계 문서 "화면 설계" 2번).
  - `backup`: payload `{dbPath, stage}`. 워커가 별도 `DatabaseSync` 읽기 연결로 `VACUUM INTO`와 `validateFile`을 수행한다.
  - `restore`: payload `{backupPath, next}`. 워커가 `Store.restoreTo`를 실행한다.
- Produces: 렌더러 `withBusy(command: string, label: string, action)`. 실행 중 해당 메뉴·버튼을 `disabled`로 두고 상태 영역에 `label`(예: "PDF 만드는 중…", "백업 중…", "백업 확인 중…")을 표시한다.

- [x] **Step 1: 실패 테스트** `tests/worker.test.mjs`
  - `PDF 내보내기 워커는 같은 원본 PDF를 한 번만 연다`: `app/pdf.mjs`의 `exportPdf`에 계측 가능한 `openPdf` 주입점을 두고, 같은 asset을 쓰는 주석 페이지 5개에서 호출 수가 1이다.
  - `백업 워커는 VACUUM INTO 결과를 검증한 뒤 이름을 바꾼다`: 손상 DB를 지정하면 대상 파일이 생기지 않는다.
  - `exportPdf 실패 시 임시 파일을 남기지 않는다`
- [x] **Step 2:** 실패를 확인한다.
- [x] **Step 3:** 구현한다.
  - `pdf.mjs`는 asset id별로 pdfjs 문서를 캐시하고 끝날 때 `destroy`한다.
  - `main.mjs`의 `exportPdf`·`backup`·`restore` 핸들러는 워커를 사용한다. 진행 중인 작업이 있으면 같은 작업을 `'이미 진행 중인 작업이 있습니다.'`로 거절한다.
  - 앱 종료 시 워커를 `terminate`한다. `terminate`하면 워커의 finally가 실행되지 않으므로 stage·임시 파일은 메인이 지운다.
  - 원본 버퍼는 `transferList`로 넘긴다. 백업 워커의 `DatabaseSync`에는 `timeout`(5000ms)을 지정한다. 읽기 전용 연결에서 WAL 상태로 `VACUUM INTO`가 되는지 테스트로 확인한다. 안 되면 일반 연결을 쓴다.
  - 패키지 확인: 구현 직후 `npm run dist -- --publish never`로 빌드하고, 압축을 푼 앱에서 asar 안의 워커 ESM 로드, pdfjs, 글꼴 `readFile`이 되는지 내보내기 한 번으로 확인한다. 필요하면 `asarUnpack`을 설정한다.
  - 응답성 측정: 200쪽 PDF를 내보내는 동안 렌더러에서 `api.location()` 왕복 시간을 측정하고, 200ms 미만인지 GUI 스크립트에 단언한다.
  - 셸의 내보내기·백업·복원은 `withBusy`를 사용한다.
- [x] **Step 4:** `npm test`, `node tests/windows-flow.mjs`(내보내기·백업·복원 포함)를 실행한다. GUI 스크립트에 "내보내기 중 `#status`가 'PDF 만드는 중…'이고 파일 메뉴의 PDF 내보내기가 disabled" 단언을 추가한다.
- [x] **Step 5:** 커밋 `perf(pdf): PDF 내보내기와 백업을 워커로 옮기고 진행 상태 표시`

### Task 7: PDF 누락 글자 처리

**Files:** `app/pdf.mjs`, `ui/shell.mjs`, `tests/graphics.test.mjs`

- [x] **Step 1: 실패 테스트** (`tests/graphics.test.mjs`)
  - `PDF 출력은 글꼴에 없는 글자와 위치를 보고한다`: 2페이지(0부터 1)의 텍스트 `'CΔ7 ✓'`를 내보내면 `missingGlyphs`는 `[{char:'✓', code:'U+2713', pages:[{index:1, entryId}]}]`이다. Δ는 ∆로 대체되므로 빠진다. 같은 글자가 여러 페이지에 있으면 pages에 모두 들어간다. 이모지처럼 서로게이트 쌍인 글자는 코드 포인트 하나로 센다.
  - `Δ는 ∆로 대체되어 PDF 텍스트에 포함된다`: 출력을 pdfjs로 텍스트 추출하면 `'C∆7'`이 있다.
- [x] **Step 2:** 실패를 확인한다.
- [x] **Step 3:** 구현한다. 먼저 세 Nanum 글꼴에 U+2206이 있는지 확인하고, 없으면 대체 표에서 뺀다. 대체는 `widthOfTextAtSize` 측정 전에 적용한다. 그리기 직전에 `font.hasGlyphForCodePoint`로 확인하고, 대체 표 `{'Δ':'∆'}`를 적용한다. 대체 후에도 없는 글자는 중복 없이 모아 반환한다. 셸은 `missingGlyphs`가 있으면 설계 문서 "화면 설계" 7번의 대화상자를 띄운다. 위치는 "N페이지 · 곡명"(곡명은 entryId로 찾고, 없으면 "표지")으로 표시하고, 누르면 대화상자를 닫고 그 페이지를 연다. 메인의 `exportPdf` IPC는 `{saved:true, missingGlyphs}` 또는 `false`(취소)를 반환한다.
- [x] **Step 4:** `npm test`를 실행한다.
- [x] **Step 5:** 커밋 `fix(pdf): 글꼴에 없는 글자를 대체하거나 내보내기 후 알림`

### Task 8: 연결 마킹 변형과 자르기

**Files:** `domain/geometry.mjs:48-56`, `ui/scene.mjs:265`, `app/pdf.mjs:325-327`, `tests/editor.test.mjs`, `tests/graphics.test.mjs`, `tests/editor-ui.test.mjs:384-398`

**호환 설계(설계 리뷰 B1 반영):** 연결 마킹의 x·y는 anchor 기준 상대 좌표다. 저장된 마킹의 해석을 바꾸면 기존 문서가 어긋나므로 표시 플래그를 쓴다.
- 새로 그리는 연결 가림(`mask`)·형광펜(`highlight`, 실제 이름은 `geometry.mjs:92` 확인)에는 `scoreSpace:true`를 저장한다.
- 플래그가 없는 기존 항목은 기존 균일 행렬을 유지해 화면과 PDF가 바뀌지 않는다.
- 악보의 크기·자르기·회전을 바꾸는 편집을 적용하기 직전에, 그 악보에 연결된 플래그 없는 가림·형광펜을 현재 페이지 위치가 같도록 scoreSpace 좌표로 변환한다. 같은 실행 취소 단계에 포함한다. 두 행렬 모두 악보 축에 정렬된 아핀 변환이므로 사각형과 점의 변환은 정확하다.

**Interfaces:**
- Produces: `itemMatrix(score, item)`. `item.scoreSpace`이면 `m=scoreMatrix(score)`에서 `[m0,m1,m2,m3,…transformPoint(m,anchor)]`를 반환하고, 아니면 기존 동작을 유지한다.
- Produces: `itemCrop(score, item)`. `scoreSpace` 항목은 `{x:crop.x-anchor.x, y:crop.y-anchor.y, w:crop.w, h:crop.h}`를 원본 단위로 반환한다. `kind==='text'`는 `null`을 반환한다(`part` 예외와 같다).
- Produces: `toScoreSpace(score, item): item`(geometry). 기존 항목을 같은 페이지 위치의 scoreSpace 좌표로 변환한다.

- [x] **Step 1: 실패 테스트** (`tests/editor.test.mjs`)
  - `scoreSpace 가림은 악보의 비균등 확대를 따라 원본 영역을 덮는다`: 악보 h를 2배로 하면 가림 네 모서리의 원본 좌표 역변환이 변형 전과 같다(오차 1e-6).
  - `90도 회전한 악보에서도 scoreSpace 가림이 원본 영역을 덮는다`
  - `플래그 없는 기존 연결 가림의 페이지 좌표는 바뀌지 않는다`: 균일·비균등 악보 모두에서 변경 전후 페이지 좌표가 같다.
  - `toScoreSpace는 페이지 위치를 보존한다`: 비균등 악보의 기존 가림·형광펜 점의 페이지 좌표가 변환 전후 같다.
  - `연결된 텍스트는 자르기 경계로 잘리지 않는다`: `itemCrop(score,{kind:'text',anchor})`가 `null`이다.
  - `글자·도장은 비균등 확대에도 균일 배율을 유지한다`(기존 동작 고정)
  - (`tests/graphics.test.mjs`) `PDF에서 늘린 악보의 scoreSpace 가림이 원본 영역을 덮는다`: 원본의 검은 사각형 위에 가림을 그린 뒤 악보를 세로로 2배 늘리고 PDF를 만든다. 렌더링한 영역에 검은 화소가 없다.
- [x] **Step 2:** `tests/editor-ui.test.mjs:384-398`의 가림 비율 단언을 바꾼다. 새 내용은 "새로 그린 가림은 악보를 세로로 늘리면 높이가 악보 높이 비율만큼 늘어난다"이다. 화살표 기호는 계속 비율을 유지하는지 확인한다. 악보 크기 조절을 실행 취소하면 변환 전 상태로 돌아오는지도 확인한다.
- [x] **Step 3:** 실패를 확인한 뒤 구현한다. PDF 출력은 같은 도메인 함수를 사용하는지 확인한다. 형광펜 선 굵기는 비등방 배율에서 굵기가 달라질 수 있음을 수용한다(결정 기록).
- [x] **Step 4:** `npm test`와 `node tests/windows-viewport.mjs`를 실행한다.
- [x] **Step 5:** 커밋 `fix(editor): 연결 가림이 악보 변형을 따라 원본 영역을 덮도록 수정`

### Task 9: 편집기 조작 보완

**Files:** `ui/editor.mjs`, `ui/scene.mjs`, `ui/editor.css`, `domain/editor.mjs`, `tests/editor-ui.test.mjs`, `tests/editor.test.mjs`

- [x] **Step 1: 실패 테스트** (`tests/editor-ui.test.mjs`의 하네스 사용)
  - `Backspace는 선택한 객체를 삭제한다`(텍스트 입력 중에는 글자만 지운다)
  - `방향키는 선택 객체를 1pt, Shift+방향키는 10pt 이동하고 한 번에 실행 취소된다`. 연속 키 입력은 키를 뗄 때까지 한 단계로 묶는다. 이동 범위는 여백 제한을 따른다.
  - `Ctrl+A는 현재 페이지의 모든 객체를 선택한다`
  - `붙여넣기를 반복하면 오프셋이 누적된다`: 3번 붙여넣으면 x가 +9, +18, +27이다.
  - `파트 도장은 6px 이하로 움직인 클릭에도 찍힌다`
  - `텍스트 입력 중 다른 객체를 클릭하면 입력을 확정하고 그 객체를 선택한다`
  - `얇은 슬래시를 4px 떨어진 곳에서 클릭해도 지우개가 지운다`: 화면에 표시되는 굵기와 별개로 판정 폭을 화면 기준 10px로 둔다.
  - `여러 마킹을 선택하고 색을 바꾸면 모두 바뀌고 한 번에 실행 취소된다`
  - `다시 실행이 실패하면 다시 실행 버튼이 비활성화된다`(`domain/editor.mjs:329-331`)
- [x] **Step 2:** 실패를 확인한다.
- [x] **Step 3:** 구현한다.
  - 판정 영역: `scene.mjs`의 선형 마킹에 투명 stroke 복제본을 넣는다(`stroke-width: 10/zoom`, `pointer-events: stroke`, `data-id` 동일). PDF 출력에서는 제외한다.
  - 다중 선택 속성 편집: `modelMark`를 선택 목록으로 일반화한다. 같은 종류가 아닌 속성은 공통 속성(색·투명도)만 표시한다.
  - 회전한 악보의 핸들 커서: 각도에 맞춰 45° 단위로 회전한 커서 클래스를 쓴다(`editor.css:293-296`).
- [x] **Step 4:** `npm test`, `node tests/windows-arrow-input.mjs`, `node tests/windows-parts.mjs`를 실행한다.
- [x] **Step 5:** 커밋 `feat(editor): 키보드 이동·전체 선택·다중 속성 편집 등 조작 보완`

### Task 10: 확대 렌더링과 한글 입력

**Files:** `ui/editor.mjs:1043-1046,476,1198-1202`, `ui/scene.mjs:151-184,258`, `ui/arrow-input.mjs:212-235`, `tests/graphics-ui.test.mjs`, `tests/editor-ui.test.mjs`

- [x] **Step 1: 실패 테스트**
  - `Ctrl+휠 확대는 deltaY에 비례한다`: deltaY 10을 10번 보낸 결과가 deltaY 100을 1번 보낸 결과와 같은 배율이다(±1%). 연속 이벤트는 프레임당 한 번만 repaint한다(repaint 횟수 계측).
  - `같은 래스터 배율은 다시 렌더링하지 않는다`: 상한에 걸린 두 배율 요청에 `getDocument` 호출이 1회다.
  - `devicePixelRatio가 바뀌면 다시 렌더링한다`: `matchMedia` change 이벤트를 강제로 보낸다.
  - `조합 중 입력된 '-' 뒤 '>'도 →로 바뀐다`: 텍스트 상자에서 `keydown(keyCode 229, isComposing)`, `input(insertText '-')`, `>` 입력 순서로 시뮬레이션하면 `'후렴→'`이 된다.
- [x] **Step 2:** 실패를 확인한다.
- [x] **Step 3:** 구현한다.
  - 배율: `factor=Math.exp(-deltaY*0.0015)`
  - repaint: `requestAnimationFrame`으로 묶는다.
  - 캐시 키: 상한을 적용한 `rasterScale`을 쓴다. 이미지는 키에서 scale을 빼고 `URL.createObjectURL`을 쓴다. 캐시에서 빠질 때 `revokeObjectURL`한다.
  - DPI: `matchMedia(\`(resolution: ${devicePixelRatio}dppx)\`)`를 다시 등록하는 루프를 둔다.
  - `arrow-input`: dash 기록을 input 이벤트(`inputType==='insertText' && data==='-'`)만으로 판정한다.
- [x] **Step 4:** `npm test`, `node tests/windows-arrow-input.mjs`를 실행한다.
- [x] **Step 5:** 커밋 `perf(editor): 확대 렌더링 묶음 처리와 한글 조합 뒤 화살표 변환 수정`

### Task 11: 조옮김 표기

**Files:** `domain/chords.mjs`, `tests/chords.test.mjs`

**Interfaces:**
- Produces: `transpose(source, from, to)`의 반환 형식은 기존과 같다. 새 export `keyModeMismatch(from: string, to: string): boolean`을 추가한다.

- [x] **Step 1: 실패 테스트**
  - C→C♯: `transpose('F# D#m','C','C#')`는 `'G Fm'`이다(이중 올림표는 자연음·단일 변화표로 단순화). 실제 결과 규칙: ♯♯은 한 음 위 자연음, E♯→F, B♯→C, C♭→B, F♭→E.
  - E→C♯: `G#m`은 `Fm`이다.
  - `A7(b9,#11)/C#`를 C에서 C로 옮기면 `'A7(♭9,♯11)/C♯'`이다(텐션 기호 통일). 기존 테스트 19행의 기대값도 이 형식으로 바꾼다.
  - `Cm(maj7)`은 D로 옮기면 `Dm(maj7)`이다.
  - `keyModeMismatch('Am','C')`는 true, `keyModeMismatch('C','D')`는 false다.
  - 해석할 수 없는 입력은 기존처럼 오류를 낸다.
- [x] **Step 2:** 실패를 확인한다.
- [x] **Step 3:** 구현한다. PRD 6절 예시(`C G/B Am F` → D: `D A/C♯ Bm G`, F: `F C/E Dm B♭`)가 계속 통과해야 한다.
- [x] **Step 4:** `node --test tests/chords.test.mjs`
- [x] **Step 5:** 커밋 `fix(transpose): 조옮김 결과의 이중 변화표 단순화와 표기 통일`

### Task 12: Figma 화면 설계

**Files:** Figma 파일 `1n0rrplDiwF1KYhuSpvIGq`에 새 페이지 "0.2 개선"을 만든다. 기존 디자인 시스템 페이지의 컴포넌트·변수를 재사용한다. `docs/DESIGN.md`에 링크와 규칙을 추가한다.

- [x] **Step 1:** 기존 파일의 디자인 시스템(node 3-46)과 화면(node 2-90)을 조회해 토큰·컴포넌트를 확인한다.
- [x] **Step 2:** 다음 프레임을 밝은·어두운 테마로 만든다.
  1. 확인 대화상자(위험 동작): 제목, 결과 설명, [취소](초점) [동작 이름](위험 색)
  2. 상태 영역의 되돌리기 알림: "「곡명」을 악보집에서 제거했습니다 · 되돌리기"와 진행 중 상태 "PDF 만드는 중…"
  3. 곡 추가 창의 연속 추가: 추가 후 "3곡 추가됨" 표시, [완료]
  4. 곡 설정 창 재구성: [취소] [악보집에 적용(기본)]과 접이식 "라이브러리에도 저장" 영역의 세 동작
  5. 폴더 행의 더보기(⋯) 버튼과 통일된 더보기 아이콘
  6. 페이지 관리 창의 "빈 페이지 추가"
  7. PDF 누락 글자 경고 대화상자
  8. 조옮김 계산기의 장·단조 불일치 경고와 창 안 오류 표시
- [x] **Step 3:** 독립 디자인 리뷰 서브 에이전트가 스크린샷으로 DESIGN.md 규칙(토큰, 높이, 모서리, 포커스, 대비)과 비교하고, 지적을 반영한다. (진행: 프레임 생성과 리뷰 완료. 리뷰 반영은 설계 문서 "화면 설계" 절에 글로 확정했고, Figma 갱신은 MCP 호출 한도로 보류했다.)
- [x] **Step 4:** `docs/DESIGN.md`에 "확인 대화상자·되돌리기 알림·더보기 아이콘" 규칙과 Figma 링크를 추가하고 커밋한다. `docs(design): 확인·되돌리기·연속 추가 화면 규칙 추가`

### Task 13: 되돌릴 수 없는 작업 보호

**Files:** `ui/controls.mjs`, `ui/shell.mjs`, `ui/library.mjs`, `ui/songbooks.mjs`, `ui/entry-list.mjs`, `ui/page-list.mjs`, `ui/workspace.mjs`, `ui/style.css`·`ui/workflow.css`, 새 `tests/windows-safety.mjs`

**Interfaces:**
- Produces (`ui/controls.mjs`):
  - `confirmDialog({title, message, confirm: string, danger?: boolean}): Promise<boolean>`
  - `undoNotice(message: string, onUndo: () => Promise<void>, {timeout=10000}): void`, `hasUndoNotice(): boolean`, `runUndoNotice(): Promise<boolean>`. `#status`와 별도인 `#undo-notice` 자리에 메시지와 [되돌리기] 버튼을 둔다. 일반 상태 메시지로는 사라지지 않고, 새 되돌리기 알림이나 시간 초과로만 교체·제거된다. 포인터나 초점이 있으면 타이머가 멈춘다. 셸의 전역 Ctrl+Z는 편집기·페이지 목록·곡 목록이 처리하지 않는 위치(악보집 목록, 라이브러리 등)에서 `hasUndoNotice()`이면 `runUndoNotice()`를 호출한다(설계 문서 "화면 설계" 2번).
  - 채운 Danger 버튼: `ui/style.css`에 `--danger`·`--danger-ink` 토큰과 `button.danger-fill`(hover 포함)을 추가한다(설계 문서 "화면 설계" 1번).
  - `createContextMenu(anchor, items: {label, action, disabled?}[], {returnFocus}): void`. 기존 5곳(`library.mjs:280-318`, `songbooks.mjs:111-145`, `entry-list.mjs:61-89`, `page-list.mjs:29-110`, `workspace.mjs:183-229`)의 위치 계산·방향키·Esc·Tab 처리를 하나로 묶는다. Tab은 메뉴를 닫고 호출 위치로 돌아간다.
  - `moreIcon(): SVGElement`(더보기 아이콘 통일)

- [x] **Step 1: 실패 GUI 테스트** `tests/windows-safety.mjs`
  - 악보집 삭제: 앱 대화상자의 [삭제] 버튼으로 진행하고, 상태 영역의 [되돌리기]를 누르면 목록에 다시 나타나며 열었을 때 페이지 수가 같다.
  - 곡 제거: 상태 영역에 "「곡」을 악보집에서 제거했습니다"와 [되돌리기]가 보이고, 누르면 복구된다.
  - 버전 교체: 마킹이 있는 곡의 버전을 바꾸면 "현재 버전의 마킹과 수정이 사라집니다" 확인이 뜬다. 교체 후 Ctrl+Z 또는 [되돌리기]로 이전 버전과 마킹이 복구된다.
  - 라이브러리 악보 편집 창: 변경 후 취소나 Esc를 누르면 "변경 사항을 버릴까요?" 확인이 뜬다.
  - 복원: 변경이 있는 악보집을 연 상태에서 복원하면 저장·저장 안 함·취소를 먼저 묻는다.
  - 휴지통 비우기와 영구 삭제: 네이티브 대화상자 없이 앱 대화상자를 쓴다(`page.on('dialog')`가 호출되지 않는다).
  - 컨텍스트 메뉴: 5곳 모두 Shift+F10으로 열리고 Esc로 닫히면 초점이 돌아온다.
- [x] **Step 2:** 실패를 확인한다.
- [x] **Step 3:** 구현한다.
  - 악보집 삭제 되돌리기(설계 리뷰 B2): `pending_imports.token`은 기본 키다. 보류 토큰은 원본마다 `'undo-book:'+bookId+':'+assetId`로 쓰고 해제도 원본마다 한다. 보류 대상은 `entries[].assetId`뿐 아니라 페이지의 모든 score 항목 원본이다(`documentAssets` 재사용). 삭제 대상이 열린 문서이고 dirty면, 삭제 전에 저장 여부를 먼저 묻는다(`canReplace`). 따라서 되돌리기는 저장본만 복구한다. 되돌리기 시점에 폴더가 사라졌으면 `folderId`를 null로 바꿔 저장한다. 위 방식으로 삭제 전에 문서 스냅샷과 원본 id를 확보하고 각 원본을 보류한다. 되돌리기는 `saveService(snapshot)` 뒤 `cancelImport` 토큰을 정리하고, 시간 초과 시 `cancelImport`로 보류를 푼다. 앱이 종료되면 다음 실행의 `recoverImports`가 정리하는지 `tests/store.test.mjs`에 단위 테스트를 추가한다.
  - 버전 교체 되돌리기: 기존 `entryDeletion` 패턴처럼 교체 전 doc 스냅샷을 문서 수준 되돌리기에 넣는다.
  - 복원 전에 `canReplace()`를 호출한다.
  - 설계 문서 "화면 설계" 1·2·5번의 문구와 규칙을 따른다. 버전 교체 확인은 마킹 등 수정이 있는 곡에서만 띄운다.
- [x] **Step 4:** 새 스크립트와 `windows-songbooks.mjs`, `windows-library.mjs`, `windows-version-switch.mjs`, `windows-page-actions.mjs`를 실행한다.
- [x] **Step 5:** 커밋을 둘로 나눈다. `refactor(ui): 컨텍스트 메뉴와 확인 대화상자를 공용 컨트롤로 통합`, `feat(ui): 삭제·교체·복원 작업에 확인과 되돌리기 제공`

### Task 14: 작업 흐름 개선

**Files:** `ui/song-picker.mjs`, `ui/version-settings.mjs`, `ui/entry-list.mjs:31,35`, `ui/shell.mjs`(계산기·상태·페이지 관리), `ui/songbooks.mjs`(폴더 ⋯), `ui/index.html`(도구 메뉴), 새 `tests/windows-workflow-flow.mjs`

- [x] **Step 1: 실패 GUI 테스트**
  - 곡 추가 창: 서로 다른 곡 2개를 추가하면 창이 열려 있고 "2곡 추가됨"이 보인다. [완료]로 닫으면 곡 순서에 2곡이 있다. 같은 버전을 두 번 추가하면 "2곡 추가됨"이다.
  - 곡 설정 창: 기본 버튼은 "악보집에 적용"이다. "라이브러리에도 저장"을 펼쳐야 세 저장 명령이 보인다. 이름을 바꾸고 [취소]를 누르면 "변경 사항을 버릴까요?"가 뜬다.
  - 곡 이름 F2 편집 중 다른 곳을 클릭하면 새 이름이 적용된다. Esc만 취소한다.
  - 조옮김 계산기: 잘못된 입력의 오류가 창 안(`role=alert`)에 보인다. 시작 키 Am과 목표 키 C를 고르면 "장조와 단조가 다릅니다. 같은 종류의 키를 고르세요."가 보인다.
  - 상태 영역: 오류 메시지가 표시된 뒤 초안 자동 저장이 일어나도 오류 문구가 유지된다(다음 사용자 동작까지).
  - 빈 페이지 추가: 페이지 관리 창과 도구 메뉴에서 실행할 수 있다.
  - 폴더 행의 ⋯ 버튼으로 이름 변경·삭제 메뉴가 열린다.
- [x] **Step 2:** 실패를 확인한다.
- [x] **Step 3:** 설계 문서 "화면 설계" 3·4·5·6·8번을 따라 구현한다. 곡 설정 창의 취소 확인 문구는 4번, 조옮김 경고 문구와 결과 비우기 규칙은 8번을 따른다. 그 밖에 다음을 정리한다.
  - `withDialogSave`(`version-settings.mjs:37`)와 `saveFolderChange`(`songbooks.mjs:35`)의 중복을 하나로 합친다.
  - `version-settings.mjs:123`의 이름 대체값은 `versionName`을 재사용한다.
- [x] **Step 4:** 새 스크립트와 `windows-workflow-dialogs.mjs`, `windows-songbooks.mjs`, `windows-page-actions.mjs`를 실행한다.
- [x] **Step 5:** 커밋 `feat(ui): 곡 연속 추가와 곡 설정 단순화 등 작업 흐름 개선`

### Task 15: 디자인 토큰 정리

**Files:** `ui/style.css`, `ui/workspace.css`, `ui/service.css`, `ui/workflow.css`, `ui/library.css`, `ui/songbooks.css`

- [x] **Step 1:** 다음을 정리한다.
  - `style.css:62,86,149`의 7·5·12px 모서리와 `workspace.css:2-5`의 재정의를 하나로 합친다. 토큰은 4px(컨트롤)과 8px(대화상자)이다.
  - `service.css:28` 메뉴 모서리를 4px로 바꾼다.
  - `workflow.css:82`의 `#fff`를 `var(--sheet)`로 바꾼다.
  - 사용하지 않는 `.thumb-wrap`을 삭제한다.
  - 하드코딩 색은 `grep -nE '#[0-9a-fA-F]{3,6}' ui/*.css`로 찾아 변수로 바꾼다. 변수 정의는 예외다.
- [x] **Step 2:** `node tests/windows-ux-redesign.mjs`, `node tests/windows-viewport.mjs`를 실행하고, 밝은·어두운 테마의 라이브러리·편집기 스크린샷을 비교한다.
- [x] **Step 3:** 커밋 `style(ui): 모서리와 색을 디자인 토큰으로 정리`

### Task 16: 릴리스 워크플로와 CI

**Files:** `.github/workflows/windows-release.yml`, `scripts/release-draft.mjs`, `tests/release-draft.test.mjs`, 새 `.github/workflows/ci.yml`

- [x] **Step 1: 실패 테스트**
  - `이미 공개한 릴리스는 건너뛰고 성공으로 끝난다`: `release-draft.mjs`가 published 상태를 만나면 `{skipped:true}`를 반환하고 오류를 내지 않는다.
  - `릴리스가 없으면 gh 종료 코드로 판정한다`: 오류 문자열을 비교하지 않는다. `gh release view --json`의 종료 코드와 stderr 패턴 대신 `gh api repos/{o}/{r}/releases/tags/{tag}`의 HTTP 404를 판정한다.
- [x] **Step 2:** 구현하고 `npm test`를 실행한다.
- [x] **Step 3:** `ci.yml`을 추가한다. push(모든 브랜치)와 pull_request에서 `windows-2025`, Node `26.13.0`, `npm ci`, `node --test --test-concurrency=1 tests/*.test.mjs`, `npm run lint`(Task 17)를 실행한다. 권한은 `contents: read`이고 액션은 기존 워크플로처럼 SHA로 고정한다.
- [x] **Step 4:** 커밋 `ci: 일반 커밋 검증 워크플로 추가와 공개 릴리스 재실행 처리`

### Task 17: 린트 도입

**Files:** `package.json`(devDependency `eslint`, `@eslint/js`, `globals`, script `"lint": "eslint ."`), 새 `eslint.config.mjs`, `docs/decisions/first-release.md`(결정 기록 추가)

- [x] **Step 1:** `npm install --save-dev --save-exact eslint @eslint/js globals`를 실행한다. 설정은 `js.configs.recommended`이고, 환경은 `ui/`가 browser, `app/`·`scripts/`·`tests/`·`domain/`이 node다. 서식 규칙은 넣지 않는다. `dist/`, `node_modules/`는 무시한다.
- [x] **Step 2:** `npm run lint`를 실행해 결함을 수정한다. 실제 결함(미사용 변수·미정의 참조·도달 불가 코드)만 고치고 규칙을 끄는 주석은 근거가 있을 때만 쓴다.
- [x] **Step 3:** 기술 결정 기록에 린트 도입과 코드 서명 보류(유료 인증서, 사용자 결정 필요)를 추가한다.
- [x] **Step 4:** `npm run lint`와 `npm test`를 실행한다.
- [x] **Step 5:** 커밋 `chore: ESLint 권장 규칙 도입과 발견된 결함 수정`

### Task 19: 색상 팔레트 선택 표시

설계 문서 "화면 설계" 9번을 구현한다(2026-12-04 사용자 요청으로 추가, Task 6 다음에 실행).

**Files:** `ui/color-palette.mjs`, `ui/editor-icons.mjs`, `ui/editor.css`, `tests/editor-ui.test.mjs`

**Interfaces:**
- Produces: `ui/color-palette.mjs`의 export `swatchInk(hex: string): '#111111'|'#ffffff'`(상대 휘도 > 0.4이면 `'#111111'`). `paintSwatch`가 `--swatch-ink`를 함께 설정한다.
- Produces: `editorIcon('swatch-check')`(경로 `M6.5 12.5l3.5 3.5 7.5-8`). 편집기 기호 메뉴의 `'check'`는 바꾸지 않는다.

- [x] **Step 1: 실패 테스트** `tests/editor-ui.test.mjs`의 빠른 색상 시나리오에 추가한다.
  - 선택된 "노랑" 칩의 체크 색은 `rgb(17, 17, 17)`, "검정"을 선택하면 `rgb(255, 255, 255)`이다.
  - 체크의 배경은 투명(`rgba(0, 0, 0, 0)`)이다.
  - 체크 상자의 중심과 칩 상자의 중심 차이가 가로·세로 0.5px 이하다(장치 배율 1.25).
  - 선택된 칩의 `box-shadow`에 `--accent` 색이 들어 있고, 선택되지 않은 칩에는 없다.
  - 색상표에서도 선택 칸에 같은 규칙이 적용된다.
- [x] **Step 2:** `node --test tests/editor-ui.test.mjs`로 실패를 확인한다.
- [x] **Step 3:** 구현한다. 값은 설계 문서 9번을 그대로 쓴다. 강제 색 모드에서 칩 색이 유지되는 기존 단언은 계속 통과해야 한다.
- [x] **Step 4:** `npm test`를 실행하고, 밝은·어두운 테마의 편집기 옵션 막대(형광펜·펜·텍스트)와 열린 색상표를 125% 배율로 캡처해 보고서에 첨부한다.
- [x] **Step 5:** 커밋 `style(editor): 색상 팔레트 선택 표시를 색 위 체크와 강조 링으로 개선`

### Task 20: 첫 화면 로드가 대체될 때 시작 오류로 종료하지 않기

2026-12-04 사용자 보고("ScoreFolio 시작 오류: ERR_FAILED (-2) loading 'scorefolio://local/ui/index.html'"이 테스트 중 반복)로 추가했다. 원인: `app/main.mjs`의 `start()`가 마지막에 `await windowRef.loadURL(...)`을 기다리고, 그 거부가 `whenReady().then(start).catch`로 가서 `dialog.showErrorBox`(메인 스레드를 막는 모달)와 `app.quit()`을 실행한다. 첫 로드가 끝나기 전에 다시 읽기(Playwright `reload`, 렌더러 `location.reload()` — 시작 실패 화면의 [다시 시도]·[백업에서 복원]도 같은 경로)가 일어나면 첫 로드가 `ERR_ABORTED (-3)` 또는 `ERR_FAILED (-2)`로 거부되어, 새 탐색이 화면을 정상으로 띄웠는데도 시작 오류를 띄우고 종료한다(컨트롤러 재현 3/3).

**Files:** `app/main.mjs`, 새 `tests/windows-startup-load.mjs`

- [x] **Step 1: 실패 GUI 테스트** `tests/windows-startup-load.mjs`(env에 `SCOREFOLIO_DATA_DIR` 임시 폴더, `SCOREFOLIO_TEST_ALLOW_QUIT:'1'`).
  - 시작 직후 `app.evaluate`로 `dialog.showErrorBox`를 기록용 함수로 바꾼다(실제 모달을 띄우지 않음).
  - (a) `firstWindow()` 직후 `webContents.isLoading()`이 참인 동안 `win.evaluate(()=>location.reload())`를 호출해도 앱이 살아 있고 `#status`가 "준비됨"이 되며 기록된 시작 오류가 없다.
  - (b) Playwright `win.reload()`로도 같다.
  - (c) 진짜 로드 실패는 여전히 시작 오류다: 첫 로드의 프로토콜 응답이 실패하고 다른 탐색이 없으면 `showErrorBox`가 "ScoreFolio 시작 오류"로 한 번 호출된다. 실패를 만드는 방법은 구현자가 정하고 보고서에 적는다(예: 시험용 환경 변수 없이 `protocol.handle`을 우회하기 어렵다면 `webContents.loadURL`을 시작 전에 감싸는 방식 대신 실제로 존재하지 않는 문서를 요청하게 만드는 방법을 찾는다). 앱 코드에 시험 전용 분기를 넣지 않는다.
- [x] **Step 2:** `node tests/windows-startup-load.mjs`로 (a)가 실패하는지 확인한다.
- [x] **Step 3:** `start()`에서 첫 로드 결과를 시작 성공 조건에서 분리한다. 첫 로드가 거부되었을 때 그 뒤에 주 프레임의 새 탐색(`did-start-navigation`, 주 프레임, 같은 문서 탐색 아님)이 시작되었으면 무시하고, 그렇지 않으면 기존처럼 시작 오류로 처리한다. 판정 이유를 한국어 주석으로 남긴다.
- [x] **Step 4:** 새 스크립트, `windows-gui.mjs`(시작 실패 재현과 [다시 시도] 포함), `windows-flow.mjs`, `npm test`를 실행한다.
- [x] **Step 5:** 커밋 `fix(app): 첫 화면 로드가 다시 읽기로 대체되면 시작 오류로 종료하지 않음`

### Task 18: 독립 QA·최종 리뷰·통합

- [ ] **Step 1:** QA 서브 에이전트(`scorefolio-windows-qa` 역할 지침)가 모든 `tests/windows-*.mjs`와 `npm test`를 실행한다. `npm run dist -- --publish never`로 만든 설치 파일로 설치·실행·제거를 확인하고, 수용 기준 1–8을 GUI로 확인해 관찰 결과를 기록한다.
- [x] **Step 2:** 구현에 참여하지 않은 리뷰 서브 에이전트가 전체 브랜치 diff를 설계와 대조한다. 차단 지적은 수정 후 재확인한다.
- [x] **Step 3:** 이 계획의 진행 기록에 커밋, 환경, 명령, 관찰 결과를 남긴다. `superpowers:finishing-a-development-branch`로 로컬 `main`에 통합한다. 원격 푸시는 하지 않는다.

## 모델 운용 기록

이 세션은 Claude Code에서 실행한다. `docs/development.md`의 Codex 모델은 다음 Claude 모델로 대응시킨다. Astra 역할(설계·리뷰·좌표·PDF·데이터 무결성)은 Opus를 쓴다. Sol 역할(일반 구현·문서·QA)은 Sonnet을 쓰고, 위험이 큰 구현(Task 4·5·6·8)은 Opus로 올린다.

## 진행 기록

- 2026-12-03 설계와 계획 작성.
- 2026-12-03–04 Task 5, 1, 11, 3, 4, 6, 20, 19, 7, 8, 9, 10, 12, 13, 14, 15, 2, 17, 16 순서로 구현했다. 각 Task는 구현에 참여하지 않은 리뷰 서브 에이전트의 리뷰를 통과했다. 계획 밖 수정도 했다.
  - Esc 데이터 손실 수정(`8d96de4`, `a23589a`)
  - 저장 확인 즉시 잠금(`62fc31a`)
  - 편집기 화면 맞춤 배율 수정(`6c1a110`): 간헐 실패의 원인이었다. `npm test`는 CI와 같이 직렬 실행으로 바꿨다.
- 2026-12-04 사용자 결정에 따라 Task 18을 절약형으로 진행했다.
  - 최종 리뷰: Sonnet이 브랜치 전체를, Opus가 위험 영역(Task 4·5·13·8·16)을 맡았다.
  - QA: 테스트를 한 번씩 몰아서 실행하고, 직접 확인은 미룬 항목만 했다.
- 2026-12-04 Task 18 최종 리뷰(분기점 `dc3d6fe`..`8192e65`, 44커밋). 두 리뷰 모두 "수정 후 병합"으로 판정했고 Critical은 없었다. 병합 전에 다음을 고쳤다.
  - `247bbfe`: 라이브러리 악보 편집 창에서 확정 전 입력이 창 닫기·취소 때 확인 없이 사라지던 문제
  - `6356c50`: 릴리스 문서의 1.0.x 표기와 "편곡" 용어
  - `179e5f5`: 첫 실행 테마 기본값을 앞뒤 모두 light로 통일(DESIGN.md "밝은 테마가 기본")
  - 범위 한정 재리뷰(Sonnet)에서 네 지적 모두 해결로 확인했고, 새 Critical·Important는 없었다.
- 2026-12-04 QA. 환경은 Windows 11 Pro 10.0.26300 x64(OS 앱 테마 어두움), Node 26.13.0, Electron 45.5.0이다.
  - `8192e65`
    - `npm test` 270건이 통과했고 `npm run lint` 오류는 0건이었다.
    - `tests/windows-*.mjs` 24개를 하나씩 포그라운드(`timeout 300`)로 실행해 모두 통과했다.
  - `179e5f5`
    - `npm test` 271건이 통과했다.
    - `tests/windows-*.mjs` 24개가 재실행 없이 모두 통과했다.
    - `npm run dist -- --publish never` 빌드가 성공했다.
    - 설치 파일(`ScoreFolio-Setup-0.1.0.exe`, `/S`): 기존 0.1.0 위에 덮어 설치하고 실행했다. 라이브러리가 열렸고 `library.sqlite` 해시가 그대로였다. 제거하자 설치 폴더·바로가기·제거 레지스트리가 삭제됐고, `%APPDATA%\scorefolio` 데이터는 해시가 그대로 남았다. 다시 설치해 실행했고 최종 상태는 설치됨이다.
    - 임시 데이터 폴더로 실행한 첫 실행에서는 main의 themeSource와 렌더러 테마가 모두 light였다.
  - 미룬 확인 결과
    - windows-flow의 창 닫기 지연은 해소됐다(전체 6초).
    - 라이브러리 편집 창을 8회 열고 닫는 동안 blob URL이 누적되지 않았다.
    - quitAndInstall 경로는 코드 추적으로 정상이었다.
- 확인하지 못한 것은 다음과 같다.
  - Step 1 수용 기준 1–8의 직접 GUI 확인
  - 실제 Windows 로그오프 시 동작(session-end 처리 없음, 창 닫기 가드가 최대 10초 종료를 막을 수 있음)
  - quitAndInstall 실제 교체
  - NSIS 설치 마법사 화면
  - 곡 데이터가 있는 DB의 업그레이드 보존(이번 DB는 빈 라이브러리)
  - 원격 CI 실행, gh 릴리스 목록 응답, 초안 가시성(원격 푸시 뒤 확인)
- 원격 푸시와 코드 서명은 하지 않았다. 서명은 유료 인증서가 필요하다.

## 미룬 항목

사용량 초기화 뒤 보완 작업과 전체 GUI 재QA에서 다룬다. 두 최종 리뷰는 아래 항목을 모두 병합 뒤로 미뤄도 된다고 분류했다.

보완은 [2026-12-04 미룬 항목 보완 계획](2026-12-04-deferred-fixes.md)에서 다룬다.

2026-12-04 결과: 고칠 항목 54건과 조사 7건을 처리했다. 처리 결과, 구현하지 못한 D115, 뒤로 옮긴 전체 재QA는 그 계획의 "진행 기록" 절에 있다. 아래 목록은 당시 기록으로 남긴다.

- 확인 없이 닫히는 기존 입력 대화상자: 버전 설정(`ui/library.mjs`), 곡 이름 변경, 새 곡(`ui/shell.mjs`), 폴더(`ui/songbooks.mjs`)
- askToSave가 늦게 도착한 close 이벤트로 취소 처리될 수 있다. songbooks 작업 창에서 결정적으로 재현되며, 실제로 일어날 가능성은 낮다.
- 악보집 삭제 중 편집이 끼어들면 초안이 남을 수 있다. `restoreFile`이 실패해도 `next`를 삭제한다.
- PDF 내보내기 `finally`의 pdfjs `destroy()` 거부가 원래 오류를 가린다. 화면은 Δ, PDF는 ∆로 표기가 다르다.
- 릴리스:
  - 공개 릴리스를 건너뛸 때 로그가 없다.
  - `--include` 응답 파싱이 빈 줄을 전제한다.
  - 릴리스 워크플로가 린트를 실행하지 않는다.
- 첫 로드 중 렌더러가 중단되면 오류 없이 빈 창이 남는다.
- 백업 복원 전에 결과 설명 확인이 없다.
- 곡 추가 창의 [파일 가져오기]가 성공하면 창이 닫힌다.
- 다음 페이지 진행 표시(37 / 200): 이미 구현됨. `ui/shell.mjs`가 'PDF 만드는 중… N / M페이지'를 표시한다(2026-12-04 확인).
- PRD와 DESIGN.md에 페이지 "삭제" 표현이 남아 있다.
- 병렬 테스트 실행 때 Ctrl 선택 드래그가 lostpointercapture로 취소된다. 원인은 찾지 못했고, 직렬 실행으로 피하고 있다.
- 라이브러리 버전 PDF와 미리보기 누락 글자 경로에 자동 GUI 테스트가 없다.
- Figma 개정 프레임과 팔레트 프레임이 반영되지 않았다(Starter 한도). 구현 기준은 설계의 "화면 설계" 절이다.
