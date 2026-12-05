# 미룬 항목 보완 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 리뷰 지적 수정(2026-12-03 계획)에서 병합 뒤로 미룬 항목 중 고칠 가치가 있는 54건과 조사 7건을 처리한다. 이 계획을 마치면 미룬 항목 목록을 닫을 수 있다.

**Architecture:** 새 기능은 넣지 않는다. 결함 수정, 오류 문구, 접근성, 문서 정정, 회귀 테스트만 다룬다. 작업은 파일 영역별로 11개로 나눈다. 각 작업은 실패하는 테스트로 시작한다. 업데이트 관련 변경은 `app/updates.mjs` 안에서 끝낸다. 그래야 나중에 Store 빌드가 `app/main.mjs`에 `process.windowsStore` 분기를 넣을 때 충돌하지 않는다.

**Tech Stack:** Electron 45.5.0, Node 26.13.0(`node:test`, `node:sqlite`), playwright-core 1.65.1 `_electron`, pdf-lib·pdfjs-dist, ESLint flat config, electron-builder 26.18.0(NSIS), GitHub Actions.

**Spec:**
- 구속 근거: [리뷰 지적 수정 설계](../specs/2026-12-03-review-remediation-design.md)의 "화면 설계" 절과 수용 기준
- 항목 목록: [2026-12-03 계획](2026-12-03-review-remediation.md)의 "미룬 항목" 절
- 디자인 규칙: [docs/DESIGN.md](../../DESIGN.md)
- 분류 근거(Git 제외, 참고용): `.superpowers/sdd/2026-12-04-deferred-fixes/triage.md`. 이 계획은 그 파일 없이도 실행할 수 있게 썼다.
- 항목 id `Dnnn`은 triage.md의 번호다. 커밋 본문과 진행 기록에 그대로 쓴다.

## 사용자 결정 (2026-12-04)

- Q1(D096, 확인 없이 닫히는 입력 대화상자)
  - 라이브러리의 **버전 설정** 창에만 곡 설정과 같은 버리기 확인을 적용한다.
  - 곡 이름 변경·새 곡·폴더 이름 창은 지금처럼 바로 닫는다.
  - `docs/DESIGN.md:39`의 "입력을 버리는 취소·Esc는 [계속 편집] [버리기]로 한 번 더 확인한다"는 범위를 "여러 필드를 입력하는 창"으로 좁힌다.
- Q2(D026, Windows 로그오프·종료)
  - 묻지 않는다.
  - 편집 중 입력을 확정하고 초안을 저장한 뒤 종료한다.
  - 다음 실행에서 기존 초안 복구 흐름으로 되살린다.
- Q3(D080, 곡 추가 창의 [파일 가져오기])
  - 성공하면 창을 닫는 지금 동작을 유지한다.
  - `docs/DESIGN.md:48`에 예외로 적는다.
- 두 갈래 배포 결정
  - Store 패키징은 별도 계획에서 다룬다. 이 계획에는 Store·appx 작업을 넣지 않는다.
  - GitHub 배포는 electron-updater를 유지하고, Store 빌드는 끈다.
  - 두 빌드 모두 새 기본 라이브러리를 `%USERPROFILE%\ScoreFolio`에 둔다(처음 정한 문서 폴더에서 설계 리뷰 뒤 바뀜). 이 계획에서는 기본 경로를 바꾸지 않는다. Task 2의 `locateLibrary`는 기본 경로를 인자로 받아, Store 계획이 이 함수를 고치지 않고 경로만 바꿀 수 있게 한다.
  - `app/main.mjs`의 `const updater=…` 줄과 `createUpdates(...)` 호출은 이 계획에서 고치지 않는다.

## Global Constraints

- 소스 주석·Docstring·문서·커밋 제목과 본문은 한국어로 쓴다. 식별자와 파일명, 커밋 type·scope는 영어로 쓴다.
- 커밋은 Conventional Commits를 따르고, 마지막 줄에 실제로 작성한 모델을 `Co-Authored-By: Claude <모델 이름> <noreply@anthropic.com>` 형식으로 적는다. 검증하지 않은 변경은 완료로 커밋하지 않는다.
- 새 런타임 의존성을 추가하지 않는다.
- 색·간격은 `ui/style.css`의 변수로만 정한다. 강제 색 모드에서는 시스템 색(`CanvasText`, `Highlight` 등)만 쓴다.
- CSP는 `script-src 'self'`다. 인라인 스크립트를 넣지 않는다.
- 단위 테스트는 `npm test`로 실행한다. `--test-concurrency=1`이며 CI와 같다. lint 오류는 0이어야 한다.
- GUI 스크립트(`tests/windows-*.mjs`)는 포그라운드에서 `timeout 300 node tests/<name>.mjs`로 실행한다. 백그라운드에 띄우지 않는다. 테스트가 남긴 이 저장소 경로의 `electron.exe`만 정리할 수 있다.
- 간헐 실패를 재실행으로 통과 처리하지 않는다. 원인을 기록하거나 Task 11로 넘긴다.
- 사용자에게 보이는 문구는 아래 각 작업에 적은 문구를 그대로 쓴다.
- `feat/pdf-two-up`이 `app/pdf.mjs`, `app/worker.mjs`, `app/main.mjs`, `domain/geometry.mjs`를 고치고 있다. Task 7·8·9는 그 브랜치가 `main`에 병합된 뒤 시작한다. Task 2는 `app/main.mjs`를 몇 줄만 고친다. 병합 전에 시작하면 그 줄들만 건드린다.
- 구현 서브 에이전트는 한 번에 하나만 둔다. 각 작업이 끝나면 구현에 참여하지 않은 리뷰어가 검토한다.

## Review Focus

- 손상되지 않은 기존 문서가 `scoreSpace` 검증 강화 때문에 열리지 않는 경우. 편집기가 만든 가림·형광펜은 모두 통과해야 한다(Task 7 테스트).
- 첫 로드가 끝난 **뒤** 렌더러가 중단된 경우. 시작 오류가 아니라 일반 중단이어야 하고, X를 누르면 바로 닫혀야 한다(Task 8 테스트).
- 악보집 저장 중에 로그오프가 일어나는 경우. 재실행하면 저장본이나 초안 어느 한쪽에는 입력이 남아 있어야 한다(Task 9 테스트).
- 어두운 테마와 강제 색 모드를 함께 쓰는 경우. 색상표 hover·선택 링이 시스템 색이어야 한다(Task 4 테스트).
- 읽기 전용이나 잠긴 폴더로 복원해 위치 파일 쓰기가 실패하는 경우. 날 오류 코드가 아니라 이해할 수 있는 문구가 보여야 한다(Task 2 테스트).

## 실행 순서

1. Task 1: 문서·UI 문구·릴리스 스크립트(Sonnet)
2. Task 2: 메인 프로세스 파일·I/O 오류 처리(Sonnet)
3. Task 3: 대화상자 수명주기·버리기 확인(Opus)
4. Task 4: 상태 표시·진행·접근성(Sonnet)
5. Task 5: 편집기 다중 선택·미리보기 캐시(Sonnet)
6. Task 6: 곡 목록 F2·조옮김 경고(Sonnet)
7. `feat/pdf-two-up` 병합을 확인한다.
8. Task 7: 좌표·PDF·문서 검증(Opus)
9. Task 8: 창 수명주기·업데이트 안전망(Sonnet, 리뷰 Opus)
10. Task 9: 로그오프·종료와 무응답 렌더러(Opus)
11. Task 10: GUI 테스트 공백과 대기 제한(Sonnet)
12. Task 11: 간헐 실패·첫 프레임 조사와 전체 재QA(Opus 진단, QA는 `scorefolio-windows-qa`)

Task 3·4·6은 모두 `ui/shell.mjs`를 고치므로 순서를 지킨다.

---

### Task 1: 문서·UI 문구·릴리스 스크립트

**모델:** Sonnet

**항목**
- D006: 릴리스 노트 조사 오류 3건
  - `0.0.1.md:15` "0.0.1으로"를 "0.0.1로"로
  - `0.0.13.md:14` "0.0.12으로"를 "0.0.12로"로
  - `0.0.16.md:12` "0.0.14을"을 "0.0.14를"로
- D084: `docs/PRD.md:45`의 악보집 페이지 "삭제"를 UI 용어 "제거"로 바꾼다. 객체 삭제 표현은 유지한다.
- D085: 단축키 창에 페이지 목록의 Delete(선택한 페이지 제거) 설명이 없다.
- D080(Q3): 곡 추가 창의 [파일 가져오기]가 성공하면 창을 닫는다는 예외를 DESIGN.md:48에 적는다.
- D099: 공개 릴리스를 건너뛸 때 로그가 없다.
- D100: `--include` 응답에 빈 줄이 없으면 마지막 한 글자를 JSON으로 파싱한다.
- D101: 릴리스 워크플로가 lint를 실행하지 않는다.
- D102: CI `push:`에 필터가 없어 태그 푸시에서도 테스트가 중복 실행된다.
- 계획 정리: 2026-12-03 계획의 "다음 페이지 진행 표시(37 / 200)가 없다."는 이미 구현돼 있다(`ui/shell.mjs`의 `PDF 만드는 중… ${done} / ${total}페이지`).

**Files:**
- Modify: `docs/releases/0.0.1.md:15`, `docs/releases/0.0.13.md:14`, `docs/releases/0.0.16.md:12`
- Modify: `docs/PRD.md:45`, `docs/DESIGN.md:48`, `ui/shell.mjs:1110`
- Modify: `scripts/release-draft.mjs:10-18`, `:65-67`
- Modify: `.github/workflows/windows-release.yml`(`npm ci` 단계 뒤), `.github/workflows/ci.yml:4`
- Modify: `docs/superpowers/plans/2026-12-03-review-remediation.md`("미룬 항목" 절)
- Test: `tests/release-draft.test.mjs`

**Interfaces:**
- Produces
  - `export function responseBody(stdout: string): string`(`scripts/release-draft.mjs`): `--include` 출력에서 헤더를 뗀 본문을 돌려준다. `createGh`가 이 함수를 쓴다.
  - `export async function runDraft(tag: string, {prepare=prepareDraft, log=console.log}={}): Promise<void>`: 진입점. `if (process.argv[1] …)` 블록은 `await runDraft(...)`만 부른다.

- [x] **Step 1: 실패하는 테스트 작성**(`tests/release-draft.test.mjs`)

```js
test('빈 줄로 나뉘지 않은 --include 응답은 명시적 오류로 끝난다',()=>{
  assert.throws(()=>responseBody('HTTP/2.0 200 OK\n{"a":1}'),{message:'GitHub CLI 응답 형식을 확인할 수 없습니다.'});
  assert.equal(responseBody('HTTP/2.0 200 OK\r\nX-A: b\r\n\r\n{"a":1}\n'),'{"a":1}');
});
test('공개한 릴리스를 건너뛰면 그 사실을 로그로 남긴다',async()=>{
  const logs=[];
  await runDraft(tag,{prepare:async()=>({skipped:true}),log:m=>logs.push(m)});
  assert.deepEqual(logs,['이미 공개한 릴리스라 자산을 올리지 않았습니다: v0.2.0']);
  const quiet=[];
  await runDraft(tag,{prepare:async()=>undefined,log:m=>quiet.push(m)});
  assert.deepEqual(quiet,[]);
});
```

