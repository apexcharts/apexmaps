/**
 * What the hot paths cost, counted in walks over the geometry.
 *
 * A fit runs on every render, every `updateOptions` and every frame of a
 * drag-resize, and point placement runs for every mark on every frame of a
 * globe turning. The antimeridian and horizon fixes made both correct and, as
 * first written, several times slower: a lon/lat bounds walk on every fit, both
 * halves of the seam weighed by area three times per fit, and a new rotation
 * built for every point. Wall-clock limits would be flaky in CI, so these count
 * the work instead.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { feature } from 'topojson-client'
import * as d3 from 'd3-geo'
import { Viewport } from '../src/geo/Viewport'
import { onVisibleFace, projectVisible } from '../src/geo/Placement'

vi.mock('d3-geo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('d3-geo')>()
  return {
    ...actual,
    geoBounds: vi.fn(actual.geoBounds),
    geoRotation: vi.fn(actual.geoRotation),
  }
})

const topo = JSON.parse(
  readFileSync(resolve(process.cwd(), 'geo/world-countries-110m.json'), 'utf8'),
)
const WORLD = feature(topo, topo.objects[Object.keys(topo.objects)[0]]) as any
/** Russia alone: a flat map cuts it at the seam, so every fit weighs the halves. */
const RUSSIA = {
  type: 'FeatureCollection',
  features: WORLD.features.filter((f: any) => f.properties?.name === 'Russia'),
}

/** Counts the passes over the geometry: every measure and fit streams through here. */
function countStreams(vp: Viewport): { count: number } {
  const counter = { count: 0 }
  const p = vp.projection as any
  const stream = p.stream.bind(p)
  p.stream = (sink: unknown) => {
    counter.count++
    return stream(sink)
  }
  return counter
}

beforeEach(() => {
  vi.mocked(d3.geoBounds).mockClear()
  vi.mocked(d3.geoRotation).mockClear()
})

describe('fit cost', () => {
  it('walks a map across the seam no more often on a refit than a fit did before', () => {
    expect(RUSSIA.features.length).toBe(1)
    const vp = new Viewport({ width: 960, height: 500 })
    vp.setProjection('equalEarth')
    vp.fit(RUSSIA, 16)
    const first = vp.worldBounds
    // A resize rebuilds the projection from its spec and fits again.
    vp.resize(900, 480)
    vp.setProjection('equalEarth')
    const counter = countStreams(vp)
    vp.fit(RUSSIA, 16)
    // Fitting to the plain bounds took four: `fitExtent`, two to refine, and
    // the recorded world bounds. Weighing both halves of the seam again for
    // every one of the measures took ten.
    expect(counter.count).toBeLessThanOrEqual(4)
    expect(vp.worldBounds).not.toBeNull()
    expect(first).not.toBeNull()
  })

  it('frames the same side of the seam whether it chose just now or remembered', () => {
    const fresh = new Viewport({ width: 960, height: 500 })
    fresh.setProjection('equalEarth')
    fresh.fit({ ...RUSSIA }, 16)
    const reused = new Viewport({ width: 960, height: 500 })
    reused.setProjection('equalEarth')
    reused.fit(RUSSIA, 16)
    reused.fit(RUSSIA, 16)
    const a = fresh.worldBounds!.flat()
    const b = reused.worldBounds!.flat()
    for (let i = 0; i < a.length; i++) expect(b[i]).toBeCloseTo(a[i], 6)
  })

  it('weighs the halves again when the map is turned', () => {
    const vp = new Viewport({ width: 960, height: 500 })
    vp.setProjection('equalEarth')
    vp.fit(RUSSIA, 16)
    const centre = vp.center()!
    // Turned to face the Pacific, Russia no longer crosses the seam at all.
    vp.setProjection({ name: 'equalEarth', rotate: [-150, 0] })
    vp.fit(RUSSIA, 16)
    const turned = vp.center()!
    expect(Math.abs(turned[0] - centre[0])).toBeGreaterThan(1)
  })

  it('reads the lon/lat bounds of an object once, however often it is fitted', () => {
    const vp = new Viewport({ width: 960, height: 500 })
    vp.setProjection('equalEarth')
    for (let i = 0; i < 5; i++) vp.fit(WORLD, 16)
    const walks = vi.mocked(d3.geoBounds).mock.calls.filter(([object]) => object === WORLD)
    expect(walks.length).toBe(1)
  })
})

describe('point placement cost', () => {
  function globe(rotation: [number, number, number]): Viewport {
    const vp = new Viewport({ width: 400, height: 400 })
    vp.setProjection('orthographic')
    vp.fit({ type: 'Sphere' }, 0)
    vp.setRotation(rotation)
    return vp
  }

  function points(n: number): [number, number][] {
    let seed = 7
    const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646
    return Array.from({ length: n }, () => [rnd() * 360 - 180, rnd() * 180 - 90])
  }

  it('builds no rotation per mark when placing marks on a turned globe', () => {
    const vp = globe([-10, -20, 5])
    for (const q of points(2000)) projectVisible(vp, q)
    expect(vi.mocked(d3.geoRotation).mock.calls.length).toBe(0)
  })

  it('hides exactly what turning each place by the rotation would', () => {
    // The reference is the test as first written: rotate the place, then
    // compare its distance from 0°, 0° with the clip angle.
    const RAD = Math.PI / 180
    const rotations: [number, number, number][] = [
      [0, 0, 0],
      [-10, -20, 5],
      [137.5, -38, 0],
      [-100, 60, -30],
      [179, 89, 90],
    ]
    const qs = points(4000)
    for (const rotation of rotations) {
      const vp = globe(rotation)
      const turn = d3.geoRotation(rotation)
      const edge = Math.cos(90 * RAD)
      let disagree = 0
      for (const q of qs) {
        const [lon, lat] = turn(q)
        const expected = Math.cos(lat * RAD) * Math.cos(lon * RAD) >= edge
        if (onVisibleFace(vp.projection, q) !== expected) disagree++
      }
      expect(disagree).toBe(0)
    }
  })

  it('answers for a scratch rotation inside underRotation, then for the real one again', () => {
    const vp = globe([0, 0, 0])
    const tokyo: [number, number] = [139.7, 35.7]
    expect(onVisibleFace(vp.projection, tokyo)).toBe(false)
    const inside = vp.underRotation([-139.7, -35.7, 0], () => onVisibleFace(vp.projection, tokyo))
    expect(inside).toBe(true)
    expect(onVisibleFace(vp.projection, tokyo)).toBe(false)
  })
})
