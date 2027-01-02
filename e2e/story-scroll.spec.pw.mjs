/**
 * Scroll stories in real browsers: the page's scroll steps a story, and
 * whatever the scroll does (a fling, a reversal mid drill, a resize, steps
 * arriving late, a nested scroller, a shadow root) the map lands on exactly
 * what a fresh map sent to the same scene shows.
 *
 * The comparison map (the oracle) sits beside the story at the same size and
 * is moved with `goTo(i, { transition: 'jump' })`: a cut, which is the same
 * sequence with no time taken. Every check ends by comparing the two.
 *
 * Standalone, like shadow-maps.spec.pw.mjs: no test runner, the built IIFE
 * bundle and the story module's script build from dist/ (the module loads
 * first here, which works as well as after), and a fake origin served
 * through `page.route`, so the URL is a real one the story can read and write.
 *
 *   node e2e/story-scroll.spec.pw.mjs                 # chromium, firefox and webkit
 *   node e2e/story-scroll.spec.pw.mjs webkit          # one engine
 *
 * PLAYWRIGHT_DIR overrides where the `playwright` package is loaded from
 * (default: the sibling apexcharts-js checkout).
 */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const pwDir =
  process.env.PLAYWRIGHT_DIR || path.resolve(here, '../../apexcharts-js/node_modules/playwright')
const playwright = createRequire(import.meta.url)(pwDir)
const BUNDLE = readFileSync(path.resolve(here, '../dist/apexmaps.min.js'), 'utf8')
const STORY = readFileSync(path.resolve(here, '../dist/apexmaps.story.min.js'), 'utf8')
const ORIGIN = 'https://story.test'
const ENGINES = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['chromium', 'firefox', 'webkit']

// --- the page -----------------------------------------------------------------

/**
 * One page, four arrangements: the page scrolls (`page`), a nested box scrolls
 * (`nested`), map and steps share a shadow root (`shadow`), or the map is in a
 * shadow root and its steps are in the document (`split`).
 */
