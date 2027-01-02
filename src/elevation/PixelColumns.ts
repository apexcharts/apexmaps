/**
 * The height half of a pixel series: its dots standing up as columns under
 * the map's tilt, or off a globe as radial spikes.
 *
 * The series (`series/Pixel`, in the core) keeps the lattice and the flat
 * dots, and feeds this class every place it lays a dot down (the
 * `ColumnSink` calls in its `buildGeo`). The flat region path stays exactly
 * what it was, the element hover, focus and selection address; the columns
 * are drawn over it as faces of their own, one path per lattice row, region
 * and face, back row first. Each face carries its region's identity, so the
 * pointer names whichever column is painted on top, which is the one the
 * reader sees.
 *
 * Each run of columns (one lattice row of one region) is kept as the places
 * its dots stand and a height per dot, and faces are built from whatever
 * heights they are handed. That is what lets the map grow and tween them
 * (`ColumnMotion`), raise a hovered region in a copy, lay a muted class
 * flat, and stand binned points (`height.data`) at a height per dot, all
 * without resampling anything.
 *
 * Built whenever a pixel series has `height`, even where it cannot stand
 * (`columns` false: a screen grid, or an untilted flat map), so the tooltip,
 * the table and the description still report the height.
 *
 * @module elevation/PixelColumns
 */
import type { BinTotals } from '../geo/Hexbin'
import type { LatticeSpec } from '../geo/PixelGrid'
import type { SizeScale } from '../scales/SizeScale'
import type { ColumnPixels, ElevationKit, PixelColumnsView } from '../modules/hosts'
import type {
  HexbinAggregate,
  LonLat,
  NormalizedFeature,
  PixelHeightOptions,
  PixelShape,
} from '../types'
import type { ColumnFaceSpec as RenderedFace } from './ColumnLayer'
import { prismFaces } from './prism'
import type { PrismFace, PrismFaces } from './prism'
import {
  autoHeightCap,
  CAP_WARN_SHARE,
  clamp01,
  columnShades,
  DEFAULT_SHADING,
  heightOptionsOf,
  radialAutoCap,
  rangeCap,
  rangeCapWarning,
} from './shared'

/**
 * Half a radial spike's base on a globe's lattice, in world units: thin enough
 * that neighbouring dots' spikes stay apart at the limb, where they crowd.
 */
const RADIAL_HALF = 1.7
/** The height key's tallest reference column, in screen pixels. */
const KEY_TALLEST = 64
/**
 * Column faces past which the motion budget (`utils/motion`) stops animating
 * geometry, so the columns appear without growing.
 */
const FACE_BUDGET = 4000
/** A dot smaller than this, in world units, is below a pixel and not drawn (`series/Pixel`). */
const MIN_DOT = 0.15
const SQRT3_2 = Math.sqrt(3) / 2

/**
 * One face of the columns, as the renderer draws it (keyed `row:featureKey:face`),
 * plus which face it is.
 */
export interface ColumnFaceSpec extends RenderedFace {
  /**
   * Which face: a column's sides and top, or on a globe a radial spike's
   * whole outline (`spike`) and its shaded half (`shade`).
   */
  face: PrismFace | 'top' | 'spike' | 'shade'
}

/**
 * How tall each dot's column is drawn, in world units: one array per lattice
 * row of one region, keyed as the run is (`row:featureKey`), one entry per dot
 * in the run's order. What the grow and the tweens interpolate.
 */
export type ColumnHeights = Map<string, Float64Array>

/** One reference column in the height key. */
export interface HeightKeyEntry {
  value: number
  label: string
  /** Drawn height in screen pixels at the zoom the key was made for. */
  height: number
}

/** One lattice row of one region's columns: where each dot stands, and how tall. */
interface ColumnRun {
  /** `row:featureKey`, stable while the lattice is, which is what a tween follows. */
  key: string
  row: number
  index: number
  featureKey: string
  /** The centre of each dot's base in world space, as x, y pairs. */
  at: number[]
  /** Each dot's drawn height at rest, in world units, before legend muting. */
  heights: Float64Array
  /** Where the run sits, for the order of the grow: the mean of its dots. */
  centre: [number, number]
  /**
   * On a globe, where a run is a whole region: each dot's depth (the cosine of
   * its angle from the centre of the view, below 0 behind the globe), and the
   * dots in order from the furthest to the nearest, which is how they paint.
   */
  depth?: Float64Array
  order?: Uint32Array
}

/** A run while the series lays its dots down. */
interface RunDraft {
  run: ColumnRun
  heights: number[]
  depth: number[]
}

/** `height.data` binned onto the dots. */
interface Binned {
  /** Each dot's aggregate, by lattice cell (`row:col`). */
  dots: Map<string, number | null>
  /** Each region's aggregate over every point on its dots, by feature index. */
  regions: Map<number, number | null>
  /** Points with no position. */
  unplaced: number
  /** Points with no dot within a step of them. */
  outside: number
  /** Points missing the number the aggregate needs. */
  missing: number
}

