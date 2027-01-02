/**
 * Minifies the stylesheet copy the rollup build inlines into each JS bundle.
 *
 * Whitespace and comments only, through esbuild's CSS printer: every rule,
 * selector and declaration value stays as written (strings, `url()`, custom
 * properties, `calc()` operators, `@media` and `@supports` conditions). Full
 * minification also rewrites colours and shorthands and merges rules, which
 * saves about 20 bytes gzipped on this sheet and cannot be proven equivalent
 * rule by rule, so it is not used. `dist/apexmaps.css` is emitted unminified.
 *
 * Guarded by `test/minify-css.test.ts`.
 */
import { transformSync } from 'esbuild'

/**
 * @param {string} css A stylesheet.
 * @returns {string} The same rules without comments and spare whitespace.
 */
export function minifyCss(css) {
  return transformSync(css, {
    loader: 'css',
    minifyWhitespace: true,
    legalComments: 'none',
  }).code.trim()
}
