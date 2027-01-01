// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import ApexMaps from '../src/ApexMaps'

/**
 * Accessibility on a map whose data is points or routes.
 *
 * A bubble, marker or arc map with default settings used to call itself a
 * "Choropleth map of N areas", counting the basemap polygons drawn under the
 * data, and the arrow keys walked those polygons and never reached a bubble,
 * marker or route. The data a sighted reader came for was out of reach by
 * keyboard and missing from the description. These pin a description written
 * from the series actually drawn, and keyboard stops for its items.
 */

const ROW = {
  type: 'FeatureCollection',
  features: [box('AAA', 'Alpha', -30), box('BBB', 'Bravo', -10), box('CCC', 'Charlie', 10)],
}

function box(key: string, name: string, lon: number) {
  return {
    type: 'Feature',
    properties: { iso_a3: key, name },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [lon, 0],
          [lon + 8, 0],
          [lon + 8, 8],
          [lon, 8],
          [lon, 0],
        ],
      ],
    },
  }
}

/** Left to right, one per box, so reading order is Lima, Paris, Tokyo. */
const CITIES = [
  { name: 'Tokyo', lon: 14, lat: 4, value: 37 },
  { name: 'Lima', lon: -26, lat: 4, value: 11 },
  { name: 'Paris', lon: -6, lat: 4, value: 12 },
]

let el: HTMLElement
let map: any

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

async function render(options: Record<string, unknown>) {
  map = new ApexMaps(el, {
    chart: { width: 400, height: 300, animations: { enabled: false } },
    debug: { enabled: false },
    geo: { map: ROW, projection: 'equirectangular' },
    ...options,
  } as never)
  await map.render()
  return map
}

const svg = () => el.querySelector('svg.apexmaps-svg') as SVGSVGElement
const label = () => svg().getAttribute('aria-label') ?? ''
const desc = () => svg().querySelector('desc')?.textContent ?? ''
const live = () => (el.querySelector('[aria-live="polite"]') as HTMLElement).textContent
const press = (key: string) =>
  svg().dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true }))

describe('a bubble-only map', () => {
  beforeEach(async () => {
    await render({ series: [{ type: 'bubble', name: 'Population', data: CITIES }] })
  })

  it('describes the bubbles, not the basemap under them', () => {
    expect(label()).not.toMatch(/choropleth/i)
    expect(label()).toBe('Bubble map of 3 points')
    expect(desc()).toContain('Showing Population')
    expect(desc()).toContain('Values range from 11 to 37')
    expect(desc()).toContain('Highest: Tokyo at 37, Paris at 12, Lima at 11')
  })

  it('walks the bubbles with the arrow keys, in reading order', () => {
    press('ArrowRight')
    expect(live()).toBe('Lima, Population 11')
    press('ArrowRight')
    expect(live()).toBe('Paris, Population 12')
    press('End')
    expect(live()).toBe('Tokyo, Population 37')
    // Only the three bubbles: the basemap is substrate, not stops.
    press('ArrowRight')
    expect(live()).toBe('Lima, Population 11')
  })

  it('shows the focused bubble the way hovering it does', () => {
    press('ArrowRight')
    const tooltip = el.querySelector('.apexmaps-tooltip') as HTMLElement
    expect(tooltip.style.display).toBe('block')
    expect(tooltip.textContent).toContain('Lima')
  })

  it('selects the focused bubble on Enter, as a click does', () => {
    const clicks: string[] = []
    map.on('markClick', (p: { name: string }) => clicks.push(p.name))
    press('ArrowRight')
    press('Enter')
    const lima = map.series[0].items.find((i: { name: string }) => i.name === 'Lima')
    expect(map.selection.has(lima.key)).toBe(true)
    expect(clicks).toEqual(['Lima'])
  })
})

describe('other point and route maps', () => {
  it('a marker map names its markers and reaches them', async () => {
    await render({ series: [{ type: 'marker', name: 'Offices', data: CITIES }] })
    expect(label()).toBe('Marker map of 3 points')
    press('ArrowRight')
    expect(live()).toMatch(/^Lima/)
  })

  it('does not report markers that carry no value by design as missing data', async () => {
    await render({
      series: [
        {
          type: 'marker',
          name: 'Offices',
          data: CITIES.map(({ name, lon, lat }) => ({ name, lon, lat })),
        },
      ],
    })
    expect(desc()).toBe('Marker map of 3 points. Showing Offices.')
    press('ArrowRight')
    expect(live()).toBe('Lima')
  })

  it('an arc map counts routes and reaches them', async () => {
    await render({
      series: [
        {
          type: 'arc',
          name: 'Flights',
          data: [
            { name: 'LIM-PAR', from: [-26, 4], to: [-6, 4], value: 5 },
            { name: 'PAR-TYO', from: [-6, 4], to: [14, 4], value: 9 },
          ],
        },
      ],
    })
    expect(label()).toBe('Arc map of 2 routes')
    press('ArrowRight')
    expect(live()).toBe('LIM-PAR, 5')
    press('ArrowRight')
    expect(live()).toBe('PAR-TYO, 9')
  })
})

describe('a choropleth with bubbles over it', () => {
  it('keeps describing the choropleth, and puts the bubbles after its regions', async () => {
    await render({
      series: [
        {
          type: 'choropleth',
          name: 'Index',
          data: [
            { key: 'AAA', value: 1 },
            { key: 'BBB', value: 2 },
            { key: 'CCC', value: 3 },
          ],
        },
        { type: 'bubble', name: 'Population', data: CITIES },
      ],
    })
    expect(label()).toMatch(/^Choropleth map of 3 areas/)
    press('ArrowRight')
    expect(live()).toMatch(/^Alpha/)
    press('End')
    expect(live()).toBe('Tokyo, Population 37')
  })

  it('keeps the bubbles reachable when the regions are over the keyboard limit', async () => {
    await render({
      // Three regions are over the limit; Tokyo and Lima are not.
      a11y: { keyboardFeatureLimit: 2 },
      series: [
        { type: 'choropleth', data: [{ key: 'AAA', value: 1 }] },
        { type: 'bubble', name: 'Population', data: CITIES.slice(0, 2) },
      ],
    })
    press('ArrowRight')
    expect(live()).toBe('Lima, Population 11')
  })
})
