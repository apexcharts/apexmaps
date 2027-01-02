/**
 * Pixel columns in motion, in a real browser: what jsdom cannot say, because
 * it has no layout, no hit testing and no frame clock.
 *
 *   - The grow stays inside a frame budget at 2 degrees (about 1,300 faces).
 *   - A hovered region's raised copy lets the pointer through: what the pointer
 *     hits with the copy up is still the real face of the hovered region.
 *   - Keyboard focus on a region hidden behind taller columns raises it into
 *     view, drawn above every other column.
 *
 * Standalone (no @playwright/test in this repo, and `.spec.pw.mjs` keeps it out
 * of Vitest's default include). Uses the built IIFE bundle in dist/.
 *
 *   node e2e/columns-motion.spec.pw.mjs
 *
 * PLAYWRIGHT_DIR overrides where the `playwright` package is loaded from
 * (default: the sibling apexcharts-js checkout). BROWSERS picks the engines,
 * comma separated (default `chromium`; `chromium,firefox,webkit` for all three).
 */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const pwDir =
  process.env.PLAYWRIGHT_DIR || path.resolve(here, '../../apexcharts-js/node_modules/playwright')
const playwright = createRequire(import.meta.url)(pwDir)
const BROWSERS = (process.env.BROWSERS || 'chromium').split(',')
const BUNDLE = path.resolve(here, '../dist/apexmaps.min.js')
// Columns and spikes are the opt-in elevation module.
const ELEVATION = path.resolve(here, '../dist/apexmaps.elevation.min.js')
const WORLD = JSON.parse(
  readFileSync(path.resolve(here, '../geo/world-countries-110m.json'), 'utf8'),
)

