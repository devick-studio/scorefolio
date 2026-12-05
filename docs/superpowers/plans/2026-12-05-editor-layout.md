# 송폼·키 블록, 여백 경계, 정렬, 범위 선택 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 송폼·키를 악보집 공통 블록으로 옮기고 편집하는 전용 모드를 만든다. 크기 조절을 여백 안으로 제한하고, 정렬·범위 선택·자르기 커서·도구 유지를 더한다.

**Architecture:** 계산은 모두 `domain/`의 순수 함수로 두고 단위 테스트로 고정한다.
- `geometry.mjs`: 블록 배치, 띠, 사용 가능 영역
- `document.mjs`: 공통값 기록(write-through), 들어오는 페이지 처리, 버전 비교 정규화
- `editor.mjs`: 객체 경계, 크기 조절 제한, 정렬, 범위 판정

UI는 `ui/editor.mjs`(캔버스 상호작용)와 `ui/shell.mjs`(문서 기록·속성 패널)가 이 함수들을 부른다. 화면과 PDF는 같은 `pageLabels`를 쓰므로 페이지 값만 바꾸면 둘 다 따라간다.

**Tech Stack:** Electron, ES 모듈(`.mjs`), SVG 편집기, `node --test`, Playwright(Electron) GUI 테스트

**Spec:** [docs/superpowers/specs/2026-12-05-editor-layout-design.md](../specs/2026-12-05-editor-layout-design.md)

## Global Constraints

**기본 블록과 송폼 배치**
- 기본 블록은 `{x:24, y:28, w:A4.width-48}`이다. `headerLayout`이 없는 페이지의 `pageLabels` 결과는 지금과 같아야 한다.
- 축소 하단 한계는 `min(A4.height, y + (MAX_HEADER_BOTTOM - 28))`이다. 글자 크기가 6pt에 이르면 축소를 멈춘다.
- 블록의 최소 폭은 160pt(키 최대 105 + 간격 14 + 송폼 최소 41)다.
- 블록 `y`의 범위는 [0, A4.height-18]이다. 6pt 한 줄과 아래 여유 12pt가 들어가는 위치까지다.

**공통값과 저장 형식**
- 공통값은 `doc.header = {styles:{form,key}, layout:{x,y,w}}`이다. 페이지 예외 표시는 `page.headerCustom === true`다.
- `doc.header`가 없는 악보집은 지금과 동작이 같아야 한다. 페이지 추가, 버전 붙이기, 버전 비교 모두 해당한다.
- `page.defaultHeaderBottom`에는 사용 가능 영역이 아래쪽(`bottom===A4.height`)이면 지금처럼 숫자 `top`을 저장하고, 위쪽이면 `{top,bottom}`을 저장한다. 기존 문서의 값이 바뀌지 않게 하기 위해서다.

**문구**
- 공간 부족 문구: "송폼·키 영역을 피해 놓을 공간보다 큽니다. 크기를 줄인 뒤 정렬하세요."

