/**
 * Dorling cartogram: one circle per region, its area proportional to a value,
 * packed so that no two overlap and each sits as near as it can to where its
 * region is.
 *
 * A hex layout answers "which region is loud" by making every region the same
 * size. This answers "how much" by making size the value, while keeping enough
 * geography that a reader still finds Texas in the south. It is computed from
 * whatever boundaries are loaded rather than read from a curated table, so it
 * works on every pack and on geometry the caller registered or passed inline.
 *
 * Pure and deterministic: no DOM, no timers, no randomness and a fixed visiting
 * order, so the same input always produces the same picture, on the server and
 * in a test as much as in a browser. Four decisions, each of which shows up on
 * screen if it is wrong.
 *
 * **1. Three planes, and the circles leave in the smallest.** Seeds arrive in
 * geography pixels, the box the real map was fitted to at k = 1. They are
 * solved in a fixed plane whose long side is {@link DORLING_SOLVE_SIDE} units,
 * independent of the container, so every tuned constant below means the same
 * thing on a phone as on a wall display and a resize never has to re-solve. They
 * are emitted divided by {@link DORLING_UNIT}, so the long side is 20 units, the
 * scale of a hex layout's cells. That last step is not cosmetic: ingest repairs
 * winding with spherical area and `regionAnchor` takes a spherical centroid, so
 * every coordinate a layout emits is read as longitude and latitude. A circle at
 * pixel scale (900, 500) reads as a ring around most of the sphere and is
 * "repaired" into the whole globe minus a hole; at 20 units the sphere is flat
 * enough that the spherical centroid is the drawn centre.
 *
 * **2. Area, not radius, is proportional to value, from zero.** A scale that
 * starts at the smallest value, or at a minimum radius, tells the reader that
 * the smallest region has nothing in it, or that a region twice the size of
 * another holds more than twice as much. The only thing added is a floor of
 * {@link DORLING_FLOOR_PX} pixels, so a region with a zero is still a mark a
 * reader can find and hover, and a missing value is not a missing region.
 *
 * **3. The smaller circle moves further.** Each pass pulls every circle a little
 * way back towards its seed, then pushes every overlapping pair apart along the
 * line between their centres, each moving in proportion to the *other's*
 * radius. Splitting the move equally shoved Cook County 237 px from its seed;
 * weighting by area instead left county maps with as many as 559 pairs still
 * overlapping. The pull fades to
 * nothing over the pass budget so the layout comes to rest, and a short
 * push-only phase clears what the pull left behind.
 *
 * **4. A warm start is the stability.** Given the previous solution, the layout
 * begins at rest and only the circles whose size changed, and their
 * neighbours, move. A cold re-solve after a ten per cent change moves hundreds
 * of county circles by up to 80 px and sends Connecticut to the other side of
 * Rhode Island; a warm one moves a handful by a few pixels. That, not the
 * seeds, is what keeps a circle where the reader last saw it.
 *
 * @module geo/Dorling
 */

import type { Feature, FeatureCollection, Polygon } from 'geojson'
import type { SizeOptions } from '../types'
import { SizeScale } from '../scales/SizeScale'
import { signedArea } from './HexLayout'

/**
 * Solve units across the long side of the frame.
 *
 * The plot width the solver was tuned in, so the constants below (a gap of 1,
 * a rest threshold of a quarter, a floor of 1.5) carry over unchanged.
 */
export const DORLING_SOLVE_SIDE = 960

/**
 * Solve units per emitted unit, so the long side leaves as 20 units: the size
 * of a hex layout, where the spherical reading of the coordinates is flat.
 */
export const DORLING_UNIT = 48

/** Vertices per emitted circle. Enough that no facet shows at any radius a map draws. */
export const DORLING_SIDES = 48

/**
 * The smallest radius, in pixels at the size the map opened at.
 *
 * Big enough to find and to hover with a mouse, small enough that the 48% of
 * US counties that sit on it at 960 px do not crowd their neighbours out of
 * place. Applied after the scale, so it never bends the scale itself: every
 * circle above the floor keeps an area exactly proportional to its value.
 */
