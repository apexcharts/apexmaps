/**
 * Spikes in a real browser: what jsdom cannot say, because it has no layout,
 * no hit testing, no clipping and no frame clock.
 *
 *   - A turning globe with about a thousand radial spikes stays inside a frame
 *     budget over sixty frames of spin.
 *   - A far spike's clip holds: a point just past the limb on the spike hits
 *     it, and a point inside the disc along the same spike does not.
 *   - The pointer on the upper half of a tall flat spike finds that spike, and
 *     the tooltip names it, not the region under it.
 *   - The exported SVG keeps the far-spike clip, so the file shows what the
 *     screen did.
 *
 * Standalone (no @playwright/test in this repo, and `.spec.pw.mjs` keeps it out
 * of Vitest's default include). Uses the built IIFE bundle in dist/.
 *
 *   node e2e/spikes.spec.pw.mjs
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

/**
 * About a thousand points spread evenly over the sphere (a Fibonacci lattice),
 * each with a value fixed by its index, so every run draws the same spikes.
 */
const POINTS = Array.from({ length: 1000 }, (_, i) => {
  const lat = (Math.asin(1 - (2 * (i + 0.5)) / 1000) * 180) / Math.PI
  const lon = ((((i * 137.508) % 360) + 540) % 360) - 180
  return { name: `p${i}`, lon, lat, value: 1 + ((i * 7919) % 97) }
})