**작업 규칙**
- 한국어 주석·커밋, Conventional Commits를 쓴다. 커밋 마지막 줄은 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`이다.
- 토큰 절감 규칙을 따른다. 개발 중에는 관련 테스트 파일만 돌리고, 전체 `npm test`는 마지막에 1회만 돌린다.

## Review Focus

- **블록이 없는 기존 페이지**: `pageLabels`, `defaultPlacement`, `fitDefaultScoreBelowHeader`의 결과가 바뀌면 열자마자 모양이나 변경 표시가 달라진다. 결과가 지금과 같다는 것을 Task 1 테스트로 고정한다.
- **`doc.header`가 없는 악보집에서 버전 붙이기 직후 비교**: 거짓 "버전을 바꿀까요?" 확인이 뜨면 안 된다. Task 2에서 정규화 콜백이 없을 때 결과가 지금과 같은지 테스트한다.
- **이미 여백 밖에 걸친 악보의 크기 조절**: 넘친 방향으로는 더 커지지 않아야 하고, 반대 방향의 축소나 조절은 허용해야 한다. Task 3에서 테스트한다.
- **회전한 악보·연결 도장의 정렬**: 회전 경계로 맞추고, 연결 마킹은 부모가 선택됐으면 따라간다. Task 3에서 테스트한다.
- **블록을 맨 아래에 두고 긴 송폼 입력**: 루프가 끝나야 하고 글자가 6pt 아래로 줄면 안 된다. Task 1에서 테스트한다.

---

### Task 1: 블록 배치와 사용 가능 영역 (domain)

**Files:**
- Modify: `domain/geometry.mjs` (`pageLabels`, 신규 export)
- Modify: `domain/document.mjs:35-55` (`defaultPlacement`, `fitDefaultScoreBelowHeader`)
- Modify: `domain/editor.mjs:115` (`restoreScore`의 인자 이름만 `area`로)
- Test: `tests/graphics.test.mjs`, `tests/document.test.mjs`

**Interfaces (Produces):**
- `DEFAULT_HEADER_LAYOUT`: 고정된 `{x:24,y:28,w:A4.width-48}`
- `MIN_HEADER_WIDTH = 160`
- `headerLayout(page) -> {x,y,w}`: 값이 없으면 기본 블록을 돌려준다.
- `clampHeaderLayout({x,y,w}) -> {x,y,w}`: 순서대로 맞춘다.
  - `w`를 [160, A4.width] 범위로
  - `x`를 [0, A4.width-w] 범위로
  - `y`를 [0, A4.height-18] 범위로
- `pageLabels(page, measure)`: 서명은 지금과 같다. `left`·`top`·`right`를 `headerLayout(page)`에서 얻는다.
- `headerBand(page, labels) -> {top,bottom} | null`: 라벨이 없으면 `null`이다. 있으면 `top=headerLayout(page).y`, `bottom=headerBottom(labels)`다.
- `headerBox(page, labels) -> {x,y,w,h}`: 라벨이 있으면 `h=headerBottom(labels)-y`이다. 없으면 `h=headerStyle(page,'form').size+12`다.
- `usableArea(band) -> {top,bottom}`
  - `band`가 `null`이면 `{top:0,bottom:A4.height}`다.
  - 그렇지 않으면 위쪽 높이(`band.top`)와 아래쪽 높이(`A4.height-band.bottom`)를 비교한다. 아래쪽이 같거나 크면 `{top:band.bottom,bottom:A4.height}`, 아니면 `{top:0,bottom:band.top}`이다.
- `defaultPlacement(width, height, area=0)`
  - `area`는 숫자(기존 호환: `{top:area,bottom:A4.height}`) 또는 `{top,bottom}`이다.
  - `top=max(48, min(area.top, MAX_HEADER_BOTTOM))`, `bottom=min(A4.height-48, area.bottom)`이다.
  - 영역 높이는 `max(96, bottom-top)`이다.
- `fitDefaultScoreBelowHeader(page, area)`: `area`는 `defaultPlacement`의 세 번째 인자와 같은 형식이다. 저장 형식은 Global Constraints의 규칙을 따른다.

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/graphics.test.mjs`)
  - `기본 블록의 송폼 배치는 headerLayout이 없을 때와 같다`:
    - `measure=(t,s)=>t.length*s`
    - `pageLabels({form:'A',key:'G'},m)`와 `pageLabels({form:'A',key:'G',headerLayout:{x:24,y:28,w:A4.width-48}},m)`가 `deepEqual`
    - 키 라벨의 `x===24`
  - `블록을 옮기면 키는 블록 왼쪽, 송폼은 키 뒤에서 시작한다`:
    - `headerLayout:{x:100,y:400,w:300}`, `key:'G'`(측정 폭 14 → 40으로 올림)
    - 키 `x===100`, 송폼 `x===154`, 송폼 줄바꿈 폭은 `400-154`
  - `키가 없으면 송폼이 블록 전체 폭을 쓴다`: 송폼 `x===headerLayout.x`
  - `블록을 맨 아래에 두면 긴 송폼도 끝나고 6pt 아래로 줄지 않는다`:
    - `headerLayout:{x:24,y:A4.height-18,w:200}`, `form`은 200줄
    - 반환되고, `labels[0].size>=6`
  - `usableArea는 큰 쪽을 고른다`:
    - `usableArea(null)` → `{top:0,bottom:A4.height}`
    - `usableArea({top:28,bottom:80})` → `{top:80,bottom:A4.height}`
    - `usableArea({top:700,bottom:760})` → `{top:0,bottom:700}`
  - `clampHeaderLayout는 내용 영역 안으로 맞춘다`:
    - `{x:-10,y:900,w:50}` → `{x:0,y:A4.height-18,w:160}`
    - `{x:500,y:10,w:300}` → `x===A4.width-300`

- [ ] **Step 2: 실패하는 테스트 작성** (`tests/document.test.mjs`)
  - `숫자 영역은 기존 defaultPlacement 결과와 같다`:
    - `defaultPlacement(100,140,85)`와 `defaultPlacement(100,140,{top:85,bottom:A4.height})`가 `deepEqual`
  - `위쪽 사용 가능 영역에서는 그 안 가운데에 놓는다`:
    - `defaultPlacement(100,100,{top:0,bottom:600})`
    - `y>=48`, `y+h<=600`
  - `위쪽 영역으로 재맞춤하면 defaultHeaderBottom에 객체를 저장한다`:
    - 기존 테스트(145행 근처)와 같은 페이지로 `fitDefaultScoreBelowHeader(p,{top:0,bottom:600})`
    - `p.defaultHeaderBottom`가 `{top:0,bottom:600}`과 `deepEqual`
    - 악보 `y+h<=600`
    - 이어서 `fitDefaultScoreBelowHeader(p,{top:85,bottom:A4.height})`를 하면 `p.defaultHeaderBottom===85`

- [ ] **Step 3: 실행해 실패 확인**
  - Run: `node --test tests/graphics.test.mjs tests/document.test.mjs`
  - Expected: 새 테스트가 FAIL(export 없음, 값 불일치)