const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<style>
  body { margin: 0; font: 14px sans-serif }
  .story { display: grid; grid-template-columns: minmax(0, 1fr) 280px; }
  .pin { position: sticky; top: 0; height: 100vh; }
  .map { height: 100%; }
  .step { height: 260px; margin: 0 0 420px; background: #eef; }
  .steps { padding: 0 0 700px; }
  #oracle { position: fixed; left: -5000px; top: 0; }
  #nested { height: 100vh; overflow: auto; }
</style>
<script src="${ORIGIN}/apexmaps.story.min.js"></script>
<script src="${ORIGIN}/apexmaps.min.js"></script>
</head><body>
<div class="intro" style="height: 500px">Intro</div>
<div id="slot"></div>
<div id="oracle"></div>
<script>
customElements.define('x-host', class extends HTMLElement {
  constructor() { super(); this.attachShadow({ mode: 'open' }) }
})
const box = (props, lon, lat, size) => ({ type: 'Feature', properties: props, geometry: { type: 'Polygon',
  coordinates: [[[lon, lat], [lon + size, lat], [lon + size, lat + size], [lon, lat + size], [lon, lat]]] } })
ApexMaps.registerMap('e2e/top', { type: 'FeatureCollection', features: [
  box({ id: 'A', name: 'Alpha' }, -40, -10, 30), box({ id: 'B', name: 'Beta' }, 10, -10, 30),
] }, { keyField: 'id' })
// The child level arrives late, so a scroll can always outrun it.
const CHILD = { type: 'FeatureCollection', features: [
  box({ id: 'A1', name: 'A one', parent: 'A' }, -40, -10, 14), box({ id: 'A2', name: 'A two', parent: 'A' }, -24, -10, 14),
  box({ id: 'A3', name: 'A three', parent: 'A' }, -40, 6, 14),
] }
ApexMaps.registerMap('e2e/child', () => new Promise((done) => setTimeout(() => done(CHILD), 350)), { keyField: 'id' })
const ROWS = [['A', 10], ['B', 30], ['A1', 5], ['A2', 25], ['A3', 15]].map(([key, value]) => ({ key, value }))
window.SCENES = [
  { id: 'top', label: 'Top' },
  { id: 'a-view', label: 'Alpha', view: { fit: ['A'] }, annotations: ['note'] },
  { id: 'b-view', label: 'Beta', view: { fit: ['B'] }, annotations: [] },
  { id: 'drill', label: 'Inside Alpha', drillPath: ['A'] },
  { id: 'child', label: 'A one', drillPath: ['A'], selection: ['A1'], view: { fit: ['A1'] } },
  { id: 'back', label: 'Back', drillPath: [], view: null },
]
window.options = (story) => ({
  chart: { height: '100%', animations: { speed: 450 } },
  geo: { map: 'e2e/top', projection: 'equirectangular' },
  legend: { show: false },
  debug: { enabled: false },
  series: [{ name: 'Value', joinBy: { data: 'key' }, data: ROWS, drilldown: { map: (c) => (c.depth === 1 ? 'e2e/child' : null) } }],
  annotations: { features: [{ id: 'note', key: 'A', label: 'Alpha' }] },
  story: { scenes: window.SCENES, ...story },
})
const stepsHtml = (count) => Array.from({ length: count }, (_, i) => '<section class="step">Step ' + i + '</section>').join('')
window.build = function (arrangement, story) {
  const slot = document.getElementById('slot')
  const html = '<div class="story"><div class="pin"><div class="map"></div></div><div class="steps">' + stepsHtml(window.SCENES.length) + '</div></div>'
  let root = document
  let mapRoot
  if (arrangement === 'page') { slot.innerHTML = html; mapRoot = slot }
  else if (arrangement === 'nested') {
    slot.innerHTML = '<div id="nested"><div style="height: 300px"></div>' + html + '</div>'
    mapRoot = slot
  } else if (arrangement === 'shadow') {
    const host = document.createElement('x-host'); slot.appendChild(host)
    host.shadowRoot.innerHTML = '<style>.story{display:grid;grid-template-columns:minmax(0,1fr) 280px}.pin{position:sticky;top:0;height:100vh}.map{height:100%}.step{height:260px;margin:0 0 420px}.steps{padding:0 0 700px}</style>' + html
    mapRoot = host.shadowRoot
  } else if (arrangement === 'split') {
    slot.innerHTML = html
    const pin = slot.querySelector('.pin')
    const host = document.createElement('x-host'); pin.replaceChildren(host)
    host.style.cssText = 'display:block;height:100%'
    host.shadowRoot.innerHTML = '<div class="map" style="height:100%"></div>'
    mapRoot = host.shadowRoot
  }
  const el = mapRoot.querySelector('.map')
  const map = new ApexMaps(el, window.options({ scroll: { steps: '.step', line: 0.5 }, ...story }))
  window.map = map
  window.events = []
  map.on('sceneChange', (e) => window.events.push('change:' + e.id + ':' + e.trigger))
  map.on('sceneChangeEnd', (e) => window.events.push('end:' + e.id + (e.exact ? '' : ':inexact')))
  // The oracle: same size, same options, no scroll, moved by cuts.
  const oracleBox = document.getElementById('oracle')
  oracleBox.innerHTML = '<div style="width:100%;height:100%"></div>'
  const sizeOracle = () => { const r = el.getBoundingClientRect(); oracleBox.style.width = r.width + 'px'; oracleBox.style.height = r.height + 'px' }
  sizeOracle()
  window.oracle = new ApexMaps(oracleBox.firstChild, window.options({ controls: false }))
  window.sizeOracle = sizeOracle
  return Promise.all([map.render(), window.oracle.render()]).then(() => true)
}
const round = (n) => Math.round(n * 1000) / 1000
window.snapshot = (m) => {
  const fills = {}
  for (const p of m.element.querySelectorAll('path.apexmaps-feature')) fills[p.getAttribute('data-key')] = p.getAttribute('fill')
  const notes = [...m.element.querySelectorAll('.apexmaps-annotations [data-annotation]:not(.apexmaps-annotation--exiting)')].map((n) => n.getAttribute('data-annotation')).sort()
  const c = m.viewport.camera
  return JSON.stringify({ drill: m.drillPath.map((l) => l.key), selection: [...m.selection].sort(), notes, fills,
    camera: [round(c.k), round(c.x), round(c.y)], size: [m.viewport.width, m.viewport.height] })
}
window.leftovers = (m) => ({ ghosts: m.element.querySelectorAll('.apexmaps-ghost').length,
  morphing: m.element.classList.contains('apexmaps--morphing'), drilling: m._drilling, changing: m.story && m.story.changing })
/** Resolves once nothing has changed for a while: no change in flight, no drill, no ghost. */
window.quiet = (ms = 400) => new Promise((done) => {
  let last = ''; let since = performance.now()
  const tick = () => {
    const m = window.map
    const now = JSON.stringify([window.snapshot(m), window.leftovers(m), window.events.length])
    if (now !== last) { last = now; since = performance.now() }
    if (performance.now() - since > ms && !m.story.changing && !m._drilling) done(true)
    else setTimeout(tick, 50)
  }
  tick()
})
/** Sends the oracle to the story's target scene and compares. */
window.compare = async () => {
  window.sizeOracle()
  await new Promise((r) => setTimeout(r, 120))
  await window.oracle.story.goTo(window.map.story.index, { transition: 'jump' })
  await new Promise((r) => setTimeout(r, 450))
  const a = window.snapshot(window.map)
  const b = window.snapshot(window.oracle)
  return { same: a === b, story: a, oracle: b, id: window.map.story.id }
}
/** The scroller of the current arrangement. */
window.scroller = () => document.getElementById('nested') || document.scrollingElement
/** Scroll so step i's top sits a little above the line, clear of a resize moving the line. */
window.stepTarget = (i) => {
  const steps = window.map.element.getRootNode().querySelectorAll('.step').length
    ? window.map.element.getRootNode().querySelectorAll('.step') : document.querySelectorAll('.step')
  const s = window.scroller()
  const top = steps[i].getBoundingClientRect().top
  const frame = s === document.scrollingElement ? 0 : s.getBoundingClientRect().top
  const height = s === document.scrollingElement ? document.documentElement.clientHeight : s.clientHeight
  return s.scrollTop + top - frame - height * 0.5 + 60
}
</script></body></html>`

// --- observers, counted ---------------------------------------------------------

const COUNT_OBSERVERS = `(() => {
  const live = new Set()
  for (const name of ['IntersectionObserver', 'MutationObserver', 'ResizeObserver']) {
    const Base = window[name]
    if (!Base) continue
    window[name] = class extends Base {
      observe(...args) { live.add(this); return super.observe(...args) }
      disconnect() { live.delete(this); return super.disconnect() }
    }
  }
  window.__liveObservers = () => live.size
})()`

// --- the harness ----------------------------------------------------------------

const results = []
function record(engine, name, ok, detail = '') {
  results.push({ engine, name, ok, detail })
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${engine.padEnd(8)} ${name}${ok ? '' : `  ${detail}`}`)
}

