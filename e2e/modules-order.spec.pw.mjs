/**
 * The opt-in module script builds (`apexmaps.story.min.js`,
 * `apexmaps.elevation.min.js`) in a real browser, in every load order:
 *
 *   before : both module tags before `apexmaps.min.js`
 *   after  : both module tags after it
 *   late   : only the core, a map rendered, then the module tags added and
 *            `updateOptions({})` called, which is how a map rendered before a
 *            module loaded picks it up
 *
 * Each order must leave one slot entry per module, the module stylesheets in
 * the map's root right after the core sheet (in the light DOM and inside an
 * open shadow root), a running story with its controls styled by the story
 * sheet in that root, pixel columns under the automatic tilt and a spike,
 * both styled by the elevation sheet in that root, and no page error.
 * Chromium, Firefox and WebKit.
 *
 * Standalone, like `shadow-maps.spec.pw.mjs`. Uses the built files in dist/.
 *
 *   node e2e/modules-order.spec.pw.mjs
 *
 * PLAYWRIGHT_DIR overrides where the `playwright` package is loaded from
 * (default: the sibling apexcharts-js checkout).
 */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const pwDir =
  process.env.PLAYWRIGHT_DIR || path.resolve(here, '../../apexcharts-js/node_modules/playwright')
const playwright = createRequire(import.meta.url)(pwDir)
const CORE = path.resolve(here, '../dist/apexmaps.min.js')
const MODULES = ['story', 'elevation'].map((name) =>
  path.resolve(here, `../dist/apexmaps.${name}.min.js`),
)

