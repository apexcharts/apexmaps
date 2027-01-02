/**
 * Public option types.
 *
 * This file is the product's main API surface, and the reason ApexMaps is
 * TypeScript rather than checked JavaScript: `Series` is a **discriminated
 * union**, so `type: 'arc'` requires `from`/`to` while `type: 'choropleth'`
 * requires `joinBy`, and getting it wrong is a compile error rather than a
 * dev-mode console warning. JSDoc cannot express that.
 *
 * Everything here stays JSON-serialisable in its declarative form. Function
 * forms are offered alongside (formatters, accessors) but never required, because
 * serialisability is what later makes saved dashboards, SSR, static story export
 * and agent authoring possible from one source of truth.
 *
 * @module types
 */

import type { Feature, FeatureCollection, Geometry, Position } from 'geojson'

// --- primitives -------------------------------------------------------------

/** `[longitude, latitude]` in degrees, WGS84. Always lon first, matching GeoJSON. */
export type LonLat = [number, number]

/** A point in projected world space, in pixels at camera scale 1. */
export type WorldPoint = [number, number]

/** A point in screen space, in CSS pixels relative to the plot. */
export type ScreenPoint = [number, number]

/** `[west, south, east, north]` in degrees. */
export type BBox4 = [number, number, number, number]

/** A box in world space: `[[x0, y0], [x1, y1]]`. */
export type WorldBounds = [WorldPoint, WorldPoint]

export interface PaddingObject {
  top?: number
  right?: number
  bottom?: number
  left?: number
}

export type Padding = number | PaddingObject

/**
 * `[lambda, phi]` or `[lambda, phi, gamma]` in degrees: the shape of
 * `geo.projection.rotate`. A gamma left out is 0, as it is there.
 */
export type RotateAngles = [number, number] | [number, number, number]

// --- views ------------------------------------------------------------------

/**
 * How a view change travels: along the zoom-and-pan arc, with a fixed duration
 * and easing, or not at all.
 */
export type ViewTransition = 'fly' | 'ease' | 'jump'

/**
 * The easings the camera accepts by name. A union rather than a string, so a
 * spec stays plain JSON and a typo fails to compile instead of falling back to
 * the default in silence.
 */
export type EasingName =
  | 'linear'
  | 'quadIn'
  | 'quadOut'
  | 'quadInOut'
  | 'cubicIn'
  | 'cubicOut'
  | 'cubicInOut'
  | 'quartOut'
  | 'expoOut'
  | 'circOut'
  | 'backOut'
  | 'elasticOut'

/**
 * An absolute view: what the camera frames and, on a projection that turns, how
 * the sphere is turned. Exactly one of `fit`, `center` or `rotate` says where.
 *
 * Absolute means the same view lands in the same place from wherever the map
 * is now. Anything a view does not decide is left as it is: a fit on a flat map
 * with no `rotate` keeps the current rotation, and on a globe a `center` or a
 * fit keeps the current roll unless `rotate` gives a gamma.
 */
export type ViewTarget = ViewFit | ViewCenter | ViewTurn

export interface ViewFit {
  /**
   * Frame the level's geometry (`'data'`, as `geo.view.fit` means it), the
   * whole sphere, a `[west, south, east, north]` box, or the features with these
   * keys at the level on screen.
   *
   * On a globe the fit turns the sphere to face what it frames, so `rotate` only
   * contributes its gamma. The whole sphere looks the same from every side, so
   * `'world'` decides no facing and takes `rotate` in full.
   */
  fit: 'data' | 'world' | BBox4 | readonly string[]
  /** Room around what is framed, in pixels. Default 24. */
  padding?: Padding
  /** Turn to apply with the fit. */
  rotate?: RotateAngles
  center?: never
  zoom?: never
}

export interface ViewCenter {
  /** The place at the middle of the plot. On a globe this turns the sphere. */
  center: LonLat
  /**
   * Camera scale, in `map.zoom` units: 1 is the level's opening fit. Default 1,
   * never the current scale, so the view is the same from anywhere. Clamped to
   * `interaction.zoom.min` and `max`.
   */
  zoom?: number
  /** On a globe `center` decides lambda and phi, so only the gamma applies. */
  rotate?: RotateAngles
  fit?: never
  padding?: never
}

export interface ViewTurn {
  /** Turn the sphere to exactly this rotation. */
  rotate: RotateAngles
  /**
   * Camera scale about the middle of the plot, from the opening framing, in
   * `map.zoom` units. Default 1.
   */
  zoom?: number
  fit?: never
  center?: never
  padding?: never
}

/** How `map.setView()` travels to its view. */
export interface SetViewOptions {
  /** Default `'fly'`. */
  transition?: ViewTransition
  /**
   * In ms. Unset, a flight takes a duration derived from how far it goes and an
   * ease takes 400.
   */
  duration?: number
  /** Default `'cubicInOut'`. */
  ease?: EasingName
}

// --- geometry and projection ------------------------------------------------

/** Anything accepted as geometry input. */
export type GeoInput =
  | FeatureCollection
  | Feature
  | Geometry
  | Feature[]
  /** A TopoJSON topology. Typed loosely because topojson-specification is optional. */
  | {
      type: 'Topology'
      objects: Record<string, unknown>
      arcs: unknown[]
      [key: string]: unknown
    }

/** Registry id, URL, or geometry. */
export type MapSource = string | GeoInput

export type ProjectionName =
  | 'equalEarth'
  | 'mercator'
  | 'webMercator'
  | 'epsg:3857'
  | 'equirectangular'
  | 'plateCarree'
  | 'epsg:4326'
  | 'naturalEarth'
  | 'orthographic'
  | 'albers'
  | 'albersUsa'
  | 'conicConformal'
  | 'conicEqualArea'
  | 'conicEquidistant'
  | 'azimuthalEqualArea'
  | 'azimuthalEquidistant'
  | 'gnomonic'
  | 'stereographic'
  | 'transverseMercator'
  | 'identity'
  /** Anything registered via `ApexMaps.registerProjection()`. */
  | (string & {})

export interface ProjectionSpec {
  name?: ProjectionName
  /** `[lambda, phi]` or `[lambda, phi, gamma]` in degrees. */
  rotate?: RotateAngles
  center?: LonLat
  /** Standard parallels, for conic projections. */
  parallels?: [number, number]
  angle?: number
  clipAngle?: number
  clipExtent?: WorldBounds
  reflectX?: boolean
  reflectY?: boolean
}

// --- scales -----------------------------------------------------------------

export type ScaleType =
  | 'quantile'
  | 'quantize'
  | 'equalInterval'
  | 'jenks'
  | 'naturalBreaks'
  | 'threshold'
  | 'linear'
  | 'log'
  | 'sqrt'
  | 'ordinal'

export type PaletteName =
  | 'blues'
  | 'greens'
  | 'oranges'
  | 'reds'
  | 'purples'
  | 'greys'
  | 'viridis'
  | 'magma'
  | 'teal'
  | 'rdbu'
  | 'brbg'
  | 'piyg'
  | 'spectral'
  | 'rdylgn'
  | 'apex'
  | 'tableau'
  | 'okabeIto'
  | (string & {})

export interface ScaleOptions {
  type?: ScaleType
  /** Number of classes for classed scales. Default 5. */
  classes?: number
  /**
   * Registered palette name, or an explicit colour list (taken literally).
   *
   * Unset, the scale picks a sequential ramp, or the diverging `'rdbu'` when
   * the values straddle zero, and then anchors it at zero: zero is the ramp's
   * neutral midpoint, equal magnitudes on either side get equal intensity, and
   * a classed scale always has a break at 0. Naming a palette, `'rdbu'`
   * included, or setting `domain` or threshold `breaks`, is taken as given and
   * turns the anchoring off. To centre a named diverging palette yourself, give
   * a continuous scale a domain symmetric about zero, or a threshold scale
   * breaks that include 0.
   */
  palette?: PaletteName | string[]
  domain?: [number, number]
  /** Explicit breaks, required by `type: 'threshold'`. */
  breaks?: number[]
  reverse?: boolean
  /** Round the domain outward. Default true for continuous scales. */
  nice?: boolean
  nullColor?: string
  nullLabel?: string
}

export type SizeScaleType = 'sqrt' | 'linear' | 'log'

export interface SizeOptions {
  /** Field or accessor supplying the magnitude. Defaults to the series' `valueField`. */
  field?: string | ((datum: unknown) => number | null | undefined)
  /**
   * `'sqrt'` by default, and deliberately: radius proportional to value makes a
   * circle's *area* grow with the square of the value, which overstates large
   * values by a wide margin. Linear is available and warns in dev mode.
   */
  scale?: SizeScaleType
  /** `[minRadius, maxRadius]` in screen pixels. */
  range?: [number, number]
  domain?: [number, number]
}

/**
 * Height as a visual channel: a value drawn as how tall a mark stands.
 *
 * The same shape as {@link SizeOptions}, so `field`, `scale`, `domain` and
 * `range` mean what they mean on bubbles. Colour stays the primary encoding:
 * height is read against neighbouring marks whose bases a tall mark in front
 * can hide, so it is best kept to the measure the colour already shows.
 */
export interface HeightOptions {
  /** Field or accessor supplying the height. Defaults to the series' value. */
  field?: string | ((datum: unknown) => number | null | undefined)
  /**
   * `'linear'` by default. A column is read by its length, not its area, so the
   * square root that is right for a bubble understates every difference here.
   */
  scale?: SizeScaleType
  /**
   * Default `[0, largest value]`. Zero is the ground, so a column's height
   * starts from nothing rather than from the smallest value, and a negative
   * value has nowhere to stand and is drawn flat.
   */
  domain?: [number, number]
  /**
   * `[shortest, tallest]` drawn height in screen pixels at the zoom the map
   * opened at. Heights ride the zoom like the ground they stand on.
   *
   * Defaults to `[0, auto]`, where auto is eight rows of the lattice as seen on
   * screen, at least 24px and at most 15% of the plot's shorter side. Eight rows
   * is where tall columns in front start to hide a noticeable share of the
   * columns behind them.
   *
   * The tallest is held to half the plot's height, with a warning past it, so
   * the room kept above the ground for the columns always leaves the ground
   * some of the plot to be drawn in. On a globe, where each dot stands as a
   * radial spike, it is held to 30% of the plot's shorter side instead: the
   * most room the fit can leave round the disc and still keep a globe.
   */
  range?: [number, number]
  /** What the height is called in the tooltip and the accessible description. */
  name?: string
  /**
   * How much darker the sides of a mark are than its top, 0 to 1. Default 0.3;
   * 0 draws the sides in the top's colour. The top always keeps the exact class
   * colour, so it matches the legend. On a dark class the sides are lightened
   * by the same amount instead, since darkening a dark colour shows nothing.
   */
  shading?: number
}

