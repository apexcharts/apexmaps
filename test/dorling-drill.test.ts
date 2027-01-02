// @vitest-environment jsdom
/**
 * Drilling through a Dorling layout.
 *
 * Each level is a Dorling of its own regions, solved from the child boundaries
 * as a first render of that level would solve them, and handed the place the
 * clicked circle had on screen so the level grows out of it. Climbing back
 * shows the circles above exactly as they were, with no solve. Switching
 * between the boundaries and their circles below the top of the trail is made
 * in place, and each level above follows as the reader climbs back to it.
 *
 * `buildDorling` and `resolveMap` are wrapped, not replaced, so each test can
 * count solves and loads while the map still draws real circles.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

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
import { ringsOf } from '../src/renderers/LayoutMorph'
import type { ApexMapsOptions, Series } from '../src/types'

function box(properties: Record<string, unknown>, lon: number, lat: number, size = 6) {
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

/** The two levels drilldown.test.ts drills through. */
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
    box({ fips: '06075', name: 'San Francisco', state_abbr: 'CA' }, -30, 6, 5),
    box({ fips: '48001', name: 'Anderson', state_abbr: 'TX' }, 10, 0, 5),
    box({ fips: '48113', name: 'Dallas', state_abbr: 'TX' }, 16, 0, 5),
  ],
}

/** Rows for both levels in one array, the declarative way to feed a drill. */
const BOTH_LEVELS = [
  { key: 'CA', value: 40 },
  { key: 'TX', value: 30 },
  { key: '06001', value: 1 },
  { key: '06037', value: 10 },
  { key: '06075', value: 8 },
  { key: '48001', value: 2 },
  { key: '48113', value: 26 },
]
const STATE_ROWS = BOTH_LEVELS.slice(0, 2)
const CA_ROWS = BOTH_LEVELS.slice(2, 5)

const builds = () => vi.mocked(buildDorling).mock.calls.length
const lastBuild = () => vi.mocked(buildDorling).mock.calls.at(-1)![0]
const loads = () => vi.mocked(resolveMap).mock.calls.length

