/**
 * Pixel series: a choropleth drawn as a lattice of dots.
 *
 * Everything upstream of the mark is the choropleth's, inherited rather than
 * reimplemented: the join, normalisation, the scale, legend muting, drilldown and
 * the advice about counts on an area fill (which applies to dots exactly as it
 * does to fills, because a region's dot count is its area). What this class adds
 * is one thing, the path a region is drawn with, and it keeps that to one path
 * per region on purpose. Hover, selection, keyboard focus, fill tweens and the
 * level reveal all address a region by its element, and a region drawn as two
 * hundred elements would have to be taught to every one of them.
 *
 * The lattice comes from `geo/PixelGrid`, sampled in one of three ways:
 *
 * - **`grid: 'geo'` on a flat map** lays a plane lattice over the map as it
 *   opened, keeps the points that land in a region, and stores each one as a
 *   longitude and latitude. The lattice is therefore perfectly even where the
 *   reader first sees it, on any projection, and every shape tiles; and because
 *   what is kept is a place on the ground, zooming enlarges the dots, a resize
 *   reprojects them, and nothing ever resamples. Sampling in degrees instead
 *   puts the rows on the parallels, which most projections draw at a spacing
 *   that has nothing to do with the shape's, so hexagons seam and diamonds gap.
 * - **`grid: 'geo'` on a globe** cannot do that, because the map as it opened
 *   is one hemisphere and the reader can turn to the other. There the lattice
 *   is laid on the sphere itself, in rows along the parallels that each wrap
 *   the world exactly once, so it turns with the ground and has no seam.
 * - **`grid: 'screen'`** samples the projected outlines at quantized zoom
 *   levels, around the viewport. A pan inside the sampled area costs nothing; a
 *   pan that leaves it, or a zoom that crosses a level, resamples.
 *
 * Both geo samples are cached against the geometry, so a data update (which
 * builds a new series) reuses them and only reprojects.
 *
 * With `height`, each dot of a geo grid on a flat map also stands up as a
 * column under the map's tilt (see `geo/Viewport`). The flat region path stays
 * exactly what it was, the element hover, focus and selection address; the
 * columns are drawn over it as faces of their own, one path per lattice row,
 * region and face, back row first. Each face carries its region's identity, so
 * the pointer names whichever column is painted on top, which is the one the
 * reader sees.
 *
 * The series keeps each run of columns (one lattice row of one region) as the
 * places its dots stand and a height per dot, and builds faces from whatever
 * heights it is handed. That is what lets the map grow and tween them
 * (`renderers/ColumnMotion`), raise a hovered region in a copy, lay a muted
 * class flat, and stand binned points (`height.data`) at a height per dot,
 * all without resampling anything.
 *
 * @module series/Pixel
 */

import { geoStream } from 'd3-geo'
import { resolveSize } from '../utils/dom'
import { clusterLevel, levelScale } from '../geo/Cluster'
import { Viewport } from '../geo/Viewport'
import {
  dotPath,
  dotTail,
  geoLattice,
  geoRings,
  latticeFor,
  lonSpan,
  nearestCells,
  niceDegrees,
  planeLattice,
  prismFaces,
  projectedRings,
  rowRatio,
  sampleRegions,
} from '../geo/PixelGrid'
import type {
  DotTail,
  LatticeSpec,
  PixelCell,
  PixelLattice,
  PrismFace,
  PrismFaces,
  RegionInput,
  Ring,
} from '../geo/PixelGrid'
import { addToTotals, aggregateOf, emptyTotals } from '../geo/Hexbin'
import type { BinTotals } from '../geo/Hexbin'
import type { Rotation } from '../geo/Versor'
import type { ColumnFaceSpec as RenderedFace } from '../renderers/SvgRenderer'
import { mix, parseColor, rgbToOklab } from '../scales/Color'
import { createSizeScale } from '../scales/SizeScale'
import type { SizeScale } from '../scales/SizeScale'
import { coordinatesOf, readNumber } from './accessors'
import { ChoroplethSeries } from './Choropleth'
import type { FeatureSeriesTheme } from './Choropleth'
import type {
  HexbinAggregate,
  LegendItem,
  LonLat,
  NormalizedFeature,
  NormalizedGeo,
  PixelHeightOptions,
  PixelSeriesOptions,
  PixelShape,
  WorldBounds,
} from '../types'

/** The tilt `geo.view.tilt: 'auto'` resolves to when a pixel series has height. */
export const DEFAULT_TILT = 35

/** The automatic tallest column: this many lattice rows, as seen on screen. */
const CAP_ROWS = 8
/** ...but never shorter than this, in screen pixels... */
const CAP_MIN = 24
/** ...and never more than this share of the plot's shorter side. */
export const CAP_SHARE = 0.15
/** Past this share of the plot's shorter side, tall columns hide much of the map. */
const CAP_WARN_SHARE = 0.25
/**
 * The tallest any column may stand, as a share of the plot's height, however
 * tall `height.range` asks for. The fit keeps this much room above the ground,
 * and past it the ground is squeezed towards nothing and the map vanishes.
 */
const CAP_LIMIT_SHARE = 0.5

/**
 * The most room a globe leaves round its disc for marks standing radially off
 * it, as a share of the plot's shorter side. The room is taken from every side
 * of the plot, so past about half of this share the disc is squeezed towards a
 * point with every spike fanning out of it. At this share a 460px plot keeps a
 * globe of about a third of its half height, and the marks standing off it
 * are held to the same length.
 */
const RADIAL_ROOM_SHARE = 0.3

/**
 * The longest any mark standing radially off a globe may be, in screen pixels
 * at the opening zoom, and so the most room the fit leaves round the disc.
 */
export function radialRoomLimit(viewport: Viewport): number {
  return RADIAL_ROOM_SHARE * Math.min(viewport.width, viewport.height)
}

/**
 * The automatic tallest mark standing radially off a globe: `RADIAL_CAP_SHARE`
 * of its radius, held to `radialRoomLimit` for a globe fitted to a region,
 * whose radius can be many times the plot.
 */
export function radialAutoCap(viewport: Viewport): number {
  const auto = Math.max(0, RADIAL_CAP_SHARE * (viewport.projection?.scale() ?? 0))
  if (!(viewport.width > 0 && viewport.height > 0)) return auto
  return Math.min(auto, radialRoomLimit(viewport))
}

