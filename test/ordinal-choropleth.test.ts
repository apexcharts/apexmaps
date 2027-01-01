// @vitest-environment jsdom
/**
 * A region map coloured by category: `scale: { type: 'ordinal' }` on a
 * choropleth or pixel series, with category names as the values.
 *
 * Every value used to go through the numeric reader, which turns anything that
 * is not a number into no-data. An election map with winners 'red', 'blue' and
 * 'green' therefore drew every area in the no-data grey, its legend read only
 * "No data", and nothing warned. Numeric codes worked, which is why the one
 * ordinal region test (0 and 1 as values) never noticed.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import ApexMaps from '../src/ApexMaps'
import type { ChoroplethSeries } from '../src/series/Choropleth'
import type { ApexMapsOptions } from '../src/types'

const box = (name: string, x: number) => ({
  type: 'Feature',
  properties: { name },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [x, -20],
        [x, 20],
        [x + 20, 20],
        [x + 20, -20],
        [x, -20],
      ],
    ],
  },
})

const GEO = {
  type: 'FeatureCollection',
  features: [box('A', -80), box('B', -50), box('C', -20), box('D', 10), box('E', 40)],
}

/** E has no row, so the no-data swatch still shows beside the categories. */
const DATA = [
  { name: 'A', value: 'red' },
  { name: 'B', value: 'blue' },
  { name: 'C', value: 'red' },
  { name: 'D', value: 'green' },
]

const PALETTE = ['#d62728', '#1f77b4', '#2ca02c']

let el: HTMLElement
let map: ApexMaps | null

beforeEach(() => {
  el = document.createElement('div')
  document.body.appendChild(el)
  vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(0), 0)) as unknown as typeof requestAnimationFrame)
  vi.stubGlobal('cancelAnimationFrame', ((id: number) =>
    clearTimeout(id)) as unknown as typeof cancelAnimationFrame)
})

afterEach(() => {
  map?.destroy?.()
  map = null
  el.remove()
  vi.unstubAllGlobals()
})

async function render(series: Record<string, unknown> = {}, options: ApexMapsOptions = {}) {
  map = new ApexMaps(el, {
    chart: { width: 800, height: 400, animations: { enabled: false } },
    geo: { map: GEO, projection: 'equirectangular' },
    legend: { show: true },
    series: [
      {
        name: 'Winner',
        data: DATA,
        joinBy: 'name',
        scale: { type: 'ordinal', palette: PALETTE },
        ...series,
      },
    ] as never,
    ...options,
  })
  await map.render()
  return map
}

const fillOf = (key: string) =>
  el.querySelector(`path.apexmaps-feature[data-key="${key}"]`)?.getAttribute('fill')
const legendLabels = () =>
  [...el.querySelectorAll('.apexmaps-legend-label')].map((n) => n.textContent)
const swatches = () => [...el.querySelectorAll<HTMLButtonElement>('button.apexmaps-legend-item')]