export const DORLING_FLOOR_PX = 1.5

/** Largest default radius, as a share of the frame's short side. */
const MAX_RADIUS_SHARE = 0.12

/**
 * The least and the most that the fit's margin counts for when a seed beyond
 * the frame is kept, as shares of the frame's long side. See `dorlingPlane`.
 */
const OUTSIDE_TOLERANCE = [0.01, 0.05] as const

/**
 * Over-relaxation: a pair is pushed 20% further apart than its overlap. A
 * crowded cluster then clears in far fewer passes, for a small cost in how far
 * circles end up from their seeds.
 */
const RELAX = 1.2

/** A circle moving less than this in a pass, in solve units, is at rest. */
const REST = 0.25

/** The golden angle, in radians: successive multiples of it never line up. */
const GOLDEN_ANGLE = 2.399963

/** A box as `[x0, y0, x1, y1]`, with y growing downward. */
export type DorlingBox = [number, number, number, number]

export interface DorlingSolveOptions {
  /** Empty space kept between neighbouring circles, in solve units. Default 1. */
  gap?: number
  /**
   * Share of the way back to its seed a circle is pulled in the first pass,
   * fading linearly to zero over {@link DorlingSolveOptions.passes}. Default 0.02.
   */
  strength?: number
  /** Passes with the pull on. Default 120, or 30 for a warm start. */
  passes?: number
  /**
   * Push-only passes allowed after the pull has faded. Default 160.
   *
   * A ceiling, not a cost: a state or country map is at rest long before it.
   * A county map is not. Warm-started after a ten per cent change, the packing
   * needs 60 to 150 push-only passes to clear its crowded metro clusters, and
   * with 40 it stopped with up to a hundred pairs inside the gap and some of
   * them overlapping. On every map measured, whatever this budget left over sat
   * inside the gap without touching, and the solution's `overlap` reports it.
   */
  settle?: number
  /**
   * Overlap, in solve units, accepted as resolved. Default half the gap, so
   * circles can end a little closer than the gap asks but never touch.
   */
  tolerance?: number
  /**
   * Where the previous solution left each circle, in the same order. A warm
   * start begins there instead of at the seeds. Ignored unless both arrays
   * have one entry per circle.
   */
  from?: { x: ArrayLike<number>; y: ArrayLike<number> } | null
  /** Box every circle is kept inside, in solve units. */
  frame?: DorlingBox
}

export interface DorlingSolution {
  x: Float64Array
  y: Float64Array
  /** Passes run, at most `passes + settle`. */
  passes: number
  /**
   * The worst overlap the last pass found, in solve units, before it pushed
   * that pair apart. At or below the tolerance means the layout converged;
   * above it means the pass budget ran out first, which is worth a debug note.
   */
  overlap: number
}

/**
 * Pack circles near their seeds without overlap.
 *
 * Collisions are found with a uniform grid sized from the median circle, grown
 * until it has at most `4n + 64` cells. A circle is entered in every cell its
 * box touches, so one very large circle costs a few extra entries instead of
 * forcing a cell size that would put dozens of small circles in every bucket.
 *
 * @param sx Seed x per circle, in solve units.
 * @param sy Seed y per circle.
 * @param r Radius per circle, in solve units.
 * @throws if a seed, a radius or a warm-start position is not a finite number.
 *   One NaN makes the grid's extent NaN, and the loop that sizes the grid would
 *   then never end, so it is refused at the door instead.
 */
