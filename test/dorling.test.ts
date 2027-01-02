/**
 * The Dorling solver, held to exact properties rather than to pictures.
 *
 * Every way a circle packing goes wrong still draws something: two circles on
 * one spot, a layout that differs on the second render, radii that grow with
 * the value instead of with its square root, a ring wound so that ingest
 * "repairs" it into the whole globe. None of them throws. So each test here
 * pins down one property a reader would otherwise have to notice on screen.
 *
 * How it reads (who ends up next to whom) is not in here: that is scored on
 * real maps by `npm run check:dorling`.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { feature as topoFeature } from 'topojson-client'
import { geoAlbersUsa, geoArea, geoCentroid, geoIdentity, geoPath } from 'd3-geo'
import type { Feature, Geometry } from 'geojson'

import {
  DORLING_FLOOR_PX,
  DORLING_SIDES,
  DORLING_SOLVE_SIDE,
  DORLING_UNIT,
  buildDorling,
  circleRing,
  dorlingFill,
  dorlingGap,
  dorlingPlane,
  dorlingRadii,
  solveDorling,
  type DorlingBox,
  type DorlingSeed,
} from '../src/geo/Dorling'
import { signedArea } from '../src/geo/HexLayout'
import { normalizeGeo } from '../src/geo/GeoData'
import { ringsOf } from '../src/renderers/LayoutMorph'

/* ------------------------------------------------------------- fixtures */

/** mulberry32: the same numbers on every run and every machine. */
function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * 150 regions scattered over a 960 by 600 frame, with log-normal values: a few
 * big circles and a long tail of small ones, which is what makes a packing
 * crowd.
 */
function scatter(count = 150, seed = 3) {
  const rand = rng(seed)
  const seeds: DorlingSeed[] = []
  const values: number[] = []
  for (let i = 0; i < count; i++) {
    seeds.push({ x: 40 + 880 * rand(), y: 40 + 520 * rand(), area: 900 + 2000 * rand() })
    const u = Math.max(rand(), 1e-9)
    values.push(Math.exp(1.2 * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand())) * 1000)
  }
  return { seeds, values, frame: [0, 0, 960, 600] as DorlingBox }
}

function regionsFor(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    key: `R${i}`,
    id: i,
    properties: { code: `R${i}`, rank: i },
  }))
}

/** Worst overlap between any two circles beyond `gap`, by brute force. */
function worstOverlap(x: ArrayLike<number>, y: ArrayLike<number>, r: ArrayLike<number>, gap = 0) {
  let worst = -Infinity
  for (let i = 0; i < r.length; i++) {
    for (let j = i + 1; j < r.length; j++) {
      const overlap = r[i] + r[j] + gap - Math.hypot(x[j] - x[i], y[j] - y[i])
      if (overlap > worst) worst = overlap
    }
  }
  return worst
}

/**
 * A US pack projected and fitted into a 960 by 600 plot, with the fitted box
 * as the frame. Seeded at the whole-region centroid, which is enough for what
 * is tested here, not the largest part the map seeds from.
 */
function usPack(file: string, object: string) {
  const topology = JSON.parse(readFileSync(resolve(process.cwd(), 'geo', file), 'utf8')) as any
  const all = (topoFeature(topology, topology.objects[object]) as any).features as Feature[]
  const projection = geoAlbersUsa()
  const probe = geoPath(projection)
  const drawable = all.filter((f) => Number.isFinite(probe.bounds(f)[0][0]))
  projection.fitExtent(
    [
      [16, 16],
      [944, 584],
    ],
    { type: 'FeatureCollection', features: drawable },
  )
  const path = geoPath(projection)
  const [[x0, y0], [x1, y1]] = path.bounds({ type: 'FeatureCollection', features: drawable })
  const seeds: DorlingSeed[] = all.map((f) => {
    const [x, y] = path.centroid(f)
    return { x, y, area: path.area(f) }
  })
  return { all, seeds, frame: [x0, y0, x1, y1] as DorlingBox }
}