describe('an ordinal choropleth with category names', () => {
  it('colours each category and lists them in the legend', async () => {
    const m = await render()
    expect(fillOf('A')).toBe(PALETTE[0])
    expect(fillOf('B')).toBe(PALETTE[1])
    expect(fillOf('C')).toBe(PALETTE[0])
    expect(fillOf('D')).toBe(PALETTE[2])
    const series = m.series[0] as ChoroplethSeries
    expect(fillOf('E')).toBe(series.scale.nullColor)
    expect(legendLabels()).toEqual(['red', 'blue', 'green', 'No data'])
    expect(series.scale.counts).toEqual([2, 1, 1])
    expect(m.warnings).toEqual([])
  })

  it('keeps numeric codes working as before', async () => {
    await render({ data: DATA.map((d, i) => ({ ...d, value: [1, 2, 1, 3][i] })) })
    expect(fillOf('A')).toBe(PALETTE[0])
    expect(fillOf('C')).toBe(PALETTE[0])
    expect(fillOf('D')).toBe(PALETTE[2])
    expect(legendLabels()).toEqual(['1', '2', '3', 'No data'])
  })

  it('mutes only the category whose legend entry is switched off', async () => {
    const m = await render()
    const nullColor = (m.series[0] as ChoroplethSeries).scale.nullColor
    swatches()[1].click()
    expect(fillOf('B')).toBe(nullColor)
    expect(fillOf('A')).toBe(PALETTE[0])
    expect(fillOf('C')).toBe(PALETTE[0])
    expect(fillOf('D')).toBe(PALETTE[2])
    swatches()[1].click()
    expect(fillOf('B')).toBe(PALETTE[1])
  })

  it('names the category in the tooltip and the keyboard announcement', async () => {
    const m = await render()
    const series = m.series[0] as ChoroplethSeries
    const feature = m.geo!.features.find((f) => f.name === 'B')!
    expect(series.valueFor(feature)).toBe('blue')
    // The map's spoken format is numeric; a category must not go through it.
    const spoken = series.describe(feature, { name: 'B', format: (v) => v.toFixed(2) })
    expect(spoken).toBe('B, Winner blue')

    const path = el.querySelector('path.apexmaps-feature[data-key="B"]')!
    path.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
    expect(el.querySelector('.apexmaps-tooltip-value')?.textContent).toBe('blue')
  })

  /**
   * One rule for both: a category goes through `tooltip.valueFormatter`, so a
   * page that maps categories to display names gets them shown and spoken, and
   * a formatter written for numbers, which cannot format a category, leaves it
   * as written instead of throwing on hover. The tooltip used to pass the
   * category through and the announcement did not, so a sighted reader saw
   * 'Party B' while a screen reader heard 'blue'.
   */
  it('shows and speaks a category the same way through tooltip.valueFormatter', async () => {
    const names: Record<string, string> = { red: 'Party R', blue: 'Party B', green: 'Party G' }
    const m = await render(
      {},
      { tooltip: { valueFormatter: (v: number) => names[v as unknown as string] ?? String(v) } },
    )
    const a11y = m as unknown as { _describeFeature(f: unknown): string }
    const feature = m.geo!.features.find((f) => f.name === 'B')!
    const path = el.querySelector('path.apexmaps-feature[data-key="B"]')!
    path.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
    expect(el.querySelector('.apexmaps-tooltip-value')?.textContent).toBe('Party B')
    expect(a11y._describeFeature(feature)).toBe('B, Winner Party B')
  })

  it('leaves a category as written when the valueFormatter only formats numbers', async () => {
    for (const valueFormatter of [
      (v: number) => v.toFixed(1),
      new Intl.NumberFormat('en-US').format,
    ]) {
      const m = await render({}, { tooltip: { valueFormatter } })
      const a11y = m as unknown as { _describeFeature(f: unknown): string }
      const feature = m.geo!.features.find((f) => f.name === 'B')!
      const path = el.querySelector('path.apexmaps-feature[data-key="B"]')!
      expect(() =>
        path.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true })),
      ).not.toThrow()
      expect(el.querySelector('.apexmaps-tooltip-value')?.textContent).toBe('blue')
      expect(a11y._describeFeature(feature)).toBe('B, Winner blue')
      m.destroy()
      map = null
    }
  })

  it('gives categories no range and no highest in the description', async () => {
    await render()
    const desc = el.querySelector('svg desc')?.textContent ?? ''
    expect(desc).toContain('Showing Winner')
    expect(desc).not.toMatch(/highest/i)
    // The ordinal domain is category indices, which are not values.
    expect(desc).not.toMatch(/range from/i)
  })

  it('labels areas with their category', async () => {
    await render({}, { dataLabels: { enabled: true, field: 'value', minFeatureArea: 0 } })
    const texts = [...el.querySelectorAll('.apexmaps-labels text, text.apexmaps-label')].map(
      (t) => t.textContent,
    )
    expect(texts).toEqual(expect.arrayContaining(['red', 'blue', 'green']))
  })

  it('warns that normalizeBy does not apply, and keeps the categories', async () => {
    const m = await render({ normalizeBy: 'area' })
    expect(fillOf('B')).toBe(PALETTE[1])
    expect(m.warnings.join(' ')).toContain('normalizeBy')
  })
})

describe('an ordinal pixel series with category names', () => {
  it('colours each category and lists them in the legend', async () => {
    await render({ type: 'pixel' })
    const dot = (key: string) =>
      el.querySelector(`path.apexmaps-pixels[data-key="${key}"]`)?.getAttribute('fill')
    expect(dot('A')).toBe(PALETTE[0])
    expect(dot('B')).toBe(PALETTE[1])
    expect(dot('C')).toBe(PALETTE[0])
    expect(dot('D')).toBe(PALETTE[2])
    expect(legendLabels()).toEqual(['red', 'blue', 'green', 'No data'])
  })
})
