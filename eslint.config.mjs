/* Baseline enxuto: pega erros reais e regras de segurança sem exigir uma
   reforma de estilo no código existente. Formatação fica fora do lint. */
import tsParser from '@typescript-eslint/parser';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'dist-electron/**',
      '.tmp/**',
      'release/**',
      'reverse_based/**',
      '.agents/**',
      '.superpowers/**',
      '.github/modernize/**',
      'vendor/**',
    ],
  },
  {
    files: ['src/**/*.{ts,tsx}', 'electron/**/*.ts', 'scripts/**/*.{mjs,cjs}'],
    plugins: {
      'react-hooks': reactHooks,
    },
    /* Os eslint-disable existentes são intencionais; a baseline não os acusa. */
    linterOptions: {
      reportUnusedDisableDirectives: 'off',
    },
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 2022,
        sourceType: 'module',
        ecmaFeatures: { jsx: true },
      },
    },
    rules: {
      'no-debugger': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-dupe-keys': 'error',
      'no-unreachable': 'error',
      'no-fallthrough': 'error',
      'no-constant-condition': ['error', { checkLoops: 'allExceptWhileTrue' }],
      /* Regra existe para as diretivas eslint-disable já presentes; a baseline
         não tenta reformar as dependências de hooks neste momento. */
      'react-hooks/exhaustive-deps': 'off',
    },
  },
];
