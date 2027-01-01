// @vitest-environment jsdom
/**
 * Which row or feature an element answers for.
 *
 * Every event a reader can raise (hover, tooltip, click, selection) is resolved
 * from the element under the pointer back to its data through two attributes:
 * the key the renderer reuses the element by, and the index the event handlers
 * read. The renderer keeps elements by key across draws, so the index has to
 * be written on every pass: an element reused under the same key after the
 * order of the data changed (a layout toggle, a map switch, a re-sorted bubble
 * series) would otherwise send every event to whichever row now sits at its
 * old position.
 *
 * The second half is about keys themselves. Point rows fall back on their
 * `name` for a key when they have no `id`, and a name is a label rather than an
 * identity: two towns called Springfield are two rows, and the map has to draw
 * both of them.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import ApexMaps from '../src/ApexMaps'
import { _resetRegistry } from '../src/core/MapRegistry'
import {
  setGeoSource,
  DEFAULT_GEO_SOURCE,
  installCatalogue,
  _resetGeoLoads,
} from '../src/core/GeoCatalogue'
import type { ApexMapsOptions, GeoInput } from '../src/types'

const GEO_DIR = resolve(process.cwd(), 'geo')
const hasUsPacks =
  existsSync(resolve(GEO_DIR, 'us-states-hex.json')) &&
  existsSync(resolve(GEO_DIR, 'us-states-10m.json'))

function readPack(file: string): GeoInput {
  return JSON.parse(readFileSync(resolve(GEO_DIR, file), 'utf8')) as GeoInput
}

const square = (name: string, x: number) => ({
  type: 'Feature',
  properties: { name },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [x, 0],
        [x, 10],
        [x + 10, 10],
        [x + 10, 0],
        [x, 0],
      ],
    ],
  },
})

/** The same three keys in two different orders, as two packs of one region often are. */
const FORWARD = {
  type: 'FeatureCollection',
  features: [square('A', -30), square('B', -10), square('C', 10)],
}
const BACKWARD = {
  type: 'FeatureCollection',
  features: [square('C', 10), square('B', -10), square('A', -30)],
}

let hosts: HTMLElement[] = []
let maps: ApexMaps[] = []

function host(): HTMLElement {
  const el = document.createElement('div')
  document.body.appendChild(el)
  hosts.push(el)
  return el
}

async function make(options: ApexMapsOptions): Promise<{ map: ApexMaps; el: HTMLElement }> {
  const el = host()
  const map = new ApexMaps(el, {
    chart: { width: 800, height: 500, animations: { enabled: false } },
    debug: { enabled: false },
    ...options,
  })
  maps.push(map)
  await map.render()
  return { map, el }
}

/** Features whose `data-item` resolves to a feature with a different key. */
function mismatched(map: ApexMaps, el: HTMLElement, selector = '.apexmaps-feature'): string[] {
  const features = map.geo!.features
  const bad: string[] = []
  for (const path of el.querySelectorAll(selector)) {
    const key = path.getAttribute('data-key')
    const item = features[Number(path.getAttribute('data-item'))]
    const index = features[Number(path.getAttribute('data-index'))]
    if (item?.key !== key || index?.key !== key) bad.push(`${key}->${item?.key}`)
  }
  return bad
}

function click(el: Element | null): void {
  el!.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
}

beforeEach(() => {
  installCatalogue()
  setGeoSource((file) => Promise.resolve(readPack(file)))
  vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(0), 0)) as unknown as typeof requestAnimationFrame)
  vi.stubGlobal('cancelAnimationFrame', ((id: number) =>
    clearTimeout(id)) as unknown as typeof cancelAnimationFrame)
})

afterEach(() => {
  for (const map of maps) map.destroy()
  for (const el of hosts) el.remove()
  maps = []
  hosts = []
  setGeoSource(DEFAULT_GEO_SOURCE)
  _resetGeoLoads()
  _resetRegistry()
  installCatalogue()
  vi.unstubAllGlobals()
})

