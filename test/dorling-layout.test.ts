// @vitest-environment jsdom
/**
 * A Dorling layout drawn on a live map.
 *
 * The solver is held to numbers in dorling.test.ts. This file is about the map
 * around it: that the circles reach the screen as a layout (identity plane, no
 * tiles, zoom kept), that each circle is sized from the number a caller would
 * expect it to be sized from, that what cannot be sized or placed is said out
 * loud rather than dropped, and that the legend, tooltip, keyboard and hidden
 * table all report the size a circle is drawn at.
 *
 * Sizes are checked through the rendered path, not through internals: a circle's
 * radius is half the width of its path, because the 48-gon has a vertex at
 * angle zero and another opposite it.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import ApexMaps from '../src/ApexMaps'
import { dorlingLayout, layoutKind, sameLayout } from '../src/core/Layout'
import { setGeoSource, DEFAULT_GEO_SOURCE, installCatalogue } from '../src/core/GeoCatalogue'
import { ringsOf } from '../src/renderers/LayoutMorph'
import type { ApexMapsOptions, GeoInput } from '../src/types'

const GEO_DIR = resolve(process.cwd(), 'geo')
const hasPacks = existsSync(resolve(GEO_DIR, 'us-states-10m.json'))
const hasFr = existsSync(resolve(GEO_DIR, 'fr-admin1-10m.json'))
const hasEu = existsSync(resolve(GEO_DIR, 'eu-nuts2-20m.json'))

function readPack(file: string): GeoInput {
  return JSON.parse(readFileSync(resolve(GEO_DIR, file), 'utf8')) as GeoInput
}

const WIDTH = 800
const HEIGHT = 500

/** A square of side `size` degrees with its south-west corner at `lon`, `lat`. */
function square(lon: number, lat: number, size = 4): number[][][] {
  return [
    [
      [lon, lat],
      [lon, lat + size],
      [lon + size, lat + size],
      [lon + size, lat],
      [lon, lat],
    ],
  ]
}

/**
 * Four regions far enough apart that small circles never touch, so each one
 * sits exactly on its seed and radii can be compared without the packing
 * getting in the way. Each carries a population of its own, for the
 * properties fallback.
 */
const QUAD = {
  type: 'FeatureCollection',
  features: [
    { code: 'A', name: 'Alpha', pop: 100, lon: 0, lat: 0 },
    { code: 'B', name: 'Bravo', pop: 400, lon: 30, lat: 0 },
    { code: 'C', name: 'Charlie', pop: 900, lon: 0, lat: 20 },
    { code: 'D', name: 'Delta', pop: 0, lon: 30, lat: 20 },
  ].map(({ lon, lat, ...properties }) => ({
    type: 'Feature',
    properties,
    geometry: { type: 'Polygon', coordinates: square(lon, lat) },
  })),
}