- [x] **Step 2: 실패 확인**: `node --test tests/release-draft.test.mjs`를 실행한다. `responseBody`·`runDraft`가 없어 import 오류(SyntaxError)로 실패해야 한다.
- [x] **Step 3: 구현**
  - `responseBody`: `search(/\r?\n\r?\n/)`가 -1이면 위 문구로 throw한다. 아니면 그 뒤를 `trim()`한다.
  - `runDraft`: `prepare(tag)` 결과가 `{skipped:true}`이면 `log('이미 공개한 릴리스라 자산을 올리지 않았습니다: '+tag)`를 남긴다.
- [x] **Step 4: 통과 확인**: `node --test tests/release-draft.test.mjs`가 모두 PASS여야 한다.
- [x] **Step 5: 워크플로 수정**
  - `windows-release.yml`의 `- run: npm ci` 바로 뒤에 `- run: npm run lint`를 넣는다.
  - `ci.yml`의 `push:`를 `push:\n    branches: ['**']`로 바꾼다.
  - 원격 실행 전에는 검증할 수 없으므로 진행 기록에 "원격 첫 실행에서 확인"으로 남긴다.
- [x] **Step 6: 문서·문구 수정**
  - D006: 세 곳의 조사를 고친다.
  - D084: PRD:45의 "Delete로 삭제하고"는 "Delete로 제거하고"로, "페이지 추가·복제·삭제"는 "페이지 추가·복제·제거"로 바꾼다. 같은 문장의 "한 번에 이동·복사·삭제"(객체)는 둔다.
  - D085: `ui/shell.mjs:1110` 설명을 `'선택한 객체 삭제 · 곡 순서에서는 Delete로 곡 제거 · 페이지 목록에서는 선택한 페이지 제거'`로 바꾼다. README 단축키 표에 같은 행이 있으면 같은 의미로 맞춘다.
  - D080: DESIGN.md:48 문단 끝에 "곡 추가 창의 [파일 가져오기]는 새 곡을 만드는 흐름이므로 가져오기에 성공하면 창을 닫는다."를 붙인다.
  - 계획 정리: 2026-12-03 계획 "미룬 항목" 절을 다음처럼 고친다.
    - 첫 문단 뒤에 "보완은 [2026-12-04 미룬 항목 보완 계획](2026-12-04-deferred-fixes.md)에서 다룬다."를 추가한다.
    - "다음 페이지 진행 표시(37 / 200)가 없다." 줄은 "다음 페이지 진행 표시(37 / 200): 이미 구현됨. `ui/shell.mjs`가 'PDF 만드는 중… N / M페이지'를 표시한다(2026-12-04 확인)."로 바꾼다.
- [x] **Step 7: 검증**
  - `npm test`와 `npm run lint`를 통과한다.
  - `grep -rnE "0\.0\.(1|12)으로|0\.0\.14을" docs/releases`의 결과가 0건이어야 한다.
  - `grep -n "Delete로 삭제" docs/PRD.md`의 결과가 0건이어야 한다.
  - 단축키 창 문구를 단언하는 GUI 스크립트가 있으면(`git grep "곡 순서에서는 Delete" tests`) 실행한다.
- [x] **Step 8: 커밋**: `docs: 릴리스 노트 조사·페이지 용어·단축키 안내 정정` 커밋과 `fix(release): 공개 릴리스 건너뜀 로그와 응답 파싱 오류 명시, 릴리스 lint 추가` 커밋으로 나눈다. 본문에 D 번호를 적는다.

---

### Task 2: 메인 프로세스 파일·I/O 오류 처리

**모델:** Sonnet

**항목**
- D009: `safeFileName`이 확장자가 붙은 Windows 예약어(`con.txt`, `NUL.tar.gz`)를 통과시킨다.
- D010: `safeFileName`이 120자로 자른 뒤 끝 공백이 다시 생기고, 서로게이트 쌍을 가르고, 점만 있는 이름은 빈 문자열이 된다.
- D014: `readLibraryPointer`가 EACCES·EBUSY·EISDIR 같은 읽기 오류까지 "손상"으로 보고한다. 사용자가 [기본 라이브러리로 열기]를 고르면 멀쩡한 포인터가 `.broken-`으로 이름이 바뀐다.
- D015: 복원 뒤 위치 파일(포인터) 쓰기 오류가 `friendlyFsError`를 거치지 않는다.
- D011: `setTheme`의 임시 파일 이름이 고정이라 연속 호출하면 rename이 실패하거나 순서가 뒤바뀐다.
- D017: 시작 시 라이브러리 위치 복구 대화상자(`locateLibrary`)에 자동 테스트가 없다.

**Files:**
- Modify: `app/main-helpers.mjs`
- Modify: `app/main.mjs:32-49`(locateLibrary 제거, helpers 호출로 교체), `:96-101`(setTheme), `:132`(포인터 쓰기)
- Test: `tests/main-helpers.test.mjs`

**Interfaces:**
- Produces(모두 `app/main-helpers.mjs`)
  - `safeFileName(name: string): string`: 시그니처는 그대로 둔다.
  - `readLibraryPointer(file: string): {path:string}|null`
    - JSON 파싱 실패나 형식 오류일 때만 `corruptPointerMessage`를 던진다.
    - 그 밖의 읽기 오류는 `friendlyFsError(error)`로 바꿔 던진다. 매핑 없는 코드는 원래 오류와 `code`를 유지한다.
  - `writeLibraryPointer(pointer: string, target: string): void`
    - `pointer+'.tmp'`에 `{path:target}`을 `flush:true`로 쓴 뒤 rename한다.
    - 실패하면 `friendlyFsError(error)`를 던진다.
  - `locateLibrary({pointer, fallback, ask, exists=fs.existsSync, rename=fs.renameSync, now=()=>new Date()}): Promise<string|null>`
    - `ask(detail: string): Promise<0|1|2>`의 0은 다시 시도, 1은 기본 라이브러리로 열기, 2는 종료다.
    - 1이면 포인터를 `pointer+'.broken-'+시각`으로 이름을 바꾸고 `fallback`을 돌려준다. 2면 `null`이다.
    - `main.mjs`는 `ask`로 기존 `dialog.showMessageBox` 호출(버튼·문구 그대로)을 넘기고, `fallback`으로 `path.join(home,'library.sqlite')`를 넘긴다. Store 계획은 이 인자만 바꾼다.
  - `createPreferenceWriter(file: string): (mode: string) => Promise<void>`
    - 쓰기를 promise 체인으로 직렬화한다. 임시 파일은 `file+'.'+randomUUID()+'.tmp'`다.
    - 실패해도 체인은 이어진다.

- [x] **Step 1: 실패하는 테스트 작성**(`tests/main-helpers.test.mjs`)

```js
test('safeFileName은 확장자가 붙은 Windows 예약어도 바꾼다',()=>{
  assert.equal(safeFileName('con.txt'),'con_.txt');
  assert.equal(safeFileName('NUL.tar.gz'),'NUL_.tar.gz');
  assert.equal(safeFileName('com¹'),'com¹_');
  assert.equal(safeFileName('Con '),'Con_');
  assert.equal(safeFileName('console'),'console');
});
test('safeFileName은 코드 포인트로 자른 뒤 끝의 점·공백을 지우고 빈 이름을 대체한다',()=>{
  const emoji=safeFileName('가'.repeat(119)+'😀x');
  assert.equal([...emoji].length,120);
  assert.ok(!/[\uD800-\uDBFF]$/.test(emoji));
  assert.equal(safeFileName('가'.repeat(119)+' 나'),'가'.repeat(119));
  assert.equal(safeFileName('...'),'ScoreFolio');
  assert.equal(safeFileName('   '),'ScoreFolio');
});
test('readLibraryPointer는 읽기 오류를 손상으로 보고하지 않는다',()=>{
  // 포인터 경로 자리에 폴더를 만들어 EISDIR을 낸다.
  assert.throws(()=>readLibraryPointer(dirAsPointer),e=>e.code==='EISDIR'&&e.message!=='라이브러리 위치 파일이 손상되었습니다.');
});
test('writeLibraryPointer는 쓰기 오류를 이해할 수 있는 문구로 바꾼다',()=>{
  // 성공: 파일 내용 {path:target}, .tmp 없음
  // 실패: pointer+'.tmp'를 읽기 전용 파일로 만들어 EPERM → friendlyFsError의 EPERM 문구
  assert.throws(()=>writeLibraryPointer(pointer,'D:/x.sqlite'),{message:'다른 프로그램이 파일을 사용 중입니다. 파일을 닫은 뒤 다시 시도하세요.'});
});
test('locateLibrary는 다시 시도·기본 라이브러리·종료를 고르게 하고 손상 포인터를 보존한다',async()=>{
  // 포인터 없음 → fallback, ask 호출 0
  // 포인터가 가리키는 파일 없음 → ask detail '지정한 라이브러리를 찾을 수 없습니다. 데이터 드라이브를 연결한 뒤 다시 시도하세요.'
  //   응답 [0,0,2] → null, ask 3회
  // 손상 포인터 + 응답 1 → fallback, pointer 없음, pointer+'.broken-2026-12-04T00-00-00-000Z' 존재(now 고정)
});
test('설정 기록은 연속 호출에서 마지막 값만 남기고 임시 파일을 남기지 않는다',async()=>{
  const write=createPreferenceWriter(file);
  await Promise.all(['dark','light','system'].map(write));
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).theme,'system');
  assert.deepEqual(fs.readdirSync(dir).filter(n=>n.endsWith('.tmp')),[]);
});
```

- [x] **Step 2: 실패 확인**: `node --test tests/main-helpers.test.mjs`를 실행한다. 새 export가 없어 import 오류가 나고, 기존 함수의 단언이 FAIL이어야 한다.
- [x] **Step 3: 구현**
  - 예약어 판정은 첫 `.` 앞의 줄기를 `/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])$/i`로 검사한다. 걸리면 줄기 뒤에 `_`를 붙인다.
  - 금지 문자 치환 → `Array.from` 120 코드 포인트 절단 → `[. ]+$` 제거 → 빈 문자열이면 `'ScoreFolio'` 순서로 처리한다.
  - `main.mjs`는 `locateLibrary`, `writeLibraryPointer`, `createPreferenceWriter`를 import해 쓴다. 로직을 중복시키지 않는다.
- [x] **Step 4: 통과 확인**
  - `node --test tests/main-helpers.test.mjs`가 PASS여야 한다.
  - `npm test`와 `npm run lint`를 통과한다.
  - `timeout 300 node tests/windows-flow.mjs`와 `timeout 300 node tests/windows-library-import.mjs`가 PASS여야 한다. 시작과 복원 경로 회귀를 본다.
- [x] **Step 5: 커밋**: `fix(main): 파일 이름 예약어·절단과 위치 파일 오류 문구 정리, 테마 기록 직렬화`. 본문에 D009, D010, D014, D015, D011, D017을 적는다.

---

### Task 3: 대화상자 수명주기·버리기 확인

**모델:** Opus(데이터 무결성·닫기 계약). 리뷰도 Opus가 한다.

**항목**
- D088: `#modal` close에 `{once:true}`로 건 리스너 7곳이 이전 창의 늦은 close 이벤트에 소비될 수 있다.
  - 위치: `ui/document-session.mjs:81`, `ui/library.mjs:281`, `ui/version-settings.mjs:178`, `ui/shell.mjs:412,585,641,827`
  - `ui/songbooks.mjs:241,244`(closeDialog 직후 같은 작업에서 저장 확인으로 이어지는 경로)에서는 저장 확인이 즉시 취소로 끝나고 창만 남는다.