/** A drawn column's footprint, kept for the occlusion check in `advise`. */
interface ColumnDot {
  index: number
  row: number
  x: number
  /** World y of the base's centre, and of the top's. */
  base: number
  top: number
}

type Shades = Map<string, ReturnType<typeof columnShades>>

export class PixelColumns implements PixelColumnsView {
  /** `height` as configured. */
  readonly options: PixelHeightOptions
  /**
   * Whether the dots stand up as columns: height, on a geo grid, on a flat map
   * that is tilted, or on a globe. Anywhere else a height is reported and
   * drawn flat.
   */
  readonly columns: boolean

  private readonly series: ColumnPixels
  private readonly kit: ElevationKit
  /** The tallest column in world units, as the map worked it out in its latest fit. */
  private readonly capGiven: () => number | undefined
  /** The columns as last built, back row first. */
  private runs: ColumnRun[] = []
  private columnDots: ColumnDot[] = []
  /** Half a column's width, and how far its top and base reach above and below their centres. */
  private columnHalf = 0
  private columnReach = 0
  /** How much the ground is shortened: the cosine of the tilt the columns were built at. */
  private columnSquash = 1
  /** Height in data units per feature index, and its scale, read on demand. */
  private heightValues: Map<number, number | null> | null = null
  private heightScaleCache: SizeScale | null = null
  /** `height.data` binned onto the dots, worked out on demand. */
  private binnedCache: Binned | null = null
  /** While the series lays its dots down: the runs by region and row, and what they stand at. */
  private drafts = new Map<number, Map<number, RunDraft>>()
  private draftBinned: Binned | null = null
  private draftIndex = -1
  private draftHeight = 0

  constructor(series: ColumnPixels, kit: ElevationKit, capGiven: () => number | undefined) {
    this.series = series
    this.kit = kit
    this.capGiven = capGiven
    this.options = heightOptionsOf(series.config) ?? {}
    const viewport = series.viewport
    this.columns = series.grid === 'geo' && (viewport.isGlobeView || viewport.tilt > 0)

    const warnings = series.warnings
    if (series.grid === 'screen') {
      warnings.push(
        "height is drawn flat on grid: 'screen', whose lattice is resampled as the reader zooms and would regrow every column at each level; use grid: 'geo' for columns",
      )
    } else if (!viewport.isGlobeView && !(viewport.tilt > 0)) {
      // A globe needs no tilt: it is already seen from the side, and its
      // dots stand radially off the sphere as spikes instead.
      warnings.push(
        'height needs a tilted view, and geo.view.tilt is 0 here: looked at from straight above, every column is seen end on. The dots are drawn flat',
      )
    }
    const spherical = series.spherical
    const held =
      this.columns &&
      rangeCapWarning(viewport, this.options.range, spherical, spherical ? 'spike' : 'column')
    if (held) warnings.push(held)
    if (this.options.data && this.options.per != null) {
      warnings.push(
        'height.per is ignored when height.data is given: each dot already stands at the points binned onto it, so there is no region value to share out',
      )
    }
  }

  /**
   * Whether the height stands off a globe as a radial spike per dot rather
   * than as columns under a tilt. A run is then a whole region, whose dots
   * paint far to near, and its faces are a spike's two halves on the near
   * side and again behind the globe, where only what clears the limb shows.
   */
  get radial(): boolean {
    return this.columns && this.series.spherical
  }

  private get shape(): PixelShape {
    return this.series.shape
  }

  /** The globe's disc in world space, which the far spikes are clipped outside of. */
  disc(): { cx: number; cy: number; r: number } | null {
    const vp = this.series.viewport
    const centre = vp.project(vp.subObserver())
    const r = vp.projection?.scale()
    if (!centre || !r || !(r > 0)) return null
    return { cx: centre[0], cy: centre[1], r }
  }

  // --- the build sink --------------------------------------------------------

  begin(half: number, squash: number): void {
    this.runs = []
    this.columnDots = []
    this.drafts = new Map()
    this.draftIndex = -1
    this.columnHalf = this.radial ? Math.min(RADIAL_HALF, half) : half
    this.columnReach = (this.shape === 'hexagon' ? half / SQRT3_2 : half) * squash
    this.columnSquash = squash
    // With `data`, each dot stands at what was binned onto it; otherwise every
    // dot stands at its region's height.
    this.draftBinned = this.binned()
  }

