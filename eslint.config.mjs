import js from '@eslint/js'
import globals from 'globals'

export default [
  { ignores: ['dist/**', 'node_modules/**', 'coverage/**', 'out/**', 'artifacts/**', '.superpowers/**', '.claude/**'] },
  js.configs.recommended,
  // 구조 분해로 일부 속성을 제외하는 관용구(...rest)는 제외한 이름을 미사용으로 보지 않는다.
  { rules: { 'no-unused-vars': ['error', { ignoreRestSiblings: true }] } },
  { languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: globals.node } },
  // domain/은 렌더러와 Node 양쪽에서 불러오므로 두 환경에 공통인 전역만 허용한다.
  { files: ['domain/**/*.mjs'], languageOptions: { globals: { ...globals.es2025 } } },
  { files: ['ui/**/*.mjs'], languageOptions: { globals: globals.browser } },
  // Playwright의 evaluate에 넘기는 함수는 브라우저 문맥에서 실행되므로 브라우저 전역도 허용한다.
  { files: ['tests/windows-*.mjs'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
  // 이 두 테스트는 페이지 안에서 window에 붙인 전역을 evaluate 함수가 이름만으로 참조한다.
  { files: ['tests/editor-ui.test.mjs'], languageOptions: { globals: { ...globals.node, ...globals.browser,
    editor: 'writable', snapshot: 'writable', draftPages: 'writable', statuses: 'writable', mountTestEditor: 'readonly',
    toolbarClipboard: 'readonly', priorPage: 'readonly', dprListeners: 'readonly' } } },
  { files: ['tests/songbooks-ui.test.mjs'], languageOptions: { globals: { ...globals.node, ...globals.browser,
    browser: 'readonly', opened: 'readonly' } } }
]