/**
 * The tallest mark `height.range` asks for, in screen pixels: held to half the
 * plot's height for a column, and to `radialRoomLimit` for a spike standing
 * radially off a globe. Null when the range names no tallest.
 */
export function rangeCap(
  viewport: Viewport,
  range: [number, number] | undefined,
  radial = false,
): number | null {
  if (!range || !Number.isFinite(range[1])) return null
  // A plot with no size yet has no room to measure; hold nothing until it does.
  if (!(viewport.width > 0 && viewport.height > 0)) return Math.max(0, range[1])
  const limit = radial ? radialRoomLimit(viewport) : CAP_LIMIT_SHARE * viewport.height
  return Math.max(0, Math.min(range[1], limit))
}

/**
 * The warning for a `height.range` longer than the plot leaves room for, or
 * null when it fits. Shared by the pixel and spike series so both say the same.
 */
export function rangeCapWarning(
  viewport: Viewport,
  range: [number, number] | undefined,
  radial: boolean,
  mark: 'column' | 'spike',
): string | null {
  const tallest = range?.[1]
  const limit = rangeCap(viewport, range, radial)
  if (tallest == null || limit == null || !(tallest > limit)) return null
  const room = radial
    ? `more than ${RADIAL_ROOM_SHARE * 100}% of the plot's shorter side, which is all the room a globe can leave round its disc before it shrinks to nothing`
    : "more than half the plot's height, which would leave the ground no room to be drawn in"
  return `height.range ${tallest} is ${room}; the tallest ${mark} is drawn at ${Math.round(limit)}px`
}
/**
 * The tallest mark standing radially off a globe when unset: this share of the
 * globe's radius. Measured on the prototype: past it a spike at the limb reads
 * as a line leaving the globe rather than a mark standing on it. Shared with
 * the spike series, and by the map's fit, which leaves this much room round
 * the disc.
 */
export const RADIAL_CAP_SHARE = 0.35
/**
 * Half a radial spike's base on a globe's lattice, in world units: thin enough
 * that neighbouring dots' spikes stay apart at the limb, where they crowd.
 */
const RADIAL_HALF = 1.7
const DEFAULT_SHADING = 0.3
/**
 * OkLab lightness below which a class is dark enough that darkening its sides
 * shows nothing, so they are lightened instead.
 */
const DARK_CLASS = 0.35
/** The height key's tallest reference column, in screen pixels. */
const KEY_TALLEST = 64
/**
 * Column faces past which the motion budget (`utils/motion`) stops animating
 * geometry, so the columns appear without growing.
 */
const FACE_BUDGET = 4000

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

/** Screen pixels between dots on a screen grid when the caller does not say. */
const DEFAULT_SCREEN_SPACING = 8

const DEFAULT_SIZE = '80%'

/**
 * How far past the viewport a screen lattice is sampled, in viewports.
 *
 * One on every side means a pan has to cross a whole screen before it resamples,
 * which is more than a flick covers, while the box stays at nine screens of
 * points however far in the reader has zoomed.
 */
const SCREEN_MARGIN = 1

/** A dot smaller than this, in world units, is below a pixel and not drawn. */
const MIN_DOT = 0.15

/**
 * How far shapes asked to touch overlap instead, in pixels at the zoom the
 * lattice was laid at.
 *
 * Two shapes that share an edge exactly are antialiased along it from both
 * sides, and the two half-covered pixel rows composite to less than full
 * coverage: a hairline of background runs through every seam of a 100%
 * hexagon lattice. Half a pixel of overlap closes it. Inside a region the
 * overlap is the same colour on the same path and cannot be seen; across a
 * border it is half a pixel of one neighbour drawn over the other.
 */
const TILE_BLEED = 0.5

const RAD = Math.PI / 180

/**
 * A kept lattice point: where it is in degrees, and which lattice row and
 * column it came from. The row is what orders columns back to front, and the
 * cell is what binned points are matched to; neither can be got back from the
 * place once the sample is taken, so they travel with it.
 */
type Place = [lon: number, lat: number, row: number, col: number]

interface GeoSample {
  /** Kept lattice points per feature index. */
  points: Map<number, Place[]>
  dropped: number[]
}

/**
 * Geographic samples, per geometry, per scope, per lattice.
 *
 * Keyed on the normalised geometry object, which survives `updateSeries`
 * untouched, so a data update reuses the sample instead of rescanning every
 * region. The scope is the projection object for a flat map, whose sample was
 * taken on that projection (a resize builds a new one and resamples, at the new
 * size), and a fixed token for the globe's, which does not depend on the
 * projection at all. WeakMaps, so a map that drills away or is destroyed takes
 * its entries with it.
 */
const SAMPLES = new WeakMap<NormalizedGeo, WeakMap<object, Map<string, GeoSample>>>()
const ON_THE_SPHERE = {}

function cachedSample(
  geo: NormalizedGeo,
  scope: object,
  key: string,
  compute: () => GeoSample,
): GeoSample {
  let scopes = SAMPLES.get(geo)
  if (!scopes) {
    scopes = new WeakMap()
    SAMPLES.set(geo, scopes)
  }
  let byKey = scopes.get(scope)
  if (!byKey) {
    byKey = new Map()
    scopes.set(scope, byKey)
  }
  let sample = byKey.get(key)
  if (!sample) {
    sample = compute()
    byKey.set(key, sample)
  }
  return sample
}

export class PixelSeries extends ChoroplethSeries {
  static override readonly type = 'pixel' as const

  override readonly type = 'pixel' as const
  declare readonly config: PixelSeriesOptions

  readonly shape: PixelShape
  readonly lattice: PixelLattice
  /** The grid actually drawn: `'screen'` is refused on a globe. */
  readonly grid: 'geo' | 'screen'
  /** Degrees on a geo grid, screen pixels on a screen grid. */
  readonly spacing: number
  /** Only the globe's lattice has rows to thin. */
  readonly equalArea: boolean

  /** `height` as configured, or null when the series has none. */
  readonly heightOptions: PixelHeightOptions | null
  /**
   * Whether the dots stand up as columns: height, on a geo grid, on a flat map
   * that is tilted. Anywhere else a height is reported and drawn flat.
   */
  readonly columns: boolean