describe('a feature element reused by key after the geometry changed order', () => {
  it('answers for its own feature after a map switch to the same keys in another order', async () => {
    const { map, el } = await make({
      geo: { map: FORWARD as never, projection: 'mercator' },
      interaction: { selection: { enabled: true } },
    })
    const clicks: string[] = []
    map.on('featureClick', (p) => clicks.push(String((p as { key: unknown }).key)))

    await map.updateOptions({ geo: { map: BACKWARD as never } })
    expect(mismatched(map, el)).toEqual([])

    click(el.querySelector('.apexmaps-feature[data-key="A"]'))
    expect(clicks).toEqual(['A'])
    expect([...map.selection]).toEqual(['A'])
  })

  it('answers for its own feature in a pixel series, dots and hit outline alike', async () => {
    const data = [
      { name: 'A', value: 1 },
      { name: 'B', value: 2 },
      { name: 'C', value: 3 },
    ]
    const { map, el } = await make({
      geo: { map: FORWARD as never, projection: 'mercator' },
      series: [{ type: 'pixel', joinBy: 'name', data } as never],
    })
    await map.updateOptions({ geo: { map: BACKWARD as never } })

    expect(el.querySelectorAll('.apexmaps-feature-hit').length).toBe(3)
    expect(mismatched(map, el)).toEqual([])
    expect(mismatched(map, el, '.apexmaps-feature-hit')).toEqual([])
  })

  it('answers for its own world country after switching resolution', async () => {
    const { map, el } = await make({
      geo: { map: readPack('world-countries-110m.json') },
      interaction: { selection: { enabled: true } },
    })
    const clicks: string[] = []
    map.on('featureClick', (p) => clicks.push(String((p as { key: unknown }).key)))

    await map.updateOptions({ geo: { map: readPack('world-countries-50m.json') } })
    expect(mismatched(map, el)).toEqual([])

    click(el.querySelector('.apexmaps-feature[data-key="BRA"]'))
    expect(clicks).toEqual(['BRA'])
  })

  it.skipIf(!hasUsPacks)('answers for its own state across a hex layout toggle', async () => {
    const { map, el } = await make({
      geo: { map: 'us' },
      interaction: { selection: { enabled: true } },
    })
    const clicks: string[] = []
    map.on('featureClick', (p) => clicks.push(String((p as { key: unknown }).key)))

    await map.updateOptions({ geo: { layout: 'hex' } })
    expect(mismatched(map, el)).toEqual([])
    click(el.querySelector('.apexmaps-feature[data-key="TX"]'))
    expect(clicks).toEqual(['TX'])
    expect([...map.selection]).toEqual(['TX'])

    await map.updateOptions({ geo: { layout: null } })
    expect(mismatched(map, el)).toEqual([])
    click(el.querySelector('.apexmaps-feature[data-key="CA"]'))
    expect(clicks).toEqual(['TX', 'CA'])
  })
})

describe('a point element reused by key after its row moved', () => {
  it('answers for its own bubble after an update re-sorts the series by size', async () => {
    const { map, el } = await make({
      geo: { map: FORWARD as never, projection: 'mercator' },
      series: [
        {
          type: 'bubble',
          data: [
            { id: 'small', lon: -25, lat: 5, value: 10 },
            { id: 'large', lon: 15, lat: 5, value: 1000 },
          ],
        },
      ],
    })
    const clicks: string[] = []
    map.on('markClick', (p) => clicks.push(String((p as { key: unknown }).key)))

    // Largest first is the paint order, so swapping the values swaps the rows.
    await map.updateSeries([
      {
        type: 'bubble',
        data: [
          { id: 'small', lon: -25, lat: 5, value: 1000 },
          { id: 'large', lon: 15, lat: 5, value: 10 },
        ],
      },
    ])
    click(el.querySelector('circle.apexmaps-bubble[data-key="small"]'))
    click(el.querySelector('circle.apexmaps-bubble[data-key="large"]'))
    expect(clicks).toEqual(['small', 'large'])
  })

  it('answers for its own arc after an update reorders the rows', async () => {
    const route = (id: string, to: [number, number]) => ({
      id,
      from: [-25, 5] as [number, number],
      to,
      value: 1,
    })
    const { map, el } = await make({
      geo: { map: FORWARD as never, projection: 'mercator' },
      series: [{ type: 'arc', data: [route('east', [15, 5]), route('north', [-5, 8])] }],
    })
    const clicks: string[] = []
    map.on('markClick', (p) => clicks.push(String((p as { key: unknown }).key)))

    await map.updateSeries([
      { type: 'arc', data: [route('north', [-5, 8]), route('east', [15, 5])] },
    ])
    click(el.querySelector('path.apexmaps-arc[data-key="east"]'))
    click(el.querySelector('path.apexmaps-arc-hit[data-key="north"]'))
    expect(clicks).toEqual(['east', 'north'])
  })
})

