/**
 * Vitest configuration.
 *
 * The suite ran on Vitest's defaults until the framework wrappers arrived, and it
 * still would if not for one thing: a wrapper imports `apexmaps` the way a
 * consumer does, by package name. Through the workspace symlink that resolves to
 * this package's `exports`, which point at `dist/`, so wrapper tests would only
 * pass after a build and would silently test the *previous* build if one was
 * stale. Aliasing the bare specifier to source means `npm test` needs no build
 * step and a wrapper is always tested against the core in the working tree.
 *
 * The alias is anchored so it cannot swallow subpath imports like
 * `apexmaps/apexmaps.css`, which must keep resolving through the package.
 */
import { defineConfig } from 'vitest/config'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^apexmaps$/,
        replacement: fileURLToPath(new URL('./src/index.ts', import.meta.url)),
      },
      {
        find: /^apexmaps\/story$/,
        replacement: fileURLToPath(new URL('./src/story.ts', import.meta.url)),
      },
      {
        find: /^apexmaps\/elevation$/,
        replacement: fileURLToPath(new URL('./src/elevation.ts', import.meta.url)),
      },
      {
        find: /^apexmaps\/wrappers$/,
        replacement: fileURLToPath(new URL('./src/wrappers/index.ts', import.meta.url)),
      },
      {
        // The Angular wrapper is tested as its BUILT package, because signal
        // inputs, outputs and signal queries are initializer APIs that exist
        // only after the Angular compiler has run: pure JIT over type-stripped
        // source never registers them. The dist FESM carries partial-Ivy
        // declarations that JIT-link at runtime, and its own `apexmaps` imports
        // still resolve through the aliases above, so there is exactly one core
        // class in the process. When the dist is missing the alias points at a
        // module that throws instructions instead of a resolution error.
        find: /^ngx-apexmaps$/,
        replacement: existsSync(
          new URL('./wrappers/angular/dist/fesm2022/ngx-apexmaps.mjs', import.meta.url),
        )
          ? fileURLToPath(
              new URL('./wrappers/angular/dist/fesm2022/ngx-apexmaps.mjs', import.meta.url),
            )
          : fileURLToPath(new URL('./wrappers/angular/test/not-built.ts', import.meta.url)),
      },
    ],
  },
  test: {
    // Registers `apexmaps/story` and `apexmaps/elevation` for every test file, as
    // an app would at start-up. Explicit on purpose: the features live in
    // opt-in modules, and tests of the core without them reset the slot
    // themselves (see test/modules.test.ts).
    setupFiles: ['./test/setup/modules.ts'],
  },
})