  private readonly viewport: Viewport
  private readonly openingRotation: Rotation | undefined
  /** The tallest column in world units, as the map worked it out in its latest fit. */
  private readonly heightCapGiven: (() => number | undefined) | undefined
  /** World-space path per feature index, for the projection as it stands. */
  private paths = new Map<number, string>()
  private pathsValid = false
  /** Screen grid only: the level and the box the current sample covers. */
  private sampledLevel: number | null = null
  private sampledBox: WorldBounds | null = null
  private screenDropped: number[] = []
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

  constructor({
    config,
    geo,
    index,
    viewport,
    rotation,
    theme,
    dark = false,
    noData,
    heightCap,
  }: {
    config: PixelSeriesOptions
    geo: NormalizedGeo
    index: number
    viewport: Viewport
    /**
     * The rotation the map opened at. Passed in rather than read off the
     * viewport, because a series is rebuilt on every data update and the
     * viewport by then may have been spun anywhere: the lattice belongs to the
     * map as it opened, not to wherever the reader has turned it since.
     */
    rotation?: Rotation
    theme?: FeatureSeriesTheme
    dark?: boolean
    noData?: string
    /**
     * The tallest column in screen pixels at the opening zoom, as the map
     * measured it when it left room for it in the fit. Passed in so the columns
     * are exactly as tall as the room made for them; worked out here when absent.
     * A function, because a resize refits without rebuilding the series, and the
     * room it leaves changes with the size.
     */
    heightCap?: () => number | undefined
  }) {
    super({ config, geo, index, theme, dark, noData })
    this.viewport = viewport
    this.openingRotation = rotation
    this.heightCapGiven = heightCap

    this.shape = isShape(config.shape) ? config.shape : 'circle'
    this.lattice =
      config.lattice === 'square' || config.lattice === 'staggered'
        ? config.lattice
        : latticeFor(this.shape)

    let grid = config.grid === 'screen' ? 'screen' : 'geo'
    if (grid === 'screen' && viewport.isGlobeView) {
      // Refused rather than honoured slowly: a screen lattice belongs to the
      // projected outlines, and a spin changes every one of them every frame.
      this.warnings.push(
        "grid: 'screen' is not available on a globe, because the lattice would be resampled on every frame of a spin; drawing on grid: 'geo' instead",
      )
      grid = 'geo'
    }
    this.grid = grid as 'geo' | 'screen'

    this.equalArea = config.equalArea !== false
    if (config.equalArea != null && !this.spherical) {
      this.warnings.push(
        'equalArea only applies on a globe, where the lattice is laid in rows along the parallels and has rows to thin. On a flat map the lattice is laid on the map as drawn, which on an equal-area projection is equal-area already; the option is ignored here',
      )
    }

    const asked = config.spacing
    const valid = asked != null && Number.isFinite(asked) && asked > 0
    if (asked != null && !valid) {
      this.warnings.push(`spacing ${String(asked)} is not a positive number; using the default`)
    }
    this.spacing = valid
      ? asked
      : this.grid === 'screen'
        ? DEFAULT_SCREEN_SPACING
        : defaultGeoSpacing(geo)

    this.heightOptions = heightOptionsOf(config)
    this.columns =
      !!this.heightOptions && this.grid === 'geo' && (viewport.isGlobeView || viewport.tilt > 0)
    if (this.heightOptions) {
      if (this.grid === 'screen') {
        this.warnings.push(
          "height is drawn flat on grid: 'screen', whose lattice is resampled as the reader zooms and would regrow every column at each level; use grid: 'geo' for columns",
        )
      } else if (!viewport.isGlobeView && !(viewport.tilt > 0)) {
        // A globe needs no tilt: it is already seen from the side, and its
        // dots stand radially off the sphere as spikes instead.
        this.warnings.push(
          'height needs a tilted view, and geo.view.tilt is 0 here: looked at from straight above, every column is seen end on. The dots are drawn flat',
        )
      }
      const held =
        this.columns &&
        rangeCapWarning(
          viewport,
          this.heightOptions.range,
          this.spherical,
          this.spherical ? 'spike' : 'column',
        )
      if (held) this.warnings.push(held)
      if (this.heightOptions.data && this.heightOptions.per != null) {
        this.warnings.push(
          'height.per is ignored when height.data is given: each dot already stands at the points binned onto it, so there is no region value to share out',
        )
      }
    }
  }

  /** Whether the lattice is laid on the sphere rather than on the map. */
  private get spherical(): boolean {
    return this.grid === 'geo' && this.viewport.isGlobeView
  }

  /**
   * Whether the height stands off a globe as a radial spike per dot rather
   * than as columns under a tilt. A run is then a whole region, whose dots
   * paint far to near, and its faces are a spike's two halves on the near
   * side and again behind the globe, where only what clears the limb shows.
   */
  get radial(): boolean {
    return this.columns && this.spherical
  }

  /** The globe's disc in world space, which the far spikes are clipped outside of. */
  disc(): { cx: number; cy: number; r: number } | null {
    const vp = this.viewport
    const centre = vp.project(vp.subObserver())
    const r = vp.projection?.scale()
    if (!centre || !r || !(r > 0)) return null
    return { cx: centre[0], cy: centre[1], r }
  }

  /** Projected paths are stale after a projection, size or rotation change. */
  reproject(_viewport?: Viewport): void {
    this.pathsValid = false
    this.sampledLevel = null
    this.sampledBox = null
    // The automatic tallest column is measured on the fitted map, and points
    // are binned onto the lattice the new projection samples.
    this.heightValues = null
    this.heightScaleCache = null
    this.binnedCache = null
  }

  /**
   * Whether the camera has moved far enough to change what a screen grid drew.
   *
   * Always false on a geo grid, whose dots ride the camera transform like any
   * other world-space geometry.
   */
  needsRedraw(): boolean {
    if (this.grid !== 'screen') return false
    if (!this.pathsValid) return true
    if (clusterLevel(this.viewport.camera.k) !== this.sampledLevel) return true
    const visible = this.visibleBox()
    const box = this.sampledBox
    return (
      !box ||
      visible[0][0] < box[0][0] ||
      visible[0][1] < box[0][1] ||
      visible[1][0] > box[1][0] ||
      visible[1][1] > box[1][1]
    )
  }

  /**
   * The world-space path a feature is drawn with, or null when none of its dots
   * are on the map (the far side of a globe, or outside a screen sample).
   */
  shapeFor(feature: NormalizedFeature): string | null {
    if (!this.pathsValid) this.build()
    return this.paths.get(feature.index) ?? null
  }