async function open(
  browser,
  { arrangement = 'page', story = {}, viewport, reducedMotion, search = '' } = {},
) {
  const context = await browser.newContext({
    viewport: viewport ?? { width: 1280, height: 800 },
    reducedMotion: reducedMotion ?? 'no-preference',
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.addInitScript(COUNT_OBSERVERS)
  await page.route(`${ORIGIN}/**`, (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/apexmaps.min.js') {
      return route.fulfill({ body: BUNDLE, contentType: 'text/javascript' })
    }
    if (url.pathname === '/apexmaps.story.min.js') {
      return route.fulfill({ body: STORY, contentType: 'text/javascript' })
    }
    return route.fulfill({ body: PAGE, contentType: 'text/html' })
  })
  await page.goto(`${ORIGIN}/${search}`)
  await page.evaluate(({ arrangement, story }) => window.build(arrangement, story), {
    arrangement,
    story,
  })
  await page.evaluate(() => window.quiet())
  // The opening scene is the build's; each check records from here.
  await page.evaluate(() => (window.events = []))
  return { page, context, errors }
}

/** Resolves once the scroll has stopped moving: a smooth scroll outlasts a quiet map. */
const settleScroll = (page) =>
  page.evaluate(
    () =>
      new Promise((done) => {
        let last = -1
        let since = performance.now()
        const tick = () => {
          const y = window.scroller().scrollTop
          if (y !== last) {
            last = y
            since = performance.now()
          }
          if (performance.now() - since > 250) done(true)
          else setTimeout(tick, 30)
        }
        tick()
      }),
  )
const scrollTo = async (page, y, behavior = 'instant') => {
  await page.evaluate(({ y, behavior }) => window.scroller().scrollTo({ top: y, behavior }), {
    y,
    behavior,
  })
  if (behavior === 'smooth') await settleScroll(page)
}
const target = (page, i) => page.evaluate((i) => window.stepTarget(i), i)
const compare = (page) => page.evaluate(() => window.compare())
const events = (page) => page.evaluate(() => window.events.slice())
const quiet = (page) => page.evaluate(() => window.quiet())
const frames = (page, n = 1) =>
  page.evaluate(
    (n) =>
      new Promise((done) => {
        let left = n
        const step = () => (--left <= 0 ? done(true) : requestAnimationFrame(step))
        requestAnimationFrame(step)
      }),
    n,
  )

async function check(engine, name, browser, options, body) {
  let session
  try {
    session = await open(browser, options)
    const detail = await body(session.page, session)
    const problems = session.errors.length ? `page errors: ${session.errors.join(' | ')}` : ''
    record(engine, name, !detail && !problems, detail || problems)
  } catch (error) {
    record(
      engine,
      name,
      false,
      String(error && error.message ? error.message : error).split('\n')[0],
    )
  } finally {
    await session?.context.close()
  }
}

/** A failed comparison, described; empty when the two maps agree. */
function differs(result, expectId) {
  if (expectId && result.id !== expectId) return `landed on ${result.id}, expected ${expectId}`
  return result.same ? '' : `story ${result.story} != oracle ${result.oracle}`
}

// --- the checks -----------------------------------------------------------------

async function run(engine) {
  const browser = await playwright[engine].launch()

  await check(engine, 'a slow scroll asks once per boundary', browser, {}, async (page) => {
    for (let i = 1; i < 6; i++) {
      await scrollTo(page, await target(page, i), 'smooth')
      await quiet(page)
    }
    const seen = (await events(page)).filter((e) => e.startsWith('change'))
    const want = ['a-view', 'b-view', 'drill', 'child', 'back'].map((id) => `change:${id}:scroll`)
    if (JSON.stringify(seen) !== JSON.stringify(want)) return `events ${seen.join(', ')}`
    return differs(await compare(page), 'back')
  })

  await check(
    engine,
    'a flick of the wheel lands on the step at the line',
    browser,
    {},
    async (page) => {
      // Over the pinned map: the wheel defaults off there, so the page scrolls.
      await page.mouse.move(300, 400)
      // Engines turn a wheel delta into different distances, so several notches.
      for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 1200)
      await settleScroll(page)
      await quiet(page)
      const y = await page.evaluate(() => window.scroller().scrollTop)
      if (y < 200) return `the wheel over the map did not scroll the page (scrollTop ${y})`
      const ends = (await events(page)).filter((e) => e.startsWith('end'))
      if (ends.length > 2) return `${ends.length} landings for one flick: ${ends.join(', ')}`
      if (!ends.length) return 'the flick crossed no step'
      // Off the map, so a hovered region's highlight is not read as a difference.
      await page.mouse.move(1270, 790)
      return differs(await compare(page))
    },
  )

  await check(
    engine,
    'twenty scrolls on consecutive frames land exactly',
    browser,
    {},
    async (page) => {
      await page.evaluate(
        () =>
          new Promise((done) => {
            let left = 20
            const step = () => {
              window.scroller().scrollBy(0, 300)
              if (--left > 0) requestAnimationFrame(step)
              else done(true)
            }
            requestAnimationFrame(step)
          }),
      )
      await quiet(page)
      const ends = (await events(page)).filter((e) => e.startsWith('end'))
      const last = (await events(page)).filter((e) => e.startsWith('change')).pop()
      if (ends.length > 2) return `skipped scenes landed: ${ends.join(', ')}`
      if (!last || !ends.at(-1) || ends.at(-1).split(':')[1] !== last.split(':')[1]) {
        return `last change ${last} but last landing ${ends.at(-1)}`
      }
      return differs(await compare(page))
    },
  )

  await check(engine, 'an instant jump past four steps asks once', browser, {}, async (page) => {
    await scrollTo(page, await target(page, 4))
    await quiet(page)
    const seen = await events(page)
    if (JSON.stringify(seen) !== JSON.stringify(['change:child:scroll', 'end:child'])) {
      return `events ${seen.join(', ')}`
    }
    return differs(await compare(page), 'child')
  })

  await check(engine, 'a reversal mid drill lands back at the top', browser, {}, async (page) => {
    await scrollTo(page, await target(page, 2))
    await quiet(page)
    await page.evaluate(() => (window.events = []))
    await scrollTo(page, await target(page, 3))
    await page.waitForFunction(() => window.events.includes('change:drill:scroll'))
    // Before the child level has arrived: back up two steps.
    if ((await events(page)).includes('end:drill')) return 'the drill landed before the reversal'
    await scrollTo(page, await target(page, 1))
    await quiet(page)
    const seen = await events(page)
    if (seen.includes('end:drill')) return `the superseded drill landed: ${seen.join(', ')}`
    const drill = await page.evaluate(() => window.map.drillPath.length)
    if (drill !== 0) return `drilled ${drill} levels deep after the reversal`
    return differs(await compare(page), 'a-view')
  })

  await check(
    engine,
    'ten fast crossings of one boundary leave nothing behind',
    browser,
    {},
    async (page) => {
      const before = await target(page, 3)
      for (let i = 0; i < 10; i++) {
        await scrollTo(page, i % 2 ? before - 300 : before)
        await frames(page, 2)
      }
      await quiet(page)
      const left = await page.evaluate(() => window.leftovers(window.map))
      if (left.ghosts || left.morphing || left.drilling) return `leftovers ${JSON.stringify(left)}`
      const exiting = await page.evaluate(
        () => window.map.element.querySelectorAll('.apexmaps-annotation--exiting').length,
      )
      if (exiting) return `${exiting} annotations still leaving`
      return differs(await compare(page))
    },
  )

  await check(
    engine,
    'a resize mid move keeps the step and the view',
    browser,
    {},
    async (page) => {
      await scrollTo(page, await target(page, 1))
      await frames(page, 4) // the fit to Alpha is in flight
      await page.setViewportSize({ width: 390, height: 844 })
      await quiet(page)
      await scrollTo(page, await target(page, 1))
      await quiet(page)
      const first = differs(await compare(page), 'a-view')
      if (first) return `at 390: ${first}`
      await scrollTo(page, await target(page, 2))
      await frames(page, 4)
      await page.setViewportSize({ width: 1280, height: 800 })
      await quiet(page)
      return differs(await compare(page), 'b-view')
    },
  )

  await check(
    engine,
    'steps added above and appended late are reached',
    browser,
    {},
    async (page) => {
      await page.evaluate(() => {
        const steps = document.querySelector('.steps')
        // A seventh scene, and a step for it at the end.
        const extra = document.createElement('section')
        extra.className = 'step'
        extra.textContent = 'Late'
        steps.appendChild(extra)
        // Content above the story pushes every step down.
        const above = document.createElement('div')
        above.style.height = '400px'
        document.querySelector('.intro').after(above)
      })
      await page.evaluate(() =>
        window.map.updateOptions({
          story: { scenes: [...window.SCENES, { id: 'late', view: { fit: ['B'] } }] },
        }),
      )
      await page.evaluate(() =>
        window.oracle.updateOptions({
          story: { scenes: [...window.SCENES, { id: 'late', view: { fit: ['B'] } }] },
        }),
      )
      await quiet(page)
      await scrollTo(page, await target(page, 6))
      await quiet(page)
      const first = differs(await compare(page), 'late')
      if (first) return first
      await scrollTo(page, await target(page, 2))
      await quiet(page)
      return differs(await compare(page), 'b-view')
    },
  )

  await check(
    engine,
    'the top opens the first scene and the end reaches the last',
    browser,
    {},
    async (page) => {
      await scrollTo(page, await target(page, 3))
      await quiet(page)
      await scrollTo(page, 0)
      await quiet(page)
      if ((await page.evaluate(() => window.map.story.id)) !== 'top')
        return 'not on the first scene at the top'
      // A short page: the room after the last step goes, so it cannot reach the line.
      await page.evaluate(() => (document.querySelector('.steps').style.paddingBottom = '0px'))
      await scrollTo(page, 1e6)
      await quiet(page)
      return differs(await compare(page), 'back')
    },
  )

  for (const arrangement of ['nested', 'shadow', 'split']) {
    await check(
      engine,
      `${arrangement}: steps found and the scroll followed`,
      browser,
      { arrangement },
      async (page) => {
        await scrollTo(page, await target(page, 1))
        await quiet(page)
        const first = differs(await compare(page), 'a-view')
        if (first) return first
        await scrollTo(page, await target(page, 4))
        await quiet(page)
        return differs(await compare(page), 'child')
      },
    )
  }

  await check(
    engine,
    'under reduced motion the view lands a frame after the change',
    browser,
    { reducedMotion: 'reduce' },
    async (page) => {
      await page.evaluate(() => window.oracle.story.goTo('b-view', { transition: 'jump' }))
      await scrollTo(page, await target(page, 2))
      await page.waitForFunction(() => window.events.includes('change:b-view:scroll'))
      await frames(page, 2)
      const same = await page.evaluate(
        () =>
          JSON.stringify(window.map.viewport.camera) ===
          JSON.stringify(window.oracle.viewport.camera),
      )
      return same
        ? differs(await compare(page), 'b-view')
        : 'the view was still moving two frames later'
    },
  )

  await check(
    engine,
    'goTo and next scroll the page there, with one flight',
    browser,
    {},
    async (page) => {
      const landed = await page.evaluate(() => window.map.story.goTo('child'))
      await quiet(page)
      if (!landed) return 'goTo resolved false'
      const seen = await events(page)
      if (seen.join() !== 'change:child:api,end:child') return `events ${seen.join(', ')}`
      const onLine = await page.evaluate(
        () => Math.abs(window.stepTarget(4) - 60 - window.scroller().scrollTop) < 2,
      )
      if (!onLine) return 'the step was not brought to the line'
      await page.evaluate(() => window.map.story.prev())
      await quiet(page)
      return differs(await compare(page), 'drill')
    },
  )

  await check(
    engine,
    'destroyed mid move: every observer goes and scrolling is harmless',
    browser,
    {},
    async (page) => {
      await scrollTo(page, await target(page, 3))
      await frames(page, 2)
      const before = await page.evaluate(() => window.__liveObservers())
      await page.evaluate(() => {
        window.oracle.destroy()
        window.map.destroy()
      })
      const after = await page.evaluate(() => window.__liveObservers())
      await scrollTo(page, 0)
      await scrollTo(page, 3000)
      await frames(page, 10)
      if (after !== 0) return `${after} observers still live (of ${before})`
      const marked = await page.evaluate(() => document.querySelectorAll('[aria-current]').length)
      return marked ? `${marked} steps still marked current` : ''
    },
  )

  await browser.close()
}

for (const engine of ENGINES) {
  console.log(`\n${engine}`)
  await run(engine)
}
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
process.exit(failed.length ? 1 : 0)
