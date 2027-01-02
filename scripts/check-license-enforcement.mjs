/**
 * Licence enforcement, driven through the BUILT bundle.
 *
 * `test/license.test.ts` and `test/premium.test.ts` cover the same ground against
 * source, because `vitest.config.ts` aliases the bare `apexmaps` specifier to
 * `src/`. Nothing else in this repository ever loads `dist/`, and dist is what
 * customers run, so between the two there is a gap that nothing watches:
 *
 * - `apex-commons` is INLINED into the bundle (there is no `apex-commons` import
 *   left in `dist/apexmaps.esm.js`). The enforcement code that ships is therefore
 *   a copy that went through rollup, babel and terser, not the package the tests
 *   import. A terser setting that touches a static class field, or a change to the
 *   build, breaks the shipped copy while every test stays green.
 * - The watermark decision is synchronous during render, while signature
 *   verification is asynchronous (`crypto.subtle` has no sync API), so a
 *   structurally valid key is accepted provisionally and corrected a microtask
 *   later. Anything that breaks the correction leaves a library that verifies
 *   signatures and enforces nothing.
 *
 * That second failure is why this file exists at all: apexcharts-js 6.6.0 shipped
 * exactly it, green unit suite throughout, because the suite tested the verifier's
 * mechanism rather than the sequence a customer produces. This drives the
 * sequence: set a key, render, wait for the verdict, look at the DOM.
 *
 * The negative cases carry as much weight as the positive ones. A watermark on the
 * free tier is not a smaller bug than a missing one on a forged key, it is the
 * same bug pointed at paying-nothing customers, and it shipped in 0.1.0.
 *
 * The keyless notice (1.6) is checked the same way, and has to be: it is a
 * `console.warn` 2 seconds after the first keyless render on a production host,
 * and seeing its text in a bundle proves nothing about whether the call and the
 * timer survived the build. Each built core bundle (ES, UMD, IIFE) is loaded in a
 * fresh jsdom page per case, in its own process (the notice dedupes per page
 * through a `globalThis` slot), with a fake clock so "2 seconds" is exact:
 * exactly one line on https://example.com/, none on http://localhost/, none with
 * a key set (before render or inside the 2 seconds), none while the premium
 * trial watermark shows.
 *
 * The story and elevation gates are checked through the shipped module bundles
 * of the same format (`apexmaps.story.esm.js` beside `apexmaps.esm.js`, and so
 * on): a map with scenes, or with spikes standing radially off a globe,
 * watermarks only when its module is registered, since without it the map
 * draws neither.
 *
 * Usage:
 *   node scripts/check-license-enforcement.mjs              # dist/apexmaps.esm.js, notice on all three
 *   node scripts/check-license-enforcement.mjs <bundle>     # both checks on that bundle
 *
 * Set APEX_TEST_LICENSE_KEY to additionally assert that a real production-signed
 * key is accepted. Skipped when unset, because signing one needs the private key.
 *
 * Run after `npm run build`. CI runs it on every push and the publish workflow
 * runs it before anything reaches npm.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { keylessNoticeText } from 'apex-commons'
import { JSDOM } from 'jsdom'

const ROOT = resolve(import.meta.dirname, '..')
const SELF = fileURLToPath(import.meta.url)
const WATERMARK = '[data-apexcharts-watermark]'
const args = process.argv.slice(2)
const noticeWorker = args[0] === '--notice-worker' ? args.slice(1) : null
const bundleArg = noticeWorker ? undefined : args[0]
const bundlePath = resolve(ROOT, bundleArg ?? 'dist/apexmaps.esm.js')

if (!noticeWorker && !existsSync(bundlePath)) {
  console.error(`\n  ${bundlePath} is missing. Run \`npm run build\` first.\n`)
  process.exit(1)
}

// --- a DOM, before the bundle is imported ------------------------------------
// The bundle injects its stylesheet at import time, guarded on `document`, so the
// globals have to exist first. That is also why the bundle is loaded dynamically.

/** A page at `url`, installed as the globals the bundle reads. */
function installDom(url) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    // Serves rAF, which the animation paths use.
    pretendToBeVisual: true,
    // A real origin: a domain-locked key is checked against the hostname, and the
    // keyless notice against the host.
    url,
  })
  installGlobals(dom)
  return dom
}

