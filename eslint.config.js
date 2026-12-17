import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';

export default [
  {
    ignores: [
      'dist/**',
      'backups/**',
      'supabase/**',
      'node_modules/**',
      '.vercel/**',
      'public/**',
      'test_*.js',
      'test_*.cjs',
      'test_*.mjs',
      'verify_*.mjs',
      'run_all_tests.js',
      'audit_*.cjs',
    ],
  },
  {
    files: ['src/**/*.{js,jsx}', 'server/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
      },
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...js.configs.recommended.rules,
      'no-unused-vars': 'off',
      'no-empty': 'off',
      'no-undef': 'error',
      'no-useless-escape': 'off',
      'no-useless-catch': 'off',
      'no-async-promise-executor': 'off',
      'no-control-regex': 'off',
      'no-constant-condition': 'off',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'off',
      'react-refresh/only-export-components': 'off',
    },
  },
];