/** Height on a pixel series: each dot stands up as a column. */
export interface PixelHeightOptions extends HeightOptions {
  /**
   * What one column stands for. `'region'` (the default) gives every dot of a
   * region the region's value, which suits rates and averages. `'dot'` shares
   * the region's value evenly between its dots, so the volume of a region's
   * block is its value, which is the honest choice for totals: with
   * `'region'`, a large region's block grows with its area as well as its value.
   * Ignored when `data` is given.
   */
  per?: 'region' | 'dot'
  /**
   * Points binned onto the lattice, so each dot stands at what fell on it
   * rather than at its region's value: cities or gridded population rise as
   * peaks out of their region instead of as one plateau per region.
   *
   * The same datum a hexbin takes: a position (`lon`/`lat`, `lng` or
   * `coordinates`) and, for every aggregate but `'count'`, a number read from
   * `field` (default `value`). A point goes to the nearest dot within a step
   * of it, so a coastal city still lands on the shore; one with no dot that
   * near is left out, and debug mode counts them. The region's colour still
   * comes from the series' own data. Hover and the tooltip report the region:
   * its points combined the same way.
   */
  data?: readonly HexbinDatum[]
  /** How the points on one dot combine. Default `'sum'`; the same choices as a hexbin. */
  aggregate?: HexbinAggregate
}

export interface LegendItem {
  color: string
  label: string
  from?: number
  to?: number
  count?: number
  isNull?: boolean
  /**
   * The tile this class is painted with, when the series has a pattern fill, so
   * the swatch shows what the map shows. Filled in by the series; there is nothing
   * to set here.
   */
  pattern?: ResolvedPattern
  /**
   * The dot a pixel map draws, so the swatch is a few of its dots rather than a
   * flat chip. Filled in by the series, like `pattern`.
   */
  mark?: PixelShape
}

export interface SizeLegendEntry {
  radius: number
  value: number
  label: string
}

// --- series -----------------------------------------------------------------

/** `'name'`, `['iso_a3', 'code']`, or `{ geo, data }`. */
export type JoinSpec = string | [string, string] | { geo?: string; data?: string }

export interface StrokeOptions {
  color?: string
  width?: number
  opacity?: number
  /** SVG dash pattern, e.g. `'4 2'`. */
  dashArray?: string
}

export interface SeriesLabelOptions {
  show?: boolean
  /**
   * Property to label each region with, or a function returning the text. The
   * function is called once per region with the feature being labelled (its
   * `key`, `name` and geometry `properties`), not with a data row: a label
   * belongs to a region, and a region need not have a row.
   */
  field?: string | ((feature: NormalizedFeature) => string)
}

export interface MarkAnimationOptions {
  /** `'grow'` for symbols, `'draw'` for paths, `'fade'` for either. */
  type?: 'grow' | 'draw' | 'fade' | 'none'
  duration?: number
  /** Per-mark delay, in ms, applied in render order. */
  stagger?: number
  ease?: string
}

interface SeriesCommon {
  name?: string
  visible?: boolean
  opacity?: number
  stroke?: StrokeOptions
  labels?: SeriesLabelOptions
  animation?: MarkAnimationOptions
  /** Field or accessor for the primary value. Default `'value'`. */
  valueField?: string | ((datum: unknown) => number | null | undefined)
}

/** What a drilldown decision gets told about the feature that was clicked. */
export interface DrilldownContext {
  /** Join key of the clicked feature: the key the child level is scoped by. */
  key: string
  name?: string
  /** The joined data row, when the feature had one. */
  datum: unknown
  properties?: Record<string, unknown>
  /** Level being entered. 1 is the first level below the top. */
  depth: number
  /** Map currently displayed, when it came from the registry. */
  from?: string
}

export interface DrilldownOptions {
  /**
   * The child map: a registry id, a URL, or geometry. The function form receives
   * the clicked feature and may return `null` to refuse, which is how a map with
   * children for only some features declines the rest.
   */
  map: string | ((context: DrilldownContext) => MapSource | null | undefined)
  /**
   * Which child features belong to the clicked parent.
   *
   * `'auto'` (default) looks for a child property holding the parent's key
   * (`state_abbr`, `cntr_code`, `adm0_a3`), then falls back to a key prefix
   * (county FIPS `06037` under state `06`, NUTS `DE12` under `DE1`). Published
   * hierarchical geometry nearly always carries one or the other, so the common
   * case needs no configuration. `'all'` draws the whole child map.
   */
  scope?: 'auto' | 'property' | 'keyPrefix' | 'all'
  /** Child property holding the parent's key. Skips detection. */
  parentField?: string
  /**
   * `'zoom'` (default) frames the clicked feature, hands the child level the exact
   * place on screen that feature had, dissolves the level being left out over it,
   * and develops the child out of the parent's own colour from the middle
   * outwards. So the geography never moves across the swap and the child is never
   * simply *there*: what the reader sees is the parent shape dividing into its
   * children. `'none'` swaps with no motion, which is also what a reader who has
   * asked for reduced motion gets either way.
   */
  animate?: 'zoom' | 'none'
  /** Trail above the map, with a way back up. Default true. */
  breadcrumb?: boolean | { rootLabel?: string }
}

/**
 * What a per-feature fill decision gets told about the feature it is deciding
 * for. `color` is the colour the scale already resolved, so a pattern can tint
 * itself from the data rather than being told a colour twice.
 */
export interface FillContext {
  key: string
  name?: string
  value: number | null
  datum: unknown
  properties?: Record<string, unknown>
  /** What the feature would have been filled with, flat. */
  color: string
  /** Class index on the scale, or -1 on a continuous scale. */
  classIndex: number
}

/**
 * Built-in pattern tiles. `'custom'` takes `path` instead.
 *
 * Shape tiles (`dots`, `squares`, `checks`) are filled; line tiles (`lines`,
 * `grid`, `diagonal`, `crosshatch`) are stroked at `strokeWidth`.
 */
export type PatternType =
  'dots' | 'squares' | 'checks' | 'lines' | 'grid' | 'diagonal' | 'crosshatch' | 'custom'

export interface PatternFillOptions {
  /** Default `'dots'`. */
  type?: PatternType
  /** Tile geometry for `type: 'custom'`, drawn in a `size` by `size` box. */
  path?: string
  /**
   * Spacing between one mark and the next, in screen pixels. Default 10.
   *
   * Screen pixels, not world: the tile is rescaled as the reader zooms so the
   * texture holds its size, on the same reasoning as `non-scaling-stroke`. A
   * texture that grows with the camera stops reading as a texture and starts
   * reading as geometry.
   *
   * The marks are deliberately small against it (a dot covers about a twelfth of
   * its tile), because the fill is still the colour and the tile is a mark on it.
   * Tightening the spacing is how a patterned map turns muddy: the ink averages
   * with the colour into a shade that is on no scale.
   */
  size?: number
  /**
   * Ink colour. Defaults to white on a background dark enough to carry it, and to
   * a darkened tint of the background otherwise, so the texture stays legible
   * across a whole sequential ramp without being configured per class.
   */
  color?: string
  /** Tile background. Defaults to the colour the scale resolved for the feature. */
  background?: string
  /** Ink weight for line tiles. Default a fifth of `size`, so gaps dominate. */
  strokeWidth?: number
  /** Rotate the tile, in degrees. Default 0. */
  angle?: number
  /** Ink opacity. Default 1. */
  opacity?: number
}

/**
 * A pattern with every default applied: what the renderer draws, and what a legend
 * swatch is handed so it can draw the same tile. `resolvePattern` produces it.
 */
export interface ResolvedPattern {
  type: PatternType
  path?: string
  size: number
  color: string
  background: string
  strokeWidth: number
  angle: number
  opacity: number
}

export interface ImageFillOptions {
  /**
   * Image URL. The function form runs per feature, which is the useful one: it is
   * how each region gets its own picture (a flag, a satellite tile, a portrait).
   * Returning `null` leaves that feature on its flat colour.
   */
  src: string | ((context: FillContext) => string | null | undefined)
  /**
   * How the image sits in the feature's bounding box. `'cover'` (default) fills
   * the box and crops the overflow, `'contain'` fits the whole image inside it,
   * `'fill'` stretches. The feature's own outline does the clipping either way.
   */
  fit?: 'cover' | 'contain' | 'fill'
  /**
   * Painted under the image. Defaults to the feature's flat colour, which is what
   * shows through a `'contain'` fit and while the image is still loading.
   */
  background?: string
  /** Image opacity. Default 1. */
  opacity?: number
}

/**
 * Texture instead of, or over, a flat fill.
 *
 * Both are licensed features: they work without a key for evaluation, with a
 * watermark.
 *
 * `image` wins where both are set. No-data features are never textured: an
 * absence has to keep reading as an absence, and a pattern over it reads as one
 * more category.
 */
export interface SeriesFillOptions {
  /** One pattern for the series, or a decision per feature. */
  pattern?: PatternFillOptions | ((context: FillContext) => PatternFillOptions | null | undefined)
  image?: ImageFillOptions
}

/**
 * What every series that colours a region by its value shares: the join, the
 * scale, normalisation and drilldown. A choropleth paints the region's outline
 * with that colour and a pixel map paints a lattice of dots inside it, and
 * nothing upstream of the paint differs between the two.
 */
interface RegionSeriesOptions extends SeriesCommon {
  joinBy?: JoinSpec
  data?: readonly unknown[]
  /** Apply normalised and alias matches, reporting each substitution. */
  fuzzyJoin?: boolean
  scale?: ScaleOptions
  /**
   * Divide the value by another field before mapping, e.g. `'population'`. The
   * legend retitles itself, because a choropleth of counts across unequal areas
   * mostly redraws the population map.
   */
  normalizeBy?: string
  /**
   * Click a feature to replace the map with a deeper level.
   *
   * The series keeps its own `data` across levels, so a single array holding rows
   * for both levels (states and counties, keyed the same way) needs no extra
   * wiring. For data fetched per level, listen for the `drilldown` event and call
   * `updateSeries` from the handler: the child level is already on screen by then.
   *
   * Licensed feature: works without a key for evaluation, with a watermark.
   */
  drilldown?: DrilldownOptions
}

export interface ChoroplethSeriesOptions extends RegionSeriesOptions {
  type?: 'choropleth'
  /**
   * Pattern or image fills, on top of what `scale` decided.
   *
   * Licensed feature: works without a key for evaluation, with a watermark.
   */
  fill?: SeriesFillOptions
}

/** The mark a pixel map draws at each lattice point. */
export type PixelShape = 'circle' | 'square' | 'diamond' | 'hexagon'