function installGlobals(dom) {
  globalThis.window = dom.window
  // In a browser `globalThis` is the window, so commons reads the page's host from
  // `globalThis.location` (and `origin` for about: and blob: documents).
  globalThis.location = dom.window.location
  globalThis.origin = dom.window.origin
  globalThis.document = dom.window.document
  // Node defines its own `navigator` as a getter-only property, so plain assignment
  // throws. jsdom's carries the userAgent the DOM paths read.
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  })
  for (const key of [
    'CustomEvent',
    'DOMParser',
    'Element',
    'Event',
    'HTMLElement',
    'Image',
    'MouseEvent',
    'Node',
    'PointerEvent',
    'SVGElement',
    'XMLSerializer',
    'cancelAnimationFrame',
    'requestAnimationFrame',
  ]) {
    const value = dom.window[key]
    if (value === undefined || globalThis[key] !== undefined) continue
    globalThis[key] =
      typeof value === 'function' && !/^[A-Z]/.test(key) ? value.bind(dom.window) : value
  }
  // Not `globalThis.getComputedStyle = dom.window.getComputedStyle`: it throws
  // unless `this` is the window, and `Watermark.paint` calls it on every container.
  globalThis.getComputedStyle = (...args) => dom.window.getComputedStyle(...args)

  // jsdom implements neither, and both are on the render path: the reduced-motion
  // query decides animation, and a string `chart.height` starts an observer.
  dom.window.matchMedia = () => ({
    matches: false,
    media: '',
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })
  globalThis.matchMedia = dom.window.matchMedia
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.ResizeObserver = ResizeObserverStub
  dom.window.ResizeObserver = ResizeObserverStub
}

// --- keys ---------------------------------------------------------------------

const envelope = (payload) => 'APEX-' + Buffer.from(JSON.stringify(payload)).toString('base64')

/** Structurally perfect, signature is nonsense: what payload tampering produces. */
const FORGED = envelope({
  issueDate: '2026-07-01',
  expiryDate: '2099-12-31',
  plan: 'enterprise',
  sig: Buffer.alloc(64, 7).toString('base64'),
})

/** Issued before signing existed. MUST keep working until the legacy cutoff. */
const UNSIGNED = envelope({ issueDate: '2025-01-01', expiryDate: '2099-12-31', plan: 'premium' })

/** Ran out. Caught synchronously by structure, so no verdict ever flips. */
const EXPIRED = envelope({ issueDate: '2025-01-01', expiryDate: '2025-02-01', plan: 'premium' })

// --- maps ---------------------------------------------------------------------

const BOX = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { iso_a3: 'AAA', name: 'Alpha' },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [8, 0],
            [8, 8],
            [0, 8],
            [0, 0],
          ],
        ],
      },
    },
  ],
}

const BASE = {
  geo: { map: BOX },
  series: [{ type: 'choropleth', data: [{ key: 'AAA', value: 1 }] }],
}

/** A licensed feature, so the licence verdict is observable at all. */
const PREMIUM = { ...BASE, chart: { context: 'story' } }

/** A story with scenes: licensed only when the story module is registered and runs it. */
const SCENES = { ...BASE, story: { scenes: [{ id: 'a' }, { id: 'b', selection: ['AAA'] }] } }

/**
 * Spikes standing radially off a globe: `elevation` and nothing else (a spike
 * series is free, the globe is free), licensed only when the elevation module
 * is registered and draws them.
 */
const RADIAL = {
  geo: { map: BOX, projection: 'orthographic' },
  series: [{ type: 'spike', direction: 'radial', data: [{ lon: 4, lat: 4, value: 3 }] }],
}

// --- the keyless notice, one fresh page per case --------------------------------

/** The built core bundles, each loaded the way its consumers load it. */
const NOTICE_BUNDLES = bundleArg
  ? { [bundleArg]: bundlePath }
  : {
      'apexmaps.esm.js': resolve(ROOT, 'dist/apexmaps.esm.js'),
      'apexmaps.cjs': resolve(ROOT, 'dist/apexmaps.cjs'),
      'apexmaps.min.js': resolve(ROOT, 'dist/apexmaps.min.js'),
    }

/**
 * `warnings` is how many notice lines the page may log in total. `keyAt` sets a
 * key that many ms after the render; `watermark` asserts the premium mark the
 * notice defers to is really painted, so that case cannot pass on a map that
 * forgot its premium feature.
 */
