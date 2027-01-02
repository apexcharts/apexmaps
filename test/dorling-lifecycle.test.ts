// @vitest-environment jsdom
/**
 * A Dorling layout through the updates a live map takes after its first render.
 *
 * dorling-layout.test.ts covers what a first render draws. This file covers
 * what happens afterwards: which updates solve the circles again and which
 * must not, that a new solve starts warm from where the circles are and morphs
 * there, that a resize only rescales, that the camera survives the toggles it
 * should survive, and that an export never catches circles in flight.
 *
 * `buildDorling` and `resolveMap` are wrapped, not replaced, so each test can
 * count solves and loads while the map still draws real circles.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

vi.mock('../src/geo/Dorling', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/geo/Dorling')>()
  return { ...actual, buildDorling: vi.fn(actual.buildDorling) }
})
vi.mock('../src/core/MapRegistry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/core/MapRegistry')>()
  return { ...actual, resolveMap: vi.fn(actual.resolveMap) }
})

import ApexMaps from '../src/ApexMaps'
import { buildDorling } from '../src/geo/Dorling'
import { resolveMap } from '../src/core/MapRegistry'
import { setGeoSource, DEFAULT_GEO_SOURCE, installCatalogue } from '../src/core/GeoCatalogue'
import { ringsOf } from '../src/renderers/LayoutMorph'
import { sameOptions } from '../src/wrappers'
import type { ApexMapsOptions, GeoInput } from '../src/types'

const GEO_DIR = resolve(process.cwd(), 'geo')
const hasPacks = existsSync(resolve(GEO_DIR, 'us-states-10m.json'))

function readPack(file: string): GeoInput {
  return JSON.parse(readFileSync(resolve(GEO_DIR, file), 'utf8')) as GeoInput
}

function box(properties: Record<string, unknown>, lon: number, lat: number, size = 4) {
  return {
    type: 'Feature',
    properties,
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [lon, lat],
          [lon, lat + size],
          [lon + size, lat + size],
          [lon + size, lat],
          [lon, lat],
        ],
      ],
    },
  }
}

/**
 * Nine squares in a tight three by three block, so that the circles are big
 * enough to push each other about and a new solve really moves them.
 */
const GRID = {
  type: 'FeatureCollection',
  features: 'ABCDEFGHI'
    .split('')
    .map((code, i) => box({ code, name: `Region ${code}` }, (i % 3) * 5, Math.floor(i / 3) * 5)),
}
const GRID_ID = 'testOnly/dorlingGrid'

const VALUES: Record<string, number> = {
  A: 10,
  B: 40,
  C: 90,
  D: 20,
  E: 60,
  F: 30,
  G: 5,
  H: 70,
  I: 50,
}
const rows = (values: Record<string, number> = VALUES) =>
  Object.entries(values).map(([key, value]) => ({ key, value }))

/** Two levels for a drill, as drilldown.test.ts builds them. */
const STATES = {
  type: 'FeatureCollection',
  features: [
    box({ abbr: 'CA', name: 'California' }, -30, 0, 12),
    box({ abbr: 'TX', name: 'Texas' }, 10, 0, 12),
  ],
}
const COUNTIES = {
  type: 'FeatureCollection',
  features: [
    box({ fips: '06001', name: 'Alameda', state_abbr: 'CA' }, -30, 0, 5),
    box({ fips: '06037', name: 'Los Angeles', state_abbr: 'CA' }, -24, 0, 5),
    box({ fips: '48001', name: 'Anderson', state_abbr: 'TX' }, 10, 0, 5),
  ],
}

const builds = () => vi.mocked(buildDorling).mock.calls.length
const lastBuild = () => vi.mocked(buildDorling).mock.calls.at(-1)![0]
const loads = () => vi.mocked(resolveMap).mock.calls.length