export function solveDorling(
  sx: ArrayLike<number>,
  sy: ArrayLike<number>,
  r: ArrayLike<number>,
  options: DorlingSolveOptions = {},
): DorlingSolution {
  const n = r.length
  const from =
    options.from && options.from.x.length === n && options.from.y.length === n
      ? options.from
      : null
  const gap = options.gap ?? 1
  const strength = options.strength ?? 0.02
  // A warm start begins at rest, so it needs a quarter of the budget.
  const passes = options.passes ?? (from ? 30 : 120)
  const settle = options.settle ?? 160
  const tolerance = options.tolerance ?? gap / 2
  const frame = options.frame

  const x = new Float64Array(n)
  const y = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    x[i] = from ? from.x[i] : sx[i]
    y[i] = from ? from.y[i] : sy[i]
    if (
      !Number.isFinite(x[i]) ||
      !Number.isFinite(y[i]) ||
      !Number.isFinite(sx[i]) ||
      !Number.isFinite(sy[i]) ||
      !(r[i] >= 0 && r[i] < Infinity)
    ) {
      throw new TypeError(
        `ApexMaps: Dorling circle ${i} has no finite position or radius. ` +
          'Leave regions the projection cannot place out of the solve.',
      )
    }
  }
  if (!n) return { x, y, passes: 0, overlap: 0 }

  // Sorting a typed array is numeric, unlike sorting a plain one.
  const sorted = Float64Array.from(r).sort()
  let size = 2 * (sorted[n >> 1] || 1) + gap
  const x0 = new Int32Array(n)
  const y0 = new Int32Array(n)
  const x1 = new Int32Array(n)
  const y1 = new Int32Array(n)
  let head = new Int32Array(0)
  let slot = new Int32Array(0)
  let items = new Int32Array(0)
  const px = new Float64Array(n)
  const py = new Float64Array(n)

  let pass = 0
  let rested = false
  let worst = 0
  for (; pass < passes + settle; pass++) {
    const pulling = pass < passes && !rested
    const pull = pulling ? strength * (1 - pass / passes) : 0
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (let i = 0; i < n; i++) {
      px[i] = x[i]
      py[i] = y[i]
      if (pull) {
        x[i] += (sx[i] - x[i]) * pull
        y[i] += (sy[i] - y[i]) * pull
      }
      const e = r[i] + gap
      if (x[i] - e < minX) minX = x[i] - e
      if (y[i] - e < minY) minY = y[i] - e
      if (x[i] + e > maxX) maxX = x[i] + e
      if (y[i] + e > maxY) maxY = y[i] + e
    }

    // The grid, as compressed rows from a counting sort. Stable, so the order
    // pairs are visited in, and with it the result, is deterministic.
    let cols = Math.floor((maxX - minX) / size) + 1
    let rows = Math.floor((maxY - minY) / size) + 1
    while (cols * rows > 4 * n + 64) {
      size *= 1.5
      cols = Math.floor((maxX - minX) / size) + 1
      rows = Math.floor((maxY - minY) / size) + 1
    }
    const cells = cols * rows
    if (head.length < cells + 1) {
      head = new Int32Array(cells + 1)
      slot = new Int32Array(cells)
    } else head.fill(0, 0, cells + 1)
    let count = 0
    for (let i = 0; i < n; i++) {
      // Half the gap on each side: two circles within reach of each other then
      // have boxes that overlap, so they always share at least one cell.
      const e = r[i] + gap / 2
      x0[i] = Math.floor((x[i] - e - minX) / size)
      y0[i] = Math.floor((y[i] - e - minY) / size)
      x1[i] = Math.floor((x[i] + e - minX) / size)
      y1[i] = Math.floor((y[i] + e - minY) / size)
      for (let cy = y0[i]; cy <= y1[i]; cy++) {
        for (let cx = x0[i]; cx <= x1[i]; cx++) {
          head[cy * cols + cx + 1]++
          count++
        }
      }
    }
    for (let c = 0; c < cells; c++) head[c + 1] += head[c]
    slot.set(head.subarray(0, cells))
    if (items.length < count) items = new Int32Array(count)
    for (let i = 0; i < n; i++) {
      for (let cy = y0[i]; cy <= y1[i]; cy++) {
        for (let cx = x0[i]; cx <= x1[i]; cx++) items[slot[cy * cols + cx]++] = i
      }
    }

    worst = 0
    for (let cy = 0; cy < rows; cy++) {
      for (let cx = 0; cx < cols; cx++) {
        const c = cy * cols + cx
        const end = head[c + 1]
        for (let a = head[c]; a < end; a++) {
          const i = items[a]
          for (let b = a + 1; b < end; b++) {
            const j = items[b]
            // A pair sharing several cells is handled once, in the first cell
            // both of them occupy.
            if (
              (x0[i] > x0[j] ? x0[i] : x0[j]) !== cx ||
              (y0[i] > y0[j] ? y0[i] : y0[j]) !== cy
            ) {
              continue
            }
            let dx = x[j] - x[i]
            let dy = y[j] - y[i]
            const reach = r[i] + r[j] + gap
            const d2 = dx * dx + dy * dy
            if (d2 >= reach * reach) continue
            let d = Math.sqrt(d2)
            const overlap = reach - d
            if (d < 1e-9) {
              // Coincident centres have no line between them, so they part along
              // an angle taken from the index, which keeps the result fixed. The
              // direction becomes a unit vector, and `d` with it, but the overlap
              // stays the full reach measured above: measured after the swap, a
              // pair whose reach is under one unit read as already clear, was
              // pushed the wrong way and was left on top of each other.
              const t = GOLDEN_ANGLE * (i + 1)
              dx = Math.cos(t)
              dy = Math.sin(t)
              d = 1
            }
            if (overlap > worst) worst = overlap
            const sum = r[i] + r[j]
            // Two zero radii have no proportion to split by; halve the move.
            const push = (overlap * RELAX) / d / (sum || 2)
            const pi = push * (sum ? r[j] : 1)
            const pj = push * (sum ? r[i] : 1)
            x[i] -= dx * pi
            y[i] -= dy * pi
            x[j] += dx * pj
            y[j] += dy * pj
          }
        }
      }
    }

    let moved = 0
    for (let i = 0; i < n; i++) {
      if (frame) {
        // Kept inside the box the real map was fitted to, so the plot never
        // crops a circle the packing pushed out past the coast.
        x[i] = Math.min(Math.max(x[i], frame[0] + r[i]), Math.max(frame[2] - r[i], frame[0] + r[i]))
        y[i] = Math.min(Math.max(y[i], frame[1] + r[i]), Math.max(frame[3] - r[i], frame[1] + r[i]))
      }
      const m = Math.abs(x[i] - px[i]) + Math.abs(y[i] - py[i])
      if (m > moved) moved = m
    }
    if (worst <= tolerance && (!pulling || moved <= REST)) {
      pass++
      break
    }
    // At rest with overlap left over: stop pulling and clear it.
    if (pulling && moved <= REST) rested = true
  }
  return { x, y, passes: pass, overlap: worst }
}