const NOTICE_CASES = {
  'keyless, production host': { url: 'https://example.com/', options: BASE, warnings: 1 },
  'keyless, localhost': { url: 'http://localhost/', options: BASE, warnings: 0 },
  'key set before render': { url: 'https://example.com/', key: FORGED, options: BASE, warnings: 0 },
  'key set 1 s after render': {
    url: 'https://example.com/',
    keyAt: 1000,
    options: BASE,
    warnings: 0,
  },
  'premium watermark shows': {
    url: 'https://example.com/',
    options: PREMIUM,
    watermark: true,
    warnings: 0,
  },
}

/**
 * A clock the case drives by hand, so "after 2 seconds" is exact and the case
 * does not wait 2 real seconds. Only `setTimeout` is replaced: the notice reads
 * the global at call time, and the render path needs nothing else to finish.
 */
function installFakeClock() {
  let now = 0
  let nextId = 1
  const timers = new Map()
  globalThis.setTimeout = (fn, ms = 0, ...rest) => {
    const id = nextId++
    timers.set(id, { at: now + Math.max(0, Number(ms) || 0), fn, args: rest })
    return id
  }
  globalThis.clearTimeout = (id) => void timers.delete(id)
  return {
    advance(ms) {
      const end = now + ms
      for (;;) {
        let due = null
        for (const [id, t] of timers) if (t.at <= end && (!due || t.at < due[1].at)) due = [id, t]
        if (!due) break
        timers.delete(due[0])
        now = due[1].at
        due[1].fn(...due[1].args)
      }
      now = end
    },
  }
}

async function loadBundle(file) {
  if (file.endsWith('.min.js')) {
    // A script tag: the IIFE assigns the global.
    vm.runInThisContext(readFileSync(file, 'utf-8'), { filename: file })
    return globalThis.ApexMaps
  }
  if (file.endsWith('.cjs')) return createRequire(import.meta.url)(file)
  return (await import(pathToFileURL(file).href)).default
}

/** One case in this process, a fresh page. Prints the result as JSON on stdout. */
async function runNoticeCase(file, caseName) {
  const spec = NOTICE_CASES[caseName]
  const dom = installDom(spec.url)
  const clock = installFakeClock()
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf-8'))
  const line = keylessNoticeText({
    product: 'apexmaps',
    version: pkg.version,
    date: '',
    badge: false,
  })
  let exact = 0
  let any = 0
  console.warn = (...parts) => {
    const text = parts.join(' ')
    if (text === line) exact++
    if (text.includes('has no license key')) any++
  }
  console.error = () => {}
  console.info = () => {}
  console.log = () => {}

  const ApexMaps = await loadBundle(file)
  if (typeof ApexMaps !== 'function') throw new Error(`no ApexMaps class in ${file}`)
  if (spec.key) ApexMaps.setLicense(spec.key)

  const mount = async () => {
    const el = dom.window.document.createElement('div')
    Object.defineProperty(el, 'clientWidth', { value: 800, configurable: true })
    Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
    dom.window.document.body.appendChild(el)
    const map = new ApexMaps(el, spec.options)
    await map.render()
    return el
  }

  const el = await mount()
  const watermark = el.querySelector(WATERMARK) !== null
  if (spec.keyAt) {
    clock.advance(spec.keyAt)
    ApexMaps.setLicense(FORGED)
    clock.advance(1999 - spec.keyAt)
  } else {
    clock.advance(1999)
  }
  const early = any
  clock.advance(1)
  const atTwo = exact
  // A second map and 10 more seconds: still one line per page.
  await mount()
  clock.advance(10_000)
  process.stdout.write(JSON.stringify({ early, atTwo, exact, any, watermark }) + '\n')
}

