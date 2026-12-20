// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { keylessNoticeText, LicenseManager, parseReleaseDate } from 'apex-commons'
import ApexMaps from '../src/ApexMaps'
import { RELEASE } from '../src/release.generated'

/**
 * The keyless notice (1.6): one console line per page when a production page
 * renders a map with no licence key, telling it what the next major changes.
 * No visual change in this release; the badge itself arrives in 2.0, and its
 * cases will join these.
 *
 * The page's host decides whether the line is due, so each case points jsdom at
 * the URL it needs (the suite default, localhost:3000, is a development host).
 * The notice dedupes through a page-wide slot on `globalThis`, cleared before
 * every case so each one starts as a fresh page.
 */

const PRODUCTION = 'https://maps.example.com/'
const SLOT = '__apex_notice_v1__'
const LINE = keylessNoticeText(RELEASE)
const WATERMARK = '[data-apexcharts-watermark]'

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

declare const jsdom: { reconfigure(options: { url: string }): void }

function goTo(url: string) {
  jsdom.reconfigure({ url })
}

function makeHost() {
  const host = document.createElement('div')
  Object.defineProperty(host, 'clientWidth', { value: 800, configurable: true })
  Object.defineProperty(host, 'clientHeight', { value: 400, configurable: true })
  document.body.appendChild(host)
  return host
}

/** `premium` adds `chart.context: 'story'`, a premium feature, so keyless it carries the watermark. */
function makeMap(el: HTMLElement, premium = false) {
  return new ApexMaps(el, {
    geo: { map: BOX as never },
    series: [{ type: 'choropleth', data: [{ key: 'AAA', value: 1 }] }],
    ...(premium ? { chart: { context: 'story' } } : {}),
  } as never)
}

describe('RELEASE', () => {
  it('is this package, at its version and release date, without the badge', () => {
    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), 'package.json'), 'utf8'))
    expect(RELEASE.product).toBe('apexmaps')
    expect(RELEASE.version).toBe(pkg.version)
    expect(RELEASE.date).toBe(pkg.releaseDate)
    expect(parseReleaseDate(RELEASE.date)).toBe(RELEASE.date)
    // The badge starts at 2.0.0; every 1.x release only logs.
    expect(RELEASE.badge).toBe(Number(pkg.version.split('.')[0]) >= 2)
    expect(ApexMaps.version).toBe(RELEASE.version)
  })
})

