# Microsoft Store·GitHub 2트랙 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 같은 코드로 GitHub판(NSIS, 앱 안 업데이트)과 Store판(MSIX, Store 업데이트)을 만들고, 두 판이 `%USERPROFILE%\ScoreFolio`의 라이브러리를 안전하게 함께 쓰게 한다.

**Architecture:** 판 구분은 실행 중 `process.windowsStore`로 한다. 라이브러리 열기는 새 모듈 `app/library-open.mjs`가 맡는다. 순서는 위치 결정 → 기본 폴더 준비 → `.lock` 잠금 → `new Store`이고, 실패마다 [다시 시도]/[종료] 대화상자를 보인다. 기본 경로 계산과 잠금은 각각 순수 함수(`app/main-helpers.mjs`)와 작은 모듈(`app/library-lock.mjs`)로 두어 단위 테스트한다. Store 패키지는 electron-builder `appx` 대상으로 로컬에서 만든다.

**Tech Stack:** Electron 45.5.0, Node 26.13.0(`node:sqlite`, `node:test`), electron-builder 26.18.0(nsis, appx), electron-updater 6.8.11, playwright-core 1.65.1 `_electron`.

**Spec:** [Microsoft Store·GitHub 2트랙 배포 설계](../specs/2026-12-04-store-two-track-design.md). 배경은 [Store 배포 검토](../../decisions/microsoft-store-distribution.md)에 있다.

## Global Constraints

- 소스 주석·문서·커밋 제목과 본문은 한국어로, 식별자·파일명·커밋 type·scope는 영어로 쓴다. 커밋은 Conventional Commits를 따르고, 마지막 줄은 실제로 작성한 모델의 `Co-Authored-By: Claude <모델 이름> <noreply@anthropic.com>`이다.
- 새 런타임 의존성을 추가하지 않는다. 잠금은 `node:sqlite`의 `DatabaseSync`로 한다.
- 판 구분: `const isStore=process.windowsStore===true`. `updater` 조건은 `app.isPackaged && process.platform==='win32' && !isStore`이다. Store판 업데이트 문구는 `'Microsoft Store에서 업데이트를 받습니다.'`이고, 개발 빌드 문구 `'설치된 Windows 앱에서 업데이트를 확인할 수 있습니다.'`는 그대로 둔다. `ui/app-update.mjs`는 고치지 않는다.
- 기본 라이브러리: `SCOREFOLIO_DATA_DIR`이 있으면 `<userData>\library.sqlite`(지금과 같음), 없으면 `<home>\ScoreFolio\library.sqlite`이다. 다른 곳으로 조용히 대체하지 않는다. UNC(`\\`로 시작) 경로는 오류로 처리한다.
- 위치 파일(`library-location.json`), `preferences.json`, 업데이트 기록은 지금처럼 userData에 둔다.
- 잠금 파일은 `<라이브러리 파일>.lock`이다. DELETE journal 그대로 두고, `timeout: 0`, `BEGIN EXCLUSIVE`, 모듈 범위의 강한 참조로 보관하며, 종료할 때 지우지 않는다. 메인 DB에 `locking_mode=EXCLUSIVE`를 쓰지 않는다.
- 대화상자 문구와 버튼은 Task 2 Interfaces에 적은 것을 그대로 쓴다. 버튼은 `['다시 시도','종료']`, `defaultId:0`, `cancelId:1`이다.
- `windows-release.yml`, `npm run dist`(NSIS)는 바꾸지 않는다.
- 단위 테스트는 `npm test`(직렬)로 돌리고, `npm run lint` 오류는 0이어야 한다. GUI 스크립트(`tests/windows-*.mjs`)는 포그라운드 `timeout 300 node tests/<name>.mjs`로 돌린다. 모든 GUI 테스트는 `SCOREFOLIO_DATA_DIR`을 지정해 실제 `%USERPROFILE%\ScoreFolio`를 건드리지 않는다.
- 실제 사용자 폴더(`%APPDATA%\ScoreFolio`, `%USERPROFILE%\ScoreFolio`)는 Task 6 QA에서만 이름을 바꿔 옮기며, 지우지 않는다.