  dot(
    index: number,
    row: number,
    col: number,
    x: number,
    y: number,
    depth: number,
    _hidden: boolean,
  ): void {
    const radial = this.radial
    const binned = this.draftBinned
    const feature = this.series.geo.features[index]
    if (index !== this.draftIndex) {
      this.draftIndex = index
      this.draftHeight =
        feature && !binned ? this.drawnHeight(this.heights().get(index) ?? null) : 0
    }
    const e = binned ? this.drawnHeight(binned.dots.get(`${row}:${col}`) ?? null) : this.draftHeight
    if (!radial) this.columnDots.push({ index, row, x, base: y, top: y - e })
    // Keyed by row: a region's places arrive in row order from the scan, but
    // a small neighbour's dot can be handed over out of it. Every region gets
    // its runs, flat or not, so a region rising off the ground (or falling
    // back to it) has dots to tween.
    //
    // On a globe a run is the whole region instead, every dot of it whether
    // it faces the reader or not: a dot behind the globe can still stand a
    // spike past the limb, and a run that kept only the dots in view would
    // change its length at every turn and restart any tween in progress.
    const runRow = radial ? 0 : row
    let rows = this.drafts.get(index)
    if (!rows) this.drafts.set(index, (rows = new Map()))
    let entry = rows.get(runRow)
    if (!entry) {
      const featureKey = feature ? String(feature.key || feature.index) : String(index)
      entry = {
        run: {
          key: radial ? featureKey : `${row}:${featureKey}`,
          row: runRow,
          index,
          featureKey,
          at: [],
          heights: new Float64Array(0),
          centre: [0, 0],
        },
        heights: [],
        depth: [],
      }
      rows.set(runRow, entry)
    }
    entry.run.at.push(x, y)
    entry.heights.push(e)
    if (radial) entry.depth.push(depth)
  }

  end(): void {
    const radial = this.radial
    for (const rows of this.drafts.values()) {
      for (const { run, heights, depth } of rows.values()) {
        run.heights = Float64Array.from(heights)
        let x = 0
        let y = 0
        let n = 0
        for (let i = 0; i < run.at.length; i += 2) {
          // A globe's region sits where its visible dots are, when it has any.
          if (radial && depth[i / 2] < 0 && depth.some((c) => c >= 0)) continue
          x += run.at[i]
          y += run.at[i + 1]
          n++
        }
        run.centre = [x / n, y / n]
        if (radial) {
          run.depth = Float64Array.from(depth)
          run.order = Uint32Array.from(depth.map((_, i) => i)).sort((a, b) => depth[a] - depth[b])
        }
        this.runs.push(run)
      }
    }
    this.drafts = new Map()
    this.draftBinned = null
    if (radial) {
      // Far to near, by the mean depth of each region's dots: the region
      // elements are reordered as the globe turns, and the dots inside each
      // paint far to near already.
      const mean = (run: ColumnRun) => {
        let sum = 0
        for (const c of run.depth ?? []) sum += c
        return run.depth?.length ? sum / run.depth.length : 0
      }
      const depthOf = new Map(this.runs.map((run) => [run, mean(run)]))
      this.runs.sort((a, b) => depthOf.get(a)! - depthOf.get(b)! || a.index - b.index)
      return
    }
    // Back to front. Columns in one row never overlap sideways (a dot is at
    // most a step wide) and a column can only rise over the rows behind it, so
    // painting rows in ascending order is exact. Within a row the order is
    // fixed by the feature, so an update never reorders the faces.
    this.runs.sort((a, b) => a.row - b.row || a.index - b.index)
  }

  /** A new projection: the automatic tallest column is measured again, and points binned again. */
  reset(): void {
    this.heightValues = null
    this.heightScaleCache = null
    this.binnedCache = null
  }

  // --- faces ----------------------------------------------------------------

  /**
   * The columns' faces, back row first and, within a row, sides before tops:
   * the order they have to be painted in. Empty when the dots lie flat.
   *
   * The top keeps the region's exact fill, so it matches the legend swatch.
   * The sides are that fill shaded by `height.shading`, darker on a light or
   * mid class and lighter on a dark one, where darkening shows nothing.
   */
  columnFaces(heights?: ColumnHeights, keep?: ReadonlySet<string>): ColumnFaceSpec[] {
    if (!this.columns) return []
    this.series.ensureBuilt()
    const drawn = heights ?? this.columnHeights()
    const shades: Shades = new Map()
    const out: ColumnFaceSpec[] = []
    for (const run of this.runs) {
      const h = drawn.get(run.key) ?? run.heights
      this.facesOf(run, h, 0, keep?.has(run.key) ?? false, shades, out)
    }
    return out
  }

  /**
   * How tall every dot's column stands at rest, by run: the heights the data
   * asks for, with the regions in a legend-muted class laid flat. Muting a
   * tall class is then a way to see what its columns were hiding.
   */
  columnHeights(): ColumnHeights {
    const out: ColumnHeights = new Map()
    if (!this.columns) return out
    this.series.ensureBuilt()
    const flat = this.flatRegions()
    for (const run of this.runs) {
      out.set(run.key, flat.has(run.index) ? new Float64Array(run.heights.length) : run.heights)
    }
    return out
  }