async function mount(browser, options) {
  const page = await browser.newPage({ viewport: { width: 980, height: 560 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.setContent(PAGE)
  await page.addScriptTag({ path: BUNDLE })
  await page.addScriptTag({ path: ELEVATION })
  await page.evaluate(
    async ({ world, options }) => {
      window.map = new window.ApexMaps(document.getElementById('map'), {
        chart: { height: 520, animations: { enabled: false } },
        legend: { show: false },
        interaction: { rotate: { inertia: false } },
        ...options,
        geo: { map: world, ...options.geo },
      })
      await window.map.render()
    },
    { world: WORLD, options },
  )
  return { page, errors }
}

const GLOBE = (series) => ({
  geo: { projection: { name: 'orthographic', rotate: [-20, 25, 0] } },
  series: [{ type: 'spike', data: POINTS, direction: 'radial', ...series }],
})

const CHECKS = {
  /** Frame intervals over sixty frames of a globe turning under ~1,000 spikes. */
  async spinFrames(browser) {
    const { page, errors } = await mount(browser, GLOBE({ height: { range: [0, 60] } }))
    const r = await page.evaluate(async () => {
      const frames = []
      let last = 0
      let lambda = -20
      await new Promise((resolve) => {
        const tick = (t) => {
          if (last) frames.push(t - last)
          last = t
          lambda += 1.5
          window.map.rotateTo([lambda, 25, 0])
          if (frames.length < 62) requestAnimationFrame(tick)
          else resolve()
        }
        requestAnimationFrame(tick)
      })
      const sorted = frames.slice(2).sort((a, b) => a - b)
      return {
        drawn: document.querySelectorAll('g.apexmaps-spike').length,
        p95: sorted[Math.floor(sorted.length * 0.95)],
      }
    })
    await page.close()
    // Headless frame intervals approximate frame cost; a phone is slower, which
    // is why the bar is a dropped frame at 30fps rather than at 60.
    return {
      ok: r.drawn > 300 && r.p95 < 33 && !errors.length,
      ev: `${r.drawn} spikes drawn, p95 frame ${r.p95.toFixed(1)}ms${errors.length ? ` errors ${errors}` : ''}`,
    }
  },

  /** Past the limb a far spike is there; over the disc the same spike is not. */
  async farClip(browser) {
    // One point in twenty-five, so no neighbour's spike crosses the one tested.
    const { page } = await mount(
      browser,
      GLOBE({ data: POINTS.filter((_, i) => i % 25 === 0), height: { range: [0, 90] } }),
    )
    const r = await page.evaluate(() => {
      const series = window.map.series[0]
      const disc = series.disc()
      const [cx, cy] = window.map.viewport.worldToScreen([disc.cx, disc.cy])
      const radius = disc.r * window.map.viewport.camera.k
      const box = document.getElementById('map').getBoundingClientRect()
      for (const g of document.querySelectorAll('g.apexmaps-spikes-far > g.apexmaps-spike')) {
        const m = /translate\(([-\d.]+),([-\d.]+)\)/.exec(g.getAttribute('transform'))
        const d = g.querySelector('.apexmaps-spike-lit').getAttribute('d')
        const tip = [...d.matchAll(/L([-\d.]+),([-\d.]+)/g)][0]
        const bx = +m[1]
        const by = +m[2]
        const tx = bx + +tip[1]
        const ty = by + +tip[2]
        // Along the spike: where it crosses the limb, a little past it and a
        // little short of it.
        const dist = Math.hypot(tx - cx, ty - cy)
        if (dist < radius + 12) continue
        const at = (r) => [cx + ((tx - cx) * r) / dist, cy + ((ty - cy) * r) / dist]
        const out = at(radius + 4)
        const inside = at(radius - 4)
        const hit = (p) => document.elementFromPoint(box.left + p[0], box.top + p[1])
        return {
          key: g.dataset.key,
          outside: hit(out)?.closest('g.apexmaps-spike')?.dataset.key ?? null,
          inside: hit(inside)?.closest('g.apexmaps-spike')?.dataset.key ?? null,
        }
      }
      return null
    })
    await page.close()
    if (!r) return { ok: false, ev: 'no far spike stood clear of the limb' }
    return {
      ok: r.outside === r.key && r.inside !== r.key,
      ev: `far spike ${r.key}: past the limb hits ${r.outside}, inside the disc hits ${r.inside}`,
    }
  },

  /** The upper half of a tall spike answers the pointer as that spike. */
  async hoverTallSpike(browser) {
    const cities = [
      { name: 'Tokyo', lon: 139.69, lat: 35.69, value: 37 },
      { name: 'Delhi', lon: 77.21, lat: 28.61, value: 31 },
      { name: 'Cairo', lon: 31.24, lat: 30.04, value: 21 },
      { name: 'Moscow', lon: 37.62, lat: 55.76, value: 12 },
    ]
    const { page } = await mount(browser, {
      series: [{ type: 'spike', data: cities, height: { range: [0, 160] } }],
    })
    const pt = await page.evaluate(() => {
      const g = document.querySelector('g.apexmaps-spike[data-key="Delhi"]')
      const box = g.querySelector('.apexmaps-spike-lit').getBoundingClientRect()
      return { x: box.left + box.width / 2, y: box.top + box.height * 0.25 }
    })
    await page.mouse.move(pt.x, pt.y)
    await page.waitForTimeout(200)
    const r = await page.evaluate(({ x, y }) => {
      const hit = document.elementFromPoint(x, y)
      const under = document
        .elementsFromPoint(x, y)
        .find((e) => e.classList?.contains('apexmaps-feature'))
      return {
        hit: hit?.closest('g.apexmaps-spike')?.dataset.key ?? null,
        under: under?.getAttribute('data-key') ?? null,
        tip: document.querySelector('.apexmaps-tooltip-title')?.textContent ?? null,
      }
    }, pt)
    await page.close()
    return {
      ok: r.hit === 'Delhi' && r.tip === 'Delhi',
      ev: `pointer over Delhi's upper half (region under it: ${r.under}) hits ${r.hit}, tooltip ${r.tip}`,
    }
  },

  /** The exported SVG carries the clip and the far group that uses it. */
  async exportKeepsClip(browser) {
    const { page } = await mount(browser, GLOBE({ height: { range: [0, 90] } }))
    const r = await page.evaluate(() => {
      const svg = window.map.getSvgString()
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
      const far = doc.querySelector('g.apexmaps-spikes-far')
      const id = /url\(#([^)]+)\)/.exec(far?.getAttribute('clip-path') ?? '')?.[1]
      const clip = id ? doc.getElementById(id) : null
      return {
        far: far?.querySelectorAll('g.apexmaps-spike').length ?? 0,
        clip: clip?.tagName ?? null,
        rule: clip?.querySelector('path')?.getAttribute('clip-rule') ?? null,
      }
    })
    await page.close()
    return {
      ok: r.far > 0 && r.clip === 'clipPath' && r.rule === 'evenodd',
      ev: `${r.far} far spikes in the file, clip ${r.clip} (${r.rule})`,
    }
  },

  /**
   * The spike rules come from the elevation module's sheet, injected after
   * the whole core sheet: each still computes as it did inside the core sheet.
   */
  async cascade(browser) {
    const { page, errors } = await mount(browser, {
      series: [{ type: 'spike', data: POINTS.slice(0, 40) }],
    })
    const read = () =>
      page.evaluate(() => {
        const spike = document.querySelector('g.apexmaps-spike')
        const half = spike.querySelector('path')
        const cs = (el) => getComputedStyle(el)
        const out = {
          sheet: !!document.getElementById('apexmaps-styles-elevation'),
          group: cs(spike).transitionProperty,
          half: cs(half).transitionProperty,
        }
        spike.classList.add('is-hovered')
        out.hovered = cs(half).transitionDuration
        spike.classList.remove('is-hovered')
        // The opacity eases over 150ms; read where it is heading, not its first frame.
        spike.style.transition = 'none'
        spike.classList.add('is-muted')
        out.muted = cs(spike).opacity
        spike.classList.remove('is-muted')
        spike.style.transition = ''
        return out
      })
    const r = await read()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const reduced = await read()
    await page.close()
    const ok =
      r.sheet &&
      r.group === 'opacity' &&
      r.half === 'fill' &&
      /^0\.09s/.test(r.hovered) &&
      r.muted === '0.25' &&
      reduced.half === 'none' &&
      !errors.length
    return {
      ok,
      ev: `sheet ${r.sheet}, group ${r.group}, halves ${r.half}, hovered ${r.hovered}, muted ${r.muted}; reduced ${reduced.half}${errors.length ? ` errors ${errors}` : ''}`,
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
      console.log(`${name.padEnd(9)} ${check.padEnd(16)} ${r.ok ? 'PASS' : 'FAIL'}  ${r.ev}`)
    }
  } finally {
    await browser.close()
  }
}
process.exitCode = bad ? 1 : 0