## Review Focus

- 한 라이브러리를 두 실행이 동시에 여는 경우(Store판과 NSIS판, 또는 `npm start`). 두 번째 실행은 사용 중 대화상자를 보이고, 첫 실행을 닫은 뒤 [다시 시도]하면 열려야 한다(Task 2 GUI 테스트).
- 첫 실행이 강제 종료된 경우. 잠금 파일이 남아 있어도 다음 실행은 대화상자 없이 열려야 한다(Task 1 자식 프로세스 테스트).
- 기본 라이브러리 위치에 같은 이름의 파일이나 열 수 없는 경로가 있는 경우. 오류 대화상자를 보이고, userData 등 다른 곳에 라이브러리를 만들지 않아야 한다(Task 2 단위·GUI 테스트).
- 복원 직후 다른 실행이 새 라이브러리를 여는 경우. 새 라이브러리는 잠겨 있고 이전 라이브러리는 풀려 있어야 한다(Task 2 GUI 테스트).
- 더 새 버전이 이관한 라이브러리를 옛 판이 여는 경우. 권한·동기화 안내가 아니라 업데이트 안내가 보여야 한다(Task 1·2 단위 테스트).

---

### Task 1: 기본 경로·라이브러리 잠금·형식 오류 문구

**모델:** Sonnet

**Files:**
- Modify: `app/main-helpers.mjs`(`defaultLibraryPath` 추가)
- Create: `app/library-lock.mjs`
- Modify: `domain/store.mjs`(`checkHeader`의 더 새 형식 문구)
- Test: `tests/main-helpers.test.mjs`, `tests/library-lock.test.mjs`(새 파일), `tests/store.test.mjs`(또는 `checkHeader`를 시험하는 기존 파일)

**Interfaces:**
- Produces
  - `app/main-helpers.mjs`: `defaultLibraryPath({dataDir, userData, getHome}) -> {ok:true, path:string, isDefaultHome:boolean} | {ok:false, reason:'home'|'unc'}`
    - `dataDir`가 참이면 `{ok:true, path:path.join(userData,'library.sqlite'), isDefaultHome:false}`이다.
    - 아니면 `getHome()`을 부른다. 예외가 나거나 빈 값이면 `{ok:false, reason:'home'}`이다. 결과 경로 `path.join(home,'ScoreFolio','library.sqlite')`가 `\\`로 시작하면 `{ok:false, reason:'unc'}`이다. 둘 다 아니면 `{ok:true, path, isDefaultHome:true}`이다.
  - `app/library-lock.mjs`: `acquireLibraryLock(dbPath) -> {status:'locked', release():void} | {status:'busy'} | {status:'error', error:Error}`
    - `dbPath+'.lock'`을 `new DatabaseSync(file,{timeout:0})`로 열고 `BEGIN EXCLUSIVE`를 실행한다. SQLITE_BUSY(`errcode===5`)면 연결을 닫고 `busy`를 돌려준다. 그 밖의 예외는 연결을 닫고 `error`로 돌려준다.
    - `release()`는 연결을 닫는다. 두 번 불러도 안전하다. 파일은 지우지 않는다.
  - `domain/store.mjs`: `export const newerLibraryMessage='지원하는 ScoreFolio 라이브러리 형식이 아닙니다. 다른 판에서 더 새 버전으로 연 라이브러리라면 이 앱을 업데이트하세요.'`
    - `checkHeader`에서 `application_id`가 맞고 `user_version > SCHEMA_VERSION`이면 이 문구로 던진다.
    - `application_id`가 다르거나 그 밖의 지원하지 않는 버전이면 지금 문구 `'지원하는 ScoreFolio 라이브러리 형식이 아닙니다.'`를 그대로 쓴다(`tests/worker.test.mjs:85` 유지).