/**
 * A circle as a closed polygon ring, wound the way `HexLayout` winds its cells
 * so ingest never has to repair it.
 *
 * Measured rather than reasoned about, for the reason `HexLayout` gives: the
 * winding that comes out depends on the start angle and on which way y grows,
 * and getting it backwards renders the circle as the whole plane minus the
 * circle.
 */
export function circleRing(
  cx: number,
  cy: number,
  r: number,
  sides = DORLING_SIDES,
): Array<[number, number]> {
  const ring: Array<[number, number]> = []
  for (let k = 0; k < sides; k++) {
    const t = (k / sides) * 2 * Math.PI
    ring.push([cx + r * Math.cos(t), cy + r * Math.sin(t)])
  }
  ring.push([ring[0][0], ring[0][1]])
  if (signedArea(ring) > 0) ring.reverse()
  return ring
}

/**
 * Share of the placed regions' area the circles cover by default.
 *
 * Half, up to 300 regions, falling to three tenths from 2,000, on a log scale
 * between. At half, a county map is left with over a hundred overlapping pairs
 * and circles spilling 30 px past the frame, because nearly half the counties
 * sit on the floor and the floor is not in the budget.
 */
export function dorlingFill(regions: number): number {
  if (regions <= 300) return 0.5
  if (regions >= 2000) return 0.3
  const t = Math.log(regions / 300) / Math.log(2000 / 300)
  return 0.5 - 0.2 * t
}