- D097: 열린 악보집을 삭제하는 동안 편집이 끼어들면, 초안 저장이 삭제 뒤에 착지한다. 그러면 다음 실행에서 삭제한 악보집이 "복구된 초안"으로 나타난다(`ui/shell.mjs:905-919`).
- D020: 다른 흐름이 저장·폐기하는 중에 창 닫기를 요청하면 안내 없이 무시된다.
- D021: 변경 없는 문서를 열고 창을 닫으면 닫히기 직전에 악보집 목록이 잠깐 그려진다(`canReplace`의 `setDoc(null)`).
- D091: `ui/controls.mjs:121` 주석 "새 확인이 오면 이전 확인은 취소로 끝낸다"는 실제 동작과 다르다. 실제로는 이전 확인의 선택값으로 끝낸다.
- D096(Q1): 버전 설정 창에 버리기 확인을 넣고, DESIGN.md:39의 적용 범위를 좁힌다.
- D089: 확인 재열기 테스트(`tests/windows-safety.mjs`의 '버릴지 묻는 창을 닫은 직후 다시 열어도…')가 [버리기] 전 상태를 단언하지 않는다.
- D090: body 초점 Esc 테스트의 검출력이 Chromium 내부 규칙에 달려 있다.
- D093: 저장 확인을 Esc로 닫는 경로의 테스트가 없다.

**Files:**
- Modify: `ui/controls.mjs`, `ui/document-session.mjs`, `ui/shell.mjs`(`deleteBook`, `confirmWindowClose`, close 리스너 4곳), `ui/library.mjs`(버전 설정 `:437-463`, `:281`), `ui/version-settings.mjs`(`:161-178`), `docs/DESIGN.md:39`
- Test: `tests/windows-safety.mjs`, `tests/windows-close-guard.mjs`, `tests/windows-workflow-flow.mjs`

**Interfaces:**
- Produces
  - `onModalClose(handler: () => void): () => void`(`ui/controls.mjs`)
    - `#modal`의 close 이벤트가 왔을 때 `$('modal').open`이면 늦은 이벤트로 보고 무시한 채 계속 기다린다.
    - 닫힌 상태에서 받은 첫 close에서 `handler`를 한 번 부르고 리스너를 해제한다.
    - 돌려준 함수는 리스너를 해제한다.
  - `guardModalInput({panel, closeGuards, title, message}): {cancel: () => Promise<void>, discard: () => Promise<boolean>}`(`ui/controls.mjs`)
    - 곡 설정의 기존 로직을 옮긴 것이다. 내용은 다음과 같다.
      - `panel` 안 `input,textarea,select` 값의 처음 스냅숏과 비교한다.
      - `confirmDialog({title,message,confirm:'버리기',cancel:'계속 편집',danger:true})`
      - Esc는 `onModalEscape`, `#modal` cancel은 `cancelKey`(inert면 묻지 않음)로 받는다.
      - `closeGuards`에 등록하고, `onModalClose`로 정리한다.
    - 곡 설정과 버전 설정이 함께 쓴다.
  - `session.closing: boolean`(document-session getter): `closingDocument` 값이다.
  - `canReplace({closing=false}={}): Promise<boolean>`: `closing`이 참이고 결과가 허용이면 `setDoc(null)`을 건너뛴다.

- [x] **Step 1: 실패하는 테스트 작성**

`tests/windows-safety.mjs`:

```js
test('#modal의 늦은 close 이벤트는 새로 연 창의 close 처리를 소비하지 않는다',()=>withApp(async ({win})=>{
  const r=await win.evaluate(async()=>{
    const c=await import('scorefolio://local/ui/controls.mjs');
    c.dialog('A');c.closeDialog();c.dialog('B');
    let fired=0;c.onModalClose(()=>fired++);
    await new Promise(r=>setTimeout(r,50));
    const stillOpen=document.getElementById('modal').open;
    c.closeDialog();await new Promise(r=>setTimeout(r,50));
    return {stillOpen,fired};
  });
  assert.deepEqual(r,{stillOpen:true,fired:1});
}));
test('악보집 목록에서 삭제를 확인하면 삭제가 끝날 때까지 화면을 잠근다',()=>withApp(async ({app,win,button,book})=>{
  // 메인에서 folio:holdAsset 처리기를 300ms 늦춘다(기존 _invokeHandlers 교체 패턴).
  // 악보집을 열고(변경 없음) 삭제를 확인한 직후:
  assert.equal(await win.evaluate(()=>document.querySelector('main').inert),true);
  // 삭제 완료 뒤:
  assert.equal(await win.evaluate(()=>window.folio.loadDraft()),null);
  assert.equal(await win.evaluate(()=>document.querySelector('main').inert),false);
}));
```

`tests/windows-close-guard.mjs`:
- '변경 없는 문서를 닫을 때 목록을 그리지 않고 허용으로 응답한다'
  - 메인에서 `folio:answerClose` 처리기를 응답만 기록하는 처리기로 바꾼다.
  - 편집 중인 깨끗한 문서에서 `requestClose`를 부른다.
  - 기록이 `[true]`이고, `#workspace`가 보이며 `#service-home`이 숨겨져 있는지 단언한다.
- '다른 흐름이 저장 안 함을 처리하는 중의 닫기 요청은 안내를 남긴다'
  - `folio:discardDraft`를 500ms 늦춘다.
  - dirty 문서에서 [뒤로] → [저장 안 함]을 고른 직후 `requestClose`를 부른다.
  - 상태가 `'진행 중인 작업이 끝난 뒤 다시 닫으세요.'`이고 앱이 살아 있는지 단언한다.
- '저장 확인을 Esc로 닫으면 문서와 편집 가능 상태를 유지한다'
  - dirty 문서에서 `requestClose` → 저장 확인에서 `Escape`를 누른다.
  - 확인 창이 숨겨지고, `main.inert===false`, 앱이 살아 있고, 입력 텍스트가 남아 있는지 단언한다.

`tests/windows-workflow-flow.mjs`:
- '라이브러리 버전 설정은 입력을 바꾼 뒤 Esc나 취소를 누르면 버릴지 묻는다'
  - BPM을 바꾸고 `Escape`를 누르면 `dialog` 이름 `'버전 설정 변경을 버릴까요?'`가 보인다.
  - [계속 편집]을 누르면 입력값이 유지된다. [버리기]를 누르면 창이 닫힌다.
  - 입력을 원래 값으로 되돌린 뒤 Esc를 누르면 확인 없이 닫힌다.

기존 테스트 보강:
- D089: windows-safety '버릴지 묻는 창을 닫은 직후 다시 열어도…'에서 [버리기] 클릭 전에 `assert.equal(await modal.isVisible(),true)`와 `assert.equal(await form.inputValue(),<입력값>)`을 추가한다.
- D090: windows-safety '라이브러리 악보 편집 창은 Esc를 거듭…'과 '곡 설정 창도 초점이 body로…'에 `assert.equal(await win.evaluate(()=>!document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))),true)`를 추가한다.

- [x] **Step 2: 실패 확인**
  - `timeout 300 node tests/windows-safety.mjs`에서 `onModalClose` 미정의, `inert` false, 초안 잔존으로 새 테스트가 FAIL해야 한다.
  - `timeout 300 node tests/windows-close-guard.mjs`에서 목록 표시와 안내 없음이 FAIL해야 한다. Esc 테스트는 이미 통과할 수 있다. 그것도 결과로 기록한다.
  - `timeout 300 node tests/windows-workflow-flow.mjs`에서 확인 창이 없어 FAIL해야 한다.
- [x] **Step 3: 구현**
  - `onModalClose`를 추가하고 D088의 7곳을 이 헬퍼로 바꾼다. `shell.mjs` `confirmWindowClose` 안에서 자신의 close를 기다리는 promise는 예외로 둔다.
  - `deleteBook`: 확인 직후 `main.inert=true`로 잠그고 `finally`에서 푼다. `holdAsset` 반복과 `deleteService`는 `session.enqueue(()=>…)` 안에서 실행한다.
  - `confirmWindowClose`: `canReplace` 호출 전에 `session.closing`이 참이면 `status('진행 중인 작업이 끝난 뒤 다시 닫으세요.')`를 보이고 `allow=false`로 둔다. 다른 경우는 `canReplace({closing:true})`를 부른다.
  - 곡 설정의 버리기 로직을 `guardModalInput`으로 옮기고, 버전 설정에 적용한다. 버전 설정의 문구는 다음과 같다.
    - title: `'버전 설정 변경을 버릴까요?'`
    - message: `'입력한 버전 정보가 라이브러리에 저장되지 않습니다.'`
  - D091 주석을 "새 확인이 오면 이전 확인은 그때까지의 선택(accepted)으로 끝낸다"로 고친다.
  - DESIGN.md:39 마지막 문장을 "여러 필드를 입력하는 창(곡 설정·버전 설정·악보 편집)에서 입력을 버리는 취소·Esc·창 닫기는 [계속 편집] [버리기]로 한 번 더 확인한다. 이름 하나만 입력하는 창은 바로 닫는다."로 바꾼다.
- [x] **Step 4: 통과 확인**
  - windows-safety, windows-close-guard, windows-workflow-flow, windows-workflow-dialogs, windows-songbooks, windows-gui를 각각 포그라운드에서 실행해 PASS를 확인한다. windows-safety와 windows-close-guard는 **3회 연속** 통과해야 한다.
  - `npm test`와 `npm run lint`를 통과한다.
  - `git grep -n "addEventListener('close'" ui/`로 남은 `#modal` once 리스너가 `confirmWindowClose`의 한 곳뿐인지 확인한다.
- [x] **Step 5: 커밋**
  - `fix(ui): 늦은 대화상자 close 이벤트와 악보집 삭제 중 편집 경쟁 차단`(D088, D097, D020, D021, D091, D089, D090, D093)
  - `feat(library): 버전 설정 입력을 버리기 전에 확인`(D096)
  - 두 커밋으로 나눈다.

---

### Task 4: 상태 표시·진행·접근성

**모델:** Sonnet

**항목**
- D032: PDF 진행 이벤트마다 `#status`(aria-live=polite)가 바뀌어 200페이지면 200번 낭독된다.
- D035: `status()`가 항상 `busy`를 떼서, 작업 중 다른 문구가 나오면 스피너가 사라진다.
- D069: 확인 대화상자에 `aria-describedby`가 없어 본문이 낭독되지 않을 수 있다.
- D070: `#pages`의 고정 `aria-controls="context-menu"`가 메뉴를 만들기 전에는 없는 요소를 가리킨다.
- D045: 강제 색 모드에서 색상표 hover 링이 시스템 색이 아닌 `--control-line`이다.
- D082: 어두운 테마에 `--shadow-color`가 다시 정의되지 않아 메뉴·팝오버 그림자가 보이지 않는다.
- D078: `withDialogSave`로 잠근 창(`aria-busy=true`)의 버튼이 흐려지지 않는다.
- D049: 누락 글자 창에서 NBSP·ZWSP 같은 보이지 않는 글자가 빈 칩으로 보이고 낭독되지 않는다.
- D067: 편집기 옵션·보기 영역에 초점이 있을 때 편집 메뉴의 실행 취소와 Ctrl+Z가 서로 다르게 동작한다(`noticeUndo`가 `#editor`만 제외).
- D108: 복원 뒤 상태 문구가 이전 라이브러리 파일이 남아 있다는 것을 알리지 않는다.