  /** The regions in a legend-muted class, whose columns lie flat. */
  private flatRegions(): Set<number> {
    const flat = new Set<number>()
    if (this.series.mutedClasses.size) {
      for (const feature of this.series.geo.features) {
        if (this.isMuted(feature)) flat.add(feature.index)
      }
    }
    return flat
  }

  /** Whether a region's class is muted in the legend, which lays its columns flat. */
  private isMuted(feature: NormalizedFeature): boolean {
    const series = this.series
    if (!series.mutedClasses.size) return false
    const value = series.valueFor(feature)
    return value != null && series.mutedClasses.has(series.scale.classIndex(value))
  }

  /** Where each run sits, by run key: the grow ripples out in order of this. */
  columnCentres(): Map<string, [number, number]> {
    if (this.columns) this.series.ensureBuilt()
    return new Map(this.runs.map((run) => [run.key, run.centre]))
  }

  /**
   * One region's columns raised by `lift` world units, for the hover and
   * focus overlay: every dot stands `lift` taller than it is drawn now, so a
   * region lying flat rises too.
   *
   * @param heights The heights drawn now, which mid-grow are not the resting ones.
   */
  liftFaces(feature: NormalizedFeature, lift: number, heights?: ColumnHeights): ColumnFaceSpec[] {
    if (!this.columns || !(lift > 0)) return []
    this.series.ensureBuilt()
    const drawn = heights ?? this.columnHeights()
    const shades: Shades = new Map()
    const out: ColumnFaceSpec[] = []
    for (const run of this.runs) {
      if (run.index !== feature.index) continue
      this.facesOf(run, drawn.get(run.key) ?? run.heights, lift, false, shades, out)
    }
    return out
  }

  /** The face colours for a region's fill, worked out once per fill. */
  private shadesFor(base: string, shades: Shades): ReturnType<typeof columnShades> {
    let shade = shades.get(base)
    if (!shade) {
      shade = columnShades(base, clamp01(this.options.shading ?? DEFAULT_SHADING), this.kit)
      shades.set(base, shade)
    }
    return shade
  }

  /**
   * The faces of one run at the given heights, appended to `out`: the sides,
   * then the top. A dot at zero height adds nothing, since its top is the flat
   * dot the region path already draws.
   *
   * @param add World units added to every dot, for the lift.
   * @param keep Emit the faces even when every dot is flat, with empty outlines,
   *   so a tween that passes through zero keeps the same faces throughout.
   */
  private facesOf(
    run: ColumnRun,
    heights: Float64Array,
    add: number,
    keep: boolean,
    shades: Shades,
    out: ColumnFaceSpec[],
  ): void {
    const feature = this.series.geo.features[run.index]
    if (!feature) return
    if (run.depth && run.order) {
      this.spikeFacesOf(feature, run, heights, add, keep, shades, out)
      return
    }
    const { dotPath, dotTail } = this.kit
    const precision = 3
    const half = this.columnHalf
    const names = sideNames(this.shape)
    const sides = names.map(() => '')
    let top = ''
    // Most runs stand at one height (every dot is its region's value), so the
    // face outlines are worked out once per height rather than once per dot.
    let lastHeight = Number.NaN
    let faces: PrismFaces | null = null
    const at = run.at
    for (let i = 0; i < heights.length; i++) {
      const e = (heights[i] ?? 0) + add
      if (!(e > 0)) continue
      if (e !== lastHeight || !faces) {
        faces = prismFaces(this.shape, half, e, this.columnSquash, precision, dotTail)
        lastHeight = e
      }
      const x = at[2 * i]
      const y = at[2 * i + 1]
      top += dotPath(x, y, faces.top, precision)
      for (let s = 0; s < faces.sides.length; s++) {
        sides[s] += dotPath(x, y, faces.sides[s].tail, precision)
      }
    }
    if (!top && !keep) return

    const base = this.series.fillFor(feature)
    const shade = this.shadesFor(base, shades)
    const common = { item: run.index, featureKey: run.featureKey, row: run.row }
    names.forEach((face, s) => {
      out.push({
        ...common,
        key: `${run.key}:${face}`,
        face,
        d: sides[s],
        fill: face === 'right' ? shade.shaded : shade.lit,
      })
    })
    out.push({
      ...common,
      key: `${run.key}:top`,
      face: 'top',
      d: top,
      fill: base,
      stroke: shade.rim,
    })
  }