describe('drilling through a Dorling layout', () => {
  let hosts: HTMLElement[] = []
  let maps: ApexMaps[] = []

  const host = (): HTMLElement => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    hosts.push(el)
    return el
  }

  const series = (
    data: readonly object[] = BOTH_LEVELS,
    animate: 'zoom' | 'none' = 'zoom',
  ): Series => ({
    name: 'Votes',
    joinBy: { data: 'key' },
    data,
    drilldown: { map: 'test/dorlingCounties', animate },
  })

  const make = async (
    options: ApexMapsOptions = {},
    { animate = false }: { animate?: boolean } = {},
  ): Promise<ApexMaps> => {
    const map = new ApexMaps(host(), {
      chart: { width: 400, height: 300, animations: { enabled: animate } },
      debug: { enabled: false },
      geo: { map: 'test/dorlingStates', projection: 'equirectangular', layout: 'dorling' },
      series: [series()],
      ...options,
    })
    maps.push(map)
    await map.render()
    return map
  }

  const pathEls = (map: ApexMaps) => [
    ...map.element.querySelectorAll<SVGPathElement>('path.apexmaps-feature'),
  ]
  const keys = (map: ApexMaps) => pathEls(map).map((el) => el.getAttribute('data-key'))
  const paths = (map: ApexMaps): Map<string, string> =>
    new Map(pathEls(map).map((el) => [el.getAttribute('data-key') ?? '', el.getAttribute('d')!]))

  /** Centre and radius of a drawn circle, in plot pixels. */
  const circle = (d: string | null | undefined): { x: number; y: number; r: number } => {
    const ring = ringsOf(d ?? '')![0]
    const xs = ring.map((p) => p[0])
    const ys = ring.map((p) => p[1])
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)]
    const [y0, y1] = [Math.min(...ys), Math.max(...ys)]
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, r: (x1 - x0) / 2 }
  }
  const circles = (map: ApexMaps) =>
    Object.fromEntries([...paths(map)].map(([key, d]) => [key, circle(d)]))

  /** Whether a path is one of the layout's 48-sided circles. */
  const isCircle = (d: string) => ringsOf(d)?.length === 1 && ringsOf(d)![0].length >= 48

  const internals = (map: ApexMaps) =>
    map as unknown as { _dorling: { seeding: { keys: string[] } } | null; _morph: unknown }

  const morphing = (map: ApexMaps) => map.element.classList.contains('apexmaps--morphing')

  /** The screen box a GeoJSON object occupies, as `[x0, y0, x1, y1]`. */
  const screenBox = (map: ApexMaps, object: unknown): number[] => {
    const bounds = map.viewport.measure(object)!
    const [ax, ay] = map.viewport.worldToScreen(bounds[0])
    const [bx, by] = map.viewport.worldToScreen(bounds[1])
    return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)]
  }
  const featureObject = (map: ApexMaps, key: string) => {
    const feature = map.geo!.features.find((f) => f.key === key)!
    return { type: 'Feature', geometry: feature.geometry, properties: {} }
  }
  const centre = ([x0, y0, x1, y1]: number[]) => [(x0 + x1) / 2, (y0 + y1) / 2]
  const size = ([x0, y0, x1, y1]: number[]) => [x1 - x0, y1 - y0]

  /** What `look` reads as the camera settle begins: the frame the swap is seen in. */
  const onSettle = <T>(map: ApexMaps, look: () => T): (() => T | undefined) => {
    const camera = map.camera!
    const easeTo = camera.easeTo.bind(camera)
    const seen: T[] = []
    camera.easeTo = ((target: Parameters<typeof easeTo>[0]) => {
      seen.push(look())
      return easeTo(target)
    }) as typeof camera.easeTo
    return () => seen[seen.length - 1]
  }

  const frame = () => new Promise((done) => setTimeout(done, 0))

  beforeEach(() => {
    ApexMaps.registerMap('test/dorlingStates', STATES as never, { keyField: 'abbr' } as never)
    ApexMaps.registerMap('test/dorlingCounties', COUNTIES as never, { keyField: 'fips' } as never)
    vi.mocked(buildDorling).mockClear()
    vi.mocked(resolveMap).mockClear()
    // 400 ms a frame, so every camera move and morph ends within a frame or
    // two and an awaited drill resolves (see drilldown.test.ts).
    let clock = 0
    vi.stubGlobal('requestAnimationFrame', ((cb: FrameRequestCallback) =>
      setTimeout(() => cb((clock += 400)), 0)) as unknown as typeof requestAnimationFrame)
    vi.stubGlobal('cancelAnimationFrame', ((id: number) =>
      clearTimeout(id)) as unknown as typeof cancelAnimationFrame)
  })

  afterEach(() => {
    for (const map of maps) map.destroy()
    for (const el of hosts) el.remove()
    maps = []
    hosts = []
    vi.unstubAllGlobals()
  })

  describe('entering a level', () => {
    it('draws the child level as circles of its own regions, solved cold', async () => {
      const map = await make()
      const solves = builds()
      expect(await map.drillTo('CA')).toBe(true)

      expect(map.mapMeta?.layout).toMatchObject({ kind: 'dorling', of: 'test/dorlingCounties' })
      expect(keys(map)).toEqual(['06001', '06037', '06075'])
      for (const d of paths(map).values()) expect(isCircle(d)).toBe(true)
      expect(internals(map)._dorling?.seeding.keys).toEqual(['06001', '06037', '06075'])
      expect(builds()).toBe(solves + 1)
      expect(lastBuild().from).toBeNull()
      // Zoom stays, as on the level above: a Dorling is worth zooming into.
      expect(map.element.querySelector('.apexmaps-zoom')).not.toBeNull()
    })

    it('sizes the child circles from the rows of the same array', async () => {
      const map = await make()
      await map.drillTo('CA')
      const drawn = circles(map)
      expect(drawn['06037'].r / drawn['06001'].r).toBeCloseTo(Math.sqrt(10 / 1), 1)
      expect(drawn['06037'].r / drawn['06075'].r).toBeCloseTo(Math.sqrt(10 / 8), 1)
    })

    it('grows the level out of the circle that was clicked', async () => {
      const map = await make()
      // The framing the drill does itself, measured up front: the box the CA
      // circle occupies at the moment of the swap.
      await map.frameFeature('CA', { padding: 24, transition: 'jump' })
      const parent = screenBox(map, featureObject(map, 'CA'))
      await map.resetView({ transition: 'jump' })

      const handoff = onSettle(map, () =>
        map.mapId === 'test/dorlingCounties' ? screenBox(map, map.geo!.collection) : null,
      )
      await map.drillTo('CA')

      // The child circles arrive inside the circle that was clicked, filling
      // it on its constraining axis, and settle onto their own fit from there.
      const child = handoff()!
      expect(centre(child)[0]).toBeCloseTo(centre(parent)[0], 1)
      expect(centre(child)[1]).toBeCloseTo(centre(parent)[1], 1)
      expect(
        Math.max(size(child)[0] / size(parent)[0], size(child)[1] / size(parent)[1]),
      ).toBeCloseTo(1, 2)
      expect(map.viewport.camera).toEqual({ k: 1, x: 0, y: 0 })
    })

    it('grows the child circles from the floor when the drilldown handler sends their data', async () => {
      // The documented way to fetch a level's data: the level is drawn first,
      // with no size for any county, and the handler's rows then solve it
      // again and morph every circle to its size.
      const map = await make({ series: [series(STATE_ROWS, 'none')] }, { animate: true })
      for (let i = 0; i < 4; i++) await frame()
      let floor: Record<string, { r: number }> = {}
      map.on('drilldown', () => {
        floor = circles(map)
        map.updateSeries([series(CA_ROWS, 'none')])
      })
      await map.drillTo('CA')

      for (const { r } of Object.values(floor)) expect(r).toBeCloseTo(floor['06001'].r, 2)
      expect(morphing(map)).toBe(true)
      for (let i = 0; i < 4; i++) await frame()
      expect(morphing(map)).toBe(false)
      const grown = circles(map)
      expect(grown['06037'].r).toBeGreaterThan(floor['06037'].r * 3)
      expect(grown['06037'].r / grown['06001'].r).toBeCloseTo(Math.sqrt(10), 1)
    })

    it('lands a layout morph in flight before the level changes', async () => {
      // A drill straight after a toggle: the morph wrote into marks the new
      // level pruned, and kept the labels hidden until it ended.
      const map = await make(
        {
          geo: { map: 'test/dorlingStates', projection: 'equirectangular' },
          series: [series(BOTH_LEVELS, 'none')],
        },
        { animate: true },
      )
      await map.updateOptions({ geo: { layout: 'dorling' } })
      expect(morphing(map)).toBe(true)

      await map.drillTo('CA')
      expect(morphing(map)).toBe(false)
      expect(internals(map)._morph).toBeNull()
    })
  })

  describe('climbing back', () => {
    it('restores the circles above exactly, with no solve', async () => {
      const map = await make()
      const top = paths(map)
      const state = internals(map)._dorling
      await map.drillTo('CA')
      const solves = builds()

      expect(await map.drillUp()).toBe(true)
      expect(builds()).toBe(solves)
      expect(paths(map)).toEqual(top)
      expect(internals(map)._dorling).toBe(state)
      expect(map.mapMeta?.layout).toMatchObject({ kind: 'dorling', of: 'test/dorlingStates' })
    })

    it('climbs out of the child circles into the circle they grew from', async () => {
      const map = await make()
      await map.drillTo('CA')
      const left = screenBox(map, map.geo!.collection)

      const handoff = onSettle(map, () =>
        map.mapId === 'test/dorlingStates' ? screenBox(map, featureObject(map, 'CA')) : null,
      )
      await map.drillUp()
      const entry = handoff()!
      expect(centre(entry)[0]).toBeCloseTo(centre(left)[0], 1)
      expect(centre(entry)[1]).toBeCloseTo(centre(left)[1], 1)
    })

    it('leaves the sizes above alone when the drillup handler puts the same rows back', async () => {
      const map = await make({ series: [series(STATE_ROWS, 'none')] })
      map.on('drilldown', () => map.updateSeries([series(CA_ROWS, 'none')]))
      map.on('drillup', () => map.updateSeries([series(STATE_ROWS, 'none')]))
      const top = paths(map)
      await map.drillTo('CA')
      const solves = builds()
      await map.drillUp()
      expect(builds()).toBe(solves)
      expect(paths(map)).toEqual(top)
    })
  })

  describe('switching the layout while drilled', () => {
    it('switches a level to its boundaries in place, with no load, keeping the trail', async () => {
      const map = await make()
      await map.drillTo('CA')
      const loaded = loads()

      await map.updateOptions({ geo: { layout: null } })
      expect(loads()).toBe(loaded)
      expect(map.drillPath).toHaveLength(1)
      // California's counties, not every county the child pack holds.
      expect(keys(map)).toEqual(['06001', '06037', '06075'])
      expect(map.mapMeta?.layout).toBeUndefined()
      for (const d of paths(map).values()) expect(isCircle(d)).toBe(false)
      expect(internals(map)._dorling).toBeNull()

      await map.updateOptions({ geo: { layout: 'dorling' } })
      expect(loads()).toBe(loaded)
      expect(map.drillPath).toHaveLength(1)
      expect(keys(map)).toEqual(['06001', '06037', '06075'])
      for (const d of paths(map).values()) expect(isCircle(d)).toBe(true)
    })

    it('morphs the level in place and keeps the camera', async () => {
      const map = await make({}, { animate: true })
      await map.drillTo('CA')
      for (let i = 0; i < 4; i++) await frame()
      map.camera!.jumpTo({ k: 2, x: -60, y: -40 })
      await map.updateOptions({ geo: { layout: null } })
      expect(morphing(map)).toBe(true)
      for (let i = 0; i < 4; i++) await frame()
      expect(morphing(map)).toBe(false)
      expect(map.viewport.camera).toEqual({ k: 2, x: -60, y: -40 })
    })

    it('climbs back to the level above as boundaries after switching the circles off', async () => {
      const map = await make()
      await map.drillTo('CA')
      await map.updateOptions({ geo: { layout: null } })
      await map.drillUp()

      expect(map.drillPath).toHaveLength(0)
      expect(keys(map)).toEqual(['CA', 'TX'])
      expect(map.mapMeta?.layout).toBeUndefined()
      for (const d of paths(map).values()) expect(isCircle(d)).toBe(false)
      expect(internals(map)._dorling).toBeNull()
    })

    it('climbs back to the level above as circles after switching them on', async () => {
      const map = await make({ geo: { map: 'test/dorlingStates', projection: 'equirectangular' } })
      await map.drillTo('CA')
      await map.updateOptions({ geo: { layout: 'dorling' } })
      await map.drillUp()

      // The circles a first render of the top level with the layout on draws.
      const fresh = await make()
      expect(map.drillPath).toHaveLength(0)
      expect(map.mapMeta?.layout).toMatchObject({ kind: 'dorling', of: 'test/dorlingStates' })
      expect(paths(map)).toEqual(paths(fresh))
    })

    it('still abandons the trail when the map itself changes', async () => {
      const map = await make()
      await map.drillTo('CA')
      await map.updateOptions({ geo: { map: 'test/dorlingStates', layout: null } })
      expect(map.drillPath).toHaveLength(0)
      expect(keys(map)).toEqual(['CA', 'TX'])
    })
  })
})