**Files:**
- Modify: `ui/controls.mjs`(`status`, `confirmElement`·`confirmDialog`), `ui/shell.mjs`(`api.onProgress` `:376-382`, `noticeUndo` `:1075`, 복원 문구 `:1021`), `ui/index.html:93`, `ui/style.css`, `ui/editor.css:204-220`, `ui/missing-glyphs.mjs:9-10`, `docs/DESIGN.md`(팔레트 절·토큰)
- Test: `tests/windows-safety.mjs`, `tests/windows-page-actions.mjs`, `tests/editor-ui.test.mjs`, `tests/windows-missing-glyphs.mjs`, `tests/windows-songbooks.mjs`, `tests/windows-library-import.mjs`

**Interfaces:**
- Consumes: Task 3의 `onModalClose`(필요하면).
- Produces
  - `status(text, error=false)`: 오류가 아니고 `busyCommands.size>0`이면 `.busy`를 유지한다.
  - 진행 문구 갱신: `done===total`이거나 마지막 갱신에서 1000ms가 지났을 때만 `#status`를 바꾼다. 상수는 `progressIntervalMs=1000`이다.
  - 확인 창 본문 `<p id="confirm-message">`를 `aria-describedby="confirm-message"`로 연결한다.

- [x] **Step 1: 실패하는 테스트 작성**

`tests/windows-safety.mjs`:
- '진행 이벤트가 몰려도 상태 문구는 1초에 한 번만 바뀌고 마지막 값을 보인다'
  - 메인에서 `folio:exportPdf`를 바꾼다. 새 처리기는 진행 200건(`{task:'exportPdf',done:i,total:200}`)을 연속으로 보내고, 해제 신호까지 기다렸다가 `false`를 돌려준다.
  - `#status`에 MutationObserver를 단다.
  - 단언: 처음 300ms 동안 변경 ≤ 3회, 최종 텍스트 `'PDF 만드는 중… 200 / 200페이지'`, `.busy` 있음.
  - 이어서 `import('scorefolio://local/ui/controls.mjs')`의 `status('다른 문구')`를 부른 뒤 `.busy`가 남아 있는지 단언한다(D035). 해제 뒤에는 `.busy`가 없어야 한다.
- '확인 대화상자는 본문을 설명으로 연결한다'
  - 악보집 삭제 확인에서 `aria-describedby`가 `'confirm-message'`이고, 그 요소의 텍스트가 본문인지 단언한다.
- '편집기 옵션 영역에 초점이 있으면 편집 메뉴 실행 취소가 되돌리기 알림을 실행하지 않는다'
  - 악보집 A를 삭제해 알림을 띄운다. 악보집 B를 열고 `#editor-options` 안 컨트롤에 초점을 둔 뒤 편집 > 실행 취소를 누른다.
  - A가 목록에 없고 알림이 남아 있는지 단언한다.

`tests/windows-page-actions.mjs`:
- '#pages는 메뉴를 열기 전에는 aria-controls가 없고 열면 context-menu를 가리킨다'

`tests/editor-ui.test.mjs`(서브테스트):
- '강제 색 모드에서는 밝은·어두운 테마 모두 색상표 hover 링이 시스템 색이다'
  - `emulateMedia({forcedColors:'active'})` 뒤 비선택 칩에 hover한다.
  - `getComputedStyle(chip).boxShadow`에 `color:CanvasText` 탐침 요소의 계산값 rgb가 들어 있는지 단언한다.
  - `document.documentElement.dataset.effectiveTheme='dark'`에서도 같은 단언을 반복한다.

`tests/windows-missing-glyphs.mjs`:
- 보이지 않는 글자 칩 확인
  - `import('scorefolio://local/ui/missing-glyphs.mjs')`의 `showMissingGlyphs({file:'x.pdf',missingGlyphs:[{char:'\u00A0',code:'U+00A0',pages:[{index:0}]}],songName:()=>'곡'})`를 부른다.
  - 칩 텍스트 `'␣'`, `aria-label` `'보이지 않는 문자 U+00A0'`을 단언한다.

`tests/windows-songbooks.mjs`:
- 폴더 이름 변경 저장 중 흐림 확인
  - `folio:renameFolder`를 500ms 늦춘다.
  - 저장 중 [변경] 버튼의 `getComputedStyle(...).opacity`가 `'0.45'`인지 단언한다.

`tests/windows-library-import.mjs`:
- 기존 복원 시나리오의 상태 단언을 `'검증된 라이브러리로 전환했습니다. 이전 라이브러리 파일은 그대로 남아 있습니다.'`로 바꾼다.

- [x] **Step 2: 실패 확인**: 위 스크립트를 각각 `timeout 300 node …`로 실행해 새 단언이 FAIL인지 확인한다. 결과를 진행 기록에 남긴다.
- [x] **Step 3: 구현**
  - D032·D035: 위 Interfaces대로 한다.
  - D069: `confirmDialog`가 본문 `<p>`에 `id='confirm-message'`를 주고, `confirmElement`가 `aria-describedby`를 설정한다.
  - D070: `ui/index.html:93`의 `aria-controls="context-menu"`를 지운다.
  - D045
    - `@media (forced-colors: active)` 블록에 `.color-palette__swatch:hover .color-palette__chip { box-shadow: 0 0 0 2px Canvas, 0 0 0 3px CanvasText; }`를 넣는다. 어두운 테마 선택자도 같이 둔다.
    - DESIGN.md 팔레트 절의 강제 색 모드 문장에 "hover 링은 `CanvasText`"를 덧붙인다.
  - D082: `:root[data-effective-theme=dark]`에 `--shadow-color: #0009;`를 둔다. DESIGN.md 토큰 설명에 어두운 그림자 값을 적는다.
  - D078: `ui/style.css`에 `[aria-busy=true] button { opacity: .45; cursor: default; }`를 추가한다.
  - D049: 글자가 `/[\p{White_Space}\p{Cf}]/u`에 맞으면 칩 텍스트는 `'␣'`, `aria-label`은 `'보이지 않는 문자 '+code`로 한다.
  - D067: `noticeUndo`의 제외 조건을 `target?.closest('#editor,#editor-options,#editor-view-controls')`로 바꾼다.
  - D108: 복원 완료 문구를 위 테스트 문구로 바꾼다.
- [x] **Step 4: 통과 확인**
  - 변경한 스크립트와 windows-ux-redesign, windows-viewport를 포그라운드에서 실행해 PASS를 확인한다.
  - `npm test`(editor-ui 포함)와 `npm run lint`를 통과한다.
- [x] **Step 5: 커밋**
  - `fix(ui): 진행 낭독 간격과 작업 중 진행 표시 유지, 확인 창 설명 연결`(D032, D035, D069, D070, D067, D108)
  - `style(ui): 강제 색 hover 링·어두운 그림자·저장 중 버튼 흐림·보이지 않는 글자 칩`(D045, D082, D078, D049)
  - 두 커밋으로 나눈다.

---

### Task 5: 편집기 다중 선택·미리보기 캐시

**모델:** Sonnet

**항목**
- D055: 방향키 이동 묶음(`nudge`)이 창 초점을 잃거나 `show()`로 페이지를 바꿔도 끝나지 않는다. 다음 이동이 이전 실행 취소 단계에 합쳐진다.
- D056: 붙여넣기 횟수가 페이지를 바꿔도 이어서 센다. 누적 오프셋(+9pt×횟수)이 여백 제한을 받지 않아 객체가 페이지 밖으로 나간다.
- D057: 마킹을 여러 개 고르면 "N개 선택 · …" 안내가 사라진다.
- D058: 다중 선택에서 불투명도 입력이 첫 항목 값만 보인다. 다중 불투명도 변경 테스트도 없다.
- D059: 값이 바뀌지 않는 다중 속성 편집도 빈 실행 취소 단계를 만든다.
- D062: 미리보기 캐시 오류 경로가 동일성을 확인하지 않고 항목을 지워, 다른 요청의 성공 항목을 revoke 없이 잃는다(blob URL 누수).
- D063: `editor-ui` 휠 테스트의 `repaints<=1`이 0회(렌더링 누락)도 통과시킨다.

**Files:**
- Modify: `ui/editor.mjs`(`:212` nudge, `:280` note, `:305` opacity, `:703-720` paste, `:1005-1020` editStyle, `:1209` blur, `:1313` show)
- Modify: `ui/scene.mjs:205-208`
- Test: `tests/editor-ui.test.mjs`, `tests/graphics-ui.test.mjs`

**Interfaces:**
- Consumes: 기존 `pasteItems(clipboard, items, generate, count)`(`domain/editor.mjs:277`), `prepareSelectionMove(items, selectedIds, from, measure)`. 시그니처는 바꾸지 않는다.
- Produces: 없다(내부 변경).
- 붙여넣기 결정
  - `paste()`는 `pasteItems(...,0)`으로 제자리 사본을 만든다.
  - 그다음 `prepareSelectionMove([...page.items,...copies], copyIds, {x:0,y:0}, measureMarkText).apply({x:9*n,y:9*n})`로 여백 안까지만 옮긴다.
  - `n`은 같은 페이지에서 붙여넣은 횟수다. `clipboard.pastePage!==page.id`이면 1부터 다시 센다.

- [x] **Step 1: 실패하는 서브테스트 작성**(`tests/editor-ui.test.mjs`)
  - '창 초점을 잃은 뒤의 방향키 이동은 새 실행 취소 단계가 된다'
    - 객체를 선택하고 `keyboard.down('ArrowRight')`를 누른다.
    - `window.dispatchEvent(new Event('blur'))`를 보낸 뒤 `keyboard.up`, 다시 `press('ArrowRight')`를 누른다.
    - Ctrl+Z 한 번 뒤 `x === 처음x+1`인지 단언한다.
  - '붙여넣기 오프셋은 여백 안에서 멈추고 다른 페이지에서는 처음부터 센다'
    - Ctrl+V를 70회 누른다.
    - 마지막 사본의 오른쪽 끝이 `종이 너비 - 여백` 이하인지 단언한다.
    - `editor.show(다른 페이지)`로 바꾼 뒤 Ctrl+V를 누르고, 사본이 원본에서 +9pt인지 단언한다.
  - 'Ctrl로 마킹 두 개를 고르면 N개 선택 안내를 보인다'
    - note가 보이고, 텍스트가 `'2개 선택 · Ctrl 또는 Shift를 누른 채 클릭해 선택을 바꾸세요.'`인지 단언한다.
  - '불투명도가 다른 마킹을 함께 고르면 빈 값으로 보이고 바꾸면 한 번에 실행 취소된다'
    - 입력 `value===''`, `placeholder==='여러 값'`인지 단언한다.
    - 50을 입력하면 둘 다 0.5가 되고, Ctrl+Z 한 번으로 둘 다 원래 값으로 돌아오는지 단언한다.
  - '값이 바뀌지 않는 다중 속성 편집은 실행 취소 기록을 남기지 않는다'
    - 새 페이지에서 불투명도 100인 마킹 2개를 고르고 100을 다시 적용한다.
    - `[data-act=undo]`가 `disabled`인지 단언한다.
  - 기존 '…연속 이벤트는 프레임당 한 번만 다시 그린다'의 `many.repaints<=1`을 `assert.equal(many.repaints,1)`로 바꾼다(D063).