- [ ] **Step 1: 실패하는 테스트 작성**
  - `defaultLibraryPath`
    - '데이터 폴더를 지정하면 userData의 library.sqlite를 쓴다'
    - '지정하지 않으면 사용자 폴더 아래 ScoreFolio\library.sqlite를 쓴다'(`isDefaultHome:true`)
    - '사용자 폴더를 얻지 못하면 대체 경로 없이 오류 상태를 돌려준다'(`getHome`이 throw → `{ok:false,reason:'home'}`, 결과에 `path` 키가 없음)
    - '사용자 폴더가 네트워크 경로면 오류 상태를 돌려준다'(`getHome=()=>'\\\\server\\share\\user'` → `reason:'unc'`)
  - `acquireLibraryLock`(임시 폴더)
    - '두 번째 잠금은 busy이고 첫 잠금을 풀면 성공한다'
    - '잠금을 풀어도 .lock 파일은 남는다'
    - '열 수 없는 위치는 busy가 아닌 error로 구분한다'(없는 폴더 아래 경로 → `status:'error'`, `error instanceof Error`)
    - '잠금을 잡은 프로세스가 강제 종료되면 다음 잠금이 바로 성공한다'(Review Focus)
      - `child_process.spawn(process.execPath,['-e',<잠금 후 'locked' 출력하고 대기하는 코드>])`로 잠금을 잡는다.
      - 출력을 받은 뒤 부모의 잠금이 `busy`인지 확인한다.
      - `child.kill()`과 `exit`를 기다린 뒤 부모의 잠금이 `locked`인지 확인한다.
  - 형식 문구
    - '더 새 스키마 버전의 라이브러리는 업데이트 안내 문구로 거부한다'. APP_ID와 `user_version=SCHEMA_VERSION+1`인 DB를 만들어 `new Store(path)`가 `newerLibraryMessage`로 던지는지 확인한다.
    - 'ScoreFolio가 아닌 DB는 지금 문구를 유지한다'
- [ ] **Step 2: 실패 확인**: `node --test tests/main-helpers.test.mjs tests/library-lock.test.mjs <형식 테스트 파일>`에서 새 테스트가 FAIL이어야 한다.
- [ ] **Step 3: 구현**: Interfaces대로 구현한다. `library-lock.mjs` 머리에 주석을 단다. 왜 별도 잠금 파일인지, 왜 DELETE journal·timeout 0·강한 참조·파일 미삭제인지를 적는다.
- [ ] **Step 4: 통과 확인**: 위 명령과 `npm test`, `npm run lint`가 통과한다.
- [ ] **Step 5: 커밋**: `feat(library): 기본 라이브러리 경로·라이브러리 잠금·새 형식 안내 추가`

---

### Task 2: 라이브러리 열기 흐름과 메인 연결

**모델:** Opus(시작 흐름·복원 잠금 교체). 리뷰도 Opus.

**Files:**
- Create: `app/library-open.mjs`
- Modify: `app/main.mjs`(`start()`의 라이브러리 열기, `restore` 처리기)
- Create: `tests/library-open.test.mjs`, `tests/fixtures/record-dialogs.cjs`, `tests/windows-library-lock.mjs`