  /** Swatches drawn as the mark, so the legend shows what the map shows. */
  override legendItems(options?: {
    includeNull?: boolean
    format?: (v: number) => string
  }): LegendItem[] {
    return super.legendItems(options).map((item) => ({ ...item, mark: this.shape }))
  }

  // --- height ---------------------------------------------------------------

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
    if (!this.pathsValid) this.build()
    const drawn = heights ?? this.columnHeights()
    const shades = new Map<string, ReturnType<typeof columnShades>>()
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
    if (!this.pathsValid) this.build()
    const flat = new Set<number>()
    if (this.mutedClasses.size) {
      for (const feature of this.geo.features) if (this.isMuted(feature)) flat.add(feature.index)
    }
    for (const run of this.runs) {
      out.set(run.key, flat.has(run.index) ? new Float64Array(run.heights.length) : run.heights)
    }
    return out
  }

  /** Whether a region's class is muted in the legend, which lays its columns flat. */
  private isMuted(feature: NormalizedFeature): boolean {
    if (!this.mutedClasses.size) return false
    const value = this.valueFor(feature)
    return value != null && this.mutedClasses.has(this.scale.classIndex(value))
  }

  /** Where each run sits, by run key: the grow ripples out in order of this. */
  columnCentres(): Map<string, [number, number]> {
    if (this.columns && !this.pathsValid) this.build()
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
    if (!this.pathsValid) this.build()
    const drawn = heights ?? this.columnHeights()
    const shades = new Map<string, ReturnType<typeof columnShades>>()
    const out: ColumnFaceSpec[] = []
    for (const run of this.runs) {
      if (run.index !== feature.index) continue
      this.facesOf(run, drawn.get(run.key) ?? run.heights, lift, false, shades, out)
    }
    return out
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
    shades: Map<string, ReturnType<typeof columnShades>>,
    out: ColumnFaceSpec[],
  ): void {
    const feature = this.geo.features[run.index]
    if (!feature) return
    if (run.depth && run.order) {
      this.spikeFacesOf(feature, run, heights, add, keep, shades, out)
      return
    }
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
        faces = prismFaces(this.shape, half, e, this.columnSquash, precision)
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

    const base = this.fillFor(feature)
    let shade = shades.get(base)
    if (!shade) {
      shade = columnShades(base, clamp01(this.heightOptions?.shading ?? DEFAULT_SHADING))
      shades.set(base, shade)
    }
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
    shades: Map<string, ReturnType<typeof columnShades>>,
    out: ColumnFaceSpec[],
  ): void {
    const vp = this.viewport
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

    const base = this.fillFor(feature)
    let shade = shades.get(base)
    if (!shade) {
      shade = columnShades(base, clamp01(this.heightOptions?.shading ?? DEFAULT_SHADING))
      shades.set(base, shade)
    }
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
    if (!this.pathsValid) this.build()
    // A radial run is a region: a spike and its shade, near and far.
    const perRun = this.radial ? 4 : sideNames(this.shape).length + 1
    let count = 0
    for (const run of this.runs) if (run.heights.some((e) => e > 0)) count += perRun
    return count
  }

  /**
   * What a region's height shows, in data units: its value (or its share per
   * dot with `per: 'dot'`, or its points combined with `data`), or null when it
   * has none. Undefined on a series with no height.
   */
  heightFor(feature: NormalizedFeature): number | null | undefined {
    if (!this.heightOptions) return undefined
    return this.heights().get(feature.index) ?? null
  }

  /**
   * How tall a region's columns are drawn, in world units: its tallest dot,
   * which with `data` is where the peak is. 0 when it lies flat.
   */
  drawnHeightFor(feature: NormalizedFeature): number {
    if (!this.columns || this.isMuted(feature)) return 0
    if (!this.heightOptions?.data)
      return this.drawnHeight(this.heights().get(feature.index) ?? null)
    if (!this.pathsValid) this.build()
    let tallest = 0
    for (const run of this.runs) {
      if (run.index !== feature.index) continue
      for (const e of run.heights) if (e > tallest) tallest = e
    }
    return tallest
  }

  /** The scale from data units to drawn height, or null on a series with no height. */
  heightScale(): SizeScale | null {
    if (!this.heightOptions) return null
    this.heights()
    return this.heightScaleCache
  }

  /**
   * Whether the height shows something the colour does not already say: a
   * field of its own, a share per dot, or a name the page gave it. The tooltip
   * line and the data table column are only worth their space then.
   */
  get heightIsDistinct(): boolean {
    const h = this.heightOptions
    return !!h && (h.field != null || h.per === 'dot' || !!h.name || !!h.data)
  }

  /** What the height is called: its `name`, its field, or the series' own title. */
  heightLabel(): string {
    const h = this.heightOptions
    if (h?.name) return h.name
    if (typeof h?.field === 'string') return h.field
    if (h?.data) {
      const aggregate = h.aggregate ?? 'sum'
      return aggregate === 'count' ? 'points' : `${aggregate} of points`
    }
    const title = this.legendTitle() ?? 'value'
    return h?.per === 'dot' ? `${title} per dot` : title
  }

  /** The tallest column the options allow, in world units at the opening zoom. */
  heightCap(): number {
    const ranged = rangeCap(this.viewport, this.heightOptions?.range, this.spherical)
    if (ranged != null) return ranged
    if (this.spherical) return radialAutoCap(this.viewport)
    const given = this.heightCapGiven?.()
    if (given != null) return given
    return this.atOpening(() =>
      autoHeightCap(this.viewport, this.nominal(), rowRatio(this.shape, this.lattice)),
    )
  }

  private heights(): Map<number, number | null> {
    if (this.heightValues) return this.heightValues
    const h = this.heightOptions ?? {}
    const values = new Map<number, number | null>()
    if (h.data) return this.binnedHeights(values)
    const sample = h.per === 'dot' && this.grid === 'geo' ? this.geoSample() : null
    for (const feature of this.geo.features) {
      let v: number | null
      if (h.field != null) {
        v = readNumber(this.datumFor(feature), h.field)
      } else {
        const raw = this.values.get(feature.index)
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
    const h = this.heightOptions ?? {}
    let max = 0
    for (const v of positive) if (v > max) max = v
    const cap = this.heightCap()
    return createSizeScale(positive, {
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
    for (const feature of this.geo.features) {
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
    const h = this.heightOptions
    if (!h?.data || this.grid !== 'geo') return null
    const sample = this.geoSample()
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

    if (this.spherical) {
      bin(this.sphereLattice(this.centralMeridian()), (place) => place)
    } else {
      this.atOpening(() => {
        const flat = this.flatLattice()
        if (!flat) return
        const [ax, ay] = flat.anchor
        bin(flat.lattice, (place) => {
          const at = this.viewport.groundProject(place)
          return at ? [at[0] - ax, at[1] - ay] : null
        })
      })
    }

    const dots = new Map<string, number | null>()
    for (const [key, totals] of dotTotals) dots.set(key, aggregateOf(totals, aggregate))
    const regions = new Map<number, number | null>()
    for (const feature of this.geo.features) {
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

  override advise(): string[] {
    const notes = super.advise()
    const dropped = this.droppedNames()
    if (dropped.length) {
      const shown = dropped.slice(0, 5).join(', ')
      const more = dropped.length > 5 ? ` and ${dropped.length - 5} more` : ''
      const spacing = this.grid === 'geo' ? `${this.spacing}°` : `${this.spacing}px`
      notes.push(
        `${dropped.length} region(s) are too small for a ${spacing} lattice and are not drawn (${shown}${more}): each is wedged between neighbours that hold only one dot themselves. A smaller spacing gives them room`,
      )
    }
    if (this.heightOptions) notes.push(...this.adviseHeight())
    return notes
  }

  /** What is worth knowing about a height before publishing it. */
  private adviseHeight(): string[] {
    const notes: string[] = []
    const h = this.heightOptions ?? {}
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
    if (h.field == null && this.config.scale?.type === 'ordinal') {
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
      (h.field != null || !this.config.normalizeBy) &&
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
    const shorter = Math.min(this.viewport.width, this.viewport.height)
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
    if (!this.pathsValid) this.build()
    let dots = this.columnDots
    if (!dots.length) return []
    // A legend-muted class lies flat, so it hides nothing: muting the tall
    // classes is how a reader sees behind them, and the answer here has to agree
    // with what they then see. Nor is it reported as hidden itself, since the
    // reader switched it off on purpose.
    if (this.mutedClasses.size) {
      const flat = new Set<number>()
      for (const feature of this.geo.features) if (this.isMuted(feature)) flat.add(feature.index)
      if (flat.size) dots = dots.filter((d) => !flat.has(d.index))
      if (!dots.length) return []
    }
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
    for (const index of regions) {
      if (shown.has(index)) continue
      const f = this.geo.features[index]
      out.push(String(f?.name ?? f?.key ?? index))
    }
    return out
  }

  private droppedNames(): string[] {
    if (!this.pathsValid) this.build()
    const indices = this.grid === 'geo' ? this.geoSample().dropped : this.screenDropped
    return indices.map((i) => {
      const f = this.geo.features[i]
      return String(f?.name ?? f?.key ?? i)
    })
  }

  // --- the geo grid ---------------------------------------------------------

  private build(): void {
    this.runs = []
    this.columnDots = []
    this.paths = this.grid === 'geo' ? this.buildGeo() : this.buildScreen()
    this.pathsValid = true
  }

  /**
   * World units between two dots, measured on the map as it opened, which is
   * what the lattice was laid on. On a globe the centre is the one point drawn
   * at true scale, so the answer is the same at any rotation.
   */
  private nominal(): number {
    const measure = () => nominalSpacing(this.viewport, this.spacing, this.geo)
    return this.spherical ? measure() : this.atOpening(measure)
  }

  /** Project the kept places, cull what the projection hides, and draw them. */
  private buildGeo(): Map<number, string> {
    const out = new Map<number, string>()
    const projection = this.viewport.projection
    if (!projection) return out

    const sample = this.geoSample()
    const nominal = this.nominal()
    if (!(nominal > 0)) return out
    const half = this.dotHalf(nominal, 1)
    if (half < MIN_DOT / 2) return out
    const precision = 3
    // On a tilted map a dot lies on the ground, so it is shortened with it.
    const squash = this.viewport.tiltCos
    const tail = dotTail(this.shape, half, precision, squash)
    const columns = this.columns
    const radial = this.radial
    this.columnHalf = radial ? Math.min(RADIAL_HALF, half) : half
    this.columnReach = (this.shape === 'hexagon' ? half / SQRT3_2 : half) * squash
    this.columnSquash = squash
    // With `data`, each dot stands at what was binned onto it; otherwise every
    // dot stands at its region's height.
    const binned = columns ? this.binned() : null

    // A projection that hides part of the sphere (a globe, or anything given a
    // clip angle) hides the dots there too. Only a globe foreshortens them: on a
    // stereographic map the edge is a projection artefact rather than a horizon,
    // and dots shrinking towards it would read as data.
    const clipAngle = typeof projection.clipAngle === 'function' ? projection.clipAngle() : null
    const horizon =
      typeof clipAngle === 'number' && clipAngle > 0 ? Math.cos(clipAngle * RAD) : null
    const globe = this.viewport.isGlobeView
    const [cl, cp] = this.viewport.subObserver()
    const sinP0 = Math.sin(cp * RAD)
    const cosP0 = Math.cos(cp * RAD)

    for (const [index, points] of sample.points) {
      let d = ''
      const feature = this.geo.features[index]
      const regionHeight =
        columns && feature && !binned ? this.drawnHeight(this.heights().get(index) ?? null) : 0
      const featureKey = feature ? String(feature.key || feature.index) : String(index)
      // Keyed by row: a region's places arrive in row order from the scan, but
      // a small neighbour's dot can be handed over out of it. Every region gets
      // its runs, flat or not, so a region rising off the ground (or falling
      // back to it) has dots to tween.
      //
      // On a globe a run is the whole region instead, every dot of it whether
      // it faces the reader or not: a dot behind the globe can still stand a
      // spike past the limb, and a run that kept only the dots in view would
      // change its length at every turn and restart any tween in progress.
      const runs = new Map<number, { run: ColumnRun; heights: number[]; depth: number[] }>()
      for (const [lon, lat, row, col] of points) {
        let scale = 1
        let cosC = 1
        let hidden = false
        if (horizon !== null) {
          cosC =
            sinP0 * Math.sin(lat * RAD) + cosP0 * Math.cos(lat * RAD) * Math.cos((lon - cl) * RAD)
          if (cosC < horizon) {
            if (!radial) continue
            hidden = true
          } else if (globe) scale = cosC
        }
        // Behind a globe the projection still gives a point: the one on the
        // disc under the place, which is what a radial spike scales out from.
        const world = this.viewport.project([lon, lat])
        if (!world) continue
        // A hidden place draws no dot: it is on the far side of the sphere.
        if (!hidden && scale === 1) {
          d += dotPath(world[0], world[1], tail, precision)
        } else if (!hidden) {
          const h = half * scale
          if (h >= MIN_DOT / 2) {
            d += dotPath(world[0], world[1], dotTail(this.shape, h, precision), precision)
          } else if (!radial) continue
        }
        if (!columns) continue
        const e = binned ? this.drawnHeight(binned.dots.get(`${row}:${col}`) ?? null) : regionHeight
        if (!radial)
          this.columnDots.push({ index, row, x: world[0], base: world[1], top: world[1] - e })
        const runRow = radial ? 0 : row
        let entry = runs.get(runRow)
        if (!entry) {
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
          runs.set(runRow, entry)
        }
        entry.run.at.push(world[0], world[1])
        entry.heights.push(e)
        if (radial) entry.depth.push(cosC)
      }
      for (const { run, heights, depth } of runs.values()) {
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
      if (d) out.set(index, d)
    }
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
      return out
    }
    // Back to front. Columns in one row never overlap sideways (a dot is at
    // most a step wide) and a column can only rise over the rows behind it, so
    // painting rows in ascending order is exact. Within a row the order is
    // fixed by the feature, so an update never reorders the faces.
    this.runs.sort((a, b) => a.row - b.row || a.index - b.index)
    return out
  }

  private geoSample(): GeoSample {
    const key = `${this.spacing}|${this.shape}|${this.lattice}`
    if (this.spherical) {
      const meridian = this.centralMeridian()
      return cachedSample(this.geo, ON_THE_SPHERE, `${key}|${this.equalArea}|${meridian}`, () =>
        this.sampleSphere(meridian),
      )
    }
    const projection = this.viewport.projection
    if (!projection) return { points: new Map(), dropped: [] }
    return cachedSample(this.geo, projection, key, () => this.atOpening(() => this.sampleMap()))
  }

  /**
   * The flat map's lattice: laid over the map as drawn, kept as places.
   *
   * Anchored on the map's centre so it sits symmetrically about the central
   * meridian and the equator, which is where a reader looks for a seam.
   */
  private sampleMap(): GeoSample {
    const projection = this.viewport.projection
    const invert = projection?.invert
    const flat = this.flatLattice()
    if (!projection || typeof invert !== 'function' || !flat) {
      return { points: new Map(), dropped: [] }
    }
    const { lattice } = flat
    const [ax, ay] = flat.anchor

    const regions: RegionInput[] = []
    for (const feature of this.geo.features) {
      const rings = projectedRings(projection, feature.geometry, geoStream).map((ring) =>
        shift(ring, -ax, -ay),
      )
      if (!rings.length) continue
      // On the ground, like the rings: the lattice is laid on the map as seen
      // from straight above, and tipped back only when it is drawn.
      const centroid = this.viewport.groundPath?.centroid(feature.geometry)
      regions.push({
        index: feature.index,
        rings,
        anchor:
          centroid && Number.isFinite(centroid[0]) ? [centroid[0] - ax, centroid[1] - ay] : null,
      })
    }

    const { cells, dropped } = sampleRegions(regions, lattice)
    const points = new Map<number, Place[]>()
    for (const [index, list] of cells) {
      const places: Place[] = []
      for (const cell of list) {
        const place = invert([cell.x + ax, cell.y + ay])
        if (place && Number.isFinite(place[0]) && Number.isFinite(place[1])) {
          places.push([place[0], place[1], cell.row, cell.col])
        }
      }
      if (places.length) points.set(index, places)
    }
    return { points, dropped }
  }

  /**
   * The flat map's lattice on the ground, in world units relative to where it
   * is pinned, and the pin. Run at the opening rotation, as the sample is.
   */
  private flatLattice(): { lattice: LatticeSpec; anchor: [number, number] } | null {
    const spacing = nominalSpacing(this.viewport, this.spacing, this.geo)
    if (!(spacing > 0)) return null
    return {
      lattice: planeLattice({
        spacing,
        rowRatio: rowRatio(this.shape, this.lattice),
        staggered: this.lattice === 'staggered',
      }),
      anchor: this.latticeAnchor(),
    }
  }

  /** The globe's lattice: rows along the parallels, in degrees. */
  private sphereLattice(meridian: number): LatticeSpec {
    return geoLattice({
      spacing: this.spacing,
      rowRatio: rowRatio(this.shape, this.lattice),
      staggered: this.lattice === 'staggered',
      equalArea: this.equalArea,
      meridian,
    })
  }

  private sampleSphere(meridian: number): GeoSample {
    const lattice = this.sphereLattice(meridian)
    const regions: RegionInput[] = this.geo.features.map((f) => ({
      index: f.index,
      rings: geoRings(f.geometry),
      anchor: geoAnchor(f),
    }))
    const { cells, dropped } = sampleRegions(regions, lattice)
    const points = new Map<number, Place[]>()
    for (const [index, list] of cells)
      points.set(
        index,
        list.map((c) => [c.x, c.y, c.row, c.col]),
      )
    return { points, dropped }
  }

  /** Run with the sphere turned back to where the map opened. */
  private atOpening<T>(fn: () => T): T {
    return this.openingRotation ? this.viewport.underRotation(this.openingRotation, fn) : fn()
  }

  /**
   * The longitude the globe's rows line up on: the middle of the map as it
   * opened. A projection that cannot rotate has no central meridian to report,
   * and the middle of its frame stands in.
   */
  private centralMeridian(): number {
    const lon = this.openingRotation ? -this.openingRotation[0] : mapCentre(this.viewport)?.[0]
    // Rounded so a wobble in how the centre was measured cannot miss the cache.
    return lon != null && Number.isFinite(lon) ? Math.round(lon * 1000) / 1000 + 0 : 0
  }

  /** Where the flat lattice is pinned, on the ground: the central meridian at the equator. */
  private latticeAnchor(): [number, number] {
    const pinned = this.viewport.groundProject([this.centralMeridian(), 0])
    if (pinned) return pinned
    // A composite has no point there (the equator is between its insets).
    const bounds = this.viewport.worldBounds
    if (!bounds) return [0, 0]
    return this.viewport.toGround([
      (bounds[0][0] + bounds[1][0]) / 2,
      (bounds[0][1] + bounds[1][1]) / 2,
    ])
  }

  // --- the screen grid ------------------------------------------------------

  private buildScreen(): Map<number, string> {
    const out = new Map<number, string>()
    const projection = this.viewport.projection
    if (!projection) return out

    const level = clusterLevel(this.viewport.camera.k)
    const zoom = levelScale(level)
    // The level's scale, not the live one, so every dot sampled at a level is
    // the same size as every other, exactly as a hexbin's cells are.
    const spacing = this.spacing / zoom
    const box = this.sampleBox()
    this.sampledLevel = level
    this.sampledBox = box

    const lattice: LatticeSpec = planeLattice({
      spacing,
      rowRatio: rowRatio(this.shape, this.lattice),
      staggered: this.lattice === 'staggered',
    })

    // Laid on the ground, as the geo grid's lattice is, and tipped back with it
    // when drawn: sampled on the tilted outlines instead, a dot would be round
    // while every other dot and outline on the map is foreshortened, and
    // sampled on the ground but drawn there, it would fall off its region. The
    // box is in world units as drawn, so it is taken back to the ground first.
    const viewport = this.viewport
    const tilted = viewport.tiltCos !== 1
    const groundBox: WorldBounds = tilted
      ? [viewport.toGround(box[0]), viewport.toGround(box[1])]
      : box
    const regions: RegionInput[] = []
    for (const feature of this.geo.features) {
      const rings = projectedRings(projection, feature.geometry, geoStream)
      if (!rings.length) continue
      const centroid = viewport.groundPath?.centroid(feature.geometry)
      regions.push({
        index: feature.index,
        rings,
        anchor: centroid && Number.isFinite(centroid[0]) ? centroid : null,
      })
    }

    const { cells, dropped } = sampleRegions(regions, lattice, groundBox)
    this.screenDropped = dropped

    const half = this.dotHalf(spacing, zoom)
    if (half < MIN_DOT / zoom / 2) return out
    // Two decimals of a screen pixel at this level, in world units.
    const precision = Math.max(2, Math.ceil(2 + Math.log10(Math.max(1, zoom))))
    const tail = dotTail(this.shape, half, precision, viewport.tiltCos)
    for (const [index, list] of cells) {
      const placed = tilted
        ? list.map((cell) => {
            const [x, y] = viewport.toTilted([cell.x, cell.y])
            return { ...cell, x, y }
          })
        : list
      out.set(index, pathOf(placed, tail, precision))
    }
    return out
  }

  /**
   * The world box a screen lattice is sampled over: the viewport and a margin
   * round it, which at the opening zoom takes in the whole map.
   *
   * Not cut to the map's fitted bounds. A pack's recommended view crops (Europe
   * drops Réunion, and its frame ends a few pixels below Malta), and a region
   * whose nearest lattice point fell just outside the crop would vanish rather
   * than sit at the edge of the frame where the reader can pan to it.
   */
  private sampleBox(): WorldBounds {
    const [[x0, y0], [x1, y1]] = this.visibleBox()
    const mx = (x1 - x0) * SCREEN_MARGIN
    const my = (y1 - y0) * SCREEN_MARGIN
    return [
      [x0 - mx, y0 - my],
      [x1 + mx, y1 + my],
    ]
  }

  private visibleBox(): WorldBounds {
    const a = this.viewport.screenToWorld([0, 0])
    const b = this.viewport.screenToWorld([this.viewport.width, this.viewport.height])
    return [a, b]
  }

  /**
   * Half a dot's width, in world units.
   *
   * @param nominal World units between neighbouring dots.
   * @param zoom The camera scale a pixel size is measured at.
   */
  private dotHalf(nominal: number, zoom: number): number {
    const size = this.config.size ?? DEFAULT_SIZE
    const fallback = nominal * 0.8
    // A percentage is of the spacing, which is already in world units. A bare
    // number is pixels, and a pixel is a world unit only at the camera scale it
    // was measured at.
    const width = isPercent(size)
      ? resolveSize(size, nominal, fallback)
      : resolveSize(size, 0, Number.NaN) / zoom
    const valid = Number.isFinite(width) && width > 0 ? width : fallback
    // Capped at a full step: past it neighbours overlap, and which one lands on
    // top is decided by drawing order rather than by anything on the map.
    if (valid >= nominal) return (nominal + TILE_BLEED / zoom) / 2
    return valid / 2
  }
}

const SHAPES: readonly PixelShape[] = ['circle', 'square', 'diamond', 'hexagon']

const SQRT3_2 = Math.sqrt(3) / 2

/** The side faces a column of this shape shows under a tilt, in painting order. */
function sideNames(shape: PixelShape): PrismFace[] {
  return shape === 'hexagon' || shape === 'diamond' ? ['left', 'right'] : ['front']
}

/** `height` as an object, or null when the series has none. */
export function heightOptionsOf(config: { height?: unknown }): PixelHeightOptions | null {
  const h = config.height
  if (h === true) return {}
  return h && typeof h === 'object' ? (h as PixelHeightOptions) : null
}

/**
 * Whether a pixel series' options stand its dots up as columns on a flat map:
 * height, on a geo grid, and the series shown. What `geo.view.tilt: 'auto'`
 * and the headroom in the fit are decided by, from the options alone.
 */
export function wantsColumns(config: {
  type?: string
  height?: unknown
  grid?: string
  visible?: boolean
}): boolean {
  return (
    config.type === 'pixel' &&
    config.visible !== false &&
    config.grid !== 'screen' &&
    !!heightOptionsOf(config)
  )
}

/** About 120 dots across the map's longitude span, rounded to a readable step. */
export function defaultGeoSpacing(geo: NormalizedGeo): number {
  return niceDegrees(lonSpan(Viewport.bounds(geo.collection)))
}

/**
 * The automatic tallest column, in screen pixels at the opening zoom: eight
 * lattice rows as seen on screen, at least 24px and at most 15% of the plot's
 * shorter side.
 *
 * Eight rows because occlusion depends on the tallest column measured in rows
 * and on nothing else (not the tilt), and at eight rows fewer than one base in
 * twenty is hidden on real data. The floor keeps a fine lattice from growing
 * stubs; the ceiling keeps a coarse one from towering over the map.
 *
 * @param nominal World units between neighbouring dots on the ground.
 * @param ratio The lattice's row gap as a share of its column step.
 */
export function autoHeightCap(viewport: Viewport, nominal: number, ratio: number): number {
  const ceiling = CAP_SHARE * Math.min(viewport.width, viewport.height)
  const rows = CAP_ROWS * nominal * ratio * viewport.tiltCos
  return Math.max(0, Math.min(Math.max(rows, CAP_MIN), ceiling))
}

/**
 * The tallest column a pixel series' options ask for, in screen pixels at the
 * opening zoom: `height.range[1]` when given (held to half the plot's height),
 * the automatic height otherwise.
 * Null when the series draws no columns. Asked by the map while it fits, before
 * the series exists, because the fit has to leave room above the ground for it.
 */
export function pixelHeightCap(
  viewport: Viewport,
  config: PixelSeriesOptions,
  geo: NormalizedGeo,
): number | null {
  if (!wantsColumns(config)) return null
  const ranged = rangeCap(viewport, heightOptionsOf(config)?.range)
  if (ranged != null) return ranged
  const asked = config.spacing
  const spacing =
    asked != null && Number.isFinite(asked) && asked > 0 ? asked : defaultGeoSpacing(geo)
  const shape = isShape(config.shape) ? config.shape : 'circle'
  const lattice =
    config.lattice === 'square' || config.lattice === 'staggered'
      ? config.lattice
      : latticeFor(shape)
  return autoHeightCap(viewport, nominalSpacing(viewport, spacing, geo), rowRatio(shape, lattice))
}

/**
 * World units between two dots a `spacing` apart, on the ground, measured at
 * the middle of the map along a meridian.
 *
 * Along a meridian because the globe's rows are what `equalArea` leaves
 * alone: the column step at the measuring point is `spacing / cos(latitude)`
 * degrees, which an equal-area projection draws the same length as `spacing`
 * degrees of latitude, so the dots come out round in their cells. At the
 * middle of the map because that is where the reader is looking, and on a
 * globe it is the one point the projection draws at true scale. On the ground,
 * untilted, because that is the plane the lattice is laid on.
 */
export function nominalSpacing(viewport: Viewport, spacing: number, geo: NormalizedGeo): number {
  const centre = viewport.rotatable ? viewport.subObserver() : mapCentre(viewport)
  const half = spacing / 2
  if (centre) {
    const lat = Math.max(-89, Math.min(89, centre[1]))
    const a = viewport.groundProject([centre[0], lat - half])
    const b = viewport.groundProject([centre[0], lat + half])
    if (a && b) {
      const length = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (length > 0) return length
    }
  }
  // A projection that cannot answer at the centre (a composite, asked about a
  // point between its insets) still knows how wide the map is.
  const bounds = viewport.worldBounds
  if (!bounds) return 0
  const span = lonSpan(Viewport.bounds(geo.collection))
  return ((bounds[1][0] - bounds[0][0]) * spacing) / span
}

function mapCentre(viewport: Viewport): LonLat | null {
  const bounds = viewport.worldBounds
  if (!bounds) return null
  return viewport.invert([(bounds[0][0] + bounds[1][0]) / 2, (bounds[0][1] + bounds[1][1]) / 2])
}

/**
 * The colours of a column's faces. The top is the class colour itself; the lit
 * side is mixed three quarters of `shading` towards black and the shaded side
 * six fifths of it, and a thin rim round the top is mixed a third of the way to
 * white, which parts a top from the face of the column behind it.
 *
 * A dark class swallows a darker side, so there the sides are mixed towards
 * white instead, with the lit side taking the larger share so the light still
 * falls from the left.
 */
export function columnShades(
  base: string,
  shading: number,
): { lit: string; shaded: string; rim: string } {
  const rgb = parseColor(base)
  if (!rgb) return { lit: base, shaded: base, rim: base }
  const s = clamp01(shading)
  const dark = rgbToOklab(rgb)[0] < DARK_CLASS
  return dark
    ? {
        lit: mix(base, '#ffffff', 1.2 * s),
        shaded: mix(base, '#ffffff', 0.75 * s),
        rim: mix(base, '#ffffff', 0.35),
      }
    : {
        lit: mix(base, '#000000', 0.75 * s),
        shaded: mix(base, '#000000', 1.2 * s),
        rim: mix(base, '#ffffff', 0.35),
      }
}

/** Three decimals, as the dots are written. */
function r3(v: number): number {
  return Math.round(v * 1000) / 1000
}

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : DEFAULT_SHADING
}

function formatShort(value: number): string {
  return Number.isInteger(value) ? value.toLocaleString() : value.toPrecision(3)
}

function isShape(value: unknown): value is PixelShape {
  return SHAPES.includes(value as PixelShape)
}

function isPercent(value: unknown): boolean {
  return typeof value === 'string' && value.trim().endsWith('%')
}

function shift(ring: Ring, dx: number, dy: number): Ring {
  const out = new Array<number>(ring.length)
  for (let i = 0; i < ring.length; i += 2) {
    out[i] = ring[i] + dx
    out[i + 1] = ring[i + 1] + dy
  }
  return out
}

/**
 * Where a region with no lattice point inside it gets its one dot on the globe:
 * the centre of its bounding box in degrees, which for anything small enough to
 * need it is inside or beside the region. Not the spherical centroid, which for
 * a scatter of islands can land in open water a long way from all of them.
 */
function geoAnchor(feature: NormalizedFeature): [number, number] | null {
  const [[west, south], [east, north]] = Viewport.bounds(feature.geometry)
  if (![west, south, east, north].every(Number.isFinite)) return null
  // A box that crosses the antimeridian has its west edge east of its east edge.
  const lon = east >= west ? (west + east) / 2 : (west + east + 360) / 2
  return [lon > 180 ? lon - 360 : lon, (south + north) / 2]
}

function pathOf(cells: readonly PixelCell[], tail: DotTail, precision: number): string {
  let d = ''
  for (const cell of cells) d += dotPath(cell.x, cell.y, tail, precision)
  return d
}