  /**
   * One globe region's radial spikes at the given heights, appended to `out`:
   * the whole outlines and then the shaded halves of the spikes on the near
   * side, and the same for the spikes behind the globe that clear the limb,
   * which the renderer clips to the outside of the disc. Each spike's tip is
   * its base scaled out from the disc's centre by `1 + height / radius`, exact
   * on an orthographic globe, which scales radially.
   *
   * @param add World units added to every spike, for the lift. The lifted
   *   copy is drawn unclipped, so it leaves out the spikes behind the globe.
   */
  private spikeFacesOf(
    feature: NormalizedFeature,
    run: ColumnRun,
    heights: Float64Array,
    add: number,
    keep: boolean,
    shades: Shades,
    out: ColumnFaceSpec[],
  ): void {
    const vp = this.series.viewport
    const centre = vp.project(vp.subObserver())
    const r = vp.projection?.scale() ?? 0
    const depth = run.depth
    const order = run.order
    if (!centre || !(r > 0) || !depth || !order) return
    const [cx, cy] = centre
    const half = this.columnHalf
    const at = run.at
    const near = { whole: '', shade: '' }
    const far = { whole: '', shade: '' }
    for (const i of order) {
      const e = (heights[i] ?? 0) + add
      if (!(e > 0)) continue
      const behind = depth[i] < 0
      if (behind && add > 0) continue
      const x = at[2 * i]
      const y = at[2 * i + 1]
      const ox = (x - cx) / r
      const oy = (y - cy) / r
      const s = Math.hypot(ox, oy)
      // Behind the globe only what stands past the limb shows.
      if (behind && !(s * (1 + e / r) > 1)) continue
      const tx = ox * e
      const ty = oy * e
      if (Math.hypot(tx, ty) < MIN_DOT) continue
      // The right-hand side as the spike leans, for the shaded half. At the
      // centre of the disc the lean is undefined and the spike shows nothing.
      const ux = s > 1e-9 ? ox / s : 0
      const uy = s > 1e-9 ? oy / s : -1
      const px = -uy * half
      const py = ux * half
      const tip = `L${r3(x + tx)},${r3(y + ty)}L${r3(x + px)},${r3(y + py)}Z`
      const into = behind ? far : near
      into.whole += `M${r3(x - px)},${r3(y - py)}${tip}`
      into.shade += `M${r3(x)},${r3(y)}${tip}`
    }
    if (!near.whole && !far.whole && !keep) return

    const base = this.series.fillFor(feature)
    const shade = this.shadesFor(base, shades)
    const common = { item: run.index, featureKey: run.featureKey, row: run.row }
    const push = (side: typeof near, farSide: boolean) => {
      if (!side.whole && !keep) return
      const prefix = farSide ? 'far-' : ''
      out.push(
        {
          ...common,
          key: `${run.key}:${prefix}spike`,
          face: 'spike',
          d: side.whole,
          fill: base,
          far: farSide,
        },
        {
          ...common,
          key: `${run.key}:${prefix}shade`,
          face: 'shade',
          d: side.shade,
          fill: shade.shaded,
          far: farSide,
        },
      )
    }
    push(far, true)
    push(near, false)
  }

  // --- the key and the numbers ---------------------------------------------

  /**
   * Reference columns for the height key, shortest first, in screen pixels at
   * `zoom`: round values, as the bubble size key picks them, and no taller
   * than the key has room for. Columns ride the zoom, so the map asks again
   * when the reader crosses a zoom level. Empty when no columns are drawn.
   */
  heightKey(zoom = 1, tallest = KEY_TALLEST, format?: (value: number) => string): HeightKeyEntry[] {
    if (!this.columns) return []
    const scale = this.heightScale()
    if (!scale) return []
    const k = zoom > 0 ? zoom : 1
    let max = scale.domain[1]
    let entries = scale.legendEntries(3, format, max)
    // Halved until the tallest fits: a key taller than the legend around it
    // would be a second map rather than a caption for this one.
    for (let i = 0; i < 24 && entries.length && entries[0].radius * k > tallest; i++) {
      max /= 2
      entries = scale.legendEntries(3, format, max)
    }
    return entries
      .filter((e) => e.radius * k > 0)
      .map((e) => ({ value: e.value, label: e.label, height: e.radius * k }))
      .reverse()
  }

  /**
   * How many column faces are drawn at rest, which is what the motion budget
   * counts: past it the columns appear without growing.
   */
  columnFaceCount(): number {
    if (!this.columns) return 0
    this.series.ensureBuilt()
    // A radial run is a region: a spike and its shade, near and far.
    const perRun = this.radial ? 4 : sideNames(this.shape).length + 1
    let count = 0
    for (const run of this.runs) if (run.heights.some((e) => e > 0)) count += perRun
    return count
  }

  /**
   * What a region's height shows, in data units: its value (or its share per
   * dot with `per: 'dot'`, or its points combined with `data`), or null when it
   * has none.
   */
  heightFor(feature: NormalizedFeature): number | null {
    return this.heights().get(feature.index) ?? null
  }