describe('a Dorling layout through updates', () => {
  let hosts: HTMLElement[] = []
  let maps: ApexMaps[] = []

  const host = (): HTMLElement => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    hosts.push(el)
    return el
  }

  const make = async (
    options: ApexMapsOptions = {},
    { animate = false }: { animate?: boolean } = {},
  ): Promise<ApexMaps> => {
    const map = new ApexMaps(host(), {
      chart: { width: 600, height: 400, animations: { enabled: animate } },
      debug: { enabled: false },
      geo: { map: GRID_ID, layout: 'dorling' },
      series: [{ name: 'Seats', joinBy: ['code', 'key'], data: rows() }],
      ...options,
    })
    maps.push(map)
    await map.render()
    return map
  }

  /** One turn of the stubbed frame clock, which is one painted frame of a morph. */
  const frame = () => new Promise((done) => setTimeout(done, 0))

  const pathEls = (map: ApexMaps): Map<string, SVGPathElement> =>
    new Map(
      [...map.element.querySelectorAll<SVGPathElement>('path.apexmaps-feature')].map((el) => [
        el.getAttribute('data-key') ?? '',
        el,
      ]),
    )

  const paths = (map: ApexMaps): Map<string, string> =>
    new Map([...pathEls(map)].map(([key, el]) => [key, el.getAttribute('d') ?? '']))

  /** Centre and radius of a drawn circle, in plot pixels. */
  const circle = (d: string | null | undefined): { x: number; y: number; r: number } => {
    const ring = ringsOf(d ?? '')![0]
    const xs = ring.map((p) => p[0])
    const ys = ring.map((p) => p[1])
    const x0 = Math.min(...xs)
    const x1 = Math.max(...xs)
    const y0 = Math.min(...ys)
    const y1 = Math.max(...ys)
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, r: (x1 - x0) / 2 }
  }

  const circles = (map: ApexMaps) =>
    Object.fromEntries([...paths(map)].map(([key, d]) => [key, circle(d)]))

  const morphing = (map: ApexMaps) => map.element.classList.contains('apexmaps--morphing')

  beforeEach(() => {
    installCatalogue()
    setGeoSource((file) => Promise.resolve(readPack(file)))
    ApexMaps.registerMap(GRID_ID, GRID as never, { keyField: 'code' } as never)
    ApexMaps.registerMap('testOnly/dorlingStates', STATES as never, { keyField: 'abbr' } as never)
    ApexMaps.registerMap(
      'testOnly/dorlingCounties',
      COUNTIES as never,
      {
        keyField: 'fips',
      } as never,
    )
    vi.mocked(buildDorling).mockClear()
    vi.mocked(resolveMap).mockClear()
    // The timestamp has to advance, or every duration-driven effect is held at
    // t = 0 forever (see morph.test.ts).
    let clock = 1000
    vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) => {
      clock += 250
      return setTimeout(() => cb(clock), 0) as unknown as number
    }) as unknown as typeof requestAnimationFrame)
    vi.stubGlobal('cancelAnimationFrame', ((id: number) =>
      clearTimeout(id)) as unknown as typeof cancelAnimationFrame)
  })

  afterEach(() => {
    for (const map of maps) map.destroy()
    for (const el of hosts) el.remove()
    maps = []
    hosts = []
    setGeoSource(DEFAULT_GEO_SOURCE)
    vi.unstubAllGlobals()
  })

  describe('updateOptions', () => {
    it.skipIf(!hasPacks)(
      "morphs 'us' into its circles, comparing the canonical pack on both sides",
      async () => {
        // `resolveMap('us')` reports the id it was asked for, and the circles
        // name the canonical pack: the two have to be read as one region set.
        const map = await make(
          { geo: { map: 'us' }, series: [{ data: [{ key: 'CA', value: 54 }] }] },
          { animate: true },
        )
        await map.updateOptions({ geo: { layout: 'dorling' } })
        expect(map.mapMeta?.layout).toMatchObject({ kind: 'dorling', of: 'us/states@10m' })
        expect(morphing(map)).toBe(true)
      },
    )

    it.skipIf(!hasPacks)('morphs a hex grid into circles of the same states', async () => {
      const map = await make(
        { geo: { map: 'us', layout: 'hex' }, series: [{ data: [{ key: 'CA', value: 54 }] }] },
        { animate: true },
      )
      await map.updateOptions({ geo: { layout: 'dorling' } })
      expect(map.mapMeta?.layout).toMatchObject({ kind: 'dorling' })
      expect(morphing(map)).toBe(true)
    })

    it.skipIf(!hasPacks)(
      'names the regions the circles leave out after a toggle and after new data',
      async () => {
        // The note used to be written by render() alone, so it never appeared
        // for a layout turned on through updateOptions, and any later update
        // dropped it.
        const note = (map: ApexMaps) => map.warnings.find((w) => /Deliberately absent/.test(w))
        const map = await make({ geo: { map: 'us' }, series: [{ data: [] }] })
        await map.updateOptions({ geo: { layout: 'dorling' } })
        expect(note(map)).toMatch(/places 51 of the 56 regions/)
        map.updateSeries([{ data: [{ key: 'CA', value: 54 }] }])
        expect(note(map)).toMatch(/places 51 of the 56 regions/)
      },
    )

    it('morphs the circles back into the boundaries and forgets the solve', async () => {
      const map = await make({}, { animate: true })
      await map.updateOptions({ geo: { layout: null } })
      expect(map.mapMeta?.layout).toBeUndefined()
      expect(morphing(map)).toBe(true)
      expect((map as unknown as { _dorling: unknown })._dorling).toBeNull()
    })

    /**
     * Circles large enough to crowd each other. The default sizes cap the
     * largest at 12% of the frame, which on nine regions leaves every circle
     * clear of its neighbours, and a new gap would have nothing to push apart.
     */
    const crowded: ApexMapsOptions = {
      geo: { map: GRID_ID, layout: { type: 'dorling', size: { range: [0, 90] } } },
    }

    it('solves a new gap warm, with no load, and keeps the zoom', async () => {
      const map = await make(crowded)
      map.camera!.jumpTo({ k: 2.5, x: -120, y: -80 })
      const before = circles(map)
      const solves = builds()
      const loaded = loads()

      await map.updateOptions({ geo: { layout: { type: 'dorling', gap: 12 } } })
      expect(builds()).toBe(solves + 1)
      expect(lastBuild().from).not.toBeNull()
      expect(lastBuild().gap).toBe(12)
      expect(loads()).toBe(loaded)
      expect(map.viewport.camera).toEqual({ k: 2.5, x: -120, y: -80 })

      // Pushed apart by the wider gap, each circle the size it was.
      const after = circles(map)
      const moved = Object.keys(before).filter(
        (key) => Math.hypot(after[key].x - before[key].x, after[key].y - before[key].y) > 0.5,
      )
      expect(moved.length).toBeGreaterThan(0)
      // To the path's printed precision: a circle that moved is printed afresh.
      for (const key of Object.keys(before)) expect(after[key].r).toBeCloseTo(before[key].r, 2)
    })

    it('morphs circle to circle on a new gap', async () => {
      const map = await make(crowded, { animate: true })
      for (let i = 0; i < 8; i++) await frame()
      await map.updateOptions({ geo: { layout: { type: 'dorling', gap: 12 } } })
      expect(morphing(map)).toBe(true)
    })

    it('retitles the size legend for a new name without solving again', async () => {
      const map = await make()
      const before = paths(map)
      const solves = builds()
      await map.updateOptions({ geo: { layout: { type: 'dorling', name: 'House seats' } } })
      expect(builds()).toBe(solves)
      expect(paths(map)).toEqual(before)
      expect(map.element.querySelector('.apexmaps-legend-title')?.textContent).toBe('House seats')
    })

    it('does not solve again for a new accessor that reads the same numbers', async () => {
      // A framework writes `field: (row) => row.value` inline, which is a new
      // function on every render.
      const map = await make({
        geo: { map: GRID_ID, layout: { type: 'dorling', size: { field: (r: any) => r.value } } },
      })
      const solves = builds()
      await map.updateOptions({
        geo: { layout: { type: 'dorling', size: { field: (r: any) => r.value } } },
      })
      expect(builds()).toBe(solves)
    })

    it('is a no-op for an update that asks for the same layout, drill trail and all', async () => {
      const map = await make({
        geo: { map: 'testOnly/dorlingStates', layout: { type: 'dorling', gap: 2 } },
        series: [
          {
            joinBy: { data: 'key' },
            data: [
              { key: 'CA', value: 40 },
              { key: 'TX', value: 30 },
            ],
            drilldown: { map: 'testOnly/dorlingCounties', animate: 'none' },
          },
        ],
      })
      const top = paths(map)
      await map.updateOptions({ geo: { layout: { type: 'dorling', gap: 2 } } })
      expect(paths(map)).toEqual(top)

      expect(await map.drillTo('CA')).toBe(true)
      expect(map.drillPath).toHaveLength(1)
      const solves = builds()
      const loaded = loads()
      await map.updateOptions({ geo: { layout: { type: 'dorling', gap: 2 } } })
      expect(loads()).toBe(loaded)
      expect(builds()).toBe(solves)
      expect(map.drillPath).toHaveLength(1)
    })

    it('seeds the circles again, cold and with no load, under a new projection', async () => {
      const map = await make()
      const seedKey = () =>
        (map as unknown as { _dorling: { seeding: { seedKey: string } } })._dorling.seeding.seedKey
      const before = seedKey()
      const solves = builds()
      const loaded = loads()
      await map.updateOptions({ geo: { projection: 'mercator' } })
      expect(builds()).toBe(solves + 1)
      expect(lastBuild().from).toBeNull()
      expect(loads()).toBe(loaded)
      expect(seedKey()).not.toBe(before)
      expect(map.viewport.projectionName).toBe('identity')
      expect(map.mapMeta?.layout).toMatchObject({ kind: 'dorling' })
    })

    it('seeds again on a forced redraw, warm from the same seeds', async () => {
      const map = await make()
      const before = paths(map)
      const solves = builds()
      const loaded = loads()
      await map.updateOptions({}, { redrawGeometry: true })
      expect(builds()).toBe(solves + 1)
      expect(lastBuild().from).not.toBeNull()
      expect(loads()).toBe(loaded)
      expect(paths(map)).toEqual(before)
    })

    it('seeds the circles again for new padding, which frames them', async () => {
      const map = await make()
      const solves = builds()
      await map.updateOptions({ geo: { view: { padding: 60 } } })
      expect(builds()).toBe(solves + 1)
      expect(lastBuild().from).toBeNull()
      // Framed inside the new padding.
      for (const { x, r } of Object.values(circles(map))) {
        expect(x - r).toBeGreaterThan(59)
        expect(x + r).toBeLessThan(600 - 59)
      }
    })
  })

  describe('updateSeries', () => {
    it('solves new sizes warm and morphs circle to circle, on the same elements', async () => {
      const map = await make({}, { animate: true })
      for (let i = 0; i < 8; i++) await frame()
      map.setSelection(['E'])
      const elements = pathEls(map)
      const before = paths(map)
      const updated = vi.fn()
      map.on('updated', updated)
      const solves = builds()

      map.updateSeries([
        { name: 'Seats', joinBy: ['code', 'key'], data: rows({ ...VALUES, A: 90, C: 10 }) },
      ])
      expect(builds()).toBe(solves + 1)
      expect(lastBuild().from).not.toBeNull()
      expect(updated).toHaveBeenCalledTimes(1)
      expect(morphing(map)).toBe(true)

      for (let i = 0; i < 8; i++) await frame()
      expect(morphing(map)).toBe(false)
      const after = pathEls(map)
      for (const [key, el] of elements) expect(after.get(key)).toBe(el)
      expect(circle(paths(map).get('A')).r).toBeGreaterThan(circle(before.get('A')).r)
      expect(circle(paths(map).get('C')).r).toBeLessThan(circle(before.get('C')).r)
      expect(map.selection.has('E')).toBe(true)
      expect(after.get('E')!.classList.contains('is-selected')).toBe(true)
    })

    it('leaves every path alone for an update that only recolours', async () => {
      const map = await make({}, { animate: true })
      for (let i = 0; i < 8; i++) await frame()
      const before = paths(map)
      const fill = () => pathEls(map).get('C')!.getAttribute('fill')
      const colour = fill()
      const solves = builds()

      map.updateSeries([
        {
          name: 'Seats',
          joinBy: ['code', 'key'],
          data: rows(),
          scale: { palette: ['#ffeeaa', '#aa2200'] },
        },
      ])
      for (let i = 0; i < 8; i++) await frame()
      expect(builds()).toBe(solves)
      expect(morphing(map)).toBe(false)
      expect(paths(map)).toEqual(before)
      expect(fill()).not.toBe(colour)
    })

    it('keeps the radius of every untouched circle under a fixed domain', async () => {
      const map = await make({
        geo: {
          map: GRID_ID,
          layout: { type: 'dorling', size: { domain: [0, 200] } },
        },
      })
      const before = circles(map)
      map.updateSeries([
        { name: 'Seats', joinBy: ['code', 'key'], data: rows({ ...VALUES, E: 150 }) },
      ])
      const after = circles(map)
      expect(after.E.r).toBeGreaterThan(before.E.r)
      expect(after.E.r / before.E.r).toBeCloseTo(Math.sqrt(150 / 60), 3)
      for (const key of Object.keys(before)) {
        if (key !== 'E') expect(after[key].r).toBeCloseTo(before[key].r, 2)
      }
    })

    it('grows the circles from the floor when the data arrives after the map', async () => {
      // Drawn before its data, the map has no size to scale by and every circle
      // sits on the floor. Keeping that solve's largest radius (zero) for the
      // warm start pinned them there whatever arrived next.
      const map = await make({ series: [{ name: 'Seats', joinBy: ['code', 'key'], data: [] }] })
      const floor = circles(map)
      for (const { r } of Object.values(floor)) expect(r).toBeCloseTo(floor.A.r, 2)

      map.updateSeries([{ name: 'Seats', joinBy: ['code', 'key'], data: rows() }])
      expect(lastBuild().from).not.toBeNull()
      const grown = circles(map)
      expect(grown.C.r).toBeGreaterThan(floor.C.r * 5)
      expect(grown.E.r / grown.C.r).toBeCloseTo(Math.sqrt(60 / 90), 2)
    })

    it('turns a morph in flight round from the shapes on screen', async () => {
      // New numbers while the circles are still arriving: the next flight starts
      // where the reader can see them, not where the first was heading.
      const map = await make({ geo: { map: GRID_ID } }, { animate: true })
      for (let i = 0; i < 8; i++) await frame()
      await map.updateOptions({ geo: { layout: 'dorling' } })
      await frame()
      await frame()
      expect(morphing(map)).toBe(true)
      const mid = circle(paths(map).get('C'))

      map.updateSeries([
        { name: 'Seats', joinBy: ['code', 'key'], data: rows({ ...VALUES, C: 5 }) },
      ])
      expect(morphing(map)).toBe(true)
      const start = ringsOf(paths(map).get('C') ?? '')![0]
      const x = start.reduce((sum, p) => sum + p[0], 0) / start.length
      const y = start.reduce((sum, p) => sum + p[1], 0) / start.length
      expect(Math.hypot(x - mid.x, y - mid.y)).toBeLessThan(2)
    })

    it('sizes from data sent while the geometry is still loading', async () => {
      const map = new ApexMaps(host(), {
        chart: { width: 600, height: 400, animations: { enabled: false } },
        debug: { enabled: false },
        geo: { map: GRID_ID, layout: 'dorling' },
        series: [{ joinBy: ['code', 'key'], data: rows() }],
      })
      maps.push(map)
      const rendering = map.render()
      map.updateSeries([{ joinBy: ['code', 'key'], data: rows({ ...VALUES, G: 90, C: 5 }) }])
      await rendering
      const drawn = circles(map)
      expect(drawn.G.r).toBeGreaterThan(drawn.C.r)
    })

    it('follows a series placed by longitude and latitude in and out', async () => {
      const note = (map: ApexMaps) => map.warnings.some((w) => /longitude and latitude/.test(w))
      const map = await make()
      expect(note(map)).toBe(false)
      const region = { name: 'Seats', joinBy: ['code', 'key'], data: rows() } as never
      map.updateSeries([region, { type: 'marker', data: [{ lon: 1, lat: 1 }] } as never])
      expect(note(map)).toBe(true)
      map.updateSeries([region])
      expect(note(map)).toBe(false)
    })
  })

  describe('resize', () => {
    it('rescales the circles and the size legend together, with no solve', async () => {
      const map = await make({ legend: { position: 'bottom' } })
      const before = circles(map)
      const legendR = () =>
        [...map.element.querySelectorAll('.apexmaps-legend-sizes circle')].map((c) =>
          Number(c.getAttribute('r')),
        )
      const legendBefore = legendR()
      const solves = builds()

      await map.updateOptions({ chart: { height: 250 } })
      expect(builds()).toBe(solves)
      const after = circles(map)
      const keys = Object.keys(before)
      const f = after[keys[0]].r / before[keys[0]].r
      expect(f).toBeLessThan(0.9)
      // Uniform: every radius and every distance between centres by one factor.
      for (const key of keys) {
        expect(after[key].r / before[key].r).toBeCloseTo(f, 3)
        const dx = after[key].x - after[keys[0]].x
        const dy = after[key].y - after[keys[0]].y
        const dx0 = before[key].x - before[keys[0]].x
        const dy0 = before[key].y - before[keys[0]].y
        expect(Math.hypot(dx, dy)).toBeCloseTo(Math.hypot(dx0, dy0) * f, 2)
      }
      const legendAfter = legendR()
      expect(legendAfter).toHaveLength(legendBefore.length)
      legendAfter.forEach((r, i) => expect(r / legendBefore[i]).toBeCloseTo(f, 3))
    })

    it('does not morph for a resize alone', async () => {
      const map = await make({}, { animate: true })
      for (let i = 0; i < 8; i++) await frame()
      await map.updateOptions({ chart: { height: 250 } })
      expect(morphing(map)).toBe(false)
    })

    it('lands a morph in flight at the new size when the container resizes', async () => {
      // A morph writes the strings it set off towards, drawn at the old size.
      // Left running through a resize it put every circle it moved back at the
      // old scale, over the rescaled map.
      const map = await make({}, { animate: true })
      for (let i = 0; i < 8; i++) await frame()
      const before = circles(map)
      map.updateSeries([
        { name: 'Seats', joinBy: ['code', 'key'], data: rows({ ...VALUES, A: 90, C: 10 }) },
      ])
      await frame()
      expect(morphing(map)).toBe(true)

      // What the ResizeObserver does for a fluid container.
      const internals = map as unknown as { userOptions: ApexMapsOptions; _relayout(): void }
      internals.userOptions.chart!.height = 250
      internals._relayout()
      for (let i = 0; i < 8; i++) await frame()
      expect(morphing(map)).toBe(false)
      const after = circles(map)
      // E kept its value, so its radius shows the rescale alone.
      const f = after.E.r / before.E.r
      expect(f).toBeLessThan(0.9)
      // A went from 10 to 90: three times the radius, at the new scale.
      expect(after.A.r / before.A.r / f).toBeCloseTo(3, 1)
      for (const { x, y, r } of Object.values(after)) {
        expect(y + r).toBeLessThan(251)
        expect(x).toBeGreaterThan(0)
      }
    })

    it('solves again when a responsive rule gives the layout new options', async () => {
      const map = await make({
        responsive: [
          { breakpoint: 500, options: { geo: { layout: { type: 'dorling', gap: 10 } } } },
        ],
      })
      const solves = builds()
      await map.updateOptions({ chart: { width: 450 } })
      expect(builds()).toBe(solves + 1)
      expect(lastBuild().gap).toBe(10)
      expect(lastBuild().from).not.toBeNull()
      expect(map.series.length).toBeGreaterThan(0)
      expect(paths(map).size).toBe(9)
    })
  })

  describe('camera', () => {
    it('keeps the camera on a toggle between the boundaries and their circles', async () => {
      // The circles sit on the pixels the boundaries covered, so a reader zoomed
      // into one corner watches that corner swell in place.
      const map = await make({ geo: { map: GRID_ID } })
      map.camera!.jumpTo({ k: 3, x: -400, y: -250 })
      await map.updateOptions({ geo: { layout: 'dorling' } })
      expect(map.viewport.camera).toEqual({ k: 3, x: -400, y: -250 })
      await map.updateOptions({ geo: { layout: null } })
      expect(map.viewport.camera).toEqual({ k: 3, x: -400, y: -250 })
    })

    it('returns to the fit when the circles come from a globe', async () => {
      const map = await make({ geo: { map: GRID_ID, projection: 'orthographic' } })
      map.camera!.jumpTo({ k: 3, x: -400, y: -250 })
      await map.updateOptions({ geo: { layout: 'dorling' } })
      expect(map.viewport.camera).toEqual({ k: 1, x: 0, y: 0 })
    })

    it.skipIf(!hasPacks)('returns to the fit from a hex grid', async () => {
      const map = await make({
        geo: { map: 'us' },
        series: [{ data: [{ key: 'CA', value: 54 }] }],
      })
      map.camera!.jumpTo({ k: 3, x: -400, y: -250 })
      await map.updateOptions({ geo: { layout: 'hex' } })
      expect(map.viewport.camera).toEqual({ k: 1, x: 0, y: 0 })
      await map.updateOptions({ geo: { layout: 'dorling' } })
      // Zoom comes back with the circles, which a grid had turned off.
      map.camera!.jumpTo({ k: 2, x: -100, y: -100 })
      await map.updateOptions({ geo: { layout: 'hex' } })
      expect(map.viewport.camera).toEqual({ k: 1, x: 0, y: 0 })
    })

    it('returns to the fit when the same update also reframes', async () => {
      const map = await make({ geo: { map: GRID_ID } })
      map.camera!.jumpTo({ k: 3, x: -400, y: -250 })
      await map.updateOptions({ geo: { layout: 'dorling', view: { padding: 40 } } })
      expect(map.viewport.camera).toEqual({ k: 1, x: 0, y: 0 })
    })
  })

  describe('export and teardown', () => {
    it('exports the circles a circle-to-circle morph is heading for', async () => {
      const map = await make({}, { animate: true })
      for (let i = 0; i < 8; i++) await frame()
      map.updateSeries([
        { name: 'Seats', joinBy: ['code', 'key'], data: rows({ ...VALUES, A: 90, C: 10 }) },
      ])
      await frame()
      await frame()
      expect(morphing(map)).toBe(true)
      const mid = paths(map).get('A')
      const exported = map.getSvgString()
      const landed = paths(map).get('A')!
      expect(landed).not.toBe(mid)
      expect(ringsOf(landed)![0]).toHaveLength(48)
      expect(exported).toContain(`d="${landed}"`)
      for (let i = 0; i < 6; i++) await frame()
      expect(paths(map).get('A')).toBe(landed)
    })

    it('keeps the layout in toSpec, less a function field', async () => {
      const map = await make({
        geo: {
          map: GRID_ID,
          layout: { type: 'dorling', gap: 2, name: 'Seats', size: { field: (r: any) => r.value } },
        },
      })
      expect(map.toSpec().geo?.layout).toEqual({
        type: 'dorling',
        gap: 2,
        name: 'Seats',
        size: {},
      })
    })

    it('lets go of the solve on destroy', async () => {
      const map = await make()
      map.destroy()
      expect((map as unknown as { _dorling: unknown })._dorling).toBeNull()
    })
  })
})

describe('wrapper change detection', () => {
  it('reads an object layout as data', () => {
    const a = { geo: { map: 'us', layout: { type: 'dorling' as const, gap: 2 } } }
    const b = { geo: { map: 'us', layout: { type: 'dorling' as const, gap: 2 } } }
    const c = { geo: { map: 'us', layout: { type: 'dorling' as const, gap: 3 } } }
    expect(sameOptions(a, b)).toBe(true)
    expect(sameOptions(a, c)).toBe(false)
  })
})