describe('point rows that share a name', () => {
  const SPRINGFIELDS = [
    { name: 'Springfield', lon: -25, lat: 5, value: 10 },
    { name: 'Springfield', lon: -5, lat: 5, value: 20 },
    { name: 'Springfield', lon: 15, lat: 5, value: 30 },
  ]

  it('draws one marker per row, each answering for its own row', async () => {
    const { map, el } = await make({
      geo: { map: FORWARD as never, projection: 'mercator' },
      series: [{ type: 'marker', data: SPRINGFIELDS }],
    })
    const marks = [...el.querySelectorAll('g.apexmaps-mark')]
    expect(map.series[0].items).toHaveLength(3)
    expect(marks).toHaveLength(3)
    expect(new Set(marks.map((m) => m.getAttribute('data-key'))).size).toBe(3)

    const values: unknown[] = []
    map.on('markClick', (p) => values.push((p as { value: unknown }).value))
    for (const mark of marks) click(mark.querySelector('path'))
    expect(values.sort()).toEqual([10, 20, 30])
  })

  it('draws one bubble per row', async () => {
    const { map, el } = await make({
      geo: { map: FORWARD as never, projection: 'mercator' },
      series: [{ type: 'bubble', data: SPRINGFIELDS }],
    })
    const bubbles = [...el.querySelectorAll('circle.apexmaps-bubble')]
    expect(map.series[0].items).toHaveLength(3)
    expect(bubbles).toHaveLength(3)
    expect(new Set(bubbles.map((b) => b.getAttribute('data-key'))).size).toBe(3)
  })

  it('keeps a unique name as the element key, and gives repeats element keys of their own', async () => {
    const { map } = await make({
      geo: { map: FORWARD as never, projection: 'mercator' },
      series: [
        {
          type: 'marker',
          data: [{ name: 'Shelbyville', lon: -15, lat: 2 }, ...SPRINGFIELDS],
        },
      ],
    })
    const items = map.series[0].items as { key: string; markKey: string }[]
    const markKeys = items.map((i) => i.markKey)
    expect(markKeys[0]).toBe('Shelbyville')
    expect(markKeys[1]).toBe('Springfield')
    expect(new Set(markKeys).size).toBe(markKeys.length)
  })

  it('says so under debug, because a name that repeats is not a stable key', async () => {
    const { map } = await make({
      geo: { map: FORWARD as never, projection: 'mercator' },
      series: [{ type: 'marker', data: SPRINGFIELDS }],
    })
    expect(map.warnings.some((w) => /share an id or name/.test(w))).toBe(true)
  })

  /**
   * The made-up element key is the renderer's business. Events, selection and
   * linked maps speak the key the page gave, or a page would receive ids it
   * never wrote ('Springfield~2'), and a linked map keyed by name would match
   * only the first of the repeats.
   */
  it('reports the key the page gave, never the made-up one', async () => {
    for (const type of ['marker', 'bubble'] as const) {
      const { map, el } = await make({
        geo: { map: FORWARD as never, projection: 'mercator' },
        series: [{ type, data: SPRINGFIELDS }],
      })
      const keys: string[] = []
      map.on('markClick', (p) => keys.push((p as { key: string }).key))
      const selector = type === 'marker' ? 'g.apexmaps-mark path' : 'circle.apexmaps-bubble'
      for (const mark of el.querySelectorAll(selector)) click(mark)
      expect(keys, type).toEqual(['Springfield', 'Springfield', 'Springfield'])
      expect(map.series[0].items.map((i) => i.key)).toEqual(Array(3).fill('Springfield'))
    }
  })

  it('selects every row under a shared key, as a linked map asks for it', async () => {
    const { map, el } = await make({
      geo: { map: FORWARD as never, projection: 'mercator' },
      series: [{ type: 'marker', data: SPRINGFIELDS }],
      interaction: { selection: { enabled: true } },
    })
    const ids: string[][] = []
    map.on('selectionChange', (p) => ids.push([...(p as { ids: string[] }).ids]))

    map.setSelection(['Springfield'])
    const marks = [...el.querySelectorAll('g.apexmaps-mark')]
    expect(marks.map((m) => m.classList.contains('is-selected'))).toEqual([true, true, true])
    expect(marks.some((m) => m.classList.contains('is-muted'))).toBe(false)

    map.clearSelection()
    click(marks[2].querySelector('path'))
    expect(ids.at(-1)).toEqual(['Springfield'])
  })
})

describe('element keys for rows', () => {
  it('never renames a real id because a made-up key claimed it first', async () => {
    const { RowKeys } = await import('../src/series/keys')
    const keys = new RowKeys([{ name: 'A' }, { name: 'A' }, { id: 'A~2' }], (i) => `s-${i}`)
    expect([0, 1, 2].map((i) => keys.at(i).markKey)).toEqual(['A', 'A~3', 'A~2'])
    expect([0, 1, 2].map((i) => keys.at(i).key)).toEqual(['A', 'A', 'A~2'])
  })

  /**
   * A hexbin draws one cell per patch of the map, never one mark per row, and
   * many events at one named place are what binned data looks like. So it
   * neither needs element keys per row nor has anything to warn about.
   */
  it('gives a hexbin no warning about repeated names', async () => {
    const events = [-25, -5, 15].map((lon) => ({ name: 'Springfield', lon, lat: 5, value: 1 }))
    const { map } = await make({
      geo: { map: FORWARD as never, projection: 'mercator' },
      series: [{ type: 'hexbin', data: events }],
      debug: { enabled: true },
    })
    expect(map.warnings.some((w) => /share an id or name/.test(w))).toBe(false)
    expect(map.series[0].items.map((i) => i.key)).toEqual(Array(3).fill('Springfield'))
  })
})