/**
 * A choropleth drawn as a lattice of dots: every region is the set of lattice
 * points that fall inside it, each painted the region's colour.
 *
 * The data side is the choropleth's, unchanged: one row per region, joined the
 * same way, classed by the same scale, with the same legend, tooltip, selection
 * and drilldown. What changes is the mark. Each region is still one element on
 * the page, so hover and keyboard focus treat it as one region, and the gaps
 * between its dots answer to the pointer as the region they sit in.
 *
 * Licensed feature: works without a key for evaluation, with a watermark.
 */
export interface PixelSeriesOptions extends RegionSeriesOptions {
  type: 'pixel'
  /** Default `'circle'`. */
  shape?: PixelShape
  /**
   * What the lattice is fixed to. Default `'geo'`.
   *
   * `'geo'` fixes it to the ground. It is laid evenly over the map as the map
   * opens, and from then on every dot is a place: zooming in enlarges the dots,
   * a resize moves them with the land, and nothing is resampled. On a globe,
   * where the map as it opens is only one hemisphere, it is laid on the sphere
   * itself instead, in rows along the parallels, so it turns with the world.
   * This is the only grid a globe accepts, because one fixed to the screen
   * would have to be resampled on every frame of a spin.
   *
   * `'screen'` lays it on the screen, so the dots are evenly spaced whatever the
   * projection does to the ground underneath. It is resampled as the reader
   * zooms, at the same quantized levels clustering and hexbins use, so a zoom
   * refines the lattice instead of magnifying it and a pan never resamples it.
   */
  grid?: 'geo' | 'screen'
  /**
   * Distance from one dot to the next: **degrees** on a `'geo'` grid (measured
   * at the middle of the map), **screen pixels** on a `'screen'` one.
   *
   * Defaults to about 120 dots across the map on a geo grid, rounded to a
   * readable step, so a world map gets 3° and a single country gets a fraction
   * of one. On a screen grid the default is 8px.
   */
  spacing?: number
  /**
   * Size of each dot: a percentage of `spacing` (`'80%'`, the default), or a
   * number of pixels at the zoom the map opened at.
   *
   * At `'100%'` the shapes the lattice was chosen for meet their neighbours
   * exactly: squares make a solid grid, and hexagons and diamonds tile. Larger
   * values are clamped there, because past it neighbouring dots overlap and
   * which one ends up on top is an accident of drawing order.
   */
  size?: number | `${number}%`
  /**
   * How the rows sit against each other. Left out, the shape decides: squares
   * line up in a `'square'` grid, and circles, hexagons and diamonds are
   * `'staggered'`, with every other row shifted half a step so the dots pack.
   *
   * Row spacing follows from the two together, so each shape tiles cleanly: a
   * staggered lattice of hexagons or circles packs its rows closer than its
   * columns, and staggered diamonds interlock at half a step.
   */
  lattice?: 'square' | 'staggered'
  /**
   * On a globe, thin each row towards the poles so every dot covers the same
   * area of ground. Default true.
   *
   * Without it, a row near the pole has as many dots as the equator, on a
   * parallel a fraction of the length, and they crowd into a band. Globe only:
   * a flat map's lattice is laid on the map as drawn, which on an equal-area
   * projection is equal-area already, and the option is reported and ignored
   * anywhere else.
   */
  equalArea?: boolean
  /**
   * Stand each dot up as a column whose height shows a value. `true` shows the
   * series' own value, so colour and height agree; an object says which field,
   * how it scales and how tall the tallest column is.
   *
   * Columns need a view from the side, so a flat map with height tips back by
   * `geo.view.tilt` (35 degrees unless set). Each column answers the pointer as
   * its region, so a tall column in front of another region names itself, not
   * the region hidden behind it. On a `'screen'` grid the dots are drawn flat.
   *
   * Licensed feature, as a third dimension (`elevation`) on top of the pixel
   * map itself: works without a key for evaluation, with a watermark.
   */
  height?: PixelHeightOptions | boolean
}

/** A bubble datum: either an explicit position, or a join key resolved to a centroid. */
export interface BubbleDatum {
  lon?: number
  lat?: number
  /** Alias for `lon`, for data that came from a `[lat, lng]` world. */
  lng?: number
  value?: number | null
  name?: string
  [key: string]: unknown
}

export interface BubbleSeriesOptions extends SeriesCommon {
  type: 'bubble'
  data?: readonly BubbleDatum[]
  /** Join to geometry centroids when the data has no coordinates. */
  joinBy?: JoinSpec
  fuzzyJoin?: boolean
  size?: SizeOptions
  /** A single fill, or a scale to colour bubbles by a second variable. */
  color?: string
  colorScale?: ScaleOptions
  /** Field or accessor for the colour value, when `colorScale` is set. */
  colorField?: string | ((datum: unknown) => number | null | undefined)
  /**
   * Draw largest first so small bubbles stay clickable on top. Default true.
   * Turning it off is almost always a mistake.
   */
  sortBySize?: boolean
}

/**
 * Height on a spike series: how long each spike stands. The same options as a
 * pixel map's height, with a default range sized for a point mark.
 */
export interface SpikeHeightOptions extends HeightOptions {
  /**
   * `[shortest, tallest]` spike length in screen pixels. Spikes are point marks
   * and keep their length as the reader zooms, as a bubble keeps its size.
   *
   * Defaults to `[0, auto]`: 15% of the plot's shorter side for spikes standing
   * up the screen, and 35% of the globe's radius for radial spikes, which is
   * as far as a spike at the limb can stand before it reads as a line.
   *
   * The tallest is held, with a warning past it: standing up, to half the
   * plot's height, as a column is; radially, to 30% of the plot's shorter
   * side, which is the most room the fit can leave round the globe for the
   * spikes at its limb before the globe itself shrinks to nothing.
   */
  range?: [number, number]
}

/**
 * A spike series: a thin upright triangle on each point, whose length shows a
 * value. Placed as a bubble is, by `lon`/`lat` or by a join to a region's
 * centroid, and painted back to front so a tall spike in front covers the ones
 * behind it, as it would in the world.
 *
 * Length is read more exactly than a bubble's area, and a spike's footprint is
 * a few pixels wide however large its value, so dense points stay legible where
 * bubbles would pile up. The height scale is linear by default for that reason.
 *
 * Free on any map, including a globe. `direction: 'radial'` on a globe, where
 * spikes stand off the sphere, is a licensed feature (`elevation`).
 */
export interface SpikeSeriesOptions extends SeriesCommon {
  type: 'spike'
  /** A position, or a join key resolved to a region's centroid, exactly as on a bubble. */
  data?: readonly BubbleDatum[]
  /** Join to geometry centroids when the data has no coordinates. */
  joinBy?: JoinSpec
  fuzzyJoin?: boolean
  /** How values become lengths. `field`, `scale`, `domain` and `range` as on a bubble's size. */
  height?: SpikeHeightOptions
  /**
   * Width of a spike's base in screen pixels. Default 7 for spikes standing up
   * the screen and 6 for radial ones, which stand closer together at the limb.
   */
  width?: number
  /** A single fill, or a scale to colour spikes by a second variable. */
  color?: string
  colorScale?: ScaleOptions
  /** Field or accessor for the colour value, when `colorScale` is set. */
  colorField?: string | ((datum: unknown) => number | null | undefined)
  /**
   * `'up'` (the default) stands every spike straight up the screen from its
   * base, on any map, which is the direction lengths can be compared in.
   *
   * `'radial'` stands each spike out from the centre of an orthographic globe,
   * so spikes near the limb rise past it into the sky, including spikes whose
   * base has turned out of sight. A spike near the centre of the disc points
   * at the reader and shows little of its length, so radial spikes are a way
   * to present a globe rather than to read values off it. On any other
   * projection it falls back to `'up'`, with a warning.
   */
  direction?: 'up' | 'radial'
}

/**
 * A point to be binned. Position only, plus whatever the aggregate reads.
 *
 * There is no `joinBy` here, unlike a bubble. A hexbin over region centroids is
 * a mistake dressed as a map: it bins the *geometry*, so the answer is decided
 * by how the regions were drawn rather than by where anything happened, and the
 * result changes if the map does. Points are the input, and a caller who has
 * regions wants a choropleth.
 */
export interface HexbinDatum {
  lon?: number
  lat?: number
  /** Alias for `lon`, for data that came from a `[lat, lng]` world. */
  lng?: number
  /** `[lon, lat]`, for data that arrived as GeoJSON. */
  coordinates?: LonLat
  value?: number | null
  name?: string
  [key: string]: unknown
}

/** What a bin's colour reports about the points that landed in it. */
export type HexbinAggregate = 'count' | 'sum' | 'mean' | 'min' | 'max'

export interface HexbinSeriesOptions extends SeriesCommon {
  type: 'hexbin'
  data?: readonly HexbinDatum[]
  /**
   * Cell radius, centre to vertex, in **screen** pixels. Default 14.
   *
   * Screen and not world, so the cells stay the size you chose as the reader
   * zooms and the lattice refines instead of magnifying. That is the whole point
   * of binning rather than drawing the points: the resolution follows the reader.
   */
  radius?: number
  /** A vertex up, or a vertex to the side. Default `'pointy'`. */
  orientation?: 'pointy' | 'flat'
  /**
   * What the colour encodes. Default `'count'`, which needs no value field at
   * all and is the honest default for "where are these things".
   */
  aggregate?: HexbinAggregate
  /**
   * How the aggregate becomes a colour.
   *
   * The domain is taken from the bins, which are rebuilt when the reader crosses
   * a zoom level, so the class breaks move with it: the same colour means fewer
   * points per cell when the cells are smaller. That is the honest reading of a
   * density map and the legend follows it. Pass `domain` or `breaks` to pin the
   * classes instead, which is what you want if two maps have to be compared.
   */
  scale?: ScaleOptions
  /** Bins holding fewer points than this are not drawn. Default 1. */
  minCount?: number
  /**
   * Shrink each cell towards its centre, as a fraction of the radius, so the
   * lattice reads as cells rather than as one sheet. Default 0.
   */
  gap?: number
}

/**
 * An arc datum. `from` and `to` are required, because an arc without endpoints is
 * not an arc: catching that at compile time is precisely what the discriminated
 * union buys. Each may be a `[lon, lat]` pair or a geometry key to resolve against
 * the current map.
 */
export interface ArcDatum {
  from: LonLat | string
  to: LonLat | string
  value?: number | null
  name?: string
  [key: string]: unknown
}

export interface LineDatum {
  /** Vertex sequence the route passes through, in order. */
  path?: readonly LonLat[]
  /** Accepted as a synonym for `path`, because the data often arrives as GeoJSON. */
  coordinates?: readonly LonLat[]
  id?: string
  name?: string
  value?: number | null
  /** Per-route override of the series colour. */
  color?: string
  [key: string]: unknown
}

