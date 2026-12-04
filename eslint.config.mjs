import js from '@eslint/js'
import globals from 'globals'

// flat config는 일치하는 설정의 globals를 병합하므로 영역마다 허용 전역을 겹치지 않게 따로 정한다.
const node = globals.node
const browser = globals.browser
const nodeAndBrowser = { ...node, ...browser }
// 렌더러와 Node가 함께 불러오는 domain/ 파일은 양쪽에 모두 있는 전역만 쓸 수 있다.
const shared = Object.fromEntries(Object.keys(browser).filter(name => name in node && !/^(local|session)Storage$|^Storage$/.test(name)).map(name => [name, browser[name]]))

export default [
  { ignores: ['dist/**', 'node_modules/**', 'coverage/**', 'out/**', 'artifacts/**', '.superpowers/**', '.claude/**'] },
  js.configs.recommended,
  // 구조 분해로 일부 속성을 제외하는 관용구(...rest)는 제외한 이름을 미사용으로 보지 않는다.
  { rules: { 'no-unused-vars': ['error', { ignoreRestSiblings: true }] } },
  { languageOptions: { ecmaVersion: 'latest', sourceType: 'module' } },
  { files: ['app/**/*.{mjs,cjs}', 'scripts/**/*.mjs', 'tests/**/*.{mjs,cjs}', '*.mjs'], languageOptions: { globals: node } },
  { files: ['ui/**/*.mjs'], languageOptions: { globals: browser } },
  { files: ['domain/**/*.mjs'], languageOptions: { globals: shared } },
  // domain/store.mjs는 node:sqlite를 쓰는 메인 프로세스 전용이다.
  { files: ['domain/store.mjs'], languageOptions: { globals: node } },
  // Playwright의 evaluate에 넘기는 함수는 브라우저 문맥에서 실행되므로 브라우저 전역도 허용한다.
  { files: ['tests/windows-*.mjs'], languageOptions: { globals: nodeAndBrowser } },
  // 이 두 테스트는 페이지 안에서 window에 붙인 전역을 evaluate 함수가 이름만으로 참조한다.
  { files: ['tests/editor-ui.test.mjs'], languageOptions: { globals: { ...nodeAndBrowser,
    editor: 'writable', snapshot: 'writable', draftPages: 'writable', statuses: 'writable', mountTestEditor: 'readonly',
    toolbarClipboard: 'readonly', priorPage: 'readonly', dprListeners: 'readonly' } } },
  { files: ['tests/songbooks-ui.test.mjs'], languageOptions: { globals: { ...nodeAndBrowser,
    browser: 'readonly', opened: 'readonly' } } }
]