function states() {
  const { all, seeds, frame } = usPack('us-states-10m.json', 'states')
  const regions = all.map((f) => ({
    key: String(f.properties!.abbr),
    properties: f.properties as Record<string, unknown>,
  }))
  // Made-up values from 1 to 37, derived from the key so they never change:
  // enough spread for big and small circles, none of them on the floor.
  const values = regions.map((r) => 1 + ((r.key.charCodeAt(0) * 7 + r.key.charCodeAt(1)) % 37))
  return { seeds, regions, values, frame }
}

/**
 * The US counties with log-normal values: half of them on the floor and the
 * big metros crowded together, the hardest packing any shipped pack asks for.
 */
function counties() {
  const { all, seeds, frame } = usPack('us-counties-10m.json', 'counties')
  const rand = rng(5)
  const values = all.map(() => {
    const u = Math.max(rand(), 1e-12)
    return Math.exp(1.25 * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand())) * 1e4
  })
  return { seeds, values, frame }
}

/* --------------------------------------------------------------- solver */

describe('solveDorling', () => {
  const fixture = () => {
    const { seeds, values, frame } = scatter()
    const plane = dorlingPlane(seeds, frame)
    const { r } = dorlingRadii(values, plane)
    return { plane, r }
  }

  it('gives identical output for identical input', () => {
    // No randomness and a fixed visiting order: the server, a test and a
    // browser all draw the same picture, and a second render never reshuffles.
    const { plane, r } = fixture()
    const options = { gap: 1, frame: plane.frame }
    const a = solveDorling(plane.sx, plane.sy, r, options)
    const b = solveDorling(plane.sx, plane.sy, r, options)
    expect(Array.from(b.x)).toEqual(Array.from(a.x))
    expect(Array.from(b.y)).toEqual(Array.from(a.y))
    expect(b.passes).toBe(a.passes)
  })

  it('leaves no pair overlapping by more than the tolerance', () => {
    const { plane, r } = fixture()
    const gap = 1
    const result = solveDorling(plane.sx, plane.sy, r, { gap, frame: plane.frame })
    // Inside the gap by at most half of it, and never touching.
    expect(worstOverlap(result.x, result.y, r, gap)).toBeLessThanOrEqual(gap / 2 + 1e-9)
    expect(worstOverlap(result.x, result.y, r, 0)).toBeLessThan(0)
    expect(result.overlap).toBeLessThanOrEqual(gap / 2)
    expect(result.passes).toBeLessThan(120 + 160)
  })

  it('keeps every circle inside the frame', () => {
    const { plane, r } = fixture()
    const { x, y } = solveDorling(plane.sx, plane.sy, r, { frame: plane.frame })
    const [x0, y0, x1, y1] = plane.frame
    for (let i = 0; i < r.length; i++) {
      expect(x[i] - r[i]).toBeGreaterThanOrEqual(x0 - 1e-9)
      expect(y[i] - r[i]).toBeGreaterThanOrEqual(y0 - 1e-9)
      expect(x[i] + r[i]).toBeLessThanOrEqual(x1 + 1e-9)
      expect(y[i] + r[i]).toBeLessThanOrEqual(y1 + 1e-9)
    }
  })

  it('lands a warm start closer to the last layout than a cold re-solve does', () => {
    // The whole reason for warm starting: after a small change in the data,
    // circles stay where the reader last saw them.
    const { seeds, values, frame } = scatter()
    const plane = dorlingPlane(seeds, frame)
    const before = dorlingRadii(values, plane)
    const last = solveDorling(plane.sx, plane.sy, before.r, { frame: plane.frame })

    const rand = rng(11)
    const changed = values.map((v) => v * (0.9 + 0.2 * rand()))
    const { r } = dorlingRadii(changed, plane, { rMax: before.rMax })
    const warm = solveDorling(plane.sx, plane.sy, r, { frame: plane.frame, from: last })
    const cold = solveDorling(plane.sx, plane.sy, r, { frame: plane.frame })

    const drift = (to: { x: Float64Array; y: Float64Array }) => {
      let sum = 0
      let max = 0
      for (let i = 0; i < r.length; i++) {
        const d = Math.hypot(to.x[i] - last.x[i], to.y[i] - last.y[i])
        sum += d
        max = Math.max(max, d)
      }
      return { sum, max }
    }
    expect(drift(warm).sum).toBeLessThan(drift(cold).sum / 2)
    expect(drift(warm).max).toBeLessThan(drift(cold).max)
    expect(worstOverlap(warm.x, warm.y, r, 0)).toBeLessThan(0)
    // A quarter of the pull budget, because it starts at rest.
    expect(warm.passes).toBeLessThanOrEqual(30 + 160)
  })

  it('leaves no county circles touching after a warm start', () => {
    // Regression: with 40 push-only passes the warm start on this map stopped
    // at its budget with over a hundred pairs inside the gap and some of them
    // overlapping by half a unit. It is the solve a map runs on every data
    // update. Even 160 does not quite reach the tolerance here, so what is held
    // is the line a reader can see: inside the gap, perhaps, but never touching.
    const { seeds, values, frame } = counties()
    const plane = dorlingPlane(seeds, frame)
    const placed = plane.placed.map((i) => values[i])
    const before = dorlingRadii(placed, plane)
    const gap = dorlingGap(plane.placed.length) * plane.s
    const last = solveDorling(plane.sx, plane.sy, before.r, { gap, frame: plane.frame })

    const rand = rng(97)
    const { r } = dorlingRadii(
      placed.map((v) => v * (0.9 + 0.2 * rand())),
      plane,
      { rMax: before.rMax },
    )
    const warm = solveDorling(plane.sx, plane.sy, r, { gap, frame: plane.frame, from: last })
    expect(warm.overlap).toBeLessThan(gap)
    expect(worstOverlap(warm.x, warm.y, r, 0)).toBeLessThan(0)
    // The cold solve it started from converged outright.
    expect(worstOverlap(last.x, last.y, before.r, gap)).toBeLessThanOrEqual(gap / 2 + 1e-9)
  })

  it('ignores a warm start that does not have one position per circle', () => {
    const { plane, r } = fixture()
    const cold = solveDorling(plane.sx, plane.sy, r, { frame: plane.frame })
    const stale = solveDorling(plane.sx, plane.sy, r, {
      frame: plane.frame,
      from: { x: [1, 2], y: [3, 4] },
    })
    expect(Array.from(stale.x)).toEqual(Array.from(cold.x))
  })

  it('separates coincident seeds, the same way every time', () => {
    // Two regions can share a centroid (an enclave and its host). Their line of
    // centres has no direction, so it is taken from the index.
    const sx = [100, 100, 100, 100, 100]
    const sy = [50, 50, 50, 50, 50]
    const r = [6, 6, 4, 3, 3]
    const a = solveDorling(sx, sy, r, { gap: 1 })
    const b = solveDorling(sx, sy, r, { gap: 1 })
    expect(worstOverlap(a.x, a.y, r, 1)).toBeLessThanOrEqual(0.5 + 1e-9)
    expect(Array.from(b.x)).toEqual(Array.from(a.x))
    expect(Array.from(b.y)).toEqual(Array.from(a.y))
  })

  it('separates coincident seeds whose reach is under one unit', () => {
    // Regression: the coincident branch replaced the distance with 1 before
    // measuring the overlap, so a pair closer than one unit in reach measured a
    // negative overlap, pushed the wrong way, reported itself resolved and was
    // left stacked. Small circles in solve units happen on a map opened very
    // wide, where a pixel is under half a unit.
    const r = [0.3, 0.3]
    const result = solveDorling([10, 10], [10, 10], r, { gap: 0.2 })
    const d = Math.hypot(result.x[1] - result.x[0], result.y[1] - result.y[0])
    expect(d).toBeGreaterThanOrEqual(0.6 + 0.2 - 0.1 - 1e-9)
  })

  it('stops at the pass budget when the circles cannot fit', () => {
    const count = 30
    const sx = Array.from({ length: count }, (_, i) => 40 + i)
    const sy = Array.from({ length: count }, () => 50)
    const r = Array.from({ length: count }, () => 40)
    const frame: DorlingBox = [0, 0, 100, 100]
    const stuck = solveDorling(sx, sy, r, { frame })
    expect(stuck.passes).toBe(120 + 160)
    expect(stuck.overlap).toBeGreaterThan(0.5)
    const short = solveDorling(sx, sy, r, { frame, passes: 5, settle: 3 })
    expect(short.passes).toBe(8)
  })

  it('returns at once for no circles', () => {
    const result = solveDorling([], [], [])
    expect(result).toEqual({
      x: new Float64Array(0),
      y: new Float64Array(0),
      passes: 0,
      overlap: 0,
    })
  })

  it('refuses a seed it cannot place rather than hanging', () => {
    // A NaN makes the grid extent NaN and the loop that sizes the grid would
    // never end.
    expect(() => solveDorling([NaN], [0], [1])).toThrow(/finite/)
    expect(() => solveDorling([0], [0], [Infinity])).toThrow(/finite/)
    expect(() => solveDorling([0], [0], [1], { from: { x: [NaN], y: [0] } })).toThrow(/finite/)
  })
})