**Interfaces:**
- Consumes: Task 1의 `defaultLibraryPath`, `acquireLibraryLock`, `newerLibraryMessage`. 기존 `locateLibrary({pointer,fallback,ask})`는 고치지 않는다.
- Produces: `app/library-open.mjs`
  ```js
  // 반환: 열기에 성공하면 {store, dbPath, lock}, 사용자가 [종료]를 고르면 null.
  export async function openLibrary({pointer, defaultLibrary, ask, confirmRetry,
    acquireLock=acquireLibraryLock, openStore=p=>new Store(p),
    mkdir=dir=>fs.mkdirSync(dir,{recursive:true})})
  ```
  - `defaultLibrary`는 `defaultLibraryPath`의 결과다.
  - `locateLibrary`에는 `fallback:defaultLibrary`를 그대로 넘긴다. 돌려받은 값이 문자열이면 위치 파일의 경로이고, `defaultLibrary` 객체면 기본 라이브러리를 고른 것이다. 이 규칙을 주석으로 적는다.
  - `confirmRetry({message, detail}) -> Promise<boolean>`(true = 다시 시도). main은 이를 `dialog.showMessageBox({type:'warning',title:'ScoreFolio',message,detail,buttons:['다시 시도','종료'],defaultId:0,cancelId:1,noLink:true})`로 구현한다.
  - 한 번 시도하는 순서
    1. 위치를 정한다(`null`이면 `null` 반환).
    2. 기본 라이브러리이고 `ok:false`이면 "기본 위치 오류"를 보인다.
    3. 기본 라이브러리면 `mkdir(path.dirname(p))`를 부른다. 실패하면 "기본 위치 오류"를 보인다.
    4. 잠금을 건다. `busy`이면 "사용 중"을, `error`면 "기본 위치 오류"를 보인다.
    5. `openStore(p)`를 부른다. 실패하면 잠금을 풀고, `error.message===newerLibraryMessage`이면 "형식 오류"를, 아니면 "기본 위치 오류"를 보인다.
    6. 성공하면 `{store, dbPath:p, lock}`를 돌려준다.
  - 대화상자에서 [다시 시도]를 고르면 1부터 다시 하고, [종료]를 고르면 `null`을 돌려준다. 잠금을 잡은 뒤 실패하면 다시 시도하기 전에 반드시 `release()`한다.
  - 문구(그대로 쓴다)
    - 기본 위치 오류: `message:'라이브러리를 열 수 없습니다.'`. `detail`은 다음 줄들을 `'\n\n'`으로 잇는다(있는 것만).
      - 경로(`ok:false`면 경로 대신 `reason`별 문장: `'home'` → `'사용자 폴더 위치를 확인할 수 없습니다.'`, `'unc'` → `'네트워크 경로에는 라이브러리를 둘 수 없습니다.'`)
      - 원인 오류의 `message`
      - `'폴더 권한, Windows 보안의 랜섬웨어 방지(제어된 폴더 액세스), 네트워크·동기화 폴더인지 확인한 뒤 다시 시도하세요.'`
    - 사용 중: `message:'다른 ScoreFolio가 이 라이브러리를 사용 중입니다.'`, `detail:'다른 창을 닫은 뒤 다시 시도하세요.'`
    - 형식 오류: `message:'라이브러리를 열 수 없습니다.'`, `detail:newerLibraryMessage`
- `app/main.mjs`
  - `start()`는 `openLibrary`로 `store`, `dbPath`, 모듈 범위 `libraryLock`를 얻는다. `null`이면 `app.quit()` 뒤 반환한다. `store.recoverImports()`는 지금처럼 그 뒤에 부른다.
  - `defaultLibrary=defaultLibraryPath({dataDir:process.env.SCOREFOLIO_DATA_DIR, userData:home, getHome:()=>app.getPath('home')})`
  - `restore` 처리기
    - `restoreFile` 뒤 `const nextLock=acquireLibraryLock(next)`를 잡는다. `locked`가 아니면 사용 중이나 오류 문구로 throw한다.
    - `new Store(next)`, `recoverImports()`, 위치 파일 쓰기 중 하나가 실패하면 `nextLock.release()` 뒤 다시 던진다.
    - 성공하면 `old.close()` 뒤 이전 `libraryLock.release()`, 그다음 `libraryLock=nextLock`.
  - 업데이트 관련 줄은 Task 3에서 고친다. 이 작업에서는 건드리지 않는다.