/**
 * Built-in marker shapes. Every one is drawn from a generated path so it scales
 * cleanly and needs no sprite sheet, no image load and no CORS.
 *
 * `pin` is the teardrop everyone expects from a map, and it is the one shape that
 * is anchored at its point rather than its centre.
 */
export type MarkerShape = 'circle' | 'square' | 'diamond' | 'triangle' | 'star' | 'cross' | 'pin'

export interface MarkerDatum {
  lon?: number
  lat?: number
  /** Accepted as a synonym for `lon`, because half the world's data uses it. */
  lng?: number
  name?: string
  value?: number | null
  /** Groups markers for colouring and the legend. */
  category?: string
  /** Per-point overrides. */
  shape?: MarkerShape
  color?: string
  size?: number
  [key: string]: unknown
}

/**
 * Clustering is an option on the marker series, not a series of its own.
 *
 * The data is identical either way: clustering is a decision about how to draw
 * points that would otherwise pile up, in the same way that a choropleth's
 * classification is a decision about how to colour values. Making it a separate
 * series type would fork position resolution, hit testing, colouring and the
 * legend for no gain, and would force callers to swap series types at a zoom
 * threshold.
 */
export interface ClusterOptions {
  /** Default true when a `cluster` object is present at all. */
  enabled?: boolean
  /** Screen-space merge distance in pixels. Default 60. */
  radius?: number
  /** Above this zoom, draw individual markers. Default 8. */
  maxZoom?: number
  /** Fewer members than this stay as individual markers. Default 2. */
  minPoints?: number
  /** Radius range in pixels for the cluster circle, smallest to largest count. */
  size?: [number, number]
  color?: string
  /** Show the member count inside the circle. Default true. */
  showCount?: boolean
  /** Zoom to the members' bounds when a cluster is clicked. Default true. */
  zoomOnClick?: boolean
}

export interface MarkerSeriesOptions extends SeriesCommon {
  type: 'marker'
  data?: readonly MarkerDatum[]
  /** Join to geometry centroids when the data carries no coordinates. */
  joinBy?: JoinSpec
  fuzzyJoin?: boolean
  /** Shape for every marker, or a function of the datum. */
  shape?: MarkerShape | ((datum: unknown) => MarkerShape)
  /**
   * Pixel size, the width of the shape's bounding box. Default 10.
   *
   * Fixed on purpose: a marker says "something is here". When size should encode
   * a quantity, that is the bubble series, which scales by area.
   */
  size?: number
  color?: string
  /** Field holding the category, for categorical colour and a legend. */
  colorBy?: string
  palette?: string
  /** Licensed feature: works without a key for evaluation, with a watermark. */
  cluster?: ClusterOptions
}

/**
 * Beads travelling along a route, so a connection reads as a direction.
 *
 * An arc says two places are related; it does not say which way anything moves,
 * and on a hub map every route leaves the same airport, so the reader cannot
 * infer it either. Drawn as a dashed companion path animated on its dash offset,
 * which is why `speed` and `spacing` are in screen pixels and the route's length
 * never enters into it: see `series/flow`.
 *
 * `prefers-reduced-motion`, `chart.animations.enabled: false` and a route count
 * past the flow budget all leave the beads in place and stop them moving, because
 * a dotted route still reads as a route.
 */
export interface FlowOptions {
  /**
   * `'dots'` beads the route, which is the one that reads as traffic. `'dash'`
   * marches a dashed highlight along it instead.
   */
  style?: 'dots' | 'dash'
  /**
   * Whether the beads belong to the ground or to the screen.
   *
   * `'zoom'`, the default, anchors them to the route: zooming in spreads them out
   * with the geography and enlarges them, so a bead stays over the same stretch of
   * route and the number of beads on it does not change. `'screen'` holds their
   * size and spacing fixed however far the reader zooms, which is what a dashboard
   * wants when the beads are furniture rather than geography, and which turns a
   * route into a dotted line once it is a few times longer than it opened.
   *
   * Each of the three is bounded under `'zoom'`, because each degenerates in its
   * own way at the far end of the camera. Beads reach three times their opening
   * size (past which they are a blob on a route that kept its own width), twice
   * their opening pace (past which they read as agitation), and six times their
   * opening spacing (past which they thin out until none is in view, because the
   * viewport does not grow with the zoom). Beyond all three the flow looks the same
   * however far the reader keeps going.
   */
  scale?: 'zoom' | 'screen'
  /**
   * Travel speed in screen pixels per second, at the zoom the map opened at.
   * Default 90.
   *
   * Under `scale: 'zoom'` a bead covers the same ground per second whatever the
   * zoom, so it appears faster the closer the reader gets, as anything moving over
   * a map does, up to twice this and then no faster.
   */
  speed?: number
  /**
   * Screen pixels between one bead and the next, at the zoom the map opened at, and
   * up to six times that as the reader zooms in. Default 56, which is chosen so that
   * a route of ordinary length carries a handful of beads rather than a dotted
   * texture.
   *
   * Lower it for a map of short routes: the pattern repeats along the path, so a
   * route shorter than the spacing carries at most one bead, and for part of each
   * cycle none.
   */
  spacing?: number
  /**
   * Bead diameter, or dash weight, in screen pixels. Defaults to the route's own
   * width so the heavy corridors carry the fat beads.
   */
  size?: number
  /** Defaults to the route's colour. */
  color?: string
  /** Default 1, so the beads stand off a route drawn under full opacity. */
  opacity?: number
  /**
   * Offset each route's phase, so a corridor of parallel routes reads as traffic
   * rather than as one synchronised pulse. Default true.
   */
  stagger?: boolean
}

/** Licensed feature: works without a key for evaluation, with a watermark. */
export interface ArcSeriesOptions extends SeriesCommon {
  type: 'arc'
  data?: readonly ArcDatum[]
  /**
   * Follow the great circle. Default true, and it matters: a straight line
   * between Tokyo and New York in Mercator is not the route a plane flies, and
   * naive straight lines break at the antimeridian.
   */
  geodesic?: boolean
  /**
   * Bulge the arc perpendicular to its chord, 0 to about 1. Decorative rather
   * than geographic: a curved arc is no longer the true path, so it is off by
   * default and mutually exclusive with `geodesic` accuracy.
   */
  curvature?: number
  /** Line width scale driven by `value`. */
  width?: SizeOptions
  color?: string
  colorScale?: ScaleOptions
  /** Draw a dot at each end. */
  endpoints?: { show?: boolean; radius?: number; color?: string }
  /** Send beads along the route, from `from` towards `to`. `true` for defaults. */
  flow?: boolean | FlowOptions
  /**
   * The geometry field string endpoints are matched against, in place of the
   * map's own key: `'name'` lets an endpoint read `'France'` on a map keyed by
   * ISO-3. Only the geometry side of the spec applies, since an endpoint is
   * already the key and there is no data field to read it from.
   */
  joinBy?: JoinSpec
}

/**
 * A route drawn through the vertices it is given, in order. Unlike an arc,
 * which derives the great circle between two endpoints, the caller supplies
 * the whole path: a GPS trace, a shipping lane, a transit line.
 *
 * Licensed feature: works without a key for evaluation, with a watermark.
 */
export interface LineSeriesOptions extends SeriesCommon {
  type: 'line'
  data?: readonly LineDatum[]
  /** Line width scale driven by `value`. */
  width?: SizeOptions
  color?: string
  colorScale?: ScaleOptions
  /** Draw a dot at each route's start and end. */
  endpoints?: { show?: boolean; radius?: number; color?: string }
  /** Send beads along the route, in the order its vertices were given. */
  flow?: boolean | FlowOptions
}

export type Series =
  | ChoroplethSeriesOptions
  | BubbleSeriesOptions
  | ArcSeriesOptions
  | MarkerSeriesOptions
  | LineSeriesOptions
  | HexbinSeriesOptions
  | PixelSeriesOptions
  | SpikeSeriesOptions

export type SeriesType = NonNullable<Series['type']>

// --- top-level options ------------------------------------------------------

export interface ChartOptions {
  width?: number | string
  height?: number | string
  /** Seeds the default `type` for series that omit it. */
  type?: SeriesType
  background?: string
  fontFamily?: string
  /**
   * `'story'` animates entrances; `'dashboard'` does not, because a dashboard
   * reader wants the number now rather than a performance.
   *
   * `'story'` is a licensed feature: works without a key for evaluation, with a watermark.
   */
  context?: 'story' | 'dashboard'
  /**
   * Value transitions. Data updates (`updateSeries`, palette changes, legend
   * toggles) tween fills, radii and stroke widths at `speed`; camera-driven
   * geometry never animates, because it is written per frame while panning.
   * Past a few thousand marks the engine degrades on its own: geometry stops
   * animating first, then everything, because dropped frames read as a bug
   * while a simpler transition reads as restraint. `prefers-reduced-motion`
   * disables all of it. `entrance` fades the mark layers in on first paint,
   * and defaults on only under `chart.context: 'story'`.
   */
  animations?: {
    enabled?: boolean
    speed?: 'slow' | 'normal' | 'fast' | 'instant' | number
    entrance?: boolean
  }
  events?: Partial<Record<ApexMapsEventName, (payload: never) => void>>
}

/**
 * A Dorling cartogram: one circle per region, its area proportional to a value.
 *
 * ```js
 * layout: {
 *   type: 'dorling',
 *   size: { field: 'votes', domain: [0, 60] },
 *   name: 'Electoral votes',
 * }
 * ```
 *
 * **Where the size comes from.** The first region series in `series` (a
 * choropleth or a pixel series, visible or not) is joined to the regions
 * exactly as that series joins, with its `joinBy`, `fuzzyJoin` and
 * `geo.keyField`, and each region's size is read off its row with
 * `size.field`, which defaults to that series' `valueField`, then `'value'`. A
 * string field missing from a row is read off the region's own properties
 * instead, so a pack that carries a population works with no data at all. A
 * function field is given the row, or the region's properties when it has no
 * row. `normalizeBy` is never applied: a size is an amount, not a rate. So a
 * map can be coloured by one number and sized by another, with the colour
 * series supplying both.
 *
 * A region with no size value, or a negative one, is still drawn, at the
 * smallest size, and the debug notes say how many: dropping it would lose the
 * region from the map and from the morph. A zero is drawn at the same
 * smallest size without a note, and reads as 0 in the tooltip and the table.
 *
 * A region outside the box the map is fitted to (`geo.view.fit`, or the bounds
 * the pack recommends, such as metropolitan France for `'fr'`) has no circle,
 * because the circles are packed inside that box; the debug notes name it.
 *
 * Clicking a colour class in the legend dims its circles, as on any other map.
 * It does not resize them: moving every circle on a legend click would lose the
 * reader's place.
 */
