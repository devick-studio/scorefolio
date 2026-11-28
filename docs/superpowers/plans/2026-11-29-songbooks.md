# 악보집 통합 구현 계획

**목표** 날짜순 전체 악보집에서 찾기·분류·재사용을 완결하고 실제 편집기의 저장 동작을 유지한다. [상세 설계](../specs/2026-11-29-songbooks-design.md)

**구조와 기술** 기존 Electron, SQLite, HTML 모듈 및 편집기를 재사용한다. 탐색 화면을 한 모듈로 격리한다. 저장 API의 서비스 내부 명칭은 유지한다. 작성자와 다른 담당자가 설계 및 최종 코드를 검토한다.

1. 데이터 계층. `domain/document.mjs`의 `bookLabels(doc)`, 기존 이름 표시 및 PDF 기본 파일명, `domain/store.mjs`의 `listFolders/createFolder/deleteFolder`와 문서 참조 검증을 작성한다. 생성은 {id,name}을 반환한다. labels가 없을 때만 기존 type을 사용한다. `app/main.mjs`와 preload에 세 API를 연결한다. 저장·초안·복제·이전·백업·최근 연결이 남은 폴더 삭제 시도 각각을 실패 테스트부터 작성한다.
2. 탐색 화면. `ui/songbooks.mjs`와 `ui/songbooks.css`에 목록/표지, 검색, 폴더·라벨 필터, 곡 필터, 빈 상태와 더보기를 구현한다. 인터페이스는 `createSongbooks(host,{catalog,openBook,duplicateBook,deleteBook,createFolder,deleteFolder})`이고 `draw(), filterSong(songId), folderId, reset()`을 제공한다. 저장 목록만 그린다. 검색/보기는 로컬 뷰 상태로 관리하고 SQLite 백업에는 자료의 분류를 넣는다.
3. 셸. `ui/index.html`에 별도 history-view 없이 악보집과 곡 라이브러리를 배치한다. `ui/shell.mjs`에서 기존 편집기·이탈 및 저장 보호를 재사용한다. 선택 정보에 폴더·라벨을 두고 곡에서 열 때는 실제 entryId를 포함하는 첫 페이지를 선택한다. 명시적으로 편집을 마치지 않은 초안 회복을 확인한다.
4. 실제 Windows 회귀. 기존 GUI 시나리오를 새 화면과 실제 조작 경로로 옮기고 전체 자료, 동일 이름·메들리·분류·보기 전환·작은 창·키보드·저장 실패/재시도를 확인한다. README, PRD, 백로그에 현재 동작과 남은 범위를 반영한다.
5. 독립 리뷰 후 단위/통합 테스트, Windows 1.2.0 패키징, 추출 앱 재검증과 화면 캡처를 수행한다. 사용자 프로필과 기존 설치는 검증에 사용하지 않는다. 릴리스 기록에 결과와 확인하지 못한 경계를 남긴다.

## 실행 결과

데이터 계층은 `1bc0752`, 탐색 화면과 시간 표시는 `e33b43f`와 `d78a47a`, 셸 통합은 `2a8bddd`, Windows GUI 회귀는 `dc8afe4`에 반영했다. 독립 리뷰에서 지적한 비동기 대화상자의 초점, 편곡 조와 페이지 표시 키의 구분, 동일 날짜·이름 문서의 시간 식별을 수정하고 재검증했다. 패키지 검증 수치와 남은 실기기 경계는 [1.2.0 릴리스 기록](../../releases/1.2.0.md)에 정리했다.
