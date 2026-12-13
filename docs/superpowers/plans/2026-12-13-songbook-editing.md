# 악보집 편집 개선 구현 계획

> 저장은 별도 구현 담당자가 진행하고, 편집기와 서식은 같은 작업 트리에서 순차 구현한다.

**Goal:** 도장·글자색·자르기, 악보집 저장, 서식과 자동 정렬을 승인한 방식으로 개선한다.

**Architecture:** 저장소가 곡 등록과 악보집 저장을 한 번에 처리한다. 서식은 악보집과 페이지의 값으로 유지하고 화면과 PDF에 같은 항목을 전달한다. 이동 계산은 페이지 좌표에서 수행한다.

**Tech Stack:** Electron, Node.js SQLite, SVG, pdf-lib, node:test, Playwright.

**Spec:** [승인 설계](../specs/2026-12-13-songbook-editing-design.md)

## Global Constraints

기준 7613fb4, 형식 1~4 이관 전 백업, 개인 데이터에 접근하지 않는 Windows 검증. 의존성 변경과 배포는 제외한다. 매 단계 실패 확인, 구현, 통과 확인 후 관련 경로만 커밋한다.

## Review Focus

- 전용 곡 재등록, 창 닫기 취소, 응답 유실 시 이중 등록 방지
- 이미 찍은 도장과 한글 입력 중 키 전달 분리
- 회전된 악보와 연결 도장이 함께 여백 안에 남는지 확인
- 전환 이전 문서 및 라이브러리 출력과 마킹 보존
- 자동 항목의 곡 소속·페이지 순서 변경 및 백업 복원

### Task 1: 저장 경계와 곡 등록

- [x] `tests/store.test.mjs`와 저장 선택 테스트에서 전용 곡 ID 제거, 세 가지 혼합 저장·재시도·취소·이관 실패를 확인한다. `node --test tests/store.test.mjs`에서 기존 자동 등록으로 실패해야 한다.
- [x] `domain/store.mjs`, `domain/store-document.mjs`에서 형식 5, `saveService(doc,choices)`, bookOnly와 참조 검증을 추가한다. 서식 보관 테이블은 작업 4와 공유한다.
- [x] `ui/document-session.mjs`, `ui/entry-list.mjs`, `ui/version-settings.mjs`, `ui/shell.mjs`를 연결한다. 미결정 곡 확인·취소, 즉시 등록과 재시도, 삭제 복원을 구분한다.
- [x] 저장 테스트 통과, Windows 저장·닫기 확인 후 서식 저장과 함께 feat(library)로 기록한다.

### Task 2: 편집 도구

- [x] `tests/editor-ui.test.mjs`에서 A를 찍은 뒤 B 입력, 다시 찍고 A를 직접 선택해 수정, 글자 색 한 버튼과 자르기 표시를 확인한다. `node --test tests/editor-ui.test.mjs`로 이전 상태를 확인한다.
- [x] `ui/editor.mjs`, `ui/color-palette.mjs`, `ui/editor-icons.mjs`, `ui/editor.css`에서 다음 도구 속성과 선택을 분리하고 기존 색상표를 재사용한다.
- [x] 같은 명령에서 실패 0건 확인 후 fix(editor)로 기록한다.

### Task 3: 이동과 안내선

- [x] `tests/magnet.test.mjs`에 12·6·10px 경계, 배율, 폭이 다른 상자의 간격, Alt·Shift 제한과 취소를 고정한다. `node --test tests/magnet.test.mjs`로 미구현을 확인한다.
- [x] `domain/magnet.mjs`에서 외곽과 이동량으로 보정값 및 안내선을 반환하고 `ui/editor.mjs`의 기존 이동 미리보기와 서식 이동에서 공유한다. 단축키 이동과 그리기는 보정하지 않는다.
- [x] 단위 및 편집기 테스트 통과 후 feat(editor)로 기록한다.

### Task 4: 서식 데이터와 출력

- [x] `tests/format.test.mjs`에서 전환 전후 원본 보존, 메들리, 페이지 번호, 전용 문구 제외, 예외 및 복원을 확인한다. `node --test tests/format.test.mjs`로 실패를 확인한다.
- [x] `domain/format.mjs`에서 상자·자동 항목·원래 배치와 예외를 관리한다. `domain/document.mjs`, `domain/store-document.mjs`, `domain/geometry.mjs`, `ui/scene.mjs`에 출력·검증 경로를 연결한다. `app/pdf.mjs`의 기존 `pageLabels` 경로를 그대로 사용한다.
- [x] `domain/store.mjs`, `app/main.mjs`, `app/preload.cjs`의 내 서식 보관·검증 경로를 연결한다. 단위·그래픽·저장 검사 통과 후 형식 5와 함께 기록한다.

### Task 5: 서식 편집과 통합