/** Every notice case for every bundle, each in its own process. */
function checkNotice() {
  const rows = []
  let bad = false
  for (const [name, file] of Object.entries(NOTICE_BUNDLES)) {
    if (!existsSync(file)) {
      rows.push({
        name: `${name}: present`,
        status: 'FAIL',
        detail: 'missing, run `npm run build`',
      })
      bad = true
      continue
    }
    for (const [caseName, spec] of Object.entries(NOTICE_CASES)) {
      let result
      try {
        const out = execFileSync(process.execPath, [SELF, '--notice-worker', file, caseName], {
          encoding: 'utf-8',
          stdio: ['ignore', 'pipe', 'pipe'],
        })
        result = JSON.parse(out.trim().split('\n').pop())
      } catch (err) {
        rows.push({
          name: `${name}: ${caseName}`,
          status: 'FAIL',
          detail: String(err.stderr || err.message).trim(),
        })
        bad = true
        continue
      }
      const problems = []
      if (result.early !== 0) problems.push(`${result.early} line(s) before 2 s`)
      if (result.atTwo !== Math.min(spec.warnings, 1))
        problems.push(`${result.atTwo} line(s) at 2 s`)
      if (result.exact !== spec.warnings)
        problems.push(`${result.exact} exact line(s) in all, expected ${spec.warnings}`)
      if (result.any !== result.exact)
        problems.push(`${result.any - result.exact} other keyless line(s)`)
      if (spec.watermark && !result.watermark) problems.push('the premium watermark never showed')
      rows.push({
        name: `${name}: ${caseName}`,
        status: problems.length ? 'FAIL' : 'ok',
        detail: problems.length
          ? problems.join('; ')
          : `${result.exact} notice line${result.exact === 1 ? ', at 2 s' : 's'}, as expected`,
      })
      if (problems.length) bad = true
    }
  }
  return { rows, bad }
}

if (noticeWorker) {
  try {
    await runNoticeCase(...noticeWorker)
    process.exit(0)
  } catch (err) {
    process.stderr.write(`${err?.stack ?? err}\n`)
    process.exit(1)
  }
}

// --- the watermark cases, one page ---------------------------------------------

const dom = installDom('https://apexmaps.test/')
// The notice cases above run in their own pages. Here the keys change between
// cases on one page, so a notice the first keyless case scheduled would land in
// whichever case is running 2 s later; mark the page as already told.
globalThis.__apex_notice_v1__ = { keyless: 'logged' }
const ApexMaps = await loadBundle(bundlePath)

// --- cases --------------------------------------------------------------------

const CASES = [
  { name: 'free tier, no key', key: '', options: BASE, watermark: false },
  // The 0.1.0 defect: free containers stayed registered for licence
  // reconciliation, so the correction meant for premium maps painted them.
  { name: 'free tier, forged key', key: FORGED, options: BASE, watermark: false },
  { name: 'premium, no key', key: '', options: PREMIUM, watermark: true },
  // THE case this file exists for: the verdict arrives after the decision.
  { name: 'premium, forged key', key: FORGED, options: PREMIUM, watermark: true },
  { name: 'premium, unsigned legacy key', key: UNSIGNED, options: PREMIUM, watermark: false },
  { name: 'premium, expired key', key: EXPIRED, options: PREMIUM, watermark: true },
  // Premium usage is recomputed from the config, so removing the feature removes
  // the mark. Asserted here too, because it is the half a bundling change would
  // silently invert.
  {
    name: 'premium turned off again',
    key: FORGED,
    options: PREMIUM,
    then: { chart: { context: 'dashboard' } },
    watermark: false,
  },
]

// The module gates through the shipped module bundles beside the core. The
// slot lives on `globalThis` and every case runs in this one page, so each case
// without its module clears the slot and runs first: the module registered by
// the case after it would otherwise leak back into it.
/** The module bundle of the same format as the core bundle under test. */
const moduleBundle = (name) =>
  bundlePath.replace(/apexmaps\.(esm\.js|cjs|min\.js)$/, `apexmaps.${name}.$1`)
for (const [name, label, options] of [
  ['story', 'story scenes', SCENES],
  ['elevation', 'radial spikes', RADIAL],
]) {
  const bundle = moduleBundle(name)
  if (bundle !== bundlePath && existsSync(bundle)) {
    CASES.push(
      {
        name: `${label}, module not registered`,
        key: '',
        options,
        clearModules: true,
        watermark: false,
      },
      { name: `${label}, module registered`, key: '', options, module: name, watermark: true },
    )
  } else {
    CASES.push({ name: `${label}, module`, skip: `${bundle} missing` })
  }
}

/** Register a module the way the bundle's consumers would. */
async function useModule(name) {
  const bundle = moduleBundle(name)
  if (bundle.endsWith('.min.js')) {
    // A script tag: the script build registers itself, whichever order it loads in.
    vm.runInThisContext(readFileSync(bundle, 'utf-8'), { filename: bundle })
    return
  }
  const loaded = bundle.endsWith('.cjs')
    ? createRequire(import.meta.url)(bundle)
    : await import(pathToFileURL(bundle).href)
  ApexMaps.use(loaded[name])
}

