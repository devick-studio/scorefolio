# 첫 출시 기술 결정과 설계

기준은 [승인 PRD](../PRD.md)이다. 한국어 오프라인 Windows 앱을 단일 프로세스 소유 저장소와 격리된 편집 화면으로 구성한다.

## 기술 선택

WPF는 Windows 입력과 설치 환경에 적합하지만 PDF 페이지 재사용, 자르기, 한글 출력 및 화면 렌더링을 별도로 연결해야 한다. Electron은 배포 용량과 메모리 부담이 있지만 같은 Chromium에서 SVG 포인터 좌표·이미지·폰트·인쇄를 검증할 수 있고 오프라인 PDF.js와 pdf-lib를 함께 배포할 수 있다. 첫 버전은 Electron과 표준 JavaScript 모듈을 사용한다. 승인된 플랫폼은 Windows x64이다. 저장용 Node SQLite와 앱 종속성을 패키지에 포함한다. 네트워크 서비스와 원격 콘텐츠는 사용하지 않는다.

## 저장 및 편집 경계

- 메인은 로컬 파일 대화상자, SQLite, 백업·복원을 소유한다. 격리된 렌더러에는 필요한 명령만 전달한다. 외부 페이지 이동과 새 창은 차단한다.
- 원본을 SHA-256 키로 식별하고 불변 BLOB으로 보관한다. 같은 내용을 중복 복제하지 않는다. 새 원본을 초안에 넣더라도 라이브러리 항목을 만드는 시점은 콘티 저장 트랜잭션이다. 한 시점의 DB 복사본을 백업하고 복원을 시작하기 전에 무결성과 원본 해시를 검증한다.
- 콘티 문서에는 id, title, date, time, type, status, entries, pages가 있다. 각 entry에는 영속적인 id, songId, arrangementId, versionId와 title, tags, label, originalKey, key, assetId가 있다. 새 식별자는 초안에서 발급한다. 편곡의 특정 버전과 예배 페이지를 복사해 이력을 재현한다. 삭제는 참조하는 원본을 보존한다.
- 페이지는 {id, form, key, items}이고 크기는 A4 595.28 × 841.89 pt이다. items는 배열의 0번부터 차례로 그린다. 마지막 요소가 전경이다. 부모의 변환·클리핑을 각 마킹에 적용해 연결 여부에 따라 겹침 순서가 달라지지 않게 한다. 악보는 {id,kind:'score',entryId,assetId,sourcePage,nativeWidth,nativeHeight,x,y,w,h,angle,crop}이다. sourcePage는 0부터 시작한다. crop은 원본 좌표의 {x,y,w,h}, x,y,w,h는 자른 결과의 페이지 배치, angle은 배치 사각형 중심 기준 시계 방향 각도이다.
- 마킹에는 id, kind('text','line','pen','highlight','mask'), parentId(미연결 시 null), x,y,w,h, text, points([[x,y],…]), color, opacity, size, font가 필요한 만큼 들어간다. 연결 마킹은 회전 보정된 원본의 좌표를 사용하고 독립 마킹은 페이지 좌표를 사용한다. 자르기·이동·회전 변환과 클립을 렌더·출력에서 동일하게 적용한다. 송폼과 키는 페이지 독립 표시이고 메들리에서 한 세트만 그린다.
- 콘티를 기본 화면으로 삼는다. 왼쪽에서 예배·곡과 페이지를 선택하고 중앙에서 편집한다. 도구 옆 한국어 이름, 현재 활성 상태, 키보드 초점과 작업 결과를 표시한다. 악보지는 밝게 유지하고 텍스트 편집에서 앱 단축키가 입력을 가로채지 않도록 한다.
- 첫 버전의 고정 인터페이스는 새 원본 가져오기, 편곡·버전 스냅샷 만들기와 불러오기, 편집 문서 교체, 현재 페이지 렌더링, 콘티 PDF 출력이다. 사용자 확정 저장과 내부 초안 기록은 별도 명령이다.

