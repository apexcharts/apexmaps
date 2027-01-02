/**
 * Pixel columns in a real browser: what jsdom cannot say, because it has no
 * layout and no hit testing.
 *
 *   - A tall column's top, where it stands in front of another region's
 *     outline, is what the pointer hits, and the tooltip names the column's
 *     region rather than the region whose ground it covers.
 *   - The faces of a dark class are lit against the top, not swallowed.
 *   - The tallest column fits inside the plot at the opening view.
 *
 * Standalone (no @playwright/test in this repo, and `.spec.pw.mjs` keeps it out
 * of Vitest's default include). Uses the built IIFE bundle in dist/.
 *
 *   node e2e/columns.spec.pw.mjs
 *
 * PLAYWRIGHT_DIR overrides where the `playwright` package is loaded from
 * (default: the sibling apexcharts-js checkout). SHOTS, when set, is a folder
 * to write a screenshot of each map into, for looking at by eye.
 */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const pwDir =
  process.env.PLAYWRIGHT_DIR || path.resolve(here, '../../apexcharts-js/node_modules/playwright')
const { chromium } = createRequire(import.meta.url)(pwDir)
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

const MAPS = {
  light: { shape: 'hexagon' },
  dark: {
    shape: 'hexagon',
    dark: true,
    palette: ['#1e1b4b', '#312e81', '#4338ca', '#818cf8', '#e0e7ff'],
  },
}

