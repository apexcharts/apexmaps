/**
 * The gradient legend's bar, measured in a browser.
 *
 * A centred or end-aligned legend sizes its sections to their content, and a
 * bar has no width of its own, so the bar used to come out as wide as the
 * title above it (about 30px for "Index") with its tick labels printed over
 * each other. jsdom has no layout, so this is the only place the width itself
 * can be checked. Each row must pass.
 *
 * Standalone (no @playwright/test in this repo, and `.spec.pw.mjs` keeps it out
 * of Vitest's default include). Uses the built IIFE bundle in dist/.
 *
 *   node e2e/legend-gradient.spec.pw.mjs
 *
 * PLAYWRIGHT_DIR overrides where the `playwright` package is loaded from
 * (default: the sibling apexcharts-js checkout). BROWSERS picks the engines,
 * comma separated (default: chromium).
 */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const pwDir =
  process.env.PLAYWRIGHT_DIR || path.resolve(here, '../../apexcharts-js/node_modules/playwright')
const playwright = createRequire(import.meta.url)(pwDir)
const BUNDLE = path.resolve(here, '../dist/apexmaps.min.js')
const BROWSERS = (process.env.BROWSERS || 'chromium').split(',')

const square = (name, x, y) => ({
  type: 'Feature',
  properties: { name },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [x, y],
        [x, y + 20],
        [x + 20, y + 20],
        [x + 20, y],
        [x, y],
      ],
    ],
  },
})
const GEO = {
  type: 'FeatureCollection',
  features: [square('A', -40, 0), square('B', -10, 0), square('C', 20, 0), square('D', -10, -30)],
}

// The bar is 320px wide where there is room, and no wider than the legend
// where there is not.
const ROWS = []
for (const width of [800, 240]) {
  for (const position of ['bottom', 'top']) {
    for (const align of ['center', 'start', 'end']) {
      ROWS.push({ width, legend: { style: 'gradient', title: 'Index', position, align } })
    }
  }
}
// `style: 'auto'` draws a bar for any continuous scale.
ROWS.push({ width: 800, legend: { title: 'Index' }, scale: { type: 'linear' } })

let bad = 0
for (const name of BROWSERS) {
  const browser = await playwright[name].launch()
  try {
    for (const row of ROWS) {
      const page = await browser.newPage({ viewport: { width: 900, height: 700 } })
      const errors = []
      page.on('pageerror', (e) => errors.push(String(e)))
      // No height on the container, so a top or bottom legend stacks with the
      // plot and the row measures the bar rather than the container's sizing.
      await page.setContent(
        `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0">` +
          `<div id="map" style="width:${row.width}px"></div></body></html>`,
      )
      await page.addScriptTag({ path: BUNDLE })
      const r = await page.evaluate(
        async ({ GEO, row }) => {
          const el = document.getElementById('map')
          const map = new window.ApexMaps(el, {
            chart: { animations: { enabled: false } },
            geo: { map: GEO, projection: 'mercator' },
            legend: row.legend,
            series: [
              {
                joinBy: 'name',
                data: ['A', 'B', 'C', 'D'].map((n, i) => ({ name: n, value: (i + 1) * 10 })),
                ...(row.scale ? { scale: row.scale } : {}),
              },
            ],
          })
          await map.render()
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
          const bar = el.querySelector('.apexmaps-legend-gradient')?.getBoundingClientRect()
          const legend = el.querySelector('.apexmaps-legend')?.getBoundingClientRect()
          const labels = [...el.querySelectorAll('.apexmaps-legend-gradient-labels > *')].map((t) =>
            t.getBoundingClientRect(),
          )
          let overlaps = 0
          for (let i = 1; i < labels.length; i++) {
            if (labels[i].left < labels[i - 1].right - 0.5) overlaps++
          }
          return {
            bar: bar ? Math.round(bar.width * 10) / 10 : null,
            legend: legend ? Math.round(legend.width) : null,
            overlaps,
            scroll: el.scrollWidth - el.clientWidth,
          }
        },
        { GEO, row },
      )
      const want = Math.min(320, r.legend - 8)
      const ok =
        !errors.length &&
        r.bar != null &&
        Math.abs(r.bar - want) <= 1 &&
        r.overlaps === 0 &&
        r.scroll <= 0
      if (!ok) bad++
      console.log(
        `${name.padEnd(8)} ${String(row.width).padStart(3)}px ${JSON.stringify(row.legend)}` +
          `${row.scale ? ' linear' : ''} bar=${r.bar} want=${want} overlaps=${r.overlaps}` +
          ` scroll=${r.scroll}${errors.length ? ` errors=${errors.join('; ')}` : ''} ${ok ? 'PASS' : 'FAIL'}`,
      )
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
process.exitCode = bad ? 1 : 0