export interface DorlingLayoutOptions {
  type: 'dorling'
  /**
   * The same object a bubble series takes. `field` defaults to the size
   * series' `valueField`, then `'value'`; `scale`, `range` and `domain` keep
   * their bubble meanings, with `range` as `[minRadius, maxRadius]` in pixels at
   * the size the map opened at.
   *
   * Left out, the range is worked out so the circles cover about half the area
   * the regions they stand for cover (less on a map of thousands of regions),
   * from zero, so a circle's area stays proportional to its value. The domain
   * is `[0, largest value]`: pass one to keep sizes comparable across data
   * updates. No circle is drawn smaller than 1.5 px, so a zero is still a mark
   * a reader can find.
   */
  size?: SizeOptions
  /**
   * Empty space between neighbouring circles, in pixels at the size the map
   * opened at. Default 1, or 0.5 on a map of 2,000 regions or more.
   */
  gap?: number
  /**
   * What the size measures, such as `'Electoral votes'`. Titles the size
   * legend, the tooltip row and the data table column, and names the size in
   * the accessible description. Default: `size.field` when it is a string,
   * else the size series' `name` when the size is that series' own value,
   * else `locale.dorling.size`.
   */
  name?: string
}

/**
 * Everything `geo.layout` accepts: the real boundaries (`null`), a hex grid,
 * or a Dorling cartogram by its short name or with options. One type, so any
 * other option that chooses a representation takes exactly what this does.
 */
export type LayoutOption = 'hex' | 'dorling' | DorlingLayoutOptions | null

export interface GeoOptions {
  map?: MapSource | null
  /**
   * Draw the region set as something other than its real boundaries: a grid of
   * equal cells, or one circle per region sized by a value.
   *
   * ```js
   * geo: { map: 'us', layout: 'hex' }       // one hexagon per state
   * geo: { map: 'us/states@hex' }           // the same thing, named directly
   * geo: { map: 'us', layout: 'dorling' }   // one circle per state, sized by the data
   * geo: { map: 'us', layout: { type: 'dorling', size: { field: 'votes' }, name: 'Electoral votes' } }
   * ```
   *
   * Both are cartograms, not geography. Reach for one when the story is about
   * people, votes or money and land area is actively misleading, or when every
   * unit needs to be legible including the ones too small to see on a real map.
   * The cost is that a reader who does not already know the country navigates
   * it less easily, so it is a poor default and a strong deliberate choice.
   *
   * **`'hex'`** makes every region the same size, which answers "which region
   * is loud". The layout resolves independently of the boundaries and is
   * roughly fifty times smaller, so this form does not download geometry it
   * never draws. Layouts exist for a subset of the packs; `ApexMaps.listMaps()`
   * shows which, and an unavailable one is an error rather than a silent fall
   * back to real boundaries, which would look like the option had been ignored.
   * Only `'hex'` is named here, because that is what ships. Square grids are
   * supported by the generator and reachable through `ApexMaps.registerLayout()`
   * with `grid: 'square'`; there is no built-in square layout to name yet.
   *
   * **`'dorling'`**, the standard cartographic name, makes each region's
   * *area* the value, which answers "how much". Every region becomes a circle
   * packed without overlap as near as it can get to where the region is. It is
   * computed from whatever boundaries are loaded, so it works on every pack and
   * on registered or inline geometry. See {@link DorlingLayoutOptions} for where
   * the size comes from. Regions the projection cannot place (the US
   * territories under `'albersUsa'`) are left out and named in the debug notes.
   *
   * Turning a layout on or off through `updateOptions` **morphs** between the
   * two, region by region, rather than swapping them. That is the answer to the
   * cost above: a reader who cannot navigate a cartogram can navigate the map
   * it grew out of, and watching each region walk to its place is how they
   * learn which shape is which. It runs off `chart.animations`, so
   * `enabled: false` turns it off with everything else, and it stands down on
   * its own above the motion budget, or past about 40,000 points in flight (a
   * county map), where per-frame vertex work would cost frames.
   *
   * A grid has no geography, so while a hex layout is drawn `geo.projection`
   * and `geo.view.fit` stand down in favour of the layout's own plane and
   * framing: written for the real map (a conic, a box round the main islands),
   * they would flip the grid or frame empty space. This holds however the grid
   * is reached: `layout: 'hex'`, a layout id in `map`, or a layout added with
   * `ApexMaps.registerLayout()`, whose own projection and framing are set by
   * passing `meta.projection` or `meta.bounds` there. A Dorling layout keeps
   * them instead, because they decide where each region is and so where its
   * circle is seeded: the circles land on the pixels the geography would have
   * covered. Under any layout `geo.tiles`, `geo.graticule` and `geo.sphere`
   * stand down, since none of them line up with cells or circles, and all of
   * them apply again the moment the layout is switched off. `geo.view.padding`
   * applies to both. A layout change through `updateOptions` returns the camera
   * to the new view's fit, easing alongside the morph.
   *
   * Licensed feature: works without a key for evaluation, with a watermark.
   * Naming a layout id directly (`map: 'us/states@hex'`) or registering your own
   * through `ApexMaps.registerLayout()` is the same feature and is gated the
   * same way.
   */
  layout?: LayoutOption
  /** TopoJSON object name, when the topology holds several. */
  object?: string
  keyField?: string
  nameField?: string
  /** Normalise ring winding on ingest. Default true; see `geo/GeoData`. */
  repairWinding?: boolean
  /**
   * How lon/lat becomes the plane. Unset, the pack's recommendation, then
   * `'equalEarth'`. Ignored while a hex layout is drawn; a Dorling layout
   * places its circles where this projection puts each region (see `layout`).
   */
  projection?: ProjectionName | ProjectionSpec
  view?: {
    /**
     * What the initial view frames: the data, the whole sphere, nothing, or a
     * `[west, south, east, north]` box. Ignored while a hex layout is drawn,
     * which is framed by its own cells; a Dorling layout is framed by the same
     * box as the geography (see `layout`).
     */
    fit?: 'data' | 'world' | 'none' | BBox4
    padding?: Padding
    /**
     * Degrees the flat map is tipped back, from 0 (looking straight down) to
     * 60. `'auto'`, the default, is 35 when a pixel series has `height`, and 0
     * otherwise. One fixed view: north stays up, there is no perspective, and
     * the reader cannot drag it to another angle.
     *
     * Everything on the map shares the tilted ground (outlines, labels,
     * bubbles, annotations), and the map is fitted so the tilted ground and the
     * tallest column fit the plot together. Not available on a globe, where
     * height stands off the sphere instead, or with `tiles`, whose images
     * cannot be tipped back; both draw untilted and debug mode says why.
     *
     * Licensed feature (`elevation`): a tilt above 0 works without a key for
     * evaluation, with a watermark.
     */
    tilt?: number | 'auto'
  }
  graticule?: { show?: boolean; step?: number; color?: string; width?: number }
  sphere?: { show?: boolean; fill?: string; stroke?: string; width?: number }
  /** Fill for the no-data basemap drawn when no series is configured. */
  fill?: string
  /**
   * Raster tiles under the map, from a `{z}/{x}/{y}` web-map tile server. Off
   * unless a `url` is given, so no map requests anything from a third party
   * that its host did not configure. Not drawn while a grid layout is (see
   * `layout`). See {@link TileOptions}.
   */
  tiles?: TileOptions
  /** Disputed-territory policy. Declared but not applied yet. */
  boundaries?: 'de-facto' | 'un' | 'neutral-dashed' | 'none'
}

/** Which tile a request is for. */
export interface TileCoord {
  z: number
  x: number
  y: number
}

/** What `tiles.request` may hand back for one tile. */
export type TileRequest = string | { url: string; headers?: Record<string, string> }

/**
 * A raster tile underlay, from any server that cuts the world into
 * `{z}/{x}/{y}` squares of spherical Mercator: an OpenStreetMap-style server,
 * or a commercial provider's raster endpoint.
 *
 * Needs `geo.projection: 'webMercator'` (or `'mercator'`), unturned, because
 * that is the only projection the tiles were cut in. On any other the layer
 * stays empty and debug mode says why.
 *
 * Tiles sit under every series, inside the same transform as the geometry, so
 * they pan and zoom with it frame for frame. While they are showing, the
 * automatic basemap (the land drawn under a point-only map) gives way to them:
 * its fill fades and its outlines stay. A choropleth is data and keeps its
 * fill; give it `opacity` if the streets should show through.
 *
 * Exports leave the tiles out. An exported image cannot fetch them, and an
 * exported file that silently depends on a tile server and a key is not one a
 * reader can open.
 *
 * Licensed feature: works without a key for evaluation, with a watermark. The
 * `viewChange` event is free.
 */
export interface TileOptions {
  /**
   * Tile URL template. `{z}`, `{x}` and `{y}` are the tile; `{s}` is one of
   * `subdomains`, picked per tile so a server's hosts share the load.
   */
  url: string
  /** Default `['a', 'b', 'c']`. A string is split into characters. */
  subdomains?: string | readonly string[]
  /**
   * Credit line the tile provider requires, shown in the corner while tiles are
   * on screen. Plain text.
   */
  attribution?: string
  /**
   * Web-map zoom level below which no tiles are drawn, so the map shows its own
   * geometry until the reader has zoomed in this far. Measured on the view, as
   * `viewChange` reports it, so it does not move with `tileSize`. Default 0.
   */
  minZoom?: number
  /**
   * Highest `{z}` the server has, in its own levels. Past it the last level is
   * stretched rather than requested. Default 19.
   */
  maxZoom?: number
  /**
   * Tile edge in pixels at its own level. Default 256. Decides which `{z}` is
   * requested: tiles of 512px cover the view one level shallower than 256px
   * ones, so each draws at its own size rather than at half of it.
   */
  tileSize?: number
  /** Default 1. */
  opacity?: number
  /**
   * Called for every tile before it is fetched, to sign a URL, add a key, or
   * send it through the host's own proxy. Return a URL to load as an image, or
   * `{ url, headers }` to fetch it with those headers. May return a promise.
   * Without it, the template URL is loaded as is.
   */
  request?: (url: string, tile: TileCoord) => TileRequest | Promise<TileRequest>
}

export interface LegendOptions {
  show?: boolean
  /**
   * Which side of the plot the legend sits on. `'left'` and `'right'` make it a
   * column: the plot is measured against what is left of the container, and a
   * gradient bar turns vertical.
   */
  position?: 'bottom' | 'top' | 'left' | 'right'
  /** Column width in pixels for `position: 'left' | 'right'`. Default 180. */
  width?: number
  align?: 'start' | 'center' | 'end'
  title?: string
  /** Click a class to mute it. */
  interactive?: boolean
  showNull?: boolean
  style?: 'auto' | 'classes' | 'gradient'
  formatter?: (item: LegendItem, index: number) => string
  /** Numbers printed under a gradient bar: class boundaries, or the two ends. */
  tickFormatter?: (value: number) => string
  /**
   * The arrow that rides the gradient bar and tracks the hovered feature, so a
   * reader sees where it falls on the scale instead of matching colours by eye.
   * Gradient-style legends only; on by default. `label: false` keeps the arrow
   * and drops the value that rides above it.
   */
  marker?: boolean | { show?: boolean; label?: boolean }
}