  /**
   * How tall a region's columns are drawn, in world units: its tallest dot,
   * which with `data` is where the peak is. 0 when it lies flat.
   */
  drawnHeightFor(feature: NormalizedFeature): number {
    if (!this.columns || this.isMuted(feature)) return 0
    if (!this.options.data) return this.drawnHeight(this.heights().get(feature.index) ?? null)
    this.series.ensureBuilt()
    let tallest = 0
    for (const run of this.runs) {
      if (run.index !== feature.index) continue
      for (const e of run.heights) if (e > tallest) tallest = e
    }
    return tallest
  }

  /** The scale from data units to drawn height. */
  heightScale(): SizeScale | null {
    this.heights()
    return this.heightScaleCache
  }

  /**
   * Whether the height shows something the colour does not already say: a
   * field of its own, a share per dot, or a name the page gave it. The tooltip
   * line and the data table column are only worth their space then.
   */
  get heightIsDistinct(): boolean {
    const h = this.options
    return h.field != null || h.per === 'dot' || !!h.name || !!h.data
  }

  /** What the height is called: its `name`, its field, or the series' own title. */
  heightLabel(): string {
    const h = this.options
    if (h.name) return h.name
    if (typeof h.field === 'string') return h.field
    if (h.data) {
      const aggregate = h.aggregate ?? 'sum'
      return aggregate === 'count' ? 'points' : `${aggregate} of points`
    }
    const title = this.series.legendTitle() ?? 'value'
    return h.per === 'dot' ? `${title} per dot` : title
  }

  /** The tallest column the options allow, in world units at the opening zoom. */
  heightCap(): number {
    const series = this.series
    const viewport = series.viewport
    const ranged = rangeCap(viewport, this.options.range, series.spherical)
    if (ranged != null) return ranged
    if (series.spherical) return radialAutoCap(viewport)
    const given = this.capGiven()
    if (given != null) return given
    return series.atOpening(() =>
      autoHeightCap(viewport, series.nominal(), this.kit.rowRatio(series.shape, series.lattice)),
    )
  }

  private heights(): Map<number, number | null> {
    if (this.heightValues) return this.heightValues
    const h = this.options
    const series = this.series
    const values = new Map<number, number | null>()
    if (h.data) return this.binnedHeights(values)
    const sample = h.per === 'dot' && series.grid === 'geo' ? series.geoSample() : null
    for (const feature of series.geo.features) {
      let v: number | null
      if (h.field != null) {
        v = this.kit.readNumber(series.datumFor(feature), h.field)
      } else {
        const raw = series.values.get(feature.index)
        v = typeof raw === 'number' && Number.isFinite(raw) ? raw : null
      }
      if (v != null && h.per === 'dot') {
        // Shared over every dot the region was given, drawn or not, so the
        // shares add back up to the region's value exactly.
        const n = sample?.points.get(feature.index)?.length ?? 0
        v = n > 0 ? v / n : null
      }
      values.set(feature.index, v)
    }
    this.heightValues = values

    const positive = [...values.values()].filter((v): v is number => v != null && v > 0)
    this.heightScaleCache = this.makeHeightScale(positive)
    return values
  }

  /**
   * The scale from data units to drawn height. Zero is the ground: a size scale
   * would start its domain at the smallest value when that is negative, which
   * would raise every zero off the ground, and a negative height has nowhere to
   * go but flat, which advise() says.
   */
  private makeHeightScale(positive: number[]): SizeScale {
    const h = this.options
    let max = 0
    for (const v of positive) if (v > max) max = v
    const cap = this.heightCap()
    return this.kit.createSizeScale(positive, {
      scale: h.scale ?? 'linear',
      domain: h.domain ?? [0, max > 0 ? max : 1],
      // The shortest is held under the tallest, which may have been held down.
      range: [Math.min(cap, Math.max(0, h.range?.[0] ?? 0)), cap],
    })
  }

  /**
   * Heights from `height.data`: each region reports its points combined, and
   * the scale runs over the dots, since a dot is what stands that tall.
   */
  private binnedHeights(values: Map<number, number | null>): Map<number, number | null> {
    const binned = this.binned()
    for (const feature of this.series.geo.features) {
      values.set(feature.index, binned?.regions.get(feature.index) ?? null)
    }
    this.heightValues = values
    const positive: number[] = []
    for (const v of binned?.dots.values() ?? []) if (v != null && v > 0) positive.push(v)
    this.heightScaleCache = this.makeHeightScale(positive)
    return values
  }