- [ ] **Step 1: 실패하는 단위 테스트**(`tests/library-open.test.mjs`, 의존성 주입)
  - '위치 파일이 없으면 기본 폴더를 만들고 잠근 뒤 연다'(mkdir 호출 경로, 반환 `dbPath`)
  - '기본 위치를 얻지 못하면 대체 경로를 열지 않고 오류 대화상자를 보인다'(`ok:false,reason:'home'`, `confirmRetry`가 false → `null`, `openStore` 호출 0회)
  - '폴더를 만들지 못하면 원인과 안내를 담은 오류 대화상자를 보인다'(detail에 원인 메시지와 랜섬웨어 안내 문장이 있음)
  - '사용 중이면 사용 중 대화상자를 보이고, 다시 시도해 잠금이 풀렸으면 연다'(첫 잠금 busy, 둘째 locked)
  - '잠금 오류는 사용 중이 아니라 기본 위치 오류로 보인다'
  - '더 새 형식이면 업데이트 안내를 보이고 잠금을 푼다'(release 호출 1회, detail===newerLibraryMessage)
  - '라이브러리를 열지 못하면 다시 시도 전에 잠금을 푼다'
- [ ] **Step 2: 실패하는 GUI 테스트**(`tests/windows-library-lock.mjs`)
  - 픽스처 `tests/fixtures/record-dialogs.cjs`
    - `dialog.showMessageBox`를 감싸 호출을 `globalThis.__dialogs`에 `{message,detail,buttons}`로 기록한다.
    - 응답은 환경 변수 `SCOREFOLIO_TEST_DIALOG_ANSWERS`(쉼표로 구분한 버튼 번호)에서 차례로 꺼낸다. 다 쓰면 마지막 값을 반복한다.
    - `app.quit`을 기록만 하는 방식은 `fail-first-load.cjs`를 따른다.
  - '다른 실행이 쓰는 라이브러리는 사용 중 안내를 보이고, 첫 실행을 닫은 뒤 다시 시도하면 연다'(Review Focus)
    - 첫 앱을 `SCOREFOLIO_DATA_DIR=A`로 띄워 '준비됨'을 기다린다.
    - 둘째 앱은 `SCOREFOLIO_DATA_DIR=B`로 띄운다. B의 `library-location.json`은 `A\library.sqlite`를 가리킨다. 이 앱은 픽스처를 쓰고 응답은 `0`(다시 시도)이다.
    - 둘째 앱의 `__dialogs[0].message`가 `'다른 ScoreFolio가 이 라이브러리를 사용 중입니다.'`인지 확인한다.
    - 첫 앱을 닫은 뒤 둘째 앱이 '준비됨'이 되는지 확인한다.
  - '기본 위치를 열 수 없으면 오류를 보이고 다른 곳에 라이브러리를 만들지 않는다'(Review Focus)
    - `SCOREFOLIO_DATA_DIR=C` 아래에 `library.sqlite`라는 **폴더**를 미리 만든다. 응답은 `1`(종료)이다.
    - `__dialogs[0].message==='라이브러리를 열 수 없습니다.'`이고 detail에 `'제어된 폴더 액세스'`가 들어 있는지 확인한다.
    - `C` 아래에 `.sqlite` 파일이 하나도 생기지 않았는지 확인한다.
  - '복원하면 새 라이브러리를 잠그고 이전 라이브러리의 잠금을 푼다'(Review Focus)
    - 기존 `windows-startup-load.mjs`의 D037처럼 `dialog.showOpenDialog`를 스텁해 백업 파일과 빈 폴더를 차례로 준다. 복원은 메인 프로세스에서 `folio:restore` 처리기를 직접 불러도 된다.
    - 복원 뒤 같은 프로세스에서(`app.evaluate`) `acquireLibraryLock`과 같은 방식으로 새 경로의 `.lock`을 열면 busy여야 한다.
    - 이전 경로의 `.lock`은 locked여야 하고, 확인한 뒤 바로 푼다.
    - 메인 프로세스에서 모듈을 import하기 어려우면 `node:sqlite`로 같은 절차를 직접 실행한다.