- `tests/graphics-ui.test.mjs`
  - '같은 이미지를 다른 배율로 동시에 읽다 하나가 실패해도 성공 항목을 캐시에 남긴다'
    - `getAsset` 모의: 첫 호출은 10ms 뒤 PNG, 두 번째 호출은 20ms 뒤 reject.
    - 배율이 다른 두 `renderPage`를 동시에 부른다. 모두 끝난 뒤 같은 악보를 다시 그린다.
    - `getAsset` 호출 수가 2회이고, `URL.revokeObjectURL` 스파이에 첫 href가 없는지 단언한다.
- [x] **Step 2: 실패 확인**
  - `node --test tests/editor-ui.test.mjs`와 `node --test tests/graphics-ui.test.mjs`를 실행해 새 서브테스트가 FAIL인지 확인한다.
  - repaints 단언은 지금도 통과할 수 있다(강화 단언). 그 결과도 기록한다.
- [x] **Step 3: 구현**
  - D055: `window` blur 처리기와 `show()`에서 `nudge=null`로 초기화한다.
  - D056: 위 "붙여넣기 결정"대로 한다.
  - D057: `note.hidden=!page || Boolean(style && !isStroke(mode) && !multi)`.
  - D058: 섞인 값이면 `options.opacity.value=''`, `placeholder='여러 값'`. 아니면 `placeholder=''`.
  - D059: `editStyle` 다중 경로에서 바뀐 항목이 없으면 `applyItems`를 부르지 않는다.
  - D062: 오류 경로에서 `entries.get(k)===entry`일 때만 지운다.
- [x] **Step 4: 통과 확인**
  - `node --test --test-concurrency=1 tests/editor-ui.test.mjs`를 **20회 연속** 실행해 실패가 0이어야 한다(화면 맞춤 수정 때와 같은 기준).
  - `npm test`와 `npm run lint`를 통과한다.
- [x] **Step 5: 커밋**: `fix(editor): 방향키 묶음·붙여넣기 오프셋·다중 선택 표시 정리와 미리보기 캐시 오류 경로 수정`(D055–D059, D062, D063)

---

### Task 6: 곡 목록 F2·조옮김 경고

**모델:** Sonnet

**항목**
- D074: 곡 순서에서 F2로 이름을 고치는 중 다른 곡 행을 누르면, 이름은 적용되지만 blur 뒤 목록을 다시 그리면서 click이 사라져 그 행이 선택되지 않는다.
- D076: 조옮김 계산기의 장·단조 불일치 경고가 코드 진행을 입력한 뒤에만 보인다.
- D077: `ui/shell.mjs:989`의 `minor` 판정이 `domain/chords.mjs` `keyModeMismatch`의 `isMinor`를 복제한다.

**Files:**
- Modify: `domain/chords.mjs:47-54`, `ui/shell.mjs:984-1003`, `ui/entry-list.mjs:25-45`
- Test: `tests/chords.test.mjs`, `tests/windows-workflow-flow.mjs`

**Interfaces:**
- Produces: `export function isMinorKey(key: string): boolean`(`domain/chords.mjs`)
  - `trim()` 뒤 `m`으로 끝나면 true다.
  - 근음이 틀리면 `note()`와 같은 오류(`'조와 음이름을 확인하세요.'`)를 던진다.
  - `keyModeMismatch`와 shell이 함께 쓴다.

- [x] **Step 1: 실패하는 테스트 작성**
  - `tests/chords.test.mjs` 'isMinorKey는 공백을 무시하고 m으로 끝나는 키를 단조로 본다'
    - `assert.equal(isMinorKey(' Am '),true)`, `assert.equal(isMinorKey('C'),false)`
    - `assert.throws(()=>isMinorKey('H'),{message:'조와 음이름을 확인하세요.'})`
  - `tests/windows-workflow-flow.mjs`
    - '조옮김 계산기는 코드 없이 키만 골라도 장·단조 불일치를 알린다'
      - 시작 키 `Am`, 목표 키 `C`, 코드는 빈 값으로 둔다.
      - 메시지에 `'시작 키는 단조, 목표 키는 장조입니다.'`가 들어 있고, 계산 결과가 비어 있고, [결과 복사]가 비활성인지 단언한다.
    - 'F2로 곡명을 고치는 중 다른 곡 행을 누르면 이름을 적용하고 누른 행을 선택한다'
      - 1번 행에서 F2를 누르고 이름을 바꾼 뒤 2번 행을 클릭한다.
      - 1번 행 이름이 바뀌고, 2번 행이 선택(`aria-selected="true"` 또는 기존 선택 표시)되고, 초점이 2번 행에 있는지 단언한다.
- [x] **Step 2: 실패 확인**: `node --test tests/chords.test.mjs`와 `timeout 300 node tests/windows-workflow-flow.mjs`의 새 테스트가 FAIL이어야 한다.
- [x] **Step 3: 구현**
  - `isMinorKey`를 export하고 `keyModeMismatch`가 쓰게 한다.
  - shell의 `minor`를 지우고 `isMinorKey`를 쓴다.
  - 계산기 `show()`
    - 두 키가 해석되면 입력이 없어도 `keyModeMismatch`를 평가해 경고를 보인다.
    - 키 해석 오류는 지금처럼 메시지로 보인다.
    - 결과와 복사는 코드가 있을 때만 채운다.
  - F2 blur 적용은 목록 전체를 다시 그리지 않고 해당 행 라벨만 갱신한다. 그게 어렵다면 적용을 `setTimeout(…,0)`으로 미뤄 click이 먼저 처리되게 한다. 구현자는 고른 방식을 커밋 본문에 적는다.
- [x] **Step 4: 통과 확인**
  - 위 테스트가 PASS여야 한다.
  - `timeout 300 node tests/windows-workflow-dialogs.mjs`가 PASS여야 한다.
  - `npm test`와 `npm run lint`를 통과한다.
- [x] **Step 5: 커밋**: `fix(workflow): 조옮김 키 불일치 경고를 키 선택 시점에 표시하고 F2 적용 중 클릭한 행 선택`(D074, D076, D077)

---

### Task 7: 좌표·PDF·문서 검증

**모델:** Opus. `feat/pdf-two-up` 병합 뒤 시작한다. 줄 번호는 병합 뒤 다시 찾는다.

**항목**
- D031: PDF 내보내기 `finally`에서 pdfjs `loadingTask.destroy()`가 거부되면 처리되지 않은 거부가 원래 오류를 가린다. 코드는 `asset.source.then(source => source.loadingTask.destroy(), () => {})`다.
- D052: `domain/store-document.mjs` `validMark`가 `scoreSpace`의 형식(불리언 true)과 허용 종류(mask·highlight)를 검사하지 않는다. 손상되거나 손으로 고친 문서에서 text·part에 붙으면 비균등 행렬이 적용된다.
- D053: 점 없이 x·y·w·h로 저장된 선분형 형광펜의 `toScoreSpace` 회귀 테스트가 없다.
- D050: 결정 기록(`docs/decisions/first-release.md`의 형광펜 굵기 문단)에 변환 순간의 굵기 변화가 빠져 있다.

**Files:**
- Modify: `app/pdf.mjs`(`exportPdf`의 `finally`), `domain/store-document.mjs`(`validMark`), `docs/decisions/first-release.md`
- Test: `tests/document.test.mjs`, `tests/editor.test.mjs`, `tests/graphics.test.mjs`

**Interfaces:**
- Consumes: `toScoreSpace(score, item)`(`domain/geometry.mjs`), `checkDocument(doc)`(`domain/store-document.mjs`). 시그니처는 바꾸지 않는다.
- Produces: `validMark` 규칙 추가. `item.scoreSpace !== undefined`이면 `item.scoreSpace === true`이고 kind가 `mask`나 `highlight`여야 한다. 아니면 기존 오류 `'마킹의 종류, 좌표 또는 스타일을 확인해 주세요.'`를 던진다.

- [x] **Step 1: 저장 경로 확인**
  - `git grep -n scoreSpace domain ui app`을 실행한다.
  - `scoreSpace`를 쓰는 곳이 `true`만 넣고 mask·highlight에만 붙이는지 확인한다(현재 `ui/editor.mjs`의 새 마킹, `domain/editor.mjs` switchParent, `domain/geometry.mjs` toScoreSpace).
  - 다른 경로가 있으면 규칙을 바꾸기 전에 기록하고 멈춘다.
- [x] **Step 2: 실패하는 테스트 작성**
  - `tests/document.test.mjs` '편집기가 만든 scoreSpace 가림·형광펜은 문서 검증을 통과한다'(Review Focus)
    - 기존 `doc` fixture에 `toScoreSpace`로 변환한 mask와 highlight를 넣는다.
    - `assert.doesNotThrow(()=>checkDocument(doc))`.
  - `tests/document.test.mjs` 'scoreSpace는 true이고 가림·형광펜에만 허용한다'
    - text에 `scoreSpace:true`, mask에 `scoreSpace:'yes'`를 각각 넣는다.
    - `assert.throws(...,{message:'마킹의 종류, 좌표 또는 스타일을 확인해 주세요.'})`.
  - `tests/editor.test.mjs` 'toScoreSpace는 점 없이 저장된 선분형 형광펜의 페이지 위치를 보존한다'
    - `{kind:'highlight',parentId:score.id,anchor:{x:30,y:40},x:2,y:3,w:20,h:0,size:9}`를 `{...score,w:150,angle:90}`에서 변환한다.
    - 시작점 `(x,y)`와 끝점 `(x+w,y+h)`의 `pagePoint`가 변환 전후에 같은지(기존 `close` 헬퍼) 단언한다.
    - `converted.size===9`, `converted.scoreSpace===true`를 단언한다.
- [x] **Step 3: 실패 확인**
  - `node --test tests/document.test.mjs`에서 'scoreSpace는 true이고…'가 FAIL이어야 한다(지금은 통과시켜 throw가 없다).
  - 나머지 두 테스트는 회귀 고정용이다. 처음부터 PASS인 것이 정상이며 그렇게 기록한다.
- [x] **Step 4: 구현**
  - `validMark`에 위 규칙을 넣는다.
  - `pdf.mjs` `finally`의 정리를 `asset.source.then(source => source.loadingTask.destroy()).catch(() => {})`로 바꾼다. destroy 거부를 재현할 수단이 없으므로 RED는 생략한다. 리뷰어가 코드로 확인하게 진행 기록에 적는다.
  - D050: 결정 기록의 형광펜 굵기 문단 끝에 다음 문장을 덧붙인다. "이미 비균등하게 늘어난 악보에 붙은 기존 형광펜은 scoreSpace로 변환되는 순간(회전·자르기처럼 배율을 바꾸지 않는 편집 포함) 선 굵기가 방향에 따라 달라 보일 수 있다."
- [x] **Step 5: 통과 확인**
  - `node --test tests/document.test.mjs tests/editor.test.mjs tests/graphics.test.mjs`가 PASS여야 한다.
  - `npm test`와 `npm run lint`를 통과한다.
  - `timeout 300 node tests/windows-pages.mjs`와 `timeout 300 node tests/windows-missing-glyphs.mjs`가 PASS여야 한다.
- [x] **Step 6: 커밋**: `fix(document): scoreSpace 표시 검증과 PDF 정리 오류가 원래 오류를 가리지 않게 수정`(D031, D052, D053, D050)