  /**
   * `height.data` binned onto the dots: each point goes to the nearest dot
   * within a step of it, found on the same lattice the dots were sampled from,
   * so a point lands on the dot a reader would say it is on. Null on a screen
   * grid, whose dots are resampled at every zoom level and have no lasting
   * cell to bin onto.
   */
  private binned(): Binned | null {
    if (this.binnedCache) return this.binnedCache
    const h = this.options
    const series = this.series
    if (!h.data || series.grid !== 'geo') return null
    const { addToTotals, aggregateOf, coordinatesOf, emptyTotals, nearestCells, readNumber } =
      this.kit
    const sample = series.geoSample()
    const owners = new Map<string, number>()
    for (const [index, places] of sample.points) {
      for (const [, , row, col] of places) owners.set(`${row}:${col}`, index)
    }
    const aggregate: HexbinAggregate = h.aggregate ?? 'sum'
    const field = h.field ?? 'value'
    const dotTotals = new Map<string, BinTotals>()
    const regionTotals = new Map<number, BinTotals>()
    let unplaced = 0
    let outside = 0
    let missing = 0

    const bin = (lattice: LatticeSpec, toLattice: (place: LonLat) => [number, number] | null) => {
      for (const datum of h.data ?? []) {
        const place = datum && typeof datum === 'object' ? coordinatesOf(datum) : null
        if (!place) {
          unplaced++
          continue
        }
        const at = toLattice(place)
        const cell = at
          ? nearestCells(lattice, at[0], at[1]).find((c) => owners.has(`${c.row}:${c.col}`))
          : undefined
        if (!cell) {
          outside++
          continue
        }
        const value = readNumber(datum, field)
        if (value == null && aggregate !== 'count') missing++
        const key = `${cell.row}:${cell.col}`
        const index = owners.get(key)!
        let dot = dotTotals.get(key)
        if (!dot) dotTotals.set(key, (dot = emptyTotals()))
        addToTotals(dot, value)
        let region = regionTotals.get(index)
        if (!region) regionTotals.set(index, (region = emptyTotals()))
        addToTotals(region, value)
      }
    }

    if (series.spherical) {
      bin(series.sphereLattice(series.centralMeridian()), (place) => place)
    } else {
      series.atOpening(() => {
        const flat = series.flatLattice()
        if (!flat) return
        const [ax, ay] = flat.anchor
        bin(flat.lattice, (place) => {
          const at = series.viewport.groundProject(place)
          return at ? [at[0] - ax, at[1] - ay] : null
        })
      })
    }

    const dots = new Map<string, number | null>()
    for (const [key, totals] of dotTotals) dots.set(key, aggregateOf(totals, aggregate))
    const regions = new Map<number, number | null>()
    for (const feature of series.geo.features) {
      const totals = regionTotals.get(feature.index)
      // A region no point fell on has a count of nothing, which is a real
      // answer; it has no sum, mean or extreme, which is no data.
      regions.set(
        feature.index,
        totals ? aggregateOf(totals, aggregate) : aggregate === 'count' ? 0 : null,
      )
    }
    this.binnedCache = { dots, regions, unplaced, outside, missing }
    return this.binnedCache
  }

  private drawnHeight(value: number | null): number {
    if (value == null || !(value > 0)) return 0
    const px = this.heightScale()?.radius(value)
    return px != null && px > 0 ? px : 0
  }