/** Default gap between circles, in pixels at the size the map opened at. */
export function dorlingGap(regions: number): number {
  // Half a pixel on a county map, where a whole one is two thirds of the
  // floor's radius and the packing spends most of its room on gaps.
  return regions >= 2000 ? 0.5 : 1
}

/** One region's seed, in geography pixels at k = 1. */
export interface DorlingSeed {
  /** Projected centroid of the region's largest part. */
  x: number
  y: number
  /** Projected area of the whole region, in square pixels. */
  area: number
}

/** Seeds moved into the solve plane, with the regions that could not be placed. */
export interface DorlingPlane {
  /** Index into the caller's seeds of each placed region, in solve order. */
  placed: number[]
  /**
   * Index into the caller's seeds of each region left out: no finite seed, or
   * a seed outside the frame.
   */
  unplaced: number[]
  /** The part of {@link unplaced} left out for lying outside the frame. */
  outside: number[]
  /** Seeds in solve units, one per placed region. */
  sx: Float64Array
  sy: Float64Array
  /** Projected area in square solve units, one per placed region. */
  area: Float64Array
  /** `[0, 0, width, height]` in solve units; the long side is {@link DORLING_SOLVE_SIDE}. */
  frame: DorlingBox
  /** Solve units per geography pixel. Pixel options are multiplied by it. */
  s: number
}

/**
 * Move seeds from geography pixels into the solve plane.
 *
 * A seed outside the frame is left out too. The frame is not always the
 * extent of the data: a pack's recommended bounds frame metropolitan France or
 * continental Europe on purpose, and a `view.fit` box frames whatever the
 * caller chose. The geography view does not show those regions in the frame,
 * and the solver's frame clamp would press each one flat against the nearest
 * edge, over pixels that belong to another region. Left out, they are named
 * by the same coverage note as a territory `albersUsa` cannot draw.
 *
 * A region cut by the frame's edge can have its seed just beyond it, and the
 * geography view still draws it in the margin the fit keeps around the frame
 * (Crete, under the European bounds, sits in the bottom padding). Such a seed
 * is kept, and the clamp moves its circle in by no more than that margin. The
 * margin counts for at least one percent of the frame and at most five, so a
 * frame with no padding still keeps a region straddling its edge, and a very
 * wide padding does not pile the regions beyond a `view.fit` box onto its edge.
 *
 * @param frame The box the geography was fitted to, in pixels at k = 1. The
 *   circles are framed by the same box, so they land on the pixels the
 *   geography covered at any container size.
 * @param margin The padding the fit kept around `frame` on each side, in
 *   pixels: one number for all four, or `[top, right, bottom, left]`.
 */
export function dorlingPlane(
  seeds: readonly DorlingSeed[],
  frame: DorlingBox,
  margin: number | readonly [number, number, number, number] = 0,
): DorlingPlane {
  const width = frame[2] - frame[0]
  const height = frame[3] - frame[1]
  const long = Math.max(width, height)
  // A frame with no extent is a map with no area to pack into: every region is
  // unplaced rather than piled onto one point.
  const usable = Number.isFinite(long) && long > 0
  const s = usable ? DORLING_SOLVE_SIDE / long : 1
  const sides = typeof margin === 'number' ? [margin, margin, margin, margin] : margin
  const [top, right, bottom, left] = sides.map((side) =>
    usable
      ? Math.min(
          Math.max(Number.isFinite(side) ? side : 0, long * OUTSIDE_TOLERANCE[0]),
          long * OUTSIDE_TOLERANCE[1],
        )
      : 0,
  )

  const placed: number[] = []
  const unplaced: number[] = []
  const outside: number[] = []
  seeds.forEach((seed, i) => {
    if (!usable || !Number.isFinite(seed?.x) || !Number.isFinite(seed?.y)) {
      unplaced.push(i)
    } else if (
      seed.x < frame[0] - left ||
      seed.x > frame[2] + right ||
      seed.y < frame[1] - top ||
      seed.y > frame[3] + bottom
    ) {
      unplaced.push(i)
      outside.push(i)
    } else {
      placed.push(i)
    }
  })

  const sx = new Float64Array(placed.length)
  const sy = new Float64Array(placed.length)
  const area = new Float64Array(placed.length)
  placed.forEach((index, i) => {
    const seed = seeds[index]
    sx[i] = (seed.x - frame[0]) * s
    sy[i] = (seed.y - frame[1]) * s
    area[i] = Number.isFinite(seed.area) && seed.area > 0 ? seed.area * s * s : 0
  })

  return {
    placed,
    unplaced,
    outside,
    sx,
    sy,
    area,
    frame: usable ? [0, 0, width * s, height * s] : [0, 0, 0, 0],
    s,
  }
}