- [ ] **Step 3: 실패 확인**: `node --test tests/library-open.test.mjs`와 `timeout 300 node tests/windows-library-lock.mjs`가 FAIL이어야 한다.
- [ ] **Step 4: 구현**: Interfaces대로 구현한다. `start()`에서 `home`이라는 변수는 userData를 뜻한다. 혼동되지 않도록 새 코드에서는 `userData`라는 이름으로 받아 쓴다(기존 변수 이름 변경은 하지 않는다).
- [ ] **Step 5: 통과 확인**
  - 두 테스트와 `npm test`, `npm run lint`를 통과한다.
  - 회귀 확인으로 `windows-startup-load`, `windows-safety`, `windows-close-guard`, `windows-library`를 각 1회 돌린다. 폭 의존 스크립트 6개는 화면이 좁으면 건너뛰고 그 사실을 보고한다.
- [ ] **Step 6: 커밋**: `feat(main): 라이브러리 잠금과 기본 위치 오류 흐름으로 라이브러리 열기`

---

### Task 3: Store판 업데이트 분기

**모델:** Sonnet

**Files:**
- Modify: `app/updates.mjs`(`createUpdates`의 `store` 옵션), `app/main.mjs`(`const updater=…`, `createUpdates(...)` 두 곳만)
- Test: `tests/updates.test.mjs`

**Interfaces:**
- Produces
  - `createUpdates({currentVersion, updater, home, publish, allowQuit, store=false})`
    - `updater`가 없고 `store`가 참이면 phase는 `'unsupported'`, `message`는 `'Microsoft Store에서 업데이트를 받습니다.'`다.
    - `updater`가 없고 `store`가 거짓이면 지금 문구를 그대로 쓴다.
    - `checkUpdate` 등 다른 호출이 `unsupported`에서 하는 동작은 바꾸지 않는다.
  - `app/main.mjs`
    - `const isStore=process.windowsStore===true;`
    - `updater` 조건에 `&& !isStore`를 더한다.
    - `createUpdates({…, store:isStore})`

- [ ] **Step 1: 실패하는 테스트**: 'Store판은 업데이트 확인 대신 Store 안내를 보인다'
  - `createUpdates({currentVersion:'1.0.0', updater:null, home, store:true}).updateState()`가 `{phase:'unsupported', message:'Microsoft Store에서 업데이트를 받습니다.'}`를 포함하는지 확인한다.
  - `checkUpdate()` 뒤에도 같은 상태인지 확인한다.
  - '개발 빌드는 지금 안내를 유지한다'(`store` 생략)
- [ ] **Step 2: 실패 확인**: `node --test tests/updates.test.mjs`
- [ ] **Step 3: 구현**: Interfaces대로 구현한다.
- [ ] **Step 4: 통과 확인**: `npm test`, `npm run lint`, `timeout 300 node tests/windows-app-update.mjs`가 통과한다.
- [ ] **Step 5: 커밋**: `feat(updates): Store판은 앱 안 업데이트 대신 Store 안내 표시`

---

### Task 4: Store 패키지 빌드

**모델:** Sonnet

**Files:**
- Modify: `package.json`(`scripts.dist:store`, `build.appx`)
- Create: `build/appx/StoreLogo.png`(50×50), `build/appx/Square44x44Logo.png`(44×44), `build/appx/Square150x150Logo.png`(150×150), `build/appx/Wide310x150Logo.png`(310×150)