const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head>
<body style="margin:0"><div id="map" style="width:960px;height:520px"></div></body></html>`

// One value per country, fixed by its code, so every run draws the same map.
const values = WORLD.objects.countries.geometries.map((g) => {
  let h = 2166136261
  for (const ch of g.properties.iso_a3) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return { iso: g.properties.iso_a3, value: Math.round(((h >>> 0) / 4294967295) * 100) }
})

async function mount(browser, series, chart = {}) {
  const page = await browser.newPage({ viewport: { width: 980, height: 560 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setContent(PAGE)
  // Before the core here; columns.spec loads it after, so both orders run.
  await page.addScriptTag({ path: ELEVATION })
  await page.addScriptTag({ path: BUNDLE })
  await page.evaluate(
    async ({ world, data, series, chart }) => {
      window.map = new window.ApexMaps(document.getElementById('map'), {
        chart: { height: 520, ...chart },
        legend: { show: false },
        geo: { map: world },
        series: [{ type: 'pixel', joinBy: { geo: 'iso_a3', data: 'iso' }, data, ...series }],
      })
      await window.map.render()
    },
    { world: WORLD, data: values, series, chart },
  )
  return { page, errors }
}

const CHECKS = {
  /** Frame intervals while the columns grow, at 2 degrees. */
  async growFrames(browser) {
    const { page, errors } = await mount(
      browser,
      { spacing: 2, height: true },
      { animations: { entrance: true } },
    )
    const r = await page.evaluate(async () => {
      const frames = []
      let last = performance.now()
      let running = true
      const tick = (t) => {
        frames.push(t - last)
        last = t
        if (running) requestAnimationFrame(tick)
      }
      requestAnimationFrame((t) => {
        last = t
        requestAnimationFrame(tick)
      })
      await new Promise((resolve) => setTimeout(resolve, 1100))
      running = false
      const sorted = frames.slice(2).sort((a, b) => a - b)
      return {
        faces: document.querySelectorAll('path.apexmaps-column').length,
        p95: sorted[Math.floor(sorted.length * 0.95)],
      }
    })
    await page.close()
    // Headless frame intervals approximate frame cost; a phone is slower, which
    // is why the bar is a dropped frame at 30fps rather than at 60.
    return {
      ok: r.faces > 1000 && r.p95 < 33 && !errors.length,
      ev: `${r.faces} faces, p95 frame ${r.p95.toFixed(1)}ms${errors.length ? ` errors ${errors}` : ''}`,
    }
  },

  /** The raised copy never takes the pointer from the face under it. */
  async liftLetsPointerThrough(browser) {
    const { page } = await mount(browser, { shape: 'hexagon', height: true })
    const pt = await page.evaluate(() => {
      for (const top of document.querySelectorAll('path.apexmaps-column[stroke]')) {
        const m = /^M([-\d.]+),([-\d.]+)/.exec(top.getAttribute('d'))
        if (!m) continue
        const p = new DOMPoint(+m[1] + 0.5, +m[2] + 2).matrixTransform(top.getScreenCTM())
        if (document.elementFromPoint(p.x, p.y) === top) {
          return { x: p.x, y: p.y, key: top.getAttribute('data-key') }
        }
      }
      return null
    })
    await page.mouse.move(pt.x, pt.y)
    await page.waitForTimeout(250)
    const r = await page.evaluate(({ x, y }) => {
      const lift = document.querySelector('g.apexmaps-column-lift')
      const hit = document.elementFromPoint(x, y)
      return {
        lifted: !!lift && lift.children.length > 0,
        hitKey: hit?.getAttribute('data-key'),
        hitFace: hit?.classList.contains('apexmaps-column'),
        tip: document.querySelector('.apexmaps-tooltip-title')?.textContent,
      }
    }, pt)
    await page.close()
    return {
      ok: r.lifted && r.hitFace && r.hitKey === pt.key,
      ev: `hovered ${pt.key}; copy up: ${r.lifted}; pointer hits ${r.hitKey} (face: ${r.hitFace})`,
    }
  },

  /** Focus on a region hidden behind taller columns raises it above them. */
  async focusRaisesHidden(browser) {
    const { page } = await mount(browser, { shape: 'hexagon', height: true })
    const r = await page.evaluate(() => {
      const note = window.map.series[0].advise().find((n) => /wholly hidden/.test(n))
      const name = note && /them \(([^,)]*)/.exec(note)?.[1]
      if (!name) return { name: null }
      const feature = window.map.geo.features.find((f) => f.name === name)
      window.map._focusFeature(feature)
      const lift = document.querySelector('g.apexmaps-column-lift')
      const layer = lift?.parentElement
      // The copy is the last thing in the marks layer, so it paints over every
      // column, and it has area on screen.
      const box = lift?.getBoundingClientRect()
      return {
        name,
        last: !!layer && layer.lastElementChild === lift,
        area: box ? box.width * box.height : 0,
      }
    })
    await page.close()
    if (!r.name) return { ok: true, ev: 'no region hidden at this view; nothing to raise' }
    return {
      ok: r.last && r.area > 0,
      ev: `focused hidden ${r.name}; raised copy on top: ${r.last}, ${r.area.toFixed(0)}px²`,
    }
  },
}

let bad = 0
for (const name of BROWSERS) {
  const type = playwright[name]
  if (!type) {
    console.log(`${name}: not a Playwright browser`)
    bad++
    continue
  }
  let browser
  try {
    browser = await type.launch()
  } catch (e) {
    console.log(`${name.padEnd(9)} SKIP  ${String(e).split('\n')[0]}`)
    continue
  }
  try {
    for (const [check, fn] of Object.entries(CHECKS)) {
      let r
      try {
        r = await fn(browser)
      } catch (e) {
        r = { ok: false, ev: 'threw: ' + String(e).split('\n')[0] }
      }
      if (!r.ok) bad++
      console.log(`${name.padEnd(9)} ${check.padEnd(22)} ${r.ok ? 'PASS' : 'FAIL'}  ${r.ev}`)
    }
  } finally {
    await browser.close()
  }
}
process.exitCode = bad ? 1 : 0
