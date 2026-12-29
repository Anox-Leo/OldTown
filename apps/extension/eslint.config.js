// @ts-check
const eslint = require('@eslint/js');
const { defineConfig } = require('eslint/config');
const tseslint = require('typescript-eslint');
const angular = require('angular-eslint');
const noComments = require('./eslint-rules/no-comments.js');

module.exports = defineConfig([
  { ignores: ['src/wasm/**', 'dist/**'] },
  {
    files: ['**/*.ts'],
    extends: [
      eslint.configs.recommended,
      tseslint.configs.recommended,
      tseslint.configs.stylistic,
      angular.configs.tsRecommended,
    ],
    processor: angular.processInlineTemplates,
    rules: {
      '@angular-eslint/directive-selector': [
        'error',
        {
          type: 'attribute',
          prefix: 'app',
          style: 'camelCase',
        },
      ],
      '@angular-eslint/component-selector': [
        'error',
        {
          type: 'element',
          prefix: 'app',
          style: 'kebab-case',
        },
      ],
    },
  },
  {
    files: ['**/*.{js,cjs,mjs,ts,mts}'],
    languageOptions: { parser: tseslint.parser },
    plugins: { local: { rules: { 'no-comments': noComments } } },
    rules: { 'local/no-comments': 'error' },
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/platform/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...[
          'Identifier[name=/^(GECKO|offscreen)$/]',
          'MemberExpression[property.value="offscreen"]',
          'MemberExpression[property.name=/^userAgent/]',
          'Literal[value="brave"]',
          'CallExpression[callee.object.property.name="notifications"][callee.property.name="create"]',
          'Literal[value=/chrome:\\/\\//]',
          'TemplateElement[value.raw=/chrome:\\/\\//]',
        ].map((selector) => ({
          selector,
          message: 'Ce qui dépend du navigateur va dans src/platform/.',
        })),
      ],
    },
  },
  {
    files: ['**/*.html'],
    extends: [angular.configs.templateRecommended, angular.configs.templateAccessibility],
    rules: {},
  },
]);