---

### Task 8: 창 수명주기·업데이트 안전망

**모델:** Sonnet. 리뷰는 Opus(닫기 계약). `feat/pdf-two-up` 병합 뒤 시작한다.

**항목**
- D022: 렌더러가 중단된 뒤 X를 누르면 죽은 렌더러에 확인을 보내고 10초를 기다린다.
- D040: 첫 로드 중 렌더러가 중단되면 시작 오류 없이 흰 창이 남는다.
- D023: `quitAndInstall()`이 예외 없이 반환한 뒤 앱이 끝나지 않으면 `allowQuit(true)`가 남는다. 이후 닫기는 저장 확인을 건너뛴다.
- D019: 수신 확인 전에 렌더러가 멈췄을 때 10초 뒤 강제로 닫는 경로에 자동 테스트가 없다.
- D037: 시작 실패 화면의 [백업에서 복원] 버튼에 GUI 테스트가 없다.

**Store 호환 규칙**
- 업데이트 변경은 `app/updates.mjs` 안에서만 한다.
- `app/main.mjs`에서는 `close` 처리기와 첫 `loadURL` 구간만 고친다.
- `const updater=…`과 `createUpdates(...)` 줄은 건드리지 않는다.

**Files:**
- Modify: `app/main.mjs`(`windowRef.on('close',…)`, 첫 로드 `try/catch`), `app/updates.mjs`(`installUpdate`)
- Create: `tests/fixtures/crash-first-load.cjs`, `tests/fixtures/fail-first-list.cjs`
- Test: `tests/updates.test.mjs`, `tests/windows-close-guard.mjs`, `tests/windows-startup-load.mjs`

**Interfaces:**
- Produces
  - `app/updates.mjs`: 모듈 상수 `installTimeoutMs = 30000`.
    - `installUpdate()` 성공 경로에서 `setTimeout(...).unref?.()`로 타이머를 건다.
    - 시간이 다 되면 `allowQuit(false)` 뒤 `fail('installUpdate','설치를 시작하지 못했습니다. 다시 시도하세요.')`.
  - 시작 오류 문구: `'화면을 표시하는 프로세스가 중단되었습니다. 앱을 다시 실행하세요.'`. 기존 `start().catch`가 `showErrorBox`로 보인다.

- [x] **Step 1: 실패하는 테스트 작성**
  - `tests/updates.test.mjs` '설치 프로그램이 앱을 끝내지 않으면 30초 뒤 창 닫기 확인을 되돌리고 오류를 알린다'
    - `setup`에 `allowQuit` override를 넘길 수 있게 한다.
    - `t.mock.timers.enable({apis:['setTimeout']})`.
    - 다운로드 뒤 `installUpdate()`를 부르면 `allowed` 기록이 `[true]`다.
    - `t.mock.timers.tick(30000)` 뒤 기록이 `[true,false]`이고, `updateState()`가 `{phase:'error', retryAction:'installUpdate', message:'설치를 시작하지 못했습니다. 다시 시도하세요.'}`를 포함하는지 단언한다.
  - `tests/windows-close-guard.mjs`
    - '렌더러가 중단된 창은 X를 누르면 바로 닫힌다'
      - '준비됨' 뒤 `webContents.forcefullyCrashRenderer()`를 부른다.
      - `isCrashed()`가 true가 될 때까지 기다린 뒤 `requestClose`를 부른다.
      - `within(exited,3000,'중단된 창이 바로 닫혀야 합니다')`.
    - '수신 확인 전에 렌더러가 멈추면 10초 뒤 창을 닫는다'
      - `win.evaluate(()=>{setTimeout(()=>{const e=Date.now()+15000;while(Date.now()<e);},0);})`로 렌더러를 멈춘다.
      - `requestClose`를 부르고 경과 시간이 9500ms 이상 13000ms 이하인지 단언한다.
  - `tests/windows-startup-load.mjs`
    - '첫 로드 중 렌더러가 중단되면 시작 오류를 알린다'
      - 픽스처 `crash-first-load.cjs`는 `fail-first-load.cjs`처럼 오류 상자와 `app.quit`을 기록한다. 그리고 `app.on('web-contents-created',(_e,c)=>c.once('did-start-loading',()=>c.forcefullyCrashRenderer()))`를 건다.
      - `__errors`가 `['ScoreFolio 시작 오류: 화면을 표시하는 프로세스가 중단되었습니다. 앱을 다시 실행하세요.']`인지 단언한다.
    - '첫 로드가 끝난 뒤의 렌더러 중단은 시작 오류가 아니다'(Review Focus)
      - '준비됨' 뒤 `forcefullyCrashRenderer()`를 부르고 1초 기다린다.
      - `__errors`가 `[]`인지 단언한다.
    - '시작 실패 화면의 백업에서 복원은 검증된 백업으로 라이브러리를 연다'
      - 먼저 일반 실행으로 악보집 하나를 저장하고, 그 `library.sqlite`를 백업 파일로 복사한다.
      - 픽스처 `fail-first-list.cjs`로 `ipcMain.handle`을 감싸 첫 `folio:list`만 실패시킨다.
      - `dialog.showOpenDialog`를 스텁해 [백업 파일], [빈 폴더]를 차례로 돌려준다.
      - [백업에서 복원]을 누른 뒤 '준비됨'과 저장한 악보집 열기 버튼이 보이는지 단언한다.
- [x] **Step 2: 실패 확인**
  - `node --test tests/updates.test.mjs`에서 새 테스트가 FAIL이어야 한다.
  - `timeout 300 node tests/windows-close-guard.mjs`에서 중단 창 닫기가 3초를 넘겨 FAIL이어야 한다. 10초 테스트는 이미 통과할 수 있다(회귀 고정).
  - `timeout 300 node tests/windows-startup-load.mjs`에서 첫 로드 중단 테스트가 FAIL이어야 한다. 시작 실패 복원 테스트는 회귀 고정용이다.
- [x] **Step 3: 구현**
  - close 처리기에서 `quitWithoutPrompt||quitAllowed` 확인 다음에 `if(windowRef.webContents.isCrashed()){quitAllowed=true;return;}`를 넣는다. preventDefault하지 않으므로 바로 닫힌다.
  - 첫 로드: `render-process-gone`을 한 번 기다리는 promise와 `loadURL`을 `Promise.race`로 돌린다. 중단이 먼저 오면 위 시작 오류 문구로 throw한다. `finally`에서 리스너를 해제한다.
  - `installUpdate` 타이머는 Interfaces대로 둔다.
- [x] **Step 4: 통과 확인**
  - 세 스크립트와 `timeout 300 node tests/windows-app-update.mjs`가 PASS여야 한다. windows-close-guard는 3회 연속 통과해야 한다.
  - `npm test`와 `npm run lint`를 통과한다.
- [x] **Step 5: 커밋**: `fix(main): 중단된 렌더러 창 즉시 닫기·첫 로드 중단 시작 오류, 업데이트 설치 무응답 복구`(D022, D040, D023, D019, D037)

---

### Task 9: 로그오프·종료와 무응답 렌더러

**모델:** Opus. Task 8 뒤에 한다.

**항목**
- D026(Q2): Windows 로그오프·종료 때 묻지 않는다. 입력을 확정하고 초안을 저장한 뒤 종료한다. 지금은 일반 닫기처럼 확인을 요청해 종료를 막을 수 있다.
- D115: 렌더러가 닫기 수신 확인을 보낸 뒤 영구히 멈추면 `closeRequested`가 참으로 남아 두 번째 X가 무시된다.

**Files:**
- Modify: `app/main.mjs`(창 이벤트 처리기), `app/preload.cjs`(`onSessionEnding`, `sessionSaved`), `ui/shell.mjs`(`persistForSessionEnd`)
- Test: `tests/windows-close-guard.mjs`

**Interfaces:**
- Produces
  - 메인 상태 `sessionEnding: boolean`.
    - `windowRef.on('query-session-end', …)`에서 참으로 둔다. preventDefault하지 않는다.
    - 이후 `close`에서 `sessionEnding`이면 다음 순서로 처리한다.
      - preventDefault하고 렌더러에 `folio:sessionEnding`을 보낸다.
      - `folio:sessionSaved` 응답이나 3000ms 중 먼저 오는 쪽에서 `quitAllowed=true; windowRef.destroy()`.
  - preload
    - `onSessionEnding(callback): () => void`
    - `sessionSaved(): Promise<void>`(`names`에 추가)
  - `ui/shell.mjs`: `async function persistForSessionEnd(): Promise<void>`
    - 열린 확인·대화상자는 건드리지 않는다.
    - `settleDocument()` 뒤 `doc&&session.dirty`이면 `api.saveDraft(structuredClone(doc))`.
    - 실패해도 `finally`에서 `api.sessionSaved()`를 부른다.
  - D115: 메인이 `unresponsive`/`responsive`로 `rendererUnresponsive`를 추적한다. `closeRequested` 중 두 번째 `close`가 오고 `rendererUnresponsive`이면 `quitAllowed=true; destroy()`.
  - 이 코드는 업데이트·Store 분기와 무관한 창 이벤트에만 둔다.

- [x] **Step 1: 실기 진단(코드 변경 없음, scratchpad)**
  - 개발 빌드를 띄우고 PowerShell P/Invoke로 창 HWND에 `WM_QUERYENDSESSION`(0x11), `WM_ENDSESSION`(0x16, wParam=1)을 보낸다.
  - 메인 로그로 다음을 기록한다.
    - Electron `query-session-end`·`session-end` 발생 여부
    - 이어서 `close`가 오는지
    - `WM_ENDSESSION`을 처리한 뒤 프로세스가 몇 ms 안에 끝나는지
  - 결과를 `.superpowers/sdd/2026-12-04-deferred-fixes/session-end-probe.md`에 남긴다.
  - `close`가 오지 않고 프로세스가 바로 끝나면, Step 3 설계를 "`query-session-end`에서 즉시 `folio:sessionEnding`을 보내고 `session-end`에서 최대 3000ms 동기 대기 없이 `quitAllowed=true`"로 바꾼다. 그 결정을 진행 기록에 적는다.
  - 같은 방식으로 D115 진단도 한다. 렌더러를 수신 확인 뒤 바쁜 루프로 멈췄을 때 Electron 45가 `unresponsive`를 내는지와 그 시간을 기록한다. 이벤트가 오지 않으면 D115는 "재현 수단 없음"으로 기록하고 구현에서 뺀다.
- [x] **Step 2: 실패하는 테스트 작성**(`tests/windows-close-guard.mjs`)
  - '로그오프가 시작되면 묻지 않고 확정 전 입력을 초안으로 저장한 뒤 닫고, 다음 실행에서 복구한다'
    - 텍스트를 확정하지 않은 채(`typeText`) 메인에서 `BrowserWindow.getAllWindows()[0].emit('query-session-end',{preventDefault(){},reasons:['logoff']})` 뒤 `requestClose`를 부른다.
    - `within(exited,4000,…)`, 저장 확인 창이 한 번도 보이지 않았는지 단언한다.
    - 재실행 뒤 상태가 `'편집 중이던 초안을 복구했습니다.'`이고 텍스트가 남아 있는지 단언한다.
  - '저장 중에 로그오프가 시작돼도 입력은 저장본이나 초안 중 하나에 남는다'(Review Focus)
    - `folio:saveService`를 1000ms 늦춘다. [저장]을 누른 직후 위와 같이 세션 종료와 닫기를 보낸다.
    - 재실행 뒤 `savedBook`이나 `loadDraft()`의 `pageTexts`에 입력이 들어 있는지 단언한다.
  - (D115, Step 1에서 재현된 경우만) '수신 확인 뒤 렌더러가 응답하지 않으면 두 번째 X로 닫는다'
    - dirty 문서에서 `requestClose`를 부르고 확인 창이 뜬 뒤 렌더러를 바쁜 루프로 멈춘다.
    - `unresponsive`를 기다린 뒤 `requestClose`를 부르고 `within(exited,3000,…)`.