describe('a Dorling layout on a live map', () => {
  let hosts: HTMLElement[] = []
  let maps: ApexMaps[] = []

  const host = (): HTMLElement => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    hosts.push(el)
    return el
  }

  const make = async (options: ApexMapsOptions, el = host()): Promise<ApexMaps> => {
    const map = new ApexMaps(el, {
      chart: { width: WIDTH, height: HEIGHT, animations: { enabled: false } },
      debug: { enabled: false },
      ...options,
    })
    maps.push(map)
    await map.render()
    return map
  }

  /** Every drawn region's path, by key. */
  const paths = (map: ApexMaps): Map<string, string> => {
    const out = new Map<string, string>()
    for (const el of map.element.querySelectorAll<SVGPathElement>('path.apexmaps-feature')) {
      out.set(el.getAttribute('data-key') ?? '', el.getAttribute('d') ?? '')
    }
    return out
  }

  /** Centre and radius of a drawn circle, in plot pixels. */
  const circle = (d: string | undefined): { x: number; y: number; r: number } => {
    const ring = ringsOf(d ?? '')![0]
    const xs = ring.map((p) => p[0])
    const ys = ring.map((p) => p[1])
    const x0 = Math.min(...xs)
    const x1 = Math.max(...xs)
    const y0 = Math.min(...ys)
    const y1 = Math.max(...ys)
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, r: (x1 - x0) / 2 }
  }

  const radii = (map: ApexMaps): Record<string, number> =>
    Object.fromEntries([...paths(map)].map(([key, d]) => [key, circle(d).r]))

  beforeEach(() => {
    installCatalogue()
    setGeoSource((file) => Promise.resolve(readPack(file)))
  })

  afterEach(() => {
    for (const map of maps) map.destroy()
    for (const el of hosts) el.remove()
    maps = []
    hosts = []
    setGeoSource(DEFAULT_GEO_SOURCE)
  })

  describe('drawing', () => {
    it('draws one closed 48-gon per region, on the identity plane, as a layout', async () => {
      const map = await make({
        geo: { map: QUAD as never, layout: 'dorling' },
        series: [{ joinBy: ['code', 'key'], data: [{ key: 'A', value: 5 }] }],
      })
      expect(map.viewport.projectionName).toBe('identity')
      expect(map.mapMeta?.layout).toMatchObject({ kind: 'dorling' })
      const drawn = paths(map)
      expect([...drawn.keys()].sort()).toEqual(['A', 'B', 'C', 'D'])
      for (const d of drawn.values()) {
        expect(d).toMatch(/^M[^MLZ]+(L[^MLZ]+){47}Z$/)
      }
      // Drawn inside the plot.
      for (const d of drawn.values()) {
        const { x, y, r } = circle(d)
        expect(x - r).toBeGreaterThanOrEqual(0)
        expect(y - r).toBeGreaterThanOrEqual(0)
        expect(x + r).toBeLessThanOrEqual(WIDTH)
        expect(y + r).toBeLessThanOrEqual(HEIGHT)
      }
    })

    it('takes the short name and the options object as the same layout', async () => {
      const short = await make({ geo: { map: QUAD as never, layout: 'dorling' } })
      const long = await make({ geo: { map: QUAD as never, layout: { type: 'dorling' } } })
      expect(paths(long)).toEqual(paths(short))
    })

    it('keeps zoom, pan and the zoom controls, which a grid turns off', async () => {
      const map = await make({ geo: { map: QUAD as never, layout: 'dorling' } })
      expect(map.mapMeta?.fixed).toBeUndefined()
      expect(map.element.querySelector('.apexmaps-zoom')).not.toBeNull()
    })

    it.skipIf(!hasPacks)(
      'draws no tiles under the circles, and says nothing about it',
      async () => {
        const map = await make({
          geo: {
            map: 'us',
            layout: 'dorling',
            projection: 'webMercator',
            tiles: { url: 'https://t.test/{z}/{x}/{y}.png' },
          },
        })
        expect(map.viewport.tileAligned).toBe(false)
        expect(map.element.classList.contains('apexmaps--tiles')).toBe(false)
        expect(map.element.querySelector('.apexmaps-tiles image')).toBeNull()
        expect(map.warnings.some((w) => /tile/i.test(w))).toBe(false)
      },
    )

    it('takes the graticule and the sphere away', async () => {
      const map = await make({
        geo: {
          map: QUAD as never,
          layout: 'dorling',
          graticule: { show: true },
          sphere: { show: true },
        },
      })
      expect(map.element.querySelector('.apexmaps-graticule')).toBeNull()
      expect(map.element.querySelector('.apexmaps-sphere')).toBeNull()
    })

    it('labels each circle at its centre, by key', async () => {
      const map = await make({
        geo: { map: QUAD as never, layout: { type: 'dorling', size: { field: 'pop' } } },
        dataLabels: { enabled: true, minFeatureArea: 0 },
      })
      const drawn = paths(map)
      for (const feature of map.geo!.features) {
        const anchor = map.anchors.get(feature.index)!.world
        const { x, y } = circle(drawn.get(feature.key))
        expect(anchor[0]).toBeCloseTo(x, 1)
        expect(anchor[1]).toBeCloseTo(y, 1)
      }
      expect(map.mapMeta?.labelField).toBe('code')
    })

    it('draws one circle for a region the geometry splits across features', async () => {
      // Natural Earth carries New South Wales as two features, and Australia as
      // three at 50m. Circles for each would count the region twice.
      const split = {
        ...QUAD,
        features: [
          ...QUAD.features,
          {
            type: 'Feature',
            properties: { code: 'A', name: 'Alpha islands', pop: 100 },
            geometry: { type: 'Polygon', coordinates: square(8, 0, 1) },
          },
        ],
      }
      const map = await make({ geo: { map: split as never, layout: 'dorling' } })
      expect([...paths(map).keys()].sort()).toEqual(['A', 'B', 'C', 'D'])
      expect(map.geo!.features.filter((f) => f.key === 'A')).toHaveLength(1)
    })

    it.skipIf(!hasPacks)(
      'draws a named layout as it is, and says why it drew no circles',
      async () => {
        const map = await make({ geo: { map: 'us/states@hex', layout: 'dorling' } })
        expect(map.mapMeta?.layout).not.toMatchObject({ kind: 'dorling' })
        expect(map.warnings.some((w) => /already names a layout/.test(w))).toBe(true)
      },
    )

    it('refuses a layout name it does not know, by that name', async () => {
      const map = new ApexMaps(host(), {
        chart: { width: WIDTH, height: HEIGHT },
        geo: { map: 'us', layout: 'square' as never },
      })
      maps.push(map)
      await expect(map.render()).rejects.toThrow(/no "square" layout exists/)
    })
  })

  describe('sizes', () => {
    it('sizes by a row field, area proportional to value', async () => {
      const map = await make({
        geo: { map: QUAD as never, layout: { type: 'dorling', size: { field: 'votes' } } },
        series: [
          {
            joinBy: ['code', 'key'],
            data: [
              { key: 'A', value: 9, votes: 4 },
              { key: 'B', value: 9, votes: 16 },
              { key: 'C', value: 9, votes: 36 },
              { key: 'D', value: 9, votes: 64 },
            ],
          },
        ],
      })
      const r = radii(map)
      // r is proportional to the square root of the value, so radii go 2:4:6:8.
      expect(r.B / r.A).toBeCloseTo(2, 1)
      expect(r.C / r.A).toBeCloseTo(3, 1)
      expect(r.D / r.A).toBeCloseTo(4, 1)
    })

    it("falls back to the series' valueField, then 'value'", async () => {
      const rows = [
        { key: 'A', count: 1, value: 64 },
        { key: 'B', count: 4, value: 16 },
        { key: 'C', count: 9, value: 4 },
        { key: 'D', count: 16, value: 1 },
      ]
      const byCount = radii(
        await make({
          geo: { map: QUAD as never, layout: 'dorling' },
          series: [{ joinBy: ['code', 'key'], valueField: 'count', data: rows }],
        }),
      )
      expect(byCount.D / byCount.A).toBeCloseTo(4, 1)
      const byValue = radii(
        await make({
          geo: { map: QUAD as never, layout: 'dorling' },
          series: [{ joinBy: ['code', 'key'], data: rows }],
        }),
      )
      expect(byValue.A / byValue.D).toBeCloseTo(8, 1)
    })

    it("reads a field a row lacks off the region's own properties", async () => {
      // No data at all: the geometry carries the population.
      const map = await make({
        geo: { map: QUAD as never, layout: { type: 'dorling', size: { field: 'pop' } } },
      })
      const r = radii(map)
      expect(r.B / r.A).toBeCloseTo(2, 1)
      expect(r.C / r.A).toBeCloseTo(3, 1)
      expect(map.warnings.some((w) => /size value/.test(w))).toBe(false)
    })

    it('hands a function field the row, or the properties when there is none', async () => {
      const map = await make({
        geo: {
          map: QUAD as never,
          layout: {
            type: 'dorling',
            size: {
              field: (d) => {
                const row = d as { a?: number; b?: number; pop?: number }
                return row.a != null ? row.a + (row.b ?? 0) : row.pop
              },
            },
          },
        },
        series: [
          {
            joinBy: ['code', 'key'],
            data: [
              { key: 'A', a: 50, b: 50 },
              { key: 'B', a: 300, b: 100 },
            ],
          },
        ],
      })
      const r = radii(map)
      expect(r.B / r.A).toBeCloseTo(2, 1)
      // C has no row, so its properties answered: a population of 900.
      expect(r.C / r.A).toBeCloseTo(3, 1)
    })

    it('joins by the series joinBy, fuzzily when the series does', async () => {
      const map = await make({
        geo: { map: QUAD as never, layout: 'dorling' },
        series: [
          {
            joinBy: ['name', 'region'],
            fuzzyJoin: true,
            data: [
              { region: 'alpha', value: 1 },
              { region: 'BRAVO ', value: 4 },
              { region: 'Charlie', value: 9 },
              { region: 'Delta', value: 16 },
            ],
          },
        ],
      })
      const r = radii(map)
      expect(r.B / r.A).toBeCloseTo(2, 1)
      expect(r.D / r.A).toBeCloseTo(4, 1)
    })

    it('draws a zero at the floor without a note', async () => {
      const map = await make({
        geo: { map: QUAD as never, layout: { type: 'dorling', size: { field: 'pop' } } },
      })
      // D has a population of 0, drawn at the 1.5 px floor.
      expect(radii(map).D).toBeCloseTo(1.5, 1)
      expect(map.warnings.some((w) => /geo\.layout/.test(w))).toBe(false)
    })

    it('draws a region with no size at the smallest size, and counts it', async () => {
      const map = await make({
        geo: { map: QUAD as never, layout: 'dorling' },
        series: [
          {
            joinBy: ['code', 'key'],
            data: [
              { key: 'A', value: 4 },
              { key: 'B', value: 16 },
            ],
          },
        ],
      })
      expect([...paths(map).keys()].sort()).toEqual(['A', 'B', 'C', 'D'])
      expect(radii(map).C).toBeCloseTo(1.5, 1)
      expect(map.warnings).toContain(
        'geo.layout: 2 regions have no size value, so they are drawn at the smallest size.',
      )
    })

    it('names the option to set when no region has a size', async () => {
      const map = await make({ geo: { map: QUAD as never, layout: 'dorling' } })
      expect(map.warnings.some((w) => /no region has a size value/.test(w))).toBe(true)
      expect(map.warnings.some((w) => /geo\.layout\.size\.field/.test(w))).toBe(true)
    })

    it('floors a negative size and says an area cannot show it', async () => {
      const map = await make({
        geo: { map: QUAD as never, layout: 'dorling' },
        series: [
          {
            joinBy: ['code', 'key'],
            data: [
              { key: 'A', value: -4 },
              { key: 'B', value: 16 },
              { key: 'C', value: 4 },
              { key: 'D', value: 1 },
            ],
          },
        ],
      })
      expect(radii(map).A).toBeCloseTo(1.5, 1)
      expect(map.warnings.some((w) => /1 region has a negative size/.test(w))).toBe(true)
    })
  })

  describe('what cannot be placed', () => {
    it.skipIf(!hasPacks)(
      'leaves out the territories albersUsa does not draw, and names them',
      async () => {
        const map = await make({ geo: { map: 'us', layout: 'dorling' } })
        const unplaced = (map.mapMeta?.layout as { unplaced: string[] }).unplaced
        expect([...unplaced].sort()).toEqual(['AS', 'GU', 'MP', 'PR', 'VI'])
        expect(map.geo!.features).toHaveLength(51)
        const note = map.warnings.find((w) => /Deliberately absent/.test(w))
        expect(note).toMatch(/places 51 of the 56 regions/)
        expect(note).toMatch(/PR/)
      },
    )

    const FR_OVERSEAS = ['FR-GF', 'FR-GP', 'FR-MQ', 'FR-RE', 'FR-YT']

    it.skipIf(!hasFr)(
      'places the metropolitan departments of fr and names the overseas ones',
      async () => {
        // The pack's bounds frame metropolitan France, so the geography view
        // shows none of the overseas departments. Before the fix, the frame clamp
        // pressed Reunion and Mayotte against the edge beside Corsica and the
        // Caribbean departments below Brittany, and nothing said so.
        const map = await make({
          geo: { map: 'fr', layout: { type: 'dorling', size: { field: () => 100 } } },
        })
        const drawn = paths(map)
        for (const key of FR_OVERSEAS) expect(drawn.has(key)).toBe(false)
        expect(drawn.size).toBe(96)
        const unplaced = (map.mapMeta?.layout as { unplaced: string[] }).unplaced
        expect([...unplaced].sort()).toEqual(FR_OVERSEAS)
        const note = map.warnings.find((w) => /Deliberately absent/.test(w))
        expect(note).toMatch(/places 96 of the 101 regions/)
        expect(map.warnings.some((w) => /5 regions lie outside the box/.test(w))).toBe(true)
      },
    )

    it.skipIf(!hasPacks)(
      'leaves the regions beyond a view.fit box out rather than stacking them on its edge',
      async () => {
        const map = await make({
          geo: { map: 'us', layout: 'dorling', view: { fit: [-125, 31, -102, 49] } },
        })
        const drawn = paths(map)
        for (const key of ['CA', 'NV', 'OR', 'UT']) expect(drawn.has(key)).toBe(true)
        const unplaced = (map.mapMeta?.layout as { unplaced: string[] }).unplaced
        for (const key of ['NY', 'FL', 'ME', 'TX']) {
          expect(drawn.has(key)).toBe(false)
          expect(unplaced).toContain(key)
        }
        // Nothing is pressed into a column on the right edge: before the fix the
        // eastern states all shared one x.
        const xs = [...drawn.values()].map((d) => Math.round(circle(d).x))
        const counts = new Map<number, number>()
        for (const x of xs) counts.set(x, (counts.get(x) ?? 0) + 1)
        expect(Math.max(...counts.values())).toBeLessThanOrEqual(3)
      },
    )

    it.skipIf(!hasEu)(
      'leaves the outermost regions off the European frame of the NUTS packs',
      async () => {
        const map = await make({
          geo: { map: 'eu/nuts2@20m', layout: { type: 'dorling', size: { field: () => 1 } } },
        })
        const unplaced = (map.mapMeta?.layout as { unplaced: string[] }).unplaced
        // The Canaries, the French outermost regions and Svalbard are off the
        // frame, and off the plot, in the geography view too.
        for (const key of ['ES70', 'FRY1', 'FRY2', 'FRY3', 'FRY4', 'FRY5', 'NO0B']) {
          expect(unplaced).toContain(key)
        }
        // Crete's anchor is below the frame but inside the padding, where the
        // geography view draws it, so it keeps its circle.
        const drawn = paths(map)
        expect(drawn.has('EL43')).toBe(true)
        expect(drawn.has('DE30')).toBe(true)
      },
    )

    it('places a globe as its flat map would, and says so', async () => {
      const map = await make({
        geo: { map: QUAD as never, layout: 'dorling', projection: 'orthographic' },
      })
      expect(paths(map).size).toBe(4)
      expect(map.warnings.some((w) => /globe has no flat picture/.test(w))).toBe(true)
    })

    it('says that points placed by longitude and latitude do not line up', async () => {
      const map = await make({
        geo: { map: QUAD as never, layout: 'dorling' },
        series: [{ type: 'marker', data: [{ lon: 1, lat: 1 }] }],
      })
      expect(map.warnings.some((w) => /points, routes and bubbles/.test(w))).toBe(true)
    })
  })

  describe('on a tilted map', () => {
    const EVEN = { type: 'dorling' as const, size: { field: () => 100 } }

    /** The spread of the circle centres, down over across. */
    const spread = (map: ApexMaps): number => {
      const centres = [...paths(map).values()].map((d) => circle(d))
      const xs = centres.map((c) => c.x)
      const ys = centres.map((c) => c.y)
      return (Math.max(...ys) - Math.min(...ys)) / (Math.max(...xs) - Math.min(...xs))
    }

    it.skipIf(!hasPacks)(
      'seeds the circles on the ground, so the tilt shortens them once, as it does the map',
      async () => {
        // The circles are drawn through the tilt like everything on the ground.
        // Seeded from the tilted picture as well, they were shortened twice:
        // cos squared down the map instead of cos, off the pixels their regions
        // cover.
        const flat = await make({ geo: { map: 'us', layout: EVEN } })
        const tilted = await make({ geo: { map: 'us', layout: EVEN, view: { tilt: 30 } } })
        expect(tilted.viewport.tilt).toBe(30)
        expect(spread(tilted) / spread(flat)).toBeCloseTo(Math.cos(Math.PI / 6), 2)
      },
    )

    it.skipIf(!hasPacks)(
      'draws the same circles whether the map opened tilted or was tilted afterwards',
      async () => {
        const opened = await make({ geo: { map: 'us', layout: EVEN, view: { tilt: 30 } } })
        const later = await make({ geo: { map: 'us', layout: EVEN } })
        await later.updateOptions({ geo: { view: { tilt: 30 } } })
        expect(later.viewport.tilt).toBe(30)
        const a = paths(opened)
        const b = paths(later)
        expect([...a.keys()].sort()).toEqual([...b.keys()].sort())
        const off = [...a.keys()].filter((key) => {
          const p = circle(a.get(key))
          const q = circle(b.get(key))
          return Math.hypot(p.x - q.x, p.y - q.y) > 0.5 || Math.abs(p.r - q.r) > 0.5
        })
        expect(off).toEqual([])
      },
    )
  })

  describe('reading the sizes', () => {
    const votes = {
      geo: {
        map: QUAD as never,
        layout: { type: 'dorling' as const, size: { field: 'votes' }, name: 'Electoral votes' },
      },
      a11y: { dataTable: true },
      series: [
        {
          name: 'Lean',
          joinBy: ['code', 'key'] as [string, string],
          data: [
            { key: 'A', value: 1, votes: 4 },
            { key: 'B', value: 2, votes: 16 },
            { key: 'C', value: 3, votes: 36 },
          ],
        },
      ],
    }

    it('keys the sizes in the legend with nested circles, first, drawn at map scale', async () => {
      const map = await make(votes)
      const sections = [...map.element.querySelectorAll('.apexmaps-legend-section')]
      expect(sections[0].querySelector('.apexmaps-legend-title')?.textContent).toBe(
        'Electoral votes',
      )
      const circles = [...sections[0].querySelectorAll('.apexmaps-legend-sizes circle')]
      expect(circles.length).toBeGreaterThanOrEqual(2)
      // The legend's largest circle is the value 20 (the nice step under 36);
      // C, at 36, is drawn with radius proportional to the square root.
      const largest = Number(circles[0].getAttribute('r'))
      const label = sections[0].querySelector('.apexmaps-legend-sizes text')?.textContent
      expect(label).toBe('20')
      expect(largest / radii(map).C).toBeCloseTo(Math.sqrt(20 / 36), 2)
      // Not a control: a size is not a class to switch off.
      expect(sections[0].querySelector('button')).toBeNull()
    })

    it('keeps the size legend its own title when legend.title names the colour', async () => {
      // `legend.title` replaced every section's title, so the key to the
      // circles read "Lean" and said the circles measured the colour.
      const map = await make({ ...votes, legend: { title: 'Lean' } })
      const titles = [...map.element.querySelectorAll('.apexmaps-legend-title')].map(
        (el) => el.textContent,
      )
      expect(titles).toEqual(['Electoral votes', 'Lean'])
    })

    it('keeps the size legend labels a line apart when the circles are small', async () => {
      // A county map's largest circle is a few pixels across, so the tops of
      // the three reference circles are a pixel or two apart, and their labels
      // were printed on top of each other.
      const map = await make({
        geo: { map: QUAD as never, layout: { type: 'dorling', size: { range: [0, 4] } } },
        series: [
          {
            joinBy: ['code', 'key'],
            data: [
              { key: 'A', value: 2000 },
              { key: 'B', value: 10 },
            ],
          },
        ],
      })
      const ys = [...map.element.querySelectorAll('.apexmaps-legend-sizes text')].map((t) =>
        Number(t.getAttribute('y')),
      )
      expect(ys.length).toBe(3)
      for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(10)
      const svgEl = map.element.querySelector('.apexmaps-legend-sizes')!
      expect(Math.max(...ys)).toBeLessThan(Number(svgEl.getAttribute('height')))
    })

    it('says what the circles are in the accessible description', async () => {
      const map = await make(votes)
      const description = map.element.querySelector('svg desc')?.textContent ?? ''
      expect(description).toContain(
        'Regions are drawn as circles sized by Electoral votes, placed near their region but not on it.',
      )
    })

    it('adds a size column to the data table', async () => {
      const map = await make(votes)
      const table = map.element.querySelector('table.apexmaps-data-table')!
      const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent)
      expect(heads).toEqual(['Area', 'Lean', 'Electoral votes'])
      const rows = [...table.querySelectorAll('tbody tr')].map((tr) =>
        [...tr.children].map((cell) => cell.textContent),
      )
      expect(rows).toContainEqual(['Bravo', '2', '16'])
      expect(rows).toContainEqual(['Delta', 'No data', 'No data'])
    })

    it('tabulates the sizes alone when no series colours the circles', async () => {
      const map = await make({
        geo: { map: QUAD as never, layout: { type: 'dorling', size: { field: 'pop' } } },
        a11y: { dataTable: true },
      })
      const table = map.element.querySelector('table.apexmaps-data-table')!
      const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent)
      expect(heads).toEqual(['Area', 'pop'])
    })

    it('gives the size in the tooltip, under its name', async () => {
      const map = await make(votes)
      const path = map.element.querySelector('path.apexmaps-feature[data-key="B"]')!
      path.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
      const tip = map.element.querySelector('.apexmaps-tooltip')!
      const size = tip.querySelector('.apexmaps-tooltip-size')!
      expect(size.textContent).toBe('Electoral votes16')
      // Once: not again among the row's other fields under its raw name.
      const extras = [...tip.querySelectorAll('.apexmaps-tooltip-extra .apexmaps-tooltip-label')]
      expect(extras.map((label) => label.textContent)).not.toContain('votes')
    })

    it('leaves the size out of the tooltip when it is the value already shown', async () => {
      const map = await make({
        geo: { map: QUAD as never, layout: 'dorling' },
        series: [{ name: 'Votes', joinBy: ['code', 'key'], data: [{ key: 'A', value: 4 }] }],
      })
      const path = map.element.querySelector('path.apexmaps-feature[data-key="A"]')!
      path.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
      const tip = map.element.querySelector('.apexmaps-tooltip')!
      expect(tip.querySelector('.apexmaps-tooltip-size')).toBeNull()
      expect(tip.textContent).toContain('Votes4')
    })

    it('speaks the size to the keyboard, as the tooltip gives it', async () => {
      const map = await make(votes)
      const feature = map.geo!.features.find((f) => f.key === 'B')!
      const spoken = (
        map as unknown as { _describeFeature(f: typeof feature): string }
      )._describeFeature(feature)
      expect(spoken).toMatch(/Electoral votes 16$/)
    })

    it('names the size after the series when the size is its value', async () => {
      const map = await make({
        geo: { map: QUAD as never, layout: 'dorling' },
        a11y: { dataTable: true },
        series: [{ name: 'Votes', joinBy: ['code', 'key'], data: [{ key: 'A', value: 4 }] }],
      })
      const table = map.element.querySelector('table.apexmaps-data-table')!
      const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent)
      expect(heads).toEqual(['Area', 'Votes', 'Votes'])
    })

    it('dims the circles of a class switched off in the legend, without resizing any', async () => {
      // Moving every circle on a legend click would lose the reader's place.
      const map = await make({
        ...votes,
        series: [{ ...votes.series[0], scale: { type: 'ordinal' } }],
      })
      const before = paths(map)
      const fill = () =>
        map.element.querySelector('path.apexmaps-feature[data-key="A"]')!.getAttribute('fill')
      const colour = fill()
      const button = map.element.querySelector<HTMLElement>('button.apexmaps-legend-item')!
      button.click()
      expect(fill()).not.toBe(colour)
      expect(paths(map)).toEqual(before)
    })
  })

  describe('through updateOptions', () => {
    it('turns the boundaries into circles and back', async () => {
      const map = await make({ geo: { map: QUAD as never } })
      expect(map.viewport.projectionName).not.toBe('identity')
      await map.updateOptions({ geo: { layout: 'dorling' } })
      expect(map.mapMeta?.layout).toMatchObject({ kind: 'dorling' })
      for (const d of paths(map).values()) expect(d).toMatch(/^M[^MLZ]+(L[^MLZ]+){47}Z$/)
      await map.updateOptions({ geo: { layout: null } })
      expect(map.mapMeta?.layout).toBeUndefined()
      expect(map.viewport.projectionName).not.toBe('identity')
    })

    it('does not reload for an object layout that asks for the same circles', async () => {
      const map = await make({ geo: { map: QUAD as never, layout: { type: 'dorling', gap: 2 } } })
      const geo = map.geo
      await map.updateOptions({ geo: { layout: { type: 'dorling', gap: 2 } } })
      expect(map.geo).toBe(geo)
    })
  })
})