- [x] `tests/windows-format.mjs`에서 독립 배치, 공통·개별, 자동 항목, 새 서식 저장과 다시 열기를 재현한다.
- [x] `ui/shell.mjs`, `ui/editor.mjs`, `ui/format-controls.mjs`에 서식 선택·관리와 상자 속성 및 다중 선택, 실행 취소를 연결한다. 기존 블록을 명시적으로 전환한다.
- [x] `npm run lint`, `npm test`, 시간 제한 300초 Windows GUI 확인, 독립 리뷰·수정, README 및 검증 기록 후 로컬 통합한다.

## 2026-12-13 구현 및 검증 기록

Windows 11 10.0.26300 x64, Node.js 26.13.0, Electron 개발 빌드. 기준 7613fb4에서 시작했다. 원격 푸시, 배포, 사용자 라이브러리 이관은 하지 않았다.

- 9dc6071에서 도장 배치 직후의 선택을 풀고 글자 색과 방향별 자르기 커서를 변경했다. 기준 코드에서 일반 영문 입력만으로 방금 놓은 글자가 바뀌는 증상은 재현되지 않았다. 선택 ID가 남는 경로를 확인하고 연속 배치와 기존 도장 재선택을 검사했다. 편집기 104개 통과.
- ed81c30에서 이동 중 화면 거리 기준을 12·6·10px로 고정했다. 페이지·객체·동일 간격 안내, Shift 방향 고정과 Alt 해제, Esc 및 배율을 검사했다. 편집기와 마그넷 108개 통과.
- b0206cc에서 작업 1·4·5의 공용 저장소와 UI를 함께 통합했다. 형식 5 이관과 백업, 등록 선택과 곡 메뉴, 독립 배치와 공통·개별 적용, 저장 서식 및 PDF를 확인했다. 저장 선택을 생략한 내부 호출은 기존 동작을 유지하며 앱의 악보집 저장은 명시적 선택을 전달한다.
- 독립 리뷰에서 지적한 저장 후 원곡 키 손실과 실행 취소 사본 반영 시 예외 처리를 수정했다. 영구 삭제 연결은 퇴역 이력으로 대조한다. 복구 시에는 등록을 건드리지 않으며 다음 명시적 저장에서 재확인한다. 자동 배치 복원, 새 식별자로 붙인 곡의 불필요한 변경 이력, 전환 후 추가 페이지의 되돌리기를 회귀 테스트로 고정했다.
- 최종 작업 트리에서 `npm run lint`, `git diff --check`, `npm test` 통과. 516개 성공, 실패·건너뜀 0개. 개별 단계 수치는 전체에 포함된다.
- 임시 프로필에서 `timeout 300 node tests/windows-이름.mjs`로 순차 실행했다. format, parts, header-layout, flow, gui, close-guard, library, version-switch, medley, import-choices, page-import, pages, songbooks, service-details가 통과했다. 독립 Windows QA도 작업 중 format, parts, header-layout, flow를 통과했다. 초기 환경 조회는 권한 제한이 있어 개별 테스트 명령만 사용했다.
- 별도 `windows-page-actions.mjs`는 13개 중 11개 통과했다. 빈 캔버스 우클릭에서 페이지 관리와 기존 곡으로 이동 메뉴를 찾지 못하는 두 항목은 7613fb4를 별도 폴더에 추출해 같은 조건에서 재현했다. 편집기에서 빈 곳을 우클릭해도 이벤트를 먼저 소비한다. 이번 요청에 포함되지 않아 기존 문제로 남긴다.
- 새 기능의 모든 테마·배율 조합을 수동으로 대조하지는 않았다. 설치 패키지와 업그레이드 배포 검증은 이번 개발 빌드 범위에서 제외했다.

## 2026-12-13 캔버스 우클릭 후속 수정

- 7a2985d에서 페이지 관리와 기존 곡으로 이동 메뉴가 열리지 않는 두 실패를 재현했다. 편집기가 빈 종이의 이벤트까지 먼저 처리해 페이지 목록이 메뉴를 열지 못했다.
- 88152ad에서 편집기가 우클릭 대상과 선택 상태를 보고 메뉴를 한 번만 연다. 여러 장을 선택하면 악보 위에서도 페이지 선택을 유지하며, 직접 선택한 객체의 순서 메뉴는 그대로 쓴다. 독립 리뷰 후 페이지가 없을 때의 단축키 처리 범위와 메뉴 오류 표시를 보완했다.
- Windows 11 개발 빌드에서 `timeout 300 node tests/windows-page-actions.mjs`를 실행해 기존 두 실패와 새 우클릭·Shift+F10 회귀 검사 포함 14개 모두 통과했다. 독립 Windows QA도 14개 통과했다. `npm test` 516개 통과, 실패·건너뜀 0개. `npm run lint`와 `git diff --check` 통과.
