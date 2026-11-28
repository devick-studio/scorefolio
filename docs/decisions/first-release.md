# 첫 출시 기술 결정과 설계

기준은 [승인 PRD](../PRD.md)이다. 한국어 오프라인 Windows 앱을 단일 프로세스 소유 저장소와 격리된 편집 화면으로 구성한다.

## 기술 선택

WPF는 Windows 입력과 설치 환경에 적합하지만 PDF 페이지 재사용, 자르기, 한글 출력 및 화면 렌더링을 별도로 연결해야 한다. Electron은 배포 용량과 메모리 부담이 있지만 같은 Chromium에서 SVG 포인터 좌표·이미지·폰트·인쇄를 검증할 수 있고 오프라인 PDF.js와 pdf-lib를 함께 배포할 수 있다. 첫 버전은 Electron과 표준 JavaScript 모듈을 사용한다. 승인된 플랫폼은 Windows x64이다. 저장용 Node SQLite와 앱 종속성을 패키지에 포함한다. 네트워크 서비스와 원격 콘텐츠는 사용하지 않는다.

## 저장 및 편집 경계

- 메인은 로컬 파일 대화상자, SQLite, 백업·복원을 소유한다. 격리된 렌더러에는 필요한 명령만 전달한다. 외부 페이지 이동과 새 창은 차단한다.
- 원본을 SHA-256 키로 식별하고 불변 BLOB으로 보관한다. 같은 내용을 중복 복제하지 않는다. 새 원본을 초안에 넣더라도 라이브러리 항목을 만드는 시점은 콘티 저장 트랜잭션이다. 한 시점의 DB 복사본을 백업하고 복원을 시작하기 전에 무결성과 원본 해시를 검증한다.
- 콘티 문서에는 id, title, date, time, type, status, entries, pages가 있다. 각 entry에는 영속적인 id, songId, arrangementId, versionId와 title, tags, label, originalKey, key, assetId가 있다. 새 식별자는 초안에서 발급한다. 편곡의 특정 버전과 예배 페이지를 복사해 이력을 재현한다. 삭제는 참조하는 원본을 보존한다.
- 페이지는 {id, form, key, items}이고 크기는 A4 595.28 × 841.89 pt이다. items는 뒤에서 앞으로 그린다. 악보는 {id,kind:'score',entryId,assetId,sourcePage,nativeWidth,nativeHeight,x,y,w,h,angle,crop}이다. sourcePage는 0부터 시작한다. crop은 원본 좌표의 {x,y,w,h}, x,y,w,h는 자른 결과의 페이지 배치, angle은 배치 사각형 중심 기준 시계 방향 각도이다.
- 마킹에는 id, kind('text','line','pen','highlight','mask'), parentId(미연결 시 null), x,y,w,h, text, points([[x,y],…]), color, opacity, size, font가 필요한 만큼 들어간다. 연결 마킹은 회전 보정된 원본의 좌표를 사용하고 독립 마킹은 페이지 좌표를 사용한다. 자르기·이동·회전 변환과 클립을 렌더·출력에서 동일하게 적용한다. 송폼과 키는 페이지 독립 표시이고 메들리에서 한 세트만 그린다.
- 콘티를 기본 화면으로 삼는다. 왼쪽에서 예배·곡과 페이지를 선택하고 중앙에서 편집한다. 도구 옆 한국어 이름, 현재 활성 상태, 키보드 초점과 작업 결과를 표시한다. 악보지는 밝게 유지하고 텍스트 편집에서 앱 단축키가 입력을 가로채지 않도록 한다.
- 첫 버전의 고정 인터페이스는 새 원본 가져오기, 편곡·버전 스냅샷 만들기와 불러오기, 편집 문서 교체, 현재 페이지 렌더링, 콘티 PDF 출력이다. 사용자 확정 저장과 내부 초안 기록은 별도 명령이다.

## 모듈 간 계약

domain/store.mjs의 Store(dbPath)는 동기 인터페이스다. list()는 {services:[콘티 요약], songs:[{id,title,tags,favorite,deleted,arrangements:[{id,label,preferred,deleted,versions:[{id,entry,pages}]}]}]}를 반환한다. service(id), saveService(doc), deleteService(id), saveDraft(doc), loadDraft(), putAsset(bytes,mime), asset(id), saveArrangement(doc,entryId), updateSong(id,patch), updateArrangement(id,patch), restoreVersion(arrangementId,versionId), backup(path), close()를 제공한다. putAsset은 {id,duplicate}, asset은 {bytes,mime}을 반환한다. saveService와 saveArrangement는 영속 ID가 반영된 콘티 문서를 반환한다. 새 entry와 songId, arrangementId, versionId는 렌더러가 UUID로 지정한다. 편곡 업데이트/복제·원본 휴지통·복원의 추가 API는 구현자가 합의하면 기록한다. 앱 복원은 별도 검증된 파일로 전환하며 기존 데이터는 유지한다.

ui/scene.mjs는 renderPage(svg,page,getAsset,options)와 inspectAsset(bytes,mime)를 내보낸다. inspectAsset은 원본 페이지별 [{width,height}]를 반환한다. getAsset(assetId)는 비동기로 {bytes,mime}를 반환한다. renderPage는 SVG 내용을 그리고 마킹·악보에 data-id를 부여한다. 편집기는 scene 함수를 이용한다. app/pdf.mjs의 exportPdf(pages,getAsset)는 PDF 바이트를 반환한다.

ui/editor.mjs의 mountEditor(host,{getAsset,onChange,onStatus})는 {show(page),flush(),destroy()}를 반환한다. host 안에 도구와 편집 캔버스를 제공한다. show(null)은 비운다. 변경한 페이지는 onChange(page)로 즉시 전달한다. 송폼·키와 페이지 목록은 셸이 편집한다. page.form 및 page.key는 출력에 포함한다. 섹션 간 페이지 복사 시 item ID와 parentId는 함께 재발급한다.