- [ ] **Step 4: 구현**
  - Interfaces대로 구현한다. `pageLabels`의 축소 루프 조건에 `size>6`를 더하고 `size=Math.max(6,size*0.9)`로 바꾼다. 한계는 Global Constraints의 식을 쓴다.
  - `restoreScore(score, area=0)`는 그대로 `defaultPlacement`에 넘긴다.

- [ ] **Step 5: 실행해 통과 확인**
  - Run: `node --test tests/graphics.test.mjs tests/document.test.mjs tests/editor.test.mjs`
  - Expected: 기존 테스트를 포함해 모두 PASS

- [ ] **Step 6: 커밋**: `feat(header): 송폼·키 블록 위치와 사용 가능 영역 계산 추가`

### Task 2: 공통값 기록과 버전 비교 (domain)

**Files:**
- Modify: `domain/document.mjs` (신규 export, `entryMatchesVersion`)
- Modify: `domain/store-document.mjs` (`checkDocument`, `extractPages`)
- Test: `tests/document.test.mjs`

**Interfaces:**

Consumes:
- `headerLayout`, `headerStyle`, `clampHeaderLayout` (Task 1)

Produces (모두 `domain/document.mjs`):
- `pageHeaderSettings(page) -> {styles:{form,key}, layout}`: `headerStyle` 해석값과 `headerLayout(page)`의 복사본이다.
- `applyBookHeader(doc, page) -> boolean`
  - `doc.header`가 있고 `page.kind!=='cover'`이면 두 값을 기록한다.
    - `page.headerStyles=structuredClone(doc.header.styles)`
    - `page.headerLayout={...doc.header.layout}`
  - 이어서 `headerCustom`을 지우고 `true`를 돌려준다.
  - 위 조건이 아니면 `false`를 돌려준다.
- `setBookHeader(doc, activePage, settings) -> Page[]`: 공통값을 바꾸고, 값이 바뀐 페이지 목록을 돌려준다.
  - `doc.header`가 없으면 먼저 이전 규칙을 적용한다.
    - 출발점은 `pageHeaderSettings(activePage)`다.
    - 표지가 아니고 출발점과 다른(`JSON.stringify` 비교) 페이지에 `headerCustom=true`를 둔다.
    - `doc.header`는 출발점으로 둔다.
  - 그다음 `doc.header={styles:structuredClone(settings.styles), layout:clampHeaderLayout(settings.layout)}`로 둔다.
  - 표지와 `headerCustom`이 아닌 모든 페이지에 기록하고, 그 페이지들을 돌려준다.
- `setPageHeader(page, settings) -> void`: 이 페이지에만 기록한다. 레이아웃은 `clampHeaderLayout`을 거친다.
- `setHeaderCustom(doc, page, custom) -> void`
  - `true`이면 `page.headerCustom=true`로 둔다.
  - `false`이면 `headerCustom`을 지우고, `doc.header`가 있을 때 `applyBookHeader`를 한다.
- `entryMatchesVersion(doc, entryId, version, normalize?)`
  - `normalize(page)`가 주어지면 비교 전에 `version.pages`의 복제본마다 적용한다.
  - `shape`는 `headerCustom`도 `undefined`로 만든다.

`domain/store-document.mjs` 변경:
- `extractPages`는 `headerCustom`이 있는 페이지만 그 필드를 뺀 얕은 복사본을 담는다. 없는 페이지는 지금처럼 원본 객체를 담는다.
- `checkDocument`는 다음 경우에 `'송폼·키 위치를 확인해 주세요.'` 오류를 낸다.
  - `page.headerLayout`이 있는데 `x`·`y`·`w` 중 하나가 유한수가 아니거나 `w<=0`
  - `page.headerCustom`이 `undefined`도 불리언도 아님
  - `doc.header.layout`이 같은 검사에 실패

- [ ] **Step 1: 실패하는 테스트 작성**
  - `공통 블록을 바꾸면 표지와 예외 페이지를 뺀 모든 페이지에 기록한다`:
    - 페이지 구성: 표지 1 + 일반 2 + `headerCustom:true` 1
    - `setBookHeader(doc,doc.pages[1],{styles,layout:{x:40,y:500,w:300}})`의 반환 길이는 2
    - 일반 두 페이지의 `headerLayout`은 `{x:40,y:500,w:300}`
    - 예외 페이지와 표지는 `headerLayout===undefined`
  - `처음 공통값을 정할 때 서식이 다른 기존 페이지는 예외로 남긴다`:
    - 두 페이지 중 하나가 `headerStyles.form.size=30`이고, 활성 페이지는 기본 서식
    - 결과: 다른 페이지 `headerCustom===true`, 그 `headerStyles.form.size===30`
  - `예외를 끄면 공통값으로 돌아간다`:
    - `setHeaderCustom(doc,p,false)` 뒤 `p.headerLayout`이 `doc.header.layout`과 `deepEqual`
    - `p.headerCustom===undefined`
  - `applyBookHeader는 공통값이 없으면 아무것도 바꾸지 않는다`:
    - 반환 `false`, 페이지가 이전과 `deepEqual`
  - `버전 비교는 정규화 콜백을 적용하고 headerCustom을 무시한다`:
    - `attachVersion` 직후 각 붙인 페이지에 `applyBookHeader`와 `headerCustom` 추가
    - `entryMatchesVersion(doc,id,version,p=>applyBookHeader(doc,p))===true`
    - 콜백 없이는 `false`
  - `extractPages는 headerCustom을 저장하지 않는다`
  - `checkDocument는 잘못된 블록을 거부한다`: `headerLayout:{x:0,y:0,w:0}`이면 `throws`

