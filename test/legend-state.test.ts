// @vitest-environment jsdom
/**
 * What the legend shows against what the map does, across updates.
 *
 * The legend outlives every rebuild of the series: `updateSeries` on a polling
 * dashboard, `updateOptions`, a responsive rule. So anything it holds (which
 * classes the reader switched off, whether it is on screen at all) has to be
 * carried onto the series built after it, or taken off the page when the
 * options say so. Both used to drift: the map repainted classes the legend
 * still called hidden, and a legend hidden by an update stayed on screen.
 *
 * The last block is about the gradient bar's width, which is layout and so
 * cannot be measured here: it pins the class and the rule that hold the bar
 * open, and `e2e/legend-gradient.spec.pw.mjs` measures it in a browser.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ApexMaps from '../src/ApexMaps'
import type { ApexMapsOptions } from '../src/types'

const square = (name: string, x: number, y = 0) => ({
  type: 'Feature',
  properties: { name },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [x, y],
        [x, y + 10],
        [x + 10, y + 10],
        [x + 10, y],
        [x, y],
      ],
    ],
  },
})

const GEO = {
  type: 'FeatureCollection',
  features: [square('A', -30), square('B', -10), square('C', 10), square('D', -10, -25)],
}

const rows = (a: number) => [
  { name: 'A', value: a },
  { name: 'B', value: 20 },
  { name: 'C', value: 30 },
  { name: 'D', value: 40 },
]

let el: HTMLElement
let map: ApexMaps | null = null

beforeEach(() => {
  el = document.createElement('div')
  document.body.appendChild(el)
  vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(0), 0)) as unknown as typeof requestAnimationFrame)
  vi.stubGlobal('cancelAnimationFrame', ((id: number) =>
    clearTimeout(id)) as unknown as typeof cancelAnimationFrame)
})

afterEach(() => {
  map?.destroy()
  map = null
  el.remove()
  vi.unstubAllGlobals()
})

async function render(options: ApexMapsOptions = {}): Promise<ApexMaps> {
  map = new ApexMaps(el, {
    chart: { width: 800, height: 400, animations: { enabled: false } },
    geo: { map: GEO as never, projection: 'mercator' },
    debug: { enabled: false },
    series: [{ name: 'Index', joinBy: 'name', data: rows(10) }],
    ...options,
  })
  await map.render()
  return map
}

const items = () => [...el.querySelectorAll<HTMLElement>('.apexmaps-legend-item')]
const fillOf = (key: string) =>
  el.querySelector(`path.apexmaps-feature[data-key="${key}"]`)!.getAttribute('fill')
const mutedOf = (m: ApexMaps, index = 0) => [
  ...((m.series[index] as { mutedClasses?: Set<number> }).mutedClasses ?? []),
]

describe('legend muting across a series rebuild', () => {
  it('keeps a muted class muted on the map after updateSeries, and the next click shows it', async () => {
    const m = await render()
    const shown = fillOf('A')
    items()[0].click()
    const hidden = fillOf('A')
    expect(hidden).not.toBe(shown)

    // Still class 0 after the update, so still switched off.
    m.updateSeries([{ name: 'Index', joinBy: 'name', data: rows(11) }])
    expect(items()[0].getAttribute('aria-pressed')).toBe('false')
    expect(mutedOf(m)).toEqual([0])
    expect(fillOf('A')).toBe(hidden)

    items()[0].click()
    expect(items()[0].getAttribute('aria-pressed')).toBe('true')
    expect(mutedOf(m)).toEqual([])
    expect(fillOf('A')).not.toBe(hidden)
  })

  it('keeps it through updateOptions as well', async () => {
    const m = await render()
    items()[0].click()
    const hidden = fillOf('A')

    await m.updateOptions({ legend: { position: 'top' } })
    expect(items()[0].getAttribute('aria-pressed')).toBe('false')
    expect(fillOf('A')).toBe(hidden)

    items()[0].click()
    expect(fillOf('A')).not.toBe(hidden)
    expect(items()[0].getAttribute('aria-pressed')).toBe('true')
  })

  it('keeps a colour-scaled bubble class hidden after updateSeries', async () => {
    const bubbles = (value: number) => [
      {
        type: 'bubble' as const,
        colorScale: { type: 'quantize' as const, classes: 2 },
        data: [
          { id: 'low', lon: -25, lat: 5, value, color: 1 },
          { id: 'high', lon: 15, lat: 5, value: 20, color: 10 },
        ],
        colorField: 'color',
      },
    ]
    const m = await render({ series: bubbles(10) as never })
    const button = () => el.querySelector<HTMLElement>('button.apexmaps-legend-item')!
    const low = () => el.querySelector('circle.apexmaps-bubble[data-key="low"]')
    expect(low()).not.toBe(null)

    button().click()
    expect(low()).toBe(null)

    m.updateSeries(bubbles(12) as never)
    expect(button().getAttribute('aria-pressed')).toBe('false')
    expect(low()).toBe(null)

    button().click()
    expect(low()).not.toBe(null)
  })

  it('keeps a hexbin class hidden after updateSeries, before the new lattice has a scale', async () => {
    const points = (n: number) => {
      const out: { lon: number; lat: number }[] = []
      for (let i = 0; i < n; i++) out.push({ lon: -25 + (i % 40), lat: 2 + ((i * 7) % 6) })
      // A dense corner, so the cells span several classes.
      for (let i = 0; i < n; i++) out.push({ lon: 12, lat: 5 })
      return out
    }
    const hexbin = (n: number) => [
      {
        type: 'hexbin' as const,
        radius: 10,
        scale: { type: 'quantize' as const, classes: 3 },
        data: points(n),
      },
    ]
    const m = await render({ series: hexbin(200) as never })
    const bins = () => el.querySelectorAll('path.apexmaps-bin').length
    const all = bins()
    items()[0].click()
    const fewer = bins()
    expect(fewer).toBeLessThan(all)

    m.updateSeries(hexbin(201) as never)
    expect(items()[0].getAttribute('aria-pressed')).toBe('false')
    expect(bins()).toBeLessThan(all)
  })

  it('forgets the muted classes of a series that changed kind', async () => {
    const m = await render()
    items()[0].click()
    expect(m.legend!.muted.get(0)?.has(0)).toBe(true)

    m.updateSeries([
      {
        type: 'marker',
        colorBy: 'kind',
        data: [
          { id: 'x', lon: -25, lat: 5, kind: 'a' },
          { id: 'y', lon: 15, lat: 5, kind: 'b' },
        ],
      },
    ])
    expect(m.legend!.muted.get(0)?.size ?? 0).toBe(0)
    expect(el.querySelectorAll('g.apexmaps-mark')).toHaveLength(2)
  })

  /**
   * Categories take their class index from the order they first appear in the
   * data, so a poll that returns the same rows in another order renumbers them.
   * Restored by index, the mute moved onto a category the reader never touched:
   * the map hid 'cafe' and showed the 'bank' they had switched off.
   */
  it('keeps a marker category muted by name when the rows come back reordered', async () => {
    const shops = [
      { id: 's', lon: -25, lat: 5, kind: 'shop' },
      { id: 'c', lon: -5, lat: 5, kind: 'cafe' },
      { id: 'b', lon: 15, lat: 5, kind: 'bank' },
    ]
    const markers = (data: typeof shops) => [{ type: 'marker' as const, colorBy: 'kind', data }]
    const m = await render({ series: markers(shops) as never })
    const pressed = () =>
      Object.fromEntries(items().map((i) => [i.textContent, i.getAttribute('aria-pressed')]))
    const shown = () =>
      [...el.querySelectorAll('g.apexmaps-mark')].map((g) => g.getAttribute('data-key')).sort()

    items()[2].click()
    expect(pressed()).toEqual({ shop: 'true', cafe: 'true', bank: 'false' })
    expect(shown()).toEqual(['c', 's'])

    m.updateSeries(markers([shops[2], shops[0], shops[1]]) as never)
    expect(pressed()).toEqual({ bank: 'false', shop: 'true', cafe: 'true' })
    expect([...(m.series[0] as { mutedCategories: Set<string> }).mutedCategories]).toEqual(['bank'])
    expect(shown()).toEqual(['c', 's'])
  })

  /** An ordinal choropleth numbers its categories in map order, so a flip renumbers them. */
  it('keeps an ordinal choropleth category muted by name when the categories renumber', async () => {
    const parties = (winners: Record<string, string>) => [
      {
        name: 'Winner',
        joinBy: 'name',
        scale: { type: 'ordinal' as const },
        data: Object.entries(winners).map(([name, value]) => ({ name, value })),
      },
    ]
    const m = await render({ series: parties({ A: 'red', B: 'blue', C: 'green' }) as never })
    const muted = () =>
      items()
        .filter((i) => i.getAttribute('aria-pressed') === 'false')
        .map((i) => i.textContent)
    items()
      .find((i) => i.textContent === 'blue')!
      .click()
    const hidden = fillOf('B')

    // A flips to blue, so blue is now the first category and red is gone.
    m.updateSeries(parties({ A: 'blue', B: 'blue', C: 'green' }) as never)
    expect(muted()).toEqual(['blue'])
    expect(fillOf('A')).toBe(hidden)
    expect(fillOf('B')).toBe(hidden)
    expect(fillOf('C')).not.toBe(hidden)
  })

  /**
   * An arc and a line are both drawn as paths, so comparing the kind let an
   * arc's muted classes land on the line that replaced it, whose scale they say
   * nothing about.
   */
  it('forgets the muted classes of an arc replaced by a line', async () => {
    const colorScale = { type: 'quantize' as const, classes: 2 }
    const m = await render({
      series: [
        {
          type: 'arc',
          colorScale,
          data: [
            { id: 'r1', from: [-25, 5], to: [15, 5], value: 1 },
            { id: 'r2', from: [-25, 2], to: [15, 8], value: 10 },
          ],
        },
      ] as never,
    })
    items()[0].click()
    expect(m.legend!.muted.get(0)?.has(0)).toBe(true)

    m.updateSeries([
      {
        type: 'line',
        colorScale,
        data: [
          {
            id: 'l1',
            path: [
              [-25, 5],
              [15, 5],
            ],
            value: 1,
          },
          {
            id: 'l2',
            path: [
              [-25, 2],
              [15, 8],
            ],
            value: 10,
          },
        ],
      },
    ] as never)
    expect(m.series[0].type).toBe('line')
    expect(mutedOf(m)).toEqual([])
    expect(m.legend!.muted.get(0)?.size ?? 0).toBe(0)
  })
})