**Interfaces:**
- `scripts["dist:store"]`: `"electron-builder --win appx --x64 --publish never"`
- `build.appx` 임시값(그대로 쓴다)
  - `identityName: "ScoreFolioTest.ScoreFolio"`
  - `publisher: "CN=ScoreFolio Test"`
  - `publisherDisplayName: "ScoreFolio"`
  - `displayName: "ScoreFolio"`
  - `applicationId: "ScoreFolio"`
  - `languages: ["ko-KR"]`
  - `backgroundColor: "#15181C"`
  - `minVersion: "10.0.18362.0"`
  - `artifactName: "ScoreFolio-Store-${version}.${ext}"`
- `build.win.target`은 `"nsis"`로 둔다. `npm run dist`의 결과는 바뀌지 않아야 한다.

- [ ] **Step 1: 로고 만들기**
  - `assets/scorefolio.ico`의 가장 큰 프레임을 쓴다. 정사각형은 그대로 줄이고, 310×150은 가운데에 150×150으로 놓고 나머지는 투명하게 둔다.
  - 만드는 스크립트는 scratchpad에 두고 커밋하지 않는다.
- [ ] **Step 2: 설정 추가**: 위 값을 `package.json`에 넣는다.
- [ ] **Step 3: 빌드 확인**
  - `npm run dist:store`가 `dist/ScoreFolio-Store-0.2.0.appx`를 만들어야 한다.
  - 산출물을 `tar -tf`나 `Expand-Archive`로 풀어 `AppxManifest.xml`을 확인한다.
    - `Identity Name="ScoreFolioTest.ScoreFolio"`, `Publisher="CN=ScoreFolio Test"`, `MinVersion="10.0.18362.0"`
    - `Capabilities`에 `runFullTrust`만 있고 제한 기능(`unvirtualizedResources` 등)이 없는지 확인한다.
  - `npm run dist -- --publish never`가 지금처럼 `ScoreFolio-Setup-0.2.0.exe`를 만드는지 확인한다.
  - 빌드에 Windows SDK 도구가 없어 실패하면 오류 전문을 보고하고 BLOCKED로 멈춘다.
- [ ] **Step 4: 커밋**: `build(store): MSIX(appx) 패키지 설정과 타일 이미지 추가`(`dist/`는 커밋하지 않는다)

---

### Task 5: 문서

**모델:** Sonnet

**Files:**
- Create: `docs/releases/microsoft-store.md`, `docs/privacy.md`
- Modify: `docs/decisions/microsoft-store-distribution.md`, `README.md`, `docs/backlog.md`, `docs/development.md`

**내용**(설계 "문서" 절을 그대로 따른다)
- `docs/releases/microsoft-store.md`
  - 패키지 만들기: `npm run dist:store`
  - 로컬 테스트
    - 자체 서명 인증서 만들기: `New-SelfSignedCertificate -Type Custom -Subject "CN=ScoreFolio Test" -KeyUsage DigitalSignature -FriendlyName "ScoreFolio Test" -CertStoreLocation Cert:\CurrentUser\My -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3","2.5.29.19={text}")`
    - `.pfx` 내보내기
    - 관리자 PowerShell에서 `Cert:\LocalMachine\TrustedPeople`로 가져오기
    - `signtool sign /fd SHA256 /f <pfx> /p <암호> dist\ScoreFolio-Store-<버전>.appx`
    - 설치 `Add-AppxPackage`
    - 제거 `Get-AppxPackage *ScoreFolio* | Remove-AppxPackage`
    - 인증서 정리(설계 QA 8의 명령)
  - 임시값을 바꿀 곳: `identityName`, `publisher`, `publisherDisplayName`. 값을 바꾸면 패키지 패밀리 이름이 달라져 다른 앱이 된다는 점을 적는다.
  - Partner Center 제출 순서: 이름 예약 → 값 반영 → 서명 없이 빌드 → 제출. 개인정보 처리방침 URL로 `docs/privacy.md`를 쓴다.