- [ ] **Step 2: 실행해 실패 확인**
  - Run: `node --test tests/document.test.mjs`
  - Expected: FAIL

- [ ] **Step 3: 구현** (Interfaces대로)

- [ ] **Step 4: 실행해 통과 확인**
  - Run: `node --test tests/document.test.mjs tests/store.test.mjs`
  - Expected: PASS

- [ ] **Step 5: 커밋**: `feat(header): 송폼·키 악보집 공통값 기록과 버전 비교 정규화`

### Task 3: 객체 경계, 크기 조절 제한, 정렬, 범위 판정 (domain)

**Files:**
- Modify: `domain/editor.mjs`
- Test: `tests/editor.test.mjs`

**Interfaces (Produces, 모두 `domain/editor.mjs`):**
- `itemBounds(item, parent, measureText) -> {left,top,right,bottom} | undefined`
  - 기존 `extendMoveBounds`를 감싼다.
  - 측정이 불가하면 `undefined`다.
- `limitResize(original, parent, apply, from, to, measureText) -> item`
  - 쓰임: 끄는 끝점을 `from`(핸들 정확 위치)에서 `to`로 옮기면서 `apply(point)`의 결과가 내용 영역 [0,A4]을 넘지 않는 가장 먼 지점을 찾는다.
  - 기준은 `original`의 넘침이다. 각 변마다 `max(0, 원래 넘침)`보다 더 넘치면 불가로 본다.
  - `apply(to)`가 이미 가능하면 그대로 돌려준다.
  - 아니면 `t∈[0,1]`을 이분 탐색(24회)해 `apply(lerp(from,to,t))`를 돌려준다.
  - 연결 가림은 `parent` 행렬로 경계를 판정한다.
- `alignItems(items, ids, command, reference, area, measureText) -> {items} | {error}`
  - `command`는 `'left'|'hcenter'|'right'|'top'|'vcenter'|'bottom'` 중 하나다.
  - `reference`는 `'selection'|'page'` 중 하나다.
  - `area`는 `{top,bottom}`(Task 1 `usableArea`)이다.
  - 단위: 선택된 항목 중 부모가 선택되지 않은 것이다.
  - 단위 경계: `itemBounds`
  - 기준 경계:
    - `selection`: 단위 경계들의 합
    - `page`: 가로 [0,A4.width], 세로 `area`
  - 이동량:
    - `selection`이면 단위마다 계산한다.
    - `page`이면 묶음 경계 하나로 계산해 모든 단위에 같은 값을 쓴다.
  - 이동: `moveItem(item, parent, {x:0,y:0}, {x:dx,y:dy})`. 부모가 선택된 자식은 움직이지 않는다(행렬로 따라감).
  - `page`·세로 명령에서 묶음 높이 > `area.bottom-area.top`이면 `{error:'송폼·키 영역을 피해 놓을 공간보다 큽니다. 크기를 줄인 뒤 정렬하세요.'}`를 돌려준다.
  - 측정 불가 시 `{error:'글꼴을 준비하는 중입니다. 잠시 후 다시 시도하세요.'}`를 돌려준다.
- `marqueeSelection(items, rect, measureText) -> Set<id>`
  - `rect`는 `{left,top,right,bottom}`이다.
  - 악보는 경계가 `rect` 안에 완전히 들어갈 때 포함한다.
  - 그 외 객체는 경계가 겹칠 때 포함한다.
  - 측정 불가 객체는 제외한다.

- [ ] **Step 1: 실패하는 테스트 작성**
  - `limitResize는 모서리 확대를 내용 영역 경계에서 멈춘다`:
    - 회전 0인 악보 `{x:400,y:600,w:150,h:200}`, 핸들 `se`, `to={x:700,y:900}`, 비율 유지
    - 결과 `x+w<=A4.width+1e-6`, `y+h<=A4.height+1e-6`
    - `w/h`가 원래 비율과 같음(1e-6)
  - `이미 넘친 악보는 넘친 방향으로만 막힌다`:
    - 오른쪽이 넘친 악보(`x:500,w:150`)를 `sw` 핸들로 왼쪽·아래로 키움
    - 오른쪽 끝은 그대로, 왼쪽은 커짐
  - `회전한 악보도 실제 모서리로 판정한다`:
    - `angle:30`으로 `itemBounds` 오른쪽이 `A4.width` 이하
  - `limitResize는 가림 상자와 Shift 자르기 복원에도 쓰인다`: `resizeMask`, `cropScoreHandle`을 `apply`로 넘겨 경계 안
  - `선택한 객체끼리 왼쪽 정렬은 가장 왼쪽 경계에 맞춘다`:
    - 도장 3개(`x` 50·80·120, `measureText` 고정)
    - 결과 각 `itemBounds.left`가 같음
  - `가로 가운데 정렬은 선택 전체의 가운데에 맞춘다`
  - `페이지 위쪽 정렬은 사용 가능 영역의 위에 붙이고 상대 위치를 유지한다`:
    - 악보 2개, `area={top:80,bottom:A4.height}`
    - 묶음 `top===80`, 두 악보 `y` 차이 유지
  - `연결 도장은 부모가 선택되면 따라가고, 아니면 자체 정렬한다`
  - `공간보다 큰 묶음은 세로 정렬을 거부한다`: 위 공통 문구의 `error`
  - `범위 선택은 악보를 완전히 담을 때만, 도장은 겹치면 고른다`