export interface DorlingRadiiOptions {
  /**
   * The bubble size object. `field` is not read here (values arrive already
   * read); `scale`, `range` and `domain` keep their bubble meanings, with
   * `range` in pixels at the size the map opened at.
   */
  size?: SizeOptions
  /**
   * The largest radius, in solve units, frozen from an earlier solve so that
   * an update compares against the same scale. Computed when absent.
   */
  rMax?: number
}

export interface DorlingRadii {
  /** Radius per placed region, in solve units. */
  r: Float64Array
  /** Radius the top of the domain maps to, in solve units. */
  rMax: number
  /** The floor, in solve units. */
  floor: number
  /** The scale the radii came from, in solve units, for a size legend. */
  scale: SizeScale
  /** Regions with no finite value, drawn at the floor. */
  missing: number
  /** Regions with a negative value, drawn at the floor. */
  negative: number
}

/**
 * Radii for the placed regions, area proportional to value.
 *
 * The default range is `[0, rMax]` under a square-root scale, which is
 * `r = k * sqrt(v)`: area-true from zero. `k` is chosen so the circles cover
 * {@link dorlingFill} of the area of the placed regions that have a positive
 * value. Only those, because a region with nothing to show (Antarctica on a
 * population map) would otherwise inflate the budget for everyone else. The
 * largest circle is capped at 12% of the frame's short side.
 *
 * The domain is `[0, largest value]` unless given. Zero is forced at the
 * bottom, rather than the bubble scale's `min(0, smallest)`, so that one
 * negative row cannot shift every other radius. When a domain is given, `rMax`
 * is what the top of that domain would get, so `k` is unchanged and the data
 * still fills its share; a domain above the data simply leaves room to grow.
 *
 * @param values One per placed region, in the plane's order.
 */
export function dorlingRadii(
  values: ArrayLike<number | null | undefined>,
  plane: Pick<DorlingPlane, 'area' | 'frame' | 's'>,
  options: DorlingRadiiOptions = {},
): DorlingRadii {
  const n = values.length
  const { size = {} } = options
  const floor = DORLING_FLOOR_PX * plane.s

  let sum = 0
  let vMax = 0
  let land = 0
  let missing = 0
  let negative = 0
  for (let i = 0; i < n; i++) {
    const v = values[i]
    if (typeof v !== 'number' || !Number.isFinite(v)) missing++
    else if (v < 0) negative++
    else if (v > 0) {
      sum += v
      land += plane.area[i] ?? 0
      if (v > vMax) vMax = v
    }
  }

  const domain: [number, number] = size.domain ?? [0, vMax]
  const top = domain[1]
  let rMax: number
  if (size.range) rMax = size.range[1] * plane.s
  else if (options.rMax != null && Number.isFinite(options.rMax)) rMax = options.rMax
  else {
    const k = sum > 0 && land > 0 ? Math.sqrt((dorlingFill(n) * land) / (Math.PI * sum)) : 0
    const cap = MAX_RADIUS_SHARE * Math.min(plane.frame[2] - plane.frame[0], plane.frame[3] - plane.frame[1])
    rMax = Math.min(k * Math.sqrt(Math.max(top, 0)), cap)
    if (!(rMax > 0)) rMax = 0
  }

  const range: [number, number] = size.range
    ? [size.range[0] * plane.s, size.range[1] * plane.s]
    : [0, rMax]
  const scale = new SizeScale([], { scale: 'sqrt', ...size, range, domain })
  // A domain with no extent has no proportion to draw: the size scale would put
  // every value at half the range, so everything sits on the floor instead.
  const flat = !(domain[1] > domain[0])

  // A region with no value, or one the domain cannot place, is drawn at the
  // smallest size a value could have: the bottom of the range, which is the
  // floor unless the caller asked for a larger minimum.
  const least = Math.max(range[0], floor)
  const r = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const radius = flat ? null : scale.radius(values[i])
    r[i] = radius == null ? least : Math.max(radius, floor)
  }
  return { r, rMax, floor, scale, missing, negative }
}