describe('legend.show turned off after the first render', () => {
  it('takes the legend off the page, and brings it back with its state', async () => {
    const m = await render()
    const count = items().length
    expect(count).toBeGreaterThan(0)
    items()[0].click()

    await m.updateOptions({ legend: { show: false } })
    expect(el.querySelector('.apexmaps-legend')).toBe(null)
    expect([...el.classList].some((c) => c.startsWith('apexmaps--legend-'))).toBe(false)

    await m.updateOptions({ legend: { show: true } })
    expect(items()).toHaveLength(count)
    expect(items()[0].getAttribute('aria-pressed')).toBe('false')
  })

  it('takes it off when a responsive rule hides it', async () => {
    const m = await render({
      chart: { width: 900, height: 400, animations: { enabled: false } },
      responsive: [{ breakpoint: 600, options: { legend: { show: false } } }],
    })
    expect(el.querySelector('.apexmaps-legend')).not.toBe(null)

    await m.updateOptions({ chart: { width: 400 } })
    expect(el.querySelector('.apexmaps-legend')).toBe(null)
  })
})

/**
 * A class muted and then hidden with its legend left grey regions with nothing
 * on screen to explain them or switch them back on. The mutes are paused: the
 * map shows every class while the legend is away, and the legend keeps what
 * the reader chose, so the same classes go grey again when it returns.
 */