/* ---------------------------------------------------------------- radii */

describe('dorlingRadii', () => {
  const plane = {
    area: new Float64Array([1000, 1000, 1000, 1000]),
    frame: [0, 0, 960, 600] as DorlingBox,
    s: 1,
  }

  it('makes area, not radius, proportional to value', () => {
    const values = [400, 100, 25, 900]
    const { r } = dorlingRadii(values, plane)
    const k = (r[0] * r[0]) / values[0]
    for (let i = 0; i < values.length; i++) {
      expect((r[i] * r[i]) / values[i]).toBeCloseTo(k, 9)
    }
  })

  it('covers the fill share of the land that has something to show', () => {
    const values = [400, 100, 25, 0]
    const zeroLand = { ...plane, area: new Float64Array([1000, 1000, 1000, 500000]) }
    const { r } = dorlingRadii(values, zeroLand)
    const covered = [0, 1, 2].reduce((sum, i) => sum + Math.PI * r[i] * r[i], 0)
    // Three regions with a value cover 3,000 units; the empty one, however
    // big, is not in the budget.
    expect(covered).toBeCloseTo(0.5 * 3000, 6)
  })

  it('draws missing, zero and negative values at the floor and counts them', () => {
    const values = [100, 0, null, -5, NaN, undefined]
    const s = 2
    const { r, floor, missing, negative } = dorlingRadii(values, {
      area: new Float64Array(6).fill(1000),
      frame: [0, 0, 960, 600],
      s,
    })
    expect(floor).toBe(DORLING_FLOOR_PX * s)
    for (let i = 1; i < values.length; i++) expect(r[i]).toBe(floor)
    expect(r[0]).toBeGreaterThan(floor)
    expect(missing).toBe(3)
    expect(negative).toBe(1)
  })

  it('keeps a negative row from shifting every other radius', () => {
    const { r: clean } = dorlingRadii([100, 25], { ...plane, area: plane.area.subarray(0, 2) })
    const { r: noisy } = dorlingRadii([100, 25, -50], { ...plane, area: plane.area.subarray(0, 3) })
    expect(noisy[0]).toBeCloseTo(clean[0], 12)
    expect(noisy[1]).toBeCloseTo(clean[1], 12)
  })

  it('puts everything on the floor when no value is positive', () => {
    const { r, rMax } = dorlingRadii([0, null, -1], { ...plane, area: plane.area.subarray(0, 3) })
    expect(Array.from(r)).toEqual([1.5, 1.5, 1.5])
    expect(rMax).toBe(0)
  })

  it('caps the largest circle at 12% of the frame short side', () => {
    const tall = {
      area: new Float64Array([400000, 400000]),
      frame: [0, 0, 960, 300] as DorlingBox,
      s: 1,
    }
    const { r, rMax } = dorlingRadii([100, 1], tall)
    expect(rMax).toBeCloseTo(0.12 * 300, 9)
    expect(r[0]).toBeCloseTo(36, 9)
  })

  it('reads a range in pixels and converts it to solve units', () => {
    const { r, rMax } = dorlingRadii(
      [100, 25, 0],
      { ...plane, area: plane.area.subarray(0, 3), s: 2 },
      {
        size: { range: [4, 20] },
      },
    )
    expect(rMax).toBe(40)
    expect(r[0]).toBe(40)
    // The bottom of the range, not the floor, is the smallest size a value has.
    expect(r[2]).toBe(8)
  })

  it('keeps the data filling its share under a wider domain', () => {
    const area = plane.area.subarray(0, 2)
    const free = dorlingRadii([100, 25], { ...plane, area })
    const wide = dorlingRadii([100, 25], { ...plane, area }, { size: { domain: [0, 400] } })
    // Same k, so the same circles; the domain's top is where there is room to grow.
    expect(wide.r[0]).toBeCloseTo(free.r[0], 9)
    expect(wide.rMax).toBeCloseTo(free.rMax * 2, 9)
  })

  it('uses a frozen largest radius so an update compares against the same scale', () => {
    const area = plane.area.subarray(0, 2)
    const { r, rMax } = dorlingRadii([100, 25], { ...plane, area }, { rMax: 20 })
    expect(rMax).toBe(20)
    expect(r[0]).toBe(20)
    expect(r[1]).toBe(10)
  })

  it('handles no regions', () => {
    const { r, rMax } = dorlingRadii([], {
      area: new Float64Array(0),
      frame: [0, 0, 960, 600],
      s: 1,
    })
    expect(r.length).toBe(0)
    expect(rMax).toBe(0)
  })
})