export interface TooltipContext {
  key: string
  name?: string
  value: number | null
  datum: unknown
  properties?: Record<string, unknown>
  series: Series
  /**
   * What the mark's height shows, in data units, when its series has `height`:
   * the region's value, or its share per dot with `per: 'dot'`. Null for a mark
   * with no height to show, and absent on series that have no height.
   */
  height?: number | null
}

export interface TooltipOptions {
  enabled?: boolean
  followCursor?: boolean
  /**
   * Returns HTML. Responsible for its own escaping. Return an empty string to
   * show no tooltip for that mark: the formatter also runs for background
   * geometry, which has no row behind it.
   */
  formatter?: (context: TooltipContext) => string
  valueFormatter?: (value: number) => string
  offset?: [number, number]
}

export interface DataLabelOptions {
  enabled?: boolean
  /**
   * Property to label each region with, or a function returning the text.
   *
   * Defaults to the field the map recommends, otherwise the region's name. A
   * grid layout recommends its key (`JP-05`, `TX`), because its cells are sized
   * for a short code, so a hex map labels by key unless this is set. The
   * function is called once per region with the feature being labelled (its
   * `key`, `name` and geometry `properties`), not with a data row: a label
   * belongs to a region, and a region need not have a row. A layout cell's
   * properties are only its key, name, column and row, so text that is not
   * one of those (a prefecture's name in kanji, say) comes from a function that
   * looks the key up:
   *
   * ```js
   * dataLabels: { field: (f) => kanji[f.key] ?? f.key }
   * ```
   *
   * `formatter`, when set, wins over this.
   */
  field?: string | ((feature: NormalizedFeature) => string)
  formatter?: (context: { value: number | null; name?: string; key?: string }) => string
  /** `'hide'` drops labels that would overlap. */
  collision?: 'hide' | 'none'
  /** Skip labels for features smaller than this many square pixels. */
  minFeatureArea?: number
  style?: {
    fontSize?: number
    /**
     * CSS font stack for the labels alone, e.g. a face with CJK glyphs for
     * kanji labels on an otherwise Latin chart. Unset, labels inherit
     * `chart.fontFamily`.
     */
    fontFamily?: string
    fontWeight?: number | string
    /**
     * Text colour for every label. Unset, each label takes the theme's text or
     * surface colour (`--apexmaps-fg` or `--apx-fore`, `--apexmaps-surface` or
     * `--apx-surface`), whichever contrasts more with what is behind it: the
     * fill drawn under it (light text on dark classes, dark text on light
     * ones), or the halo when `haloColor` or the `--apexmaps-halo` token sets
     * one. Set, every label is drawn in this colour with the theme's halo.
     */
    color?: string
    halo?: boolean
    /**
     * Halo colour. Unset, the halo is the fill under the label (so it shows
     * only where the text crosses a border), or the theme's halo when `color`
     * is set; the `--apexmaps-halo` token, when the page sets it, replaces
     * either. Set (or with the token set), it is drawn as given and adaptive
     * text is picked against it, so the glyphs never merge into their halo.
     */
    haloColor?: string
    haloWidth?: number
  }
}

export interface StatesOptions {
  hover?: {
    enabled?: boolean
    brightness?: number
    stroke?: string
    strokeWidth?: number
    /**
     * How far a hovered or keyboard-focused region's columns rise on a pixel
     * map with height, in pixels at the zoom the map opened at. Default 6; 0
     * turns it off.
     *
     * The raised block is drawn above every other column, so it also shows a
     * region that taller columns in front of it were hiding. It is a copy the
     * pointer passes through: the columns underneath still answer it, so the
     * hover never jumps to whatever the raised block now covers.
     */
    lift?: number
  }
  active?: { enabled?: boolean; stroke?: string; strokeWidth?: number }
  muted?: { opacity?: number }
}

export interface SelectionOptions {
  enabled?: boolean
  multiple?: boolean
  /**
   * Drag a box to select everything inside it. Default true, since it costs
   * nothing when unused: a plain drag still pans.
   */
  rectangle?: boolean
  /**
   * Modifier that turns a drag into a selection box. Default `'shift'`, which is
   * the convention everywhere a drag already means something else.
   *
   * `'none'` makes every drag a selection box, and therefore requires
   * `pan.enabled: false`: one gesture cannot mean both.
   */
  modifier?: 'shift' | 'alt' | 'meta' | 'ctrl' | 'none'
}

export type ZoomControlsPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

/**
 * On-screen `+` / `-` buttons, and a control that returns the opening view.
 *
 * Rendered by default wherever zoom is enabled, because every other way to
 * change scale is a gesture: without them there is no keyboard path to a closer
 * look, and on a trackpad over a scrolling page there is barely a mouse one.
 * A dashboard that wants a clean tile sets `interaction.zoom.controls: false`.
 */
export interface ZoomControlsOptions {
  show?: boolean
  /** Corner of the plot the group sits in. Default `'top-right'`. */
  position?: ZoomControlsPosition
  /**
   * Include the reset control. Default true: at the default step, eight clicks
   * of `+` pass 40x, and no gesture takes the reader back to the whole map in
   * one move. Turn it off where a breadcrumb or the host's own chrome says
   * "back" already.
   */
  reset?: boolean
}

export interface InteractionOptions {
  zoom?: {
    enabled?: boolean
    min?: number
    max?: number
    wheel?: boolean
    doubleClick?: boolean
    /**
     * Scale factor per step, used by the buttons, the keyboard and a
     * double-click. Default 1.6.
     */
    step?: number
    /** `false` removes the on-screen controls. See {@link ZoomControlsOptions}. */
    controls?: boolean | ZoomControlsOptions
  }
  pan?: { enabled?: boolean; inertia?: boolean }
  /**
   * Spin the sphere on drag instead of panning the plane.
   *
   * `'auto'` (the default) turns it on for globe projections (`orthographic`)
   * and leaves every other projection panning, since on a flat map a drag means
   * "move the map". `true` forces it on for any projection that can rotate and
   * invert, which is how a stereographic or azimuthal view opts in; `false`
   * gives the drag back to panning.
   *
   * `inertia` defaults to `pan.inertia`, so a map that opted out of momentum
   * once does not have to opt out twice.
   */
  rotate?: { enabled?: boolean | 'auto'; inertia?: boolean }
  selection?: SelectionOptions
  /**
   * Proximity hit assistance for point marks (bubbles, markers, clusters): a
   * pointer within `radius` screen pixels of a mark hovers and clicks it as if
   * it were on it, so a 3px bubble does not demand a 3px hit. Nearest mark
   * wins, the way a Voronoi tessellation would decide it. Direct hits on other
   * point or path marks still take precedence; area features yield, because on
   * a choropleth-with-bubbles map everything near a bubble is over a feature.
   */
  nearest?: { enabled?: boolean; radius?: number }
}

export interface A11yOptions {
  enabled?: boolean
  /** `'auto'` generates a description from the spec and the data. */
  description?: 'auto' | string
  label?: string
  dataTable?: boolean
  /** Make individual features keyboard-reachable below this count. */
  keyboardFeatureLimit?: number
  /**
   * Writes what the live region says when keyboard focus lands on a feature.
   *
   * Receives what `tooltip.formatter` receives, plus `defaultText`, the
   * announcement the map would make itself. Returns plain text: it is written
   * to `textContent`, so markup is read out literally rather than parsed.
   * Return `null` or `undefined` to keep the default for that feature, and an
   * empty string to say nothing.
   *
   * Without it, the default announcement names the feature the way the
   * default tooltip does and formats its value through `tooltip.valueFormatter`,
   * so the spoken text and the default tooltip agree. With no `valueFormatter`
   * the value is spoken as a whole number with group separators, or to two
   * decimals, as before 1.5.0. A page that writes its tooltip with
   * `tooltip.formatter` should also set `tooltip.valueFormatter` or this hook:
   * the map cannot read text back out of that markup.
   */
  announcementFormatter?: (context: A11yAnnouncementContext) => string | null | undefined
}

/** What `a11y.announcementFormatter` receives for the focused feature. */
export interface A11yAnnouncementContext extends TooltipContext {
  /** The announcement the map makes when the formatter returns nothing. */
  defaultText: string
}

/**
 * The text the map writes itself, for a page that is not in English.
 *
 * Everything else a reader sees or hears is the host's already: series names,
 * legend titles, `a11y.label` and `a11y.description`, a breadcrumb's
 * `rootLabel`. These are the strings left over, the ones the map has to supply
 * because nobody else does. Each key falls back to its English default, so a
 * page can translate the buttons and leave the rest alone.
 *
 * Templates take `{name}` placeholders, filled in where the text is used, so
 * a translation can put the count or the place wherever its grammar wants it.
 */