async function mount(browser, spec) {
  const page = await browser.newPage({ viewport: { width: 980, height: 560 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setContent(PAGE)
  await page.addScriptTag({ path: BUNDLE })
  // After the core here; columns-motion loads it before, so both orders run.
  await page.addScriptTag({ path: ELEVATION })
  await page.evaluate(
    async ({ world, data, spec }) => {
      const el = document.getElementById('map')
      if (spec.dark) document.body.style.background = '#0f172a'
      window.map = new window.ApexMaps(el, {
        chart: { height: 520, background: spec.dark ? '#0f172a' : undefined },
        theme: spec.dark ? { mode: 'dark' } : undefined,
        legend: { show: false },
        geo: { map: world },
        series: [
          {
            type: 'pixel',
            joinBy: { geo: 'iso_a3', data: 'iso' },
            data,
            shape: spec.shape,
            height: true,
            ...(spec.palette ? { scale: { palette: spec.palette } } : {}),
          },
        ],
      })
      await window.map.render()
    },
    { world: WORLD, data: values, spec },
  )
  return { page, errors }
}

const CHECKS = {
  /** The pointer names the column it is on, not the ground behind it. */
  async tallColumnHit(page) {
    const found = await page.evaluate(() => {
      const tops = [...document.querySelectorAll('path.apexmaps-column[stroke]')]
      for (const top of tops) {
        const m = /^M([-\d.]+),([-\d.]+)/.exec(top.getAttribute('d'))
        if (!m) continue
        // Just inside the first hexagon's top vertex.
        const pt = new DOMPoint(+m[1] + 0.5, +m[2] + 1.5).matrixTransform(top.getScreenCTM())
        const hit = document.elementFromPoint(pt.x, pt.y)
        const outline = document
          .elementsFromPoint(pt.x, pt.y)
          .find((e) => e.classList?.contains('apexmaps-feature-hit'))
        const key = top.getAttribute('data-key')
        const ground = outline?.getAttribute('data-key')
        if (hit === top && ground && ground !== key) return { x: pt.x, y: pt.y, key, ground }
      }
      return null
    })
    if (!found) return { ok: false, ev: 'no column top stands over another region' }
    await page.mouse.move(found.x, found.y)
    await page.waitForTimeout(100)
    const title = await page.evaluate(() => {
      const key = document.querySelector('.apexmaps-tooltip-key')?.textContent
      return key || document.querySelector('.apexmaps-tooltip-title')?.textContent
    })
    return {
      ok: title === found.key,
      ev: `column ${found.key} over ${found.ground}'s outline; tooltip names ${title}`,
    }
  },

  /** Every side of a dark class is lighter than its top, so the column reads as solid. */
  async darkSidesLit(page) {
    // Off the map first: a hovered region's faces are tinted darker on purpose.
    await page.mouse.move(2, 2)
    await page.waitForTimeout(100)
    const r = await page.evaluate(() => {
      const L = (c) => {
        const m = /^#(..)(..)(..)$/.exec(c)
        if (!m) return null
        return m.slice(1).reduce((s, h) => s + parseInt(h, 16), 0) / 3
      }
      let checked = 0
      let bad = 0
      for (const top of document.querySelectorAll('path.apexmaps-column[stroke]')) {
        const key = top.getAttribute('data-key')
        const row = top.getAttribute('data-row')
        const base = L(top.getAttribute('fill'))
        if (base == null || base > 60) continue
        const sides = document.querySelectorAll(
          `path.apexmaps-column:not([stroke])[data-key="${key}"][data-row="${row}"]`,
        )
        for (const side of sides) {
          checked++
          if (!(L(side.getAttribute('fill')) > base)) bad++
        }
      }
      return { checked, bad }
    })
    return { ok: r.bad === 0, ev: `${r.checked} dark-class sides checked, ${r.bad} not lighter` }
  },

  /** The tallest top is inside the plot at the opening view. */
  async fitsThePlot(page) {
    const top = await page.evaluate(() => {
      const svg = document.querySelector('svg.apexmaps-svg').getBoundingClientRect()
      let min = Infinity
      for (const face of document.querySelectorAll('path.apexmaps-column')) {
        min = Math.min(min, face.getBoundingClientRect().top - svg.top)
      }
      return min
    })
    return { ok: top >= 0, ev: `highest face ${top.toFixed(1)}px from the top of the plot` }
  },

  /**
   * The column rules come from the elevation module's sheet, injected after
   * the whole core sheet: each still computes as it did inside the core sheet.
   */
  async cascade(page) {
    const read = () =>
      page.evaluate(() => {
        const face = document.querySelector('path.apexmaps-column')
        const cs = (el) => getComputedStyle(el)
        const lift = document.createElementNS('http://www.w3.org/2000/svg', 'g')
        lift.setAttribute('class', 'apexmaps-column-lift is-rising')
        document.querySelector('.apexmaps-layer-marks').appendChild(lift)
        const out = {
          sheet: !!document.getElementById('apexmaps-styles-elevation'),
          transition: cs(face).transitionProperty,
          liftEvents: cs(lift).pointerEvents,
          liftAnimation: cs(lift).animationName,
        }
        face.classList.add('is-hovered')
        out.hovered = cs(face).transitionDuration
        face.classList.remove('is-hovered')
        // The opacity eases over 150ms; read where it is heading, not its first frame.
        face.style.transition = 'none'
        face.classList.add('is-muted')
        out.muted = cs(face).opacity
        face.classList.remove('is-muted')
        face.style.transition = ''
        lift.remove()
        return out
      })
    const r = await read()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const reduced = await read()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const ok =
      r.sheet &&
      /fill/.test(r.transition) &&
      /opacity/.test(r.transition) &&
      r.liftEvents === 'none' &&
      r.liftAnimation === 'apexmaps-lift' &&
      /^0\.09s/.test(r.hovered) &&
      r.muted === '0.25' &&
      reduced.transition === 'none' &&
      reduced.liftAnimation === 'none'
    return {
      ok,
      ev: `sheet ${r.sheet}, transition ${r.transition}, hovered ${r.hovered}, muted ${r.muted}, lift ${r.liftEvents}/${r.liftAnimation}; reduced ${reduced.transition}/${reduced.liftAnimation}`,
    }
  },
}

const browser = await chromium.launch()
let bad = 0
try {
  for (const [name, spec] of Object.entries(MAPS)) {
    const { page, errors } = await mount(browser, spec)
    if (process.env.SHOTS) {
      await page
        .locator('#map')
        .screenshot({ path: path.join(process.env.SHOTS, `columns-${name}.png`) })
    }
    for (const [check, fn] of Object.entries(CHECKS)) {
      if (check === 'darkSidesLit' && !spec.dark) continue
      let r
      try {
        r = await fn(page)
      } catch (e) {
        r = { ok: false, ev: 'threw: ' + String(e).split('\n')[0] }
      }
      if (!r.ok) bad++
      console.log(`${name.padEnd(6)} ${check.padEnd(14)} ${r.ok ? 'PASS' : 'FAIL'}  ${r.ev}`)
    }
    if (errors.length) {
      bad++
      console.log(`${name} page errors: ${JSON.stringify(errors)}`)
    }
    await page.close()
  }
} finally {
  await browser.close()
}
process.exitCode = bad ? 1 : 0
