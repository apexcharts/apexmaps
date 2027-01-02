/**
 * Stories the reader steps through, in real browsers: the controls, the
 * keyboard, playback and its pause rules, the deep link and what the live
 * region says. The scroll driver has its own spec, story-scroll.spec.pw.mjs.
 *
 * Standalone, like shadow-maps.spec.pw.mjs: no test runner, the built IIFE
 * bundle and the story module's script build from dist/, and a fake origin
 * served through `page.route`, so the URL is a real one the story can read
 * and write.
 *
 *   node e2e/story-step.spec.pw.mjs                 # chromium, firefox and webkit
 *   node e2e/story-step.spec.pw.mjs firefox         # one engine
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

const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<style>body { margin: 0; font: 14px sans-serif } .box { width: 700px; height: 420px; margin: 20px }</style>
<script src="${ORIGIN}/apexmaps.min.js"></script>
<script src="${ORIGIN}/apexmaps.story.min.js"></script>
</head><body>
<button id="before">Before the map</button>
<div class="box" id="one"></div>
<div class="box" id="two"></div>
<div class="box" id="oracle"></div>
<script>
const box = (props, lon, lat, size) => ({ type: 'Feature', properties: props, geometry: { type: 'Polygon',
  coordinates: [[[lon, lat], [lon + size, lat], [lon + size, lat + size], [lon, lat + size], [lon, lat]]] } })
ApexMaps.registerMap('e2e/boxes', { type: 'FeatureCollection', features: [
  box({ id: 'A', name: 'Alpha' }, -40, -10, 20), box({ id: 'B', name: 'Beta' }, -10, -10, 20),
  box({ id: 'C', name: 'Gamma' }, 20, -10, 20),
] }, { keyField: 'id' })
window.SCENES = [
  { id: 'a', label: 'Alpha' },
  { id: 'b', label: 'Beta', view: { fit: ['B'] } },
  { id: 'c', label: 'Gamma', view: { fit: ['C'] }, selection: ['C'] },
  { id: 'd', label: 'All', view: null, selection: null },
]
window.options = (story) => ({
  chart: { animations: { speed: 300 } },
  geo: { map: 'e2e/boxes', projection: 'equirectangular' },
  legend: { show: false },
  debug: { enabled: false },
  series: [{ name: 'Value', joinBy: { data: 'key' }, data: [{ key: 'A', value: 1 }, { key: 'B', value: 2 }, { key: 'C', value: 3 }] }],
  story: { scenes: window.SCENES, transition: 'ease', duration: 250, ...story },
})
window.make = async function (id, story, extra = {}) {
  const map = new ApexMaps(document.getElementById(id), { ...window.options(story), ...extra })
  map.__events = []
  map.on('sceneChange', (e) => map.__events.push('change:' + e.id + ':' + e.trigger))
  map.on('sceneChangeEnd', (e) => map.__events.push('end:' + e.id))
  map.on('autoplayChange', (e) => map.__events.push('play:' + e.playing + ':' + e.reason))
  map.on('viewChange', () => { map.__events.push('view'); (map.__frames = map.__frames || []).push(window.frame) })
  await map.render()
  return map
}
window.live = (map) => map.element.querySelector('[aria-live="polite"]').textContent
const round = (n) => Math.round(n * 1000) / 1000
window.snapshot = (m) => {
  const c = m.viewport.camera
  return JSON.stringify({ selection: [...m.selection].sort(), camera: [round(c.k), round(c.x), round(c.y)] })
}
window.wait = (ms) => new Promise((r) => setTimeout(r, ms))
// A frame counter, so a test can tell a jump (every view change in one frame) from a move.
window.frame = 0
;(function count() { window.frame++; requestAnimationFrame(count) })()
</script></body></html>`

const results = []
function record(engine, name, ok, detail = '') {
  results.push({ engine, name, ok, detail })
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${engine.padEnd(8)} ${name}${ok ? '' : `  ${detail}`}`)
}

async function open(
  browser,
  { search = '', reducedMotion = 'no-preference', colorScheme = 'light' } = {},
) {
  const context = await browser.newContext({
    viewport: { width: 900, height: 1500 },
    reducedMotion,
    colorScheme,
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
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
  return { page, context, errors }
}

async function check(engine, name, browser, options, body) {
  let session
  try {
    session = await open(browser, options)
    const detail = await body(session.page)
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

const make = (page, story = {}, id = 'one', extra = {}) =>
  page.evaluate(
    async ({ id, story, extra }) => {
      window[id] = await window.make(id, story, extra)
      window[id].__events.length = 0
      return true
    },
    { id, story, extra },
  )
const state = (page, id = 'one') =>
  page.evaluate((id) => {
    const m = window[id]
    return {
      id: m.story.id,
      playing: m.story.playing,
      events: m.__events.filter((e) => e !== 'view'),
      live: window.live(m),
    }
  }, id)
const wait = (page, ms) => page.waitForTimeout(ms)
const active = (page) =>
  page.evaluate(() => {
    const el = document.activeElement
    return el ? `${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''}` : ''
  })

async function run(engine) {
  const browser = await playwright[engine].launch()

  await check(
    engine,
    'Tab reaches the controls, and the arrows step through the scenes',
    browser,
    {},
    async (page) => {
      await make(page)
      // From the button before the map: the map surface, then the controls.
      await page.focus('#before')
      let hops = 0
      while (!(await active(page)).includes('apexmaps-story') && hops++ < 8)
        await page.keyboard.press('Tab')
      const first = await active(page)
      // WebKit's default leaves plain buttons out of the Tab order (a reader
      // turns that on in the system settings), so there the roving dot, which
      // carries a tabindex of its own, is the first stop.
      if (engine === 'webkit') {
        if (!first.includes('apexmaps-story-dot')) return `the first control reached was ${first}`
      } else {
        if (!first.includes('apexmaps-story-prev')) return `the first control reached was ${first}`
        await page.keyboard.press('Tab')
        if (!(await active(page)).includes('apexmaps-story-dot'))
          return `then ${await active(page)}`
      }
      await page.keyboard.press('ArrowRight')
      await wait(page, 700)
      const s = await state(page)
      if (s.id !== 'b' || !s.events.includes('change:b:controls'))
        return `after ArrowRight: ${JSON.stringify(s)}`
      if (s.live !== 'Scene 2 of 4: Beta') return `the live region said "${s.live}"`
      const focused = await page.evaluate(() => document.activeElement.getAttribute('aria-current'))
      return focused === 'step' ? '' : 'focus did not follow the current dot'
    },
  )

  await check(
    engine,
    'the arrows on the map still walk its features',
    browser,
    {},
    async (page) => {
      await make(page)
      await page.focus('#one svg')
      await page.keyboard.press('ArrowRight')
      await wait(page, 300)
      const s = await state(page)
      if (s.id !== 'a' || s.events.length) return `the story moved: ${JSON.stringify(s)}`
      return /Alpha|Beta|Gamma/.test(s.live) ? '' : `no feature was announced: "${s.live}"`
    },
  )

  await check(
    engine,
    'PageDown and PageUp step the story while the map has focus',
    browser,
    {},
    async (page) => {
      await make(page)
      await page.focus('#one svg')
      await page.keyboard.press('PageDown')
      await wait(page, 700)
      let s = await state(page)
      if (s.id !== 'b' || s.live !== 'Scene 2 of 4: Beta')
        return `after PageDown: ${JSON.stringify(s)}`
      if (!s.events.includes('change:b:keyboard')) return `events ${s.events.join(', ')}`
      await page.keyboard.press('PageUp')
      await wait(page, 700)
      s = await state(page)
      if (s.id !== 'a') return `after PageUp: ${s.id}`
      const scrolled = await page.evaluate(() => document.scrollingElement.scrollTop)
      return scrolled ? `the page scrolled too (${scrolled})` : ''
    },
  )

  await check(
    engine,
    'Next into the last scene keeps focus, aria-disabled',
    browser,
    {},
    async (page) => {
      await make(page)
      const next = page.locator('#one .apexmaps-story-next')
      for (let i = 0; i < 3; i++) await next.click()
      await wait(page, 700)
      const s = await state(page)
      if (s.id !== 'd') return `on ${s.id}`
      const disabled = await next.getAttribute('aria-disabled')
      if (disabled !== 'true') return `Next is not aria-disabled at the end (${disabled})`
      await next.focus()
      await page.keyboard.press('Enter')
      await wait(page, 200)
      if ((await state(page)).id !== 'd') return 'pressing a spent Next moved the story'
      const focused = await active(page)
      return focused.includes('apexmaps-story-next') ? '' : `focus went to ${focused}`
    },
  )

  await check(
    engine,
    'autoplay: advances, holds on hover, stops on focus, holds when hidden, loops',
    browser,
    {},
    async (page) => {
      await make(page, { autoplay: { dwell: 300 }, loop: true, transition: 'jump' })
      await wait(page, 1500)
      let s = await state(page)
      const advanced = s.events.filter((e) => e.startsWith('end')).length
      if (advanced < 3) return `only ${advanced} scenes in 1.5s: ${s.events.join(', ')}`
      if (!s.events.some((e) => e.startsWith('change:a:autoplay')))
        return 'did not wrap to the first scene'
      if (s.live) return `the live region spoke during playback: "${s.live}"`

      // Hover holds it, leaving lets it go.
      const bounds = await page.locator('#one svg').first().boundingBox()
      await page.mouse.move(bounds.x + 100, bounds.y + 100)
      await wait(page, 50)
      const held = (await state(page)).id
      await wait(page, 900)
      s = await state(page)
      if (s.id !== held || s.playing) return `hovering did not hold playback (${held} -> ${s.id})`
      await page.mouse.move(bounds.x + bounds.width + 100, bounds.y + bounds.height + 300)
      await wait(page, 100)
      if (!(await state(page)).playing) return 'leaving the map did not resume playback'

      // A hidden tab holds it.
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => 'hidden',
        })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      const hiddenAt = (await state(page)).id
      await wait(page, 900)
      s = await state(page)
      if (s.id !== hiddenAt || s.playing) return 'a hidden tab did not hold playback'
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => 'visible',
        })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      if (!(await state(page)).playing) return 'showing the tab again did not resume playback'

      // Keyboard focus stops it, until Play.
      await page.focus('#one svg')
      await wait(page, 100)
      s = await state(page)
      if (s.playing || !s.events.includes('play:false:interaction'))
        return 'focus did not stop playback'
      await wait(page, 700)
      if ((await state(page)).playing) return 'playback came back on its own after focus'
      const play = page.locator('#one .apexmaps-story-play')
      if ((await play.getAttribute('aria-label')) !== 'Play story')
        return 'the button does not offer to play'
      await play.focus()
      await page.keyboard.press('Enter')
      await wait(page, 50)
      s = await state(page)
      return s.playing ? '' : 'Play did not start playback again'
    },
  )

  await check(
    engine,
    'a mouse press on Pause pauses, rather than being undone by its focus',
    browser,
    {},
    async (page) => {
      await make(page, { autoplay: { dwell: 2000 } })
      await wait(page, 100)
      await page.locator('#one .apexmaps-story-play').click()
      await page.mouse.move(0, 0)
      await wait(page, 100)
      const s = await state(page)
      return !s.playing && s.events.at(-1) === 'play:false:controls' ? '' : JSON.stringify(s)
    },
  )

  await check(
    engine,
    'under reduced motion autoplay waits for Play',
    browser,
    { reducedMotion: 'reduce' },
    async (page) => {
      await make(page, { autoplay: { dwell: 300 } })
      await wait(page, 900)
      const s = await state(page)
      if (s.playing || s.id !== 'a') return `it started: ${JSON.stringify(s)}`
      const label = await page.locator('#one .apexmaps-story-play').getAttribute('aria-label')
      return label === 'Play story' ? '' : `the button says ${label}`
    },
  )

  await check(
    engine,
    'a deep link opens on its scene without animating',
    browser,
    { search: '?scene=c&x=1#top' },
    async (page) => {
      const result = await page.evaluate(async () => {
        const map = await window.make('one', { deepLink: true })
        await window.wait(300)
        const oracle = await window.make('oracle', {})
        await oracle.story.goTo('c', { transition: 'jump' })
        return {
          id: map.story.id,
          events: map.__events.slice(),
          frames: map.__frames || [],
          same: window.snapshot(map) === window.snapshot(oracle),
          search: location.search,
          hash: location.hash,
        }
      })
      if (result.id !== 'c') return `opened on ${result.id}`
      const spread = Math.max(...result.frames) - Math.min(...result.frames)
      if (spread > 1) return `the view changed over ${spread + 1} frames: it animated`
      if (!result.same) return 'not the oracle view'
      if (!result.events.includes('change:c:deepLink')) return `events ${result.events.join(', ')}`
      return result.search === '?scene=c&x=1' && result.hash === '#top'
        ? ''
        : `URL ${result.search}${result.hash}`
    },
  )

  await check(
    engine,
    'two maps keep two parameters, with replaceState only',
    browser,
    { search: '?x=1' },
    async (page) => {
      await make(page, { deepLink: true, transition: 'jump' })
      await make(page, { deepLink: 'chapter', transition: 'jump' }, 'two')
      const length = await page.evaluate(() => history.length)
      await page.evaluate(async () => {
        await window.one.story.goTo('b')
        await window.two.story.goTo('c')
        await window.one.story.goTo('c')
        await window.wait(800)
      })
      const url = await page.evaluate(() => location.search)
      if (url !== '?x=1&scene=c&chapter=c') return `URL ${url}`
      await page.evaluate(async () => {
        await window.one.story.goTo('a')
        await window.wait(800)
      })
      const back = await page.evaluate(() => location.search)
      if (back !== '?x=1&chapter=c') return `back at the first scene the URL is ${back}`
      const after = await page.evaluate(() => history.length)
      return after === length ? '' : `history grew from ${length} to ${after}`
    },
  )

  await check(
    engine,
    'the controls follow dark mode through the theme tokens',
    browser,
    { colorScheme: 'dark' },
    async (page) => {
      await make(page, {}, 'one', { theme: { mode: 'auto' } })
      const colours = await page.evaluate(() => {
        const group = document.querySelector('#one .apexmaps-story')
        const style = getComputedStyle(group)
        return { background: style.backgroundColor, colour: style.color }
      })
      const channels = (c) => (c.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number)
      const dark = channels(colours.background).reduce((a, b) => a + b, 0) < 200
      const light = channels(colours.colour).reduce((a, b) => a + b, 0) > 450
      return dark && light ? '' : `background ${colours.background}, text ${colours.colour}`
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
