const parser = require('@typescript-eslint/parser')

module.exports = [
  { ignores: ['**/data/**', 'dist/**', 'public/**', 'coverage/**', 'build/**'] },
  {
    files: ['**/*.{js,jsx,cjs,mjs,ts,tsx}'],
    languageOptions: { parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: {
      'no-debugger': 'error',
      'no-unreachable': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-constant-binary-expression': 'error',
      'no-fallthrough': 'error',
      'no-unsafe-finally': 'error',
      'no-async-promise-executor': 'error',
      'no-self-assign': 'error',
      'no-dupe-else-if': 'error',
      'no-loss-of-precision': 'error',
      'no-unsafe-optional-chaining': 'error',
      'use-isnan': 'error',
    },
  },
]