describe('keyless notice', () => {
  let hosts: HTMLElement[]
  let maps: ApexMaps[]
  let warn: ReturnType<typeof vi.spyOn>

  const notices = () => warn.mock.calls.filter((args) => args.join(' ') === LINE).length

  async function render(premium = false) {
    const el = makeHost()
    hosts.push(el)
    const map = makeMap(el, premium)
    maps.push(map)
    await map.render()
    return { el, map }
  }

  beforeEach(() => {
    hosts = []
    maps = []
    delete (globalThis as Record<string, unknown>)[SLOT]
    LicenseManager.setLicense('')
    goTo(PRODUCTION)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    for (const map of maps) map.destroy()
    for (const el of hosts) el.remove()
    vi.useRealTimers()
    warn.mockRestore()
    LicenseManager.setLicense('')
    delete (globalThis as Record<string, unknown>)[SLOT]
    goTo('http://localhost:3000/')
  })

  it('names this release and where the free key is', () => {
    expect(LINE).toContain(`ApexMaps ${RELEASE.version} has no license key`)
    expect(LINE).toContain('https://apexcharts.com/community-key/')
  })

  it('warns once, 2 seconds after the first keyless render on a production host', async () => {
    await render()
    vi.advanceTimersByTime(1999)
    expect(notices()).toBe(0)
    vi.advanceTimersByTime(1)
    expect(notices()).toBe(1)

    // A second map, and a re-render of the first, say nothing more on this page.
    await render()
    await maps[0].updateOptions({ chart: { context: 'dashboard' } } as never)
    vi.advanceTimersByTime(10_000)
    expect(notices()).toBe(1)
  })

  it('is silent on a development host', async () => {
    goTo('http://localhost/')
    await render()
    vi.advanceTimersByTime(10_000)
    expect(notices()).toBe(0)
  })

  it('is silent with a key set, valid or not', async () => {
    ApexMaps.setLicense('APEX-not-a-real-key')
    await render()
    vi.advanceTimersByTime(10_000)
    expect(notices()).toBe(0)
  })

  it('is silent when the key arrives within the 2 seconds', async () => {
    await render()
    vi.advanceTimersByTime(1000)
    ApexMaps.setLicense('APEX-not-a-real-key')
    vi.advanceTimersByTime(10_000)
    expect(notices()).toBe(0)
  })

  it('is silent while the premium trial watermark shows', async () => {
    const { el } = await render(true)
    // The predicate and the painted mark agree: the map does carry it.
    expect(el.querySelector(WATERMARK)).not.toBeNull()
    vi.advanceTimersByTime(10_000)
    expect(notices()).toBe(0)
  })

  it('is silent while another map on the page shows the watermark', async () => {
    // The free map's render owns the page's check; the premium map renders after.
    await render()
    const { el } = await render(true)
    expect(el.querySelector(WATERMARK)).not.toBeNull()
    vi.advanceTimersByTime(10_000)
    expect(notices()).toBe(0)
  })

  it('warns once a premium map drops its premium feature and with it the watermark', async () => {
    const { el, map } = await render(true)
    vi.advanceTimersByTime(10_000)
    expect(notices()).toBe(0)

    // The check found the watermark and freed the slot, so the next map's render
    // re-checks, and the page is now keyless with no mark at all.
    await map.updateOptions({ chart: { context: 'dashboard' } } as never)
    expect(el.querySelector(WATERMARK)).toBeNull()
    await render()
    vi.advanceTimersByTime(2000)
    expect(notices()).toBe(1)
  })

  it('is silent while a premium map is still loading its geometry at the check', async () => {
    // The free map's render schedules the check; the premium map's geometry
    // arrives only after it. Its options already say it will carry the mark.
    let release: (data: unknown) => void = () => {}
    ApexMaps.registerMap(
      'test/slow-box',
      () => new Promise((resolve) => (release = resolve)) as never,
    )
    await render()
    const el = makeHost()
    hosts.push(el)
    const slow = new ApexMaps(el, {
      geo: { map: 'test/slow-box' },
      series: [{ type: 'choropleth', data: [{ key: 'AAA', value: 1 }] }],
      chart: { context: 'story' },
    } as never)
    maps.push(slow)
    const rendering = slow.render()
    vi.advanceTimersByTime(2000)
    expect(notices()).toBe(0)

    release(BOX)
    await rendering
    expect(el.querySelector(WATERMARK)).not.toBeNull()
    vi.advanceTimersByTime(10_000)
    expect(notices()).toBe(0)
  })

  it('warns when a premium map whose geometry failed to load is the only candidate', async () => {
    // A map that never draws never shows the watermark, so it cannot stand in for the line.
    let fail: (error: Error) => void = () => {}
    ApexMaps.registerMap(
      'test/broken-box',
      () => new Promise((_, reject) => (fail = reject)) as never,
    )
    await render()
    const el = makeHost()
    hosts.push(el)
    const broken = new ApexMaps(el, {
      geo: { map: 'test/broken-box' },
      series: [{ type: 'choropleth', data: [{ key: 'AAA', value: 1 }] }],
      chart: { context: 'story' },
    } as never)
    maps.push(broken)
    const rendering = broken.render().catch(() => {})
    fail(new Error('offline'))
    await rendering
    vi.advanceTimersByTime(2000)
    expect(notices()).toBe(1)
  })

  it('warns when the map with the watermark is destroyed before the check', async () => {
    // The free map's render schedules the check; the premium map's watermark
    // would keep it quiet, but a destroyed map shows none and must not.
    await render()
    const { map } = await render(true)
    map.destroy()
    vi.advanceTimersByTime(2000)
    expect(notices()).toBe(1)
  })
})