- [ ] **Step 2: 실행해 실패 확인**
  - Run: `node --test tests/editor.test.mjs`
  - Expected: FAIL

- [ ] **Step 3: 구현** (Interfaces대로)

- [ ] **Step 4: 실행해 통과 확인**
  - Run: `node --test tests/editor.test.mjs`
  - Expected: PASS

- [ ] **Step 5: 커밋**: `feat(editor): 크기 조절 경계 제한, 정렬, 범위 선택 판정 추가`

### Task 4: 들어오는 페이지와 기본 배치 영역 연결 (scene·shell)

**Files:**
- Modify: `ui/scene.mjs:130` (신규 export)
- Modify: `ui/shell.mjs`: 아래 Step 1의 호출 위치
- Modify: `ui/library.mjs:195`, `ui/editor.mjs:1169`: 영역 인자 교체

**Interfaces:**

Consumes:
- Task 1, Task 2

Produces:
- `pageHeaderBox(page) -> {x,y,w,h}` (scene)
- `pagePlacementArea(page) -> {top,bottom}` (scene): `usableArea(headerBand(page, labels))`
- shell 내부 함수 `admitPage(page)`: `applyBookHeader(doc,page)`가 `true`면 `fitDefaultScoreBelowHeader(page,pagePlacementArea(page))`를 부른다.

`pageHeaderBottom`은 기존 GUI 테스트가 쓰므로 남긴다.

- [ ] **Step 1: 호출 위치 바꾸기**
  - `fitDefaultScoreBelowHeader(x,pageHeaderBottom(x))`는 모두 `pagePlacementArea(x)`로 바꾼다. shell 317·334·343, library 195가 해당한다.
  - 편집기의 [배치 복원]은 `restoreScore(selected(), page.defaultHeaderBottom)`을 그대로 둔다. 저장 형식이 숫자나 영역이므로 그대로 동작한다.
  - `admitPage`를 들어오는 페이지마다 부른다.
    - shell 487의 `sourcePages` 결과
    - 512의 `prepareImportedPages` 결과
    - 506의 `following`
    - 570·633의 새 빈 페이지
    - 869의 `replaceEntryVersion` 뒤 새 페이지
    - 890의 `attachVersion` 뒤 그 곡의 새 페이지
  - 복제(810)와 `duplicateService`는 그대로 둔다.
  - 856의 비교는 `entryMatchesVersion(doc,entry.id,attached,doc.header?admitPage:undefined)`로 바꾼다.

- [ ] **Step 2: 검증**
  - Run: `node --test tests/document.test.mjs tests/graphics.test.mjs`
  - Expected: PASS
  - Run: `npx eslint ui/shell.mjs ui/scene.mjs ui/library.mjs`
  - Expected: 오류 없음

- [ ] **Step 3: 커밋**: `feat(header): 새로 들어오는 페이지에 악보집 송폼·키 공통값 적용`

### Task 5: 편집기 상호작용 — 크기 제한, 범위 선택, 정렬, 도구 유지, 자르기 커서, 여백선

**Files:**
- Modify: `ui/editor.mjs`
- Modify: `ui/editor.css`
- Modify: `ui/editor-icons.mjs` (정렬 아이콘 6개)
- Test: `tests/editor-ui.test.mjs` (Electron)

**Interfaces:**

Consumes:
- Task 3 함수
- `pagePlacementArea` (Task 4)

Produces:
- `mountEditor` 반환 객체는 바뀌지 않는다.
- 정렬 버튼 이름: `왼쪽 정렬`, `가로 가운데 정렬`, `오른쪽 정렬`, `위쪽 정렬`, `세로 가운데 정렬`, `아래쪽 정렬`
- 기준 라디오 이름: `선택한 객체끼리`, `페이지`

