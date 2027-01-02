import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import globals from 'globals'
import prettier from 'eslint-config-prettier'

export default [
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    files: ['**/*.ts', '**/*.js', '**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          // `const { series: _series, ...rest } = options` names a key in order to
          // *exclude* it from the rest, which is a use rather than an oversight.
          ignoreRestSiblings: true,
        },
      ],
      // The geo and topojson ecosystems are loosely typed at their boundaries, and
      // forcing them into precise shapes obscures more than it protects.
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
      'no-console': 'off',
    },
  },
  {
    // The opt-in module folders carry no core code at runtime: a module imports
    // its own files, the shared contract and the generated release, and
    // reaches everything else through the host its map hands it. Type imports
    // are free (they are erased). The rollup `boundary` plugin enforces the
    // same rule on the bundles. `src/story/**` joins this once the story code
    // stops importing the core at runtime.
    files: ['src/elevation/**/*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '../*',
                '!../modules',
                '../modules/*',
                '!../modules/contract',
                '!../release.generated',
              ],
              allowTypeImports: true,
              message:
                'A module imports only its own files; reach the core through the host (see modules/hosts.ts).',
            },
            {
              group: ['d3-*', 'apex-commons', 'apex-commons/*', 'topojson-client'],
              allowTypeImports: true,
              message:
                'A module imports only its own files; reach the core through the host (see modules/hosts.ts).',
            },
          ],
        },
      ],
    },
  },
  {
    // The core reaches module code only through the runtime a module hands
    // back (modules/hosts.ts), never by importing it. `**/story/*` joins this
    // once the core stops importing the story files at runtime.
    files: ['src/**/*.ts'],
    ignores: ['src/story/**', 'src/elevation/**', 'src/story*.ts', 'src/elevation*.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/elevation/*'],
              allowTypeImports: true,
              message: 'The core reaches module code only through its runtime (modules/hosts.ts).',
            },
            {
              // The entry files, as a regex: a `group` entry `./story` would
              // also match everything under the `./story/` folder.
              regex: '^\\./(story|elevation)(\\.global)?$',
              allowTypeImports: true,
              message: 'The core reaches module code only through its runtime (modules/hosts.ts).',
            },
          ],
        },
      ],
    },
  },
  {
    // `**/dist/**` rather than `dist/**`: the wrappers build into their own dist,
    // and linting a minified bundle reports a hundred things about terser's output.
    // `src/release.generated.ts` is written by scripts/write-release.mjs, whose
    // blanket `eslint-disable` header this config reports as unused.
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      'coverage/**',
      'examples/data/**',
      'src/release.generated.ts',
    ],
  },
]
