import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  // `.claude/**` berisi tooling pihak ketiga (RuFlo statusline helper), bukan
  // kode aplikasi. File itu memakai directive eslint-disable untuk rule
  // TypeScript yang tidak dimuat di config ini, sehingga selalu menghasilkan
  // "Definition for rule ... was not found" dan tidak bisa diperbaiki dari sisi
  // aplikasi.
  globalIgnores(['**/dist/**', '.claude/**']),
  {
    files: ['apps/web/src/**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    rules: {
      'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z_]' }],
    },
  },
  {
    files: ['apps/api/**/*.js', 'packages/domain/**/*.js', 'drizzle.config.js', 'apps/web/vite.config.js'],
    extends: [js.configs.recommended],
    languageOptions: {
      ecmaVersion: 2020,
      globals: {
        ...globals.node,
        ...globals.es2021,
      },
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
      },
    },
    rules: {
      'no-unused-vars': ['error', { varsIgnorePattern: '^[A-Z_]' }],
    },
  },
])