  /** What is worth knowing about a height before publishing it. */
  advise(): string[] {
    const notes: string[] = []
    const h = this.options
    const config = this.series.config
    const values = [...this.heights().values()].filter((v): v is number => v != null)

    if (h.scale === 'sqrt') {
      notes.push(
        "height uses a 'sqrt' scale, which is right for a bubble's area but understates every difference in a column, which is read by its length. 'linear' is the default for that reason",
      )
    }
    if (h.scale === 'log' && (this.heightScale()?.domain[0] ?? 0) <= 0) {
      notes.push(
        "a 'log' height scale needs a domain above zero; values at or below its start are drawn at the shortest height",
      )
    }
    if (h.field == null && config.scale?.type === 'ordinal') {
      notes.push(
        'height reads the series value, which is a category on an ordinal scale; give height.field a numeric field',
      )
    }
    const binned = this.binned()
    if (binned?.unplaced) {
      notes.push(
        `${binned.unplaced} height.data point(s) had no position and were left out: give each lon/lat or coordinates`,
      )
    }
    if (binned?.outside) {
      notes.push(
        `${binned.outside} height.data point(s) are more than a step from any dot and are not in any height: they are off the map, at sea, or on a region too small for this lattice. A smaller spacing gives them a dot`,
      )
    }
    if (binned?.missing) {
      notes.push(
        `aggregate '${h.aggregate ?? 'sum'}' needs a number from every height.data point, and ${binned.missing} had none; their dots stand at the rest. Use aggregate 'count' to bin on position alone`,
      )
    }
    const negatives = values.filter((v) => v < 0).length
    if (negatives) {
      notes.push(
        `${negatives} region(s) have a negative height value and are drawn flat: a column cannot stand below the ground. Colour still shows their value`,
      )
    }

    const positive = values.filter((v) => v > 0).sort((a, b) => a - b)
    if (
      !h.data &&
      h.per !== 'dot' &&
      (h.field != null || !config.normalizeBy) &&
      positive.length &&
      positive.every((v) => Number.isInteger(v)) &&
      positive[positive.length - 1] > 1000
    ) {
      notes.push(
        "height values look like raw counts, and with per: 'region' every dot of a region stands at the region's total, so a large region's block grows with its area as well as its value. Use a rate, or per: 'dot' to share each total between its dots",
      )
    }
    if (positive.length >= 10) {
      const p90 = positive[Math.floor(0.9 * (positive.length - 1))]
      const max = positive[positive.length - 1]
      if (p90 < 0.1 * max) {
        notes.push(
          `nine in ten heights are under a tenth of the tallest (${formatShort(p90)} against ${formatShort(max)}), so most columns look flat beside a few spikes. A 'log' scale or a rate spreads them out`,
        )
      }
    }

    if (!this.columns) return notes
    const viewport = this.series.viewport
    const shorter = Math.min(viewport.width, viewport.height)
    const cap = this.heightCap()
    if (shorter > 0 && cap > CAP_WARN_SHARE * shorter && !this.radial) {
      notes.push(
        `the tallest column is ${Math.round(cap)}px, over a quarter of the plot's shorter side: tall columns in front hide a growing share of the map behind them. The automatic height avoids this`,
      )
    }
    if (this.shape === 'square' && !this.radial) {
      notes.push(
        'square columns show only their front face under a tilt and read as flat bars; hexagons and circles show their sides and read as solid',
      )
    }
    const hidden = this.hiddenNames()
    if (hidden.length) {
      const shown = hidden.slice(0, 5).join(', ')
      const more = hidden.length > 5 ? ` and ${hidden.length - 5} more` : ''
      notes.push(
        `${hidden.length} region(s) are wholly hidden behind taller columns in front of them (${shown}${more}). Hovering or focusing one still names it and raises it into view, and muting the tall classes in the legend lays them flat; a shorter height.range or a smaller tilt shows them`,
      )
    }
    const faces = this.columnFaceCount()
    if (faces > FACE_BUDGET) {
      notes.push(
        `${faces.toLocaleString()} column faces is past the ${FACE_BUDGET.toLocaleString()} the motion budget animates, so the columns appear and change height without growing. A larger spacing brings them under it`,
      )
    }
    return notes
  }

  /**
   * Regions whose every column top is covered by a taller column in a row in
   * front. Bucketed by x, so each column is compared only with the handful that
   * could stand in front of it.
   */
  private hiddenNames(): string[] {
    this.series.ensureBuilt()
    let dots = this.columnDots
    if (!dots.length) return []
    // A legend-muted class lies flat, so it hides nothing: muting the tall
    // classes is how a reader sees behind them, and the answer here has to agree
    // with what they then see. Nor is it reported as hidden itself, since the
    // reader switched it off on purpose.
    const flat = this.flatRegions()
    if (flat.size) dots = dots.filter((d) => !flat.has(d.index))
    if (!dots.length) return []
    const half = this.columnHalf
    const reach = this.columnReach
    const bucket = new Map<number, ColumnDot[]>()
    const keyOf = (x: number) => Math.floor(x / half)
    for (const dot of dots) {
      if (dot.top === dot.base) continue
      const k = keyOf(dot.x)
      let list = bucket.get(k)
      if (!list) bucket.set(k, (list = []))
      list.push(dot)
    }
    const shown = new Set<number>()
    const regions = new Set<number>()
    for (const dot of dots) {
      regions.add(dot.index)
      if (shown.has(dot.index)) continue
      let covered = false
      const k = keyOf(dot.x)
      for (let b = k - 1; b <= k + 1 && !covered; b++) {
        for (const other of bucket.get(b) ?? []) {
          if (other.row <= dot.row || Math.abs(other.x - dot.x) >= half) continue
          if (other.top - reach < dot.top && dot.top < other.base + reach) {
            covered = true
            break
          }
        }
      }
      if (!covered) shown.add(dot.index)
    }
    const out: string[] = []
    const features = this.series.geo.features
    for (const index of regions) {
      if (shown.has(index)) continue
      const f = features[index]
      out.push(String(f?.name ?? f?.key ?? index))
    }
    return out
  }
}

/** The side faces a column of this shape shows under a tilt, in painting order. */
function sideNames(shape: PixelShape): PrismFace[] {
  return shape === 'hexagon' || shape === 'diamond' ? ['left', 'right'] : ['front']
}

/** Three decimals, as the dots are written. */
function r3(v: number): number {
  return Math.round(v * 1000) / 1000
}

function formatShort(value: number): string {
  return Number.isInteger(value) ? value.toLocaleString() : value.toPrecision(3)
}