describe('muted classes while the legend is hidden', () => {
  it('shows a muted class while the legend is hidden, and mutes it again when it returns', async () => {
    const m = await render()
    const shown = fillOf('A')
    items()[0].click()
    const hidden = fillOf('A')

    await m.updateOptions({ legend: { show: false } })
    expect(fillOf('A')).toBe(shown)
    expect(mutedOf(m)).toEqual([])
    expect(m.legend!.muted.get(0)?.has(0)).toBe(true)

    await m.updateOptions({ legend: { show: true } })
    expect(fillOf('A')).toBe(hidden)
    expect(mutedOf(m)).toEqual([0])
    expect(items()[0].getAttribute('aria-pressed')).toBe('false')

    // The button and the map still agree, so the next click shows it.
    items()[0].click()
    expect(fillOf('A')).toBe(shown)
    expect(items()[0].getAttribute('aria-pressed')).toBe('true')
  })

  it('keeps the pause through new data, and restores the mute on the rebuilt series', async () => {
    const m = await render()
    const shown = fillOf('A')
    items()[0].click()
    const hidden = fillOf('A')
    await m.updateOptions({ legend: { show: false } })

    m.updateSeries([{ name: 'Index', joinBy: 'name', data: rows(11) }])
    expect(fillOf('A')).toBe(shown)
    expect(mutedOf(m)).toEqual([])

    await m.updateOptions({ legend: { show: true } })
    expect(fillOf('A')).toBe(hidden)
    expect(mutedOf(m)).toEqual([0])
  })

  it('pauses a marker category hidden by a responsive rule, and brings it back on a wider screen', async () => {
    const shops = [
      { id: 's', lon: -25, lat: 5, kind: 'shop' },
      { id: 'b', lon: 15, lat: 5, kind: 'bank' },
    ]
    const m = await render({
      chart: { width: 900, height: 400, animations: { enabled: false } },
      responsive: [{ breakpoint: 600, options: { legend: { show: false } } }],
      series: [{ type: 'marker', colorBy: 'kind', data: shops }] as never,
    })
    const shown = () =>
      [...el.querySelectorAll('g.apexmaps-mark')].map((g) => g.getAttribute('data-key')).sort()
    items()
      .find((i) => i.textContent === 'bank')!
      .click()
    expect(shown()).toEqual(['s'])

    await m.updateOptions({ chart: { width: 400 } })
    expect(el.querySelector('.apexmaps-legend')).toBe(null)
    expect(shown()).toEqual(['b', 's'])

    await m.updateOptions({ chart: { width: 900 } })
    expect(shown()).toEqual(['s'])
    expect(
      items()
        .find((i) => i.textContent === 'bank')!
        .getAttribute('aria-pressed'),
    ).toBe('false')
  })

  it('draws every hexbin cell while the legend is hidden', async () => {
    const points: { lon: number; lat: number }[] = []
    for (let i = 0; i < 200; i++) points.push({ lon: -25 + (i % 40), lat: 2 + ((i * 7) % 6) })
    for (let i = 0; i < 200; i++) points.push({ lon: 12, lat: 5 })
    const m = await render({
      series: [
        { type: 'hexbin', radius: 10, scale: { type: 'quantize', classes: 3 }, data: points },
      ] as never,
    })
    const bins = () => el.querySelectorAll('path.apexmaps-bin').length
    const all = bins()
    items()[0].click()
    const fewer = bins()
    expect(fewer).toBeLessThan(all)

    await m.updateOptions({ legend: { show: false } })
    expect(bins()).toBe(all)

    await m.updateOptions({ legend: { show: true } })
    expect(bins()).toBe(fewer)
  })

  it('starts with every class showing when the legend is hidden from the first render', async () => {
    const m = await render({ legend: { show: false } })
    const shown = fillOf('A')
    await m.updateOptions({ legend: { show: true } })
    expect(fillOf('A')).toBe(shown)
    expect(items()[0].getAttribute('aria-pressed')).toBe('true')
  })
})

describe('the gradient bar under a centred legend', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/ApexMaps.css'), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  )
  const rule = (selector: string) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return css.match(new RegExp(`(?:^|})\\s*${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? null
  }

  it('marks the section that holds a bar, and only that one', async () => {
    await render({ legend: { style: 'gradient' } })
    expect(el.querySelectorAll('.apexmaps-legend-section--gradient')).toHaveLength(1)
    map!.destroy()
    map = null
    await render({ legend: { style: 'classes' } })
    expect(el.querySelector('.apexmaps-legend-section--gradient')).toBe(null)
  })

  it('holds that section open against the legend, not against its own content', () => {
    // A percentage of the section itself resolves against the title's width in
    // a shrink-to-fit legend, which is what collapsed the bar.
    expect(rule('.apexmaps-legend-section--gradient')).toMatch(/min-width:\s*min\(320px,\s*100%\)/)
    expect(rule('.apexmaps-legend--vertical .apexmaps-legend-section--gradient')).toMatch(
      /min-width:\s*0/,
    )
  })
})