/** One region to draw as a circle: what its feature carries over. */
export interface DorlingRegion {
  key: string
  id?: string | number
  /** Kept by reference, so joins and tooltips read the real region's fields. */
  properties: Record<string, unknown>
}

export interface DorlingBuildInput {
  /** One per seed the plane was built from, in the same order. */
  regions: readonly DorlingRegion[]
  plane: DorlingPlane
  /** One per region, in the same order as `regions` (placed or not). */
  values: ArrayLike<number | null | undefined>
  size?: SizeOptions
  /** Pixels at the size the map opened at. Default {@link dorlingGap}. */
  gap?: number
  /** See {@link DorlingRadiiOptions.rMax}. */
  rMax?: number
  /** Positions of the previous solve on this plane, for a warm start. */
  from?: { x: ArrayLike<number>; y: ArrayLike<number> } | null
}

export interface DorlingBuild {
  /** One circle per placed region, in units, wound for ingest. */
  collection: FeatureCollection<Polygon>
  /**
   * The frame in units, as `[west, south, east, north]` with y growing down, for
   * `meta.bounds`: fitted through the identity projection, one unit is exactly
   * the geography's own scale.
   */
  bounds: DorlingBox
  /**
   * Keys of the regions left out (no finite seed, or a seed outside the
   * frame), for `meta.layout.unplaced`.
   */
  unplaced: string[]
  /** In solve units, in plane order. Pass `x` and `y` back as `from` next time. */
  solution: DorlingSolution & Pick<DorlingRadii, 'r' | 'rMax' | 'scale' | 'missing' | 'negative'>
}

/** Seeds, values and options in; circles out, ready to ingest as a layout. */
export function buildDorling(input: DorlingBuildInput): DorlingBuild {
  const { regions, plane } = input
  const placedValues = plane.placed.map((index) => input.values[index])
  const radii = dorlingRadii(placedValues, plane, { size: input.size, rMax: input.rMax })
  const gap = (input.gap ?? dorlingGap(plane.placed.length)) * plane.s
  const solved = solveDorling(plane.sx, plane.sy, radii.r, {
    gap,
    frame: plane.frame,
    from: input.from,
  })

  const features: Array<Feature<Polygon>> = plane.placed.map((index, i) => {
    const region = regions[index]
    const ring = circleRing(
      solved.x[i] / DORLING_UNIT,
      solved.y[i] / DORLING_UNIT,
      radii.r[i] / DORLING_UNIT,
    )
    const feature: Feature<Polygon> = {
      type: 'Feature',
      properties: region.properties,
      geometry: { type: 'Polygon', coordinates: [ring] },
    }
    if (region.id != null) feature.id = region.id
    return feature
  })

  return {
    collection: { type: 'FeatureCollection', features },
    bounds: [0, 0, plane.frame[2] / DORLING_UNIT, plane.frame[3] / DORLING_UNIT],
    unplaced: plane.unplaced.map((index) => regions[index].key),
    solution: {
      ...solved,
      r: radii.r,
      rMax: radii.rMax,
      scale: radii.scale,
      missing: radii.missing,
      negative: radii.negative,
    },
  }
}
