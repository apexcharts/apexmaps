/**
 * Bundle-size guard.
 *
 * The core bundle carries a 150 kB gzipped budget, excluding geometry, and it is
 * enforced here rather than by intention: this fails the build when a bundle
 * crosses the budget, and prints the numbers either way so a creeping trend is
 * visible in the logs long before the hard limit is.
 *
 * The opt-in modules (`apexmaps/story`, `apexmaps/elevation`) have budgets of
 * their own, each its measured size plus headroom. A module budget that fails
 * means core code leaked into the module (the boundary plugin in
 * rollup.config.js should have caught it) or the module grew: either is a
 * recorded decision.
 *
 * Usage: `npm run check:size` (after `npm run build`)
 */

import { readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

const ROOT = resolve(import.meta.dirname, '..')
const BUDGET = 150 * 1024

/**
 * The opt-in Ignite UI add-on has its own, much smaller budget: it is the
 * commons adapter plus two token names, and growth there means a core module
 * leaked into it.
 */
const ADDON_BUDGET = 3 * 1024

/*
 * Module budgets follow one rule: the largest of the three formats measured,
 * plus 0.5 kB, rounded up to the next 0.5 kB. The story module is the one
 * exception, below.
 */

/**
 * Story module: measured 14.0 kB gzipped on 2027-01-02 (min.js; esm and cjs 13.9), with the
 * story code moved out of the core, which measured 128.9 kB that day. The rule gives 14.5 kB,
 * which left half a kilobyte for a module whose scene schema is provisional and still growing,
 * so it was raised to 15.5 kB the same day, by decision: the next scene feature should not
 * arrive as a failed build.
 */
const STORY_BUDGET = 15.5 * 1024

/**
 * Elevation module: measured 15.1 kB gzipped on 2027-01-02 (min.js; esm and cjs 15.0), with
 * the column and spike code moved out of the core, which measured 117.4 kB that day (esm and
 * min.js; cjs 117.5). A page with both modules then loaded 146.3 kB (esm), against 148.2 kB
 * for the same features in one core bundle before the split.
 */
const ELEVATION_BUDGET = 16 * 1024

const BUNDLES = [
  ['apexmaps.min.js', BUDGET],
  ['apexmaps.esm.js', BUDGET],
  ['apexmaps.cjs', BUDGET],
  ['apexmaps.ignite-ui.min.js', ADDON_BUDGET],
  ['apexmaps.ignite-ui.esm.js', ADDON_BUDGET],
  ['apexmaps.ignite-ui.cjs', ADDON_BUDGET],
  ['apexmaps.story.min.js', STORY_BUDGET],
  ['apexmaps.story.esm.js', STORY_BUDGET],
  ['apexmaps.story.cjs', STORY_BUDGET],
  ['apexmaps.elevation.min.js', ELEVATION_BUDGET],
  ['apexmaps.elevation.esm.js', ELEVATION_BUDGET],
  ['apexmaps.elevation.cjs', ELEVATION_BUDGET],
]

/** A budget in kB, with a decimal only when it has one. */
const kB = (bytes) => String(Math.round((bytes / 1024) * 10) / 10)

let failed = false
console.log('')
for (const [file, budget] of BUNDLES) {
  const path = join(ROOT, 'dist', file)
  if (!existsSync(path)) {
    console.error(`  ${file}: missing. Run \`npm run build\` first.`)
    failed = true
    continue
  }
  const raw = readFileSync(path)
  const gz = gzipSync(raw, { level: 9 }).length
  const over = gz > budget
  if (over) failed = true
  console.log(
    `  ${file.padEnd(26)} ${(raw.length / 1024).toFixed(1).padStart(7)} kB raw` +
      `  ${(gz / 1024).toFixed(1).padStart(6)} kB gzipped` +
      `  ${over ? 'OVER' : 'ok'} (budget ${kB(budget)} kB)`,
  )
}

// What a page that loads everything pays, each file gzipped on its own. No
// budget: the line keeps the total visible as the modules grow.
const FULL = ['apexmaps.esm.js', 'apexmaps.story.esm.js', 'apexmaps.elevation.esm.js']
if (FULL.every((file) => existsSync(join(ROOT, 'dist', file)))) {
  const sizes = FULL.map(
    (file) => gzipSync(readFileSync(join(ROOT, 'dist', file)), { level: 9 }).length,
  )
  const total = sizes.reduce((a, b) => a + b, 0)
  console.log(
    `  core + story + elevation (esm): ${sizes.map((n) => (n / 1024).toFixed(1)).join(' + ')} = ${(total / 1024).toFixed(1)} kB gzipped`,
  )
}
console.log('')

if (failed) {
  console.error('  Bundle budget exceeded. Moving the budget requires a recorded decision.\n')
  process.exit(1)
}