- [x] **Step 3: 실패 확인**: `timeout 300 node tests/windows-close-guard.mjs`에서 새 테스트가 FAIL이어야 한다. 저장 확인이 떠서 닫히지 않아야 한다.
- [x] **Step 4: 구현**: Interfaces대로 구현한다. Step 1 결과가 다르면 진행 기록에 적은 설계대로 구현한다. 주석에 Windows 세션 종료 순서와 3초 제한의 이유를 적는다.
- [x] **Step 5: 통과 확인**
  - windows-close-guard를 3회 연속, windows-app-update와 windows-safety를 한 번 통과시킨다.
  - `npm test`와 `npm run lint`를 통과한다.
  - 실제 로그오프 1회 확인은 Task 11 재QA 항목으로 넘긴다.
- [x] **Step 6: 커밋**: `fix(main): 로그오프·종료 때 확인 없이 초안을 저장하고 닫기, 무응답 렌더러 닫기`(D026, D115)

---

### Task 10: GUI 테스트 공백과 대기 제한

**모델:** Sonnet

**항목**
- D016: `tests/windows-flow.mjs:428-430`이 두 번째 인스턴스의 종료를 시간 제한 없이 기다린다.
- D111: 라이브러리 "버전 PDF"(위치가 링크 없는 글)와 미리보기 PDF(위치 링크 → 페이지 이동) 경로의 누락 글자 창에 자동 GUI 테스트가 없다.

**Files:**
- Modify: `tests/windows-flow.mjs`, `tests/windows-missing-glyphs.mjs`

**Interfaces:**
- 테스트만 바꾼다.
- windows-flow는 `single.close()` 앞뒤와 두 번째 인스턴스 spawn·exit 시각을 `console.log('[timing] …', ms)`로 남긴다. Task 11의 D113 진단 자료로 쓴다.

- [x] **Step 1: 테스트 수정**
  - D016: `await exited`를 `Promise.race([exited, 15초 타이머])`로 바꾼다. 시간이 지나면 `second.kill()` 뒤 `throw new Error('두 번째 인스턴스가 15초 안에 끝나지 않았습니다.')`.
  - D111: windows-missing-glyphs에 두 시나리오를 추가한다.
    - 라이브러리 경로: 곡 라이브러리 → 해당 곡 → [버전 PDF]. 누락 글자 창의 `.missing-glyph-link` 개수가 0이고 위치 글이 `'2페이지 · <곡명>'`인지 단언한다.
    - 미리보기 경로: 악보집 → PDF 미리보기 → PDF 내보내기. 링크가 1개이고, 누르면 미리보기 창이 닫히고 현재 페이지 표시가 `'2 / 2페이지'`인지 단언한다.
- [x] **Step 2: 실행**
  - `timeout 300 node tests/windows-flow.mjs`와 `timeout 300 node tests/windows-missing-glyphs.mjs`를 각각 3회 실행해 모두 PASS인지 확인한다.
  - 회귀 고정용 테스트라 RED 단계는 없다. 대신 D111의 두 단언이 실패할 수 있는지 확인한다. `fromSongbook` 인자를 일시적으로 뒤집어 FAIL을 확인하고 원복한다. 그 사실을 진행 기록에 적는다.
- [x] **Step 3: 커밋**: `test(gui): 두 번째 인스턴스 대기 제한과 라이브러리·미리보기 누락 글자 경로 검증 추가`(D016, D111)

---

### Task 11: 간헐 실패·첫 프레임 조사와 전체 재QA

**모델**
- 진단: Opus. `superpowers:systematic-debugging`을 쓴다. 코드는 scratchpad 사본에서 계측한다.
- 재QA: 프로젝트 서브 에이전트 `scorefolio-windows-qa`(Sonnet).
- 진단에서 제품 결함이 나오면 실패하는 테스트와 수정을 새 작업(Task 11a…)으로 추가한다. 이 작업 안에서 바로 고치지 않는다.

**항목**
- D112: 병렬 `npm test`(editor-ui·songbooks-ui 파일 동시 실행)에서 'Ctrl 선택을 토글하고…'가 10회 중 3–4회 실패한다.
  - 증상: 끌기 중 `lostpointercapture` → `cancelDrag`. 창 blur는 없다. 지금은 `--test-concurrency=1`로 피하고 있다.
- D113: windows-flow의 `single.close()`가 첫 실행에서 4분 지연된 적이 있다. 원인은 모르고 이후 재현되지 않았다.
- D114: 출처를 모르는 간헐 실패 2건(Task 1 구현 때 GUI 1회, Task 19 때 editor-ui 포인터 좌표 1회)이 있다. 뒤의 것은 화면 맞춤 결함(6c1a110)일 가능성이 높다.
- D012: 저장된 어두운 테마로 시작할 때 첫 페인트가 밝게 번쩍일 수 있다. 모듈 스크립트가 늦게 실행되기 때문이며, 코드 추론만 있고 재현된 적은 없다.
- D116: 곡이 있는 실제 DB의 업그레이드 데이터 보존과 Task 9 로그오프 동작을 실기에서 확인하지 않았다. `quitAndInstall` 실교체도 확인하지 않았다.

**Files:**
- 진단은 저장소 파일을 고치지 않는다(scratchpad 사본).
- 결과: `.superpowers/sdd/2026-12-04-deferred-fixes/flake-report.md`, `qa-report.md`
- D012가 재현되면: Create `ui/theme-boot.js`(동기 classic 스크립트, `<head>`에서 `localStorage['scorefolio.theme']`로 `data-effective-theme` 설정), Modify `ui/index.html`, Test `tests/windows-ux-redesign.mjs`

- [x] **Step 1: D112 진단**
  - `node --test tests/editor-ui.test.mjs tests/songbooks-ui.test.mjs`(병렬)를 20회 실행한다.
  - `lostpointercapture` 시점에 다음을 기록한다.
    - `event.target.isConnected`
    - 캡처 요소에 대한 `MutationObserver` 교체·제거 기록
    - `pointercancel` 발생 여부
    - 직전 repaint 호출 스택
  - 판정
    - 캡처 요소가 교체·제거됐으면 제품 결함이다. 끌기 중 repaint가 캡처 요소를 교체하지 않게 하는 실패 테스트와 수정을 Task 11a로 만든다.
    - 아니면 CDP 입력 간섭으로 결론을 내고 근거를 flake-report.md에 남긴다. `--test-concurrency=1`은 유지한다.
- [x] **Step 2: D113·D114 반복 실행**
  - Task 10의 timing 로그를 켠 상태로 windows-flow를 20회 실행한다.
  - 모든 `tests/windows-*.mjs`(헬퍼 제외)를 포그라운드 `timeout 300`으로 5회씩 반복한다.
  - 실패가 나면 이름, 메시지, 커밋, timing을 기록하고 원인을 진단한다.
  - 재현되지 않으면 "재현 안 됨(관찰 N회, 커밋 X)"으로 종결한다.
- [x] **Step 3: D012 재현**
  - 보기 > 어두운 테마로 저장한 프로필로 재실행한다.
  - CDP `Page.startScreencast`로 첫 500ms 프레임을 저장해 첫 프레임 배경의 밝기를 잰다.
  - 밝은 프레임이 있으면 다음 순서로 진행한다.
    - `tests/windows-ux-redesign.mjs`에 '저장된 어두운 테마로 시작하면 첫 프레임부터 어두운 배경이다'를 실패 테스트로 추가한다. 첫 screencast 프레임의 중앙 픽셀 휘도 < 0.2.
    - `ui/theme-boot.js`를 추가한다. `ui/workspace.mjs`의 `applyStoredTheme`과 같은 키·해석을 쓴다.
    - 통과를 확인하고 `fix(ui): 저장된 테마를 첫 페인트 전에 적용`으로 커밋한다.
  - 밝은 프레임이 없으면 기록만 남기고 종결한다.
- [ ] **Step 4: 전체 재QA(`scorefolio-windows-qa`)**
  - 실행: `npm test` 3회, `npm run lint`, 모든 `windows-*.mjs` 반복(Step 2 결과 재사용 가능), `npm run dist -- --publish never`.
  - 업그레이드 데이터 보존(D116): 공개 0.1.0 설치 파일로 설치한 뒤 곡 3개, 버전, 악보집 2개, 초안 1개를 만든다. 새 설치 파일로 `/S` 업그레이드한 뒤 목록·원본 해시·초안 복구를 대조한다.
  - 실제 로그오프 1회(Task 9): 편집 중 확정 전 텍스트를 두고 로그오프한다. 종료 차단 화면이 뜨지 않았는지, 재로그인·재실행 뒤 초안이 복구됐는지 기록한다.
  - 수용 기준과 화면 설계 1–9번을 밝은·어두운 테마에서 직접 확인한다.
  - `quitAndInstall` 실교체는 로컬 업데이트 서버(`dev-app-update.yml`)로 시험할 수 있을 때만 하고, 못 하면 "미검증"으로 남긴다.
- [x] **Step 5: 기록**
  - 2026-12-03 계획과 이 계획의 진행 기록에 다음을 적는다: 검증 커밋, 환경(Windows·Node·Electron 버전), 명령, 관찰 결과, 미검증 항목.
  - 미해결 차단 결함이 있으면 해당 완료 조건은 보류로 표시한다.

---

## 처리하지 않는 항목(SKIP)과 이미 해결된 항목(FIXED)

SKIP 47건과 FIXED 13건의 항목별 근거는 triage.md에 있다. 범위 판단에 필요한 요지는 다음과 같다.

- SKIP
  - 실제 입력 경로로 도달하지 않음: 없는 날짜 정규식, 복원 실패 시 `next` 삭제, 누락 글자 창 페이지 소실, 라이브러리 화면의 악보집 내보내기
  - 이미 실행된 이관: `*.pre-v4-*` 사본 누적
  - 순수 스타일이나 구조 정리: 순환 import, 세션 모듈의 화면 코드, 중복 radius, 주석·변수 가림
  - 수용한 설계: 오류 문구 유지 중 자동 작업 문구 가림, Δ/∆ 표기 차이, 연결 텍스트 자르기, 복원 흐름 변화
  - 유료 서비스: Figma 프레임 갱신(배포 제약 "무료만")
- FIXED
  - 0.9.0·1.0.x·"편곡" 문서 표기
  - 첫 실행 테마 기본값 'light' 일치
  - 네이티브 `confirm()` 제거
  - 편집 창 Esc 리스너 위치
  - CI 첫 실행 간헐 실패(6c1a110 화면 맞춤)
  - 실제 gh 초안 흐름(v0.2.0 릴리스로 확인)
  - `signExecutable` 키 유효성(dist 빌드 성공)
  - 진행 쪽수 표시
  - 편집 창 blob URL 누적(QA 확인)