## 모듈 간 계약

domain/store.mjs의 Store(dbPath)는 동기 인터페이스다. list()는 {services:[콘티 요약], songs:[{id,title,tags,favorite,deleted,arrangements:[{id,label,preferred,deleted,versions:[{id,entry,pages}]}]}]}를 반환한다. service(id), saveService(doc), deleteService(id), saveDraft(doc), loadDraft(), putAsset(bytes,mime), asset(id), saveArrangement(doc,entryId), updateSong(id,patch), updateArrangement(id,patch), restoreVersion(arrangementId,versionId), backup(path), close()를 제공한다. putAsset은 {id,duplicate}, asset은 {bytes,mime}을 반환한다. saveService와 saveArrangement는 영속 ID가 반영된 콘티 문서를 반환한다. 새 entry와 songId, arrangementId, versionId는 렌더러가 UUID로 지정한다. 편곡 업데이트/복제·원본 휴지통·복원의 추가 API는 구현자가 합의하면 기록한다. 앱 복원은 별도 검증된 파일로 전환하며 기존 데이터는 유지한다.

ui/scene.mjs는 renderPage(svg,page,getAsset,options)와 inspectAsset(bytes,mime)를 내보낸다. inspectAsset은 원본 페이지별 [{width,height}]를 반환한다. getAsset(assetId)는 비동기로 {bytes,mime}를 반환한다. renderPage는 SVG 내용을 그리고 마킹·악보에 data-id를 부여한다. 편집기는 scene 함수를 이용한다. app/pdf.mjs의 exportPdf(pages,getAsset)는 PDF 바이트를 반환한다.

ui/editor.mjs의 mountEditor(host,{getAsset,onChange,onStatus})는 {show(page),flush(),destroy()}를 반환한다. host 안에 도구와 편집 캔버스를 제공한다. show(null)은 비운다. 변경한 페이지는 onChange(page)로 즉시 전달한다. 송폼·키와 페이지 목록은 셸이 편집한다. page.form 및 page.key는 출력에 포함한다. 섹션 간 페이지 복사 시 item ID와 parentId는 함께 재발급한다.


## Windows 실험 결과