const square = (name, x) => ({
  type: 'Feature',
  properties: { name },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [x, 0],
        [x, 20],
        [x + 20, 20],
        [x + 20, 0],
        [x, 0],
      ],
    ],
  },
})
const OPTIONS = {
  chart: { animations: { enabled: false }, height: 300 },
  geo: { map: { type: 'FeatureCollection', features: [square('A', -30), square('B', 0)] } },
  series: [
    {
      // Pixel columns: the elevation module stands them up and tilts the map.
      type: 'pixel',
      spacing: 2,
      height: true,
      joinBy: ['name', 'key'],
      data: [
        { key: 'A', value: 1 },
        { key: 'B', value: 2 },
      ],
    },
    { type: 'spike', data: [{ lon: -20, lat: 10, value: 3 }] },
  ],
  story: { scenes: [{ id: 'a' }, { id: 'b', selection: ['B'] }], transition: 'jump' },
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0">
<script>
customElements.define('x-host', class extends HTMLElement {
  constructor() { super(); this.attachShadow({ mode: 'open' }) }
})
</script></body></html>`

const ORDERS = ['before', 'after', 'late']

/** Render one map in the light DOM and one in a shadow root; returns nothing. */
function mount(page) {
  return page.evaluate(async (options) => {
    window.maps = []
    for (const where of ['light', 'shadow']) {
      const box = document.createElement('div')
      box.style.cssText = 'width:500px'
      if (where === 'light') document.body.appendChild(box)
      else {
        const holder = document.createElement('x-host')
        document.body.appendChild(holder)
        holder.shadowRoot.appendChild(box)
      }
      const map = new window.ApexMaps(box, options)
      window.maps.push(map)
      await map.render()
    }
  }, OPTIONS)
}

/** What the checks read: the slot, and the sheets in each map's root, in order. */
function look(page) {
  return page.evaluate(() => {
    const slot = globalThis.__apexmaps_modules_v1__ || {}
    const roots = window.maps.map((map) => {
      const root = map.element.getRootNode()
      const scope = root === document ? document.head : root
      return [...scope.querySelectorAll('style[id^="apexmaps-styles"]')].map((s) => s.id)
    })
    return {
      story: Array.isArray(slot.story) ? slot.story.length : 0,
      elevation: Array.isArray(slot.elevation) ? slot.elevation.length : 0,
      contract: slot.story?.[0]?.contract,
      roots,
      stories: window.maps.map((m) => m.story !== null),
      // `position: absolute` comes from the story sheet alone, so a control
      // that has it was styled by the sheet in its own root.
      controls: window.maps.map((m) => {
        const el = m.element.querySelector('.apexmaps-story')
        return el ? getComputedStyle(el).position : null
      }),
      tilts: window.maps.map((m) => m.viewport.tilt),
      // The face transition and the spike's come from the elevation sheet alone.
      columns: window.maps.map((m) => {
        const face = m.element.querySelector('path.apexmaps-column')
        return face ? getComputedStyle(face).transitionProperty : null
      }),
      spikes: window.maps.map((m) => {
        const spike = m.element.querySelector('g.apexmaps-spike')
        return spike ? getComputedStyle(spike).transitionProperty : null
      }),
      notes: window.maps.flatMap((m) =>
        m.warnings.filter((w) => /is not registered|built for module contract/.test(w)),
      ),
    }
  })
}

const results = []
let bad = 0

for (const engine of ['chromium', 'firefox', 'webkit']) {
  const browser = await playwright[engine].launch()
  try {
    for (const order of ORDERS) {
      const page = await browser.newPage({ viewport: { width: 800, height: 700 } })
      const errors = []
      page.on('pageerror', (e) => errors.push(String(e)))
      await page.setContent(PAGE)
      if (order === 'before') for (const file of MODULES) await page.addScriptTag({ path: file })
      await page.addScriptTag({ path: CORE })
      if (order === 'after') for (const file of MODULES) await page.addScriptTag({ path: file })
      await mount(page)
      let early = null
      if (order === 'late') {
        early = await look(page)
        for (const file of MODULES) await page.addScriptTag({ path: file })
        await page.evaluate(() => Promise.all(window.maps.map((m) => m.updateOptions({}))))
      }
      const seen = await look(page)
      const problems = []
      if (seen.story !== 1 || seen.elevation !== 1) {
        problems.push(`slot holds story ${seen.story}, elevation ${seen.elevation}`)
      }
      if (typeof seen.contract !== 'number') problems.push('story module has no contract')
      for (const [i, ids] of seen.roots.entries()) {
        const where = i ? 'shadow' : 'light'
        if (ids[0] !== 'apexmaps-styles')
          problems.push(`${where}: core sheet is not first (${ids})`)
        for (const name of ['story', 'elevation']) {
          if (!ids.slice(1).includes(`apexmaps-styles-${name}`)) {
            problems.push(`${where}: no ${name} sheet after the core sheet (${ids})`)
          }
        }
        if (ids.length !== 3) problems.push(`${where}: ${ids.length} sheets (${ids})`)
      }
      for (const [i, running] of seen.stories.entries()) {
        const where = i ? 'shadow' : 'light'
        if (!running) problems.push(`${where}: no story running`)
        if (seen.controls[i] !== 'absolute') {
          problems.push(`${where}: story controls not styled (${seen.controls[i]})`)
        }
      }
      if (early && early.roots.some((ids) => ids.length !== 1)) {
        problems.push(`late: module sheets before the modules loaded (${early.roots})`)
      }
      for (const [i, tilt] of seen.tilts.entries()) {
        const where = i ? 'shadow' : 'light'
        if (tilt !== 35) problems.push(`${where}: tilt ${tilt}, not the automatic 35`)
        if (!/fill/.test(seen.columns[i] ?? '')) {
          problems.push(`${where}: columns missing or not styled (${seen.columns[i]})`)
        }
        if (seen.spikes[i] !== 'opacity') {
          problems.push(`${where}: spike missing or not styled (${seen.spikes[i]})`)
        }
      }
      if (
        early &&
        (early.tilts.some((t) => t !== 0) ||
          early.columns.some((c) => c !== null) ||
          early.spikes.some((c) => c !== null))
      ) {
        problems.push('late: columns or spikes drawn before the elevation module loaded')
      }
      if (
        early &&
        !early.notes.some((n) => n.includes("import { elevation } from 'apexmaps/elevation'"))
      ) {
        problems.push('late: no note about the missing elevation module')
      }
      if (early && (early.stories.some(Boolean) || early.controls.some((c) => c !== null))) {
        problems.push('late: a story ran before the story module loaded')
      }
      if (early && !early.notes.some((n) => n.includes("import { story } from 'apexmaps/story'"))) {
        problems.push('late: no note about the missing story module')
      }
      if (seen.notes.length) problems.push(`notes: ${seen.notes.join(' | ')}`)
      if (errors.length) problems.push(`pageerror: ${errors.join(' | ')}`)
      if (problems.length) bad++
      results.push(
        `${engine.padEnd(9)} ${order.padEnd(7)} ${problems.length ? 'FAIL ' + problems.join('; ') : 'PASS'}`,
      )
      await page.close()
    }
  } finally {
    await browser.close()
  }
}

for (const line of results) console.log(line)
process.exitCode = bad ? 1 : 0