- [ ] **Step 1: 실패하는 GUI 테스트 작성**
  - 기존 `t.test` 흐름에 다음 다섯 가지를 추가한다.
  - `선택되지 않은 악보 위를 끌면 범위 선택이 되고 악보는 그대로다`:
    - 범위 사각형이 악보를 모두 담으면 악보가 선택된다.
    - 그 뒤 악보를 끌면 이동한다.
  - `도장 세 개를 범위 선택해 왼쪽 정렬하고 한 번에 되돌린다`:
    - 기본 기준이 `선택한 객체끼리`인지 확인한다.
    - [왼쪽 정렬] 후 세 도장의 `x`가 같다. 같은 크기 도장 기준이다.
    - [실행 취소] 한 번으로 원래대로 돌아간다.
  - `크기 조절은 여백 경계에서 멈춘다`:
    - 악보 `se` 핸들을 종이 밖까지 끈다.
    - `x+w<=A4.width+0.5`
  - `다른 페이지로 가도 형광펜 도구와 색이 유지된다`:
    - 형광펜을 고르고 색을 바꾼 뒤 `show(다른 페이지)`를 한다.
    - 형광펜 `aria-pressed=true`이고 팔레트 선택 색이 같다.
  - `Shift를 누르고 선택한 악보의 핸들에 올리면 자르기 커서다`:
    - `getComputedStyle(handle).cursor`가 `url(`을 포함한다.
    - Shift가 없으면 `nwse-resize`다.

- [ ] **Step 2: 실행해 실패 확인**
  - Run: `timeout 300 node --test tests/editor-ui.test.mjs`
  - Expected: 새 하위 테스트가 FAIL

- [ ] **Step 3: 구현**
  - **크기 제한**: `updateDragPreview`의 `resize`·`crop-handle` 분기에서 기존 계산을 `apply`로 넘겨 `limitResize(item,parent,apply,{x:drag.from.x+drag.offset.x,y:drag.from.y+drag.offset.y},to,measureMarkText)`로 감싼다.
  - **범위 선택**: 선택 도구의 `startDrag` 분기를 다음처럼 바꾼다.
    - Ctrl/Shift(핸들 아님)를 누르면 `drag={type:'marquee',additive:true,toggle:target,...}`로 둔다.
    - 빈 곳이나 선택되지 않은 악보면 `drag={type:'marquee',additive:false,click:item,...}`로 둔다.
    - 그 외(선택된 객체, 악보가 아닌 객체)는 기존 `move`다.
    - 여백 영역(`event.target===paper`)은 선택 도구일 때만 범위 선택을 허용한다.
    - `updateDragPreview`에서 이동 거리가 3px 이상이면 `drag.hits=marqueeSelection(...)`를 계산한다. 오버레이에 점선 사각형(`class="score-editor__marquee"`)과 후보 윤곽을 그린다.
    - `finishDrag`에서 3px 미만이면 클릭으로 처리한다.
      - `toggle`이 있으면 기존 토글
      - `click`이 있으면 `select(click)`
      - 아니면 `select(undefined)`
    - 3px 이상이면 `selectedIds=additive?기존∪hits:hits`로 두고 `syncControls`·`redrawOverlay`를 부른다. 이력은 남기지 않는다.
  - **정렬 UI**: 선택 객체 속성 영역(옵션 막대)에 `[data-options="align"]` 그룹을 둔다.
    - 그룹 구성: 기준 라디오 2개 + 아이콘 버튼 6개(`aria-label`·툴팁)
    - 선택 1개 이상, `mode==='select'`일 때 보인다.
    - 선택 개수가 바뀌면 기준을 기본값으로 되돌린다. 1개면 `page`이고 `selection` 라디오는 비활성, 2개 이상이면 `selection`이다.
    - 클릭하면 `alignItems(page.items,selectedIds,cmd,ref,pagePlacementArea(page),measureMarkText)`를 부른다.
      - `error`가 있으면 `report(error)`
      - 아니면 `applyItems(result.items,{message:'정렬했습니다.'})`
  - **도구 유지**: `show()`의 다른 페이지 분기에서 `mode='select'`를 지운다. 대신 `if (mode==='crop') mode='select';`를 둔다.
  - **자르기 커서**
    - 커서 정의: `editor.css`에 `--crop-cursor:url("data:image/svg+xml,...") 8 8, crosshair`를 정의한다. 24px, 흰 윤곽 3px 위에 검은 선 1.5px로 그린 크롭 모양이다.
    - 쓰는 곳
      - `[data-mode=crop]`
      - `[data-shift] .score-editor__handle[data-crop]`
      - `[data-cropping]` 및 그 하위
    - 상태 표시
      - 악보 핸들을 그릴 때 `data-crop`을 붙인다.
      - Shift keydown/keyup과 포인터 `shiftKey`로 `paper.dataset.shift`를 켜고 끈다. `windowBlur`에서 해제한다.
      - `crop`·`crop-handle` 드래그 중에는 `paper.dataset.cropping`을 둔다.
    - 이동 커서 규칙(`--pan-cursor`)이 이보다 앞선다.
  - **여백선**: `setContentScale(scale)`이 1이 아니면 `content`에 점선 사각형 `[0,0,A4]`(`class="score-editor__margin-guide"`, `pointer-events:none`)을 보이고, 1이면 숨긴다.