describe('dorlingFill and dorlingGap', () => {
  it('fills half up to 300 regions and three tenths from 2,000, falling between', () => {
    expect(dorlingFill(51)).toBe(0.5)
    expect(dorlingFill(300)).toBe(0.5)
    expect(dorlingFill(2000)).toBe(0.3)
    expect(dorlingFill(3142)).toBe(0.3)
    const mid = dorlingFill(800)
    expect(mid).toBeLessThan(0.5)
    expect(mid).toBeGreaterThan(0.3)
    expect(dorlingFill(1500)).toBeLessThan(mid)
  })

  it('halves the gap on a county-sized map', () => {
    expect(dorlingGap(51)).toBe(1)
    expect(dorlingGap(3142)).toBe(0.5)
  })
})

/* ---------------------------------------------------------------- plane */

describe('dorlingPlane', () => {
  it('scales the frame so its long side is 960 solve units, origin at its corner', () => {
    const plane = dorlingPlane(
      [
        { x: 100, y: 50, area: 10 },
        { x: 580, y: 290, area: 10 },
      ],
      [100, 50, 580, 350],
    )
    expect(plane.s).toBe(2)
    expect(plane.frame).toEqual([0, 0, DORLING_SOLVE_SIDE, 600])
    expect(Array.from(plane.sx)).toEqual([0, 960])
    expect(Array.from(plane.sy)).toEqual([0, 480])
    expect(Array.from(plane.area)).toEqual([40, 40])
  })

  it('leaves a region with no finite seed out and lists it', () => {
    // albersUsa has no place for Puerto Rico, and a NaN seed would stall the solver.
    const plane = dorlingPlane(
      [
        { x: 10, y: 10, area: 1 },
        { x: NaN, y: NaN, area: NaN },
        { x: 20, y: 20, area: 1 },
      ],
      [0, 0, 100, 100],
    )
    expect(plane.placed).toEqual([0, 2])
    expect(plane.unplaced).toEqual([1])
    expect(plane.sx.length).toBe(2)
  })

  it('leaves a seed outside the frame out, and lists it as outside', () => {
    // The pack's bounds or a `view.fit` box frame part of the map on purpose
    // (metropolitan France, not Reunion). The frame clamp would press such a
    // region flat against the nearest edge, on pixels that belong to another.
    const plane = dorlingPlane(
      [
        { x: 50, y: 50, area: 1 },
        { x: 150, y: 50, area: 1 },
        { x: 50, y: -40, area: 1 },
        { x: NaN, y: NaN, area: NaN },
      ],
      [0, 0, 100, 100],
    )
    expect(plane.placed).toEqual([0])
    expect(plane.unplaced).toEqual([1, 2, 3])
    expect(plane.outside).toEqual([1, 2])
  })

  it('keeps a seed a hair outside the frame, for a region straddling its edge', () => {
    // A region cut by a `view.fit` edge can have its label anchor just beyond
    // it; a circle nudged in by under one percent of the frame is still on it.
    const plane = dorlingPlane(
      [
        { x: 100.5, y: 50, area: 1 },
        { x: 50, y: -0.9, area: 1 },
      ],
      [0, 0, 100, 100],
    )
    expect(plane.placed).toEqual([0, 1])
    expect(plane.outside).toEqual([])
  })

  it('keeps a seed in the margin the fit left around the frame, up to five percent', () => {
    // The geography view draws into the padding, so a region whose anchor sits
    // there is on screen and keeps its circle. A very wide padding still does
    // not reach far past the frame.
    const seeds = [
      { x: 50, y: 103, area: 1 },
      { x: -3, y: 50, area: 1 },
      { x: 50, y: 105.5, area: 1 },
      { x: 130, y: 50, area: 1 },
    ]
    const narrow = dorlingPlane(seeds, [0, 0, 100, 100], [0, 0, 4, 0])
    expect(narrow.placed).toEqual([0])
    expect(narrow.outside).toEqual([1, 2, 3])
    const wide = dorlingPlane(seeds, [0, 0, 100, 100], 40)
    expect(wide.placed).toEqual([0, 1])
    expect(wide.outside).toEqual([2, 3])
  })

  it('places nothing in a frame with no extent', () => {
    const plane = dorlingPlane([{ x: 5, y: 5, area: 0 }], [5, 5, 5, 5])
    expect(plane.placed).toEqual([])
    expect(plane.unplaced).toEqual([0])
  })
})