describe('geo.layout, read', () => {
  it('names the kind whichever form asks for it', () => {
    expect(layoutKind(null)).toBeNull()
    expect(layoutKind(undefined)).toBeNull()
    expect(layoutKind('hex')).toBe('hex')
    expect(layoutKind('dorling')).toBe('dorling')
    expect(layoutKind({ type: 'dorling', gap: 2 })).toBe('dorling')
  })

  it('fills in the short form', () => {
    expect(dorlingLayout('dorling')).toEqual({
      kind: 'dorling',
      size: {},
      gap: undefined,
      name: undefined,
    })
    expect(dorlingLayout('hex')).toBeNull()
    expect(dorlingLayout(null)).toBeNull()
  })

  it('compares by what is asked for, not by identity or key order', () => {
    expect(sameLayout('dorling', { type: 'dorling' })).toBe(true)
    expect(
      sameLayout(
        { type: 'dorling', size: { field: 'v', scale: 'sqrt' } },
        { type: 'dorling', size: { scale: 'sqrt', field: 'v' } },
      ),
    ).toBe(true)
    expect(sameLayout({ type: 'dorling', gap: 1 }, { type: 'dorling', gap: 2 })).toBe(false)
    expect(sameLayout('dorling', 'hex')).toBe(false)
    expect(sameLayout(null, undefined)).toBe(true)
    const field = (d: unknown) => (d as { v: number }).v
    expect(
      sameLayout({ type: 'dorling', size: { field } }, { type: 'dorling', size: { field } }),
    ).toBe(true)
    expect(
      sameLayout(
        { type: 'dorling', size: { field } },
        { type: 'dorling', size: { field: (d: unknown) => (d as { v: number }).v } },
      ),
    ).toBe(false)
  })
})