- [ ] **Step 4: 실행해 통과 확인**
  - Run: `timeout 300 node --test tests/editor-ui.test.mjs`
  - Expected: PASS

- [ ] **Step 5: 커밋**: `feat(editor): 범위 선택, 객체 정렬, 크기 경계, 자르기 커서와 도구 유지`

### Task 6: 송폼·키 편집 모드 (editor·shell)

**Files:**
- Modify: `ui/editor.mjs`, `ui/editor.css`
- Modify: `ui/shell.mjs` (`drawPage`의 송폼 영역)
- Modify: `ui/header-styles.mjs`: 대화상자 대신 패널용 컨트롤 생성 함수로 바꾼다.
- Create: `tests/windows-header-layout.mjs`: 전체 앱 GUI 시나리오. `tests/windows-parts.mjs`의 실행·종료 방식을 따른다.

**Interfaces:**

Consumes:
- Task 2 `setBookHeader`, `setPageHeader`, `setHeaderCustom`, `pageHeaderSettings`
- Task 1 `clampHeaderLayout`, `DEFAULT_HEADER_LAYOUT`
- Task 4 `pageHeaderBox`, `admitPage`

Produces:
- `mountEditor` 옵션에 다음을 추가한다(라이브러리 편집기는 주지 않으므로 모드가 없다).
  - `onHeaderEdit()`: 송폼·키 영역 더블클릭 시 호출
  - `onHeaderLayout(layout)`: 블록 끌기 완료 시 호출
  - `onHeaderExit()`: Esc 또는 상자 밖 더블클릭 시 호출
  - `onHeaderHistory(direction)`: 모드 중 Ctrl+Z/Y 시 호출
- 반환 객체에 `setHeaderMode(on:boolean)`을 추가한다.
- `ui/header-styles.mjs`: `headerStyleFields(styles, onChange) -> HTMLElement`
  - 송폼·키 각각 글꼴·크기·색을 둔다.
  - 값이 바뀌면 `prepareHeaderFont({headerStyles})` 후 `onChange(headerStyles)`를 부른다.
  - `editHeaderStyles`는 지운다(사용처 없음).

- [ ] **Step 1: 편집기 쪽 구현**
  - `setHeaderMode(on)`
    - `paper.dataset.headerMode`를 토글한다.
    - CSS로 `.score-editor__art > [data-id]`를 `opacity:.35`로 흐리게 한다.
    - `syncControls`에서 도구 버튼을 비활성화한다.
    - 선택을 비우고, 오버레이에 `pageHeaderBox(page)`의 점선 상자와 좌우 핸들(`data-header-handle="w|e"`)을 그린다.
  - 모드 중 `startDrag`
    - 상자 위를 누르면 `drag={type:'header-move'}`, 핸들을 누르면 `{type:'header-resize',handle}`다.
    - 그 밖의 객체 선택·도구는 무시한다.
    - 미리보기는 `clampHeaderLayout`을 적용한 상자다.
    - 놓을 때 바뀌었으면 `onHeaderLayout(layout)`을 부른다.
  - 모드 중 방향키는 블록을 1pt(Shift 10pt) 옮기고 `onHeaderLayout`을 부른다.
  - 모드 중 `keydown`
    - Ctrl+Z/Ctrl+Y/Ctrl+Shift+Z는 `onHeaderHistory`로 보낸다.
    - Esc는 `onHeaderExit`로 보낸다.
  - `dblclick`
    - 모드가 아니고 선택 도구일 때 송폼·키 상자 안(라벨이 있을 때)이면 `onHeaderEdit?.()` 후 종료한다. 텍스트 입력보다 먼저 본다.
    - 모드 중 상자 밖이면 `onHeaderExit?.()`를 부른다.

- [ ] **Step 2: 셸 쪽 구현**
  - 상태는 `headerMode=false`, `headerUndo=[]`, `headerRedo=[]`다.
  - `drawPage`
    - 일반 상태: [송폼·키 서식] 버튼을 [송폼·키 편집]으로 바꾼다. 누르면 `enterHeaderMode()`다.
    - `headerMode`이고 표지가 아닐 때 패널을 그린다. 구성은 설계 4절 그림과 같다.
      - 안내 문구, `이 페이지만 다르게` 체크
      - 송폼·표시 키 입력과 [곡 전체에 적용]
      - `headerStyleFields`
      - X·Y·폭 숫자 입력, [기본 위치로], [편집 닫기]
    - 표지로 가면 모드를 닫는다.
  - `changeHeader(settings)`
    1. `headerUndo`에 `structuredClone({header:doc.header,pages:doc.pages})`를 넣고 `headerRedo`를 비운다.
    2. 현재 페이지가 `headerCustom`이면 `setPageHeader`(대상 = 현재 페이지), 아니면 `setBookHeader`(대상 = 반환 목록)를 부른다.
    3. 대상 페이지마다 `fitDefaultScoreBelowHeader(p,pagePlacementArea(p))`를 부른다.
    4. `changed()`, `drawOutline()`, `drawPage()`를 부른다.
  - 연결
    - 끌기·수치 입력·[기본 위치로]·서식 변경은 모두 `changeHeader`를 거친다.
    - 예외 체크는 스냅숏을 넣은 뒤 `setHeaderCustom`과 재맞춤을 한다.
    - `onHeaderHistory`는 스냅숏 스택으로 `doc.header`와 `doc.pages`를 복원한다. 복원 후 `changed()`와 `drawPage()`를 부른다.
  - 모드를 나가면 두 스택을 비운다.