if (process.env.APEX_TEST_LICENSE_KEY) {
  CASES.push({
    name: 'premium, real signed key',
    key: process.env.APEX_TEST_LICENSE_KEY,
    options: PREMIUM,
    watermark: false,
  })
} else {
  CASES.push({ name: 'premium, real signed key', skip: 'APEX_TEST_LICENSE_KEY unset' })
}

/**
 * Let importKey/verify settle, then the listener that reconciles.
 *
 * WebCrypto resolves on a thread pool rather than the microtask queue, so a fixed
 * number of microtasks can lose the race on a loaded machine. With a predicate
 * this polls until the expected state arrives; without one (an absence, which
 * cannot be awaited) it waits out a deadline instead.
 */
async function settle(done) {
  const deadline = Date.now() + (done ? 1000 : 250)
  do {
    for (let i = 0; i < 20; i++) await Promise.resolve()
    await new Promise((r) => setTimeout(r, 5))
    if (done?.()) return
  } while (Date.now() < deadline)
}

/**
 * Captured rather than printed. Most cases here are supposed to produce a
 * complaint (`setLicense('')` between cases is an invalid key by definition), so
 * relaying all of it would bury the table in expected noise. They are worth
 * keeping for a failing case, where the library's own account of the key is the
 * first thing to read, so they are replayed only then.
 */
function captureConsole() {
  const lines = []
  const original = { warn: console.warn, error: console.error }
  console.warn = (...args) => lines.push(args.join(' '))
  console.error = (...args) => lines.push(args.join(' '))
  return {
    lines,
    restore() {
      console.warn = original.warn
      console.error = original.error
    },
  }
}

async function run(testCase) {
  const el = dom.window.document.createElement('div')
  Object.defineProperty(el, 'clientWidth', { value: 800, configurable: true })
  Object.defineProperty(el, 'clientHeight', { value: 400, configurable: true })
  dom.window.document.body.appendChild(el)

  ApexMaps.setLicense('')
  ApexMaps.setLicense(testCase.key)
  if (testCase.clearModules) delete globalThis.__apexmaps_modules_v1__
  if (testCase.module) await useModule(testCase.module)

  const map = new ApexMaps(el, testCase.options)
  await map.render()
  if (testCase.then) await map.updateOptions(testCase.then)

  // Wait for arrival when a watermark is expected; wait out the deadline when it
  // is not, because nothing signals that something never happened.
  await settle(testCase.watermark ? () => el.querySelector(WATERMARK) !== null : undefined)
  const marked = el.querySelector(WATERMARK) !== null

  map.destroy()
  el.remove()
  ApexMaps.setLicense('')
  return marked
}

async function runQuietly(testCase) {
  const captured = captureConsole()
  try {
    return { marked: await run(testCase), logs: captured.lines }
  } finally {
    captured.restore()
  }
}

// --- report -------------------------------------------------------------------

let failed = false
const rows = []

for (const testCase of CASES) {
  if (testCase.skip) {
    rows.push({ name: testCase.name, status: 'skip', detail: testCase.skip })
    continue
  }
  const { marked, logs } = await runQuietly(testCase)
  const ok = marked === testCase.watermark
  if (!ok) failed = true
  rows.push({
    name: testCase.name,
    status: ok ? 'ok' : 'FAIL',
    detail: ok
      ? `watermark ${marked ? 'present' : 'absent'}, as expected`
      : `expected watermark ${testCase.watermark ? 'present' : 'absent'}, got ${marked ? 'present' : 'absent'}`,
    logs: ok ? [] : logs,
  })
}

const width = Math.max(...rows.map((r) => r.name.length))
console.log(`\n  ${bundlePath.replace(ROOT + '/', '')}\n`)
for (const row of rows) {
  console.log(`  ${row.name.padEnd(width)}  ${row.status.padEnd(5)}  ${row.detail}`)
  for (const line of row.logs ?? []) console.log(`  ${' '.repeat(width)}         ${line}`)
}
console.log('')

const notice = checkNotice()
const noticeWidth = Math.max(...notice.rows.map((r) => r.name.length))
console.log('  keyless notice, built bundles in a fresh page each\n')
for (const row of notice.rows) {
  console.log(`  ${row.name.padEnd(noticeWidth)}  ${row.status.padEnd(5)}  ${row.detail}`)
}
console.log('')

if (failed) {
  console.error('  The shipped bundle does not enforce the licence as configured.\n')
}
if (notice.bad) {
  console.error('  The shipped bundle does not log the keyless notice as configured.\n')
}
if (failed || notice.bad) process.exit(1)