/* ----------------------------------------------------------------- ring */

describe('circleRing', () => {
  it('is a closed 48-gon', () => {
    const ring = circleRing(5, 3, 0.5)
    expect(ring).toHaveLength(DORLING_SIDES + 1)
    expect(ring[ring.length - 1]).toEqual(ring[0])
    for (const [x, y] of ring) expect(Math.hypot(x - 5, y - 3)).toBeCloseTo(0.5, 12)
  })

  it('draws with straight lines only, so a morph can sample it', () => {
    const d = geoPath(geoIdentity())({ type: 'Polygon', coordinates: [circleRing(5, 3, 0.5)] })!
    const rings = ringsOf(d)
    expect(rings).toHaveLength(1)
    expect(rings![0]).toHaveLength(DORLING_SIDES)
  })

  it('is wound the way HexLayout winds its cells, so ingest leaves it alone', () => {
    const ring = circleRing(5, 3, 0.5)
    expect(signedArea(ring)).toBeLessThan(0)
    // The spherical reading is a small disc, not the globe minus one.
    expect(geoArea({ type: 'Polygon', coordinates: [ring] })).toBeLessThan(0.01)
  })
})

/* ---------------------------------------------------------------- build */

describe('buildDorling', () => {
  it('emits one circle per placed region in units, with the real properties', () => {
    const { seeds, values, frame } = scatter(40)
    const regions = regionsFor(40)
    const plane = dorlingPlane(seeds, frame)
    const built = buildDorling({ regions, plane, values })
    expect(built.collection.features).toHaveLength(40)
    built.collection.features.forEach((feature, i) => {
      expect(feature.properties).toBe(regions[i].properties)
      expect(feature.id).toBe(i)
      expect(feature.geometry.coordinates[0]).toHaveLength(DORLING_SIDES + 1)
    })
    expect(built.bounds).toEqual([0, 0, 960 / DORLING_UNIT, 600 / DORLING_UNIT])
    expect(built.unplaced).toEqual([])
  })

  it('reports unplaced regions by key and keeps the rest in order', () => {
    const regions = regionsFor(3)
    const plane = dorlingPlane(
      [
        { x: 10, y: 10, area: 50 },
        { x: NaN, y: 0, area: 50 },
        { x: 90, y: 90, area: 50 },
      ],
      [0, 0, 100, 100],
    )
    const built = buildDorling({ regions, plane, values: [1, 2, 3] })
    expect(built.unplaced).toEqual(['R1'])
    expect(built.collection.features.map((f) => f.properties!.code)).toEqual(['R0', 'R2'])
  })

  it('builds nothing from nothing', () => {
    const built = buildDorling({ regions: [], plane: dorlingPlane([], [0, 0, 10, 10]), values: [] })
    expect(built.collection.features).toEqual([])
    expect(built.solution.passes).toBe(0)
  })

  it('warm-starts from the last solution passed back', () => {
    const { seeds, values, frame } = scatter(60)
    const regions = regionsFor(60)
    const plane = dorlingPlane(seeds, frame)
    const first = buildDorling({ regions, plane, values })
    const again = buildDorling({
      regions,
      plane,
      values,
      rMax: first.solution.rMax,
      from: first.solution,
    })
    // Already at rest: nothing moves further than the rest threshold.
    for (let i = 0; i < 60; i++) {
      expect(
        Math.hypot(
          again.solution.x[i] - first.solution.x[i],
          again.solution.y[i] - first.solution.y[i],
        ),
      ).toBeLessThan(1)
    }
    expect(again.solution.passes).toBeLessThan(first.solution.passes)
  })

  it('stays within the 20-unit plane where the sphere reads as flat', () => {
    // Ingest and regionAnchor read these coordinates as longitude and latitude.
    // At hex scale the spherical centroid is the drawn centre; at pixel scale it
    // was off by many radii.
    const { seeds, regions, values, frame } = states()
    const plane = dorlingPlane(seeds, frame)
    const built = buildDorling({ regions, plane, values })
    expect(built.unplaced.sort()).toEqual(['AS', 'GU', 'MP', 'PR', 'VI'])

    let worst = 0
    built.collection.features.forEach((feature, i) => {
      const ring = feature.geometry.coordinates[0]
      for (const [x, y] of ring) {
        expect(x).toBeGreaterThanOrEqual(0)
        expect(y).toBeGreaterThanOrEqual(0)
        // The long side is 20 units exactly, give or take a rounding error.
        expect(x).toBeLessThanOrEqual(20 + 1e-9)
        expect(y).toBeLessThanOrEqual(20 + 1e-9)
      }
      const cx = built.solution.x[i] / DORLING_UNIT
      const cy = built.solution.y[i] / DORLING_UNIT
      const r = built.solution.r[i] / DORLING_UNIT
      const [lon, lat] = geoCentroid(feature as Feature<Geometry>)
      worst = Math.max(worst, Math.hypot(lon - cx, lat - cy) / r)
    })
    expect(worst).toBeLessThan(1e-3)
  })

  it('passes through ingest without a single ring repaired', () => {
    const { seeds, regions, values, frame } = states()
    const built = buildDorling({ regions, plane: dorlingPlane(seeds, frame), values })
    const geo = normalizeGeo(built.collection, { keyField: 'abbr' })
    expect(geo.warnings.join(' ')).not.toMatch(/winding/)
    expect(geo.features.map((f) => f.key)).toContain('CA')
  })

  it('packs the states without overlap at the default gap', () => {
    const { seeds, regions, values, frame } = states()
    const plane = dorlingPlane(seeds, frame)
    const { solution } = buildDorling({ regions, plane, values })
    const gap = dorlingGap(plane.placed.length) * plane.s
    expect(worstOverlap(solution.x, solution.y, solution.r, gap)).toBeLessThanOrEqual(
      gap / 2 + 1e-9,
    )
  })
})