---

## 진행 기록

### 실행 요약 (2026-12-04)

- 브랜치 `fix/deferred-fixes`, 기준 `ef074c8`. 작업마다 구현 서브 에이전트 하나, 구현에 참여하지 않은 리뷰어 하나를 두었다. 마지막에 브랜치 전체 리뷰(Opus)와 수정 1회를 거쳤고, 범위 재리뷰(Sonnet)에서 모든 지적이 해결됐다는 판정을 받았다.
- 환경: Windows 11 Pro 10.0.26300, Node 26.13.0, Electron 45.5.0, playwright-core 1.65.1. 개발 빌드(`electron .`)로 시험했다.
- 공통 검증: 각 작업 커밋에서 `npm test`(직렬)와 `npm run lint`(오류 0)를 통과했다. 각 작업이 고친 영역의 `tests/windows-*.mjs`는 포그라운드 `timeout 300`으로 실행해 통과했다. 창 닫기 계열(`windows-close-guard`)은 3회 연속 통과했다.

| 작업 | 커밋 | 리뷰 | 비고 |
| --- | --- | --- | --- |
| 1 문서·릴리스 스크립트 | 5ecaf8d, 9111c9c | Sonnet, 승인 | |
| 2 메인 입출력 | 3d16553, 79fab91 | Sonnet, 수정 1회 뒤 승인 | 읽기 오류 때 위치 파일을 손상으로 개명하던 문제를 고쳤다. |
| 3 대화상자 수명주기 | 9dee24d, e694b51, 5f4cf0d | Opus, 수정 1회 뒤 승인 | 회귀 테스트가 가드 제거를 잡도록 보강했다. |
| 4 상태·접근성 | 08eab65, d2e1678 | Sonnet, 승인 | |
| 5 편집기 다중 선택 | bad5967 | Sonnet, 승인 | |
| 6 F2·조옮김 | 229c824 | Sonnet, 승인 | |
| 7 좌표·PDF·문서 검증 | 2dc0d5d | Opus, 승인 | 앱의 모든 `scoreSpace` 쓰기 경로가 가림·형광펜에만 `true`를 쓰는 것을 확인했다. 기존 문서는 계속 열린다. |
| 8 창 수명주기·업데이트 | 230a2d3 | Opus, 승인 | 첫 로드 중 중단은 `loadURL` 거부가 중단 알림보다 약 4ms 먼저 와서, 거부가 묻히는 경우에만 중단 알림을 최대 1초 더 기다린다. |
| 9 로그오프·종료 | 7f54cf5 | Opus, 승인 | 아래 "Task 9 설계 변경"을 따른다. 커밋 제목의 "무응답 렌더러 닫기"(D115)는 구현하지 않았다. |
| 10 GUI 테스트 공백 | d8ea2f7 | Sonnet, 승인 | |
| 11 간헐 실패 진단 | 커밋 없음 | — | 아래 "Task 11 진단 결과". Step 4는 뒤로 옮겼다. |
| 11a windows-worker 단언 | 61c5f62 | Sonnet, 승인 | Task 4의 진행 문구 1초 간격에 맞췄다(테스트만). |
| 최종 리뷰 수정 | ff38710, 9847e13, 9267416, 3869241, 51c72b8, 8d9ecde | Sonnet 범위 재리뷰 | 아래 "최종 리뷰 반영". |

### Task 9 설계 변경

- 테스트가 띄운 창 HWND에만 `WM_QUERYENDSESSION`과 `WM_ENDSESSION`을 보내 실측했다.
  - `WM_ENDSESSION`(wParam=1)을 처리하면 `close`·`before-quit`·`will-quit` 없이 31~34ms 뒤 프로세스가 끝난다.
  - `session-end` 처리기에서 기다리면 종료가 그만큼 늦어질 뿐이고, 메인 스레드가 막혀 렌더러의 저장 요청도 처리하지 못한다.
- 그래서 계획 Step 1의 대안 설계를 적용했다.
  - `query-session-end`에서 막지 않고 곧바로 렌더러에 `folio:sessionEnding`을 보낸다. 렌더러는 입력을 확정하고 초안을 저장한 뒤 `sessionSaved`로 알린다.
  - `session-end`에서는 기다리지 않고 `quitAllowed=true`만 둔다.
  - 계획의 `close` 분기와 3000ms 대기는 넣지 않았다.
- 로그오프 취소(`WM_ENDSESSION` wParam=0)에는 `session-end`가 오지 않음을 3회 실측했다. 취소 뒤 X가 평소처럼 저장 여부를 묻는 회귀 테스트를 `tests/windows-close-guard.mjs`에 두었다(ff38710).
- 실측에서 초안 저장은 4~6ms에 끝났다. 두 메시지 사이 간격은 Windows가 보장하지 않으므로 실제 로그오프 1회 확인은 재QA 항목으로 남긴다.
- D115(닫기 수신 확인 뒤 영구히 멈춘 렌더러)는 구현하지 않았다. 7가지 방법으로 40~67초씩 시도했지만 Electron 45가 `unresponsive`를 내지 않아 재현 수단이 없었다. 입력은 모두 Electron 합성 입력이었고 OS 수준 입력은 시도하지 않았다. [백로그](../../backlog.md)에 남긴다.

### Task 11 진단 결과 (Step 1–3, 검증 커밋 d8ea2f7)

- D112 병렬 단위 테스트의 Ctrl 선택 끌기 실패: 제품 결함이 아니다.
  - 병렬 57회 중 3회 실패했다. 캡처 요소 교체·제거, 끌기 중 repaint, `pointercancel`, blur는 모두 없었다.
  - 병렬로 실행되는 songbooks 창이 닫힐 때 물리 커서 위치의 실제 OS 마우스 이동이 CDP 끌기 중간에 들어왔다. 직렬 실행에서 그 이동을 한 번 넣으면 같은 값으로 3/3 실패한다.
  - `--test-concurrency=1`을 유지한다. 병렬 songbooks-ui `dragTo` 실패(57회 중 9회)는 따로 확정하지 않았다.
- D113 `single.close()` 4분 지연: 재현 안 됨(windows-flow 20회 모두 통과). 닫기는 79~110ms, 두 번째 인스턴스 실행부터 종료까지 139~150ms였다.
- D114 출처 모를 간헐 실패: 재현 안 됨. GUI 135회 중 실패 25회는 모두 원인을 확인한 결정적 실패였다.
  - windows-worker 5/5: Task 4의 진행 문구 1초 간격과 낡은 기대값(`length>=5`) 불일치. Task 11a로 고쳤다.
  - 18:32:48에 Windows 세션 전환이 일어난 뒤 데스크톱이 1080×1920 세로 화면 하나만 남았다. 창 폭이 1064로 줄어 좁은 화면 배치가 적용되면서 폭에 의존하는 6개 스크립트(parts, safety, service-details, songbooks, ux-redesign, workflow-flow)가 20회 모두 실패했다. 같은 스크립트는 넓은 화면에서 10회 모두 통과했다.
- D012 저장된 어두운 테마의 첫 페인트: 재현 안 됨(8회). 첫 프레임 중앙 휘도는 0.02였다. `applyStoredTheme`(약 70ms)이 첫 페인트(약 180ms)보다 먼저 실행된다. 제품 변경은 없다.

### 최종 리뷰 반영

- 판정은 "수정 후 병합"이었다. Critical은 없었다.
- 반영한 것
  - 취소된 로그오프 뒤 닫기 확인을 실측하고 회귀 테스트로 고정했다(ff38710).
  - 설치 실패 뒤 다시 시도하면 이전 시도의 30초 타이머를 해제한다(9847e13).
  - 매핑되지 않은 파일 오류 코드를 이해할 수 있는 문구로 감싼다. `EROFS`는 읽기 전용 위치 문구로 보인다(9267416). SQLite 오류는 라이브러리 파일 안내 문구로 보인다(8d9ecde).
  - 버전 설정의 버리기 확인을 전용 패널에 연결했다(3869241).
  - D097 테스트 이름을 실제로 검출하는 범위에 맞췄다(51c72b8).
- 알려진 한계
  - Task 9의 "저장 중 로그오프" 테스트는 `sessionSaved`를 받은 뒤에 `WM_ENDSESSION`을 보내므로 실제 경합을 재현하지 않는다. 코드상 저장 전에 초안 저장이 먼저 큐에 들어가므로 입력은 남는다.
  - 저장이 진행되는 동안 새로 입력한 내용의 초안 저장은 진행 중인 저장 뒤에 줄을 선다. 그 사이에 로그오프가 끝나면 마지막 입력이 사라질 수 있다.
  - [저장 안 함]을 처리하는 도중 로그오프가 오면 버린 변경이 다음 실행에서 초안으로 돌아올 수 있다. 데이터 손실은 아니다.
  - 업데이트 설치를 시작한 뒤 앱이 끝나지 않으면 이후 재시도는 electron-updater가 무시할 수 있다(`BaseUpdater`의 `quitAndInstallCalled`). 그러면 30초 뒤 같은 오류가 반복된다. Task 8 리뷰가 라이브러리 코드를 읽어 확인한 것이며 실측하지 않았다.

### 뒤로 옮긴 검증 (Task 11 Step 4)

Store 2트랙 구현 뒤 전체 재QA에서 한 번에 한다. 그때 다음을 포함한다.

- `npm test` 3회, `npm run lint`, 모든 `windows-*.mjs` 반복, `npm run dist -- --publish never`
- 폭에 의존하는 6개 스크립트를 넓은 화면에서 5회씩
- 실제 로그오프 1회: 확정 전 입력이 초안으로 복구되는지, 종료 차단 화면이 뜨지 않는지
- 로그오프 취소 뒤 X가 저장 여부를 묻는지
- 강제 색 모드의 hover·선택 링 실제 렌더
- D037 복원 경로를 `folio:location`이나 위치 파일로 단언하는 보강
- 곡이 있는 라이브러리의 업그레이드 보존, `quitAndInstall` 실교체(가능할 때)
- 수용 기준과 화면 설계 1–9번, 밝은·어두운 테마
- 원격 CI 첫 실행(원격 푸시 승인 뒤)

2026-12-05 결과(자세한 내용은 [Store 2트랙 계획](2026-12-04-store-two-track.md)의 "Task 6 실기 QA"):

- `npm test` 3회 334건, lint 0, `windows-*.mjs` 25개×2회와 폭 의존 6개×5회 모두 통과(4a3eb69). `npm run dist -- --publish never` 빌드 확인.
- 실제 로그오프: 초안이 복구됐고, 종료 차단 화면에 ScoreFolio는 없었다. 취소 뒤 X 저장 확인은 Windows가 취소 전에 앱을 끝내 실기에서 관찰하지 못했고, 합성 회귀 테스트가 맡는다.
- 강제 색: 에뮬레이션으로 확인했다. 선택 표시 결함은 고쳤다(0c7f4fd). 실제 고대비 테마는 미검증이다.
- D037 복원 경로 단언 보강(da1bcfd). 업그레이드 보존(0.2.0→0.2.1) 통과. `quitAndInstall` 실교체와 원격 CI는 미검증이다.
- 수용 기준과 화면 설계 1–9(밝은·어두운 테마)를 확인했다. 결함 D1~D5는 0c7f4fd에서 고쳤고, J1~J4와 D6은 후속 과제로 남겼다.