- [ ] **Step 3: GUI 시나리오 작성** (`tests/windows-header-layout.mjs`)
  1. 두 곡 악보집을 만든다. 각 곡의 첫 페이지에 송폼 입력.
  2. 첫 페이지에서 [송폼·키 편집]에 들어가 X 입력을 100으로 바꾼다. 두 페이지 모두 `headerLayout.x===100`이다(저장 문서 확인).
  3. 둘째 페이지에서 `이 페이지만 다르게`를 켜고 Y를 500으로 바꾼다. 첫 페이지 `y===28`이다.
  4. 공통 폭을 300으로 바꾼다. 둘째 페이지 폭은 유지된다. 예외를 끄면 공통값으로 돌아간다.
  5. Ctrl+Z 한 번은 마지막 변경만 되돌린다.
  6. 송폼이 있는 0.3.0 형식 문서(블록 필드 없음)를 열면 변경 표시가 생기지 않는다.

- [ ] **Step 4: 실행**
  - Run: `timeout 300 node tests/windows-header-layout.mjs`
  - Run: `timeout 300 node --test tests/editor-ui.test.mjs`
  - Expected: 둘 다 통과

- [ ] **Step 5: 커밋**: `feat(header): 송폼·키 전용 편집 모드와 악보집 공통 위치·서식`

### Task 7: 최종 검증과 기록

- [ ] **Step 1**: `npm run lint`와 `npm test`(전체 1회)를 돌린다. Expected: 통과
- [ ] **Step 2**: 독립 코드 리뷰 1회를 받는다(Sonnet, 구현에 참여하지 않은 새 서브 에이전트). 대상은 이 계획의 커밋 범위다. 지적을 반영하고, 반영분은 관련 테스트만 다시 돌린다.
- [ ] **Step 3**: `scorefolio-windows-qa`(Sonnet)로 실제 앱 수용 기준을 확인한다.
  - 대상 기준: 1·2·7·8·9·11·12·13
  - 방법: 관련 GUI 스크립트 `windows-header-layout`·`windows-parts`·`windows-medley`만 1회 실행하고, PDF 블록 위치를 확인한다.
- [ ] **Step 4**: 이 계획에 검증 커밋·명령·결과를 기록한다. `superpowers:finishing-a-development-branch`로 정리한다.

## 검증 기록 (2026-12-05)

- 환경: Windows 11 Pro 10.0.26300, Node v26.13.0, 개발 빌드(`electron .`)
- Task 1~6 완료 커밋: 3b76f36, 5b9f638, 4c84a6b, 293b940, b1e0c71, 9eba467
- 리뷰 반영 커밋: 8b20b88
- `npm run lint` 통과. `npm test` 369/369 통과(리뷰 반영 후 1회).
- 독립 코드 리뷰(Sonnet, 1회): Critical 0, "With fixes"
  - Important 2건과 Minor 1건(기존 숫자 영역 결과 보존, Important로 상향)을 회귀 테스트와 함께 수정했다.
  - 남긴 Minor
    - 방향키 연속 입력의 단계 묶음 없음
    - 클램프 전 값 비교
    - 글꼴 준비 전 측정 가능성
    - 편집 모드에서 이전 도구 옵션 막대가 남음
    - 선 객체 범위 판정이 경계 상자 기준
- Windows GUI 결과
  - `windows-header-layout`, `windows-parts`, `windows-flow` 통과
  - `windows-medley`는 "선택 없이 바로 끌어 이동" 가정을 클릭 선택 후 이동으로 갱신한 뒤 통과
  - `editor-ui`는 67/67 통과
- 수용 기준 1(QA 임시 스크립트): 여백 0에서 블록을 X=100으로 옮긴 뒤 내보낸 PDF의 송폼 x=100pt
- 수용 기준 13(QA): 블록 Y=760에 매우 긴 송폼을 넣어도 화면이 멈추지 않았고 PDF 내보내기가 완료됐다. 6pt 하한에서 줄 수가 많으면 페이지 아래로 넘친다(계획이 허용한 범위).
- 간헐 실패
  - editor-ui "기호를 그릴 때와 선택해 편집할 때 같은 빠른 색상을 쓴다"가 3회 중 1회 실패했다. 이 테스트는 변경 전 경로를 쓴다.
  - 기존 D114 부류로 보이며 원인은 미확인이다.
- 미실행
  - 자르기 커서·도구 유지·정렬·크기 경계는 editor-ui 자동 테스트로만 확인했다.
  - 드래그 대상이 다른 나머지 `windows-*` 스크립트는 실행하지 않았다.