export interface LocaleOptions {
  zoomControls?: {
    /** The group's accessible name. Default `'Zoom'`. */
    group?: string
    /** Default `'Zoom in'`. Used for the accessible name and the tooltip. */
    zoomIn?: string
    /** Default `'Zoom out'`. */
    zoomOut?: string
    /** Default `'Reset view'`. */
    reset?: string
  }
  breadcrumb?: {
    /** The trail's accessible name. Default `'Drilldown trail'`. */
    label?: string
    /**
     * The first crumb, when neither `drilldown.breadcrumb.rootLabel` nor the
     * map's own level name gives one. Default `'All areas'`.
     */
    root?: string
  }
  /** The hidden table `a11y.dataTable` adds. */
  dataTable?: {
    /** Caption when the series has no name. Default `'Map data'`. */
    caption?: string
    /** First column on a region map. Default `'Area'`. */
    area?: string
    /** First column on a point, line or arc map. Default `'Item'`. */
    item?: string
    /** Value column when the series has no name. Default `'Value'`. */
    value?: string
  }
  /**
   * What a region or point with no value reads as: in the tooltip, the data
   * table, the keyboard announcement and the legend's no-data entry. A series'
   * own `scale.nullLabel` still wins for its legend. Default `'No data'`.
   */
  noData?: string
  /**
   * Accessible name of the bubble size legend. `{sizes}` is the list of sizes
   * it shows. Default `'Circle sizes: {sizes}'`.
   */
  sizeLegend?: string
  /** What a Dorling layout says about itself (see `geo.layout`). */
  dorling?: {
    /**
     * Added to the accessible description. `{name}` is what the circles
     * measure. Default
     * `'Regions are drawn as circles sized by {name}, placed near their region but not on it.'`
     */
    description?: string
    /** `{name}`, the tooltip row and the table column when nothing names the size. Default `'Size'`. */
    size?: string
  }
  /**
   * Accessible name of the column height key a pixel map with height adds to
   * the legend. `{heights}` is the list of heights it shows. Default
   * `'Column heights: {heights}'`.
   */
  heightLegend?: string
  /**
   * Accessible name of the key a spike series adds to the legend. `{heights}`
   * is the list of values it shows. Default `'Spike heights: {heights}'`.
   */
  spikeLegend?: string
  /** Announced to screen readers after a drill down or up. */
  drilldown?: {
    /**
     * At the top level. `{count}` areas, `{level}` the level's name.
     * Default `'Showing {count} {level}.'`
     */
    announce?: string
    /**
     * Below the top level. `{where}` is the trail, joined with commas.
     * Default `'Showing {count} {level} in {where}. Press Escape to go back.'`
     */
    announceIn?: string
    /** `{level}` when the map does not name its level. Default `'areas'`. */
    areas?: string
  }
  /** What the map says about the story scene it is showing, and the story's controls. */
  story?: {
    /**
     * A scene with no label, in the announcement, the description and the
     * name of its dot. Default `'Scene {index} of {count}'`.
     */
    scene?: string
    /** A labelled scene. Default `'Scene {index} of {count}: {label}'`. */
    sceneLabelled?: string
    /** Accessible name of the controls. Default `'Story'`. */
    group?: string
    /** Default `'Previous scene'`. */
    previous?: string
    /** Default `'Next scene'`. */
    next?: string
    /** Default `'Play story'`. */
    play?: string
    /** Default `'Pause story'`. */
    pause?: string
    /** The counter that stands in for the dots in a long story. Default `'{index} / {count}'`. */
    counter?: string
  }
}

export interface ResponsiveRule {
  breakpoint: number
  options: ApexMapsOptions
}

// --- annotations -------------------------------------------------------------

/**
 * A text chip on an annotation.
 *
 * The chip (background, border, radius) rather than bare text is the default
 * because an annotation has to stay readable over whatever the map puts
 * underneath it, and editorial text sitting directly on a choropleth is
 * legible on some classes and not others. `background: 'none'` gives bare
 * haloed text for callers who want it.
 *
 * Naming follows `pointAnnotation` in apexcharts core, so the shape is
 * recognisable to anyone who has annotated a chart.
 */
export interface AnnotationLabel {
  text?: string
  /** Side of the anchor the chip sits on. Default `'top'`. */
  position?: 'top' | 'bottom' | 'left' | 'right' | 'center'
  offsetX?: number
  offsetY?: number
  color?: string
  fontSize?: number
  /** CSS font stack for this label. Unset, it inherits `chart.fontFamily`. */
  fontFamily?: string
  fontWeight?: number | string
  /** Chip fill. `'none'` draws haloed text with no chip. */
  background?: string
  borderColor?: string
  borderWidth?: number
  borderRadius?: number
  padding?: number
}

/** A symbol at an annotation's anchor, drawn with the marker shape set. */
export interface AnnotationMarker {
  show?: boolean
  shape?: MarkerShape
  size?: number
  fill?: string
  stroke?: StrokeOptions
}

/** A leader line from an anchor to its offset label. */
export type AnnotationConnector = boolean | { color?: string; width?: number; dashArray?: string }

interface AnnotationCommon {
  /** Stable identity, for `updateOptions` reconciliation and CSS targeting. */
  id?: string
  /** `'Some text'` is shorthand for `{ text: 'Some text' }`. */
  label?: AnnotationLabel | string
  marker?: AnnotationMarker
  connector?: AnnotationConnector
  /** Extra class on the annotation group. */
  className?: string
}

/** An annotation pinned to a coordinate. */
export interface PointAnnotation extends AnnotationCommon {
  /** `[lon, lat]`. */
  at: LonLat
}

/**
 * An annotation attached to a feature by key, anchored at the same point the
 * label engine uses, so it tracks the geometry through projection changes and
 * lands where a reader would put it by hand.
 */
export interface FeatureAnnotation extends AnnotationCommon {
  key: string
  /** Trace the feature's own outline. `true` uses the theme's focus colour. */
  outline?: boolean | StrokeOptions
}

/**
 * A region highlight: a lon/lat bounding box, or any GeoJSON geometry.
 *
 * Drawn in world space through the projection, so it warps with the map rather
 * than staying a screen-space rectangle over a curved graticule.
 */
export interface AreaAnnotation extends AnnotationCommon {
  /** `[west, south, east, north]`. */
  bounds?: BBox4
  /** Any GeoJSON geometry, when a box is the wrong shape. */
  geometry?: unknown
  fill?: string
  fillOpacity?: number
  stroke?: StrokeOptions
}

/**
 * Editorial overlay: the layer that says what the map is about.
 *
 * Annotations are deliberate statements, so they are never dropped for
 * collision the way generated labels are, and generated labels yield to them
 * instead. They are also inert to the pointer, so an annotation can be placed
 * over data without stealing its hover or click.
 */
export interface AnnotationOptions {
  points?: PointAnnotation[]
  features?: FeatureAnnotation[]
  areas?: AreaAnnotation[]
}

/**
 * The map's mode, its default palette and the family-token switch.
 *
 * The colours the engine paints in JS read the map's own tokens first, then the
 * `--apx-*` family tokens, then the built-in default for the mode:
 *
 * - `--apexmaps-basemap`: the land drawn when no feature series is configured
 * - `--apexmaps-no-data`: features with no value (a scale's `nullColor` wins)
 * - `--apexmaps-outline`: the default region and symbol outline (a series'
 *   `stroke.color` wins)
 * - `--apexmaps-selected`: the selected feature's outline (`states.active.stroke` wins)
 * - `--apx-series-1` … `--apx-series-N`: the default categorical palette, and
 *   row 1 as the single colour of a bubble, marker or line series with none
 *   of its own
 * - `--apx-font-family`: the map's font, below `chart.fontFamily`
 *
 * With the `apexmaps/ignite-ui` add-on loaded, an Ignite UI theme on the page
 * ranks below all of these and above the built-in defaults.
 *
 * Tokens are read at each render and `updateOptions` call.
 */
export interface ThemeOptions {
  /**
   * `'light' | 'dark' | 'auto'`. Unset renders light, or dark when the
   * `apexmaps/ignite-ui` add-on is loaded and the page's Ignite UI theme is a
   * dark one. `'auto'` follows the OS colour scheme, and switches when the OS
   * does.
   */
  mode?: 'light' | 'dark' | 'auto'
  /**
   * Default palette when a series does not specify one. Naming one also keeps
   * the categorical defaults built in: `--apx-series-N` no longer applies.
   */
  palette?: PaletteName
  /**
   * `false` ignores every `--apx-*` family token, in the stylesheet and in JS,
   * so the map renders its built-in look. The `--apexmaps-*` tokens still apply.
   * Also turns off the design system below. Default `true`.
   */
  tokens?: boolean
  /**
   * `false` ignores the page's design system (Ignite UI) for this map: its
   * colours, font and dark variant. Has an effect only while the
   * `apexmaps/ignite-ui` add-on is loaded. Default `true`.
   */
  designSystem?: boolean
}

export interface ApexMapsOptions {
  chart?: ChartOptions
  geo?: GeoOptions
  series?: readonly Series[]
  legend?: LegendOptions
  tooltip?: TooltipOptions
  dataLabels?: DataLabelOptions
  states?: StatesOptions
  theme?: ThemeOptions
  interaction?: InteractionOptions
  a11y?: A11yOptions
  /** The map's own built-in text. See {@link LocaleOptions}. */
  locale?: LocaleOptions
  /** Licensed feature: works without a key for evaluation, with a watermark. */
  annotations?: AnnotationOptions
  /**
   * Cross-filter group. Maps naming the same group share their selection, so
   * brushing one brushes the others, and non-selected features dim on all of them.
   * Keys have to mean the same thing across the group, which they do whenever the
   * maps are of the same geography.
   *
   * `filter` controls direction: `'emit'` sends without receiving, `'receive'`
   * follows without leading.
   *
   * Licensed feature: works without a key for evaluation, with a watermark.
   */
  link?: { group?: string; filter?: 'bidirectional' | 'emit' | 'receive' }
  debug?: { enabled?: boolean | 'auto'; joinDiagnostics?: boolean }
  responsive?: ResponsiveRule[]
  /**
   * A sequence of map states the reader steps through. See {@link StoryOptions}.
   * `null` or `undefined` through `updateOptions` removes the story.
   *
   * Licensed feature: works without a key for evaluation, with a watermark.
   */
  story?: StoryOptions | null
}

// --- story ------------------------------------------------------------------

/**
 * One state of a story.
 *
 * The state fields (`view`, `drillPath`, `layout`, `series`, `selection`,
 * `annotations`) are absolute. One a scene leaves out keeps the previous
 * scene's value, and `null` returns to what the options alone describe, so a
 * scene lands on the same map however the reader reached it. Two fields
 * start afresh on a new level rather than carrying over from the last one:
 * `view` (a zoom means nothing under another level's fit) and `selection`
 * (the keys belong to the level that was left).
 *
 * The other fields describe arriving at the scene, not its state, and are
 * never inherited.
 *
 * Provisional in 1.x: the scene schema may still change in a minor release.
 */
export interface StoryScene {
  /** Stable name for `goTo()`, events and deep links. Required, and unique within the story. */
  id: string
  /** Short name, read in the scene announcement. Not inherited. */
  label?: string
  /** Read after the map's own description while this scene is current. Not inherited. */
  description?: string
  /** Where the map looks. `null` is the level's opening view and rotation. */
  view?: ViewTarget | null
  /**
   * The drill trail, by key from the top level, as `map.drillPath.map((l) => l.key)`
   * reads. `[]` and `null` are the top level.
   */
  drillPath?: readonly string[] | null
  /**
   * How the top level is drawn: any value `geo.layout` takes, `'none'` for real
   * boundaries whatever `geo.layout` says, or `null` for whatever it says.
   */
  layout?: NonNullable<GeoOptions['layout']> | 'none' | null
  /** The series drawn in this scene, replacing `series` whole. `null` is `series` again. */
  series?: readonly Series[] | null
  /** Selected keys; everything else dims. `[]` and `null` clear the selection. */
  selection?: readonly string[] | null
  /**
   * Ids of the annotations shown. An annotation whose `id` any scene names
   * belongs to the story and shows only in the scenes that name it; every
   * other annotation always shows. `[]` and `null` hide the story's own.
   */
  annotations?: readonly string[] | null
  /** How the map travels into this scene. Not inherited. Default `story.transition`, then `'fly'`. */
  transition?: ViewTransition
  /** The view move's duration, in ms. Not inherited. Default `story.duration`. */
  duration?: number
  /** The view move's easing. Not inherited. Default `story.ease`. */
  ease?: EasingName
  /** While playing: how long the scene holds once it has landed, in ms. Default `autoplay.dwell`. */
  dwell?: number
}