- 편집 도구의 V·T·B·E·C·U는 Photoshop 사용자가 익숙한 이동·문자·브러시·지우개·자르기·도형 키를 참고했다. 형광펜 H, 가림 M, 슬래시 S, 취소표 X, 화살표 A는 악보 편집에 맞춰 배정했다. 글자를 입력하거나 한글을 조합할 때에는 도구 키를 처리하지 않는다. [Adobe 기본 도구 단축키](https://helpx.adobe.com/content/dam/help/en/photoshop/using/default-keyboard-shortcuts/photoshop-keyboard-shortcuts.pdf)

- 콘티 편집 화면에서는 악보와 사용자가 칠한 형광펜을 먼저 알아볼 수 있어야 한다. 흰 악보, 연회색 작업대, 밝은 청회색 탐색 영역을 사용한다. 검정 사이드바는 시선이 왼쪽에 쏠리고 사용자가 선호하지 않아 제외했다. 차분한 블루는 저장·선택·키보드 초점에 쓰고 오류 안내에는 경고색을 쓴다. 악보 객체는 문서에 저장된 색으로 그린다. 기존 나눔고딕과 메뉴 구조를 유지한다.
- Microsoft Fluent 2의 중립 바탕과 상호작용 강조색 구분, Acrobat이 편집 도구 사이에서도 문서를 중앙에 두는 구성을 참고했다. 위 색상은 ScoreFolio에서 선택한 값이다. [Fluent 2 색상 설계](https://fluent2.microsoft.design/color/) · [Acrobat 작업 영역](https://helpx.adobe.com/acrobat/desktop/get-started/learn-the-basics/workspace.html)
- 악보 편집 도구의 영구 레이블이 중앙 작업 영역을 차지해, 자주 쓰는 선택·텍스트·가림·펜·형광펜·지우개는 한 번에 누르는 아이콘으로 바꾼다. 슬래시·X·화살표는 기호 목록에서 모양과 이름으로 고른다. 마킹 색·크기처럼 수치를 읽거나 입력할 때에는 한국어 레이블을 유지한다. Acrobat의 빠른 동작 도구와 OneNote의 직접 선택 펜·형광펜, 도형 모음을 참고했다. [Acrobat 작업 영역](https://helpx.adobe.com/acrobat/desktop/get-started/learn-the-basics/workspace.html) · [OneNote 그리기 도구](https://support.microsoft.com/en-gb/onenote/onenote-help-and-learning/draw-and-sketch-notes-in-onenote?nochrome=true)

- 콘티를 저장할 때 클릭 시점의 문서 사본을 확정하고 이후 입력은 다음 초안으로 순서대로 보관한다. 열려 있는 입력창은 확정 저장 응답 뒤에도 같은 편집 대상을 유지한다. 메들리에서 편곡을 추출하면 대상 곡의 악보와 연결 마킹을 하나의 묶음으로 페이지 가운데 배치한다. 두 곡의 상대 배치와 다음 곡으로의 연결 지시는 예배에 남긴다.
- iPad의 첫 출력 판독 결과에 따라 송폼은 상단에서 28pt, 기본 20pt 실제 굵은 나눔고딕으로 바꿨다. 화면과 PDF가 같은 줄바꿈 규칙을 사용한다. 기본 상태의 악보만 송폼 아래로 맞추고 사용자가 이동·자르기·회전한 악보의 위치는 유지한다.
- 미리보기에서 열리더라도 보호된 PDF는 조합 과정에서 출력할 수 없었다. 보안 설정을 식별해 처음 가져올 때 지원 조건을 안내한다. 원본을 보관하고 백업을 복원할 때는 SHA-256과 함께 실제 파일 서명과 MIME의 일치 여부를 확인한다.

- Windows 11 Pro x64 빌드 26300에서 Electron 45.5.0(Chromium 156.0.8078.109, Node 24.22.3)과 SQLite 3.54.1을 검증했다. PDF.js 6.5.438와 pdf-lib 1.17.1을 사용한다. WPF 대비 무거운 런타임은 개인 PC의 오프라인 배포 용량으로 수용했다.
- CropBox 원점이 0이 아닌 벡터 악보에 원본 90도·사용자 12도 회전, 비균등 크기 조절과 40% 형광펜을 적용했다. Windows의 Chromium 100·125·150% 렌더 배율에서 기준점이 유지됐다. PDF 폰트 부분 임베딩은 한글 일부를 누락해 나눔고딕·나눔명조 OFL 원본을 문서당 한 번씩 임베딩한다. PDF 페이지의 기존 주석 영역은 최대 300 dpi로 합성하고 나머지 벡터는 보존한다. 가림은 시각적 편집이며 파일에서 원문을 삭제하는 기능이 아니다.
- 활성 WAL 데이터베이스의 본체만 복사하면 마지막 태그가 누락됐다. VACUUM INTO로 새 파일을 만들고 앱 식별자·스키마·SQLite 무결성·외래 키·문서 및 원본 해시와 페이지 참조를 검증한다. 복원은 새 DB 파일에서 수행하고 성공한 뒤 설정이 가리키는 경로를 바꾼다. 쓰기 도중 프로세스를 종료하고 같은 콘티로 재시도해 중복 등록이 없음을 확인했다.
- 28.3 MB 원본 한 개를 사용한 실험에서 SQLite BLOB 가져오기는 128 ms, 외부 파일 스트리밍은 25 ms였다. 추가 최대 RSS는 약 85 MiB와 2 MiB였다. 첫 버전은 다중 파일 사이의 불일치 방지와 한 파일 백업을 우선한다. 매우 큰 악보집의 메모리 사용은 후속 측정 대상으로 남긴다.
- 자동 코드 교체는 후속으로 둔다. 실제 벡터 악보와 19세기 스캔 악보의 서로 다른 위치에 정답 네 코드를 배치한 뒤 Tesseract 5.4.0 eng, PSM 11을 오프라인에서 실행했다. 원문과 기준 좌표 25 px 이내가 동시에 맞은 결과는 3/4(0.27초), 2/4(0.90초)였다. 가사·기호를 포함한 후보 토큰은 71·326개였다. 표본이 작아 일반 정확도를 추정할 수 없고, 수동 입력 대비 교정 시간 이득도 입증되지 않았다. 첫 버전은 입력한 코드의 계산을 제공한다.
- 시험용 벡터 원본은 [Mutopia의 Amazing Grace](https://www.mutopiaproject.org/ftp/Traditional/amazing-mutopia/amazing-mutopia-a4.pdf), 스캔 원본은 [The New Jubilee Harp의 악보 53번](https://archive.org/details/harpor00bost/page/n40)이다. 시험 자료와 장치별 기록은 릴리스 산출물로 분리한다.

## 작업 워커와 동시 실행 (2026-12-04)

- PDF 내보내기·백업·복원은 메인 프로세스의 worker_threads 워커에서 실행한다. 200쪽 주석 PDF를 내보내는 동안 렌더러가 잰 `location()` 왕복 시간은 최대 2052 ms에서 0.8–1.6 ms로 줄었다. 앱을 종료하면 워커를 terminate하고, 남은 stage·임시 파일은 메인이 지운다.
- 백업 워커는 앱의 쓰기 연결과 별도로 `DatabaseSync(dbPath,{readOnly:true,timeout:5000})` 연결을 열어 `VACUUM INTO`를 실행한다. 일반 연결도 검토했다. Node 26.13 실험에서 WAL 모드로 `wal_autocheckpoint=0`을 두고, 체크포인트하지 않은 행이 -wal(12392 B)에 있는 상태에서 읽기 전용 연결의 `VACUUM INTO`가 성공했다. 그 행은 사본에 들어 있었다. 열린 Store에 원본을 넣은 직후 백업하고 복원해 그 원본을 읽는 단위 테스트, 그리고 Electron 45(dev·패키지)의 백업·복원 GUI 검증도 통과했다. 쓰기 권한이 필요 없으므로 읽기 전용 연결을 쓴다.
- 같은 종류의 작업은 하나만 실행하고, 두 번째 요청은 "이미 진행 중인 작업이 있습니다."로 거절한다. 백업과 복원은 같은 라이브러리 파일을 읽거나, 성공한 뒤 활성 연결을 바꾸므로 서로 거절한다. PDF 내보내기는 시작할 때 원본 바이트를 메인에서 복사해 넘기고 DB를 열지 않으므로 백업이나 복원과 함께 실행할 수 있다. 화면은 같은 규칙으로 메뉴와 버튼을 잠근다. 진행 문구는 작업별로 유지한다.
- 패키지 빌드(`npm run dist -- --publish never`)의 `app.asar` 안에서 다음을 확인했다. `asarUnpack` 설정은 필요 없었다. 압축이 풀린 항목은 electron-builder가 자동으로 푼 `@napi-rs/canvas` 네이티브 모듈뿐이다.
  - 워커 ESM(`app/worker.mjs`)을 불러온다.
  - pdfjs 주석 렌더링이 실행된다.
  - 글꼴 `readFile`로 출력 PDF에 NanumMyeongjo를 임베드한다.

## 연결 가림·형광펜의 악보 변형 (2026-12-04)

- 악보에 연결된 가림과 형광펜은 `scoreSpace:true`로 저장하고 악보 행렬을 그대로 따른다. 악보를 비균등하게 늘리거나 자르거나 회전해도 원래 덮던 원본 영역을 화면과 PDF에서 덮는다. 글자·파트 도장·펜·기호는 찌그러지면 읽기 어려워 기존 균일 배율을 유지한다.
- 표시가 없는 기존 항목은 저장된 해석을 그대로 유지해 화면과 PDF가 바뀌지 않는다. 편집기에서 그 악보의 크기·자르기·회전·배치 복원을 적용하기 직전에, 같은 실행 취소 단계 안에서 페이지 위치가 같은 scoreSpace 좌표로 변환한다. 실행 취소하면 표시 없는 원래 항목으로 돌아온다. 표시를 저장한 파일을 이전 버전 앱으로 여는 경우는 범위에서 제외하고 스키마 이전은 두지 않는다.
- 형광펜 선 굵기는 비등방 배율에서 방향에 따라 달라질 수 있음을 수용한다. 굵기를 따로 보정하려면 획을 별도 균일 공간에서 다시 그려야 해 화면과 PDF 경로가 갈라진다. 변환할 때 굵기 값은 두 축 배율의 기하 평균이 기존 균일 배율과 같으므로 그대로 둔다. 이미 비균등하게 늘어난 악보에 붙은 기존 형광펜은 scoreSpace로 변환되는 순간(회전·자르기처럼 배율을 바꾸지 않는 편집 포함) 선 굵기가 방향에 따라 달라 보일 수 있다.
- 연결된 텍스트는 파트 도장처럼 자르기 영역으로 잘라내지 않는다. 입력할 때 보이던 글자가 확정 후 사라지는 것은 오류로 인식된다.

## 정적 분석(ESLint)과 코드 서명 (2026-12-04)

- ESLint 10.16.0을 `@eslint/js` 10.0.1의 `recommended` 규칙, `globals` 17.15.0과 함께 도입하고 `npm run lint`를 CI에서 실행한다. 대안으로 Biome와 `tsc --checkJs`를 검토했다. Biome는 서식 도구와 한 묶음이라 기존의 압축형 코드 스타일을 바꾸라는 압력이 생기고, `tsc --checkJs`는 JSDoc 타입 주석을 전반에 요구해 첫 버전 범위를 넘는다. 미사용 변수·미정의 참조·도달 불가 코드 같은 실제 결함만 잡으면 충분하므로 서식·스타일 규칙은 넣지 않았다.
- 전역은 영역별로 나눴다. flat config는 일치한 설정의 globals를 병합하므로 영역마다 겹치지 않게 지정했다. `ui/`는 browser만, `app/`·`scripts/`·`tests/`는 node만 허용한다. 렌더러가 불러오는 `domain/` 파일은 ES 표준 전역에 browser와 node에 모두 있는 전역(console, setTimeout, URL, TextEncoder, structuredClone 등)만 허용하고, `node:sqlite`를 쓰는 `domain/store.mjs`만 node 전역을 허용한다. Playwright의 `evaluate`에 넘기는 함수는 브라우저 문맥에서 실행되므로 `tests/windows-*.mjs`와 페이지 전역을 쓰는 두 UI 시험(`editor-ui`, `songbooks-ui`)에만 browser 전역을 더했다. `no-undef`를 끄지 않았다. `...rest`로 속성을 제외하는 구조 분해는 `ignoreRestSiblings`로 허용했다. 영역별 전역을 탐침 파일로 확인했고 `domain/`의 렌더러 공용 파일에서 위반은 없었다.
- 코드 서명은 보류한다. 인증서는 유료이고 구입·보관 방식은 사용자가 정해야 한다. 서명하지 않은 설치 파일은 설치와 자동 업데이트 때 Windows SmartScreen 경고를 띄울 수 있다. 사용자가 인증서를 정하면 `build.win.signExecutable` 설정과 릴리스 절차에 반영한다.