- `docs/privacy.md`: 개인정보를 수집·전송하지 않는다. 라이브러리는 사용자 PC에만 저장한다. GitHub판만 업데이트 확인을 위해 GitHub에 접속하며, 그때 GitHub가 받는 정보(IP 등)는 GitHub 정책을 따른다.
- `docs/decisions/microsoft-store-distribution.md`: 상태를 "진행(2트랙, 2026-12-04)"으로 바꾸고 다음을 적는다.
  - 업데이트를 빼는 대신 `process.windowsStore`로 판을 구분하는 이유
  - `%USERPROFILE%\ScoreFolio`로 정한 경위: 문서 폴더 → OneDrive·CFA 위험, AppData → MSIX 가상화
  - 라이브러리 잠금
- `README.md`: 설계 "문서" 절의 README 여섯 항목
- `docs/backlog.md`: Store 배포 행을 "진행(2트랙)"으로 바꾸고, 남은 일(Partner Center 등록, 제출, CI MSIX)을 적는다.
- `docs/development.md`: `SCOREFOLIO_DATA_DIR` 없이 `npm start`를 하면 실제 `%USERPROFILE%\ScoreFolio`를 쓴다는 점, 개발 중에는 이 변수를 지정하라는 권고

- [ ] **Step 1: 문서 작성**
- [ ] **Step 2: 확인**: 문서 안의 상대 링크가 모두 실제 파일을 가리키는지 확인한다. 명령은 Task 4의 실제 산출물 이름과 맞아야 한다.
- [ ] **Step 3: 커밋**: `docs(store): Store 패키지·개인정보 처리방침·2트랙 결정과 라이브러리 위치 안내`

---

### Task 6: Windows QA(MSIX·NSIS)와 전체 재QA

**모델:** 프로젝트 서브 에이전트 `scorefolio-windows-qa`(Sonnet). 결함이 나오면 실패 테스트와 수정을 새 작업(Task 6a…)으로 만든다.

**사용자가 있어야 하는 것**(시작 전에 사용자와 일정을 맞춘다)
- 테스트 인증서를 `Cert:\LocalMachine\TrustedPeople`에 넣는 관리자 PowerShell. 세션에 관리자 권한이 없으면 사용자가 명령을 실행한다.
- 넓은 화면. 폭에 의존하는 GUI 스크립트 6개(parts, safety, service-details, songbooks, ux-redesign, workflow-flow)를 그 화면에서 돌린다.
- 실제 로그오프 1회
- 실제 사용자 폴더 이름 변경 동의. `%APPDATA%\ScoreFolio`와 `%USERPROFILE%\ScoreFolio`를 시각을 붙인 이름으로 옮기고 QA 뒤 되돌린다. 지우지 않는다.

- [ ] **Step 1: MSIX QA**: 설계 "검증 > 실제 Windows 수동 QA" 1~8을 그대로 수행한다. 각 단계의 관찰(경로 목록, 대화상자 문구, 스크린샷)을 기록한다.
- [ ] **Step 2: NSIS QA**: `npm run dist -- --publish never`로 만든 설치 파일로 새로 설치한다. `%USERPROFILE%\ScoreFolio`에 라이브러리가 생기고 업데이트 확인이 지금처럼 동작하는지 확인한다.
- [ ] **Step 3: 전체 재QA**: [미룬 항목 보완 계획](2026-12-04-deferred-fixes.md)의 "뒤로 옮긴 검증" 절 항목을 모두 수행한다.
- [ ] **Step 4: 정리**: 패키지·인증서·`.pfx`·암호 파일을 지우고 폴더 이름을 되돌린다. 설계 QA 8의 확인 명령 결과가 비었는지 기록한다.
- [ ] **Step 5: 기록**
  - 이 계획과 미룬 항목 보완 계획의 진행 기록에 검증 커밋, 환경, 명령, 관찰, 미검증 항목을 적는다.
  - 미해결 차단 결함이 있으면 해당 완료 조건은 보류로 표시한다.