/**
 * Steps on the page that drive the story as the reader scrolls. A step becomes
 * current once its top crosses the line, and the map shows its scene; skipped
 * steps ask for nothing, and the map always lands on the scene of the step at
 * the line, however fast the scroll.
 *
 * In a scroll story, wheel zoom, drag to pan, drag to turn a globe and the zoom
 * buttons default off, so the page keeps scrolling over the pinned map. Pinch
 * and the keyboard zoom keys stay on. Set any of them in `interaction` to keep it.
 */
export interface StoryScrollOptions {
  /**
   * Selector for the step elements, looked up in the container, else in the
   * map's own document or shadow root, else (for a map in a shadow root) in the
   * document. Step n drives scene n, unless steps carry `data-scene="id"`.
   * Steps added or removed later are found on their own.
   */
  steps: string
  /** Where a step becomes current: a fraction of the scroller's height from the top, or `'120px'`. Default 0.5. */
  line?: number | `${number}px`
  /** The element that scrolls. `'auto'` finds it from the first step, `'page'` is the document. Default `'auto'`. */
  container?: 'auto' | 'page' | string
}

export type StoryControlsPosition = 'top' | 'bottom' | ZoomControlsPosition

/**
 * Previous, next and play buttons on the map, with a dot per scene or a
 * counter. One tab stop; the arrow keys, Home and End move through the scenes
 * inside it. Drawn in HTML over the plot, so they never appear in an export.
 */
export interface StoryControlsOptions {
  /** `'auto'` shows them unless the story is scroll driven, and always while it autoplays. Default `'auto'`. */
  show?: boolean | 'auto'
  /** Default `'bottom'`, centred and clear of the attribution. */
  position?: StoryControlsPosition
  /** One dot per scene, or a `2 / 7` counter. Default dots up to 12 scenes, then the counter. */
  indicator?: 'dots' | 'counter' | 'none'
  /** A play and pause button. Default: on when autoplay is configured. */
  play?: boolean
}

/**
 * Playback that starts on its own once the opening scene lands. Each scene
 * holds for its dwell after landing, then the next follows. A pointer over the
 * map or a hidden tab holds it; keyboard focus in the map or `pause()` stops it
 * until the reader plays again. Under reduced motion it does not start on its
 * own, and the play button starts it.
 */
export interface StoryAutoplayOptions {
  /** On whenever the object is present; only `false` opts out. Default true. */
  enabled?: boolean
  /** How long each scene holds once it has landed, in ms. Default 6000. */
  dwell?: number
}

interface StoryCommon {
  /** The scenes, in reading order. A story with none is off. */
  scenes?: readonly StoryScene[]
  /** The scene to open on, by id or index. A deep link wins. Default 0. */
  initial?: string | number
  /** Previous, next and play buttons on the map. `true` or `false` sets `show`. */
  controls?: boolean | StoryControlsOptions
  /**
   * Keep the current scene in the URL, with `replaceState`, so a link opens on
   * it. `true` uses `?scene=`; a string names the parameter. Default false.
   */
  deepLink?: boolean | string
  /** Default transition for every scene. Default `'fly'`. */
  transition?: ViewTransition
  /** Default view-move duration for every scene, in ms. */
  duration?: number
  /** Default easing for every scene. */
  ease?: EasingName
}

/**
 * A sequence of map states the reader steps through: by scrolling past steps
 * on the page, with the controls, with PageUp and PageDown on the focused map,
 * by playback, or through `map.story` (`goTo()`, `next()`, `prev()`, `play()`
 * and `pause()`). Whatever the route, and however often a newer request cuts
 * an older one short, the map lands exactly on the scene last asked for.
 *
 * Scroll and autoplay are exclusive.
 *
 * Provisional in 1.x: the scene schema may still change in a minor release.
 *
 * Licensed feature: works without a key for evaluation, with a watermark.
 */
export type StoryOptions = StoryCommon &
  (
    | {
        /** The page's scroll drives the story. `'.step'` is short for `{ steps: '.step' }`. */
        scroll: string | StoryScrollOptions
        autoplay?: false
        loop?: false
      }
    | {
        scroll?: undefined
        /**
         * Play through the scenes on their own. `true` plays at the default
         * dwell. With `enabled: false`, `dwell` still times `map.story.play()`.
         */
        autoplay?: boolean | StoryAutoplayOptions
        /** `next()` after the last scene goes to the first, and playback keeps going. Default false. */
        loop?: boolean
      }
  )

/** What set a scene change off, named after the option or call that caused it. */
export type SceneTrigger =
  'start' | 'scroll' | 'controls' | 'keyboard' | 'autoplay' | 'deepLink' | 'api' | 'options'

/** The scene an event is about. */
export interface ScenePayload {
  id: string
  index: number
  label?: string
  trigger: SceneTrigger
  instance: unknown
}

/** The options tree after defaults are merged in: same shape, nothing optional. */
export type ResolvedOptions = Required<{
  [K in keyof ApexMapsOptions]: NonNullable<ApexMapsOptions[K]>
}>

// --- events -----------------------------------------------------------------

export interface FeatureEventPayload {
  key: string
  name?: string
  value: number | null
  datum: unknown
  properties?: Record<string, unknown>
  seriesName?: string
  seriesIndex: number
  instance: unknown
}

export interface ApexMapsEventMap {
  rendered: { instance: unknown }
  updated: { instance: unknown }
  resized: { width: number; height: number }
  featureClick: FeatureEventPayload
  featureHover: FeatureEventPayload
  featureFocus: FeatureEventPayload
  markClick: FeatureEventPayload
  markHover: FeatureEventPayload
  /** A point cluster was clicked. Fires before the camera moves to its members. */
  clusterClick: FeatureEventPayload
  /** A deeper level is on screen. Fires after it renders, so a handler can update data. */
  drilldown: {
    key: string
    name?: string
    /** Map left behind. */
    from?: string
    /** Map now displayed. */
    to?: string
    depth: number
    /** Features the child level was scoped to. */
    featureCount: number
    instance: unknown
  }
  drillup: { to?: string; depth: number; instance: unknown }
  selectionChange: { ids: string[]; source: string }
  legendToggle: { classIndex: number; instance: unknown }
  zoom: { k: number }
  panEnd: undefined
  /** The globe turned. `rotate` is the projection's `[lambda, phi, gamma]`. */
  rotate: { rotate: [number, number, number] }
  /** The globe came to rest, after any inertial glide. */
  rotateEnd: { rotate: [number, number, number] }
  /**
   * What is on screen changed: a pan or zoom frame, a globe turning, a resize.
   * Synchronous with the frame, so a host drawing its own layer under the map
   * stays in step with it.
   */
  viewChange: ViewChangePayload
  /**
   * A new scene is the target. Fires as the change starts, before anything
   * moves. Followed by exactly one `sceneChangeEnd` for the same scene, or by
   * another `sceneChange` that replaced it.
   */
  sceneChange: ScenePayload & { previousId: string | null; previousIndex: number | null }
  /**
   * The map has landed on the scene. `exact` is false when the reader took the
   * view mid-move. Never fires for a scene a newer one replaced.
   */
  sceneChangeEnd: ScenePayload & { exact: boolean }
  /**
   * Story playback started or stopped. `reason` says what did it: `'start'`
   * when it starts on its own, `'api'` for `play()` and `pause()`, `'controls'`
   * for the play button, `'interaction'` for a pointer over the map (which
   * holds it while it stays) or keyboard focus in it (which stops it),
   * `'hidden'` for a hidden tab or a map scrolled out of view (both hold it),
   * `'end'` at the last scene, and `'reducedMotion'` when the reader asks for
   * less motion mid-play.
   */
  autoplayChange: {
    playing: boolean
    reason: 'start' | 'api' | 'controls' | 'interaction' | 'end' | 'hidden' | 'reducedMotion'
    instance: unknown
  }
}

export interface ViewChangePayload {
  /**
   * Longitude and latitude on screen, `[[west, south], [east, north]]`. Null
   * when the projection cannot be inverted.
   */
  bounds: [LonLat, LonLat] | null
  /** The place at the middle of the plot. */
  center: LonLat | null
  /**
   * The view as a web-map zoom level, fractional between levels: the `z` a
   * `{z}/{x}/{y}` tile server would draw it at. Null off an unturned Mercator,
   * where no tile level matches the map.
   */
  zoom: number | null
  /** Camera scale, as in the `zoom` event. */
  k: number
  /**
   * The projection's rotation, `[lambda, phi, gamma]` in degrees, as the
   * `rotate` event carries it. `[0, 0, 0]` on a projection that cannot turn.
   */
  rotate: [number, number, number]
}

export type ApexMapsEventName = keyof ApexMapsEventMap

// --- internal shared shapes -------------------------------------------------

/**
 * A feature after ingest, with a resolved join key. Public because it is what a
 * `dataLabels.field` or series `labels.field` function is called with.
 */
export interface NormalizedFeature {
  key: string
  name?: string
  /**
   * Null is legal in GeoJSON and means "this feature has no location". Such a
   * feature still carries properties, so it is kept rather than dropped: it can
   * still satisfy a join and appear in the accessible data table. It simply
   * renders nothing.
   */
  geometry: Geometry | null
  properties: Record<string, unknown>
  index: number
  /** The original input feature, kept for round-tripping. Never measured against. */
  raw?: Feature | Geometry | unknown
}

export interface NormalizedGeo {
  features: NormalizedFeature[]
  /** Valid GeoJSON built from repaired geometry, safe to hand to d3-geo. */
  collection: FeatureCollection<Geometry | null>
  keyField: string
  nameField?: string
  source: 'geojson' | 'topojson'
  objectName?: string
  warnings: string[]
}

export interface CameraState {
  k: number
  x: number
  y: number
}

/** World-space label anchor plus the feature's approximate projected area. */
export interface Anchor {
  world: WorldPoint
  area: number
}

/** What a series contributes to hit-testing, tooltips and accessibility. */
export interface MarkItem {
  /** Stable identity within the series. */
  key: string
  name?: string
  value: number | null
  datum: unknown
  /** Position for tooltips and keyboard focus. */
  anchor?: WorldPoint
  properties?: Record<string, unknown>
}

export type { Feature, FeatureCollection, Geometry, Position }
