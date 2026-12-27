import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

// Screens (src/lib/screens.ts): the tab screens live in src/views/modern/ and build on the shared
// layers only. They never import a page (src/pages/: Databases, Configuration, the legacy Extras),
// and only the screen registry imports them.
const PAGES = ['**/pages/*']
const MODERN_VIEWS = ['**/views/modern', '**/views/modern/*']

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
  },
  {
    files: ['src/views/modern/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{
        group: PAGES,
        message: 'Tab screens build on shared layers (lib/, content blocks), not on pages.',
      }] }],
    },
  },
  {
    files: ['**/*.{ts,tsx}'],
    ignores: ['src/views/modern/**', 'src/lib/screens.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{
        group: MODERN_VIEWS,
        message: 'Only the screen registry (src/lib/screens.ts) imports tab screens.',
      }] }],
    },
  },
])
